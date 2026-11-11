// Mechanical checks of a brief, on the DELIVERED .glb:
//  - deliverables: an export record written by the tool for the model, the file validates with both
//    repo validators and is the model's current build (same nodes, triangles, bounds, textures)
//  - hard requirements: size, triangle floor, and geometry. Names count only where the brief dictates
//    the exact name (exact, or a near miss at NEAR_FACTOR credit, names.mjs; never a substring).
//    Everything else is measured on separate components of the mesh: size, visibility (from outside,
//    from inside for interior briefs), place, standing out, attachment to the body, and painted areas
//    of workspace canvases. One component satisfies at most one requirement (ctx.claims).
// Every check reports the measured value so a failure says by how much, and every one has a `say` line
// that the subject prompt prints (no hidden rules).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { validateGLB as validateStructure } from '../../src/gltfcheck.js';
import { validateGLB as validateSkins } from '../../src/gltfvalidate.js';
import { matcher, resolveNames, canon as canonName } from './names.mjs';
import { buildSoup, outsideViews, insideViews, visibility, longAxisOf, normPos, walkable } from './geom.mjs';
import { compareModels } from './glbread.mjs';
import { floorGrid, floorStats, walkCells, overheadShare, objectsOf, kindsOf, spreadOf, floorBodyOf } from './scene.mjs';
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

/** Weight of the credit a requirement keeps when it is met through a near-miss name (score.mjs applies it). */
export const NEAR_FACTOR = 0.9;

/** Everything the part checks need, computed once per model. */
export function geometryContext(model, brief) {
  const interior = !!brief.interior;
  const soup = buildSoup(model);
  const bounds = model.bounds;
  const longAxis = longAxisOf(bounds);
  const views = [...outsideViews(), ...(interior ? insideViews(bounds, longAxis) : [])];
  const { vis, best } = soup.nt ? visibility(soup, bounds, views) : { vis: new Float64Array(0), best: new Int32Array(0) };
  // the main body: the component with the largest bounding volume (everything else has to hang on it)
  let body = null, bv = -1;
  for (const c of soup.comps) {
    const v = [0, 1, 2].reduce((a, k) => a * Math.max(1e-6, c.bbox.max[k] - c.bbox.min[k]), 1);
    if (v > bv) { bv = v; body = c; }
  }
  const ctx = { model, soup, bounds, longAxis, views, vis, best, interior, diag: Math.hypot(...bounds.size), body, claims: new Map(), nodeNames: model.nodes.map((n) => n.name) };
  // a place: everything has to hang on the floor, not on the biggest box (a far tower must not become the body)
  if (brief.scene || brief.body === 'floor') ctx.body = floorBodyOf(ctx) || ctx.body;
  return ctx;
}

const gapOf = (a, b) => Math.hypot(...[0, 1, 2].map((k) => Math.max(0, a.bbox.min[k] - b.bbox.max[k], b.bbox.min[k] - a.bbox.max[k])));
const dimsOf = (c) => [0, 1, 2].map((k) => c.bbox.max[k] - c.bbox.min[k]);

/** Components connected to the body through pieces whose boxes touch (gap within 2% of the asset): a part that floats is not attached. */
function attachedSet(ctx) {
  if (ctx._attached) return ctx._attached;
  const tol = (ctx.attach_tol ?? 0.02) * ctx.diag;
  const seen = new Set();
  const comps = ctx.soup.comps;
  if (ctx.body) {
    const queue = [ctx.body];
    seen.add(ctx.body.id);
    while (queue.length) {
      const a = queue.pop();
      for (const b of comps) if (!seen.has(b.id) && gapOf(a, b) <= tol) { seen.add(b.id); queue.push(b); }
    }
  }
  ctx._attached = seen;
  return seen;
}

/** Nodes (not sockets) that a dictated-name requirement can resolve to. */
const meshableNodes = (ctx) => ctx.model.nodes.filter((n) => !(n.socket !== null && n.mesh === undefined) && !String(n.name).startsWith('socket_'));

function compsOfNodes(ctx, nodeIdx, subtree) {
  const set = new Set();
  for (const i of nodeIdx) { if (subtree) for (const k of ctx.model.subtree(i)) set.add(k); else set.add(i); }
  return ctx.soup.comps.filter((c) => set.has(c.node));
}

function centreOfNamed(ctx, name) {
  const nodes = meshableNodes(ctx);
  const { hits } = resolveNames({ names: [name] }, nodes.map((n) => n.name));
  const comps = compsOfNodes(ctx, hits.map((h) => nodes[h.i].index), false);
  if (!comps.length) return null;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const c of comps) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], c.bbox.min[k]); max[k] = Math.max(max[k], c.bbox.max[k]); }
  return { centre: min.map((v, i) => (v + max[i]) / 2), min, max };
}

/** Does a point satisfy a position spec {axis, min?, max?, either_end?} (or a list of them)? -> reason string or null. */
function positionIssue(spec, point, ctx, label) {
  if (!spec) return null;
  if (Array.isArray(spec)) { for (const s of spec) { const w = positionIssue(s, point, ctx, label); if (w) return w; } return null; }
  const v = normPos(point, ctx.bounds, spec.axis);
  const at = r3(v);
  if (spec.either_end !== undefined && !(v <= spec.either_end || v >= 1 - spec.either_end)) return `${label} at ${at} of the ${spec.axis} axis, not within ${spec.either_end} of either end`;
  if (spec.min !== undefined && v < spec.min) return `${label} at ${at} of the ${spec.axis} axis, below ${spec.min}`;
  if (spec.max !== undefined && v > spec.max) return `${label} at ${at} of the ${spec.axis} axis, above ${spec.max}`;
  return null;
}

/** Why a component does not satisfy a requirement (visibility, size, place, attachment); null when it does. */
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
  if (req.size) {
    const s = Math.max(...dimsOf(c)) / ctx.diag;
    if (req.size.min !== undefined && s < req.size.min) return `${c.name} is ${r3(s)} of the asset's size, needs at least ${req.size.min}`;
    if (req.size.max !== undefined && s > req.size.max) return `${c.name} is ${r3(s)} of the asset's size, more than the ${req.size.max} of a piece of this kind`;
  }
  const p = positionIssue(req.position, c.centre, ctx, c.name);
  if (p) return p;
  if (req.protrude !== undefined && ctx.body && c !== ctx.body) {
    const out = Math.max(...[0, 1, 2].map((k) => Math.max(c.bbox.max[k] - ctx.body.bbox.max[k], ctx.body.bbox.min[k] - c.bbox.min[k]))) / ctx.diag;
    if (out < req.protrude) return `${c.name} stands out ${r3(Math.max(0, out))} of the asset's size from the body, needs ${req.protrude}`;
  }
  if (req.above || req.below) {
    const ref = centreOfNamed(ctx, req.above || req.below);
    if (!ref) return `${req.above || req.below} (the part it is placed against) does not exist`;
    if (req.above && c.centre[1] <= ref.centre[1]) return `${c.name} is not above ${req.above}`;
    if (req.below && c.centre[1] >= ref.centre[1]) return `${c.name} is not below ${req.below}`;
  }
  if (req.farther) {
    const from = centreOfNamed(ctx, req.farther.from), than = centreOfNamed(ctx, req.farther.than);
    if (!from || !than) return `${!from ? req.farther.from : req.farther.than} (the part it is placed against) does not exist`;
    const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    if (d(c.centre, from.centre) <= d(than.centre, from.centre)) return `${c.name} is not farther from ${req.farther.from} than ${req.farther.than} is`;
  }
  if (req.within) {
    const ref = centreOfNamed(ctx, req.within);
    if (!ref) return `${req.within} (the part it belongs to) does not exist`;
    const pad = (req.within_pad ?? 0.03) * ctx.diag;
    if (!c.centre.every((v, k) => v >= ref.min[k] - pad && v <= ref.max[k] + pad)) return `${c.name} is not on ${req.within}`;
  }
  if (req.attached !== false && ctx.body && c !== ctx.body && !attachedSet(ctx).has(c.id)) return `${c.name} floats: it does not touch the body, directly or through other pieces`;
  return null;
}

const claimedByOther = (ctx, req, c) => { const o = ctx.claims.get(c.id); return o !== undefined && o !== req.id ? o : null; };
function claim(ctx, req, comps) {
  for (const [id, who] of [...ctx.claims]) if (who === req.id) ctx.claims.delete(id); // re-evaluating a requirement starts again
  for (const c of comps) ctx.claims.set(c.id, req.id);
}
const expectedOf = (req) => ({ names: req.names, aliases: req.aliases, min_count: req.min_count ?? 1, min_visible: req.min_visible ?? 0.002, subtree: !!req.subtree, position: req.position, extent: req.extent, size: req.size, protrude: req.protrude, within: req.within, above: req.above, below: req.below, farther: req.farther, ends: req.ends, spread: req.spread });

/** Pick min_count of the passing components: both ends first when the requirement wants one at each end. */
function choose(pass, req, ctx) {
  const n = req.min_count ?? 1;
  const byVis = [...pass].sort((a, b) => ctx.vis[b.id] - ctx.vis[a.id] || a.id - b.id);
  const chosen = [];
  if (req.ends) {
    const lo = byVis.find((c) => normPos(c.centre, ctx.bounds, 'long') <= 0.3), hi = byVis.find((c) => normPos(c.centre, ctx.bounds, 'long') >= 0.7);
    for (const c of [lo, hi]) if (c && !chosen.includes(c)) chosen.push(c);
  }
  for (const c of byVis) if (chosen.length < n && !chosen.includes(c)) chosen.push(c);
  return chosen;
}

function finishPieces(req, ctx, pass, extra = {}) {
  let ok = pass.length >= (req.min_count ?? 1);
  const notes = {};
  if (ok && req.ends) {
    const lo = pass.some((c) => normPos(c.centre, ctx.bounds, 'long') <= 0.3), hi = pass.some((c) => normPos(c.centre, ctx.bounds, 'long') >= 0.7);
    if (!(lo && hi)) { ok = false; notes.ends = `needs one at each end of the long axis (found ${lo ? 'one end' : hi ? 'the other end' : 'none'})`; }
  }
  if (ok && req.spread !== undefined) {
    let far = 0;
    for (const a of pass) for (const b of pass) far = Math.max(far, Math.hypot(a.centre[0] - b.centre[0], a.centre[1] - b.centre[1], a.centre[2] - b.centre[2]));
    if (far < req.spread * ctx.diag) { ok = false; notes.spread = `the pieces are ${r3(far / ctx.diag)} of the asset's size apart, needs ${req.spread}`; }
  }
  if (ok) claim(ctx, req, extra.claim ?? choose(pass, req, ctx)); else claim(ctx, req, []);
  return { ok, notes };
}

/** A part the brief names (exact name, or a near miss at a small deduction), which must also be real geometry. */
function evalPart(req, ctx) {
  const nodes = meshableNodes(ctx);
  const { hits, missing } = resolveNames(req, nodes.map((n) => n.name));
  const how = new Map();
  const roots = [];
  for (const h of hits) { const n = nodes[h.i]; if (!how.has(n.index)) { how.set(n.index, h.how); roots.push(n); } }
  const comps = [];
  const compHow = new Map();
  for (const n of roots) for (const c of compsOfNodes(ctx, [n.index], req.subtree)) if (!compHow.has(c.id)) { comps.push(c); compHow.set(c.id, how.get(n.index)); }
  const pass = [], reasons = [];
  for (const c of comps) {
    const other = claimedByOther(ctx, req, c);
    const why = other ? `${c.name} already counts for "${other}" (a piece counts for one thing only)` : componentIssue(req, c, ctx);
    if (why) reasons.push(why); else pass.push(c);
  }
  const { ok, notes } = finishPieces(req, ctx, pass, req.subtree ? { claim: pass.slice(0, 64) } : {});
  const used = new Set(pass.map((c) => compHow.get(c.id)));
  const near = ok && used.has('near');
  return {
    ok, near,
    measured: {
      matched_nodes: hits.slice(0, 8).map((h) => h.name), components: comps.length, passing: pass.length, best_visible: r3(Math.max(0, ...comps.map((c) => ctx.vis[c.id]))),
      ...(near ? { near_names: hits.filter((h) => h.how === 'near').slice(0, 6).map((h) => `${h.name} for ${h.want}`) } : {}),
      ...(missing.length && !hits.length ? { note: `no node is named ${missing.slice(0, 3).join(', ')} (or close to it)` } : missing.length ? { missing: missing.slice(0, 6) } : {}),
      ...(reasons.length ? { why_not: reasons.slice(0, 4) } : {}), ...notes,
    },
    expected: expectedOf(req),
  };
}

/** Pieces found by geometry alone (no name): handles, latches, keys, engines ... separate, visible, sized, placed and attached. */
function evalBlobs(req, ctx) {
  const pass = [], rejected = [];
  let considered = 0;
  const min = req.min_visible ?? 0.002;
  for (const c of ctx.soup.comps) {
    if (c === ctx.body && !req.allow_body) continue;
    if (claimedByOther(ctx, req, c)) continue;
    if (ctx.vis[c.id] < min * 0.25) continue; // buried: not even close to a candidate
    considered++;
    const why = componentIssue(req, c, ctx);
    if (why) rejected.push({ c, why }); else pass.push(c);
  }
  const { ok, notes } = finishPieces(req, ctx, pass);
  rejected.sort((a, b) => ctx.vis[b.c.id] - ctx.vis[a.c.id] || a.c.id - b.c.id);
  return {
    ok,
    measured: { candidates: considered, passing: pass.length, pieces: choose(pass, req, ctx).slice(0, 8).map((c) => c.name), best_visible: r3(Math.max(0, ...pass.map((c) => ctx.vis[c.id]))), ...(rejected.length && !ok ? { why_not: rejected.slice(0, 4).map((r) => r.why) } : {}), ...notes },
    expected: expectedOf(req),
  };
}

/** Markings: thin flat pieces on the outside, or painted regions of a clearly different colour. */
function evalMarkings(req, ctx) {
  const min = req.min_visible ?? 0.0015;
  const modelled = [], rejected = [];
  for (const c of ctx.soup.comps) {
    if (c === ctx.body || claimedByOther(ctx, req, c)) continue;
    if (ctx.vis[c.id] < min) continue;
    const d = dimsOf(c).sort((a, b) => a - b);
    const thin = d[0] / ctx.diag, wide = d[2] / ctx.diag;
    if (thin > (req.thin_max ?? 0.02)) { rejected.push(`${c.name} is ${r3(thin)} of the asset thick, not a flat marking`); continue; }
    if (wide < (req.min_size ?? 0.04)) { rejected.push(`${c.name} is only ${r3(wide)} of the asset wide`); continue; }
    if (req.max_height_m !== undefined && c.bbox.max[1] - c.bbox.min[1] > req.max_height_m) { rejected.push(`${c.name} is ${r3(c.bbox.max[1] - c.bbox.min[1])} m tall, a marking lies flat (at most ${req.max_height_m} m)`); continue; }
    if (req.on_floor_m !== undefined && (c.bbox.min[1] - floorGrid(ctx).y > req.on_floor_m || c.bbox.max[1] - floorGrid(ctx).y < -0.05)) { rejected.push(`${c.name} does not lie on the floor (bottom ${r3(c.bbox.min[1] - floorGrid(ctx).y)} m from it, limit ${req.on_floor_m} m)`); continue; }
    if (req.attached !== false && !attachedSet(ctx).has(c.id)) { rejected.push(`${c.name} floats: it does not touch the body`); continue; }
    modelled.push(c);
  }
  // painted: canvases the parts use as their texture, with regions of a clearly different colour (ctx.painted, from the workspace)
  const painted = [];
  for (const p of ctx.painted || []) {
    const shown = ctx.soup.comps.some((c) => p.parts.some((n) => canonName(n) === canonName(c.name)) && ctx.vis[c.id] >= min);
    if (shown) painted.push({ name: p.canvas, regions: p.regions });
  }
  const paintedCount = painted.reduce((s, p) => s + p.regions, 0);
  const total = modelled.length + paintedCount;
  const ok = total >= (req.min_count ?? 1);
  claim(ctx, req, ok ? modelled : []);
  return {
    ok,
    measured: { modelled: modelled.length, painted_regions: paintedCount, pieces: modelled.slice(0, 6).map((c) => c.name), painted_on: painted.slice(0, 4).map((p) => `${p.name} (${p.regions})`), ...(rejected.length && !ok ? { why_not: rejected.slice(0, 3) } : {}) },
    expected: { min_count: req.min_count ?? 1, thin_max: req.thin_max ?? 0.02, min_size: req.min_size ?? 0.04, min_visible: min, max_height_m: req.max_height_m, on_floor_m: req.on_floor_m },
  };
}

/** A see-through piece (a canopy): a visible piece whose material is blended or has alpha below 0.95. */
function evalTransparent(req, ctx) {
  const see = (m) => m && (m.alphaMode === 'BLEND' || (m.pbrMetallicRoughness?.baseColorFactor?.[3] ?? 1) < 0.95 || !!m.extensions?.KHR_materials_transmission);
  const pass = [], reasons = [];
  let any = 0;
  for (const c of ctx.soup.comps) {
    if (!ctx.model.materialsOf(c.node).some(see)) continue;
    any++;
    const other = claimedByOther(ctx, req, c);
    const why = other ? `${c.name} already counts for "${other}"` : componentIssue(req, c, ctx);
    if (why) reasons.push(why); else pass.push(c);
  }
  const { ok, notes } = finishPieces(req, ctx, pass);
  return { ok, measured: { transparent_pieces: any, passing: pass.length, pieces: pass.slice(0, 4).map((c) => c.name), ...(reasons.length && !ok ? { why_not: reasons.slice(0, 4) } : {}), ...(any ? {} : { note: 'no piece has a see-through material' }), ...notes }, expected: expectedOf(req) };
}

function evalSocket(req, ctx) {
  const model = ctx.model;
  const socketNodes = model.nodes.filter((n) => n.socket !== null || String(n.name).startsWith('socket_'));
  const { hits, missing } = resolveNames(req, socketNodes.map((n) => n.name));
  const near = (p) => {
    let best = Infinity;
    const pos = ctx.soup.pos;
    for (let i = 0; i < pos.length; i += 3) { const d = Math.hypot(pos[i] - p[0], pos[i + 1] - p[1], pos[i + 2] - p[2]); if (d < best) best = d; }
    return best;
  };
  const pass = [], reasons = [];
  for (const h of hits) {
    const s = socketNodes[h.i];
    const p = model.position(s);
    let why = positionIssue(req.position, p, ctx, s.name);
    const lim = (req.near ?? 0.12) * ctx.diag;
    if (!why && ctx.soup.nt) { const d = near(p); if (d > lim) why = `${s.name} is ${r3(d)} m from any geometry (limit ${r3(lim)} m): it floats in space`; }
    if (why) reasons.push(why);
    else if (!pass.some((q) => Math.hypot(q.p[0] - p[0], q.p[1] - p[1], q.p[2] - p[2]) < (req.distinct ?? 0.02) * ctx.diag)) pass.push({ s, p, how: h.how });
  }
  const ok = pass.length >= (req.min_count ?? 1);
  const nearUsed = ok && pass.some((q) => q.how === 'near');
  return {
    ok, near: nearUsed,
    measured: { matched: hits.slice(0, 8).map((h) => h.name), passing: pass.length, ...(nearUsed ? { near_names: hits.filter((h) => h.how === 'near').map((h) => `${h.name} for ${h.want}`) } : {}), ...(reasons.length ? { why_not: reasons.slice(0, 4) } : {}), ...(hits.length ? {} : { note: `no socket is named ${missing.slice(0, 3).join(', ')} (or close to it)` }) },
    expected: { names: req.names, aliases: req.aliases, min_count: req.min_count ?? 1, position: req.position, distinct: req.distinct ?? 0.02 },
  };
}

function evalModules(req, ctx) {
  const L = ctx.longAxis;
  const nodes = meshableNodes(ctx);
  const { hits } = resolveNames(req, nodes.map((n) => n.name));
  const mods = req.names.map((name) => {
    const hit = hits.find((h) => h.want === name);
    if (!hit) return { name, missing: true };
    const comps = compsOfNodes(ctx, [nodes[hit.i].index], true).filter((c) => ctx.vis[c.id] >= (req.min_visible ?? 0.0005));
    if (!comps.length) return { name, missing: true };
    const lo = Math.min(...comps.map((c) => c.bbox.min[L])), hi = Math.max(...comps.map((c) => c.bbox.max[L]));
    return { name, lo, hi, len: hi - lo, how: hit.how };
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
  const near = !issues.length && mods.some((m) => m.how === 'near');
  return { ok: !issues.length, near, measured: { lengths_m: mods.map((m) => r3(m.len)), spread: r3(spread), max_gap_m: r3(gap), ...(near ? { near_names: hits.filter((h) => h.how === 'near').map((h) => `${h.name} for ${h.want}`) } : {}), ...(issues.length ? { why_not: issues } : {}) }, expected: { names: req.names, equal: req.equal ?? 0.25, min_len_m: req.min_len_m, max_gap_m: req.max_gap_m ?? 0.3 } };
}

function evalWalkable(req, ctx) {
  const skip = matcher({ names: req.open || [], aliases: req.open_aliases || [] }, ctx.nodeNames);
  const soup = buildSoup(ctx.model, { skip: (n) => skip(n.name) });
  let bounds = ctx.bounds;
  if (req.end_margin_m) { // enclosed halls: leave out the thickness of the end walls
    const L = longAxisOf(bounds), m = req.end_margin_m;
    bounds = { ...bounds, min: [...bounds.min], max: [...bounds.max], size: [...bounds.size] };
    bounds.min[L] += m; bounds.max[L] -= m; bounds.size[L] -= 2 * m;
  }
  const r = walkable(soup, bounds, req.player || {});
  return { ok: r.ok, measured: r, expected: { floor_continuous_end_to_end: true, opened: req.open || [] } };
}

// ---------------------------------------------------------------------------------------------
// Places: objects standing in a scene, walkable area, roofs, depth (scene.mjs measures the geometry)

const inRange = (v, r) => !r || ((r.min === undefined || v >= r.min) && (r.max === undefined || v <= r.max));
const rangeText = (r) => (r.min !== undefined && r.max !== undefined ? `${r.min} to ${r.max}` : r.min !== undefined ? `at least ${r.min}` : `at most ${r.max}`);
const objName = (o) => `the piece group at x ${r3(o.centre[0])}, z ${r3(o.centre[2])} (${o.dims.map(r3).join(' x ')} m)`;

/** Why an object does not satisfy an `instances` requirement; null when it does. */
function objectIssue(req, o, ctx) {
  const floor = floorStats(ctx).level_m;
  const test = (v, r, what) => (r && !inRange(v, r) ? `${objName(o)}: ${what} ${r3(v)} m, needs ${rangeText(r)} m` : null);
  const issue = test(o.height, req.height_m, 'height') || test(o.width, req.width_m, 'longer side') || test(o.depth, req.depth_m, 'shorter side') || test(o.bbox.min[1] - floor, req.above_floor_m, 'bottom above the floor');
  if (issue) return issue;
  const aspect = o.width / Math.max(o.depth, 0.01);
  if (req.aspect_min !== undefined && aspect < req.aspect_min) return `${objName(o)} is ${r3(aspect)} times as long as it is deep, needs at least ${req.aspect_min}`;
  if (req.aspect_max !== undefined && aspect > req.aspect_max) return `${objName(o)} is ${r3(aspect)} times as long as it is deep, needs at most ${req.aspect_max}`;
  if (req.fill_max !== undefined && o.fill > req.fill_max) return `${objName(o)} is solid (its pieces cover ${r3(o.fill)} of its footprint), needs a linear shape (at most ${req.fill_max})`;
  if (req.min_pieces !== undefined && o.comps.length < req.min_pieces) return `${objName(o)} is made of ${o.comps.length} piece(s), needs ${req.min_pieces}`;
  if (req.grounded && (o.bbox.min[1] - floor > 0.6 || o.bbox.min[1] - floor < -0.4)) return `${objName(o)} does not stand on the floor (bottom ${r3(o.bbox.min[1] - floor)} m from it)`;
  if (o.vis < (req.min_visible ?? 1e-6)) return `${objName(o)} is not visible from outside (buried)`;
  if (req.attached !== false && ctx.body && !o.comps.some((c) => attachedSet(ctx).has(c.id))) return `${objName(o)} floats: it does not touch the body, directly or through other pieces`;
  return null;
}

/** Pick `count` of the passing objects: one of each kind first when kinds are wanted, then by preference (largest or smallest). */
function chooseObjects(pass, req) {
  const n = req.min_count ?? 1;
  const dir = req.prefer === 'smallest' ? 1 : -1;
  const key = (o) => dir * (o.width * o.depth + o.height);
  const sorted = [...pass].sort((a, b) => key(a) - key(b) || a.id - b.id);
  const chosen = [];
  if (req.kinds_min) for (const k of kindsOf(sorted)) { if (chosen.length < n) chosen.push(k[0]); }
  for (const o of sorted) if (chosen.length < n && !chosen.includes(o)) chosen.push(o);
  return chosen;
}

/** At least N objects of a kind (a size and place filter, no names), optionally of several shapes, spread out. One object counts for one requirement. */
function evalInstances(req, ctx) {
  const claims = ctx._objClaims || (ctx._objClaims = new Map());
  for (const [k, who] of [...claims]) if (who === req.id) claims.delete(k);
  const pass = [], why = [];
  let taken = 0;
  for (const o of objectsOf(ctx)) {
    const other = claims.get(o.id);
    if (other !== undefined) { taken++; continue; }
    const issue = objectIssue(req, o, ctx);
    if (issue) why.push({ o, issue }); else pass.push(o);
  }
  const n = req.min_count ?? 1;
  const kinds = kindsOf(pass).filter((k) => k.length >= (req.per_kind_min ?? 1));
  const notes = {};
  let ok = pass.length >= n;
  if (ok && req.kinds_min && kinds.length < req.kinds_min) { ok = false; notes.kinds = `${kinds.length} kind(s) of different size or shape, needs ${req.kinds_min}`; }
  const chosen = ok ? chooseObjects(pass, req) : [];
  if (ok && req.spread_m !== undefined) { const far = spreadOf(chosen.length >= 2 ? pass : chosen); if (far < req.spread_m) { ok = false; notes.spread = `the pieces are ${r3(far)} m apart at most, needs ${req.spread_m} m`; } }
  if (ok) for (const o of chosen) claims.set(o.id, req.id);
  why.sort((a, b) => b.o.width * b.o.depth + b.o.height - (a.o.width * a.o.depth + a.o.height));
  return {
    ok,
    measured: { candidates: objectsOf(ctx).length - taken, passing: pass.length, kinds: kinds.length, examples: pass.slice(0, 4).map((o) => o.dims.map(r3).join(' x ')), ...(why.length && !ok ? { why_not: why.slice(0, 4).map((w) => w.issue) } : {}), ...notes },
    expected: { min_count: n, kinds_min: req.kinds_min, spread_m: req.spread_m, height_m: req.height_m, width_m: req.width_m, depth_m: req.depth_m, grounded: !!req.grounded, above_floor_m: req.above_floor_m, min_pieces: req.min_pieces, aspect_min: req.aspect_min, aspect_max: req.aspect_max, fill_max: req.fill_max },
  };
}

/** Walkable area: floor cells at the main floor level with 1.8 m of headroom, in square metres. */
function evalWalkableArea(req, ctx) {
  const s = floorStats(ctx);
  return { ok: s.walkable_m2 >= req.min_m2, measured: { walkable_m2: r3(s.walkable_m2), floor_m2: r3(s.floor_m2), floor_level_m: s.level_m }, expected: { min_m2: req.min_m2 } };
}

/** The footprint is rounded: the floor fills no more than `max` (and at least `min`) of the box around it (a disc fills 0.785, a rectangle 1). */
function evalFootprintFill(req, ctx) {
  const s = floorStats(ctx);
  const fill = r3(s.fill);
  const issues = [];
  if (!s.cells) issues.push('no floor surface was found');
  if (s.cells && req.max !== undefined && fill > req.max) issues.push(`the floor fills ${fill} of its bounding box, a rounded shape fills at most ${req.max}`);
  if (s.cells && req.min !== undefined && fill < req.min) issues.push(`the floor fills only ${fill} of its bounding box, needs ${req.min}`);
  return { ok: !issues.length, measured: { fill, floor_m2: r3(s.floor_m2), ...(issues.length ? { why_not: issues } : {}) }, expected: { max: req.max, min: req.min } };
}

/** A roof or canopy: a share of the floor is covered from above by a surface at least `min_height_m` up, and one attached piece spans `piece_min_m`. */
function evalOverheadCover(req, ctx) {
  const minH = req.min_height_m ?? 2.2;
  const { share } = overheadShare(ctx, minH);
  const floor = floorStats(ctx).level_m;
  const pieces = ctx.soup.comps.filter((c) => c.bbox.min[1] >= floor + minH - 0.1 && Math.max(c.bbox.max[0] - c.bbox.min[0], c.bbox.max[2] - c.bbox.min[2]) >= (req.piece_min_m ?? 0) && (req.attached === false || attachedSet(ctx).has(c.id)));
  const issues = [];
  if (share < (req.min_share ?? 0)) issues.push(`only ${r3(share)} of the floor is covered from at least ${minH} m up, needs ${req.min_share}`);
  if (req.piece_min_m !== undefined && !pieces.length) issues.push(`no attached piece at least ${minH} m above the floor spans ${req.piece_min_m} m`);
  return { ok: !issues.length, measured: { covered_share: r3(share), widest_piece_m: r3(Math.max(0, ...pieces.map((c) => Math.max(c.bbox.max[0] - c.bbox.min[0], c.bbox.max[2] - c.bbox.min[2])))), ...(issues.length ? { why_not: issues } : {}) }, expected: { min_share: req.min_share, min_height_m: minH, piece_min_m: req.piece_min_m } };
}

/** Objects spread over the floor: the share of the cells of a grid over the floor that hold at least one object (a filter like `instances`, default: anything 0.2 m or taller). */
function evalCoverage(req, ctx) {
  const w = walkCells(ctx);
  const s = floorStats(ctx);
  if (!s.box) return { ok: false, measured: { note: 'no floor surface was found' }, expected: { min_pct: req.min_pct } };
  const G = req.grid ?? 5, { i0, i1, j0, j1 } = s.box;
  const gx = (i) => Math.min(G - 1, Math.floor(((i - i0) / (i1 - i0 + 1)) * G)), gz = (j) => Math.min(G - 1, Math.floor(((j - j0) / (j1 - j0 + 1)) * G));
  const has = new Set(), held = new Set();
  for (let c = 0; c < w.floor.length; c++) if (w.floor[c]) has.add(gz(Math.floor(c / w.nx)) * G + gx(c % w.nx));
  for (const o of objectsOf(ctx)) {
    if (o.height < (req.height_m?.min ?? 0.2) || (req.attached !== false && ctx.body && !o.comps.some((c) => attachedSet(ctx).has(c.id)))) continue;
    const i = Math.floor((o.centre[0] - w.x0) / w.cell), j = Math.floor((o.centre[2] - w.z0) / w.cell);
    if (i < i0 || i > i1 || j < j0 || j > j1) continue;
    const k = gz(j) * G + gx(i);
    if (has.has(k)) held.add(k);
  }
  const pct = has.size ? (100 * held.size) / has.size : 0;
  return { ok: pct >= req.min_pct, measured: { covered_pct: r3(pct), cells_with_floor: has.size, cells_with_objects: held.size, grid: `${G}x${G}` }, expected: { min_pct: req.min_pct, grid: `${G}x${G}` } };
}

/** Distant structures at different depths: objects at least `min_distance_m` from the floor area, grouped into layers `min_separation_m` apart. */
function evalDepthLayers(req, ctx) {
  const w = walkCells(ctx);
  const s = floorStats(ctx);
  if (!s.box) return { ok: false, measured: { note: 'no floor surface was found' }, expected: { min_layers: req.min_layers } };
  const fx0 = w.x0 + s.box.i0 * w.cell, fx1 = w.x0 + (s.box.i1 + 1) * w.cell, fz0 = w.z0 + s.box.j0 * w.cell, fz1 = w.z0 + (s.box.j1 + 1) * w.cell;
  const dist = (o) => Math.hypot(Math.max(0, fx0 - o.bbox.max[0], o.bbox.min[0] - fx1), Math.max(0, fz0 - o.bbox.max[2], o.bbox.min[2] - fz1));
  const minH = req.height_m?.min ?? 3, minW = req.width_m?.min ?? 2;
  const far = objectsOf(ctx).filter((o) => o.height >= minH && o.width >= minW && dist(o) >= req.min_distance_m && o.vis >= (req.min_visible ?? 1e-6)).map((o) => ({ o, d: dist(o) })).sort((a, b) => a.d - b.d || a.o.id - b.o.id);
  const layers = [];
  for (const f of far) { const l = layers[layers.length - 1]; if (l && f.d - l.d <= req.min_separation_m) l.items.push(f.o); else layers.push({ d: f.d, items: [f.o] }); }
  return { ok: layers.length >= req.min_layers, measured: { distant_structures: far.length, layers: layers.map((l) => ({ distance_m: r3(l.d), structures: l.items.length })) }, expected: { min_layers: req.min_layers, min_distance_m: req.min_distance_m, min_separation_m: req.min_separation_m, structure_min_height_m: minH } };
}

/** One hard requirement on a delivered model context. -> {id, type, critical, weight?, near?, ok, measured, expected, why} */
export function evalRequirement(req, ctx, extra = {}) {
  const base = { id: req.id, type: req.type, critical: !!req.critical, ...(req.weight !== undefined ? { weight: req.weight } : {}), why: req.why };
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
    case 'blobs': return { ...base, ...evalBlobs(req, ctx) };
    case 'markings': return { ...base, ...evalMarkings(req, ctx) };
    case 'transparent_part': return { ...base, ...evalTransparent(req, ctx) };
    case 'socket': return { ...base, ...evalSocket(req, ctx) };
    case 'modules': return { ...base, ...evalModules(req, ctx) };
    case 'walkable': return { ...base, ...evalWalkable(req, ctx) };
    case 'instances': return { ...base, ...evalInstances(req, ctx) };
    case 'walkable_area': return { ...base, ...evalWalkableArea(req, ctx) };
    case 'footprint_fill': return { ...base, ...evalFootprintFill(req, ctx) };
    case 'overhead_cover': return { ...base, ...evalOverheadCover(req, ctx) };
    case 'coverage': return { ...base, ...evalCoverage(req, ctx) };
    case 'depth_layers': return { ...base, ...evalDepthLayers(req, ctx) };
    default: return { ...base, ok: false, measured: null, note: `unknown requirement type ${req.type}`, extra };
  }
}

/** All requirements of a brief on one model context, in the brief's order (named parts first: a piece counts for one requirement only). */
export function evalRequirements(reqs, ctx) {
  if (ctx) { ctx.claims.clear(); ctx._objClaims = new Map(); }
  return reqs.map((r) => evalRequirement(r, ctx));
}
