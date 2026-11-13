// buildModel: expand a model definition, build and place every part, booleans, merge, finalize,
// origin (moved from model3d.js).
import { applyEdgeHighlight, flagEdgeHighlight } from './edgehl.js';
import { mergeMaterials } from './matmerge.js';
import { normDisplace, displaceMesh } from '../displace.js';
import { mergeMesh } from '../csg.js';
import { withGen, transformMarkers } from '../structures.js';
import { expandDef } from '../kitparts.js';
import { matMul, mT, mS } from './math.js';
import { isSmooth, unitsPerMetre, texelScale, curTexelScale, withTexelScale, withBuildClass, classSpec, UNITS_PER_METRE } from './style.js';
import { normalPass, normMode, normCrease } from './normals.js';
import { autoBevel, bevelSpec, withBevelUnit } from './bevel.js';
import { Mesh } from './mesh.js';
import { paintZones } from './facet.js';
import { imageRef } from './args.js';
import { BUILDERS, PART_DOCS, PART_TYPES, PART_COMMON, GEN_TYPES, bakedPart } from './registry.js';
import { applyWrapDecals } from './decalwrap.js';
import { normOverlay } from './overlays.js';
import { finalize } from './finalize.js';
import { applyMaterial, partForSpec, applySurface, applyTrim, flattenGpu } from './surfaces.js';
import { bindFxSockets } from '../fx3d/socket.js';
import { partMatrix, mirrorMatrices, arrayMatrices, originShift, applyBooleans } from './placement.js';
import { unit01, paintColor, placeLight, moveLight } from './lights.js';
import { rigLayout } from './rig.js';
import { isScene, expandScene } from '../scene/expand.js';
import { groupFacts } from '../atlascount.js';
import { NON_WALK_TOP } from '../scene/geom.js';
import { sharePaveStrips } from '../ground/share.js';
import { wrapMesh, wrapFrame } from '../arch/wrap.js';
import { normFacetTone, applyFacetTone } from './facettone.js';
import { checkPresentation } from '../preview3/stage.js';
import { liningWrapMesh } from '../arch/liningwrap.js';
import { joinSolid, solidReport } from './joinbody.js';
import { applyFeatures } from './bodyfeatures.js';
import { seatsAndBridges } from './seatbuild.js';
import { formWear } from './wearform.js';

/**
 * Build a model definition -> { mesh (px, origin applied), parts:[{i,type,triangles}], origin,
 * instances:[{model, matrix, mesh}] when ctx.instances (model parts are then not merged), baked }.
 * ctx: { tex(ref), getModel(name), stack?, nested?, instances? }. Nested builds stay raw (no
 * world UV / CTM / overlays) so the top level bakes them with all neighbours in place.
 */
export function buildModel(def0, ctx) {
  if (!def0 || !Array.isArray(def0.parts) || !def0.parts.length) throw new Error('model needs parts: [{type:"wall", ...}, ...] (or draw first: blueprint {name, blueprint:{units:"m", views}} creates the model; art_help {topic:"3d"})');
  // assemblies (ship parts, rooms, kit pieces) and on_hull placements expand to plain parts first
  // (smooth: metres -> internal units, fixed 32 per metre)
  let def = bindFxSockets(expandDef(def0)); // T2 (F2): fx parts bound to a socket by name
  // texture density enters only through the texel scale (texels per model unit: 1 in pixel,
  // texel_density / 32 in smooth), read by the world-UV sites of the builders and finalize
  const ts = texelScale(def);
  const smooth = isSmooth(def), id0 = ctx.ids ? ctx.ids.n : 0;
  const inUnits = (fn) => withBuildClass(def, () => (ts === curTexelScale() ? fn() : withTexelScale(ts, fn)));
  // scene documents (groups, scatter, relative placement): expanded to plain placements first;
  // the placed models are built once and reused by the instanced build
  let scene = null;
  if (isScene(def)) {
    const r = inUnits(() => expandScene(def, ctx, buildModel, (n) => nestScale(def, ctx, n), unitsPerMetre(def)));
    def = r.def; scene = r.scene;
    ctx = { ...ctx, sceneBuilt: r.built };
  }
  // bevel notes name the model's unit (m in smooth, px in pixel); cap = segment cap of an over-budget rebuild
  const run = (cap = 12) => withBevelUnit({ k: smooth ? UNITS_PER_METRE : 1, name: smooth ? 'm' : 'px', upm: unitsPerMetre(def), segCap: cap }, () => inUnits(() => buildDef(def0, def, ctx)));
  let out = run();
  // bevel:"auto" never pushes a model over its class budget: fewer segments first, and the reply says so
  if (!ctx.nested && smooth && out.bevels && out.bevels.auto_segments > 1) {
    const hi = classSpec(def).triangle_budget[1], before = out.mesh.triangles;
    let cap = out.bevels.auto_segments;
    while (out.mesh.triangles > hi && cap > 1) { cap--; if (ctx.ids) ctx.ids.n = id0; out = run(cap); }
    if (out.mesh.triangles !== before) out.bevels.notes = [...(out.bevels.notes || []), `bevel:"auto" segments capped at ${cap}: ${before} triangles were over the ${classSpec(def).name} budget (${hi}); now ${out.mesh.triangles}`];
  }
  if (scene && !ctx.nested && scene.markers.length) out.markers = [...(out.markers || []), ...scene.markers.map((k) => ({ ...k, pos: k.pos.map((v, q) => v + out.shift[q]) }))];
  // RL1: facet_tone = per-facet value variation in vertex colour (the hand-shaded facet look), on the finished mesh
  const tone = !ctx.nested ? normFacetTone(def0.facet_tone) : null;
  if (!ctx.nested && def0.presentation) checkPresentation(def0.presentation);   // RL1: look / set / light for the preview and the glb extras
  if (!ctx.nested) vertexTone(out.mesh); // X4: cloth tone gradients (f.vtone) into the vertex colour
  if (tone) out.facetTone = applyFacetTone(out.mesh, tone);
  else if (!ctx.nested && def.parts.some((p) => p && p.type === 'form') && out.mesh.faces.some(({ f }) => f.ftone || f.tstep !== undefined)) out.facetTone = applyFacetTone(out.mesh, null); // FM2: facet_tone on form masses / faces
  // X11: look-alike wear variants share one material (merge_materials:false keeps them; src/model/matmerge.js)
  if (!ctx.nested && def0.merge_materials !== false) { const mm = mergeMaterials(out.mesh); if (mm.merged.length) out.materialMerge = mm; }
  if (scene) { scene.rootTriangles = out.mesh.triangles; scene.rootFacts = [...out.mesh.groups.values()].filter((g) => g.idx.length).map(groupFacts); out.scene = scene; }
  return out;
}
/** X4: per-vertex tone of faces (f.vtone, one multiplier per face vertex: a cloth's gradient) into g.ao (vertex colour). */
function vertexTone(mesh) {
  for (const g of mesh.groups.values()) {
    if (g.overlay || !g.faces || !g.faces.some((f) => f.vtone)) continue;
    const ao = g.ao ? Array.from(g.ao) : new Array(g.pos.length / 3).fill(1);
    for (const f of g.faces) if (f.vtone) for (let q = 0; q < f.vc; q++) ao[f.v + q] *= f.vtone[q];
    g.ao = ao;
  }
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
  const useBool0 = def.parts.some((p) => p && p.boolean !== undefined && p.boolean !== null && !p.hidden);
  // Y1: body parts join earlier parts into one solid (the members lose their own bevel: the body chamfers the join)
  const bodies = new Map(), bodyOf = new Map();
  def.parts.forEach((p, i) => {
    if (!p || p.type !== 'body') return;
    if (!Array.isArray(p.of) || !p.of.length) throw new Error(`part ${i} (body): of must list the parts to join, e.g. {type:"body", of:["frame", "grip"], chamfer:0.004}`);
    const mem = [];
    for (const k of p.of) {
      const hit = [];
      def.parts.forEach((q, j) => { if (q && j !== i && q.type !== 'body' && !q.boolean && !['bp_decal', 'decal', 'cloth', 'light'].includes(q.type) && (q.id === k || q.name === k || (typeof q.id === 'string' && q.id.replace(/^bp:/, '') === k) || j === k)) hit.push(j); });
      if (!hit.length) throw new Error(`part ${i} (body): of "${k}" is not a part id, name or tag (parts: ${def.parts.filter((q) => q && q.type !== 'body' && !q.boolean && (q.id ?? q.name)).map((q) => q.id ?? q.name).slice(0, 12).join(', ') || 'none have an id'})`);
      for (const j of hit) { if (bodyOf.has(j) && bodyOf.get(j) !== i) throw new Error(`part ${i} (body): "${k}" is already in body ${bodyOf.get(j)}; a part joins one body`); if (!mem.includes(j)) mem.push(j); bodyOf.set(j, i); }
    }
    bodies.set(i, mem);
  });
  const useBool = useBool0 || bodies.size > 0 || def.parts.some((p) => p && !p.hidden && (p.seat !== undefined || p.type === 'web')); // Y5: seats and bridges work on the placed parts
  const wraps = [], hasWrap = def.parts.some((p) => p && p.type === 'wrap_decal' && !p.hidden); // Z1 (L11): wrap_decal parts are laid on the finished parts after cuts and joins
  const placed = useBool ? [] : null;
  const gpu = new Map(), partBounds = [], lights = [], markers = [];
  const smooth = isSmooth(def);
  def.parts.forEach((p0, i) => {
    let p = p0 && p0.material !== undefined ? partForSpec(p0) : p0;
    const type = p.type;
    if (bodyOf.has(i)) { // Y1: a body's part: hidden with its body, and its own edge work is left to the body
      const B = def.parts[bodyOf.get(i)];
      if (B.hidden) p = { ...p, hidden: true };
      if (B.chamfer !== undefined && B.keep_edges !== true && (p.bevel !== undefined || p.chamfer !== undefined)) { const { bevel: _b, chamfer: _c, rim_segments: _r, ...q } = p; p = q; }
    }
    try {
      p = surfacePart(p, def, smooth);
      // V3b: build_hull / sculpt without a blueprint use the model's own (blueprint action)
      if ((type === 'build_hull' || type === 'sculpt' || type === 'figure_piece' || (type === 'form' && p.form === undefined)) && p.blueprint === undefined && (def.blueprint ?? def0.blueprint) !== undefined) p = { ...p, blueprint: def.blueprint ?? def0.blueprint };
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
      let local, tris = 0, bevelRecord = null;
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
        if (p.paint_zones !== undefined) paintZones(local, p.paint_zones, ctx); // V3: colour by region (form breaks)
        applyMaterial(local, p, ctx);
        applySurface(local, p, ctx);
        if (smooth) normalTags(local, p, type);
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
        // P1.2: what the bevel did (width, segments, triangles it added, clamps / fallbacks)
        if (local.bevel) bevelRecord = bevelReply(local, p, () => (kc ? withTexelScale(curTexelScale() * kc, () => b({ ...p, bevel: undefined }, ctx)) : b({ ...p, bevel: undefined }, ctx)), def, kc || 1);
        else if (p.bevel !== undefined && p.bevel !== null && type === 'hull') bevelRecord = hullGrooveBevel(local, p, smooth);
        else if (p.bevel !== undefined && p.bevel !== null && p.bevel !== false && type === 'loft' && (p.sections !== undefined || p.spine !== undefined || p.shape !== undefined)) { bevelSpec(p.bevel); bevelRecord = noBevel(smooth, LOFT2_BEVEL); } // loft v2: the two-section loft bevels in its builder (local.bevel)
        else if (p.bevel !== undefined && p.bevel !== null && p.bevel !== false && !BEVEL_TYPES.has(type)) bevelRecord = noBevel(smooth, unsupportedBevel(type));
        else if (smooth && BOXLIKE.has(type) && typeof p.bevel === 'number' && p.bevel > 0) for (const { f } of local.faces) if (f.edge && f.greeble === undefined) f.soft = true; // the number chamfer reads as a soft edge
        if (smooth) normalTags(local, p, type);
        if (local.gpu && (ctx.nested || (layout && layout.nodeOf[i] !== null) || useBool)) flattenGpu(local);
        if (p.paint_zones !== undefined) paintZones(local, p.paint_zones, ctx); // V3: colour by region (form breaks)
        const ehN = p.edge_highlight !== undefined ? applyEdgeHighlight(local, p.edge_highlight, p.color, ctx, smooth) : 0; // X6: a brighter tone on the bevel faces
        applyMaterial(local, p, ctx);
        applySurface(local, p, ctx);
        if (ehN && smooth) flagEdgeHighlight(local, ctx); // Y7: the highlight groups carry a material flag
        if (p.trim !== undefined) applyTrim(local, p, ctx);
        if (!ctx.nested) for (const { f } of local.faces) f.pi = i; // owning part (skin weights)
        local.tagFaces({ pid: ids.n++, pty: NON_WALK_TOP.has(type) ? type : undefined, tag: p.ctm_tag ?? p.tag, ov: partOv.length ? partOv : undefined, cs: p.cast_shadow === undefined ? undefined : !!p.cast_shadow, rs: p.receive_shadow === undefined ? undefined : !!p.receive_shadow });
        if (type === 'cloth' ? p.ground !== false : p.ground === true) for (const { f } of local.faces) f.gnd = true; // X4: a ground sheet: left out of the preview's framing
        if (local.gpu) for (const pr of local.gpu) { applyMaterial(pr.mesh, p, ctx); applySurface(pr.mesh, p, ctx); pr.mesh.tagFaces({ pid: ids.n++, pty: NON_WALK_TOP.has(type) ? type : undefined, tag: p.ctm_tag ?? p.tag, cs: p.cast_shadow === undefined ? undefined : !!p.cast_shadow, rs: p.receive_shadow === undefined ? undefined : !!p.receive_shadow }); }
        if (!firstTex && (type === 'extrude' || type === 'lathe')) firstTex = ctx.tex(p.canvas ? imageRef(p) : p.profile ?? p.texture);
      }
      if (layout && layout.nodeOf[i] !== null) for (const { f } of local.faces) f.node = layout.nodeOf[i];
      // materials v2 face data (only when the part asks): vertex paint / wetness, displacement
      if (p.paint !== undefined || p.wetness !== undefined) local.tagFaces({ paint: p.paint === undefined ? undefined : paintColor(p.paint), wet: p.wetness === undefined ? undefined : unit01(p.wetness, 'wetness') });
      if (p.displace !== undefined && p.displace !== false && p.displace !== null) { const spec = normDisplace(p.displace); for (const { f } of local.faces) if (f.greeble === undefined) f.disp = { spec, part: i }; }
      if (local.markers && local.markers.length) for (const mm of mats) markers.push(...transformMarkers(local.markers, mm).map((k) => ({ ...k, part: i, ...(layout && layout.nodeOf[i] !== null ? { node: layout.nodeOf[i] } : {}) })));
      // top-level part index on every face (damage states / fracture pick parts by it)
      if (!ctx.nested) for (const { f } of local.faces) f.pi = i;
      if (type === 'wrap_decal') { wraps.push({ i, p, mats }); parts.push({ i, type, triangles: 0 }); return; }
      if (hasWrap && !useBool) for (const { f } of local.faces) f.hp = i;
      const into = useBool ? (placed[i] = new Mesh()) : mesh;
      let pb = null;
      for (const [k, mm] of mats.entries()) {
        const c = mats.length > 1 ? local.clone() : local;
        if (k > 0 && type !== 'model') for (const { f } of c.faces) f.pid = ids.n++;
        c.transform(mm);
        if (p.arc_wrap) wrapMesh(c, wrapFrame(p.arc_wrap)); // T3 (B5): curved facades
        if (p.lining_wrap) { const L = def.parts.find((q) => q && q.type === 'liner' && q.id === p.lining_wrap.liner); if (L && Array.isArray(L.stations)) liningWrapMesh(c, p.lining_wrap, L.stations); } // X1: wall detail on a hull room's lining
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
     parts.push({ i, type, triangles: tris, ...(nk !== 1 ? { nested_scale: nestNote(nk) } : {}), ...(mats.length > 1 ? { copies: mats.length } : {}), ...(local.greebleStats ? { greebles: local.greebleStats } : {}), ...(local.notes ? { notes: local.notes } : {}), ...(local.bodyStats ? { body: local.bodyStats } : {}), ...(local.plantStats ? { plant: local.plantStats } : {}), ...(local.clothStats ? { cloth: local.clothStats } : {}), ...(bevelRecord ? { bevel: { ...bevelRecord, triangles_added: bevelRecord.triangles_added * mats.length } } : {}), ...(local.gpu ? { gpu_instances: local.gpu.reduce((s, pr) => s + pr.mats.length * mats.length, 0) } : {}) });
    } catch (e) {
      const sig = PART_DOCS[type];
      throw new Error(`part ${i} (${type}): ${e.message}${sig ? `\nusage: ${type} {${sig}} + ${PART_COMMON}` : ''}`);
    }
  });
  const joined = new Map();
  const joinBody = (i) => {
    const p0 = def.parts[i], p = p0.material !== undefined ? partForSpec(p0) : p0, mem = bodies.get(i).filter((j) => placed[j] && placed[j].triangles);
    try {
      if (!mem.length) throw new Error(`none of its parts is built (of: ${p.of.join(', ')}); a body joins visible, uncut-away parts`);
      const first = def.parts[mem[0]], tags = new Set(mem.map((j) => def.parts[j].ctm_tag ?? def.parts[j].tag));
      const g0 = [...placed[mem[0]].groups.values()].filter((g) => !g.overlay && g.idx.length).sort((a, b) => b.idx.length - a.idx.length)[0];
      const one = p.materials === 'keep' ? null : p.color !== undefined ? ctx.tex(p.color) : g0?.tex ?? null;
      for (const k of ['chamfer', 'fillet']) if (p[k] !== undefined && !(Number(p[k]) >= 0)) throw new Error(`${k} must be a length >= 0 (got ${JSON.stringify(p[k])})`);
      // Y5: a form / housing member carries its own region tags (mass ids): they are the body's faces too
      for (const j of mem) if (['form', 'housing', 'sculpt'].includes(def.parts[j].type)) for (const { f } of placed[j].faces) { if (f.tag === undefined && f.form !== undefined) f.tag = f.form; tags.add(f.tag); }
      // Y5: mirror on the body = the whole body mirrored and joined with its mirror image (one solid when they meet)
      const src = mem.map((j) => placed[j]);
      for (const M of mirrorMatrices(p, [mT(0, 0, 0)]).slice(1)) for (const j of mem) src.push(placed[j].clone().transform(M));
      const r = joinSolid(src, { chamfer: p.chamfer, fillet: p.fillet, angle: p.angle, one, min_facet: p.min_facet, skip: (f) => !tags.has(f?.tag) });
      if (src.length > mem.length) r.stats.mirrored = true;
      let m = r.mesh;
      // Y5: detail in the body (pockets, steps, slots, openings, bosses, rib rows, rails), each a region of its own
      if (p.features !== undefined) { const fr = applyFeatures(m, p.features, { tex: (c) => ctx.tex(c), base: one ?? g0?.tex }); m = fr.mesh; r.stats.features = fr.report; Object.assign(r.stats, solidReport(m)); }
      for (const j of mem) for (const [k, g] of placed[j].groups) if (g.overlay) m.add({ groups: new Map([[k, g]]) });
      const ehN = p.edge_highlight !== undefined ? applyEdgeHighlight(m, p.edge_highlight, p.color ?? first.color, ctx, smooth) : 0;
      if (p.color !== undefined) { applyMaterial(m, p, ctx); applySurface(m, p, ctx); }
      if (ehN && smooth) flagEdgeHighlight(m, ctx);
      if (p.wear && typeof p.wear === 'object') m = formWear(m, p.wear);
      const node = layout && layout.nodeOf[i] !== null ? layout.nodeOf[i] : undefined;
      for (const { f } of m.faces) { if (!ctx.nested) f.pi = i; if (node !== undefined) f.node = node; else if (layout && layout.nodeOf[mem[0]] !== null) f.node = layout.nodeOf[mem[0]]; }
      if (smooth) normalTags(m, p, 'body');
      for (const j of mem) { placed[j] = null; joined.set(j, i); const rec = parts.find((x) => x.i === j); if (rec) { rec.joined = i; rec.triangles = 0; } }
      placed[i] = m; partBounds[i] = m.bounds();
      const rec = parts.find((x) => x.i === i);
      if (rec) { rec.triangles = m.triangles; rec.join = r.stats; }
    } catch (e) { throw new Error(`part ${i} (body): ${e.message}\nusage: body {${PART_DOCS.body}}`); }
  };
  // Y5: bridges (a web between two placed parts) and seats (a pocket in the host), in part order, before the joins
  if (useBool) seatsAndBridges({ def, placed, parts, partBounds, bodies, ctx, smooth, nested: !!ctx.nested });
  if (useBool) applyBooleans(def, placed, parts, mesh, { body: joinBody, joined, hostTag: hasWrap });
  if (wraps.length) {
    try { for (const r of applyWrapDecals(def, mesh, wraps, { joined, nested: !!ctx.nested, upm: smooth ? UNITS_PER_METRE : 1, node: (i) => (layout && layout.nodeOf[i] !== null ? layout.nodeOf[i] : undefined) })) { const { i, ...st } = r; const rec = parts.find((x) => x.i === i); rec.triangles = st.triangles; rec.wrap = st; } }
    catch (e) { throw new Error(`wrap_decal: ${e.message}\nusage: wrap_decal {${PART_DOCS.wrap_decal}}`); }
  }
  else if (!ctx.nested) sharePaveStrips(mesh, def);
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
  // P1.1 normal pass (smooth only): after booleans, merge, CTM, overlays and displacement, so cut and
  // merged results shade without seams. Nested builds stay raw (their model settings ride on the faces).
  let normals = null;
  if (ctx.nested && smooth) mesh.tagFaces({ crease: normCrease(def.crease, 'model crease'), nm: normMode(def.normals, 'model normals') });
  else if (smooth) {
    const o = { crease: normCrease(def.crease, 'crease') ?? classSpec(def).crease_angle, mode: normMode(def.normals, 'normals') ?? 'smooth', creaseExplicit: def.crease !== undefined && def.crease !== null };
    const st = normalPass(mesh, o);
    for (const m of instMeshes.values()) normalPass(m, o);
    for (const it of gpu.values()) normalPass(it.mesh, o);
    normals = { mode: o.mode, crease_deg: o.crease, hard_split_points: st.split_positions };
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
  if (normals) out.normals = normals;
  if (!ctx.nested) { const bs = bevelSummary(def0, def, parts, smooth); if (bs) out.bevels = bs; }
  return out;
}

// ---------- P1.1 / P1.2 part settings ----------
/** Part types with a geometric bevel (extrude and hull: a shading-only or no soft edge, with a note). */
const BEVEL_TYPES = new Set(['box', 'inset', 'wall', 'floor', 'slab', 'ledge', 'cylinder', 'cone', 'prism', 'shape', 'loft', 'tube', 'sweep', 'wing_panel', 'extrude', 'hull']);
const BEVEL_INSTEAD = { wedge: 'a box with taper and bevel', dome: 'corner_radius on a revolve profile (rounded 2D input)', revolve: 'corner_radius / [r,y,radius] points on the profile (rounded 2D input)', lathe: 'a revolve with corner_radius', rock: 'nothing: rocks are faceted on purpose', pillar: 'box and cylinder parts with bevel', column: 'box and cylinder parts with bevel', ribbon: 'corner_radius (the long edges of a ribbon are rounded already: default thickness / 2) and end:"round"' };
const LOFT2_BEVEL = 'bevel is not built on loft v2 (sections / spine / shape): nothing was bevelled; use caps:"round" for rounded ends and rounded section points or corner_radius for soft long edges (bevel works on the two-section loft: points + scale_end)';
function unsupportedBevel(type) { return `bevel is not supported on ${type}: nothing was bevelled; use ${BEVEL_INSTEAD[type] || 'box, cylinder, shape, loft, tube or wing_panel parts with bevel'}`; }
/** Per-model bevel line: triangles added by every bevel, the share of the class budget (smooth), assembly notes. */
function bevelSummary(def0, def, parts, smooth) {
  const recs = parts.filter((x) => x.bevel);
  const notes = [];
  if (def !== def0) (def0.parts || []).forEach((p, i) => { if (p && p.bevel !== undefined && p.bevel !== null && p.bevel !== false && !BUILDERS[p.type] && p.type !== 'model') notes.push(`part ${i} (${p.type}): bevel is not passed into ${p.type} assemblies yet; nothing was bevelled (bevel the plain parts instead, e.g. wing_panel with bevel)`); });
  if (!recs.length && !notes.length) return null;
  const added = recs.reduce((s, x) => s + (x.bevel.triangles_added || 0), 0);
  const autoSeg = Math.max(0, ...recs.filter((x) => x.bevel.auto).map((x) => x.bevel.segments || 0));
  const out = { triangles_added: added, parts: recs.length };
  if (smooth) { const c = classSpec(def), hi = c.triangle_budget[1]; out.budget_share = `+${added} triangles = ${+((added / hi) * 100).toFixed(2)} % of the ${c.name} budget (${hi})`; }
  if (autoSeg) out.auto_segments = autoSeg;
  if (notes.length) out.notes = notes;
  return out;
}
const BOXLIKE = new Set(['box', 'inset', 'wall', 'floor', 'slab', 'ledge']);
/**
 * Part options of the surface passes: bevel:"auto" -> class width / segments (internal units); in pixel a
 * number bevel on anything but a box stays ignored (as before: only {width, segments} / "auto" act there).
 */
function surfacePart(p, def, smooth) {
  if (!p || typeof p !== 'object' || p.bevel === undefined || p.bevel === null) return p;
  if (p.bevel === 'auto') return { ...p, bevel: autoBevel(classSpec(def), unitsPerMetre(def)) };
  if (!smooth && !BOXLIKE.has(p.type) && typeof p.bevel === 'number') { const { bevel: _b, ...q } = p; return q; }
  return p;
}
/** Per-part normals / crease (and flat:true on round parts) ride on the faces into the normal pass. */
function normalTags(local, p, type) {
  const crease = normCrease(p.crease, 'crease');
  let nm = normMode(p.normals, 'normals');
  if (nm === undefined && p.flat === true && ['cylinder', 'cone', 'prism', 'column', 'pillar', 'sweep', 'tube'].includes(type)) nm = 'flat';
  const hard = p.hard === true ? true : undefined; // hard:true = every edge of the part stays hard
  if (crease !== undefined || nm !== undefined || hard) local.tagFaces({ crease, nm, hard });
}
/** Reply record of a bevel: {width_m | width_px, segments, triangles_added, notes?}. */
function bevelReply(local, p, rebuild, def, k) {
  const b = local.bevel, upm = unitsPerMetre(def);
  const without = b.width > 0 ? rebuild().triangles : local.triangles;
  const w = b.width * k;
  return { ...(isSmooth(def) ? { width_m: +(w / upm).toFixed(5) } : { width_px: +w.toFixed(3) }), segments: b.segments, triangles_added: local.triangles - without, ...(p.bevel && p.bevel._auto ? { auto: true } : {}), ...(b.notes ? { notes: b.notes } : {}) };
}
/** Reply record of a part where no geometric bevel was built: width 0 in the model's unit, the note why. */
function noBevel(smooth, note) { return { ...(smooth ? { width_m: 0 } : { width_px: 0 }), segments: 0, triangles_added: 0, notes: [note] }; }
/** hull bevel: groove and rim walls (the hull's edge faces) get a shading-only soft edge. */
function hullGrooveBevel(local, p, smooth) {
  bevelSpec(p.bevel); // validated
  let n = 0;
  for (const { f } of local.faces) if (f.edge === true && f.greeble === undefined) { f.soft = true; n++; }
  // hull v2 branches joined by union: the robust boolean does not carry the groove tags, so nothing is found to soften
  const lost = !n && Array.isArray(p.branches) && p.branches.some((b) => b && (b.join ?? 'union') === 'union');
  return noBevel(smooth, n ? 'hull: panel-line grooves get a shading-only soft edge (no geometric groove bevel yet)' : lost ? 'hull: bevel is not supported on a hull whose branches are unioned (the union drops the groove tags): nothing was softened; join:"none" on the branches keeps the grooves soft' : 'hull: no grooves or rims to soften');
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
