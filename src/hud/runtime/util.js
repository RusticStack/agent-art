// HUD runtime utilities: colours, 2D matrices, path flattening, dashes, convex clipping.
// Part of the dependency-free HUD runtime (this folder is copied into game exports): no imports
// outside this folder, no Node or DOM APIs.

const NAMED = { white: [255, 255, 255, 1], black: [0, 0, 0, 1], transparent: [0, 0, 0, 0] };

/** Colour -> [r, g, b, a] (0-255, a 0-1). "#rgb" "#rrggbb" "#rrggbbaa" "rgba(r,g,b,a)" "$token" "$token/0.5" (token alpha x 0.5), arrays, names. */
export function parseColor(c, palette = {}, depth = 0) {
  if (Array.isArray(c)) return [c[0] | 0, c[1] | 0, c[2] | 0, c[3] === undefined ? 1 : +c[3]];
  if (typeof c !== 'string') return null;
  const s = c.trim();
  if (s[0] === '$') {
    const [name, mul] = s.slice(1).split('/');
    const v = palette[name];
    if (v === undefined || depth > 4) return null;
    const base = parseColor(v, palette, depth + 1);
    return base && [base[0], base[1], base[2], base[3] * (mul === undefined ? 1 : Math.max(0, Math.min(1, +mul)))];
  }
  if (NAMED[s]) return NAMED[s].slice();
  let m = /^#([0-9a-f]{3,4})$/i.exec(s);
  if (m) { const h = m[1]; return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16), h[3] ? parseInt(h[3] + h[3], 16) / 255 : 1]; }
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(s);
  if (m) return [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4), 16), m[2] ? parseInt(m[2], 16) / 255 : 1];
  m = /^rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:[ ,/]+([\d.]+))?\s*\)$/i.exec(s);
  if (m) return [+m[1] | 0, +m[2] | 0, +m[3] | 0, m[4] === undefined ? 1 : +m[4]];
  return null;
}
export const mulAlpha = (c, a) => [c[0], c[1], c[2], c[3] * a];
export const css = (c) => `rgba(${c[0]},${c[1]},${c[2]},${+c[3].toFixed(4)})`;
const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
export const luminance = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
export const contrast = (a, b) => { const la = luminance(a), lb = luminance(b); return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05); };
/** a over b (both [r,g,b,a]) -> [r,g,b,a]. */
export function over(a, b) {
  const oa = a[3] + b[3] * (1 - a[3]);
  if (oa <= 0) return [0, 0, 0, 0];
  return [0, 1, 2].map((i) => (a[i] * a[3] + b[i] * b[3] * (1 - a[3])) / oa).concat(oa);
}

// ---- matrices [a, b, c, d, e, f] (canvas order: x' = a x + c y + e, y' = b x + d y + f) ----
export const IDENT = [1, 0, 0, 1, 0, 0];
export const mmul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
export const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
export const isIdent = (m) => m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && m[4] === 0 && m[5] === 0;
/** Rotation (deg) and skewX (deg) about the point (cx, cy). */
export function aboutMatrix(cx, cy, rotate = 0, skew = 0) {
  const r = rotate * Math.PI / 180, k = Math.tan(skew * Math.PI / 180);
  const cs = Math.cos(r), sn = Math.sin(r);
  const sk = mmul([cs, sn, -sn, cs, 0, 0], [1, 0, k, 1, 0, 0]); // rotate after skewX
  return mmul(mmul([1, 0, 0, 1, cx, cy], sk), [1, 0, 0, 1, -cx, -cy]);
}

// ---- shapes ----
/** Circle / ellipse polygon, n sides. */
export function ellipse(cx, cy, rx, ry, n = 20) {
  const out = [];
  for (let i = 0; i < n; i++) { const t = (i / n) * Math.PI * 2; out.push([cx + Math.cos(t) * rx, cy + Math.sin(t) * ry]); }
  return out;
}
export const rectPoly = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];

/**
 * Rect outline with cut corners and notches, clockwise from the top-left. cut: n | [tl, tr, br, bl].
 * notches: [{edge:'t'|'r'|'b'|'l', at:0-1 (centre along the edge), w, d}] (a trapezoid bite, d deep).
 */
export function panelOutline(w, h, cut = 0, notches = []) {
  const [tl, tr, br, bl] = Array.isArray(cut) ? cut.map((v) => Math.max(0, +v || 0)) : [cut, cut, cut, cut].map((v) => Math.max(0, +v || 0));
  const lim = Math.min(w, h) / 2;
  const [a, b, c, d] = [tl, tr, br, bl].map((v) => Math.min(v, lim));
  const bite = (edge) => notches.filter((n) => n && n.edge === edge).sort((p, q) => (edge === 'b' || edge === 'l' ? q.at - p.at : p.at - q.at));
  const pts = [];
  const push = (x, y) => pts.push([x, y]);
  // top edge, left to right
  if (a) push(0, a), push(a, 0); else push(0, 0);
  for (const n of bite('t')) { const x = n.at * w, hw = n.w / 2, dd = n.d; push(x - hw - dd, 0), push(x - hw, dd), push(x + hw, dd), push(x + hw + dd, 0); }
  if (b) push(w - b, 0), push(w, b); else push(w, 0);
  for (const n of bite('r')) { const y = n.at * h, hw = n.w / 2, dd = n.d; push(w, y - hw - dd), push(w - dd, y - hw), push(w - dd, y + hw), push(w, y + hw + dd); }
  if (c) push(w, h - c), push(w - c, h); else push(w, h);
  for (const n of bite('b')) { const x = n.at * w, hw = n.w / 2, dd = n.d; push(x + hw + dd, h), push(x + hw, h - dd), push(x - hw, h - dd), push(x - hw - dd, h); }
  if (d) push(d, h), push(0, h - d); else push(0, h);
  for (const n of bite('l')) { const y = n.at * h, hw = n.w / 2, dd = n.d; push(0, y + hw + dd), push(dd, y + hw), push(dd, y - hw), push(0, y - hw - dd); }
  return pts;
}

/** Sutherland-Hodgman: clip a polygon (convex clip window = axis-aligned rect). */
export function clipRect(poly, x0, y0, x1, y1) {
  let p = poly;
  const edges = [[0, x0, true], [0, x1, false], [1, y0, true], [1, y1, false]];
  for (const [ax, v, keepGreater] of edges) {
    const out = [];
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length];
      const ina = keepGreater ? a[ax] >= v : a[ax] <= v, inb = keepGreater ? b[ax] >= v : b[ax] <= v;
      if (ina) out.push(a);
      if (ina !== inb) { const t = (v - a[ax]) / (b[ax] - a[ax]); out.push(ax === 0 ? [v, a[1] + (b[1] - a[1]) * t] : [a[0] + (b[0] - a[0]) * t, v]); }
    }
    p = out;
    if (!p.length) break;
  }
  return p;
}

/** Split a polyline into dashes [on, off] (px). Returns a list of polylines. */
export function dashes(pts, on, off, closed = false) {
  const src = closed ? [...pts, pts[0]] : pts, out = [];
  let cur = [], draw = true, left = on;
  for (let i = 0; i + 1 < src.length; i++) {
    let [x0, y0] = src[i]; const [x1, y1] = src[i + 1];
    let len = Math.hypot(x1 - x0, y1 - y0);
    if (!len) continue;
    const ux = (x1 - x0) / len, uy = (y1 - y0) / len;
    if (draw && !cur.length) cur.push([x0, y0]);
    while (len > left) {
      x0 += ux * left; y0 += uy * left; len -= left;
      if (draw) { cur.push([x0, y0]); out.push(cur); cur = []; } else cur = [[x0, y0]];
      draw = !draw; left = draw ? on : off;
    }
    left -= len;
    if (draw) cur.push([x1, y1]);
  }
  if (draw && cur.length > 1) out.push(cur);
  return out;
}

// ---- SVG path data -> polylines. M m L l H h V v C c Q q Z z (arcs: use circle shapes instead) ----
export function flattenPath(d, steps = 14) {
  const toks = String(d).match(/[a-zA-Z]|-?\d*\.?\d+(?:e-?\d+)?/g) || [];
  const subs = []; let cur = null, x = 0, y = 0, sx = 0, sy = 0, i = 0, cmd = '';
  const num = () => { const v = parseFloat(toks[i++]); if (Number.isNaN(v)) throw new Error(`bad path data near "${toks[i - 1]}"`); return v; };
  const start = (px, py) => { cur = { pts: [[px, py]], closed: false }; subs.push(cur); };
  while (i < toks.length) {
    if (/[a-zA-Z]/.test(toks[i])) cmd = toks[i++];
    else if (cmd === 'M') cmd = 'L'; else if (cmd === 'm') cmd = 'l';
    const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase();
    if (C === 'Z') { if (cur) { cur.closed = true; x = sx; y = sy; } continue; }
    if (C === 'M') { x = num() + (rel ? x : 0); y = num() + (rel ? y : 0); sx = x; sy = y; start(x, y); }
    else if (C === 'L') { x = num() + (rel ? x : 0); y = num() + (rel ? y : 0); if (!cur) start(x, y); else cur.pts.push([x, y]); }
    else if (C === 'H') { x = num() + (rel ? x : 0); if (!cur) start(x, y); else cur.pts.push([x, y]); }
    else if (C === 'V') { y = num() + (rel ? y : 0); if (!cur) start(x, y); else cur.pts.push([x, y]); }
    else if (C === 'Q') {
      const cx = num() + (rel ? x : 0), cy = num() + (rel ? y : 0), ex = num() + (rel ? x : 0), ey = num() + (rel ? y : 0);
      if (!cur) start(x, y);
      for (let k = 1; k <= steps; k++) { const t = k / steps, u = 1 - t; cur.pts.push([u * u * x + 2 * u * t * cx + t * t * ex, u * u * y + 2 * u * t * cy + t * t * ey]); }
      x = ex; y = ey;
    } else if (C === 'C') {
      const c1x = num() + (rel ? x : 0), c1y = num() + (rel ? y : 0), c2x = num() + (rel ? x : 0), c2y = num() + (rel ? y : 0), ex = num() + (rel ? x : 0), ey = num() + (rel ? y : 0);
      if (!cur) start(x, y);
      for (let k = 1; k <= steps; k++) { const t = k / steps, u = 1 - t; cur.pts.push([u * u * u * x + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * ex, u * u * u * y + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * ey]); }
      x = ex; y = ey;
    } else throw new Error(`path command "${cmd}" is not supported (use M L H V C Q Z; circles via icons / ellipse)`);
  }
  return subs.filter((s) => s.pts.length > 1);
}

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
/** Resolve "a.b.c" in an object. */
export function getPath(obj, p) {
  let o = obj;
  for (const k of String(p).split('.')) { if (o == null) return undefined; o = o[k]; }
  return o;
}
