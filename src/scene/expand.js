// Scene documents (package E1): an art_model layout whose parts are placements of other models.
// A scene is a model definition with a `scene` block (ground, seed, paths, regions, zones) and/or
// parts of type "group" / "scatter" / model placements with relative fields (on, next_to, facing,
// yaw, repeat, float, walkable). expandScene turns it into plain {type:"model"} parts that carry
// their matrices (one part per placed model: N placements = one mesh + N transforms), and records
// every placed object for the scene report (src/scene/report.js).
//
// Units: the definition reaching here is in model units (smooth: internal 1/32 m, converted from
// metres by expandDef through the style.js tables; pixel: px). Metres only enter through upm (units
// per metre) for defaults and densities. Lengths are classified in style.js (LENGTHS model / group /
// scatter, DEF_LENGTHS scene).
import { matMul, mT, mS, mRX, mRY, mRZ, applyP, vec3 } from '../model/math.js';
import { unitsPerMetre } from '../model/style.js';
import { expandDef } from '../kitparts.js';
import { rng, pointInPoly, polyBounds, nearestOnPolyline, catmull, polylineSampler, meshTris, trisBounds, boxUnder, worldTriSet, heightAt } from './geom.js';

/** Placement fields that make a model part a scene placement (any of them, or a group / scatter part, or def.scene). */
export const SCENE_PLACE_KEYS = ['on', 'next_to', 'facing', 'yaw', 'repeat', 'float', 'walkable'];
const NAME_RE = /^[A-Za-z0-9_.-]{1,64}$/;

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

// ---------- the scene block: ground, seed, paths, regions, zones ----------
/** def.scene -> {ground, seed, paths:[{name, pts, width}], regions:[{name, poly}], zones:[{name, poly}]} (model units). */
export function normSceneSpec(sc) {
  const s = sc && typeof sc === 'object' && !Array.isArray(sc) ? sc : {};
  const paths = [].concat(s.paths ?? []).map((pth, i) => normPath(pth, i));
  const regions = [].concat(s.regions ?? []).map((rg, i) => normRegion(rg, i, 'region'));
  const zones = [].concat(s.zones ?? []).map((zn, i) => normRegion(zn, i, 'zone'));
  const seen = new Set();
  for (const x of [...paths, ...regions, ...zones]) { if (seen.has(x.name)) throw new Error(`scene: the name "${x.name}" is used twice (paths, regions and zones need their own names)`); seen.add(x.name); }
  return { ground: s.ground ?? null, seed: num(s.seed, 1), paths, regions, zones };
}
function normPath(pth, i) {
  if (!pth || typeof pth !== 'object' || Array.isArray(pth)) throw new Error(`scene.paths[${i}] must be {name, points:[[x,z],..], width, spline?}`);
  const name = String(pth.name ?? `path_${i + 1}`);
  if (!Array.isArray(pth.points) || pth.points.length < 2 || !pth.points.every(isPt2)) throw new Error(`scene.paths[${i}] (${name}): points must be [[x,z],[x,z],..] (2 or more)`);
  const raw = pth.points.map(xz);
  const pts = pth.spline ? catmull(raw, 8) : raw;
  const width = num(pth.width, 0);
  if (!(width >= 0)) throw new Error(`scene.paths[${i}] (${name}): width must be >= 0`);
  return { name, pts, width, walkable: pth.walkable !== false };
}
function normRegion(rg, i, kind) {
  if (!rg || typeof rg !== 'object' || Array.isArray(rg)) throw new Error(`scene.${kind}s[${i}] must be {name, polygon:[[x,z],..]}`);
  const name = String(rg.name ?? `${kind}_${i + 1}`);
  return { name, poly: poly2(rg.polygon, `scene.${kind}s[${i}] (${name}) polygon`) };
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
const posOf = (M) => [M[3], M[7], M[11]];
const withPos = (M, p) => { const o = M.slice(); o[3] = p[0]; o[7] = p[1]; o[11] = p[2]; return o; };
const linear = (M) => withPos(M, [0, 0, 0]);
/** World yaw (deg) of the local +Z axis of M. */
const yawOf = (M) => (Math.atan2(M[2], M[10]) * 180) / Math.PI;
const rotateAbout = (M, p, deg) => matMul(mT(p[0], p[1], p[2]), matMul(mRY(deg), matMul(mT(-p[0], -p[1], -p[2]), M)));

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
  const kinds = ['row', 'grid', 'ring', 'along'].filter((k) => rp[k] !== undefined);
  if (kinds.length !== 1) throw new Error(`${where}: repeat needs exactly one of row, grid, ring, along (got ${kinds.join(', ') || 'none'})`);
  return { kind: kinds[0], spec: rp[kinds[0]] || {}, jitter: num(rp.jitter, 0), jitter_turn: num(rp.jitter_turn, 0), skip: new Set([].concat(rp.skip ?? []).map(Number)), seed: num(rp.seed, 1) };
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
 * name (no meshes are built). -> {items, names: Map name -> {src:[path], kind, copy?, base?}, spec}
 */
export function planScene(def, upm = unitsPerMetre(def)) {
  const grid = Number(def.grid ?? 32);
  const spec = normSceneSpec(def.scene);
  const items = [], names = new Map(), counters = new Map();
  const next = (key) => { const n = (counters.get(key) || 0) + 1; counters.set(key, n); return n; };
  const claim = (name, rec) => {
    if (names.has(name)) {
      const was = names.get(name);
      throw new Error(`name "${name}" is used twice (parts ${JSON.stringify(was.src)} and ${JSON.stringify(rec.src)}): give one of them another name`);
    }
    names.set(name, rec);
  };
  for (const x of [...spec.paths, ...spec.regions, ...spec.zones]) claim(x.name, { src: ['scene', x.name], kind: 'scene' });
  const place = (p, G, src, suffix, group, where) => {
    const pl = normPlace(p, where);
    const name = pl.name ? `${pl.name}${suffix}` : `${p.model}_${next(p.model)}`;
    if (!NAME_RE.test(name)) throw new Error(`${where}: the placement name "${name}" is too long (64 chars)`);
    claim(name, { src, kind: suffix ? 'copy' : 'place', G, ...(suffix ? { base: group, copy: lastCopy(suffix) } : {}) });
    items.push({ kind: 'place', p, pl, M: matMul(G, localMatrix(p, grid)), G, name, src, copy: !!suffix, group });
  };
  const visit = (list, G, src0, suffix, depth, base) => {
    list.forEach((p, j) => {
      if (!p || p.hidden) return;
      const src = [...src0, j], where = `part ${src.filter((x) => x !== 'parts').join('.')}`;
      if (p.type === 'group' || (p.type === 'model' && p.repeat !== undefined && p.repeat !== null)) {
        const isGroup = p.type === 'group';
        if (isGroup && !Array.isArray(p.parts)) throw new Error(`${where} (group): needs parts:[..] (placements, groups or scatters)`);
        const gname = p.name ?? (isGroup ? `group_${next('#group')}` : `${p.model}_row_${next(`#row:${p.model}`)}`);
        if (!NAME_RE.test(gname)) throw new Error(`${where}: name must be 1-64 letters, digits, _ - .`);
        claim(`${gname}${suffix}`, { src, kind: isGroup ? 'group' : 'repeat', G });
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
        const nb = all.length > 1 || p.repeat ? `${gname}${suffix}` : base;
        if (isGroup) for (const f of all) visit(p.parts, f.M, [...src, 'parts'], suffix + f.sfx, depth + 1, nb);
        else {
          const child = { ...p, repeat: undefined, mirror: undefined, cell: undefined, at: [0, at[1], 0], name: p.name ?? gname };
          for (const f of all) place(child, f.M, src, suffix + f.sfx, nb, where);
        }
        return;
      }
      if (p.type === 'model') { place(p, G, src, suffix, base, where); return; }
      if (p.type === 'scatter') {
        const sname = p.name ?? `scatter_${next('#scatter')}`;
        claim(`${sname}${suffix}`, { src, kind: 'scatter' });
        items.push({ kind: 'scatter', p, s: normScatter({ ...p, name: sname }, where), G, name: `${sname}${suffix}`, src });
        return;
      }
      if (depth === 0) { items.push({ kind: 'part', p, src }); return; }
      // a builder part inside a group: placed with the group frame (assemblies belong at the top level)
      items.push({ kind: 'part', p, src, G });
    });
  };
  visit(def.parts, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], [], '', 0, null);
  return { items, names, spec, grid };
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
    let k = 0;
    for (let d = start; d <= sm.total + 1e-6; d += spacing) {
      const { p, dir } = sm.at(d);
      const sides = side === 'both' ? [-1, 1] : side === 'left' ? [-1] : side === 'right' ? [1] : [0];
      for (const sg of sides) {
        // left of the travel direction = (dz, -dx) rotated: normal n = (-dir.z, dir.x) for "right"
        const nx = -dir[1] * sg, nz = dir[0] * sg;
        const q = [p[0] + nx * offset + gp[0], gp[1], p[1] + nz * offset + gp[2]];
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
 */
export function expandScene(def, ctx, buildSub, nestScale, upm) {
  const plan = planScene(def);
  const { spec } = plan;
  const stack = ctx.stack || [];
  const built = new Map(), models = new Map();
  const info = (name) => {
    if (models.has(name)) return models.get(name);
    if (name === def.name || stack.includes(name)) throw new Error(`model "${name}" includes itself (${[...stack, def.name, name].join(' > ')})`);
    const sub = ctx.getModel(name);
    const sb = buildSub(sub, { ...ctx, stack: [...stack, def.name, name], instances: false, nested: true });
    built.set(name, sb);
    const nk = nestScale(name);
    const tris = meshTris(sb.mesh);
    if (nk !== 1) for (let i = 0; i < tris.length; i++) tris[i] *= nk;
    const groups = [...sb.mesh.groups.values()].filter((g) => g.idx.length);
    const sockets = new Map();
    for (const [n, s] of Object.entries(subSockets(sub) || {})) if (s && Array.isArray(s.at)) sockets.set(n, vec3(s.at).map((v) => v * nk));
    const rec = { name, tris, lb: trisBounds(tris), triangles: sb.mesh.triangles, groups: groups.length, texKeys: groups.map((g) => (g.overlay ? `ov:${g.tex.key}` : g.tex.key)), sockets, nk, scene: isScene(sub) };
    models.set(name, rec);
    return rec;
  };
  const objects = [], byName = new Map(), groupsOf = new Map(), scatters = [], misses = [];
  const ground = spec.ground;
  const tsOf = (o) => o.ts || (o.ts = worldTriSet(info(o.model).tris, o.M));
  const boxOf = (o) => o.box || (o.box = boxUnder(info(o.model).lb, o.M));
  /** Ground footprint of a placed object: x / z extent of its corners within 0.4 m of its bottom (a tree's trunk, a bench's legs). */
  const footOf = (o) => {
    if (o.foot) return o.foot;
    const t = tsOf(o).t, y0 = boxOf(o).min[1] + 0.4 * upm;
    const min = [Infinity, boxOf(o).min[1], Infinity], max = [-Infinity, y0, -Infinity];
    for (let i = 0; i < t.length; i += 3) if (t[i + 1] <= y0) { min[0] = Math.min(min[0], t[i]); max[0] = Math.max(max[0], t[i]); min[2] = Math.min(min[2], t[i + 2]); max[2] = Math.max(max[2], t[i + 2]); }
    return (o.foot = min[0] === Infinity ? boxOf(o) : { min, max });
  };
  /** Objects a name refers to: a placement, every placement of a group / repeat, or null. */
  const resolve = (n) => {
    if (byName.has(n)) return [byName.get(n)];
    if (groupsOf.has(n)) return groupsOf.get(n);
    return null;
  };
  const known = () => [...byName.keys()].slice(0, 12).join(', ') + (byName.size > 12 ? ', ..' : '');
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
  const regionOf = (n) => spec.regions.find((r) => r.name === n) || null;
  const groundTargets = () => (ground ? resolve(ground) : null);
  /** on:<ref> -> {targets (objects | null = y 0 plane), region?, anchor?} */
  const supportOf = (ref, who) => {
    if (ref === 'ground') return { targets: groundTargets(), label: ground ?? 'y=0' };
    if (ref === 'below') return { targets: objects.length ? objects.slice() : null, label: 'below' };
    const list = [].concat(ref);
    const targets = [];
    let region = null;
    for (const r of list) {
      const s = String(r);
      const dot = s.lastIndexOf('.');
      if (!resolve(s) && dot > 0 && resolve(s.slice(0, dot))) {
        const os = resolve(s.slice(0, dot));
        return { anchor: anchorOf(os[0], s.slice(dot + 1), who), label: s, targets: os };
      }
      if (resolve(s)) { targets.push(...resolve(s)); continue; }
      if (regionOf(s)) { region = regionOf(s); continue; }
      throw new Error(`${who}: on "${s}" is not an earlier placement, group, region, "ground" or "below" (placed so far: ${known() || 'none'}; regions: ${spec.regions.map((x) => x.name).join(', ') || 'none'})`);
    }
    return { targets: targets.length ? targets : groundTargets(), region, label: list.join('+') };
  };
  const anchorOf = (o, a, who) => {
    const m = info(o.model);
    if (m.sockets.has(a)) return applyP(o.M, m.sockets.get(a));
    const b = m.lb, c = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
    const local = { top: [c[0], b.max[1], c[2]], bottom: [c[0], b.min[1], c[2]], center: c, front: [c[0], c[1], b.max[2]], back: [c[0], c[1], b.min[2]], left: [b.min[0], c[1], c[2]], right: [b.max[0], c[1], c[2]] }[a];
    if (!local) throw new Error(`${who}: "${o.name}" has no anchor "${a}" (sockets of ${o.model}: ${[...m.sockets.keys()].join(', ') || 'none'}; built in: top, bottom, center, front, back, left, right)`);
    return applyP(o.M, local);
  };
  const pointOf = (ref, who) => {
    if (Array.isArray(ref) && isPt2(ref)) { const [x, z] = xz(ref); return [x, 0, z]; }
    const os = resolve(String(ref));
    if (os) { const bs = os.map(boxOf); const min = [0, 1, 2].map((k) => Math.min(...bs.map((b) => b.min[k]))), max = [0, 1, 2].map((k) => Math.max(...bs.map((b) => b.max[k]))); return min.map((v, k) => (v + max[k]) / 2); }
    const pth = spec.paths.find((x) => x.name === ref);
    if (pth) return null; // handled by the caller (nearest point)
    throw new Error(`${who}: facing "${ref}" is not an earlier placement, group, path or [x,z] point`);
  };
  const addObject = (o) => {
    objects.push(o); byName.set(o.name, o);
    for (const g of o.groups) { if (!groupsOf.has(g)) groupsOf.set(g, []); groupsOf.get(g).push(o); }
  };
  const groupChain = (src) => {
    // names of the groups enclosing a stored part (for on:"<group>" / next_to:"<group>")
    const out = [];
    for (const [n, r] of plan.names) if ((r.kind === 'group' || r.kind === 'repeat') && r.src.length <= src.length && r.src.every((v, k) => src[k] === v) && (r.kind === 'repeat' || r.src.length < src.length)) out.push(n);
    return out;
  };
  const plain = [];
  for (const it of plan.items) {
    if (it.kind === 'part') { plain.push(it.G ? { ...it.p, _matrix: matMul(it.G, partMatrixOf(it.p, plan.grid)) } : it.p); continue; }
    if (it.kind === 'scatter') { scatters.push(scatterOne(it)); continue; }
    const who = `${it.name} (${it.p.model})`;
    const pl = it.pl, m = info(pl.model);
    let M = it.M;
    const support = [];
    if (pl.next_to !== undefined) {
      const ts = resolve(String(pl.next_to));
      if (!ts) throw new Error(`${who}: next_to "${pl.next_to}" is not an earlier placement or group (placed so far: ${known() || 'none'})`);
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
      let t = pointOf(pl.facing, who);
      if (!t) { const pth = spec.paths.find((x) => x.name === pl.facing); const nn = nearestOnPolyline(p[0], p[2], pth.pts); t = [nn.p[0], 0, nn.p[1]]; }
      const want = (Math.atan2(t[0] - p[0], t[2] - p[2]) * 180) / Math.PI;
      if (Math.hypot(t[0] - p[0], t[2] - p[2]) > 1e-6) M = rotateAbout(M, p, want - yawOf(M));
    }
    const onRef = pl.on !== undefined && pl.on !== null && pl.on !== false ? pl.on : pl.float || (ground && it.name === ground) || ground === null || pl.on === false ? null : 'ground';
    if (onRef !== null) {
      const sup = supportOf(onRef, who);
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
    addObject({ name: it.name, model: pl.model, M, kind: it.copy ? 'copy' : 'placed', src: it.src, G: it.G, groups: groupChain(it.src), support: [...new Set(support)], float: pl.float, walkable: pl.walkable || (!!ground && it.name === ground), onSet: pl.on !== undefined && pl.on !== null && pl.on !== false, ground: !!ground && it.name === ground });
  }
  if (ground && !byName.has(ground) && !groupsOf.has(ground)) throw new Error(`scene.ground "${ground}" is not a placement name (name the ground model's placement, e.g. {type:"model", model:"platform", name:"${ground}"}, and put it first)`);

  // ---- scatter: seeded dart throwing on the support surfaces, rules applied in order
  function scatterOne(it) {
    const s = it.s, who = `scatter ${it.name}`;
    const R = rng((spec.seed * 7919 + s.seed * 104729) >>> 0);
    const names = Object.keys(s.models), weights = names.map((n) => Number(s.models[n])), wsum = weights.reduce((a, b) => a + b, 0);
    for (const n of names) info(n);
    const sup = s.on !== undefined && s.on !== null ? supportOf(s.on, who) : { targets: groundTargets(), label: ground ?? 'y=0' };
    const within = s.within === undefined ? null : typeof s.within === 'string' ? (regionOf(s.within) || (() => { throw new Error(`${who}: within "${s.within}" is not a scene region`); })()).poly : poly2(s.within, `${who}: within`);
    const region = sup.region ? sup.region.poly : null;
    let box;
    if (within || region) { const b = polyBounds(within || region); box = { x0: b.x0, z0: b.z0, x1: b.x1, z1: b.z1 }; }
    if (sup.targets) {
      const bs = sup.targets.map(boxOf), tb = { x0: Math.min(...bs.map((b) => b.min[0])), z0: Math.min(...bs.map((b) => b.min[2])), x1: Math.max(...bs.map((b) => b.max[0])), z1: Math.max(...bs.map((b) => b.max[2])) };
      box = box ? { x0: Math.max(box.x0, tb.x0), z0: Math.max(box.z0, tb.z0), x1: Math.min(box.x1, tb.x1), z1: Math.min(box.z1, tb.z1) } : tb;
    }
    if (!box) throw new Error(`${who}: needs on:"<placement|group|region>" or within:[[x,z],..] (or set scene.ground)`);
    const W = box.x1 - box.x0, D = box.z1 - box.z0;
    const rejected = { outside: 0, slope: 0, avoid: 0, spacing: 0 };
    // obstacles from avoid: paths, placements / groups, regions, earlier scatters, circles, polygons
    const obst = [];
    for (const a of s.avoid) {
      if (a && typeof a === 'object' && Array.isArray(a.circle)) { const [x, z, r] = a.circle.map(Number); obst.push({ kind: 'circle', x, z, r }); continue; }
      if (a && typeof a === 'object' && a.polygon) { obst.push({ kind: 'poly', poly: poly2(a.polygon, `${who}: avoid polygon`) }); continue; }
      const n = String(a);
      const pth = spec.paths.find((x) => x.name === n);
      if (pth) { obst.push({ kind: 'path', pts: pth.pts, r: pth.width / 2 }); continue; }
      if (regionOf(n)) { obst.push({ kind: 'poly', poly: regionOf(n).poly }); continue; }
      const sc = scatters.find((x) => x.name === n);
      if (sc) { obst.push({ kind: 'points', pts: sc.inst, r: sc.min_distance }); continue; }
      const os = resolve(n);
      if (os) { for (const o of os) obst.push({ kind: 'box', b: footOf(o) }); continue; }
      throw new Error(`${who}: avoid "${n}" is not a path, region, earlier placement, group or scatter (or {circle:[x,z,r]} / {polygon:[[x,z],..]})`);
    }
    // own footprint radius per model (scaled at placement)
    const rad = (n) => { const b = info(n).lb; return Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2]) / 2; };
    const minD = s.min_distance ?? Math.max(...names.map((n) => rad(n) * 2 * s.scale_range[1]), 0.05 * upm);
    // count from density: per 100 m2 of the accepted area (estimated by 256 seeded probes)
    // the accepted area (256 seeded probes): density -> count, and the spacing a shortfall fix can afford
    const P = rng(s.seed * 31 + 7);
    let ok = 0;
    for (let k = 0; k < 256; k++) { const x = box.x0 + P() * W, z = box.z0 + P() * D; if (inDomain(x, z)) ok++; }
    const area = (W * D * ok) / 256;
    let count = s.count;
    if (count === null) count = Math.round((s.density * area) / (upm * upm) / 100);
    count = Math.min(count, 20000);
    const inst = [], cell = Math.max(minD, 1e-6), hash = new Map();
    const key = (x, z) => `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
    function inDomain(x, z) {
      if (within && !pointInPoly(x, z, within)) return false;
      if (region && !pointInPoly(x, z, region)) return false;
      if (sup.targets && !surfaceAt(sup.targets, x, z)) return false;
      return true;
    }
    const tries = Math.min(400000, Math.max(200, count * 60));
    for (let t = 0; t < tries && inst.length < count; t++) {
      const x = box.x0 + R() * W, z = box.z0 + R() * D;
      const u = R(), scl = s.scale_range[0] + (s.scale_range[1] - s.scale_range[0]) * R(), yawR = R();
      let pick = 0, acc = weights[0] / wsum;
      while (pick < names.length - 1 && u > acc) { pick++; acc += weights[pick] / wsum; }
      const mname = names[pick], r = rad(mname) * scl;
      if ((within && !pointInPoly(x, z, within)) || (region && !pointInPoly(x, z, region))) { rejected.outside++; continue; }
      const h = surfaceAt(sup.targets, x, z);
      if (!h) { rejected.outside++; continue; }
      if (s.slope_max !== null && (Math.acos(Math.min(1, h.up)) * 180) / Math.PI > s.slope_max) { rejected.slope++; continue; }
      let blocked = false;
      for (const ob of obst) {
        const c = s.clearance + r;
        if (ob.kind === 'circle') blocked = Math.hypot(x - ob.x, z - ob.z) < ob.r + c;
        else if (ob.kind === 'poly') blocked = pointInPoly(x, z, ob.poly);
        else if (ob.kind === 'path') blocked = nearestOnPolyline(x, z, ob.pts).d < ob.r + c;
        else if (ob.kind === 'box') blocked = x > ob.b.min[0] - c && x < ob.b.max[0] + c && z > ob.b.min[2] - c && z < ob.b.max[2] + c;
        else if (ob.kind === 'points') blocked = ob.pts.some((q) => Math.hypot(q.x - x, q.z - z) < Math.max(ob.r, c));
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
      else if (typeof tm === 'number' || (typeof tm === 'string' && /^-?[\d.]+$/.test(tm))) yaw = Number(tm);
      else if (Array.isArray(tm)) yaw = Number(tm[0]) + (Number(tm[1]) - Number(tm[0])) * yawR;
      else if (tm === 'face_path' || tm === 'along_path') {
        if (!spec.paths.length) throw new Error(`${who}: turn "${tm}" needs a scene path (scene:{paths:[..]})`);
        let nb = null;
        for (const pth of spec.paths) { const q = nearestOnPolyline(x, z, pth.pts); if (!nb || q.d < nb.d) nb = q; }
        yaw = tm === 'along_path' ? (Math.atan2(nb.dir[0], nb.dir[1]) * 180) / Math.PI : (Math.atan2(nb.p[0] - x, nb.p[1] - z) * 180) / Math.PI;
      } else if (typeof tm === 'string' && tm.startsWith('face:')) {
        const t = pointOf(tm.slice(5), who) || (() => { const pth = spec.paths.find((q) => q.name === tm.slice(5)); const q = nearestOnPolyline(x, z, pth.pts); return [q.p[0], 0, q.p[1]]; })();
        yaw = (Math.atan2(t[0] - x, t[2] - z) * 180) / Math.PI;
      } else if (tm !== 'none') throw new Error(`${who}: turn must be "random", "none", degrees, [min, max], "face_path", "along_path" or "face:<name>"`);
      const lb = info(mname).lb;
      const M = matMul(mT(x, h.y - lb.min[1] * scl + s.lift, z), matMul(mRY(yaw), mS(scl, scl, scl)));
      const q = { x, z, r, model: mname, M, of: h.of };
      inst.push(q);
      const kk = key(x, z);
      if (!hash.has(kk)) hash.set(kk, []);
      hash.get(kk).push(q);
    }
    return { name: it.name, src: it.src, requested: count, inst, rejected, min_distance: minD, area, own: Math.max(...names.map((n) => rad(n) * 2 * s.scale_range[1])), on: sup.label, targets: sup.targets ? sup.targets.map((o) => o.name) : [], walkable: s.walkable };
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
  for (const o of objects) for (const [sn, p] of info(o.model).sockets) markers.push({ kind: 'socket', pos: applyP(o.M, p), data: { socket: `_`, placement: o.name, model: o.model } });
  const scene = { spec, objects, byName, groupsOf, scatters, misses, models, ground, upm, tsOf, boxOf, names: plan.names, surfaceAt, info, markers };
  return { def: next, scene, built };
}

/** Sockets of a placed model's definition (stored or expanded: the at values are in its own units). */
function subSockets(sub) { return sub && expandDef(sub).sockets; }
/** A builder part's own matrix inside a group (same order as the part placement: scale, rotate, turn, at). */
function partMatrixOf(p, grid) { return localMatrix({ at: p.at, cell: p.cell, rotate: p.rotate, turn: p.turn, scale: p.scale }, grid); }
