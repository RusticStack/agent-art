// Asset metrics of one final model, measured on a snapshot of the subject's workspace with the
// engine's own ops (model_info, model_budget, model_export, model_unwrap check, model_walk_check).
// The subject's workspace is never opened for writing: score.mjs works on a copy.
import fs from 'node:fs';
import path from 'node:path';
import { r3 } from './common.mjs';

/** Copy a workspace (models, canvases, projects ...) without its debug log and views; -> destination. */
export function snapshotHome(src, dst) {
  fs.rmSync(dst, { recursive: true, force: true });
  fs.mkdirSync(dst, { recursive: true });
  const skip = new Set(['debug', 'views', 'exports', 'trash']);
  for (const entry of fs.readdirSync(src)) {
    if (skip.has(entry)) continue;
    fs.cpSync(path.join(src, entry), path.join(dst, entry), { recursive: true });
  }
  return dst;
}

const tryRun = async (engine, op, args) => { try { return { ok: true, value: await engine.run(op, args, 'agent') }; } catch (e) { return { ok: false, error: String(e.message || e).split('\n')[0].slice(0, 300) }; } };

/**
 * Metrics of the DELIVERED .glb (readModel from glbread.mjs): what the consumer of the asset gets.
 * Materials and draw calls are reported here and compared across tool versions; no requirement
 * encodes a tool threshold for them.
 */
export function deliveredMetrics(model, bytes = null) {
  const json = model.json;
  let primitives = 0;
  for (const n of model.nodes) if (n.mesh !== undefined) primitives += (json.meshes?.[n.mesh]?.primitives || []).length;
  const sockets = model.nodes.filter((n) => n.socket !== null || String(n.name).startsWith('socket_')).map((n) => String(n.name).replace(/^socket_/, ''));
  return {
    bytes,
    triangles: model.triangles,
    nodes: model.nodes.length,
    mesh_nodes: model.nodes.filter((n) => n.mesh !== undefined).length,
    materials: model.materials,
    draw_calls: primitives,
    textures: (json.textures || []).length,
    images: (json.images || []).length,
    animations: (json.animations || []).length,
    skins: (json.skins || []).length,
    sockets,
    bounds_m: { min: model.bounds.min.map(r3), max: model.bounds.max.map(r3), size: model.bounds.size.map(r3) },
    longest_m: r3(Math.max(...model.bounds.size)),
  };
}

/** Subtree triangle sums for a rig node list [{name, parent, triangles}]. */
export function subtreeTriangles(nodes) {
  const kids = new Map();
  for (const n of nodes) { if (!kids.has(n.parent)) kids.set(n.parent, []); kids.get(n.parent).push(n); }
  const total = new Map();
  const walk = (n) => { let t = n.triangles || 0; for (const k of kids.get(n.name) || []) t += walk(k); total.set(n.name, t); return t; };
  for (const n of nodes) if (!nodes.some((p) => p.name === n.parent)) walk(n);
  return total;
}

/** Classify the unwrap state from model_info. */
export function unwrapState(info) {
  const opt = info.options?.unwrap;
  const u = info.unwrap;
  if (u && u.canvas && !u.stale && !u.missing && !u.error) return { state: 'atlas', canvas: u.canvas, size: u.size, islands: u.islands, fill: u.fill, texel_px: u.texel_px };
  if (u && (u.stale || u.missing || u.error)) return { state: u.stale ? 'stale' : u.missing ? 'missing' : 'error', canvas: u.canvas };
  if (opt === false) return { state: 'per_part', note: info.triangles > 6000 ? 'per-part textures; the automatic unwrap stops at 6000 triangles, so this is probably the silent fallback' : 'per-part textures (unwrap off)' };
  return { state: 'none' };
}

/** All metrics of one model on an engine (a snapshot). exportDir receives the scorer's own export. */
export async function assetMetrics(engine, name, { exportDir, wantWalk = false, exportArgs = {} } = {}) {
  const out = { name, exists: false, builds: false };
  const list = await tryRun(engine, 'model_list', {});
  const listed = list.ok && list.value.models.some((m) => m.name === name);
  if (!listed) return { ...out, error: `no model "${name}" in the workspace${list.ok ? ` (models: ${list.value.models.map((m) => m.name).join(', ') || 'none'})` : ''}` };
  out.exists = true;
  const info = await tryRun(engine, 'model_info', { name });
  if (!info.ok || info.value.error) return { ...out, error: info.ok ? info.value.error : info.error };
  const I = info.value;
  out.builds = true;
  const scale = Number(I.px_per_unit || 32);
  const parts = Array.isArray(I.parts) ? I.parts : [];
  const partTypes = {};
  for (const p of parts) partTypes[p.type] = (partTypes[p.type] || 0) + 1;
  out.triangles = I.triangles;
  out.parts = Array.isArray(I.parts) ? parts.length : I.parts?.count ?? 0;
  out.part_types = Object.fromEntries(Object.keys(partTypes).sort().map((k) => [k, partTypes[k]]));
  // style smooth: the model's units are metres (cameras and previews take metres), so one unit is one "px per unit"
  out.px_per_unit = I.style === 'smooth' ? 1 : scale;
  // style smooth (P0.1): model_info gives size_m (metres) and texel_density (px per metre) instead of size_units
  const smooth = I.style === 'smooth';
  out.size_m = smooth && I.size_m ? I.size_m.map(r3) : I.size_units ? I.size_units.map(r3) : null;
  out.materials_built = Array.isArray(I.materials) ? I.materials.length : null;
  out.warnings = I.warnings || [];
  // rig: nodes with subtree triangles, sockets (socket_ prefix stripped), clips, poses
  const rig = I.rig || null;
  const nodes = rig ? rig.nodes.map((n) => ({ name: n.name, parent: n.parent, triangles: n.triangles || 0 })) : [];
  const sub = subtreeTriangles(nodes);
  const root = rig?.root;
  out.rig = rig
    ? {
      root,
      nodes: nodes.filter((n) => n.name !== root).map((n) => ({ name: n.name, parent: n.parent === root ? null : n.parent, triangles: n.triangles, subtree_triangles: sub.get(n.name) ?? n.triangles })),
      sockets: (rig.sockets || []).map((s) => String(s.name).replace(/^socket_/, '')),
      clips: Object.keys(rig.clips || {}),
      poses: rig.poses || [],
    }
    : { root: null, nodes: [], sockets: [], clips: [], poses: [] };
  if (I.skeleton && !I.skeleton.error) {
    // a skinned model keeps its sockets and clips on the skeleton
    out.skeleton = { bones: I.skeleton.bones ?? null, skinned: !!I.skeleton.skinned };
    for (const s of I.skeleton.sockets || []) { const n = String(s).replace(/^socket_/, ''); if (!out.rig.sockets.includes(n)) out.rig.sockets.push(n); }
    for (const c of Object.keys(I.skeleton.clips || {})) if (!out.rig.clips.includes(c)) out.rig.clips.push(c);
  } else out.skeleton = null;
  const uw = unwrapState(I);
  out.unwrap = uw;
  if (smooth) {
    out.texel_density_per_m = uw.state === 'atlas' ? Number(I.unwrap?.px_per_metre ?? I.texel_density) : uw.state === 'per_part' || uw.state === 'none' ? Number(I.texel_density) : null;
    out.texel_density_basis = 'style smooth: the model\'s texel_density (px per metre; an atlas reports its px_per_metre)';
  } else {
    out.texel_density_per_m = uw.state === 'atlas' ? Math.round((uw.texel_px || 1) * scale * 100) / 100 : uw.state === 'per_part' || uw.state === 'none' ? scale : null;
    out.texel_density_basis = 'texels per model px x px per metre (world-aligned textures give one texel per px; an atlas reports its texel_px)';
  }
  // budget class, draw calls, LOD estimate
  const b = await tryRun(engine, 'model_budget', { name });
  out.budget = b.ok ? { class: b.value.class, verdict: b.value.verdict, limit_triangles: b.value.budget?.triangles, draw_calls: b.value.draw_calls?.merged ?? null, materials: b.value.materials ?? null, advice: (b.value.advice || []).slice(0, 4) } : { error: b.error };
  // the scorer's own export: bounds in metres, materials, bytes
  const exportFile = path.join(exportDir, `${name}.glb`);
  // the same options as the subject's export call (profile, scale, atlas ...), written to the scorer's own path
  const safeArgs = Object.fromEntries(Object.entries(exportArgs || {}).filter(([k]) => !['path', 'name', 'action', 'out', 'too_large'].includes(k)));
  const ex = await tryRun(engine, 'model_export', { ...safeArgs, name, path: exportFile });
  if (ex.ok) {
    const bu = ex.value.bounds_units || {};
    out.export = { bytes: ex.value.bytes, vertices: ex.value.vertices, nodes: ex.value.nodes, materials: ex.value.materials, atlased: ex.value.atlased ?? null, triangles: ex.value.triangles, animations: (ex.value.animations || []).length };
    if (bu.size) { out.bounds_m = { min: bu.min.map(r3), max: bu.max.map(r3), size: bu.size.map(r3) }; out.longest_m = r3(Math.max(...bu.size)); }
  } else out.export = { error: ex.error };
  if (!out.bounds_m && out.size_m) { out.bounds_m = { size: out.size_m }; out.longest_m = r3(Math.max(...out.size_m)); }
  out.draw_calls = out.budget.draw_calls ?? out.export.materials ?? null;
  out.materials = out.export.materials ?? out.budget.materials ?? out.materials_built;
  // existing UV cohesion check (0-100 with issues): a texture-side metric that exists today
  const uc = await tryRun(engine, 'model_unwrap', { name, unwrap: { do: 'check' } });
  out.uv_check = uc.ok && uc.value.cohesion ? { score: uc.value.cohesion.score, pass: uc.value.cohesion.pass, issues: (uc.value.cohesion.issues || []).slice(0, 8).map((i) => ({ id: i.id, level: i.level, parts: i.parts })) } : { error: uc.ok ? 'no cohesion report' : uc.error };
  if (wantWalk) {
    const w = await tryRun(engine, 'model_walk_check', { name });
    out.walk = w.ok ? { ok: w.value.ok, problems: w.value.problems, areas: w.value.counts?.areas ?? 0, doors: w.value.counts?.doors ?? 0, reachable: w.value.counts?.reachable ?? 0 } : { error: w.error };
  }
  return out;
}
