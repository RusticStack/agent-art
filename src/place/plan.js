// Place blueprints (P1): the PLAN view of a blueprint. A model draws a place top-down in metres as typed zones
// (levels with heights, ramps, stairs, walls, railings, planters, water, walks, buildings, relief, markings, fills),
// placement points (trees, rocks, lights, props, models) and annotations (landmarks, sight lines); optional
// ELEVATION views give a wall its outline and openings. This file normalises and validates the plan and renders
// its sheet; src/place/build.js turns it into parts.
//
// blueprint.plan = {zones:[Zone..], points:[Point..], landmarks?:[{id, at, label?}], sights?:[{from, to}]}
// Plan points are [x, z] world metres (x right, z toward the viewer); the sheet draws +x right, +z down.
// blueprint.elevations = {"<wall zone id>": {paths:[Path (u = metres along the wall from its first point, v = height)]}}
import { expandPts, inside, area2, selfCrossings, normPath } from '../model/blueprint.js';

export const ZONE_KINDS = ['level', 'ramp', 'stairs', 'wall', 'railing', 'planter', 'water', 'walk', 'building', 'relief', 'marking', 'fill', 'skyline', 'crowd'];
export const POINT_KINDS = ['tree', 'rock', 'light', 'prop', 'model', 'grass', 'holo'];
/** Zone kinds drawn as a closed outline (pts) or as an open line (path [+ w]). */
const AREA = new Set(['level', 'planter', 'water', 'building', 'relief', 'crowd']);
const LINE = new Set(['ramp', 'stairs', 'wall', 'railing']);
const EITHER = new Set(['walk', 'marking', 'fill', 'skyline']);
export const RAILING_STYLES = ['rails', 'slats', 'panel', 'glass', 'bars', 'cables'];
export const EDGES = ['bevel', 'kerb', 'clad', 'coping', 'none'];
export const STAIR = { riser: 0.17, tread_min: 0.24, landing_min: 0.9, max_steps: 12 };
export const RAMP = { comfort: 1 / 12, max: 1 / 6 };
const ID_RE = /^[a-z][a-z0-9_]*$/;
const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const r2 = (v) => Math.round(v * 100) / 100;

// ---------- 2D helpers (metres, [x, z]) ----------
export const plen = (P) => P.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - P[i - 1][0], p[1] - P[i - 1][1]) : 0), 0);
export function centroid(P) {
  let a = 0, cx = 0, cz = 0;
  for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length], c = p[0] * q[1] - q[0] * p[1]; a += c; cx += (p[0] + q[0]) * c; cz += (p[1] + q[1]) * c; }
  return Math.abs(a) > 1e-12 ? [cx / (3 * a), cz / (3 * a)] : [P.reduce((s, p) => s + p[0], 0) / P.length, P.reduce((s, p) => s + p[1], 0) / P.length];
}
/** Point at arc length s along an open polyline -> {p, t (unit tangent)}. */
export function pointAt(P, s) {
  let acc = 0;
  for (let i = 1; i < P.length; i++) {
    const a = P[i - 1], b = P[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (acc + L >= s - 1e-12 || i === P.length - 1) {
      const k = L > 1e-12 ? Math.max(0, Math.min(1, (s - acc) / L)) : 0;
      return { p: [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k], t: L > 1e-12 ? [(b[0] - a[0]) / L, (b[1] - a[1]) / L] : [1, 0] };
    }
    acc += L;
  }
  return { p: P[0].slice(), t: [1, 0] };
}
export function segDist(p, a, b) {
  const dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz;
  const t = L2 > 1e-18 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L2)) : 0;
  return Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dz * t);
}
/** Distance from p to a closed outline's edges. */
export const edgeDist = (p, P) => P.reduce((m, a, i) => Math.min(m, segDist(p, a, P[(i + 1) % P.length])), Infinity);
const cross2 = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
export function segCross(p1, p2, p3, p4) {
  const d1 = cross2(p3, p4, p1), d2 = cross2(p3, p4, p2), d3 = cross2(p1, p2, p3), d4 = cross2(p1, p2, p4);
  return ((d1 > 1e-12 && d2 < -1e-12) || (d1 < -1e-12 && d2 > 1e-12)) && ((d3 > 1e-12 && d4 < -1e-12) || (d3 < -1e-12 && d4 > 1e-12));
}
/** How two closed outlines relate: "cross" (edges cross), "a_in_b", "b_in_a", "apart". */
export function relation(A, B) {
  for (let i = 0; i < A.length; i++) for (let j = 0; j < B.length; j++) if (segCross(A[i], A[(i + 1) % A.length], B[j], B[(j + 1) % B.length])) return 'cross';
  const aIn = A.every((p) => inside(p, B) || edgeDist(p, B) < 1e-6), bIn = B.every((p) => inside(p, A) || edgeDist(p, A) < 1e-6);
  if (aIn && Math.abs(area2(A)) <= Math.abs(area2(B))) return 'a_in_b';
  if (bIn) return 'b_in_a';
  if (aIn) return 'a_in_b';
  return 'apart';
}
/** Does an open polyline pass through the inside of a closed outline? */
export function lineHits(P, B, inset = 0.05) {
  for (let i = 1; i < P.length; i++) {
    const a = P[i - 1], b = P[i], n = Math.max(2, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.25));
    for (let k = 0; k <= n; k++) { const p = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]; if (inside(p, B) && edgeDist(p, B) > inset) return true; }
  }
  return false;
}
/** A closed outline grown (d > 0) or shrunk (d < 0) by d along its edge normals (mitred, clamped). */
export function offsetOutline(P0, d) {
  const P = area2(P0) < 0 ? P0.slice().reverse() : P0, n = P.length, out = [];
  for (let i = 0; i < n; i++) {
    const a = P[(i + n - 1) % n], b = P[i], c = P[(i + 1) % n];
    const e0 = [b[0] - a[0], b[1] - a[1]], e1 = [c[0] - b[0], c[1] - b[1]], l0 = Math.hypot(...e0) || 1, l1 = Math.hypot(...e1) || 1;
    const n0 = [e0[1] / l0, -e0[0] / l0], n1 = [e1[1] / l1, -e1[0] / l1];
    const k = 1 + n0[0] * n1[0] + n0[1] * n1[1];
    let mx = k > 1e-6 ? (n0[0] + n1[0]) / k : n0[0], mz = k > 1e-6 ? (n0[1] + n1[1]) / k : n0[1];
    const ml = Math.hypot(mx, mz); if (ml > 3) { mx *= 3 / ml; mz *= 3 / ml; }
    out.push([b[0] + mx * d, b[1] + mz * d]);
  }
  return out;
}

// ---------- normalise ----------
function ptsOf(v, where) { return expandPts(v, where); }
function pathOf(v, where) {
  if (!Array.isArray(v) || v.length < 2) throw new Error(`${where} must be an open line of 2+ [x, z] points (metres)`);
  return v.map((p, i) => {
    if (!Array.isArray(p) || p.length < 2 || !fin(p[0]) || !fin(p[p.length - 1])) throw new Error(`${where}[${i}] must be [x, z] (metres)`);
    return p.length === 3 ? [p[0], p[2]] : [p[0], p[1]];
  });
}
function xz(v, where) {
  if (!Array.isArray(v) || v.length < 2 || !fin(v[0]) || !fin(v[1])) throw new Error(`${where} must be [x, z] (metres)`);
  return [v[0], v[1]];
}
const posNum = (v, d, where, min = 0) => { const x = v ?? d; if (!fin(x) || x <= min) throw new Error(`${where} must be a number > ${min} (metres)`); return x; };

/** Normalised plan: {zones:[..], points:[..], landmarks, sights, byId}. Throws with the fix. */
export function normPlan(plan) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) throw new Error('blueprint.plan must be {zones:[{id, kind, pts|path, ..}], points?:[{kind, at:[x,z]}]} (art_help {topic:"3d", section:"place"})');
  const zones = [], ids = new Set(), byId = new Map();
  (plan.zones ?? []).forEach((z, i) => {
    const where = `plan.zones[${i}]${z && z.id ? ` ("${z.id}")` : ''}`;
    if (!z || typeof z !== 'object') throw new Error(`${where} must be an object {id, kind, pts | path, ..}`);
    if (typeof z.id !== 'string' || !ID_RE.test(z.id)) throw new Error(`${where}: id must be snake_case (letters, digits, _), got ${JSON.stringify(z.id)}`);
    if (ids.has(z.id)) throw new Error(`${where}: id "${z.id}" is used twice (ids are unique in the plan)`);
    ids.add(z.id);
    if (!ZONE_KINDS.includes(z.kind)) throw new Error(`${where}: kind must be one of ${ZONE_KINDS.join(', ')} (got ${JSON.stringify(z.kind)})`);
    const q = { ...z, i };
    const wantArea = AREA.has(z.kind) || (EITHER.has(z.kind) && z.pts !== undefined);
    if (z.kind === 'railing' && z.along !== undefined) {
      if (typeof z.along !== 'string') throw new Error(`${where}: along must be the id of a level, planter or water zone whose edge the railing follows`);
    } else if (wantArea) {
      if (z.pts === undefined) throw new Error(`${where}: a ${z.kind} is a closed outline: pts:[[x,z],..] (metres)`);
      q.pts = ptsOf(z.pts, `${where}.pts`);
      if (q.pts.length < 3) throw new Error(`${where}: an outline needs 3+ distinct points`);
      if (area2(q.pts) < 0) q.pts = q.pts.slice().reverse();
    } else {
      if (z.path === undefined) throw new Error(`${where}: a ${z.kind} is drawn as path:[[x,z],..] (an open line, metres)${EITHER.has(z.kind) ? ' or as an outline pts' : ''}`);
      q.path = pathOf(z.path, `${where}.path`);
    }
    if (z.on !== undefined && typeof z.on !== 'string') throw new Error(`${where}: on must be a level id`);
    switch (z.kind) {
      case 'level': q.h = z.h ?? 0; if (!fin(q.h)) throw new Error(`${where}: h must be the top height in metres`); q.edge = z.edge ?? 'bevel'; if (!EDGES.includes(q.edge)) throw new Error(`${where}: edge must be one of ${EDGES.join(', ')}`); break;
      case 'ramp': case 'stairs': q.w = posNum(z.w, z.kind === 'ramp' ? 2 : 1.6, `${where}.w`, 0.4);
        if (z.h !== undefined && (!Array.isArray(z.h) || z.h.length !== 2 || !z.h.every(fin))) throw new Error(`${where}: h must be [h_start, h_end] (metres at the first and last path point), or give from / to level ids`);
        break;
      case 'wall': q.h = posNum(z.h, 1, `${where}.h`); q.w = posNum(z.w ?? z.thickness, 0.3, `${where}.w`); break;
      case 'railing': q.h = posNum(z.h, 1.05, `${where}.h`); q.style = z.style ?? 'rails'; if (!RAILING_STYLES.includes(q.style)) throw new Error(`${where}: style must be one of ${RAILING_STYLES.join(', ')}`);
        if (z.stamp !== undefined && (typeof z.stamp !== 'string' || !z.stamp)) throw new Error(`${where}: stamp must be a stamp name (blueprint stamps or built in: truss, grille, panel, ribs ..): the drawing fills every bay between posts`);
        break;
      case 'planter': q.h = posNum(z.h, 0.45, `${where}.h`); break;
      case 'water': q.depth = posNum(z.depth, 0.4, `${where}.depth`); break;
      case 'building': q.h = posNum(z.h, 6, `${where}.h`); break;
      case 'walk': case 'marking': if (q.path) q.w = posNum(z.w, z.kind === 'walk' ? 2.2 : 0.12, `${where}.w`); break;
      case 'fill': if (z.piece === undefined && z.model === undefined) throw new Error(`${where}: a fill names what to place: piece:"bench"|"lamp_post"|.. (a dress piece) or model:"<model name>"`);
        q.spacing = posNum(z.spacing, 3, `${where}.spacing`, 0.2); break;
      default: break;
    }
    zones.push(q); byId.set(q.id, q);
  });
  const points = (plan.points ?? []).map((p, i) => {
    const where = `plan.points[${i}]${p && p.id ? ` ("${p.id}")` : ''}`;
    if (!p || typeof p !== 'object') throw new Error(`${where} must be {kind, at:[x,z], size?}`);
    if (!POINT_KINDS.includes(p.kind)) throw new Error(`${where}: kind must be one of ${POINT_KINDS.join(', ')} (got ${JSON.stringify(p.kind)})`);
    if (p.id !== undefined && (typeof p.id !== 'string' || !ID_RE.test(p.id))) throw new Error(`${where}: id must be snake_case`);
    if (p.id !== undefined) { if (ids.has(p.id)) throw new Error(`${where}: id "${p.id}" is used twice`); ids.add(p.id); }
    if (p.kind === 'model' && typeof p.model !== 'string') throw new Error(`${where}: a model point needs model:"<model name>"`);
    if (p.size !== undefined && !(fin(p.size) && p.size > 0)) throw new Error(`${where}: size must be > 0 (metres)`);
    return { ...p, at: xz(p.at, `${where}.at`), id: p.id ?? `${p.kind}_${i + 1}`, i };
  });
  const landmarks = (plan.landmarks ?? []).map((l, i) => {
    if (!l || typeof l.id !== 'string' || !ID_RE.test(l.id)) throw new Error(`plan.landmarks[${i}] must be {id (snake_case), at:[x,z], label?}`);
    return { ...l, at: xz(l.at, `plan.landmarks[${i}].at`) };
  });
  const lmk = new Map(landmarks.map((l) => [l.id, l]));
  const end = (v, where) => (typeof v === 'string' ? (lmk.get(v)?.at ?? (() => { throw new Error(`${where}: no landmark "${v}"`); })()) : xz(v, where));
  const sights = (plan.sights ?? []).map((s, i) => ({ ...s, a: end(s?.from, `plan.sights[${i}].from`), b: end(s?.to, `plan.sights[${i}].to`) }));
  return { zones, points, landmarks, sights, byId };
}

/** The level a zone, point or plan position stands on: `on`, else the highest level containing it, else the ground (h 0). */
export function levelAt(P, p, on) {
  if (on !== undefined) {
    const z = P.byId.get(on);
    if (!z || z.kind !== 'level') throw new Error(`on:"${on}" is not a level id of the plan`);
    return z;
  }
  let best = null;
  for (const z of P.zones) if (z.kind === 'level' && (inside(p, z.pts) || edgeDist(p, z.pts) < 0.05) && (!best || z.h > best.h)) best = z;
  return best;
}
export const baseOf = (P, z) => {
  const host = z.along ? P.byId.get(z.along) : null;
  const anchor = z.pts ? centroid(z.pts) : z.path ? pointAt(z.path, plen(z.path) / 2).p : host?.pts ? centroid(host.pts) : z.at ?? [0, 0];
  if (z.kind === 'level') {
    // the level under a level: the highest other level that holds this one's centre (a terrace on a plaza)
    let best = null;
    for (const q of P.zones) if (q.kind === 'level' && q !== z && q.h < z.h && inside(anchor, q.pts) && (!best || q.h > best.h)) best = q;
    return z.base ?? (best ? best.h : 0);
  }
  return z.base ?? levelAt(P, anchor, z.on)?.h ?? 0;
};
/** Heights at the two ends of a ramp / stairs: h, else from / to levels, else the levels under its ends. -> {h0, h1, from, to} */
export function endsOf(P, z) {
  if (Array.isArray(z.h)) return { h0: z.h[0], h1: z.h[1], from: null, to: null };
  const a = z.path[0], b = z.path[z.path.length - 1];
  const A = levelAt(P, a, z.from), B = levelAt(P, b, z.to);
  return { h0: A?.h ?? 0, h1: B?.h ?? 0, from: A?.id ?? 'ground', to: B?.id ?? 'ground' };
}
/** Railing line: its path, or the edge of the zone it follows (edges [i0, i1] = outline points i0..i1), inset by `inset`. */
export function railLine(P, z, inset = 0.1) {
  if (!z.along) return { path: z.path, closed: false };
  const host = P.byId.get(z.along);
  if (!host || !host.pts) throw new Error(`railing "${z.id}": along:"${z.along}" is not a zone with an outline`);
  const O = offsetOutline(host.pts, -inset), n = O.length;
  if (z.edges === undefined) return { path: O, closed: true, host };
  if (!Array.isArray(z.edges) || z.edges.length !== 2 || !z.edges.every((k) => Number.isInteger(k) && k >= 0 && k < n)) throw new Error(`railing "${z.id}": edges must be [i0, i1], outline point indices 0..${n - 1} of "${z.along}" (the railing runs from point i0 to point i1, counter-clockwise)`);
  const out = [];
  for (let k = z.edges[0]; ; k = (k + 1) % n) { out.push(O[k]); if (k === z.edges[1] || out.length > n) break; }
  return { path: out, closed: false, host };
}

// ---------- validate ----------
/** {ok, counts, levels, problems, warnings}: every problem names the zone and the fix. */
export function validatePlan(bp) {
  const problems = [], warnings = [];
  let P;
  try { P = normPlan(bp.plan ?? {}); } catch (e) { return { ok: false, problems: [e.message], warnings: [] }; }
  const counts = {};
  for (const z of P.zones) counts[z.kind] = (counts[z.kind] ?? 0) + 1;
  if (P.points.length) counts.points = P.points.length;
  const levels = P.zones.filter((z) => z.kind === 'level');
  // outlines
  for (const z of P.zones) {
    if (z.pts) {
      const x = selfCrossings(z.pts);
      if (x.length) problems.push(`${z.kind} "${z.id}": edges ${x[0][0]} and ${x[0][1]} of the outline cross; reorder the points`);
      if (Math.abs(area2(z.pts)) < 0.01) problems.push(`${z.kind} "${z.id}": the outline has no area`);
    }
    if (z.path && plen(z.path) < 0.05) problems.push(`${z.kind} "${z.id}": the path has no length`);
    if (z.on !== undefined && P.byId.get(z.on)?.kind !== 'level') problems.push(`${z.kind} "${z.id}": on:"${z.on}" is not a level`);
  }
  // levels: nested or apart, never partly over each other
  for (let i = 0; i < levels.length; i++) for (let j = i + 1; j < levels.length; j++) {
    const a = levels[i], b = levels[j];
    if (relation(a.pts, b.pts) === 'cross') problems.push(`levels "${a.id}" and "${b.id}" overlap partly: draw one fully inside the other (a terrace on a plaza) or keep them apart (edges may touch)`);
  }
  // solid zones that must not overlap each other
  const solid = P.zones.filter((z) => z.pts && (z.kind === 'building' || z.kind === 'water' || z.kind === 'planter'));
  for (let i = 0; i < solid.length; i++) for (let j = i + 1; j < solid.length; j++) {
    const r = relation(solid[i].pts, solid[j].pts);
    if (r !== 'apart') problems.push(`${solid[i].kind} "${solid[i].id}" and ${solid[j].kind} "${solid[j].id}" overlap: move one, or make one smaller`);
  }
  const blocks = P.zones.filter((z) => z.pts && (z.kind === 'building' || z.kind === 'water'));
  // ramps and stairs: ends on levels, rise fits the run
  const links = [];
  for (const z of P.zones.filter((q) => q.kind === 'ramp' || q.kind === 'stairs')) {
    let e;
    try { e = endsOf(P, z); } catch (err) { problems.push(`${z.kind} "${z.id}": ${err.message}`); continue; }
    links.push([e.from, e.to, z]);
    const H = Math.abs(e.h1 - e.h0), L = plen(z.path);
    for (const b of blocks) if (lineHits(z.path, b.pts)) problems.push(`${z.kind} "${z.id}" runs through ${b.kind} "${b.id}": reroute the path`);
    if (z.kind === 'stairs') {
      if (H < 0.05) { problems.push(`stairs "${z.id}": both ends are at ${r2(e.h0)} m (${e.from} -> ${e.to}); a stair needs a rise: end the path on the higher level, or give from / to / h:[h0, h1]`); continue; }
      const n = Math.ceil(H / STAIR.riser - 1e-9), land = Math.ceil(n / STAIR.max_steps) - 1, need = n * STAIR.tread_min + land * STAIR.landing_min;
      if (L < need - 1e-6) problems.push(`stairs "${z.id}": a rise of ${r2(H)} m is ${n} steps of ${r2(H / n)} m and needs at least ${r2(need)} m of run${land ? ` (${land} landing)` : ''}; the path is ${r2(L)} m. Lengthen the path (0.3 m per step is comfortable: ${r2(n * 0.3 + land * 1.2)} m)`);
    } else if (H > 0.01) {
      const s = H / Math.max(L, 1e-9);
      if (s > RAMP.max) problems.push(`ramp "${z.id}": ${r2(H)} m over ${r2(L)} m is a 1:${r2(1 / s)} slope (steeper than 1:6); lengthen it to ${r2(H * 8)} m (1:8) or use stairs`);
      else if (s > RAMP.comfort) warnings.push(`ramp "${z.id}": 1:${r2(1 / s)} is steeper than 1:12 (fine for a game, steep for a wheelchair)`);
    }
  }
  // connection: every level reaches the ground (h <= 0.2 m) through steps of <= 0.2 m between touching levels, ramps and stairs
  const node = new Map([['ground', { h: 0 }], ...levels.map((l) => [l.id, l])]);
  const adj = new Map([...node.keys()].map((k) => [k, new Set()]));
  const link = (a, b) => { if (adj.has(a) && adj.has(b)) { adj.get(a).add(b); adj.get(b).add(a); } };
  for (const l of levels) if (Math.abs(l.h) <= 0.2) link(l.id, 'ground');
  for (let i = 0; i < levels.length; i++) for (let j = i + 1; j < levels.length; j++) {
    const a = levels[i], b = levels[j];
    if (Math.abs(a.h - b.h) > 0.2) continue;
    const touch = relation(a.pts, b.pts) !== 'apart' || a.pts.some((p) => edgeDist(p, b.pts) < 0.05) || b.pts.some((p) => edgeDist(p, a.pts) < 0.05);
    if (touch) link(a.id, b.id);
  }
  for (const [a, b] of links) link(a, b);
  const seen = new Set(['ground']), q = ['ground'];
  while (q.length) for (const n of adj.get(q.shift())) if (!seen.has(n)) { seen.add(n); q.push(n); }
  for (const l of levels) if (!seen.has(l.id) && l.reach !== false) problems.push(`level "${l.id}" (h ${r2(l.h)} m) cannot be reached: add {kind:"stairs"|"ramp", path:[[x,z],..], from:"<lower level>", to:"${l.id}"} ending on its edge, or reach:false (a stage nobody walks onto)`);
  // railings follow something that exists
  for (const z of P.zones.filter((q2) => q2.kind === 'railing')) { try { railLine(P, z); } catch (e) { problems.push(e.message); } }
  // points never inside a building or water
  for (const p of P.points) for (const b of blocks) if (inside(p.at, b.pts)) problems.push(`${p.kind} "${p.id}" stands inside ${b.kind} "${b.id}": move it`);
  for (const z of P.zones.filter((q2) => q2.kind === 'fill' && q2.on !== undefined)) if (P.byId.get(z.on)?.kind !== 'level') problems.push(`fill "${z.id}": on must be a level`);
  // elevations: a straight wall each
  for (const [wid, ev] of Object.entries(bp.elevations ?? {})) {
    const w = P.byId.get(wid);
    if (!w || w.kind !== 'wall') { problems.push(`elevations."${wid}": no wall zone with that id (an elevation draws one straight wall)`); continue; }
    if (w.path.length !== 2) problems.push(`elevations."${wid}": the wall path has ${w.path.length} points; an elevation needs a straight wall (2 points): split the wall into straight walls`);
    try { (ev?.paths ?? []).forEach((p, i) => normPath({ depth: w.w, ...p }, 'side', i)); } catch (e) { problems.push(`elevations."${wid}": ${e.message.replace('views.side.', '')}`); }
  }
  // sight lines
  for (const s of P.sights) for (const z of P.zones) {
    if (!(z.kind === 'building' || (z.kind === 'wall' && z.h > 1.7))) continue;
    if (z.pts ? lineHits([s.a, s.b], z.pts, 0) : z.path.some((p, i) => i && segCross(s.a, s.b, z.path[i - 1], p))) warnings.push(`sight ${JSON.stringify(s.from)} -> ${JSON.stringify(s.to)} is blocked by ${z.kind} "${z.id}"`);
  }
  return { ok: !problems.length, counts, levels: levels.map((l) => ({ id: l.id, h: l.h, area_m2: r2(Math.abs(area2(l.pts))) })), problems: problems.slice(0, 20), ...(problems.length > 20 ? { more: problems.length - 20 } : {}), warnings: warnings.slice(0, 12) };
}

// ---------- sheet ----------
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const ZC = { skyline: '#5a6270', crowd: '#d08a40', level: '#8a9098', ramp: '#c4b28e', stairs: '#d6d0c4', planter: '#6b4f3a', water: '#3a8fb8', walk: '#d9d3c5', building: '#3b3f47', relief: '#bfb6a2', wall: '#cfc6b4', railing: '#8a5a32', marking: '#f2f2f2', fill: '#c060c0' };
const PC = { tree: '#4f9a52', rock: '#9a9a96', light: '#ffd84a', prop: '#b070d0', model: '#d07a40', grass: '#7fbf5a', holo: '#58d8ff' };
function raster(W, H, bg) {
  const data = new Uint8ClampedArray(W * H * 4), B = hex(bg);
  for (let i = 0; i < W * H; i++) data.set([...B, 255], i * 4);
  const put = (x, y, c, a = 1) => { x = Math.round(x); y = Math.round(y); if (x < 0 || y < 0 || x >= W || y >= H) return; const o = (y * W + x) * 4; for (let k = 0; k < 3; k++) data[o + k] = Math.round(data[o + k] * (1 - a) + c[k] * a); };
  const fill = (loops, c, a = 1) => {
    let y0 = Infinity, y1 = -Infinity;
    for (const L of loops) for (const p of L) { y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
    for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(H - 1, Math.ceil(y1)); y++) {
      const yc = y + 0.5, xs = [];
      for (const L of loops) for (let i = 0; i < L.length; i++) { const p = L[i], q = L[(i + 1) % L.length]; if ((p[1] > yc) !== (q[1] > yc)) xs.push(p[0] + ((yc - p[1]) * (q[0] - p[0])) / (q[1] - p[1])); }
      xs.sort((u, v) => u - v);
      for (let k = 0; k + 1 < xs.length; k += 2) for (let x = Math.max(0, Math.round(xs[k])); x < Math.min(W, Math.round(xs[k + 1])); x++) put(x, y, c, a);
    }
  };
  const line = (a, b, c, w = 1, dash = 0) => {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(L));
    for (let k = 0; k <= n; k++) {
      if (dash && Math.floor((k / n) * L / dash) % 2) continue;
      const x = a[0] + ((b[0] - a[0]) * k) / n, y = a[1] + ((b[1] - a[1]) * k) / n;
      for (let dx = -Math.floor((w - 1) / 2); dx <= Math.ceil((w - 1) / 2); dx++) for (let dy = -Math.floor((w - 1) / 2); dy <= Math.ceil((w - 1) / 2); dy++) put(x + dx, y + dy, c);
    }
  };
  const disc = (c0, r, col, a = 1) => { for (let y = Math.floor(c0[1] - r); y <= c0[1] + r; y++) for (let x = Math.floor(c0[0] - r); x <= c0[0] + r; x++) if ((x - c0[0]) ** 2 + (y - c0[1]) ** 2 <= r * r) put(x, y, col, a); };
  return { width: W, height: H, data, fill, line, disc, put };
}
/** Pixel text (3x5 font, scale s) centred at p. */
function label(img, text, p, col, textPixels, s = 2) {
  let G;
  try { G = textPixels(String(text).toUpperCase().replace(/[^A-Z0-9 .:\-_]/g, ''), '3x5', 1); } catch { return; }
  const rows = Array.from({ length: G.h }, (_, y) => Array.from({ length: G.w }, (_, x) => G.at(x, y)));
  const h = G.h, w = G.w, x0 = p[0] - (w * s) / 2, y0 = p[1] - (h * s) / 2;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (rows[y][x]) for (let a = 0; a < s; a++) for (let b = 0; b < s; b++) img.put(x0 + x * s + a, y0 + y * s + b, col);
}
/**
 * Plan sheet (top-down): levels shaded by height (lighter = higher) with their height, ramps with an arrow up the
 * slope, stairs with their treads, walls, railings, planters, water, buildings, relief hatching, markings, fills,
 * trees / rocks / lights / props, landmarks and sight lines. -> {width, height, data, scale_px_per_m}
 */
export function planSheet(bp, { width = 1024, pad = 24, textPixels } = {}) {
  const P = normPlan(bp.plan);
  const all = [...P.zones.flatMap((z) => z.pts ?? z.path ?? []), ...P.points.map((p) => p.at), ...P.landmarks.map((l) => l.at)];
  for (const z of P.zones) if (z.kind === 'railing' && z.along) { try { all.push(...railLine(P, z).path); } catch { /* reported by validate */ } }
  if (!all.length) throw new Error('the plan is empty: add zones (a level first: {id:"plaza", kind:"level", pts:[[x,z],..], h:0})');
  const xs = all.map((p) => p[0]), zs = all.map((p) => p[1]);
  const x0 = Math.min(...xs) - 1, x1 = Math.max(...xs) + 1, z0 = Math.min(...zs) - 1, z1 = Math.max(...zs) + 1;
  const k = (width - 2 * pad) / Math.max(x1 - x0, 1e-9), height = Math.max(64, Math.round((z1 - z0) * k + 2 * pad));
  const img = raster(width, height, '#20242a');
  const T = (p) => [pad + (p[0] - x0) * k, pad + (p[1] - z0) * k];
  const dark = [16, 18, 22];
  // 1 m grid
  if (k >= 6) for (let x = Math.ceil(x0); x <= x1; x++) img.line(T([x, z0]), T([x, z1]), [44, 49, 56]);
  if (k >= 6) for (let z = Math.ceil(z0); z <= z1; z++) img.line(T([x0, z]), T([x1, z]), [44, 49, 56]);
  const levels = P.zones.filter((z) => z.kind === 'level').sort((a, b) => a.h - b.h);
  const hs = levels.map((l) => l.h), hlo = Math.min(0, ...hs), hhi = Math.max(1, ...hs);
  for (const l of levels) {
    const t = (l.h - hlo) / Math.max(1e-9, hhi - hlo), c = hex(ZC.level).map((v) => Math.round(v * (0.7 + 0.6 * t)));
    img.fill([l.pts.map(T)], c);
    l.pts.forEach((p, i) => img.line(T(p), T(l.pts[(i + 1) % l.pts.length]), dark, 2));
  }
  const strip = (path, w) => { const L = [], R = []; for (let i = 0; i < path.length; i++) { const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)], d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / d, nz = (b[0] - a[0]) / d; L.push([path[i][0] + nx * w / 2, path[i][1] + nz * w / 2]); R.push([path[i][0] - nx * w / 2, path[i][1] - nz * w / 2]); } return [...L, ...R.reverse()]; };
  for (const z of P.zones) {
    const c = hex(ZC[z.kind]);
    if (z.kind === 'level') continue;
    if (z.kind === 'relief') {
      img.fill([z.pts.map(T)], c);
      const a = ((z.angle ?? 0) * Math.PI) / 180, pitch = Math.max(0.1, z.pitch ?? 0.5) * 2;
      const C = centroid(z.pts), R = Math.max(...z.pts.map((p) => Math.hypot(p[0] - C[0], p[1] - C[1])));
      for (let s = -R; s <= R; s += pitch) {
        const o = [C[0] - Math.sin(a) * s, C[1] + Math.cos(a) * s], d = [Math.cos(a) * R, Math.sin(a) * R];
        const n = 60;
        for (let j = 0; j < n; j++) { const p = [o[0] - d[0] + (2 * d[0] * j) / n, o[1] - d[1] + (2 * d[1] * j) / n], q = [o[0] - d[0] + (2 * d[0] * (j + 1)) / n, o[1] - d[1] + (2 * d[1] * (j + 1)) / n]; if (inside(p, z.pts) && inside(q, z.pts)) img.line(T(p), T(q), hex('#8e8572')); }
      }
      z.pts.forEach((p, i) => img.line(T(p), T(z.pts[(i + 1) % z.pts.length]), dark));
      continue;
    }
    if (z.pts) {
      img.fill([z.pts.map(T)], c, z.kind === 'marking' ? 0.9 : 1);
      if (z.kind === 'planter') img.fill([offsetOutline(z.pts, -0.2).map(T)], hex('#4f7f3c'));
      z.pts.forEach((p, i) => img.line(T(p), T(z.pts[(i + 1) % z.pts.length]), dark, z.kind === 'building' ? 3 : 1));
      if (z.kind === 'building') { const C = centroid(z.pts); img.line(T(z.pts[0]), T(z.pts[2] ?? C), [80, 86, 96]); }
    } else if (z.kind === 'railing') {
      let L; try { L = railLine(P, z); } catch { continue; }
      const path = L.closed ? [...L.path, L.path[0]] : L.path;
      for (let i = 1; i < path.length; i++) img.line(T(path[i - 1]), T(path[i]), z.material === 'metal' ? [190, 196, 204] : c, 2);
    } else if (z.kind === 'wall') {
      for (let i = 1; i < z.path.length; i++) img.line(T(z.path[i - 1]), T(z.path[i]), c, Math.max(2, Math.round(z.w * k)));
    } else {
      const w = z.w ?? 1;
      img.fill([strip(z.path, w).map(T)], c, z.kind === 'fill' ? 0.35 : 1);
      if (z.kind === 'stairs') {
        const L = plen(z.path), n = Math.max(2, Math.round(L / 0.3));
        for (let s = 0; s <= n; s++) { const q = pointAt(z.path, (L * s) / n), nx = -q.t[1], nz = q.t[0]; img.line(T([q.p[0] + nx * w / 2, q.p[1] + nz * w / 2]), T([q.p[0] - nx * w / 2, q.p[1] - nz * w / 2]), dark); }
      }
      if (z.kind === 'ramp' || z.kind === 'stairs') {
        let e; try { e = endsOf(P, z); } catch { e = { h0: 0, h1: 0 }; }
        const up = e.h1 >= e.h0 ? z.path : z.path.slice().reverse(), tip = up[up.length - 1], pre = pointAt(up, Math.max(0, plen(up) - Math.min(1, w))).p;
        for (let i = 1; i < up.length; i++) img.line(T(up[i - 1]), T(up[i]), [40, 40, 40], 2);
        const d = [tip[0] - pre[0], tip[1] - pre[1]], dl = Math.hypot(...d) || 1, nx = -d[1] / dl, nz = d[0] / dl, hw = Math.min(0.5, w / 3);
        img.line(T(tip), T([pre[0] + nx * hw, pre[1] + nz * hw]), [40, 40, 40], 2); img.line(T(tip), T([pre[0] - nx * hw, pre[1] - nz * hw]), [40, 40, 40], 2);
      }
      if (z.kind !== 'fill') { const S = strip(z.path, w); S.forEach((p, i) => img.line(T(p), T(S[(i + 1) % S.length]), dark)); }
    }
  }
  for (const p of P.points) {
    const r = Math.max(2, ((p.size ?? (p.kind === 'tree' ? 4 : p.kind === 'rock' ? 1 : 0.5)) / 2) * k);
    img.disc(T(p.at), r, hex(PC[p.kind]), p.kind === 'tree' ? 0.55 : 1);
    img.disc(T(p.at), 2, dark);
  }
  for (const s of P.sights) img.line(T(s.a), T(s.b), hex('#ff9a3c'), 1, 6);
  for (const l of P.landmarks) { const c = T(l.at); for (let d = -6; d <= 6; d++) { img.put(c[0] + d, c[1], hex('#ff4a4a')); img.put(c[0], c[1] + d, hex('#ff4a4a')); } }
  if (textPixels) {
    for (const l of levels) label(img, `${l.id} ${r2(l.h)}M`, T(centroid(l.pts)), [250, 250, 250], textPixels);
    for (const z of P.zones) if (z.kind !== 'level' && z.kind !== 'railing') label(img, z.id, T(z.pts ? centroid(z.pts) : pointAt(z.path, plen(z.path) / 2).p), [255, 240, 200], textPixels, 1);
    for (const l of P.landmarks) label(img, l.label ?? l.id, T([l.at[0], l.at[1] - 0.8]), [255, 120, 120], textPixels);
  }
  return { width: img.width, height: img.height, data: img.data, scale_px_per_m: k, origin: [x0, z0] };
}
