// Scene documents (package E1): an art_model layout whose parts are placements of other models.
// A scene is a model definition with a `scene` block (ground, seed, paths, regions, zones, open) and/or
// parts of type "group" / "scatter" / model placements with relative fields (on, next_to, facing,
// yaw, repeat, float, walkable). expandScene turns it into plain {type:"model"} parts that carry
// their matrices (one part per placed model: N placements = one mesh + N transforms), and records
// every placed object for the scene report (src/scene/report.js).
//
// Names: a placement is <name> (or <model>_<n>); a copy made by a repeat is <name>_<k> (k from 1;
// mirrored copies _mx / _mz). Inside a repeated group a name resolves first within the same copy
// (a sibling "bed" means this copy's bed_<k>), then outward. One copy can be edited on its own:
// overrides:{<copy name>:{move, remove, at, on, yaw, model, ..}} on the repeat that makes it.
//
// Units: the definition reaching here is in model units (smooth: internal 1/32 m, converted from
// metres by expandDef through the style.js tables; pixel: px). Metres only enter through upm (units
// per metre) for defaults and densities. Lengths are classified in style.js (LENGTHS model / group /
// scatter, DEF_LENGTHS scene).
import { matMul, mT, mS, mRX, mRY, mRZ, applyP, vec3 } from '../model/math.js';
import { unitsPerMetre } from '../model/style.js';
import { groupFacts } from '../atlascount.js';
import { expandDef } from '../kitparts.js';
import { PART_DOCS, PART_COMMON } from '../model/registry.js';
import { knownOptions, nearestOption, unknownMessage } from '../model/options.js';
import { resolveEnvironment } from '../preview3/envpresets.js';
import { checkVista } from '../preview3/vistapresets.js';
import { rng, pointInPoly, polyBounds, nearestOnPolyline, catmull, polylineSampler, meshTris, trisBounds, boxUnder, worldTriSet, heightAt, topFlags, withoutFlagged, walkQuads, worldQuads, walkHeightAt } from './geom.js';

/** Placement fields that make a model part a scene placement (any of them, or a group / scatter part, or def.scene). */
export const SCENE_PLACE_KEYS = ['on', 'next_to', 'facing', 'yaw', 'repeat', 'float', 'walkable'];
const NAME_RE = /^[A-Za-z0-9_.-]{1,64}$/;
/** Most instances one scatter places (more is an issue with the cap stated). */
export const SCATTER_CAP = 20000;

/** Is this definition a scene document? Plain layouts (type:"model" with at / turn / cell only) are not. */
export function isScene(def) {
  if (!def || !Array.isArray(def.parts)) return false;
  if (def.scene && typeof def.scene === 'object' && !Array.isArray(def.scene)) return true;
  return def.parts.some((p) => p && (p.type === 'group' || p.type === 'scatter' || (p.type === 'model' && SCENE_PLACE_KEYS.some((k) => p[k] !== undefined))));
}

const num = (v, d) => (v === undefined || v === null ? d : Number(v));
const isPt2 = (p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[p.length - 1]));
/** [x, z] or [x, y, z] -> [x, z]. */
const xz = (p) => (p.length >= 3 ? [Number(p[0]), Number(p[2])] : [Number(p[0]), Number(p[1])]);
function poly2(v, what) {
  if (!Array.isArray(v) || v.length < 3 || !v.every(isPt2)) throw new Error(`${what} must be a polygon [[x,z],[x,z],[x,z],..] (3 or more points)`);
  return v.map(xz);
}

// ---------- known fields (unknown ones are errors with "did you mean") ----------
const SCENE_KEYS = new Set(['ground', 'seed', 'paths', 'regions', 'zones', 'open', 'environment', 'vista', 'intent', 'leaves']);
/** scene.intent (E8): what the place is meant to be; the place critique judges it by that (a street needs no landmark). */
export const SCENE_INTENTS = ['plaza', 'street', 'avenue', 'orchard', 'garden', 'terrace', 'market', 'landing'];
const PATH_KEYS = new Set(['name', 'points', 'width', 'spline', 'walkable']);
const REGION_KEYS = new Set(['name', 'polygon', 'open']);
const GROUP_KEYS = new Set(['type', 'name', 'id', 'at', 'cell', 'rotate', 'turn', 'yaw', 'scale', 'repeat', 'mirror', 'parts', 'hidden', 'notes', 'overrides']);
const SCATTER_KEYS = new Set(['type', 'name', 'id', 'model', 'models', 'on', 'within', 'count', 'density', 'min_distance', 'avoid', 'clearance', 'slope_max', 'scale_range', 'turn', 'seed', 'lift', 'walkable', 'hidden', 'notes']);
const REPEAT_KEYS = { _: new Set(['row', 'grid', 'ring', 'along', 'jitter', 'jitter_turn', 'skip', 'seed']), row: new Set(['count', 'step']), grid: new Set(['count', 'step']), ring: new Set(['count', 'r', 'angle', 'face']), along: new Set(['path', 'spacing', 'offset', 'side', 'face', 'start']) };
/** Fields one copy of a repeat can override (overrides:{<copy name>:{..}}). */
export const OVERRIDE_KEYS = new Set(['move', 'remove', 'at', 'on', 'yaw', 'turn', 'rotate', 'scale', 'model', 'float', 'facing', 'next_to', 'side', 'gap', 'align', 'walkable', 'cell']);
// words agents reach for that are not fields here
const ALIAS = { rotation: 'rotate', position: 'at', pos: 'at', location: 'at', offset_y: 'at', snap: 'on', snap_to: 'on', ground: 'on', heading: 'yaw', orientation: 'yaw', look_at: 'facing', face: 'facing', near: 'next_to', beside: 'next_to', copies: 'repeat', count: 'repeat' };
let PLACE_KEYS = null;
// (the usage-signature scan also picks prose words followed by ")" in PART_COMMON, e.g. "position)": not fields)
const NOT_FIELDS = ['position'];
const placeKeys = () => PLACE_KEYS || (PLACE_KEYS = new Set([...knownOptions('model', { PART_DOCS, PART_COMMON }), 'model', 'on', 'next_to', 'side', 'gap', 'align', 'facing', 'yaw', 'repeat', 'float', 'walkable', 'overrides'].filter((k) => !NOT_FIELDS.includes(k))));
/** Throw on fields of o that are not in known: unknown option "rotation" on placement x (did you mean "rotate"?). */
export function checkKeys(o, known, what) {
  const bad = [];
  for (const key of Object.keys(o)) {
    if (key.startsWith('_') || known.has(key)) continue;
    let near = nearestOption(key, known);
    if (!near) { const a = ALIAS[key] ?? ALIAS[nearestOption(key, Object.keys(ALIAS))]; if (a && known.has(a)) near = a; }
    bad.push({ key, near });
  }
  if (bad.length) throw new Error(unknownMessage(bad, what));
}

// ---------- the scene block: ground, seed, paths, regions, zones, open ----------
/** def.scene -> {ground, seed, paths:[{name, pts, width}], regions:[{name, poly}], zones:[{name, poly}], open:[{poly}|{path}]} (model units). */
export function normSceneSpec(sc, roles = null) {
  const s = sc && typeof sc === 'object' && !Array.isArray(sc) ? sc : {};
  checkKeys(s, SCENE_KEYS, 'scene');
  const paths = [].concat(s.paths ?? []).map((pth, i) => normPath(pth, i));
  const regions = [].concat(s.regions ?? []).map((rg, i) => normRegion(rg, i, 'region'));
  const zones = [].concat(s.zones ?? []).map((zn, i) => normRegion(zn, i, 'zone'));
  const seen = new Set();
  for (const x of [...paths, ...regions, ...zones]) { if (seen.has(x.name)) throw new Error(`scene: the name "${x.name}" is used twice (paths, regions and zones need their own names)`); seen.add(x.name); }
  // open areas: meant to stay empty (a landing pad, a plaza floor); the empty-area check leaves them out
  const open = [...regions, ...zones].filter((r) => r.open).map((r) => ({ name: r.name, poly: r.poly }));
  for (const [i, o] of [].concat(s.open ?? []).entries()) {
    if (Array.isArray(o)) { open.push({ name: `open_${i + 1}`, poly: poly2(o, `scene.open[${i}]`) }); continue; }
    const n = String(o), r = [...regions, ...zones].find((x) => x.name === n), p = paths.find((x) => x.name === n);
    if (r) open.push({ name: n, poly: r.poly });
    else if (p) open.push({ name: n, path: p });
    else throw new Error(`scene.open[${i}]: "${n}" is not a region, zone or path (or give a polygon [[x,z],..])`);
  }
  // environment (E6): a time of day for the runtime ({preset, ...overrides} or a preset name), checked here, written to the export
  const environment = s.environment === undefined || s.environment === null ? null : sceneEnvironment(s.environment);
  // vista (E7): the far view for the runtime (clouds, skyline, traffic), checked here, written to the export with the project's colours
  const vista = s.vista === undefined || s.vista === null || s.vista === false ? null : sceneVista(s.vista, num(s.seed, 1), roles);
  // leaves (E5): falling petals / leaves from the tree crowns in the runtime (packages/three leaves)
  const leaves = s.leaves === undefined || s.leaves === null || s.leaves === false ? null : sceneLeaves(s.leaves, num(s.seed, 1));
  if (s.intent !== undefined && s.intent !== null && !SCENE_INTENTS.includes(s.intent)) throw new Error(`scene.intent must be one of ${SCENE_INTENTS.join(', ')} (got ${JSON.stringify(s.intent)})`);
  return { ground: s.ground ?? null, seed: num(s.seed, 1), paths, regions, zones, open, environment, ...(vista ? { vista } : {}), ...(leaves ? { leaves } : {}), ...(s.intent ? { intent: s.intent } : {}) };
}
/** scene.leaves: true | {kind?:auto|petals|leaves, density?:0..3, tier?:low|medium|high, wind?:0..3} -> the export block (seeded). */
const LEAVES_KEYS = new Set(['kind', 'density', 'tier', 'wind']);
export function sceneLeaves(v, seed) {
  const o = v === true ? {} : v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  const usage = 'scene.leaves must be true or {kind?:"auto"|"petals"|"leaves", density?:0..3, tier?:"low"|"medium"|"high", wind?:0..3}';
  if (!o) throw new Error(`${usage} (got ${JSON.stringify(v)})`);
  checkKeys(o, LEAVES_KEYS, 'scene.leaves');
  if (o.kind !== undefined && !['auto', 'petals', 'leaves'].includes(o.kind)) throw new Error(`scene.leaves.kind must be auto, petals or leaves (got ${JSON.stringify(o.kind)})`);
  if (o.tier !== undefined && !['low', 'medium', 'high'].includes(o.tier)) throw new Error(`scene.leaves.tier must be low, medium or high (got ${JSON.stringify(o.tier)})`);
  for (const k of ['density', 'wind']) if (o[k] !== undefined && !(typeof o[k] === 'number' && o[k] >= 0 && o[k] <= 3)) throw new Error(`scene.leaves.${k} must be a number 0..3 (got ${JSON.stringify(o[k])})`);
  return { seed, kind: o.kind ?? 'auto', density: o.density ?? 1, ...(o.tier ? { tier: o.tier } : {}), ...(o.wind !== undefined ? { wind: o.wind } : {}) };
}
/** scene.vista -> the block the export writes ({seed, ...}; skyline colours from the project roles where not given). */
function sceneVista(v, seed, roles) {
  try { checkVista(v); } catch (err) { throw new Error(`scene.${err.message.replace(/^a vista/, 'vista')}`); }
  const spec = { seed, ...(v === true ? {} : v) };
  if (roles && spec.skyline !== false) {
    const sk = spec.skyline && typeof spec.skyline === 'object' ? spec.skyline : {};
    const colors = { ...Object.fromEntries(['base', 'secondary', 'accent', 'glass'].filter((k) => roles[k]).map((k) => [k, roles[k]])), ...(sk.colors || {}) };
    spec.skyline = { ...sk, colors };
  }
  return spec;
}
/** scene.environment -> the block the export writes ({preset | time, ...overrides}), validated by the runtime's own rules. */
function sceneEnvironment(e) {
  const spec = typeof e === 'string' ? { preset: e } : e && typeof e === 'object' && !Array.isArray(e) ? { ...e } : null;
  if (!spec) throw new Error(`scene.environment must be a preset name (noon, golden_hour, pink_dusk, night, overcast) or {preset, ...overrides}, got ${JSON.stringify(e)}`);
  try { resolveEnvironment(spec); } catch (err) { throw new Error(`scene.environment: ${err.message}`); }
  return spec;
}
function normPath(pth, i) {
  if (!pth || typeof pth !== 'object' || Array.isArray(pth)) throw new Error(`scene.paths[${i}] must be {name, points:[[x,z],..], width, spline?}`);
  checkKeys(pth, PATH_KEYS, `scene.paths[${i}]`);
  const name = String(pth.name ?? `path_${i + 1}`);
  if (!Array.isArray(pth.points) || pth.points.length < 2 || !pth.points.every(isPt2)) throw new Error(`scene.paths[${i}] (${name}): points must be [[x,z],[x,z],..] (2 or more)`);
  const raw = pth.points.map(xz);
  const pts = pth.spline ? catmull(raw, 8) : raw;
  const width = num(pth.width, 0);
  if (!(width >= 0)) throw new Error(`scene.paths[${i}] (${name}): width must be >= 0`);
  return { name, pts, width, walkable: pth.walkable !== false };
}
function normRegion(rg, i, kind) {
  if (!rg || typeof rg !== 'object' || Array.isArray(rg)) throw new Error(`scene.${kind}s[${i}] must be {name, polygon:[[x,z],..], open?}`);
  checkKeys(rg, REGION_KEYS, `scene.${kind}s[${i}]`);
  const name = String(rg.name ?? `${kind}_${i + 1}`);
  return { name, poly: poly2(rg.polygon, `scene.${kind}s[${i}] (${name}) polygon`), open: !!rg.open };
}

// ---------- placement transforms ----------
/** Local matrix of a placement / group: scale, rotate [x,y,z] (X, Y, Z), turn (90 deg steps), yaw (deg), then at + cell * grid. */
function localMatrix(o, grid) {
  const at = vec3(o.at), cell = vec3(o.cell), rot = vec3(o.rotate), sc = vec3(o.scale, 1);
  let M = mS(...sc);
  M = matMul(mRX(rot[0]), M); M = matMul(mRY(rot[1]), M); M = matMul(mRZ(rot[2]), M);
  const turn = num(o.turn, 0), yaw = num(o.yaw, 0);
  if (turn) M = matMul(mRY(turn * 90), M);
  if (yaw) M = matMul(mRY(yaw), M);
  return matMul(mT(at[0] + cell[0] * grid, at[1] + cell[1] * grid, at[2] + cell[2] * grid), M);
}
const IDENT = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const isIdent = (M) => M.every((v, i) => v === IDENT[i]);
const posOf = (M) => [M[3], M[7], M[11]];
const withPos = (M, p) => { const o = M.slice(); o[3] = p[0]; o[7] = p[1]; o[11] = p[2]; return o; };
const linear = (M) => withPos(M, [0, 0, 0]);
const det3 = (M) => M[0] * (M[5] * M[10] - M[6] * M[9]) - M[1] * (M[4] * M[10] - M[6] * M[8]) + M[2] * (M[4] * M[9] - M[5] * M[8]);
/** World yaw (deg) of the local +Z axis of M. */
const yawOf = (M) => (Math.atan2(M[2], M[10]) * 180) / Math.PI;
const rotateAbout = (M, p, deg) => matMul(mT(p[0], p[1], p[2]), matMul(mRY(deg), matMul(mT(-p[0], -p[1], -p[2]), M)));
/** A seed for one copy of a repeated group: the scatter's own seed mixed with the copy suffix ("_2"). */
const copySeed = (seed, sfx) => { let h = seed >>> 0; for (let i = 0; i < sfx.length; i++) h = Math.imul(h ^ sfx.charCodeAt(i), 2654435761) >>> 0; return h || 1; };

// ---------- normalizers (one per kind of entry; the length scan reads them) ----------
/** A model placement (internal units). */
export function normPlace(o, i) {
  if (!o.model || typeof o.model !== 'string') throw new Error(`part ${i}: a placement needs model:"<model name>"`);
  if (o.name !== undefined && (typeof o.name !== 'string' || !NAME_RE.test(o.name))) throw new Error(`part ${i}: name must be 1-64 letters, digits, _ - . (got ${JSON.stringify(o.name)})`);
  const side = o.side ?? '+x';
  if (!['+x', '-x', '+z', '-z'].includes(side)) throw new Error(`part ${i} (${o.name ?? o.model}): side must be "+x", "-x", "+z" or "-z" (which side of next_to)`);
  const align = o.align ?? 'center';
  if (!['center', 'min', 'max'].includes(align)) throw new Error(`part ${i} (${o.name ?? o.model}): align must be "center", "min" or "max" (along the other axis of next_to)`);
  return { model: o.model, name: o.name, on: o.on, next_to: o.next_to, side, gap: num(o.gap, 0), align, facing: o.facing, float: !!o.float, walkable: !!o.walkable, y: vec3(o.at)[1] };
}
/** repeat:{row|grid|ring|along, jitter?, jitter_turn?, skip?, seed?} -> copy frames. */
export function normRepeat(rp, where) {
  if (!rp || typeof rp !== 'object' || Array.isArray(rp)) throw new Error(`${where}: repeat must be {row:{count, step}} | {grid:{count:[nx,nz], step:[sx,sz]}} | {ring:{count, r, angle?, face?}} | {along:{path, spacing, offset?, side?, face?}}`);
  checkKeys(rp, REPEAT_KEYS._, `${where} repeat`);
  const kinds = ['row', 'grid', 'ring', 'along'].filter((k) => rp[k] !== undefined);
  if (kinds.length !== 1) throw new Error(`${where}: repeat needs exactly one of row, grid, ring, along (got ${kinds.join(', ') || 'none'})`);
  const spec = rp[kinds[0]] || {};
  if (spec && typeof spec === 'object') checkKeys(spec, REPEAT_KEYS[kinds[0]], `${where} repeat.${kinds[0]}`);
  return { kind: kinds[0], spec, jitter: num(rp.jitter, 0), jitter_turn: num(rp.jitter_turn, 0), skip: new Set([].concat(rp.skip ?? []).map(Number)), seed: num(rp.seed, 1) };
}
/** overrides:{<copy name>:{move, remove, at, on, ..}} of a repeat (internal units). */
export function normOverrides(ov, where) {
  if (!ov || typeof ov !== 'object' || Array.isArray(ov)) throw new Error(`${where}: overrides must be {<copy name>:{move?, remove?, at?, on?, yaw?, model?, ..}}`);
  for (const [n, o] of Object.entries(ov)) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error(`${where}: overrides.${n} must be {move?:[dx,dy,dz], remove?:true, at?, on?, yaw?, model?, ..}`);
    checkKeys(o, OVERRIDE_KEYS, `${where} overrides.${n}`);
    if (o.move !== undefined && (!Array.isArray(o.move) || o.move.length !== 3 || o.move.some((x) => !Number.isFinite(Number(x))))) throw new Error(`${where}: overrides.${n}.move must be [dx, dy, dz] (a world offset)`);
  }
  return ov;
}
/** A scatter part (internal units). */
export function normScatter(s, i) {
  const name = s.name;
  let models = s.models ?? (s.model ? { [s.model]: 1 } : null);
  if (Array.isArray(models)) models = Object.fromEntries(models.map((m) => [m, 1]));
  if (!models || typeof models !== 'object' || !Object.keys(models).length) throw new Error(`part ${i} (scatter${name ? ` ${name}` : ''}): needs model:"<name>" or models:{<name>: weight, ..}`);
  for (const [m, w] of Object.entries(models)) if (!(Number(w) > 0)) throw new Error(`part ${i} (scatter): weight of "${m}" must be > 0`);
  if (s.count === undefined && s.density === undefined) throw new Error(`part ${i} (scatter${name ? ` ${name}` : ''}): needs count:<n> or density:<per 100 m2>`);
  const sr = s.scale_range ?? [1, 1];
  if (!Array.isArray(sr) || sr.length !== 2 || !sr.every((v) => Number(v) > 0)) throw new Error(`part ${i} (scatter): scale_range must be [min, max] factors > 0`);
  return {
    name, models, on: s.on, within: s.within, count: s.count === undefined ? null : Math.max(0, Math.round(Number(s.count))), density: s.density === undefined ? null : Number(s.density),
    min_distance: s.min_distance === undefined ? null : Number(s.min_distance), avoid: [].concat(s.avoid ?? []), clearance: num(s.clearance, 0), slope_max: s.slope_max === undefined ? null : Number(s.slope_max),
    scale_range: sr.map(Number), turn: s.turn ?? 'random', seed: num(s.seed, 1), lift: num(s.lift, 0), walkable: !!s.walkable,
  };
}

// ---------- plan: names, copies and starting matrices (no geometry needed) ----------
/**
 * Walk the scene parts: every placement gets its name (given, or <model>_<n>), every group / scatter a
 * name (group_<n>, scatter_<n>), every repeat copy its frame. Used by the expansion and by edits by
 * name (no meshes are built). -> {items, names: Map name -> {src:[path], kind, copy?, base?, owner?,
 * removed?, scope}, scoped: Map "<scope>|<typed name>" -> full name, typed: names the user gave, spec}
 */
export function planScene(def, upm = unitsPerMetre(def)) {
  const grid = Number(def.grid ?? 32);
  const spec = normSceneSpec(def.scene, def._project_roles);
  const items = [], names = new Map(), counters = new Map(), scoped = new Map(), typed = new Set(), notes = [];
  const next = (key) => { const n = (counters.get(key) || 0) + 1; counters.set(key, n); return n; };
  /** soft = a group copy name (beds_2): kept only while no placement takes the name. */
  const claim = (name, rec, soft = false) => {
    const was = names.get(name);
    if (was && !was.soft) {
      if (soft) return false;
      throw new Error(`name "${name}" is used twice (parts ${JSON.stringify(was.src)} and ${JSON.stringify(rec.src)}): give one of them another name`);
    }
    names.set(name, soft ? { ...rec, soft: true } : rec);
    return true;
  };
  for (const x of [...spec.paths, ...spec.regions, ...spec.zones]) claim(x.name, { src: ['scene', x.name], kind: 'scene', scope: '' });
  const ovFor = (ovs, name) => { let o = null; for (const x of ovs) if (Object.prototype.hasOwnProperty.call(x.map, name)) o = { ...(o || {}), ...x.map[name] }; return o; };
  const noted = new Set();
  const place = (p, G, src, suffix, where, c) => {
    const name = p.name ? `${p.name}${suffix}` : `${p.model}_${next(p.model)}`;
    if (!NAME_RE.test(name)) throw new Error(`${where}: the placement name "${name}" is too long (64 chars)`);
    const rec = { src, kind: suffix ? 'copy' : 'place', G, scope: c.scope, ...(suffix ? { base: c.base, copy: lastCopy(suffix), owner: c.owner } : {}) };
    if (p.name && !c.repeatChild) { typed.add(p.name); scoped.set(`${c.scope}|${p.name}`, name); }
    const ov = c.ovs.length ? ovFor(c.ovs, name) : null;
    if (ov?.remove) { claim(name, { ...rec, removed: true }); return; }
    let q = p;
    if (ov) { q = { ...p }; for (const [f, v] of Object.entries(ov)) if (f !== 'move' && f !== 'remove') { if (v === null) delete q[f]; else q[f] = v; } }
    const pl = normPlace(q, where);
    let M = matMul(G, localMatrix(q, grid));
    if (ov?.move) { const mv = vec3(ov.move); M = matMul(mT(mv[0], mv[1], mv[2]), M); pl.y += mv[1]; }
    claim(name, rec);
    if (q.facing !== undefined && q.yaw !== undefined && !noted.has(p)) { noted.add(p); notes.push(`${p.name ?? name}: facing and yaw are both set; facing wins (it turns the object toward "${Array.isArray(q.facing) ? q.facing.join(',') : q.facing}", the yaw is replaced). Drop one of them`); }
    items.push({ kind: 'place', p: q, pl, M, G, name, src, copy: !!suffix, group: c.base, scopes: c.scopes, groups: c.groups, along: c.along ?? null, overridden: !!ov });
  };
  const visit = (list, G, src0, suffix, depth, c) => {
    list.forEach((p, j) => {
      if (!p || p.hidden) return;
      const src = [...src0, j], where = `part ${src.filter((x) => x !== 'parts').join('.')}`;
      if (p.type === 'group' || (p.type === 'model' && p.repeat !== undefined && p.repeat !== null)) {
        const isGroup = p.type === 'group';
        if (isGroup) checkKeys(p, GROUP_KEYS, `group ${p.name ?? where}`);
        else checkKeys(p, placeKeys(), `placement ${p.name ?? p.model} (${where})`);
        if (isGroup && !Array.isArray(p.parts)) throw new Error(`${where} (group): needs parts:[..] (placements, groups or scatters)`);
        const gname = p.name ?? (isGroup ? `group_${next('#group')}` : `${p.model}_row_${next(`#row:${p.model}`)}`);
        if (!NAME_RE.test(gname)) throw new Error(`${where}: name must be 1-64 letters, digits, _ - .`);
        const full = `${gname}${suffix}`;
        claim(full, { src, kind: isGroup ? 'group' : 'repeat', G, scope: c.scope });
        if (p.name) { typed.add(p.name); scoped.set(`${c.scope}|${p.name}`, full); }
        // a model with repeat = a group of one: the group frame is at's x / z, the copy keeps the rest
        const at = vec3(p.at);
        const Lg = localMatrix(isGroup ? p : { at: [at[0], 0, at[2]], cell: p.cell }, grid);
        const frames = repeatFrames(p.repeat, G, Lg, spec, `${where} (${gname})`, upm);
        const mirrored = p.mirror !== undefined && p.mirror !== null && p.mirror !== false ? [].concat(p.mirror).map((v) => String(v).toLowerCase()) : [];
        for (const ax of mirrored) if (!['x', 'z'].includes(ax)) throw new Error(`${where}: mirror on a group must be "x" or "z" (across the group's own origin)`);
        const all = [];
        for (const f of frames) {
          all.push(f);
          for (const ax of mirrored) all.push({ M: matMul(f.M, ax === 'x' ? mS(-1, 1, 1) : mS(1, 1, -1)), sfx: `${f.sfx}_m${ax}` });
        }
        const multi = all.length > 1 || !!p.repeat;
        const ovs = p.overrides !== undefined && p.overrides !== null ? [...c.ovs, { src, map: normOverrides(p.overrides, `${where} (${gname})`) }] : c.ovs;
        const nb = multi ? full : c.base, owner = multi ? src : c.owner, groups = [...c.groups, full];
        if (isGroup) {
          for (const f of all) {
            let fM = f.M;
            const sfx = suffix + f.sfx, cname = `${gname}${sfx}`;
            let cg = groups;
            if (multi && f.sfx) {
              const ov = ovs.length ? ovFor(ovs, cname) : null;
              if (ov) { const bad = Object.keys(ov).filter((k) => k !== 'move' && k !== 'remove'); if (bad.length) throw new Error(`${where}: overrides.${cname} is a whole group copy: it takes move / remove only (got ${bad.join(', ')}); override one placement of it by its own name`); }
              if (ov?.remove) { claim(cname, { src, kind: 'gcopy', G: fM, owner: src, base: full, copy: lastCopy(f.sfx), scope: c.scope, removed: true }, true); continue; }
              if (ov?.move) fM = matMul(mT(...vec3(ov.move)), fM);
              if (claim(cname, { src, kind: 'gcopy', G: fM, owner: src, base: full, copy: lastCopy(f.sfx), scope: c.scope }, true)) cg = [...groups, cname];
            }
            visit(p.parts, fM, [...src, 'parts'], sfx, depth + 1, { ...c, base: nb, owner, ovs, groups: cg, scopes: f.sfx ? [sfx, ...c.scopes] : c.scopes, scope: f.sfx ? sfx : c.scope, along: null, repeatChild: false });
          }
        } else {
          const child = { ...p, repeat: undefined, mirror: undefined, cell: undefined, overrides: undefined, at: [0, at[1], 0], name: p.name ?? gname };
          const along = p.repeat && p.repeat.along ? String(p.repeat.along.path) : null;
          for (const f of all) place(child, f.M, src, suffix + f.sfx, where, { ...c, base: nb, owner, ovs, groups, along, repeatChild: true });
        }
        return;
      }
      if (p.type === 'model') { checkKeys(p, placeKeys(), `placement ${p.name ?? p.model} (${where})`); place(p, G, src, suffix, where, { ...c, repeatChild: false }); return; }
      if (p.type === 'scatter') {
        checkKeys(p, SCATTER_KEYS, `scatter ${p.name ?? where}`);
        const sname = p.name ?? `scatter_${next('#scatter')}`;
        const full = `${sname}${suffix}`;
        claim(full, { src, kind: 'scatter', G, scope: c.scope });
        if (p.name) { typed.add(p.name); scoped.set(`${c.scope}|${p.name}`, full); }
        items.push({ kind: 'scatter', p, s: normScatter({ ...p, name: sname }, where), G, name: full, src, scopes: c.scopes, suffix, groups: c.groups });
        return;
      }
      if (depth === 0) { items.push({ kind: 'part', p, src }); return; }
      // a builder part inside a group: placed with the group frame (assemblies belong at the top level)
      items.push({ kind: 'part', p, src, G });
    });
  };
  visit(def.parts, IDENT, [], '', 0, { base: null, owner: null, ovs: [], groups: [], scopes: [''], scope: '', along: null, repeatChild: false });
  return { items, names, scoped, typed, spec, grid, notes };
}

/** Full names a typed name means from a place with these scopes (innermost first): the same group copy, then outward. */
export function scopedName(plan, n, scopes) {
  const s0 = String(n);
  for (const s of scopes || ['']) { const full = plan.scoped.get(`${s}|${s0}`); if (full !== undefined && plan.names.has(full)) return full; }
  return s0;
}
/** "names you gave: a, b, c; copies of a repeat are <name>_<k> .." for error messages. */
function namesHint(plan) {
  const t = [...plan.typed];
  const copy = [...plan.names.entries()].find(([, r]) => r.kind === 'copy' && !r.removed)?.[0];
  return `names you gave: ${t.slice(0, 16).join(', ') || 'none'}${t.length > 16 ? ', ..' : ''}; copies of a repeat are <name>_<k>, k from 1${copy ? ` (e.g. ${copy})` : ''}; inside a repeated group a sibling's plain name means the same copy's`;
}

/** The copy number of the innermost repeat in a name suffix ("_2_3" -> 3; mirrored copies "_2_mx" -> 2). */
const lastCopy = (sfx) => { const m = sfx.match(/_(\d+)(?:_m[xz])*$/); return m ? Number(m[1]) : null; };
/** Copy frames of a repeat (group frame G * Lg, then per copy): [{M, sfx}]. No repeat = one frame. */
function repeatFrames(rp0, G, Lg, spec, where, upm) {
  const base = matMul(G, Lg);
  if (rp0 === undefined || rp0 === null) return [{ M: base, sfx: '' }];
  const rp = normRepeat(rp0, where);
  const s = rp.spec, R = rng(rp.seed);
  const jit = (M) => {
    if (!rp.jitter && !rp.jitter_turn) return M;
    const dx = (R() * 2 - 1) * rp.jitter, dz = (R() * 2 - 1) * rp.jitter, dt = (R() * 2 - 1) * rp.jitter_turn;
    const p = posOf(M);
    return matMul(mT(dx, 0, dz), rotateAbout(M, p, dt));
  };
  const out = [];
  const push = (M, k) => { if (!rp.skip.has(k + 1)) out.push({ M: jit(M), sfx: `_${k + 1}` }); else jit(M); };
  if (rp.kind === 'row') {
    const n = Math.max(1, Math.min(500, Math.round(num(s.count, 2))));
    const st = typeof s.step === 'number' || typeof s.step === 'string' ? [Number(s.step), 0, 0] : vec3(s.step);
    for (let k = 0; k < n; k++) { const f = k - (n - 1) / 2; push(matMul(base, mT(st[0] * f, st[1] * f, st[2] * f)), k); }
  } else if (rp.kind === 'grid') {
    const c = Array.isArray(s.count) ? s.count : [s.count ?? 2, s.count ?? 2];
    const nx = Math.max(1, Math.min(100, Math.round(Number(c[0])))), nz = Math.max(1, Math.min(100, Math.round(Number(c[1] ?? c[0]))));
    const st = Array.isArray(s.step) ? s.step : [s.step, s.step];
    const sx = Number(st[0] ?? 0), sz = Number(st[st.length - 1] ?? 0);
    let k = 0;
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++, k++) push(matMul(base, mT(sx * (i - (nx - 1) / 2), 0, sz * (j - (nz - 1) / 2))), k);
  } else if (rp.kind === 'ring') {
    const n = Math.max(1, Math.min(500, Math.round(num(s.count, 6)))), r = num(s.r, 0), start = num(s.angle, 0), face = s.face ?? 'out';
    if (!['out', 'in', 'none'].includes(face)) throw new Error(`${where}: ring.face must be "out", "in" or "none"`);
    for (let k = 0; k < n; k++) {
      const a = start + (360 * k) / n, rad = (a * Math.PI) / 180;
      const turn = face === 'out' ? a : face === 'in' ? a + 180 : 0;
      push(matMul(base, matMul(mT(r * Math.sin(rad), 0, r * Math.cos(rad)), mRY(turn))), k);
    }
  } else {
    const path = spec.paths.find((x) => x.name === s.path);
    if (!path) throw new Error(`${where}: along.path "${s.path}" is not a scene path (paths: ${spec.paths.map((x) => x.name).join(', ') || 'none: add scene:{paths:[{name, points, width}]}'})`);
    const spacing = num(s.spacing, 0);
    if (!(spacing > 0)) throw new Error(`${where}: along.spacing must be > 0 (distance between copies)`);
    const side = s.side ?? 'center', face = s.face ?? 'path';
    if (!['center', 'left', 'right', 'both'].includes(side)) throw new Error(`${where}: along.side must be "center", "left", "right" or "both"`);
    if (!['path', 'along', 'none'].includes(face)) throw new Error(`${where}: along.face must be "path" (face the path), "along" (point down it) or "none"`);
    const offset = num(s.offset, side === 'center' ? 0 : path.width / 2 + 0.5 * upm);
    const sm = polylineSampler(path.pts);
    const start = num(s.start, spacing / 2);
    const lin = linear(base), gp = posOf(base); // the group's own at offsets the whole row (move works on it)
    const kept = [];
    let k = 0;
    for (let d = start; d <= sm.total + 1e-6; d += spacing) {
      const { p, dir } = sm.at(d);
      const sides = side === 'both' ? [-1, 1] : side === 'left' ? [-1] : side === 'right' ? [1] : [0];
      for (const sg of sides) {
        // left of the travel direction = (dz, -dx) rotated: normal n = (-dir.z, dir.x) for "right"
        let nx = -dir[1] * sg, nz = dir[0] * sg;
        let px = p[0] + nx * offset, pz = p[1] + nz * offset;
        if (sg && offset > 0) {
          // at a corner the offset point can fall back onto the path (inside of a bend): push it out to the
          // offset from the nearest point of the path; a copy pushed onto an earlier one on its side is dropped
          const nn = nearestOnPolyline(px, pz, path.pts);
          if (nn.d < offset * (1 - 1e-6)) {
            if (nn.d < 1e-9) continue;
            const f = offset / nn.d;
            px = nn.p[0] + (px - nn.p[0]) * f; pz = nn.p[1] + (pz - nn.p[1]) * f;
            nx = (px - nn.p[0]) / offset; nz = (pz - nn.p[1]) / offset;
            if (kept.some((o) => o.sg === sg && Math.hypot(o.x - px, o.z - pz) < spacing * 0.5)) continue;
          }
          kept.push({ sg, x: px, z: pz });
        }
        const q = [px + gp[0], gp[1], pz + gp[2]];
        const fwd = face === 'along' || sg === 0 ? Math.atan2(dir[0], dir[1]) : face === 'path' ? Math.atan2(-nx, -nz) : null;
        const Rm = fwd === null ? lin : matMul(mRY((fwd * 180) / Math.PI), lin);
        push(withPos(Rm, q), k++);
        if (k > 2000) throw new Error(`${where}: along makes more than 2000 copies (raise spacing)`);
      }
    }
  }
  return out;
}

// ---------- expansion with geometry ----------
/**
 * Expand a scene definition (model units) into plain parts: {def, scene}. ctx = the buildModel ctx;
 * buildSub(def, ctx) builds a placed model (nested, raw); nestScale(name) = its unit factor.
 * ctx.sceneCache (a Map, optional) keeps placed-model builds, world triangle sets and scatter results
 * between expansions of the same scene (fix verification rebuilds it many times).
 */
export function expandScene(def, ctx, buildSub, nestScale, upm) {
  const plan = planScene(def);
  const { spec } = plan;
  const stack = ctx.stack || [];
  const cache = ctx.sceneCache || null;
  const built = new Map(), models = new Map(), notes = [...plan.notes];
  const info = (name) => {
    if (models.has(name)) return models.get(name);
    if (name === def.name || stack.includes(name)) throw new Error(`model "${name}" includes itself (${[...stack, def.name, name].join(' > ')})`);
    const sub = ctx.getModel(name);
    const ck = cache ? `m|${name}|${nestScale(name)}|${JSON.stringify(sub)}` : null;
    if (ck && cache.has(ck)) { const c = cache.get(ck); built.set(name, c.sb); models.set(name, c.rec); if (c.rec.scene) sceneNote(name); return c.rec; }
    const sb = buildSub(sub, { ...ctx, stack: [...stack, def.name, name], instances: false, nested: true });
    built.set(name, sb);
    const nk = nestScale(name);
    const tris = meshTris(sb.mesh);
    if (nk !== 1) for (let i = 0; i < tris.length; i++) tris[i] *= nk;
    const groups = [...sb.mesh.groups.values()].filter((g) => g.idx.length);
    const sockets = new Map();
    for (const [n, s] of Object.entries(subSockets(sub) || {})) if (s && Array.isArray(s.at)) sockets.set(n, vec3(s.at).map((v) => v * nk));
    const rec = { name, tris, lb: trisBounds(tris), triangles: sb.mesh.triangles, groups: groups.length, facts: groups.map(groupFacts), tops: topFlags(sb.mesh), walk: walkQuads(sb.markers, nk), sockets, nk, scene: isScene(sub), class: sub.class ?? null, ...(sub.archetype?.tag ? { tag: sub.archetype.tag } : {}) };
    models.set(name, rec);
    if (ck) cache.set(ck, { sb, rec });
    if (rec.scene) sceneNote(name);
    return rec;
  };
  const sceneNote = (name) => { const t = `${name} is itself a scene: placed here as one merged mesh (its own placements are not instanced inside this scene, and its own issues are not checked here); to keep them instanced, place its models in this scene directly or export it on its own`; if (!notes.includes(t)) notes.push(t); };
  const objects = [], byName = new Map(), groupsOf = new Map(), misses = [];
  const ground = spec.ground;
  const tsOf = (o) => {
    if (o.ts) return o.ts;
    const k = cache ? `t|${o.model}|${o.M.join(',')}` : null;
    if (k && cache.has(k)) return (o.ts = cache.get(k));
    o.ts = worldTriSet(info(o.model).tris, o.M);
    if (k) cache.set(k, o.ts);
    return o.ts;
  };
  const boxOf = (o) => o.box || (o.box = boxUnder(info(o.model).lb, o.M));
  /** Ground footprint of a placed object: x / z extent of its corners within 0.4 m of its bottom (a tree's trunk, a bench's legs). */
  const footOf = (o) => {
    if (o.foot) return o.foot;
    const t = tsOf(o).t, y0 = boxOf(o).min[1] + 0.4 * upm;
    const min = [Infinity, boxOf(o).min[1], Infinity], max = [-Infinity, y0, -Infinity];
    for (let i = 0; i < t.length; i += 3) if (t[i + 1] <= y0) { min[0] = Math.min(min[0], t[i]); max[0] = Math.max(max[0], t[i]); min[2] = Math.min(min[2], t[i + 2]); max[2] = Math.max(max[2], t[i + 2]); }
    return (o.foot = min[0] === Infinity ? boxOf(o) : { min, max });
  };
  /** Objects a name refers to from a place (scopes): a placement, every placement of a group / repeat, or null. */
  const resolve = (n, scopes) => {
    const full = scopedName(plan, n, scopes);
    if (byName.has(full)) return [byName.get(full)];
    if (groupsOf.has(full)) return groupsOf.get(full);
    return null;
  };
  /** Why a name did not resolve: placed later, removed, or unknown (with the names the user gave). */
  const whyNot = (n, scopes) => {
    const full = scopedName(plan, n, scopes), rec = plan.names.get(full);
    if (rec?.removed) return `"${full}" was removed (overrides ${full}.remove)`;
    if (rec && rec.kind !== 'scene') return `"${full}" is placed later in the list: move it before this part (names resolve in list order)`;
    return `"${n}" is not a placement, group or region here (${namesHint(plan)})`;
  };
  /** Surfaces under a point: {y, up, of} from the targets (objects) or the y = 0 plane (targets null). */
  const surfaceAt = (targets, x, z) => {
    if (!targets) return { y: 0, up: 1, of: null };
    let best = null;
    for (const o of targets) {
      const b = boxOf(o);
      if (x < b.min[0] || x > b.max[0] || z < b.min[2] || z > b.max[2]) continue;
      const h = heightAt(tsOf(o), x, z);
      if (h && (!best || h.y > best.y)) best = { ...h, of: o.name };
    }
    return best;
  };
  /** Triangle set of a placed object without its roofs, crowns and tower tops (the object's own set when it has none). */
  const tsNoTops = (o) => {
    const m = info(o.model);
    if (!m.tops) return tsOf(o);
    if (o.tsn) return o.tsn;
    const k = cache ? `tn|${o.model}|${o.M.join(',')}` : null;
    if (k && cache.has(k)) return (o.tsn = cache.get(k));
    o.tsn = worldTriSet(withoutFlagged(m.tris, m.tops), o.M);
    if (k) cache.set(k, o.tsn);
    return o.tsn;
  };
  const walkOf = (o) => { const m = info(o.model); if (!m.walk.length) return null; return o.wq || (o.wq = worldQuads(m.walk, o.M)); };
  /**
   * Surface under a point for a scatter that did not name its support (ground, "below", a region): the walk-tagged
   * surface of a target that has walk areas, else the highest surface of a target without any, leaving out roofs,
   * crowns and tower tops. Same shape as surfaceAt; targets without walk areas or tops give exactly surfaceAt.
   */
  const surfaceAtPref = (targets, x, z) => {
    if (!targets) return { y: 0, up: 1, of: null };
    let walk = null, other = null;
    for (const o of targets) {
      const b = boxOf(o);
      if (x < b.min[0] || x > b.max[0] || z < b.min[2] || z > b.max[2]) continue;
      const wq = walkOf(o);
      if (wq) { const h = walkHeightAt(wq, x, z); if (h && (!walk || h.y > walk.y)) walk = { ...h, of: o.name }; continue; }
      const h = heightAt(tsNoTops(o), x, z);
      if (h && (!other || h.y > other.y)) other = { ...h, of: o.name };
    }
    return walk || other;
  };
  /** What the preferred lookup changed for these targets, as a note (null when it changed nothing). */
  const prefNote = (who, targets) => {
    if (!targets) return null;
    const walk = [...new Set(targets.filter((o) => walkOf(o)).map((o) => o.model))], tops = [...new Set(targets.filter((o) => !walkOf(o) && info(o.model).tops).map((o) => o.model))];
    if (!walk.length && !tops.length) return null;
    const left = tops.length ? `roofs, crowns and tower tops of ${tops.join(', ')} left out` : '';
    return `${who}: placed on ${walk.length ? `the walk-tagged surfaces of ${walk.join(', ')}${left ? ` (${left})` : ''}` : `the top surfaces (${left})`}; to place on any surface of an object name it in on:"<name>"`;
  };
  const regionOf = (n) => spec.regions.find((r) => r.name === n) || null;
  const groundTargets = () => (ground ? resolve(ground, ['']) : null);
  /** on:<ref> -> {targets (objects | null = y 0 plane), region?, anchor?} */
  const supportOf = (ref, who, scopes, upto = objects.length) => {
    if (ref === 'ground') return { targets: groundTargets(), label: ground ?? 'y=0', implicit: true };
    if (ref === 'below') return { targets: upto ? objects.slice(0, upto) : null, label: 'below', implicit: true };
    const list = [].concat(ref);
    const targets = [];
    let region = null;
    for (const r of list) {
      const s = String(r);
      const dot = s.lastIndexOf('.');
      if (!resolve(s, scopes) && dot > 0 && resolve(s.slice(0, dot), scopes)) {
        const os = resolve(s.slice(0, dot), scopes);
        return { anchor: anchorOf(os[0], s.slice(dot + 1), who), label: s, targets: os, named: os.map((o) => o.name) };
      }
      if (resolve(s, scopes)) { targets.push(...resolve(s, scopes)); continue; }
      if (regionOf(s)) { region = regionOf(s); continue; }
      throw new Error(`${who}: on ${whyNot(s, scopes)} (on also takes a region, "ground" or "below")`);
    }
    return { targets: targets.length ? targets : groundTargets(), region, label: list.join('+'), named: targets.map((o) => o.name), implicit: !targets.length };
  };
  const anchorOf = (o, a, who) => {
    const m = info(o.model);
    if (m.sockets.has(a)) return applyP(o.M, m.sockets.get(a));
    const b = m.lb, c = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
    const local = { top: [c[0], b.max[1], c[2]], bottom: [c[0], b.min[1], c[2]], center: c, front: [c[0], c[1], b.max[2]], back: [c[0], c[1], b.min[2]], left: [b.min[0], c[1], c[2]], right: [b.max[0], c[1], c[2]] }[a];
    if (!local) throw new Error(`${who}: "${o.name}" has no anchor "${a}" (sockets of ${o.model}: ${[...m.sockets.keys()].join(', ') || 'none'}; built in: top, bottom, center, front, back, left, right)`);
    return applyP(o.M, local);
  };
  const pointOf = (ref, who, scopes) => {
    if (Array.isArray(ref) && isPt2(ref)) { const [x, z] = xz(ref); return [x, 0, z]; }
    const os = resolve(String(ref), scopes);
    if (os) { const bs = os.map(boxOf); const min = [0, 1, 2].map((k) => Math.min(...bs.map((b) => b.min[k]))), max = [0, 1, 2].map((k) => Math.max(...bs.map((b) => b.max[k]))); return min.map((v, k) => (v + max[k]) / 2); }
    const pth = spec.paths.find((x) => x.name === ref);
    if (pth) return null; // handled by the caller (nearest point)
    throw new Error(`${who}: facing ${whyNot(ref, scopes)} (facing also takes a path or an [x,z] point)`);
  };
  const addObject = (o) => {
    objects.push(o); byName.set(o.name, o);
    for (const g of o.groups) { let l = groupsOf.get(g); if (!l) groupsOf.set(g, (l = [])); l.push(o); }
  };
  const plain = [], scatItems = [];
  for (const it of plan.items) {
    if (it.kind === 'part') { plain.push(it.G ? { ...it.p, _matrix: matMul(it.G, partMatrixOf(it.p, plan.grid)) } : it.p); continue; }
    // scatters run after every placement (an avoid may name any placement), in their own dependency order
    if (it.kind === 'scatter') { scatItems.push({ ...it, upto: objects.length }); continue; }
    const who = `${it.name} (${it.p.model})`;
    const pl = it.pl, m = info(pl.model);
    let M = it.M;
    const support = [], deps = new Set();
    if (pl.next_to !== undefined) {
      const ts = resolve(String(pl.next_to), it.scopes);
      if (!ts) throw new Error(`${who}: next_to ${whyNot(pl.next_to, it.scopes)}`);
      for (const o of ts) deps.add(o.name);
      const bs = ts.map(boxOf), T = { min: [0, 1, 2].map((k) => Math.min(...bs.map((b) => b.min[k]))), max: [0, 1, 2].map((k) => Math.max(...bs.map((b) => b.max[k]))) };
      const own = boxUnder(m.lb, linear(M));
      const ax = pl.side[1] === 'x' ? 0 : 2, ox = ax === 0 ? 2 : 0;
      const p = posOf(M);
      const off = vec3(it.p.at);
      p[ax] = pl.side[0] === '+' ? T.max[ax] + pl.gap - own.min[ax] : T.min[ax] - pl.gap - own.max[ax];
      p[ox] = (pl.align === 'min' ? T.min[ox] - own.min[ox] : pl.align === 'max' ? T.max[ox] - own.max[ox] : (T.min[ox] + T.max[ox]) / 2 - (own.min[ox] + own.max[ox]) / 2) + off[ox];
      p[1] = T.min[1] - own.min[1] + off[1];
      M = withPos(M, p);
    }
    if (pl.facing !== undefined) {
      const p = posOf(M);
      let t = pointOf(pl.facing, who, it.scopes);
      if (!t) { const pth = spec.paths.find((x) => x.name === pl.facing); const nn = nearestOnPolyline(p[0], p[2], pth.pts); t = [nn.p[0], 0, nn.p[1]]; }
      const want = (Math.atan2(t[0] - p[0], t[2] - p[2]) * 180) / Math.PI;
      if (Math.hypot(t[0] - p[0], t[2] - p[2]) > 1e-6) M = rotateAbout(M, p, want - yawOf(M));
    }
    const onRef = pl.on !== undefined && pl.on !== null && pl.on !== false ? pl.on : pl.float || (ground && it.name === ground) || ground === null || pl.on === false ? null : 'ground';
    let onNamed = [];
    if (onRef !== null) {
      const sup = supportOf(onRef, who, it.scopes);
      if (onRef !== 'ground' && onRef !== 'below') onNamed = sup.named || [];
      if (sup.anchor) {
        const lin = linear(M), off = applyP(lin, vec3(it.p.at).map((v, k) => (k === 1 ? v : 0)));
        M = withPos(M, [sup.anchor[0] + off[0], sup.anchor[1] + off[1], sup.anchor[2] + off[2]]);
        support.push(...sup.targets.map((o) => o.name));
      } else {
        const own = boxUnder(m.lb, M), c = [(own.min[0] + own.max[0]) / 2, (own.min[2] + own.max[2]) / 2];
        let h = surfaceAt(sup.targets, c[0], c[1]);
        if (!h) {
          const hx = (own.max[0] - own.min[0]) / 4, hz = (own.max[2] - own.min[2]) / 4;
          for (const [dx, dz] of [[-hx, -hz], [hx, -hz], [-hx, hz], [hx, hz]]) { const q = surfaceAt(sup.targets, c[0] + dx, c[1] + dz); if (q && (!h || q.y > h.y)) h = q; }
        }
        if (h) {
          M = withPos(M, [M[3], M[7] + (h.y + pl.y) - own.min[1], M[11]]);
          if (h.of) support.push(h.of);
        } else misses.push({ name: it.name, on: sup.label });
        if (sup.region && !pointInPoly(c[0], c[1], sup.region.poly)) misses.push({ name: it.name, on: sup.region.name, region: true });
      }
    }
    for (const n of onNamed) deps.add(n);
    addObject({ name: it.name, model: pl.model, M, kind: it.copy ? 'copy' : 'placed', src: it.src, G: it.G, groups: it.groups, scopes: it.scopes, support: [...new Set(support)], deps: [...deps], onNamed, float: pl.float, walkable: pl.walkable || (!!ground && it.name === ground), onSet: pl.on !== undefined && pl.on !== null && pl.on !== false, onRef: pl.on, ground: !!ground && it.name === ground, along: it.along, y: pl.y, overridden: it.overridden });
  }
  if (ground && !byName.has(ground) && !groupsOf.has(ground)) throw new Error(`scene.ground "${ground}" is not a placement name (name the ground model's placement, e.g. {type:"model", model:"platform", name:"${ground}"}, and put it first)`);

  // ---- scatters: after every placement, a scatter that avoids another scatter runs after it
  const sByName = new Map(scatItems.map((it) => [it.name, it]));
  const sRef = (it, n) => { const f = scopedName(plan, n, it.scopes); return sByName.has(f) ? f : null; };
  const done = new Map(), state = new Map();
  const runScatter = (it, chain) => {
    if (state.get(it.name) === 2) return;
    if (state.get(it.name) === 1) throw new Error(`scatter ${it.name}: avoid makes a loop (${[...chain, it.name].join(' > ')}): one of them must not avoid the other`);
    state.set(it.name, 1);
    for (const a of it.s.avoid) if (typeof a === 'string' || typeof a === 'number') { const f = sRef(it, a); if (f && f !== it.name) runScatter(sByName.get(f), [...chain, it.name]); }
    done.set(it.name, scatterOne(it));
    state.set(it.name, 2);
  };
  for (const it of scatItems) runScatter(it, []);
  const scatters = scatItems.map((it) => done.get(it.name));

  // ---- scatter: seeded dart throwing on the support surfaces, rules applied in order
  function scatterOne(it) {
    const s = it.s, who = `scatter ${it.name}`;
    // inside a group: the group frame places the within / avoid shapes, scales the spacing and the
    // instances, and turns them; each copy of a repeated group gets its own seed (from the copy suffix)
    const G = it.G || IDENT, ident = isIdent(G);
    const sG = ident ? 1 : Math.cbrt(Math.abs(det3(G))) || 1, gyaw = ident ? 0 : yawOf(G);
    const toW = (pt) => { if (ident) return pt; const q = applyP(G, [pt[0], 0, pt[1]]); return [q[0], q[2]]; };
    const seed0 = (spec.seed * 7919 + s.seed * 104729) >>> 0;
    const names = Object.keys(s.models), weights = names.map((n) => Number(s.models[n])), wsum = weights.reduce((a, b) => a + b, 0);
    for (const n of names) info(n);
    const sup = s.on !== undefined && s.on !== null ? supportOf(s.on, who, it.scopes, it.upto) : { targets: groundTargets(), label: ground ?? 'y=0', implicit: true };
    // an unnamed support (ground, below, a region) prefers walk-tagged surfaces and leaves roofs and crowns out
    const sAt = sup.implicit && sup.targets ? surfaceAtPref : surfaceAt;
    if (sAt === surfaceAtPref) { const t = prefNote(who, sup.targets); if (t && !notes.includes(t)) notes.push(t); }
    let within = null;
    if (s.within !== undefined) {
      if (typeof s.within === 'string') { const r = regionOf(s.within); if (!r) throw new Error(`${who}: within "${s.within}" is not a scene region (regions: ${spec.regions.map((x) => x.name).join(', ') || 'none'})`); within = r.poly; }
      else within = poly2(s.within, `${who}: within`).map(toW);
    }
    const region = sup.region ? sup.region.poly : null;
    let box;
    if (within || region) { const b = polyBounds(within || region); box = { x0: b.x0, z0: b.z0, x1: b.x1, z1: b.z1 }; }
    if (sup.targets) {
      const bs = sup.targets.map(boxOf), tb = { x0: Math.min(...bs.map((b) => b.min[0])), z0: Math.min(...bs.map((b) => b.min[2])), x1: Math.max(...bs.map((b) => b.max[0])), z1: Math.max(...bs.map((b) => b.max[2])) };
      box = box ? { x0: Math.max(box.x0, tb.x0), z0: Math.max(box.z0, tb.z0), x1: Math.min(box.x1, tb.x1), z1: Math.min(box.z1, tb.z1) } : tb;
    }
    if (!box) throw new Error(`${who}: needs on:"<placement|group|region>" or within:[[x,z],..] (or set scene.ground)`);
    // obstacles from avoid: paths, placements / groups, regions, other scatters, circles, polygons
    const obst = [], avoidNamed = [];
    for (const a of s.avoid) {
      if (a && typeof a === 'object' && Array.isArray(a.circle)) { const [x, z, r] = a.circle.map(Number); const c = toW([x, z]); obst.push({ kind: 'circle', x: c[0], z: c[1], r: r * sG }); continue; }
      if (a && typeof a === 'object' && a.polygon) { obst.push({ kind: 'poly', poly: poly2(a.polygon, `${who}: avoid polygon`).map(toW) }); continue; }
      const n = String(a);
      const pth = spec.paths.find((x) => x.name === n);
      if (pth) { obst.push({ kind: 'path', pts: pth.pts, r: pth.width / 2 }); continue; }
      if (regionOf(n)) { obst.push({ kind: 'poly', poly: regionOf(n).poly }); continue; }
      const sf = sRef(it, n);
      if (sf) { if (sf === it.name) throw new Error(`${who}: avoid names this scatter itself (spacing between its own instances is min_distance)`); const o = done.get(sf); obst.push({ kind: 'points', pts: o.inst, r: o.min_distance, key: o.key }); continue; }
      const os = resolve(n, it.scopes);
      if (os) { for (const o of os) { obst.push({ kind: 'box', b: footOf(o) }); avoidNamed.push(o.name); } continue; }
      throw new Error(`${who}: avoid ${whyNot(n, it.scopes)} (avoid also takes a path, region, scatter, {circle:[x,z,r]} or {polygon:[[x,z],..]})`);
    }
    // own footprint radius per model (scaled at placement)
    const rad = (n) => { const b = info(n).lb; return Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2]) / 2; };
    const own = Math.max(...names.map((n) => rad(n) * 2 * s.scale_range[1])) * sG;
    const minD = s.min_distance !== null ? s.min_distance * sG : Math.max(own, 0.05 * upm);
    const clearance = s.clearance * sG, lift = s.lift * sG;
    // the same inputs give the same instances: verification rebuilds reuse them
    const ck = cache ? `s|${JSON.stringify([s, it.name, it.suffix, spec.seed, G, box, within, region, sup.targets ? sup.targets.map((o) => [o.name, o.M]) : null, obst.map((o) => (o.kind === 'points' ? ['p', o.key] : o)), names.map((n) => info(n).lb), upm])}` : null;
    if (ck && cache.has(ck)) return { ...cache.get(ck), avoidNamed };
    const R = rng(it.suffix ? copySeed(seed0, it.suffix) : seed0);
    const W = box.x1 - box.x0, D = box.z1 - box.z0;
    const rejected = { outside: 0, slope: 0, avoid: 0, spacing: 0 };
    function inDomain(x, z) {
      if (within && !pointInPoly(x, z, within)) return false;
      if (region && !pointInPoly(x, z, region)) return false;
      if (sup.targets && !sAt(sup.targets, x, z)) return false;
      return true;
    }
    // the accepted area (256 seeded probes): density -> count, and the spacing a shortfall fix can afford
    const P = rng(s.seed * 31 + 7);
    let ok = 0;
    for (let k = 0; k < 256; k++) { const x = box.x0 + P() * W, z = box.z0 + P() * D; if (inDomain(x, z)) ok++; }
    const area = (W * D * ok) / 256;
    let count = s.count;
    if (count === null) count = Math.round((s.density * area) / (upm * upm) / 100);
    const asked = count;
    count = Math.min(count, SCATTER_CAP);
    const inst = [], cell = Math.max(minD, 1e-6), hash = new Map();
    const key = (x, z) => `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
    // point obstacles (another scatter) through their own hash
    const ptHash = obst.filter((o) => o.kind === 'points').map((o) => {
      const c = Math.max(o.r, minD, 1e-6), g = new Map();
      for (const q of o.pts) { const kk = `${Math.floor(q.x / c)},${Math.floor(q.z / c)}`; let l = g.get(kk); if (!l) g.set(kk, (l = [])); l.push(q); }
      return { o, c, g };
    });
    const tries = Math.min(400000, Math.max(200, count * 60));
    for (let t = 0; t < tries && inst.length < count; t++) {
      const x = box.x0 + R() * W, z = box.z0 + R() * D;
      const u = R(), scl = s.scale_range[0] + (s.scale_range[1] - s.scale_range[0]) * R(), yawR = R();
      let pick = 0, acc = weights[0] / wsum;
      while (pick < names.length - 1 && u > acc) { pick++; acc += weights[pick] / wsum; }
      const mname = names[pick], r = rad(mname) * scl * sG;
      if ((within && !pointInPoly(x, z, within)) || (region && !pointInPoly(x, z, region))) { rejected.outside++; continue; }
      const h = sAt(sup.targets, x, z);
      if (!h) { rejected.outside++; continue; }
      if (s.slope_max !== null && (Math.acos(Math.min(1, h.up)) * 180) / Math.PI > s.slope_max) { rejected.slope++; continue; }
      let blocked = false;
      const c = clearance + r;
      for (const ob of obst) {
        if (ob.kind === 'circle') blocked = Math.hypot(x - ob.x, z - ob.z) < ob.r + c;
        else if (ob.kind === 'poly') blocked = pointInPoly(x, z, ob.poly);
        else if (ob.kind === 'path') blocked = nearestOnPolyline(x, z, ob.pts).d < ob.r + c;
        else if (ob.kind === 'box') blocked = x > ob.b.min[0] - c && x < ob.b.max[0] + c && z > ob.b.min[2] - c && z < ob.b.max[2] + c;
        if (blocked) break;
      }
      if (!blocked) for (const ph of ptHash) {
        const lim = Math.max(ph.o.r, c), n = Math.ceil(lim / ph.c), ci = Math.floor(x / ph.c), cj = Math.floor(z / ph.c);
        for (let di = -n; di <= n && !blocked; di++) for (let dj = -n; dj <= n && !blocked; dj++) for (const q of ph.g.get(`${ci + di},${cj + dj}`) || []) if (Math.hypot(q.x - x, q.z - z) < lim) { blocked = true; break; }
        if (blocked) break;
      }
      if (blocked) { rejected.avoid++; continue; }
      let close = false;
      const ci = Math.floor(x / cell), cj = Math.floor(z / cell);
      for (let di = -1; di <= 1 && !close; di++) for (let dj = -1; dj <= 1 && !close; dj++) for (const q of hash.get(`${ci + di},${cj + dj}`) || []) if (Math.hypot(q.x - x, q.z - z) < minD) { close = true; break; }
      if (close) { rejected.spacing++; continue; }
      let yaw = 0;
      const tm = s.turn;
      if (tm === 'random') yaw = yawR * 360;
      else if (typeof tm === 'number' || (typeof tm === 'string' && /^-?[\d.]+$/.test(tm))) yaw = Number(tm) + gyaw;
      else if (Array.isArray(tm)) yaw = Number(tm[0]) + (Number(tm[1]) - Number(tm[0])) * yawR + gyaw;
      else if (tm === 'none') yaw = gyaw;
      else if (tm === 'face_path' || tm === 'along_path') {
        if (!spec.paths.length) throw new Error(`${who}: turn "${tm}" needs a scene path (scene:{paths:[..]})`);
        let nb = null;
        for (const pth of spec.paths) { const q = nearestOnPolyline(x, z, pth.pts); if (!nb || q.d < nb.d) nb = q; }
        yaw = tm === 'along_path' ? (Math.atan2(nb.dir[0], nb.dir[1]) * 180) / Math.PI : (Math.atan2(nb.p[0] - x, nb.p[1] - z) * 180) / Math.PI;
      } else if (typeof tm === 'string' && tm.startsWith('face:')) {
        const t = pointOf(tm.slice(5), who, it.scopes) || (() => { const pth = spec.paths.find((q) => q.name === tm.slice(5)); const q = nearestOnPolyline(x, z, pth.pts); return [q.p[0], 0, q.p[1]]; })();
        yaw = (Math.atan2(t[0] - x, t[2] - z) * 180) / Math.PI;
      } else throw new Error(`${who}: turn must be "random", "none", degrees, [min, max], "face_path", "along_path" or "face:<name>"`);
      const lb = info(mname).lb, sc = scl * sG;
      const M = matMul(mT(x, h.y - lb.min[1] * sc + lift, z), matMul(mRY(yaw), mS(sc, sc, sc)));
      const q = { x, z, r, model: mname, M, of: h.of };
      inst.push(q);
      const kk = key(x, z);
      if (!hash.has(kk)) hash.set(kk, []);
      hash.get(kk).push(q);
    }
    const out = { name: it.name, src: it.src, requested: count, asked, inst, rejected, min_distance: minD, min_distance_set: s.min_distance !== null, area, own, on: sup.label, targets: sup.targets ? sup.targets.map((o) => o.name) : [], walkable: s.walkable, key: ck ?? it.name, onNamed: sup.named || [], groups: it.groups };
    if (ck) cache.set(ck, out);
    return { ...out, avoidNamed };
  }

  // ---- plain parts: one per placed model (placements and scatter instances, in first-use order)
  const per = new Map();
  const put = (model, M, name, walkable) => {
    if (!per.has(model)) per.set(model, { mats: [], names: [], walk: [] });
    const r = per.get(model);
    r.mats.push(M); r.names.push(name); r.walk.push(!!walkable);
  };
  for (const o of objects) put(o.model, o.M, o.name, o.walkable);
  for (const s of scatters) s.inst.forEach((q, k) => put(q.model, q.M, `${s.name}#${k + 1}`, s.walkable));
  for (const [model, r] of per) plain.push({ type: 'model', model, _matrices: r.mats, _names: r.names, _walkable: r.walk });
  const next = { ...def, parts: plain };
  delete next.scene;
  // sockets of placed models: one marker per placement (socket_<placement>_<socket>), exported as empty nodes
  const markers = [];
  for (const o of objects) for (const [sn, p] of info(o.model).sockets) markers.push({ kind: 'socket', pos: applyP(o.M, p), data: { socket: `${o.name}_${sn}`, placement: o.name, model: o.model, model_socket: sn } });
  // subs: the placed models' own builds (name -> build), read by the place critique (src/scene/critique/)
  const scene = { spec, objects, byName, groupsOf, scatters, misses, models, ground, upm, tsOf, boxOf, footOf, names: plan.names, plan, surfaceAt, info, markers, notes, subs: built };
  return { def: next, scene, built };
}

/** Sockets of a placed model's definition (stored or expanded: the at values are in its own units). */
function subSockets(sub) { return sub && expandDef(sub).sockets; }
/** A builder part's own matrix inside a group (same order as the part placement: scale, rotate, turn, at). */
function partMatrixOf(p, grid) { return localMatrix({ at: p.at, cell: p.cell, rotate: p.rotate, turn: p.turn, scale: p.scale }, grid); }
