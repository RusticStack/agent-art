// X11 composite marks, expanded into plain marks (src/model/marks.js) before they are drawn:
//  badge:  a framed shape (rect, chamfer, triangle, arrow, pill) with a fill, a solid or hazard border, stripes clipped
//          to its inside and one or more lines of text fitted inside it, all in one mark.
//  stamp:  a custom glyph from an authored outline (with holes), scaled to a height, repeated count times with a gap.
//  barcode: seeded bars in a box.
// Every length is metres in the host's 2D frame (v up); rot turns the whole mark about its at point (degrees).
import { vfontWidth, VFONTS } from './vfont.js';

const fin = Number.isFinite;
const isPt = (p) => Array.isArray(p) && p.length >= 2 && fin(Number(p[0])) && fin(Number(p[1]));
export const BADGE_HELP = 'badge:"rect"|"chamfer"|"triangle"|"arrow"|"pill", at:[u,v], size:[w,h], rot?, point?:"up"|"down" (triangle), dir?:"left"|"right" (arrow), cut? (chamfer), fill?, border?:{w, color?, hazard?, color2?, stripe?}, stripes?:{w, gap?, angle?, color?, band?:[v0,v1]}, text?:"A" | ["LINE 1","LINE 2"], text_color?, font?, weight?, h?';
const area = (P) => { let a = 0; for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
const ccw = (P) => (area(P) < 0 ? [...P].reverse() : P);

/** A badge outline in its own frame (centre 0,0), counter-clockwise. */
function outline(m, w, h, where) {
  const kind = m.badge, x = w / 2, y = h / 2;
  if (kind === 'rect') return [[-x, -y], [x, -y], [x, y], [-x, y]];
  if (kind === 'chamfer') {
    const c = Math.min(fin(m.cut) && m.cut >= 0 ? m.cut : Math.min(w, h) * 0.2, Math.min(w, h) / 2 - 1e-6);
    return [[-x + c, -y], [x - c, -y], [x, -y + c], [x, y - c], [x - c, y], [-x + c, y], [-x, y - c], [-x, -y + c]];
  }
  if (kind === 'triangle') return m.point === 'down' ? [[0, -y], [x, y], [-x, y]] : [[-x, -y], [x, -y], [0, y]];
  if (kind === 'arrow') {
    const a = Math.min(h * 0.55, w * 0.45), P = [[-x, -y], [x - a, -y], [x, 0], [x - a, y], [-x, y]];
    return m.dir === 'left' ? ccw(P.map(([u, v]) => [-u, v])) : P;
  }
  if (kind === 'pill') {
    const r = Math.min(w, h) / 2, P = [];
    if (w >= h) { for (let k = 0; k <= 12; k++) { const t = -Math.PI / 2 + (k / 12) * Math.PI; P.push([x - r + r * Math.cos(t), r * Math.sin(t)]); } for (let k = 0; k <= 12; k++) { const t = Math.PI / 2 + (k / 12) * Math.PI; P.push([-x + r + r * Math.cos(t), r * Math.sin(t)]); } }
    else { for (let k = 0; k <= 12; k++) { const t = (k / 12) * Math.PI; P.push([r * Math.cos(t), y - r + r * Math.sin(t)]); } for (let k = 0; k <= 12; k++) { const t = Math.PI + (k / 12) * Math.PI; P.push([r * Math.cos(t), -y + r + r * Math.sin(t)]); } }
    return P;
  }
  throw new Error(`${where}.badge must be "rect", "chamfer", "triangle", "arrow" or "pill"`);
}
/** A convex counter-clockwise polygon moved inward by d (null when nothing is left). */
export function insetConvex(P, d) {
  const n = P.length, lines = [];
  for (let i = 0; i < n; i++) {
    const a = P[i], b = P[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 1e-12) continue;
    const nx = -(b[1] - a[1]) / l, ny = (b[0] - a[0]) / l;
    lines.push({ p: [a[0] + nx * d, a[1] + ny * d], d: [(b[0] - a[0]) / l, (b[1] - a[1]) / l] });
  }
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const A = lines[(i - 1 + lines.length) % lines.length], B = lines[i], den = A.d[0] * B.d[1] - A.d[1] * B.d[0];
    if (Math.abs(den) < 1e-9) { out.push(B.p); continue; }
    const t = ((B.p[0] - A.p[0]) * B.d[1] - (B.p[1] - A.p[1]) * B.d[0]) / den;
    out.push([A.p[0] + A.d[0] * t, A.p[1] + A.d[1] * t]);
  }
  return area(out) > 1e-12 && Math.abs(area(out)) < Math.abs(area(P)) ? out : null;
}
/** Sutherland-Hodgman: polygon S clipped to the convex counter-clockwise polygon C. */
export function clipConvex(S, C) {
  let out = S;
  for (let i = 0; i < C.length && out.length; i++) {
    const a = C[i], b = C[(i + 1) % C.length], side = (p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    const src = out; out = [];
    for (let j = 0; j < src.length; j++) {
      const p = src[j], q = src[(j + 1) % src.length], sp = side(p), sq = side(q);
      if (sp >= 0) out.push(p);
      if ((sp >= 0) !== (sq >= 0)) { const t = sp / (sp - sq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
    }
  }
  return out.length >= 3 ? out : null;
}
/** The horizontal span [x0, x1] of a convex polygon at height v (null outside it). */
function spanAt(P, v) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length];
    if ((a[1] - v) * (b[1] - v) > 0 || a[1] === b[1]) { if (a[1] === v) { lo = Math.min(lo, a[0]); hi = Math.max(hi, a[0]); } continue; }
    const x = a[0] + ((v - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);
    lo = Math.min(lo, x); hi = Math.max(hi, x);
  }
  return hi > lo ? [lo, hi] : null;
}
/** Lines of text fitted inside the convex region R: -> [{text, at:[u,v], h}] (the cap height shared by every line). */
function fitText(lines, R, opts) {
  const n = lines.length, lead = 1.45, widths = lines.map((s) => vfontWidth(s, opts));
  let v0 = Infinity, v1 = -Infinity, cu = 0, cv = 0;
  for (const p of R) { v0 = Math.min(v0, p[1]); v1 = Math.max(v1, p[1]); }
  const A = area(R);   // centroid: the text block sits where the shape is widest on average
  for (let i = 0; i < R.length; i++) { const p = R[i], q = R[(i + 1) % R.length], c = p[0] * q[1] - q[0] * p[1]; cu += (p[0] + q[0]) * c; cv += (p[1] + q[1]) * c; }
  cv /= 6 * A; void cu;
  const place = (h, c) => {
    const bh = h * (1 + lead * (n - 1)), mid = Math.max(v0 + bh / 2, Math.min(v1 - bh / 2, c));
    return lines.map((s, i) => ({ v: mid + bh / 2 - h / 2 - i * h * lead }));
  };
  const fitAt = (c) => {
    let h = (v1 - v0) / (1 + lead * (n - 1)) * 0.8;
    for (let it = 0; it < 24; it++) {
      let k = 1;
      place(h, c).forEach((p, i) => {
        const a = spanAt(R, p.v - h / 2), b = spanAt(R, p.v + h / 2);
        const avail = a && b ? Math.min(a[1], b[1]) - Math.max(a[0], b[0]) : 0;
        if (widths[i] > 0) k = Math.min(k, (avail * 0.9) / (widths[i] * h));
      });
      if (k >= 0.999) break;
      h *= Math.max(0.5, k * 0.98);
    }
    return h;
  };
  // the block centre that fits the largest letters (the centroid when it ties: shapes symmetric top to bottom)
  let h = fin(opts.h) && opts.h > 0 ? opts.h : 0, at = cv;
  if (!h) { h = fitAt(cv); for (let q = 1; q < 16; q++) { const c = v0 + ((v1 - v0) * q) / 16, hc = fitAt(c); if (hc > h * 1.02) { h = hc; at = c; } } }
  return place(h, at).map((p, i) => { const a = spanAt(R, p.v - h / 2), b = spanAt(R, p.v + h / 2), c = a && b ? (Math.max(a[0], b[0]) + Math.min(a[1], b[1])) / 2 : 0; return { text: lines[i], at: [c, p.v], h }; });
}
/** Seeded bar widths (1..3 modules) with guard bars: -> rectangles [u0, u1] in 0..1. */
function barcodeBars(seed, n) {
  let s = (Math.floor(seed) >>> 0) || 1;
  const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  const mods = [1, 1, 1, 1];   // start guard: bar, space, bar, space
  for (let i = 0; i < n; i++) mods.push(1 + Math.floor(rnd() * 3), 1 + Math.floor(rnd() * 3));
  mods.push(1, 1, 1);          // end guard
  const total = mods.reduce((a, b) => a + b, 0), out = [];
  let x = 0;
  mods.forEach((w, i) => { if (i % 2 === 0) out.push([x / total, (x + w) / total]); x += w; });
  return out;
}
/**
 * A composite mark -> plain marks (null when m is a plain mark). Plain marks keep the composite's style / cell.
 */
export function expandMark(m, where) {
  if (!m || typeof m !== 'object' || (m.badge === undefined && m.stamp === undefined && m.barcode === undefined)) return null;
  const keep = { ...(m.style !== undefined ? { style: m.style } : {}), ...(m.cell !== undefined ? { cell: m.cell } : {}) };
  const at = isPt(m.at) ? [+m.at[0], +m.at[1]] : [0, 0], rot = ((fin(m.rot) ? m.rot : 0) * Math.PI) / 180, ca = Math.cos(rot), sa = Math.sin(rot);
  const T = ([u, v]) => [at[0] + u * ca - v * sa, at[1] + u * sa + v * ca];
  if (m.barcode !== undefined) {
    // Y7: a box given with its corners the other way round (u0 > u1 or v0 > v1) is the same box
    const B0 = m.box, okB = Array.isArray(B0) && B0.length === 4 && B0.every((x) => fin(Number(x)));
    const B = okB ? [Math.min(+B0[0], +B0[2]), Math.min(+B0[1], +B0[3]), Math.max(+B0[0], +B0[2]), Math.max(+B0[1], +B0[3])] : null;
    if (!B || !(B[2] > B[0] && B[3] > B[1])) throw new Error(`${where}: a barcode needs box:[u0, v0, u1, v1] (metres, two opposite corners; it has no width or height now)`);
    const o = typeof m.barcode === 'object' && m.barcode ? m.barcode : { seed: m.barcode };
    const n = Math.max(4, Math.min(60, Math.round(fin(o.bars) ? o.bars : 18)));
    return [{ loops: barcodeBars(fin(Number(o.seed)) ? Number(o.seed) : 1, n).map(([a, b]) => { const u0 = B[0] + a * (B[2] - B[0]), u1 = B[0] + b * (B[2] - B[0]); return [[u0, B[1]], [u1, B[1]], [u1, B[3]], [u0, B[3]]]; }), color: m.color, ...keep }];
  }
  if (m.stamp !== undefined) {
    const S = m.stamp;
    if (!S || !Array.isArray(S.pts) || S.pts.length < 3 || !S.pts.every(isPt)) throw new Error(`${where}: stamp needs pts:[[x,y],..] (3+ points, any units: the outline is scaled to size) and holes?:[[[x,y],..]]`);
    const holes = S.holes ?? [];
    if (!Array.isArray(holes) || !holes.every((H) => Array.isArray(H) && H.length >= 3 && H.every(isPt))) throw new Error(`${where}: stamp.holes must be a list of 3+ point outlines`);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of S.pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    const sz = Array.isArray(m.size) ? m.size.map(Number) : [NaN, Number(m.size)];
    if (!(sz[1] > 0) && !(sz[0] > 0)) throw new Error(`${where}: a stamp needs size (its height, metres) or size:[w, h]`);
    const sy = sz[1] > 0 ? sz[1] / (y1 - y0 || 1) : sz[0] / (x1 - x0 || 1), sx = sz[0] > 0 ? sz[0] / (x1 - x0 || 1) : sy;
    const w = (x1 - x0) * sx, count = Math.max(1, Math.min(200, Math.round(fin(m.count) ? m.count : 1))), gap = Math.max(0, fin(m.gap) ? m.gap : w * 0.25);
    const total = count * w + (count - 1) * gap, out = [];
    for (let i = 0; i < count; i++) {
      const ox = -total / 2 + i * (w + gap), loc = ([x, y]) => T([ox + (x - x0) * sx, (y - (y0 + y1) / 2) * sy]);
      out.push({ pts: S.pts.map(loc), ...(holes.length ? { holes: holes.map((H) => H.map(loc)) } : {}), color: m.color, ...keep });
    }
    return out;
  }
  // badge
  const sz = m.size;
  if (!Array.isArray(sz) || sz.length !== 2 || !(sz[0] > 0 && sz[1] > 0)) throw new Error(`${where}: a badge needs size:[w, h] (metres) and at:[u,v]. ${BADGE_HELP}`);
  const P = ccw(outline(m, +sz[0], +sz[1], where)), out = [];
  const W = (L) => L.map(T);
  if (m.fill !== null && m.fill !== false) out.push({ pts: W(P), color: m.fill ?? m.color ?? '#e2b02a', ...keep });
  let inner = P;
  if (m.border) {
    const b = typeof m.border === 'object' ? m.border : { w: Math.min(+sz[0], +sz[1]) * 0.12, hazard: m.border === 'hazard' };
    const bw = fin(b.w) && b.w > 0 ? b.w : Math.min(+sz[0], +sz[1]) * 0.12, I = insetConvex(P, bw);
    if (!I) throw new Error(`${where}: border w ${bw} m leaves nothing inside a ${sz[0]} x ${sz[1]} m badge; make it thinner`);
    out.push({ pts: W(P), holes: [W(I)], color: b.color ?? (b.hazard ? '#e8b520' : '#16181c'), ...(b.hazard ? { pattern: 'hazard', color2: b.color2 ?? '#16181c', stripe: fin(b.stripe) && b.stripe > 0 ? b.stripe : bw * 0.9 } : {}), ...keep });
    inner = I;
  }
  if (m.stripes) {
    const s = m.stripes, sw = fin(s.w) && s.w > 0 ? s.w : Math.min(+sz[0], +sz[1]) * 0.08, gp = fin(s.gap) && s.gap >= 0 ? s.gap : sw;
    const ang = ((fin(s.angle) ? s.angle : 45) * Math.PI) / 180, d = [Math.cos(ang), Math.sin(ang)], nn = [-d[1], d[0]];
    let C = inner;
    if (Array.isArray(s.band) && s.band.length === 2) C = clipConvex(C, [[-1e3, +s.band[0]], [1e3, +s.band[0]], [1e3, +s.band[1]], [-1e3, +s.band[1]]]) ?? [];
    const R = Math.hypot(+sz[0], +sz[1]), loops = [];
    if (C.length) for (let o = -R; o < R; o += sw + gp) {
      const q = (a, b) => [d[0] * a + nn[0] * b, d[1] * a + nn[1] * b], bar = clipConvex([q(-R, o), q(R, o), q(R, o + sw), q(-R, o + sw)], C);
      if (bar) loops.push(W(bar));
    }
    if (loops.length) out.push({ loops, color: s.color ?? '#16181c', ...keep });
  }
  if (m.text !== undefined && m.text !== '') {
    const lines = (Array.isArray(m.text) ? m.text : [m.text]).map(String), font = m.font ?? 'sans';
    if (!VFONTS.includes(font)) throw new Error(`${where}.font must be "sans" or "sans_stencil" in a badge`);
    let R = inner;
    if (m.badge === 'arrow') {  // the text sits on the arrow's body, not its head
      const a = Math.min(+sz[1] * 0.55, +sz[0] * 0.45), x = +sz[0] / 2, sg = m.dir === 'left' ? -1 : 1;
      R = clipConvex(inner, ccw([[-x * sg, -1e3], [(x - a) * sg, -1e3], [(x - a) * sg, 1e3], [-x * sg, 1e3]])) ?? inner;
    }
    const pad = insetConvex(R, Math.min(+sz[0], +sz[1]) * 0.06) ?? R;
    for (const t of fitText(lines, pad, { weight: m.weight, tracking: m.tracking, h: m.h })) {
      out.push({ text: t.text, at: T(t.at), h: t.h, rot: fin(m.rot) ? m.rot : 0, font, weight: m.weight, tracking: m.tracking, slant: m.slant, color: m.text_color ?? '#16181c', ...keep });
    }
  }
  return out;
}
