// Curved architecture part types for art_model (package E2): platform, arc_beam, colonnade,
// canopy_roof, curved_wall, glass_tower, railing, kerb, ramp_path, stair_path. Each builder returns one
// Mesh of closed, outward-wound solids in a few role colours (color = main, accent, dark, glass as its
// own material), walk markers where people stand, GPU instances for repeated members (instanced:true),
// and a reply record (parts[i].body) with the sizes in metres and the triangle counts.
// Lengths arrive in internal units (32 per metre in both styles; style.js converts metres). Defaults
// come from one or two numbers (a canopy from span and h); every one of them can be overridden.
import { Mesh } from '../model/mesh.js';
import { mT } from '../model/math.js';
import { applyMaterial, moveFaces } from '../model/surfaces.js';
import { unknownOptions, anyTypeOption, unknownMessage } from '../model/options.js';
import { PART_DOCS, PART_COMMON } from '../model/registry.js';
import { bevelFmt, AUTO_FLOOR_M } from '../model/bevel.js';
import { curClass } from '../model/style.js';
import { spineCurve } from '../model/frames.js';
import { add, sub, mul, dot, cross, len, norm } from '../model/frames.js';
import {
  UPM, Y, r3, m3, num, count, oneOf, arcSegs, arcOf, fullArc, arcPts, angleOf, inGap, gapsOf, pathPts, pathLength, pointAt, subPath,
  ellipsePts, roundRectPts, customLoop, offsetLoops, maxInset, bbox2, centroid2, layeredSolid, vsweep, beamBox, frustum, lathe, prism2d,
  chainsAlong, framesFor, frameSweep, rrect, circle2, walkRects, walkQuad, finish, filletPts, numL,
} from './geom.js';
import { area2 } from '../poly2d.js';
import { GROUND_PART_TYPES } from '../ground/roles.js';

const U = UPM;
const D2R = Math.PI / 180;
/** Default role colours: clean white body, teal accent, graphite, pale blue glass. */
export const ARCH_COLORS = { color: '#eeece6', accent: '#2a9d98', dark: '#3b424a', glass: '#8fc4d6', metal: '#d8dce0', underside: '#d3dcd9' };

// ---------- shared ----------
// A key no part type knows is a typo: an error naming the nearest option. A key another part type uses
// (canvas, points on a colonnade) does nothing here: a note in the reply (the loft v2 convention), unless
// it is another spelling of an option of this part (colour for color): that is a typo too.
const SPELLING = { colour: 'color', edge_colour: 'edge_color', grey: 'gray', centre: 'center', kerb_colour: 'kerb_color', rail_colour: 'rail_color', glass_colour: 'glass_color' };
export function check(a, type) {
  const docs = { PART_DOCS, PART_COMMON }, u = unknownOptions(a, type, docs);
  const isTypo = (x) => !anyTypeOption(x.key, docs) || (SPELLING[x.key] && SPELLING[x.key] === x.near);
  const typo = u.filter(isTypo), other = u.filter((x) => !isTypo(x));
  if (typo.length) throw new Error(`${unknownMessage(typo, type)}. Options: art_help {topic:"3d", section:"${GROUND_PART_TYPES.has(type) ? 'ground' : 'architecture'}"}`);
  return other.map((x) => `option "${x.key}" does nothing on ${type}${x.near ? ` (did you mean "${x.near}"?)` : ''}`);
}
/**
 * Edge treatment from the bevel option (P1.1 numbers): undefined | "auto" = the class floor (structure 3 cm,
 * prop 6 mm ..) or the part's own designed rounding when that is larger; a number | {width} = that width;
 * false | 0 | "none" = square edges. -> {mode, w}
 */
export function edgesOf(a) {
  const b = a.bevel;
  if (b === undefined || b === null || b === 'auto' || b === true) return { mode: 'auto' };
  if (b === false || b === 0 || b === 'none') return { mode: 'off' };
  // a project style's bevel (G1 styleBevel: {_auto, floor, rel}): the class rounding at the project's floor and share
  if (typeof b === 'object' && b._auto) return { mode: 'auto', floor: Number(b.floor) || 0, rel: Number(b.rel) || 0 };
  if (typeof b === 'object') return { mode: 'w', w: numL(b.width, 0, 'bevel.width', { min: 0 }) };
  if (typeof b === 'string') throw new Error(`bevel must be "auto", a width, {width} or false (got ${JSON.stringify(b)})`);
  return { mode: 'w', w: numL(b, 0, 'bevel', { min: 0 }) };
}
/** Edge radius for a member whose thinnest side is thin (dflt = the part's designed rounding). */
export function er(E, thin, dflt = 0) {
  if (E.mode === 'off') return Math.min(0.001 * U, thin * 0.05);
  if (E.mode === 'w') return Math.max(Math.min(E.w, 0.45 * thin), Math.min(0.001 * U, thin * 0.05));
  return Math.min(Math.max(dflt, E.floor ?? (AUTO_FLOOR_M[curClass()] ?? 0.006) * U, (E.rel ?? 0) * thin), 0.45 * thin);
}
/** Role textures of a part: main, accent, dark and a glass material (its own glTF material). */
function roles(a, ctx, main = ARCH_COLORS.color) {
  const glassTex = ctx.tex(a.glass_color ?? ARCH_COLORS.glass);
  return { main: ctx.tex(a.texture ?? a.color ?? main), accent: ctx.tex(a.accent ?? ARCH_COLORS.accent), edge: ctx.tex(a.edge_color ?? a.accent ?? ARCH_COLORS.accent), dark: ctx.tex(a.dark ?? ARCH_COLORS.dark), glassTex };
}
/** Faces built into gm become the glass material (translucent, double-sided). */
function addGlass(m, gm, ctx) { if (gm.triangles) m.add(applyMaterial(gm, { glass: true }, ctx)); }
const P3 = (p, y = 0) => [p[0], y, p[1]];
/** Height of a placement vector (the part's at, already in model units): where the part sits over y 0. */
const placeY = (v) => (Array.isArray(v) ? Number(v[1]) || 0 : 0);
/** Instanced or merged copies of a member mesh at translations. */
function members(m, proto, at, instanced, key) {
  if (!at.length) return;
  if (instanced) { (m.gpu || (m.gpu = [])).push({ key, mesh: proto.transform(mT(0, 0, 0)), mats: at.map((p) => mT(p[0], p[1], p[2])) }); return; }
  for (const p of at) m.add(proto.clone().transform(mT(p[0], p[1], p[2])));
}
const tris = (m) => m.triangles + (m.gpu || []).reduce((s, g) => s + g.mesh.triangles * g.mats.length, 0);
/** Plan path of a part: path:[[x,y,z],..] | r + arc (a circle arc at y 0) | the default. -> {pts, closed, ring?} */
export function partPath(a, type, def, opt = {}) {
  const res = partPath0(a, type, def, opt);
  if (pathLength(res.pts, res.closed) < 0.01 * U) throw new Error(`${type}: the path has no length (its points coincide). Fix: give points at least a few cm apart, or r + arc`);
  if (opt.noCross) {
    // a swept section cannot pass through itself: a plan that crosses itself is an error, not a broken mesh
    const P = res.pts, n = P.length, segs = res.closed ? n : n - 1;
    const X = (p, q, r, s) => { const d = (q[0] - p[0]) * (s[2] - r[2]) - (q[2] - p[2]) * (s[0] - r[0]); if (Math.abs(d) < 1e-12) return false; const t = ((r[0] - p[0]) * (s[2] - r[2]) - (r[2] - p[2]) * (s[0] - r[0])) / d, u = ((r[0] - p[0]) * (q[2] - p[2]) - (r[2] - p[2]) * (q[0] - p[0])) / d; return t > 1e-6 && t < 1 - 1e-6 && u > 1e-6 && u < 1 - 1e-6; };
    for (let i = 0; i < segs; i++) for (let j = i + 2; j < segs; j++) {
      if (res.closed && i === 0 && j === segs - 1) continue;
      const a0 = P[i], a1 = P[(i + 1) % n], b0 = P[j], b1 = P[(j + 1) % n];
      if (X(a0, a1, b0, b1) && Math.abs(((a0[1] + a1[1]) - (b0[1] + b1[1])) / 2) < 1.5 * U) throw new Error(`${type}: the path crosses itself in plan near [${bevelFmt(b0[0])}, ${bevelFmt(b0[2])}]: a swept ${type} cannot pass through itself. Fix: reorder the points, or split it into two ${type} parts`);
    }
  }
  return res;
}
function partPath0(a, type, def, { segUsed = false } = {}) {
  if (a.path !== undefined && a.r !== undefined) throw new Error(`${type}: give path (any curve) or r + arc (a circle), not both`);
  if (a.path !== undefined) {
    const curve = oneOf(a.curve, 'catmull', ['catmull', 'linear'], 'curve'), straight = curve === 'linear' || (Array.isArray(a.path) && a.path.length === 2);
    return { ...pathPts(a.path, 'path', { closed: !!a.closed, curve, segments: segUsed && straight ? undefined : a.segments }) };
  }
  if (a.r !== undefined) {
    const r = numL(a.r, 0, 'r', { gt: 0 }), A = arcOf(a.arc), full = fullArc(A);
    return { pts: arcPts(r, A, arcSegs(r, ((A[1] - A[0]) * Math.PI) / 180, a.segments)).map((p) => P3(p)), closed: full, ring: { r, A } };
  }
  if (!def) throw new Error(`${type} needs path:[[x,y,z], ..] or r (+ arc) for a circle`);
  if (a.segments !== undefined && !segUsed) throw new Error(`${type}: segments sets the count along a curve (r + arc, or a curved path); without one this ${type} is straight. Fix: drop segments, or give r + arc / path`);
  return def();
}
/** Split a path into runs outside the gaps (degrees about the part origin). */
function runsOutside(pts, closed, gaps) {
  if (!gaps.length) return [{ pts, closed }];
  const out = pts.map((p) => !inGap(angleOf(p[0], p[2]), gaps));
  if (out.every(Boolean)) return [{ pts, closed }];
  if (!out.some(Boolean)) return [];
  const n = pts.length, runs = [];
  let start = 0;
  if (closed) { start = out.findIndex((x) => !x); }
  let cur = [];
  for (let k = 0; k < (closed ? n + 1 : n); k++) {
    const i = (start + k) % n;
    if (out[i]) cur.push(pts[i]);
    else { if (cur.length >= 2) runs.push({ pts: cur, closed: false }); cur = []; }
  }
  if (cur.length >= 2) runs.push({ pts: cur, closed: false });
  return runs;
}

// ---------- railing (also used by platform, ramp_path, stair_path) ----------
/**
 * Railing along a 3D path: posts every post_every, a top rail, infill glass | bars | cables | none.
 * floor(s, p) -> the floor height under a post (default: the path height). -> {posts, notes}
 */
function railingInto(m, R, ctx, path, closed, o) {
  const h = o.h, every = o.every, infill = o.infill, gm = new Mesh(), notes = [];
  const L = pathLength(path, closed);
  if (L < 0.2 * U) return { posts: 0, notes: ['railing run shorter than 0.2 m skipped'] };
  const nP = Math.max(1, Math.ceil(L / every - 1e-6));
  const st = Array.from({ length: closed ? nP : nP + 1 }, (_, k) => (k * L) / nP);
  const pr = 0.035 * U, railH = 0.06 * U;
  const postAt = st.map((s) => { const q = pointAt(path, closed, s).p; return [q[0], o.floor ? o.floor(s, q) : q[1], q[2]]; });
  const lift = (dy) => path.map((p) => [p[0], p[1] + dy, p[2]]);
  // posts: identical (instanceable) when they all stand at the path height
  const same = !o.floor;
  if (same) {
    const proto = frustum(new Mesh(), R.main, [0, 0, 0], [0, h - railH, 0], pr, pr, 8);
    members(m, proto, postAt, o.instanced, 'railing_post');
  } else for (const [k, p] of postAt.entries()) { const top = pointAt(path, closed, st[k]).p[1] + h - railH; if (top - p[1] > 0.1 * U) frustum(m, R.main, p, [p[0], top, p[2]], pr, pr, 8); }
  notes.push(...vsweep(m, R.main, lift(0), () => rrect(0.07 * U, railH, 0.025 * U, 2, h - railH / 2), { closed, soft: 0.015 * U }).notes);
  if (infill === 'glass' || infill === 'bars') notes.push(...vsweep(m, R.main, path, () => rrect(0.05 * U, 0.04 * U, 0.015 * U, 1, 0.1 * U), { closed, soft: 0.01 * U }).notes);
  if (infill === 'glass') {
    const gap = 0.05 * U, y0 = 0.13 * U, y1 = h - railH - 0.03 * U;
    for (let k = 0; k < st.length - (closed ? 0 : 1); k++) {
      const s0 = st[k] + gap, s1 = (k + 1 < st.length ? st[k + 1] : L) - gap;
      if (s1 - s0 < 0.1 * U) continue;
      vsweep(gm, R.glassTex, subPath(path, closed, s0, s1), () => rrect(0.02 * U, y1 - y0, 0.0095 * U, 1, (y0 + y1) / 2), {});
    }
  } else if (infill === 'bars') {
    const nb = Math.max(1, Math.round(L / (0.12 * U))), y0 = 0.12 * U, y1 = h - railH;
    // hexagonal bar (reads round, no razor edge)
    const proto = lathe(new Mesh(), R.main, [0, y0, 0], [0, y1, 0], [[0.011 * U, 0], [0.011 * U, 1]], 6);
    const at = [];
    for (let k = 1; k < nb; k++) { const s = (k * L) / nb; if (st.some((x) => Math.abs(x - s) < 0.05 * U)) continue; at.push(pointAt(path, closed, s).p); }
    members(m, proto, at, o.instanced, 'railing_bar');
  } else if (infill === 'cables') {
    for (const f of [0.25, 0.45, 0.65, 0.85]) notes.push(...vsweep(m, R.main, path, () => circle2(0.008 * U, 6, 0, f * (h - railH)), { closed }).notes);
  }
  addGlass(m, gm, ctx);
  return { posts: postAt.length, notes };
}
const railOpts = (a, more = {}) => ({ h: numL(a.rail_h ?? more.h, 1.05 * U, 'rail_h', { gt: 0 }), every: numL(a.post_every, 1.5 * U, 'post_every', { gt: 0.1 * U }), infill: oneOf(a.infill, 'glass', ['glass', 'bars', 'cables', 'none'], 'infill'), instanced: !!a.instanced, ...more });

/** railing {path | r + arc (default: a straight 3 m run along x), h?:1.05, post_every?:1.5, infill?:glass|bars|cables|none, gaps?, closed?, instanced?} */
export function railing(a, ctx) {
  const optNotes = check(a, 'railing'), E = edgesOf(a);
  if (a.bevel !== undefined) optNotes.push('bevel: railing members are round or rounded already (posts, rails, bars, glass edges); bevel does not change them');
  const R = roles(a, ctx, ARCH_COLORS.metal), m = new Mesh();
  const { pts, closed } = partPath(a, 'railing', () => ({ pts: [[-1.5 * U, 0, 0], [1.5 * U, 0, 0]], closed: false }), { noCross: true });
  const o = { h: numL(a.h, 1.05 * U, 'h', { gt: 0.2 * U }), every: numL(a.post_every, 1.5 * U, 'post_every', { gt: 0.1 * U }), infill: oneOf(a.infill, 'glass', ['glass', 'bars', 'cables', 'none'], 'infill'), instanced: !!a.instanced };
  const runs = runsOutside(pts, closed, gapsOf(a.gaps));
  let posts = 0;
  const notes = [];
  for (const r of runs) { const x = railingInto(m, R, ctx, r.pts, r.closed, o); posts += x.posts; notes.push(...x.notes); }
  if (!runs.length) notes.push('gaps cover the whole railing: nothing built');
  m.bodyStats = { kind: 'railing', length_m: m3(pathLength(pts, closed)), h_m: m3(o.h), posts, runs: runs.length, infill: o.infill, triangles: tris(m), ...(o.instanced ? { instanced: (m.gpu || []).map((g) => ({ member: g.key, copies: g.mats.length, triangles_each: g.mesh.triangles })) } : {}) };
  if (notes.length) m.notes = [...new Set(notes)];
  return finish(m, optNotes);
}

// ---------- kerb ----------
/** kerb {path | r + arc (default: a straight 3 m run along x), w?:0.3, h?:0.15, closed?} */
export function kerb(a, ctx) {
  const optNotes = check(a, 'kerb'), E = edgesOf(a);
  const R = roles(a, ctx), m = new Mesh();
  const { pts, closed } = partPath(a, 'kerb', () => ({ pts: [[-1.5 * U, 0, 0], [1.5 * U, 0, 0]], closed: false }), { noCross: true });
  const w = numL(a.w, 0.3 * U, 'w', { gt: 0 }), h = numL(a.h, 0.15 * U, 'h', { gt: 0 }), rk = er(E, Math.min(w, h), Math.min(w, h) * 0.3);
  // top corners rounded by the edge radius; the bottom is square and sits 1 cm into the deck (hidden)
  const sk = Math.min(0.01 * U, h * 0.1), sec = [[-w / 2, -sk], [w / 2, -sk]];
  for (let k = 0; k <= 3; k++) { const q = (k / 3) * (Math.PI / 2); sec.push([w / 2 - rk + rk * Math.cos(q), h - rk + rk * Math.sin(q)]); }
  for (let k = 0; k <= 3; k++) { const q = Math.PI / 2 + (k / 3) * (Math.PI / 2); sec.push([-w / 2 + rk + rk * Math.cos(q), h - rk + rk * Math.sin(q)]); }
  const notes = vsweep(m, R.main, pts, () => sec, { closed, soft: rk }).notes;
  m.bodyStats = { kind: 'kerb', length_m: m3(pathLength(pts, closed)), section_m: [m3(w), m3(h)], closed, triangles: m.triangles };
  if (notes.length) m.notes = notes;
  return finish(m, optNotes);
}

// ---------- platform ----------
const PLATFORM_SHAPES = ['circle', 'oval', 'rounded_rect', 'ring', 'arc', 'custom'];
/** Plan region of a platform -> {loops:[outer CCW, holes CW], shape, ring?:{r, inner, A}, notes} */
export function platformRegion(a) {
  const shape = oneOf(a.shape, a.points !== undefined ? 'custom' : 'circle', PLATFORM_SHAPES, 'shape');
  if (a.points !== undefined && shape !== 'custom') throw new Error('platform: points give a custom outline; drop shape (or shape:"custom")');
  const full = a.segments, notes = [];
  const r = numL(a.r, 8 * U, 'r', { gt: 0 });
  if (shape === 'circle') return { shape, loops: [arcPts(r, [0, 360], arcSegs(r, 2 * Math.PI, full))], notes, ring: { r, inner: 0, A: [0, 360] } };
  if (shape === 'oval') { const w = numL(a.w, 2 * r, 'w', { gt: 0 }), d = numL(a.d, w * 0.65, 'd', { gt: 0 }); return { shape, loops: [ellipsePts(w / 2, d / 2, full)], notes }; }
  if (shape === 'rounded_rect') { const w = numL(a.w, 16 * U, 'w', { gt: 0 }), d = numL(a.d, 10 * U, 'd', { gt: 0 }); return { shape, loops: [roundRectPts(w, d, numL(a.corner_radius, Math.min(w, d) * 0.25, 'corner_radius', { min: 0 }), full)], notes }; }
  if (shape === 'ring' || shape === 'arc') {
    const inner = numL(a.inner, r * 0.6, 'inner', { min: 0 });
    if (inner > r - 0.5 * U) throw new Error(`platform ${shape}: inner (${bevelFmt(inner)}) must be at least 0.5 m smaller than r (${bevelFmt(r)})`);
    if (shape === 'ring') {
      if (!(inner > 0)) throw new Error('platform ring: inner must be > 0 (a full disc is shape:"circle")');
      return { shape, loops: [arcPts(r, [0, 360], arcSegs(r, 2 * Math.PI, full)), arcPts(inner, [0, 360], arcSegs(inner, 2 * Math.PI, full)).reverse()], notes, ring: { r, inner, A: [0, 360] } };
    }
    const A = arcOf(a.arc ?? 180), sw = ((A[1] - A[0]) * Math.PI) / 180;
    if (fullArc(A)) throw new Error('platform arc: arc must be under 360 degrees (a full band is shape:"ring")');
    const outer = arcPts(r, A, arcSegs(r, sw, full));
    const loop = inner > 0 ? [...outer, ...arcPts(inner, A, arcSegs(inner, sw, full)).reverse()] : [...outer, [0, 0]];
    return { shape, loops: [loop], notes, ring: { r, inner, A } };
  }
  const c = customLoop(a.points, a, 'points');
  return { shape, loops: [c.loop], notes: c.notes };
}
/** Offset a region inward, backing off when the outline would fold (non-convex outlines). */
export function safeOffset(loops, o) {
  let k = o;
  for (let t = 0; t < 8; t++) {
    const L = offsetLoops(loops, k);
    const ok = area2(L[0]) > 0 && L.slice(1).every((h, i) => area2(h) < 0 && Math.abs(area2(h)) >= Math.abs(area2(loops[i + 1])) - 1e-6) && Math.abs(area2(L[0])) <= Math.abs(area2(loops[0])) + 1e-6;
    if (ok) return { loops: L, off: k };
    k *= 0.7;
  }
  return { loops, off: 0 };
}

/**
 * platform {shape?, r?, w?, d?, inner?, arc?, points?, thickness?:0.6, edge?:lip|kerb|chamfer|round|flat,
 * under?:keel|ribs|pylons|none, depth?, taper?, ribs?, railing?, walkable?:true}
 */
export function platform(a, ctx) {
  const optNotes = check(a, 'platform'), E = edgesOf(a);
  const R = roles(a, ctx), m = new Mesh(), reg = platformRegion(a), notes = [...reg.notes];
  const base = reg.loops, mi = maxInset(base);
  const t = numL(a.thickness, 0.6 * U, 'thickness', { gt: 0 });
  const edge = oneOf(a.edge, 'lip', ['lip', 'kerb', 'chamfer', 'round', 'flat'], 'edge');
  // edge profile, top first: [inset, y, band texture down to the next row]
  let prof;
  const kh = numL(a.kerb_h, 0.15 * U, 'kerb_h', { gt: 0 }), kw = numL(a.kerb_w, 0.3 * U, 'kerb_w', { gt: 0 });
  if (edge === 'flat') prof = [[0, 0, R.main], [0, -t]];
  else if (edge === 'chamfer') { const c = Math.min(0.1 * U, t * 0.3); prof = [[c, 0, R.main], [0, -c, R.main], [0, -t]]; }
  else if (edge === 'round') { const rr = Math.min(0.15 * U, t * 0.4); prof = [0, 1, 2, 3].map((k) => { const f = (k / 3) * (Math.PI / 2); return [rr * (1 - Math.sin(f)), -rr * (1 - Math.cos(f)), R.main]; }); prof.push([0, -t]); }
  else if (edge === 'lip') { const lt = Math.min(0.18 * U, t * 0.35), ld = numL(a.lip, 0.12 * U, 'lip', { min: 0 }); prof = [[0, 0, R.main], [0, -lt, R.main], [ld, -lt, R.edge], [ld, -t]]; }
  else { const kc = Math.min(kh * 0.4, kw * 0.3); prof = [[kw, 0, R.edge], [kw, kh, R.edge], [kc, kh, R.edge], [0, kh - kc, R.main], [0, -t]]; }
  // a default edge (no lip / kerb_w given) shrinks to fit a small platform, and says so; a given one is an error
  const pin = Math.max(...prof.map((p) => p[0]));
  if (pin >= mi * 0.9 && (edge === 'lip' ? a.lip === undefined : edge === 'kerb' ? a.kerb_w === undefined : true)) {
    const k = (mi * 0.5) / pin;
    prof = prof.map((p) => [p[0] * k, ...p.slice(1)]);
    notes.push(`edge: the default ${edge} edge is ${bevelFmt(pin)} deep, so it shrinks to ${bevelFmt(pin * k)} to fit this small platform`);
  }
  if (prof.some((p) => p[0] >= mi * 0.9)) throw new Error(`platform: the edge (${bevelFmt(Math.max(...prof.map((p) => p[0])))} in from the outline) is too wide for a platform this small (${bevelFmt(mi)} from edge to middle). Fix: a smaller kerb_w / lip or a bigger platform`);
  // under-structure
  const ringy = reg.shape === 'ring' || reg.shape === 'arc';
  const under = oneOf(a.under, ringy ? 'ribs' : 'keel', ['keel', 'ribs', 'pylons', 'none'], 'under');
  const depth = numL(a.depth, under === 'pylons' ? 6 * U : ringy ? Math.max(U, Math.min(4 * U, mi * 1.6)) : Math.max(1.5 * U, Math.min(10 * U, mi * 0.7)), 'depth', { min: 0 });
  // soft edges: the convex corners of the edge profile are rounded (a short run inward is added at the top
  // and, on a flat underside, at the bottom, so the deck and underside edges round too)
  const rf = Math.min(er(E, t * 0.33, 0.05 * U), t * 0.15, mi * 0.02);
  if (edge !== 'kerb' && edge !== 'chamfer' && edge !== 'round') prof.unshift([prof[0][0] + 3 * rf, 0, prof[0][2]]);
  if (!(under === 'keel' && depth > 0)) { const l = prof[prof.length - 1]; prof[prof.length - 1] = [l[0], l[1], R.main]; prof.push([l[0] + 3 * rf, l[1]]); }
  const convex = prof.map((B, i) => { if (!i || i === prof.length - 1) return false; const A = prof[i - 1], C = prof[i + 1], d1 = [A[0] - B[0], B[1] - A[1]], d2 = [B[0] - C[0], C[1] - B[1]]; const cr = d1[0] * d2[1] - d1[1] * d2[0], tn = Math.acos(Math.max(-1, Math.min(1, (d1[0] * d2[0] + d1[1] * d2[1]) / (Math.hypot(...d1) * Math.hypot(...d2) || 1)))); return cr < 0 && tn > (40 * Math.PI) / 180; });
  prof = filletPts(prof, convex.flatMap((c, i) => (c ? [i] : [])), rf, 2);
  const layers = prof.map(([o, y, tex]) => ({ y, loops: offsetLoops(base, o), tex, o }));
  const taper = num(a.taper, 0.25, 'taper', { min: 0.02, max: 1 });
  let bottomTex = R.main, keelInfo = null;
  if (under === 'keel' && depth > 0) {
    // 12 rings (was 5): the flat bottom bands are short, so their shading terminator stays clean
    const o0 = layers[layers.length - 1].o, oF = Math.max(o0, (1 - taper) * mi * 0.95), K = 12;
    layers[layers.length - 1].tex = R.main;
    let lastOff = o0;
    for (let k = 1; k <= K; k++) {
      const f = (k / K) * (Math.PI / 2), want = o0 + (oF - o0) * (1 - Math.cos(f));
      const so = safeOffset(base, want);
      lastOff = so.off;
      layers.push({ y: -t - depth * Math.sin(f), loops: so.loops, tex: R.main, o: so.off });
    }
    if (lastOff < oF * 0.95 - 1e-6) notes.push(`keel: the outline folds when shrunk further, so the keel narrows only to ${bevelFmt(lastOff)} in from the edge (a rounder outline tapers more)`);
    bottomTex = R.edge;
    keelInfo = { depth_m: m3(depth), bottom_inset_m: m3(lastOff) };
  }
  layeredSolid(m, layers, { top: R.main, bottom: bottomTex });
  // soffit:"beam": an accent ring beam under a flat underside, 0.5 m in from every edge (holes too), so the
  // underside reads as framed, not a flat slab; a keel has no flat underside to frame
  const soffit = oneOf(a.soffit, 'plain', ['plain', 'beam'], 'soffit');
  if (soffit === 'beam') {
    if (under === 'keel' && depth > 0) notes.push('soffit "beam": a keel has no flat underside to frame (under:"ribs" | "pylons" | "none" do)');
    else {
      const bwS = 0.3 * U, bhS = Math.min(0.3 * U, Math.max(0.12 * U, t * 0.4)), rb = er(E, bhS, 0.04 * U);
      const loopsB = maxInset(base) > 0.9 * U ? offsetLoops(base, 0.5 * U) : [];
      if (!loopsB.length) notes.push('soffit "beam": the deck is too narrow for a ring beam 0.5 m in from its edge');
      for (const L of loopsB) vsweep(m, R.accent, L.map((q) => P3(q, -t + 0.01 * U)), () => rrect(bwS, bhS, rb, 2, -bhS / 2), { closed: true });
    }
  }
  // ribs / pylons under a flat underside (y = -t)
  const yU = -t;
  let memberInfo = null;
  // the ground under the part (world y 0) in part space: rib stretches that would hang lower than a
  // walking head over it (2.1 m) come down to it instead, with plumb ends (buttresses you walk round,
  // not a low ceiling). Only when the deck itself is above the ground.
  const yW = placeY(a.at), gY = -yW - 0.02 * U, thr = -yW + 2.1 * U;
  let ribsGrounded = false;
  const grounded = (P) => {
    if (!(yW - t > 0.05 * U)) return P;
    const out = [P[0]];
    for (let j = 1; j < P.length; j++) {
      const p = P[j - 1], q = P[j], lp = p[1] < thr, lq = q[1] < thr;
      if (j > 1 && j < P.length - 1 && lp !== lq) { const u = p[0] + ((q[0] - p[0]) * (thr - p[1])) / (q[1] - p[1]); out.push(lp ? [u, gY] : [u, thr], lp ? [u, thr] : [u, gY]); }
      out.push(j < P.length - 1 && lq ? [q[0], gY] : q);
    }
    const res = out.filter((p, i, A) => i === 0 || Math.hypot(p[0] - A[i - 1][0], p[1] - A[i - 1][1]) > 1e-6);
    if (res.some((p) => p[1] === gY)) ribsGrounded = true;
    return res;
  };
  // rib blades thin toward their lower edge (to 55 % of the root thickness at full depth): shaped members, not plates
  const ribTaper = (q) => 1 - 0.45 * Math.max(0, Math.min(1, (yU - q[1]) / Math.max(1e-9, depth)));
  if (under === 'ribs' && depth > 0) {
    const rw = 0.22 * U, list = [];
    if (ringy) {
      const { r, inner, A } = reg.ring, sw = ((A[1] - A[0]) * Math.PI) / 180, full = fullArc(A);
      const rc = (r + Math.max(inner, 0)) / 2, n = count(a.ribs, Math.max(full ? 6 : 2, Math.round((rc * sw) / (3.5 * U))), 1, 128, 'ribs');
      const r0 = Math.max(inner, 0.15 * r) + 0.25 * U, r1 = r - 0.35 * U, wd = r1 - r0;
      for (let k = 0; k < n; k++) {
        const ang = (A[0] + (A[1] - A[0]) * (full ? k / n : (k + 0.5) / n)) * D2R, dir = [Math.cos(ang), 0, Math.sin(ang)];
        const prof2 = [[0, yU + 0.01 * U]];
        for (let j = 0; j <= 8; j++) { const u = (j / 8) * wd; prof2.push([u, yU - depth * (0.3 + 0.7 * Math.sin((Math.PI * u) / wd))]); }
        prof2.push([wd, yU + 0.01 * U]);
        prism2d(m, R.main, grounded(prof2), mul(dir, r0), dir, [-dir[2], 0, dir[0]], rw, er(E, rw, 0.04 * U), ribTaper);
        list.push(ang);
      }
      memberInfo = { ribs: n, ...(ribsGrounded ? { grounded: true } : {}) };
    } else {
      const outer = offsetLoops(base, 0.35 * U)[0], C = centroid2(outer), per = outer.reduce((s, p, i) => s + Math.hypot(outer[(i + 1) % outer.length][0] - p[0], outer[(i + 1) % outer.length][1] - p[1]), 0);
      const n = count(a.ribs, Math.max(6, Math.min(32, Math.round(per / (4 * U)))), 3, 128, 'ribs');
      let hubR = Infinity;
      const stops = [];
      for (let k = 0; k < n; k++) {
        const s = (k * per) / n;
        let acc = 0, B = outer[0];
        for (let i = 0; i < outer.length; i++) { const p = outer[i], q = outer[(i + 1) % outer.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (acc + l >= s) { const f = l > 0 ? (s - acc) / l : 0; B = [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f]; break; } acc += l; }
        const D = [C[0] - B[0], C[1] - B[1]], L = Math.hypot(D[0], D[1]);
        stops.push({ B, D: [D[0] / L, D[1] / L], L });
        hubR = Math.min(hubR, L);
      }
      hubR = Math.max(0.6 * U, hubR * 0.22);
      for (const { B, D, L } of stops) {
        const Lr = Math.max(0.5 * U, L - hubR * 0.6);
        const prof2 = [[0, yU + 0.01 * U]];
        for (let j = 0; j <= 8; j++) { const u = (j / 8) * Lr; prof2.push([u, yU - depth * (0.15 + 0.85 * Math.sin(((Math.PI / 2) * u) / Lr))]); }
        prof2.push([Lr, yU + 0.01 * U]);
        const dir = [D[0], 0, D[1]];
        prism2d(m, R.main, grounded(prof2), P3(B), dir, [-dir[2], 0, dir[0]], rw, er(E, rw, 0.04 * U), ribTaper);
      }
      const hubY = yW - t > 0.05 * U && yU - depth * 1.08 < thr ? gY : yU - depth * 1.08;
      frustum(m, R.edge, [C[0], yU + 0.01 * U, C[1]], [C[0], hubY, C[1]], hubR, hubR * 0.55, Math.max(12, Math.min(24, arcSegs(hubR, 2 * Math.PI))));
      memberInfo = { ribs: n, hub_r_m: m3(hubR), ...(ribsGrounded ? { grounded: true } : {}) };
    }
  } else if (under === 'pylons' && depth > 0) {
    const at = [];
    if (ringy) {
      const { r, inner, A } = reg.ring, rc = (r + Math.max(inner, 0)) / 2, sw = ((A[1] - A[0]) * Math.PI) / 180, full = fullArc(A);
      const n = count(a.ribs, Math.max(full ? 4 : 2, Math.round((rc * sw) / (8 * U))), 1, 64, 'ribs');
      for (let k = 0; k < n; k++) { const ang = (A[0] + (A[1] - A[0]) * (full ? k / n : (k + 0.5) / n)) * D2R; at.push([rc * Math.cos(ang), yU, rc * Math.sin(ang)]); }
    } else {
      const C = centroid2(base[0]), rr = mi * 0.55, n = count(a.ribs, Math.max(3, Math.min(12, Math.round((2 * Math.PI * rr) / (7 * U)))), 1, 64, 'ribs');
      for (let k = 0; k < n; k++) { const ang = (2 * Math.PI * k) / n + Math.PI / 2; at.push([C[0] + rr * Math.cos(ang), yU, C[1] + rr * Math.sin(ang)]); }
      if (mi > 10 * U) at.push([C[0], yU, C[1]]);
    }
    const pr = Math.max(0.3 * U, Math.min(0.8 * U, mi * 0.05)), sides = 12;
    const proto = new Mesh();
    const Lp = depth + 0.06 * U, tf = Math.max(0, depth - 0.4 * U) / Lp;
    lathe(proto, R.main, [0, 0.01 * U, 0], [0, -depth - 0.05 * U, 0], [[pr * 2.2, 0, R.main], [pr, Math.min(0.8 * U / Lp, tf * 0.5), R.main], [pr * 0.85, tf, R.edge], [pr * 1.25, tf, R.edge], [pr * 1.4, 1]], sides);
    members(m, proto, at, !!a.instanced, 'pylon');
    memberInfo = { pylons: at.length, pylon_r_m: m3(pr), pylon_length_m: m3(depth) };
  }
  // railing on the deck edge
  const rail = a.railing === true ? 'outer' : oneOf(a.railing, 'none', ['none', 'outer', 'inner', 'both'], 'railing');
  let railInfo = null;
  if (rail !== 'none') {
    const ro = railOpts(a), gaps = gapsOf(a.gaps), inset = (edge === 'kerb' ? kw / 2 : 0.18 * U), yR = edge === 'kerb' ? kh : 0;
    const loopsR = offsetLoops(base, inset);
    const paths = [];
    if (reg.shape === 'arc') {
      const { r, inner, A } = reg.ring, sw = ((A[1] - A[0]) * Math.PI) / 180;
      if (rail === 'outer' || rail === 'both') paths.push(arcPts(r - inset, A, arcSegs(r, sw, a.segments)));
      if ((rail === 'inner' || rail === 'both') && inner > 0) paths.push(arcPts(inner + inset, A, arcSegs(inner, sw, a.segments)));
      if (rail === 'inner' && !(inner > 0)) notes.push('railing "inner": this arc has no inner edge (inner 0)');
    } else {
      if (rail === 'outer' || rail === 'both') paths.push(loopsR[0]);
      if (rail === 'inner' || rail === 'both') { if (loopsR.length > 1) paths.push(loopsR[1].slice().reverse()); else notes.push('railing "inner": this platform has no inner edge (only shape ring has one)'); }
    }
    let posts = 0;
    for (const p2 of paths) {
      const closedP = reg.shape !== 'arc';
      for (const run of runsOutside(p2.map((p) => P3(p, yR)), closedP, gaps)) posts += railingInto(m, roles({ ...a, color: a.rail_color ?? ARCH_COLORS.metal }, ctx), ctx, run.pts, run.closed, ro).posts;
    }
    railInfo = { posts, h_m: m3(ro.h), infill: ro.infill };
  }
  // walk areas on the deck
  const walkable = a.walkable !== false;
  if (walkable) m.markers = walkRects(layers[0].loops, 0, { margin: 0.25 * U, room: 'platform' });
  const bb = bbox2(base[0]);
  m.bodyStats = { kind: 'platform', shape: reg.shape, size_m: [m3(bb.w), m3(bb.d)], thickness_m: m3(t), edge, under, ...(keelInfo ? { keel: keelInfo } : {}), ...(memberInfo ? { members: memberInfo } : {}), ...(railInfo ? { railing: railInfo } : {}), walk_areas: walkable ? m.markers.length : 0, triangles: tris(m) };
  if (walkable && !m.markers.length) notes.push('walkable: no walk area fits this deck (narrower than 0.7 m inside the edge)');
  if (notes.length) m.notes = [...new Set(notes)];
  return finish(m, optNotes);
}

// ---------- arc_beam ----------
/** arc_beam {r + arc (a level ring / arc beam) | span + rise (an upright arch), w?, h?, d?, section?:rect|round} */
export function arc_beam(a, ctx) {
  const optNotes = check(a, 'arc_beam'), E = edgesOf(a);
  const R = roles(a, ctx), m = new Mesh(), section = oneOf(a.section, 'rect', ['rect', 'round'], 'section');
  if (a.span !== undefined && a.r !== undefined) throw new Error('arc_beam: give span (+ rise) for an upright arch or r (+ arc) for a level ring beam, not both');
  let notes = [], stats;
  if (a.span !== undefined) {
    const span = numL(a.span, 0, 'span', { gt: 0 }), rise = numL(a.rise, span / 2, 'rise', { gt: 0 });
    const w = numL(a.w, Math.max(0.2 * U, span * 0.05), 'w', { gt: 0 }), d = numL(a.d, w, 'd', { gt: 0 });
    const y0 = (rise * rise - (span / 2) ** 2) / (2 * rise), Rr = rise - y0;
    const phi = Math.atan2(-y0, span / 2), sweep = Math.PI - 2 * phi;
    const n = arcSegs(Rr, sweep, a.segments);
    const pts = Array.from({ length: n + 1 }, (_, k) => { const th = Math.PI - phi - (sweep * k) / n; return [Rr * Math.cos(th), y0 + Rr * Math.sin(th), 0]; });
    const sec = section === 'round' ? circle2(w / 2, 12) : rrect(w, d, er(E, Math.min(w, d), Math.min(w, d) * 0.12), 2);
    notes = frameSweep(m, R.main, framesFor(pts, [0, 0, 1]), sec);
    stats = { kind: 'arch', span_m: m3(span), rise_m: m3(rise), radius_m: m3(Rr), section_m: [m3(w), m3(section === 'round' ? w : d)] };
  } else {
    const r = numL(a.r, 6 * U, 'r', { gt: 0 }), A = arcOf(a.arc), full = fullArc(A);
    const w = numL(a.w, 0.35 * U, 'w', { gt: 0 }), h = numL(a.h, 0.45 * U, 'h', { gt: 0 });
    const pts = arcPts(r, A, arcSegs(r, ((A[1] - A[0]) * Math.PI) / 180, a.segments)).map((p) => P3(p));
    const sec = section === 'round' ? circle2(w / 2, 12) : rrect(w, h, er(E, Math.min(w, h), Math.min(w, h) * 0.12), 2);
    notes = vsweep(m, R.main, pts, () => sec, { closed: full }).notes;
    stats = { kind: full ? 'ring' : 'arc', r_m: m3(r), arc_deg: r3(A[1] - A[0]), section_m: [m3(w), m3(section === 'round' ? w : h)] };
  }
  m.bodyStats = { ...stats, triangles: m.triangles };
  if (notes.length) m.notes = notes;
  return finish(m, optNotes);
}

// ---------- colonnade ----------
/** One column at the origin (base at y 0, top at h): shaft taper | round | square, base, capital. */
function columnMesh(R, o) {
  const c = new Mesh(), cr = o.cr, h = o.h, sides = Math.max(8, Math.min(16, arcSegs(cr, 2 * Math.PI, o.segments)));
  const bh = o.base === 'none' ? 0 : Math.min(0.25 * U, h * 0.06), ch = o.capital === 'none' ? 0 : Math.min(0.35 * U, h * 0.08);
  if (o.shaft === 'square') {
    if (o.base !== 'none') beamBox(c, R.edge, [0, 0, 0], [0, bh, 0], cr * 3, cr * 3, [0, 0, 1]);
    beamBox(c, R.main, [0, bh, 0], [0, h - ch, 0], cr * 2, cr * 2, [0, 0, 1]);
    if (o.capital !== 'none') beamBox(c, R.main, [0, h - ch, 0], [0, h, 0], cr * 2.8, cr * 2.8, [0, 0, 1]);
    return c;
  }
  // round / tapered shaft: one closed solid of revolution (base, shaft, capital); square base or capital as boxes
  const top = o.shaft === 'taper' ? cr * 0.82 : cr, prof = [];
  if (o.base === 'round') prof.push([cr * 1.6, 0, R.edge], [cr * 1.45, bh / h, R.edge], [cr, bh / h, R.main]);
  else prof.push([cr, bh / h, R.main]);
  prof.push([top, (h - ch) / h, R.main]);
  if (o.capital === 'flare') prof.push([cr * 1.75, 1]);
  lathe(c, R.main, [0, 0, 0], [0, h, 0], prof, sides);
  if (o.base === 'square') beamBox(c, R.edge, [0, 0, 0], [0, bh, 0], cr * 3, cr * 3, [0, 0, 1]);
  if (o.capital === 'square') beamBox(c, R.main, [0, h - ch, 0], [0, h, 0], cr * 2.8, cr * 2.8, [0, 0, 1]);
  return c;
}
/** colonnade {path | r + arc, h?:4, count? | spacing?:3, column_r?:0.22, shaft?, base?, capital?, beam?:true, instanced?} */
export function colonnade(a, ctx) {
  const optNotes = check(a, 'colonnade'), E = edgesOf(a);
  const R = roles(a, ctx), m = new Mesh(), notes = [];
  const { pts, closed } = partPath(a, 'colonnade', () => ({ pts: [[-6 * U, 0, 0], [6 * U, 0, 0]], closed: false }), { segUsed: true });
  const h = numL(a.h, 4 * U, 'h', { gt: 0.3 * U }), cr = numL(a.column_r, 0.22 * U, 'column_r', { gt: 0 });
  const L = pathLength(pts, closed), sp = numL(a.spacing, 3 * U, 'spacing', { gt: 0 });
  const n = count(a.count, Math.max(closed ? 3 : 2, Math.round(L / sp) + (closed ? 0 : 1)), 1, 1000, 'count');
  const o = { cr, h, segments: a.segments, shaft: oneOf(a.shaft, 'taper', ['taper', 'round', 'square'], 'shaft'), base: oneOf(a.base, 'round', ['round', 'square', 'none'], 'base'), capital: oneOf(a.capital, 'flare', ['flare', 'square', 'none'], 'capital') };
  const at = Array.from({ length: n }, (_, k) => pointAt(pts, closed, closed ? (k * L) / n : n === 1 ? L / 2 : (k * L) / (n - 1)).p);
  const proto = columnMesh(R, o);
  const each = proto.triangles;
  members(m, proto, at, !!a.instanced, 'column');
  const beam = a.beam !== false;
  const bw = numL(a.beam_w, Math.max(cr * 2.4, 0.4 * U), 'beam_w', { gt: 0 }), bh = numL(a.beam_h, 0.45 * U, 'beam_h', { gt: 0 });
  if (beam) {
    const top = pts.map((p) => [p[0], p[1] + h, p[2]]);
    { const rb = er(E, Math.min(bw, bh), Math.min(bw, bh) * 0.15); notes.push(...vsweep(m, R.main, top, () => rrect(bw, bh, rb, 2, bh / 2), { closed, soft: rb }).notes); }
  }
  m.bodyStats = { kind: 'colonnade', columns: n, spacing_m: m3(closed ? L / n : n > 1 ? L / (n - 1) : 0), h_m: m3(h + (beam ? bh : 0)), column: { r_m: m3(cr), triangles_each: each }, beam, triangles: tris(m), ...(a.instanced ? { instanced: [{ member: 'column', copies: n, triangles_each: each }] } : {}) };
  if (notes.length) m.notes = notes;
  return finish(m, optNotes);
}

// ---------- canopy_roof ----------
/** Shell section (CCW): an arched band of width w, thickness th, rise, rolled edges of radius roll. */
function shellSection(w, th, rise, roll, bank, nX = 12, nE = 4) {
  const ht = (x) => { const q = Math.min(1, Math.abs((2 * x) / w)); const e = q < 0.7 ? 0 : ((q - 0.7) / 0.3) ** 2 * (3 - 2 * ((q - 0.7) / 0.3)); return th / 2 + (Math.max(th / 2, roll) - th / 2) * e; };
  const c = (x) => rise * (1 - ((2 * x) / w) ** 2);
  const re = Math.max(th / 2, roll), pts = [];
  for (let k = 0; k <= nX; k++) { const x = w / 2 - (w * k) / nX; pts.push([x, c(x) + ht(x)]); }
  for (let k = 1; k < nE; k++) { const t = Math.PI / 2 + (Math.PI * k) / nE; pts.push([-w / 2 + re * Math.cos(t), re * Math.sin(t)]); }
  for (let k = 0; k <= nX; k++) { const x = -w / 2 + (w * k) / nX; pts.push([x, c(x) - ht(x)]); }
  for (let k = 1; k < nE; k++) { const t = -Math.PI / 2 + (Math.PI * k) / nE; pts.push([w / 2 + re * Math.cos(t), re * Math.sin(t)]); }
  if (!bank) return pts;
  const cb = Math.cos(bank * D2R), sb = Math.sin(bank * D2R);
  return pts.map(([x, y]) => [x * cb - y * sb, x * sb + y * cb]);
}
/**
 * canopy_roof {span?:12, h?:4 | path | r + arc, width?, thickness?:0.2, rise?, camber?, bow?, taper?:0.55,
 * roll?, bank?, end?:round|cut, ribs?, rib_every?:3, supports?:masts|columns|none, side?, support_every?:2,
 * panels?:solid|glass, underside?}
 */
export function canopy_roof(a, ctx) {
  const optNotes = check(a, 'canopy_roof'), E = edgesOf(a);
  if (a.bevel !== undefined) optNotes.push('bevel: a canopy_roof has no square edge to bevel (the shell rim is the rolled edge, roll sets it; ribs and masts are round)');
  const R = roles(a, ctx), m = new Mesh(), notes = [];
  const span = numL(a.span, 12 * U, 'span', { gt: 0 }), h = numL(a.h, 4 * U, 'h', { min: 0 });
  let pts, closed = false;
  if (a.path !== undefined || a.r !== undefined) {
    ({ pts, closed } = partPath(a, 'canopy_roof'));
    if (a.r !== undefined) { const cam = numL(a.camber, 0, 'camber'); pts = pts.map((p, i) => [p[0], h + cam * Math.sin((Math.PI * i) / Math.max(1, pts.length - 1)), p[2]]); }
  } else {
    const cam = numL(a.camber, span * 0.1, 'camber'), bow = numL(a.bow, span * 0.15, 'bow');
    ({ pts } = pathPts([[-span / 2, h, 0], [0, h + cam, -bow], [span / 2, h, 0]], 'path', { segments: a.segments }));
  }
  if (closed) throw new Error('canopy_roof: the path must be open (a full 360 ring canopy: two canopies of 180, or a platform ring with a colonnade)');
  const L = pathLength(pts, false), Lp = pts.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - pts[i - 1][0], p[2] - pts[i - 1][2]) : 0), 0);
  const width = numL(a.width, Math.max(3 * U, Math.min(8 * U, Lp * 0.4)), 'width', { gt: 0 });
  const th = numL(a.thickness, 0.2 * U, 'thickness', { gt: 0 }), rise = numL(a.rise, width * 0.1, 'rise', { min: 0 });
  const roll = numL(a.roll, th * 0.85, 'roll', { min: 0 }), taper = num(a.taper, 0.55, 'taper', { min: 0.05, max: 1 }), bank = num(a.bank, 0, 'bank', { min: -60, max: 60 });
  const end = oneOf(a.end, 'round', ['round', 'cut'], 'end');
  const glass = oneOf(a.panels, 'solid', ['solid', 'glass'], 'panels') === 'glass';
  const n = pts.length, sOf = (i) => i / (n - 1);
  const wAt = (s) => width * (taper + (1 - taper) * Math.sin(Math.PI * s));
  const sm = new Mesh();
  const shellTh = glass ? Math.min(th, 0.06 * U) : th;
  // stations: the path plus, for round ends, a quarter circle in plan beyond each end (the width closes to 8 %)
  const K = end === 'round' ? 5 : 0, st = [];
  const T0 = norm(sub(pts[1], pts[0])), T1 = norm(sub(pts[n - 1], pts[n - 2]));
  for (let k = K; k >= 1; k--) { const t = (k / K) * (Math.PI / 2) * 0.95; st.push({ p: sub(pts[0], mul(T0, (wAt(0) / 2) * Math.sin(t))), w: wAt(0) * Math.cos(t) }); }
  pts.forEach((p, i) => st.push({ p, w: wAt(sOf(i)) }));
  for (let k = 1; k <= K; k++) { const t = (k / K) * (Math.PI / 2) * 0.95; st.push({ p: add(pts[n - 1], mul(T1, (wAt(1) / 2) * Math.sin(t))), w: wAt(1) * Math.cos(t) }); }
  // with an accent roll tube the shell edge stays thin (the tube is the rolled edge; two bulbs would fight in depth)
  const rollAt = () => shellTh / 2;
  notes.push(...vsweep(sm, glass ? R.glassTex : R.main, st.map((x) => x.p), (i) => shellSection(st[i].w, shellTh, rise * (st[i].w / width), rollAt(st[i].w), bank), {}).notes);
  if (glass) addGlass(m, sm, ctx);
  else {
    // the underside takes its own colour (a warm or teal soffit under a white roof)
    const under = ctx.tex(a.underside ?? ARCH_COLORS.underside);
    moveFaces(sm, (g, f) => f.n[1] < -0.3, under);
    m.add(sm);
  }
  // frame along the path (station -> point, lateral, local section x / y -> world)
  const fr = (s) => { const q = pointAt(pts, false, s * L); let S = cross(Y, q.T); S = len(S) > 1e-9 ? norm(S) : [1, 0, 0]; return { p: q.p, S, T: q.T }; };
  const cb = Math.cos(bank * D2R), sbk = Math.sin(bank * D2R);
  const W = (f, x, y) => add(f.p, add(mul(f.S, x * cb - y * sbk), mul(Y, x * sbk + y * cb)));
  const yLow = (s, x) => { const w = wAt(s), rs = rise * (w / width); return rs * (1 - ((2 * x) / w) ** 2) - shellTh / 2; };
  // edge rolls (accent) along both edges, round ends included; edge beams of the glass panels
  const sideOf = (i) => { const a0 = st[Math.max(0, i - 1)].p, b0 = st[Math.min(st.length - 1, i + 1)].p; const S = cross(Y, norm(sub(b0, a0))); return len(S) > 1e-9 ? norm(S) : [1, 0, 0]; };
  const edgeLine = (side) => st.map((x, i) => add(x.p, add(mul(sideOf(i), ((side * x.w) / 2) * cb), mul(Y, ((side * x.w) / 2) * sbk))));
  const rollR = glass ? Math.max(roll, 0.08 * U) : roll * 1.04;
  // one closed tube round the whole edge: along one side, across the end, back along the other
  if (glass || roll > th / 2 + 1e-6) {
    const loop = [...edgeLine(1), ...edgeLine(-1).reverse()], rr = Math.min(rollR, Math.max(0.03 * U, Math.min(...st.map((x) => x.w)) * 0.45));
    notes.push(...vsweep(m, glass ? R.main : R.accent, loop.filter((p, i) => len(sub(p, loop[(i + 1) % loop.length])) > 1e-6), () => circle2(rr, 10), { closed: true }).notes);
  }
  // ribs under the shell
  const ribEvery = numL(a.rib_every, glass ? 1.5 * U : 3 * U, 'rib_every', { gt: 0.3 * U });
  const nR = count(a.ribs, Math.max(2, Math.round(L / ribEvery)), 0, 400, 'ribs');
  const rw = 0.14 * U, rh = numL(a.rib_h, 0.28 * U, 'rib_h', { gt: 0 });
  const ribS = Array.from({ length: nR }, (_, k) => (nR === 1 ? 0.5 : 0.06 + (0.88 * k) / (nR - 1)));
  for (const s of ribS) {
    const f = fr(s), w = wAt(s) * 0.92, K = 10;
    const rp = Array.from({ length: K + 1 }, (_, j) => { const x = -w / 2 + (w * j) / K; return W(f, x, yLow(s, x) - rh / 2 + 0.01 * U); });
    notes.push(...frameSweep(m, R.main, framesFor(rp, Y), rrect(rw, rh, rw * 0.3, 1)));
  }
  // supports from the ground (y 0) to the rib underside
  const sup = oneOf(a.supports, 'masts', ['masts', 'columns', 'none'], 'supports');
  const side = oneOf(a.side, width > 7 * U ? 'both' : 'center', ['center', 'both', 'left', 'right'], 'side');
  const every = count(a.support_every, 2, 1, 100, 'support_every');
  let nSup = 0;
  if (sup !== 'none' && nR) {
    const pick = ribS.map((s, k) => ({ s, k })).filter(({ k }) => k % every === 0 || k === nR - 1);
    for (const { s } of pick) {
      const f = fr(s), w = wAt(s);
      const xs = side === 'center' ? [0] : side === 'both' ? [-0.3 * w, 0.3 * w] : [side === 'left' ? -0.3 * w : 0.3 * w];
      for (const x of xs) {
        const top = W(f, x, yLow(s, x) - rh), foot = [top[0], 0, top[2]];
        if (top[1] < 0.6 * U) { notes.push(`support at ${r3(s)} along the canopy skipped: the roof is only ${bevelFmt(top[1])} above the ground there`); continue; }
        const Lm = top[1] + 0.02 * U, q = (v) => v / Lm, end = [top[0], Lm, top[2]];
        if (sup === 'masts') lathe(m, R.main, foot, end, [[0.3 * U, 0, R.edge], [0.22 * U, q(0.3 * U), R.edge], [0.16 * U, q(0.3 * U), R.main], [0.11 * U, q(Lm - 0.35 * U), R.main], [0.22 * U, 1]], 12);
        else lathe(m, R.main, foot, end, [[0.38 * U, 0, R.edge], [0.34 * U, q(0.25 * U), R.edge], [0.24 * U, q(0.25 * U), R.main], [0.24 * U, 1]], 14);
        nSup++;
      }
    }
  }
  let maxY = -Infinity;
  for (const p of pts) maxY = Math.max(maxY, p[1]);
  m.bodyStats = { kind: 'canopy_roof', length_m: m3(L), width_m: m3(width), top_m: m3(maxY + rise + th), clear_m: m3(Math.min(...pts.map((p) => p[1])) - th), panels: glass ? 'glass' : 'solid', ribs: nR, supports: nSup, triangles: m.triangles };
  if (notes.length) m.notes = [...new Set(notes)];
  return finish(m, optNotes);
}

// ---------- curved_wall ----------
/** curved_wall {path | r + arc | length?, h?:3.5, thickness?:0.3, windows?:[[from, to], ..]|false, mullion_every?:1.5, mullion_w?:0.08, coping?:true} */
export function curved_wall(a, ctx) {
  const optNotes = check(a, 'curved_wall'), E = edgesOf(a);
  const R = roles(a, ctx), m = new Mesh(), gm = new Mesh(), notes = [];
  const len0 = numL(a.length, 8 * U, 'length', { gt: 0 });
  const { pts, closed } = partPath(a, 'curved_wall', () => ({ pts: [[-len0 / 2, 0, 0], [len0 / 2, 0, 0]], closed: false }), { noCross: true });
  const h = numL(a.h, 3.5 * U, 'h', { gt: 0.2 * U }), th = numL(a.thickness, 0.3 * U, 'thickness', { gt: 0 });
  let bands;
  if (a.windows === false || (Array.isArray(a.windows) && !a.windows.length)) bands = [];
  else if (a.windows === undefined || a.windows === true) bands = h > 2.4 * U ? [[0.9 * U, h - 0.6 * U]] : [];
  else {
    const raw = Array.isArray(a.windows) && a.windows.length === 2 && a.windows.every((x) => typeof x === 'number') ? [a.windows] : a.windows;
    if (!Array.isArray(raw) || raw.some((b) => !Array.isArray(b) || b.length !== 2 || b.some((x) => !Number.isFinite(Number(x))))) throw new Error('curved_wall windows must be [[from, to], ..] heights of glass bands (e.g. [[0.9, 2.9]]), true (one default band) or false');
    bands = raw.map((b) => [Number(b[0]), Number(b[1])]).sort((p, q) => p[0] - q[0]);
    for (const [i, [y0, y1]] of bands.entries()) {
      if (!(y1 - y0 > 0.1 * U) || y0 < 0.05 * U || y1 > h - 0.05 * U) throw new Error(`curved_wall windows[${i}] [${bevelFmt(y0)}, ${bevelFmt(y1)}] must lie inside the wall (0.05 m above the base to 0.05 m under the top ${bevelFmt(h)}) and be taller than 0.1 m`);
      if (i && y0 < bands[i - 1][1] + 0.05 * U) throw new Error(`curved_wall windows[${i}] overlaps the band under it (leave 0.05 m of wall between bands)`);
    }
  }
  const rect = (x0, x1, y0, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  // solid wall between the bands, glass inside them
  let y = 0;
  for (const [y0, y1] of [...bands, [h, h]]) {
    if (y0 - y > 1e-6) { const rw2 = Math.min(er(E, th, 0.03 * U), th * 0.3, (y0 - y) * 0.2); notes.push(...vsweep(m, R.main, pts, () => rrect(th, y0 - y, rw2, 2, (y + y0) / 2), { closed, soft: rw2 }).notes); }
    if (y1 > y0) vsweep(gm, R.glassTex, pts, () => rect(-0.015 * U, 0.015 * U, y0, y1), { closed });
    y = y1;
  }
  // mullions
  const L = pathLength(pts, closed);
  const me = numL(a.mullion_every, 1.5 * U, 'mullion_every', { gt: 0.2 * U }), mw = numL(a.mullion_w, 0.08 * U, 'mullion_w', { gt: 0 });
  let nM = 0;
  if (bands.length) {
    const nn = Math.max(1, Math.round(L / me));
    const st = Array.from({ length: closed ? nn : nn + 1 }, (_, k) => (k * L) / nn);
    for (const s of st) {
      const q = pointAt(pts, closed, s), S = norm(cross(Y, q.T)), T = norm([q.T[0], 0, q.T[2]]);
      const sIn = !closed && (s < 1e-6 || s > L - 1e-6) ? (s < 1e-6 ? mw / 2 : -mw / 2) : 0;
      const p = add(q.p, mul(T, sIn));
      // chamfered mullion (no razor edge): profile across the wall (S, up), thickness mw along the wall
      for (const [y0, y1] of bands) { prism2d(m, R.dark, rect(-th * 0.35, th * 0.35, y0, y1), p, S, T, mw, Math.min(er(E, mw, 0.02 * U), mw * 0.25)); nM++; }
    }
  }
  if (a.coping !== false) { const cw = th / 2 + 0.04 * U; const rc = er(E, 0.12 * U, 0.03 * U); notes.push(...vsweep(m, R.edge, pts, () => rrect(2 * cw, 0.12 * U, rc, 2, h + 0.06 * U), { closed, soft: rc }).notes); }
  addGlass(m, gm, ctx);
  m.bodyStats = { kind: 'curved_wall', length_m: m3(L), h_m: m3(h), ...(a.coping !== false ? { coping_m: 0.12, top_m: m3(h + 0.12 * U) } : {}), thickness_m: m3(th), window_bands_m: bands.map(([p, q]) => [m3(p), m3(q)]), mullions: nM, closed, triangles: m.triangles };
  if (notes.length) m.notes = [...new Set(notes)];
  return finish(m, optNotes);
}

// ---------- glass_tower ----------
/** glass_tower {plan?:round|square|rounded_square|oval|custom, w?:8, d?, h?:30, points?, floor_h?:3.6, glass_ratio?:0.72, slab?:0.2, taper?:1, twist?, setbacks?:[[at, scale]], crown?:ring|spire|cornice|none, fins?, core?:true} */
export function glass_tower(a, ctx) {
  const optNotes = check(a, 'glass_tower'), E = edgesOf(a);
  const R = roles(a, ctx), m = new Mesh(), gm = new Mesh(), notes = [];
  const plan = oneOf(a.plan, a.points !== undefined ? 'custom' : 'round', ['round', 'square', 'rounded_square', 'oval', 'custom'], 'plan');
  const w = numL(a.w, 8 * U, 'w', { gt: 0 }), d = numL(a.d, plan === 'oval' ? w * 0.7 : w, 'd', { gt: 0 }), H = numL(a.h, 30 * U, 'h', { gt: U });
  let base;
  if (plan === 'round') base = arcPts(w / 2, [0, 360], arcSegs(w / 2, 2 * Math.PI, a.segments));
  else if (plan === 'oval') base = ellipsePts(w / 2, d / 2, a.segments);
  else if (plan === 'square') base = roundRectPts(w, d, Math.min(w, d) * 0.04, a.segments);
  else if (plan === 'rounded_square') base = roundRectPts(w, d, Math.min(w, d) * 0.22, a.segments);
  else { const c = customLoop(a.points, a, 'points'); base = c.loop; notes.push(...c.notes); }
  const C = centroid2(base);
  base = base.map((p) => [p[0] - C[0], p[1] - C[1]]);
  const fh0 = numL(a.floor_h, 3.6 * U, 'floor_h', { gt: 0.5 * U }), nf = Math.max(1, Math.round(H / fh0)), fh = H / nf;
  const gr = num(a.glass_ratio, 0.72, 'glass_ratio', { min: 0.1, max: 0.95 }), sb = fh * (1 - gr), e = numL(a.slab, 0.2 * U, 'slab', { min: 0 });
  const taper = num(a.taper, 1, 'taper', { min: 0.2, max: 2 }), twist = num(a.twist, 0, 'twist', { min: -720, max: 720 });
  const setbacks = (a.setbacks === undefined ? [] : Array.isArray(a.setbacks) ? a.setbacks : null);
  if (!setbacks || setbacks.some((x) => !Array.isArray(x) || x.length !== 2 || !(Number(x[0]) > 0 && Number(x[0]) < 1) || !(Number(x[1]) > 0.2 && Number(x[1]) <= 1))) throw new Error('glass_tower setbacks must be [[at, scale], ..]: at = fraction of the height (0..1), scale = 0.2..1 of the plan below (e.g. [[0.6, 0.8]])');
  const sbFloor = setbacks.map(([t, k]) => [Math.max(1, Math.min(nf - 1, Math.round(Number(t) * nf))), Number(k)]);
  const scaleAt = (y, floor) => { let s = 1 + (taper - 1) * (y / H); for (const [f, k] of sbFloor) if (floor >= f) s *= k; return s; };
  const loopAt = (y, floor, out) => {
    const s = scaleAt(y, floor), tw = (twist * y * D2R) / H, c = Math.cos(tw), sn = Math.sin(tw);
    const L = base.map(([x, z]) => [(x * c - z * sn) * s, (x * sn + z * c) * s]);
    return out ? offsetLoops([L], -out)[0] : L;
  };
  // stack bottom-up: slab (out e) then glass (out 0) per floor; texUp = the band up to the next row
  const Lb = [], texUp = [];
  const push = (y, floor, out, texToNext) => { Lb.push([-out, y, floor]); texUp.push(texToNext); };
  for (let f = 0; f < nf; f++) {
    const y0 = f * fh;
    push(y0, f, e, R.main); push(y0 + sb, f, e, R.main); push(y0 + sb, f, 0, R.glassTex); push(y0 + fh, f, 0, R.main);
  }
  const crown = oneOf(a.crown, 'ring', ['ring', 'spire', 'cornice', 'none'], 'crown');
  const ce = crown === 'cornice' ? e * 2.5 + 0.3 * U : e, rt = crown === 'cornice' ? sb * 1.6 : sb;
  push(H, nf - 1, ce, R.main); push(H + rt, nf - 1, ce, R.main);
  // top-first profile [inset (- out), y, band texture down to the next row, floor]; the slab and roof edges
  // are rounded (soft edges), a short run inward on the roof rounds the roof edge too
  let prof = Lb.map((L, i) => [L[0], L[1], texUp[i - 1] ?? R.main, L[2]]).reverse();
  for (let i = 0; i < prof.length; i++) prof[i][2] = texUp[Lb.length - 2 - i] ?? R.main;
  const rf = Math.min(er(E, e, 0.06 * U), e * 0.45, sb * 0.3);
  prof.unshift([prof[0][0] + 3 * rf, prof[0][1], R.main, prof[0][3]]);
  const convexAt = prof.map((B, i) => { if (!i || i === prof.length - 1) return false; const A = prof[i - 1], C = prof[i + 1], d1 = [A[0] - B[0], B[1] - A[1]], d2 = [B[0] - C[0], C[1] - B[1]]; return d1[0] * d2[1] - d1[1] * d2[0] < -1e-9; });
  prof = filletPts(prof, convexAt.flatMap((c, i) => (c ? [i] : [])), rf, 2);
  const layers = prof.map(([o, y, tex, floor]) => ({ y, loops: [loopAt(y, floor, -o)], tex }));
  const body = new Mesh();
  layeredSolid(body, layers, { top: R.main, bottom: R.main });
  for (const [k, g] of body.groups) { if (g.tex === R.glassTex) { const gg = new Mesh(); gg.groups.set(k, g); addGlass(m, gg, ctx); } else { const gg = new Mesh(); gg.groups.set(k, g); m.add(gg); } }
  // opaque core so the glass reads with depth
  if (a.core !== false) {
    let smin = Infinity;
    for (let f = 0; f < nf; f++) smin = Math.min(smin, scaleAt(f * fh, f), scaleAt((f + 1) * fh, f));
    const core = base.map(([x, z]) => [x * smin * 0.55, z * smin * 0.55]);
    if (Math.abs(twist) < 1e-6) layeredSolid(m, [{ y: H - 0.05 * U, loops: [core], tex: R.dark }, { y: 0.05 * U, loops: [core] }], { top: R.dark, bottom: R.dark });
    else notes.push('core: left out on a twisted tower (it would show through the turning glass)');
  }
  const topY = H + rt, topLoop = loopAt(H, nf - 1, 0), tb = bbox2(topLoop);
  if (crown === 'ring') {
    const rr = Math.max(tb.w, tb.d) / 2 * 0.95, yR = topY + Math.max(1.5 * U, H * 0.05);
    vsweep(m, R.accent, arcPts(rr, [0, 360], arcSegs(rr, 2 * Math.PI, a.segments)).map((p) => P3(p, yR)), () => rrect(0.5 * U, 0.3 * U, 0.08 * U, 2), { closed: true });
    for (let k = 0; k < 4; k++) { const an = (k * Math.PI) / 2 + Math.PI / 4; beamBox(m, R.main, [rr * Math.cos(an) * 0.98, topY - 0.01 * U, rr * Math.sin(an) * 0.98], [rr * Math.cos(an) * 0.98, yR, rr * Math.sin(an) * 0.98], 0.18 * U, 0.18 * U, [0, 0, 1]); }
  } else if (crown === 'spire') {
    const sr = Math.max(0.15 * U, Math.min(tb.w, tb.d) * 0.06);
    const Ls = 1.21 * U + H * 0.22, q = 1.21 * U / Ls;
    lathe(m, R.main, [0, topY - 0.01 * U, 0], [0, topY - 0.01 * U + Ls, 0], [[sr * 2.2, 0, R.main], [sr * 1.6, q, R.main], [sr, q, R.accent], [0, 1]], 12);
  }
  // fins up the facade
  const nFin = count(a.fins, 0, 0, 64, 'fins');
  if (nFin) {
    const fd = numL(a.fin_depth, 0.5 * U, 'fin_depth', { gt: 0 }), Mb = base.length;
    for (let k = 0; k < nFin; k++) {
      const j = Math.round((k * Mb) / nFin) % Mb, fp = [];
      for (let f = 0; f <= nf; f++) {
        const y = Math.min(H, f * fh), L = loopAt(y, Math.min(f, nf - 1), 0), p = L[j], q = L[(j + 1) % Mb], r = L[(j - 1 + Mb) % Mb];
        const t2 = [q[0] - r[0], q[1] - r[1]], tl = Math.hypot(t2[0], t2[1]) || 1, o2 = [t2[1] / tl, -t2[0] / tl];
        fp.push([p[0] + o2[0] * (e + fd / 2), y, p[1] + o2[1] * (e + fd / 2)]);
      }
      const o0 = norm([fp[0][0], 0, fp[0][2]], [1, 0, 0]);
      notes.push(...frameSweep(m, R.main, framesFor(fp, o0), rrect(0.16 * U, fd, 0.04 * U, 1)));
    }
  }
  m.bodyStats = { kind: 'glass_tower', plan, h_m: m3(topY), floors: nf, floor_m: m3(fh), glass_ratio: gr, base_m: [m3(bbox2(base).w), m3(bbox2(base).d)], top_m: [m3(tb.w), m3(tb.d)], crown, fins: nFin, triangles: m.triangles };
  if (notes.length) m.notes = [...new Set(notes)];
  return finish(m, optNotes);
}

/**
 * Level walk pads (0.75 m deep, just over the capsule's width) just beyond both ends of a path, at the end heights:
 * a ramp or stair then overlaps the walk area of the deck it lands on. ends: 'both' | 'start' | 'end'.
 */
function endPads(pts, w, room, ends = 'both') {
  const out = [], D = 0.75 * U;
  const pad = (p, q) => { const T = norm([p[0] - q[0], 0, p[2] - q[2]]); return walkQuad(p, add(p, mul(T, D)), w, room); };
  if (ends !== 'end') out.push(pad(pts[0], pts.find((x) => Math.hypot(x[0] - pts[0][0], x[2] - pts[0][2]) > 1e-6) ?? pts[1]));
  if (ends !== 'start') { const e = pts[pts.length - 1]; out.push(pad(e, [...pts].reverse().find((x) => Math.hypot(x[0] - e[0], x[2] - e[2]) > 1e-6) ?? pts[pts.length - 2])); }
  return out;
}

// ---------- ramp_path ----------
/** ramp_path {path | length?:6 + rise?:0.5, w?:2, thickness?:0.3, base?:auto|span, kerbs?, railing?:none|both|left|right, walkable?:true} */
export function ramp_path(a, ctx) {
  const optNotes = check(a, 'ramp_path'), E = edgesOf(a);
  const R = roles(a, ctx), m = new Mesh(), notes = [];
  const Ln = numL(a.length, 6 * U, 'length', { gt: 0 }), rise = numL(a.rise, 0.5 * U, 'rise');
  const { pts } = partPath(a, 'ramp_path', () => ({ pts: [[0, 0, 0], [0, rise, Ln]], closed: false }));
  if (a.r !== undefined) { const ri = numL(a.rise, 0.5 * U, 'rise'); pts.forEach((p, i) => { p[1] = (ri * i) / (pts.length - 1); }); }
  const w = numL(a.w, 2 * U, 'w', { gt: 0.3 * U }), th = numL(a.thickness, 0.3 * U, 'thickness', { gt: 0 });
  // the deck: full thickness in the middle, tapering to a thin foot at both ends (the foot sits on the deck
  // it starts from instead of sinking into it; the underside reads as a shaped span, not a slab)
  const Lr = pathLength(pts, false), nd = Math.max(2, Math.ceil(Lr / (0.5 * U))), te = Math.min(th, 0.05 * U), Lf = Math.min(2 * U, Lr / 3);
  const yAt = (sv) => pointAt(pts, false, sv).p[1];
  // the foot: thin (te) for its first and last 0.75 m (where it laps onto a deck), then thickening
  const foot = Math.min(0.75 * U, Lr / 6);
  const thAt = (sv) => { const f = Math.max(0, Math.min(1, (Math.min(sv, Lr - sv) - foot) / Math.max(1e-9, Lf))); return te + (th - te) * Math.sin((f * Math.PI) / 2); };
  // base "auto": where the underside is lower than a walking head over the low end's level (2.1 m), the
  // ramp is solid down to that level (nobody can stand under it there, so it reads as a plinth, not a
  // slab), with a plumb step where the open span starts; "span" keeps the thin tapered span all the way
  const rbase = oneOf(a.base, 'auto', ['auto', 'span'], 'base'), yLow = Math.min(yAt(0), yAt(Lr));
  const filled = (sv) => rbase === 'auto' && yAt(sv) - thAt(sv) - yLow < 2.1 * U;
  // runs of stations that are all filled or all open, each swept as its own closed piece; neighbouring
  // runs meet at the exact switch point (a plumb step between the plinth and the span)
  const sv0 = Array.from({ length: nd + 1 }, (_, k) => (k * Lr) / nd), runs = [[]];
  for (let k = 0; k <= nd; k++) {
    runs[runs.length - 1].push({ s: sv0[k], fill: filled(sv0[k]) });
    if (k < nd && filled(sv0[k]) !== filled(sv0[k + 1])) {
      let lo = sv0[k], hi = sv0[k + 1];
      for (let it = 0; it < 30; it++) { const mid = (lo + hi) / 2; if (filled(mid) === filled(lo)) lo = mid; else hi = mid; }
      const cs = (lo + hi) / 2, f0 = filled(sv0[k]);
      runs[runs.length - 1].push({ s: cs, fill: f0 });
      runs.push([{ s: cs, fill: !f0 }]);
    }
  }
  for (const run0 of runs) {
    // stations closer than 1 cm to the next are dropped (the switch point stays)
    const run = run0.filter((q, i) => i === run0.length - 1 || run0[i + 1].s - q.s > 0.01 * U);
    if (run.length < 2) continue;
    const dp = run.map((q) => pointAt(pts, false, q.s).p);
    const depthAt = (i) => { const q = run[i], tk = thAt(q.s); return q.fill ? Math.max(tk, dp[i][1] - yLow + 0.02 * U) : tk; };
    notes.push(...vsweep(m, R.main, dp, (i) => { const tk = depthAt(i); return rrect(w, tk, Math.min(er(E, th, 0.05 * U), tk * 0.3), 2, -tk / 2); }, { soft: Math.min(er(E, th, 0.05 * U), te * 0.4) }).notes);
  }
  let maxSlope = 0;
  for (let i = 1; i < pts.length; i++) { const dy = pts[i][1] - pts[i - 1][1], dh = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][2] - pts[i - 1][2]); if (dh > 1e-9) maxSlope = Math.max(maxSlope, Math.atan2(Math.abs(dy), dh) / D2R); }
  if (maxSlope > 15) notes.push(`steepest part ${r3(maxSlope)} deg: steep for a walkway (games keep ramps under 15 deg, accessible ramps under 5). Fix: a longer path or stair_path`);
  const lat = (p, i, off) => { const a0 = pts[Math.max(0, i - 1)], b0 = pts[Math.min(pts.length - 1, i + 1)], S = norm(cross(Y, norm(sub(b0, a0)))); return add(p, mul(S, off)); };
  if (a.kerbs) for (const sd of [1, -1]) notes.push(...vsweep(m, R.edge, pts.map((p, i) => lat(p, i, sd * (w / 2 - 0.1 * U))), () => rrect(0.2 * U, 0.14 * U, er(E, 0.14 * U, 0.03 * U), 2, 0.05 * U), { soft: er(E, 0.14 * U, 0.03 * U) }).notes);
  const rail = a.railing === true ? 'both' : oneOf(a.railing, 'none', ['none', 'both', 'left', 'right'], 'railing');
  if (rail !== 'none') for (const sd of rail === 'both' ? [1, -1] : rail === 'right' ? [1] : [-1]) railingInto(m, roles({ ...a, color: a.rail_color ?? ARCH_COLORS.metal }, ctx), ctx, pts.map((p, i) => lat(p, i, sd * (w / 2 - (a.kerbs ? 0.1 : 0.08) * U))), false, railOpts(a));
  if (a.walkable !== false) {
    const L = pathLength(pts, false), nq = Math.max(1, Math.round(L / (2 * U)));
    m.markers = Array.from({ length: nq }, (_, k) => walkQuad(pointAt(pts, false, (k * L) / nq).p, pointAt(pts, false, ((k + 1) * L) / nq).p, w - 0.2 * U, 'ramp'));
    // both ends run 0.35 m onto what the ramp meets (level), so the ramp joins the deck's walk areas
    m.markers.push(...endPads(pts, w - 0.2 * U, 'ramp'));
  }
  m.bodyStats = { kind: 'ramp_path', length_m: m3(pathLength(pts, false)), rise_m: m3(pts[pts.length - 1][1] - pts[0][1]), w_m: m3(w), max_slope_deg: r3(maxSlope), triangles: tris(m) };
  if (notes.length) m.notes = [...new Set(notes)];
  return finish(m, optNotes);
}

// ---------- stair_path ----------
export const STAIR_LIMITS = { riser: [0.1, 0.2], tread: [0.24, 0.45] };
/**
 * stair_path {path:[[x,y,z],..] (first y = bottom, last y = top) | r + arc + h (a curved flight round a
 * centre) | h (straight, along +z), w?:1.6, riser?:0.17, tread?:0.3, max_steps?:12, landing?, thickness?:0.2,
 * base?:auto|waist|solid, threshold?:true, railing?:both|left|right|none, walkable?:true}
 */
export function stair_path(a, ctx) {
  const optNotes = check(a, 'stair_path'), E = edgesOf(a);
  const R = roles(a, ctx), m = new Mesh(), notes = [];
  const w = numL(a.w, 1.6 * U, 'w', { gt: 0.5 * U });
  const rMax = numL(a.riser, 0.17 * U, 'riser', { gt: 0 }), tGoal = numL(a.tread, 0.3 * U, 'tread', { gt: 0 });
  const [rLo, rHi] = STAIR_LIMITS.riser.map((x) => x * U), [tLo, tHi] = STAIR_LIMITS.tread.map((x) => x * U);
  if (rMax < rLo || rMax > rHi) throw new Error(`stair_path riser ${bevelFmt(rMax)} is outside ${STAIR_LIMITS.riser.join('..')} m (comfortable steps: 0.15..0.18). Fix: riser:0.17`);
  if (tGoal < tLo || tGoal > tHi) throw new Error(`stair_path tread ${bevelFmt(tGoal)} is outside ${STAIR_LIMITS.tread.join('..')} m (comfortable: 0.28..0.32). Fix: tread:0.3`);
  const maxSteps = count(a.max_steps, 12, 3, 30, 'max_steps');
  // plan curve and total rise
  let plan, Lp, H, y0 = 0, planPts = null;
  if (a.path !== undefined || a.r !== undefined) {
    if (a.path !== undefined && a.r !== undefined) throw new Error('stair_path: give path or r + arc, not both');
    let P;
    if (a.path !== undefined) {
      P = pathPts(a.path, 'path', { curve: oneOf(a.curve, 'catmull', ['catmull', 'linear'], 'curve'), segments: a.segments }).pts;
      const first = a.path[0], last = a.path[a.path.length - 1];
      y0 = first.length === 3 ? Number(first[1]) : 0;
      H = (last.length === 3 ? Number(last[1]) : 0) - y0;
      if (a.h !== undefined) throw new Error('stair_path: with a path the rise is the height difference of its first and last points (y); drop h');
    } else {
      const r = numL(a.r, 0, 'r', { gt: 0 }), A = arcOf(a.arc ?? 90);
      if (fullArc(A)) throw new Error('stair_path arc must be under 360 degrees (a spiral of more than one turn: two stair_path parts)');
      P = arcPts(r, A, arcSegs(r, ((A[1] - A[0]) * Math.PI) / 180, a.segments)).map((p) => P3(p));
      H = numL(a.h, 0, 'h');
    }
    if (H < 0) { P = P.slice().reverse(); y0 += H; H = -H; notes.push('the path ran downhill: the stair was built from its low end'); }
    planPts = P.map((p) => [p[0], 0, p[2]]);
    const C = spineCurve(planPts, 'path');
    Lp = C.length;
    plan = (s) => { const q = C.at(Math.max(0, Math.min(1, s / Lp))); const t = Math.hypot(q.T[0], q.T[2]) || 1; return { p: [q.p[0], q.p[2]], t: [q.T[0] / t, q.T[2] / t] }; };
  } else {
    H = numL(a.h, 1.8 * U, 'h', { gt: 0 });
    if (a.segments !== undefined) throw new Error('stair_path: segments sets the count along a curve (r + arc, or a curved path); a stair from h alone is straight. Fix: drop segments');
    Lp = null;
  }
  if (!(H > 0.05 * U)) throw new Error('stair_path needs a height difference: the last path point higher than the first (path:[[0,0,0],[0,1.8,5]]), or h with r + arc');
  const n = Math.max(1, Math.ceil(H / rMax - 1e-9)), r = H / n;
  let flights = Math.ceil(n / maxSteps), nLand = flights - 1;
  let land = numL(a.landing, Math.max(w, 1.2 * U), 'landing', { gt: 0 });
  let t, topExtra = 0;
  if (Lp === null) { t = tGoal; Lp = n * t + nLand * land; plan = (s) => ({ p: [0, s], t: [0, 1] }); }
  else {
    t = (Lp - nLand * land) / n;
    if (t < tLo && nLand) { land = Math.max(0.9 * U, (Lp - n * tLo) / nLand); t = (Lp - nLand * land) / n; }
    if (t < tLo - 1e-6) throw new Error(`stair_path: the path is too short. ${n} steps of ${bevelFmt(r)} (rise ${bevelFmt(H)}) need at least ${bevelFmt(n * tLo + nLand * 0.9 * U)} of run (treads >= ${STAIR_LIMITS.tread[0]} m${nLand ? `, ${nLand} landing(s)` : ''}); the path is ${bevelFmt(Lp)}. Fix: lengthen the path, lower the rise, or riser up to ${STAIR_LIMITS.riser[1]}`);
    if (t > tHi) {
      // the path is longer than the steps need: treads at the goal, the rest as landings of at most
      // max(2 w, 2.5 m) (more flights), any remainder as a landing at the top
      t = tGoal;
      const flat = Lp - n * t, cap = Math.max(2 * w, 2.5 * U);
      const nl = Math.min(n - 1, Math.max(nLand, Math.ceil(flat / cap - 1e-9)));
      if (nl > 0) { flights = nl + 1; nLand = nl; land = Math.min(cap, flat / nl); topExtra = flat - nl * land; } else topExtra = flat;
      notes.push(`the path is longer than the steps need: treads kept at ${bevelFmt(t)}, ${nLand ? `${nLand} landing(s) of ${bevelFmt(land)}` : ''}${nLand && topExtra > 1e-6 ? ' and ' : ''}${topExtra > 1e-6 ? `${bevelFmt(topExtra)} of landing at the top` : ''}`);
    }
  }
  // flights of steps: split evenly
  const per = Array.from({ length: flights }, (_, f) => Math.floor(n / flights) + (f < n % flights ? 1 : 0));
  // side profile (s along the plan, y): sawtooth up, then the underside back down
  const top = [[0, 0]], nose = [];
  let s = 0, y = 0;
  const flightRuns = [];
  for (let f = 0; f < flights; f++) {
    const fs = s, fy = y;
    for (let q = 0; q < per[f]; q++) { top.push([s, y + r]); nose.push([s, y + r]); y += r; s += t; top.push([s, y]); }
    flightRuns.push({ s0: fs, y0: fy, s1: s, y1: y });
    if (f < flights - 1) { s += land; top.push([s, y]); flightRuns.push({ land: true, s0: s - land, s1: s, y }); }
  }
  if (topExtra > 0) { s += topExtra; top.push([s, y]); }
  const Lrun = s;
  const base = oneOf(a.base, 'auto', ['auto', 'waist', 'solid'], 'base');
  const wt = numL(a.thickness, 0.2 * U, 'thickness', { gt: 0 });
  const slope = Math.atan2(r, t), wv = Math.max(wt / Math.cos(slope), r + 0.05 * U);
  // the soffit: the nosing line lowered by the waist, flat under landings, never below the ground
  const noseY = (x) => {
    for (const fr of flightRuns) {
      if (fr.land) { if (x >= fr.s0 - 1e-9 && x <= fr.s1 + 1e-9) return fr.y; continue; }
      if (x >= fr.s0 - 1e-9 && x <= fr.s1 + 1e-9) return fr.y0 + r + ((x - fr.s0) / t) * r;
    }
    return y;
  };
  // the bottom chain (increasing s): ground, then the soffit up to the end face
  let bot;
  if (base === 'solid') bot = [[0, 0], [Lrun, 0], [Lrun, y - wt]];
  else {
    const sx = [...new Set(top.map((p) => p[0]))].sort((p, q) => p - q).filter((x) => x < Lrun - 1e-6);
    const soff = [...sx.map((x) => [x, Math.min(noseY(x), y) - wv]), [Lrun, y - wt]];
    const i = soff.findIndex((p) => p[1] > 1e-6);
    // where the underside meets the ground
    const xg = i <= 0 ? 0 : soff[i - 1][0] + ((soff[i][0] - soff[i - 1][0]) * (0 - soff[i - 1][1])) / (soff[i][1] - soff[i - 1][1]);
    bot = [[0, 0], ...(xg > 1e-6 ? [[xg, 0]] : []), ...soff.slice(Math.max(0, i)).filter((p) => p[0] > xg + 1e-6)];
    if (base === 'auto') {
      // the undercroft is closed where nobody could stand under the flight (soffit under 2.1 m): solid down
      // to the floor there, open (the waist) where the soffit clears a walking head
      const hc = 2.1 * U, k = bot.findIndex((p, j) => j > 0 && p[1] >= hc);
      if (k < 0) bot = [[0, 0], [Lrun, 0], [Lrun, y - wt]];
      else {
        const p = bot[k - 1], q = bot[k], xs = p[1] >= hc ? p[0] : p[0] + ((q[0] - p[0]) * (hc - p[1])) / (q[1] - p[1]);
        bot = [[0, 0], [xs, 0], [xs, hc], ...bot.slice(k).filter((b) => b[0] > xs + 1e-6)];
        if (bot[bot.length - 1][0] < Lrun - 1e-6) bot.push([Lrun, y - wt]);
      }
    }
  }
  // densify long runs so curved plans stay curved
  // plan resolution: 0.5 m steps, or from segments (per full turn of the plan) when given
  let dStep = 0.5 * U;
  if (a.segments !== undefined && planPts) { let turn = 0; for (let i = 1; i + 1 < planPts.length; i++) { const u = norm(sub(planPts[i], planPts[i - 1])), v = norm(sub(planPts[i + 1], planPts[i])); turn += Math.acos(Math.max(-1, Math.min(1, dot(u, v)))); } const ns = Math.max(2, Math.round((count(a.segments, 12, 3, 1024, 'segments') * Math.max(turn, 1e-3)) / (2 * Math.PI))); dStep = Math.max(0.02 * U, Lp / ns); }
  const densify = (C) => { const out = [C[0]]; for (let i = 1; i < C.length; i++) { const p = C[i - 1], q = C[i], nn = Math.max(1, Math.ceil(Math.abs(q[0] - p[0]) / dStep)); for (let j = 1; j <= nn; j++) out.push([p[0] + ((q[0] - p[0]) * j) / nn, p[1] + ((q[1] - p[1]) * j) / nn]); } return out.map(([x, yy]) => [Math.min(x, Lp), yy]); };
  const yOff = y0;
  const sm = new Mesh();
  // soft nosings: the convex riser-to-tread corners are rounded (2 cm)
  const noses = top.flatMap((p, i) => (i > 0 && i < top.length - 1 && Math.abs(top[i - 1][0] - p[0]) < 1e-9 && p[1] > top[i - 1][1] && top[i + 1][0] > p[0] ? [i] : []));
  chainsAlong(sm, () => R.main, densify(filletPts(top, noses, Math.min(er(E, r, 0.02 * U), r * 0.2, t * 0.1), 2)), densify(bot), plan, w);
  if (yOff) sm.transform(mT(0, yOff, 0));
  m.add(sm);
  // a threshold plate past the top step (0.5 m long, 12 mm thick, resting on the top step and the deck):
  // bridges a small gap to the deck the stair lands on
  const plate = a.threshold !== false;
  if (plate) {
    const fe = plan(Lp), A = [fe.p[0] - fe.t[0] * 0.05 * U, yOff + y, fe.p[1] - fe.t[1] * 0.05 * U], B = [fe.p[0] + fe.t[0] * 0.5 * U, yOff + y, fe.p[1] + fe.t[1] * 0.5 * U];
    vsweep(m, R.edge, [A, B], () => rrect(w, 0.012 * U, 0.005 * U, 1, 0.0065 * U), {});
  }
  // railings along the nosing line, posts standing on the treads
  const rail = a.railing === true ? 'both' : oneOf(a.railing, H > 0.6 * U ? 'both' : 'none', ['none', 'both', 'left', 'right'], 'railing');
  const surf = (x) => { for (const fr of flightRuns) { if (fr.land) { if (x >= fr.s0 - 1e-9 && x <= fr.s1 + 1e-9) return fr.y; continue; } if (x >= fr.s0 - 1e-9 && x < fr.s1 - 1e-9) return fr.y0 + r * (Math.floor((x - fr.s0) / t + 1e-9) + 1); } return y; };
  if (rail !== 'none') {
    const ro = railOpts(a);
    const st = [0, ...nose.map((p) => p[0]), ...flightRuns.flatMap((fr) => [fr.s0, fr.s1]), Lrun].sort((p, q) => p - q).filter((x, i, A) => i === 0 || x - A[i - 1] > 0.1 * U);
    for (const sd of rail === 'both' ? [1, -1] : rail === 'right' ? [1] : [-1]) {
      const off = sd * (w / 2 - 0.07 * U);
      const rp = st.map((x) => { const f = plan(Math.min(x, Lp)), rr = [f.t[1], -f.t[0]]; return [f.p[0] + rr[0] * off, yOff + Math.max(noseY(x), surf(x)), f.p[1] + rr[1] * off]; });
      const sOn = [0];
      for (let i = 1; i < rp.length; i++) sOn.push(sOn[i - 1] + len(sub(rp[i], rp[i - 1])));
      const xAt = (sv) => { let i = 1; while (i < sOn.length - 1 && sOn[i] < sv) i++; const f = (sv - sOn[i - 1]) / Math.max(1e-9, sOn[i] - sOn[i - 1]); return st[i - 1] + (st[i] - st[i - 1]) * Math.max(0, Math.min(1, f)); };
      railingInto(m, roles({ ...a, color: a.rail_color ?? ARCH_COLORS.metal }, ctx), ctx, rp, false, { ...ro, floor: (sv) => yOff + surf(xAt(sv)) });
    }
  }
  if (a.walkable !== false) {
    // the walk surface lies on the treads: a sloped area along the nosing line, 3 cm under it (so every
    // sample is just above a tread and under nothing), from half a tread before the first riser to the
    // last nosing; then a level area over the top step and onto what comes next
    const mk = [], ww = w - 0.2 * U, dip = Math.min(0.03 * U, r * 0.25);
    const pAt = (x) => { const c = Math.max(0, Math.min(Lp, x)), f = plan(c); return [f.p[0] + f.t[0] * (x - c), f.p[1] + f.t[1] * (x - c)]; };
    const at3 = (x, yy) => { const p = pAt(x); return [p[0], yOff + yy, p[1]]; };
    for (const fr of flightRuns) {
      if (fr.land) { mk.push(walkQuad(at3(fr.s0, fr.y), at3(fr.s1, fr.y), ww, 'stair_landing')); continue; }
      const nps = Math.round((fr.s1 - fr.s0) / t), xa = fr.s0 - t / 2, xb = fr.s0 + (nps - 1) * t;
      const line = (x) => fr.y0 + r + ((x - fr.s0) / t) * r - dip;
      if (xb > xa + 1e-6) {
        const nq = Math.max(1, Math.ceil((xb - xa) / (1.5 * U)));
        for (let q = 0; q < nq; q++) { const sa = xa + ((xb - xa) * q) / nq, sb2 = xa + ((xb - xa) * (q + 1)) / nq; mk.push(walkQuad(at3(sa, line(sa)), at3(sb2, line(sb2)), ww, 'stairs')); }
      }
      // the top step, level, running 0.7 m on past the flight (onto the landing or the deck above)
      const last = fr === flightRuns[flightRuns.length - 1];
      mk.push(walkQuad(at3(xb, fr.y1), at3((last ? Math.max(fr.s1, Lrun) : fr.s1) + 0.7 * U, fr.y1), ww, 'stairs'));
    }
    m.markers = mk;
  }
  m.bodyStats = { kind: 'stair_path', steps: n, riser_m: m3(r), tread_m: m3(t), flights, landings: nLand, ...(nLand ? { landing_m: m3(land) } : {}), rise_m: m3(H), run_m: m3(Lrun), w_m: m3(w), slope_deg: r3(slope / D2R), railing: rail, triangles: tris(m) };
  if (notes.length) m.notes = [...new Set(notes)];
  return finish(m, optNotes);
}

