//! The occlusion bake's ray loop (`surface/bake.ts`), over a whole texel list in one call.
//!
//! Inputs, all from JavaScript:
//! - the tree of `surface/bvh.ts` (`BvhData`): `boxes` (min xyz, max xyz per node), `node`
//!   (first, count, second, axis per node), `tv` (per leaf item: a xyz, b - a, c - a);
//! - `frames`, 14 numbers per texel: ray origin xyz, normal n xyz, tangent a xyz, bitangent b
//!   xyz, and the texel's turn as cos and sin (the sines and the hypot stay in JavaScript);
//! - `dirs`, 3 numbers per ray (the spiral), and the distance.
//!
//! Output: per texel the number of rays that hit nothing. The arithmetic is `Bvh.anyHit`'s and
//! the direction expressions of `bake.ts`'s `sample`, operation for operation. The answer of a ray
//! does not depend on the order the tree is visited in, and texels are independent, so any
//! split over threads gives the same counts.

pub struct Tree<'a> {
    pub boxes: &'a [f64],
    pub node: &'a [i32],
    pub tv: &'a [f64],
}

/// An unchecked read. SAFETY: [check] has proved every index the walk can form in range.
macro_rules! g {
    ($a:expr, $i:expr) => {
        unsafe { *$a.get_unchecked($i) }
    };
}

/// Panics unless every node index and item range of the tree is in its arrays, so the walk's
/// unchecked reads stay inside them. Linear in the node count, once per call.
pub fn check(t: &Tree) {
    let nodes = t.node.len() / 4;
    assert!(
        t.boxes.len() >= nodes * 6,
        "occlusion: box array shorter than the node array"
    );
    assert!(nodes >= 1, "occlusion: empty tree");
    let items = t.tv.len() / 9;
    for n in 0..nodes {
        let (f, c, s, a) = (
            t.node[n * 4],
            t.node[n * 4 + 1],
            t.node[n * 4 + 2],
            t.node[n * 4 + 3],
        );
        if c != 0 {
            assert!(
                f >= 0 && c > 0 && (f as usize) + (c as usize) <= items,
                "occlusion: leaf {n} out of range"
            );
        } else {
            assert!(
                f >= 0
                    && (f as usize) < nodes
                    && s >= 0
                    && (s as usize) < nodes
                    && (0..3).contains(&a),
                "occlusion: node {n} out of range"
            );
        }
    }
}

/// The deepest leaf's level (root 0). Panics when the tree reaches more nodes than it has (a
/// cycle). Called after [check].
pub fn depth(t: &Tree) -> usize {
    let nodes = t.node.len() / 4;
    let mut st: Vec<(usize, usize)> = vec![(0, 0)];
    let (mut seen, mut deepest) = (0usize, 0usize);
    while let Some((n, d)) = st.pop() {
        seen += 1;
        assert!(seen <= nodes, "occlusion: the tree has a cycle");
        deepest = deepest.max(d);
        if t.node[n * 4 + 1] == 0 {
            st.push((t.node[n * 4] as usize, d + 1));
            st.push((t.node[n * 4 + 2] as usize, d + 1));
        }
    }
    deepest
}

// Not inlined: V8 moves a WASM function to its optimising tier between calls, never inside one,
// so the hot ray test must be a function of its own (the texel loop runs once per chunk).
#[inline(never)]
#[allow(clippy::too_many_arguments)]
fn any_hit(
    t: &Tree,
    st: &mut [i32],
    ox: f64,
    oy: f64,
    oz: f64,
    dx: f64,
    dy: f64,
    dz: f64,
    tmax: f64,
) -> bool {
    let ix = 1.0 / dx;
    let iy = 1.0 / dy;
    let iz = 1.0 / dz;
    let b = t.boxes;
    let nd = t.node;
    let tv = t.tv;
    // `st` holds depth + 2 entries ([`depth`]): a walk keeps at most one entry per level, plus two
    let mut sp = 1usize;
    st[0] = 0;
    while sp > 0 {
        sp -= 1;
        let n = g!(st, sp) as usize;
        let o = n * 6;
        let mut t0 = ((if ix >= 0.0 { g!(b, o) } else { g!(b, o + 3) }) - ox) * ix;
        let mut t1 = ((if ix >= 0.0 { g!(b, o + 3) } else { g!(b, o) }) - ox) * ix;
        let ty0 = ((if iy >= 0.0 {
            g!(b, o + 1)
        } else {
            g!(b, o + 4)
        }) - oy)
            * iy;
        let ty1 = ((if iy >= 0.0 {
            g!(b, o + 4)
        } else {
            g!(b, o + 1)
        }) - oy)
            * iy;
        if ty0 > t0 {
            t0 = ty0;
        }
        if ty1 < t1 {
            t1 = ty1;
        }
        let tz0 = ((if iz >= 0.0 {
            g!(b, o + 2)
        } else {
            g!(b, o + 5)
        }) - oz)
            * iz;
        let tz1 = ((if iz >= 0.0 {
            g!(b, o + 5)
        } else {
            g!(b, o + 2)
        }) - oz)
            * iz;
        if tz0 > t0 {
            t0 = tz0;
        }
        if tz1 < t1 {
            t1 = tz1;
        }
        if t0 > t1 + 1e-9 * (t1.abs() + 1e-6) || t1 < 0.0 || t0 > tmax {
            continue;
        }
        let c = g!(nd, n * 4 + 1) as usize;
        if c != 0 {
            let f = g!(nd, n * 4) as usize;
            for i in f..f + c {
                let q = i * 9;
                let (e1x, e1y, e1z) = (g!(tv, q + 3), g!(tv, q + 4), g!(tv, q + 5));
                let (e2x, e2y, e2z) = (g!(tv, q + 6), g!(tv, q + 7), g!(tv, q + 8));
                let px = dy * e2z - dz * e2y;
                let py = dz * e2x - dx * e2z;
                let pz = dx * e2y - dy * e2x;
                let det = e1x * px + e1y * py + e1z * pz;
                if det > -1e-18 && det < 1e-18 {
                    continue;
                }
                let inv = 1.0 / det;
                let sx = ox - g!(tv, q);
                let sy = oy - g!(tv, q + 1);
                let sz = oz - g!(tv, q + 2);
                let u = (sx * px + sy * py + sz * pz) * inv;
                // `!(u >= 0)` would differ on NaN; JS `u < 0 || u > 1` is false on NaN, as here
                if u < 0.0 || u > 1.0 {
                    continue;
                }
                let qx = sy * e1z - sz * e1y;
                let qy = sz * e1x - sx * e1z;
                let qz = sx * e1y - sy * e1x;
                let v = (dx * qx + dy * qy + dz * qz) * inv;
                if v < 0.0 || u + v > 1.0 {
                    continue;
                }
                let s = (e2x * qx + e2y * qy + e2z * qz) * inv;
                if s > 0.0 && s < tmax {
                    return true;
                }
            }
        } else {
            let ax = g!(nd, n * 4 + 3);
            let d = if ax == 0 {
                dx
            } else if ax == 1 {
                dy
            } else {
                dz
            };
            // the near child last, so it is taken next
            let (first, second) = (g!(nd, n * 4), g!(nd, n * 4 + 2));
            let (under, top) = if d < 0.0 {
                (first, second)
            } else {
                (second, first)
            };
            // SAFETY: sp + 2 <= depth + 2 = st.len() (see above)
            unsafe {
                *st.get_unchecked_mut(sp) = under;
                *st.get_unchecked_mut(sp + 1) = top;
            }
            sp += 2;
        }
    }
    false
}

/// Open rays of the texels `frames` holds (14 numbers each), into `open`.
pub fn occlusion_into(t: &Tree, frames: &[f64], dirs: &[f64], dist: f64, open: &mut [u32]) {
    check(t);
    walk(t, frames, dirs, dist, open);
}

fn walk(t: &Tree, frames: &[f64], dirs: &[f64], dist: f64, open: &mut [u32]) {
    assert!(
        frames.len() >= open.len() * 14,
        "occlusion: frames shorter than the texel list"
    );
    let rays = dirs.len() / 3;
    let mut st = vec![0i32; depth(t) + 2];
    for (k, out) in open.iter_mut().enumerate() {
        let f = &frames[k * 14..k * 14 + 14];
        let (ox, oy, oz) = (f[0], f[1], f[2]);
        let (nx, ny, nz) = (f[3], f[4], f[5]);
        let (ax, ay, az) = (f[6], f[7], f[8]);
        let (bx, by, bz) = (f[9], f[10], f[11]);
        let (cs, sn) = (f[12], f[13]);
        let mut n_open = 0u32;
        for r in 0..rays {
            let u = dirs[r * 3] * cs - dirs[r * 3 + 1] * sn;
            let v = dirs[r * 3] * sn + dirs[r * 3 + 1] * cs;
            let w = dirs[r * 3 + 2];
            let dx = ax * u + bx * v + nx * w;
            let dy = ay * u + by * v + ny * w;
            let dz = az * u + bz * v + nz * w;
            if !any_hit(t, &mut st, ox, oy, oz, dx, dy, dz, dist) {
                n_open += 1;
            }
        }
        *out = n_open;
    }
}

/// As [`occlusion_into`], split over `threads` threads in contiguous runs of texels.
#[cfg(not(target_arch = "wasm32"))]
pub fn occlusion_threads(
    t: &Tree,
    frames: &[f64],
    dirs: &[f64],
    dist: f64,
    open: &mut [u32],
    threads: usize,
) {
    check(t);
    let n = open.len();
    let threads = threads.max(1).min(n.max(1));
    if threads <= 1 {
        return walk(t, frames, dirs, dist, open);
    }
    // small runs taken from a shared list, so a slow region does not hold one thread back
    let run = (n / (threads * 8)).clamp(64, 4096);
    let runs: Vec<(usize, &mut [u32])> = open
        .chunks_mut(run)
        .enumerate()
        .map(|(i, c)| (i * run, c))
        .collect();
    let runs = std::sync::Mutex::new(runs);
    std::thread::scope(|s| {
        for _ in 0..threads {
            s.spawn(|| loop {
                let next = runs.lock().map(|mut l| l.pop()).unwrap_or(None);
                let Some((start, out)) = next else { break };
                let len = out.len();
                walk(t, &frames[start * 14..(start + len) * 14], dirs, dist, out);
            });
        }
    });
}
