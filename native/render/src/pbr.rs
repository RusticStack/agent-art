//! Textures and environment (package B4): the mip chain and anisotropic sampling of the surface
//! maps, the environment prefilter (split sum: GGX levels, a cosine irradiance map, the DFG
//! table) and the per-pixel material of a textured or materials picture. Built to
//! `docs/plans/3d-replan/render-spec.md`.
//!
//! - Maps: RGBA bytes borrowed from the caller (level 0 is never copied); levels 1.. are box
//!   filtered, colour maps in linear light. Sampling is trilinear, anisotropic up to 8 taps along
//!   the footprint's major axis (the EXT_texture_filter_anisotropic rule), clamp or repeat.
//! - Environment: a cube of six faces, 256 px. Level k (256 >> k, k = 0..4) holds the GGX lobe at
//!   roughness k / 4 with N = V = R and NdotL weight (filtered importance sampling, 64 fixed
//!   samples); lookup LOD = 4 * roughness, no reflection bend, no pre-blur. Irradiance: a 32 px
//!   cosine-weighted mean of the radiance. DFG: 32 x 32 (NdotV, roughness), 128 fixed samples.
//!
//! Identity: `+ - * /`, `sqrt` and `libm` only; every texel and pixel independent of threads.

const PI: f64 = core::f64::consts::PI;

#[inline]
fn jmin(a: f64, b: f64) -> f64 {
    if a < b {
        a
    } else {
        b
    }
}
#[inline]
fn jmax(a: f64, b: f64) -> f64 {
    if a > b {
        a
    } else {
        b
    }
}
#[inline]
fn clamp01(x: f64) -> f64 {
    if x.is_nan() {
        0.0
    } else {
        jmin(jmax(x, 0.0), 1.0)
    }
}
#[inline]
pub fn dot(a: [f64; 3], b: [f64; 3]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
#[inline]
pub fn cross(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
#[inline]
pub fn norm(a: [f64; 3]) -> [f64; 3] {
    let l = (a[0] * a[0] + a[1] * a[1] + a[2] * a[2]).sqrt();
    if l > 0.0 {
        [a[0] / l, a[1] / l, a[2] / l]
    } else {
        [0.0, 0.0, 1.0]
    }
}

fn srgb_lut() -> [f64; 256] {
    let mut t = [0.0; 256];
    for (i, v) in t.iter_mut().enumerate() {
        let c = i as f64 / 255.0;
        *v = if c <= 0.04045 {
            c / 12.92
        } else {
            libm::pow((c + 0.055) / 1.055, 2.4)
        };
    }
    t
}
fn linear_to_byte(lut: &[f64; 256], x: f64) -> u8 {
    // the nearest byte by the table (monotone): binary search on midpoints
    let (mut lo, mut hi) = (0usize, 255usize);
    while lo < hi {
        let mid = (lo + hi).div_ceil(2);
        if (lut[mid] + lut[mid - 1]) * 0.5 <= x {
            lo = mid;
        } else {
            hi = mid - 1;
        }
    }
    lo as u8
}

// ---------------------------------------------------------------- maps

/// One surface map: level 0 borrowed, the smaller levels owned.
pub struct Map<'a> {
    base: &'a [u8],
    levels: Vec<(usize, usize, Vec<u8>)>,
    w: usize,
    h: usize,
    srgb: bool,
    repeat: bool,
}

impl<'a> Map<'a> {
    /// `data` is w x h RGBA rows, row 0 at v = 0. `srgb`: colour map (filtered in linear light).
    pub fn new(
        data: &'a [u8],
        w: usize,
        h: usize,
        srgb: bool,
        repeat: bool,
        lut: &[f64; 256],
    ) -> Map<'a> {
        let mut levels: Vec<(usize, usize, Vec<u8>)> = Vec::new();
        let (mut cw, mut ch) = (w, h);
        while cw > 1 || ch > 1 {
            let nw = (cw / 2).max(1);
            let nh = (ch / 2).max(1);
            let src: &[u8] = match levels.last() {
                Some(l) => &l.2,
                None => data,
            };
            let mut out = vec![0u8; nw * nh * 4];
            for y in 0..nh {
                for x in 0..nw {
                    let xs = [(2 * x).min(cw - 1), (2 * x + 1).min(cw - 1)];
                    let ys = [(2 * y).min(ch - 1), (2 * y + 1).min(ch - 1)];
                    for c in 0..4 {
                        let mut s = 0.0;
                        for yy in ys {
                            for xx in xs {
                                let b = src[(yy * cw + xx) * 4 + c];
                                s += if srgb && c < 3 {
                                    lut[b as usize]
                                } else {
                                    b as f64
                                };
                            }
                        }
                        s *= 0.25;
                        out[(y * nw + x) * 4 + c] = if srgb && c < 3 {
                            linear_to_byte(lut, s)
                        } else {
                            (s + 0.5).floor() as u8
                        };
                    }
                }
            }
            levels.push((nw, nh, out));
            cw = nw;
            ch = nh;
        }
        Map {
            base: data,
            levels,
            w,
            h,
            srgb,
            repeat,
        }
    }

    /// Bytes held beside the borrowed level 0.
    pub fn owned_bytes(&self) -> usize {
        self.levels.iter().map(|l| l.2.len()).sum()
    }

    fn level(&self, k: usize) -> (usize, usize, &[u8]) {
        if k == 0 {
            (self.w, self.h, self.base)
        } else {
            let l = &self.levels[k - 1];
            (l.0, l.1, &l.2)
        }
    }

    fn texel(&self, lut: &[f64; 256], d: &[u8], w: usize, x: usize, y: usize) -> [f64; 4] {
        let o = (y * w + x) * 4;
        if self.srgb {
            [
                lut[d[o] as usize],
                lut[d[o + 1] as usize],
                lut[d[o + 2] as usize],
                d[o + 3] as f64 / 255.0,
            ]
        } else {
            [
                d[o] as f64 / 255.0,
                d[o + 1] as f64 / 255.0,
                d[o + 2] as f64 / 255.0,
                d[o + 3] as f64 / 255.0,
            ]
        }
    }

    fn wrap(&self, i: i64, n: usize) -> usize {
        if self.repeat {
            let n = n as i64;
            (((i % n) + n) % n) as usize
        } else if i < 0 {
            0
        } else if i as usize >= n {
            n - 1
        } else {
            i as usize
        }
    }

    fn bilinear(&self, lut: &[f64; 256], k: usize, u: f64, v: f64) -> [f64; 4] {
        let (w, h, d) = self.level(k);
        let x = u * w as f64 - 0.5;
        let y = v * h as f64 - 0.5;
        let (x0, y0) = (x.floor(), y.floor());
        let (fx, fy) = (x - x0, y - y0);
        let (xi, yi) = (x0 as i64, y0 as i64);
        let a = self.texel(lut, d, w, self.wrap(xi, w), self.wrap(yi, h));
        let b = self.texel(lut, d, w, self.wrap(xi + 1, w), self.wrap(yi, h));
        let c = self.texel(lut, d, w, self.wrap(xi, w), self.wrap(yi + 1, h));
        let e = self.texel(lut, d, w, self.wrap(xi + 1, w), self.wrap(yi + 1, h));
        let mut o = [0.0; 4];
        for i in 0..4 {
            let t = a[i] + (b[i] - a[i]) * fx;
            let s = c[i] + (e[i] - c[i]) * fx;
            o[i] = t + (s - t) * fy;
        }
        o
    }

    fn trilinear(&self, lut: &[f64; 256], u: f64, v: f64, lod: f64) -> [f64; 4] {
        let top = self.levels.len() as f64;
        let lod = jmin(jmax(lod, 0.0), top);
        let k0 = lod.floor();
        let f = lod - k0;
        let a = self.bilinear(lut, k0 as usize, u, v);
        if f <= 0.0 || k0 >= top {
            return a;
        }
        let b = self.bilinear(lut, k0 as usize + 1, u, v);
        [
            a[0] + (b[0] - a[0]) * f,
            a[1] + (b[1] - a[1]) * f,
            a[2] + (b[2] - a[2]) * f,
            a[3] + (b[3] - a[3]) * f,
        ]
    }

    /// The map at (u, v) with the footprint of one pixel (uv change per pixel along x and y).
    pub fn sample(&self, lut: &[f64; 256], u: f64, v: f64, dx: [f64; 2], dy: [f64; 2]) -> [f64; 4] {
        let (w, h) = (self.w as f64, self.h as f64);
        let lx = ((dx[0] * w) * (dx[0] * w) + (dx[1] * h) * (dx[1] * h)).sqrt();
        let ly = ((dy[0] * w) * (dy[0] * w) + (dy[1] * h) * (dy[1] * h)).sqrt();
        let (pmax, pmin, axis) = if lx >= ly { (lx, ly, dx) } else { (ly, lx, dy) };
        if !(pmax > 0.0) {
            return self.bilinear(lut, 0, u, v);
        }
        let n = jmin((pmax / jmax(pmin, 1e-9)).ceil(), 8.0).max(1.0);
        let lod = libm::log2(pmax / n);
        let taps = n as usize;
        let mut acc = [0.0; 4];
        for i in 0..taps {
            let t = (i as f64 + 0.5) / n - 0.5;
            let s = self.trilinear(lut, u + axis[0] * t, v + axis[1] * t, lod);
            for c in 0..4 {
                acc[c] += s[c];
            }
        }
        [acc[0] / n, acc[1] / n, acc[2] / n, acc[3] / n]
    }
}

// ---------------------------------------------------------------- environment

/// Base cube size, prefiltered levels, irradiance size, DFG size.
pub const ENV_SIZE: usize = 256;
pub const ENV_LEVELS: usize = 5;
pub const IRR_SIZE: usize = 32;
pub const DFG_SIZE: usize = 32;
const PREFILTER_SAMPLES: u32 = 64;
const DFG_SAMPLES: u32 = 128;

/// Floats in a prefiltered environment: the levels, the irradiance cube, the DFG table.
pub fn env_len() -> usize {
    let mut n = 0;
    for k in 0..ENV_LEVELS {
        let s = ENV_SIZE >> k;
        n += 6 * s * s * 3;
    }
    n + 6 * IRR_SIZE * IRR_SIZE * 3 + DFG_SIZE * DFG_SIZE * 2
}

/// The direction of texel (x, y) of a face (a size-`s` face); the convention of `face_uv`.
pub fn texel_dir(face: usize, x: usize, y: usize, s: usize) -> [f64; 3] {
    let a = 2.0 * (x as f64 + 0.5) / s as f64 - 1.0;
    let b = 2.0 * (y as f64 + 0.5) / s as f64 - 1.0;
    norm(match face {
        0 => [1.0, -b, -a],
        1 => [-1.0, -b, a],
        2 => [a, 1.0, b],
        3 => [a, -1.0, -b],
        4 => [a, -b, 1.0],
        _ => [-a, -b, -1.0],
    })
}

/// Face and (u, v) in 0..1 of a direction.
fn face_uv(d: [f64; 3]) -> (usize, f64, f64) {
    let (ax, ay, az) = (d[0].abs(), d[1].abs(), d[2].abs());
    let (f, sc, tc, ma) = if ax >= ay && ax >= az {
        if d[0] > 0.0 {
            (0, -d[2], -d[1], ax)
        } else {
            (1, d[2], -d[1], ax)
        }
    } else if ay >= az {
        if d[1] > 0.0 {
            (2, d[0], d[2], ay)
        } else {
            (3, d[0], -d[2], ay)
        }
    } else if d[2] > 0.0 {
        (4, d[0], -d[1], az)
    } else {
        (5, -d[0], -d[1], az)
    };
    let ma = if ma > 0.0 { ma } else { 1.0 };
    (f, (sc / ma + 1.0) * 0.5, (tc / ma + 1.0) * 0.5)
}

/// Bilinear on one cube (6 faces of s x s rgb), clamped inside the face.
fn cube_bilinear(c: &[f32], s: usize, d: [f64; 3]) -> [f64; 3] {
    let (f, u, v) = face_uv(d);
    let x = jmin(jmax(u * s as f64 - 0.5, 0.0), (s - 1) as f64);
    let y = jmin(jmax(v * s as f64 - 0.5, 0.0), (s - 1) as f64);
    let (x0, y0) = (x.floor() as usize, y.floor() as usize);
    let (x1, y1) = ((x0 + 1).min(s - 1), (y0 + 1).min(s - 1));
    let (fx, fy) = (x - x0 as f64, y - y0 as f64);
    let at = |xx: usize, yy: usize, ch: usize| c[((f * s + yy) * s + xx) * 3 + ch] as f64;
    let mut o = [0.0; 3];
    for (ch, v) in o.iter_mut().enumerate() {
        let a = at(x0, y0, ch) + (at(x1, y0, ch) - at(x0, y0, ch)) * fx;
        let b = at(x0, y1, ch) + (at(x1, y1, ch) - at(x0, y1, ch)) * fx;
        *v = a + (b - a) * fy;
    }
    o
}

fn down(c: &[f32], s: usize) -> Vec<f32> {
    let n = s / 2;
    let mut o = vec![0f32; 6 * n * n * 3];
    for f in 0..6 {
        for y in 0..n {
            for x in 0..n {
                for ch in 0..3 {
                    let at = |xx: usize, yy: usize| c[((f * s + yy) * s + xx) * 3 + ch] as f64;
                    let v = (at(2 * x, 2 * y)
                        + at(2 * x + 1, 2 * y)
                        + at(2 * x, 2 * y + 1)
                        + at(2 * x + 1, 2 * y + 1))
                        * 0.25;
                    o[((f * n + y) * n + x) * 3 + ch] = v as f32;
                }
            }
        }
    }
    o
}

fn radical_inverse(i: u32) -> f64 {
    i.reverse_bits() as f64 / 4_294_967_296.0
}

/// GGX half vector in the frame (z = normal) for sample (u1, u2) at alpha `a`.
fn ggx_h(u1: f64, u2: f64, a: f64) -> [f64; 3] {
    let phi = 2.0 * PI * u1;
    let ct = ((1.0 - u2) / (1.0 + (a * a - 1.0) * u2)).sqrt();
    let st = jmax(1.0 - ct * ct, 0.0).sqrt();
    [st * libm::cos(phi), st * libm::sin(phi), ct]
}

fn frame(n: [f64; 3]) -> ([f64; 3], [f64; 3]) {
    let up = if n[2].abs() < 0.999 {
        [0.0, 0.0, 1.0]
    } else {
        [1.0, 0.0, 0.0]
    };
    let t = norm(cross(up, n));
    (t, cross(n, t))
}

fn chain_sample(chain: &[(usize, Vec<f32>)], d: [f64; 3], lod: f64) -> [f64; 3] {
    let top = (chain.len() - 1) as f64;
    let lod = jmin(jmax(lod, 0.0), top);
    let k = lod.floor();
    let f = lod - k;
    let a = cube_bilinear(&chain[k as usize].1, chain[k as usize].0, d);
    if f <= 0.0 || k >= top {
        return a;
    }
    let b = cube_bilinear(&chain[k as usize + 1].1, chain[k as usize + 1].0, d);
    [
        a[0] + (b[0] - a[0]) * f,
        a[1] + (b[1] - a[1]) * f,
        a[2] + (b[2] - a[2]) * f,
    ]
}

/// Runs `f(item, out_chunk)` over chunks of `per` floats, split over threads in contiguous runs.
fn par_chunks<F: Fn(usize, &mut [f32]) + Sync>(out: &mut [f32], per: usize, threads: usize, f: F) {
    let n = out.len() / per;
    let t = threads.max(1).min(n.max(1));
    if t <= 1 || cfg!(target_arch = "wasm32") {
        for (i, c) in out.chunks_mut(per).enumerate() {
            f(i, c);
        }
        return;
    }
    let run = n.div_ceil(t);
    std::thread::scope(|s| {
        for (k, chunk) in out.chunks_mut(run * per).enumerate() {
            let f = &f;
            s.spawn(move || {
                for (j, c) in chunk.chunks_mut(per).enumerate() {
                    f(k * run + j, c);
                }
            });
        }
    });
}

/// Smith height-correlated visibility.
fn vis_smith(nv: f64, nl: f64, a2: f64) -> f64 {
    let gv = nl * (nv * nv * (1.0 - a2) + a2).sqrt();
    let gl = nv * (nl * nl * (1.0 - a2) + a2).sqrt();
    if gv + gl > 0.0 {
        0.5 / (gv + gl)
    } else {
        0.0
    }
}

/// Prefilters a base cube (6 x 256 x 256 rgb, linear) into `out` (`env_len()` floats).
pub fn prefilter(base: &[f32], threads: usize, out: &mut [f32]) {
    let s0 = ENV_SIZE;
    let mut chain: Vec<(usize, Vec<f32>)> = vec![(s0, base.to_vec())];
    while chain.last().unwrap().0 > 1 {
        let (s, c) = chain.last().unwrap();
        let d = down(c, *s);
        chain.push((s / 2, d));
    }
    let mut at = 0;
    for k in 0..ENV_LEVELS {
        let s = s0 >> k;
        let len = 6 * s * s * 3;
        let dst = &mut out[at..at + len];
        if k == 0 {
            dst.copy_from_slice(base);
        } else {
            let r = k as f64 / (ENV_LEVELS - 1) as f64;
            let a = r * r;
            let a2 = a * a;
            let omega_p = 4.0 * PI / (6.0 * (s0 * s0) as f64);
            let chain = &chain;
            par_chunks(dst, s * 3, threads, |row, px| {
                let f = row / s;
                let y = row % s;
                for x in 0..s {
                    let n = texel_dir(f, x, y, s);
                    let (t, b) = frame(n);
                    let mut acc = [0.0; 3];
                    let mut wsum = 0.0;
                    for i in 0..PREFILTER_SAMPLES {
                        let u1 = (i as f64 + 0.5) / PREFILTER_SAMPLES as f64;
                        let u2 = radical_inverse(i);
                        let h = ggx_h(u1, u2, a);
                        let hw = [
                            t[0] * h[0] + b[0] * h[1] + n[0] * h[2],
                            t[1] * h[0] + b[1] * h[1] + n[1] * h[2],
                            t[2] * h[0] + b[2] * h[1] + n[2] * h[2],
                        ];
                        let nh = h[2];
                        let l = [
                            2.0 * nh * hw[0] - n[0],
                            2.0 * nh * hw[1] - n[1],
                            2.0 * nh * hw[2] - n[2],
                        ];
                        let nl = dot(n, l);
                        if nl <= 0.0 {
                            continue;
                        }
                        let dd = nh * nh * (a2 - 1.0) + 1.0;
                        let dist = a2 / (PI * dd * dd);
                        let pdf = dist / 4.0;
                        let omega_s = 1.0 / (PREFILTER_SAMPLES as f64 * jmax(pdf, 1e-12));
                        let lod = 0.5 * libm::log2(omega_s / omega_p) + 1.0;
                        let c = chain_sample(chain, l, lod);
                        for ch in 0..3 {
                            acc[ch] += c[ch] * nl;
                        }
                        wsum += nl;
                    }
                    for ch in 0..3 {
                        px[x * 3 + ch] = if wsum > 0.0 {
                            (acc[ch] / wsum) as f32
                        } else {
                            0.0
                        };
                    }
                }
            });
        }
        at += len;
    }
    // irradiance: the cosine-weighted mean of the 16 px level over the sphere
    let src = &chain[4];
    let ss = src.0;
    let mut dirs: Vec<([f64; 3], f64, [f64; 3])> = Vec::with_capacity(6 * ss * ss);
    for f in 0..6 {
        for y in 0..ss {
            for x in 0..ss {
                let a = 2.0 * (x as f64 + 0.5) / ss as f64 - 1.0;
                let b = 2.0 * (y as f64 + 0.5) / ss as f64 - 1.0;
                let q = 1.0 + a * a + b * b;
                let dw = 4.0 / ((ss * ss) as f64 * q * q.sqrt());
                let o = ((f * ss + y) * ss + x) * 3;
                dirs.push((
                    texel_dir(f, x, y, ss),
                    dw,
                    [src.1[o] as f64, src.1[o + 1] as f64, src.1[o + 2] as f64],
                ));
            }
        }
    }
    let irr_len = 6 * IRR_SIZE * IRR_SIZE * 3;
    {
        let dst = &mut out[at..at + irr_len];
        let dirs = &dirs;
        par_chunks(dst, IRR_SIZE * 3, threads, |row, px| {
            let f = row / IRR_SIZE;
            let y = row % IRR_SIZE;
            for x in 0..IRR_SIZE {
                let n = texel_dir(f, x, y, IRR_SIZE);
                let mut acc = [0.0; 3];
                let mut wsum = 0.0;
                for (d, dw, c) in dirs.iter() {
                    let cs = dot(n, *d);
                    if cs <= 0.0 {
                        continue;
                    }
                    let wgt = cs * dw;
                    for ch in 0..3 {
                        acc[ch] += c[ch] * wgt;
                    }
                    wsum += wgt;
                }
                for ch in 0..3 {
                    px[x * 3 + ch] = (acc[ch] / wsum) as f32;
                }
            }
        });
    }
    at += irr_len;
    // DFG: scale and bias of f0 per (NdotV, roughness)
    let dst = &mut out[at..at + DFG_SIZE * DFG_SIZE * 2];
    for j in 0..DFG_SIZE {
        let r = (j as f64 + 0.5) / DFG_SIZE as f64;
        let a = r * r;
        let a2 = a * a;
        for i in 0..DFG_SIZE {
            let nv = (i as f64 + 0.5) / DFG_SIZE as f64;
            let v = [(1.0 - nv * nv).sqrt(), 0.0, nv];
            let (mut sa, mut sb) = (0.0, 0.0);
            for k in 0..DFG_SAMPLES {
                let h = ggx_h((k as f64 + 0.5) / DFG_SAMPLES as f64, radical_inverse(k), a);
                let vh = dot(v, h);
                let l = [
                    2.0 * vh * h[0] - v[0],
                    2.0 * vh * h[1] - v[1],
                    2.0 * vh * h[2] - v[2],
                ];
                let nl = l[2];
                let nh = h[2];
                if nl <= 0.0 || vh <= 0.0 {
                    continue;
                }
                let g = vis_smith(nv, nl, a2) * 4.0 * nl * vh / nh;
                let x = 1.0 - vh;
                let fc = x * x * x * x * x;
                sa += (1.0 - fc) * g;
                sb += fc * g;
            }
            dst[(j * DFG_SIZE + i) * 2] = (sa / DFG_SAMPLES as f64) as f32;
            dst[(j * DFG_SIZE + i) * 2 + 1] = (sb / DFG_SAMPLES as f64) as f32;
        }
    }
}

/// A prefiltered environment, read from `prefilter`'s output.
pub struct Env<'a> {
    levels: Vec<&'a [f32]>,
    irr: &'a [f32],
    dfg: &'a [f32],
    /// World direction to the environment's own space (rows).
    rot: [f64; 9],
}

impl<'a> Env<'a> {
    pub fn new(data: &'a [f32], rot: [f64; 9]) -> Option<Env<'a>> {
        if data.len() != env_len() {
            return None;
        }
        let mut levels = Vec::new();
        let mut at = 0;
        for k in 0..ENV_LEVELS {
            let s = ENV_SIZE >> k;
            levels.push(&data[at..at + 6 * s * s * 3]);
            at += 6 * s * s * 3;
        }
        let irr = &data[at..at + 6 * IRR_SIZE * IRR_SIZE * 3];
        at += irr.len();
        Some(Env {
            levels,
            irr,
            dfg: &data[at..],
            rot,
        })
    }
    fn turn(&self, d: [f64; 3]) -> [f64; 3] {
        let r = &self.rot;
        [
            r[0] * d[0] + r[1] * d[1] + r[2] * d[2],
            r[3] * d[0] + r[4] * d[1] + r[5] * d[2],
            r[6] * d[0] + r[7] * d[1] + r[8] * d[2],
        ]
    }
    /// The prefiltered radiance toward `d` (world) at perceptual roughness `r`.
    pub fn radiance(&self, d: [f64; 3], r: f64) -> [f64; 3] {
        let d = self.turn(d);
        let lod = 4.0 * clamp01(r);
        let k = lod.floor();
        let f = lod - k;
        let ki = k as usize;
        let a = cube_bilinear(self.levels[ki], ENV_SIZE >> ki, d);
        if f <= 0.0 || ki + 1 >= ENV_LEVELS {
            return a;
        }
        let b = cube_bilinear(self.levels[ki + 1], ENV_SIZE >> (ki + 1), d);
        [
            a[0] + (b[0] - a[0]) * f,
            a[1] + (b[1] - a[1]) * f,
            a[2] + (b[2] - a[2]) * f,
        ]
    }
    /// Cosine-weighted mean radiance about the normal `n` (world).
    pub fn irradiance(&self, n: [f64; 3]) -> [f64; 3] {
        cube_bilinear(self.irr, IRR_SIZE, self.turn(n))
    }
    /// (scale, bias) of f0 at NdotV and perceptual roughness.
    pub fn dfg(&self, nv: f64, r: f64) -> (f64, f64) {
        let s = DFG_SIZE as f64;
        let x = jmin(jmax(nv * s - 0.5, 0.0), s - 1.0);
        let y = jmin(jmax(r * s - 0.5, 0.0), s - 1.0);
        let (x0, y0) = (x.floor() as usize, y.floor() as usize);
        let (x1, y1) = ((x0 + 1).min(DFG_SIZE - 1), (y0 + 1).min(DFG_SIZE - 1));
        let (fx, fy) = (x - x0 as f64, y - y0 as f64);
        let at = |xx: usize, yy: usize, c: usize| self.dfg[(yy * DFG_SIZE + xx) * 2 + c] as f64;
        let mut o = [0.0; 2];
        for (c, v) in o.iter_mut().enumerate() {
            let a = at(x0, y0, c) + (at(x1, y0, c) - at(x0, y0, c)) * fx;
            let b = at(x0, y1, c) + (at(x1, y1, c) - at(x0, y1, c)) * fx;
            *v = a + (b - a) * fy;
        }
        (o[0], o[1])
    }
}

// ---------------------------------------------------------------- materials

/// Numbers per material in `mats`.
pub const PER_MAT: usize = 17;

/// One material (layout of `mats`, PER_MAT numbers each): base source 0 (0 the triangle's
/// colour, 1 the base colour map times the colour, 2 the colour), colour rgb linear 1..4,
/// roughness 4, metalness 5, clear coat 6, its roughness 7, transmission 8, tint rgb linear
/// 9..12, emissive rgb linear times strength 12..15, environment strength 15, uses the maps 16.
/// A base source of 3 or 4 is 0 or 1 drawn as a pane: blended over what is behind at opacity
/// `1 - transmission` with its diffuse kept (the page's transparent glass regions).
#[derive(Clone, Copy, Debug)]
pub struct Mat {
    pub base_from: u8,
    pub colour: [f64; 3],
    pub roughness: f64,
    pub metalness: f64,
    pub clearcoat: f64,
    pub clearcoat_roughness: f64,
    pub transmission: f64,
    pub tint: [f64; 3],
    pub emissive: [f64; 3],
    pub env: f64,
    pub maps: bool,
    /// A see-through pane blended at `1 - transmission` (base source 3 or 4).
    pub pane: bool,
}

pub fn parse_mats(p: &[f64]) -> Result<Vec<Mat>, String> {
    if p.len() % PER_MAT != 0 || p.is_empty() {
        return Err(format!(
            "{} material numbers, not a positive multiple of {PER_MAT}",
            p.len()
        ));
    }
    Ok(p.chunks_exact(PER_MAT)
        .map(|m| Mat {
            base_from: if m[0] >= 3.0 {
                m[0] as u8 - 3
            } else {
                m[0] as u8
            },
            colour: [m[1], m[2], m[3]],
            roughness: m[4],
            metalness: m[5],
            clearcoat: m[6],
            clearcoat_roughness: m[7],
            transmission: m[8],
            tint: [m[9], m[10], m[11]],
            emissive: [m[12], m[13], m[14]],
            env: m[15],
            maps: m[16] != 0.0,
            pane: m[0] >= 3.0,
        })
        .collect())
}

/// Numbers in `extra` (layout in [`Extra::parse`]).
pub const EXTRA: usize = 37;

/// Settings of the surface beside the lit params.
#[derive(Clone, Debug)]
pub struct Extra {
    pub occlusion: f64,
    pub normal_y: f64,
    pub own_tangents: bool,
    pub repeat: bool,
    pub alpha_test: f64,
    pub env_rot: [f64; 9],
    pub env_on: bool,
    pub contact: Option<Contact>,
    /// (w, h) per map: base colour, metallic-roughness, emissive, normal (0 none).
    pub sizes: [(usize, usize); 4],
    /// The surround itself behind the model at this blur (0 sharp, 1 most), else the colour.
    pub backdrop_blur: Option<f64>,
    /// Above 0: the normal map slot holds a height map (R), drawn as three's bump at this scale.
    pub bump: f64,
}

/// The contact shadow under the model: a grid of opacities on the mat's plane.
#[derive(Clone, Copy, Debug)]
pub struct Contact {
    pub n: usize,
    pub origin: [f64; 3],
    pub u: [f64; 3],
    pub v: [f64; 3],
    pub cell: f64,
}

impl Extra {
    /// `extra`: occlusion strength 0, normal map y scale 1, own tangents 2, repeat 3, alpha test
    /// 4 (below 0: none), environment turn (world to its space, rows) 5..14, environment on 14,
    /// contact on 15, contact grid size 16, grid corner 17..20, grid x axis 20..23, grid y axis
    /// 23..26, cell 26 (metres), then (w, h) of four maps 27..35 (base colour, metallic-roughness,
    /// emissive, normal), backdrop 35 (0: the colour; else 1 + the surround's blur), bump scale 36 (0: the
    /// fourth map is a normal map; above 0 it is a height map).
    pub fn parse(p: &[f64]) -> Result<Extra, String> {
        if p.len() != EXTRA {
            return Err(format!("extra has {} numbers, not {EXTRA}", p.len()));
        }
        let v3 = |i: usize| [p[i], p[i + 1], p[i + 2]];
        let mut rot = [0.0; 9];
        rot.copy_from_slice(&p[5..14]);
        let mut sizes = [(0usize, 0usize); 4];
        for (k, s) in sizes.iter_mut().enumerate() {
            *s = (p[27 + k * 2] as usize, p[28 + k * 2] as usize);
        }
        Ok(Extra {
            occlusion: p[0],
            normal_y: p[1],
            own_tangents: p[2] != 0.0,
            repeat: p[3] != 0.0,
            alpha_test: p[4],
            env_rot: rot,
            env_on: p[14] != 0.0,
            contact: if p[15] != 0.0 {
                Some(Contact {
                    n: p[16] as usize,
                    origin: v3(17),
                    u: norm(v3(20)),
                    v: norm(v3(23)),
                    cell: p[26],
                })
            } else {
                None
            },
            sizes,
            backdrop_blur: if p[35] > 0.0 { Some(p[35] - 1.0) } else { None },
            bump: p[36],
        })
    }
}

impl Contact {
    /// Bilinear opacity at a point of the mat (pixel centres at +0.5, edges clamped).
    pub fn at(&self, grid: &[f32], p: [f64; 3]) -> f64 {
        let d = [
            p[0] - self.origin[0],
            p[1] - self.origin[1],
            p[2] - self.origin[2],
        ];
        let x = dot(d, self.u) / self.cell - 0.5;
        let y = dot(d, self.v) / self.cell - 0.5;
        let n = self.n as f64;
        if x < -1.0 || y < -1.0 || x > n || y > n {
            return 0.0;
        }
        let x = jmin(jmax(x, 0.0), n - 1.0);
        let y = jmin(jmax(y, 0.0), n - 1.0);
        let (x0, y0) = (x.floor() as usize, y.floor() as usize);
        let (x1, y1) = ((x0 + 1).min(self.n - 1), (y0 + 1).min(self.n - 1));
        let (fx, fy) = (x - x0 as f64, y - y0 as f64);
        let g = |xx: usize, yy: usize| grid[yy * self.n + xx] as f64;
        let a = g(x0, y0) + (g(x1, y0) - g(x0, y0)) * fx;
        let b = g(x0, y1) + (g(x1, y1) - g(x0, y1)) * fx;
        a + (b - a) * fy
    }
}

/// The surface of a textured or materials picture.
pub struct Surface<'a> {
    pub uv: &'a [f64],
    pub tan: &'a [f64],
    pub mat_of: &'a [u32],
    pub mats: Vec<Mat>,
    pub extra: Extra,
    pub base: Option<Map<'a>>,
    pub mr: Option<Map<'a>>,
    pub emissive: Option<Map<'a>>,
    pub normal: Option<Map<'a>>,
    pub env: Option<Env<'a>>,
    pub contact: &'a [f32],
    /// The triangle of each shadow tree item (empty: the shadow rays see whole triangles).
    pub shadow_of: &'a [i32],
    pub lut: [f64; 256],
}

/// Inputs of a surface, as the exports take them.
pub struct SurfaceIn<'a> {
    pub uv: &'a [f64],
    pub tan: &'a [f64],
    pub mat_of: &'a [u32],
    pub mats: &'a [f64],
    pub extra: &'a [f64],
    pub maps: [&'a [u8]; 4],
    pub env: &'a [f32],
    pub contact: &'a [f32],
    pub shadow_of: &'a [i32],
}

impl<'a> Surface<'a> {
    pub fn build(s: SurfaceIn<'a>, nt: usize) -> Result<Surface<'a>, String> {
        let extra = Extra::parse(s.extra)?;
        let mats = parse_mats(s.mats)?;
        if !s.uv.is_empty() && s.uv.len() != nt * 6 {
            return Err(format!(
                "{} uv numbers for {nt} triangles (6 each)",
                s.uv.len()
            ));
        }
        if !s.tan.is_empty() && s.tan.len() != nt * 12 {
            return Err(format!(
                "{} tangent numbers for {nt} triangles (12 each)",
                s.tan.len()
            ));
        }
        if !s.mat_of.is_empty() && s.mat_of.len() != nt {
            return Err(format!(
                "{} material indices for {nt} triangles",
                s.mat_of.len()
            ));
        }
        if let Some(m) = s.mat_of.iter().find(|&&m| m as usize >= mats.len()) {
            return Err(format!("material index {m} past {} materials", mats.len()));
        }
        let lut = srgb_lut();
        let mut maps: [Option<Map<'a>>; 4] = [None, None, None, None];
        for (k, slot) in maps.iter_mut().enumerate() {
            let (w, h) = extra.sizes[k];
            let d = s.maps[k];
            if d.is_empty() {
                continue;
            }
            if w == 0 || h == 0 || d.len() != w * h * 4 {
                return Err(format!("map {k}: {} bytes for {w} x {h} RGBA", d.len()));
            }
            if s.uv.is_empty() {
                return Err("maps without uv".into());
            }
            *slot = Some(Map::new(d, w, h, k == 0 || k == 2, extra.repeat, &lut));
        }
        let env = if extra.env_on {
            Some(Env::new(s.env, extra.env_rot).ok_or_else(|| {
                format!("environment of {} floats, not {}", s.env.len(), env_len())
            })?)
        } else {
            None
        };
        if let Some(c) = extra.contact {
            if s.contact.len() != c.n * c.n {
                return Err(format!(
                    "contact grid of {} for {} a side",
                    s.contact.len(),
                    c.n
                ));
            }
        }
        let [base, mr, emissive, normal] = maps;
        Ok(Surface {
            uv: s.uv,
            tan: s.tan,
            mat_of: s.mat_of,
            mats,
            extra,
            base,
            mr,
            emissive,
            normal,
            env,
            contact: s.contact,
            shadow_of: s.shadow_of,
            lut,
        })
    }

    pub fn mat(&self, t: usize) -> &Mat {
        let i = if self.mat_of.is_empty() {
            0
        } else {
            self.mat_of[t] as usize
        };
        &self.mats[i]
    }

    /// Only the mat's contact shadow is new: the solid parts shade as the lit pass does.
    pub fn plain(&self) -> bool {
        self.env.is_none()
            && self.base.is_none()
            && self.mr.is_none()
            && self.emissive.is_none()
            && self.normal.is_none()
            && self.mats.len() == 1
            && self.mats[0].base_from == 0
            && self.mats[0].clearcoat == 0.0
            && self.mats[0].transmission == 0.0
            && self.mats[0].emissive == [0.0; 3]
    }

    /// A stated cut-out: the shadow rays pass where the base colour's alpha is under the test.
    pub fn cuts_shadows(&self) -> bool {
        self.extra.alpha_test >= 0.0 && self.base.is_some() && !self.shadow_of.is_empty()
    }

    /// Whether shadow tree item item stops a ray at its barycentrics (u, v) (corners b, c).
    pub fn blocks(&self, item: usize, u: f64, v: f64) -> bool {
        let t = self.shadow_of[item] as usize;
        let m = self.mat(t);
        let (Some(b), true) = (&self.base, m.maps) else {
            return true;
        };
        let q = t * 6;
        let w = [1.0 - u - v, u, v];
        let su = self.uv[q] * w[0] + self.uv[q + 2] * w[1] + self.uv[q + 4] * w[2];
        let sv = self.uv[q + 1] * w[0] + self.uv[q + 3] * w[1] + self.uv[q + 5] * w[2];
        b.sample(&self.lut, su, sv, [0.0; 2], [0.0; 2])[3] >= self.extra.alpha_test
    }

    pub fn is_glass(&self, t: usize) -> bool {
        self.mat(t).transmission > 0.0
    }

    /// Bytes owned beside the borrowed maps (mip levels).
    pub fn owned_bytes(&self) -> usize {
        [&self.base, &self.mr, &self.emissive, &self.normal]
            .iter()
            .map(|m| m.as_ref().map(|m| m.owned_bytes()).unwrap_or(0))
            .sum()
    }
}

/// What the surface gives at one sample: the shading inputs.
pub struct Point {
    pub base: [f64; 3],
    pub alpha: f64,
    pub roughness: f64,
    pub metalness: f64,
    pub ao: f64,
    pub n: [f64; 3],
    pub emissive: [f64; 3],
}

/// Screen-space derivatives of one sample: position and uv per pixel along x and up (GL's dFdy).
pub struct Deriv {
    pub dpdx: [f64; 3],
    pub dpdy: [f64; 3],
    pub duvdx: [f64; 2],
    pub duvdy: [f64; 2],
}

impl<'a> Surface<'a> {
    /// The material inputs of triangle `t` at barycentrics (wa, wb, wc), shading normal `n`
    /// (already turned toward the eye), `front` false when the face is seen from behind.
    #[allow(clippy::too_many_arguments)]
    pub fn point(
        &self,
        t: usize,
        w: [f64; 3],
        n: [f64; 3],
        front: bool,
        col: [f64; 3],
        d: &Deriv,
    ) -> Point {
        let m = self.mat(t);
        let mut base = match m.base_from {
            0 => col,
            _ => m.colour,
        };
        let mut alpha = 1.0;
        let mut roughness = m.roughness;
        let mut metalness = m.metalness;
        let mut ao = 1.0;
        let mut nn = n;
        let mut emissive = m.emissive;
        if m.maps && !self.uv.is_empty() {
            let q = t * 6;
            let u = self.uv[q] * w[0] + self.uv[q + 2] * w[1] + self.uv[q + 4] * w[2];
            let v = self.uv[q + 1] * w[0] + self.uv[q + 3] * w[1] + self.uv[q + 5] * w[2];
            // the footprint: a pixel along x and along image rows (dFdy is up)
            let fx = d.duvdx;
            let fy = d.duvdy;
            if let Some(b) = &self.base {
                let s = b.sample(&self.lut, u, v, fx, fy);
                if m.base_from == 1 {
                    base = [s[0] * base[0], s[1] * base[1], s[2] * base[2]];
                }
                alpha = s[3];
            }
            if let Some(mr) = &self.mr {
                let s = mr.sample(&self.lut, u, v, fx, fy);
                roughness *= s[1];
                metalness *= s[2];
                if self.extra.occlusion > 0.0 {
                    ao = (s[0] - 1.0) * self.extra.occlusion + 1.0;
                }
            }
            if let Some(e) = &self.emissive {
                let s = e.sample(&self.lut, u, v, fx, fy);
                emissive = [s[0] * emissive[0], s[1] * emissive[1], s[2] * emissive[2]];
            }
            if let (Some(hm), true) = (&self.normal, self.extra.bump > 0.0) {
                // three's bump map (Mikkelsen's surface gradient, forward differences over one
                // pixel along x and up, the sigma vectors normalised)
                let k = self.extra.bump;
                let h0 = k * hm.sample(&self.lut, u, v, fx, fy)[0];
                let hx = k * hm.sample(&self.lut, u + fx[0], v + fx[1], fx, fy)[0] - h0;
                let hy = k * hm.sample(&self.lut, u + fy[0], v + fy[1], fx, fy)[0] - h0;
                let face = if front { 1.0 } else { -1.0 };
                let sx = norm(d.dpdx);
                let sy = norm(d.dpdy);
                let r1 = cross(sy, n);
                let r2 = cross(n, sx);
                let det = dot(sx, r1) * face;
                let sg = if det > 0.0 {
                    1.0
                } else if det < 0.0 {
                    -1.0
                } else {
                    0.0
                };
                let ad = det.abs();
                let g = [
                    ad * n[0] - sg * (hx * r1[0] + hy * r2[0]),
                    ad * n[1] - sg * (hx * r1[1] + hy * r2[1]),
                    ad * n[2] - sg * (hx * r1[2] + hy * r2[2]),
                ];
                if dot(g, g) > 0.0 {
                    nn = norm(g);
                }
            } else if let Some(nm) = &self.normal {
                let s = nm.sample(&self.lut, u, v, fx, fy);
                let mut tn = [
                    s[0] * 2.0 - 1.0,
                    (s[1] * 2.0 - 1.0) * self.extra.normal_y,
                    s[2] * 2.0 - 1.0,
                ];
                let face = if front { 1.0 } else { -1.0 };
                let (tv, bv) = if self.extra.own_tangents && !self.tan.is_empty() {
                    let q = t * 12;
                    let tg = [
                        self.tan[q] * w[0] + self.tan[q + 4] * w[1] + self.tan[q + 8] * w[2],
                        self.tan[q + 1] * w[0] + self.tan[q + 5] * w[1] + self.tan[q + 9] * w[2],
                        self.tan[q + 2] * w[0] + self.tan[q + 6] * w[1] + self.tan[q + 10] * w[2],
                    ];
                    let sw = self.tan[q + 3];
                    // glTF: B = cross(N, T) w with the surface normal; seen from behind, T, B
                    // and N all turn (three's faceDirection). `n` is already turned, so the
                    // bitangent comes from the unturned tangent.
                    let tg = norm(tg);
                    let bt = cross(n, tg);
                    (
                        [tg[0] * face, tg[1] * face, tg[2] * face],
                        [bt[0] * sw, bt[1] * sw, bt[2] * sw],
                    )
                } else {
                    // three's perturbNormal2Arb: the cotangent frame from screen derivatives
                    let q1p = cross(d.dpdy, n);
                    let q0p = cross(n, d.dpdx);
                    let tt = [
                        q1p[0] * d.duvdx[0] + q0p[0] * d.duvdy[0],
                        q1p[1] * d.duvdx[0] + q0p[1] * d.duvdy[0],
                        q1p[2] * d.duvdx[0] + q0p[2] * d.duvdy[0],
                    ];
                    let bb = [
                        q1p[0] * d.duvdx[1] + q0p[0] * d.duvdy[1],
                        q1p[1] * d.duvdx[1] + q0p[1] * d.duvdy[1],
                        q1p[2] * d.duvdx[1] + q0p[2] * d.duvdy[1],
                    ];
                    let det = jmax(dot(tt, tt), dot(bb, bb));
                    let sc = if det == 0.0 { 0.0 } else { face / det.sqrt() };
                    (
                        [tt[0] * sc, tt[1] * sc, tt[2] * sc],
                        [bb[0] * sc, bb[1] * sc, bb[2] * sc],
                    )
                };
                if tn[2].is_nan() {
                    tn = [0.0, 0.0, 1.0];
                }
                nn = norm([
                    tv[0] * tn[0] + bv[0] * tn[1] + n[0] * tn[2],
                    tv[1] * tn[0] + bv[1] * tn[1] + n[1] * tn[2],
                    tv[2] * tn[0] + bv[2] * tn[1] + n[2] * tn[2],
                ]);
            }
        }
        Point {
            base,
            alpha,
            roughness: clamp01(roughness),
            metalness: clamp01(metalness),
            ao,
            n: nn,
            emissive,
        }
    }
}

/// Indirect light of the environment for one point (three's physical model, Fdez-Aguera
/// multi-scatter on the specular): (diffuse part, specular part), both times `strength`.
pub fn env_light(
    env: &Env,
    n: [f64; 3],
    v: [f64; 3],
    diff: [f64; 3],
    f0: [f64; 3],
    r: f64,
    strength: f64,
) -> ([f64; 3], [f64; 3]) {
    let nv = clamp01(dot(n, v));
    let rr = [
        2.0 * dot(n, v) * n[0] - v[0],
        2.0 * dot(n, v) * n[1] - v[1],
        2.0 * dot(n, v) * n[2] - v[2],
    ];
    let pre = env.radiance(rr, r);
    let irr = env.irradiance(n);
    let (a, b) = env.dfg(nv, r);
    let ess = a + b;
    let ems = 1.0 - ess;
    let mut dpart = [0.0; 3];
    let mut spart = [0.0; 3];
    for c in 0..3 {
        let fss = f0[c] * a + b;
        let favg = f0[c] + (1.0 - f0[c]) / 21.0;
        let fms = fss * favg / (1.0 - ems * favg);
        let multi = fms * ems;
        spart[c] = (pre[c] * fss + multi * irr[c]) * strength;
        dpart[c] = diff[c] * (1.0 - (fss + multi)) * irr[c] * strength;
    }
    (dpart, spart)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cube_directions_round_trip() {
        for f in 0..6 {
            for (x, y) in [(0, 0), (7, 3), (15, 15)] {
                let d = texel_dir(f, x, y, 16);
                let (g, u, v) = face_uv(d);
                assert_eq!(g, f);
                assert!((u * 16.0 - 0.5 - x as f64).abs() < 1e-9);
                assert!((v * 16.0 - 0.5 - y as f64).abs() < 1e-9);
            }
        }
    }

    #[test]
    fn constant_environment_stays_constant() {
        let base = vec![0.5f32; 6 * ENV_SIZE * ENV_SIZE * 3];
        let mut out = vec![0f32; env_len()];
        prefilter(&base, 4, &mut out);
        let e = Env::new(&out, [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]).unwrap();
        for r in [0.0, 0.3, 0.7, 1.0] {
            let c = e.radiance(norm([0.3, 0.5, -0.8]), r);
            assert!((c[0] - 0.5).abs() < 1e-4, "{r} {c:?}");
        }
        let i = e.irradiance([0.0, 1.0, 0.0]);
        assert!((i[0] - 0.5).abs() < 1e-4);
        // white furnace of the DFG: scale + bias below 1, about 1 when smooth
        let (a, b) = e.dfg(0.9, 0.1);
        assert!(a + b > 0.9 && a + b <= 1.01, "{a} {b}");
    }

    #[test]
    fn mips_of_a_flat_map_are_flat() {
        let lut = srgb_lut();
        let d = vec![128u8; 8 * 4 * 4];
        let m = Map::new(&d, 8, 4, true, false, &lut);
        let s = m.sample(&lut, 0.4, 0.6, [0.3, 0.0], [0.0, 0.05]);
        assert!((s[0] - lut[128]).abs() < 1e-3, "{s:?}");
    }
}
