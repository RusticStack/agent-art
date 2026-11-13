// Scene edits by name (package E1): art_model update {set:{<name>:{..}}, remove:[<name>]} finds the
// placement, group or scatter wherever it sits (inside groups too), without resending the scene.
// set patch: fields replace (null deletes), move:[dx,dy,dz] adds a world offset (converted into the
// part's own frame), model:"<other>" swaps the placed model and keeps the transform.
// One copy of a repeat (shrub_2, lamp_7, beds_2) is edited on its own: the patch is stored as
// overrides:{<copy>:{..}} on the repeat that makes it; the base name edits every copy.
// Objects standing on a moved object (on:"<name>") move with it. Removing an object that others stand
// on, sit next to or face is refused with the commands that resolve it.
// Undo: the definition before each scene update is kept in models/<name>.history (update {name, undo:true}).
import fs from 'node:fs';
import path from 'node:path';
import { planScene, scopedName, OVERRIDE_KEYS, checkKeys } from './expand.js';

const HISTORY = 20;

/** Inverse of the 3x3 part of a 3x4 matrix applied to v (world offset -> local offset). */
function solveLocal(G, v) {
  const [a, b, c, , d, e, f, , g, h, i] = G;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (Math.abs(det) < 1e-12) return v;
  const inv = [(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det, (f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det, (d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det];
  return [inv[0] * v[0] + inv[1] * v[1] + inv[2] * v[2], inv[3] * v[0] + inv[4] * v[1] + inv[5] * v[2], inv[6] * v[0] + inv[7] * v[1] + inv[8] * v[2]];
}
const applyLin = (G, v) => [G[0] * v[0] + G[1] * v[1] + G[2] * v[2], G[4] * v[0] + G[5] * v[1] + G[6] * v[2], G[8] * v[0] + G[9] * v[1] + G[10] * v[2]];
const r6 = (v) => +(+v).toFixed(6);
const vec = (v) => { const a = Array.isArray(v) ? v.map(Number) : [0, 0, 0]; while (a.length < 3) a.push(0); return a; };
/** Copy of the part list with the part at src replaced by fn(part) (null removes it). */
function atPath(parts, src, fn) {
  const [j, ...rest] = src;
  const out = parts.slice();
  if (!rest.length) { const v = fn(out[j]); if (v === null) out.splice(j, 1); else out[j] = v; return out; }
  if (rest[0] !== 'parts') throw new Error('scene edit: bad part path');
  out[j] = { ...out[j], parts: atPath(out[j].parts, rest.slice(1), fn) };
  return out;
}
function partAt(parts, src) {
  let p = { parts };
  for (const x of src) p = x === 'parts' ? p : p.parts[x];
  return p;
}
function lookup(def, key, what) {
  const plan = planScene(def);
  const rec = plan.names.get(key);
  if (!rec) {
    const known = [...plan.typed];
    throw new Error(`${what}: no part or placement "${key}" (names you gave: ${known.slice(0, 20).join(', ')}${known.length > 20 ? ', ..' : ''}; copies of a repeat are <name>_<k>; art_model check {name:"${def.name}"} lists them)`);
  }
  if (rec.kind === 'scene') throw new Error(`${what}: "${key}" is a scene path / region / zone: change it with update {scene:{paths|regions|zones:[..]}}`);
  return { rec, plan };
}
/** Is key a name the scene knows (and not a top-level index or a plain part name)? */
export function sceneKnows(def, key) {
  try { return planScene(def).names.has(String(key)); } catch { return false; }
}

// ---------- who refers to whom (plan level, no geometry) ----------
/** Full names of the placements a reference means from a place (a group / repeat = all its members). */
function membersOf(plan, ref, scopes) {
  const s = String(ref), dot = s.lastIndexOf('.');
  let full = scopedName(plan, s, scopes);
  if (!plan.names.has(full) && dot > 0) full = scopedName(plan, s.slice(0, dot), scopes);
  const rec = plan.names.get(full);
  if (!rec || rec.kind === 'scene') return [];
  if (rec.kind === 'place' || rec.kind === 'copy') return [full];
  return plan.items.filter((it) => it.kind === 'place' && it.groups.includes(full)).map((it) => it.name);
}
/** References of a plan item: [{field, names}] (on / next_to / facing of placements, on / avoid of scatters). */
function refsOf(plan, it) {
  const out = [];
  const add = (field, v) => { if (v === undefined || v === null || v === false || v === 'ground' || v === 'below' || Array.isArray(v) && v.length && typeof v[0] === 'number') return; for (const r of [].concat(v)) { if (typeof r !== 'string') continue; const n = membersOf(plan, r, it.scopes); if (n.length) out.push({ field, ref: r, names: n }); } };
  if (it.kind === 'place') { add('on', it.pl.on); add('next_to', it.pl.next_to); add('facing', it.pl.facing); }
  if (it.kind === 'scatter') { add('on', it.s.on); for (const a of it.s.avoid) if (typeof a === 'string') add('avoid', a); }
  return out;
}

/** Write a patch onto one copy: overrides:{<copy>:{..}} of the repeat part at owner (move adds up). */
function overridePatch(parts, owner, name, patch) {
  return atPath(parts, owner, (p0) => {
    const ov = { ...(p0.overrides || {}) };
    const cur = { ...(ov[name] || {}) };
    for (const [f, v] of Object.entries(patch)) {
      if (f === 'move') { const a = vec(cur.move), b = vec(v); cur.move = a.map((x, q) => r6(x + b[q])); if (cur.move.every((x) => x === 0)) delete cur.move; }
      else if (v === null) delete cur[f];
      else cur[f] = v;
    }
    if (Object.keys(cur).length) ov[name] = cur; else delete ov[name];
    const p = { ...p0, overrides: ov };
    if (!Object.keys(ov).length) delete p.overrides;
    return p;
  });
}

/** set {<name>: patch} on a scene definition (stored units) -> new parts list + notes. */
export function sceneSet(def, parts, key, patch, notes) {
  const { rec, plan } = lookup({ ...def, parts }, key, 'set');
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) throw new Error(`set ${key}: the patch must be {field: value, ..} (remove:["${key}"] removes it)`);
  if (patch.move !== undefined && (!Array.isArray(patch.move) || patch.move.length !== 3 || patch.move.some((x) => !Number.isFinite(Number(x))))) throw new Error(`set ${key}: move must be [dx, dy, dz] (a world offset)`);
  let out;
  if (rec.kind === 'copy' || rec.kind === 'gcopy') {
    // one copy: an override on the repeat that makes it
    checkKeys(patch, rec.kind === 'gcopy' ? new Set(['move', 'remove']) : OVERRIDE_KEYS, `set ${key} (one copy of ${rec.base})`);
    out = overridePatch(parts, rec.owner, key, patch);
    notes.push(`${key}: this copy only (overrides on "${rec.base}"); set:{${rec.base}:{..}} changes every copy`);
  } else {
    out = atPath(parts, rec.src, (p0) => {
      const p = { ...p0 };
      for (const [f, v] of Object.entries(patch)) {
        if (f === 'move') {
          const d = rec.G ? solveLocal(rec.G, v.map(Number)) : v.map(Number);
          const at = vec(p.at);
          p.at = at.map((x, q) => r6(x + d[q]));
        } else if (v === null) delete p[f];
        else p[f] = v;
      }
      return p;
    });
  }
  // objects standing on what moved (on:"<name>") keep their place on it
  let delta = null;
  if (patch.move) delta = patch.move.map(Number);
  else if (patch.at && (rec.kind === 'place' || rec.kind === 'group' || rec.kind === 'repeat')) {
    const was = vec(partAt(parts, rec.src).at), now = vec(patch.at);
    delta = applyLin(rec.G || [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], now.map((v, q) => v - was[q]));
  }
  if (delta && delta.some((v) => Math.abs(v) > 1e-9)) out = follow(def, out, plan, key, rec, delta.map(r6), notes);
  return out;
}
/** Move the placements that stand on the moved names (transitively) by the same world offset. */
function follow(def, parts, plan, key, rec, delta, notes) {
  const moved = new Set(rec.kind === 'place' || rec.kind === 'copy' ? [key] : plan.items.filter((it) => it.kind === 'place' && it.groups.includes(key)).map((it) => it.name));
  const followers = [];
  for (let grew = true; grew;) {
    grew = false;
    for (const it of plan.items) {
      if (it.kind !== 'place' || moved.has(it.name)) continue;
      const r = refsOf(plan, it);
      if (!r.some((x) => x.field === 'on' && x.names.some((n) => moved.has(n)))) continue;
      if (r.some((x) => x.field === 'next_to' && x.names.some((n) => moved.has(n)))) continue; // next_to already sits relative to it
      moved.add(it.name); followers.push(it); grew = true;
    }
  }
  let out = parts;
  for (const it of followers) {
    const r = plan.names.get(it.name);
    if (r.kind === 'copy') out = overridePatch(out, r.owner, it.name, { move: delta });
    else out = atPath(out, r.src, (p0) => { const d = r.G ? solveLocal(r.G, delta) : delta; return { ...p0, at: vec(p0.at).map((x, q) => r6(x + d[q])) }; });
  }
  if (followers.length) notes.push(`${followers.map((f) => f.name).slice(0, 12).join(', ')}${followers.length > 12 ? ', ..' : ''} stand on ${key}: moved with it`);
  return out;
}

/** remove [<names>] on a scene definition -> new parts list (a copy is removed on its own). */
export function sceneRemoveAll(def, parts, keys, notes) {
  const d = { ...def, parts };
  const plan = planScene(d);
  // Z3 (X4): a name given twice is removed once. Two records of one part had equal paths that were not the same array,
  // so the part was spliced out twice and the second splice took its next sibling (or threw inside a group).
  keys = [...new Set(keys.map(String))];
  const recs = keys.map((k) => ({ key: k, ...lookup(d, k, 'remove') }));
  // everything that goes: the names, and every member of a removed group / repeat
  const gone = new Set();
  for (const { key, rec } of recs) {
    if (rec.kind === 'place' || rec.kind === 'copy') gone.add(key);
    else for (const it of plan.items) if (it.groups.includes(key) || it.name === key) gone.add(it.name);
    if (rec.kind === 'scatter') gone.add(key);
  }
  // who still refers to something that goes
  const deps = [];
  for (const it of plan.items) {
    if (it.kind === 'part' || gone.has(it.name)) continue;
    for (const r of refsOf(plan, it)) {
      const hit = r.names.filter((n) => gone.has(n));
      // a group reference keeps working while one of its members stays
      if (hit.length && (hit.length === r.names.length || r.names.length === 1)) deps.push({ name: it.name, field: r.field, ref: r.ref, kind: it.kind, avoid: it.kind === 'scatter' ? it.s.avoid : null });
    }
  }
  if (deps.length) {
    const reseat = {};
    for (const x of deps) {
      if (x.field === 'on') reseat[x.name] = { ...(reseat[x.name] || {}), on: x.kind === 'scatter' ? 'ground' : 'below' };
      else if (x.field === 'avoid') reseat[x.name] = { ...(reseat[x.name] || {}), avoid: x.avoid.filter((a) => a !== x.ref) };
      else reseat[x.name] = { ...(reseat[x.name] || {}), [x.field]: null };
    }
    const all = [...new Set([...keys, ...deps.map((x) => x.name)])];
    throw new Error(`remove: ${deps.map((x) => `${x.name} (${x.field} "${x.ref}")`).slice(0, 8).join(', ')}${deps.length > 8 ? ', ..' : ''} depend on what you remove. Remove them too: remove:${JSON.stringify(all)}; or re-seat them first: set:${JSON.stringify(reseat)}`);
  }
  let out = parts;
  // copies: an override remove on their repeat; whole parts: taken out (deepest / last first)
  const whole = [];
  for (const { key, rec } of recs) {
    if (rec.kind === 'copy' || rec.kind === 'gcopy') { out = overridePatch(out, rec.owner, key, { remove: true }); notes.push(`${key}: removed (this copy only; overrides on "${rec.base}")`); }
    else whole.push(rec.src);
  }
  // later siblings and deeper parts first (indices stay valid); a part inside a removed group goes with it
  const under = (a, b) => b.length < a.length && b.every((v, q) => a[q] === v);
  const same = (a, b) => a.length === b.length && a.every((v, q) => b[q] === v);
  const keep = whole.filter((s, i) => !whole.some((o, j) => (o !== s && under(s, o)) || (j < i && same(s, o))));
  keep.sort((a, b) => { for (let q = 0; q < Math.min(a.length, b.length); q++) if (a[q] !== b[q]) return typeof a[q] === 'number' && typeof b[q] === 'number' ? b[q] - a[q] : 0; return b.length - a.length; });
  for (const src of keep) out = atPath(out, src, () => null);
  return out;
}

// ---------- undo ----------
// not *.json: the model store loads every .json file in the folder as a model
export const historyFile = (dir, name) => path.join(dir, `${name}.history`);
/** Remember the definition before a scene update (bounded). */
export function pushHistory(dir, def) {
  const f = historyFile(dir, def.name);
  let list = [];
  try { list = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { list = []; }
  list.push(def);
  while (list.length > HISTORY) list.shift();
  fs.writeFileSync(f, JSON.stringify(list));
  return list.length;
}
/** Take the last remembered definition (null when there is none). */
export function popHistory(dir, name, steps = 1) {
  const f = historyFile(dir, name);
  let list = [];
  try { list = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; }
  const n = Math.max(1, Math.min(list.length, Math.round(Number(steps) || 1)));
  if (!list.length) return null;
  const def = list[list.length - n];
  list.length -= n;
  fs.writeFileSync(f, JSON.stringify(list));
  return { def, left: list.length };
}
/** Forget the history of a name (a new model under an old name must not undo into the old one). */
export function dropHistory(dir, name) { fs.rmSync(historyFile(dir, name), { force: true }); }
