// buildModel: expand a model definition, build and place every part, booleans, merge, finalize,
// origin (moved from model3d.js).
import { normDisplace, displaceMesh } from '../displace.js';
import { mergeMesh } from '../csg.js';
import { withGen, transformMarkers } from '../structures.js';
import { expandDef } from '../kitparts.js';
import { matMul, mT, mS } from './math.js';
import { isSmooth, unitsPerMetre, texelScale, curTexelScale, withTexelScale, withBuildClass } from './style.js';
import { Mesh } from './mesh.js';
import { imageRef } from './args.js';
import { BUILDERS, PART_DOCS, PART_TYPES, PART_COMMON, GEN_TYPES, bakedPart } from './registry.js';
import { normOverlay } from './overlays.js';
import { finalize } from './finalize.js';
import { applyMaterial, partForSpec, applySurface, applyTrim, flattenGpu } from './surfaces.js';
import { partMatrix, mirrorMatrices, arrayMatrices, originShift, applyBooleans } from './placement.js';
import { unit01, paintColor, placeLight, moveLight } from './lights.js';
import { rigLayout } from './rig.js';
import { isScene, expandScene } from '../scene/expand.js';

/**
 * Build a model definition -> { mesh (px, origin applied), parts:[{i,type,triangles}], origin,
 * instances:[{model, matrix, mesh}] when ctx.instances (model parts are then not merged), baked }.
 * ctx: { tex(ref), getModel(name), stack?, nested?, instances? }. Nested builds stay raw (no
 * world UV / CTM / overlays) so the top level bakes them with all neighbours in place.
 */
export function buildModel(def0, ctx) {
  if (!def0 || !Array.isArray(def0.parts) || !def0.parts.length) throw new Error('model needs parts: [{type:"wall", ...}, ...]');
  // assemblies (ship parts, rooms, kit pieces) and on_hull placements expand to plain parts first
  // (smooth: metres -> internal units, fixed 32 per metre)
  let def = expandDef(def0);
  // texture density enters only through the texel scale (texels per model unit: 1 in pixel,
  // texel_density / 32 in smooth), read by the world-UV sites of the builders and finalize
  const ts = texelScale(def);
  const run = (fn) => withBuildClass(def, () => (ts === curTexelScale() ? fn() : withTexelScale(ts, fn)));
  // scene documents (groups, scatter, relative placement): expanded to plain placements first;
  // the placed models are built once and reused by the instanced build
  let scene = null;
  if (isScene(def)) {
    const r = run(() => expandScene(def, ctx, buildModel, (n) => nestScale(def, ctx, n), unitsPerMetre(def)));
    def = r.def; scene = r.scene;
    ctx = { ...ctx, sceneBuilt: r.built };
  }
  const out = run(() => buildDef(def0, def, ctx));
  if (scene && !ctx.nested && scene.markers.length) out.markers = [...(out.markers || []), ...scene.markers.map((k) => ({ ...k, pos: k.pos.map((v, q) => v + out.shift[q]) }))];
  if (scene) { scene.rootTriangles = out.mesh.triangles; scene.rootKeys = [...out.mesh.groups.values()].filter((g) => g.idx.length).map((g) => (g.overlay ? `ov:${g.tex.key}` : g.tex.key)); out.scene = scene; }
  return out;
}
/**
 * Expand a scene definition (stored units) without building its meshes: -> the scene record
 * (objects, scatters, ..) that the placement checks read. Used to check a fix in memory.
 */
export function sceneExpand(def0, ctx) {
  const def = expandDef(def0);
  const ts = texelScale(def);
  return withBuildClass(def, () => (ts === curTexelScale() ? expandScene(def, ctx, buildModel, (n) => nestScale(def, ctx, n), unitsPerMetre(def)) : withTexelScale(ts, () => expandScene(def, ctx, buildModel, (n) => nestScale(def, ctx, n), unitsPerMetre(def))))).scene;
}
function buildDef(def0, def, ctx) {
  if (!ctx.genAware && (def !== def0 || def.parts.some((p) => p && GEN_TYPES.has(p.type)))) ctx = withGen(ctx);
  const grid = Number(def.grid ?? 32);
  const stack = ctx.stack || [];
  const ids = ctx.ids || (ctx.ids = { n: 0 });
  const mesh = new Mesh(), parts = [], instances = [], instMeshes = new Map();
  const modelOv = (def.overlays || []).map(normOverlay);
  // rig: named parts (or rig.merge:false) become glTF nodes; faces remember their node
  const layout = ctx.nested ? null : rigLayout(def);
  let firstTex = null;
  // booleans: parts are kept apart until the cutters are applied (only when a part asks for one)
  const useBool = def.parts.some((p) => p && p.boolean !== undefined && p.boolean !== null && !p.hidden);
  const placed = useBool ? [] : null;
  const gpu = new Map(), partBounds = [], lights = [], markers = [];
  def.parts.forEach((p0, i) => {
    const p = p0 && p0.material !== undefined ? partForSpec(p0) : p0;
    const type = p.type;
    try {
      if (!type) throw new Error(`missing "type" (one of ${PART_TYPES.join(', ')})`);
      if (p.hidden) { parts.push({ i, type, triangles: 0, hidden: true }); return; }
      // a curve in the placement scale (meant for loft scale_along) would turn the part into NaN
      if (Array.isArray(p.scale) && p.scale.some((v) => Array.isArray(v))) throw new Error(`scale is the placement scale: a number or [sx, sy, sz] (got ${JSON.stringify(p.scale)}). A scale curve along a loft is scale_along:[[t, s], ..] or [start, end]`);
      // scene placements (src/scene/expand.js) arrive with their matrices: one part per placed model
      let mats = p._matrices ? p._matrices.slice() : mirrorMatrices(p, arrayMatrices(p, partMatrix(p, grid), grid));
      // a placed model in other units (a pixel model with scale != 32 inside smooth, or the reverse):
      // scaled so both are in metres; smooth and default pixel (32 px per metre) nest 1:1
      const nk = type === 'model' && p.model ? nestScale(def, ctx, p.model) : 1;
      if (nk !== 1) mats = mats.map((mm) => matMul(mm, mS(nk, nk, nk)));
      // light: a baked-lighting light (materials v2, out.lights) that also exports as a light_<n> node
      // (ships & structures, out.markers). No geometry unless bulb is set; then the builder adds the bulb box.
      if (type === 'light') {
        for (const mm of mats) lights.push(placeLight(p, mm, i));
        if (!p.bulb) {
          const mk = BUILDERS.light({ ...p, bulb: false }, ctx).markers;
          for (const mm of mats) markers.push(...transformMarkers(mk, mm).map((k) => ({ ...k, part: i, ...(layout && layout.nodeOf[i] !== null ? { node: layout.nodeOf[i] } : {}) })));
          parts.push({ i, type, triangles: 0, lights: mats.length }); return;
        }
      }
      const partOv = p.overlays === false ? [] : (p.overlays || []).map(normOverlay);
      let local, tris = 0;
      if (type === 'model') {
        if (!p.model) throw new Error('needs model: "<name of another model>"');
        if (p.model === def.name || stack.includes(p.model)) throw new Error(`model "${p.model}" includes itself (${[...stack, p.model].join(' > ')})`);
        const sub = ctx.getModel(p.model);
        const subCtx = { ...ctx, stack: [...stack, def.name, p.model], instances: false, nested: true };
        if (ctx.instances && !ctx.nested && !(layout && layout.nodeOf[i] !== null)) {
          if (!instMeshes.has(p.model)) {
            const sb = ctx.sceneBuilt?.get(p.model) || buildModel(sub, subCtx), built = sb.mesh;
            if (sb.markers) built.markers = sb.markers.map(({ part, node, ...k }) => k);
            built.tagFaces({ ov: partOv.length || modelOv.length ? [...partOv, ...modelOv] : undefined });
            instMeshes.set(p.model, built);
          }
          const built = instMeshes.get(p.model);
          for (const [k, mm] of mats.entries()) instances.push({ model: p.model, matrix: mm, mesh: built, ...(p._names ? { name: p._names[k], walkable: p._walkable[k] } : {}) });
          if (built.markers) for (const mm of mats) markers.push(...transformMarkers(built.markers, mm).map((k) => ({ ...k, part: i, instance: p.model })));
          parts.push({ i, type, model: p.model, triangles: built.triangles * mats.length, copies: mats.length, ...(nk !== 1 ? { nested_scale: nestNote(nk) } : {}) });
          return;
        }
        const subBuilt = buildModel(sub, subCtx);
        local = subBuilt.mesh;
        for (const L of subBuilt.lights || []) for (const mm of mats) lights.push(moveLight(L, mm, i));
        if (subBuilt.markers) local.markers = subBuilt.markers.map(({ part, node, ...k }) => k);
        applyMaterial(local, p, ctx);
        applySurface(local, p, ctx);
        if (partOv.length) for (const { f } of local.faces) f.ov = [...(f.ov || []), ...partOv];
        if (!ctx.nested) for (const { f } of local.faces) f.pi = i;
        if (p.cast_shadow !== undefined || p.receive_shadow !== undefined) for (const { f } of local.faces) { if (p.cast_shadow !== undefined) f.cs = !!p.cast_shadow; if (p.receive_shadow !== undefined) f.rs = !!p.receive_shadow; }
      } else {
        const b = type === 'baked' ? bakedPart : BUILDERS[type];
        if (!b) throw new Error(`unknown part type "${type}" (one of ${PART_TYPES.join(', ')})`);
        // extrude / lathe with px_size (smooth): built in canvas pixels, scaled to internal units
        const kc = p._canvas_scale;
        local = kc ? withTexelScale(curTexelScale() * kc, () => b(p, ctx)) : b(p, ctx);
        if (kc) local.transform(mS(kc, kc, kc));
        if (local.gpu && (ctx.nested || (layout && layout.nodeOf[i] !== null) || useBool)) flattenGpu(local);
        applyMaterial(local, p, ctx);
        applySurface(local, p, ctx);
        if (p.trim !== undefined) applyTrim(local, p, ctx);
        if (!ctx.nested) for (const { f } of local.faces) f.pi = i; // owning part (skin weights)
        local.tagFaces({ pid: ids.n++, tag: p.ctm_tag ?? p.tag, ov: partOv.length ? partOv : undefined, cs: p.cast_shadow === undefined ? undefined : !!p.cast_shadow, rs: p.receive_shadow === undefined ? undefined : !!p.receive_shadow });
        if (local.gpu) for (const pr of local.gpu) { applyMaterial(pr.mesh, p, ctx); applySurface(pr.mesh, p, ctx); pr.mesh.tagFaces({ pid: ids.n++, tag: p.ctm_tag ?? p.tag, cs: p.cast_shadow === undefined ? undefined : !!p.cast_shadow, rs: p.receive_shadow === undefined ? undefined : !!p.receive_shadow }); }
        if (!firstTex && (type === 'extrude' || type === 'lathe')) firstTex = ctx.tex(p.canvas ? imageRef(p) : p.profile ?? p.texture);
      }
      if (layout && layout.nodeOf[i] !== null) for (const { f } of local.faces) f.node = layout.nodeOf[i];
      // materials v2 face data (only when the part asks): vertex paint / wetness, displacement
      if (p.paint !== undefined || p.wetness !== undefined) local.tagFaces({ paint: p.paint === undefined ? undefined : paintColor(p.paint), wet: p.wetness === undefined ? undefined : unit01(p.wetness, 'wetness') });
      if (p.displace !== undefined && p.displace !== false && p.displace !== null) { const spec = normDisplace(p.displace); for (const { f } of local.faces) if (f.greeble === undefined) f.disp = { spec, part: i }; }
      if (local.markers && local.markers.length) for (const mm of mats) markers.push(...transformMarkers(local.markers, mm).map((k) => ({ ...k, part: i, ...(layout && layout.nodeOf[i] !== null ? { node: layout.nodeOf[i] } : {}) })));
      // top-level part index on every face (damage states / fracture pick parts by it)
      if (!ctx.nested) for (const { f } of local.faces) f.pi = i;
      const into = useBool ? (placed[i] = new Mesh()) : mesh;
      let pb = null;
      for (const [k, mm] of mats.entries()) {
        const c = mats.length > 1 ? local.clone() : local;
        if (k > 0 && type !== 'model') for (const { f } of c.faces) f.pid = ids.n++;
        c.transform(mm);
        // never report a broken part as built: any non-finite vertex is an error
        for (const g of c.groups.values()) for (let q = 0; q < g.pos.length; q++) if (!Number.isFinite(g.pos[q])) throw new Error(`built geometry has a non-finite coordinate (NaN): check the numbers in this part (sizes, scale, rotate, at)`);
        into.add(c); tris += c.triangles;
        const b = c.bounds();
        pb = pb ? { min: pb.min.map((v, q) => Math.min(v, b.min[q])), max: pb.max.map((v, q) => Math.max(v, b.max[q])) } : b;
      }
      if (local.gpu) {
        for (const pr of local.gpu) {
          if (!gpu.has(pr.mesh)) gpu.set(pr.mesh, { key: pr.key, mesh: pr.mesh, mats: [], part: i });
          for (const mm of mats) for (const x of pr.mats) gpu.get(pr.mesh).mats.push(matMul(mm, x));
          tris += pr.mesh.triangles * pr.mats.length * mats.length;
        }
      }
      partBounds[i] = pb;
      parts.push({ i, type, triangles: tris, ...(nk !== 1 ? { nested_scale: nestNote(nk) } : {}), ...(mats.length > 1 ? { copies: mats.length } : {}), ...(local.greebleStats ? { greebles: local.greebleStats } : {}), ...(local.notes ? { notes: local.notes } : {}), ...(local.bodyStats ? { body: local.bodyStats } : {}), ...(local.gpu ? { gpu_instances: local.gpu.reduce((s, pr) => s + pr.mats.length * mats.length, 0) } : {}) });
    } catch (e) {
      const sig = PART_DOCS[type];
      throw new Error(`part ${i} (${type}): ${e.message}${sig ? `\nusage: ${type} {${sig}} + ${PART_COMMON}` : ''}`);
    }
  });
  if (useBool) applyBooleans(def, placed, parts, mesh);
  let merged = null;
  if (def.merge) {
    const mo = def.merge === true ? {} : def.merge;
    if (typeof mo !== 'object') throw new Error('merge must be true or {weld?:0.01 px, internal?:true}');
    const r = mergeMesh(mesh, { weld: Number(mo.weld ?? 0.01), internal: mo.internal !== false });
    merged = { welded: r.welded, dropped_triangles: r.dropped };
  }
  if (modelOv.length) for (const { f } of mesh.faces) f.ov = [...(f.ov || []), ...modelOv];
  let baked = null;
  if (!ctx.nested) {
    const uo = def.uv_origin ?? [grid / 2, 0, grid / 2];
    baked = finalize(mesh, ctx, uo);
    if (def.parts.some((p) => p && p.displace !== undefined && p.displace !== false && p.displace !== null && !p.hidden)) {
      const d = displaceMesh(mesh);
      for (const [pi, s] of Object.entries(d.parts)) { const rec = parts.find((x) => x.i === Number(pi)); if (rec) { rec.triangles += s.after - s.before; rec.displaced = s; } }
    }
    for (const m of instMeshes.values()) finalize(m, ctx, uo);
    for (const it of gpu.values()) finalize(it.mesh, ctx, [0, 0, 0]);
  }
  const all = instances.length ? instances.reduce((acc, it) => acc.add(it.mesh.clone().transform(it.matrix)), mesh.clone()) : mesh;
  const { mode, shift } = originShift(def, all, firstTex);
  if (shift.some((v) => v)) { mesh.transform(mT(...shift)); for (const it of instances) it.matrix = matMul(mT(...shift), it.matrix); }
  const gpuList = [...gpu.values()];
  if (shift.some((v) => v)) for (const it of gpuList) it.mats = it.mats.map((M) => matMul(mT(...shift), M));
  if (shift.some((v) => v)) for (const b of partBounds) if (b) { b.min = b.min.map((v, k) => v + shift[k]); b.max = b.max.map((v, k) => v + shift[k]); }
  if (shift.some((v) => v)) for (const L of lights) L.pos = L.pos.map((v, k) => v + shift[k]);
  const out = { mesh, parts, origin: mode, instances, grid, baked, shift, layout, partBounds };
  if (lights.length) out.lights = lights;
  if (def !== def0) out.def = def;
  if (markers.length) out.markers = shift.some((v) => v) ? markers.map((k) => ({ ...k, pos: [k.pos[0] + shift[0], k.pos[1] + shift[1], k.pos[2] + shift[2]] })) : markers;
  if (gpuList.length) out.gpu = gpuList;
  if (merged) out.merged = merged;
  return out;
}

/** Scale of a placed model into this model's units (1 = same style and density, as before). */
export function nestScale(def, ctx, name) {
  let sub;
  try { sub = ctx.getModel(name); } catch { return 1; }
  if (!sub || (!isSmooth(def) && !isSmooth(sub))) return 1;
  const k = unitsPerMetre(def) / unitsPerMetre(sub);
  return Number.isFinite(k) && k > 0 ? k : 1;
}
function nestNote(k) { return `x${+k.toFixed(6)} (placed model in other units: pixel scale != 32 px per metre, sized in metres)`; }
