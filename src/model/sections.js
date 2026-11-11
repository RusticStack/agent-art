// Section outlines for loft v2 / ribbons (P1.4): named shapes or any P1.3 outline (corner radii,
// chamfers, arcs, Bezier and spline runs), made counter-clockwise, started at the top centre and
// resampled to a common point count by arc length with sharp corners kept, so sections with
// different point counts loft without twisting.
import { expandPath2D, reversePath2D, pathArea2D } from '../path2d.js';

const hyp = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const pos = (v, d, name) => { const x = Number(v ?? d); if (!Number.isFinite(x) || x <= 0) throw new Error(`${name} must be a number > 0 (got ${JSON.stringify(v)})`); return x; };
export const SECTION_SHAPES = ['circle', 'ellipse', 'rect', 'superellipse', 'airfoil', 'teardrop'];

/** Dense outline of a named shape (CCW, from the top centre). */
function named(s, name) {
  const kind = s.shape;
  const w = s.w !== undefined ? pos(s.w, 1, `${name}.w`) : kind === 'circle' || s.r !== undefined ? 2 * pos(s.r, 8, `${name}.r`) : 16;
  const h = s.h !== undefined ? pos(s.h, 1, `${name}.h`) : kind === 'circle' || kind === 'ellipse' ? w : kind === 'airfoil' ? w * Number(s.thickness ?? 0.12) : 16;
  const pts = [], sharp = [];
  const N = 96;
  if (kind === 'circle' || kind === 'ellipse' || kind === 'superellipse') {
    const n = kind === 'superellipse' ? Math.max(0.5, Number(s.n ?? 4)) : 2;
    for (let k = 0; k < N; k++) { const a = Math.PI / 2 + (2 * Math.PI * k) / N, c = Math.cos(a), sn = Math.sin(a); pts.push([Math.sign(c) * Math.abs(c) ** (2 / n) * (w / 2), Math.sign(sn) * Math.abs(sn) ** (2 / n) * (h / 2)]); sharp.push(n < 1.05 && k % (N / 4) === 0); }
    return { pts, sharp };
  }
  if (kind === 'rect') {
    const r = Math.max(0, Math.min(Number(s.corner_radius ?? s.radius ?? 0), w / 2, h / 2));
    const hw = w / 2, hh = h / 2;
    // CCW from the top centre: top edge to -x, left side, bottom, right side, back to the top centre
    const corners = [[-hw, hh, Math.PI / 2], [-hw, -hh, Math.PI], [hw, -hh, 1.5 * Math.PI], [hw, hh, 0]];
    pts.push([0, hh]); sharp.push(false);
    for (const [cx, cy, a0] of corners) {
      if (r <= 1e-9) { pts.push([cx, cy]); sharp.push(true); continue; }
      const ox = cx - Math.sign(cx) * r, oy = cy - Math.sign(cy) * r, steps = 8;
      for (let k = 0; k <= steps; k++) { const a = a0 + (Math.PI / 2) * (k / steps); pts.push([ox + r * Math.cos(a), oy + r * Math.sin(a)]); sharp.push(false); }
    }
    return { pts: dedupe(pts, sharp), sharp: dedupe.sharp };
  }
  if (kind === 'airfoil' || kind === 'teardrop') {
    // symmetric NACA 4-digit thickness (chord along x, leading edge at -w/2) or a teardrop (round
    // front, pointed back); camber shifts the mean line up (fraction of the chord)
    const t = kind === 'airfoil' ? Math.max(0.01, Math.min(0.6, Number(s.thickness ?? h / w))) : 1, cam = Number(s.camber ?? 0);
    const half = (x) => (kind === 'airfoil' ? 5 * t * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4) : (h / w) * 0.5 * Math.sqrt(Math.max(0, x)) * (1 - x) * 2.6);
    const mean = (x) => cam * 4 * x * (1 - x);
    const M = 48, xs = [];
    for (let k = 0; k <= M; k++) xs.push((1 - Math.cos((Math.PI * k) / M)) / 2);
    // top surface from the trailing edge to the leading edge, then the bottom back (CCW)
    const top = xs.slice().reverse().map((x) => [(x - 0.5) * w, (mean(x) + half(x)) * w]);
    const bot = xs.slice(1, -1).map((x) => [(x - 0.5) * w, (mean(x) - half(x)) * w]);
    const all = [...top, ...bot];
    const sh = all.map((_, i) => i === 0);
    return startTop(all, sh);
  }
  throw new Error(`${name}.shape must be one of ${SECTION_SHAPES.join(', ')} (got ${JSON.stringify(kind)})`);
}
function dedupe(pts, sharp) {
  const P = [], S = [];
  pts.forEach((p, i) => { if (!P.length || hyp(P[P.length - 1], p) > 1e-9) { P.push(p); S.push(sharp[i]); } else S[S.length - 1] = S[S.length - 1] || sharp[i]; });
  if (P.length > 1 && hyp(P[0], P[P.length - 1]) < 1e-9) { P.pop(); S[0] = S[0] || S.pop(); }
  dedupe.sharp = S;
  return P;
}
const area = (P) => { let a = 0; for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
/** Rotate a closed CCW outline to start where the vertical line through the bbox centre crosses its top. */
function startTop(P, S) {
  let x0 = Infinity, x1 = -Infinity;
  for (const p of P) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); }
  const cx = (x0 + x1) / 2;
  let best = null;
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length];
    if ((a[0] - cx) * (b[0] - cx) > 0 || Math.abs(b[0] - a[0]) < 1e-12) { if (Math.abs(a[0] - cx) < 1e-12 && (!best || a[1] > best.y)) best = { i, f: 0, y: a[1] }; continue; }
    const f = (cx - a[0]) / (b[0] - a[0]), y = a[1] + (b[1] - a[1]) * f;
    if (!best || y > best.y) best = { i, f, y };
  }
  if (!best) return { pts: P, sharp: S };
  const out = [], sh = [];
  const i0 = best.i;
  if (best.f > 1e-9 && best.f < 1 - 1e-9) { out.push([cx, best.y]); sh.push(false); }
  for (let k = 1; k <= P.length; k++) { const j = (i0 + k) % P.length; out.push(P[j]); sh.push(S[j]); }
  if (best.f <= 1e-9) { out.unshift(out.pop()); sh.unshift(sh.pop()); }
  return { pts: dedupe(out, sh), sharp: dedupe.sharp };
}

/**
 * One section spec -> {pts:[[x,y]] dense, CCW, starting at the top centre, sharp:[bool], notes}.
 * spec: {points:[[x,y,r?],..] (P1.3 grammar; corner_radius / spline / tolerance on the section), shape?, w?, h?, r?, n?, thickness?, camber?}
 */
export function sectionOutline(spec, name = 'section') {
  if (!spec || typeof spec !== 'object') throw new Error(`${name} must be {points:[[x,y],..]} or {shape:"circle"|"ellipse"|"rect"|"superellipse"|"airfoil"|"teardrop", w, h}`);
  let P, S, notes = [];
  if (spec.points !== undefined) {
    if (!Array.isArray(spec.points) || spec.points.length < 3) throw new Error(`${name}.points must be [[x,y], ...] (3+ points; x = side, y = up)`);
    const ex = expandPath2D(spec.points, spec, { closed: true, name: `${name}.points` });
    if (!ex.plain) {
      const e2 = pathArea2D(ex) < 0 ? reversePath2D(ex) : ex;
      P = e2.pts; S = e2.smooth.map((s) => !s); notes = ex.notes;
    } else {
      P = spec.points.map((p, i) => { const x = Number(p[0]), y = Number(p[1]); if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`${name}.points[${i}] must be [x,y] numbers`); return [x, y]; });
      if (area(P) < 0) P.reverse();
      S = P.map(() => true);
    }
    if (Math.abs(area(P)) < 1e-9) throw new Error(`${name} outline has zero area`);
    const r = startTop(P, S);
    return { pts: r.pts, sharp: r.sharp, notes };
  }
  if (spec.shape === undefined) throw new Error(`${name} needs points:[[x,y],..] or shape:"circle"|"ellipse"|"rect"|"superellipse"|"airfoil"|"teardrop"`);
  const r = named(spec, name);
  const o = area(r.pts) < 0 ? { pts: r.pts.slice().reverse(), sharp: r.sharp.slice().reverse() } : r;
  const st = startTop(o.pts, o.sharp);
  return { pts: st.pts, sharp: st.sharp, notes };
}

/**
 * Resample a closed outline to M points by arc length from its start; each sharp corner snaps the
 * nearest sample onto it (corners stay corners). -> {pts, sharp, perim}
 */
export function resample(o, M) {
  const P = o.pts, n = P.length, L = [0];
  for (let i = 0; i < n; i++) L.push(L[i] + hyp(P[i], P[(i + 1) % n]));
  const tot = L[n];
  const at = (d) => {
    d = ((d % tot) + tot) % tot;
    let lo = 0, hi = n;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (L[mid] <= d) lo = mid; else hi = mid; }
    const a = P[lo], b = P[(lo + 1) % n], f = (d - L[lo]) / (L[lo + 1] - L[lo] || 1);
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  };
  const s = [];
  for (let k = 0; k < M; k++) s.push((k / M) * tot);
  const sharp = new Array(M).fill(false);
  const taken = new Set([0]);
  for (let i = 1; i < n; i++) {
    if (!o.sharp[i]) continue;
    const k = Math.round((L[i] / tot) * M);
    if (k <= 0 || k >= M || taken.has(k)) continue;
    // keep the samples monotone
    if (L[i] <= s[k - 1] || (k + 1 < M && L[i] >= s[k + 1])) continue;
    s[k] = L[i]; sharp[k] = true; taken.add(k);
  }
  sharp[0] = !!o.sharp[0];
  return { pts: s.map(at), sharp, perim: tot };
}

/** Bounding box of a 2D point list. */
export function box2(P) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of P) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
  return { x0, x1, y0, y1, w: x1 - x0, h: y1 - y0 };
}
