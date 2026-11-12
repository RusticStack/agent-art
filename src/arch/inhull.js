// Rooms inside a hull (T1, limit B2). rooms.<id> = {inside_of:"<hull path id>", z?:[z0, z1], wall_t?, floor?, h?, ..}:
// the room's shell follows the inner offset of the build_hull mass drawn with that path id (top + side [+ front]
// views of the same blueprint), wall_t (the skin thickness) in from the hull's outside, between the stations z0..z1.
// Built parts: a lining skin (liner part, a closed solid), a cavity cutter that hollows the hull part to the lining's
// back face (hollow:false keeps the hull solid), a floor (and a flat ceiling when h is given), end bulkheads, and the
// openings: side doors and windows (left = +x, right = -x), roof hatches (top) and end doors (front = +z, back = -z),
// each cut through the lining AND the hull skin by the same cutter, with a frame that also closes the gap between the
// lining and the skin, and glass in windows. Kit items and lights work as in plan rooms.
import { loadBlueprint, findPath } from '../model/bpread.js';
import { hullFrame } from '../model/hullsec.js';
import { materialFields } from '../model/blueprint.js';
import { kitParts } from './kit.js';
import { archMats } from './building.js';
import { r4 } from './facade.js';
import { lightParts, roomAtmosphere } from './lights.js';
import { pushOut, slopeOffsets } from './liner.js';
import { hullWallDetail } from './inhulldetail.js';

export const HULL_SIDES = ['left', 'right', 'top', 'front', 'back'];
const fin = (x) => typeof x === 'number' && Number.isFinite(x);
const num = (v, d, where) => { const x = v ?? d; if (!fin(x) || x <= 0) throw new Error(`${where} must be a number > 0 (metres)`); return x; };

/** [min, max] of where a closed outline crosses the line coord[ax] = c (ax 1: a horizontal line y = c -> x span; ax 0: x = c -> y span). */
export function spanAt(P, c, ax = 1) {
  const o = 1 - ax, xs = [];
  for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; if ((a[ax] > c) !== (b[ax] > c)) xs.push(a[o] + ((c - a[ax]) * (b[o] - a[o])) / (b[ax] - a[ax])); }
  return xs.length >= 2 ? [Math.min(...xs), Math.max(...xs)] : null;
}

/** The hull's frame options so the liner follows the skin build_hull makes (H = the hull part: {mode, round}). */
function frameOpts(B, hid, H, raw) {
  const base = { around: raw.around ?? 48, samples: 32 };
  if (raw.round !== undefined) return { ...base, round: raw.round, section: 'round' };
  const smooth = (H?.mode ?? (B.sections?.[hid] ? 'smooth' : 'faceted')) !== 'faceted';
  if (smooth) return { ...base, round: H?.round ?? 1 };
  return findPath(B, 'front', hid) ? base : { ...base, round: 0, section: 'round' }; // faceted, no front view: a box section
}

/** Normalised hull room (geometry worked out here: stations, floor, openings). Throws with the fix. */
export function normHullRoom(id, r, bp, H = null) {
  const where = `rooms.${id}`, hid = r.inside_of;
  if (typeof hid !== 'string' || !hid) throw new Error(`${where}.inside_of must be the id of a hull path (drawn in the top and side views; built by a build_hull part)`);
  let B, fr;
  try { B = loadBlueprint(bp); fr = hullFrame(B, hid, frameOpts(B, hid, H, r)); } catch (e) { throw new Error(`${where}.inside_of "${hid}": ${e.message}`); }
  const t = num(r.wall_t, 0.12, `${where}.wall_t`), lt = num(r.liner_t, Math.min(0.04, t * 0.5), `${where}.liner_t`);
  if (lt >= t) throw new Error(`${where}.liner_t (${lt}) must be less than wall_t (${t}): the lining sits inside the skin`);
  const ring = (z) => { const b = fr.box(z), c = fr.curve(z), cx = (b.xl + b.xr) / 2, hx = (b.xr - b.xl) / 2, cy = (b.yb + b.yt) / 2, hy = (b.yt - b.yb) / 2; return { P: c.pts.map(([u, v]) => [cx + u * hx, cy + v * hy]), hx, hy }; };
  const ok = (z) => { const q = ring(z); return q.hx > t * 1.6 && q.hy > t * 1.6; };
  let [za, zb] = Array.isArray(r.z) ? r.z.map(Number) : [fr.z0, fr.z1];
  if (!(fin(za) && fin(zb) && zb > za)) throw new Error(`${where}.z must be [z0, z1] metres along the hull, z0 < z1 (hull: ${r4(fr.z0)}..${r4(fr.z1)})`);
  za = Math.max(za, fr.z0 + t); zb = Math.min(zb, fr.z1 - t);
  const step = (zb - za) / 64;
  while (za < zb && !ok(za)) za += step;
  while (zb > za && !ok(zb)) zb -= step;
  if (!(zb - za > 0.3)) throw new Error(`${where}: the hull "${hid}" is too thin for a room ${t} m inside its skin there; give z:[z0, z1] where it is wider or a smaller wall_t`);
  const zs = [za, ...fr.zs.filter((z) => z > za + 1e-3 && z < zb - 1e-3), zb];
  // K1 (T1 gap): wall_t along the skin's true normal: where the hull grows or shrinks along z the in-plane inset is
  // t * sqrt(1 + slope^2), so a sloping nose or tail keeps its full wall (true_normal:false = the old in-plane inset)
  const hz = Math.max(1e-3, (fr.z1 - fr.z0) * 0.004);
  const inner = (z) => { const P = ring(z).P; if (r.true_normal === false) return pushOut(P, -t); const z0 = Math.max(fr.z0, z - hz), z1 = Math.min(fr.z1, z + hz); return pushOut(P, slopeOffsets(P, t, z0 < z ? ring(z0).P : null, z1 > z ? ring(z1).P : null, z - z0, z1 - z).map((d) => -d)); };
  const zm = (za + zb) / 2, Im = inner(zm), ys = Im.map((p) => p[1]), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const floor = fin(r.floor) ? r.floor : r4(y0 + 0.3 * (y1 - y0));
  const top = fin(r.h) ? floor + r.h : null;
  if (!spanAt(Im, floor)) throw new Error(`${where}.floor ${floor} is outside the hull's inside at its middle (inner height ${r4(y0)}..${r4(y1)} m)`);
  const openings = (r.openings ?? []).map((o, k) => {
    const w = `${where}.openings[${k}]`;
    if (!o || !HULL_SIDES.includes(o.side)) throw new Error(`${w} must be {side: ${HULL_SIDES.join('|')}, z? (metres along the hull: left / right / top), x? (front / back / top), w, h, sill?:0 (0 = a door), glass?, through?}`);
    const isTop = o.side === 'top', sill = isTop ? 0 : o.sill ?? (o.kind === 'window' ? 0.9 : 0);
    return { side: o.side, z: fin(o.z) ? o.z : zm, x: fin(o.x) ? o.x : (fr.box(zm).xl + fr.box(zm).xr) / 2, w: num(o.w, isTop ? 0.8 : sill > 0 ? 1.0 : 0.9, `${w}.w`), h: num(o.h, isTop ? 0.8 : sill > 0 ? 0.7 : 1.9, `${w}.h`), sill, frame: o.frame ?? 0.05, glass: o.glass ?? (!isTop && sill > 0), through: o.through, shaft: !!o.shaft };
  });
  const xs = Im.map((p) => p[0]);
  return { id, hull: true, inside_of: hid, raw: r, wall_t: t, liner_t: lt, floor, h: top === null ? r4(y1 - floor) : r.h, top, za, zb, zs, ring, inner, fr, openings, lights: r.lights ?? 'auto', pts: [[Math.min(...xs), za], [Math.max(...xs), za], [Math.max(...xs), zb], [Math.min(...xs), zb]].map((p) => p.map(r4)) };
}

/** Every part of a hull room. hulls: Map(path id -> {id (the build_hull part id), mode, round}). -> {parts, counts, lights, cameras, notes} */
export function hullRoomParts(Rm, bp, { hulls = new Map() } = {}) {
  const mats = archMats(bp), raw = Rm.raw, pid = Rm.id, parts = [], notes = [], F = (role) => materialFields(role, mats);
  const { floor, top, za, zb, zs, liner_t: lt } = Rm, H = hulls.get(Rm.inside_of);
  const lo = floor - 0.02, hi = top === null ? Infinity : top + 0.02;
  const clamp = (P) => P.map(([x, y]) => [r4(x), r4(Math.min(hi, Math.max(lo, y)))]);
  const st = zs.map((z) => ({ z: r4(z), points: clamp(Rm.inner(z)) }));
  const wm = F(raw.wall_material ?? 'panel');
  parts.push({ type: 'liner', id: `${pid}_shell`, stations: st, t: r4(lt), ...wm });
  const counts = { stations: st.length, openings: Rm.openings.length, cutters: 0, items: 0, lights: 0 };
  if (!H) notes.push(`room "${pid}": no build_hull part builds "${Rm.inside_of}" in this model, so the hull is not hollowed or cut; add {type:"build_hull", id:"${Rm.inside_of}", path:"${Rm.inside_of}"} and build_place again`);
  else if (!H.id) notes.push(`room "${pid}": the build_hull part of "${Rm.inside_of}" has no id; give it id:"${Rm.inside_of}" so the room can cut it`);
  const hullId = H?.id;
  const cut = (base, extra = {}) => {
    parts.push({ ...base, id: `${base.id}_cut`, boolean: 'subtract', target: `${pid}_shell` }); counts.cutters++;
    if (hullId && extra.hull !== false) { parts.push({ ...base, id: `${base.id}_hcut`, boolean: 'subtract', target: hullId, keep_target: true }); counts.cutters++; }
  };
  if (hullId && raw.hollow !== false) { parts.push({ type: 'liner', id: `${pid}_cavity`, solid: true, stations: st, t: r4(lt), boolean: 'subtract', target: hullId, keep_target: true }); counts.cutters++; }
  // floor (and a flat ceiling): the inner outline's span at that height, station by station
  const slab = (y, id, grow, role, t) => {
    const L = [], R = [];
    for (const z of zs) { const s = spanAt(Rm.inner(z), y); if (s) { L.push([r4(s[0]), r4(z)]); R.push([r4(s[1]), r4(z)]); } }
    if (L.length >= 2) parts.push({ type: 'plate', plane: 'xz', id, points: [...L, ...R.reverse()], t, grow, at: [0, r4(y), 0], ...F(role) });
  };
  slab(floor, `${pid}_floor`, 'in', raw.floor_material ?? 'floor', raw.floor_t ?? 0.06);
  if (top !== null) slab(top, `${pid}_ceiling`, 'out', raw.ceiling_material ?? 'ceiling', 0.04);
  // the end bulkheads, with the front / back openings as holes
  const ends = [[za, -1, 'back'], [zb, 1, 'front']];
  for (const [z, s, side] of ends) {
    const ring3 = (P) => P.map(([x, y]) => [x, y, r4(z - s * 0.001)]);
    const P = clamp(Rm.inner(z)).filter((p, i, A) => i === 0 || Math.hypot(p[0] - A[i - 1][0], p[1] - A[i - 1][1]) > 1e-4);
    const holes = Rm.openings.filter((o) => o.side === side).map((o) => ring3([[o.x - o.w / 2, floor + o.sill], [o.x + o.w / 2, floor + o.sill], [o.x + o.w / 2, floor + o.sill + o.h], [o.x - o.w / 2, floor + o.sill + o.h]]).map((p) => p.map(r4)));
    parts.push({ type: 'plate', id: `${pid}_bulkhead_${side}`, points: ring3(P), holes, t: r4(lt), grow: 'out', toward: [0, 0, -s], ...wm });
  }
  // openings through the lining and the skin
  const skin = (z) => Rm.ring(z).P;
  Rm.openings.forEach((o, j) => {
    const id = `${pid}_open${j}`, f = o.frame, y0 = floor + o.sill, y1 = y0 + o.h;
    if (o.side === 'left' || o.side === 'right') {
      const s = o.side === 'left' ? 1 : -1, z0 = o.z - o.w / 2, z1 = o.z + o.w / 2, b = Rm.fr.box(o.z), cx = (b.xl + b.xr) / 2;
      const corners = [[z0, y0], [z0, y1], [z1, y0], [z1, y1]];
      const xIn = corners.map(([z, y]) => spanAt(Rm.inner(z), y)), xOut = corners.map(([z, y]) => spanAt(skin(z), y));
      if (xIn.some((q) => !q) || xOut.some((q) => !q)) { notes.push(`room "${pid}": opening ${j} (${o.side}) at z ${o.z} runs past the inside of the hull; move it or make it smaller`); return; }
      const xi = s > 0 ? Math.min(...xIn.map((q) => q[1])) - 0.03 : Math.max(...xIn.map((q) => q[0])) + 0.03, xo = s > 0 ? Math.min(...xOut.map((q) => q[1])) - 0.004 : Math.max(...xOut.map((q) => q[0])) + 0.004;
      const rect = (x, e = 0) => [[x, y0 - e, z0 - e], [x, y1 + e, z0 - e], [x, y1 + e, z1 + e], [x, y0 - e, z1 + e]].map((p) => p.map(r4));
      cut({ type: 'plate', id, points: rect(cx), t: r4(Math.abs(b.xr - b.xl) + 1), grow: 'out', toward: [s, 0, 0] });
      if (f > 0 && Math.abs(xo - xi) > 0.01) parts.push({ type: 'plate', id: `${id}_frame`, points: rect(xi, f), holes: [rect(xi)], t: r4(Math.abs(xo - xi)), grow: 'out', toward: [s, 0, 0], ...F(raw.frame_material ?? 'frame') });
      if (o.glass) parts.push({ type: 'plate', id: `${id}_glass`, points: rect(r4((xi + xo) / 2)), t: 0.012, grow: 'center', toward: [s, 0, 0], ...F('glass') });
    } else if (o.side === 'top') {
      const x0 = o.x - o.w / 2, x1 = o.x + o.w / 2, z0 = o.z - o.h / 2, z1 = o.z + o.h / 2;
      const corners = [[x0, z0], [x0, z1], [x1, z0], [x1, z1]];
      const yIn = corners.map(([x, z]) => spanAt(Rm.inner(z), x, 0)), yOut = corners.map(([x, z]) => spanAt(skin(z), x, 0));
      if (yIn.some((q) => !q) || yOut.some((q) => !q)) { notes.push(`room "${pid}": hatch ${j} at z ${o.z} runs past the hull's roof; move it or make it smaller`); return; }
      const yi = Math.min(Math.min(...yIn.map((q) => q[1])) - 0.03, top ?? Infinity), yo = Math.min(...yOut.map((q) => q[1])) - 0.004, b = Rm.fr.box(o.z);
      const rect = (y, e = 0) => [[x0 - e, y, z0 - e], [x1 + e, y, z0 - e], [x1 + e, y, z1 + e], [x0 - e, y, z1 + e]].map((p) => p.map(r4));
      cut({ type: 'plate', id, points: rect(r4(floor + 0.05)), t: r4(b.yt - floor + 1), grow: 'out', toward: [0, 1, 0] });
      if (f > 0 && yo - yi > 0.01) parts.push({ type: 'plate', id: `${id}_frame`, points: rect(yi, f), holes: [rect(yi)], t: r4(yo - yi), grow: 'out', toward: [0, 1, 0], ...F(raw.frame_material ?? 'frame') });
      if (o.glass) parts.push({ type: 'plate', id: `${id}_glass`, points: rect(r4((yi + yo) / 2)), t: 0.012, grow: 'center', toward: [0, 1, 0], ...F('glass') });
    } else {
      // an end door: a hole in the bulkhead (made above); through the hull end too when the room reaches it
      const s = o.side === 'front' ? 1 : -1, z = s > 0 ? zb : za, end = s > 0 ? Rm.fr.z1 : Rm.fr.z0;
      const through = o.through ?? Math.abs(end - z) < Rm.wall_t + 0.5;
      const rect = (zz, e = 0) => [[o.x - o.w / 2 - e, y0 - e, zz], [o.x + o.w / 2 + e, y0 - e, zz], [o.x + o.w / 2 + e, y1 + e, zz], [o.x - o.w / 2 - e, y1 + e, zz]].map((p) => p.map(r4));
      if (f > 0) parts.push({ type: 'plate', id: `${id}_frame`, points: rect(r4(z - s * 0.03), f), holes: [rect(r4(z - s * 0.03))], t: r4(0.03 + (through ? Math.abs(end - z) * 0.5 : lt)), grow: 'out', toward: [0, 0, s], ...F(raw.frame_material ?? 'frame') });
      if (through && hullId) { parts.push({ type: 'plate', id: `${id}_hcut`, points: rect(r4(z - s * 0.01)), t: r4(Math.abs(end - z) + 1), grow: 'out', toward: [0, 0, s], boolean: 'subtract', target: hullId, keep_target: true }); counts.cutters++; }
      if (o.glass) parts.push({ type: 'plate', id: `${id}_glass`, points: rect(r4(z)), t: 0.012, grow: 'center', toward: [0, 0, s], ...F('glass') });
    }
  });
  // X1: panels, trims, ribs and drawn wall elevations on the lining (they used to be dropped silently)
  if (raw.panels || raw.ribs || raw.trims?.length || raw.walls?.length) {
    const det = hullWallDetail(Rm, bp, mats, { pid, clampRing: (z) => clamp(Rm.inner(z)), liner: `${pid}_shell` });
    parts.push(...det.parts); notes.push(...det.notes); Object.assign(counts, det.counts);
  }
  // lights along the roof line, kit items on the floor
  const ceilAt = (p) => { const s = spanAt(Rm.inner(Math.min(zb, Math.max(za, p[1]))), p[0], 0); return Math.min(top ?? Infinity, s ? s[1] : floor + 2) - 0.04; };
  let L = Rm.lights === false ? [] : Array.isArray(Rm.lights) ? Rm.lights : [];
  if (Rm.lights === 'auto') {
    const cx = (Rm.fr.box((za + zb) / 2).xl + Rm.fr.box((za + zb) / 2).xr) / 2, n = Math.max(1, Math.round((zb - za) / (raw.light_every ?? 2)));
    for (let i = 0; i < n; i++) L.push({ kind: 'panel', at: [cx, za + ((i + 0.5) * (zb - za)) / n], size: [0.4, 0.25] });
  }
  const lp = lightParts(L, { pid, y: floor, h: Rm.h, ceilAt, A: raw.atmosphere ?? {}, floorCol: F(raw.floor_material ?? 'floor').color ?? '#808080', color: raw.light_color, room: Rm });
  parts.push(...lp.parts); counts.lights = lp.count;
  // T1 (B9): room bounce / haze fill / interior marker, and light shafts in through windows and hatches
  const A = raw.atmosphere ?? {}, S = A.shafts && typeof A.shafts === 'object' ? A.shafts : {}, xsI = Rm.inner((za + zb) / 2).map((p) => p[0]);
  parts.push(...roomAtmosphere({ pid, box: [Math.min(...xsI), za, Math.max(...xsI), zb], y: floor, h: Rm.h, A, floorCol: F(raw.floor_material ?? 'floor').color ?? '#808080', lights: lp.lights }));
  Rm.openings.forEach((o, j) => {
    if (!(o.shaft || (A.shafts && (o.glass || o.side === 'top')))) return;
    const s = o.side === 'left' ? 1 : o.side === 'right' ? -1 : 0, cx = (Rm.fr.box(o.z).xl + Rm.fr.box(o.z).xr) / 2;
    if (o.side === 'front' || o.side === 'back') return;
    const at = o.side === 'top' ? [o.x, ceilAt([o.x, o.z]), o.z] : [spanAt(Rm.inner(o.z), floor + o.sill + o.h)?.[s > 0 ? 1 : 0] ?? cx, floor + o.sill + o.h, o.z];
    parts.push({ type: 'god_ray', id: `${pid}_shaft${j}`, w: r4(o.w), h: r4(Math.min(Rm.h, o.side === 'top' ? Rm.h : o.h * 1.8)), color: S.color ?? '#fff1d0', opacity: S.opacity ?? 0.22, dir: Array.isArray(S.dir) ? S.dir : o.side === 'top' ? [0, -1, 0] : [-s, -0.6, 0], at: at.map(r4) });
  });
  const it = kitParts(raw.items ?? [], { y: floor, mats, prefix: `${pid}_it`, where: `rooms.${pid}.items` });
  parts.push(...it.parts); counts.items = it.count; notes.push(...it.notes);
  return { parts, counts, lights: lp.lights, cameras: it.cameras, notes };
}

/** The build_hull parts of a model: Map(path id -> {id, mode, round}). */
export function hullsOf(parts = []) {
  const out = new Map();
  for (const p of parts) {
    if (!p || p.type !== 'build_hull' || p.hidden) continue;
    const list = Array.isArray(p.path ?? p.paths) ? p.path ?? p.paths : [p.path ?? 'hull'];
    for (const h of list) { const id = typeof h === 'string' ? h : h?.id; if (id && !out.has(id)) out.set(id, { id: p.id, mode: p.mode, round: (typeof h === 'object' ? h.round : undefined) ?? p.round }); }
  }
  return out;
}
