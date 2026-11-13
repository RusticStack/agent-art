// Blueprints (W3): an orthographic design sheet of closed vector paths in metres, per view, in layers;
// the shared format of docs/plans (blueprint-spec): {units:"m", views:{side|top|front:{paths:[Path]}}},
// Path = {id, pts:[[u,v] | {c:[u,v], r, a0, a1, n}], holes?, op:"add"|"cut"|"line", depth:[d0,d1]|w, bevel?,
// round?:0..1, material?, group?, layer?}. Axes: length along Z (forward +Z), up +Y, lateral X.
// side = (Z, Y) plane, depth along X; top = (Z, X), depth along Y; front = (X, Y), depth along Z.
// Pure functions: normalise + validate, path -> art_model parts (build_layers), line paths -> thin raised
// or sunk plates (linework), a raster sheet of a view, and a silhouette trace of an image (from_image).

import { allPathProblems, blueprintWarnings } from './bpfix.js';
import { normEdgeHighlight } from './edgehl.js';
import { normFigure } from './figure.js';
import { checkGrime, applyGrimePreset } from './grimestyle.js';
import { foldBack } from './backview.js';
import { expandStamps } from './stamps.js';
import { shapeFields, resolveShapes, shapePart, faceDepthAt } from './bpshape.js';
import { normSections, normWrap, normFrame, normStaged, normEdge, lateralDepth, rodStack, rodOutline, sectionRings, ringRows, wrapRings, stageLoops, cableLine, alongLine } from './bpsection.js';
import { insetLoopSafe2 } from './layers.js';
import { stepLoops, marksToShapes } from './marks.js';
import { normPathWrap, pathWrapDecals } from './decalwrap.js';
import { vfontWidth, VFONTS } from './vfont.js';
import { MATERIAL_LIBRARY, libMaterial, libV2, libEmissive, satinFields } from './matlib.js';
import { segmentObject, traceReport } from './bptrace.js';
import { innerEdges, splitMasses } from './bpinner.js';

export const VIEWS = ['side', 'top', 'front'];
export const OPS = ['add', 'cut', 'line', 'decal', 'groove']; // V3d: groove = a seam channel on a build_hull skin (layers)
/** Default colours per material role (override with materials:{role: "#hex" | {color, emissive?, metal?, rough?, glass?}}). */
export const MATERIALS = {
  shell: '#d6d8d4', shell2: '#b2b8be', core: '#2a2e35', mid: '#4b525c', steel: '#737a83', rubber: '#1c1f24', accent: '#e8642a',
  glass: { color: '#5c8fa8', glass: true, opacity: 0.45 }, emissive: { color: '#5ee4ff', emissive: 5 }, warning: '#e8c040', label: '#f0eee6',
};
const ID_RE = /^[a-z][a-z0-9_]*$/;
const fin = (x) => typeof x === 'number' && Number.isFinite(x);

/** Expand a point list: [u,v] points and arcs {c:[u,v], r, a0, a1, n?} (degrees, counter-clockwise from +u). */
export function expandPts(pts, where = 'pts') {
  if (!Array.isArray(pts)) throw new Error(`${where} must be a list of [u,v] points (metres) or arcs {c:[u,v], r, a0, a1, n?}`);
  const out = [];
  pts.forEach((p, i) => {
    if (Array.isArray(p)) {
      if (p.length < 2 || !fin(p[0]) || !fin(p[1])) throw new Error(`${where}[${i}] must be [u, v] (two numbers, metres)`);
      out.push([p[0], p[1]]);
    } else if (p && typeof p === 'object' && Array.isArray(p.c)) {
      const { c, r, a0, a1 } = p;
      if (!fin(c[0]) || !fin(c[1]) || !fin(r) || r <= 0 || !fin(a0) || !fin(a1)) throw new Error(`${where}[${i}]: an arc is {c:[u,v], r (> 0), a0, a1 (degrees, counter-clockwise from +u), n?}`);
      const span = a1 - a0, n = Math.max(1, Math.min(64, Math.round(p.n ?? Math.ceil(Math.abs(span) / 15))));
      for (let k = 0; k <= n; k++) { const a = ((a0 + (span * k) / n) * Math.PI) / 180; out.push([c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]); }
    } else throw new Error(`${where}[${i}] must be [u, v] or an arc {c:[u,v], r, a0, a1}`);
  });
  // drop repeated points (an arc that starts where the last point ended) and a closing repeat
  const q = out.filter((p, i) => i === 0 || Math.hypot(p[0] - out[i - 1][0], p[1] - out[i - 1][1]) > 1e-9);
  if (q.length > 2 && Math.hypot(q[0][0] - q[q.length - 1][0], q[0][1] - q[q.length - 1][1]) < 1e-9) q.pop();
  return q;
}
export const area2 = (P) => { let s = 0; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; };
export function inside(pt, P) {
  let c = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const a = P[i], b = P[j];
    if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < ((b[0] - a[0]) * (pt[1] - a[1])) / (b[1] - a[1] || 1e-300) + a[0]) c = !c;
  }
  return c;
}
const segX = (p1, p2, p3, p4) => {
  const d = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const d1 = d(p3, p4, p1), d2 = d(p3, p4, p2), d3 = d(p1, p2, p3), d4 = d(p1, p2, p4);
  return ((d1 > 1e-15 && d2 < -1e-15) || (d1 < -1e-15 && d2 > 1e-15)) && ((d3 > 1e-15 && d4 < -1e-15) || (d3 < -1e-15 && d4 > 1e-15));
};
/** Index pairs of crossing edges of a closed loop (none = simple). */
export function selfCrossings(P, max = 3) {
  const n = P.length, out = [];
  for (let i = 0; i < n && out.length < max; i++) for (let j = i + 2; j < n && out.length < max; j++) {
    if (i === 0 && j === n - 1) continue;
    if (segX(P[i], P[(i + 1) % n], P[j], P[(j + 1) % n])) out.push([i, j]);
  }
  return out;
}
const bbox = (P) => { const u = P.map((p) => p[0]), v = P.map((p) => p[1]); return [Math.min(...u), Math.min(...v), Math.max(...u), Math.max(...v)]; };

/** Normalised path: pts / holes expanded, depth as [d0, d1], defaults filled. Throws with the fix. */
export function normPath(p, view, i, free = null, defs = {}) {
  const where = `views.${view}.paths[${i}]${p && p.id ? ` ("${p.id}")` : ''}`;
  if (!p || typeof p !== 'object') throw new Error(`${where} must be an object {id, pts, op, depth, ..}`);
  if (typeof p.id !== 'string' || !ID_RE.test(p.id)) throw new Error(`${where}: id must be snake_case (letters, digits, _; starts with a letter), got ${JSON.stringify(p.id)}`);
  const op = p.op ?? 'add';
  if (!OPS.includes(op)) throw new Error(`${where}: op must be "add" (solid), "cut" (removes from what is below), "line" (linework), "decal" (crisp texture: lettering, stripes, markings) or "groove" (a seam channel on a hull skin); got ${JSON.stringify(p.op)}`);
  // HS1: rods and stacks draw their own outline; x / x_at / x_w and side (no host) give the lateral span
  let rs = null;
  if (p.rod !== undefined || p.stack !== undefined) {
    if (p.rod !== undefined && p.stack !== undefined) throw new Error(`${where}: give rod or stack, not both`);
    if (op !== 'add') throw new Error(`${where}: rod and stack are add paths`);
    if (p.rod && typeof p.rod === 'object') p = { ...p, rod: anchoredRod(p.rod, defs.anchors, view, where) }; // X4: named anchor points
    rs = rodStack(p, where);
    if (p.pts === undefined) p = { ...p, pts: rodOutline(rs) };
  }
  // Y1: a limb draws centrelines; its outline (for the sheet and the reviews) is their box, its depth the widest section
  if (p.limb !== undefined) {
    const L = p.limb, raw = L && typeof L === 'object' ? L.paths ?? (L.path ? [L.path] : null) : null;
    const ptsOf = (P) => (Array.isArray(P) ? P : P && typeof P === 'object' ? P.pts : null);
    if (op !== 'add' || !Array.isArray(raw) || !raw.length || raw.some((P) => !Array.isArray(ptsOf(P)) || ptsOf(P).length < 2 || ptsOf(P).some((q) => !Array.isArray(q) || !fin(q[0]) || !fin(q[1])))) throw new Error(`${where}: limb is for add paths: limb:{path:[[u,v],..] | paths:[[..],..], w, h, chamfer?, section_at?:[{t:0..1, w?, h?, chamfer?}], closed?, blend?:"facet"|"sharp", r?, corner?} (centrelines; one solid)`);
    const all = (k) => [L[k], ...(L.section_at ?? []).map((s) => s && s[k]), ...raw.flatMap((P) => (Array.isArray(P) ? [] : [P[k], ...(P.section_at ?? []).map((s) => s && s[k])]))].filter(fin);
    const wMax = Math.max(0.001, ...all('w'), all('w').length ? 0 : 0.03), hMax = Math.max(0.001, ...all('h'), all('h').length ? 0 : 0.03);
    if (p.pts === undefined) { const Q = raw.flatMap(ptsOf), us = Q.map((q) => q[0]), vs = Q.map((q) => q[1]), e = hMax / 2; p = { ...p, pts: [[Math.min(...us) - e, Math.min(...vs) - e], [Math.max(...us) + e, Math.min(...vs) - e], [Math.max(...us) + e, Math.max(...vs) + e], [Math.min(...us) - e, Math.max(...vs) + e]] }; }
    if (p.depth === undefined && p.x === undefined && p.side === undefined && p.on === undefined) p = { ...p, depth: wMax };
  }
  // Y1 (item 4): side:"near" keeps a part on the side it is drawn when the blueprint says sides:"both"
  const nearOnly = p.side === 'near';
  if (nearOnly) { const { side: _n, ...q } = p; p = q; }
  const lat = lateralDepth(p, view, where);
  if (lat) {
    const { side: _s, x: _x, x_at: _xa, x_w: _xw, ...rest } = p;
    p = { ...(p.side !== undefined && p.on === undefined && p.through_to === undefined && p.proud === undefined && p.sunk === undefined ? rest : { ...rest, side: p.side }), depth: lat.depth, ...(lat.mirror ? { mirror: true } : {}) };
  }
  // Y1 (item 4): sides:"both" on the blueprint: every part drawn on one side of the centre gets its mirrored twin
  if (defs.sides === 'both' && !nearOnly && view === 'side' && (op === 'add' || op === 'cut') && !p.mirror && p.side === undefined && p.on === undefined && p.through_to === undefined && !p.cloth && Array.isArray(p.depth) && p.depth.length === 2 && p.depth.every(fin) && (p.depth[0] > 1e-9 || p.depth[1] < -1e-9)) p = { ...p, mirror: true };
  if (rs) { const d = p.depth, m = fin(d) ? 0 : Array.isArray(d) && d.every(fin) ? (d[0] + d[1]) / 2 : 0; p = { ...p, depth: [m - rs.R, m + rs.R] }; }
  const sections = normSections(p.sections, where, p.wall);
  const wrap = normWrap(p.wrap, where);
  if (sections && wrap) throw new Error(`${where}: a wrap takes its section from its core; leave sections out`);
  if ((sections || wrap) && (p.profile !== undefined || p.taper !== undefined || p.revolve)) throw new Error(`${where}: sections / wrap replace profile, taper and revolve; use one of them`);
  if (p.section_of !== undefined && (view !== 'front' || typeof p.section_of !== 'string')) throw new Error(`${where}: section_of:"<side path id>" is for front-view paths (the drawn outline becomes that side part's cross-section)`);
  const pts = expandPts(p.pts, `${where}.pts`);
  if (pts.length < (op === 'groove' && p.open === true ? 2 : 3)) throw new Error(`${where}: a closed path needs 3 or more distinct points (got ${pts.length})`);
  const holes = (p.holes ?? []).map((h, k) => expandPts(h, `${where}.holes[${k}]`));
  const rv = p.revolve !== undefined && p.revolve !== false && p.revolve !== null;
  // W3d: a part placed on a host (on / through_to) or trimming another view's part (intersect) may leave depth out
  const placed = p.on !== undefined || p.through_to !== undefined;
  let depth = p.depth ?? (op === 'line' || op === 'decal' || rv ? 0 : placed || free?.has(p.id) || sections || p.section_of !== undefined ? null : undefined);
  if (wrap) depth = null; // HS1: a wrap's lateral extent comes from its core (resolveSections)
  if (fin(depth)) depth = [-depth / 2, depth / 2];
  if (placed && op !== 'line' && op !== 'decal' && !rv && p.through_to === undefined) depth = null;
  if (depth !== null && (!Array.isArray(depth) || depth.length !== 2 || !depth.every(fin) || depth[1] < depth[0])) throw new Error(`${where}: depth must be [d0, d1] (metres along the view axis, d0 <= d1) or one width w (= [-w/2, w/2])`);
  if (depth !== null && op !== 'line' && op !== 'decal' && !rv && depth[1] - depth[0] <= 0) throw new Error(`${where}: depth has no thickness (${JSON.stringify(depth)}); give [d0, d1] with d1 > d0`);
  // HS1 (E): edge = {w, segments} on the path, or the blueprint's edge as the default bevel of every path without one
  const edge = normEdge(p.edge ?? (p.bevel === undefined && op !== 'line' && op !== 'decal' && op !== 'groove' ? defs.edge : undefined), where);
  const bevel = p.bevel ?? edge?.w ?? 0, round = p.round ?? 0;
  if (!fin(bevel) || bevel < 0) throw new Error(`${where}: bevel must be a rim chamfer >= 0 (metres)`);
  if (!fin(round) || round < 0 || round > 1) throw new Error(`${where}: round must be 0..1 (0 = slab, 1 = fully rounded section)`);
  const shade = p.shade ?? 'auto';
  if (!['flat', 'smooth', 'auto'].includes(shade)) throw new Error(`${where}: shade must be "flat" (faceted), "smooth" (hard only at the crease angle) or "auto" (smooth when round >= 0.35)`);
  if (p.crease !== undefined && (!fin(p.crease) || p.crease < 0 || p.crease > 180)) throw new Error(`${where}: crease must be an angle 0..180 (degrees: edges sharper than it stay hard)`);
  // W3c: revolve (a round part from its side outline), gap (panel seam), steps (raised plate steps), pocket (inset recess)
  let revolve = null;
  if (p.revolve !== undefined && p.revolve !== false && p.revolve !== null) {
    if (op !== 'add' && op !== 'cut') throw new Error(`${where}: revolve is for add and cut paths`);
    const r = p.revolve === true ? {} : p.revolve;
    if (!r || typeof r !== 'object' || (r.axis !== undefined && !fin(r.axis))) throw new Error(`${where}: revolve must be true (axis through the outline's middle) or {axis: v (metres), segments?}`);
    const segs = r.segments ?? p.segments ?? (shade === 'flat' ? 12 : 32);
    if (!fin(segs) || segs < 3 || segs > 96) throw new Error(`${where}: segments must be 3..96 (round steps)`);
    revolve = { axis: r.axis ?? null, segments: Math.round(segs) };
    // the round part's own extent across the view: the centre of the given depth (0 by default) +- the radius
    const vs = pts.map((q) => q[1]), ax = revolve.axis ?? (Math.min(...vs) + Math.max(...vs)) / 2, Rm = Math.max(...vs.map((x) => Math.abs(x - ax))), m = (depth[0] + depth[1]) / 2;
    depth = [m - Rm, m + Rm];
  }
  const gap = p.gap ?? 0;
  if (!fin(gap) || gap < 0) throw new Error(`${where}: gap must be >= 0 metres (the seam to the next panel: the outline shrinks by gap/2)`);
  const steps = p.steps ?? null;
  if (steps !== null && (!Array.isArray(steps) || steps.some((s) => !s || !fin(s.inset) || s.inset <= 0 || (s.rise !== undefined && (!fin(s.rise) || s.rise <= 0))))) throw new Error(`${where}: steps must be [{inset, rise?, material?}] (each step the outline pulled in by inset and raised by rise, metres)`);
  const pocket = p.pocket ?? null;
  if (pocket !== null && (typeof pocket !== 'object' || !fin(pocket.inset) || pocket.inset <= 0 || ((!fin(pocket.depth) || pocket.depth <= 0) && p.through_to === undefined))) throw new Error(`${where}: pocket must be {inset, depth, material?} (a recess inside the outline, metres; through_to:"<id>" on the path sets the depth down to that part)`);
  const deco = op === 'decal' ? { text: p.text === undefined ? null : String(p.text), text_color: p.text_color ?? '#1a1c20', fill: p.fill !== false, pattern: p.pattern ?? null, color2: p.color2 ?? null, align: p.align ?? 'center', text_rot: fin(p.text_rot) ? p.text_rot : 0, host: p.host ?? null, ...(p.font ? { font: p.font } : {}), ...(p.style !== undefined ? { style: p.style } : {}), ...(p.cell !== undefined ? { cell: p.cell } : {}), ...(p.marks !== undefined ? { marks: p.marks } : {}) } : null; // FM2: font block | stencil; X4: style stepped + cell, marks
  if (deco && deco.style !== undefined && !['smooth', 'stepped'].includes(deco.style)) throw new Error(`${where}: style must be "smooth" or "stepped" (pixel-stepped edges of cell metres)`);
  if (deco && deco.style === 'stepped' && !(fin(deco.cell) && deco.cell > 0)) throw new Error(`${where}: style "stepped" needs cell (the step size, metres, e.g. 0.004)`);
  if (deco && deco.marks !== undefined && !Array.isArray(deco.marks)) throw new Error(`${where}: marks must be a list (art_help {topic:"3d", section:"cloth"})`);
  if (deco && p.follow !== undefined && p.follow !== false && p.follow !== null) Object.assign(deco, normPathWrap(p, where)); // Z1 (L11): laid on the built faces (src/model/decalwrap.js)
  if (deco && deco.pattern !== null && deco.pattern !== 'hazard') throw new Error(`${where}: pattern must be "hazard" (diagonal stripes in material and color2)`);
  if (p.cloth !== undefined && (op !== 'add' || !p.cloth || typeof p.cloth !== 'object' || Array.isArray(p.cloth))) throw new Error(`${where}: cloth:{facet?, fold?, seed?, lines?, curl?, tone?, marks?, mark_style?, mark_cell?} is for add paths (the outline becomes a faceted ground sheet across the depth span)`);
  if (p.join !== undefined && p.join !== null && (typeof p.join !== 'string' || !ID_RE.test(p.join) || op !== 'add')) throw new Error(`${where}: join names the body this add path becomes part of (snake_case, e.g. join:"stock"; bodies:[{id:"stock", chamfer:0.004}] sets its edges)`);
  return { id: p.id, op, pts, holes, depth, bevel, round, shade, crease: p.crease, ...(p.join ? { join: p.join } : {}), ...(p.limb ? { limb: p.limb } : {}), ...(p.cloth ? { cloth: p.cloth } : {}), material: p.material ?? (op === 'line' ? 'core' : op === 'decal' ? 'label' : 'shell'), group: p.group ?? null, ...(p.ground === true || (p.cloth && p.ground !== false) ? { ground: true } : {}), ...(p.edge_highlight !== undefined && p.edge_highlight !== null && p.edge_highlight !== false ? { edge_highlight: normEdgeHighlight(p.edge_highlight) && p.edge_highlight } : {}), layer: fin(p.layer) ? p.layer : 0, mirror: !!p.mirror, revolve, gap, steps, pocket, deco, i, ...hsFields(p, where, { sections, wrap, rs, edge, holes, auto: p.bevel === undefined && !!edge }), ...(op === 'groove' ? { open: p.open === true, ...(fin(p.w) ? { w: p.w } : {}), ...(fin(p.sink) ? { sink: p.sink } : {}), ...(p.profile === 'u' ? { profile: 'u' } : {}) } : {}), ...shapeFields(p, where) };
}
/**
 * X4: a rod's from / to / via may name a blueprint anchor: anchors:{<name>:[u,v] | [u,v,d] | {<view>:[u,v(,d)]}} (the point
 * in that view; d = the depth there). A cable then runs between parts by name.
 */
function anchoredRod(r, anchors, view, where) {
  const one = (q, k) => {
    if (typeof q !== 'string') return q;
    const A = anchors && typeof anchors === 'object' ? anchors[q] : undefined;
    if (A === undefined) throw new Error(`${where}: rod ${k} names anchor "${q}", but the blueprint has no such anchor (anchors:{${q}:[u,v] | [u,v,d]}${anchors ? `; known: ${Object.keys(anchors).join(', ')}` : ''})`);
    const pt = Array.isArray(A) ? A : A && typeof A === 'object' ? A[view] : undefined;
    if (!Array.isArray(pt) || pt.length < 2 || pt.length > 3 || !pt.every(fin)) throw new Error(`${where}: anchor "${q}" must be [u,v] or [u,v,d] (metres; or {<view>:[u,v,d]}) for the ${view} view`);
    return pt.slice();
  };
  return { ...r, from: one(r.from, 'from'), to: one(r.to, 'to'), ...(Array.isArray(r.via) ? { via: r.via.map((q, i) => one(q, `via[${i}]`)) } : {}) };
}
/** Normalise a blueprint: -> {views:{v:[paths in build order]}, sockets, groups, materials}. */
export function normBlueprint(bp0) {
  if (bp0 && typeof bp0 === 'object' && bp0.views === undefined && (bp0.plan || bp0.elevations || bp0.buildings || bp0.rooms || bp0.form || bp0.sheet)) bp0 = { ...bp0, views: {} }; // DS1 / FM1: a form or a design sheet alone needs no named view // P1 / B1: a place plan, buildings or rooms need no side / top / front view
  if (!bp0 || typeof bp0 !== 'object' || !bp0.views || typeof bp0.views !== 'object') throw new Error('blueprint must be {units:"m", views:{side:{paths:[..]}, top?, front?}} (art_help {topic:"3d", section:"blueprint"})');
  if (bp0.units !== undefined && bp0.units !== 'm') throw new Error('blueprint units must be "m" (metres)');
  // K3 (C8): views.back (stamps expanded where drawn) is folded into the front view; the sheet keeps its own panel
  const folded = foldBack(bp0.views.back !== undefined ? { ...bp0, views: { ...bp0.views, back: expandStamps({ stamps: bp0.stamps, views: { back: bp0.views.back } }).bp.views.back } } : bp0);
  const { bp, stats } = expandStamps(folded.bp); // W3c: stamps and repeats -> plain paths first
  const views = {};
  const ids = new Set();
  // W3d: paths that trim another view's part (intersect) may leave their depth out
  const free = {};
  for (const body of Object.values(bp.views)) for (const p of (Array.isArray(body) ? body : body?.paths) ?? []) for (const w of p && p.intersect ? [].concat(p.intersect) : []) (free[w] ??= new Set()).add(p.id);
  for (const p of (Array.isArray(bp.views.front) ? bp.views.front : bp.views.front?.paths) ?? []) if (p && typeof p.section_of === 'string') (free.side ??= new Set()).add(p.section_of); // HS1: the side part of a front section
  if (bp.sides !== undefined && bp.sides !== 'both' && bp.sides !== 'near') throw new Error('blueprint sides must be "both" (parts drawn on one side of the centre are mirrored to the other; side:"near" on a path opts out) or "near" (as drawn)');
  const defs = { edge: normEdge(bp.edge, 'blueprint'), anchors: bp.anchors, sides: bp.sides }; // HS1 (E): the model-level edge bevel; X4: named anchors
  for (const [v, body] of Object.entries(bp.views)) {
    if (!VIEWS.includes(v)) throw new Error(`blueprint view "${v}": views are ${VIEWS.join(', ')} (and back: drawn from behind, folded into front)`); // K3: back is a view now
    const list = Array.isArray(body) ? body : body?.paths;
    if (!Array.isArray(list)) throw new Error(`blueprint views.${v} must be {paths:[..]}`);
    const P = list.map((p, i) => normPath(p, v, i, free[v], defs));
    for (const p of P) { const k = `${v}:${p.id}`; if (ids.has(k)) throw new Error(`blueprint views.${v}: id "${p.id}" is used twice (ids are unique per view; the same id in two views means the same part)`); ids.add(k); }
    views[v] = P.map((p, k) => ({ ...p, k })).sort((a, b) => a.layer - b.layer || a.k - b.k);
  }
  bindSections(views); // HS1: front-view sections bound to side parts, lateral extents from sections
  // K3: in a figure blueprint on:"<piece>" names a figure piece (a limb, hand or foot has no path); the figure lays
  // those paths on the body itself, so they are not placed on a host path here
  if (bp.figure) for (const P of Object.values(views)) for (const p of P) if (p._place && !p._place.stamp && p._place.on !== undefined && p._place.through_to === undefined) { p._place = null; if (!p.depth) p.depth = [-1, 1]; }
  resolveShapes(views); // W3d: intersect partners, placement on host faces, through_to, profiles
  wrapDepths(views); // HS1: a wrap's lateral extent from its core
  const back = folded.back ? { back: folded.back.map((p, i) => normPath(p, 'front', i, null, defs)), backIds: folded.backIds } : {};
  const bodies = normBodies(bp.bodies, views);
  return { views, sockets: bp.sockets ?? null, groups: bp.groups ?? null, materials: bp.materials ?? null, stamps: stats, ...(bodies.length ? { bodies } : {}), ...back };
}
/**
 * Y1: bodies:[{id, of:[add path ids], chamfer?, fillet?, angle?, material?, materials?:"keep", edge_highlight?, wear?}]
 * (or {<id>:{..}}), plus every add path with join:"<id>": the listed paths build as ONE closed solid.
 */
const BODY_KEYS = ['id', 'of', 'chamfer', 'fillet', 'angle', 'material', 'materials', 'edge_highlight', 'wear', 'features', 'min_facet', 'mirror']; // Y5: features (bodyfeatures.js), min_facet, mirror
function normBodies(raw, views) {
  const list = raw === undefined || raw === null ? [] : Array.isArray(raw) ? raw : typeof raw === 'object' ? Object.entries(raw).map(([id, b]) => ({ ...(b && typeof b === 'object' ? b : {}), id })) : null;
  if (!list) throw new Error('blueprint bodies must be [{id, of:[path ids], chamfer?, fillet?}] (the paths become one solid)');
  const out = [];
  list.forEach((b, i) => {
    const where = `bodies[${i}]${b && b.id ? ` ("${b.id}")` : ''}`;
    if (!b || typeof b !== 'object' || typeof b.id !== 'string' || !ID_RE.test(b.id)) throw new Error(`${where}: id must be snake_case, e.g. {id:"stock", of:["frame", "grip"], chamfer:0.004}`);
    const bad = Object.keys(b).filter((k) => !BODY_KEYS.includes(k));
    if (bad.length) throw new Error(`${where}: unknown ${bad.join(', ')} (a body takes ${BODY_KEYS.join(', ')})`);
    if (b.of !== undefined && (!Array.isArray(b.of) || b.of.some((k) => typeof k !== 'string'))) throw new Error(`${where}: of must list add path ids, e.g. of:["frame", "grip"]`);
    for (const k of ['chamfer', 'fillet']) if (b[k] !== undefined && !(fin(b[k]) && b[k] >= 0)) throw new Error(`${where}: ${k} must be a length in metres >= 0 (got ${JSON.stringify(b[k])})`);
    if (b.angle !== undefined && !(fin(b.angle) && b.angle > 0 && b.angle < 180)) throw new Error(`${where}: angle is the least fold in degrees that takes a chamfer (default 30)`);
    if (b.materials !== undefined && b.materials !== 'keep' && b.materials !== 'one') throw new Error(`${where}: materials must be "one" (default: one material for the body) or "keep" (every face keeps its path's material)`);
    if (out.some((o) => o.id === b.id)) throw new Error(`${where}: body id "${b.id}" is used twice`);
    out.push({ ...b, of: [...(b.of ?? [])] });
  });
  const adds = new Set(), all = new Set();
  for (const P of Object.values(views)) for (const p of P) {
    all.add(p.id);
    if (p.op !== 'add') continue;
    adds.add(p.id);
    if (!p.join) continue;
    let B = out.find((o) => o.id === p.join);
    if (!B) out.push((B = { id: p.join, of: [] }));
    if (!B.of.includes(p.id)) B.of.push(p.id);
  }
  const seen = new Map();
  for (const B of out) {
    if (all.has(B.id)) throw new Error(`bodies "${B.id}": a path has this id too; give the body its own id`);
    if (!B.of.length) throw new Error(`bodies "${B.id}": no parts; list them (of:["frame", "grip"]) or put join:"${B.id}" on the paths`);
    for (const k of B.of) {
      if (!adds.has(k)) throw new Error(`bodies "${B.id}": of "${k}" is not an add path (add paths: ${[...adds].slice(0, 12).join(', ')})`);
      if (seen.has(k) && seen.get(k) !== B.id) throw new Error(`bodies "${B.id}": path "${k}" is already in body "${seen.get(k)}"; a path joins one body`);
      seen.set(k, B.id);
    }
  }
  return out;
}
/** HS1: the normalised depth / section fields of a path (only the ones it uses). */
function hsFields(p, where, { sections, wrap, rs, edge, holes, auto }) {
  const out = {};
  if (sections) out.sections = sections;
  if (wrap) out.wrap = wrap;
  if (rs) out.rs = rs;
  if (edge && edge.segments > 1) out.edgeSeg = edge.segments;
  if (auto) out.edgeAuto = true;
  const frame = normFrame(p.frame, where, holes), staged = normStaged(p.staged, where);
  if ((frame || staged) && (p.op ?? 'add') !== 'add') throw new Error(`${where}: frame and staged are for add paths`);
  if (frame && (sections || wrap || rs || p.revolve)) throw new Error(`${where}: frame builds its own rails; leave sections / wrap / rod / revolve out`);
  if (frame) out.frame = frame;
  if (staged) out.staged = staged;
  if (p.section_of !== undefined) {
    if (p.at !== undefined && !(fin(p.at) && p.at >= 0 && p.at <= 1)) throw new Error(`${where}: at must be 0..1 (where along the side part this section sits)`);
    out.sec = { of: p.section_of, at: p.at, u: p.u, fit: p.fit, soft: p.soft, hard: p.hard };
  }
  return out;
}
/**
 * HS1 (B): front-view paths with section_of become cross-sections of their side part (absolute x and y; trimmed by
 * the side outline); a sectioned part with no depth takes its lateral extent from its sections.
 */
function bindSections(views) {
  for (const q of views.front ?? []) {
    if (!q.sec) continue;
    const host = (views.side ?? []).find((s) => s.id === q.sec.of && (s.op === 'add' || s.op === 'cut'));
    if (!host) throw new Error(`views.front "${q.id}": section_of "${q.sec.of}" is not an add or cut path in the side view`);
    if (host.revolve || host.wrap) throw new Error(`views.front "${q.id}": section_of "${q.sec.of}": that part is revolved or a wrap; draw sections on a plain part`);
    const s = normSections([{ pts: q.pts, at: q.sec.at, u: q.sec.u, fit: q.sec.fit === true, soft: q.sec.soft, hard: q.sec.hard, _absX: true }], `views.front "${q.id}"`)[0];
    host.sections = [...(host.sections ?? []), s];
    q.shaper = true;
    const us = host.pts.map((z) => z[0]);
    q.depth = [Math.min(...us), Math.max(...us)];
  }
  for (const P of Object.values(views)) for (const p of P) if (p.wrap && !p.depth) p.depth = [-0.001, 0.001]; // set by wrapDepths
  for (const [v, P] of Object.entries(views)) for (const p of P) {
    if (!p.sections) continue;
    if (p.depth && p.cx === undefined) { p.cx = (p.depth[0] + p.depth[1]) / 2; continue; }
    if (p.depth || p._place) { if (p._place) p._place.w = Math.max(...p.sections.map((s) => s.w ?? 0)) || p._place.w; continue; }
    let lo = Infinity, hi = -Infinity;
    for (const s of p.sections) {
      const xs = s.pts ? (s.open ? [...s.pts.map((z) => z[0] - s.wall), ...s.pts.map((z) => z[0] + s.wall)] : s.pts.map((z) => z[0])) : fin(s.w) ? [-s.w / 2, s.w / 2] : null;
      if (!xs) throw new Error(`views.${v} "${p.id}": section shape "${s.shape}" needs w (its lateral width) when the path has no depth / x`);
      lo = Math.min(lo, ...xs); hi = Math.max(hi, ...xs);
    }
    p.cx = 0;
    p.depth = [lo, hi];
  }
}
/** HS1 (C): a wrap's depth = its core's lateral extent grown by gap + t (after the core is placed). */
function wrapDepths(views) {
  for (const [v, P] of Object.entries(views)) for (const p of P) {
    if (!p.wrap) continue;
    const core = P.find((q) => q.id === p.wrap.over && q.op === 'add' && q !== p);
    if (!core) throw new Error(`views.${v} "${p.id}": wrap over "${p.wrap.over}" is not another add path in the ${v} view`);
    if (core.wrap) throw new Error(`views.${v} "${p.id}": wrap over "${core.id}": that part is a wrap itself; wrap the core`);
    const R = wrapRings(p, core, p.wrap.gap, p.wrap.gap + p.wrap.t), xs = R.flatMap((r) => r.loop.map((z) => z[0]));
    p.depth = [Math.min(...xs), Math.max(...xs)];
  }
}
/** Validation report: counts and problems (each with the path id and the fix). */
export function validate(bp) {
  const problems = [];
  let N;
  // X6: every path's own problem at once (normBlueprint stops at the first)
  try { N = normBlueprint(bp); } catch (e) { const all = [...new Set([e.message, ...allPathProblems(bp)])]; return { ok: false, problems: all.slice(0, 20), ...(all.length > 20 ? { more: all.length - 20 } : {}) }; }
  const counts = {};
  for (const [v, P] of Object.entries(N.views)) {
    counts[v] = { paths: P.length, add: P.filter((p) => p.op === 'add').length, cut: P.filter((p) => p.op === 'cut').length, line: P.filter((p) => p.op === 'line').length };
    const dc = P.filter((p) => p.op === 'decal').length;
    if (dc) counts[v].decal = dc;
    for (const p of P) {
      const openLine = p.op === 'groove' && p.open; // T2 (C11): an open groove is a polyline (2+ points), not an outline
      const x = openLine ? [] : selfCrossings(p.pts);
      if (x.length) problems.push(`${v} "${p.id}": edges ${x[0][0]} and ${x[0][1]} cross (a self-intersecting outline); reorder the points`);
      if (!openLine && Math.abs(area2(p.pts)) < 1e-10) problems.push(`${v} "${p.id}": no area (all points on one line)`);
      p.holes.forEach((h, k) => { if (!inside(h[0], p.pts)) problems.push(`${v} "${p.id}": hole ${k} is not inside the outline`); });
      const t = p.depth[1] - p.depth[0];
      if (t > 20) problems.push(`${v} "${p.id}": depth ${t} m looks wrong (metres)`);
      if (p.op === 'add' && p.bevel > t / 2 && !p.edgeAuto && !p.sections && !p.wrap) problems.push(`${v} "${p.id}": bevel ${p.bevel} m is more than half the depth (${t} m); make it smaller`);
      if (p.op === 'cut') {
        const below = P.filter((q) => q.op === 'add' && (q.layer < p.layer || (q.layer === p.layer && q.k < p.k)) && overlaps(q, p));
        if (!below.length) problems.push(`${v} "${p.id}": a cut with nothing below it (no earlier add path overlaps it): give it a higher layer than the part it cuts`);
      }
    }
  }
  // O1: the turnaround sheet (joint markers, limbs, masses, hands, feet, shells)
  if (bp.figure !== undefined) { try { const F = normFigure(bp); counts.figure = { joints: F.joints.size, pieces: F.pieces.size }; problems.push(...F.problems); } catch (e) { problems.push(`figure: ${e.message}`); } }
  const w = blueprintWarnings(bp, N);   // X6: geometry that builds but is likely not meant; where each stamp grew
  return { ok: !problems.length, counts, ...(N.stamps ? { stamps: N.stamps } : {}), problems: problems.slice(0, 20), ...(problems.length > 20 ? { more: problems.length - 20 } : {}), ...(w.warnings.length ? { warnings: w.warnings.slice(0, 12) } : {}), ...(w.stamps_grew.length ? { stamps_grew: w.stamps_grew } : {}) };
}
function overlaps(a, b) {
  const A = bbox(a.pts), B = bbox(b.pts);
  const dz = a.depth, db = b.depth;
  return A[0] < B[2] && B[0] < A[2] && A[1] < B[3] && B[1] < A[3] && dz[0] < db[1] && db[0] < dz[1];
}

// ---------- paths -> parts ----------
const MAP = { // view -> plate plane, how a path point [u, v] maps to plate points, and the depth axis
  side: { plane: 'zy', pt: ([u, v]) => [u, v], at: (d) => [d, 0, 0] },
  top: { plane: 'xz', pt: ([u, v]) => [v, u], at: (d) => [0, d, 0] },
  front: { plane: 'xy', pt: ([u, v]) => [u, v], at: (d) => [0, 0, d] },
};
/** A material role or colour -> part fields (color / material / glass). */
export function materialFields(role, mats = {}) {
  let m = { ...MATERIALS, ...(mats || {}) }[role] ?? (typeof role === 'string' && /^#[0-9a-f]{6}$/i.test(role) ? role : undefined);
  // W3d: the shared library (src/model/matlib.js): a library name as the role, or a role {lib, ..overrides}
  if (m === undefined && Object.hasOwn(MATERIAL_LIBRARY, role)) m = libMaterial(role);
  if (m && typeof m === 'object' && m.lib !== undefined) m = libMaterial(m.lib, m);
  if (m === undefined) throw new Error(`material "${role}" is not a role (${Object.keys({ ...MATERIALS, ...(mats || {}) }).join(', ')}), a library material (${Object.keys(MATERIAL_LIBRARY).join(', ')}) or a "#rrggbb" colour; add it with materials:{${role}:"#rrggbb"}`);
  if (typeof m === 'string') return { color: m };
  if (m && typeof m === 'object' && m.satin !== undefined) m = satinFields(m);   // X12: satin 0..1 -> rough + clear coat
  m = applyGrimePreset(m, `material "${role}":`);   // Y7: grime:{preset} fills edges, cavity, scuffs (clean: all 0)
  const out = { color: m.color ?? '#9aa0a8' };
  if (m.glass) { out.glass = true; out.opacity = m.opacity ?? 0.45; }
  const v2 = libV2(m);   // RL1: clearcoat / anisotropy / transmission / ior / sheen from a library entry or a role
  const worn = m.wear || m.edges || m.cavity || m.streaks || m.grime || m.dust || m.flank || m.scuffs;
  if (m.emissive) out.material = { emissive: libEmissive(m), ...(typeof m.emissive === 'object' && m.rough !== undefined ? { rough: m.rough } : {}), ...v2 };
  else if (worn) out.material = { metal: m.metal ?? 0.25, rough: m.rough ?? 0.5, ...v2 };
  else if (m.metal !== undefined || m.rough !== undefined || Object.keys(v2).length) out.material = { ...(m.metal !== undefined ? { metal: m.metal } : {}), ...(m.rough !== undefined ? { rough: m.rough } : {}), ...v2 };
  // W3c: wear 0..1 = painted-metal variation (smudged roughness and tone on faces, worn lighter bevels)
  if (worn) {
    if (m.grime !== undefined) checkGrime(m.grime, `material "${role}":`);   // X9: grime 0..1 or {amount, style, scale, contrast, coverage, dir, seed}
    for (const k of ['wear', 'edges', 'cavity', 'streaks', 'dust', 'flank', 'scuffs']) if (m[k] !== undefined && (!fin(m[k]) || m[k] < 0 || m[k] > 1)) throw new Error(`material "${role}": ${k} must be 0..1 (0.3 = subtle)`);
    if (m.scale !== undefined && !(fin(m.scale) && m.scale > 0 && m.scale <= 50)) throw new Error(`material "${role}": scale must be metres 0..50 (the grime pattern's size; 1.2 = default)`);
    out.wear = { amount: m.wear ?? 0, seed: fin(m.seed) ? m.seed : 1 };
    for (const k of ['edges', 'cavity', 'streaks', 'grime', 'dust', 'flank', 'scuffs', 'scale']) if (m[k]) out.wear[k] = k === 'grime' ? checkGrime(m[k], 'material') : m[k]; // W3d: wear that follows the form (src/model/wearform.js); RL1: grime, dust, flank, scuffs, scale
  }
  return out;
}
/** Half the narrowest width of an outline, roughly (2 area / perimeter): the most a rim can inset. */
const halfWidth = (P) => { let per = 0; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; per += Math.hypot(b[0] - a[0], b[1] - a[1]); } return (2 * Math.abs(area2(P))) / (per || 1); };
/** Clip a closed loop to v >= axis (Sutherland-Hodgman). */
function clipAbove(P, axis) {
  const out = [];
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length], ia = a[1] >= axis - 1e-12, ib = b[1] >= axis - 1e-12;
    if (ia) out.push(a);
    if (ia !== ib) { const t = (axis - a[1]) / (b[1] - a[1]); out.push([a[0] + (b[0] - a[0]) * t, axis]); }
  }
  return out;
}
/** Cut every corner off the axis by b (a chamfered profile), keeping corners that sit on the axis. */
function chamferCorners(P, b, axis) {
  if (!(b > 0)) return P;
  const out = [];
  for (let i = 0; i < P.length; i++) {
    const a = P[(i + P.length - 1) % P.length], c = P[i], d = P[(i + 1) % P.length];
    if (Math.abs(c[1] - axis) < 1e-9) { out.push(c); continue; }
    const la = Math.hypot(a[0] - c[0], a[1] - c[1]), ld = Math.hypot(d[0] - c[0], d[1] - c[1]);
    const e0 = [(a[0] - c[0]) / (la || 1), (a[1] - c[1]) / (la || 1)], e1 = [(d[0] - c[0]) / (ld || 1), (d[1] - c[1]) / (ld || 1)];
    if (e0[0] * e1[0] + e0[1] * e1[1] < -0.94) { out.push(c); continue; } // nearly straight: no corner
    const k = Math.min(b, la * 0.45, ld * 0.45);
    out.push([c[0] + e0[0] * k, c[1] + e0[1] * k], [c[0] + e1[0] * k, c[1] + e1[1] * k]);
  }
  return out;
}
/** A revolved path -> a revolve part about a line parallel to the view's u axis at v = axis. */
function revolveOf(p, view, mats) {
  const vs = p.pts.map((q) => q[1]), axis = p.revolve.axis ?? (Math.min(...vs) + Math.max(...vs)) / 2;
  let H = clipAbove(p.pts, axis);
  if (H.length < 3) throw new Error(`path "${p.id}": revolve needs an outline on the far side of its axis (v > ${axis})`);
  H = chamferCorners(H, p.bevel, axis);
  let prof = H.map(([u, v]) => [Math.max(0, v - axis), u]);
  if (area2(prof) < 0) prof = prof.reverse(); // counter-clockwise in (r, along): outward normals
  // start on the axis when the outline touches it (an open profile from axis to axis), else close the loop
  const k = prof.findIndex((q, i) => q[0] < 1e-9 && prof[(i + 1) % prof.length][0] > 1e-9);
  prof = k >= 0 ? [...prof.slice(k), ...prof.slice(0, k)] : [...prof, prof[0]];
  if (k >= 0) { while (prof.length > 2 && prof[prof.length - 1][0] < 1e-9 && prof[prof.length - 2][0] < 1e-9) prof.pop(); }
  const mid = (p.depth[0] + p.depth[1]) / 2;
  const R = { side: [[90, 0, 0], [mid, axis, 0]], top: [[90, 0, 0], [axis, mid, 0]], front: [[0, 0, -90], [0, axis, mid]] }[view];
  const smooth = p.shade !== 'flat';
  const part = { type: 'revolve', profile: prof, segments: p.revolve.segments, smooth, rotate: R[0], at: R[1], tag: p.id };
  Object.assign(part, smooth ? { normals: 'smooth', crease: p.crease ?? 50 } : { normals: 'flat' });
  if (p.mirror) part.mirror = view === 'side' ? 'x' : view === 'top' ? 'y' : 'z';
  if (p.op === 'add') Object.assign(part, materialFields(p.material, mats));
  return part;
}
/** W3d: the colour a cut leaves on the walls and floor it opens: the cut part's own, darker when its material has cavity wear. */
/** X7: a staged recess floor in the part's own material, its colour darkened by tone 0..1 (x 1 - 0.8 tone). */
function darkFloor(q, mats, tone) {
  const f = materialFields(q.material, mats), k = 1 - 0.8 * tone;
  if (typeof f.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(f.color)) return f;
  return { ...f, color: '#' + [1, 3, 5].map((i) => Math.round(parseInt(f.color.slice(i, i + 2), 16) * k).toString(16).padStart(2, '0')).join('') };
}
function cutTone(q, mats) {
  const f = materialFields(q.material, mats);
  if (f.glass || f.material?.emissive) return {};
  const k = f.wear?.cavity ? 1 - 0.38 * f.wear.cavity : 1;
  return { color: k === 1 ? f.color : '#' + [1, 3, 5].map((i) => Math.round(parseInt(f.color.slice(i, i + 2), 16) * k).toString(16).padStart(2, '0')).join('') };
}
/**
 * T2 (L8): a part placed with tilt:true: its outline projected along the view axis onto the plane fitted to the host's
 * face (so its drawing stays exact in the view), thickness along that plane's normal.
 */
const TO3 = { side: (d, u, v) => [d, v, u], top: (d, u, v) => [v, d, u], front: (d, u, v) => [u, v, d] };
function tiltedPlate(p, view, mats) {
  const T = p.tilt, f = TO3[view], D = (u, v) => T.a + T.b * u + T.c * v;
  const pts = p.gap > 0 ? insetLoop(p.pts, p.gap / 2) ?? p.pts : p.pts;
  const n = f(T.s, -T.s * T.b, -T.s * T.c), l = Math.hypot(...n);
  const part = { type: 'plate', grow: 'center', t: T.t, points: pts.map(([u, v]) => f(D(u, v), u, v)), toward: n.map((x) => x / l), tag: p.id };
  if (p.holes.length) part.holes = p.holes.map((h) => (p.gap > 0 ? insetLoop(h, -p.gap / 2) ?? h : h).map(([u, v]) => f(D(u, v), u, v)));
  if (p.bevel > 0) part.chamfer = { w: Math.min(p.bevel, halfWidth(pts) * 0.8, T.t * 4), h: Math.min(p.bevel, T.t / 2 - 1e-6) };
  if (p.shade === 'flat') part.normals = 'flat';
  if (p.mirror) part.mirror = view === 'side' ? 'x' : view === 'top' ? 'y' : 'z';
  if (p.op === 'add') Object.assign(part, materialFields(p.material, mats));
  return part;
}
// ---------- HS1: sections, wraps, frames, rods / stacks, staged recesses ----------
const MIRROR = { side: 'x', top: 'y', front: 'z' };
const wide = (d, k = 0.05) => [d[0] - k, d[1] + k];
/** A sectioned path -> one bp_loft part (trimmed by its outline when the outline is not one vertical run everywhere). */
function loftPart(p, view, mats) {
  const { rings, soft, trim } = sectionRings(p, p.bevel);
  const part = { type: 'bp_loft', view, rings: ringRows(rings), tag: p.id };
  if (soft.some(Boolean)) part.soft = soft.map(Number);
  if (trim) { const xs = rings.flatMap((r) => r.loop.map((q) => q[0])); part.fit = [{ view, points: p.pts, ...(p.holes.length ? { holes: p.holes } : {}), depth: wide([Math.min(...xs), Math.max(...xs)]) }]; }
  if (p.mirror) part.mirror = MIRROR[view];
  if (p.op === 'add') Object.assign(part, materialFields(p.material, mats));
  return part;
}
/** One plain plate from an outline, holes and a depth span (the path's bevel, edge segments, shade, mirror, material). */
function slab(p, view, mats, pts, holes, depth, bevel = p.bevel) {
  const M = MAP[view], t = depth[1] - depth[0];
  const part = { type: 'plate', plane: M.plane, grow: 'center', t, points: pts.map(M.pt), at: M.at((depth[0] + depth[1]) / 2), tag: p.id };
  if (holes.length) part.holes = holes.map((h) => h.map(M.pt));
  if (bevel > 0) part.chamfer = { w: Math.min(bevel, halfWidth(pts) * 0.8, t * 4), h: Math.min(bevel, t / 2 - 1e-6) };
  if (p.edgeSeg > 1 && part.chamfer) part.rim_segments = p.edgeSeg;
  if (p.shade === 'flat') part.normals = 'flat';
  if (p.mirror) part.mirror = MIRROR[view];
  return { ...part, ...materialFields(p.material, mats) };
}
/** Parts of a wrap, frame, rod or stack path, or null for any other path. */
function hsParts(p, view, mats, P) {
  if (p.cloth) return [clothPath(p, view, mats)];
  if (p.limb) { // Y1: centrelines with a changing section -> one solid, centred on the path's depth span
    const M = MAP[view], L = p.limb, mp = (P) => (Array.isArray(P) ? P.map(M.pt) : { ...P, pts: P.pts.map(M.pt) });
    return [{ type: 'limb', plane: M.plane, ...L, ...(L.path ? { path: L.path.map(M.pt) } : {}), ...(L.paths ? { paths: L.paths.map(mp) } : {}), at: M.at((p.depth[0] + p.depth[1]) / 2), tag: p.id, ...materialFields(p.material, mats), ...(p.mirror ? { mirror: MIRROR[view] } : {}) }];
  }
  if (p.wrap) {
    const core = P.find((q) => q.id === p.wrap.over && q.op === 'add' && q !== p), W = p.wrap;
    const mk = (a, b, pts, cham) => {
      const rings = wrapRings({ ...p, pts }, core, a, b, cham), xs = rings.flatMap((r) => r.loop.map((q) => q[0]));
      return { type: 'bp_loft', view, rings: ringRows(rings), fit: [{ view, points: pts, ...(p.holes.length ? { holes: p.holes } : {}), depth: wide([Math.min(...xs), Math.max(...xs)]) }], tag: p.id, ...materialFields(p.material, mats) };
    };
    if (W.edge === 'step') {
      const ip = insetLoopSafe2(p.pts, W.step), ok = ip.length >= 3 && Math.abs(area2(ip)) > Math.abs(area2(p.pts)) * 0.05 && Math.sign(area2(ip)) === Math.sign(area2(p.pts));
      return ok ? [mk(W.gap, W.gap + W.t / 2, p.pts, 0), { ...mk(W.gap + W.t / 2 - 0.0001, W.gap + W.t, ip, 0), sub: 'step' }] : [mk(W.gap, W.gap + W.t, p.pts, 0)];
    }
    return [mk(W.gap, W.gap + W.t, p.pts, W.edge === 'chamfer' ? W.t * 0.6 : 0)];
  }
  if (p.frame) {
    const F = p.frame, d = p.depth, mid = (d[0] + d[1]) / 2, t = d[1] - d[0], bev = F.bevel ?? p.bevel;
    const pts = p.gap > 0 ? insetLoop(p.pts, p.gap / 2) ?? p.pts : p.pts;
    const ring = insetLoop(pts, F.w);
    if (!ring) throw new Error(`path "${p.id}": frame w ${F.w} m is too wide for the outline; make it smaller`);
    const grown = p.holes.map((h) => insetLoop(h, -F.inner_w) ?? h);
    const it = F.inner === undefined ? t : fin(F.inner) ? F.inner : F.inner[1] - F.inner[0];
    const idep = F.inner === undefined ? d : fin(F.inner) ? [mid - F.inner / 2, mid + F.inner / 2] : F.inner;
    const out = [slab(p, view, mats, pts, [ring], d, bev)];
    p.holes.forEach((h, k) => out.push({ ...slab(p, view, mats, grown[k], [h], idep, bev), sub: `inner${k}` }));
    const web = F.web ?? Math.min(t, it) * 0.5;
    if (web > 0) {
      const wo = insetLoop(pts, Math.max(0, F.w - 0.0005)) ?? ring, wh = p.holes.map((h) => insetLoop(h, -Math.max(0, F.inner_w - 0.0005)) ?? h);
      out.push({ ...slab(p, view, mats, wo, wh, [mid - web / 2, mid + web / 2], 0), sub: 'web' });
    }
    return out;
  }
  if (p.rs && p.rs.cable) return cableParts(p, view, mats);
  if (p.rs) {
    const mid = (p.depth[0] + p.depth[1]) / 2, f = TO3[view], out = [];
    const smooth = p.shade !== 'flat';
    p.rs.segs.forEach((g, k) => {
      const tube = (a, b, r, extra = {}) => ({ type: 'tube', from: f(mid, ...a), to: f(mid, ...b), r, caps: g.caps !== false, tag: p.id, ...materialFields(p.material, mats), ...(p.mirror ? { mirror: MIRROR[view] } : {}), ...extra });
      const round = { normals: smooth ? 'smooth' : 'flat', ...(smooth ? { crease: p.crease ?? 50 } : {}) };
      if (g.kind === 'hex') out.push({ ...tube(g.a, g.b, g.r, { sides: 6, normals: 'flat' }), sub: `s${k}` });
      else if (g.kind === 'cone') out.push({ ...tube(g.a, g.b, g.r, { sides: g.sides ?? 16, r_end: Math.max(g.r2, 1e-4), ...round }), sub: `s${k}` });
      else if (g.kind === 'knurl') { // a core with raised rings: reads as a knurled grip at any distance
        const l = Math.hypot(g.b[0] - g.a[0], g.b[1] - g.a[1]), n = Math.max(2, Math.min(24, Math.round(l / Math.max(g.r * 0.45, 0.001))));
        out.push({ ...tube(g.a, g.b, g.r * 0.9, { sides: g.sides ?? 16, ...round }), sub: `s${k}` });
        for (let j = 0; j < n; j++) { const t0 = (j + 0.2) / n, t1 = (j + 0.8) / n, at = (t) => [g.a[0] + (g.b[0] - g.a[0]) * t, g.a[1] + (g.b[1] - g.a[1]) * t]; out.push({ ...tube(at(t0), at(t1), g.r, { sides: g.sides ?? 16, normals: 'flat' }), sub: `s${k}_${j}` }); }
      } else out.push({ ...tube(g.a, g.b, g.r, { sides: g.sides ?? 16, ...round }), sub: `s${k}` });
    });
    return out;
  }
  return null;
}
/** X4: a cable rod: hung by sag / slack through via points, faceted (sides 4-8, flat), clips, end plugs, n wires. */
function cableParts(p, view, mats) {
  const C = p.rs.cable, r = p.rs.segs[0].r, f = TO3[view], mid = (p.depth[0] + p.depth[1]) / 2, at = (q) => f(q.length > 2 ? q[2] : mid, q[0], q[1]);
  const A = p.rs.a, B = p.rs.b, via = C.via;
  const base = { tag: p.id, ...materialFields(p.material, mats), ...(p.mirror ? { mirror: MIRROR[view] } : {}), ...(p.group ? { parent: p.group } : {}) };
  const flat = { sides: Math.max(3, Math.min(32, Math.round(C.sides))), normals: C.sides <= 8 ? 'flat' : 'smooth' };
  const axis = f(1, 0, 0), out = [];
  for (let w = 0; w < C.wires; w++) {
    const o = (w - (C.wires - 1) / 2) * (2 * r + C.gap), sh = (q) => [q[0] + axis[0] * o, q[1] + axis[1] * o, q[2] + axis[2] * o];
    const line = cableLine(sh(at(A)), sh(at(B)), via.map((q) => sh(at(q))), C);
    out.push({ type: 'tube', path: line.map((q) => q.map((x) => +x.toFixed(6))), r, caps: true, ...flat, ...base, sub: `w${w}` });
    C.clips.forEach((c, k) => { const { p: q, d } = alongLine(line, c.at); out.push({ type: 'tube', from: q.map((x, i) => x - (d[i] * c.len) / 2), to: q.map((x, i) => x + (d[i] * c.len) / 2), r: c.r, sides: 6, normals: 'flat', caps: true, ...base, sub: `w${w}_clip${k}` }); });
    if (C.plugs) for (const [e, s] of [[0, 1], [line.length - 1, -1]]) {
      const q = line[e], n = line[e + s], l = Math.hypot(n[0] - q[0], n[1] - q[1], n[2] - q[2]) || 1, d = [0, 1, 2].map((i) => ((n[i] - q[i]) / l) * C.plugs.len);
      out.push({ type: 'tube', from: q, to: q.map((x, i) => x + d[i]), r: C.plugs.r, sides: 8, normals: 'flat', caps: true, ...base, sub: `w${w}_plug${e ? 1 : 0}` });
    }
  }
  return out;
}
/**
 * X4: a cloth path: the outline as a faceted ground sheet in the view's plane, its base at depth[0], its thickness the
 * depth span; fold lines, curl, tone and marks in the path's own [u, v] coordinates (mapped like the outline).
 */
function clothPath(p, view, mats) {
  const M = MAP[view], C = p.cloth, pt = (q) => M.pt(q), sw = view === 'top';
  const mk = (m) => ({ ...m, ...(m.pts ? { pts: m.pts.map(pt) } : {}), ...(m.holes ? { holes: m.holes.map((h) => h.map(pt)) } : {}), ...(m.line ? { line: m.line.map(pt) } : {}), ...(m.at ? { at: pt(m.at) } : {}), ...(m.frame && sw ? { frame: [m.frame[1], m.frame[0], m.frame[3], m.frame[2]] } : {}) });
  const { lines, tone, marks, ...rest } = C;
  return { type: 'cloth', ...rest, plane: M.plane, points: p.pts.map(pt), t: Math.max(1e-4, p.depth[1] - p.depth[0]), at: M.at(p.depth[0]), tag: p.id, ground: true, ...materialFields(p.material, mats), ...(p.group ? { parent: p.group } : {}),
    ...(lines ? { lines: lines.map((L) => ({ ...L, from: pt(L.from), to: pt(L.to) })) } : {}), ...(tone ? { tone: { ...tone, from: pt(tone.from), to: pt(tone.to) } } : {}), ...(marks ? { marks: marks.map(mk) } : {}) };
}
/** HS1 (C): the cutters of a staged recess: each stage pulled in from the one before and sunk deeper (through = a window). */
function stagedCutters(p, view, id, mats) {
  const M = MAP[view], base = p.gap > 0 ? insetLoop(p.pts, p.gap / 2) ?? p.pts : p.pts, t = p.depth[1] - p.depth[0];
  const faces = [p.depth[1]];
  if (Math.abs(p.depth[0] + p.depth[1]) < 1e-6 || p.mirror) faces.push(p.depth[0]);
  const out = [], S = stageLoops(base, p.staged, t);
  for (const [fi, f] of faces.entries()) {
    const s = fi === 0 && !p.mirror ? 1 : f >= 0 ? 1 : -1; // X2: the depth[1] face looks toward +depth whatever its sign
    S.forEach(({ loop, depth }, k) => {
      const through = depth >= t - 1e-9, dd = through ? t + 0.004 : depth;
      out.push({ type: 'plate', plane: M.plane, grow: 'center', t: dd + 0.002, points: loop.map(M.pt), at: M.at(f - s * (dd / 2 - 0.001)), boolean: 'subtract', target: id, tag: `${p.id}_stage${k}`, ...cutTone(p, mats) });
      // X7: tone = the floor in a darker shade of the part's own colour (the stages read at viewing distance)
      if (k === S.length - 1 && !through && (p.staged.material || p.staged.tone)) {
        const fl = insetLoop(loop, 0.0002);
        if (fl) out.push({ type: 'plate', plane: M.plane, grow: 'center', t: 0.0004, points: fl.map(M.pt), at: M.at(f - s * (dd - 0.0002)), tag: `${p.id}_floor`, id: `${id}_stage_floor${s > 0 ? '' : '_b'}`, ...(p.staged.material ? materialFields(p.staged.material, mats) : darkFloor(p, mats, p.staged.tone)), ...(p.group ? { parent: p.group } : {}) });
      }
    });
  }
  return out;
}
/** The plate part of one add / cut path (a revolve part for a revolved path). */
function plateOf(p, view, mats) {
  if (p.revolve) return revolveOf(p, view, mats);
  if (p.sections) return loftPart(p, view, mats); // HS1: cross-sections along the length
  if (p.profile || p.taper || p.fit) { // W3d: a shaped volume (profile across the depth, taper, other views)
    const ptsOf = (q) => (q.gap > 0 ? insetLoop(q.pts, q.gap / 2) ?? q.pts : q.pts), holesOf = (q) => q.holes.map((h) => (q.gap > 0 ? insetLoop(h, -q.gap / 2) ?? h : h));
    const part = shapePart(p, view, ptsOf, holesOf);
    if (p.mirror) part.mirror = view === 'side' ? 'x' : view === 'top' ? 'y' : 'z';
    if (p.op === 'add') Object.assign(part, materialFields(p.material, mats));
    return part;
  }
  if (p.tilt) return tiltedPlate(p, view, mats);
  const M = MAP[view], t = p.depth[1] - p.depth[0], mid = (p.depth[0] + p.depth[1]) / 2;
  const pts = p.gap > 0 ? insetLoop(p.pts, p.gap / 2) ?? p.pts : p.pts;
  const part = { type: 'plate', plane: M.plane, grow: 'center', t, points: pts.map(M.pt), at: M.at(mid), tag: p.id };
  if (p.holes.length) part.holes = p.holes.map((h) => (p.gap > 0 ? insetLoop(h, -p.gap / 2) ?? h : h).map(M.pt));
  const maxW = halfWidth(pts) * 0.8;
  if (p.round > 0) { // W3c: a true rounded rim (quarter-circle profile), radius round x half the depth
    const r = Math.max(p.bevel, (p.round * t) / 2);
    part.chamfer = { w: Math.min(r, maxW, t * 4), h: Math.min(r, t / 2 - 1e-6) };
    part.rim_segments = Math.max(2, Math.min(6, Math.ceil(p.round * 5)));
  } else if (p.bevel > 0) part.chamfer = { w: Math.min(p.bevel, maxW, t * 4), h: Math.min(p.bevel, t / 2 - 1e-6) };
  if (p.edgeSeg > 1 && !(p.round > 0) && part.chamfer) part.rim_segments = p.edgeSeg; // HS1 (E): a rounded edge
  if (p.steps) part.layers = p.steps.map((s) => ({ inset: s.inset, rise: s.rise ?? t * 0.12, ...(s.material ? { color: materialFields(s.material, mats).color } : {}) }));
  const smooth = p.shade === 'smooth' || (p.shade === 'auto' && p.round >= 0.35);
  if (smooth) Object.assign(part, { hard: false, normals: 'smooth', crease: p.crease ?? (p.round >= 0.35 ? 60 : 40) });
  else if (p.shade === 'flat') Object.assign(part, { normals: 'flat' });
  if (p.mirror) part.mirror = view === 'side' ? 'x' : view === 'top' ? 'y' : 'z';
  if (p.op === 'add') Object.assign(part, materialFields(p.material, mats));
  return part;
}
/**
 * Parts of one view: add paths become chamfered plates (tagged with the path id), cut paths subtract from
 * each earlier add path they overlap, groups become named nodes (first part named, the rest parented),
 * line paths are left to linework. -> {parts, counts}.
 */
export function layerParts(N, view, mats = N.materials, named = new Set()) {
  const P = N.views[view];
  if (!P) throw new Error(`the blueprint has no "${view}" view (views: ${Object.keys(N.views).join(', ')})`);
  const parts = [], counts = { add: 0, cut: 0, cutters: 0, line: 0 }; // named: groups already a node (shared across views)
  const groupFields = (g) => {
    if (!g) return {};
    if (named.has(g)) return { parent: g };
    named.add(g);
    const G = N.groups?.[g] ?? {};
    return { name: g, ...(Array.isArray(G.pivot) ? { pivot: G.pivot } : {}), ...(G.parent ? { parent: G.parent } : {}) };
  };
  const addId = new Map(), madeIds = new Map();
  for (const p of P) {
    if (p.op === 'groove') { // T2 (H8): a groove cuts a channel into the faces of the earlier add paths under it
      counts.groove = (counts.groove ?? 0) + 1;
      const cs = grooveCutters(p, view, P.filter((q) => q.op === 'add' && (q.layer < p.layer || (q.layer === p.layer && q.k < p.k))), addId, mats);
      parts.push(...cs); counts.cutters += cs.length;
      continue;
    }
    if (p.op === 'line' || p.op === 'decal') { counts[p.op] = (counts[p.op] ?? 0) + 1; continue; }
    if (p.shaper) { counts.trims = (counts.trims ?? 0) + 1; continue; } // W3d: built into the part it trims (intersect)
    if (p.op === 'add') {
      counts.add++;
      const id = `${view === 'side' ? '' : `${view}_`}${p.id}`;
      addId.set(p, id);
      const hs = hsParts(p, view, mats, P); // HS1: wraps, frames, rods and stacks build several parts
      const eh = p.edge_highlight ? { edge_highlight: p.edge_highlight } : {}; // X6: bevel faces in a brighter tone
      if (hs) hs.forEach(({ sub, ...q }, k) => parts.push({ ...q, ...eh, id: k ? `${id}_${sub ?? k}` : id, ...(k ? (p.group ? { parent: p.group } : {}) : groupFields(p.group)) }));
      else parts.push({ ...plateOf(p, view, mats), ...eh, id, ...groupFields(p.group) });
      madeIds.set(p.id, hs ? hs.map(({ sub }, k) => (k ? `${id}_${sub ?? k}` : id)) : [id]);
      if (p.staged && !p.revolve) { const cs = stagedCutters(p, view, id, mats); parts.push(...cs); counts.cutters += cs.length; }
      if (p.pocket && !p.revolve) { // W3c: a recess inset from the rim, cut into the outer face(s), optional floor material
        const inner = insetLoop(p.gap > 0 ? insetLoop(p.pts, p.gap / 2) ?? p.pts : p.pts, p.pocket.inset);
        if (inner) {
          const M = MAP[view], faces = [p.depth[1]];
          if (Math.abs(p.depth[0] + p.depth[1]) < 1e-6 || p.mirror) faces.push(p.depth[0]);
          for (const f of faces) {
            const s = f >= 0 ? 1 : -1, dd = Math.min(p.pocket.depth, (p.depth[1] - p.depth[0]) * 0.9);
            parts.push({ type: 'plate', plane: M.plane, grow: 'center', t: dd + 0.002, points: inner.map(M.pt), at: M.at(f - s * (dd / 2 - 0.001)), boolean: 'subtract', target: id, tag: `${p.id}_pocket`, ...cutTone(p, mats) });
            counts.cutters++;
            if (p.pocket.material) {
              const fl = insetLoop(inner, 0.0002);
              if (fl) parts.push({ type: 'plate', plane: M.plane, grow: 'center', t: 0.0004, points: fl.map(M.pt), at: M.at(f - s * (dd - 0.0002)), tag: `${p.id}_floor`, id: `${id}_floor${s > 0 ? '' : '_b'}`, ...materialFields(p.pocket.material, mats), ...(p.group ? { parent: p.group } : {}) });
            }
          }
        }
      }
      continue;
    }
    counts.cut++;
    const targets = P.filter((q) => q.op === 'add' && (q.layer < p.layer || (q.layer === p.layer && q.k < p.k)) && overlaps(q, p));
    for (const q of targets) { parts.push({ ...plateOf(p, view, mats), boolean: 'subtract', target: addId.get(q), ...cutTone(q, mats) }); counts.cutters++; }
  }
  // Y1: bodies: the listed add paths (cut first by their own cuts) become one closed solid; its chamfer runs across the joins
  for (const B of N.bodies ?? []) {
    const mem = P.filter((p) => p.op === 'add' && B.of.includes(p.id) && madeIds.has(p.id) && !p.cloth && !(p.rs && p.rs.cable));
    if (!mem.length) continue;
    const ch = B.chamfer ?? Math.max(0, ...mem.map((p) => p.bevel || 0)), eh = B.edge_highlight ?? mem[0].edge_highlight;
    parts.push({ type: 'body', id: `${view === 'side' ? '' : `${view}_`}${B.id}`, of: mem.flatMap((p) => madeIds.get(p.id)), ...(ch > 0 ? { chamfer: ch } : {}), ...(B.fillet > 0 ? { fillet: B.fillet } : {}), ...(B.angle !== undefined ? { angle: B.angle } : {}), ...(B.materials === 'keep' || (B.materials === undefined && !B.material && new Set(mem.map((p) => p.material)).size > 1) ? { materials: 'keep' } : {}), ...(B.material ? materialFields(B.material, mats) : {}), ...(eh ? { edge_highlight: eh } : {}), ...(B.wear && typeof B.wear === 'object' ? { wear: B.wear } : {}), ...(B.features !== undefined ? { features: B.features } : {}), ...(B.min_facet !== undefined ? { min_facet: B.min_facet } : {}), ...(B.mirror !== undefined ? { mirror: B.mirror } : {}), tag: B.id, ...(mem[0].group ? { parent: mem[0].group } : {}) });
    counts.bodies = (counts.bodies ?? 0) + 1;
  }
  return { parts, counts };
}

/**
 * T2 (H8): the cutters of a groove on slab parts: the line stroked w wide (open:true = a polyline; else a closed ring),
 * a plate 2 x sink thick centred on every face of each earlier add path it overlaps whose depth lies in the groove's
 * depth (none: the outer face); profile "v" (default) narrows the floor by a chamfer, "u" keeps straight walls.
 */
function grooveCutters(p, view, below, addId, mats) {
  const w = Number(p.w ?? 0.004), sink = Number(p.sink ?? w * 0.6), M = MAP[view];
  let pts, holes = [];
  if (p.open) pts = strokeLine(p.pts, w);
  else { pts = insetLoop(p.pts, -w / 2); const h = insetLoop(p.pts, w / 2); if (h) holes = [h]; }
  if (!pts) return [];
  const out = [];
  for (const q of below) {
    if (q.revolve || !addId.has(q)) continue;
    const B = bbox(pts), Q = bbox(q.pts);
    if (!(B[0] < Q[2] && Q[0] < B[2] && B[1] < Q[3] && Q[1] < B[3])) continue;
    const eps = 1e-6;
    let faces = [q.depth[0], q.depth[1]].filter((f) => f >= p.depth[0] - eps && f <= p.depth[1] + eps);
    if (!faces.length) faces = [q.depth[1]];
    for (const f of faces) {
      const part = { type: 'plate', plane: M.plane, grow: 'center', t: 2 * sink, points: pts.map(M.pt), at: M.at(f), boolean: 'subtract', target: addId.get(q), tag: p.id, ...cutTone(q, mats) };
      if (holes.length) part.holes = holes.map((h) => h.map(M.pt));
      if (p.profile !== 'u') part.chamfer = { w: Math.min(w * 0.45, sink * 2), h: sink * 0.95 };
      out.push(part);
    }
  }
  return out;
}

/**
 * W3d decal atlas: single bp_decal parts -> one texture per kind (plain / glowing) packed in shelves (2 px gutter),
 * one part per moving group, each quad pointing at its cell. Cells shrink together when the atlas would pass 4096 px.
 */
export function decalAtlas(decals) {
  const out = [];
  for (const glow of [false, true]) {
    const D = decals.filter((d) => !!d.glow === glow);
    if (!D.length) continue;
    const pack = (k) => {
      const cells = D.map((d, i) => ({ i, w: Math.max(4, Math.round(d.px[0] * k)), h: Math.max(4, Math.round(d.px[1] * k)) }));
      const area = cells.reduce((s, c) => s + (c.w + 2) * (c.h + 2), 0);
      const AW = Math.min(4096, Math.max(64, 2 ** Math.ceil(Math.log2(Math.max(Math.sqrt(area * 1.15), ...cells.map((c) => c.w + 2))))));
      let x = 0, y = 0, row = 0;
      for (const c of cells.slice().sort((a, b) => b.h - a.h || a.i - b.i)) {
        if (x + c.w + 2 > AW) { x = 0; y += row; row = 0; }
        c.x = x + 1; c.y = y + 1; x += c.w + 2; row = Math.max(row, c.h + 2);
      }
      return { cells, AW, AH: 2 ** Math.ceil(Math.log2(Math.max(4, y + row))) }; // power of two (WebGL1 REPEAT, mipmaps)
    };
    let k = 1, P = pack(1);
    while ((P.AH > 4096 || P.cells.some((c) => c.w + 2 > P.AW)) && k > 0.05) { k *= 0.8; P = pack(k); }
    const { cells, AW, AH } = P, shapes = [], text = [];
    const toA = (c) => ([u, v]) => [(c.x + u * c.w) / AW, 1 - (c.y + (1 - v) * c.h) / AH];
    const quads = new Map();
    for (const c of cells) {
      const d = D[c.i], f = toA(c);
      for (const s of d.shapes ?? []) shapes.push({ ...s, ...(s.multi ? { multi: s.multi.map((L) => L.map(f)) } : { pts: s.pts.map(f) }), ...(s.holes ? { holes: s.holes.map((h) => h.map(f)) } : {}), ...(s.pattern ? { stripe: ((s.stripe ?? 0.25) * Math.min(c.w, c.h)) / Math.min(AW, AH) } : {}) });
      for (const t of d.text ?? []) { const a = f([t.box[0], t.box[1]]), b = f([t.box[2], t.box[3]]); text.push({ ...t, box: [a[0], a[1], b[0], b[1]] }); }
      const g = d.parent ?? '';
      if (!quads.has(g)) quads.set(g, []);
      quads.get(g).push({ plane: d.plane, size: d.size, at: d.at, flip: d.flip, uv: [c.x / AW, 1 - (c.y + c.h) / AH, (c.x + c.w) / AW, 1 - c.y / AH], ...(d.relief ? { relief: d.relief } : {}), tag: d.tag });
    }
    for (const [g, Q] of quads) out.push({ type: 'bp_decal', atlas: { px: [AW, AH], shapes, text, ...(glow ? { glow: true } : {}) }, quads: Q.map(({ tag, ...q }) => q), tag: `decal_atlas${glow ? '_glow' : ''}`, ...(g ? { parent: g } : {}) });
  }
  return out;
}
/** Stroke an open polyline into a closed outline of width w (square ends). */
export function strokeLine(P, w) {
  const L = [], R = [];
  for (let i = 0; i < P.length; i++) {
    const a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
    const n = [(-dy / l) * (w / 2), (dx / l) * (w / 2)];
    L.push([P[i][0] + n[0], P[i][1] + n[1]]); R.push([P[i][0] - n[0], P[i][1] - n[1]]);
  }
  return [...L, ...R.reverse()];
}
/**
 * Linework parts of one view: every line path (and with rims, a seam ring inside every add path's rim) as a
 * thin plate lying on the outer face of the topmost add path under its centre (both faces when that path
 * is centred), raised by lift, or cut into it (sink). -> {parts, count, skipped:[ids]}.
 */
export function lineParts(N, view, o = {}) {
  const P = N.views[view];
  if (!P) throw new Error(`the blueprint has no "${view}" view`);
  const mats = o.materials ?? N.materials;
  const lift = o.lift ?? 0.0003, th = o.t ?? 0.0004, sink = o.sink ?? 0.0006;
  const M = MAP[view], adds = P.filter((p) => p.op === 'add');
  const parts = [], skipped = [], wrapped = [];
  const hostOf = (pt) => { let h = null; for (const q of adds) if (inside(pt, q.pts) && !q.holes.some((hh) => inside(pt, hh))) if (!h || q.layer > h.layer || (q.layer === h.layer && q.depth[1] >= h.depth[1])) h = q; return h; };
  // RL1: contrast 0..1 = panel lines in the host's own paint, darkened by contrast x 0.6 (0.15 = a faint seam on light
  // paint); a sunk line also gets a floor in that tone at the bottom of its groove. Not given = the line's own material.
  const contrast = o.contrast === undefined || o.contrast === null ? null : Number(o.contrast);
  if (contrast !== null && !(contrast >= 0 && contrast <= 1)) throw new Error(`linework contrast must be 0..1 (0.15 = faint seams on light paint), got ${JSON.stringify(o.contrast)}`);
  const seamOf = (host) => { const f = materialFields(host.material, mats), k = 1 - 0.6 * contrast, c = f.color.match(/^#([0-9a-f]{6})$/i) ? f.color : '#9aa0a8'; return { ...f, color: `#${[1, 3, 5].map((i) => Math.round(parseInt(c.slice(i, i + 2), 16) * k).toString(16).padStart(2, '0')).join('')}` }; };
  const emit = (id, loop, material, host, useSink, holes) => {
    // X2: the depth[1] face looks toward +depth whatever its sign; a host wholly below 0 (a mat, a plate on the far
    // side) also takes the line on its depth[0] face, so it shows from either side
    const faces = [host.depth[1]], low = host.depth[1] < 0 && !host.mirror;
    if (Math.abs(host.depth[0] + host.depth[1]) < 1e-6 || host.mirror || low) faces.push(host.depth[0]);
    for (const [fi, f] of faces.entries()) {
      const s = fi === 0 && !host.mirror ? 1 : f >= 0 ? 1 : -1;
      if (useSink) {
        parts.push({ type: 'plate', plane: M.plane, grow: 'center', t: sink * 2, points: loop.map(M.pt), at: M.at(f), boolean: 'subtract', target: host.gid, tag: id, ...(holes ? { holes: holes.map((h) => h.map(M.pt)) } : {}) });
        if (contrast !== null) parts.push({ type: 'plate', plane: M.plane, grow: 'center', t: th, points: loop.map(M.pt), at: M.at(f - s * (sink - th / 2)), tag: id, ...(holes ? { holes: holes.map((h) => h.map(M.pt)) } : {}), ...seamOf(host), ...(host.group ? { parent: host.group } : {}) });
      } else parts.push({ type: 'plate', plane: M.plane, grow: 'center', t: th, points: loop.map(M.pt), at: M.at(f + s * (lift + th / 2)), tag: id, ...(holes ? { holes: holes.map((h) => h.map(M.pt)) } : {}), ...(contrast !== null ? seamOf(host) : materialFields(material, mats)), ...(host.group ? { parent: host.group } : {}) });
    }
  };
  for (const p of adds) p.gid = `${view === 'side' ? '' : `${view}_`}${p.id}`;
  let count = 0;
  for (const p of P.filter((q) => q.op === 'line')) {
    const c = p.pts.reduce((s, q) => [s[0] + q[0] / p.pts.length, s[1] + q[1] / p.pts.length], [0, 0]);
    const host = hostOf(inside(c, p.pts) ? c : p.pts[0]);
    if (!host) { skipped.push(p.id); continue; }
    // X1: a raised line on a round or shaped host would stand off its curved face as a flat strip: it goes on as a decal that bends with the face
    if ((host.revolve || host.profile || host.taper) && !(o.sink_all || p.depth[1] < 0)) { wrapped.push({ ...p, op: 'decal', deco: { ...(p.deco ?? {}), fill: true, host: host.id } }); continue; }
    emit(p.id, p.pts, p.material, host, !!(o.sink_all || p.depth[1] < 0), p.holes.length ? p.holes : null);
    count++;
  }
  // W3c: decal paths -> crisp textured quads on the host face(s) (lettering, hazard stripes, markings)
  const PLANE = { side: 'zy', top: 'xz', front: 'xy' }[view], READ = view === 'side' ? -1 : 1; // the face the sheet is seen from
  const res = o.res ?? 6000, dlift = o.decal_lift ?? 0.00015, decals = [];
  for (const p of [...P.filter((q) => q.op === 'decal'), ...wrapped]) {
    const [u0, v0, u1, v1] = bbox(p.pts), w = u1 - u0, h = v1 - v0, c = [(u0 + u1) / 2, (v0 + v1) / 2];
    const host = p.deco.host ? adds.find((q) => q.id === p.deco.host) : hostOf(inside(c, p.pts) ? c : p.pts[0]);
    if (!host) { skipped.push(p.id); continue; }
    const unit = (L) => L.map(([u, v]) => [(u - u0) / (w || 1), (v - v0) / (h || 1)]);
    const fill = materialFields(p.material, mats);
    const stepped = p.deco.style === 'stepped';
    // X4: style stepped = the outline filled as cell runs on a cell grid (pixel-stepped edges); hazard stripes stay smooth
    const shapes = p.deco.fill ? [stepped && !p.deco.pattern ? { multi: stepLoops([p.pts, ...p.holes], p.deco.cell).map(unit), color: fill.color } : { pts: unit(p.pts), ...(p.holes.length ? { holes: p.holes.map(unit) } : {}), color: fill.color, ...(p.deco.pattern ? { pattern: p.deco.pattern, color2: p.deco.color2 ?? '#16181c' } : {}) }] : [];
    let W = Math.max(8, Math.round(w * res)), H = Math.max(8, Math.round(h * res));
    const k = Math.min(1, 1024 / Math.max(W, H)); W = Math.max(8, Math.round(W * k)); H = Math.max(8, Math.round(H * k));
    const both = Math.abs(host.depth[0] + host.depth[1]) < 1e-6 || host.mirror;
    if (p.deco.wrap) { // Z1 (L11): on the built faces of the host (and across), over chamfers, round the silhouette
      const sides = both ? [1, -1] : [host.revolve || host.profile || host.taper ? Math.sign(host.depth[0] + host.depth[1]) || 1 : 1], mid = (host.depth[0] + host.depth[1]) / 2;
      const wf = sides.map((sg) => ({ s: sg, f: (host.revolve || host.profile || host.taper ? (host.mirror && sg < 0 ? ((y) => (y === null ? null : -y))(faceDepthAt(host, c, 1)) : faceDepthAt(host, c, sg)) : null) ?? (sg > 0 ? host.depth[1] : host.depth[0]) ?? mid }));
      const mk = [...(p.deco.marks ?? [])];
      if (stepped && p.deco.text) { const n = p.deco.text.length, rot = ((p.deco.text_rot % 360) + 360) % 360, vert = rot === 90 || rot === 270, along = vert ? h : w, across = vert ? w : h; mk.push({ text: p.deco.text, at: c, h: Math.min(across * 0.8, VFONTS.includes(p.deco.font) ? (along * 0.92) / Math.max(0.3, vfontWidth(p.deco.text, {})) : ((along * 0.92) / Math.max(1, n * 6 - 1)) * 7), rot, font: VFONTS.includes(p.deco.font) ? p.deco.font : p.deco.font === 'stencil' ? 'stencil' : 'block', color: p.deco.text_color }); }
      parts.push(...pathWrapDecals(p, host, view, { box: [u0, v0, u1, v1], px: [W, H], shapes, faces: wf, glow: !!fill.material?.emissive, parent: host.group,
        marks: mk.length ? marksToShapes(mk, [u0, v0, u1, v1], { style: p.deco.style, cell: p.deco.cell, flip: false }, `path "${p.id}" marks`).shapes : [],
        text: p.deco.text && !stepped ? [{ s: p.deco.text, box: [0.04, 0.08, 0.96, 0.92], color: p.deco.text_color, align: p.deco.align, rot: p.deco.text_rot, ...(p.deco.font ? { font: p.deco.font } : {}) }] : [] }));
      count++;
      continue;
    }
    let faces;
    if (!(host.revolve || host.profile || host.taper)) {
      const top = host.depth[1] + (host.steps ? host.steps.reduce((s, q) => s + (q.rise ?? (host.depth[1] - host.depth[0]) * 0.12), 0) : 0);
      // X2: the top face looks toward +depth whatever its sign (it used to take the sign of its depth, so a decal on a
      // host wholly below 0, a mat under the object, was built inside it); such a host also takes the decal on its
      // depth[0] face, so it shows from either side
      faces = [{ f: top, ...(host.mirror ? {} : { s: 1 }) }];
      if (both) faces.push({ f: -top + (host.mirror ? 0 : host.depth[0] + host.depth[1]) });
      else if (top < 0) faces.push({ f: host.depth[0], s: -1 });
    } else { // W3d: a round or shaped host: the decal is a grid projected onto its face along the view axis
      faces = [];
      for (const sg of both ? [1, -1] : [Math.sign(host.depth[0] + host.depth[1]) || 1]) {
        const at = (q) => { if (host.mirror && sg < 0) { const y = faceDepthAt(host, q, 1); return y === null ? null : -y; } return faceDepthAt(host, q, sg); };
        const fc = at(c);
        if (fc === null) continue;
        const nu = Math.max(1, Math.min(24, Math.ceil(w / 0.004))), nv = Math.max(1, Math.min(24, Math.ceil(h / 0.004))), hs = [];
        const mid = (host.depth[0] + host.depth[1]) / 2, A = (i, j) => at([u0 + (w * i) / nu, v0 + (h * j) / nv]), D = (i, j) => A(i, j) ?? mid; // off the face: its silhouette
        for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) hs.push(Math.round((D(i, j) - fc) * 1e6) / 1e6);
        // a chord between grid points dips under a convex face: lift the grid by the deepest dip
        let sag = 0;
        for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) if ([[i, j], [i + 1, j], [i, j + 1], [i + 1, j + 1]].every(([x, y]) => A(x, y) !== null)) sag = Math.max(sag, sg * (D(i + 0.5, j + 0.5) - (D(i, j) + D(i + 1, j) + D(i, j + 1) + D(i + 1, j + 1)) / 4));
        faces.push({ f: fc + sg * Math.min(sag, 0.0008), s: sg, relief: hs.some((x) => Math.abs(x) > 1e-6) ? { n: [nu, nv], h: hs } : null });
      }
      if (!faces.length) { skipped.push(p.id); continue; }
    }
    for (const F of faces) {
      const f = F.f, s = F.s ?? (f >= 0 ? 1 : -1);
      // X4: marks (path coordinates, metres) and, when stepped, the text as block letters on the same cell grid
      const mk = [...(p.deco.marks ?? [])];
      if (stepped && p.deco.text) { const n = p.deco.text.length, rot = ((p.deco.text_rot % 360) + 360) % 360, vert = rot === 90 || rot === 270, along = vert ? h : w, across = vert ? w : h; mk.push({ text: p.deco.text, at: c, h: Math.min(across * 0.8, VFONTS.includes(p.deco.font) ? (along * 0.92) / Math.max(0.3, vfontWidth(p.deco.text, {})) : ((along * 0.92) / Math.max(1, n * 6 - 1)) * 7), rot, font: VFONTS.includes(p.deco.font) ? p.deco.font : p.deco.font === 'stencil' ? 'stencil' : 'block', color: p.deco.text_color }); }
      const ms = mk.length ? marksToShapes(mk, [u0, v0, u1, v1], { style: p.deco.style, cell: p.deco.cell, flip: s !== READ ? 'u' : false }, `path "${p.id}" marks`).shapes : [];
      const text = p.deco.text && !stepped ? [{ s: p.deco.text, box: [0.04, 0.08, 0.96, 0.92], color: p.deco.text_color, align: p.deco.align, rot: p.deco.text_rot, flip: s !== READ, ...(p.deco.font ? { font: p.deco.font } : {}) }] : [];
      const ctr = M.pt(c), at = M.at(f + s * dlift);
      const pos = view === 'side' ? [at[0], ctr[1], ctr[0]] : view === 'top' ? [ctr[0], at[1], ctr[1]] : [ctr[0], ctr[1], at[2]];
      const dp = { type: 'bp_decal', plane: PLANE, size: [w, h], px: [W, H], flip: s < 0, shapes: [...shapes, ...ms], text, ...(fill.material?.emissive ? { glow: true } : {}), at: pos, tag: p.id, ...(host.group ? { parent: host.group } : {}), ...(F.relief ? { relief: F.relief } : {}) };
      (o.atlas ? decals : parts).push(dp);
    }
    count++;
  }
  if (decals.length) parts.push(...decalAtlas(decals)); // W3d: every decal of the view in one shared texture
  if (o.rims) {
    const w = typeof o.rims === 'number' ? o.rims : 0.0008;
    for (const p of adds) {
      if (p.pts.length < 3 || (p.depth[1] - p.depth[0]) < 0.004 || p.round >= 0.35) continue; // a rounded section has no flat face for a seam
      const inner = insetLoop(p.pts, (p.bevel || 0) + w * 0.5), inner2 = insetLoop(p.pts, (p.bevel || 0) + w * 1.5);
      if (!inner || !inner2) continue;
      emit(`${p.id}_rim`, inner, o.rim_material ?? 'core', { ...p, gid: p.gid }, false, [inner2]);
      count++;
    }
  }
  return { parts, count, skipped, ...(wrapped.length ? { wrapped: wrapped.map((p) => p.id) } : {}) };
}
function insetLoop(P, d) {
  const N = P.length, s = area2(P) > 0 ? 1 : -1, out = [];
  for (let i = 0; i < N; i++) {
    const a = P[(i + N - 1) % N], b = P[i], c = P[(i + 1) % N];
    const e0 = [b[0] - a[0], b[1] - a[1]], e1 = [c[0] - b[0], c[1] - b[1]], l0 = Math.hypot(...e0) || 1, l1 = Math.hypot(...e1) || 1;
    const n0 = [(-e0[1] / l0) * s, (e0[0] / l0) * s], n1 = [(-e1[1] / l1) * s, (e1[0] / l1) * s];
    const k = 1 + n0[0] * n1[0] + n0[1] * n1[1];
    let mx = k > 1e-6 ? (n0[0] + n1[0]) / k : n0[0], my = k > 1e-6 ? (n0[1] + n1[1]) / k : n0[1];
    const ml = Math.hypot(mx, my); if (ml > 3) { mx *= 3 / ml; my *= 3 / ml; }
    out.push([b[0] + mx * d, b[1] + my * d]);
  }
  return Math.abs(area2(out)) > Math.abs(area2(P)) * 0.05 && Math.sign(area2(out)) === Math.sign(area2(P)) ? out : null;
}

// ---------- sheet raster ----------
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
function fillPoly(img, loops, col, tf) {
  const { width: W, height: H, data } = img;
  const L = loops.map((P) => P.map(tf));
  let y0 = Infinity, y1 = -Infinity;
  for (const P of L) for (const p of P) { y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
  for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(H - 1, Math.ceil(y1)); y++) {
    const yc = y + 0.5, xs = [];
    for (const P of L) for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; if ((a[1] > yc) !== (b[1] > yc)) xs.push(a[0] + ((yc - a[1]) * (b[0] - a[0])) / (b[1] - a[1])); }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) for (let x = Math.max(0, Math.round(xs[k])); x < Math.min(W, Math.round(xs[k + 1])); x++) { const o = (y * W + x) * 4; data[o] = col[0]; data[o + 1] = col[1]; data[o + 2] = col[2]; data[o + 3] = 255; }
  }
}
function strokePoly(img, P, col, tf) {
  const { width: W, height: H, data } = img;
  const Q = P.map(tf);
  for (let i = 0; i < Q.length; i++) {
    const a = Q[i], b = Q[(i + 1) % Q.length], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1])));
    for (let k = 0; k <= n; k++) { const x = Math.round(a[0] + ((b[0] - a[0]) * k) / n), y = Math.round(a[1] + ((b[1] - a[1]) * k) / n); if (x >= 0 && y >= 0 && x < W && y < H) { const o = (y * W + x) * 4; data[o] = col[0]; data[o + 1] = col[1]; data[o + 2] = col[2]; data[o + 3] = 255; } }
  }
}
/** Raster of one view: paths filled by material in build order, cuts in the backdrop, outlines dark. */
export function sheetImage(N, view, { width = 1024, pad = 16, bg = '#3a3f47', outline = true, mats = N.materials, fit = [] } = {}) {
  const P = N.views[view];
  if (!P) throw new Error(`the blueprint has no "${view}" view`);
  const all = [...P.flatMap((p) => p.pts), ...fit]; // fit: extra points the raster must hold (O1 joint markers)
  const [u0, v0, u1, v1] = bbox(all);
  const k = (width - 2 * pad) / Math.max(u1 - u0, 1e-9), height = Math.max(32, Math.round((v1 - v0) * k + 2 * pad));
  const img = { width, height, data: new Uint8ClampedArray(width * height * 4) };
  const B = hex(bg);
  for (let i = 0; i < width * height; i++) img.data.set([...B, 255], i * 4);
  const tf = ([u, v]) => [pad + (u - u0) * k, height - pad - (v - v0) * k];
  const colOf = (p) => { const f = materialFields(p.material, mats); return hex(f.color); };
  const dark = [18, 20, 24];
  for (const p of P) {
    if (p.op === 'cut') { fillPoly(img, [p.pts, ...p.holes], B.map((c) => Math.round(c * 0.75)), tf); if (outline) strokePoly(img, p.pts, dark, tf); continue; }
    fillPoly(img, [p.pts, ...p.holes], colOf(p), tf);
    if (outline && p.op === 'add') { strokePoly(img, p.pts, dark, tf); for (const h of p.holes) strokePoly(img, h, dark, tf); }
  }
  return { ...img, scale_px_per_m: k, origin: [u0, v0] };
}

// ---------- trace (from_image) ----------
/** Douglas-Peucker on a closed loop. */
function simplify(P, eps) {
  if (P.length < 4) return P;
  const rdp = (pts) => {
    if (pts.length < 3) return pts;
    const a = pts[0], b = pts[pts.length - 1];
    let best = -1, bi = 0;
    for (let i = 1; i < pts.length - 1; i++) {
      const p = pts[i], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy);
      const d = l < 1e-12 ? Math.hypot(p[0] - a[0], p[1] - a[1]) : Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / l;
      if (d > best) { best = d; bi = i; }
    }
    if (best <= eps) return [a, b];
    const l = rdp(pts.slice(0, bi + 1)), r = rdp(pts.slice(bi));
    return [...l.slice(0, -1), ...r];
  };
  // split at the point farthest from the first so the loop closes cleanly
  let far = 0, fd = -1;
  for (let i = 0; i < P.length; i++) { const d = Math.hypot(P[i][0] - P[0][0], P[i][1] - P[0][1]); if (d > fd) { fd = d; far = i; } }
  const A = rdp(P.slice(0, far + 1)), Bq = rdp([...P.slice(far), P[0]]);
  return [...A.slice(0, -1), ...Bq.slice(0, -1)];
}
/** Boundary loops of a binary mask (cell-edge tracing): -> loops in pixel corner coordinates. */
function maskLoops(mask, W, H) {
  const on = (x, y) => x >= 0 && y >= 0 && x < W && y < H && mask[y * W + x];
  const edges = new Map(); // start "x,y" -> list of end points (directed edges, solid on the left)
  const addE = (x0, y0, x1, y1) => { const k = `${x0},${y0}`; if (!edges.has(k)) edges.set(k, []); edges.get(k).push([x1, y1]); };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!on(x, y)) continue;
    if (!on(x, y - 1)) addE(x + 1, y, x, y);
    if (!on(x, y + 1)) addE(x, y + 1, x + 1, y + 1);
    if (!on(x - 1, y)) addE(x, y, x, y + 1);
    if (!on(x + 1, y)) addE(x + 1, y + 1, x + 1, y);
  }
  const loops = [];
  for (const [k0] of edges) {
    while (edges.get(k0)?.length) {
      const loop = [];
      let k = k0;
      for (let guard = 0; guard < W * H * 4; guard++) {
        const list = edges.get(k);
        if (!list || !list.length) break;
        const [x, y] = list.pop();
        loop.push(k.split(',').map(Number));
        k = `${x},${y}`;
        if (k === k0) break;
      }
      if (loop.length >= 4) loops.push(loop);
    }
  }
  return loops;
}
/**
 * Trace an image's silhouette into paths: pixels differing from the backdrop (alpha, or colour distance from
 * the corner colour) are solid; -> the outer outlines (op add) with their holes, scaled so the image width
 * is width_m metres, v up. Strong inner edges are not traced (draw those as line paths).
 */
export function traceImage(img, { width_m = 1, size_m, center, flip, holes: keepHoles = true, tolerance = 40, simplify_px = 1.5, min_area_px = 30, prefix = 'traced', depth = 0.04, ...photo } = {}) {
  // flip true = mirror the image left-right before tracing (W3c); "u" | "v" | "uv" mirrors the traced paths (V3c)
  const raw = traceImageRaw(img, { width_m, tolerance, simplify_px, min_area_px, prefix, depth, ...photo, flip: flip === true });
  const paths = raw.map((p) => (keepHoles === false && p.holes ? (({ holes: _h, ...q }) => q)(p) : p));
  paths.report = raw.report;
  const extras = { ...(raw.inner ? { inner: raw.inner } : {}), ...(raw.masses !== undefined ? { masses: raw.masses } : {}) };
  // size_m: the traced object's extent along u (a known length: "21.5 m long"), so the image's own margins do not matter;
  // center: the object's bounding box centred on 0 (default with size_m); flip "u" | "v" | "uv" mirrors (a nose drawn to the left)
  const report = paths.report;
  if (!paths.length) return Object.assign(paths, report ? { report } : {}, extras);
  const all = paths.filter((p) => p.op !== 'line').flatMap((p) => [p.pts, ...(p.holes || [])]).flat();
  const b = [Math.min(...all.map((q) => q[0])), Math.min(...all.map((q) => q[1])), Math.max(...all.map((q) => q[0])), Math.max(...all.map((q) => q[1]))];
  if (size_m !== undefined && !(Number(size_m) > 0)) throw new Error('from_image size_m must be > 0 (the object\'s length along the image width, metres)');
  const s = size_m !== undefined ? Number(size_m) / Math.max(1e-9, b[2] - b[0]) : 1;
  const c = center ?? size_m !== undefined ? [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] : [0, 0];
  const f = typeof flip === 'string' ? flip : '', fu = f.includes('u') ? -1 : 1, fv = f.includes('v') ? -1 : 1;
  const r5 = (x) => Math.round(x * 1e5) / 1e5;
  const map = (L) => { const M = L.map(([u, v]) => [r5((u - c[0]) * s * fu), r5((v - c[1]) * s * fv)]); return fu * fv < 0 ? M.reverse() : M; };
  const out = paths.map((p) => ({ ...p, pts: map(p.pts), ...(p.holes ? { holes: p.holes.map(map) } : {}) }));
  if (report) out.report = report;
  if (extras.inner) out.inner = extras.inner.map((p) => ({ ...p, pts: map(p.pts) }));
  if (extras.masses !== undefined) out.masses = extras.masses;
  return out;
}
function traceImageRaw(img0, { width_m, tolerance, simplify_px, min_area_px, prefix, depth, backdrop, select, threshold = 100, keep, crop, flip = false, bands, fill_holes_px = 0, box, seed, edge, inner, split }) {
  // W3c (photo references): crop:[x0,y0,x1,y1] px, flip (mirror left-right), backdrop:"#rrggbb" (else the corner
  // colour), select:"dark"|"light" + threshold (luma 0..255: solid = darker / lighter, for textured backdrops),
  // keep:n (the n largest outlines only), fill_holes_px (holes smaller than this area are filled),
  // bands:[luma, ..] (regions inside the silhouette darker than each luma, traced as op "line" layout paths).
  const img = cropFlip(img0, crop, flip);
  const { width: W, height: H, data } = img;
  const c0 = backdrop ? [...hex(backdrop), 255] : [data[0], data[1], data[2], data[3]];
  const useAlpha = !backdrop && !select && c0[3] < 128;
  const luma = (o) => 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
  // W3d: box / seed (original image px) = find the object against a fitted backdrop field (vignettes, gradients), with a report
  const toImg = ([x, y]) => { const cx = crop ? Math.max(0, Math.round(crop[0])) : 0, cy = crop ? Math.max(0, Math.round(crop[1])) : 0; const X = x - cx; return [flip ? W - 1 - X : X, y - cy]; };
  let seg = null;
  if (box !== undefined || seed !== undefined) {
    if (box !== undefined && (!Array.isArray(box) || box.length !== 4 || !box.every(fin))) throw new Error('from_image box must be [x0, y0, x1, y1] pixels (of the image as given) round the object');
    if (seed !== undefined && (!Array.isArray(seed) || seed.length !== 2 || !seed.every(fin))) throw new Error('from_image seed must be [x, y] pixels: a point on the object');
    const B = box ? (() => { const a = toImg([box[0], box[1]]), b = toImg([box[2], box[3]]); return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]) + (flip ? 1 : 0), Math.max(a[1], b[1])]; })() : undefined;
    seg = segmentObject(img, { box: B, seed: seed ? toImg(seed) : undefined, tolerance: tolerance ?? 30, edge: edge ?? 60 });
  }
  const mask = seg ? seg.mask : new Uint8Array(W * H);
  if (!seg) for (let i = 0; i < W * H; i++) {
    const o = i * 4;
    mask[i] = select === 'dark' ? (luma(o) < threshold ? 1 : 0) : select === 'light' ? (luma(o) > threshold ? 1 : 0)
      : useAlpha ? (data[o + 3] >= 128 ? 1 : 0) : (Math.abs(data[o] - c0[0]) + Math.abs(data[o + 1] - c0[1]) + Math.abs(data[o + 2] - c0[2]) > tolerance ? 1 : 0);
  }
  const k = width_m / W;
  let loops = maskLoops(mask, W, H).map((L) => simplify(L, simplify_px)).filter((L) => L.length >= 3 && Math.abs(area2(L)) >= min_area_px);
  if (fill_holes_px > 0) loops = loops.filter((L) => !(area2(L) < 0 && Math.abs(area2(L)) < fill_holes_px) && !(Math.abs(area2(L)) < fill_holes_px && loops.some((M) => M !== L && Math.abs(area2(M)) > Math.abs(area2(L)) && inside(L[0], M) && loops.filter((Q) => Q !== M && Math.abs(area2(Q)) > Math.abs(area2(M)) && inside(M[0], Q)).length % 2 === 0)));
  const out = traceLoops(loops, { W, H, k, prefix, depth, keep });
  out.report = traceReport(img, mask, seg ? seg.box : [0, 0, W, H], seg ? seg.field : null);
  // T2 (D3): split:true | {neck (m), boxes:[[x0,y0,x1,y1] px]} = the silhouette as several masses (one add path each)
  if (split !== undefined && split !== false && split !== null) {
    const sp = split === true ? {} : split;
    if (typeof sp !== 'object' || (sp.neck !== undefined && !(Number(sp.neck) > 0)) || (sp.boxes !== undefined && (!Array.isArray(sp.boxes) || sp.boxes.some((b) => !Array.isArray(b) || b.length !== 4 || !b.every(fin))))) throw new Error('from_image split must be true (split at narrow necks), {neck: m (necks narrower than 2 x neck split)} or {boxes:[[x0,y0,x1,y1] px, ..]} (one mass per box)');
    const bx = sp.boxes ? sp.boxes.map((b) => { const a = toImg([b[0], b[1]]), c = toImg([b[2], b[3]]); return [Math.min(a[0], c[0]), Math.min(a[1], c[1]), Math.max(a[0], c[0]) + 1, Math.max(a[1], c[1]) + 1]; }) : undefined;
    const masses = splitMasses(mask, W, H, { neck: sp.neck !== undefined ? Number(sp.neck) / k : undefined, boxes: bx, min_px: Math.max(min_area_px, 20) });
    if (masses.length > 1) {
      const mp = masses.map((m, i) => { const L = maskLoops(m, W, H).map((Q) => simplify(Q, simplify_px)).filter((Q) => Q.length >= 3 && Math.abs(area2(Q)) >= min_area_px); const t = traceLoops(L, { W, H, k, prefix: `${prefix}_mass${i}`, depth, keep: 1 })[0]; return t ? { ...t, id: `${prefix}_mass${i}` } : null; }).filter(Boolean);
      const rep = out.report;
      out.splice(0, out.length, ...mp);
      out.report = rep;
    }
    out.masses = out.length;
  }
  // T2 (D3): inner:true | {threshold, min_px} = strong inner edges as layer candidates (open seams / closed panels)
  if (inner !== undefined && inner !== false && inner !== null) {
    const io = inner === true ? {} : inner;
    const r5 = (x) => Math.round(x * 1e5) / 1e5;
    out.inner = innerEdges(img, mask, { threshold: io.threshold, min_px: io.min_px, simplify_px }).map((c, i) => ({ id: `${prefix}_edge${i}`, op: 'groove', ...(c.closed ? {} : { open: true }), pts: c.pts.map(([x, y]) => [r5(x * k), r5((H - y) * k)]), depth, w: r5(Math.max(2 * k, 0.002)), strength: c.strength }));
  }  if (Array.isArray(bands) && out.length) {
    const sil = out.slice(0, keep ?? out.length).map((p) => p.pts.map(([u, v]) => [u / k, H - v / k]));
    bands.forEach((t, bi) => {
      const m2 = new Uint8Array(W * H);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (mask[i] && luma(i * 4) < t && sil.some((S) => inside([x + 0.5, y + 0.5], S))) m2[i] = 1; }
      const L2 = maskLoops(m2, W, H).map((L) => simplify(L, simplify_px)).filter((L) => L.length >= 3 && Math.abs(area2(L)) >= min_area_px && !selfCrossings(L, 1).length); // layout only: a loop simplified into a crossing is dropped
      out.push(...traceLoops(L2, { W, H, k, prefix: `${prefix}_band${bi}`, depth: 0 }).filter((p) => !selfCrossings(p.pts, 1).length).map((p) => ({ ...p, op: 'line', material: bi % 2 ? 'mid' : 'core' })));
    });
  }
  return out;
}
/** A cropped and / or mirrored copy of an RGBA image. */
function cropFlip(img, crop, flip) {
  if (!crop && !flip) return img;
  const [x0, y0, x1, y1] = crop ? crop.map((v) => Math.round(v)) : [0, 0, img.width, img.height];
  const w = Math.max(1, Math.min(img.width, x1) - Math.max(0, x0)), h = Math.max(1, Math.min(img.height, y1) - Math.max(0, y0));
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const sx = Math.max(0, x0) + (flip ? w - 1 - x : x), o = ((Math.max(0, y0) + y) * img.width + sx) * 4; data.set(img.data.subarray(o, o + 4), (y * w + x) * 4); }
  return { width: w, height: h, data };
}
/** Pixel loops -> paths: outlines (even nesting) with their holes (odd nesting), metres, v up. */
function traceLoops(loops, { W, H, k, prefix, depth, keep }) {
  // nesting decides: a loop inside an even number of others is an outline, inside an odd number a hole
  const mid = (L) => { const a = L[0], b = L[1]; return [(a[0] + b[0]) / 2 + 0.01, (a[1] + b[1]) / 2 + 0.013]; };
  const depthOf = (L) => loops.filter((M) => M !== L && Math.abs(area2(M)) > Math.abs(area2(L)) && inside(mid(L), M)).length;
  const outers = loops.filter((L) => depthOf(L) % 2 === 0), holes = loops.filter((L) => depthOf(L) % 2 === 1);
  const toM = (L) => L.map(([x, y]) => [Math.round(x * k * 1e5) / 1e5, Math.round((H - y) * k * 1e5) / 1e5]);
  return outers.sort((a, b) => Math.abs(area2(b)) - Math.abs(area2(a))).slice(0, keep ?? Infinity).map((L, i) => {
    const hs = holes.filter((h) => inside(h[0], L));
    return { id: `${prefix}_${i}`, op: 'add', depth, pts: toM(L), ...(hs.length ? { holes: hs.map(toM) } : {}) };
  });
}
