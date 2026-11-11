// Geometry kit of the plant builders (package E4): tapered limbs, low-poly canopy blobs, cone tiers,
// frond blades, prisms and rings, and the small ramp textures that shade them.
//
// Units: internal (1/32 m in both styles). Every shape is a closed shell with outward winding.
// Shading without lighting tricks: plant materials are W x 1 ramp textures (dark inside / base ->
// light outside / top). u = the shade along the ramp; v (the ramp is constant along v) carries the
// wind weight, 0 at the base of the plant, 1 at its top. The exporter turns v into the _WIND vertex
// attribute on request (export wind:true; src/plants/plants.js windAttributes). Canopy vertex normals
// are bent outward from the crown centre so a crown shades as one soft volume; f.nm = "source"
// keeps them through the smooth normal pass.
import { mulberry32 } from '../util.js';
import { parseColor, toHex } from '../color.js';
import { genTex } from '../structures.js';

export const U = 32; // internal units per metre (both styles: pixel defaults to 32 px per metre)
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a, d = [0, 1, 0]) => { const l = len(a); return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : d; };
const lerp = (a, b, t) => a + (b - a) * t;
const mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
export const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const v3 = { add, sub, mul, dot, cross, len, norm, mix3 };

// ---------- seeded randomness ----------
/** Seeded generator for one purpose of one plant (seed + a salt string): same input, same numbers. */
export function rngOf(seed, salt) {
  let h = (Math.round(Number(seed) || 0) * 2654435761) >>> 0;
  for (let i = 0; i < salt.length; i++) h = Math.imul(h ^ salt.charCodeAt(i), 16777619) >>> 0;
  const r = mulberry32(h || 1);
  const f = () => r();
  f.range = (a, b) => a + (b - a) * r();
  f.jit = (x, k) => x * (1 + k * (2 * r() - 1));
  return f;
}

// ---------- ramp textures ----------
export const RAMP_W = 16;
/** Ramp texel u for a shade 0..1 (texel centres only: no bleed across the REPEAT seam). */
export const rampU = (s) => (0.5 + clamp01(s) * (RAMP_W - 1)) / RAMP_W;
/** UV of a plant vertex: shade along the ramp, wind weight in v. */
export const uvOf = (shade, wind) => [rampU(shade), clamp01(wind)];
const smooth = (t) => t * t * (3 - 2 * t);
/** Ramp colour at t (0 dark, cool, 1 light, warm) around the role colour c (rgb 0..255). */
function rampColor(c, t, role) {
  const dk = role === 'trunk' ? 0.55 : 0.56;
  const dark = mix3(mul(c, dk), [30, 44, 80], 0.16), light = mix3(c, [255, 248, 226], role === 'trunk' ? 0.22 : 0.4);
  return t < 0.55 ? mix3(dark, c, smooth(t / 0.55)) : mix3(c, light, smooth((t - 0.55) / 0.45));
}
/**
 * The ramp texture of a colour role (trunk | leaf | blossom | accent): one material per colour, shared
 * by every plant that uses that colour (plants of a project that share a palette share materials).
 * wind = the flutter flag the exporter writes (0 trunk, 1 foliage).
 */
export function rampTex(ctx, role, color) {
  const p = parseColor(color);
  const c = [p[0], p[1], p[2]];
  const hex = toHex(c.map((x) => Math.round(x))).slice(1);
  return genTex(ctx, `plant_${role}_${hex}`, RAMP_W, 1, (d, w) => {
    for (let i = 0; i < w; i++) { const q = rampColor(c, i / (w - 1), role); d.set([Math.round(q[0]), Math.round(q[1]), Math.round(q[2]), 255], i * 4); }
  }, { wind: role === 'trunk' ? 0 : 1, plant: role, filter: 'clamp' });
}

// ---------- unit icosphere (cached per subdivision level) ----------
const SPHERES = new Map();
export function sphere(level) {
  if (SPHERES.has(level)) return SPHERES.get(level);
  const t = (1 + Math.sqrt(5)) / 2;
  let V = [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map((v) => norm(v));
  let F = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  for (let l = 0; l < level; l++) {
    const cache = new Map(), NV = V.slice();
    const mid = (a, b) => { const k = a < b ? `${a},${b}` : `${b},${a}`; if (!cache.has(k)) { NV.push(norm(mul(add(V[a], V[b]), 0.5))); cache.set(k, NV.length - 1); } return cache.get(k); };
    const NF = [];
    for (const [a, b, c] of F) { const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a); NF.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]); }
    V = NV; F = NF;
  }
  const s = { V, F };
  SPHERES.set(level, s);
  return s;
}

/** Tag faces so the smooth normal pass keeps the bent normals (and the reply knows they are plant faces). */
const keep = (f) => { if (f) f.nm = 'source'; return f; };

/**
 * Low-poly canopy blob: a noisy, bottom-flattened ellipsoid. o: {c, r:[rx,ry,rz], level, rough, rng,
 * crown:{c, r:[rx,ry,rz]} (the crown the blob belongs to: normals bend out of it, shade by it), bend
 * (0..1 crown share of the normal), facet (0..1 flat-face share), shadeOff, wind(y), flat (bottom
 * flattening 0..1), yaw, under (0..1: the underside darker by this much), point (0..1: the top half tapers to a
 * point)}. -> {c, r} (for surface points).
 */
export function blob(m, tex, o) {
  const { V, F } = sphere(o.level);
  const rough = o.rough ?? 0.18, rng = o.rng, flat = o.flat ?? 0.45;
  const cy = Math.cos(o.yaw || 0), sy = Math.sin(o.yaw || 0);
  const k = V.map(() => 1 + rough * (2 * rng() - 1));
  const crown = o.crown || { c: o.c, r: o.r };
  const P = V.map((v, i) => {
    let y = v[1];
    if (y < -0.3) y = -0.3 + (y + 0.3) * (1 - flat);
    const tp = o.point && v[1] > 0 ? 1 - o.point * v[1] : 1;
    const x = v[0] * o.r[0] * k[i] * tp, z = v[2] * o.r[2] * k[i] * tp;
    return [o.c[0] + x * cy - z * sy, o.c[1] + y * o.r[1] * k[i], o.c[2] + x * sy + z * cy];
  });
  const cyl = crown.r[1] / Math.max(1e-9, crown.r[0]);
  const lo = crown.c[1] - crown.r[1], hi = crown.c[1] + crown.r[1];
  const bend = o.bend ?? 0.55, facet = o.facet ?? 0.25;
  const soft = P.map((p, i) => {
    const nb = norm([V[i][0] / o.r[0], V[i][1] / o.r[1], V[i][2] / o.r[2]]);
    const rc = sub(p, crown.c), nc = norm([rc[0], rc[1] / Math.max(0.35, cyl * cyl), rc[2]], nb);
    return { n: norm(mix3(nb, nc, bend), nb), nb, nc };
  });
  const shade = P.map((p, i) => {
    const h = clamp01((p[1] - lo) / Math.max(1e-9, hi - lo));
    const rc = sub(p, crown.c), out = clamp01(Math.hypot(rc[0] / crown.r[0], rc[1] / crown.r[1], rc[2] / crown.r[2]));
    const face = Math.max(0, dot(soft[i].nb, soft[i].nc));
    return clamp01(0.06 + 0.48 * h + 0.26 * out + 0.2 * face + (o.shadeOff || 0) + (o.under || 0) * Math.min(0, soft[i].n[1]));
  });
  const wind = o.wind || (() => 0);
  for (const [a, b, c] of F) {
    const T = [P[a], P[b], P[c]];
    const fc = mul(add(add(T[0], T[1]), T[2]), 1 / 3);
    let fn = norm(cross(sub(T[1], T[0]), sub(T[2], T[0])), [0, 0, 0]);
    if (len(fn) < 0.5) continue;
    if (dot(fn, sub(fc, o.c)) < 0) fn = mul(fn, -1);
    const N = [a, b, c].map((i) => norm(mix3(soft[i].n, fn, facet), fn));
    keep(m.face(tex, T, N, [a, b, c].map((i) => uvOf(shade[i], wind(P[i][1]))), fn, 0));
  }
  return { c: o.c, r: o.r };
}

/**
 * Tapered limb (trunk, branch, twig) along points pts with radii rad: rings of `sides` vertices on
 * parallel-transport frames, a flat base cap, a pointed or capped tip. Closed shell.
 * o: {sides, shade(y, s), wind(y), flare?: base radius factor, bulge?: ring radius factor (i) -> k, ground?: the base ring lies
 * flat at the first point's height (a leaning trunk never dips below the ground)}
 */
export function limb(m, tex, pts, rad, o) {
  const n = pts.length, sides = o.sides;
  if (n < 2) return;
  const T = pts.map((p, i) => norm(sub(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)])));
  let N0 = Math.abs(T[0][1]) < 0.9 ? cross(T[0], [0, 1, 0]) : cross(T[0], [1, 0, 0]);
  N0 = norm(N0);
  const N = [N0];
  for (let i = 1; i < n; i++) { const p = N[i - 1]; N.push(norm(sub(p, mul(T[i], dot(p, T[i]))), p)); }
  const tipPoint = rad[n - 1] < 1e-6;
  const rings = [], dirs = [];
  const arc = [0];
  for (let i = 1; i < n; i++) arc.push(arc[i - 1] + len(sub(pts[i], pts[i - 1])));
  const total = arc[n - 1] || 1;
  for (let i = 0; i < (tipPoint ? n - 1 : n); i++) {
    const B = cross(T[i], N[i]), ring = [], dr = [];
    const r = rad[i] * (o.bulge ? o.bulge(i) : 1);
    for (let j = 0; j < sides; j++) {
      const a = (2 * Math.PI * j) / sides, d = add(mul(N[i], Math.cos(a)), mul(B, Math.sin(a)));
      ring.push(add(pts[i], mul(d, r))); dr.push(d);
    }
    if (o.ground && i === 0) for (const q of ring) q[1] = pts[0][1];
    rings.push(ring); dirs.push(dr);
  }
  const uvAt = (p, i) => uvOf(o.shade(p[1], arc[i] / total), o.wind(p[1]));
  for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < sides; j++) {
    const j1 = (j + 1) % sides;
    const P = [rings[i][j], rings[i][j1], rings[i + 1][j1], rings[i + 1][j]];
    const Nn = [dirs[i][j], dirs[i][j1], dirs[i + 1][j1], dirs[i + 1][j]];
    keep(m.face(tex, P, Nn, [uvAt(P[0], i), uvAt(P[1], i), uvAt(P[2], i + 1), uvAt(P[3], i + 1)], norm(add(Nn[0], Nn[2])), 0));
  }
  const last = rings.length - 1;
  if (tipPoint) {
    const tip = pts[n - 1];
    for (let j = 0; j < sides; j++) {
      const j1 = (j + 1) % sides, P = [rings[last][j], rings[last][j1], tip];
      keep(m.face(tex, P, [dirs[last][j], dirs[last][j1], T[n - 1]], [uvAt(P[0], last), uvAt(P[1], last), uvAt(tip, n - 1)], norm(add(add(dirs[last][j], dirs[last][j1]), T[n - 1])), 0));
    }
  } else {
    const P = rings[last];
    keep(m.face(tex, P, T[n - 1], P.map((p) => uvAt(p, last)), T[n - 1], 0));
  }
  const P0 = rings[0], nb = o.ground ? [0, -1, 0] : mul(T[0], -1);
  keep(m.face(tex, P0.slice().reverse(), nb, P0.slice().reverse().map((p) => uvAt(p, 0)), nb, 0));
}

/**
 * Cone tier (conifer layer): a ring of `sides` points at the bottom edge (alternate points droop), a
 * middle ring, an apex, and a shallow underside cone to a centre point. Closed shell.
 * o: {base:[x,y,z], R, H, sides, droop, rng, crown:{c, r}, wind(y), mid (0..1 radius at mid height), bendUp}
 */
export function tier(m, tex, o) {
  const { base, R, H, sides, rng } = o;
  const ph = rng() * Math.PI * 2;
  const edge = [], mid = [];
  for (let j = 0; j < sides; j++) {
    const a = ph + (2 * Math.PI * j) / sides, r = R * (0.9 + 0.2 * rng()), dy = j % 2 ? -o.droop : o.droop * 0.3;
    edge.push([base[0] + Math.sin(a) * r, base[1] + dy, base[2] + Math.cos(a) * r]);
    const a2 = a + Math.PI / sides, r2 = R * (o.mid ?? 0.5) * (0.92 + 0.16 * rng());
    mid.push([base[0] + Math.sin(a2) * r2, base[1] + H * 0.48, base[2] + Math.cos(a2) * r2]);
  }
  const apex = [base[0], base[1] + H, base[2]], under = [base[0], base[1] + H * 0.16, base[2]];
  const lo = o.crown.c[1] - o.crown.r[1], hi = o.crown.c[1] + o.crown.r[1];
  const nrm = (p) => { const d = sub(p, [base[0], p[1], base[2]]); return norm(add(norm(d, [0, 0, 0]), [0, o.bendUp ?? 0.65, 0])); };
  const sh = (p, extra = 0) => clamp01(0.1 + 0.55 * clamp01((p[1] - lo) / Math.max(1e-9, hi - lo)) + 0.3 * clamp01(Math.hypot(p[0] - base[0], p[2] - base[2]) / Math.max(1e-9, R)) + extra);
  const uv = (p, extra) => uvOf(sh(p, extra), o.wind(p[1]));
  const facet = o.facet ?? 0.3;
  const tri = (A, B, C, NA, NB, NC, ex = [0, 0, 0]) => {
    let fn = norm(cross(sub(B, A), sub(C, A)), [0, 0, 0]);
    if (len(fn) < 0.5) return;
    const fc = mul(add(add(A, B), C), 1 / 3);
    const out = sub(fc, [base[0], base[1] + H * 0.3, base[2]]);
    if (dot(fn, out) < 0) fn = mul(fn, -1);
    keep(m.face(tex, [A, B, C], [NA, NB, NC].map((x) => norm(mix3(x, fn, facet), fn)), [uv(A, ex[0]), uv(B, ex[1]), uv(C, ex[2])], fn, 0));
  };
  for (let j = 0; j < sides; j++) {
    const j1 = (j + 1) % sides;
    tri(edge[j], edge[j1], mid[j], nrm(edge[j]), nrm(edge[j1]), nrm(mid[j]));
    tri(mid[j], edge[j1], mid[j1], nrm(mid[j]), nrm(edge[j1]), nrm(mid[j1]));
    tri(mid[j], mid[j1], apex, nrm(mid[j]), nrm(mid[j1]), [0, 1, 0], [0, 0, 0.1]);
    // underside: dark, normals down
    const dn = [0, -1, 0];
    let fn = norm(cross(sub(edge[j1], edge[j]), sub(under, edge[j])), [0, 0, 0]);
    if (len(fn) > 0.5) { if (fn[1] > 0) fn = mul(fn, -1); keep(m.face(tex, [edge[j], edge[j1], under], [dn, dn, dn].map((x) => norm(mix3(x, fn, 0.5))), [uv(edge[j], -0.35), uv(edge[j1], -0.35), uv(under, -0.45)], fn, 0)); }
  }
}

/**
 * Palm frond: a blade along a drooping spine, folded along its midrib (the two halves meet at a ridge and catch the
 * light differently), with a thin underside; width and thickness are exactly zero at both ends, where the quads
 * become triangles, so the blade is a closed manifold shell without degenerate triangles. o: {start, dir (unit,
 * horizontal), L, W, rise, droop, segs, zig (edge zig-zag 0..1), wind(y), shade(s)}
 */
export function frond(m, tex, o) {
  const up = [0, 1, 0], side = norm(cross(up, o.dir));
  const S = [];
  for (let j = 0; j <= o.segs; j++) {
    const s = j / o.segs;
    const p = add(add(o.start, mul(o.dir, o.L * s)), mul(up, o.L * (o.rise * s - o.droop * s * s)));
    const end = j === 0 || j === o.segs;
    const w = end ? 0 : o.W * Math.pow(Math.sin(Math.PI * Math.min(0.97, s * 1.03)), 0.7) * (j % 2 ? 1 + o.zig : 1);
    const th = end ? 0 : o.L * 0.014 * Math.sqrt(Math.sin(Math.PI * s));
    const arch = w * 0.42;
    S.push({ L: add(sub(p, mul(up, arch * 0.4)), mul(side, w)), R: sub(sub(p, mul(up, arch * 0.4)), mul(side, w)), C: add(p, mul(up, arch * 0.6)), D: add(p, mul(up, arch * 0.6 - th)), s });
  }
  const uv = (q, s, ex = 0) => uvOf(o.shade(s) + ex, o.wind(q[1]));
  const same = (p, q) => p[0] === q[0] && p[1] === q[1] && p[2] === q[2];
  const quad = (A, B, C, D, nom, sa, sb, ex) => {
    const nA = norm(mix3(nom, up, 0.15));
    const P = [[A, sa], [B, sa], [C, sb], [D, sb]].filter((q, i, all) => !same(q[0], all[(i + 3) % 4][0]));
    if (P.length < 3) return;
    keep(m.face(tex, P.map((q) => q[0]), nA, P.map((q) => uv(q[0], q[1], ex)), nom, 0));
  };
  for (let j = 0; j < o.segs; j++) {
    const a = S[j], b = S[j + 1];
    const tl = norm(cross(sub(b.C, a.C), sub(a.L, a.C)), up), tr = norm(cross(sub(a.R, a.C), sub(b.C, a.C)), up);
    const topL = tl[1] < 0 ? mul(tl, -1) : tl, topR = tr[1] < 0 ? mul(tr, -1) : tr;
    quad(a.L, a.C, b.C, b.L, topL, a.s, b.s, 0.16);
    quad(a.C, a.R, b.R, b.C, topR, a.s, b.s, -0.04);
    quad(a.L, b.L, b.D, a.D, mul(topL, -1), a.s, b.s, -0.3);
    quad(a.D, b.D, b.R, a.R, mul(topR, -1), a.s, b.s, -0.3);
  }
}

/** Flower head: a five-point bipyramid (10 triangles, closed). */
export function head(m, tex, c, r, rng, wind, shade = 0.75) {
  const ph = rng() * Math.PI * 2, top = [c[0], c[1] + r * 0.45, c[2]], bot = [c[0], c[1] - r * 0.55, c[2]];
  const ring = [];
  for (let j = 0; j < 5; j++) { const a = ph + (2 * Math.PI * j) / 5, rr = r * (j % 2 ? 0.92 : 1.05); ring.push([c[0] + Math.sin(a) * rr, c[1], c[2] + Math.cos(a) * rr]); }
  for (let j = 0; j < 5; j++) {
    const A = ring[j], B = ring[(j + 1) % 5];
    for (const [apex, up] of [[top, 1], [bot, -1]]) {
      let fn = norm(cross(sub(B, A), sub(apex, A)), [0, 0, 0]);
      if (fn[1] * up < 0) fn = mul(fn, -1);
      const nA = norm(add(norm(sub(A, c)), [0, up * 0.8, 0])), nB = norm(add(norm(sub(B, c)), [0, up * 0.8, 0]));
      const s = up > 0 ? shade : shade - 0.35;
      keep(m.face(tex, [A, B, apex], [nA, nB, [0, up, 0]], [uvOf(s, wind(A[1])), uvOf(s, wind(B[1])), uvOf(s + 0.15 * up, wind(apex[1]))], fn, 0));
    }
  }
}

/** Grass blade: a thin three-sided pyramid from a base triangle to a tip (4 triangles, closed). */
export function blade(m, tex, base, tip, r, ph, wind, h) {
  const B = [0, 1, 2].map((k) => { const a = ph + (2 * Math.PI * k) / 3; return [base[0] + Math.sin(a) * r, base[1], base[2] + Math.cos(a) * r]; });
  const c = base;
  for (let k = 0; k < 3; k++) {
    const A = B[k], C = B[(k + 1) % 3];
    let fn = norm(cross(sub(C, A), sub(tip, A)), [0, 0, 0]);
    const mid = mul(add(A, C), 0.5);
    if (dot(fn, sub(mid, c)) < 0) fn = mul(fn, -1);
    const n = norm(add(fn, [0, 0.8, 0]));
    keep(m.face(tex, [A, C, tip], [n, n, norm(add(n, [0, 1, 0]))], [uvOf(0.1, 0), uvOf(0.1, 0), uvOf(0.95, wind(tip[1]))], fn, 0));
  }
  keep(m.face(tex, [B[0], B[2], B[1]], [0, -1, 0], [uvOf(0.05, 0), uvOf(0.05, 0), uvOf(0.05, 0)], [0, -1, 0], 0));
  void h;
}

// ---------- 2D outlines (x, z) ----------
/** Signed area (x, z): > 0 = counter-clockwise seen from +y... (x right, z down the image). */
export function area2(P) { let a = 0; for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; }
/** Outline moved inward by d (mitred, mitre capped at 3 d). Works for convex and gently concave outlines. */
export function insetPoly(P0, d) {
  const P = area2(P0) < 0 ? P0.slice().reverse() : P0.slice();
  const n = P.length, out = [];
  for (let i = 0; i < n; i++) {
    const a = P[(i - 1 + n) % n], b = P[i], c = P[(i + 1) % n];
    const e1 = norm([b[0] - a[0], 0, b[1] - a[1]]), e2 = norm([c[0] - b[0], 0, c[1] - b[1]]);
    // inward normal of a counter-clockwise (x, z) outline: (-ez, ex)
    const n1 = [-e1[2], e1[0]], n2 = [-e2[2], e2[0]];
    let bx = n1[0] + n2[0], bz = n1[1] + n2[1];
    const bl = Math.hypot(bx, bz) || 1; bx /= bl; bz /= bl;
    const cosh = Math.max(0.34, bx * n1[0] + bz * n1[1]);
    out.push([b[0] + (bx * d) / cosh, b[1] + (bz * d) / cosh]);
  }
  return out;
}
/** Is (x, z) inside the outline P? */
export function inside2(P, x, z) {
  let c = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const a = P[i], b = P[j]; if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) c = !c; }
  return c;
}
