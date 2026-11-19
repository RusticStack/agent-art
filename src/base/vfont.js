// Vector stroke fonts: a heavy smooth sans ("sans") and its stencil cut ("sans_stencil"), authored here as stroke
// skeletons (original shapes, not pixel cells). Each glyph is a few centre lines on a 0..10 grid (y up, 0 = baseline,
// 10 = cap height); a corner may carry a fillet radius (third number, tenths of the cap height). At draw time the
// centre lines are placed so the stroke's outer edge meets the glyph box for any weight, filleted, cut at the stencil
// bridges and stroked with mitred joins into closed outlines. Overlapping outlines are a union (decals cover each
// loop on its own and keep the max), so letters stay smooth at any size and step cleanly in style:"stepped".

import { coverage } from './vector.js';
// glyph: [width (cap heights; 0 = one stroke wide), "path|path" (points "x,y[,r]", "z" closes), "stencil cuts" ("p:x,y")]
const G = {
  A: [0.74, '0,0 0,10,3 10,10,3 10,0|0,4.5 10,4.5', '0:5,10'],
  B: [0.74, '0,0 0,10|0,10 9,10,2.5 9,5,2.5 0,5|0,5 10,5,2.5 10,0,2.5 0,0', '1:0,10 1:0,5 2:0,5 2:0,0'],
  C: [0.72, '10,10 0,10,3 0,0,3 10,0', ''],
  D: [0.76, '0,0 0,10|0,10 10,10,3.5 10,0,3.5 0,0', '1:0,10 1:0,0'],
  E: [0.66, '10,10 0,10 0,0 10,0|0,5 8,5', '1:0,5'],
  F: [0.64, '10,10 0,10 0,0|0,5 8,5', '1:0,5'],
  G: [0.76, '10,10 0,10,3 0,0,3 10,0,3 10,5 5,5', '0:10,5'],
  H: [0.74, '0,0 0,10|10,0 10,10|0,5 10,5', '2:0,5 2:10,5'],
  I: [0, '5,0 5,10', ''],
  J: [0.66, '10,10 10,0,3 0,0,3 0,3', ''],
  K: [0.72, '0,0 0,10|0,5 4,5 10,10|4,5 10,0', '1:0,5'],
  L: [0.62, '0,10 0,0 10,0', ''],
  M: [0.9, '0,0 0,10 5,4 10,10 10,0', '0:5,4'],
  N: [0.76, '0,0 0,10 10,0 10,10', '0:0,10 0:10,0'],
  O: [0.78, '5,10 0,10,3 0,0,3 10,0,3 10,10,3 z', '0:5,10 0:5,0'],
  P: [0.72, '0,0 0,10|0,10 10,10,3 10,5,3 0,5', '1:0,10 1:0,5'],
  Q: [0.78, '5,10 0,10,3 0,0,3 10,0,3 10,10,3 z|6,3 10.5,-1', '0:5,10 0:2,0'],
  R: [0.74, '0,0 0,10|0,10 10,10,3 10,5,3 0,5|5,5 10,0', '1:0,10 1:0,5'],
  S: [0.74, '10,10 0,10,3 0,5,3 10,5,3 10,0,3 0,0', ''],
  T: [0.7, '0,10 10,10|5,10 5,0', '1:5,10'],
  U: [0.76, '0,10 0,0,3 10,0,3 10,10', '0:5,0'],
  V: [0.76, '0,10 5,0 10,10', ''],
  W: [1.0, '0,10 2.5,0 5,6 7.5,0 10,10', ''],
  X: [0.74, '0,10 10,0|0,0 10,10', ''],
  Y: [0.74, '0,10 5,5 10,10|5,5 5,0', ''],
  Z: [0.7, '0,10 10,10 0,0 10,0', ''],
  0: [0.7, '5,10 0,10,3 0,0,3 10,0,3 10,10,3 z|3.5,3.5 6.5,6.5', '0:5,10 0:5,0'],
  1: [0.4, '0,8 6,10 6,0', ''],
  2: [0.7, '0,10 10,10,3 10,5,3 0,5,3 0,0 10,0', ''],
  3: [0.7, '0,10 10,10,3 10,0,3 0,0|3,5 10,5', '1:10,5'],
  4: [0.74, '10,3 0,3 8,10 8,0', ''],
  5: [0.7, '10,10 0,10 0,5 10,5,3 10,0,3 0,0', ''],
  6: [0.72, '10,10 0,10,3 0,0,3 10,0,3 10,5,3 0,5', '0:0,5'],
  7: [0.68, '0,10 10,10 3,0', ''],
  8: [0.72, '0,5 0,10,2.5 10,10,2.5 10,5 z|0,5 0,0,3 10,0,3 10,5', '0:5,10 1:5,0'],
  9: [0.72, '10,5 0,5,3 0,10,3 10,10,3 10,0,3 0,0', '0:10,5'],
  '.': [0, '5,0', ''],
  ',': [0, '5,0 3,-2.5', ''],
  ':': [0, '5,0|5,6', ''],
  ';': [0, '5,0 3,-2.5|5,6', ''],
  '-': [0.5, '0,5 10,5', ''],
  '+': [0.62, '0,5 10,5|5,2 5,8', ''],
  '/': [0.6, '0,0 10,10', ''],
  '!': [0, '5,3.2 5,10|5,0', ''],
  '?': [0.66, '0,10 10,10,3 10,5,3 5,5 5,3|5,0', ''],
  "'": [0, '5,7 5,10', ''],
  '"': [0.36, '0,7 0,10|10,7 10,10', ''],
  '#': [0.74, '3,0 3,10|7,0 7,10|0,3 10,3|0,7 10,7', ''],
  '%': [0.74, '0,0 10,10|0,10|10,0', ''],
  '(': [0.34, '10,11 0,10,4 0,0,4 10,-1', ''],
  ')': [0.34, '0,11 10,10,4 10,0,4 0,-1', ''],
  '=': [0.62, '0,3 10,3|0,7 10,7', ''],
  _: [0.62, '0,-1 10,-1', ''],
  '*': [0.56, '5,3 5,10|0,8 10,5|0,5 10,8', ''],
  '<': [0.6, '10,10 0,5 10,0', ''],
  '>': [0.6, '0,10 10,5 0,0', ''],
  // degree sign: a small ring at the cap line
  '°': [0.36, '5,10 0,10,3 0,6,3 10,6,3 10,10,3 z', ''],
  // micro sign: text is upper-cased first and U+00B5 upper-cases to U+039C, so the micro sign's
  // shape (a u with a stem down on the left) sits under that key
  'Μ': [0.66, '0,7 0,-3|0,7 0,0,3 10,0,3 10,7|10,7 10,0', ''],
};
export const VFONTS = ['sans', 'sans_stencil'];
export const VFONT_CHARS = Object.keys(G).join('');
const SPACE = 0.42, SPACING = 0.16;
const parsed = new Map();
function glyph(ch) {
  let g = parsed.get(ch);
  if (g) return g;
  const d = G[ch];
  if (!d) return null;
  const paths = d[1].split('|').map((s) => {
    const t = s.trim().split(/\s+/), closed = t[t.length - 1] === 'z';
    return { closed, pts: (closed ? t.slice(0, -1) : t).map((p) => p.split(',').map(Number)) };
  });
  const cuts = d[2] ? d[2].split(/\s+/).map((c) => { const [pi, xy] = c.split(':'); const [x, y] = xy.split(',').map(Number); return { pi: Number(pi), x, y }; }) : [];
  g = { w: d[0], paths, cuts };
  parsed.set(ch, g);
  return g;
}
/** Stroke width (cap heights) from weight 0..1 (0.6 default: heavy). */
export const strokeOf = (weight) => 0.1 + 0.16 * Math.max(0, Math.min(1, Number.isFinite(weight) ? weight : 0.6));
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]], len = (a) => Math.sqrt(a[0] * a[0] + a[1] * a[1]);
const unit2 = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l]; };
/** A path's centre line in cap units with its fillets expanded (quadratic arcs, 8 steps). */
function centreLine(path, sw, W) {
  const P = path.pts.map(([x, y, r]) => ({ p: [sw / 2 + (x / 10) * (W - sw), sw / 2 + (y / 10) * (1 - sw)], r: (r ?? 0) / 10 }));
  const n = P.length, out = [];
  for (let i = 0; i < n; i++) {
    const v = P[i], inner = path.closed || (i > 0 && i < n - 1);
    if (!(v.r > 0) || !inner) { out.push(v.p); continue; }
    const a = P[(i - 1 + n) % n].p, c = P[(i + 1) % n].p, b = v.p;
    const t = Math.min(v.r, len(sub(a, b)) / 2, len(sub(c, b)) / 2), da = unit2(sub(a, b)), dc = unit2(sub(c, b));
    const p0 = [b[0] + da[0] * t, b[1] + da[1] * t], p1 = [b[0] + dc[0] * t, b[1] + dc[1] * t];
    for (let k = 0; k <= 8; k++) { const s = k / 8, u = 1 - s; out.push([u * u * p0[0] + 2 * u * s * b[0] + s * s * p1[0], u * u * p0[1] + 2 * u * s * b[1] + s * s * p1[1]]); }
  }
  if (path.closed) out.push(out[0]);
  return out.filter((p, i) => i === 0 || len(sub(p, out[i - 1])) > 1e-9);
}
const cumOf = (P) => { const c = [0]; for (let i = 1; i < P.length; i++) c.push(c[i - 1] + len(sub(P[i], P[i - 1]))); return c; };
/** The part of polyline P between arc lengths a and b. */
function subPath(P, cum, a, b) {
  const at = (s) => { let i = 0; while (i + 2 < P.length && cum[i + 1] < s) i++; const l = cum[i + 1] - cum[i] || 1, t = Math.max(0, Math.min(1, (s - cum[i]) / l)); return [P[i][0] + (P[i + 1][0] - P[i][0]) * t, P[i][1] + (P[i + 1][1] - P[i][1]) * t]; };
  const out = [at(a)];
  for (let i = 0; i < P.length; i++) if (cum[i] > a + 1e-9 && cum[i] < b - 1e-9) out.push(P[i]);
  out.push(at(b));
  return out;
}
/** Arc length of the point of P nearest q. */
function project(P, cum, q) {
  let best = Infinity, s = 0;
  for (let i = 0; i + 1 < P.length; i++) {
    const d = sub(P[i + 1], P[i]), l2 = d[0] * d[0] + d[1] * d[1] || 1, t = Math.max(0, Math.min(1, ((q[0] - P[i][0]) * d[0] + (q[1] - P[i][1]) * d[1]) / l2));
    const e = len(sub(q, [P[i][0] + d[0] * t, P[i][1] + d[1] * t]));
    if (e < best) { best = e; s = cum[i] + t * Math.sqrt(l2); }
  }
  return s;
}
/** An open polyline -> one closed outline of half width h, mitred joins (bevelled outside past ~130 deg), square or butt ends. */
function strokeRun(P, h, capA, capB) {
  if (P.length === 1) { const [x, y] = P[0]; return [[x - h, y - h], [x + h, y - h], [x + h, y + h], [x - h, y + h]]; }
  const L = [], R = [], n = P.length;
  for (let i = 0; i < n; i++) {
    if (i === 0 || i === n - 1) {
      const d = i === 0 ? unit2(sub(P[1], P[0])) : unit2(sub(P[n - 1], P[n - 2])), nn = [-d[1] * h, d[0] * h];
      const e = (i === 0 ? (capA ? -h : 0) : (capB ? h : 0)), p = [P[i][0] + d[0] * e, P[i][1] + d[1] * e];
      L.push([p[0] + nn[0], p[1] + nn[1]]); R.push([p[0] - nn[0], p[1] - nn[1]]);
      continue;
    }
    const s0 = sub(P[i], P[i - 1]), s1 = sub(P[i + 1], P[i]), d0 = unit2(s0), d1 = unit2(s1), n0 = [-d0[1], d0[0]], n1 = [-d1[1], d1[0]];
    const m = unit2([n0[0] + n1[0], n0[1] + n1[1]]), ch = m[0] * n0[0] + m[1] * n0[1], v = P[i];
    const ml = Math.min(h / Math.max(ch, 1e-3), Math.min(len(s0), len(s1)) + h);
    if (ch > 0.42) { L.push([v[0] + m[0] * ml, v[1] + m[1] * ml]); R.push([v[0] - m[0] * ml, v[1] - m[1] * ml]); continue; }
    const leftOuter = d0[0] * d1[1] - d0[1] * d1[0] < 0;   // a right turn: the left side is outside
    const inner = (sg) => [v[0] + sg * m[0] * ml, v[1] + sg * m[1] * ml], outer = (sg) => [[v[0] + sg * n0[0] * h, v[1] + sg * n0[1] * h], [v[0] + sg * n1[0] * h, v[1] + sg * n1[1] * h]];
    if (leftOuter) { L.push(...outer(1)); R.push(inner(-1)); } else { L.push(inner(1)); R.push(...outer(-1)); }
  }
  return [...L, ...R.reverse()];
}
/** One glyph -> outlines in cap units (origin at its left baseline). */
function glyphLoops(g, sw, stencil) {
  const W = g.w === 0 ? sw : Math.max(g.w, sw), h = sw / 2, gap = sw * 0.42, loops = [];
  g.paths.forEach((path, pi) => {
    const P = centreLine(path, sw, W);
    if (P.length === 1) { loops.push(strokeRun(P, h)); return; }
    const cum = cumOf(P), Ln = cum[cum.length - 1];
    const cuts = stencil ? g.cuts.filter((c) => c.pi === pi).map((c) => project(P, cum, [sw / 2 + (c.x / 10) * (W - sw), sw / 2 + (c.y / 10) * (1 - sw)])) : [];
    if (path.closed) {
      // a ring: two runs that overlap by h (no seam), or the runs between its stencil cuts
      const P2 = [...P, ...P.slice(1)], c2 = cumOf(P2);
      if (!cuts.length) { loops.push(strokeRun(subPath(P2, c2, 0, Ln / 2 + h), h, false, false), strokeRun(subPath(P2, c2, Ln / 2, Ln + h), h, false, false)); return; }
      cuts.sort((a, b) => a - b);
      cuts.forEach((s, k) => { const e = k + 1 < cuts.length ? cuts[k + 1] : cuts[0] + Ln; if (e - s > gap * 1.5) loops.push(strokeRun(subPath(P2, c2, s + gap / 2, e - gap / 2), h, false, false)); });
      return;
    }
    // open: remove a window round each cut (a cut at an end detaches it from the stroke it starts in)
    const win = cuts.map((s) => (s < 1e-3 ? [-1, h + gap] : s > Ln - 1e-3 ? [Ln - h - gap, Ln + 1] : [s - gap / 2, s + gap / 2])).sort((a, b) => a[0] - b[0]);
    let a = 0, capA = true;
    for (const [w0, w1] of [...win, [Ln + 2, Ln + 3]]) {
      const b = Math.min(w0, Ln), capB = w0 > Ln;
      if (b - a > 1e-4) loops.push(strokeRun(subPath(P, cum, a, b), h, capA, capB));
      a = Math.max(a, w1); capA = false;
    }
  });
  return { loops, W };
}
/** Advance of one char (cap heights). */
function advance(ch, sw) {
  if (ch === ' ') return SPACE;
  const g = glyph(ch);
  return (g.w === 0 ? sw : Math.max(g.w, sw)) + SPACING;
}
/** Check a string; -> upper-case string or throws naming the missing glyph. */
export function vfontText(s, where = 'text') {
  const t = String(s).toUpperCase();
  for (const ch of t) if (ch !== ' ' && !G[ch]) throw new Error(`${where}: font "sans" has no glyph for ${JSON.stringify(ch)}: use A-Z, 0-9, space and ${VFONT_CHARS.replace(/[A-Z0-9]/g, '')}, or a custom glyph stamp (marks [{stamp:{pts, holes}}])`);
  return t;
}
/** Text width in cap heights. opts {weight, tracking (share of the cap height)}. */
export function vfontWidth(s, opts = {}) {
  const t = vfontText(s), sw = strokeOf(opts.weight), tr = Number.isFinite(opts.tracking) ? opts.tracking : 0;
  let w = 0;
  for (const ch of t) w += advance(ch, sw) + tr;
  return t.length ? w - SPACING - tr : 0;
}
/**
 * Text -> closed outlines (a union) in cap heights, centred on (0, 0) with the cap middle at y 0.
 * opts {weight 0..1, tracking (share of cap), slant (deg, + leans right), stencil, align:"left"|"center"|"right"}.
 */
export function vfontLoops(s, opts = {}) {
  const t = vfontText(s, opts.where), sw = strokeOf(opts.weight), tr = Number.isFinite(opts.tracking) ? opts.tracking : 0;
  const total = vfontWidth(t, opts), align = opts.align ?? 'center', x0 = align === 'left' ? 0 : align === 'right' ? -total : -total / 2;
  const sl = Math.tan(((Number.isFinite(opts.slant) ? opts.slant : 0) * Math.PI) / 180), out = [];
  let x = x0;
  for (const ch of t) {
    if (ch !== ' ') {
      const { loops } = glyphLoops(glyph(ch), sw, !!opts.stencil);
      for (const L of loops) out.push(L.map(([gx, gy]) => [x + gx + (gy - 0.5) * sl, gy - 0.5]));
    }
    x += advance(ch, sw) + tr;
  }
  return out;
}

/**
 * Metrics of a text at a cap height of size px, from its outlines: {advance, width, height, cap, top, bottom, left}
 * in px. advance is the pen width (vfontWidth * size); width and height are the ink box; top is how far the ink
 * rises above the cap line, bottom how far it falls below the baseline, left where the ink starts (slant moves it).
 * opts as vfontLoops (weight, tracking, slant).
 */
export function vfontMetrics(s, size, opts = {}) {
  const loops = vfontLoops(s, { ...opts, align: 'left' });
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const L of loops) for (const [x, y] of L) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (!loops.length) { x0 = x1 = 0; y0 = -0.5; y1 = 0.5; }
  return { advance: vfontWidth(s, opts) * size, width: (x1 - x0) * size, height: (y1 - y0) * size, cap: size, top: Math.max(0, y1 - 0.5) * size, bottom: Math.max(0, -0.5 - y0) * size, left: x0 * size };
}

/**
 * Text -> an anti-aliased coverage mask at a cap height of size px: {width, height, mask: Float32Array 0..1,
 * baseline: px from the top, left: px from the pen origin to the mask's left edge}. 1 px clear margin all round.
 * Overlapping outlines are covered one by one and keep the max (a union). opts as vfontLoops.
 */
export function vfontPixels(s, size, opts = {}) {
  if (!(size > 0)) throw new Error(`vfontPixels: size must be a cap height in px above 0 (got ${size})`);
  const m = vfontMetrics(s, size, opts), W = Math.ceil(m.width) + 2, H = Math.ceil(m.height) + 2;
  const ox = 1 - m.left, baseline = 1 + m.top + size;
  const mask = new Float32Array(W * H);
  for (const L of vfontLoops(s, { ...opts, align: 'left' })) {
    const c = coverage([L.map(([x, y]) => [ox + x * size, baseline - (y + 0.5) * size])], 'nonzero', [0, 0, W, H]);
    if (!c) continue;
    for (let y = 0; y < c.h; y++) for (let x = 0; x < c.w; x++) { const v = c.a[y * c.w + x], o = (c.y0 + y) * W + c.x0 + x; if (v > mask[o]) mask[o] = v; }
  }
  return { width: W, height: H, mask, baseline, left: m.left - 1 };
}