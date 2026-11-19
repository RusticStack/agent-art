//! The raster core: transforms, clipping, fixed-point set-up, tile binning, depth, and the id
//! and mask passes (docs/plans/3d-replan/render-spec.md, "Coverage").
//!
//! Identity: positions are f64; clip, divide and viewport are `+ - * /` only; window positions
//! are rounded once to 8 fractional bits, and from there coverage is integer (`i64` edge
//! functions, top-left rule by a one-unit bias). Depth is interpolated from the integer edge
//! values in f64 in one fixed order. A tile is taken by an atomic counter and runs its
//! triangles in submission order, so the bytes do not depend on the thread count, and the
//! WASM build (one thread) gives the same bytes as native.

use std::sync::atomic::{AtomicUsize, Ordering};

/// Fractional bits of window positions.
pub const SUB: i64 = 8;
const ONE: i64 = 1 << SUB;
const HALF: i64 = ONE / 2;
/// Clip planes for x and y sit at this multiple of w (a guard band): coverage outside the
/// picture is never tested, and fixed-point values stay far inside `i64`.
const GUARD: f64 = 4.0;
/// The default tile side in pixels (B2 measured 32 against 64: docs/perf/baseline.md, B2).
pub const TILE: usize = 64;

/// Which faces are drawn.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Cull {
    /// Both sides.
    None,
    /// Front faces only (back faces culled).
    Back,
    /// Back faces only (front faces culled).
    Front,
}

impl Cull {
    pub fn from_code(c: u32) -> Cull {
        match c {
            1 => Cull::Back,
            2 => Cull::Front,
            _ => Cull::None,
        }
    }
}

/// One draw: triangles `tri[first*3 .. (first+count)*3]` under model matrix `mats[16*k..]`.
#[derive(Clone, Copy, Debug)]
pub struct Draw {
    pub first: usize,
    pub count: usize,
}

/// A scene for one pass.
pub struct Scene<'a> {
    /// Vertex positions, x y z per vertex, in each draw's own coordinates.
    pub pos: &'a [f64],
    /// Three vertex indices per triangle.
    pub tri: &'a [u32],
    /// One id per triangle (written to the id picture); empty: every triangle writes 1.
    pub ids: &'a [u32],
    /// Model matrices, 16 numbers each, column-major, one per draw.
    pub mats: &'a [f64],
    pub draws: &'a [Draw],
    /// Projection times view, 16 numbers, column-major (three.js `projectionMatrix * matrixWorldInverse`).
    pub view_proj: &'a [f64],
    pub cull: Cull,
}

/// A triangle after set-up: window positions in fixed point, window depth, id.
#[derive(Clone, Copy, Debug)]
pub struct Tri {
    pub x: [i64; 3],
    pub y: [i64; 3],
    /// Window depth (0 near, 1 far) per vertex.
    pub z: [f64; 3],
    /// Twice the signed area in fixed units squared; always positive after set-up.
    pub area: i64,
    pub id: u32,
    /// Pixel box, inclusive, clamped to the picture.
    pub bx0: i32,
    pub by0: i32,
    pub bx1: i32,
    pub by1: i32,
}

/// `a * b` for column-major 4x4 matrices, in one fixed order.
pub fn mat_mul(a: &[f64], b: &[f64]) -> [f64; 16] {
    let mut o = [0.0; 16];
    for c in 0..4 {
        for r in 0..4 {
            let mut s = 0.0;
            for k in 0..4 {
                s += a[k * 4 + r] * b[c * 4 + k];
            }
            o[c * 4 + r] = s;
        }
    }
    o
}

#[inline]
fn apply(m: &[f64; 16], p: [f64; 3]) -> [f64; 4] {
    let mut o = [0.0; 4];
    for (r, v) in o.iter_mut().enumerate() {
        *v = m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r];
    }
    o
}

/// Signed distance of a clip-space point to one of the six planes (inside when >= 0).
#[inline]
fn plane(p: &[f64; 4], k: usize) -> f64 {
    match k {
        0 => p[3] + p[2],         // near: z >= -w
        1 => p[3] - p[2],         // far: z <= w
        2 => GUARD * p[3] + p[0], // x >= -G w
        3 => GUARD * p[3] - p[0], // x <= G w
        4 => GUARD * p[3] + p[1], // y >= -G w
        _ => GUARD * p[3] - p[1], // y <= G w
    }
}

/// Sutherland-Hodgman against the six planes. Returns the polygon (at most 9 corners).
fn clip(tri: [[f64; 4]; 3], out: &mut Vec<[f64; 4]>) {
    out.clear();
    out.extend_from_slice(&tri);
    // fast path: wholly inside
    if tri.iter().all(|p| (0..6).all(|k| plane(p, k) >= 0.0)) {
        return;
    }
    let mut tmp: Vec<[f64; 4]> = Vec::with_capacity(12);
    for k in 0..6 {
        if out.is_empty() {
            return;
        }
        tmp.clear();
        let n = out.len();
        for i in 0..n {
            let a = out[i];
            let b = out[(i + 1) % n];
            let da = plane(&a, k);
            let db = plane(&b, k);
            if da >= 0.0 {
                tmp.push(a);
            }
            if (da >= 0.0) != (db >= 0.0) {
                let t = da / (da - db);
                let mut q = [0.0; 4];
                for c in 0..4 {
                    q[c] = a[c] + (b[c] - a[c]) * t;
                }
                tmp.push(q);
            }
        }
        std::mem::swap(out, &mut tmp);
    }
}

/// Window position (fixed point) and depth of a clip-space point. NaN becomes 0.
#[inline]
fn window(p: &[f64; 4], w: usize, h: usize) -> (i64, i64, f64) {
    let iw = 1.0 / p[3];
    let nx = p[0] * iw;
    let ny = p[1] * iw;
    let nz = p[2] * iw;
    let wx = (nx * 0.5 + 0.5) * w as f64;
    let wy = (0.5 - ny * 0.5) * h as f64;
    let fx = (wx * ONE as f64).round();
    let fy = (wy * ONE as f64).round();
    let z = nz * 0.5 + 0.5;
    let nn = |v: f64| if v.is_nan() { 0.0 } else { v };
    (nn(fx) as i64, nn(fy) as i64, nn(z))
}

/// Set-up of every triangle of the scene, in submission order.
pub fn setup(s: &Scene, w: usize, h: usize) -> Vec<Tri> {
    let mut out = Vec::new();
    let mut poly = Vec::with_capacity(12);
    for (k, d) in s.draws.iter().enumerate() {
        let m = &s.mats[k * 16..k * 16 + 16];
        let mvp = mat_mul(s.view_proj, m);
        for t in d.first..d.first + d.count {
            let id = if s.ids.is_empty() { 1 } else { s.ids[t] };
            let mut c = [[0.0; 4]; 3];
            for (j, cj) in c.iter_mut().enumerate() {
                let v = s.tri[t * 3 + j] as usize;
                *cj = apply(&mvp, [s.pos[v * 3], s.pos[v * 3 + 1], s.pos[v * 3 + 2]]);
            }
            clip(c, &mut poly);
            if poly.len() < 3 {
                continue;
            }
            let win: Vec<(i64, i64, f64)> = poly.iter().map(|p| window(p, w, h)).collect();
            for j in 1..win.len() - 1 {
                if let Some(t) = make_tri([win[0], win[j], win[j + 1]], id, s.cull, w, h) {
                    out.push(t);
                }
            }
        }
    }
    out
}

/// One window triangle, culled and turned to a positive area; None when culled, empty or off
/// the picture.
pub fn make_tri(v: [(i64, i64, f64); 3], id: u32, cull: Cull, w: usize, h: usize) -> Option<Tri> {
    let (x0, y0, _) = v[0];
    let (x1, y1, _) = v[1];
    let (x2, y2, _) = v[2];
    let area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
    if area == 0 {
        return None;
    }
    // y runs down, so a face that turns counter-clockwise in normalised device coordinates
    // (three.js front) has a negative area here
    let front = area < 0;
    match cull {
        Cull::Back if !front => return None,
        Cull::Front if front => return None,
        _ => {}
    }
    let (a, b, c) = if area > 0 {
        (v[0], v[1], v[2])
    } else {
        (v[0], v[2], v[1])
    };
    let x = [a.0, b.0, c.0];
    let y = [a.1, b.1, c.1];
    let minx = x[0].min(x[1]).min(x[2]);
    let maxx = x[0].max(x[1]).max(x[2]);
    let miny = y[0].min(y[1]).min(y[2]);
    let maxy = y[0].max(y[1]).max(y[2]);
    // pixels whose centre can be inside: centre = px * ONE + HALF
    let bx0 = ((minx - HALF + ONE - 1).div_euclid(ONE)).max(0);
    let bx1 = ((maxx - HALF).div_euclid(ONE)).min(w as i64 - 1);
    let by0 = ((miny - HALF + ONE - 1).div_euclid(ONE)).max(0);
    let by1 = ((maxy - HALF).div_euclid(ONE)).min(h as i64 - 1);
    if bx0 > bx1 || by0 > by1 {
        return None;
    }
    Some(Tri {
        x,
        y,
        z: [a.2, b.2, c.2],
        area: area.abs(),
        id,
        bx0: bx0 as i32,
        by0: by0 as i32,
        bx1: bx1 as i32,
        by1: by1 as i32,
    })
}

/// Edge (a -> b) of a positive-area triangle: value at a point, steps per pixel, and the
/// top-left bias (0 on a top or left edge, 1 otherwise: a sample exactly on the edge counts
/// only for top and left edges).
#[derive(Clone, Copy)]
struct Edge {
    a: i64,
    b: i64,
    c: i64,
}

impl Edge {
    fn new(ax: i64, ay: i64, bx: i64, by: i64) -> Edge {
        let dx = bx - ax;
        let dy = by - ay;
        // E(p) = dx * (py - ay) - dy * (px - ax), inside when E >= 0 (positive area, y down).
        // Top edge: horizontal with the inside below it (dx > 0 in this winding); left edge:
        // the inside to its right going up (dy < 0).
        let top_left = (dy == 0 && dx > 0) || dy < 0;
        let bias = if top_left { 0 } else { 1 };
        // E(p) = -dy * px + dx * py + (dy * ax - dx * ay)
        Edge {
            a: -dy,
            b: dx,
            c: dy * ax - dx * ay - bias,
        }
    }
    #[inline]
    fn at(&self, px: i64, py: i64) -> i64 {
        self.a * px + self.b * py + self.c
    }
}

/// Coverage and depth of one tile. Calls `hit(i, z)` for every covered sample of `t` inside
/// the tile rectangle (pixel index in the tile, window depth); returns the covered count.
#[inline]
fn raster_tri(
    t: &Tri,
    tx0: i32,
    ty0: i32,
    tx1: i32,
    ty1: i32,
    tw: usize,
    mut hit: impl FnMut(usize, f64),
) -> u64 {
    let x0 = t.bx0.max(tx0);
    let x1 = t.bx1.min(tx1);
    let y0 = t.by0.max(ty0);
    let y1 = t.by1.min(ty1);
    if x0 > x1 || y0 > y1 {
        return 0;
    }
    let e0 = Edge::new(t.x[1], t.y[1], t.x[2], t.y[2]); // opposite vertex 0
    let e1 = Edge::new(t.x[2], t.y[2], t.x[0], t.y[0]); // opposite vertex 1
    let e2 = Edge::new(t.x[0], t.y[0], t.x[1], t.y[1]); // opposite vertex 2
                                                        // plane test of the clipped rectangle: drop it when one edge is negative at all corners
    let cx0 = x0 as i64 * ONE + HALF;
    let cx1 = x1 as i64 * ONE + HALF;
    let cy0 = y0 as i64 * ONE + HALF;
    let cy1 = y1 as i64 * ONE + HALF;
    for e in [&e0, &e1, &e2] {
        let m = e
            .at(cx0, cy0)
            .max(e.at(cx1, cy0))
            .max(e.at(cx0, cy1))
            .max(e.at(cx1, cy1));
        if m < 0 {
            return 0;
        }
    }
    let area = t.area as f64;
    let mut n = 0u64;
    let sx = ONE;
    for py in y0..=y1 {
        let cy = py as i64 * ONE + HALF;
        let mut w0 = e0.at(cx0, cy);
        let mut w1 = e1.at(cx0, cy);
        let mut w2 = e2.at(cx0, cy);
        let row = (py - ty0) as usize * tw;
        for px in x0..=x1 {
            if (w0 | w1 | w2) >= 0 {
                n += 1;
                // undo the bias for the weights: the value at the sample itself
                let b0 = (w0 + if e0.c_bias() { 1 } else { 0 }) as f64;
                let b1 = (w1 + if e1.c_bias() { 1 } else { 0 }) as f64;
                let b2 = (w2 + if e2.c_bias() { 1 } else { 0 }) as f64;
                let z = (b0 * t.z[0] + b1 * t.z[1] + b2 * t.z[2]) / area;
                hit(row + (px - tx0) as usize, z);
            }
            w0 += e0.a * sx;
            w1 += e1.a * sx;
            w2 += e2.a * sx;
        }
    }
    n
}

impl Edge {
    /// Whether the bias was applied (the edge is neither top nor left).
    #[inline]
    fn c_bias(&self) -> bool {
        let dx = self.b;
        let dy = -self.a;
        !((dy == 0 && dx > 0) || dy < 0)
    }
}

/// Triangles per tile, each list in submission order.
pub fn bin(tris: &[Tri], w: usize, h: usize, tile: usize) -> (usize, usize, Vec<Vec<u32>>) {
    let nx = w.div_ceil(tile);
    let ny = h.div_ceil(tile);
    let mut bins = vec![Vec::new(); nx * ny];
    for (i, t) in tris.iter().enumerate() {
        let tx0 = t.bx0 as usize / tile;
        let tx1 = t.bx1 as usize / tile;
        let ty0 = t.by0 as usize / tile;
        let ty1 = t.by1 as usize / tile;
        for ty in ty0..=ty1 {
            for tx in tx0..=tx1 {
                bins[ty * nx + tx].push(i as u32);
            }
        }
    }
    (nx, ny, bins)
}

/// A pointer shared by the tile workers; each writes only its own tile's pixels.
struct Shared<T>(*mut T);
unsafe impl<T> Sync for Shared<T> {}
unsafe impl<T> Send for Shared<T> {}
impl<T> Shared<T> {
    fn get(&self) -> *mut T {
        self.0
    }
}

/// Per-pixel result of a pass.
pub struct Pass {
    /// Id of the nearest covered triangle per pixel (0: none).
    pub ids: Vec<u32>,
    /// Window depth of that triangle per pixel (1: none).
    pub depth: Vec<f64>,
    /// Covered samples, counted before the depth test.
    pub covered: u64,
}

/// The id pass: per pixel, the id of the nearest triangle (depth test less-or-equal, so a
/// later triangle at equal depth wins, as WebGL's LessEqual). One sample per pixel.
/// The id pass without its depth picture (`Pass::depth` empty).
pub fn ids_pass(s: &Scene, w: usize, h: usize, tile: usize, threads: usize) -> Pass {
    let tris = setup(s, w, h);
    run_with(&tris, w, h, tile, threads, false)
}

/// The id pass with its depth picture.
pub fn id_pass(s: &Scene, w: usize, h: usize, tile: usize, threads: usize) -> Pass {
    let tris = setup(s, w, h);
    run(&tris, w, h, tile, threads)
}

/// Runs set-up triangles through the tiles.
pub fn run(tris: &[Tri], w: usize, h: usize, tile: usize, threads: usize) -> Pass {
    run_with(tris, w, h, tile, threads, true)
}

/// As `run`; without `keep_depth` the depth picture is left empty (the bindings need ids only).
pub fn run_with(
    tris: &[Tri],
    w: usize,
    h: usize,
    tile: usize,
    threads: usize,
    keep_depth: bool,
) -> Pass {
    let tile = if tile == 0 { TILE } else { tile };
    let mut ids = vec![0u32; w * h];
    let mut depth = if keep_depth {
        vec![1.0f64; w * h]
    } else {
        Vec::new()
    };
    if w == 0 || h == 0 {
        return Pass {
            ids,
            depth,
            covered: 0,
        };
    }
    let (nx, ny, bins) = bin(tris, w, h, tile);
    let next = AtomicUsize::new(0);
    let covered = AtomicUsize::new(0);
    let ip = Shared(ids.as_mut_ptr());
    let dp = Shared(depth.as_mut_ptr());
    let work = || {
        let mut tid = vec![0u32; tile * tile];
        let mut tz = vec![1.0f64; tile * tile];
        let mut sum = 0u64;
        loop {
            let k = next.fetch_add(1, Ordering::Relaxed);
            if k >= nx * ny {
                break;
            }
            let tx = k % nx;
            let ty = k / nx;
            let x0 = tx * tile;
            let y0 = ty * tile;
            let x1 = (x0 + tile).min(w) - 1;
            let y1 = (y0 + tile).min(h) - 1;
            let tw = x1 - x0 + 1;
            let th = y1 - y0 + 1;
            tid[..tw * th].fill(0);
            tz[..tw * th].fill(1.0);
            for &i in &bins[k] {
                let t = &tris[i as usize];
                sum += raster_tri(t, x0 as i32, y0 as i32, x1 as i32, y1 as i32, tw, |p, z| {
                    // z beyond the far plane cannot happen after clipping; <= keeps the later one
                    if z <= tz[p] {
                        tz[p] = z;
                        tid[p] = t.id;
                    }
                });
            }
            for r in 0..th {
                let o = (y0 + r) * w + x0;
                // SAFETY: tiles do not overlap, and each tile is taken by one worker only.
                unsafe {
                    std::ptr::copy_nonoverlapping(tid.as_ptr().add(r * tw), ip.get().add(o), tw);
                    if keep_depth {
                        std::ptr::copy_nonoverlapping(tz.as_ptr().add(r * tw), dp.get().add(o), tw);
                    }
                }
            }
        }
        covered.fetch_add(sum as usize, Ordering::Relaxed);
    };
    let n = threads.max(1).min(nx * ny);
    if n <= 1 || cfg!(target_arch = "wasm32") {
        work();
    } else {
        std::thread::scope(|sc| {
            for _ in 0..n {
                sc.spawn(&work);
            }
        });
    }
    let covered = covered.into_inner() as u64;
    Pass {
        ids,
        depth,
        covered,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: [f64; 16] = [
        1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1.,
    ];

    fn scene<'a>(pos: &'a [f64], tri: &'a [u32], ids: &'a [u32], draws: &'a [Draw]) -> Scene<'a> {
        Scene {
            pos,
            tri,
            ids,
            mats: &ID,
            draws,
            view_proj: &ID,
            cull: Cull::None,
        }
    }

    /// A grid of quads, each split in two, in NDC: every pixel is covered exactly once.
    #[test]
    fn shared_edges_cover_once() {
        let n = 7;
        let mut pos = Vec::new();
        let mut tri = Vec::new();
        // irregular grid points, all inside [-0.9, 0.9]
        for j in 0..=n {
            for i in 0..=n {
                let jitter = ((i * 7 + j * 13) % 5) as f64 * 0.013;
                pos.extend_from_slice(&[
                    -0.9 + 1.8 * i as f64 / n as f64 + jitter * (i % n != 0 && i != 0) as u8 as f64,
                    -0.9 + 1.8 * j as f64 / n as f64,
                    0.0,
                ]);
            }
        }
        for j in 0..n {
            for i in 0..n {
                let a = (j * (n + 1) + i) as u32;
                let b = a + 1;
                let c = a + (n + 1) as u32;
                let d = c + 1;
                if (i + j) % 2 == 0 {
                    tri.extend_from_slice(&[a, b, d, a, d, c]);
                } else {
                    tri.extend_from_slice(&[a, b, c, b, d, c]);
                }
            }
        }
        let draws = [Draw {
            first: 0,
            count: tri.len() / 3,
        }];
        let s = scene(&pos, &tri, &[], &draws);
        let (w, h) = (97, 61);
        let tris = setup(&s, w, h);
        // count coverage per pixel across all triangles
        let mut cnt = vec![0u32; w * h];
        for t in &tris {
            raster_tri(t, 0, 0, w as i32 - 1, h as i32 - 1, w, |p, _| cnt[p] += 1);
        }
        assert!(cnt.iter().all(|&c| c <= 1), "a pixel was covered twice");
        // the whole inner area is covered
        let x0 = ((0.05 * w as f64) as usize) + 2;
        let y0 = ((0.05 * h as f64) as usize) + 2;
        for y in y0..h - y0 {
            for x in x0..w - x0 {
                assert_eq!(cnt[y * w + x], 1, "hole at {x},{y}");
            }
        }
    }

    /// Exact pixel-centre edges: horizontal and vertical shared edges through sample centres.
    #[test]
    fn top_left_rule_on_centres() {
        // square from pixel centre 2.5 to 6.5 in a 10x10 picture, split on its diagonal
        let w = 10.0;
        let to = |p: f64| p / w * 2.0 - 1.0;
        let ty = |p: f64| 1.0 - p / w * 2.0;
        let pos = [
            to(2.5),
            ty(2.5),
            0.0,
            to(6.5),
            ty(2.5),
            0.0,
            to(6.5),
            ty(6.5),
            0.0,
            to(2.5),
            ty(6.5),
            0.0,
        ];
        let tri = [0, 1, 2, 0, 2, 3];
        let draws = [Draw { first: 0, count: 2 }];
        let s = scene(&pos, &tri, &[], &draws);
        let p = id_pass(&s, 10, 10, 64, 1);
        let cover: usize = p.ids.iter().filter(|&&v| v != 0).count();
        // centres 2.5..6.5 on both axes: columns 2..5 and rows 2..5 (left and top included)
        assert_eq!(cover, 16);
        for y in 0..10 {
            for x in 0..10 {
                let inside = (2..6).contains(&x) && (2..6).contains(&y);
                assert_eq!(p.ids[y * 10 + x] != 0, inside, "{x},{y}");
            }
        }
    }

    #[test]
    fn thread_and_tile_counts_agree() {
        let mut pos = Vec::new();
        let mut tri = Vec::new();
        let mut ids = Vec::new();
        let mut s: u64 = 0x9e3779b97f4a7c15;
        let mut rnd = || {
            s ^= s << 13;
            s ^= s >> 7;
            s ^= s << 17;
            (s >> 11) as f64 / (1u64 << 53) as f64
        };
        for t in 0..400u32 {
            for _ in 0..3 {
                pos.extend_from_slice(&[rnd() * 2.4 - 1.2, rnd() * 2.4 - 1.2, rnd() * 2.0 - 1.0]);
            }
            tri.extend_from_slice(&[t * 3, t * 3 + 1, t * 3 + 2]);
            ids.push(t + 1);
        }
        let draws = [Draw {
            first: 0,
            count: 400,
        }];
        let sc = Scene {
            pos: &pos,
            tri: &tri,
            ids: &ids,
            mats: &ID,
            draws: &draws,
            view_proj: &ID,
            cull: Cull::None,
        };
        let a = id_pass(&sc, 300, 211, 64, 1);
        for (tile, th) in [(64, 4), (64, 24), (32, 1), (32, 7), (16, 3)] {
            let b = id_pass(&sc, 300, 211, tile, th);
            assert_eq!(a.ids, b.ids, "tile {tile} threads {th}");
            assert_eq!(a.covered, b.covered);
            assert!(a
                .depth
                .iter()
                .zip(&b.depth)
                .all(|(x, y)| x.to_bits() == y.to_bits()));
        }
    }

    #[test]
    fn culling_and_near_clip() {
        // one counter-clockwise (front) triangle
        let pos = [-0.5, -0.5, 0.0, 0.5, -0.5, 0.0, 0.0, 0.5, 0.0];
        let tri = [0, 1, 2];
        let draws = [Draw { first: 0, count: 1 }];
        let mut s = scene(&pos, &tri, &[], &draws);
        let n = |s: &Scene| {
            id_pass(s, 20, 20, 64, 1)
                .ids
                .iter()
                .filter(|&&v| v != 0)
                .count()
        };
        let all = n(&s);
        assert!(all > 0);
        s.cull = Cull::Back;
        assert_eq!(n(&s), all);
        s.cull = Cull::Front;
        assert_eq!(n(&s), 0);
        // a triangle crossing the near plane keeps its front part
        let pos2 = [-0.5, -0.5, -3.0, 0.5, -0.5, -3.0, 0.0, 0.5, 0.5];
        let s2 = scene(&pos2, &tri, &[], &draws);
        let part = n(&s2);
        assert!(part > 0 && part < all);
    }
}
