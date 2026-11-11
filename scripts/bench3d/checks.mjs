// Mechanical checks of a brief, on the DELIVERED .glb:
//  - deliverables: an export record written by the tool for the model, the file validates with both
//    repo validators and is the model's current build (same nodes, triangles, bounds, textures)
//  - hard requirements: size, triangle floor, and named parts that must also exist as geometry: a
//    separate component of useful size, visible from outside (from inside for interior briefs), in a
//    plausible place. Names are matched as whole tokens or exactly (names.mjs), never as substrings.
// Every check reports the measured value so a failure says by how much.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { validateGLB as validateStructure } from '../../src/gltfcheck.js';
import { validateGLB as validateSkins } from '../../src/gltfvalidate.js';
import { matcher } from './names.mjs';
import { buildSoup, outsideViews, insideViews, visibility, longAxisOf, normPos, walkable } from './geom.mjs';
import { compareModels } from './glbread.mjs';
import { fwd, r3 } from './common.mjs';

/** Validate a .glb with both repo validators. -> {ok, errors, warnings, bytes} */
export function validateExport(buf) {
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
export function deliverableChecks({ brief, runDir, exportsBy, metricsByModel, delivered, current }) {
  const checks = [];
  const add = (c) => checks.push(c);
  for (const d of brief.deliverables.models) {
    const m = metricsByModel[d.name];
    const built = !!(m && m.builds && m.triangles > 0);
    add({ id: `model:${d.name}`, gate: true, ok: built, measured: m ? (m.builds ? { triangles: m.triangles, parts: m.parts } : m.error) : 'not measured', detail: `model "${d.name}" exists in the workspace and builds` });
  }
  for (const e of brief.deliverables.exports || []) {
    const rec = exportsBy[e.model];
    const rel = rec?.file_rel;
    const file = rel ? path.join(runDir, rel) : null;
    const exists = !!(file && fs.existsSync(file));
    add({ id: `export_exists:${e.model}`, gate: true, ok: exists, measured: exists ? rel : rec ? (rel ? `${rel} does not exist` : `the export wrote ${fwd(rec.file || '?')}, outside the run directory`) : 'the tool wrote no export of this model (no export call succeeded)', detail: `${e.model} was exported by the tool (the path its export call reported)` });
    if (!exists) {
      add({ id: `export_valid:${e.model}`, gate: true, ok: false, measured: 'no file', detail: 'the delivered file passes both glTF validators' });
      add({ id: `export_matches:${e.model}`, gate: true, ok: false, measured: 'no file', detail: 'the delivered file is the current build of the model' });
      continue;
    }
    const buf = fs.readFileSync(file);
    if (rec.sha1) {
      const same = crypto.createHash('sha1').update(buf).digest('hex') === rec.sha1;
      add({ id: `export_unmodified:${e.model}`, gate: true, ok: same, measured: same ? 'the file is what the export call wrote' : 'the file was changed or replaced after the tool wrote it', detail: 'the delivered file is byte for byte what the tool exported' });
    }
    const v = validateExport(buf);
    add({ id: `export_valid:${e.model}`, gate: true, ok: v.ok, measured: v.ok ? { bytes: v.bytes, warnings: v.warnings.length } : v.errors, detail: 'the delivered file passes both glTF validators' });
    const d = delivered[e.model], c = current[e.model];
    if (!d || !c) add({ id: `export_matches:${e.model}`, gate: true, ok: false, measured: !d ? 'the delivered file could not be read' : 'the model could not be exported for comparison', detail: 'the delivered file is the current build of the model' });
    else {
      const cmp = compareModels(d, c);
      add({ id: `export_matches:${e.model}`, gate: true, ok: cmp.ok, measured: cmp.ok ? 'same nodes, triangles, bounds and textures as the current model' : cmp.diffs, detail: 'the delivered file is the current build of the model (nodes, triangles, bounds, textures)' });
    }
  }
  return checks;
}

// ---------------------------------------------------------------------------------------------
// Geometry context of a delivered model

/** Everything the part checks need, computed once per model. */
export function geometryContext(model, brief) {
  const interior = !!brief.interior;
  const soup = buildSoup(model);
  const bounds = model.bounds;
  const longAxis = longAxisOf(bounds);
  const views = [...outsideViews(), ...(interior ? insideViews(bounds, longAxis) : [])];
  const { vis, best } = soup.nt ? visibility(soup, bounds, views) : { vis: new Float64Array(0), best: new Int32Array(0) };
  return { model, soup, bounds, longAxis, views, vis, best, interior, diag: Math.hypot(...bounds.size) };
}

const nodeByCanon = (model, name) => model.nodes.filter((n) => String(n.name).toLowerCase().replace(/[\s\-.]+/g, '_') === String(name).toLowerCase());
function centreOfNodes(ctx, name) {
  const comps = ctx.soup.comps.filter((c) => nodeByCanon(ctx.model, name).some((n) => n.index === c.node));
  if (!comps.length) return null;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const c of comps) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], c.bbox.min[k]); max[k] = Math.max(max[k], c.bbox.max[k]); }
  return min.map((v, i) => (v + max[i]) / 2);
}

/** Does a point satisfy a position spec {axis, min?, max?, either_end?}? -> reason string or null. */
function positionIssue(spec, point, ctx, label) {
  if (!spec) return null;
  const v = normPos(point, ctx.bounds, spec.axis);
  const at = r3(v);
  if (spec.either_end !== undefined && !(v <= spec.either_end || v >= 1 - spec.either_end)) return `${label} at ${at} of the ${spec.axis} axis, not within ${spec.either_end} of either end`;
  if (spec.min !== undefined && v < spec.min) return `${label} at ${at} of the ${spec.axis} axis, below ${spec.min}`;
  if (spec.max !== undefined && v > spec.max) return `${label} at ${at} of the ${spec.axis} axis, above ${spec.max}`;
  return null;
}

function componentIssue(req, c, ctx) {
  const min = req.min_visible ?? 0.002;
  const vis = ctx.vis[c.id];
  if (vis < min) return `${c.name} is ${vis < 1e-9 ? 'not visible' : `only ${(vis * 100).toFixed(2)}% of the view`} (needs ${(min * 100).toFixed(2)}%): buried or too small`;
  if (req.extent) {
    for (const [ax, frac] of Object.entries(req.extent)) {
      const k = { x: 0, y: 1, z: 2 }[ax];
      const f = (c.bbox.max[k] - c.bbox.min[k]) / (ctx.bounds.size[k] || 1e-9);
      if (f < frac) return `${c.name} spans ${r3(f)} of the asset along ${ax}, needs ${frac}`;
    }
  }
  const p = positionIssue(req.position, c.centre, ctx, c.name);
  if (p) return p;
  if (req.above || req.below) {
    const ref = centreOfNodes(ctx, req.above || req.below);
    if (!ref) return `${req.above || req.below} (the part it is placed against) does not exist`;
    if (req.above && c.centre[1] <= ref[1]) return `${c.name} is not above ${req.above}`;
    if (req.below && c.centre[1] >= ref[1]) return `${c.name} is not below ${req.below}`;
  }
  if (req.farther) {
    const from = centreOfNodes(ctx, req.farther.from), than = centreOfNodes(ctx, req.farther.than);
    if (!from || !than) return `${!from ? req.farther.from : req.farther.than} (the part it is placed against) does not exist`;
    const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    if (d(c.centre, from) <= d(than, from)) return `${c.name} is not farther from ${req.farther.from} than ${req.farther.than} is`;
  }
  return null;
}

function evalPart(req, ctx) {
  const match = matcher(req);
  const model = ctx.model;
  const roots = model.nodes.filter((n) => match(n.name) && !(n.socket !== null && n.mesh === undefined && n.name.startsWith('socket_')));
  const set = new Set();
  for (const n of roots) { if (req.subtree) for (const i of model.subtree(n.index)) set.add(i); else set.add(n.index); }
  const comps = ctx.soup.comps.filter((c) => set.has(c.node));
  const pass = [], reasons = [];
  for (const c of comps) { const why = componentIssue(req, c, ctx); if (why) reasons.push(why); else pass.push(c); }
  let ok = pass.length >= (req.min_count ?? 1);
  let endsNote;
  if (ok && req.ends) {
    const lo = pass.some((c) => normPos(c.centre, ctx.bounds, 'long') <= 0.3), hi = pass.some((c) => normPos(c.centre, ctx.bounds, 'long') >= 0.7);
    if (!(lo && hi)) { ok = false; endsNote = `needs one at each end of the long axis (found ${lo ? 'one end' : hi ? 'the other end' : 'none'})`; }
  }
  return {
    ok,
    measured: { matched_nodes: roots.slice(0, 8).map((n) => n.name), components: comps.length, passing: pass.length, best_visible: r3(Math.max(0, ...comps.map((c) => ctx.vis[c.id]))), ...(reasons.length ? { why_not: reasons.slice(0, 4) } : {}), ...(endsNote ? { ends: endsNote } : {}), ...(roots.length ? {} : { note: 'no node has this name' }) },
    expected: { names: req.names, tokens: req.tokens, min_count: req.min_count ?? 1, min_visible: req.min_visible ?? 0.002, subtree: !!req.subtree, position: req.position, extent: req.extent, above: req.above, below: req.below, farther: req.farther, ends: req.ends },
  };
}

function evalSocket(req, ctx) {
  const match = matcher(req);
  const model = ctx.model;
  const socks = model.nodes.filter((n) => (n.socket !== null || n.name.startsWith('socket_')) && match(n.name));
  const near = (p) => {
    let best = Infinity;
    const pos = ctx.soup.pos;
    for (let i = 0; i < pos.length; i += 3) { const d = Math.hypot(pos[i] - p[0], pos[i + 1] - p[1], pos[i + 2] - p[2]); if (d < best) best = d; }
    return best;
  };
  const pass = [], reasons = [];
  for (const s of socks) {
    const p = model.position(s);
    let why = positionIssue(req.position, p, ctx, s.name);
    const lim = (req.near ?? 0.12) * ctx.diag;
    if (!why && ctx.soup.nt) { const d = near(p); if (d > lim) why = `${s.name} is ${r3(d)} m from any geometry (limit ${r3(lim)} m): it floats in space`; }
    if (why) reasons.push(why);
    else if (!pass.some((q) => Math.hypot(q.p[0] - p[0], q.p[1] - p[1], q.p[2] - p[2]) < (req.distinct ?? 0.02) * ctx.diag)) pass.push({ s, p });
  }
  return {
    ok: pass.length >= (req.min_count ?? 1),
    measured: { matched: socks.slice(0, 8).map((n) => n.name), passing: pass.length, ...(reasons.length ? { why_not: reasons.slice(0, 4) } : {}), ...(socks.length ? {} : { note: 'no socket has this name' }) },
    expected: { names: req.names, tokens: req.tokens, min_count: req.min_count ?? 1, position: req.position, distinct: req.distinct ?? 0.02 },
  };
}

function evalModules(req, ctx) {
  const L = ctx.longAxis;
  const mods = req.names.map((name) => {
    const nodes = nodeByCanon(ctx.model, name);
    const set = new Set(nodes.flatMap((n) => ctx.model.subtree(n.index)));
    const comps = ctx.soup.comps.filter((c) => set.has(c.node) && ctx.vis[c.id] >= (req.min_visible ?? 0.0005));
    if (!comps.length) return { name, missing: true };
    const lo = Math.min(...comps.map((c) => c.bbox.min[L])), hi = Math.max(...comps.map((c) => c.bbox.max[L]));
    return { name, lo, hi, len: hi - lo };
  });
  const missing = mods.filter((m) => m.missing).map((m) => m.name);
  if (missing.length) return { ok: false, measured: { missing_or_not_visible: missing }, expected: { names: req.names } };
  const mean = mods.reduce((s, m) => s + m.len, 0) / mods.length;
  const spread = Math.max(...mods.map((m) => Math.abs(m.len - mean) / mean));
  const sorted = [...mods].sort((a, b) => a.lo - b.lo);
  let gap = 0;
  for (let i = 1; i < sorted.length; i++) gap = Math.max(gap, Math.abs(sorted[i].lo - sorted[i - 1].hi));
  const issues = [];
  if (mean < (req.min_len_m ?? 0)) issues.push(`mean segment length ${r3(mean)} m, needs ${req.min_len_m}`);
  if (spread > (req.equal ?? 0.25)) issues.push(`segment lengths differ by ${r3(spread)} of the mean (limit ${req.equal ?? 0.25})`);
  if (gap > (req.max_gap_m ?? 0.3)) issues.push(`segments are ${r3(gap)} m apart or overlapping (limit ${req.max_gap_m ?? 0.3} m)`);
  return { ok: !issues.length, measured: { lengths_m: mods.map((m) => r3(m.len)), spread: r3(spread), max_gap_m: r3(gap), ...(issues.length ? { why_not: issues } : {}) }, expected: { names: req.names, equal: req.equal ?? 0.25, min_len_m: req.min_len_m, max_gap_m: req.max_gap_m ?? 0.3 } };
}

function evalWalkable(req, ctx) {
  const skip = matcher({ names: req.open || [], tokens: req.open_tokens || [] });
  const soup = buildSoup(ctx.model, { skip: (n) => skip(n.name) });
  const r = walkable(soup, ctx.bounds, req.player || {});
  return { ok: r.ok, measured: r, expected: { floor_continuous_end_to_end: true, opened: req.open || [] } };
}

/** One hard requirement on a delivered model context. -> {id, type, critical, ok, measured, expected, why} */
export function evalRequirement(req, ctx, extra = {}) {
  const base = { id: req.id, type: req.type, critical: !!req.critical, why: req.why };
  if (!ctx) return { ...base, ok: false, measured: null, note: 'there is no delivered model to measure' };
  const within = (v, min, max) => typeof v === 'number' && (min === undefined || v >= min) && (max === undefined || v <= max);
  const range = (r) => ({ ...(r.min !== undefined ? { min: r.min } : {}), ...(r.max !== undefined ? { max: r.max } : {}) });
  const b = ctx.bounds;
  switch (req.type) {
    case 'size_longest_m': { const v = r3(Math.max(...b.size)); return { ...base, ok: within(v, req.min, req.max), measured: v, expected: range(req) }; }
    case 'size_axis_m': { const v = r3(req.axis === 'min' ? Math.min(...b.size) : req.axis === 'max' ? Math.max(...b.size) : b.size[{ x: 0, y: 1, z: 2 }[req.axis]]); return { ...base, ok: within(v, req.min, req.max), measured: v, expected: { axis: req.axis, ...range(req) } }; }
    case 'triangles': return { ...base, ok: within(ctx.model.triangles, req.min, req.max), measured: ctx.model.triangles, expected: range(req) };
    case 'components_min': {
      const min = req.min_visible ?? 0.0015;
      const n = ctx.soup.comps.filter((c) => ctx.vis[c.id] >= min).length;
      return { ...base, ok: n >= req.min, measured: { visible_components: n, components: ctx.soup.comps.length }, expected: { min: req.min, min_visible: min } };
    }
    case 'rig_nodes_min': { const n = ctx.model.nodes.filter((x) => x.mesh !== undefined).length; return { ...base, ok: n >= req.min, measured: n, expected: { min: req.min } }; }
    case 'clips_min': { const n = (ctx.model.json.animations || []).length; return { ...base, ok: n >= req.min, measured: n, expected: { min: req.min } }; }
    case 'part': return { ...base, ...evalPart(req, ctx) };
    case 'socket': return { ...base, ...evalSocket(req, ctx) };
    case 'modules': return { ...base, ...evalModules(req, ctx) };
    case 'walkable': return { ...base, ...evalWalkable(req, ctx) };
    default: return { ...base, ok: false, measured: null, note: `unknown requirement type ${req.type}`, extra };
  }
}
