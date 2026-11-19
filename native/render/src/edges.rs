//! Crease edge lines, polygon offset and line drawing against a depth picture.
//!
//! - `crease_edges`: the edges where two faces meet at more than an angle, plus open edges, as
//!   three.js `EdgesGeometry` finds them (positions keyed at 1e-4, the face normal from
//!   `(c - b) x (a - b)`). The cosine of the angle comes from the caller: the crate has no
//!   transcendental.
//! - `offset_depth`: polygon offset of a set-up triangle, `factor * max slope + units * r`, with
//!   `r = 2^-24` (a 24-bit depth buffer's step).
//! - `visible_lines`: segments drawn one pixel wide against a depth picture with the
//!   less-or-equal test, so an edge behind a surface is hidden.

use std::collections::HashMap;

use crate::raster::{mat_mul, Tri};

/// The depth step of polygon offset's `units`.
pub const DEPTH_STEP: f64 = 1.0 / 16_777_216.0;

fn key(p: &[f64]) -> (i64, i64, i64) {
    let r = |v: f64| {
        let k = (v * 1e4).round();
        if k.is_nan() {
            0
        } else {
            k as i64
        }
    };
    (r(p[0]), r(p[1]), r(p[2]))
}

/// Crease and open edges of indexed triangles: pairs of vertex indices, in a fixed order (by
/// first triangle, then edge). `cos_angle`: two faces whose normals' dot is at most this make
/// an edge.
pub fn crease_edges(pos: &[f64], tri: &[u32], cos_angle: f64) -> Vec<[u32; 2]> {
    let nt = tri.len() / 3;
    let mut normal = vec![[0.0f64; 3]; nt];
    for t in 0..nt {
        let p = |j: usize| {
            let v = tri[t * 3 + j] as usize;
            [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]
        };
        let (a, b, c) = (p(0), p(1), p(2));
        let u = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
        let w = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
        let n = [
            u[1] * w[2] - u[2] * w[1],
            u[2] * w[0] - u[0] * w[2],
            u[0] * w[1] - u[1] * w[0],
        ];
        let l = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt();
        normal[t] = if l > 0.0 {
            [n[0] / l, n[1] / l, n[2] / l]
        } else {
            [0.0, 0.0, 0.0]
        };
    }
    type K = (i64, i64, i64);
    // open half-edges by (from key, to key): (triangle, vertex a, vertex b, order)
    let mut open: HashMap<(K, K), (usize, u32, u32, usize)> = HashMap::new();
    let mut found: Vec<(usize, [u32; 2])> = Vec::new();
    let mut order = 0usize;
    for t in 0..nt {
        let keys = [0, 1, 2].map(|j| key(&pos[tri[t * 3 + j] as usize * 3..]));
        if keys[0] == keys[1] || keys[1] == keys[2] || keys[2] == keys[0] {
            continue; // degenerate at the key's precision, as EdgesGeometry skips it
        }
        for j in 0..3 {
            let (ka, kb) = (keys[j], keys[(j + 1) % 3]);
            let (va, vb) = (tri[t * 3 + j], tri[t * 3 + (j + 1) % 3]);
            if let Some((u, _, _, _)) = open.remove(&(kb, ka)) {
                let (n0, n1) = (normal[t], normal[u]);
                let dot = n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2];
                if dot <= cos_angle {
                    found.push((order, [va, vb]));
                }
            } else {
                open.insert((ka, kb), (t, va, vb, order));
            }
            order += 1;
        }
    }
    // open edges are edges too; sort everything by the order it was first seen
    for (_, (_, va, vb, o)) in open {
        found.push((o, [va, vb]));
    }
    found.sort_by_key(|e| e.0);
    found.into_iter().map(|e| e.1).collect()
}

/// Polygon offset of one set-up triangle in window depth (OpenGL's rule with `r = DEPTH_STEP`).
pub fn offset_depth(t: &Tri, factor: f64, units: f64) -> f64 {
    // depth plane slopes per pixel from the fixed-point corners
    let one = (1i64 << crate::raster::SUB) as f64;
    let (x0, y0) = (t.x[0] as f64 / one, t.y[0] as f64 / one);
    let (x1, y1) = (t.x[1] as f64 / one, t.y[1] as f64 / one);
    let (x2, y2) = (t.x[2] as f64 / one, t.y[2] as f64 / one);
    let (dz1, dz2) = (t.z[1] - t.z[0], t.z[2] - t.z[0]);
    let (ax, ay, bx, by) = (x1 - x0, y1 - y0, x2 - x0, y2 - y0);
    let det = ax * by - ay * bx;
    if det == 0.0 {
        return units * DEPTH_STEP;
    }
    let dzdx = (dz1 * by - dz2 * ay) / det;
    let dzdy = (dz2 * ax - dz1 * bx) / det;
    let m = dzdx.abs();
    let m = if dzdy.abs() > m { dzdy.abs() } else { m };
    factor * m + units * DEPTH_STEP
}

/// Lines drawn against `depth` (w x h, window depth; 1 where empty): per segment `seg`
/// (pairs of points in the draw's own coordinates), the pixels where the line is at or in
/// front of the surface. One pixel wide, stepped along the longer axis at pixel centres.
/// Returns a mask (1: a visible line pixel).
pub fn visible_lines(
    seg: &[f64],
    model: &[f64],
    view_proj: &[f64],
    depth: &[f64],
    w: usize,
    h: usize,
) -> Vec<u8> {
    let mvp = mat_mul(view_proj, model);
    let mut out = vec![0u8; w * h];
    let ap = |p: &[f64]| {
        let mut o = [0.0; 4];
        for (r, v) in o.iter_mut().enumerate() {
            *v = mvp[r] * p[0] + mvp[4 + r] * p[1] + mvp[8 + r] * p[2] + mvp[12 + r];
        }
        o
    };
    for s in seg.chunks_exact(6) {
        let mut a = ap(&s[0..3]);
        let mut b = ap(&s[3..6]);
        // clip to near (z >= -w) and far (z <= w)
        let mut ok = true;
        for k in 0..2 {
            let d = |p: &[f64; 4]| if k == 0 { p[3] + p[2] } else { p[3] - p[2] };
            let (da, db) = (d(&a), d(&b));
            if da < 0.0 && db < 0.0 {
                ok = false;
                break;
            }
            if da < 0.0 || db < 0.0 {
                let t = da / (da - db);
                let q = [0, 1, 2, 3].map(|c| a[c] + (b[c] - a[c]) * t);
                if da < 0.0 {
                    a = q;
                } else {
                    b = q;
                }
            }
        }
        if !ok {
            continue;
        }
        let win = |p: &[f64; 4]| {
            let iw = 1.0 / p[3];
            (
                (p[0] * iw * 0.5 + 0.5) * w as f64,
                (0.5 - p[1] * iw * 0.5) * h as f64,
                p[2] * iw * 0.5 + 0.5,
            )
        };
        let (ax, ay, az) = win(&a);
        let (bx, by, bz) = win(&b);
        if !(ax.is_finite() && ay.is_finite() && bx.is_finite() && by.is_finite()) {
            continue;
        }
        let (dx, dy) = (bx - ax, by - ay);
        let xmajor = dx.abs() >= dy.abs();
        let (s0, s1) = if xmajor { (ax, bx) } else { (ay, by) };
        let (lo, hi) = if s0 <= s1 { (s0, s1) } else { (s1, s0) };
        let len = if xmajor { w } else { h } as f64;
        // pixel centres c + 0.5 in [lo, hi)
        let first = (lo - 0.5).ceil().max(0.0);
        let last = (hi - 0.5).ceil().min(len) - 1.0;
        let span = s1 - s0;
        let mut c = first;
        while c <= last {
            let t = if span == 0.0 {
                0.0
            } else {
                (c + 0.5 - s0) / span
            };
            let (px, py, z) = if xmajor {
                (c, ay + dy * t, az + (bz - az) * t)
            } else {
                (ax + dx * t, c, az + (bz - az) * t)
            };
            let (ix, iy) = (px.floor(), py.floor());
            if ix >= 0.0 && iy >= 0.0 && ix < w as f64 && iy < h as f64 {
                let i = iy as usize * w + ix as usize;
                if z <= depth[i] {
                    out[i] = 1;
                }
            }
            c += 1.0;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::raster::{id_pass, setup, Cull, Draw, Scene};

    const ID: [f64; 16] = [
        1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1.,
    ];

    fn cube() -> (Vec<f64>, Vec<u32>) {
        let mut p = Vec::new();
        for i in 0..8 {
            p.extend_from_slice(&[
                (i & 1) as f64 - 0.5,
                ((i >> 1) & 1) as f64 - 0.5,
                ((i >> 2) & 1) as f64 - 0.5,
            ]);
        }
        let q = [
            [0, 2, 3, 1],
            [4, 5, 7, 6],
            [0, 1, 5, 4],
            [2, 6, 7, 3],
            [0, 4, 6, 2],
            [1, 3, 7, 5],
        ];
        let mut t = Vec::new();
        for f in q {
            t.extend_from_slice(&[f[0], f[1], f[2], f[0], f[2], f[3]]);
        }
        (p, t)
    }

    #[test]
    fn cube_has_twelve_creases() {
        let (p, t) = cube();
        // 30 degrees: the cube's 12 edges, not the 6 face diagonals
        let e = crease_edges(&p, &t, 0.8660254037844387);
        assert_eq!(e.len(), 12);
        // an open sheet: one quad has four open edges
        let e = crease_edges(&p, &t[..6], 0.866);
        assert_eq!(e.len(), 4);
    }

    #[test]
    fn far_edges_hidden_near_edges_shown() {
        let (p, t) = cube();
        let draws = [Draw {
            first: 0,
            count: 12,
        }];
        // look down z: scale 0.5 so the cube fits; depth runs along z
        let vp = [
            0.8, 0., 0., 0., 0., 0.8, 0., 0., 0., 0., -0.5, 0., 0., 0., 0., 1.,
        ];
        let s = Scene {
            pos: &p,
            tri: &t,
            ids: &[],
            mats: &ID,
            draws: &draws,
            view_proj: &vp,
            cull: Cull::None,
        };
        let (w, h) = (64, 64);
        let pass = id_pass(&s, w, h, 64, 1);
        // polygon offset pushes the faces back, as the overlay's hidden-surface fill does
        let tris = setup(&s, w, h);
        let mut depth = pass.depth.clone();
        for v in depth.iter_mut() {
            if *v < 1.0 {
                *v += offset_depth(&tris[0], 1.0, 1.0);
            }
        }
        // a near edge (z = +0.5 is nearer: depth = -0.5*z*0.5+0.5) and a far edge
        let near = [-0.5, 0.0, 0.5, 0.5, 0.0, 0.5];
        let far = [-0.5, 0.1, -0.5, 0.5, 0.1, -0.5];
        let n = visible_lines(&near, &ID, &vp, &depth, w, h)
            .iter()
            .filter(|&&v| v != 0)
            .count();
        let f = visible_lines(&far, &ID, &vp, &depth, w, h)
            .iter()
            .filter(|&&v| v != 0)
            .count();
        assert!(n > 20, "near edge drawn: {n}");
        assert_eq!(f, 0, "far edge hidden");
    }
}
