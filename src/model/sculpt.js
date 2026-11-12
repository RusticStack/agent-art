// sculpt (V3b): one continuous surface from a list of shapes joined by smooth unions and cuts.
//
// sculpt {shapes:[{kind, .., op?, blend?, color?, mirror?, at?, rotate?}, ..], voxel?, max_error?, triangles?, feature_angle?}
//   The shapes are distance fields added (op "add", default), cut away ("cut") or intersected ("intersect") in list
//   order; blend is the fillet radius of that join (0 = a crisp crease). The surface is contoured on a voxel grid
//   (dual contouring: sharp creases survive), simplified to the error bound, and every corner takes the field's own
//   normal (custom normals: curved skins shade cleanly, creases stay hard, nothing is blotchy after a cut).
//   Kinds (lengths in metres in smooth):
//     body      {stations:[{z, w, top, bottom?, x?, y?, power?, power_bottom?}], lens?}  a fuselage along z: at each
//               station a section w wide each side, top above / bottom below its centre (x, y); power 2 = ellipse,
//               4+ = boxy, 1 = diamond; lens:true|"top"|"bottom" = that half is a power curve meeting the other half
//               on a crisp chine. Values are interpolated smoothly between stations (no overshoot).
//     ellipsoid {r:[rx,ry,rz] | r}        capsule {from, to, r, r_end?}        box {size:[w,h,d], radius?}
//     cylinder  {r, h, r_end?} (axis y, centred)                               half {normal:[x,y,z]} (the side the normal points to)
//   Faces take the colour of the shape whose surface they lie on (a cut with a colour paints its own walls).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Mesh } from './mesh.js';
import { curTexelScale } from './style.js';
import { num } from './args.js';
import { uvFace } from './faces.js';
import { soupOf, pointOf } from '../meshkit.js';
import { relaxSkin, skinLumpiness } from './skinrelax.js';
import { simplifySoup } from '../simplify.js';
import { loadBlueprint, loopPoints, bboxOf, polyDist, VIEW_AXES } from './bpread.js';
import { hullFrame } from './hullsec.js';

const KINDS = ['body', 'hull', 'prism', 'views', 'ellipsoid', 'capsule', 'box', 'cylinder', 'half'];
const OPS = ['add', 'cut', 'intersect'];
const D2R = Math.PI / 180;
const isArr3 = (v) => Array.isArray(v) && v.length === 3 && v.every((x) => Number.isFinite(Number(x)));
const v3 = (v, d, what) => {
  if (v === undefined || v === null) return d;
  if (!isArr3(v)) throw new Error(`${what} must be [x, y, z] (numbers)`);
  return v.map(Number);
};

/** Rotation matrix (row-major 3x3) of rotate [x,y,z] degrees: X first, then Y, then Z (the part convention). */
function rotMat(r) {
  const [ax, ay, az] = r.map((d) => d * D2R);
  const cx = Math.cos(ax), sx = Math.sin(ax), cy = Math.cos(ay), sy = Math.sin(ay), cz = Math.cos(az), sz = Math.sin(az);
  const X = [1, 0, 0, 0, cx, -sx, 0, sx, cx], Y = [cy, 0, sy, 0, 1, 0, -sy, 0, cy], Z = [cz, -sz, 0, sz, cz, 0, 0, 0, 1];
  const mm = (A, B) => { const o = new Array(9); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o[i * 3 + j] = A[i * 3] * B[j] + A[i * 3 + 1] * B[3 + j] + A[i * 3 + 2] * B[6 + j]; return o; };
  return mm(Z, mm(Y, X));
}

// ---------- smooth joins ----------
const smin = (a, b, k) => { if (k <= 0) return Math.min(a, b); const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
const smax = (a, b, k) => -smin(-a, -b, k);

// ---------- monotone cubic (Fritsch-Carlson) per station value: smooth, never overshoots ----------
function monotone(xs, ys) {
  const n = xs.length;
  if (n === 1) return () => ys[0];
  const d = [], m = new Array(n).fill(0);
  for (let i = 0; i + 1 < n; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i + 1 < n; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i + 1 < n; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  return (x) => {
    if (x <= xs[0]) return ys[0];
    if (x >= xs[n - 1]) return ys[n - 1];
    let i = 0;
    while (i < n - 2 && x > xs[i + 1]) i++;
    const h = xs[i + 1] - xs[i], t = (x - xs[i]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}

// ---------- 2D section distance (first-order: F / |grad F|) ----------
const EPS = 1e-4;
/** Superellipse |x/a|^n + |y/b|^n = 1 (homogeneous form). */
function superD(x, y, a, b, n) {
  const u = Math.abs(x) / a, v = Math.abs(y) / b;
  if (u < 1e-12 && v < 1e-12) return -Math.min(a, b);
  const un = Math.pow(u, n), vn = Math.pow(v, n), s = un + vn, G = Math.pow(s, 1 / n);
  const k = Math.pow(s, 1 / n - 1);
  const gx = (u > 0 ? (k * un) / u : 0) / a, gy = (v > 0 ? (k * vn) / v : 0) / b;
  const gl = Math.hypot(gx, gy) || 1;
  return (G - 1) / gl;
}
/** Lens half: y = b (1 - |x/a|^n) meets y = 0 at x = a at an angle (a crisp chine). */
function lensD(x, y, a, b, n) {
  const u = Math.abs(x) / a;
  const F = Math.pow(u, n) + Math.abs(y) / b - 1;
  const gx = (n * Math.pow(u, n - 1)) / a, gy = 1 / b;
  return F / Math.hypot(gx, gy);
}

// ---------- shapes -> local distance functions ----------
function bodyShape(s, i) {
  const st = s.stations;
  if (!Array.isArray(st) || st.length < 2) throw new Error(`sculpt shapes[${i}] (body) needs stations: [{z, w, top, bottom?}, ..] (2 or more, z along the body). Example: stations:[{z:-3, w:0.6, top:0.5, bottom:0.4}, {z:3, w:0.05, top:0.05, bottom:0.05}]`);
  const S = st.map((o, k) => {
    if (!o || typeof o !== 'object' || !Number.isFinite(Number(o.z))) throw new Error(`sculpt shapes[${i}].stations[${k}] needs z (where along the body), w (half width), top (height above the centre)`);
    const w = num(o.w, 0.5 * 32, `stations[${k}].w`), top = num(o.top ?? o.h, w, `stations[${k}].top`), bottom = num(o.bottom, top, `stations[${k}].bottom`);
    if (w < 0 || top < 0 || bottom < 0) throw new Error(`sculpt shapes[${i}].stations[${k}]: w, top and bottom must be >= 0`);
    const pw = num(o.power, 2, `stations[${k}].power`), pb = num(o.power_bottom, pw, `stations[${k}].power_bottom`);
    if (pw < 0.5 || pb < 0.5) throw new Error(`sculpt shapes[${i}].stations[${k}]: power must be >= 0.5 (2 = ellipse, 4 = boxy, 1 = diamond)`);
    return { z: Number(o.z), w, top, bottom, x: num(o.x, 0, 'x'), y: num(o.y, 0, 'y'), pw, pb };
  });
  for (let k = 1; k < S.length; k++) if (!(S[k].z > S[k - 1].z)) throw new Error(`sculpt shapes[${i}] (body): station z must increase (stations[${k}].z = ${S[k].z / 32} m is not after ${S[k - 1].z / 32} m)`);
  const zs = S.map((o) => o.z), f = {};
  // tabulated (1024 steps along z, linear between): the field is evaluated millions of times
  const M = 1024, za = zs[0], zb = zs[zs.length - 1], dzs = (zb - za) / M;
  for (const key of ['w', 'top', 'bottom', 'x', 'y', 'pw', 'pb']) {
    const fn = monotone(zs, S.map((o) => o[key])), tab = new Float64Array(M + 1);
    for (let q = 0; q <= M; q++) tab[q] = fn(za + q * dzs);
    f[key] = (z) => { const t = Math.max(0, Math.min(M, (z - za) / dzs)), q = Math.min(M - 1, Math.floor(t)), r = t - q; return tab[q] + (tab[q + 1] - tab[q]) * r; };
  }
  const lens = s.lens === true ? 'both' : s.lens || null;
  if (lens && !['both', 'top', 'bottom'].includes(lens)) throw new Error(`sculpt shapes[${i}].lens must be true, "top" or "bottom"`);
  const z0 = zs[0], z1 = zs[zs.length - 1];
  // section: a fixed outline in the unit box (x -1..1 across w, y -1..1 across top / bottom) instead of the power curves
  const sec = Array.isArray(s.section) ? loopPoints(s.section, `shapes[${i}].section`) : null;
  const d = (p) => {
    const z = Math.min(z1, Math.max(z0, p[2]));
    const a = Math.max(EPS, f.w(z)), xc = f.x(z), yc = f.y(z);
    const x = p[0] - xc, y = p[1] - yc, up = y >= 0;
    const b = Math.max(EPS, up ? f.top(z) : f.bottom(z)), n = up ? f.pw(z) : f.pb(z);
    const d2 = sec ? polyDist(sec, x / a, (p[1] - yc) / b) * Math.min(a, b) : (lens === 'both' || (lens === 'top' && up) || (lens === 'bottom' && !up)) ? lensD(x, y, a, b, n) : superD(x, y, a, b, n);
    const dz = Math.max(z0 - p[2], p[2] - z1);
    return Math.min(Math.max(d2, dz), 0) + Math.hypot(Math.max(d2, 0), Math.max(dz, 0));
  };
  let wx = 0, ylo = Infinity, yhi = -Infinity;
  for (let k = 0; k <= 64; k++) { const z = z0 + ((z1 - z0) * k) / 64; wx = Math.max(wx, Math.abs(f.x(z)) + f.w(z)); ylo = Math.min(ylo, f.y(z) - f.bottom(z)); yhi = Math.max(yhi, f.y(z) + f.top(z)); }
  return { d, box: [[-wx, ylo, z0], [wx, yhi, z1]] };
}
/**
 * A blueprint hull as a distance field: at each z the section curve (blueprint.sections, or the front outline, or
 * round) scaled into the station box from the top and side outlines. Tabulated along z for speed.
 */
function hullShape(bp, id, o, i, k = 32) {
  const fr = hullFrame(bp, id, o);
  const Q = 256, za = fr.z0, dz = (fr.z1 - fr.z0) / Q, tab = [];
  for (let q = 0; q <= Q; q++) {
    const z = za + q * dz, b = fr.box(z), c = fr.curve(z);
    const cx = ((b.xl + b.xr) / 2) * k, hx = Math.max(1e-4, ((b.xr - b.xl) / 2) * k), cy = ((b.yb + b.yt) / 2) * k, hy = Math.max(1e-4, ((b.yt - b.yb) / 2) * k);
    tab.push({ cx, hx, cy, hy, P: c.pts.map(([u, v]) => [cx + u * hx, cy + v * hy]) });
  }
  const Z0 = fr.z0 * k, Z1 = fr.z1 * k;
  let xlo = Infinity, xhi = -Infinity, ylo = Infinity, yhi = -Infinity;
  for (const t of tab) { xlo = Math.min(xlo, t.cx - t.hx); xhi = Math.max(xhi, t.cx + t.hx); ylo = Math.min(ylo, t.cy - t.hy); yhi = Math.max(yhi, t.cy + t.hy); }
  return {
    d: (p) => {
      // linear between the two nearest tabulated stations: a step in z would show as a seam in the normals
      const f = Math.max(0, Math.min(Q, (p[2] / k - za) / dz)), q0 = Math.min(Q - 1, Math.floor(f)), r = f - q0;
      const d2 = polyDist(tab[q0].P, p[0], p[1]) * (1 - r) + polyDist(tab[q0 + 1].P, p[0], p[1]) * r;
      const dd = Math.max(Z0 - p[2], p[2] - Z1);
      return Math.min(Math.max(d2, dd), 0) + Math.hypot(Math.max(d2, 0), Math.max(dd, 0));
    },
    box: [[xlo, ylo, Z0], [xhi, yhi, Z1]],
  };
}function prismShape(s, i, k) {
  const view = s.plane ?? s.view ?? 'side';
  const ax = VIEW_AXES[view];
  if (!ax) throw new Error(`sculpt shapes[${i}] (prism): plane must be side (z,y; depth x), top (z,x; depth y) or front (x,y; depth z)`);
  const P = loopPoints(s.pts, `shapes[${i}].pts`).map(([u, v]) => [u * k, v * k]);
  const H = (Array.isArray(s.holes) ? s.holes : []).map((h, q) => loopPoints(h, `shapes[${i}].holes[${q}]`).map(([u, v]) => [u * k, v * k]));
  const dep = s.depth === undefined || s.depth === null ? [-1e6, 1e6] : Array.isArray(s.depth) ? s.depth.map((x) => Number(x) * k).sort((a, b) => a - b) : [-Math.abs(Number(s.depth) * k) / 2, Math.abs(Number(s.depth) * k) / 2];
  if (!dep.every(Number.isFinite)) throw new Error(`sculpt shapes[${i}] (prism): depth must be [d0, d1] or one number`);
  const bb = bboxOf(P), lo = [0, 0, 0], hi = [0, 0, 0];
  lo[ax.u] = bb[0]; hi[ax.u] = bb[2]; lo[ax.v] = bb[1]; hi[ax.v] = bb[3]; lo[ax.d] = Math.max(dep[0], -1e5); hi[ax.d] = Math.min(dep[1], 1e5);
  return {
    d: (p) => { const d2 = polyDist(P, p[ax.u], p[ax.v], H), dz = Math.max(dep[0] - p[ax.d], p[ax.d] - dep[1]); return Math.min(Math.max(d2, dz), 0) + Math.hypot(Math.max(d2, 0), Math.max(dz, 0)); },
    box: [lo, hi],
  };
}
function shapeLocal(s, i, a, ctx) {
  const kind = s.kind ?? 'ellipsoid';
  if (kind === 'body') return bodyShape(s, i);
  if (kind === 'hull') {
    if (typeof s.path !== 'string') throw new Error(`sculpt shapes[${i}] (hull) needs path: "<blueprint path id>" (drawn in the top and side views of the part's blueprint)`);
    return hullShape(loadBlueprint(s.blueprint ?? a.blueprint, null, ctx && ctx.getModel), s.path, s, i);
  }
  if (kind === 'prism') return prismShape(s, i, 1);
  if (kind === 'views') {
    // V3d: the visual hull of a drawing as ONE shape (each view's outline pushed through the others' extents,
    // intersected with soften as the fillet), optionally intersected with the section loft (crown: curvature across
    // a view, so a straight outline does not give a flat top); being one shape it can be added / blended anywhere
    const parts = (Array.isArray(s.prisms) ? s.prisms : []).map((q, j) => prismShape(q, `${i}.${j}`, 1));
    if (parts.length < 2) throw new Error(`sculpt shapes[${i}] (views) needs prisms: two or more {plane, pts, depth} (the outline in each view)`);
    if (s.crown_hull) parts.push(hullShape(loadBlueprint(s.crown_hull.blueprint), s.crown_hull.path, s.crown_hull, i));
    const kb = Math.max(0, Number(s.soften) || 0);
    const lo = [-Infinity, -Infinity, -Infinity], hi = [Infinity, Infinity, Infinity];
    for (const q of parts) for (let c = 0; c < 3; c++) { lo[c] = Math.max(lo[c], q.box[0][c]); hi[c] = Math.min(hi[c], q.box[1][c]); }
    return { d: (p) => { let f = parts[0].d(p); for (let q = 1; q < parts.length; q++) f = smax(f, parts[q].d(p), kb); return f; }, box: [lo, hi] };
  }
  if (kind === 'ellipsoid') {
    const r = Array.isArray(s.r) ? v3(s.r, null, `shapes[${i}].r`) : [1, 1, 1].map(() => num(s.r, 0.5 * 32, `shapes[${i}].r`));
    if (r.some((x) => x <= 0)) throw new Error(`sculpt shapes[${i}] (ellipsoid): r must be > 0`);
    return { d: (p) => { const k0 = Math.hypot(p[0] / r[0], p[1] / r[1], p[2] / r[2]), k1 = Math.hypot(p[0] / (r[0] * r[0]), p[1] / (r[1] * r[1]), p[2] / (r[2] * r[2])); return k1 > 1e-12 ? (k0 * (k0 - 1)) / k1 : -Math.min(...r); }, box: [r.map((x) => -x), r] };
  }
  if (kind === 'capsule') {
    const a = v3(s.from, [0, 0, -16], `shapes[${i}].from`), b = v3(s.to, [0, 0, 16], `shapes[${i}].to`);
    const r0 = num(s.r, 0.25 * 32, `shapes[${i}].r`), r1 = num(s.r_end, r0, `shapes[${i}].r_end`);
    if (r0 < 0 || r1 < 0) throw new Error(`sculpt shapes[${i}] (capsule): r must be >= 0`);
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2 || 1e-9;
    const R = Math.max(r0, r1);
    return { d: (p) => { const ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]], t = Math.max(0, Math.min(1, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / L2)); return Math.hypot(ap[0] - ab[0] * t, ap[1] - ab[1] * t, ap[2] - ab[2] * t) - (r0 + (r1 - r0) * t); }, box: [[0, 1, 2].map((k) => Math.min(a[k], b[k]) - R), [0, 1, 2].map((k) => Math.max(a[k], b[k]) + R)] };
  }
  if (kind === 'box') {
    const sz = Array.isArray(s.size) ? v3(s.size, null, `shapes[${i}].size`) : [1, 1, 1].map(() => num(s.size, 1 * 32, `shapes[${i}].size`));
    const h = sz.map((x) => x / 2), rr = Math.min(num(s.radius, 0, `shapes[${i}].radius`), ...h);
    if (h.some((x) => x <= 0)) throw new Error(`sculpt shapes[${i}] (box): size must be > 0`);
    return { d: (p) => { const q = [0, 1, 2].map((k) => Math.abs(p[k]) - h[k] + rr); return Math.hypot(Math.max(q[0], 0), Math.max(q[1], 0), Math.max(q[2], 0)) + Math.min(Math.max(q[0], q[1], q[2]), 0) - rr; }, box: [h.map((x) => -x), h] };
  }
  if (kind === 'cylinder') {
    const r0 = num(s.r, 0.25 * 32, `shapes[${i}].r`), r1 = num(s.r_end, r0, `shapes[${i}].r_end`), hh = num(s.h, 1 * 32, `shapes[${i}].h`) / 2;
    if (r0 < 0 || r1 < 0 || hh <= 0) throw new Error(`sculpt shapes[${i}] (cylinder): r >= 0 and h > 0`);
    const slope = (r1 - r0) / (2 * hh), cs = 1 / Math.sqrt(1 + slope * slope), R = Math.max(r0, r1);
    return { d: (p) => { const t = Math.max(-hh, Math.min(hh, p[1])), rr = r0 + (r1 - r0) * ((t + hh) / (2 * hh)); const dr = (Math.hypot(p[0], p[2]) - rr) * cs, dy = Math.abs(p[1]) - hh; return Math.min(Math.max(dr, dy), 0) + Math.hypot(Math.max(dr, 0), Math.max(dy, 0)); }, box: [[-R, -hh, -R], [R, hh, R]] };
  }
  if (kind === 'half') {
    const n0 = v3(s.normal, [0, 1, 0], `shapes[${i}].normal`), l = Math.hypot(...n0);
    if (l < 1e-9) throw new Error(`sculpt shapes[${i}] (half): normal must not be [0,0,0]`);
    const n = n0.map((x) => x / l);
    return { d: (p) => -(p[0] * n[0] + p[1] * n[1] + p[2] * n[2]), box: null, half: true };
  }
  throw new Error(`sculpt shapes[${i}].kind must be one of ${KINDS.join(', ')} (got ${JSON.stringify(kind)})`);
}

/** Compile the shape list: world distance functions, ops, colours, bounds. */
export function compileShapes(a, ctx) {
  const list = a.shapes ?? [{ kind: 'ellipsoid', r: [0.5 * 32, 0.3 * 32, 1 * 32] }];
  if (!Array.isArray(list) || !list.length) throw new Error('sculpt needs shapes: [{kind:"body"|"ellipsoid"|"capsule"|"box"|"cylinder"|"half", .., op?:"add"|"cut"|"intersect", blend?}, ..]. Example: shapes:[{kind:"ellipsoid", r:[1,0.5,3]}, {kind:"capsule", from:[0,0,0], to:[2,-0.3,-1], r:0.3, blend:0.4}]');
  const out = [];
  list.forEach((s, i) => {
    if (!s || typeof s !== 'object') throw new Error(`sculpt shapes[${i}] must be an object {kind, ..}`);
    const op = s.op ?? 'add';
    if (!OPS.includes(op)) throw new Error(`sculpt shapes[${i}].op must be "add" (smooth union), "cut" (carve away) or "intersect" (keep the overlap); got ${JSON.stringify(op)}`);
    if (i === 0 && op !== 'add') throw new Error('sculpt shapes[0] must be op "add" (the first shape is the start of the surface; cuts come after)');
    const L = shapeLocal(s, i, a, ctx);
    if (L.half && op === 'add') throw new Error(`sculpt shapes[${i}]: a half space cannot be added (it is endless); use op:"cut" or "intersect"`);
    const at = v3(s.at, [0, 0, 0], `shapes[${i}].at`), R = s.rotate !== undefined ? rotMat(v3(s.rotate, null, `shapes[${i}].rotate`)) : null;
    const blend = num(s.blend, 0, `shapes[${i}].blend`);
    if (blend < 0) throw new Error(`sculpt shapes[${i}].blend must be >= 0 (the fillet radius of the join; 0 = crisp)`);
    const mirror = s.mirror === 'x' || s.mirror === true ? true : s.mirror === undefined || s.mirror === null || s.mirror === false ? false : (() => { throw new Error(`sculpt shapes[${i}].mirror must be "x" (a copy mirrored across x = 0)`); })();
    const local = (p) => {
      const q = [p[0] - at[0], p[1] - at[1], p[2] - at[2]];
      return R ? [R[0] * q[0] + R[3] * q[1] + R[6] * q[2], R[1] * q[0] + R[4] * q[1] + R[7] * q[2], R[2] * q[0] + R[5] * q[1] + R[8] * q[2]] : q;
    };
    const one = (p) => L.d(local(p));
    const d = mirror ? (p) => Math.min(one(p), one([-p[0], p[1], p[2]])) : one;
    let box = null;
    if (L.box) {
      const [lo, hi] = L.box, mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (let c = 0; c < 8; c++) {
        const q = [c & 1 ? hi[0] : lo[0], c & 2 ? hi[1] : lo[1], c & 4 ? hi[2] : lo[2]];
        const w = R ? [R[0] * q[0] + R[1] * q[1] + R[2] * q[2], R[3] * q[0] + R[4] * q[1] + R[5] * q[2], R[6] * q[0] + R[7] * q[1] + R[8] * q[2]] : q;
        const pts = [[w[0] + at[0], w[1] + at[1], w[2] + at[2]]];
        if (mirror) pts.push([-pts[0][0], pts[0][1], pts[0][2]]);
        for (const pp of pts) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], pp[k]); mx[k] = Math.max(mx[k], pp[k]); }
      }
      box = [mn, mx];
    }
    const ref = s.texture ?? s.color;
    out.push({ d, op, blend, box, tex: s._tex ?? (ref !== undefined ? ctx.tex(ref) : null), kind: s.kind ?? 'ellipsoid' });
  });
  // a shape's distance is at least its box distance: skip the exact evaluation when the box alone shows the
  // shape cannot change the result (most points of the grid are far from most shapes)
  const boxD = (b, p) => { let s = 0; for (let q = 0; q < 3; q++) { const d = Math.max(b[0][q] - p[q], 0, p[q] - b[1][q]); s += d * d; } return Math.sqrt(s); };
  const field = (p) => {
    let f = Infinity;
    for (const s of out) {
      if (s.box && f !== Infinity) {
        const bd = boxD(s.box, p);
        if (s.op === 'add' ? bd - f > s.blend : s.op === 'cut' ? bd + f > s.blend : false) continue;
      }
      const g = s.d(p);
      if (s.op === 'add') f = f === Infinity ? g : smin(f, g, s.blend);
      else if (s.op === 'cut') f = smax(f, -g, s.blend);
      else f = smax(f, g, s.blend);
    }
    return f;
  };
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  let pad = 0;
  for (const s of out) { if (s.op === 'add' && s.box) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], s.box[0][k]); mx[k] = Math.max(mx[k], s.box[1][k]); } pad = Math.max(pad, s.blend); }
  return { shapes: out, field, bounds: { min: mn.map((v) => v - pad * 0.5), max: mx.map((v) => v + pad * 0.5) } };
}

function solve3(M, r) {
  const [a, b, c, d, e, f, g, h, i] = M;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (Math.abs(det) < 1e-14) return null;
  return [
    (r[0] * (e * i - f * h) - b * (r[1] * i - f * r[2]) + c * (r[1] * h - e * r[2])) / det,
    (a * (r[1] * i - f * r[2]) - r[0] * (d * i - f * g) + c * (d * r[2] - r[1] * g)) / det,
    (a * (e * r[2] - r[1] * h) - b * (d * r[2] - r[1] * g) + r[0] * (d * h - e * g)) / det,
  ];
}

/**
 * Dual contouring of field on a grid (narrow band: exact values only near the surface). -> {V, F (triangles, outward)}.
 */
export function contour(field, bounds, h, maxPoints = 16e6) {
  const o = bounds.min.map((v) => v - 2 * h + h * 0.0731);
  const n = bounds.max.map((v, k) => Math.ceil((v - o[k] + 2 * h) / h) + 1);
  const N = n[0] * n[1] * n[2];
  if (N > maxPoints) throw new Error(`sculpt grid ${n.join(' x ')} = ${N} points is too fine; raise voxel (now ${+(h / 32).toFixed(4)} m) or shrink the shapes`);
  const I = (i, j, k) => (k * n[1] + j) * n[0] + i;
  const F = new Float32Array(N);
  const P = (i, j, k) => [o[0] + i * h, o[1] + j * h, o[2] + k * h];
  // coarse pass every C points; cells far from the surface take the sign of their corners
  const C = 4, nc = n.map((x) => Math.ceil((x - 1) / C) + 1);
  const Fc = new Float32Array(nc[0] * nc[1] * nc[2]);
  const Ic = (i, j, k) => (k * nc[1] + j) * nc[0] + i;
  for (let k = 0; k < nc[2]; k++) for (let j = 0; j < nc[1]; j++) for (let i = 0; i < nc[0]; i++) Fc[Ic(i, j, k)] = field(P(Math.min(i * C, n[0] - 1), Math.min(j * C, n[1] - 1), Math.min(k * C, n[2] - 1)));
  const band = 3 * C * h;
  const done = new Uint8Array(N);
  for (let k = 0; k + 1 < nc[2]; k++) for (let j = 0; j + 1 < nc[1]; j++) for (let i = 0; i + 1 < nc[0]; i++) {
    let lo = Infinity, hi = -Infinity, minA = Infinity;
    for (let c = 0; c < 8; c++) { const v = Fc[Ic(i + (c & 1), j + ((c >> 1) & 1), k + ((c >> 2) & 1))]; lo = Math.min(lo, v); hi = Math.max(hi, v); minA = Math.min(minA, Math.abs(v)); }
    const near = lo <= 0 && hi >= 0 ? true : minA < band;
    const i1 = Math.min(i * C + C, n[0] - 1), j1 = Math.min(j * C + C, n[1] - 1), k1 = Math.min(k * C + C, n[2] - 1);
    for (let kk = k * C; kk <= k1; kk++) for (let jj = j * C; jj <= j1; jj++) for (let ii = i * C; ii <= i1; ii++) {
      const x = I(ii, jj, kk);
      if (done[x] === 2) continue;
      if (near) { F[x] = field(P(ii, jj, kk)); done[x] = 2; }
      else if (!done[x]) { F[x] = lo > 0 ? band : -band; done[x] = 1; }
    }
  }
  // the outer shell of the grid is always outside (closed surface)
  for (let k = 0; k < n[2]; k++) for (let j = 0; j < n[1]; j++) for (let i = 0; i < n[0]; i++) if (i === 0 || j === 0 || k === 0 || i === n[0] - 1 || j === n[1] - 1 || k === n[2] - 1) F[I(i, j, k)] = Math.max(F[I(i, j, k)], h * 0.5);
  const e = h * 0.2;
  const grad = (p) => {
    const gx = field([p[0] + e, p[1], p[2]]) - field([p[0] - e, p[1], p[2]]);
    const gy = field([p[0], p[1] + e, p[2]]) - field([p[0], p[1] - e, p[2]]);
    const gz = field([p[0], p[1], p[2] + e]) - field([p[0], p[1], p[2] - e]);
    const l = Math.hypot(gx, gy, gz);
    return l > 1e-12 ? [gx / l, gy / l, gz / l] : [0, 0, 0];
  };
  // an edge's crossing is shared by the four cells around it: computed once (V3d build time)
  const xcache = new Map();
  const crossing = (a, idx) => {
    const ck = I(idx[0], idx[1], idx[2]) * 3 + a;
    let got = xcache.get(ck);
    if (!got) { got = crossing0(a, idx); xcache.set(ck, got); }
    return got;
  };
  const crossing0 = (a, idx) => {
    const p0 = P(...idx), e1 = idx.slice(); e1[a]++;
    let f0 = F[I(...idx)], f1 = F[I(...e1)];
    let t0 = 0, t1 = 1, t = f0 / (f0 - f1);
    for (let it = 0; it < 3; it++) {
      const p = p0.slice(); p[a] += t * h;
      const fp = field(p);
      if (Math.abs(fp) < h * 1e-4) break;
      if ((fp < 0) === (f0 < 0)) { t0 = t; f0 = fp; } else { t1 = t; f1 = fp; }
      t = t0 + (t1 - t0) * (f0 / (f0 - f1));
    }
    const p = p0.slice(); p[a] += t * h;
    return [p, grad(p)];
  };
  const axes = [[0, 1, 2], [1, 2, 0], [2, 0, 1]];
  const V = [], cellV = new Map();
  const cellVertex = (i, j, k) => {
    const key = I(i, j, k);
    const got = cellV.get(key);
    if (got !== undefined) return got;
    const pts = [], nrms = [];
    for (let a = 0; a < 3; a++) {
      const [, b, c] = axes[a];
      for (let u = 0; u < 2; u++) for (let v = 0; v < 2; v++) {
        const idx = [i, j, k]; idx[b] += u; idx[c] += v;
        const e2 = idx.slice(); e2[a] += 1;
        if ((F[I(...idx)] < 0) === (F[I(...e2)] < 0)) continue;
        const [p, nn] = crossing(a, idx);
        pts.push(p); nrms.push(nn);
      }
    }
    const mass = [0, 0, 0];
    for (const p of pts) for (let q = 0; q < 3; q++) mass[q] += p[q] / pts.length;
    let x = mass;
    if (pts.length) {
      const lam = 0.08, M = [lam, 0, 0, 0, lam, 0, 0, 0, lam], r = [lam * mass[0], lam * mass[1], lam * mass[2]];
      pts.forEach((p, q) => { const nn = nrms[q], dd = nn[0] * p[0] + nn[1] * p[1] + nn[2] * p[2]; for (let a = 0; a < 3; a++) { for (let b = 0; b < 3; b++) M[a * 3 + b] += nn[a] * nn[b]; r[a] += nn[a] * dd; } });
      const sol = solve3(M, r);
      if (sol) x = sol;
      const lo = P(i, j, k);
      x = x.map((v, a) => Math.max(lo[a], Math.min(lo[a] + h, v)));
    }
    V.push(x); cellV.set(key, V.length - 1);
    return V.length - 1;
  };
  const T = [];
  for (let k = 1; k < n[2] - 1; k++) for (let j = 1; j < n[1] - 1; j++) for (let i = 1; i < n[0] - 1; i++) {
    const here = F[I(i, j, k)] < 0;
    for (let a = 0; a < 3; a++) {
      const e2 = [i, j, k]; e2[a] += 1;
      if (e2[a] >= n[a] - 1) continue;
      if ((F[I(...e2)] < 0) === here) continue;
      const [, b, c] = axes[a];
      const at = (db, dc) => { const q = [i, j, k]; q[b] += db; q[c] += dc; return cellVertex(q[0], q[1], q[2]); };
      let quad = [at(-1, -1), at(0, -1), at(0, 0), at(-1, 0)];
      if (!here) quad = quad.reverse();
      const [q0, q1, q2, q3] = quad.map((x) => V[x]);
      const cr = (A, B, Cc) => { const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], w = [Cc[0] - A[0], Cc[1] - A[1], Cc[2] - A[2]]; return [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]; };
      const ag = (x, y) => (x[0] * y[0] + x[1] * y[1] + x[2] * y[2]) / ((Math.hypot(...x) * Math.hypot(...y)) || 1);
      if (ag(cr(q0, q1, q2), cr(q0, q2, q3)) >= ag(cr(q0, q1, q3), cr(q1, q2, q3))) T.push([quad[0], quad[1], quad[2]], [quad[0], quad[2], quad[3]]);
      else T.push([quad[0], quad[1], quad[3]], [quad[1], quad[2], quad[3]]);
    }
  }
  return { V, F: T.filter(([x, y, z]) => x !== y && y !== z && x !== z), grid: n };
}

const GEO_CACHE = new Map();
// error samples kept per triangle while simplifying (V3d build time: bounded work per collapse)
const SAMPLE_CAP = 48;
const SKIP = new Set(['color', 'texture', '_tex', 'name', 'id', 'material']);
/** Cache key of the geometry inputs (a blueprint file adds its modification time). */
function geoKey(a) {
  const files = [];
  const s = JSON.stringify(Object.assign({}, a), (k, v) => { if (SKIP.has(k)) return undefined; if (k === 'blueprint' && typeof v === 'string') { try { files.push(fs.statSync(v).mtimeMs); } catch { files.push(0); } } return v; });
  return `${s}|${files.join(',')}|${curTexelScale()}`;
}
// V3d (build time): the contoured + simplified geometry also persists under <home>/cache/sculpt, keyed by a hash of its
// inputs, so a rebuild in a new session (or after a layer / colour change) skips contouring. Inputs that name a model
// or a file (blueprint:"<name>") are not cached on disk (their content is not in the key).
const DISK_VER = 'v3d-1';
const diskFile = (ctx, key) => {
  if (!ctx || !ctx.cacheDir || /"blueprint":"/.test(key)) return null;
  return path.join(ctx.cacheDir, 'sculpt', `${crypto.createHash('sha1').update(`${DISK_VER}|${key}`).digest('hex')}.json`);
};
function diskGet(ctx, key) {
  const f = diskFile(ctx, key);
  if (!f) return null;
  try {
    const o = JSON.parse(fs.readFileSync(f, 'utf8'));
    if (o.key !== key) return null;
    const b = Buffer.from(o.P, 'base64'), P = new Float64Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
    const flat = o.tris, tris = [];
    for (let q = 0; q < flat.length; q += 3) tris.push([flat[q], flat[q + 1], flat[q + 2]]);
    return { P: o.Ptype === 'array' ? Array.from(P) : P, tris, dcTris: o.dcTris };
  } catch { return null; }
}
function diskPut(ctx, key, geo) {
  const f = diskFile(ctx, key);
  if (!f) return;
  try {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const P = Float64Array.from(geo.P);
    fs.writeFileSync(f, JSON.stringify({ key, Ptype: Array.isArray(geo.P) ? 'array' : 'f64', P: Buffer.from(P.buffer).toString('base64'), tris: geo.tris.flat(), dcTris: geo.dcTris }));
  } catch { /* a cache that cannot be written is only slower */ }
}
const GEO = { key: 'sculpt:geo', name: 'sculpt', width: 1, height: 1, data: Uint8ClampedArray.from([200, 200, 200, 255]) };

/** sculpt builder. */
export function sculpt(a, ctx) {
  const S = compileShapes(a, ctx);
  const { min, max } = S.bounds;
  if (!min.every(Number.isFinite)) throw new Error('sculpt: no shape to build (add at least one shape with op "add")');
  const longest = Math.max(...max.map((v, k) => v - min[k]));
  const h = num(a.voxel, Math.max(longest / 160, 0.01 * 32), 'voxel');
  if (!(h > 0)) throw new Error('sculpt voxel must be > 0 (the grid step: smaller = finer detail, more time)');
  const maxErr = num(a.max_error, h * 0.3, 'max_error');
  const target = a.triangles !== undefined ? Math.max(4, Math.round(num(a.triangles, 0, 'triangles'))) : 0;
  const fa = num(a.feature_angle, 30, 'feature_angle');
  const facet = a.facet === undefined || a.facet === null || a.facet === false ? 0 : num(a.facet, 0, 'facet');
  if (facet < 0) throw new Error('sculpt facet must be > 0 (the facet size: about 0.5-2 m on a 20 m ship)');
  const shade = a.shade ?? (facet > 0 ? 'flat' : 'smooth');
  if (!['flat', 'smooth', 'auto'].includes(shade)) throw new Error(`shade must be "flat" (every facet one plane), "smooth" (field normals, hard creases) or "auto" (smooth, but flat where neighbouring triangles meet sharper than crease); got ${JSON.stringify(shade)}`);
  // the contoured + simplified geometry is cached by its inputs (colours excluded): a create builds a model more
  // than once (reply, preview, export), and contouring + simplifying a hull takes seconds
  const key = geoKey(a);
  let geo0 = GEO_CACHE.get(key) ?? diskGet(ctx, key);
  if (geo0 && !GEO_CACHE.has(key)) GEO_CACHE.set(key, geo0);
  if (!geo0) {
    const t0 = performance.now();
    const { V, F } = contour(S.field, S.bounds, h);
    const t1 = performance.now();
    if (!F.length) throw new Error('sculpt: the shapes left no surface (every cut removed everything, or the shapes are smaller than the voxel)');
    // simplify to the error bound (default 0.3 voxel), optionally down to a triangle target
    const geo = new Mesh(), g = geo.group(GEO);
    for (const [x, y, z] of F) {
      const base = g.pos.length / 3, i0 = g.idx.length;
      for (const v of [x, y, z]) { g.pos.push(V[v][0], V[v][1], V[v][2]); g.nrm.push(0, 1, 0); g.uv.push(0, 0); }
      g.idx.push(base, base + 1, base + 2);
      g.faces.push({ v: base, vc: 3, i: i0, ic: 3, n: [0, 1, 0], mode: 0 });
    }
    let G = soupOf(geo);
    let r = simplifySoup(G, { maxError: maxErr, featureAngle: fa, seams: false, sampleCap: SAMPLE_CAP });
    // V3d (build time): a further pass starts from the error-bounded result, not again from every contour triangle
    const again = (o) => {
      const g2m = new Mesh(), g2 = g2m.group(GEO);
      for (const t of r.tris) {
        const base = g2.pos.length / 3, i0 = g2.idx.length;
        for (const id of t.p) { const q = pointOf(G.P, id); g2.pos.push(q[0], q[1], q[2]); g2.nrm.push(0, 1, 0); g2.uv.push(0, 0); }
        g2.idx.push(base, base + 1, base + 2);
        g2.faces.push({ v: base, vc: 3, i: i0, ic: 3, n: [0, 1, 0], mode: 0 });
      }
      G = soupOf(g2m);
      r = simplifySoup(G, o);
    };
    if (target && r.tris.length > target) again({ maxError: Infinity, target, featureAngle: fa, seams: false, sampleCap: SAMPLE_CAP });
    if (facet > 0) {
      // facets: decimate the smooth skin to about one triangle per facet-sized patch (an equilateral triangle of edge
      // facet), keeping feature lines; the facets are then flat-shaded (big deliberate planes that catch the light)
      let area = 0;
      for (const t of r.tris) { const [p, q, s] = t.p.map((id) => pointOf(G.P, id)); const u = q.map((v, k) => v - p[k]), w = s.map((v, k) => v - p[k]); area += Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2; }
      const want = Math.max(8, Math.round(area / (0.433 * facet * facet)));
      if (r.tris.length > want) again({ maxError: facet * 0.08, target: want, featureAngle: fa, seams: false, sampleCap: SAMPLE_CAP }); // within 8 % of a facet (+ max_error) of the smooth form
    }
    if (process.env.AGENT_ART_SCULPT_DEBUG) process.stderr.write(`[sculpt] contour ${Math.round(t1 - t0)} ms, simplify ${Math.round(performance.now() - t1)} ms\n`);
    geo0 = { P: G.P, tris: r.tris.map((t) => t.p), dcTris: F.length };
    GEO_CACHE.set(key, geo0);
    if (GEO_CACHE.size > 24) GEO_CACHE.delete(GEO_CACHE.keys().next().value);
    diskPut(ctx, key, geo0);
  }
  const G = { P: geo0.P }, r = { tris: geo0.tris.map((p) => ({ p })) }, dcTris = geo0.dcTris;
  // faces: colour of the shape whose surface they lie on; corner normals from the field (custom normals)
  const field = S.field, e = h * 0.15;
  const grad = (p) => {
    const gx = field([p[0] + e, p[1], p[2]]) - field([p[0] - e, p[1], p[2]]);
    const gy = field([p[0], p[1] + e, p[2]]) - field([p[0], p[1] - e, p[2]]);
    const gz = field([p[0], p[1], p[2] + e]) - field([p[0], p[1], p[2] - e]);
    const l = Math.hypot(gx, gy, gz);
    return l > 1e-12 ? [gx / l, gy / l, gz / l] : null;
  };
  // T2 (H3): relax:n evens out a lumpy (blended) skin: n passes of tangential smoothing pulled back onto the surface
  const relax = a.relax === undefined || a.relax === null || a.relax === false ? 0 : a.relax === true ? 3 : Math.round(num(a.relax, 0, 'relax'));
  if (!(relax >= 0 && relax <= 20)) throw new Error('sculpt relax must be 0..20 (passes that even out a lumpy skin; true = 3)');
  if (relax > 0) G.P = relaxSkin(G.P, geo0.tris, field, { iterations: relax, featureDeg: num(a.feature_angle, 30, 'feature_angle'), h });
  const crease = Math.cos(num(a.crease, 20, 'crease') * D2R);
  const base = ctx.tex(a.texture ?? a.color ?? '#b9bec5');
  const m = new Mesh();
  const vgrad = new Map();
  const vg = (id, p) => { let v = vgrad.get(id); if (v === undefined) { v = grad(p); vgrad.set(id, v); } return v; };
  // shade "auto": the outward face normals around each vertex (area-weighted), for smoothing groups by the crease angle
  const around = new Map();
  if (shade === 'auto') for (const t of r.tris) {
    const Pp = t.p.map((id) => pointOf(G.P, id));
    const u = Pp[1].map((v, k) => v - Pp[0][k]), w = Pp[2].map((v, k) => v - Pp[0][k]);
    let n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const l = Math.hypot(...n);
    if (l < 1e-12) continue;
    const c = [0, 1, 2].map((k) => (Pp[0][k] + Pp[1][k] + Pp[2][k]) / 3), gc = grad(c);
    if (gc && gc[0] * n[0] + gc[1] * n[1] + gc[2] * n[2] < 0) n = n.map((v) => -v);
    for (const id of t.p) { let L = around.get(id); if (!L) around.set(id, (L = [])); L.push(n); }
  }
  const groupNormal = (id, fn) => {
    const s = [0, 0, 0];
    for (const n of around.get(id) || []) { const l = Math.hypot(...n); if ((n[0] * fn[0] + n[1] * fn[1] + n[2] * fn[2]) / l >= crease) for (let k = 0; k < 3; k++) s[k] += n[k]; }
    const l = Math.hypot(...s);
    return l > 1e-12 ? s.map((v) => v / l) : fn;
  };
  for (const t of r.tris) {
    const ids = t.p, Pp = ids.map((id) => pointOf(G.P, id));
    const c = [0, 1, 2].map((k) => (Pp[0][k] + Pp[1][k] + Pp[2][k]) / 3);
    const u = Pp[1].map((v, k) => v - Pp[0][k]), w = Pp[2].map((v, k) => v - Pp[0][k]);
    let fn = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const fl = Math.hypot(...fn);
    if (fl < 1e-12) continue;
    fn = fn.map((v) => v / fl);
    const gc = grad(c);
    if (gc && gc[0] * fn[0] + gc[1] * fn[1] + gc[2] * fn[2] < 0) fn = fn.map((v) => -v);
    // corner normal: flat = the facet's own plane; auto = the facets around the corner within the crease angle
    // (smoothing groups); smooth = the field gradient at the corner, or (across a crease) just inside this face
    const N = shade === 'flat' ? [fn, fn, fn] : shade === 'auto' ? ids.map((id) => groupNormal(id, fn)) : Pp.map((p, q) => {
      const gv = vg(ids[q], p);
      // just inside this face (under one voxel from the corner): differs from the corner's gradient only at a real crease
      const dl = Math.hypot(c[0] - p[0], c[1] - p[1], c[2] - p[2]) || 1, st = Math.min(0.35, (0.8 * h) / dl);
      const inner = grad(p.map((v, k) => v + (c[k] - v) * st));
      const pick = inner && gv && gv[0] * inner[0] + gv[1] * inner[1] + gv[2] * inner[2] < crease ? inner : gv || inner || fn;
      return pick[0] * fn[0] + pick[1] * fn[1] + pick[2] * fn[2] < 0.2 ? fn : pick;
    });
    let best = null, bd = Infinity;
    for (const s of S.shapes) {
      if (s.op !== 'add' && !s.tex) continue;
      const dd = Math.abs(s.d(c));
      if (dd < bd - 1e-9) { bd = dd; best = s; }
    }
    const tex = (best && best.tex) || base;
    const f = m.face(tex, Pp, N, uvFace(Pp, fn, tex, true), fn, 1);
    f.nm = 'source';
  }
  // V3d: normal noise = the mean bend between neighbouring triangles (edges under 40 deg; creases excluded): a lumpy
  // blended skin reads several degrees here, a clean one under 2-3 deg at the same size
  const fnOf = (t) => { const [A, B, C] = t.map((id) => pointOf(G.P, id)); const u = B.map((v, q) => v - A[q]), w = C.map((v, q) => v - A[q]); const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...n); return l > 1e-12 ? n.map((v) => v / l) : null; };
  const eAdj = new Map();
  geo0.tris.forEach((t, ti) => { for (let q = 0; q < 3; q++) { const a0 = t[q], b0 = t[(q + 1) % 3], key = a0 < b0 ? `${a0}_${b0}` : `${b0}_${a0}`; const L = eAdj.get(key); if (L) L.push(ti); else eAdj.set(key, [ti]); } });
  let bendSum = 0, bendN = 0;
  const FN = geo0.tris.map(fnOf);
  for (const L of eAdj.values()) { if (L.length !== 2 || !FN[L[0]] || !FN[L[1]]) continue; const c = Math.max(-1, Math.min(1, FN[L[0]][0] * FN[L[1]][0] + FN[L[0]][1] * FN[L[1]][1] + FN[L[0]][2] * FN[L[1]][2])), ang = Math.acos(c) / D2R; if (ang < 40) { bendSum += ang; bendN++; } }
  m.normalNoise = bendN ? +(bendSum / bendN).toFixed(2) : 0;
  // T2 (D8): lumpiness = planes against the field gradient (does not rise with few triangles; see skinrelax.js)
  m.lumpiness = skinLumpiness(G.P, geo0.tris, grad);
  m.notes = [`sculpt: ${S.shapes.length} shapes, voxel ${+(h / 32).toFixed(3)} m, ${dcTris} contour triangles -> ${m.triangles} after simplify (max_error ${+(maxErr / 32).toFixed(4)} m${target ? `, target ${target}` : ''}${facet > 0 ? `, facets about ${+(facet / 32).toFixed(2)} m` : ''}; shade ${shade}; normal noise ${m.normalNoise} deg, lumpiness ${m.lumpiness} deg${relax ? `, relax ${relax}` : ''})`];
  return m;
}
