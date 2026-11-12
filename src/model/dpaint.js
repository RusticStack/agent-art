// Design-sheet paint engine (DS1): anti-aliased masks, layers with blend modes and clips, brushes, tonal fills.
// Reuses the vector coverage rasteriser of the HUD renderer (src/hud/raster.js) and the decal stroke font; every
// mask is a full-frame Float32Array (0..1) of the view raster. Layers hold premultiplied float RGBA. Deterministic:
// any randomness comes from hash3 with an explicit seed.
import { coverage, strokeLoops } from '../hud/raster.js';
import { textStrokes } from './bpdecal.js';
import { hash3 } from '../util.js';

export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (t) => { t = clamp01(t); return t * t * (3 - 2 * t); };
export const hexRGB = (h) => { const s = String(h).replace('#', ''); const f = s.length === 3 ? s.split('').map((c) => c + c).join('') : s; return [parseInt(f.slice(0, 2), 16) / 255, parseInt(f.slice(2, 4), 16) / 255, parseInt(f.slice(4, 6), 16) / 255]; };
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export const BLENDS = ['normal', 'multiply', 'screen', 'add', 'overlay', 'erase'];

/** Full-frame mask of polygon loops (px). rule: evenodd (fills with holes) | nonzero (strokes). */
export function maskOf(W, H, loops, rule = 'evenodd') {
  const m = new Float32Array(W * H);
  if (!loops.length) return m;
  const c = coverage(loops, rule, [0, 0, W, H]);
  if (!c) return m;
  for (let y = 0; y < c.h; y++) m.set(c.a.subarray(y * c.w, (y + 1) * c.w), (c.y0 + y) * W + c.x0);
  return m;
}
/** Stroke mask of a polyline (px), width px, round joins and caps. */
export function lineMask(W, H, pts, w, closed = false) {
  if (pts.length < 2 || w <= 0) return new Float32Array(W * H);
  return maskOf(W, H, strokeLoops({ pts, closed }, Math.max(0.3, w), 'round', 'round'), 'nonzero');
}
/** Dashed copies of a polyline: dash = [on, off, on, off..] px. */
export function dashed(pts, dash, closed = false) {
  const P = closed ? [...pts, pts[0]] : pts, out = [];
  let k = 0, left = dash[0], cur = [P[0]];
  for (let i = 0; i + 1 < P.length; i++) {
    let a = P[i]; const b = P[i + 1];
    let L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    while (L > 1e-9) {
      const s = Math.min(left, L), t = s / L, q = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      if (k % 2 === 0) cur.push(q);
      L -= s; left -= s; a = q;
      if (left <= 1e-9) { if (k % 2 === 0 && cur.length > 1) out.push(cur); k++; left = dash[k % dash.length]; cur = [a]; }
    }
  }
  if (k % 2 === 0 && cur.length > 1) out.push(cur);
  return out;
}
/** Separable box blur x3 (about a gaussian of sigma r/2), in place. */
export function blurMask(a, W, H, r) {
  r = Math.max(1, Math.round(r));
  const t = new Float32Array(a.length), n = 2 * r + 1;
  for (let it = 0; it < 3; it++) {
    for (let y = 0; y < H; y++) { let s = 0; const o = y * W; for (let x = -r; x <= r; x++) s += a[o + Math.min(W - 1, Math.max(0, x))]; for (let x = 0; x < W; x++) { t[o + x] = s / n; s += a[o + Math.min(W - 1, x + r + 1)] - a[o + Math.max(0, x - r)]; } }
    for (let x = 0; x < W; x++) { let s = 0; for (let y = -r; y <= r; y++) s += t[Math.min(H - 1, Math.max(0, y)) * W + x]; for (let y = 0; y < H; y++) { a[y * W + x] = s / n; s += t[Math.min(H - 1, y + r + 1) * W + x] - t[Math.max(0, y - r) * W + x]; } }
  }
  return a;
}
/** Chamfer distance (px) from each inside pixel (mask >= 0.5) to the outside. */
export function insideDistance(m, W, H) {
  const d = new Float32Array(W * H), INF = 1e9, A = 1, B = Math.SQRT2;
  for (let i = 0; i < d.length; i++) d[i] = m[i] >= 0.5 ? INF : 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x; if (!d[i]) continue;
    let v = d[i];
    if (x > 0) v = Math.min(v, d[i - 1] + A); else v = Math.min(v, A);
    if (y > 0) { v = Math.min(v, d[i - W] + A); if (x > 0) v = Math.min(v, d[i - W - 1] + B); if (x < W - 1) v = Math.min(v, d[i - W + 1] + B); } else v = Math.min(v, A);
    d[i] = v;
  }
  for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) {
    const i = y * W + x; if (!d[i]) continue;
    let v = d[i];
    if (x < W - 1) v = Math.min(v, d[i + 1] + A); else v = Math.min(v, A);
    if (y < H - 1) { v = Math.min(v, d[i + W] + A); if (x < W - 1) v = Math.min(v, d[i + W + 1] + B); if (x > 0) v = Math.min(v, d[i + W - 1] + B); } else v = Math.min(v, A);
    d[i] = v;
  }
  return d;
}
/**
 * Pseudo-normals of a region seen as a rounded (inflated) surface: height = a circular profile of the distance to the
 * edge (bulge px = the rounding width; default the region's half thickness). -> {nx, ny, nz, d, max} (view space: x
 * right, y up, z toward the viewer).
 */
export function domeNormals(m, W, H, bulge = 0) {
  const d = insideDistance(m, W, H);
  let max = 0; for (let i = 0; i < d.length; i++) if (d[i] > max) max = d[i];
  const R = bulge > 0 ? bulge : Math.max(1, max), h = new Float32Array(W * H);
  for (let i = 0; i < d.length; i++) { if (!d[i]) continue; const s = Math.min(1, d[i] / R); h[i] = R * Math.sqrt(Math.max(0, 1 - (1 - s) * (1 - s))); }
  blurMask(h, W, H, Math.max(1, Math.round(Math.min(R, max) * 0.06))); // the chamfer distance has ridges: smooth the surface
  const nx = new Float32Array(W * H), ny = new Float32Array(W * H), nz = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x; if (!d[i]) { nz[i] = 1; continue; }
    const gx = (h[y * W + Math.min(W - 1, x + 1)] - h[y * W + Math.max(0, x - 1)]) / 2, gy = (h[Math.min(H - 1, y + 1) * W + x] - h[Math.max(0, y - 1) * W + x]) / 2;
    const vx = -gx, vy = gy, l = Math.hypot(vx, vy, 1); // y down in the raster: up = -y
    nx[i] = vx / l; ny[i] = vy / l; nz[i] = 1 / l;
  }
  return { nx, ny, nz, d, max };
}

/** The tone ramp of a base colour: t = 0 (core shadow) .. 0.6 (mid = the colour) .. 1 (highlight). */
export function toneOf(base, t) {
  t = clamp01(t);
  const shadow = mix(base.map((c) => c * 0.3), [0.1, 0.12, 0.2], 0.25), light = base.map((c) => Math.min(1, c * 1.06 + 0.04)), hi = mix(base, [1, 1, 1], 0.5);
  if (t < 0.6) return mix(shadow, base, t / 0.6);
  if (t < 0.85) return mix(base, light, (t - 0.6) / 0.25);
  return mix(light, hi, (t - 0.85) / 0.15);
}
export const TONES = { shadow: 0.05, dark: 0.3, mid: 0.6, light: 0.82, hi: 1, highlight: 1 };
/** Light amount 0..1 of a view-space normal (ambient 0.18). */
export const lit = (n, L, amb = 0.18) => amb + (1 - amb) * Math.max(0, n[0] * L[0] + n[1] * L[1] + n[2] * L[2]);

/** A paint layer: premultiplied float RGBA. */
export class Layer {
  constructor(W, H, o = {}) { this.W = W; this.H = H; this.buf = new Float32Array(W * H * 4); this.id = o.id ?? 'paint'; this.a = o.a ?? 1; this.blend = o.blend ?? 'normal'; this.clip = o.clip ?? null; this.hidden = !!o.hidden; }
}
/** Composite colour (rgb 0..1, or a function (i) -> rgb) through mask m x alpha into a premultiplied buffer with a blend mode. */
export function paintInto(buf, m, col, alpha = 1, blend = 'normal', clip = null) {
  const fn = typeof col === 'function';
  for (let i = 0; i < m.length; i++) {
    let k = m[i] * alpha; if (clip) k *= clip[i];
    if (k <= 0.0005) continue;
    if (k > 1) k = 1;
    const o = i * 4, da = buf[o + 3];
    if (blend === 'erase') { const f = 1 - k; buf[o] *= f; buf[o + 1] *= f; buf[o + 2] *= f; buf[o + 3] *= f; continue; }
    const S = fn ? col(i) : col;
    if (!S) continue;
    if (blend === 'normal' || da <= 0) { const f = 1 - k; buf[o] = S[0] * k + buf[o] * f; buf[o + 1] = S[1] * k + buf[o + 1] * f; buf[o + 2] = S[2] * k + buf[o + 2] * f; buf[o + 3] = k + da * f; continue; }
    const D = [buf[o] / da, buf[o + 1] / da, buf[o + 2] / da], R = [0, 0, 0];
    for (let c = 0; c < 3; c++) {
      const d = D[c], s = S[c];
      R[c] = blend === 'multiply' ? d * s : blend === 'screen' ? 1 - (1 - d) * (1 - s) : blend === 'add' ? Math.min(1, d + s) : d < 0.5 ? 2 * d * s : 1 - 2 * (1 - d) * (1 - s);
    }
    const na = da + k * (1 - da);
    for (let c = 0; c < 3; c++) buf[o + c] = da * (D[c] + (R[c] - D[c]) * k) + (1 - da) * k * S[c];
    buf[o + 3] = na;
  }
}
/** Composite a layer onto a base buffer (premultiplied) with the layer's opacity, blend mode and clip mask. */
export function compositeLayer(base, L, clipMask = null) {
  if (L.hidden) return;
  const n = L.W * L.H, a = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = L.buf[i * 4 + 3];
  paintInto(base, a, (i) => { const al = L.buf[i * 4 + 3]; return al > 0 ? [L.buf[i * 4] / al, L.buf[i * 4 + 1] / al, L.buf[i * 4 + 2] / al] : null; }, L.a, L.blend, clipMask);
}
export function toRGBA(buf, W, H, bg = [0.16, 0.17, 0.2]) {
  const out = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) { const o = i * 4, a = buf[o + 3], k = 1 - a; out[o] = (buf[o] + bg[0] * k) * 255; out[o + 1] = (buf[o + 1] + bg[1] * k) * 255; out[o + 2] = (buf[o + 2] + bg[2] * k) * 255; out[o + 3] = 255; }
  return out;
}

// ---------- brushes ----------
export const BRUSHES = ['hard', 'soft', 'air', 'marker', 'erase', 'smudge'];
/** Resample a polyline every step px with per-point width (and pressure) interpolated; taper: none|in|out|both. */
function resample(pts, ws, step, taper) {
  const L = [0];
  for (let i = 1; i < pts.length; i++) L.push(L[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const tot = L[L.length - 1], n = Math.max(1, Math.ceil(tot / step)), out = [];
  let j = 0;
  for (let k = 0; k <= n; k++) {
    const s = (tot * k) / n;
    while (j < pts.length - 2 && L[j + 1] < s) j++;
    const seg = L[j + 1] - L[j] || 1, t = clamp01((s - L[j]) / seg);
    const w = ws[j] + (ws[Math.min(ws.length - 1, j + 1)] - ws[j]) * t, f = tot > 0 ? s / tot : 0;
    let tp = 1;
    if (taper === 'in' || taper === 'both') tp *= 0.15 + 0.85 * smooth(f / 0.3);
    if (taper === 'out' || taper === 'both') tp *= 0.15 + 0.85 * smooth((1 - f) / 0.3);
    out.push([pts[j][0] + (pts[j + 1 < pts.length ? j + 1 : j][0] - pts[j][0]) * t, pts[j][1] + (pts[j + 1 < pts.length ? j + 1 : j][1] - pts[j][1]) * t, w * tp]);
  }
  return out;
}
/**
 * Stroke mask of a brush along pts (px): w = width px (one number or per point), taper, kind: hard (crisp, AA),
 * soft (smooth falloff), air (soft, low flow, builds up), marker (flat chisel 45 deg, even). -> Float32Array mask.
 */
export function brushMask(W, H, kind, pts, w, { taper = 'none', flow = 0.12, angle = 45 } = {}) {
  const ws = Array.isArray(w) ? pts.map((_, i) => w[Math.min(w.length - 1, i)]) : pts.map(() => w);
  const m = new Float32Array(W * H);
  if (!pts.length) return m;
  const P = pts.length === 1 ? [[pts[0][0], pts[0][1], ws[0]]] : resample(pts, ws, Math.max(0.5, Math.min(...ws) * (kind === 'air' ? 0.12 : 0.22)), taper);
  const ca = Math.cos((angle * Math.PI) / 180), sa = Math.sin((angle * Math.PI) / 180);
  for (const [cx, cy, wd] of P) {
    const r = Math.max(0.35, wd / 2), R = Math.ceil(r + 1);
    for (let y = Math.max(0, Math.floor(cy - R)); y <= Math.min(H - 1, Math.ceil(cy + R)); y++) for (let x = Math.max(0, Math.floor(cx - R)); x <= Math.min(W - 1, Math.ceil(cx + R)); x++) {
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy, d = Math.hypot(dx, dy);
      let v;
      if (kind === 'marker') { const u = dx * ca + dy * sa, q = -dx * sa + dy * ca; v = clamp01(r - Math.abs(u) + 0.5) * clamp01(r * 0.3 - Math.abs(q) + 0.5); }
      else if (kind === 'hard' || kind === 'erase') v = clamp01(r - d + 0.5);
      else { const t = clamp01(d / r); v = (1 - t * t) * (1 - t * t); }
      if (v <= 0) continue;
      const i = y * W + x;
      if (kind === 'air') m[i] = 1 - (1 - m[i]) * (1 - v * flow); else if (v > m[i]) m[i] = v;
    }
  }
  return m;
}
/** Smudge: drag colour along pts in a layer (strength 0..1). */
export function smudge(L, pts, w, strength = 0.6) {
  const { W, H, buf } = L, ws = Array.isArray(w) ? w : pts.map(() => w);
  const P = resample(pts, pts.map((_, i) => ws[Math.min(ws.length - 1, i)]), Math.max(1, Math.min(...ws) * 0.2), 'none');
  let carry = null;
  for (const [cx, cy, wd] of P) {
    const r = Math.max(1, wd / 2), x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(W - 1, Math.ceil(cx + r)), y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(H - 1, Math.ceil(cy + r));
    const s = [0, 0, 0, 0]; let n = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) > r) continue; const o = (y * W + x) * 4; for (let c = 0; c < 4; c++) s[c] += buf[o + c]; n++; }
    if (!n) continue;
    const here = s.map((v) => v / n);
    carry = carry ? carry.map((v, c) => v * strength + here[c] * (1 - strength)) : here;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const t = clamp01(Math.hypot(x + 0.5 - cx, y + 0.5 - cy) / r), k = (1 - t * t) * (1 - t * t) * strength, o = (y * W + x) * 4;
      for (let c = 0; c < 4; c++) buf[o + c] += (carry[c] - buf[o + c]) * k;
    }
  }
}

// ---------- region shading helpers ----------
/** Delaunay triangulation (Bowyer-Watson) of px points -> [[i,j,k]]. */
export function delaunay(P) {
  const n = P.length; if (n < 3) return [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of P) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
  const D = Math.max(x1 - x0, y1 - y0) * 20 + 10, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const V = [...P, [cx - D, cy - D], [cx + D, cy - D], [cx, cy + D]];
  const circ = (a, b, c) => {
    const [ax, ay] = V[a], [bx, by] = V[b], [qx, qy] = V[c], d = 2 * (ax * (by - qy) + bx * (qy - ay) + qx * (ay - by)) || 1e-12;
    const ux = ((ax * ax + ay * ay) * (by - qy) + (bx * bx + by * by) * (qy - ay) + (qx * qx + qy * qy) * (ay - by)) / d, uy = ((ax * ax + ay * ay) * (qx - bx) + (bx * bx + by * by) * (ax - qx) + (qx * qx + qy * qy) * (bx - ax)) / d;
    return [ux, uy, (ax - ux) ** 2 + (ay - uy) ** 2];
  };
  let T = [[n, n + 1, n + 2, ...circ(n, n + 1, n + 2)]];
  for (let i = 0; i < n; i++) {
    const [px, py] = V[i], bad = [], keep = [];
    for (const t of T) ((px - t[3]) ** 2 + (py - t[4]) ** 2 < t[5] - 1e-9 ? bad : keep).push(t);
    const edges = new Map();
    for (const t of bad) for (const [a, b] of [[t[0], t[1]], [t[1], t[2]], [t[2], t[0]]]) { const k = a < b ? `${a},${b}` : `${b},${a}`; edges.set(k, edges.has(k) ? null : [a, b]); }
    for (const e of edges.values()) if (e) keep.push([e[0], e[1], i, ...circ(e[0], e[1], i)]);
    T = keep;
  }
  return T.filter((t) => t[0] < n && t[1] < n && t[2] < n).map((t) => [t[0], t[1], t[2]]);
}
/** Label raster of triangles (pixel centres inside) -> Int32Array (-1 = none). */
export function triangleIndex(W, H, P, tris) {
  const idx = new Int32Array(W * H).fill(-1);
  tris.forEach((t, k) => {
    const a = P[t[0]], b = P[t[1]], c = P[t[2]];
    const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), y1 = Math.min(H - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
    const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), x1 = Math.min(W - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
    const e = (p, q, x, y) => (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]);
    const s = Math.sign(e(a, b, c[0], c[1])) || 1;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5;
      if (s * e(a, b, px, py) >= -1e-6 && s * e(b, c, px, py) >= -1e-6 && s * e(c, a, px, py) >= -1e-6) idx[y * W + x] = k;
    }
  });
  return idx;
}
/** Irregular facet points of a region mask: jittered grid at spacing s px plus boundary samples. */
export function facetPoints(m, W, H, s, seed, loops) {
  const P = [];
  for (let y = s / 2; y < H; y += s) for (let x = s / 2; x < W; x += s) {
    const jx = x + (hash3(Math.round(x), Math.round(y), seed) - 0.5) * s * 0.8, jy = y + (hash3(Math.round(y), Math.round(x), seed + 7) - 0.5) * s * 0.8;
    const i = Math.min(H - 1, Math.max(0, Math.floor(jy))) * W + Math.min(W - 1, Math.max(0, Math.floor(jx)));
    if (m[i] >= 0.5) P.push([jx, jy]);
  }
  for (const Lp of loops) for (let i = 0; i < Lp.length; i++) {
    const a = Lp[i], b = Lp[(i + 1) % Lp.length], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / s));
    for (let k = 0; k < n; k++) P.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  return P;
}
/** Value noise fbm in [0,1) at px (scale px per cell). */
export function fbm(x, y, scale, seed, oct = 3) {
  let s = 0, a = 0.5, f = 1 / scale, t = 0;
  for (let o = 0; o < oct; o++) {
    const X = x * f, Y = y * f, xi = Math.floor(X), yi = Math.floor(Y), fx = smooth(X - xi), fy = smooth(Y - yi);
    const v = (i, j) => hash3(i, j, seed + o * 101);
    const q = v(xi, yi) + (v(xi + 1, yi) - v(xi, yi)) * fx + (v(xi, yi + 1) - v(xi, yi)) * fy + (v(xi, yi) - v(xi + 1, yi) - v(xi, yi + 1) + v(xi + 1, yi + 1)) * fx * fy;
    s += q * a; t += a; a *= 0.5; f *= 2;
  }
  return s / t;
}
/** Text strokes (stroke font) as px polylines: at = [x, y] px of the baseline start, h = cap height px. */
export function textLines(text, at, h, align = 'left') {
  const { strokes, w } = textStrokes(text);
  const dx = align === 'center' ? -w * h / 2 : align === 'right' ? -w * h : 0;
  return strokes.map((s) => s.map(([x, y]) => [at[0] + dx + x * h, at[1] - y * h]));
}
export { hash3 };
