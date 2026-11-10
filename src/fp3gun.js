// fp3 gun kit: original guns from real-component blocks (receiver, barrel, shroud, mag, grip, stock,
// trigger, action, sights, details) -> an ordinary art_model def in cm (gun space: origin = the
// trigger hand's grip anchor, -Z = muzzle, +Y up, +X right) with sockets, moving-part nodes and state
// poses, plus a realism report (R1-R14). Agent-facing coordinates are [fwd, up(, right)] in cm.
import { hex3, MAT3_DEFS } from './fp3style.js';
import { GUN_CLASSES, gunModel } from './fpkit.js';
import { buildRig } from './fpsweep.js';
import { posedWorld } from './modelrig.js';

const r2 = (v) => Math.round(v * 100) / 100;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** Per-class geometry defaults (cm). */
export const CLASS3 = {
  pistol: { bore: 3.2, len: [16, 28], recLen: 18, recH: 4.8, barrel: 11, r: 0.6, mag: 'box', action: 'slide', stock: 'none', sights: 'notch_post', flash: 9 },
  smg: { bore: 4.6, len: [35, 70], recLen: 20, recH: 6, barrel: 20, r: 0.75, mag: 'box', action: 'charging', stock: 'wire', sights: 'irons', flash: 11 },
  rifle: { bore: 5.2, len: [60, 105], recLen: 24, recH: 6.4, barrel: 40, r: 0.8, mag: 'curved', action: 'charging', stock: 'fixed', sights: 'irons', flash: 14 },
  dmr: { bore: 5.2, len: [85, 120], recLen: 26, recH: 6.4, barrel: 52, r: 0.9, mag: 'box', action: 'charging', stock: 'fixed', sights: 'scope', flash: 15 },
  shotgun: { bore: 4.6, len: [45, 110], recLen: 22, recH: 6.2, barrel: 40, r: 1.0, mag: 'tube', action: 'pump', stock: 'none', sights: 'bead', flash: 22 },
  lmg: { bore: 5.6, len: [90, 125], recLen: 30, recH: 7, barrel: 52, r: 1.1, mag: 'drum', action: 'charging', stock: 'fixed', sights: 'irons', flash: 16 },
  sniper: { bore: 5.0, len: [90, 130], recLen: 24, recH: 5.6, barrel: 56, r: 1.0, mag: 'box', action: 'bolt', stock: 'fixed', sights: 'scope', flash: 18 },
  launcher: { bore: 6.5, len: [60, 110], recLen: 26, recH: 7.4, barrel: 50, r: 3.2, mag: 'internal', action: 'break', stock: 'none', sights: 'irons', flash: 18 },
};

const TYPES = {
  shroud: ['tube', 'box', 'wood', 'pump', 'vented', 'none'],
  mag: ['box', 'curved', 'drum', 'tube', 'internal', 'none'],
  grip: ['pistol', 'straight', 'sawn', 'wrapped'],
  stock: ['fixed', 'skeleton', 'rebar', 'wire', 'sawn', 'none'],
  action: ['bolt', 'charging', 'pump', 'slide', 'hammer', 'break'],
  sights: ['irons', 'notch_post', 'ghost_ring', 'bead', 'scope', 'pipe_scope', 'none'],
  detail: ['tape', 'wire', 'rag', 'clamp', 'weld', 'rivets', 'screws', 'plate', 'sling_mount', 'rail', 'bayonet_lug', 'shell_holder'],
};
const COMMON = ['kind', 'type', 'id', 'material'];
const FIELDS = {
  receiver: ['len', 'h', 'w', 'at', 'bevel', 'profile', 'port', 'pins', 'welds', 'seam'],
  barrel: ['len', 'r', 'profile', 'crown'],
  shroud: ['len', 'r', 'w', 'h', 'at', 'grooves', 'vents'],
  mag: ['len', 'w', 'd', 'r', 'at', 'rake'],
  grip: ['rake', 'len', 'w', 'd'],
  stock: ['len', 'drop', 'w', 'h'],
  trigger: ['guard', 'at'],
  action: ['travel'],
  sights: ['up', 'zoom', 'len', 'r_tube', 'r_ocular', 'r_objective', 'eye_relief', 'reticle', 'rings', 'at'],
  detail: ['on', 'at', 'len', 'row', 'count', 'side', 'size', 'r', 'pitch', 'from', 'to'],
};
export const KINDS = Object.keys(FIELDS);
const DEFAULT_MAT = { receiver: 'steel_parkerized', barrel: 'steel_blued', shroud: 'polymer_black', mag: 'steel_dark', grip: 'polymer_black', stock: 'wood_walnut', trigger: 'steel_bare', action: 'steel_bare', sights: 'steel_dark' };
const DETAIL_MAT = { tape: 'duct_tape', wire: 'copper_wire', rag: 'rag_cloth', clamp: 'steel_bare', weld: 'weld', rivets: 'steel_bare', screws: 'steel_bare', plate: 'steel_bare', sling_mount: 'steel_dark', rail: 'steel_dark', bayonet_lug: 'steel_dark', shell_holder: 'polymer_black' };
const HELP = 'see art_help {topic:"fp", section:"blocks"}';

/** Validate + id the blocks. */
export function normBlocks(blocks) {
  if (!Array.isArray(blocks)) throw new Error(`blocks must be an array of {kind, ...} (${HELP})`);
  const seen = {}, out = [];
  for (const [i, b0] of blocks.entries()) {
    if (!b0 || typeof b0 !== 'object') throw new Error(`blocks[${i}] must be an object {kind, ...}`);
    const b = { ...b0 };
    if (!FIELDS[b.kind]) throw new Error(`blocks[${i}]: kind "${b.kind}" is not one of ${KINDS.join(', ')} (${HELP})`);
    if (TYPES[b.kind] && b.type !== undefined && !TYPES[b.kind].includes(b.type)) throw new Error(`blocks[${i}] ${b.kind}: type "${b.type}" is not one of ${TYPES[b.kind].join(', ')}`);
    if (b.kind === 'detail' && !b.type) throw new Error(`blocks[${i}] detail needs type: ${TYPES.detail.join(', ')}`);
    if (b.kind === 'trigger' && b.guard !== undefined && !['loop', 'bent_rod', 'none'].includes(b.guard)) throw new Error(`blocks[${i}] trigger.guard must be loop, bent_rod or none`);
    for (const k of Object.keys(b)) if (!COMMON.includes(k) && !FIELDS[b.kind].includes(k)) throw new Error(`blocks[${i}] ${b.kind}: unknown field "${k}" (fields: ${[...FIELDS[b.kind], 'type', 'id', 'material'].join(', ')})`);
    if (b.material !== undefined) hex3(b.material); // throws with the list of names
    seen[b.kind] = (seen[b.kind] || 0) + 1;
    if (!b.id) b.id = seen[b.kind] > 1 ? `${b.kind}#${seen[b.kind]}` : b.kind;
    out.push(b);
  }
  const ids = new Set();
  for (const b of out) { if (ids.has(b.id)) throw new Error(`duplicate block id "${b.id}"`); ids.add(b.id); }
  return out;
}

/** set:{id:{...}}, add:[...], remove:[ids] on a block list. */
export function patchBlocks(blocks, { set, add, remove } = {}) {
  let list = blocks.map((b) => ({ ...b }));
  const byId = (id) => { const i = list.findIndex((b) => b.id === id); if (i < 0) throw new Error(`no block "${id}" (blocks: ${list.map((b) => b.id).join(', ')})`); return i; };
  if (set) for (const [id, patch] of Object.entries(set)) { const i = byId(id); const b = { ...list[i] }; for (const [k, v] of Object.entries(patch || {})) if (v === null) delete b[k]; else b[k] = v; list[i] = b; }
  if (remove) for (const id of [].concat(remove)) list.splice(byId(id), 1);
  if (add) list.push(...[].concat(add));
  return normBlocks(list);
}

// ---------- archetypes (starters, never the result) ----------
const rnd = (seed) => { let s = (seed * 2654435761) >>> 0 || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; };
export const ARCHETYPES = {
  pipe_pump: { class: 'shotgun', make: (R) => [
    { kind: 'receiver', len: 22 + R(3), h: 6.2, w: 3.8, at: [-4, -1.5], bevel: 0.4, material: 'paint_od', port: { at: [8, 3.0], len: 6.5, h: 2.0 }, pins: [[2, 1], [9, 0.4], [15, 1]], welds: [{ from: [17.6 + R(2), -1.5], to: [17.6 + R(2), 4.7] }] },
    { kind: 'barrel', len: 40 + R(8), r: 1.35, profile: 'pipe', material: 'pipe_galv', crown: 'sawn' },
    { kind: 'mag', type: 'tube', len: 30 + R(6), r: 1.1, material: 'steel_blued' },
    { kind: 'shroud', type: 'pump', len: 14, r: 2.2, at: [24 + R(3)], material: 'wood_pale', grooves: 5 },
    { kind: 'grip', type: 'sawn', rake: 20, len: 10.5, w: 3.3, material: 'wood_walnut' },
    { kind: 'stock', type: 'none' }, { kind: 'trigger', guard: 'bent_rod' }, { kind: 'action', type: 'pump', travel: 9 }, { kind: 'sights', type: 'bead' },
    { kind: 'detail', type: 'tape', on: 'barrel', at: [30 + R(4)], len: 6 },
    { kind: 'detail', type: 'clamp', on: 'barrel', at: [44 + R(3)] },
    { kind: 'detail', type: 'screws', on: 'receiver', row: [[1, 3.6], [6, 3.6]], count: 3 },
  ] },
  scrap_bolt: { class: 'sniper', make: (R) => [
    { kind: 'receiver', len: 24 + R(3), h: 6.4, w: 3.4, at: [-5, -0.8], bevel: 0.35, material: 'steel_blued', port: { at: [6, 3.6], len: 7, h: 1.6 }, pins: [[1, 1.5], [12, 0.8], [17, 0.8]] },
    { kind: 'barrel', len: 54 + R(8), r: 0.95, profile: 'round', material: 'steel_blued', crown: 'brake' },
    { kind: 'mag', type: 'box', len: 7, w: 2.6, d: 6, at: [10], material: 'steel_dark' },
    { kind: 'shroud', type: 'wood', len: 30, w: 3.8, h: 4, at: [19], material: 'wood_walnut' },
    { kind: 'grip', type: 'pistol', rake: 14, len: 10, w: 3.0, material: 'polymer_black' },
    { kind: 'stock', type: 'rebar', len: 27 + R(3) }, { kind: 'trigger', guard: 'loop' }, { kind: 'action', type: 'bolt', travel: 8 },
    { kind: 'sights', type: 'irons' },
    { kind: 'detail', type: 'tape', on: 'grip', len: 4, material: 'cloth_tape' },
    { kind: 'detail', type: 'rivets', on: 'receiver', row: [[0, 4], [16, 4]], count: 4 },
  ] },
  tape_smg: { class: 'smg', make: (R) => [
    { kind: 'receiver', len: 22 + R(3), h: 6, w: 3.4, at: [-5, -1.2], bevel: 0.3, material: 'steel_parkerized', port: { at: [6, 3.2], len: 5, h: 1.8 }, pins: [[0, 0.5], [8, 0.5], [14, 2]] },
    { kind: 'barrel', len: 18 + R(6), r: 0.75, material: 'steel_blued' },
    { kind: 'shroud', type: 'vented', len: 16, r: 1.6, at: [17], material: 'steel_dark' },
    { kind: 'mag', type: 'box', len: 14, w: 2.2, d: 3.4, at: [8 + R(2)], rake: 4 },
    { kind: 'grip', type: 'wrapped', rake: 16, len: 10, w: 3, material: 'polymer_black' },
    { kind: 'stock', type: 'wire', len: 24 }, { kind: 'trigger', guard: 'loop' }, { kind: 'action', type: 'charging', travel: 5.5 }, { kind: 'sights', type: 'irons' },
    { kind: 'detail', type: 'tape', on: 'mag', len: 4, material: 'electrical_tape' },
    { kind: 'detail', type: 'screws', on: 'receiver', row: [[2, 4.2], [12, 4.2]], count: 3 },
  ] },
  slab_pistol: { class: 'pistol', make: (R) => [
    { kind: 'receiver', len: 17 + R(3), h: 4.6, w: 3.0, at: [-3.5, -0.6], bevel: 0.3, material: 'steel_parkerized', port: { at: [7, 3.2], len: 3.2, h: 1.2 }, pins: [[1, 0.4], [5, 0.4], [10, 0.6]] },
    { kind: 'barrel', len: 4 + R(2), r: 0.6, material: 'steel_bare' },
    { kind: 'mag', type: 'box', len: 9, w: 2.2, d: 3, at: [-1], rake: 16 },
    { kind: 'grip', type: 'pistol', rake: 16, len: 9.5, w: 2.8, material: 'bakelite' },
    { kind: 'stock', type: 'none' }, { kind: 'trigger', guard: 'loop' }, { kind: 'action', type: 'slide', travel: 4 }, { kind: 'sights', type: 'notch_post', up: 1.6 },
    { kind: 'detail', type: 'screws', on: 'grip', row: [[-1, -3], [-1.6, -6]], count: 2 },
  ] },
  break_single: { class: 'shotgun', make: (R) => [
    { kind: 'receiver', len: 14 + R(2), h: 6.6, w: 4, at: [-3, -1.4], bevel: 0.5, material: 'iron_rusty', pins: [[2, 0.5], [8, 0.5], [11, 3]], port: { at: [6, 3.6], len: 3, h: 1.4 } },
    { kind: 'barrel', len: 46 + R(10), r: 1.25, profile: 'pipe', material: 'pipe_galv', crown: 'flat' },
    { kind: 'shroud', type: 'wood', len: 18, w: 4.2, h: 3.4, at: [13], material: 'wood_raw' },
    { kind: 'mag', type: 'internal' },
    { kind: 'grip', type: 'straight', rake: 32, len: 10, w: 3.2, material: 'wood_walnut' },
    { kind: 'stock', type: 'fixed', len: 26 }, { kind: 'trigger', guard: 'bent_rod' }, { kind: 'action', type: 'break' }, { kind: 'sights', type: 'bead' },
    { kind: 'detail', type: 'wire', on: 'barrel', at: [20], len: 5 },
    { kind: 'detail', type: 'shell_holder', at: [-14, 1] },
    { kind: 'detail', type: 'screws', on: 'receiver', row: [[0, 4.2], [9, 4.2]], count: 2 },
  ] },
  box_lmg: { class: 'lmg', make: (R) => [
    { kind: 'receiver', len: 30 + R(4), h: 7.4, w: 4.2, at: [-6, -1.4], bevel: 0.4, material: 'paint_red_oxide', port: { at: [8, 3.6], len: 7, h: 2.2 }, pins: [[0, 1], [10, 0.8], [20, 1]], welds: [{ from: [23, -1.4], to: [23, 6] }] },
    { kind: 'barrel', len: 46 + R(8), r: 1.1, material: 'steel_blued', crown: 'brake' },
    { kind: 'shroud', type: 'tube', len: 28, r: 2, at: [24], material: 'steel_dark', vents: { count: 6, rows: 2 } },
    { kind: 'mag', type: 'drum', r: 5.5, w: 5, at: [12] },
    { kind: 'grip', type: 'pistol', rake: 18, len: 10.5, w: 3.2 },
    { kind: 'stock', type: 'skeleton', len: 27 }, { kind: 'trigger', guard: 'loop' }, { kind: 'action', type: 'charging', travel: 6 }, { kind: 'sights', type: 'irons' },
    { kind: 'detail', type: 'plate', on: 'receiver', at: [12, 1.5], size: [6, 3], side: 'left' },
  ] },
  pipe_launcher: { class: 'launcher', make: (R) => [
    { kind: 'receiver', len: 24 + R(4), h: 7.5, w: 4.4, at: [-6, -0.6], bevel: 0.5, material: 'paint_hazard', pins: [[0, 0.5], [8, 0.4], [14, 0.5]], port: { at: [8, 4.6], len: 4, h: 1.6 } },
    { kind: 'barrel', len: 44 + R(8), r: 3.2, profile: 'pipe', material: 'pipe_galv', crown: 'flat' },
    { kind: 'mag', type: 'internal' },
    { kind: 'grip', type: 'pistol', rake: 14, len: 10, w: 3.2 },
    { kind: 'stock', type: 'none' }, { kind: 'trigger', guard: 'loop' }, { kind: 'action', type: 'break' }, { kind: 'sights', type: 'irons', up: 4.8 },
    { kind: 'detail', type: 'clamp', on: 'barrel', at: [28] },
    { kind: 'detail', type: 'tape', on: 'barrel', at: [14], len: 5, material: 'cloth_tape' },
    { kind: 'detail', type: 'rivets', on: 'receiver', row: [[-4, 6], [14, 6]], count: 3 },
  ] },
  scrap_carbine: { class: 'rifle', make: (R) => [
    { kind: 'receiver', len: 24 + R(4), h: 6.6, w: 3.6, at: [-5, -1.0], bevel: 0.35, material: 'steel_parkerized', port: { at: [7, 3.6], len: 6, h: 2 }, pins: [[0, 0.6], [9, 0.6], [16, 0.6]], seam: true },
    { kind: 'barrel', len: 36 + R(8), r: 0.85, material: 'steel_blued', crown: 'threaded' },
    { kind: 'shroud', type: 'box', len: 22, w: 4, h: 4.4, at: [20], material: 'wood_pale' },
    { kind: 'mag', type: 'curved', len: 15, w: 2.4, d: 5.5, at: [11 + R(2)] },
    { kind: 'grip', type: 'pistol', rake: 18, len: 10.5, w: 3, material: 'polymer_black' },
    { kind: 'stock', type: 'fixed', len: 26 }, { kind: 'trigger', guard: 'loop' }, { kind: 'action', type: 'charging', travel: 5.5 }, { kind: 'sights', type: 'irons' },
    { kind: 'detail', type: 'wire', on: 'barrel', at: [44], len: 3 },
    { kind: 'detail', type: 'screws', on: 'receiver', row: [[2, 4.6], [12, 4.6]], count: 2 },
  ] },
};
/** Expanded archetype blocks (seed varies the free numbers). */
export function archetypeBlocks(name, seed = 1) {
  const A = ARCHETYPES[name];
  if (!A) throw new Error(`archetype "${name}" is not one of ${Object.keys(ARCHETYPES).join(', ')}`);
  const g = rnd(seed), R = (k) => r2((g() - 0.5) * k);
  return { class: A.class, blocks: normBlocks(A.make(R)) };
}

// ---------- geometry ----------
const M = (name) => hex3(name);
/** Box from gun-space ranges: f [fwd0, fwd1], u [up0, up1], x [x0, x1]. */
function boxR(f, u, x, mat, o = {}) {
  return { type: 'box', w: x[1] - x[0], h: u[1] - u[0], d: f[1] - f[0], at: [(x[0] + x[1]) / 2, u[0], -(f[0] + f[1]) / 2], texture: M(mat), ...o };
}
/** Cylinder along the bore from fwd f0 to f1 on axis (x, up). */
const cylF = (x, up, f0, f1, r, mat, o = {}) => ({ type: 'cylinder', r, h: f1 - f0, segments: r >= 1 ? 16 : 12, rotate: [-90, 0, 0], at: [x, up, -f0], texture: M(mat), ...o });
/** Cylinder along x from x0 to x1 at (fwd, up). */
const cylX = (f, up, x0, x1, r, mat, o = {}) => ({ type: 'cylinder', r, h: x1 - x0, segments: 8, rotate: [0, 0, -90], at: [x0, up, -f], texture: M(mat), ...o });
const tubeP = (path, r, mat, o = {}) => ({ type: 'tube', path: path.map(([f, u, x = 0]) => [x, u, -f]), r, sides: 8, texture: M(mat), ...o });

/**
 * Blocks -> art_model def. spec: {name, class, blocks, wear, decals, archetype?, seed?, view3?}.
 * Returns {def, layout, thickened, added}.
 */
export function gunDef3(spec) {
  const cls = spec.class || 'rifle';
  if (!GUN_CLASSES.includes(cls)) throw new Error(`class "${cls}" is not one of ${GUN_CLASSES.join(', ')}`);
  const C = CLASS3[cls];
  let blocks = normBlocks(spec.blocks || []);
  const added = [];
  for (const k of ['receiver', 'barrel', 'grip', 'trigger']) if (!blocks.some((b) => b.kind === k)) { blocks.push({ kind: k, id: k }); added.push(k); }
  const get = (k) => blocks.find((b) => b.kind === k);
  const parts = [], sockets = {}, poses = {}, states = {}, layout = [], moving = [];
  let bid = '';
  const P = (p) => { p._block = bid; parts.push(p); return p; };
  const lay = (b, f, u, x, extra = {}) => layout.push({ id: b.id, kind: b.kind, type: b.type, f: [Math.min(...f), Math.max(...f)], u: [Math.min(...u), Math.max(...u)], x: [Math.min(...x), Math.max(...x)], ...extra });
  const bore = C.bore;
  // receiver
  const rc = get('receiver'); bid = rc.id;
  const rLen = rc.len ?? C.recLen, rH = rc.h ?? clamp(bore + 2.4, 4.6, 7.4), rW = rc.w ?? 3.4, rAt = rc.at ?? [-4, -1.2], rBev = rc.bevel ?? 0.35, rMat = rc.material ?? DEFAULT_MAT.receiver;
  const rf0 = rAt[0], rf1 = rAt[0] + rLen, ru0 = rAt[1], ru1 = rAt[1] + rH, hw = rW / 2;
  if (rc.profile) {
    if (!Array.isArray(rc.profile) || rc.profile.length < 3) throw new Error('receiver.profile: [[fwd, up], ...] (>= 3 points)');
    P({ type: 'shape', plane: 'zy', points: rc.profile.map(([f, u]) => [-f, u]), d: rW, texture: M(rMat) });
  } else P(boxR([rf0, rf1], [ru0, ru1], [-hw, hw], rMat, rBev > 0 ? { bevel: rBev } : {}));
  lay(rc, [rf0, rf1], [ru0, ru1], [-hw, hw], { material: rMat });
  // bolt node (always: visible in the port, moved by the action)
  const port = rc.port ? { at: rc.port.at ?? [rf0 + rLen * 0.4, ru0 + rH * 0.7], len: rc.port.len ?? 6, h: rc.port.h ?? 2 } : null;
  if (port) {
    const [pf, pu] = port.at, f = [pf - port.len / 2, pf + port.len / 2], u = [pu - port.h / 2, pu + port.h / 2];
    P(boxR(f, u, [hw - 0.02, hw + 0.02], 'steel_dark', { _flush: true }));
    P(boxR([f[0] - 0.25, f[1] + 0.25], [u[1], u[1] + 0.25], [hw - 0.1, hw + 0.12], rMat, { _flush: true }));
    P(boxR([f[0] - 0.25, f[1] + 0.25], [u[0] - 0.25, u[0]], [hw - 0.1, hw + 0.12], rMat, { _flush: true }));
    P(boxR([f[0] - 0.25, f[0]], [u[0], u[1]], [hw - 0.1, hw + 0.12], rMat, { _flush: true }));
    P(boxR([f[1], f[1] + 0.25], [u[0], u[1]], [hw - 0.1, hw + 0.12], rMat, { _flush: true }));
    P({ ...boxR([f[0] + 0.3, f[1] - 0.3], [u[0] + 0.25, u[1] - 0.25], [hw - 0.6, hw + 0.06], 'steel_bare', { _flush: true }), name: 'bolt' });
    sockets.eject = { at: [hw + 0.1, pu, -pf], look: [1, 0.35, 0] };
    moving.push('bolt');
    layout.push({ id: `${rc.id}.port`, kind: 'port', f, u, x: [hw - 0.1, hw + 0.12], parent: rc.id });
  }
  for (const [f, u] of rc.pins || []) { P(cylX(f, u, -hw - 0.12, hw + 0.12, 0.28, 'steel_bare')); }
  if (rc.seam) for (const s of [-1, 1]) P(boxR([rf0 + 0.5, rf1 - 0.5], [ru0 + rH * 0.55 - 0.075, ru0 + rH * 0.55 + 0.075], s > 0 ? [hw - 0.02, hw + 0.02] : [-hw - 0.02, -hw + 0.02], 'steel_dark', { _flush: true }));
  for (const w of rc.welds || []) {
    const a = w.from, b = w.to, n = Math.max(2, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.5));
    for (const s of [-1, 1]) for (let i = 0; i < n; i++) {
      const t0 = i / n, t1 = (i + 1) / n;
      P(tubeP([[a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0, s * (hw + 0.05)], [a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1, s * (hw + 0.05)]], i % 2 ? 0.18 : 0.26, 'weld', { sides: 6 }));
    }
  }
  // barrel
  const br = get('barrel'); bid = br.id;
  const bLen = br.len ?? C.barrel, bR = br.r ?? C.r, bMat = br.material ?? DEFAULT_MAT.barrel, bf0 = rf1 - 1, bf1 = rf1 + bLen;
  const brk = get('action')?.type === 'break';
  const bOpt = brk ? { parent: 'break' } : {};
  const barrelPart = cylF(0, bore, bf0, bf1, bR, bMat, br.profile === 'octagon' ? { segments: 8, flat: true } : {});
  if (brk) { P({ ...boxR([rf1 - 1.2, rf1 - 0.2], [bore - bR, bore - bR + 0.6], [-0.6, 0.6], 'steel_dark'), name: 'break', pivot: [0, 0, 0.5] }); moving.push('break'); }
  P({ ...barrelPart, ...bOpt });
  if (br.profile === 'pipe') P(cylF(0, bore, bf1 - 0.6, bf1 + 0.01, bR * 0.72, 'bore_dark', bOpt));
  else P(cylF(0, bore, bf1 - 0.3, bf1 + 0.01, Math.max(0.25, bR * 0.45), 'bore_dark', bOpt));
  if (br.crown === 'sawn') P(cylF(0, bore, bf1 - 0.3, bf1, bR + 0.03, 'steel_bare', bOpt));
  if (br.crown === 'brake') { P(cylF(0, bore, bf1 - 4, bf1 + 0.2, bR * 1.35, 'steel_dark', bOpt)); for (let i = 0; i < 3; i++) for (const s of [-1, 1]) P(boxR([bf1 - 3.4 + i * 1.1, bf1 - 2.9 + i * 1.1], [bore - bR * 0.5, bore + bR * 0.5], s > 0 ? [bR * 1.3, bR * 1.4] : [-bR * 1.4, -bR * 1.3], 'bore_dark', { ...bOpt, _flush: true })); }
  if (br.crown === 'threaded') for (let i = 0; i < 4; i++) P(cylF(0, bore, bf1 - 1.6 + i * 0.4, bf1 - 1.4 + i * 0.4, bR + 0.06, 'steel_bare', bOpt));
  lay(br, [bf0, bf1], [bore - bR, bore + bR], [-bR, bR], { r: bR, material: bMat });
  sockets.muzzle = { at: [0, bore, -bf1] }; sockets.muzzle_mount = { at: [0, bore, -bf1] };
  if (brk) { sockets.muzzle.part = 'break'; sockets.muzzle_mount.part = 'break'; }
  // mag
  const mg = get('mag');
  let tube = null;
  if (mg) {
    bid = mg.id; const t = mg.type ?? C.mag, mMat = mg.material ?? DEFAULT_MAT.mag;
    if (t === 'tube') {
      const r = mg.r ?? 1.1, len = mg.len ?? bLen * 0.8, up = bore - bR - r - 0.05, f0 = rf1 - 0.5, f1 = rf1 + len;
      P(cylF(0, up, f0, f1, r, mMat)); P(cylF(0, up, f1 - 0.2, f1 + 0.6, r * 1.05, 'steel_dark'));
      tube = { up, r, f0, f1 };
      lay(mg, [f0, f1 + 0.6], [up - r, up + r], [-r, r], { type: 'tube', r, material: mMat });
      sockets.mag_well = { at: [0, ru0, -(rf1 - 3)], look: [0, -1, 0] };
    } else if (t === 'box' || t === 'curved') {
      const h = mg.len ?? 12, w = mg.w ?? 2.4, d = mg.d ?? 5.5, f = mg.at?.[0] ?? rf0 + rLen * 0.55, rake = mg.rake ?? 8;
      if (t === 'box') P({ ...boxR([f - d / 2, f + d / 2], [ru0 - h, ru0 + 0.6], [-w / 2, w / 2], mMat, { bevel: 0.2, rotate: [rake, 0, 0], pivot: [0, h + 0.6, 0] }), name: 'mag' });
      else {
        const seg = (h + 0.6) / 3;
        P({ ...boxR([f - d / 2, f + d / 2], [ru0 + 0.6 - seg, ru0 + 0.6], [-w / 2, w / 2], mMat, { bevel: 0.2, rotate: [rake, 0, 0], pivot: [0, seg, 0] }), name: 'mag' });
        for (let i = 1; i < 3; i++) P(boxR([f - d / 2 - 0.05, f + d / 2 + 0.05], [ru0 + 0.6 - seg * (i + 1) - 0.05, ru0 + 0.6 - seg * i + 0.05], [-w / 2, w / 2], mMat, { bevel: 0.2, parent: 'mag', rotate: [rake + 6 * i, 0, 0], pivot: [0, seg * (i + 1) - 0.05, 0] }));
      }
      P(boxR([f - d / 2 - 0.4, f + d / 2 + 0.4], [ru0 - 1.2, ru0 + 0.2], [-w / 2 - 0.3, w / 2 + 0.3], rMat, { bevel: 0.2 }));
      moving.push('mag');
      lay(mg, [f - d / 2 - h * Math.sin((rake + (t === 'curved' ? 12 : 0)) * Math.PI / 180), f + d / 2], [ru0 - h, ru0 + 0.6], [-w / 2, w / 2], { material: mMat });
      sockets.mag_well = { at: [0, ru0, -f], look: [0, -1, 0] };
    } else if (t === 'drum') {
      const r = mg.r ?? 5.5, w = mg.w ?? 5, f = mg.at?.[0] ?? rf0 + rLen * 0.5;
      P({ type: 'cylinder', r, h: w, segments: 16, rotate: [0, 0, -90], at: [-w / 2, ru0 - r + 0.2, -f], texture: M(mMat), name: 'mag' });
      P(cylX(f, ru0 - r + 0.2, -w / 2 - 0.2, w / 2 + 0.2, r * 0.3, 'steel_bare', { parent: 'mag' }));
      P(boxR([f - 2, f + 2], [ru0 - 1, ru0 + 0.3], [-1.6, 1.6], rMat, { bevel: 0.2 }));
      moving.push('mag');
      lay(mg, [f - r, f + r], [ru0 - 2 * r + 0.2, ru0 + 0.3], [-w / 2, w / 2], { material: mMat });
      sockets.mag_well = { at: [0, ru0, -f], look: [0, -1, 0] };
    } else if (t === 'internal') {
      const f = rf0 + rLen * 0.5;
      P(boxR([f - 3, f + 3], [ru0 - 0.4, ru0 + 0.1], [-hw + 0.2, hw - 0.2], 'steel_dark', { bevel: 0.1 }));
      lay(mg, [f - 3, f + 3], [ru0 - 0.4, ru0 + 0.1], [-hw, hw], { type: 'internal' });
      sockets.mag_well = { at: [0, ru0, -f], look: [0, -1, 0] };
    }
  }
  // shroud
  const sh = get('shroud'), act = get('action');
  let pump = null;
  if (sh && sh.type !== 'none') {
    bid = sh.id; const t = sh.type ?? 'tube', sMat = sh.material ?? DEFAULT_MAT.shroud, len = sh.len ?? 18, f0 = sh.at?.[0] ?? rf1 + 1, f1 = f0 + len;
    if (t === 'pump') {
      const r = sh.r ?? 2.2, up = tube ? (tube.up + bore) / 2 - 0.4 : bore - 1.2;
      P({ ...cylF(0, up, f0, f1, r, sMat), name: 'pump' });
      const g = sh.grooves ?? 5;
      for (let i = 0; i < g; i++) P(cylF(0, up, f0 + 2 + (i * (len - 4)) / Math.max(1, g - 1) - 0.25, f0 + 2 + (i * (len - 4)) / Math.max(1, g - 1) + 0.25, r + 0.05, 'wood_charred', { parent: 'pump' }));
      // action bars back to the receiver
      for (const s of [-1, 1]) P(boxR([rf1 - 6, f0 + 1], [up - 0.35, up + 0.35], s > 0 ? [r * 0.55, r * 0.55 + 0.35] : [-r * 0.55 - 0.35, -r * 0.55], 'steel_dark', { parent: 'pump' }));
      sockets.pump = { part: 'pump', at: [0, up - r, -(f0 + len / 2)], look: [0, 0, -1] };
      sockets.support = { part: 'pump', at: [0, up - r, -(f0 + len / 2)] };
      pump = { up, r, f0, f1 }; moving.push('pump');
      lay(sh, [rf1 - 6, f1], [up - r, up + r], [-r, r], { type: 'pump', material: sMat });
    } else if (t === 'box' || t === 'wood') {
      const w = sh.w ?? 4, h = sh.h ?? 4.4, u0 = bore - h * 0.62;
      P(boxR([f0, f1], [u0, u0 + h], [-w / 2, w / 2], sMat, { bevel: t === 'wood' ? 0.5 : 0.35 }));
      if (t === 'wood') P(boxR([f0 + 1, f1 - 2], [u0 - 0.6, u0 + 0.2], [-w / 2 + 0.5, w / 2 - 0.5], sMat, { bevel: 0.3 }));
      sockets.support = { at: [0, u0 - (t === 'wood' ? 0.6 : 0), -(f0 + len * 0.45)] };
      lay(sh, [f0, f1], [u0 - 0.6, u0 + h], [-w / 2, w / 2], { material: sMat });
    } else {
      const r = sh.r ?? Math.max(bR + 0.6, 1.6);
      P(cylF(0, bore, f0, f1, r, sMat));
      const vents = t === 'vented' ? { count: Math.floor(len / 2), rows: 2 } : sh.vents;
      if (vents) for (let i = 0; i < vents.count; i++) for (let j = 0; j < (vents.rows || 1); j++) for (const s of [-1, 1]) P(boxR([f0 + 1.5 + i * ((len - 3) / Math.max(1, vents.count)), f0 + 2.3 + i * ((len - 3) / Math.max(1, vents.count))], [bore - 0.3 + j * 0.9 - 0.3, bore - 0.3 + j * 0.9 + 0.3], s > 0 ? [r - 0.05, r + 0.02] : [-r - 0.02, -r + 0.05], 'bore_dark', { _flush: true }));
      sockets.support = { at: [0, bore - r, -(f0 + len * 0.45)] };
      lay(sh, [f0, f1], [bore - r, bore + r], [-r, r], { r, material: sMat });
    }
    sockets.underbarrel = { at: [0, (sockets.support.at[1]) - 0.2, -(f0 + len * 0.6)] };
  }
  // grip
  const gp = get('grip'); bid = gp.id;
  const gT = gp.type ?? 'pistol', gRake = gp.rake ?? (gT === 'straight' ? 32 : 17), gLen = gp.len ?? 10, gW = gp.w ?? 3, gD = gp.d ?? 3.4, gMat = gp.material ?? DEFAULT_MAT.grip;
  const gTop = ru0 + 0.5, gpOpt = { rotate: [-gRake, 0, 0], pivot: [0, gLen, 0] };
  P(boxR([0.35 - gD, 0.35], [gTop - gLen, gTop], [-gW / 2, gW / 2], gMat, { bevel: 0.45, ...gpOpt }));
  if (gT === 'sawn') P(boxR([0.45 - gD, 0.25], [gTop - gLen - 0.3, gTop - gLen + 0.05], [-gW / 2 + 0.1, gW / 2 - 0.1], 'wood_raw', { rotate: [-gRake, 0, 0], pivot: [0, gLen + 0.3, 0] }));
  if (gT === 'wrapped') for (let i = 0; i < 3; i++) P(boxR([0.45 - gD, 0.45], [gTop - 3 - i * 2.4, gTop - 2 - i * 2.4], [-gW / 2 - 0.1, gW / 2 + 0.1], 'cloth_tape', { rotate: [-gRake, 0, 0], pivot: [0, gLen - 2 - i * 2.4, 0] }));
  const sr = Math.sin((gRake * Math.PI) / 180);
  lay(gp, [0.35 - gD - gLen * sr, 0.35], [gTop - gLen, gTop], [-gW / 2, gW / 2], { type: gT, len: gLen, w: gW, rake: gRake, material: gMat });
  sockets.grip = { at: [0, 0, 0] };
  { // grip_mid: the middle of the grip block's rear half (where the trigger hand's palm seats), rake applied
    const ca = Math.cos((gRake * Math.PI) / 180), h = gLen * 0.5, zc = -(0.35 - gD * 0.5);
    sockets.grip_mid = { at: [0, +(gTop - h * ca).toFixed(3), +(zc + h * sr).toFixed(3)] };
  }
  // stock
  const st = get('stock');
  if (st && st.type !== 'none') {
    bid = st.id; const t = st.type ?? C.stock, sMat = st.material ?? (t === 'rebar' || t === 'skeleton' || t === 'wire' ? 'steel_dark' : DEFAULT_MAT.stock);
    const len = st.len ?? (t === 'sawn' ? 9 : 26), drop = st.drop ?? 3, b0 = rf0 + 0.5, b1 = rf0 - len;
    const n0 = { name: 'stock' };
    if (t === 'fixed' || t === 'sawn') {
      P({ ...boxR([b1 + 6, b0], [ru0 + 0.4 - drop * 0.4, ru0 + rH - 0.8], [-1.5, 1.5], sMat, { bevel: 0.5 }), ...n0 });
      if (t === 'fixed') P(boxR([b1, b1 + 7], [ru0 - drop - 4, ru0 + rH - 1 - drop * 0.5], [-1.8, 1.8], sMat, { bevel: 0.7, parent: 'stock' }));
      P(boxR(t === 'sawn' ? [b1 + 5.7, b1 + 6] : [b1 - 0.6, b1], t === 'sawn' ? [ru0 + 0.4 - drop * 0.4, ru0 + rH - 0.8] : [ru0 - drop - 4, ru0 + rH - 1 - drop * 0.5], [-1.85, 1.85], t === 'sawn' ? 'wood_raw' : 'rubber', { parent: 'stock' }));
    } else if (t === 'rebar' || t === 'skeleton' || t === 'wire') {
      const top = ru0 + rH * 0.75, bot = ru0 - drop;
      const r = t === 'rebar' ? 0.55 : 0.4;
      P({ ...tubeP([[b0, top], [b1, top - drop * 0.4]], r, sMat), ...n0 });
      if (t !== 'rebar' || true) P(tubeP([[b0, ru0 + 0.6], [b1, bot]], r, sMat, { parent: 'stock' }));
      if (t === 'rebar') for (let f = b0 - 1; f > b1 + 1; f -= 1.2) P(cylF(0, top - (drop * 0.4 * (b0 - f)) / (b0 - b1), -f - 0.12, -f + 0.12, r + 0.12, sMat, { parent: 'stock', rotate: [-90, 0, 0], at: [0, top - (drop * 0.4 * (b0 - f)) / (b0 - b1), f + 0.12], h: 0.24 }));
      P(boxR([b1 - 0.5, b1 + 0.1], [bot - 1.5, top + 1], [-1.6, 1.6], t === 'wire' ? sMat : 'steel_dark', { bevel: 0.2, parent: 'stock' }));
      if (t === 'rebar') P(tubeP([[b1 + 0.1, bot - 1], [b1 + 0.1, top + 0.6]], 0.22, 'weld', { parent: 'stock' }));
    }
    moving.push('stock');
    lay(st, [b1 - 0.6, b0], [ru0 - drop - 4, ru0 + rH], [-1.85, 1.85], { type: t, butt: b1 });
  }
  // trigger + guard
  const tg = get('trigger'); bid = tg.id;
  const tAt = tg.at ?? [2.3, -0.2], guard = tg.guard ?? 'loop';
  P({ ...boxR([tAt[0] - 0.25, tAt[0] + 0.25], [ru0 - 1.8 + 0.2, ru0 + 0.2], [-0.2, 0.2], tg.material ?? 'steel_bare', { rotate: [12, 0, 0], pivot: [0, 1.8, 0] }), name: 'trigger' });
  poses.trigger_pulled = { parts: { trigger: { rot: [-18, 0, 0] } } };
  moving.push('trigger');
  sockets.trigger = { part: 'trigger', at: [0, ru0 - 1.0, -(tAt[0] + 0.3)] };
  if (guard !== 'none') {
    const gb = ru0 - 2.8, path = guard === 'loop' ? [[-0.4, ru0 + 0.1], [-0.2, gb + 0.5], [1, gb], [3.6, gb], [5, gb + 0.6], [5.4, ru0 + 0.1]] : [[-0.3, ru0 + 0.1], [-0.3, gb], [5.2, gb], [5.2, ru0 + 0.1]];
    P(tubeP(path, 0.22, guard === 'bent_rod' ? 'steel_bare' : 'steel_dark', { curve: guard === 'loop' ? 'catmull' : 'linear', segments: 4 }));
  }
  lay(tg, [-0.4, 5.4], [ru0 - 3, ru0 + 0.2], [-0.3, 0.3], { guard });
  // action
  if (act) {
    bid = act.id; const t = act.type ?? C.action;
    if (t === 'pump') {
      const tr = act.travel ?? 9;
      poses.pump_back = { parts: { pump: { at: [0, 0, tr] }, ...(port ? { bolt: { at: [0, 0, Math.min(tr, port.len) * 0.7] } } : {}) } };
      states.pump_back = 'pump_back';
    } else if (t === 'bolt') {
      const tr = act.travel ?? 8, f = rf0 + 3, up = bore + 0.6;
      P({ ...cylF(0, up, f - 3, f + 4, 0.9, 'steel_bare'), name: 'bolt_body' });
      P({ ...boxR([f - 1.4, f - 0.7], [up - 0.35, up + 0.35], [0.5, hw + 3.2], 'steel_bare', { pivot: [-(hw + 2.7) / 2, 0.35, 0] }), parent: 'bolt_body', name: 'bolt_handle' });
      P(cylX(f - 1.05, up, hw + 2.6, hw + 3.6, 0.6, 'steel_bare', { parent: 'bolt_handle', segments: 10 }));
      sockets.bolt_handle = { part: 'bolt_handle', at: [hw + 3.1, up, -(f - 1.05)] };
      poses.bolt_up = { parts: { bolt_handle: { rot: [0, 0, 60] } } };
      poses.bolt_back = { parts: { bolt_handle: { rot: [0, 0, 60] }, bolt_body: { at: [0, 0, tr] }, ...(port ? { bolt: { at: [0, 0, Math.min(tr, port.len) * 0.6] } } : {}) } };
      states.bolt_up = 'bolt_up'; states.bolt_back = 'bolt_back'; moving.push('bolt_body', 'bolt_handle');
      lay({ id: act.id, kind: 'action' }, [f - 3, f + 4], [up - 0.9, up + 0.9], [-0.9, hw + 3.6], { type: t, travel: tr });
    } else if (t === 'charging') {
      const tr = act.travel ?? 5.5;
      P({ ...boxR([rf0 + 0.5, rf0 + 4.5], [ru1, ru1 + 0.6], [-0.6, 0.6], 'steel_dark'), name: 'charging_handle' });
      P(boxR([rf0 + 0.5, rf0 + 1.5], [ru1, ru1 + 0.7], [-1.6, 1.6], 'steel_dark', { parent: 'charging_handle', bevel: 0.15 }));
      sockets.charging = { part: 'charging_handle', at: [0, ru1 + 0.6, -(rf0 + 1)] };
      poses.bolt_back = { parts: port ? { bolt: { at: [0, 0, Math.min(tr, port.len)] } } : {} };
      poses.charging_back = { parts: { ...(port ? { bolt: { at: [0, 0, Math.min(tr, port.len)] } } : {}), charging_handle: { at: [0, 0, tr + 0.5] } } };
      states.bolt_back = 'bolt_back'; states.charging_back = 'charging_back'; moving.push('charging_handle');
      lay({ id: act.id, kind: 'action' }, [rf0 + 0.5, rf0 + 4.5], [ru1, ru1 + 0.7], [-1.6, 1.6], { type: t, travel: tr });
    } else if (t === 'slide') {
      const tr = act.travel ?? 4;
      P({ ...boxR([rf0 + 0.2, bf1 - 0.2], [ru1 - 1.2, ru1 + 0.6], [-hw + 0.1, hw - 0.1], 'steel_blued', { bevel: 0.25 }), name: 'slide' });
      for (let i = 0; i < 5; i++) for (const s of [-1, 1]) P(boxR([rf0 + 0.8 + i * 0.5, rf0 + 1.0 + i * 0.5], [ru1 - 0.6, ru1 + 0.4], s > 0 ? [hw - 0.12, hw - 0.06] : [-hw + 0.06, -hw + 0.12], 'steel_dark', { parent: 'slide', _flush: true }));
      sockets.charging = { part: 'slide', at: [0, ru1 + 0.6, -(rf0 + 1.5)] };
      poses.slide_back = { parts: { slide: { at: [0, 0, tr] } } }; poses.slide_locked = { parts: { slide: { at: [0, 0, tr] } } };
      states.slide_locked = 'slide_locked'; moving.push('slide');
      lay({ id: act.id, kind: 'action' }, [rf0, bf1], [ru1 - 1.2, ru1 + 0.6], [-hw, hw], { type: t, travel: tr });
    } else if (t === 'hammer') {
      P({ ...boxR([rf0 - 0.2, rf0 + 0.6], [ru1 - 1, ru1 + 1.2], [-0.35, 0.35], 'steel_bare', { pivot: [0, 0, 0] }), name: 'hammer' });
      poses.hammer_cocked = { parts: { hammer: { rot: [-40, 0, 0] } } }; poses.hammer_down = { parts: {} };
      states.hammer_cocked = 'hammer_cocked'; moving.push('hammer');
      lay({ id: act.id, kind: 'action' }, [rf0 - 0.2, rf0 + 0.6], [ru1 - 1, ru1 + 1.2], [-0.35, 0.35], { type: t, travel: 40 });
    } else if (t === 'break') {
      poses.break_open = { parts: { break: { rot: [-30, 0, 0] } } }; states.break_open = 'break_open';
      lay({ id: act.id, kind: 'action' }, [rf1 - 1.2, rf1], [bore - bR, bore], [-0.6, 0.6], { type: t, travel: 30 });
    }
    if (t === 'pump') layout.push({ id: act.id, kind: 'action', type: t, travel: act.travel ?? 9, f: [0, 0], u: [0, 0], x: [0, 0], virtual: true });
  }
  // sights
  const sg = get('sights');
  if (sg && sg.type !== 'none') {
    bid = sg.id; const t = sg.type ?? C.sights, sMat = sg.material ?? DEFAULT_MAT.sights;
    if (t === 'scope' || t === 'pipe_scope') {
      const len = sg.len ?? 24, rt = sg.r_tube ?? 1.3, ro = sg.r_ocular ?? 1.9, rb = sg.r_objective ?? 2.1, up = sg.up ?? 4.6, zoom = sg.zoom ?? 2.5, er = sg.eye_relief ?? 7;
      const axis = bore + up, f0 = sg.at?.[0] ?? rf0 + 1, f1 = f0 + len, mat = t === 'pipe_scope' ? 'pipe_galv' : 'steel_blued';
      P(cylF(0, axis, f0 + 4, f1 - 5, rt, mat));
      P(cylF(0, axis, f0, f0 + 4, ro, mat)); P(cylF(0, axis, f1 - 5, f1, rb, mat));
      P(cylF(0, axis, f0 - 0.01, f0 + 0.5, ro * 0.85, 'glass_lens')); P(cylF(0, axis, f1 - 0.5, f1 + 0.01, rb * 0.85, 'glass_lens'));
      const rings = sg.rings ?? 2;
      for (let i = 0; i < rings; i++) { const f = f0 + 6 + (i * (len - 13)) / Math.max(1, rings - 1); P(cylF(0, axis, f - 0.6, f + 0.6, rt + 0.25, 'steel_dark')); P(boxR([f - 0.6, f + 0.6], [ru1 - 0.2, axis - rt], [-0.7, 0.7], 'steel_dark')); }
      if (t === 'pipe_scope') { P(cylF(0, axis, f0 + 8, f0 + 11, rt + 0.12, 'duct_tape')); P(cylF(0, axis, f1 - 7, f1 - 6.2, rt + 0.15, 'steel_bare')); }
      sockets.scope_eye = { at: [0, axis, -(f0 - er)], look: [0, 0, -1] }; sockets.scope_ocular = { at: [0, axis, -f0] };
      sockets.sight = { at: [0, axis, -(f0 - er)] }; sockets.front_sight = { at: [0, axis, -f1] };
      lay(sg, [f0, f1], [ru1 - 0.2, axis + rb], [-rb, rb], { type: t, up, scope: { zoom, r_ocular: ro, r_lens: ro * 0.85, reticle: sg.reticle ?? 'duplex' } });
    } else {
      const up = sg.up ?? (t === 'bead' ? 1.6 : 3.4), sy = bore + up, ff = bf1 - 2;
      if (t === 'bead') P(cylF(0, bore + bR, ff - 0.25, ff + 0.25, 0.28, 'brass', { rotate: [0, 0, 0], at: [0, bore + bR - 0.05, -ff], h: up - bR + 0.3 }));
      else P(boxR([ff - 0.3, ff + 0.3], [bore + bR - 0.1, sy], [-0.18, 0.18], sMat));
      const rf = sg.at?.[0] ?? rf0 + 2;
      if (t !== 'bead') {
        if (sy - 0.6 > ru1 - 0.2) P(boxR([rf - 0.6, rf + 0.6], [ru1 - 0.2, sy - (t === 'ghost_ring' ? 0.7 : 0.4)], [-1, 1], sMat, { bevel: 0.12 }));
        for (const s of [-1, 1]) P(boxR([rf - 0.4, rf + 0.4], [sy - 0.6, sy + (t === 'ghost_ring' ? 0.7 : 0.35)], s > 0 ? [0.25, 0.75] : [-0.75, -0.25], sMat));
        if (t === 'ghost_ring') P(boxR([rf - 0.4, rf + 0.4], [sy + 0.5, sy + 0.8], [-0.75, 0.75], sMat));
      }
      sockets.sight = { at: [0, sy, -rf] }; sockets.front_sight = { at: [0, sy, -ff] };
      lay(sg, [Math.min(rf, ff) - 0.6, Math.max(rf, ff) + 0.6], [bore + bR - 0.1, sy + 0.4], [-0.75, 0.75], { type: t, up, rear: rf, front: ff });
    }
  }
  // details
  const roundOf = (on) => {
    if (on === 'barrel') return { up: bore, r: bR, f: [bf0, bf1] };
    const L = layout.find((l) => l.id === on);
    if (L && L.r) return { up: (L.u[0] + L.u[1]) / 2, r: L.r, f: L.f };
    if (L?.type === 'tube' && tube) return { up: tube.up, r: tube.r, f: [tube.f0, tube.f1] };
    return null;
  };
  for (const d of blocks.filter((b) => b.kind === 'detail')) {
    bid = d.id; const t = d.type, mat = d.material ?? DETAIL_MAT[t], on = d.on ?? 'receiver';
    const n0 = parts.length;
    if (t === 'tape' || t === 'wire' || t === 'clamp') {
      const R = roundOf(on);
      if (R) {
        const f = d.at?.[0] ?? (R.f[0] + R.f[1]) / 2, len = d.len ?? (t === 'clamp' ? 0.9 : 6);
        if (t === 'tape') { P(cylF(0, R.up, f, f + len, R.r + 0.12, mat)); P(cylF(0, R.up, f + 0.5, f + len - 0.8, R.r + 0.2, mat)); P(boxR([f + len - 0.2, f + len + 0.1], [R.up - R.r - 1.6, R.up - R.r], [0.2, 0.25 + 0.6], mat)); }
        else if (t === 'wire') { const pts = []; const pitch = d.pitch ?? 0.5; for (let a = 0; a <= (len / pitch) * 12; a++) { const th = (a / 12) * 2 * Math.PI; pts.push([f + (a / 12) * pitch, R.up + Math.cos(th) * (R.r + 0.1), Math.sin(th) * (R.r + 0.1)]); } P(tubeP(pts, d.r ?? 0.12, mat, { sides: 5 })); }
        else {
          P(cylF(0, R.up, f, f + len, R.r + 0.16, mat)); P(boxR([f, f + len], [R.up + R.r, R.up + R.r + 0.6], [0.3, 1.1], mat, { bevel: 0.08 }));
          if (on === 'barrel' && tube && f >= tube.f0 && f + len <= tube.f1 + 0.6) { P(cylF(0, tube.up, f, f + len, tube.r + 0.16, mat)); P(boxR([f, f + len], [tube.up + tube.r - 0.1, R.up - R.r + 0.1], [-0.25, 0.25], mat)); }
        }
        lay(d, [f, f + len], [R.up - R.r - 0.3, R.up + R.r + 0.6], [-R.r - 0.3, R.r + 1.1], { type: t });
      } else {
        // box block: a band around it
        const L = layout.find((l) => l.id === on) || layout[0], f = d.at?.[0] ?? (L.f[0] + L.f[1]) / 2, len = d.len ?? 4;
        if (L.kind === 'grip') { const g = L; P(boxR([0.45 - (gp.d ?? 3.4), 0.45], [gTop - 1 - len, gTop - 1], [-g.w / 2 - 0.1, g.w / 2 + 0.1], mat, { rotate: [-g.rake, 0, 0], pivot: [0, g.len - 1, 0] })); lay(d, g.f, [g.u[0], g.u[1]], [-g.w / 2 - 0.1, g.w / 2 + 0.1], { type: t }); }
        else if (L.kind === 'mag') { P(boxR([L.f[1] - 5.6, L.f[1] + 0.1], [L.u[0] + 3, L.u[0] + 3 + len], [L.x[0] - 0.1, L.x[1] + 0.1], mat, { parent: 'mag' })); lay(d, L.f, L.u, L.x, { type: t }); }
        else { P(boxR([f, f + len], [L.u[0] - 0.1, L.u[1] + 0.1], [L.x[0] - 0.1, L.x[1] + 0.1], mat)); lay(d, [f, f + len], L.u, L.x, { type: t }); }
      }
    } else if (t === 'rag') {
      const g = layout.find((l) => l.kind === 'grip');
      // strips wrapped round the grip: same rake and pivot (the grip top) as the grip block, a hair proud of it
      const gd = gp.d ?? 3.4;
      for (let i = 0; i < 3; i++) P(boxR([0.35 - gd - 0.12, 0.35 + 0.12], [gTop - 2.2 - i * 1.6, gTop - 0.8 - i * 1.6], [-g.w / 2 - 0.16 - 0.04 * i, g.w / 2 + 0.16 + 0.04 * i], mat, { bevel: 0.15, rotate: [-g.rake + (i - 1) * 1.5, 0, 0], pivot: [0, 2.2 + i * 1.6, 0] }));
      P(boxR([-0.2, 0.3], [gTop - 7, gTop - 2.5], [g.w / 2 + 0.1, g.w / 2 + 0.35], mat, { bevel: 0.1, rotate: [-g.rake, 0, 0], pivot: [0, 7, 0] }));
      lay(d, g.f, g.u, [-g.w / 2 - 0.4, g.w / 2 + 0.4], { type: t });
    } else if (t === 'rivets' || t === 'screws') {
      const row = d.row ?? [[rf0 + 2, ru0 + rH * 0.8], [rf1 - 2, ru0 + rH * 0.8]], n = d.count ?? 4;
      const g = on === 'grip';
      for (let i = 0; i < n; i++) {
        const k = n > 1 ? i / (n - 1) : 0, f = row[0][0] + (row[1][0] - row[0][0]) * k, u = row[0][1] + (row[1][1] - row[0][1]) * k;
        const x = g ? (gp.w ?? 3) / 2 : hw, sides = d.side === 'left' ? [-1] : d.side === 'right' ? [1] : [-1, 1];
        for (const s of sides) P(cylX(f, u, s > 0 ? x - 0.05 : -x - 0.13, s > 0 ? x + 0.13 : -x + 0.05, t === 'rivets' ? 0.26 : 0.3, mat, { segments: t === 'rivets' ? 8 : 6 }));
      }
      lay(d, [Math.min(row[0][0], row[1][0]) - 0.3, Math.max(row[0][0], row[1][0]) + 0.3], [Math.min(row[0][1], row[1][1]) - 0.3, Math.max(row[0][1], row[1][1]) + 0.3], [-hw - 0.13, hw + 0.13], { type: t, count: n * (d.side ? 1 : 2) });
    } else if (t === 'plate') {
      const [f, u] = d.at ?? [rf0 + rLen * 0.4, ru0 + rH * 0.45], [pl, ph] = d.size ?? [6, 3], s = d.side === 'right' ? 1 : -1;
      const x = s > 0 ? [hw - 0.05, hw + 0.25] : [-hw - 0.25, -hw + 0.05];
      P(boxR([f - pl / 2, f + pl / 2], [u - ph / 2, u + ph / 2], x, mat, { bevel: 0.08 }));
      for (const [df, du] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) P(cylX(f + df * (pl / 2 - 0.6), u + du * (ph / 2 - 0.5), s > 0 ? hw + 0.2 : -hw - 0.38, s > 0 ? hw + 0.38 : -hw - 0.2, 0.26, 'steel_bare', { segments: 6 }));
      lay(d, [f - pl / 2, f + pl / 2], [u - ph / 2, u + ph / 2], x, { type: t, count: 4 });
    } else if (t === 'sling_mount') {
      const [f, u] = d.at ?? [rf0 + 1, ru0 - 0.5];
      P(tubeP([[f - 0.8, u + 0.6], [f - 0.9, u - 0.4], [f, u - 1], [f + 0.9, u - 0.4], [f + 0.8, u + 0.6]], 0.16, mat, { curve: 'catmull', segments: 3 }));
      lay(d, [f - 0.9, f + 0.9], [u - 1.2, u + 0.6], [-0.2, 0.2], { type: t });
    } else if (t === 'rail') {
      const f0 = d.at?.[0] ?? rf0 + 2, len = d.len ?? Math.min(14, rLen - 3);
      P(boxR([f0, f0 + len], [ru1, ru1 + 0.6], [-1.05, 1.05], mat));
      for (let f = f0 + 0.5; f < f0 + len - 0.3; f += 1) P(boxR([f - 0.25, f + 0.25], [ru1 + 0.6, ru1 + 1.0], [-0.95, 0.95], mat));
      lay(d, [f0, f0 + len], [ru1, ru1 + 1], [-1.05, 1.05], { type: t });
    } else if (t === 'bayonet_lug') {
      const f = d.at?.[0] ?? bf1 - 4;
      P(boxR([f - 1.5, f + 1.5], [bore - bR - 1, bore - bR + 0.1], [-0.4, 0.4], mat, { bevel: 0.1 }));
      lay(d, [f - 1.5, f + 1.5], [bore - bR - 1, bore - bR + 0.1], [-0.4, 0.4], { type: t });
    } else if (t === 'shell_holder') {
      const [f, u] = d.at ?? [rf0 + 4, ru0 + rH * 0.45], x0 = -hw - 0.5;
      P(boxR([f - 4, f + 4], [u - 1.3, u + 1.3], [x0, -hw + 0.05], mat, { bevel: 0.1 }));
      for (let i = 0; i < 4; i++) { const ff = f - 3 + i * 2; P({ type: 'cylinder', r: 0.95, h: 2.8, segments: 10, at: [x0 - 0.5, u - 1.8, -ff], texture: M('shell_red') }); P({ type: 'cylinder', r: 1.0, h: 0.6, segments: 10, at: [x0 - 0.5, u - 2.2, -ff], texture: M('brass') }); }
      lay(d, [f - 4, f + 4], [u - 2.2, u + 1.3], [x0 - 1.5, -hw], { type: t });
    } else if (t === 'weld') {
      const a = d.from ?? [rf1 - 1, ru0], b = d.to ?? [rf1 - 1, ru1], n = Math.max(2, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.5));
      for (let i = 0; i < n; i++) P(tubeP([[a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n, -hw - 0.05], [a[0] + ((b[0] - a[0]) * (i + 1)) / n, a[1] + ((b[1] - a[1]) * (i + 1)) / n, -hw - 0.05]], i % 2 ? 0.18 : 0.26, mat, { sides: 6 }));
      lay(d, [Math.min(a[0], b[0]), Math.max(a[0], b[0])], [Math.min(a[1], b[1]), Math.max(a[1], b[1])], [-hw - 0.3, -hw], { type: t, count: 1 });
    }
    if (parts.length === n0) throw new Error(`detail "${d.id}" (${t}) made no geometry: check on / at (${HELP})`);
  }
  // decals: textured planes on part faces
  for (const [i, dc] of (spec.decals || []).entries()) {
    if (!dc || typeof dc.canvas !== 'string') throw new Error(`decals[${i}]: {canvas, on:"receiver", face:"left"|"right"|"top", at:[fwd, up], size:cm}`);
    const L = layout.find((l) => l.id === (dc.on ?? 'receiver'));
    if (!L) throw new Error(`decals[${i}]: no block "${dc.on}"`);
    const s = dc.size ?? 3, [f, u] = dc.at ?? [(L.f[0] + L.f[1]) / 2, (L.u[0] + L.u[1]) / 2], face = dc.face ?? 'left';
    const rot = face === 'left' ? [0, -90, 0] : face === 'right' ? [0, 90, 0] : [-90, 0, 0];
    const at = face === 'top' ? [0, L.u[1] + 0.03, -f] : [face === 'left' ? L.x[0] - 0.03 : L.x[1] + 0.03, u - s / 2, -f];
    bid = `decal#${i + 1}`; P({ type: 'plane', texture: dc.canvas, w: s, h: s, rotate: rot, at, _decal: true });
  }
  // auto sockets
  const auto = [];
  if (!sockets.eject) { sockets.eject = { at: [hw + 0.1, ru0 + rH * 0.7, -(rf0 + rLen * 0.4)], look: [1, 0.35, 0] }; auto.push('eject'); }
  if (!sockets.sight) { sockets.sight = { at: [0, ru1 + 0.4, -(rf0 + 1)] }; sockets.front_sight = { at: [0, ru1 + 0.4, -(bf1 - 1)] }; auto.push('sight', 'front_sight'); }
  if (!sockets.support) { sockets.support = { at: [0, bore - bR - 0.1, -Math.min(bf1 - 4, rf1 + 8)] }; auto.push('support'); }
  if (!sockets.mag_well) { sockets.mag_well = { at: [0, ru0, -(rf0 + rLen * 0.55)], look: [0, -1, 0] }; auto.push('mag_well'); }
  // thin-part floor (>= 1.3 px at the default hip depth)
  const thickened = [];
  for (const p of parts) {
    if (p._flush || p._decal) continue;
    const fwd = Math.max(0, -(p.at?.[2] ?? 0)), tmin = r2((1.3 * (31 + fwd)) / 231.6);
    if (p.type === 'tube' && p.r < tmin / 2) { thickened.push(`${p._block} tube r ${p.r} -> ${r2(tmin / 2)}`); p.r = r2(tmin / 2); }
    if (p.type === 'cylinder' && p.r < tmin / 2) { thickened.push(`${p._block} r ${p.r} -> ${r2(tmin / 2)}`); p.r = r2(tmin / 2); }
    if (p.type === 'box') for (const k of ['w', 'h', 'd']) if (p[k] < tmin) { thickened.push(`${p._block} ${k} ${r2(p[k])} -> ${tmin}`); p[k] = tmin; }
  }
  const dims = { length: r2(Math.max(...layout.map((l) => l.f[1])) - Math.min(...layout.map((l) => l.f[0]))), height: r2(Math.max(...layout.map((l) => l.u[1])) - Math.min(...layout.map((l) => l.u[0]))), width: r2(Math.max(...layout.map((l) => l.x[1])) - Math.min(...layout.map((l) => l.x[0]))) };
  const scope = layout.find((l) => l.scope)?.scope;
  const blockOf = parts.map((p) => p._block);
  for (const p of parts) { delete p._block; delete p._flush; delete p._decal; }
  const fp = { kind: 'gun', class: cls, mag: mg?.type ?? 'none', states, ...(moving.includes('stock') ? { sweep_hide: ['stock'] } : {}), v3: { blocks, wear: spec.wear || null, decals: spec.decals || [], dims, moving, bore, ...(scope ? { scope } : {}), ...(spec.archetype ? { archetype: spec.archetype, seed: spec.seed ?? 1 } : {}) } };
  if (spec.view3) fp.view3 = { ...spec.view3 };
  const def = { name: spec.name, parts, scale: 100, grid: 1, origin: 'auto', sockets, poses, fp, notes: `fp3 gun "${spec.name}" (class ${cls}, cm; gun space: origin = grip anchor, -Z = muzzle). Edit with art_fp gun {name, set|add|remove}.` };
  return { def, layout, thickened, added, auto, blockOf };
}

// ---------- realism ----------
const boxTouch = (a, b, tol) => a.f[0] <= b.f[1] + tol && b.f[0] <= a.f[1] + tol && a.u[0] <= b.u[1] + tol && b.u[0] <= a.u[1] + tol && a.x[0] <= b.x[1] + tol && b.x[0] <= a.x[1] + tol;
const KIT_SIL = new Map();
/** Side silhouette mask (128 x 64, bbox-normalised) of a built rig's mesh. */
export function sideMask(rig, W = 128, H = 64) {
  const tris = [];
  let z0 = Infinity, z1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  const mesh = posedWorld(rig.info, new Map()).mesh;
  for (const g of mesh.groups.values()) {
    if (!g.idx.length || g.overlay) continue;
    for (let i = 0; i < g.idx.length; i += 3) { const t = [0, 1, 2].map((k) => [g.pos[g.idx[i + k] * 3 + 2], g.pos[g.idx[i + k] * 3 + 1]]); tris.push(t); for (const [z, y] of t) { z0 = Math.min(z0, z); z1 = Math.max(z1, z); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } }
  }
  const m = new Uint8Array(W * H), sx = (W - 1) / Math.max(1e-6, z1 - z0), sy = (H - 1) / Math.max(1e-6, y1 - y0);
  for (const t of tris) {
    const P = t.map(([z, y]) => [(z - z0) * sx, (y1 - y) * sy]);
    const a = (P[1][0] - P[0][0]) * (P[2][1] - P[0][1]) - (P[2][0] - P[0][0]) * (P[1][1] - P[0][1]);
    if (Math.abs(a) < 1e-9) continue;
    for (let y = Math.max(0, Math.floor(Math.min(P[0][1], P[1][1], P[2][1]))); y <= Math.min(H - 1, Math.ceil(Math.max(P[0][1], P[1][1], P[2][1]))); y++) for (let x = Math.max(0, Math.floor(Math.min(P[0][0], P[1][0], P[2][0]))); x <= Math.min(W - 1, Math.ceil(Math.max(P[0][0], P[1][0], P[2][0]))); x++) {
      const qx = x + 0.5, qy = y + 0.5;
      const l0 = ((P[2][0] - P[1][0]) * (qy - P[1][1]) - (P[2][1] - P[1][1]) * (qx - P[1][0])) / a, l1 = ((P[0][0] - P[2][0]) * (qy - P[2][1]) - (P[0][1] - P[2][1]) * (qx - P[2][0])) / a;
      if (l0 >= 0 && l1 >= 0 && l0 + l1 <= 1) m[y * W + x] = 1;
    }
  }
  return m;
}
export const maskIoU = (a, b) => { let i = 0, u = 0; for (let k = 0; k < a.length; k++) { if (a[k] && b[k]) i++; if (a[k] || b[k]) u++; } return u ? i / u : 0; };
/** Side-silhouette IoU of two defs (or rigs). */
export function silhouetteIoU(A, B) { const r = (d) => (d.info ? d : buildRig(null, d)); return maskIoU(sideMask(r(A)), sideMask(r(B))); }
function kitMask(cls) { if (!KIT_SIL.has(cls)) KIT_SIL.set(cls, sideMask(buildRig(null, gunModel(cls, { name: `kit_${cls}` })))); return KIT_SIL.get(cls); }

/**
 * Realism report on a built gun: {pass, score, passed:"n/13", rules:[{id, ok, measured, want, fix}], warns}.
 * g = gunDef3 result, rig = buildRig(engine, def). opts.hip: {details3px} for R14 (from the preview still).
 */
export function realism3(g, rig, opts = {}) {
  const { def, layout } = g, v3 = def.fp.v3, cls = def.fp.class, C = CLASS3[cls], S = def.sockets;
  const L = (k) => layout.filter((l) => l.kind === k);
  const rec = L('receiver')[0], bar = L('barrel')[0], grip = L('grip')[0];
  const rules = [], R = (id, ok, measured, want, fix, level = 'fail') => rules.push({ id, ok: !!ok, measured, want, fix, level });
  const bore = v3.bore;
  R('R1', rec && bar && bore > rec.u[0] && bore < rec.u[1] && bar.f[0] <= rec.f[1] + 0.5, { bore, receiver_up: rec && rec.u.map(r2) }, 'barrel axis inside the receiver, barrel rear at its front', `gun set receiver.at / h so the receiver spans up ${r2(bore - 4)}..${r2(bore + 1.2)} (the bore is at up ${bore})`);
  const recW = rec ? rec.x[1] - rec.x[0] : 0, xExt = Math.max(...layout.map((l) => l.x[1])) - Math.min(...layout.map((l) => l.x[0]));
  const thinBlock = layout.find((l) => !['detail', 'port', 'action'].includes(l.kind) && !l.virtual && Math.min(l.f[1] - l.f[0], l.u[1] - l.u[0], l.x[1] - l.x[0]) < 0.3);
  R('R2', recW >= 2.6 && recW <= 4.5 && xExt >= 3.2 && !thinBlock, { receiver_w: r2(recW), width: r2(xExt), thin: thinBlock?.id }, 'receiver w 2.6-4.5, total width >= 3.2, blocks >= 0.3 cm thick', thinBlock ? `gun set ${thinBlock.id} thicker (>= 0.3 cm)` : `gun set receiver.w ${r2(clamp(recW, 2.8, 4))}`);
  const len = v3.dims.length, bl = bar ? bar.f[1] - bar.f[0] : 0, gl = grip?.len ?? 0, gw = grip?.w ?? 0, rh = rec ? rec.u[1] - rec.u[0] : 0;
  const lenOk = len >= C.len[0] && len <= C.len[1], barOk = bl >= (cls === 'pistol' ? 0.15 : 0.25) * len;
  R('R3', lenOk && barOk && rh >= 4.5 && rh <= 7.5 && gl >= 8.5 && gl <= 12 && gw >= 2.6 && gw <= 3.6, { length: len, barrel: r2(bl), receiver_h: r2(rh), grip: [gl, gw] }, `length ${C.len[0]}-${C.len[1]}, barrel >= 25%, receiver h 4.5-7.5, grip len 8.5-12 w 2.6-3.6`, !lenOk ? `gun set barrel.len ${r2(bl + (len < C.len[0] ? C.len[0] - len + 2 : C.len[1] - len - 2))}` : !barOk ? `gun set barrel.len ${r2(0.3 * len + 2)}` : rh < 4.5 || rh > 7.5 ? 'gun set receiver.h 6' : 'gun set grip.len 10, grip.w 3');
  const tr = S.trigger?.at, tf = tr ? -tr[2] : NaN, tu = tr ? tr[1] : NaN, tg = L('trigger')[0];
  R('R4', tf >= 1.5 && tf <= 4.5 && tu >= -2.8 && tu <= 1.5 && tg && tg.guard !== 'none', { trigger: [r2(tf), r2(tu)], guard: tg?.guard }, 'trigger 1.5-4.5 forward of the grip, a guard', tg?.guard === 'none' ? 'gun set trigger.guard "loop"' : 'gun set trigger.at [2.3, -0.2]', tg?.guard === 'none' && tf >= 1.5 && tf <= 4.5 ? 'warn' : 'fail');
  const port = L('port')[0], ej = S.eject?.at;
  R('R5', !!port && ej && ej[0] > 0, { port: !!port }, 'a visible ejection port on the receiver right side', 'gun set receiver.port {at:[fwd, up], len:6, h:2}');
  const mw = S.mag_well?.at, mag = L('mag')[0];
  R('R6', !!mag && mag.type !== 'none' && mw && mw[1] < bore && (!rec || (-mw[2] >= rec.f[0] - 0.5 && -mw[2] <= rec.f[1] + 0.5)), { mag: mag?.type ?? 'none' }, 'a magazine / tube / internal feed below the bore inside the receiver span', 'gun add [{kind:"mag", type:"box"}] (or tube / internal)');
  const s0 = S.sight?.at, s1 = S.front_sight?.at, sg = L('sights')[0];
  let r7 = false, m7 = {};
  if (s0 && s1) {
    const ang = Math.abs(Math.atan2(s1[1] - s0[1], -(s1[2] - s0[2]))) * 57.3, up = s0[1] - bore, sep = -(s1[2] - s0[2]), scope = sg?.type === 'scope' || sg?.type === 'pipe_scope';
    r7 = ang <= 0.5 && up >= (scope ? 3.5 : 1.2) && up <= 7 && (scope || sep >= 12);
    m7 = { angle: r2(ang), up: r2(up), radius: r2(sep) };
  }
  R('R7', r7 && sg, m7, 'sights on a line parallel to the bore, 1.2-7 above, front >= 12 ahead', sg ? 'gun set sights.up 3.4 (same height front and rear)' : 'gun add [{kind:"sights", type:"irons"}]');
  const acts = layout.filter((l) => l.kind === 'action');
  const travel = Math.max(0, ...acts.map((a) => a.travel ?? 0));
  R('R8', acts.length && (travel >= 1.5) && v3.moving.includes('trigger'), { action: acts.map((a) => a.type), travel }, 'an action that moves >= 1.5 cm or >= 25 deg, a trigger node', 'gun add [{kind:"action", type:"pump"|"bolt"|"charging"|"slide"}] with travel >= 1.5');
  // R9 materials: per-part surface area by material
  const area = new Map();
  for (const [i, p] of def.parts.entries()) {
    const hex = typeof p.texture === 'string' ? p.texture : null;
    if (!hex || !hex.startsWith('#')) continue;
    const a = p.type === 'box' ? 2 * (p.w * p.h + p.w * p.d + p.h * p.d) : p.type === 'cylinder' ? 2 * Math.PI * p.r * (p.h + p.r) : p.type === 'tube' ? 2 * Math.PI * p.r * pathLen(p.path) : 1;
    area.set(hex, (area.get(hex) || 0) + a);
  }
  const fam = new Set(), tot = [...area.values()].reduce((a, b) => a + b, 0);
  const famOf = (hex) => Object.entries(MAT3_DEFS).find(([n]) => hex3(n) === hex)?.[1]?.family ?? 'paint';
  for (const h of area.keys()) fam.add(famOf(h));
  const maxShare = Math.max(...area.values()) / Math.max(1e-6, tot);
  R('R9', area.size >= 3 && fam.size >= 2 && fam.has('metal') && maxShare <= 0.7, { materials: area.size, families: [...fam], max_share: r2(maxShare) }, '>= 3 materials, >= 2 families incl. metal, none > 70% of the surface', area.size < 3 ? 'gun set barrel.material "pipe_galv", grip.material "wood_walnut"' : 'gun set <block>.material to a different family');
  let fasteners = 0;
  for (const b of v3.blocks) {
    if (b.kind === 'receiver') fasteners += (b.pins?.length || 0) + (b.welds?.length || 0);
    if (b.kind === 'detail' && ['rivets', 'screws', 'plate', 'clamp', 'weld'].includes(b.type)) fasteners += layout.find((l) => l.id === b.id)?.count ?? 1;
  }
  const boxes = def.parts.filter((p) => p.type === 'box' && p.w > 1 && p.h > 1 && p.d > 1), bev = boxes.filter((p) => p.bevel > 0).length / Math.max(1, boxes.length);
  const seam = !!port || def.fp.v3.blocks.some((b) => b.seam || (b.kind === 'shroud' && (b.vents || b.type === 'vented' || b.grooves)));
  R('R10', fasteners >= 6 && bev >= 0.7 && seam, { fasteners, beveled: r2(bev), seam }, '>= 6 fasteners (pins, rivets, screws, welds, clamps), >= 70% beveled boxes, a seam / port', fasteners < 6 ? 'gun set receiver.pins [[2,1],[9,0.6],[16,1]] or add [{kind:"detail", type:"screws", on:"receiver", count:3}]' : 'gun set <block>.bevel 0.3');
  const solid = layout.filter((l) => !l.virtual && l.kind !== 'port');
  const floating = solid.find((a) => !solid.some((b) => b !== a && boxTouch(a, b, 0.3)));
  R('R11', !floating, { floating: floating?.id ?? null }, 'every block touches another', floating ? `gun set ${floating.id}.at closer to the receiver / barrel` : '');
  const mine = sideMask(rig);
  let worst = 0, worstCls = null;
  for (const c of GUN_CLASSES) { const v = maskIoU(mine, kitMask(c)); if (v > worst) { worst = v; worstCls = c; } }
  R('R12', worst < 0.8, { iou: r2(worst), like: worstCls }, 'side silhouette IoU < 0.80 against every kit gun', `make it your own: change receiver.len / barrel.len / stock.type / grip.rake (looks like the kit ${worstCls})`);
  const stk = L('stock')[0];
  if (stk && stk.type !== 'none') { const ltp = r2(tf - stk.butt); R('R13', ltp >= 28 && ltp <= 38, { length_of_pull: ltp }, 'trigger to butt 28-38', `gun set stock.len ${r2((stk.f[1] - stk.f[0]) + (33 - ltp))}`); }
  else R('R13', ['pistol', 'sawn', 'wrapped'].includes(grip?.type), { stock: 'none', grip: grip?.type }, 'no stock: grip pistol / sawn / wrapped', 'gun set grip.type "sawn"');
  // warns
  if (v3.archetype) {
    const base = archetypeBlocks(v3.archetype, v3.seed ?? 1).blocks;
    const differ = v3.blocks.filter((b) => { const o = base.find((x) => x.id === b.id); return !o || JSON.stringify(o) !== JSON.stringify(b); }).length + base.filter((o) => !v3.blocks.some((b) => b.id === o.id)).length;
    let iou = 1;
    if (differ < 2) { try { iou = maskIoU(mine, sideMask(buildRig(null, gunDef3({ name: 'arch', class: def.fp.class, blocks: base }).def))); } catch { iou = 1; } }
    R('R12b', differ >= 2 || iou < 0.9, { changed_blocks: differ }, 'change >= 2 blocks of the archetype', 'gun set two blocks (lengths, materials, details): the starter is not the result', 'warn');
  }
  const big = g.thickened.filter((s) => { const m = s.match(/([\d.]+) -> ([\d.]+)$/); return m && +m[2] > 2 * +m[1]; });
  if (big.length || opts.details3px !== undefined) R('R14', !big.length && (opts.details3px === undefined || opts.details3px >= 4), { thickened_2x: big.length, details_3px: opts.details3px }, 'details readable at game size', big.length ? `make ${big[0].split(' ')[0]} thicker` : 'add a detail (pins, clamp, tape) on the near side', 'warn');
  const fails = rules.filter((r) => r.level === 'fail'), passed = fails.filter((r) => r.ok).length;
  return { pass: fails.every((r) => r.ok), score: r2(passed / fails.length), passed: `${passed}/${fails.length}`, rules };
}
function pathLen(p) { let s = 0; for (let i = 1; i < (p?.length || 0); i++) s += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1], p[i][2] - p[i - 1][2]); return s; }

export const BLOCKS3 = { kinds: KINDS, types: TYPES, fields: FIELDS, classes: CLASS3, archetypes: Object.keys(ARCHETYPES), materials: DEFAULT_MAT };
