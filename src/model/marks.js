// X4 markings in metres: filled shapes, thick lines (solid / dashed / chevron), frames with corner cuts and block-font
// letters, optionally STEPPED (style:"stepped", cell: m): every mark is sampled on a cell grid and drawn as the union
// of its filled cells, so its edges are pixel steps at that cell size (large ground markings, low-res graphics).
// Coordinates are the host's own 2D frame (metres, v up). Output: loops in metres, or decal shapes in a unit box
// (src/model/bpdecal.js decalRaster: {multi:[loops], color}, each loop covered on its own and max-combined).
import { glyphCells } from './formdecal.js';
import { vfontLoops, VFONTS } from './vfont.js';
import { expandMark } from './badges.js';
import { turnLoops } from './markread.js';

const fin = Number.isFinite;
const centreOf = (loops) => { let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity; for (const P of loops) for (const [u, v] of P) { u0 = Math.min(u0, u); v0 = Math.min(v0, v); u1 = Math.max(u1, u); v1 = Math.max(v1, v); } return [(u0 + u1) / 2, (v0 + v1) / 2]; };
const isPt = (p) => Array.isArray(p) && p.length >= 2 && fin(Number(p[0])) && fin(Number(p[1]));
export const MARK_HELP = 'marks:[{pts:[[u,v],..], holes?} | {line:[[u,v],..], w, kind?:"solid"|"dashed"|"chevron", dash?, gap?} | {frame:[u0,v0,u1,v1], w, cut?} | {text, at:[u,v], h (cap height), rot?, read_from?:"+z"|"-x"|"back"|[x,y,z] (reader side), font?:"block"|"stencil"|"sans"|"sans_stencil", align?, weight?, tracking?, slant?} | {loops:[[[u,v],..],..]} | {badge, ..} | {stamp:{pts, holes?}, at, size, count?, gap?} | {barcode:seed, box}, angle? (deg, any mark), color?, pattern?:"hazard", color2?, stripe?, style?:"stepped", cell?] (metres)';

/** Stroke an open polyline into one closed loop of width w (square ends). */
function stroke(P, w) {
  const L = [], R = [];
  for (let i = 0; i < P.length; i++) {
    const a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)];
    let dx = b[0] - a[0], dy = b[1] - a[1]; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
    const ext = i === 0 ? -w / 2 : i === P.length - 1 ? w / 2 : 0, p = [P[i][0] + dx * ext, P[i][1] + dy * ext], n = [-dy * (w / 2), dx * (w / 2)];
    L.push([p[0] + n[0], p[1] + n[1]]); R.push([p[0] - n[0], p[1] - n[1]]);
  }
  return [...L, ...R.reverse()];
}
/** Points along a polyline at arc length s (clamped). */
function along(P, cum, s) {
  let i = 0;
  while (i + 2 < P.length && cum[i + 1] < s) i++;
  const l = cum[i + 1] - cum[i] || 1, t = Math.max(0, Math.min(1, (s - cum[i]) / l));
  return { p: [P[i][0] + (P[i + 1][0] - P[i][0]) * t, P[i][1] + (P[i + 1][1] - P[i][1]) * t], d: [(P[i + 1][0] - P[i][0]) / l, (P[i + 1][1] - P[i][1]) / l] };
}
/** One mark -> closed loops in metres (a frame is an outer loop and an inner loop: even-odd ring). */
export function markLoops(m, where = 'mark', flipText = false) {
  if (!m || typeof m !== 'object') throw new Error(`${where} must be an object: ${MARK_HELP}`);
  // X10 item 4: angle (degrees) turns a shape, line or frame about its own centre (text: added to rot)
  if (m.text === undefined && fin(m.angle) && m.angle) {
    const { angle, ...rest } = m, L = markLoops(rest, where, flipText);
    return { ...L, loops: turnLoops(L.loops, angle, centreOf(L.loops)), ...(L.holes ? { holes: turnLoops(L.holes, angle, centreOf(L.loops)) } : {}) };
  }
  if (m._flip !== undefined) flipText = m._flip;   // a text mark resolved for its reader (markread.js)
  if (m.pts !== undefined) {
    if (!Array.isArray(m.pts) || m.pts.length < 3 || !m.pts.every(isPt)) throw new Error(`${where}.pts must be 3+ points [[u,v],..] (metres)`);
    return { loops: [m.pts.map((p) => [+p[0], +p[1]])], holes: (m.holes ?? []).map((h) => h.map((p) => [+p[0], +p[1]])) };
  }
  if (m.loops !== undefined) {   // X11: several filled outlines, a union (barcodes, stripes)
    if (!Array.isArray(m.loops) || !m.loops.every((L) => Array.isArray(L) && L.length >= 3 && L.every(isPt))) throw new Error(`${where}.loops must be a list of 3+ point outlines [[[u,v],..],..] (metres)`);
    return { loops: m.loops.map((L) => L.map((p) => [+p[0], +p[1]])), separate: true };
  }
  if (m.line !== undefined) {
    if (!Array.isArray(m.line) || m.line.length < 2 || !m.line.every(isPt)) throw new Error(`${where}.line must be 2+ points [[u,v],..] (metres)`);
    if (!(fin(m.w) && m.w > 0)) throw new Error(`${where}: a line needs w (its width, metres)`);
    const P = m.line.map((p) => [+p[0], +p[1]]), kind = m.kind ?? 'solid';
    if (!['solid', 'dashed', 'chevron'].includes(kind)) throw new Error(`${where}.kind must be "solid", "dashed" or "chevron"`);
    if (kind === 'solid') return { loops: [stroke(P, m.w)] };
    const cum = [0];
    for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
    const L = cum[cum.length - 1], dash = fin(m.dash) && m.dash > 0 ? m.dash : kind === 'chevron' ? m.w * 1.2 : m.w * 3, gap = fin(m.gap) && m.gap >= 0 ? m.gap : kind === 'chevron' ? m.w * 0.8 : m.w * 2;
    if (L / (dash + gap) > 400) throw new Error(`${where}: ${Math.ceil(L / (dash + gap))} dashes; make dash / gap larger (at most 400)`);
    const loops = [];
    for (let s = 0; s < L - 1e-9; s += dash + gap) {
      if (kind === 'dashed') {
        const e = Math.min(L, s + dash), pts = [along(P, cum, s).p];
        for (let i = 1; i + 1 < P.length; i++) if (cum[i] > s && cum[i] < e) pts.push(P[i]);
        pts.push(along(P, cum, e).p);
        loops.push(stroke(pts, m.w));
      } else { // chevron: a V pointing along the line, w across, dash deep, arm thickness dash / 2
        const { p, d } = along(P, cum, s + dash / 2), n = [-d[1], d[0]], h = m.w / 2, th = Math.min(dash, m.w) * 0.6;
        const at = (a, b) => [p[0] + d[0] * a + n[0] * b, p[1] + d[1] * a + n[1] * b];
        loops.push([at(-dash / 2, h), at(dash / 2 - th, 0), at(-dash / 2, -h), at(-dash / 2 + th, -h), at(dash / 2, 0), at(-dash / 2 + th, h)]);
      }
    }
    return { loops };
  }
  if (m.frame !== undefined) {
    const F = m.frame;
    if (!Array.isArray(F) || F.length !== 4 || !F.every((x) => fin(Number(x))) || !(F[2] > F[0] && F[3] > F[1])) throw new Error(`${where}.frame must be [u0, v0, u1, v1] (metres, u0 < u1, v0 < v1)`);
    if (!(fin(m.w) && m.w > 0)) throw new Error(`${where}: a frame needs w (its rail width, metres)`);
    const cut = fin(m.cut) && m.cut > 0 ? m.cut : 0;
    const box = (a, c) => (c > 0
      ? [[a[0] + c, a[1]], [a[2] - c, a[1]], [a[2], a[1] + c], [a[2], a[3] - c], [a[2] - c, a[3]], [a[0] + c, a[3]], [a[0], a[3] - c], [a[0], a[1] + c]]
      : [[a[0], a[1]], [a[2], a[1]], [a[2], a[3]], [a[0], a[3]]]);
    const inner = [F[0] + m.w, F[1] + m.w, F[2] - m.w, F[3] - m.w];
    if (!(inner[2] > inner[0] && inner[3] > inner[1])) return { loops: [box(F, cut)] };
    return { loops: [box(F, cut)], holes: [box(inner, Math.max(0, cut - m.w * 0.414))] };
  }
  if (m.text !== undefined) {
    if (!isPt(m.at) || !(fin(m.h) && m.h > 0)) throw new Error(`${where}: text needs at:[u,v] (its centre, metres) and h (cap height, metres)`);
    const s = String(m.text).toUpperCase(), n = s.length, cell = m.h / 7, rot = (fin(m.rot) ? m.rot : 0) + (m._flip === undefined && fin(m.angle) ? m.angle : 0);
    if (!n) return { loops: [] };
    const font = m.font ?? 'block';
    if (!['block', 'stencil', ...VFONTS].includes(font)) throw new Error(`${where}.font must be "block" or "stencil" (the 5 x 7 cell font), "sans" or "sans_stencil" (heavy smooth vector letters)`);
    if (VFONTS.includes(font)) {   // X11: vector outlines in cap heights -> metres
      const a = (rot * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a), mu = flipText === 'u' || flipText === true || flipText === 'uv' ? -1 : 1, mv = flipText === 'v' || flipText === 'uv' ? -1 : 1;   // INT8: 'uv' (X10 read_from behind) as in the cell font
      const L = vfontLoops(s, { weight: m.weight, tracking: m.tracking, slant: m.slant, stencil: font === 'sans_stencil', align: m.align, where });
      return { loops: L.map((P) => P.map(([lx, ly]) => { const x = lx * m.h * mu, y = ly * m.h * mv; return [m.at[0] + x * ca - y * sa, m.at[1] + x * sa + y * ca]; })), separate: true };
    }
    // weight 0..1 grows each cell run by up to 0.15 cell (bolder strokes); 0 = the exact cells
    const gap = -cell * 0.15 * Math.max(0, Math.min(1, fin(m.weight) ? m.weight : 0));
    const w = (n * 6 - 1) * cell, align = m.align ?? 'center', off = align === 'left' ? 0 : align === 'right' ? -w : -w / 2;
    // flipText: 'u' mirrors the glyphs across their vertical axis, 'v' across their baseline (a face read from its other side)
    const a = (rot * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a), mu = flipText === 'u' || flipText === true || flipText === 'uv' ? -1 : 1, mv = flipText === 'v' || flipText === 'uv' ? -1 : 1;
    const map = (lx, ly) => { const x = lx * mu, y = ly * mv; return [m.at[0] + x * ca - y * sa, m.at[1] + x * sa + y * ca]; };
    const loops = [];
    [...s].forEach((ch, i) => {
      const gx = off + i * 6 * cell, rows = new Map();
      for (const [c, r] of glyphCells(ch, font === 'stencil')) (rows.get(r) ?? rows.set(r, []).get(r)).push(c);
      for (const [r, cs] of rows) {
        cs.sort((p, q) => p - q);
        let st = cs[0];
        for (let k = 1; k <= cs.length; k++) {
          if (k < cs.length && cs[k] === cs[k - 1] + 1) continue;
          const x0 = gx + st * cell + gap, x1 = gx + (cs[k - 1] + 1) * cell - gap, y1 = (3.5 - r) * cell, y0 = y1 - cell;
          loops.push([map(x0, y0), map(x1, y0), map(x1, y1), map(x0, y1)]);
          st = cs[k];
        }
      }
    });
    return { loops, separate: true };
  }
  throw new Error(`${where}: give pts, line, frame, text, loops, badge, stamp or barcode. ${MARK_HELP}`);
}
/** Even-odd inside test over several loops. */
function insideAny(x, y, loops) {
  let c = false;
  for (const P of loops) for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const a = P[i], b = P[j];
    if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1] || 1e-300) + a[0]) c = !c;
  }
  return c;
}
/**
 * Stepped: loops (metres) sampled on a cell grid anchored at origin (cell centres; 4 sub-samples, 2 needed) -> row runs
 * as rectangles (disjoint). separate = each loop is its own region (letters: runs that touch), else even-odd over all.
 */
export function stepLoops(loops, cell, separate = false, origin = [0, 0]) {
  if (!loops.length) return [];
  let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
  for (const P of loops) for (const [u, v] of P) { u0 = Math.min(u0, u); v0 = Math.min(v0, v); u1 = Math.max(u1, u); v1 = Math.max(v1, v); }
  const i0 = Math.floor((u0 - origin[0]) / cell), i1 = Math.ceil((u1 - origin[0]) / cell), j0 = Math.floor((v0 - origin[1]) / cell), j1 = Math.ceil((v1 - origin[1]) / cell);
  if ((i1 - i0) * (j1 - j0) > 4e6) throw new Error(`stepped marks: ${(i1 - i0) * (j1 - j0)} cells; make cell larger`);
  const groups = separate ? loops.map((L) => [L]) : [loops];
  const S = [[0.3, 0.3], [0.7, 0.3], [0.3, 0.7], [0.7, 0.7]];
  const out = [];
  for (let j = j0; j < j1; j++) {
    let run = null;
    for (let i = i0; i <= i1; i++) {
      let on = false;
      if (i < i1) {
        let k = 0;
        for (const [a, b] of S) { const x = origin[0] + (i + a) * cell, y = origin[1] + (j + b) * cell; if (groups.some((G) => insideAny(x, y, G))) k++; }
        on = k >= 2;
      }
      if (on && run === null) run = i;
      if (!on && run !== null) {
        const x0 = origin[0] + run * cell, x1 = origin[0] + i * cell, y0 = origin[1] + j * cell, y1 = y0 + cell;
        out.push([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
        run = null;
      }
    }
  }
  return out;
}
/** The stepping of one mark: its own style / cell, else the defaults. -> cell size or 0. */
function stepOf(m, defs, where) {
  const style = m.style ?? defs.style ?? 'smooth';
  if (!['smooth', 'stepped'].includes(style)) throw new Error(`${where}.style must be "smooth" or "stepped" (edges as pixel steps of cell metres)`);
  if (style !== 'stepped') return 0;
  const cell = m.cell ?? defs.cell;
  if (!(fin(cell) && cell > 0)) throw new Error(`${where}: style "stepped" needs cell (the step size, metres, e.g. 0.02)`);
  return cell;
}
/**
 * Marks (metres, host 2D frame) -> decal shapes in the unit box of `box` [u0, v0, u1, v1]: [{multi:[loops], color}].
 * defs: {style, cell, color, flip (mirror text glyphs in place: a face read from the other side)}. -> {shapes, cells}
 */
export function marksToShapes(marks, box, defs = {}, where = 'marks') {
  if (!Array.isArray(marks)) throw new Error(`${where} must be a list: ${MARK_HELP}`);
  const [u0, v0, u1, v1] = box, w = u1 - u0 || 1, h = v1 - v0 || 1;
  const unit = (L) => L.map(([u, v]) => [(u - u0) / w, (v - v0) / h]);
  const shapes = [];
  let cells = 0;
  flatMarks(marks, where).forEach(([m, wi]) => {
    const L = markLoops(m, wi, defs.flip ?? false);
    let cell = stepOf(m, defs, wi);
    // Y7: lettering under style "stepped". A cell-font text is steps already (cells of h / 7): sampled again on the host's
    // grid its strokes broke into hollow boxes, so at a right angle it keeps its own cells, turned it steps at h / 14;
    // a vector font steps at h / 10 at most (a larger cell loses the strokes)
    if (cell > 0 && m.text !== undefined && L.loops.length) {
      if (VFONTS.includes(m.font ?? 'block')) cell = Math.min(cell, m.h / (m.font === 'sans_stencil' ? 20 : 10));   // the stencil bridges are narrower than the strokes
      else { const [p, q] = L.loops[0], straight = Math.abs(p[0] - q[0]) < 1e-9 || Math.abs(p[1] - q[1]) < 1e-9; cell = straight ? 0 : Math.min(cell, m.h / 14); }
    }
    // X11: pattern:"hazard" (stripe = band width, metres) on any filled mark
    const pat = m.pattern === 'hazard' ? { pattern: 'hazard', color2: m.color2 ?? '#16181c', stripe: (Number.isFinite(m.stripe) && m.stripe > 0 ? m.stripe : 0.05) / Math.min(w, h) } : {};
    if (m.pattern !== undefined && m.pattern !== 'hazard') throw new Error(`${wi}.pattern must be "hazard" (stripes in color and color2)`);
    let loops = [...L.loops, ...(L.holes ?? [])];
    if (cell > 0) { loops = stepLoops(loops, cell, !!L.separate, defs.origin ?? [0, 0]); cells += loops.length; }
    else if (!L.separate && loops.length > 1) { shapes.push({ pts: unit(loops[0]), holes: loops.slice(1).map(unit), color: m.color ?? defs.color ?? '#eeeeee', ...pat }); return; }
    else if (!L.separate && loops.length === 1 && pat.pattern) { shapes.push({ pts: unit(loops[0]), color: m.color ?? defs.color ?? '#eeeeee', ...pat }); return; }
    if (loops.length) shapes.push({ multi: loops.map(unit), color: m.color ?? defs.color ?? '#eeeeee', ...pat });
  });
  return { shapes, cells };
}
/** The bounds [u0, v0, u1, v1] of marks (metres), padded by pad. null when there are none. */
export function marksBounds(marks, flip = false, pad = 0) {
  let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
  flatMarks(marks, 'marks').forEach(([m, wi]) => { const L = markLoops(m, wi, flip); for (const P of L.loops) for (const [u, v] of P) { u0 = Math.min(u0, u); v0 = Math.min(v0, v); u1 = Math.max(u1, u); v1 = Math.max(v1, v); } });
  return u0 === Infinity ? null : [u0 - pad, v0 - pad, u1 + pad, v1 + pad];
}
/** X11: composite marks (badge, stamp, barcode) expanded into plain marks: -> [[mark, where]]. */
function flatMarks(marks, where) {
  return marks.flatMap((m, i) => { const wi = `${where}[${i}]`, ex = expandOne(m, wi); return ex ? ex.map((e, k) => [e, `${wi}.${k}`]) : [[m, wi]]; });
}
/**
 * INT8: a composite mark expanded (null for a plain mark), with X10's angle kept: a badge or stamp row turns about its
 * at (angle added to rot), a barcode's bars turn about their own centre.
 */
export function expandOne(m, where) {
  const ang = m && typeof m === 'object' && fin(m.angle) && m.angle ? m.angle : 0;
  if (!ang || m.barcode !== undefined) { const ex = expandMark(m, where); return ex && ang ? ex.map((e) => ({ ...e, angle: ang })) : ex; }
  const { angle: _a, ...rest } = m;
  return expandMark({ ...rest, rot: (fin(m.rot) ? m.rot : 0) + ang }, where);
}
