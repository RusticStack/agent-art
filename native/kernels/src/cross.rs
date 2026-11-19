//! Self-intersections of a triangle mesh: the port of `selfIntersections` and `triTri` in
//! `src/core3d/kernel/mesh/validity.ts`.
//!
//! Kept exactly, wart included: the uniform grid's cells are visited in first-insertion order
//! (a JavaScript `Map`), each cell's list in triangle order, and a triangle reports at most one
//! partner (the first that crosses it, as `a`, the lower index of the pair).

use crate::jsmath::{hypot2, hypot3, max, min, to_int32};

type V3 = [f64; 3];

/// One reported crossing: triangle `a` (the lower index), its partner `b`, the point, and
/// whether it is a coplanar overlap.
pub struct Hit {
    pub a: u32,
    pub b: u32,
    pub at: V3,
    pub coplanar: bool,
}

/// A small open-addressing map from an f64 cell key (as bits) to its first-insertion number.
struct KeyIndex {
    slots: Vec<(u64, u32)>,
    mask: usize,
    len: usize,
}

const EMPTY: u32 = u32::MAX;

impl KeyIndex {
    fn new(expect: usize) -> Self {
        let cap = (expect.max(8) * 2).next_power_of_two();
        KeyIndex { slots: vec![(0, EMPTY); cap], mask: cap - 1, len: 0 }
    }
    #[inline]
    fn hash(k: u64) -> usize {
        let h = k.wrapping_mul(0x9E37_79B9_7F4A_7C15);
        (h ^ (h >> 29)) as usize
    }
    /// The key's number, inserting it as the next one when new.
    fn get_or_insert(&mut self, k: u64) -> u32 {
        if (self.len + 1) * 2 > self.slots.len() {
            self.grow();
        }
        let mut i = Self::hash(k) & self.mask;
        loop {
            let (sk, sv) = self.slots[i];
            if sv == EMPTY {
                let id = self.len as u32;
                self.slots[i] = (k, id);
                self.len += 1;
                return id;
            }
            if sk == k {
                return sv;
            }
            i = (i + 1) & self.mask;
        }
    }
    fn grow(&mut self) {
        let old = std::mem::take(&mut self.slots);
        let cap = old.len() * 2;
        self.slots = vec![(0, EMPTY); cap];
        self.mask = cap - 1;
        for (k, v) in old {
            if v == EMPTY {
                continue;
            }
            let mut i = Self::hash(k) & self.mask;
            while self.slots[i].1 != EMPTY {
                i = (i + 1) & self.mask;
            }
            self.slots[i] = (k, v);
        }
    }
}

/// Map key of a number as a JavaScript `Map` compares it (SameValueZero: -0 is +0).
#[inline]
fn key_bits(x: f64) -> u64 {
    if x == 0.0 {
        0
    } else {
        x.to_bits()
    }
}

/// Triangle `t`'s corner `k` as a point.
#[inline]
fn corner(p: &[f64], tri: &[u32], t: usize, k: usize) -> V3 {
    let v = tri[t * 3 + k] as usize;
    [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]]
}

/// Every crossing of the mesh, in the order the TypeScript reports them. `weld` maps each
/// vertex to its first vertex at the same position.
pub fn self_intersections(p: &[f64], tri: &[u32], weld: &[u32], mut report: impl FnMut(Hit)) {
    let nt = tri.len() / 3;
    if nt < 2 {
        return;
    }
    let tf = nt as f64;
    let mut lo = vec![0.0f64; nt * 3];
    let mut hi = vec![0.0f64; nt * 3];
    let mut ext = 0.0f64;
    for t in 0..nt {
        for a in 0..3 {
            lo[t * 3 + a] = f64::INFINITY;
            hi[t * 3 + a] = f64::NEG_INFINITY;
        }
        for k in 0..3 {
            let v = tri[t * 3 + k] as usize;
            for a in 0..3 {
                lo[t * 3 + a] = min(lo[t * 3 + a], p[v * 3 + a]);
                hi[t * 3 + a] = max(hi[t * 3 + a], p[v * 3 + a]);
            }
        }
        let mut e = 0.0f64;
        for a in 0..3 {
            e = max(e, hi[t * 3 + a] - lo[t * 3 + a]);
        }
        ext += e / tf;
    }
    let cell = if ext > 0.0 { 2.0 * ext } else { 1.0 };
    let mut c0 = vec![0i32; nt * 3];
    let mut c1 = vec![0i32; nt * 3];
    let mut cmin = [f64::INFINITY; 3];
    let mut cmax = [f64::NEG_INFINITY; 3];
    for t in 0..nt {
        for a in 0..3 {
            c0[t * 3 + a] = to_int32((lo[t * 3 + a] / cell).floor());
            c1[t * 3 + a] = to_int32((hi[t * 3 + a] / cell).floor());
            cmin[a] = min(cmin[a], c0[t * 3 + a] as f64);
            cmax[a] = max(cmax[a], c1[t * 3 + a] as f64);
        }
    }
    let nx = cmax[0] - cmin[0] + 1.0;
    let ny = cmax[1] - cmin[1] + 1.0;
    let pack = |x: f64, y: f64, z: f64| x - cmin[0] + nx * (y - cmin[1] + ny * (z - cmin[2]));

    // The grid as compressed lists: cells numbered in first-insertion order, each list in
    // triangle order (what pushing into a Map of arrays gives).
    let mut index = KeyIndex::new(nt);
    let mut keys: Vec<f64> = Vec::with_capacity(nt);
    let mut cell_of: Vec<u32> = Vec::with_capacity(nt * 2);
    let mut counts: Vec<u32> = Vec::with_capacity(nt);
    for t in 0..nt {
        let (x0, x1) = (c0[t * 3] as i64, c1[t * 3] as i64);
        let (y0, y1) = (c0[t * 3 + 1] as i64, c1[t * 3 + 1] as i64);
        let (z0, z1) = (c0[t * 3 + 2] as i64, c1[t * 3 + 2] as i64);
        for x in x0..=x1 {
            for y in y0..=y1 {
                for z in z0..=z1 {
                    let key = pack(x as f64, y as f64, z as f64);
                    let id = index.get_or_insert(key_bits(key));
                    if id as usize == counts.len() {
                        counts.push(0);
                        keys.push(key);
                    }
                    counts[id as usize] += 1;
                    cell_of.push(id);
                }
            }
        }
    }
    let nc = counts.len();
    let mut start = vec![0usize; nc + 1];
    for c in 0..nc {
        start[c + 1] = start[c] + counts[c] as usize;
    }
    let mut fill = start.clone();
    let mut lists = vec![0u32; cell_of.len()];
    let mut i = 0usize;
    for t in 0..nt {
        let n = (c1[t * 3] as i64 - c0[t * 3] as i64 + 1)
            * (c1[t * 3 + 1] as i64 - c0[t * 3 + 1] as i64 + 1)
            * (c1[t * 3 + 2] as i64 - c0[t * 3 + 2] as i64 + 1);
        for _ in 0..n {
            let c = cell_of[i] as usize;
            lists[fill[c]] = t as u32;
            fill[c] += 1;
            i += 1;
        }
    }
    drop(cell_of);

    let mut flagged = vec![false; nt];
    for c in 0..nc {
        let key = keys[c];
        let list = &lists[start[c]..start[c + 1]];
        for i in 0..list.len() {
            for j in (i + 1)..list.len() {
                let (li, lj) = (list[i] as usize, list[j] as usize);
                let a = li.min(lj);
                let b = li.max(lj);
                if !boxes_overlap(&lo, &hi, a, b) {
                    continue;
                }
                let own = pack(
                    c0[a * 3].max(c0[b * 3]) as f64,
                    c0[a * 3 + 1].max(c0[b * 3 + 1]) as f64,
                    c0[a * 3 + 2].max(c0[b * 3 + 2]) as f64,
                );
                if own != key {
                    continue;
                }
                if shares_vertex(tri, weld, a, b) {
                    continue;
                }
                if let Some((at, coplanar)) = tri_tri(p, tri, a, b) {
                    if !flagged[a] {
                        flagged[a] = true;
                        report(Hit { a: a as u32, b: b as u32, at, coplanar });
                    }
                }
            }
        }
    }
}

#[inline]
fn boxes_overlap(lo: &[f64], hi: &[f64], a: usize, b: usize) -> bool {
    for k in 0..3 {
        if lo[a * 3 + k] > hi[b * 3 + k] + 1e-12 || lo[b * 3 + k] > hi[a * 3 + k] + 1e-12 {
            return false;
        }
    }
    true
}

#[inline]
fn shares_vertex(tri: &[u32], weld: &[u32], a: usize, b: usize) -> bool {
    for i in 0..3 {
        for j in 0..3 {
            if weld[tri[a * 3 + i] as usize] == weld[tri[b * 3 + j] as usize] {
                return true;
            }
        }
    }
    false
}

#[inline]
fn sub(p: V3, q: V3) -> V3 {
    [p[0] - q[0], p[1] - q[1], p[2] - q[2]]
}
#[inline]
fn cross_v(u: V3, w: V3) -> V3 {
    [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
}
#[inline]
fn dot_v(u: V3, w: V3) -> f64 {
    u[0] * w[0] + u[1] * w[1] + u[2] * w[2]
}

/// Where triangles a and b cross or overlap in one plane, or None.
pub fn tri_tri(p: &[f64], tri: &[u32], a: usize, b: usize) -> Option<(V3, bool)> {
    let ta = [corner(p, tri, a, 0), corner(p, tri, a, 1), corner(p, tri, a, 2)];
    let tb = [corner(p, tri, b, 0), corner(p, tri, b, 1), corner(p, tri, b, 2)];
    if let Some(at) = coplanar_overlap(&ta, &tb) {
        return Some((at, true));
    }
    if in_one_plane(&ta, &tb) {
        return None;
    }
    for (s, tr) in [(&ta, &tb), (&tb, &ta)] {
        for k in 0..3 {
            if let Some(hit) = seg_tri(s[k], s[(k + 1) % 3], tr) {
                return Some((hit, false));
            }
        }
    }
    None
}

fn in_one_plane(a: &[V3; 3], b: &[V3; 3]) -> bool {
    let n = cross_v(sub(a[1], a[0]), sub(a[2], a[0]));
    let ln = hypot3(n[0], n[1], n[2]);
    if ln < 1e-20 {
        return false;
    }
    let u = [n[0] / ln, n[1] / ln, n[2] / ln];
    b.iter().all(|&q| dot_v(sub(q, a[0]), u).abs() <= 1e-9)
}

fn coplanar_overlap(a: &[V3; 3], b: &[V3; 3]) -> Option<V3> {
    let n = cross_v(sub(a[1], a[0]), sub(a[2], a[0]));
    let ln = hypot3(n[0], n[1], n[2]);
    if ln < 1e-20 {
        return None;
    }
    let u = [n[0] / ln, n[1] / ln, n[2] / ln];
    for &q in b.iter() {
        if dot_v(sub(q, a[0]), u).abs() > 1e-9 {
            return None;
        }
    }
    let ax = if u[0].abs() < 0.9 { cross_v(u, [1.0, 0.0, 0.0]) } else { cross_v(u, [0.0, 1.0, 0.0]) };
    let la = hypot3(ax[0], ax[1], ax[2]);
    let e1 = [ax[0] / la, ax[1] / la, ax[2] / la];
    let e2 = cross_v(u, e1);
    let to2 = |q: V3| [dot_v(q, e1), dot_v(q, e2)];
    let a2 = [to2(a[0]), to2(a[1]), to2(a[2])];
    let b2 = [to2(b[0]), to2(b[1]), to2(b[2])];
    // Math.max(...six values, 1e-9), each value Math.max(|x|, |y|)
    let mut scale = f64::NEG_INFINITY;
    for q in a2.iter().chain(b2.iter()) {
        scale = max(scale, max(q[0].abs(), q[1].abs()));
    }
    scale = max(scale, 1e-9);
    let eps = 1e-9 * max(1.0, scale);
    for tri in [&a2, &b2] {
        for k in 0..3 {
            let q0 = tri[k];
            let q1 = tri[(k + 1) % 3];
            let nx = -(q1[1] - q0[1]);
            let ny = q1[0] - q0[0];
            let l = hypot2(nx, ny);
            if l < 1e-20 {
                return None;
            }
            let (mut amin, mut amax) = (f64::INFINITY, f64::NEG_INFINITY);
            let (mut bmin, mut bmax) = (f64::INFINITY, f64::NEG_INFINITY);
            for s in a2.iter() {
                let d = (s[0] * nx + s[1] * ny) / l;
                amin = min(amin, d);
                amax = max(amax, d);
            }
            for s in b2.iter() {
                let d = (s[0] * nx + s[1] * ny) / l;
                bmin = min(bmin, d);
                bmax = max(bmax, d);
            }
            if amax <= bmin + eps || bmax <= amin + eps {
                return None;
            }
        }
    }
    let mut at = [0.0f64; 3];
    for q in a.iter().chain(b.iter()) {
        for k in 0..3 {
            at[k] += q[k] / 6.0;
        }
    }
    Some(at)
}

fn seg_tri(p: V3, q: V3, tri: &[V3; 3]) -> Option<V3> {
    let eps = 1e-9;
    let d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
    let e1 = [tri[1][0] - tri[0][0], tri[1][1] - tri[0][1], tri[1][2] - tri[0][2]];
    let e2 = [tri[2][0] - tri[0][0], tri[2][1] - tri[0][1], tri[2][2] - tri[0][2]];
    let h = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
    let det = e1[0] * h[0] + e1[1] * h[1] + e1[2] * h[2];
    if det.abs() < 1e-18 {
        return None;
    }
    let f = 1.0 / det;
    let s = [p[0] - tri[0][0], p[1] - tri[0][1], p[2] - tri[0][2]];
    let u = f * (s[0] * h[0] + s[1] * h[1] + s[2] * h[2]);
    if u <= eps || u >= 1.0 - eps {
        return None;
    }
    let qv = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
    let v = f * (d[0] * qv[0] + d[1] * qv[1] + d[2] * qv[2]);
    if v <= eps || u + v >= 1.0 - eps {
        return None;
    }
    let tt = f * (e2[0] * qv[0] + e2[1] * qv[1] + e2[2] * qv[2]);
    if tt <= eps || tt >= 1.0 - eps {
        return None;
    }
    Some([p[0] + d[0] * tt, p[1] + d[1] * tt, p[2] + d[2] * tt])
}

/// `Math.round` as V8 computes it: ceil, then one down when that is more than half above.
#[inline]
fn js_round(x: f64) -> f64 {
    let r = x.ceil();
    if r - 0.5 > x {
        r - 1.0
    } else {
        r
    }
}

/// The weld key part of one coordinate: `String(Math.round(x / 1e-9))` compares like this
/// number with -0 as +0 and every NaN as one.
#[inline]
fn weld_part(x: f64) -> u64 {
    let r = js_round(x / 1e-9);
    if r.is_nan() {
        0x7ff8_0000_0000_0000
    } else {
        key_bits(r)
    }
}

/// The port of `weldMap`: per vertex, the first vertex at the same position (1 nanometre).
pub fn weld_map(p: &[f64]) -> Vec<u32> {
    let n = p.len() / 3;
    let mut out = vec![0u32; n];
    let cap = (n.max(8) * 2).next_power_of_two();
    let mask = cap - 1;
    let mut slots: Vec<([u64; 3], u32)> = vec![([0; 3], EMPTY); cap];
    for v in 0..n {
        let k = [weld_part(p[v * 3]), weld_part(p[v * 3 + 1]), weld_part(p[v * 3 + 2])];
        let h = KeyIndex::hash(k[0] ^ k[1].rotate_left(21) ^ k[2].rotate_left(42));
        let mut i = h & mask;
        loop {
            let (sk, sv) = slots[i];
            if sv == EMPTY {
                slots[i] = (k, v as u32);
                out[v] = v as u32;
                break;
            }
            if sk == k {
                out[v] = sv;
                break;
            }
            i = (i + 1) & mask;
        }
    }
    out
}

/// Two meshes joined (A's vertices and triangles first, then B's with its indices moved past
/// A's vertices), as `crossPairs` joins them in TypeScript.
pub fn join(pa: &[f64], ta: &[u32], pb: &[f64], tb: &[u32]) -> (Vec<f64>, Vec<u32>) {
    let na = (pa.len() / 3) as u32;
    let mut p = Vec::with_capacity(pa.len() + pb.len());
    p.extend_from_slice(pa);
    p.extend_from_slice(pb);
    let mut t = Vec::with_capacity(ta.len() + tb.len());
    t.extend_from_slice(ta);
    t.extend(tb.iter().map(|&i| i.wrapping_add(na)));
    (p, t)
}

/// Writes the hits into caller arrays (at most one per triangle, so `tri.len() / 3` entries
/// fit): pairs `[a, b]`, the coplanar flag, the point. Returns the number written.
pub fn self_intersections_into(
    p: &[f64],
    tri: &[u32],
    weld: &[u32],
    pairs: &mut [u32],
    coplanar: &mut [u8],
    at: &mut [f64],
) -> u32 {
    let mut n = 0usize;
    self_intersections(p, tri, weld, |h| {
        pairs[n * 2] = h.a;
        pairs[n * 2 + 1] = h.b;
        coplanar[n] = h.coplanar as u8;
        at[n * 3] = h.at[0];
        at[n * 3 + 1] = h.at[1];
        at[n * 3 + 2] = h.at[2];
        n += 1;
    });
    n as u32
}
