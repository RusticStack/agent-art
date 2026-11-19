//! Shadow-ray cost bench (package B1 of the OPT18 plan). Not shipped, not in the addon.
//!
//! Input: one binary file written by `scripts/perf/shadow-bench.mjs` (little-endian):
//! u32 vertices, triangles, nodes, items; f64 positions; u32 triangles; then the occlusion bake's
//! tree as `surface/bvh.ts` builds it: f64 boxes (6 per node), i32 nodes (4 per node), f64 tv
//! (9 per item).
//!
//! Steps: a z-buffer of the mesh in an orthographic 1024 x 1024 view (az 45, el 30, the sheet's
//! front_left tile) gives the covered pixels, their surface points and facing normals. Then the
//! rays go through `kernels::occl::occlusion_threads` unchanged:
//! - shadow: pixels facing the key light, S directions inside a 2 degree disk round the light,
//!   length = 2 x the mesh's diagonal (a light at infinity, every ray crosses the model);
//! - occlusion: every covered pixel, S cosine directions over its normal's hemisphere, length =
//!   diagonal / 10 (the bake's default distance).
//!
//! Directions are Owen-scrambled Sobol points, dimensions 1 and 2 (own code after Burley 2020),
//! one set per light, turned per pixel by a hashed angle (the kernel's per-texel turn); the set
//! does not change the cost per ray. Five runs per row; p50 and p95 (the 5th of 5 sorted).
//! Output: JSON on stdout.

use kernels::occl::{occlusion_threads, Tree};
use std::time::Instant;

const W: usize = 1024;
const H: usize = 1024;

fn rd<T: Copy>(b: &[u8], at: &mut usize, n: usize, f: impl Fn(&[u8]) -> T, size: usize) -> Vec<T> {
    let v = (0..n)
        .map(|i| f(&b[*at + i * size..*at + (i + 1) * size]))
        .collect();
    *at += n * size;
    v
}

fn sub(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn dot(a: [f64; 3], b: [f64; 3]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn cross(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
fn unit(a: [f64; 3]) -> [f64; 3] {
    let l = dot(a, a).sqrt();
    [a[0] / l, a[1] / l, a[2] / l]
}
/** Two unit vectors at right angles to unit n. */
fn basis(n: [f64; 3]) -> ([f64; 3], [f64; 3]) {
    let h = if n[0].abs() < 0.9 {
        [1.0, 0.0, 0.0]
    } else {
        [0.0, 1.0, 0.0]
    };
    let a = unit(cross(h, n));
    (a, cross(n, a))
}

// ---- Owen-scrambled Sobol (Burley 2020, "Practical Hash-based Owen Scrambling")
fn sobol(i: u32, dim: u32) -> u32 {
    let (mut x, mut v, mut i) = (0u32, 0x8000_0000u32, i);
    while i != 0 {
        if i & 1 != 0 {
            x ^= v;
        }
        i >>= 1;
        v = if dim == 0 { v >> 1 } else { v ^ (v >> 1) };
    }
    x
}
fn lk(mut x: u32, seed: u32) -> u32 {
    x ^= x.wrapping_mul(0x3d20_adea);
    x = x.wrapping_add(seed);
    x = x.wrapping_mul((seed >> 16) | 1);
    x ^= x.wrapping_mul(0x0552_6c56);
    x ^= x.wrapping_mul(0x53a2_2864);
    x
}
fn owen(x: u32, seed: u32) -> u32 {
    lk(x.reverse_bits(), seed).reverse_bits()
}
fn hash(mut x: u32) -> u32 {
    x ^= x >> 16;
    x = x.wrapping_mul(0x7feb_352d);
    x ^= x >> 15;
    x = x.wrapping_mul(0x846c_a68b);
    x ^ (x >> 16)
}
/** S points in [0,1)^2: shuffled index, dimensions 1 and 2, each scrambled with its own seed. */
fn points(s: u32, seed: u32) -> Vec<(f64, f64)> {
    (0..s)
        .map(|i| {
            let k = owen(i, hash(seed));
            let u = owen(sobol(k, 0), hash(seed ^ 0x9e37_79b9)) as f64 / 4294967296.0;
            let v = owen(sobol(k, 1), hash(seed ^ 0x7f4a_7c15)) as f64 / 4294967296.0;
            (u, v)
        })
        .collect()
}

fn main() {
    let path = std::env::args()
        .nth(1)
        .expect("usage: shadow-bench <file.bin>");
    let b = std::fs::read(&path).expect("read input");
    let mut at = 0usize;
    let u32le = |s: &[u8]| u32::from_le_bytes(s.try_into().unwrap());
    let head: Vec<u32> = rd(&b, &mut at, 4, u32le, 4);
    let (nv, nt, nodes, items) = (
        head[0] as usize,
        head[1] as usize,
        head[2] as usize,
        head[3] as usize,
    );
    let f64le = |s: &[u8]| f64::from_le_bytes(s.try_into().unwrap());
    let pos: Vec<f64> = rd(&b, &mut at, nv * 3, f64le, 8);
    let tri: Vec<u32> = rd(&b, &mut at, nt * 3, u32le, 4);
    let boxes: Vec<f64> = rd(&b, &mut at, nodes * 6, f64le, 8);
    let node: Vec<i32> = rd(
        &b,
        &mut at,
        nodes * 4,
        |s| i32::from_le_bytes(s.try_into().unwrap()),
        4,
    );
    let tv: Vec<f64> = rd(&b, &mut at, items * 9, f64le, 8);
    assert_eq!(at, b.len(), "input length");
    let tree = Tree {
        boxes: &boxes,
        node: &node,
        tv: &tv,
    };

    // ---- view: orthographic, az 45, el 30, fitted to the bounding box
    let p = |v: u32| {
        [
            pos[v as usize * 3],
            pos[v as usize * 3 + 1],
            pos[v as usize * 3 + 2],
        ]
    };
    let (mut lo, mut hi) = ([f64::MAX; 3], [f64::MIN; 3]);
    for v in 0..nv as u32 {
        let q = p(v);
        for k in 0..3 {
            lo[k] = lo[k].min(q[k]);
            hi[k] = hi[k].max(q[k]);
        }
    }
    let diag = dot(sub(hi, lo), sub(hi, lo)).sqrt();
    let c = [
        (lo[0] + hi[0]) / 2.0,
        (lo[1] + hi[1]) / 2.0,
        (lo[2] + hi[2]) / 2.0,
    ];
    let (az, el) = (45f64.to_radians(), 30f64.to_radians());
    let to_cam = [az.sin() * el.cos(), el.sin(), az.cos() * el.cos()];
    let right = unit(cross([0.0, 1.0, 0.0], to_cam));
    let up = cross(to_cam, right);
    let scale = (W as f64) * 0.9 / diag; // pixels per metre
    let mut depth = vec![f64::MIN; W * H];
    let mut id = vec![u32::MAX; W * H];
    for t in 0..nt {
        let v = [p(tri[t * 3]), p(tri[t * 3 + 1]), p(tri[t * 3 + 2])];
        let s: Vec<[f64; 3]> = v
            .iter()
            .map(|q| {
                let d = sub(*q, c);
                [
                    W as f64 / 2.0 + dot(d, right) * scale,
                    H as f64 / 2.0 - dot(d, up) * scale,
                    dot(d, to_cam),
                ]
            })
            .collect();
        let area =
            (s[1][0] - s[0][0]) * (s[2][1] - s[0][1]) - (s[2][0] - s[0][0]) * (s[1][1] - s[0][1]);
        if area.abs() < 1e-12 {
            continue;
        }
        let x0 = s
            .iter()
            .map(|q| q[0])
            .fold(f64::MAX, f64::min)
            .floor()
            .max(0.0) as usize;
        let x1 = (s.iter().map(|q| q[0]).fold(f64::MIN, f64::max).ceil() as usize).min(W - 1);
        let y0 = s
            .iter()
            .map(|q| q[1])
            .fold(f64::MAX, f64::min)
            .floor()
            .max(0.0) as usize;
        let y1 = (s.iter().map(|q| q[1]).fold(f64::MIN, f64::max).ceil() as usize).min(H - 1);
        for y in y0..=y1 {
            for x in x0..=x1 {
                let (px, py) = (x as f64 + 0.5, y as f64 + 0.5);
                let w0 = ((s[1][0] - px) * (s[2][1] - py) - (s[2][0] - px) * (s[1][1] - py)) / area;
                let w1 = ((s[2][0] - px) * (s[0][1] - py) - (s[0][0] - px) * (s[2][1] - py)) / area;
                let w2 = 1.0 - w0 - w1;
                if w0 < 0.0 || w1 < 0.0 || w2 < 0.0 {
                    continue;
                }
                let z = w0 * s[0][2] + w1 * s[1][2] + w2 * s[2][2];
                let i = y * W + x;
                if z > depth[i] {
                    depth[i] = z;
                    id[i] = t as u32;
                }
            }
        }
    }
    // covered pixels: surface point and the normal facing the camera
    let mut pts: Vec<([f64; 3], [f64; 3], u32)> = Vec::new();
    for y in 0..H {
        for x in 0..W {
            let i = y * W + x;
            if id[i] == u32::MAX {
                continue;
            }
            let t = id[i] as usize;
            let v = [p(tri[t * 3]), p(tri[t * 3 + 1]), p(tri[t * 3 + 2])];
            let mut n = unit(cross(sub(v[1], v[0]), sub(v[2], v[0])));
            if dot(n, to_cam) < 0.0 {
                n = [-n[0], -n[1], -n[2]];
            }
            let (sx, sy) = (
                (x as f64 + 0.5 - W as f64 / 2.0) / scale,
                (H as f64 / 2.0 - y as f64 - 0.5) / scale,
            );
            let q = [
                c[0] + right[0] * sx + up[0] * sy + to_cam[0] * depth[i],
                c[1] + right[1] * sx + up[1] * sy + to_cam[1] * depth[i],
                c[2] + right[2] * sx + up[2] * sy + to_cam[2] * depth[i],
            ];
            pts.push((q, n, i as u32));
        }
    }
    let covered = pts.len();
    let eps = diag * 1e-5;
    // key light from the upper front left of the camera (picture terms, as the sheet's default key)
    let key = unit([
        right[0] * -0.5 + up[0] * 0.7 + to_cam[0] * 0.5,
        right[1] * -0.5 + up[1] * 0.7 + to_cam[1] * 0.5,
        right[2] * -0.5 + up[2] * 0.7 + to_cam[2] * 0.5,
    ]);
    let (ka, kb) = basis(key);
    let turn = |i: u32| {
        let a = hash(i) as f64 / 4294967296.0 * std::f64::consts::TAU;
        (a.cos(), a.sin())
    };
    let frame =
        |o: [f64; 3], n: [f64; 3], a: [f64; 3], bb: [f64; 3], i: u32, out: &mut Vec<f64>| {
            let (cs, sn) = turn(i);
            out.extend_from_slice(&[o[0] + n[0] * eps, o[1] + n[1] * eps, o[2] + n[2] * eps]);
            out.extend_from_slice(&n);
            out.extend_from_slice(&a);
            out.extend_from_slice(&bb);
            out.extend_from_slice(&[cs, sn]);
        };
    // shadow frames: the light's own axes (n = key), only pixels facing the key
    let mut sh = Vec::new();
    for &(q, n, i) in &pts {
        if dot(n, key) > 0.0 {
            let o = [q[0] + n[0] * eps, q[1] + n[1] * eps, q[2] + n[2] * eps];
            frame(o, key, ka, kb, i, &mut sh);
        }
    }
    let lit = sh.len() / 14;
    // occlusion frames: the pixel's normal
    let mut ao = Vec::new();
    for &(q, n, i) in &pts {
        let (a, bb) = basis(n);
        frame(q, n, a, bb, i, &mut ao);
    }
    let half = 2f64.to_radians().tan();
    let mut rows = Vec::new();
    for kind in ["shadow", "occlusion"] {
        for s in [4u32, 16, 64] {
            let mut dirs = Vec::new();
            for (u, v) in points(s, if kind == "shadow" { 1 } else { 2 }) {
                let (r, ph) = (u.sqrt(), v * std::f64::consts::TAU);
                if kind == "shadow" {
                    // a disk of 2 degrees round the light, through the kernel's (a, b, n) frame
                    let d = unit([half * r * ph.cos(), half * r * ph.sin(), 1.0]);
                    dirs.extend_from_slice(&d);
                } else {
                    // cosine-weighted hemisphere
                    dirs.extend_from_slice(&[
                        r * ph.cos(),
                        r * ph.sin(),
                        (1.0 - u).max(0.0).sqrt(),
                    ]);
                }
            }
            let (frames, n, dist) = if kind == "shadow" {
                (&sh, lit, diag * 2.0)
            } else {
                (&ao, covered, diag / 10.0)
            };
            for threads in [1usize, 4, 24] {
                let mut open = vec![0u32; n];
                let mut ms = Vec::new();
                for _ in 0..5 {
                    let t0 = Instant::now();
                    occlusion_threads(&tree, frames, &dirs, dist, &mut open, threads);
                    ms.push(t0.elapsed().as_secs_f64() * 1000.0);
                }
                ms.sort_by(|a, b| a.partial_cmp(b).unwrap());
                let rays = n as u64 * s as u64;
                let blocked: u64 = rays - open.iter().map(|&x| x as u64).sum::<u64>();
                let p50 = ms[2];
                eprintln!("{kind} S={s} threads={threads}: p50 {p50:.1} ms");
                rows.push(format!(
                    "{{\"kind\":\"{kind}\",\"s\":{s},\"threads\":{threads},\"rays\":{rays},\"blocked\":{blocked},\"runs_ms\":[{}],\"p50_ms\":{p50:.3},\"p95_ms\":{:.3},\"mrays_s\":{:.3},\"ms_per_mp\":{:.3}}}",
                    ms.iter().map(|x| format!("{x:.3}")).collect::<Vec<_>>().join(","),
                    ms[4],
                    rays as f64 / (p50 / 1000.0) / 1e6,
                    p50 * 1e6 / covered as f64
                ));
            }
        }
    }
    println!(
        "{{\"width\":{W},\"height\":{H},\"covered\":{covered},\"lit\":{lit},\"diag_m\":{diag:.6},\"shadow_length_m\":{:.6},\"occlusion_length_m\":{:.6},\"rows\":[{}]}}",
        diag * 2.0,
        diag / 10.0,
        rows.join(",")
    );
}
