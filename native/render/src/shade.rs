//! The lit pass (package B3): clay and colour pictures with direct light, a sky and ground
//! ambient, ray-cast shadows, four antialias samples, the resolve, the tone curve and crease
//! lines. Built to `docs/plans/3d-replan/render-spec.md`.
//!
//! - Coverage: four id passes of `raster.rs`, one per sample of the standard table, each a
//!   sub-pixel shift of the projection. The hit point of a sample is the camera ray through it
//!   cut with its triangle's plane, so shading reads exact positions and corner normals.
//! - Direct light: glTF 2.0 Appendix B. Diffuse `(1 - F) c / pi`, GGX with `alpha = r^2`
//!   (perceptual roughness floored at 0.0525), Smith height-correlated visibility, Schlick
//!   Fresnel, `f0 = 0.04` for dielectrics. Light intensity without pi.
//! - Ambient: the sky and ground light (three.js `HemisphereLight`), Lambert only. No
//!   environment reflection in this package (B4).
//! - Shadows: rays through the kernels' occlusion walk (`kernels::occl`, unchanged) in a cone
//!   toward each shadowed light. Directions are Owen-scrambled Sobol points (dimensions 1 and 2,
//!   own integer code after Burley 2020), scrambled per light, turned per pixel by a hashed
//!   angle; each of the four samples of a pixel takes its own quarter of the S points.
//! - Resolve: the mean of the four samples in linear light (or of encoded values, one flag),
//!   then the tone curve, then sRGB with round to nearest.
//!
//! Identity: every float operation is `+ - * /`, `sqrt` or `libm`; sums run in a fixed order;
//! pixels are independent, so the thread count does not change a byte.

use crate::edges::{offset_depth, visible_lines};
use crate::pbr::{self, Deriv, Surface};
use crate::raster::{self, Cull, Draw, Scene};
use kernels::occl::Tree;

/// The standard four-sample table (Vulkan, D3D11, Metal), image rows, from the pixel's corner.
pub const SAMPLES: [[f64; 2]; 4] = [
    [0.375, 0.125],
    [0.875, 0.375],
    [0.125, 0.625],
    [0.625, 0.875],
];
/// Roughness floor for direct highlights (as `surface/hardkey.ts`).
pub const ROUGH_FLOOR: f64 = 0.0525;
/// Numbers in `params` before the lights.
pub const HEAD: usize = 33;
/// Numbers per light in `params`.
pub const PER_LIGHT: usize = 7;
const PI: f64 = core::f64::consts::PI;

#[inline]
fn jmin(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a < b {
        a
    } else {
        b
    }
}
#[inline]
fn jmax(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a > b {
        a
    } else {
        b
    }
}
#[inline]
fn clamp01(x: f64) -> f64 {
    jmin(jmax(x, 0.0), 1.0)
}
#[inline]
fn dot(a: [f64; 3], b: [f64; 3]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
#[inline]
fn sub(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
#[inline]
fn cross(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
#[inline]
fn norm(a: [f64; 3]) -> [f64; 3] {
    let l = (a[0] * a[0] + a[1] * a[1] + a[2] * a[2]).sqrt();
    if l > 0.0 {
        [a[0] / l, a[1] / l, a[2] / l]
    } else {
        [0.0, 0.0, 1.0]
    }
}

/// One directional light: direction toward the light, linear colour times intensity.
#[derive(Clone, Copy, Debug)]
pub struct Light {
    pub dir: [f64; 3],
    pub col: [f64; 3],
    pub shadow: bool,
}

/// The settings of one lit picture, read from `params` (layout in [`Lit::parse`]).
#[derive(Clone, Debug)]
pub struct Lit {
    pub background: [f64; 3],
    pub roughness: f64,
    pub metalness: f64,
    pub up: [f64; 3],
    pub sky: [f64; 3],
    pub ground: [f64; 3],
    /// Knee of the roll-off curve; below 0: none (clip at white).
    pub tone: f64,
    pub samples: usize,
    pub tan_cone: f64,
    pub dist: f64,
    pub bias: f64,
    /// A shadow catcher: point, normal, opacity (darkness of a full shadow).
    pub mat: Option<([f64; 3], [f64; 3], f64)>,
    pub line_alpha: f64,
    pub line_col: [f64; 3],
    pub encoded_resolve: bool,
    pub lights: Vec<Light>,
}

impl Lit {
    /// `params`: background rgb (linear) 0..3, roughness 3, metalness 4, up 5..8, sky 8..11,
    /// ground 11..14 (linear times intensity), tone knee 14 (-1 none), light count 15, shadow
    /// samples per pixel 16 (a multiple of 4; 0 none), cone tangent 17, ray length 18, ray
    /// origin offset 19, mat on 20, mat point 21..24, mat normal 24..27, mat opacity 27, line
    /// opacity 28, line colour (sRGB 0..1) 29..32, encoded resolve 32; then per light: direction
    /// toward it 3, linear colour times intensity 3, casts shadows 1.
    pub fn parse(p: &[f64]) -> Result<Lit, String> {
        if p.len() < HEAD {
            return Err(format!(
                "params has {} numbers, not at least {HEAD}",
                p.len()
            ));
        }
        let n = p[15] as usize;
        if p.len() != HEAD + n * PER_LIGHT {
            return Err(format!("params has {} numbers for {n} lights", p.len()));
        }
        let v3 = |i: usize| [p[i], p[i + 1], p[i + 2]];
        let samples = p[16] as usize;
        if samples % 4 != 0 {
            return Err(format!("shadow samples {samples} is not a multiple of 4"));
        }
        let lights = (0..n)
            .map(|k| {
                let o = HEAD + k * PER_LIGHT;
                Light {
                    dir: norm(v3(o)),
                    col: v3(o + 3),
                    shadow: p[o + 6] != 0.0,
                }
            })
            .collect();
        Ok(Lit {
            background: v3(0),
            roughness: p[3],
            metalness: p[4],
            up: norm(v3(5)),
            sky: v3(8),
            ground: v3(11),
            tone: p[14],
            samples,
            tan_cone: p[17],
            dist: p[18],
            bias: p[19],
            mat: if p[20] != 0.0 {
                Some((v3(21), norm(v3(24)), p[27]))
            } else {
                None
            },
            line_alpha: p[28],
            line_col: v3(29),
            encoded_resolve: p[32] != 0.0,
            lights,
        })
    }
}

/// The mesh of one lit picture, in world (camera-turned) coordinates.
pub struct Mesh<'a> {
    pub pos: &'a [f64],
    pub tri: &'a [u32],
    /// Corner normals, 9 numbers per triangle.
    pub nrm: &'a [f64],
    /// Linear base colour, 3 numbers per triangle.
    pub col: &'a [f64],
    /// Crease lines: segments as pairs of points (6 numbers each).
    pub lines: &'a [f64],
}

/// Checks the arrays of a lit picture; a message naming the first bad one.
pub fn check(
    m: &Mesh,
    vp: usize,
    tree: Option<&Tree>,
    w: u32,
    h: u32,
    out: usize,
) -> Result<(), String> {
    let nv = m.pos.len() / 3;
    let nt = m.tri.len() / 3;
    if m.pos.len() % 3 != 0 || m.tri.len() % 3 != 0 {
        return Err("positions or triangles not in threes".into());
    }
    if vp != 16 {
        return Err(format!("view_proj has {vp} numbers, not 16"));
    }
    if m.nrm.len() != nt * 9 {
        return Err(format!(
            "{} normal numbers for {nt} triangles (9 each)",
            m.nrm.len()
        ));
    }
    if m.col.len() != nt * 3 {
        return Err(format!(
            "{} colour numbers for {nt} triangles (3 each)",
            m.col.len()
        ));
    }
    if m.lines.len() % 6 != 0 {
        return Err(format!(
            "{} line numbers, not pairs of points",
            m.lines.len()
        ));
    }
    if let Some(v) = m.tri.iter().find(|&&v| v as usize >= nv) {
        return Err(format!("vertex index {v} past {nv} vertices"));
    }
    if let Some(t) = tree {
        if t.boxes.len() % 6 != 0 || t.node.len() % 4 != 0 || t.tv.len() % 9 != 0 {
            return Err("shadow tree arrays have the wrong lengths".into());
        }
        if t.node.is_empty() {
            return Err("shadow tree has no nodes".into());
        }
    }
    if out != w as usize * h as usize * 4 {
        return Err(format!("output of {out} bytes for {w} x {h} RGBA"));
    }
    Ok(())
}

/// Inverse of a column-major 4x4 by cofactors, in one fixed order. Zeros when singular.
pub fn invert(m: &[f64]) -> [f64; 16] {
    let a = |c: usize, r: usize| m[c * 4 + r];
    let mut inv = [0.0f64; 16];
    // cofactor C(r, c) of the row-major matrix M[r][c] = a(c, r)
    for r in 0..4 {
        for c in 0..4 {
            let rows: Vec<usize> = (0..4).filter(|&i| i != r).collect();
            let cols: Vec<usize> = (0..4).filter(|&i| i != c).collect();
            let e = |i: usize, j: usize| a(cols[j], rows[i]);
            let d = e(0, 0) * (e(1, 1) * e(2, 2) - e(1, 2) * e(2, 1))
                - e(0, 1) * (e(1, 0) * e(2, 2) - e(1, 2) * e(2, 0))
                + e(0, 2) * (e(1, 0) * e(2, 1) - e(1, 1) * e(2, 0));
            let s = if (r + c) % 2 == 0 { d } else { -d };
            // inverse[c][r] (row-major) = C(r, c) / det; column-major index of row c, column r
            inv[r * 4 + c] = s;
        }
    }
    let det = a(0, 0) * inv[0] + a(1, 0) * inv[1] + a(2, 0) * inv[2] + a(3, 0) * inv[3];
    if det == 0.0 || det.is_nan() {
        return [0.0; 16];
    }
    for v in inv.iter_mut() {
        *v /= det;
    }
    inv
}

#[inline]
fn unproject(inv: &[f64; 16], x: f64, y: f64, z: f64) -> [f64; 3] {
    let mut o = [0.0; 4];
    for (r, v) in o.iter_mut().enumerate() {
        *v = inv[r] * x + inv[4 + r] * y + inv[8 + r] * z + inv[12 + r];
    }
    [o[0] / o[3], o[1] / o[3], o[2] / o[3]]
}

// ---- sample points: Sobol dimensions 1 and 2, Owen-scrambled (Burley 2020, hash-based)

#[inline]
fn hash32(mut x: u32) -> u32 {
    // lowbias32 (Wellons)
    x ^= x >> 16;
    x = x.wrapping_mul(0x7feb_352d);
    x ^= x >> 15;
    x = x.wrapping_mul(0x846c_a68b);
    x ^= x >> 16;
    x
}
#[inline]
fn laine_karras(mut x: u32, seed: u32) -> u32 {
    x = x.wrapping_add(seed);
    x ^= x.wrapping_mul(0x6c50_b47c);
    x ^= x.wrapping_mul(0xb82f_1e52);
    x ^= x.wrapping_mul(0xc7af_e638);
    x ^= x.wrapping_mul(0x8d22_f6e6);
    x
}
#[inline]
fn owen(x: u32, seed: u32) -> u32 {
    laine_karras(x.reverse_bits(), seed).reverse_bits()
}
fn sobol2(i: u32) -> (u32, u32) {
    let x = i.reverse_bits();
    let mut v = 1u32 << 31;
    let mut y = 0u32;
    for b in 0..32 {
        if (i >> b) & 1 == 1 {
            y ^= v;
        }
        v ^= v >> 1;
    }
    (x, y)
}
const U32_TO_UNIT: f64 = 1.0 / 4_294_967_296.0;

/// The S cone directions of one light in its own frame (z toward the light), 3 numbers each.
pub fn cone_dirs(s: usize, tan_cone: f64, light: u32) -> Vec<f64> {
    let seed = hash32(light.wrapping_mul(0x9e37_79b9) ^ 0x5bd1_e995);
    let mut out = Vec::with_capacity(s * 3);
    for i in 0..s as u32 {
        let si = owen(i, seed);
        let (x, y) = sobol2(si);
        let u = (owen(x, hash32(seed ^ 1)) as f64 + 0.5) * U32_TO_UNIT;
        let v = (owen(y, hash32(seed ^ 2)) as f64 + 0.5) * U32_TO_UNIT;
        let r = u.sqrt() * tan_cone;
        let a = 2.0 * PI * v;
        let (dx, dy) = (r * libm::cos(a), r * libm::sin(a));
        let l = (dx * dx + dy * dy + 1.0).sqrt();
        out.extend_from_slice(&[dx / l, dy / l, 1.0 / l]);
    }
    out
}

/// One shaded sample before the resolve.
#[derive(Clone, Copy)]
struct Hit {
    /// 0 background, 1 surface, 2 mat
    kind: u8,
    p: [f64; 3],
    n: [f64; 3],
    v: [f64; 3],
    tri: u32,
    /// barycentrics of the hit on its triangle
    w: [f64; 3],
    /// the face is seen from its front
    front: bool,
    /// distance along the camera ray
    t: f64,
}

fn srgb_to_linear(c: f64) -> f64 {
    if c <= 0.04045 {
        c / 12.92
    } else {
        libm::pow((c + 0.055) / 1.055, 2.4)
    }
}
fn linear_to_srgb(c: f64) -> f64 {
    if c <= 0.003_130_8 {
        c * 12.92
    } else {
        1.055 * libm::pow(c, 1.0 / 2.4) - 0.055
    }
}
/// The linear value where each sRGB byte starts: step b is where round(255 * srgb(x)) reaches b.
fn byte_steps() -> [f64; 256] {
    let mut t = [0.0f64; 256];
    for (b, v) in t.iter_mut().enumerate().skip(1) {
        *v = srgb_to_linear((b as f64 - 0.5) / 255.0);
    }
    t
}

/// sRGB byte of a linear value by the steps (binary search): the same as encoding, then
/// rounding to nearest, without a `pow` per pixel.
#[inline]
fn byte_of_linear(steps: &[f64; 256], x: f64) -> u8 {
    let x = if x.is_nan() { 0.0 } else { x };
    let (mut lo, mut hi) = (0usize, 255usize);
    while lo < hi {
        let mid = (lo + hi).div_ceil(2);
        if steps[mid] <= x {
            lo = mid;
        } else {
            hi = mid - 1;
        }
    }
    lo as u8
}

#[inline]
fn byte(x: f64) -> u8 {
    let x = if x.is_nan() { 0.0 } else { clamp01(x) };
    (x * 255.0).round() as u8
}

/// The present `studio.js` roll-off: linear up to the knee `k`, then `k + s t / (1 + t)` with
/// `t = (x - k) / s`, `s = 1 - k`. Below 0: clip at white.
pub fn tone(x: f64, k: f64) -> f64 {
    if k < 0.0 {
        return clamp01(x);
    }
    let s = 1.0 - k;
    let t = jmax(x - k, 0.0) / s;
    clamp01(jmin(x, k) + s * t / (1.0 + t))
}

/// Light leaving a surface point toward the eye (linear rgb), shadows given per light.
fn radiance(l: &Lit, base: [f64; 3], n: [f64; 3], v: [f64; 3], vis: &[f64]) -> [f64; 3] {
    let met = l.metalness;
    let diff = [
        base[0] * (1.0 - met),
        base[1] * (1.0 - met),
        base[2] * (1.0 - met),
    ];
    let f0 = [
        0.04 * (1.0 - met) + base[0] * met,
        0.04 * (1.0 - met) + base[1] * met,
        0.04 * (1.0 - met) + base[2] * met,
    ];
    let r = jmax(l.roughness, ROUGH_FLOOR);
    let a = r * r;
    let a2 = a * a;
    let nv = jmax(dot(n, v), 1e-4);
    let mut out = [0.0f64; 3];
    for (k, li) in l.lights.iter().enumerate() {
        let nl = dot(n, li.dir);
        if nl <= 0.0 || vis[k] <= 0.0 {
            continue;
        }
        let hv = norm([li.dir[0] + v[0], li.dir[1] + v[1], li.dir[2] + v[2]]);
        let nh = clamp01(dot(n, hv));
        let vh = clamp01(dot(v, hv));
        let x = 1.0 - vh;
        let x2 = x * x;
        let fw = x2 * x2 * x;
        let dd = nh * nh * (a2 - 1.0) + 1.0;
        let d = a2 / (PI * dd * dd);
        let gv = nl * (nv * nv * (1.0 - a2) + a2).sqrt();
        let gl = nv * (nl * nl * (1.0 - a2) + a2).sqrt();
        let vis_s = if gv + gl > 0.0 { 0.5 / (gv + gl) } else { 0.0 };
        for c in 0..3 {
            let f = f0[c] + (1.0 - f0[c]) * fw;
            let b = (1.0 - f) * diff[c] / PI + f * d * vis_s;
            out[c] += b * li.col[c] * nl * vis[k];
        }
    }
    // the sky and ground light (Lambert)
    let wgt = 0.5 * dot(n, l.up) + 0.5;
    for c in 0..3 {
        let irr = l.ground[c] + (l.sky[c] - l.ground[c]) * wgt;
        out[c] += irr * diff[c] / PI;
    }
    out
}

/// The GGX specular lobe times NdotL for one light (no Fresnel), at alpha squared `a2`.
#[inline]
fn ggx_lobe(n: [f64; 3], v: [f64; 3], ld: [f64; 3], a2: f64) -> (f64, f64) {
    let nl = dot(n, ld);
    let nv = jmax(dot(n, v), 1e-4);
    let hv = norm([ld[0] + v[0], ld[1] + v[1], ld[2] + v[2]]);
    let nh = clamp01(dot(n, hv));
    let vh = clamp01(dot(v, hv));
    let dd = nh * nh * (a2 - 1.0) + 1.0;
    let d = a2 / (PI * dd * dd);
    let gv = nl * (nv * nv * (1.0 - a2) + a2).sqrt();
    let gl = nv * (nl * nl * (1.0 - a2) + a2).sqrt();
    let vis_s = if gv + gl > 0.0 { 0.5 / (gv + gl) } else { 0.0 };
    (d * vis_s, vh)
}

#[inline]
fn schlick(f0: f64, c: f64) -> f64 {
    let x = 1.0 - c;
    let x2 = x * x;
    f0 + (1.0 - f0) * x2 * x2 * x
}

/// Light leaving a point of a textured or materials surface (three's physical model): direct
/// light by glTF Appendix B, the sky and ground light, the environment's split sum with
/// multi-scatter, occlusion on the indirect parts, clear coat, emissive. `geo_n` is the normal
/// before the normal map (the clear coat's). With `glass`, the diffuse part is left out and the
/// light through is returned apart: (surface light, Fresnel of the environment for the light through).
#[allow(clippy::too_many_arguments)]
fn radiance_surface(
    l: &Lit,
    s: &Surface,
    mat: &pbr::Mat,
    pt: &pbr::Point,
    geo_n: [f64; 3],
    v: [f64; 3],
    vis: &[f64],
    glass: bool,
) -> ([f64; 3], [f64; 3]) {
    let n = pt.n;
    let met = pt.metalness;
    let base = pt.base;
    let diff = if glass {
        [0.0; 3]
    } else {
        [
            base[0] * (1.0 - met),
            base[1] * (1.0 - met),
            base[2] * (1.0 - met),
        ]
    };
    let f0 = [
        0.04 * (1.0 - met) + base[0] * met,
        0.04 * (1.0 - met) + base[1] * met,
        0.04 * (1.0 - met) + base[2] * met,
    ];
    let r = jmax(pt.roughness, ROUGH_FLOOR);
    let a = r * r;
    let a2 = a * a;
    let cc = mat.clearcoat;
    let ccr = jmax(mat.clearcoat_roughness, ROUGH_FLOOR);
    let cca2 = ccr * ccr * ccr * ccr;
    let fcc = if cc > 0.0 {
        schlick(0.04, clamp01(dot(geo_n, v)))
    } else {
        0.0
    };
    let keep = 1.0 - cc * fcc;
    let mut out = [0.0f64; 3];
    let mut coat = [0.0f64; 3];
    for (k, li) in l.lights.iter().enumerate() {
        if vis[k] <= 0.0 {
            continue;
        }
        let nl = dot(n, li.dir);
        if nl > 0.0 {
            let (spec, vh) = ggx_lobe(n, v, li.dir, a2);
            let fw = schlick(0.0, vh);
            for c in 0..3 {
                let f = f0[c] + (1.0 - f0[c]) * fw;
                let b = (1.0 - f) * diff[c] / PI + f * spec;
                out[c] += b * li.col[c] * nl * vis[k];
            }
        }
        if cc > 0.0 {
            let cl = dot(geo_n, li.dir);
            if cl > 0.0 {
                let (spec, vh) = ggx_lobe(geo_n, v, li.dir, cca2);
                let f = schlick(0.04, vh);
                for c in 0..3 {
                    coat[c] += f * spec * li.col[c] * cl * vis[k];
                }
            }
        }
    }
    // the sky and ground light (Lambert), dimmed by the occlusion
    let wgt = 0.5 * dot(n, l.up) + 0.5;
    for c in 0..3 {
        let irr = l.ground[c] + (l.sky[c] - l.ground[c]) * wgt;
        out[c] += irr * diff[c] / PI * pt.ao;
    }
    let mut through = [0.0; 3];
    if let Some(env) = &s.env {
        if mat.env > 0.0 {
            let (dp, sp) = pbr::env_light(env, n, v, diff, f0, pt.roughness, mat.env);
            for c in 0..3 {
                out[c] += (dp[c] + sp[c]) * pt.ao;
            }
            if glass {
                let (fa, fb) = env.dfg(clamp01(dot(n, v)), pt.roughness);
                for (c, t) in through.iter_mut().enumerate() {
                    *t = f0[c] * fa + fb;
                }
            }
            if cc > 0.0 {
                let nv = clamp01(dot(geo_n, v));
                let rr = [
                    2.0 * dot(geo_n, v) * geo_n[0] - v[0],
                    2.0 * dot(geo_n, v) * geo_n[1] - v[1],
                    2.0 * dot(geo_n, v) * geo_n[2] - v[2],
                ];
                let pre = env.radiance(rr, mat.clearcoat_roughness);
                let (fa, fb) = env.dfg(nv, mat.clearcoat_roughness);
                for c in 0..3 {
                    coat[c] += pre[c] * (0.04 * fa + fb) * mat.env * pt.ao;
                }
            }
        }
    } else if glass {
        for (c, t) in through.iter_mut().enumerate() {
            *t = schlick(f0[c], clamp01(dot(n, v)));
        }
    }
    for c in 0..3 {
        out[c] = out[c] * keep + coat[c] * cc + pt.emissive[c];
    }
    (out, through)
}

/// Screen derivatives of a hit on triangle `t`: position and uv per pixel along x and up.
fn deriv_of(m: &Mesh, uv: &[f64], vp: &[f64], t: usize, w: usize, h: usize) -> Deriv {
    let corner = |k: usize| {
        let i = m.tri[t * 3 + k] as usize * 3;
        [m.pos[i], m.pos[i + 1], m.pos[i + 2]]
    };
    let px = |p: [f64; 3]| {
        let x = vp[0] * p[0] + vp[4] * p[1] + vp[8] * p[2] + vp[12];
        let y = vp[1] * p[0] + vp[5] * p[1] + vp[9] * p[2] + vp[13];
        let ww = vp[3] * p[0] + vp[7] * p[1] + vp[11] * p[2] + vp[15];
        // pixel column, and pixel rows up (GL window y)
        [
            (x / ww + 1.0) * 0.5 * w as f64,
            (y / ww + 1.0) * 0.5 * h as f64,
        ]
    };
    let (a, b, c) = (corner(0), corner(1), corner(2));
    let (pa, pb, pc) = (px(a), px(b), px(c));
    let e1 = [pb[0] - pa[0], pb[1] - pa[1]];
    let e2 = [pc[0] - pa[0], pc[1] - pa[1]];
    let det = e1[0] * e2[1] - e1[1] * e2[0];
    let zero = Deriv {
        dpdx: [0.0; 3],
        dpdy: [0.0; 3],
        duvdx: [0.0; 2],
        duvdy: [0.0; 2],
    };
    if det == 0.0 || det.is_nan() {
        return zero;
    }
    // barycentric b and c per pixel along x and y
    let (wbx, wby) = (e2[1] / det, -e2[0] / det);
    let (wcx, wcy) = (-e1[1] / det, e1[0] / det);
    let d3 = |p: [f64; 3], q: [f64; 3], wq: f64, r: [f64; 3], wr: f64| {
        [
            (q[0] - p[0]) * wq + (r[0] - p[0]) * wr,
            (q[1] - p[1]) * wq + (r[1] - p[1]) * wr,
            (q[2] - p[2]) * wq + (r[2] - p[2]) * wr,
        ]
    };
    let mut d = Deriv {
        dpdx: d3(a, b, wbx, c, wcx),
        dpdy: d3(a, b, wby, c, wcy),
        duvdx: [0.0; 2],
        duvdy: [0.0; 2],
    };
    if !uv.is_empty() {
        let q = t * 6;
        for k in 0..2 {
            let ua = uv[q + k];
            let ub = uv[q + 2 + k];
            let uc = uv[q + 4 + k];
            d.duvdx[k] = (ub - ua) * wbx + (uc - ua) * wcx;
            d.duvdy[k] = (ub - ua) * wby + (uc - ua) * wcy;
        }
    }
    d
}

fn tile_count(n: usize, threads: usize) -> usize {
    threads.max(1).min(n.max(1))
}

/// Runs `f(row)` for every row, rows split over threads in contiguous runs (pixels independent).
fn rows_par<T: Send, F: Fn(usize, &mut [T]) + Sync>(
    out: &mut [T],
    row: usize,
    h: usize,
    threads: usize,
    f: F,
) {
    let n = tile_count(h, threads);
    if n <= 1 || cfg!(target_arch = "wasm32") {
        for (y, row) in out.chunks_mut(row).enumerate() {
            f(y, row);
        }
        return;
    }
    let per = h.div_ceil(n);
    std::thread::scope(|s| {
        for (k, chunk) in out.chunks_mut(per * row).enumerate() {
            let f = &f;
            s.spawn(move || {
                for (j, row) in chunk.chunks_mut(row).enumerate() {
                    f(k * per + j, row);
                }
            });
        }
    });
}

/// Pixels per band, at most: a band is shaded by one thread, its shadow rays walked in one batch.
/// Each thread holds one band's samples (four hits of about 136 bytes per pixel) at a time, so this
/// bounds the per-thread scratch (about 0.6 MB) whatever the picture width. Every pixel is shaded
/// on its own, so the band size changes no byte.
const BAND_PIXELS: usize = 1024;

/// Rows per band for a picture `w` wide: as many as fit in BAND_PIXELS, at least one.
fn band_rows(w: usize) -> usize {
    (BAND_PIXELS / w.max(1)).max(1)
}

/// The hit of one sample: the camera ray through it against its triangle (or the mat).
#[allow(clippy::too_many_arguments)]
fn hit_of(
    m: &Mesh,
    l: &Lit,
    inv: &[f64; 16],
    id: u32,
    x: usize,
    y: usize,
    s: [f64; 2],
    w: usize,
    h: usize,
) -> Hit {
    let nx = 2.0 * (x as f64 + s[0]) / w as f64 - 1.0;
    let ny = 1.0 - 2.0 * (y as f64 + s[1]) / h as f64;
    let o = unproject(inv, nx, ny, -1.0);
    let e = unproject(inv, nx, ny, 1.0);
    let d = norm(sub(e, o));
    let v = [-d[0], -d[1], -d[2]];
    let none = Hit {
        kind: 0,
        // the ray's start, for a backdrop drawn from the surround
        p: o,
        n: [0.0; 3],
        v,
        tri: 0,
        w: [0.0; 3],
        front: true,
        t: f64::INFINITY,
    };
    if id > 0 {
        let t = (id - 1) as usize;
        let ia = m.tri[t * 3] as usize * 3;
        let ib = m.tri[t * 3 + 1] as usize * 3;
        let ic = m.tri[t * 3 + 2] as usize * 3;
        let a = [m.pos[ia], m.pos[ia + 1], m.pos[ia + 2]];
        let b = [m.pos[ib], m.pos[ib + 1], m.pos[ib + 2]];
        let c = [m.pos[ic], m.pos[ic + 1], m.pos[ic + 2]];
        let fnm = cross(sub(b, a), sub(c, a));
        let den = dot(d, fnm);
        let tt = if den != 0.0 {
            dot(sub(a, o), fnm) / den
        } else {
            0.0
        };
        let p = [o[0] + d[0] * tt, o[1] + d[1] * tt, o[2] + d[2] * tt];
        // barycentrics by sub-areas, clamped into the triangle (samples just past an edge)
        let ff = dot(fnm, fnm);
        let (mut wb, mut wc) = if ff > 0.0 {
            (
                dot(cross(sub(p, a), sub(c, a)), fnm) / ff,
                dot(cross(sub(b, a), sub(p, a)), fnm) / ff,
            )
        } else {
            (0.0, 0.0)
        };
        wb = clamp01(wb);
        wc = clamp01(wc);
        if wb + wc > 1.0 {
            let s2 = wb + wc;
            wb /= s2;
            wc /= s2;
        }
        let wa = 1.0 - wb - wc;
        let q = t * 9;
        let mut n = norm([
            m.nrm[q] * wa + m.nrm[q + 3] * wb + m.nrm[q + 6] * wc,
            m.nrm[q + 1] * wa + m.nrm[q + 4] * wb + m.nrm[q + 7] * wc,
            m.nrm[q + 2] * wa + m.nrm[q + 5] * wb + m.nrm[q + 8] * wc,
        ]);
        // both sides drawn: a face seen from behind shades with its normal turned
        let front = dot(fnm, v) >= 0.0;
        if !front {
            n = [-n[0], -n[1], -n[2]];
        }
        let pp = [
            a[0] * wa + b[0] * wb + c[0] * wc,
            a[1] * wa + b[1] * wb + c[1] * wc,
            a[2] * wa + b[2] * wb + c[2] * wc,
        ];
        return Hit {
            kind: 1,
            p: pp,
            n,
            v,
            tri: t as u32,
            w: [wa, wb, wc],
            front,
            t: tt,
        };
    }
    if let Some((mp, mn, _)) = l.mat {
        // one-sided, as the page's mat (front side only): seen from below it is not there
        let den = dot(d, mn);
        if den < 0.0 {
            let tt = dot(sub(mp, o), mn) / den;
            if tt > 0.0 {
                let p = [o[0] + d[0] * tt, o[1] + d[1] * tt, o[2] + d[2] * tt];
                return Hit {
                    kind: 2,
                    p,
                    n: mn,
                    v,
                    tri: 0,
                    w: [0.0; 3],
                    front: true,
                    t: tt,
                };
            }
        }
    }
    none
}

/// The surround behind the model (three's background cube, blurred): the direction from the camera
/// to a unit box round it. In perspective that is the ray; in an orthographic view the ray starts
/// beside the camera's axis, so the direction is that offset plus half a metre along the ray.
/// `axis`: a point on the orthographic camera's axis (None in perspective).
fn backdrop_of(
    env: &pbr::Env,
    axis: Option<[f64; 3]>,
    o: [f64; 3],
    v: [f64; 3],
    blur: f64,
) -> [f64; 3] {
    let d = [-v[0], -v[1], -v[2]];
    let Some(c) = axis else {
        return env.radiance(d, blur);
    };
    let r = sub(o, c);
    let along = dot(r, d);
    let dir = [
        r[0] - d[0] * along + d[0] * 0.5,
        r[1] - d[1] * along + d[1] * 0.5,
        r[2] - d[2] * along + d[2] * 0.5,
    ];
    env.radiance(norm(dir), blur)
}

/// Open rays of each frame (as `kernels::occl::occlusion_into`, the same frames and order), where a
/// hit counts only when the surface's cut-out test keeps that point of the triangle.
fn occlusion_cut(
    t: &Tree,
    frames: &[f64],
    dirs: &[f64],
    dist: f64,
    open: &mut [u32],
    sf: &Surface,
) {
    let rays = dirs.len() / 3;
    let mut st: Vec<i32> = Vec::with_capacity(64);
    for (k, out) in open.iter_mut().enumerate() {
        let f = &frames[k * 14..k * 14 + 14];
        let o = [f[0], f[1], f[2]];
        let (cs, sn) = (f[12], f[13]);
        let mut n_open = 0u32;
        for r in 0..rays {
            let u = dirs[r * 3] * cs - dirs[r * 3 + 1] * sn;
            let v = dirs[r * 3] * sn + dirs[r * 3 + 1] * cs;
            let w = dirs[r * 3 + 2];
            let d = [
                f[6] * u + f[9] * v + f[3] * w,
                f[7] * u + f[10] * v + f[4] * w,
                f[8] * u + f[11] * v + f[5] * w,
            ];
            if !hit_cut(t, &mut st, o, d, dist, sf) {
                n_open += 1;
            }
        }
        *out = n_open;
    }
}

/// Any hit before `tmax` that the cut-out keeps (the walk of `kernels::occl`, every hit tested).
fn hit_cut(t: &Tree, st: &mut Vec<i32>, o: [f64; 3], d: [f64; 3], tmax: f64, sf: &Surface) -> bool {
    let inv = [1.0 / d[0], 1.0 / d[1], 1.0 / d[2]];
    let b = t.boxes;
    let nd = t.node;
    let tv = t.tv;
    st.clear();
    st.push(0);
    while let Some(n) = st.pop() {
        let n = n as usize;
        let bo = n * 6;
        let mut t0 = f64::NEG_INFINITY;
        let mut t1 = f64::INFINITY;
        for a in 0..3 {
            let (lo, hi) = if inv[a] >= 0.0 {
                (b[bo + a], b[bo + 3 + a])
            } else {
                (b[bo + 3 + a], b[bo + a])
            };
            let ta = (lo - o[a]) * inv[a];
            let tb = (hi - o[a]) * inv[a];
            if a == 0 || ta > t0 {
                t0 = ta;
            }
            if a == 0 || tb < t1 {
                t1 = tb;
            }
        }
        if t0 > t1 + 1e-9 * (t1.abs() + 1e-6) || t1 < 0.0 || t0 > tmax {
            continue;
        }
        let c = nd[n * 4 + 1] as usize;
        if c != 0 {
            let first = nd[n * 4] as usize;
            for i in first..first + c {
                let q = i * 9;
                let e1 = [tv[q + 3], tv[q + 4], tv[q + 5]];
                let e2 = [tv[q + 6], tv[q + 7], tv[q + 8]];
                let p = cross(d, e2);
                let det = dot(e1, p);
                if det > -1e-18 && det < 1e-18 {
                    continue;
                }
                let id = 1.0 / det;
                let s0 = [o[0] - tv[q], o[1] - tv[q + 1], o[2] - tv[q + 2]];
                let u = dot(s0, p) * id;
                if u < 0.0 || u > 1.0 {
                    continue;
                }
                let qv = cross(s0, e1);
                let v = dot(d, qv) * id;
                if v < 0.0 || u + v > 1.0 {
                    continue;
                }
                let s = dot(e2, qv) * id;
                if s > 0.0 && s < tmax && sf.blocks(i, u, v) {
                    return true;
                }
            }
        } else {
            let ax = nd[n * 4 + 3] as usize;
            let (under, top) = if d[ax.min(2)] < 0.0 {
                (nd[n * 4], nd[n * 4 + 2])
            } else {
                (nd[n * 4 + 2], nd[n * 4])
            };
            st.push(under);
            st.push(top);
        }
    }
    false
}

/// Draws one lit picture into `out` (w x h RGBA, rows top down). Returns the covered samples.
#[allow(clippy::too_many_arguments)]
pub fn draw(
    m: &Mesh,
    view_proj: &[f64],
    l: &Lit,
    tree: Option<&Tree>,
    w: usize,
    h: usize,
    tile: usize,
    threads: usize,
    surf: Option<&Surface>,
    out: &mut [u8],
) -> u64 {
    let nt = m.tri.len() / 3;
    let ids: Vec<u32> = (1..=nt as u32).collect();
    let mats = [
        1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0,
    ];
    let draws = [Draw {
        first: 0,
        count: nt,
    }];
    let inv = invert(view_proj);
    let mut covered = 0u64;
    let np = w * h;
    // see-through triangles (a material's transmission) get their own coverage, drawn over
    // what the solid parts leave
    let glass: Vec<bool> = match surf {
        Some(sf) => (0..nt).map(|t| sf.is_glass(t)).collect(),
        None => Vec::new(),
    };
    let any_glass = glass.iter().any(|&g| g);
    let pick = |want: bool| -> (Vec<u32>, Vec<u32>) {
        let mut tr = Vec::new();
        let mut id = Vec::new();
        for t in 0..nt {
            if glass[t] == want {
                tr.extend_from_slice(&m.tri[t * 3..t * 3 + 3]);
                id.push(t as u32 + 1);
            }
        }
        (tr, id)
    };
    let sets: Vec<(Vec<u32>, Vec<u32>)> = if any_glass {
        vec![pick(false), pick(true)]
    } else {
        Vec::new()
    };
    // coverage of the four samples: the picture moved so the pixel centre lands on the sample
    let mut cover: Vec<Vec<u32>> = Vec::with_capacity(4);
    let mut glass_cover: Vec<Vec<u32>> = Vec::new();
    for s in SAMPLES.iter() {
        let dx = 2.0 * (0.5 - s[0]) / w as f64;
        let dy = -2.0 * (0.5 - s[1]) / h as f64;
        let shift = [
            1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, dx, dy, 0.0, 1.0,
        ];
        let vp = raster::mat_mul(&shift, view_proj);
        let run = |tri: &[u32], id: &[u32], cull: Cull| {
            let d = [Draw {
                first: 0,
                count: id.len(),
            }];
            let sc = Scene {
                pos: m.pos,
                tri,
                ids: id,
                mats: &mats,
                draws: &d,
                view_proj: &vp,
                cull,
            };
            raster::ids_pass(&sc, w, h, tile, threads)
        };
        if any_glass {
            // the see-through parts in two layers, as the page draws double-sided see-through
            // objects: the nearest back faces first, then the nearest front faces over them
            let p = run(&sets[0].0, &sets[0].1, Cull::None);
            let gb = run(&sets[1].0, &sets[1].1, Cull::Front);
            let gf = run(&sets[1].0, &sets[1].1, Cull::Back);
            covered += p.covered + gf.covered;
            cover.push(p.ids);
            glass_cover.push(gb.ids);
            glass_cover.push(gf.ids);
        } else {
            let pass = run(m.tri, &ids, Cull::None);
            covered += pass.covered;
            cover.push(pass.ids);
        }
    }
    let nl = l.lights.len();
    let per = l.samples / 4;
    // per light: the cone directions (a quarter per sample) and a frame round the light
    let cones: Vec<Option<(Vec<f64>, [f64; 3], [f64; 3])>> = l
        .lights
        .iter()
        .enumerate()
        .map(|(li, light)| {
            if !light.shadow || per == 0 || tree.is_none() {
                return None;
            }
            let ld = light.dir;
            let helper = if ld[0].abs() < 0.9 {
                [1.0, 0.0, 0.0]
            } else {
                [0.0, 1.0, 0.0]
            };
            let fa = norm(cross(helper, ld));
            let fb = cross(ld, fa);
            Some((cone_dirs(l.samples, l.tan_cone, li as u32), fa, fb))
        })
        .collect();
    let bg = l.background;
    // an orthographic view's axis (the near plane's centre), for a backdrop from the surround
    let axis = if view_proj[3] == 0.0 && view_proj[7] == 0.0 && view_proj[11] == 0.0 {
        Some(unproject(&inv, 0.0, 0.0, -1.0))
    } else {
        None
    };
    let mat_op = l.mat.map(|m| m.2).unwrap_or(0.0);
    let first_shadow = l.lights.iter().position(|x| x.shadow);
    let steps = byte_steps();
    let band_h = band_rows(w);
    let bands = h.div_ceil(band_h);
    rows_par(out, w * 4 * band_h, bands, threads, |band, rows| {
        let y0 = band * band_h;
        let bh = rows.len() / (w * 4);
        let n = bh * w;
        let mut hits: Vec<Hit> = Vec::with_capacity(n * 4);
        let mut glass_hits: Vec<Hit> = Vec::new();
        for j in 0..bh {
            for x in 0..w {
                let i = (y0 + j) * w + x;
                for (k, s) in SAMPLES.iter().enumerate() {
                    let mut hit = hit_of(m, l, &inv, cover[k][i], x, y0 + j, *s, w, h);
                    // a stated cut-out: a sample under the alpha test sees what is behind
                    // (the mat or the background; parts behind a cut-out are not drawn)
                    if let Some(sf) = surf {
                        if hit.kind == 1 && sf.extra.alpha_test >= 0.0 {
                            let t = hit.tri as usize;
                            let d = deriv_of(m, sf.uv, view_proj, t, w, h);
                            let col = [m.col[t * 3], m.col[t * 3 + 1], m.col[t * 3 + 2]];
                            let pt = sf.point(t, hit.w, hit.n, hit.front, col, &d);
                            if pt.alpha < sf.extra.alpha_test {
                                hit = hit_of(m, l, &inv, 0, x, y0 + j, *s, w, h);
                            }
                        }
                    }
                    hits.push(hit);
                    if !glass_cover.is_empty() {
                        for layer in 0..2 {
                            let id = glass_cover[k * 2 + layer][i];
                            glass_hits.push(hit_of(m, l, &inv, id, x, y0 + j, *s, w, h));
                        }
                    }
                }
            }
        }
        // shadows: per light and sample index, the band's rays in one walk
        let mut vis = vec![1.0f64; n * 4 * nl];
        if let Some(t) = tree {
            let mut frames: Vec<f64> = Vec::new();
            let mut which: Vec<usize> = Vec::new();
            for (li, cone) in cones.iter().enumerate() {
                let Some((all, fa, fb)) = cone else { continue };
                let ld = l.lights[li].dir;
                for k in 0..4 {
                    frames.clear();
                    which.clear();
                    for b in 0..n {
                        let hit = &hits[b * 4 + k];
                        if hit.kind == 0 || dot(hit.n, ld) <= 0.0 {
                            continue;
                        }
                        let i = y0 * w + b;
                        let u =
                            hash32((i as u32).wrapping_mul(0x27d4_eb2d) ^ hash32(li as u32 + 1));
                        let a = 2.0 * PI * (u as f64 * U32_TO_UNIT);
                        let bi = l.bias;
                        frames.extend_from_slice(&[
                            hit.p[0] + hit.n[0] * bi,
                            hit.p[1] + hit.n[1] * bi,
                            hit.p[2] + hit.n[2] * bi,
                            ld[0],
                            ld[1],
                            ld[2],
                            fa[0],
                            fa[1],
                            fa[2],
                            fb[0],
                            fb[1],
                            fb[2],
                            libm::cos(a),
                            libm::sin(a),
                        ]);
                        which.push(b);
                    }
                    if which.is_empty() {
                        continue;
                    }
                    let mut open = vec![0u32; which.len()];
                    let dirs = &all[k * per * 3..(k + 1) * per * 3];
                    match surf {
                        // a stated cut-out: the rays pass its cut part (the page's shadow map
                        // takes the alpha test too)
                        Some(sf) if sf.cuts_shadows() => {
                            occlusion_cut(t, &frames, dirs, l.dist, &mut open, sf)
                        }
                        _ => kernels::occl::occlusion_into(t, &frames, dirs, l.dist, &mut open),
                    }
                    for (j, &b) in which.iter().enumerate() {
                        vis[(b * 4 + k) * nl + li] = open[j] as f64 / per as f64;
                    }
                }
            }
        }
        let ones = vec![1.0f64; nl];
        for b in 0..n {
            let mut acc = [0.0f64; 3];
            for k in 0..4 {
                let hit = &hits[b * 4 + k];
                let sv = &vis[(b * 4 + k) * nl..(b * 4 + k + 1) * nl];
                let mut c = match hit.kind {
                    1 => {
                        let t = hit.tri as usize;
                        let base = [m.col[t * 3], m.col[t * 3 + 1], m.col[t * 3 + 2]];
                        match surf {
                            Some(sf) if !sf.plain() => {
                                let d = deriv_of(m, sf.uv, view_proj, t, w, h);
                                let pt = sf.point(t, hit.w, hit.n, hit.front, base, &d);
                                radiance_surface(l, sf, sf.mat(t), &pt, hit.n, hit.v, sv, false).0
                            }
                            _ => radiance(l, base, hit.n, hit.v, sv),
                        }
                    }
                    2 => {
                        let s = match first_shadow {
                            Some(li) => sv[li],
                            None => 1.0,
                        };
                        let f = 1.0 - mat_op * (1.0 - s);
                        // the contact shadow over the mat: a dark see-through sheet
                        let a = match surf.and_then(|sf| sf.extra.contact.map(|c| (sf, c))) {
                            Some((sf, ct)) => clamp01(ct.at(sf.contact, hit.p)),
                            None => 0.0,
                        };
                        // blended over the encoded value, as the page's sheet blends
                        // the key's shadow too: the page's shadow catcher darkens the encoded
                        // backdrop by its opacity (B5; B3 darkened linear light, a lighter shadow)
                        let mut c = bg;
                        if f < 1.0 {
                            for v in c.iter_mut() {
                                *v = srgb_to_linear(linear_to_srgb(*v) * f);
                            }
                        }
                        if a > 0.0 {
                            for v in c.iter_mut() {
                                *v = srgb_to_linear(linear_to_srgb(clamp01(*v)) * (1.0 - a));
                            }
                        }
                        c
                    }
                    _ => match surf.and_then(|sf| sf.env.as_ref().zip(sf.extra.backdrop_blur)) {
                        Some((env, blur)) => backdrop_of(env, axis, hit.p, hit.v, blur),
                        None => bg,
                    },
                };
                // a see-through surface in front: the light through it (tinted, less what it
                // reflects) plus its own reflections; it takes no shadow
                // (back layer, then front layer); a pane blends over at its opacity instead
                for layer in 0..2 {
                    let (Some(sf), Some(gh)) = (surf, glass_hits.get((b * 4 + k) * 2 + layer))
                    else {
                        break;
                    };
                    if gh.kind == 1 && gh.t < hit.t {
                        let t = gh.tri as usize;
                        let mat = sf.mat(t);
                        let base = [m.col[t * 3], m.col[t * 3 + 1], m.col[t * 3 + 2]];
                        let d = deriv_of(m, sf.uv, view_proj, t, w, h);
                        let pt = sf.point(t, gh.w, gh.n, gh.front, base, &d);
                        let (own, fr) =
                            radiance_surface(l, sf, mat, &pt, gh.n, gh.v, &ones, !mat.pane);
                        for ch in 0..3 {
                            c[ch] = if mat.pane {
                                c[ch] * mat.transmission + own[ch] * (1.0 - mat.transmission)
                            } else {
                                c[ch] * mat.tint[ch] * mat.transmission * (1.0 - fr[ch]) + own[ch]
                            };
                        }
                    }
                }
                for ch in 0..3 {
                    let lin = tone(c[ch], l.tone);
                    acc[ch] += if l.encoded_resolve {
                        linear_to_srgb(lin)
                    } else {
                        lin
                    };
                }
            }
            for ch in 0..3 {
                let mean = acc[ch] / 4.0;
                rows[b * 4 + ch] = if l.encoded_resolve {
                    byte(mean)
                } else {
                    byte_of_linear(&steps, mean)
                };
            }
            rows[b * 4 + 3] = 255;
        }
    });
    // the sample coverage is read only by the shading above: freed before the line pass
    drop(cover);
    drop(glass_cover);
    drop(sets);
    // crease lines over the resolved picture, against the depth of the pixel centres pushed back
    // by the surface's polygon offset (factor 1, units 1), blended on encoded values
    if !m.lines.is_empty() && l.line_alpha > 0.0 {
        let sc = Scene {
            pos: m.pos,
            tri: m.tri,
            ids: &ids,
            mats: &mats,
            draws: &draws,
            view_proj,
            cull: Cull::None,
        };
        let tris = raster::setup(&sc, w, h);
        let mut off = vec![0.0f64; nt + 1];
        for t in &tris {
            let o = offset_depth(t, 1.0, 1.0);
            if o > off[t.id as usize] {
                off[t.id as usize] = o;
            }
        }
        let pass = raster::run(&tris, w, h, tile, threads);
        drop(tris);
        // the offset depth written over the pass's own depth picture (no second picture)
        let pids = pass.ids;
        let mut depth = pass.depth;
        for i in 0..np {
            depth[i] = if pids[i] > 0 {
                depth[i] + off[pids[i] as usize]
            } else {
                1.0
            };
        }
        drop(pids);
        let lm = visible_lines(m.lines, &mats, view_proj, &depth, w, h);
        let a = l.line_alpha;
        for i in 0..np {
            if lm[i] == 0 {
                continue;
            }
            for ch in 0..3 {
                let d = out[i * 4 + ch] as f64 / 255.0;
                out[i * 4 + ch] = byte(d * (1.0 - a) + l.line_col[ch] * a);
            }
        }
    }
    covered
}

/// sRGB (0..1) to linear, as the page's colour handling does.
pub fn linear_of(c: f64) -> f64 {
    srgb_to_linear(c)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invert_round_trip() {
        let m = [
            2.0, 0.0, 0.0, 0.0, 0.0, 3.0, 0.0, 0.0, 0.0, 0.0, -1.0, -1.0, 1.0, 2.0, -0.5, 0.0,
        ];
        let i = invert(&m);
        let p = raster::mat_mul(&m, &i);
        for c in 0..4 {
            for r in 0..4 {
                let want = if c == r { 1.0 } else { 0.0 };
                assert!(
                    (p[c * 4 + r] - want).abs() < 1e-12,
                    "{c} {r} {}",
                    p[c * 4 + r]
                );
            }
        }
    }

    #[test]
    fn cone_dirs_inside_the_cone() {
        let d = cone_dirs(16, 0.05, 0);
        assert_eq!(d.len(), 48);
        for v in d.chunks_exact(3) {
            let r = (v[0] * v[0] + v[1] * v[1]).sqrt() / v[2];
            assert!(r <= 0.05 + 1e-12);
        }
    }

    #[test]
    fn tone_curve() {
        assert_eq!(tone(2.0, -1.0), 1.0);
        assert_eq!(tone(0.5, 0.8), 0.5);
        assert!(tone(5.0, 0.8) < 1.0);
    }

    #[test]
    fn byte_steps_match_encoding() {
        let s = byte_steps();
        for i in 0..20000 {
            let x = i as f64 / 19999.0;
            let a = byte(linear_to_srgb(x));
            let b = byte_of_linear(&s, x);
            assert!((a as i32 - b as i32).abs() <= 1, "{x} {a} {b}");
        }
        for b in 0..=255u32 {
            assert_eq!(
                byte_of_linear(&s, srgb_to_linear(b as f64 / 255.0)) as u32,
                b
            );
        }
    }

    #[test]
    fn srgb_round_trip_of_bytes() {
        for b in 0..=255u32 {
            let c = b as f64 / 255.0;
            assert_eq!(byte(linear_to_srgb(srgb_to_linear(c))) as u32, b);
        }
    }
}
