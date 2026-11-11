// Mechanical checks of a brief: deliverables (models exist, exports exist / validate / are current)
// and hard requirements (size, triangles, materials, named nodes and sockets, ...). Every check
// reports the measured value so a failure says by how much.
import fs from 'node:fs';
import path from 'node:path';
import { validateGLB as validateStructure } from '../../src/gltfcheck.js';
import { validateGLB as validateSkins } from '../../src/gltfvalidate.js';
import { fwd } from './common.mjs';

const rx = (p) => new RegExp(p, 'i');

/** Newest <name>.glb: the default exports folder first, then anywhere under the run (not the scorer's own folders). */
export function findExport(runDir, home, name) {
  const direct = path.join(home, 'exports', `${name}.glb`);
  if (fs.existsSync(direct)) return direct;
  const hits = [];
  const walk = (dir, depth) => {
    if (depth > 5) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (!['score', 'node_modules', '.git'].includes(e.name)) walk(p, depth + 1); } else if (e.name === `${name}.glb`) hits.push(p);
    }
  };
  try { walk(runDir, 0); } catch { /* unreadable folder: no export found */ }
  return hits.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs || (a < b ? -1 : 1))[0] || null;
}

/** Validate a .glb with both repo validators. -> {ok, errors, warnings, bytes} */
export function validateExport(file) {
  const buf = fs.readFileSync(file);
  const errors = [], warnings = [];
  for (const [label, fn] of [['structure', validateStructure], ['skins', validateSkins]]) {
    try {
      const r = fn(buf);
      for (const e of r.errors || []) errors.push(`${label}: ${e}`);
      for (const w of r.warnings || []) warnings.push(`${label}: ${w}`);
    } catch (e) { errors.push(`${label}: validator threw ${e.message}`); }
  }
  return { ok: errors.length === 0, errors: errors.slice(0, 8), warnings: warnings.slice(0, 5), bytes: buf.length };
}

/** Deliverable checks. gate:true checks decide the composite's gate. */
export function deliverableChecks({ brief, runDir, home, done, metricsByModel, modelUpdated }) {
  const checks = [];
  const add = (c) => checks.push(c);
  const finals = new Set(done?.models || []);
  add({ id: 'done_file', gate: false, ok: !!done, measured: done ? { models: done.models } : 'DONE.json missing or invalid', detail: 'the subject finishes by writing DONE.json listing its final models' });
  for (const d of brief.deliverables.models) {
    const m = metricsByModel[d.name];
    const built = !!(m && m.builds && m.triangles > 0);
    add({ id: `model:${d.name}`, gate: true, ok: built, measured: m ? (m.builds ? { triangles: m.triangles, parts: m.parts } : m.error) : 'not measured', detail: `model "${d.name}" exists and builds with triangles` });
    if (done) add({ id: `listed:${d.name}`, gate: false, ok: finals.has(d.name), measured: [...finals], detail: `"${d.name}" is named in DONE.json` });
  }
  for (const e of brief.deliverables.exports || []) {
    const file = findExport(runDir, home, e.model);
    add({ id: `export_exists:${e.model}`, gate: true, ok: !!file, measured: file ? fwd(path.relative(runDir, file)) : 'no .glb found', detail: `${e.model}.glb was exported` });
    if (!file) { add({ id: `export_valid:${e.model}`, gate: true, ok: false, measured: 'no file', detail: 'the export passes both glTF validators' }); add({ id: `export_current:${e.model}`, gate: true, ok: false, measured: 'no file', detail: 'the export is newer than the last model edit' }); continue; }
    const v = validateExport(file);
    add({ id: `export_valid:${e.model}`, gate: true, ok: v.ok, measured: v.ok ? { bytes: v.bytes, warnings: v.warnings.length } : v.errors, detail: 'the export passes both glTF validators' });
    const updated = modelUpdated[e.model];
    const mtime = fs.statSync(file).mtimeMs;
    const stale = updated ? updated - mtime : null;
    add({ id: `export_current:${e.model}`, gate: true, ok: stale === null ? false : stale <= 100, measured: stale === null ? 'model has no update time' : stale <= 100 ? 'current' : `model edited ${Math.round(stale / 1000)} s after the export`, detail: 'the export is newer than the last model edit' });
  }
  return checks;
}

const within = (v, min, max) => typeof v === 'number' && (min === undefined || v >= min) && (max === undefined || v <= max);
const range = (r) => ({ ...(r.min !== undefined ? { min: r.min } : {}), ...(r.max !== undefined ? { max: r.max } : {}) });

/** One hard requirement against a model's metrics -> {id, type, ok: true|false|null (not applicable), measured, expected, why} */
export function evalRequirement(req, m) {
  const base = { id: req.id, type: req.type, why: req.why };
  if (!m || !m.builds) return { ...base, ok: false, measured: null, expected: range(req), note: 'the model does not build' };
  switch (req.type) {
    case 'size_longest_m': return { ...base, ok: within(m.longest_m, req.min, req.max), measured: m.longest_m ?? null, expected: range(req) };
    case 'size_axis_m': {
      const i = { x: 0, y: 1, z: 2 }[req.axis];
      const v = m.bounds_m?.size?.[i];
      return { ...base, ok: within(v, req.min, req.max), measured: v ?? null, expected: { axis: req.axis, ...range(req) } };
    }
    case 'triangles': return { ...base, ok: within(m.triangles, req.min, req.max), measured: m.triangles, expected: range(req) };
    case 'materials_max': return { ...base, ok: typeof m.materials === 'number' && m.materials <= req.max, measured: m.materials ?? null, expected: { max: req.max } };
    case 'parts_min': return { ...base, ok: m.parts >= req.min, measured: m.parts, expected: { min: req.min } };
    case 'rig_nodes_min': return { ...base, ok: m.rig.nodes.length >= req.min, measured: m.rig.nodes.length, expected: { min: req.min } };
    case 'clips_min': return { ...base, ok: m.rig.clips.length >= req.min, measured: m.rig.clips.length, expected: { min: req.min } };
    case 'node': {
      const re = rx(req.pattern);
      const hits = m.rig.nodes.filter((n) => re.test(n.name) && n.subtree_triangles >= (req.min_triangles ?? 1));
      const need = req.min_count ?? 1;
      return { ...base, ok: hits.length >= need, measured: { count: hits.length, names: hits.slice(0, 8).map((n) => n.name), nodes_in_model: m.rig.nodes.length }, expected: { pattern: req.pattern, min_count: need, min_triangles: req.min_triangles ?? 1 } };
    }
    case 'socket': {
      const re = rx(req.pattern);
      const hits = m.rig.sockets.filter((s) => re.test(s));
      const need = req.min_count ?? 1;
      return { ...base, ok: hits.length >= need, measured: { count: hits.length, names: hits.slice(0, 8), sockets_in_model: m.rig.sockets.length }, expected: { pattern: req.pattern, min_count: need } };
    }
    case 'walk_check': {
      const w = m.walk;
      if (!w || w.error) return { ...base, ok: null, measured: w?.error ?? null, expected: { ok: true }, note: 'the walk analysis did not run; not scored' };
      if (!w.areas) return { ...base, ok: null, measured: { areas: 0 }, expected: { ok: true }, note: 'the engine found no walkable area to analyse (no walk markers); not scored' };
      return { ...base, ok: !!w.ok, measured: { problems: w.problems, areas: w.areas, reachable: w.reachable }, expected: { ok: true } };
    }
    default: return { ...base, ok: false, measured: null, note: `unknown requirement type ${req.type}` };
  }
}
