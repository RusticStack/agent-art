// Interiors from drawings (B1). blueprint.rooms = {"<id>": Room}: the room's inner outline on the plan, built as an
// inward-facing shell (floor, walls behind the outline, ceiling) with openings (doors as gaps with lintels and frames,
// windows as holes with frames and glass), wall panels, ribs and trim bands, floor zones (raised / sunk) and floor relief
// (the P1 relief part), a ceiling grid, light fixtures (emissive + real light parts for the runtime), haze cards, light
// shafts through windows, kit items at plan points (src/arch/kit.js) and wall elevations drawn like facades.
import { expandPts, area2, selfCrossings, inside, materialFields } from '../model/blueprint.js';
import { offsetOutline } from '../place/plan.js';
import { chainOf, elevationParts, r4 } from './facade.js';
import { kitParts } from './kit.js';
import { archMats } from './building.js';
import { lightParts, roomAtmosphere } from './lights.js';
import { offsetEdges, slabOffsets } from './joinslab.js';

const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const ID_RE = /^[a-z][a-z0-9_]*$/;
const RELIEF_KEYS = ['pattern', 'pitch', 'depth', 'angle', 'profile', 'guide', 'origin', 'tile', 'joint', 'step', 'jitter', 'tilt', 'thickness', 'inlays', 'rise', 'seed', 'color', 'color2', 'levels'];
export const LIGHT_KINDS = ['panel', 'strip', 'spot', 'point'];
const num = (v, d, where, min = 0) => { const x = v ?? d; if (!fin(x) || x <= min) throw new Error(`${where} must be a number > ${min} (metres)`); return x; };

/** Normalised room. Throws with the fix. */
export function normRoom(id, r) {
  const where = `rooms.${id}`;
  if (!ID_RE.test(id)) throw new Error(`${where}: room ids are snake_case`);
  if (!r || typeof r !== 'object' || !r.pts) throw new Error(`${where} must be {pts:[[x,z],..] (inner outline), h?, openings?, items?, ..} (art_help {topic:"3d", section:"interior"})`);
  const pts = expandPts(r.pts, `${where}.pts`);
  if (pts.length < 3 || selfCrossings(pts, 1).length || Math.abs(area2(pts)) < 0.05) throw new Error(`${where}.pts: a room outline needs 3+ points, no crossing edges and some area`);
  const h = num(r.h, 2.8, `${where}.h`), wall_t = num(r.wall_t, 0.15, `${where}.wall_t`), floor = fin(r.floor) ? r.floor : 0;
  const openings = (r.openings ?? []).map((o, k) => {
    const w = `${where}.openings[${k}]`;
    if (!o || !Number.isInteger(o.edge) || o.edge < 0 || o.edge >= pts.length || !fin(o.at)) throw new Error(`${w} must be {edge (0..${pts.length - 1}: point i to i+1), at (metres from the wall's left end seen from inside, to the opening's centre), w, h, sill?:0 (0 = a door)}`);
    const sill = o.sill ?? (o.kind === 'window' ? 0.9 : 0), oh = o.h ?? (sill > 0 ? 1.2 : 2.1), ow = num(o.w, sill > 0 ? 1.2 : 0.9, `${w}.w`);
    if (sill + oh > h + 1e-9) throw new Error(`${w}: sill ${sill} + h ${oh} is taller than the room (${h} m)`);
    return { edge: o.edge, at: o.at, w: ow, h: oh, sill, frame: o.frame ?? 0.06, glass: o.glass ?? sill > 0, door: sill <= 1e-9, shaft: !!o.shaft, leaf: o.leaf ?? false };
  });
  const lights = r.lights ?? 'auto';
  if (lights !== 'auto' && lights !== false && !Array.isArray(lights)) throw new Error(`${where}.lights must be "auto", false or [{kind: ${LIGHT_KINDS.join('|')}, at?:[x,z], path?:[[x,z],..], size?, color?, intensity?}]`);
  if (Array.isArray(lights)) lights.forEach((L, k) => { if (!L || !LIGHT_KINDS.includes(L.kind ?? 'panel') || (!Array.isArray(L.at) && !Array.isArray(L.path))) throw new Error(`${where}.lights[${k}] must be {kind: ${LIGHT_KINDS.join('|')}, at:[x,z] | path:[[x,z],..] (strip), size?, color?, intensity?}`); });
  return { id, pts, h, wall_t, floor, openings, lights, raw: r };
}

/** Openings on walls two rooms share (outlines a wall thickness apart): copied to the other room. Also the shared stretches. */
export function shareOpenings(R) {
  const notes = [];
  for (const A of R) {
    A.chain = chainOf(A.pts, { facing: 'in' });
    A.segOf = (e) => A.chain.segs.find((g) => (same(g.A, A.pts[e]) && same(g.B, A.pts[(e + 1) % A.pts.length])) || (same(g.B, A.pts[e]) && same(g.A, A.pts[(e + 1) % A.pts.length])));
    A.shared = new Map(); // segment index -> [[u0, u1]] stretches whose wall another room builds
    A.joined = new Map(); // segment index -> [[u0, u1]] stretches open to a touching room (T1)
    A.joinedLater = new Map(); // T3: the same, only where this room comes after the other (its slab pulls back there)
  }
  R.forEach((A, ia) => R.forEach((B, ib) => {
    if (ia === ib) return;
    A.chain.segs.forEach((g, kg) => B.chain.segs.forEach((q) => {
      if (Math.abs(g.d[0] * q.d[0] + g.d[1] * q.d[1]) < 0.995) return;
      const dist = (q.A[0] - g.A[0]) * -g.n[0] + (q.A[1] - g.A[1]) * -g.n[1]; // q's line behind g's, measured off g
      const tt = Math.max(A.wall_t, B.wall_t);
      const u = (p) => (p[0] - g.A[0]) * g.d[0] + (p[1] - g.A[1]) * g.d[1];
      const lo = Math.max(0, Math.min(u(q.A), u(q.B))), hi = Math.min(g.s1 - g.s0, Math.max(u(q.A), u(q.B)));
      if (hi - lo < 0.05) return;
      if (dist < 0.4 * tt || dist > 1.6 * tt) {
        if (Math.abs(dist) < 0.02 && g.d[0] * q.d[0] + g.d[1] * q.d[1] < 0) {
          // T1 (B7): rooms that touch are joined: neither builds a wall on the touching stretch (one opening, one space)
          if ((A.raw.join ?? 'open') === 'open' && (B.raw.join ?? 'open') === 'open') { A.joined.set(kg, [...(A.joined.get(kg) ?? []), [g.s0 + lo, g.s0 + hi]]); if (ia > ib) A.joinedLater.set(kg, [...(A.joinedLater.get(kg) ?? []), [g.s0 + lo, g.s0 + hi]]); if (ia < ib) notes.push(`rooms "${A.id}" and "${B.id}" touch: joined by an opening ${r4(hi - lo)} m wide (for a wall with a door, leave ${tt} m between their outlines)`); }
          else if (ia < ib) notes.push(`rooms "${A.id}" and "${B.id}" touch: leave the wall thickness (${tt} m) between their outlines (join:"wall" is set, so they are not joined)`);
        }
        return;
      }
      if (ib < ia) A.shared.set(kg, [...(A.shared.get(kg) ?? []), [g.s0 + lo, g.s0 + hi]]); // the earlier room builds the wall
      for (const o of B.openings.filter((x) => !x.copy)) {
        const qs = B.segOf(o.edge);
        if (qs !== q) continue;
        const c = [q.A[0] + q.d[0] * o.at, q.A[1] + q.d[1] * o.at], uc = u(c);
        if (uc < lo - 1e-6 || uc > hi + 1e-6) continue;
        const e = A.pts.findIndex((p, i) => A.segOf(i) === g);
        if (e >= 0 && !A.openings.some((x) => x.edge === e && Math.abs(x.at - uc) < 0.05)) A.openings.push({ ...o, edge: e, at: uc, copy: true });
      }
    }));
  }));
  return notes;
}
/**
 * X1: a wall elevation's edges: undefined (every wall), one edge i (a number or [i]) = [i, i], or [i0, i1].
 * Throws with the accepted forms (a one-element list used to crash with "Invalid array length").
 */
export function wallEdges(edges, n, where) {
  if (edges === undefined || edges === null) return undefined;
  const ok = (e) => Number.isInteger(e) && e >= 0 && e < n;
  if (ok(edges)) return [edges, edges];
  if (Array.isArray(edges) && edges.length === 1 && ok(edges[0])) return [edges[0], edges[0]];
  if (Array.isArray(edges) && edges.length === 2 && edges.every(ok)) return edges;
  throw new Error(`${where}.edges must be one edge i, [i] or a run [i0, i1] (edge i runs from point i to i+1; 0..${n - 1}; got ${JSON.stringify(edges)})`);
}
const same = (a, b) => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
/** u intervals of [a, b] minus a list of [u0, u1]. */
function minus(a, b, cuts) {
  let out = [[a, b]];
  for (const [c0, c1] of cuts) out = out.flatMap(([x0, x1]) => (c1 <= x0 || c0 >= x1 ? [[x0, x1]] : [...(c0 > x0 + 1e-6 ? [[x0, c0]] : []), ...(c1 < x1 - 1e-6 ? [[c1, x1]] : [])]));
  return out.filter(([x0, x1]) => x1 - x0 > 1e-4);
}
const rectP = (u0, v0, u1, v1) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];

/** The generated elevation paths of one wall segment (chain u). */
function wallPaths(Rm, g, k, ops, mats) {
  const { h, wall_t: t } = Rm, raw = Rm.raw, out = [], e0 = g.ext0 ? t : 0, e1 = g.ext1 ? t : 0;
  const mine = ops.filter((o) => o.seg === g), doors = mine.filter((o) => o.door), wins = mine.filter((o) => !o.door);
  const span = (o, pad = 0) => [o.u - o.w / 2 - pad, o.u + o.w / 2 + pad];
  const wm = raw.wall_material ?? 'panel';
  // the wall: full-height pieces between doors (minus stretches another room builds), lintels over doors, window holes
  const open = Rm.joined?.get(Rm.chain.segs.indexOf(g)) ?? []; // T1: stretches joined to a touching room
  const pieces = minus(g.s0 - e0, g.s1 + e1, [...doors.map((o) => span(o)), ...(Rm.shared.get(Rm.chain.segs.indexOf(g)) ?? []), ...open]);
  pieces.forEach(([a, b], j) => {
    const holes = wins.filter((o) => span(o)[0] > a + 0.01 && span(o)[1] < b - 0.01).map((o) => rectP(span(o)[0], o.sill, span(o)[1], o.sill + o.h));
    out.push({ id: `wall${k}_${j}`, pts: rectP(a, 0, b, h), holes, depth: [-t, 0], material: wm, layer: -5 });
  });
  doors.forEach((o, j) => {
    const [a, b] = span(o);
    if (o.h < h - 0.01 && !(Rm.shared.get(Rm.chain.segs.indexOf(g)) ?? []).some(([s0, s1]) => a >= s0 - 1e-6 && b <= s1 + 1e-6)) out.push({ id: `lintel${k}_${j}`, pts: rectP(a, o.h, b, h), depth: [-t, 0], material: wm, layer: -5 });
    out.push({ id: `sill${k}_${j}`, pts: rectP(a, -0.02, b, 0.006), depth: [-t, 0], material: 'trim', layer: -4 });
    if (o.leaf) out.push({ id: `leaf${k}_${j}`, pts: rectP(a + 0.004, 0.008, b - 0.004, o.h - 0.004), depth: [-t / 2 - 0.02, -t / 2 + 0.02], material: raw.door_material ?? 'frame', bevel: 0.006, group: `door${k}_${j}`, layer: 2 }); // T1 (B6): a door leaf, its own node
  });
  // frames round every opening (proud of the inner face)
  mine.forEach((o, j) => {
    const [a, b] = span(o), f = o.frame;
    if (!(f > 0)) return;
    const outer = o.door ? [[a - f, 0], [a - f, o.h + f], [b + f, o.h + f], [b + f, 0], [b, 0], [b, o.h], [a, o.h], [a, 0]] : rectP(a - f, o.sill - f, b + f, o.sill + o.h + f);
    out.push({ id: `frame${k}_${j}`, pts: o.door ? outer.reverse() : outer, ...(o.door ? {} : { holes: [rectP(a, o.sill, b, o.sill + o.h)] }), depth: [-t - 0.01, 0.035], material: raw.frame_material ?? 'frame', bevel: 0.008, layer: 2 });
    if (o.glass && !o.door) out.push({ id: `glass${k}_${j}`, pts: rectP(a, o.sill, b, o.sill + o.h), depth: [-t / 2 - 0.008, -t / 2 + 0.008], material: 'glass', layer: 2 });
  });
  const blocked = (u0, u1, v0, v1) => open.some(([a, b]) => u1 > a && u0 < b) || mine.some((o) => { const [a, b] = span(o, o.frame + 0.02), top = o.sill + o.h + o.frame + 0.02, bot = o.door ? -1 : o.sill - o.frame - 0.02; return u1 > a && u0 < b && v1 > bot && v0 < top; });
  // panels: a grid of chamfered plates with seams, skipping openings
  if (raw.panels) {
    const P = raw.panels === true ? {} : raw.panels, pw = P.w ?? 1.2, gap = P.gap ?? 0.02, v0 = P.from ?? 0.15, v1 = P.to ?? h - 0.1, ph = P.h ?? v1 - v0, pt = P.t ?? 0.03;
    const n = Math.max(1, Math.round((g.s1 - g.s0) / pw)), cw = (g.s1 - g.s0) / n, rows = Math.max(1, Math.round((v1 - v0) / ph)), rh = (v1 - v0) / rows;
    for (let i = 0; i < n; i++) for (let r = 0; r < rows; r++) {
      const u0 = g.s0 + i * cw + gap / 2, u1 = g.s0 + (i + 1) * cw - gap / 2, va = v0 + r * rh + gap / 2, vb = v0 + (r + 1) * rh - gap / 2;
      if (blocked(u0, u1, va, vb)) continue;
      out.push({ id: `panel${k}_${i}_${r}`, pts: rectP(u0, va, u1, vb), depth: [0, pt], material: P.material ?? 'panel', bevel: P.bevel ?? Math.min(0.012, pt * 0.45), ...(P.steps ? { steps: P.steps } : {}), layer: 1 });
    }
  }
  if (raw.ribs) {
    const B = raw.ribs === true ? {} : raw.ribs, every = B.every ?? 1.5, rw = B.w ?? 0.14, rt = B.t ?? 0.09;
    const n = Math.max(1, Math.round((g.s1 - g.s0) / every));
    for (let i = 0; i <= n; i++) {
      const u = g.s0 + ((g.s1 - g.s0) * i) / n, a = Math.max(g.s0, u - rw / 2), b = Math.min(g.s1, u + rw / 2);
      if (b - a < rw * 0.4 || blocked(a, b, 0, h)) continue;
      out.push({ id: `rib${k}_${i}`, pts: [[a, 0], [b, 0], [b, h], [a, h]], depth: [0, rt], material: B.material ?? 'rib', bevel: Math.min(0.02, rt * 0.3), layer: 3 });
    }
  }
  for (const [j, T] of (raw.trims ?? []).entries()) {
    const v0 = T.v ?? 0, th = T.h ?? 0.12, tt = T.t ?? 0.03;
    const cuts = mine.filter((o) => (o.door ? 0 : o.sill - o.frame) < v0 + th && o.sill + o.h + o.frame > v0).map((o) => span(o, o.frame));
    minus(g.s0, g.s1, [...cuts, ...open]).forEach(([a, b], i) => out.push({ id: `trim${k}_${j}_${i}`, pts: rectP(a, v0, b, v0 + th), depth: [0, tt], material: T.material ?? 'trim', bevel: Math.min(0.01, tt * 0.4), layer: 4 }));
  }
  return out;
}

/** The door leaves' groups: {door<k>_<j>: {pivot:[hinge u, 0, -t/2]}} (hinge on the left end seen from inside, leaf:"right" the other). */
function leafGroups(Rm, ops) {
  const out = {};
  Rm.chain.segs.forEach((g, k) => ops.filter((o) => o.seg === g && o.door).forEach((o, j) => { if (o.leaf) out[`door${k}_${j}`] = { pivot: [r4(o.leaf === 'right' ? o.u + o.w / 2 : o.u - o.w / 2), 0, r4(-Rm.wall_t / 2)] }; }));
  return out;
}/** Spans of a polygon on the line across = c (local axes): [[a0, a1], ..]. */
function scan(Q, c) {
  const xs = [];
  for (let i = 0; i < Q.length; i++) { const a = Q[i], b = Q[(i + 1) % Q.length]; if ((a[1] > c) !== (b[1] > c)) xs.push(a[0] + ((c - a[1]) * (b[0] - a[0])) / (b[1] - a[1])); }
  xs.sort((p, q) => p - q);
  const out = []; for (let i = 0; i + 1 < xs.length; i += 2) out.push([xs[i], xs[i + 1]]); return out;
}

/** Every part of one room. -> {parts, counts, lights:[..], cameras, notes} */
export function roomParts(Rm, bp, { idPrefix = '' } = {}) {
  const mats = archMats(bp), raw = Rm.raw, pid = `${idPrefix}${Rm.id}`, y = Rm.floor, h = Rm.h, t = Rm.wall_t, parts = [], notes = [], lightsOut = [];
  const counts = { walls: 0, openings: Rm.openings.length, panels: 0, ribs: 0, lights: 0, items: 0, holes: 0, booleans: 0 };
  const F = (role) => materialFields(role, mats);
  const ops = Rm.openings.map((o) => { const g = Rm.segOf(o.edge); return { ...o, seg: g, u: g.s0 + o.at }; });
  for (const o of ops) if (o.at - o.w / 2 < -1e-6 || o.at + o.w / 2 > o.seg.s1 - o.seg.s0 + 1e-6) notes.push(`room "${Rm.id}": opening on edge ${o.edge} at ${o.at} runs past the wall (length ${r4(o.seg.s1 - o.seg.s0)} m)`);
  // floor and ceiling slabs over the walls
  const outer = (Rm.joinedLater?.size ? offsetEdges(Rm.pts, slabOffsets(Rm, t)) : offsetOutline(Rm.pts, t)).map((p) => p.map(r4)); // T3: joined rooms' slabs meet edge to edge
  const zones = (raw.floor?.zones ?? []).map((z, k) => ({ ...z, pts: expandPts(z.pts, `rooms.${Rm.id}.floor.zones[${k}].pts`) }));
  const sunk = zones.filter((z) => fin(z.h) && z.h < 0);
  parts.push({ type: 'plate', plane: 'xz', id: `${pid}_floor`, points: outer, t: raw.floor_t ?? 0.2, grow: 'in', at: [0, r4(y), 0], ...(sunk.length ? { holes: sunk.map((z) => z.pts.map((p) => p.map(r4))) } : {}), ...F(raw.floor?.material ?? 'floor') });
  const surf = raw.floor?.surface;
  if (surf && surf !== 'plain') parts.push({ type: 'relief', id: `${pid}_floor_relief`, points: offsetOutline(Rm.pts, -0.02).map((p) => p.map(r4)), at: [0, r4(y - 0.02), 0], ...Object.fromEntries(RELIEF_KEYS.filter((k) => raw.floor?.relief?.[k] !== undefined).map((k) => [k, raw.floor.relief[k]])), pattern: surf });
  zones.forEach((z, k) => {
    if (!fin(z.h) || z.h === 0) return;
    const M = F(z.material ?? 'floor');
    if (z.h > 0) parts.push({ type: 'plate', plane: 'xz', id: `${pid}_zone${k}`, points: z.pts.map((p) => p.map(r4)), t: r4(z.h), grow: 'out', at: [0, r4(y), 0], chamfer: Math.min(0.02, z.h * 0.3), ...M });
    else {
      parts.push({ type: 'plate', plane: 'xz', id: `${pid}_zone${k}`, points: z.pts.map((p) => p.map(r4)), t: 0.1, grow: 'in', at: [0, r4(y + z.h), 0], ...M });
      parts.push({ type: 'plate', plane: 'xz', id: `${pid}_zone${k}_rim`, points: offsetOutline(z.pts, 0.08).map((p) => p.map(r4)), holes: [z.pts.map((p) => p.map(r4))], t: r4(-z.h), grow: 'out', at: [0, r4(y + z.h), 0], ...F('trim') });
    }
  });
  if (raw.ceiling !== false) parts.push({ type: 'plate', plane: 'xz', id: `${pid}_ceiling`, points: outer, t: raw.ceiling_t ?? 0.15, grow: 'out', at: [0, r4(y + h), 0], ...F(raw.ceiling?.material ?? 'ceiling') });
  // walls: generated paths per segment + the drawn wall elevations
  const r = elevationParts({ id: pid, paths: [], materials: mats, chain: Rm.chain, base: y, wall_t: t, groups: leafGroups(Rm, ops), extra: (g, k) => wallPaths(Rm, g, k, ops, mats) });
  parts.push(...r.parts); notes.push(...r.notes);
  counts.walls = Rm.chain.segs.length; counts.holes += r.counts.holes; counts.booleans += r.counts.booleans;
  counts.panels = r.parts.filter((p) => /_panel\d/.test(p.id ?? '')).length; counts.ribs = r.parts.filter((p) => /_rib\d/.test(p.id ?? '')).length;
  for (const [j, W] of (raw.walls ?? []).entries()) {
    if (!W || !Array.isArray(W.paths)) throw new Error(`rooms.${Rm.id}.walls[${j}] must be {edges?:[i0,i1], paths:[..]} (u from the left end seen from inside, v up from the floor, depth + into the room)`);
    const e = chainOf(Rm.pts, { edges: wallEdges(W.edges, Rm.pts.length, `rooms.${Rm.id}.walls[${j}]`), facing: 'in' });
    const q = elevationParts({ id: `${pid}_w${j}`, paths: W.paths, stamps: bp.stamps, materials: mats, chain: e, base: y, depth: W.depth ?? [0, 0.04], wall_t: t, groups: W.groups });
    parts.push(...q.parts); notes.push(...q.notes); counts.holes += q.counts.holes; counts.booleans += q.counts.booleans;
  }
  // ceiling grid in the frame of the first wall
  const C = raw.ceiling ?? {}, g0 = Rm.chain.segs[0], ax = g0.d, cr = g0.n;
  const loc = Rm.pts.map((p) => [p[0] * ax[0] + p[1] * ax[1], p[0] * cr[0] + p[1] * cr[1]]), W3 = (a, c) => [a * ax[0] + c * cr[0], a * ax[1] + c * cr[1]];
  if (C.grid && raw.ceiling !== false) {
    const G = C.grid === true ? {} : C.grid, pitch = [].concat(G.pitch ?? 1.2), bw = G.w ?? 0.08, bt = G.t ?? 0.08;
    let n = 0;
    for (const [axis, P] of [[0, pitch[0]], [1, pitch[1] ?? pitch[0]]]) {
      const Q = axis === 0 ? loc : loc.map(([a, c]) => [c, a]), cs = Q.map((q) => q[1]), c0 = Math.min(...cs), c1 = Math.max(...cs);
      for (let c = c0 + P; c < c1 - P * 0.25; c += P) for (const [a0, a1] of scan(Q, c)) {
        const rc = axis === 0 ? [[a0, c - bw / 2], [a1, c - bw / 2], [a1, c + bw / 2], [a0, c + bw / 2]] : [[c - bw / 2, a0], [c + bw / 2, a0], [c + bw / 2, a1], [c - bw / 2, a1]];
        parts.push({ type: 'plate', plane: 'xz', id: `${pid}_grid${n++}`, points: rc.map(([a, cc]) => W3(a, cc).map(r4)), t: r4(bt), grow: 'in', at: [0, r4(y + h), 0], chamfer: Math.min(0.01, bt * 0.3), ...F(G.material ?? 'rib') });
      }
    }
  }
  // lights: fixtures (emissive) + light parts; haze cards and bounce fills when asked
  const A = raw.atmosphere ?? {}, floorCol = F(raw.floor?.material ?? 'floor').color;
  let L = Rm.lights === false ? [] : Rm.lights === 'auto' ? [] : Rm.lights;
  if (Rm.lights === 'auto') {
    const sp = raw.light_every ?? 2.4, inner = offsetOutline(Rm.pts, -0.5), as = loc.map((q) => q[0]), cs = loc.map((q) => q[1]);
    const a0 = Math.min(...as), a1 = Math.max(...as), c0 = Math.min(...cs), c1 = Math.max(...cs), na = Math.max(1, Math.round((a1 - a0) / sp)), nc = Math.max(1, Math.round((c1 - c0) / sp));
    for (let i = 0; i < na; i++) for (let j = 0; j < nc; j++) { const p = W3(a0 + ((i + 0.5) * (a1 - a0)) / na, c0 + ((j + 0.5) * (c1 - c0)) / nc); if (inside(p, inner)) L.push({ kind: 'panel', at: p }); }
    if (!L.length) { const c = Rm.pts.reduce((s, p) => [s[0] + p[0] / Rm.pts.length, s[1] + p[1] / Rm.pts.length], [0, 0]); L.push({ kind: 'panel', at: c }); }
  }
  const ceilY = y + h - (C.grid ? (C.grid.t ?? 0.08) : 0);
  const lp = lightParts(L, { pid, y, h, ceilAt: () => ceilY, A, floorCol, color: raw.light_color, room: Rm });
  parts.push(...lp.parts); lightsOut.push(...lp.lights); counts.lights += lp.count;
  // light shafts through windows (shaft:true on an opening, or atmosphere.shafts)
  for (const o of ops.filter((x) => x.shaft || (A.shafts && !x.door))) { // T1: a door with shaft:true gets one too
    const g = o.seg, c = [g.A[0] + g.d[0] * (o.u - g.s0), g.A[1] + g.d[1] * (o.u - g.s0)], S = A.shafts === true || !A.shafts ? {} : A.shafts;
    parts.push({ type: 'god_ray', id: `${pid}_shaft_${o.edge}_${r4(o.at)}`.replace(/\./g, 'p'), w: r4(o.w), h: r4(Math.min(h, o.h * 1.8)), color: S.color ?? '#fff1d0', opacity: S.opacity ?? 0.22, dir: Array.isArray(S.dir) ? S.dir : [r4(g.n[0]), -0.6, r4(g.n[1])], at: [r4(c[0]), r4(y + o.sill + o.h), r4(c[1])] });
  }
  { const xs = Rm.pts.map((p) => p[0]), zs = Rm.pts.map((p) => p[1]); parts.push(...roomAtmosphere({ pid, box: [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)], y, h, A, floorCol, lights: lightsOut })); } // T1: room bounce, haze fill, interior marker
  // items at plan points
  const it = kitParts(raw.items ?? [], { y, mats, prefix: `${pid}_it`, where: `rooms.${Rm.id}.items` });
  parts.push(...it.parts); counts.items = it.count; notes.push(...it.notes);
  return { parts, counts, lights: lightsOut, cameras: it.cameras, notes };
}
