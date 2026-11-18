//! The grip search's cost on one finger or thumb chain (rig/grasp.ts `costGaps` and `evalTP`):
//! the chain's packed forward kinematics, the capsule gaps against the part (prism distance,
//! the other hand's capsules, keep-out boxes), the overlap with fingers already closed, and the
//! top plane (finger) or the pointing and index terms (thumb). The same f64 operations in the
//! same order as the TypeScript. No transcendental: the sines and cosines of every half angle
//! come from JavaScript (`Math.sin`, `Math.cos`) in the input.
//!
//! One input array `s` (layout in `grip_layout` of src/core3d/backends/kernels.ts):
//!   0       out: the finger's over term (max of overlap and top plane), unused for the thumb
//!   1..19   per chain bone k: sin, cos of the x, y, z half angles (1 + 6k)
//!   19      mode: 0 finger, 1 thumb;  20 edges, 21 capsules, 22 boxes, 23 other bones
//!   24..31  inverse of the weapon placement: q x y z w, t x y z
//!   31..45  prism: frame at, side, up, axis, span lo, hi
//!   45..52  part frame at, up, top
//!   52..59  the chain root's parent frame (raw, root at zero)
//!   59..62  the root move added to every world frame
//!   62..65  thumb direction (weapon space)
//!   65..95  per chain bone: rel q, rel t, length, radius, extra radius
//!   95..    edges (7 each), capsules (8 each), boxes (6 each), other bones (q, t, length, radius)

use crate::jsmath::{hypot, max, min};

const SAMPLES: [f64; 5] = [0.15, 0.4, 0.65, 0.9, 1.0];
const W8: [f64; 3] = [0.2, 0.6, 1.0];

#[inline]
fn qmul(a: [f64; 4], b: [f64; 4]) -> [f64; 4] {
    let [a0, a1, a2, a3] = a;
    let [b0, b1, b2, b3] = b;
    [
        a3 * b0 + a0 * b3 + a1 * b2 - a2 * b1,
        a3 * b1 - a0 * b2 + a1 * b3 + a2 * b0,
        a3 * b2 + a0 * b1 - a1 * b0 + a2 * b3,
        a3 * b3 - a0 * b0 - a1 * b1 - a2 * b2,
    ]
}

#[inline]
fn qnorm(q: [f64; 4]) -> [f64; 4] {
    let mut l = hypot(&q);
    // `|| 1`: zero and NaN are falsy
    if l == 0.0 || l.is_nan() {
        l = 1.0;
    }
    [q[0] / l, q[1] / l, q[2] / l, q[3] / l]
}

/// qRot(q, v) + t (pose.ts rotAddS).
#[inline]
fn rot_add(q: &[f64], v: [f64; 3], t: [f64; 3]) -> [f64; 3] {
    let (q0, q1, q2, q3) = (q[0], q[1], q[2], q[3]);
    let [v0, v1, v2] = v;
    let c0 = q1 * v2 - q2 * v1;
    let c1 = q2 * v0 - q0 * v2;
    let c2 = q0 * v1 - q1 * v0;
    let d0 = q1 * c2 - q2 * c1;
    let d1 = q2 * c0 - q0 * c2;
    let d2 = q0 * c1 - q1 * c0;
    [
        v0 + 2.0 * (q3 * c0 + d0) + t[0],
        v1 + 2.0 * (q3 * c1 + d1) + t[1],
        v2 + 2.0 * (q3 * c2 + d2) + t[2],
    ]
}

/// qRot(q, v) (pose.ts rotS).
#[inline]
fn rot(q: &[f64], v: [f64; 3]) -> [f64; 3] {
    let (q0, q1, q2, q3) = (q[0], q[1], q[2], q[3]);
    let [v0, v1, v2] = v;
    let c0 = q1 * v2 - q2 * v1;
    let c1 = q2 * v0 - q0 * v2;
    let c2 = q0 * v1 - q1 * v0;
    let d0 = q1 * c2 - q2 * c1;
    let d1 = q2 * c0 - q0 * c2;
    let d2 = q0 * c1 - q1 * c0;
    [
        v0 + 2.0 * (q3 * c0 + d0),
        v1 + 2.0 * (q3 * c1 + d1),
        v2 + 2.0 * (q3 * c2 + d2),
    ]
}

/// The prism's signed distance (grasp.ts partShape `sdf3`). The nearest-edge pass is run twice
/// (the TypeScript keeps the first pass's numbers; recomputing gives the same bits).
pub fn prism_sdf(fr: &[f64], e: &[f64], qx: f64, qy: f64, qz: f64) -> f64 {
    let d0 = qx - fr[0];
    let d1 = qy - fr[1];
    let d2_ = qz - fr[2];
    let s = d0 * fr[3] + d1 * fr[4] + d2_ * fr[5];
    let u = d0 * fr[6] + d1 * fr[7] + d2_ * fr[8];
    let a = d0 * fr[9] + d1 * fr[10] + d2_ * fr[11];
    let (lo, hi) = (fr[12], fr[13]);
    let n = e.len() / 7;
    let mut inside = true;
    let mut d_in = f64::NEG_INFINITY;
    for j in 0..n {
        let o = 7 * j;
        let k = (s - e[o]) * e[o + 5] + (u - e[o + 1]) * e[o + 6];
        if k > 0.0 {
            inside = false;
            break;
        }
        d_in = max(d_in, k);
    }
    let mut d2 = d_in;
    if !inside {
        let edge = |o: usize| -> (f64, f64, f64) {
            let sa = s - e[o];
            let ua = u - e[o + 1];
            let ex = e[o + 2];
            let ey = e[o + 3];
            let t = max(0.0, min(1.0, (sa * ex + ua * ey) / e[o + 4]));
            let px = sa - t * ex;
            let py = ua - t * ey;
            (px * px + py * py, px, py)
        };
        // the first pass's numbers kept (up to 64 edges; more are computed again, the same bits)
        let mut keep = [(0.0f64, 0.0f64, 0.0f64); 64];
        let mut m2 = f64::INFINITY;
        for j in 0..n {
            let r = edge(7 * j);
            if j < 64 {
                keep[j] = r;
            }
            let q = r.0;
            if q < m2 {
                m2 = q;
            } else if q.is_nan() {
                m2 = f64::NAN;
            }
        }
        let cut = if !m2.is_nan() { m2 * (1.0 + 1e-6) + 1e-200 } else { f64::INFINITY };
        let mut d_out = f64::INFINITY;
        for j in 0..n {
            let (q, px, py) = if j < 64 { keep[j] } else { edge(7 * j) };
            if q <= cut || cut == f64::INFINITY {
                d_out = min(d_out, hypot(&[px, py]));
            }
        }
        d2 = d_out;
    }
    let dz = max(lo - a, a - hi);
    if dz <= 0.0 {
        d2
    } else if d2 <= 0.0 {
        dz
    } else {
        hypot(&[d2, dz])
    }
}

/// The capsules' least distance less radius (grasp.ts partWithHand `handSdf3`).
pub fn hand_sdf(c: &[f64], x: f64, y: f64, z: f64) -> f64 {
    let nc = c.len() / 8;
    let cap = |o: usize| -> (f64, f64, f64, f64) {
        let (a0, a1, a2, b0, b1, b2) = (c[o], c[o + 1], c[o + 2], c[o + 3], c[o + 4], c[o + 5]);
        let t = max(0.0, min(1.0, ((x - a0) * b0 + (y - a1) * b1 + (z - a2) * b2) / c[o + 6]));
        let px = x - (a0 + b0 * t);
        let py = y - (a1 + b1 * t);
        let pz = z - (a2 + b2 * t);
        (px, py, pz, (px * px + py * py + pz * pz).sqrt() - c[o + 7])
    };
    let mut keep = [(0.0f64, 0.0f64, 0.0f64, 0.0f64); 64];
    let mut best = f64::INFINITY;
    let mut bad = false;
    for i in 0..nc {
        let r = cap(8 * i);
        if i < 64 {
            keep[i] = r;
        }
        let ap = r.3;
        if ap < best {
            best = ap;
        } else if ap.is_nan() {
            bad = true;
        }
    }
    let cut = best + 1e-9;
    let mut m = f64::INFINITY;
    for i in 0..nc {
        let (px, py, pz, ap) = if i < 64 { keep[i] } else { cap(8 * i) };
        if bad || ap <= cut {
            m = min(m, hypot(&[px, py, pz]) - c[8 * i + 7]);
        }
    }
    m
}

/// grasp.ts segDistS.
#[allow(clippy::too_many_arguments)]
pub fn seg_dist(a: [f64; 3], b: [f64; 3], c: [f64; 3], d: [f64; 3]) -> f64 {
    let (u0, u1, u2) = (b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    let (v0, v1, v2) = (d[0] - c[0], d[1] - c[1], d[2] - c[2]);
    let (w0, w1, w2) = (a[0] - c[0], a[1] - c[1], a[2] - c[2]);
    let aa = u0 * u0 + u1 * u1 + u2 * u2;
    let bb = u0 * v0 + u1 * v1 + u2 * v2;
    let cc = v0 * v0 + v1 * v1 + v2 * v2;
    let dd = u0 * w0 + u1 * w1 + u2 * w2;
    let ee = v0 * w0 + v1 * w1 + v2 * w2;
    let den = aa * cc - bb * bb;
    let mut s = if den > 1e-14 { max(0.0, min(1.0, (bb * ee - cc * dd) / den)) } else { 0.0 };
    let mut t = if cc > 1e-14 { (bb * s + ee) / cc } else { 0.0 };
    if t < 0.0 {
        t = 0.0;
        s = if aa > 1e-14 { max(0.0, min(1.0, -dd / aa)) } else { 0.0 };
    } else if t > 1.0 {
        t = 1.0;
        s = if aa > 1e-14 { max(0.0, min(1.0, (bb - dd) / aa)) } else { 0.0 };
    }
    hypot(&[
        a[0] + u0 * s - (c[0] + v0 * t),
        a[1] + u1 * s - (c[1] + v1 * t),
        a[2] + u2 * s - (c[2] + v2 * t),
    ])
}

/// A bone's world frame: q x y z w, t x y z.
type Frame = [f64; 7];

/// segGapP: the segments' distance, or Infinity when their bounding spheres are surely farther
/// apart than `near`.
fn seg_gap(w: &Frame, lb: f64, x: &Frame, lc: f64, near: f64) -> f64 {
    let b = rot_add(&w[0..4], [0.0, lb, 0.0], [w[4], w[5], w[6]]);
    let d = rot_add(&x[0..4], [0.0, lc, 0.0], [x[4], x[5], x[6]]);
    let a = [w[4], w[5], w[6]];
    let c = [x[4], x[5], x[6]];
    let mx = (a[0] + b[0] - c[0] - d[0]) / 2.0;
    let my = (a[1] + b[1] - c[1] - d[1]) / 2.0;
    let mz = (a[2] + b[2] - c[2] - d[2]) / 2.0;
    let reach = (lb + lc) / 2.0 + near;
    if mx * mx + my * my + mz * mz > reach * reach * (1.0 + 1e-6) + 1e-12 {
        return f64::INFINITY;
    }
    seg_dist(a, b, c, d)
}

/// The grip cost's gap terms on one chain (see the file header). Returns the cost; the finger's
/// over term is written to `s[0]`.
pub fn grip_cost(s: &mut [f64]) -> f64 {
    let mode = s[19] as u32;
    let (ne, nc, nk, nd) = (s[20] as usize, s[21] as usize, s[22] as usize, s[23] as usize);
    let inv: [f64; 7] = s[24..31].try_into().unwrap();
    let it = [inv[4], inv[5], inv[6]];
    let e0 = 95;
    let c0 = e0 + 7 * ne;
    let k0 = c0 + 8 * nc;
    let o0 = k0 + 6 * nk;
    let fr = &s[31..45];
    let e = &s[e0..c0];
    let caps = &s[c0..k0];
    let kb = &s[k0..o0];
    let others = &s[o0..o0 + 9 * nd];
    // forward kinematics of the chain (pose.ts forwardPackedList, then the root move)
    let mut parent: Frame = s[52..59].try_into().unwrap();
    let dmove = [s[59], s[60], s[61]];
    let mut world = [[0.0f64; 7]; 3];
    for k in 0..3 {
        let g = &s[1 + 6 * k..7 + 6 * k];
        let (xs, xc, ys, yc, zs, zc) = (g[0], g[1], g[2], g[3], g[4], g[5]);
        let l = qmul([xs, 0.0 * xs, 0.0 * xs, xc], [0.0 * ys, 1.0 * ys, 0.0 * ys, yc]);
        let l = qmul([0.0 * zs, 0.0 * zs, 1.0 * zs, zc], l);
        let b = 65 + 10 * k;
        let m = qnorm(qmul([s[b], s[b + 1], s[b + 2], s[b + 3]], l));
        let q = qnorm(qmul([parent[0], parent[1], parent[2], parent[3]], m));
        let t = rot_add(&parent[0..4], [s[b + 4], s[b + 5], s[b + 6]], [parent[4], parent[5], parent[6]]);
        let raw: Frame = [q[0], q[1], q[2], q[3], t[0], t[1], t[2]];
        world[k] = [q[0], q[1], q[2], q[3], t[0] + dmove[0], t[1] + dmove[1], t[2] + dmove[2]];
        parent = raw;
    }
    let len = |k: usize| s[65 + 10 * k + 7];
    let rad = |k: usize| s[65 + 10 * k + 8];
    let sdf = |x: f64, y: f64, z: f64| -> f64 {
        let p = prism_sdf(fr, e, x, y, z);
        if nc > 0 {
            min(p, hand_sdf(caps, x, y, z))
        } else {
            p
        }
    };
    let cap_gap = |k: usize| -> f64 {
        let mut m = f64::INFINITY;
        let w = &world[k];
        let r = rad(k) + s[65 + 10 * k + 9];
        for smp in SAMPLES {
            let p = rot_add(&w[0..4], [0.0, smp * len(k), 0.0], [w[4], w[5], w[6]]);
            let q = rot_add(&inv[0..4], p, it);
            let (qx, qy, qz) = (q[0], q[1], q[2]);
            m = min(m, sdf(qx, qy, qz) - r);
            for o in (0..kb.len()).step_by(6) {
                let mut bd = f64::INFINITY;
                bd = min(min(bd, qx - kb[o]), kb[o + 3] - qx);
                bd = min(min(bd, qy - kb[o + 1]), kb[o + 4] - qy);
                bd = min(min(bd, qz - kb[o + 2]), kb[o + 5] - qz);
                m = min(m, -bd - r);
            }
        }
        m
    };
    let other = |j: usize| -> (Frame, f64, f64) {
        let o = 9 * j;
        (others[o..o + 7].try_into().unwrap(), others[o + 7], others[o + 8])
    };
    let mut c = 0.0f64;
    if mode == 0 {
        for k in 0..3 {
            let mm = cap_gap(k) * 1000.0;
            c += if mm > 0.0 { mm * mm * (if k == 2 { 1.5 } else { 1.0 }) } else { 60.0 * mm * mm };
        }
        let mut over = 0.0f64;
        for k in 0..3 {
            for j in 0..nd {
                let (x, lo, ro) = other(j);
                let near = rad(k) + ro;
                over = max(over, rad(k) + ro - seg_gap(&world[k], len(k), &x, lo, near));
            }
        }
        let w = &world[2];
        let p = rot_add(&w[0..4], [0.0, len(2), 0.0], [w[4], w[5], w[6]]);
        let q = rot_add(&inv[0..4], p, it);
        let above = (q[0] - s[45]) * s[48] + (q[1] - s[46]) * s[49] + (q[2] - s[47]) * s[50] + rad(2)
            - s[51];
        s[0] = max(over, above);
    } else {
        for k in 0..3 {
            let q = cap_gap(k) * 1000.0;
            c += if q > 0.0 { q * q * W8[k] } else { 60.0 * q * q };
        }
        let dir = rot(&inv[0..4], rot(&world[2][0..4], [0.0, 1.0, 0.0]));
        let v = 1.0 - (dir[0] * s[62] + dir[1] * s[63] + dir[2] * s[64]);
        c += 600.0 * (v * v);
        for j in 0..nd {
            let (x, lo, ro) = other(j);
            let di = seg_gap(&world[2], len(2), &x, lo, rad(2) + ro) - rad(2) - ro;
            if di < 0.0 {
                let q = di * 1000.0;
                c += 60.0 * (q * q);
            }
        }
    }
    c
}
