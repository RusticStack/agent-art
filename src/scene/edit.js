// Scene edits by name (package E1): art_model update {set:{<name>:{..}}, remove:[<name>]} finds the
// placement, group or scatter wherever it sits (inside groups too), without resending the scene.
// set patch: fields replace (null deletes), move:[dx,dy,dz] adds a world offset to at (converted into
// the part's own frame), model:"<other>" swaps the placed model and keeps the transform. A repeat copy
// (bench_3) edits its group; remove of a copy skips that copy (repeat.skip). Undo: the definition
// before each scene update is kept in models/<name>.history (update {name, undo:true}).
import fs from 'node:fs';
import path from 'node:path';
import { planScene } from './expand.js';

const HISTORY = 20;

/** Inverse of the 3x3 part of a 3x4 matrix applied to v (world offset -> local offset). */
function solveLocal(G, v) {
  const [a, b, c, , d, e, f, , g, h, i] = G;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (Math.abs(det) < 1e-12) return v;
  const inv = [(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det, (f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det, (d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det];
  return [inv[0] * v[0] + inv[1] * v[1] + inv[2] * v[2], inv[3] * v[0] + inv[4] * v[1] + inv[5] * v[2], inv[6] * v[0] + inv[7] * v[1] + inv[8] * v[2]];
}
const r6 = (v) => +(+v).toFixed(6);
/** Copy of the part list with the part at src replaced by fn(part) (null removes it). */
function atPath(parts, src, fn) {
  const [j, ...rest] = src;
  const out = parts.slice();
  if (!rest.length) { const v = fn(out[j]); if (v === null) out.splice(j, 1); else out[j] = v; return out; }
  if (rest[0] !== 'parts') throw new Error('scene edit: bad part path');
  out[j] = { ...out[j], parts: atPath(out[j].parts, rest.slice(1), fn) };
  return out;
}
function lookup(def, key, what) {
  const plan = planScene(def);
  const rec = plan.names.get(key);
  if (!rec) {
    const known = [...plan.names.keys()].filter((n) => !/#/.test(n));
    throw new Error(`${what}: no part or placement "${key}" (names: ${known.slice(0, 20).join(', ')}${known.length > 20 ? ', ..' : ''}; art_model check {name:"${def.name}"} lists them)`);
  }
  if (rec.kind === 'scene') throw new Error(`${what}: "${key}" is a scene path / region / zone: change it with update {scene:{paths|regions|zones:[..]}}`);
  return { rec, plan };
}
/** Is key a name the scene knows (and not a top-level index or a plain part name)? */
export function sceneKnows(def, key) {
  try { return planScene(def).names.has(String(key)); } catch { return false; }
}

/** set {<name>: patch} on a scene definition (stored units) -> new parts list + notes. */
export function sceneSet(def, parts, key, patch, notes) {
  const { rec, plan } = lookup({ ...def, parts }, key, 'set');
  let target = rec;
  if (rec.kind === 'copy') {
    target = plan.names.get(rec.base);
    notes.push(`${key} is a copy made by the repeat of "${rec.base}": the edit applies to every copy (remove:["${key}"] drops just this one)`);
  }
  return atPath(parts, target.src, (p0) => {
    const p = { ...p0 };
    for (const [f, v] of Object.entries(patch || {})) {
      if (f === 'move') {
        if (!Array.isArray(v) || v.length !== 3 || v.some((x) => !Number.isFinite(Number(x)))) throw new Error(`set ${key}: move must be [dx, dy, dz] (a world offset)`);
        const d = target.G ? solveLocal(target.G, v.map(Number)) : v.map(Number);
        const at = Array.isArray(p.at) ? p.at.map(Number) : [0, 0, 0];
        while (at.length < 3) at.push(0);
        p.at = at.map((x, q) => r6(x + d[q]));
      } else if (v === null) delete p[f];
      else p[f] = v;
    }
    return p;
  });
}
/** remove [<name>] on a scene definition -> new parts list (a copy is skipped in its repeat). */
export function sceneRemove(def, parts, key, notes) {
  const { rec, plan } = lookup({ ...def, parts }, key, 'remove');
  if (rec.kind === 'copy' && rec.copy !== null && rec.copy !== undefined) {
    const g = plan.names.get(rec.base);
    notes.push(`${key}: copy ${rec.copy} of "${rec.base}" skipped (repeat.skip)`);
    return atPath(parts, g.src, (p) => ({ ...p, repeat: { ...p.repeat, skip: [...new Set([...[].concat(p.repeat?.skip ?? []), rec.copy])].sort((a, b) => a - b) } }));
  }
  return atPath(parts, rec.src, () => null);
}

// ---------- undo ----------
// not *.json: the model store loads every .json file in the folder as a model
const histFile = (dir, name) => path.join(dir, `${name}.history`);
/** Remember the definition before a scene update (bounded). */
export function pushHistory(dir, def) {
  const f = histFile(dir, def.name);
  let list = [];
  try { list = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { list = []; }
  list.push(def);
  while (list.length > HISTORY) list.shift();
  fs.writeFileSync(f, JSON.stringify(list));
  return list.length;
}
/** Take the last remembered definition (null when there is none). */
export function popHistory(dir, name, steps = 1) {
  const f = histFile(dir, name);
  let list = [];
  try { list = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; }
  const n = Math.max(1, Math.min(list.length, Math.round(Number(steps) || 1)));
  if (!list.length) return null;
  const def = list[list.length - n];
  list.length -= n;
  fs.writeFileSync(f, JSON.stringify(list));
  return { def, left: list.length };
}
