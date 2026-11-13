// Engine ops for 3D models (art_model). A model = parts (builder + args + transform) stored as
// JSON in <workspace>/models/<name>.json, so agents can iterate; canvases stay the texture source.
import { BLUEPRINT_OPS, modelTris } from './blueprintops.js';
import { MERGE_POLICY } from './model/matmerge.js';
import { aimLights } from './preview3/aimlight.js';
import { receiverPlane } from './preview3/lightground.js';
import { groundlessBounds } from './model/mesh.js';
import { sheetCamera } from './model/dsheet.js';
import { formOpsFor, loadImage as loadPhoto, resolveFit } from './formops.js';
import { previewViewOpts } from './preview3/options.js';
import { fitFrame, letterboxPNG } from './preview3/fitframe.js';
import { provideModelDefs, provideModelBuild } from './modelstore.js';
import { FIGURE_OPS, figurePose } from './figureops.js';
import { withLocks } from './figurehands.js';
import { poseState } from './skeleton3d.js';
import { PLACE_OPS } from './place/ops.js';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { parseColor, toHex, medianCut } from './color.js';
import { buildModel, PART_DOCS, matMul, rigLayout, detailOf } from './model3d.js';
import { generateCTM, CTM_METHODS } from './ctm.js';
import { Doc, MAX_SIZE } from './doc.js';
import { writeGLB, trsMatrix } from './glb.js';
import { renderViews, makeCamera, renderCamera } from './raster3d.js';
import { encodePNG } from './png.js';
import { packImages } from './sheet.js';
import { BAYER4 } from './util.js';
import { normalizeWeapon3D, armsChains, solveHold3D, frameIssues3D, offsetOf } from './weapon3d.js';
import { rigInfo, rigSummary, rigScene, rigMeta, socketMode, resolveSocketNames, resolveOffsets, clipKeys, sampleClip, posedWorld, angleMatrix, subtree, quatOfMat, nodeTRS } from './modelrig.js';
import { MODEL_TEMPLATES } from './modeltemplates.js';
import { shipLengthHint } from './shipgen.js';
import { normPBR, normBump, bumpNormal, mrTexture, heightFromData } from './surface.js';
import { exportExtras, previewExtras, wantsExtras, MODEL_EXTRA_OPS, sceneInstanceNodes } from './modelexport.js';
import { isScene, checkKeys } from './scene/expand.js';
import { sceneReport, sceneBrief, sceneCheck, sceneState, settleFixes, pageIssues, fixClean } from './scene/report.js';
import { placeCritique, placePage, placePlanImage, CRITIQUE_VERSION } from './scene/critique/index.js';
import { sceneSet, sceneRemoveAll, sceneKnows, pushHistory, popHistory, dropHistory, historyFile } from './scene/edit.js';
import { sceneExpand } from './model/build.js';
import { sceneExport } from './scene/export.js';
import { skinOps, skinCtx, skinnedOf, skinSamples, skinPosed, assembleSkinned, isSkinned, skelAnimate, skelPose, skeletonInfo } from './skinops.js';
import { exportV2, finishV2, materialOp, describeMaterial, textureChannels, channelPreview } from './matops.js';
import { V2_PRESETS } from './materials.js';
import { meshOpsFor, loadBaked } from './meshops.js';
import { refOpsFor } from './refops.js';
import { mergeRefs } from './model/refs.js';
import { expandDef, EXPAND_HOOKS } from './kitparts.js';
import { shipReply, paletteExport, drawCalls } from './shipkit.js';
import { kitOps } from './kitops.js';
import { isKitRef, kitTexture } from './kittex.js';
import { bakeAO } from './bake.js';
import { WALK_KINDS, navMesh, markerLengthNotes } from './walk.js';
import { addMarkerNodes, markerMeta, splitScene, materialize, sceneTriangles, sceneDrawCalls, normBudget, ROBLOX_TRIS, moodOpts, budgetReport, shipClass, SCALE_CLASSES } from './modelkit.js';
import { damageOps, damageExport, wantsDamage, damagedBuilt } from './damageops.js';
import { uvOps, uvAuto, applyUnwrap, unwrapSummary, anchorOf, defaultUnwrap, unwrapOpts } from './uvops.js';
import { normUnwrap, storedUnwrap } from './uvunwrap.js';
import { cohesionCheck } from './uvcheck.js';
import { assetOps } from './asset/ops.js';
import { styledDef, styleLine, atlasPalette, linkProjects, preExpand, roleRefs, projectOf, contrastWording, cleanUnwrap } from './projectstyle.js';
EXPAND_HOOKS.push(preExpand); // G1: a model in a styled project expands as its project resolves it
import { projectStyleOps } from './projectreview.js';
import { isSmooth, styleOf, normStyle, styleReply, classBudget, classSpec, toMetres, setToInternal, argsToInternal, partsOffsets, sizeWarning, lengthWarning, isInternal, metresReply, scaleLengths, UNITS_PER_METRE, unitsPerMetre } from './model/style.js';
import { previewRenderer, withLook } from './preview3/options.js';
import { withFxPreview, withFxTime } from './fx3d/preview.js';
import { presentationOnUpdate, isListPatch, patchList } from './model/prespatch.js';
import { wantsFull, capList } from './model/replycompact.js';
import { checkOpArgs, editDistance } from './model/options.js';
import { aliasParts } from './model/aliases.js'; // K2: one option vocabulary across part types
import { threePreview, softwareEnvPreview } from './preview3/model.js';
import { envList } from './preview3/env.js';
import { withStage, stageSoftwareNote, checkPresentation, presentationUse } from './preview3/stage.js';
import { withKeyLight } from './preview3/keylight.js';
import { normFacetTone, applyFacetTone } from './model/facettone.js';
import { matchPreview } from './preview3/lookmatch.js';
import { estimateLight, trisWithGroups, rasterFaces } from './preview3/lightest.js';
import { lightFromReceiver } from './preview3/lightground.js';
import { splitGround, filterDef, groundParts } from './model/partfilter.js';
import { photoCompare } from './preview3/photocompare.js';
import { camOf } from './model/formcam.js';
import { meshTris3 } from './model/compare2.js';
import { resolveEnvironment } from './preview3/envpresets.js';
import { loadImage } from './hud/io.js';
import { MATERIAL_LIBRARY, libMaterial } from './model/matlib.js';
import { wantsPlace, placeGuard, placeSize, placeViews, figureDef, placeSetup, renderPlaceSoftware } from './placeview.js';
import { plantVariant, allPlants, tallPlant, variantsReply, windAttributes, variantEditError, variantCount } from './plants/plants.js';

const NAME_RE = /^[A-Za-z0-9_\-.]{1,64}$/;

function modelDir(engine) {
  const d = path.join(engine.home, 'models');
  fs.mkdirSync(d, { recursive: true });
  return d;
}
function models(engine) {
  if (engine.models) return engine.models;
  engine.models = new Map();
  for (const f of fs.readdirSync(modelDir(engine))) {
    if (!f.endsWith('.json')) continue;
    try { const m = JSON.parse(fs.readFileSync(path.join(modelDir(engine), f), 'utf8')); engine.models.set(m.name, linkProjects(engine, m)); } catch (e) { process.stderr.write(`[agent-art] could not load model ${f}: ${e.message}\n`); }
  }
  return engine.models;
}
/** Models of project `name` whose parts use role colours ("@base", ...), by name (G1: style removal replies). */
export function roleModels(engine, name) {
  return [...models(engine).values()].filter((d) => d && d.project === name && roleRefs(d) > 0).map((d) => d.name).sort();
}
/** A stored model for an edit: a plant variant name (<model>.v2) is an error naming the base model to edit. */
function storedModel(engine, name, action) {
  if (name && !models(engine).has(name)) { const e = variantEditError(name, (n) => models(engine).get(n), action); if (e) throw new Error(e); }
  return getModel(engine, name);
}
/** "Existing: a, b, ..": the names closest to the one asked for (edit distance) first, at most 12 (K2: a long workspace list cost tokens on every typo). */
function existingList(names, want) {
  if (!names.length) return 'Existing: (none)';
  const w = String(want).toLowerCase(), score = (n) => editDistance(n.toLowerCase(), w);
  const pick = names.length <= 12 ? names : names.map((n, i) => [score(n), i, n]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, 12).map((x) => x[2]);
  return `Existing: ${pick.join(', ')}${names.length > 12 ? ` (+${names.length - 12} more: art_model list)` : ''}`;
}
function getModel(engine, name) {
  if (!name) throw new Error('model "name" is required');
  const m = models(engine).get(name) ?? plantVariant(name, (n) => models(engine).get(n)); // <plant model>.v<k>: a reseeded variant (E4)
  if (!m) throw new Error(`No model "${name}". ${existingList([...models(engine).keys()], name)}`);
  return m;
}
function saveModel(engine, def, source, label) {
  def.updated = Date.now();
  linkProjects(engine, def); // (G1: the expansion resolves it in its project)
  const file = path.join(modelDir(engine), `${def.name}.json`);
  fs.writeFileSync(file + '.tmp', JSON.stringify(def, null, 1));
  fs.renameSync(file + '.tmp', file);
  models(engine).set(def.name, def);
  engine.emit('event', { type: 'model', model: def.name, source, label, ts: Date.now() });
}

const crop = (data, W, H, [x, y, w, h]) => {
  x = Math.max(0, Math.round(x)); y = Math.max(0, Math.round(y));
  w = Math.min(W - x, Math.round(w)); h = Math.min(H - y, Math.round(h));
  if (w <= 0 || h <= 0) throw new Error(`region [${x},${y},${w},${h}] is outside the ${W}x${H} image`);
  const out = new Uint8ClampedArray(w * h * 4);
  for (let r = 0; r < h; r++) out.set(data.subarray(((y + r) * W + x) * 4, ((y + r) * W + x + w) * 4), r * w * 4);
  return { data: out, w, h };
};

/**
 * Texture references: "canvas" | "#rrggbb" | {color} | {canvas, frame?, layer?, region?:[x,y,w,h], overlay?:<canvas>}.
 * Emissive = the canvas's layer named "emissive" or a "<canvas>_emissive" canvas; normal (opt-in)
 * = a "<canvas>_n" canvas (art_canvas normal_map). Pivot = canvas meta.pivot.
 * Surface data layers (left out of the colour): "height" (-> normal map, bump from meta.bump),
 * "metal" / "rough" (-> glTF metallicRoughness texture); canvas meta.material = PBR preset or
 * {metal, rough}; meta.trim = trim sheet strips. bump (export / preview option) = default bump for
 * canvases with a height source (height layer or a <canvas>_h canvas).
 */
export function texResolver(engine, { normal = false, bump = null } = {}) {
  const cache = new Map(), used = new Set();
  const resolve = (ref) => {
    if (ref === null || ref === undefined || ref === false) return null;
    if (typeof ref === 'string') ref = /^(#|rgb|hsl)/i.test(ref) ? { color: ref } : { canvas: ref };
    if (typeof ref !== 'object') throw new Error(`texture must be a canvas name, a color or {canvas, frame?, layer?, region?} (got ${JSON.stringify(ref)})`);
    if (ref.filter !== undefined && ref.filter !== null) {
      // per-texture sampler override in the glb: filter:"nearest" keeps a pixel-art texture crisp on a smooth model
      if (ref.filter !== 'nearest' && ref.filter !== 'linear') throw new Error(`texture filter must be "nearest" (crisp pixel art) or "linear" (smooth, mipmapped); got ${JSON.stringify(ref.filter)}`);
      const { filter, ...rest } = ref;
      const base = resolve(rest);
      const fk = `${base.key}#filter:${filter}`;
      if (!cache.has(fk)) {
        const sfx = (k) => (k === undefined ? undefined : `${k}#filter:${filter}`);
        cache.set(fk, { ...base, key: fk, filter, imageKey: sfx(base.imageKey), mrKey: sfx(base.mrKey), emissiveKey: sfx(base.emissiveKey), normalKey: sfx(base.normalKey) });
      }
      return cache.get(fk);
    }
    if (ref.color && !ref.canvas) {
      const c = parseColor(ref.color);
      const key = `color:${toHex(c)}`;
      if (!cache.has(key)) cache.set(key, { key, name: key.replace(/[#:]/g, '_'), width: 1, height: 1, data: Uint8ClampedArray.from([c[0], c[1], c[2], c[3] ?? 255]) });
      return cache.get(key);
    }
    const region = Array.isArray(ref.region) ? ref.region : ref.w !== undefined ? [ref.x ?? 0, ref.y ?? 0, ref.w, ref.h ?? ref.w] : null;
    const key = JSON.stringify([ref.canvas, ref.frame ?? null, ref.layer ?? null, region, ref.overlay ?? null]);
    if (cache.has(key)) return cache.get(key);
    // built-in kit textures ("kit_deck", "kit_fabric_a03028"): used when no canvas has that name
    if (!engine.docs.has(ref.canvas) && isKitRef(ref.canvas) && ref.frame === undefined && ref.layer === undefined && !region && !ref.overlay) { const kt = kitTexture(ref.canvas); cache.set(key, kt); return kt; }
    const d = engine.get(ref.canvas);
    used.add(d.name);
    const f = Number(ref.frame ?? 0);
    if (d.frameHeight && (f < 0 || f >= d.frames)) throw new Error(`canvas "${d.name}" has frames 0..${d.frames - 1}`);
    const W = d.width, H = d.frameHeight || d.height;
    const grab = (doc, layer, exclude) => (doc.frameHeight ? doc.frameData(f, { layer, exclude }) : doc.composite({ layer, exclude }));
    // the emissive layer only feeds the emissive texture, never the colour (albedo) texture; the
    // surface data layers (height, metal, rough) never reach the colour either
    const has = (n) => (ref.layer === undefined || ref.layer === null) && d.layers.some((l) => l.name === n);
    // an "ao" layer (materials v2: material occlusion, ORM red) is a data layer too, when present
    // atlas canvases (art_model unwrap): the hidden masks / guide layers never reach the texture
    const dataLayers = has('ao') ? ['emissive', 'height', 'metal', 'rough', 'ao'] : ['emissive', 'height', 'metal', 'rough'];
    let data = grab(d, ref.layer, d.meta?.uv ? [...dataLayers, 'masks', 'guide'] : dataLayers);
    let heightData = has('height') ? grab(d, 'height') : null, metalData = has('metal') ? grab(d, 'metal') : null, roughData = has('rough') ? grab(d, 'rough') : null;
    let aoData = has('ao') ? grab(d, 'ao') : null;
    let emissive = null, nmap = null;
    if ((ref.layer === undefined || ref.layer === null) && d.layers.some((l) => l.name === 'emissive')) emissive = grab(d, 'emissive');
    const ed = engine.docs.get(`${d.name}_emissive`);
    if (!emissive && ed && ed.width === W && (ed.frameHeight || ed.height) === H) emissive = grab(ed);
    if (emissive && emissive.length === data.length) {
      // keep the coverage of glow-only pixels (a flame drawn just on "emissive"): opaque black
      // albedo there, so the colour comes only from the emissive texture
      data = Uint8ClampedArray.from(data);
      for (let i = 0; i < data.length; i += 4) {
        const ea = emissive[i + 3];
        if (ea > data[i + 3]) {
          const k = data[i + 3] / ea;
          data[i] *= k; data[i + 1] *= k; data[i + 2] *= k; data[i + 3] = ea;
        }
      }
    }
    const nd = normal && engine.docs.get(`${d.name}_n`);
    if (nd && nd.width === W && (nd.frameHeight || nd.height) === H) nmap = grab(nd);
    let w = W, h = H;
    let pivot = Array.isArray(d.meta?.pivot) ? d.meta.pivot.map(Number) : null;
    if (region) {
      const c = crop(data, W, H, region);
      data = c.data; w = c.w; h = c.h;
      if (emissive) emissive = crop(emissive, W, H, region).data;
      if (nmap) nmap = crop(nmap, W, H, region).data;
      if (heightData) heightData = crop(heightData, W, H, region).data;
      if (metalData) metalData = crop(metalData, W, H, region).data;
      if (roughData) roughData = crop(roughData, W, H, region).data;
      if (aoData) aoData = crop(aoData, W, H, region).data;
      if (pivot) pivot = [pivot[0] - region[0], pivot[1] - region[1]];
    }
    if (ref.overlay) {
      // grime/decay overlay, tiled at the base texture's pixel grid, alpha-composited onto it
      const o = resolve(ref.overlay);
      data = Uint8ClampedArray.from(data);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 4, q = ((y % o.height) * o.width + (x % o.width)) * 4, a = o.data[q + 3] / 255;
        if (!data[p + 3] || !a) continue;
        for (let k = 0; k < 3; k++) data[p + k] = data[p + k] * (1 - a) + o.data[q + k] * a;
      }
    }
    const name = `${d.name}${d.frameHeight ? `_f${f}` : ''}${ref.layer !== undefined && ref.layer !== null ? `_${ref.layer}` : ''}${region ? `_${region.join('x')}` : ''}${ref.overlay ? `_${typeof ref.overlay === 'string' ? ref.overlay : 'overlay'}` : ''}`;
    // CTM tileset (art_model ctm): faces using it get a tile per world cell from their neighbours
    const ctm = !region && d.meta?.ctm ? d.meta.ctm : null;
    const t = { key, canvas: d.name, name, width: w, height: h, data, emissive, normal: nmap, pivot, ctm };
    if (aoData) t.aoData = aoData;
    surfaceOf(t, d, { heightData, metalData, roughData, region, f, bump });
    cache.set(key, t);
    return t;
  };
  resolve.used = used;
  /** Height source of a canvas texture: the "height" layer, else a same-size <canvas>_h canvas. */
  const surfaceOf = (t, d, { heightData, metalData, roughData, region, f, bump: defBump }) => {
    const meta = d.meta || {};
    if (meta.trim) t.trim = meta.trim;
    if (!heightData && !metalData && !roughData && meta.material === undefined && meta.bump === undefined && !defBump && !engine.docs.has(`${d.name}_h`)) return;
    t.heightOf = () => {
      if (heightData) return heightFromData(heightData, t.width, t.height);
      const hd = engine.docs.get(`${d.name}_h`);
      if (!hd || hd.width !== d.width || (hd.frameHeight || hd.height) !== (d.frameHeight || d.height)) return null;
      let hdat = hd.frameHeight ? hd.frameData(Math.min(f, hd.frames - 1)) : hd.composite();
      if (region) hdat = crop(hdat, d.width, d.frameHeight || d.height, region).data;
      return heightFromData(hdat, t.width, t.height);
    };
    if (meta.material !== undefined) {
      const pbr = normPBR(meta.material);
      if (pbr) {
        t.pbr = { metal: pbr.metal, rough: pbr.rough }; if (pbr.emissive && !t.emissive) t.emissive = t.data;
        if (pbr.v2) { t.v2 = pbr.v2; if (pbr.v2.detail && pbr.v2.detail.texture !== d.name) t.detail = detailOf(pbr.v2.detail, { tex: resolve }); }
      }
    }
    if (metalData || roughData) { t.metalData = metalData; t.roughData = roughData; t.mr = mrTexture(t.width, t.height, metalData, roughData, t.pbr || { metal: 0, rough: 1 }); }
    // height layer: always a normal map; <canvas>_h / derived height only when a bump is asked for
    const spec = meta.bump !== undefined ? normBump(meta.bump) : defBump ? normBump(defBump) : heightData ? normBump(true) : null;
    if (spec && t.width * t.height > 1) { const n = bumpNormal(t, spec); if (n) t.normal = n; }
  };
  return resolve;
}

/** Models registered as greeble pieces (greeble_kind:"<kind>"). */
const greebleKinds = (engine) => Object.fromEntries([...models(engine).values()].filter((m) => typeof m.greeble_kind === 'string').map((m) => [m.greeble_kind, m.name]));
/** The buildModel context of a model (smooth: material lengths in internal units). */
/** E5: a placed ground model built on its own for the place critique (its parts read like a one-model place's). */
export const subBuilder = (engine) => ({
  def: (n) => { try { return getModel(engine, n); } catch { return null; } },
  build: (n) => build(engine, getModel(engine, n), { instances: true, noUnwrap: true }),
});
function buildCtx(engine, def, tex, opts = {}) {
  // (a placed model in a styled project builds as its project resolves it: G1 projectstyle.js)
  return { tex, getModel: (n) => styledDef(engine, getModel(engine, n)), greebleKinds: () => greebleKinds(engine), baked: (n) => loadBaked(modelDir(engine), n), cacheDir: engine.home ? path.join(engine.home, 'cache') : null, ...(def.materials ? { materials: isSmooth(def) ? expandDef(def).materials : def.materials } : {}), ...(opts.sceneCache ? { sceneCache: opts.sceneCache } : {}) };
}
function build(engine, def, opts = {}) {
  // G1: a model in an art_project with a 3D style builds with its "@role" colours resolved, the
  // project bevel on smooth parts without one and the project texel density (the same object back
  // for every other model: nothing changes for them)
  def = styledDef(engine, def);
  const tex = opts.tex || texResolver(engine, opts);
  // unwrap (one atlas for the model): every copy needs its own texels, so no instances / GPU instancing
  const uw = !!def.unwrap && !opts.noUnwrap;
  // scene documents always build instanced (one mesh per placed model); callers that want one mesh get the copies merged below
  const scene = !uw && isScene(def);
  const r = buildModel(def, { ...buildCtx(engine, def, tex, opts), instances: uw ? false : scene || opts.instances });
  // GPU-instanced greebles stay separate only for export (EXT_mesh_gpu_instancing); previews,
  // renders and summaries see them merged
  if (r.gpu && (!opts.keepGpu || uw)) { for (const it of r.gpu) for (const M of it.mats) r.mesh.add(it.mesh.clone().transform(M)); delete r.gpu; }
  if (scene && !opts.instances && r.instances.length) { for (const it of r.instances) r.mesh.add(it.mesh.clone().transform(it.matrix)); r.instances = []; }
  const out = { ...r, tex };
  if (uw) {
    applyUnwrap(engine, def, out, { isSkinned });
    if (out.unwrap && opts.instances) out.unwrap.notes = ['instances off: an unwrapped model has unique texels per copy'];
  }
  return out;
}
/** Variant model for a morph / preview: {model:"other"} or {set:{part:{..}}} patched over def. */
// smooth: the patch is in metres; it is converted to internal units against the same expanded part
// list pixel patches (so assembly sub-parts resolve alike), and a {model} variant is expanded too
const variantOf = (engine, def) => (spec) => {
  if (!isSmooth(def)) return spec.model ? getModel(engine, spec.model) : applyPatch(def, { set: spec.set });
  const xdef = expandDef(def);
  return spec.model ? expandDef(getModel(engine, spec.model)) : applyPatch(xdef, { set: setToInternal(xdef.parts || [], spec.set) });
};

const r4 = (v) => +v.toFixed(3);
const r6 = (v) => +v.toFixed(6);
/** create / update replies: over 64 parts (ship templates) the per-part list becomes counts per type + the heaviest parts; art_model info has every part. */
// plants have their own budgets (detail sets them): the class range advice ("room for greebles") does not apply
const PLANT_VERDICT = 'plant: detail:"low"|"medium"|"high" sets the triangles (parts[i].plant.budget)';
/** Draw-call and instance counts a scene reply warns about (a game budget, not a class range). */
const SCENE_DRAW_CALLS = 150, SCENE_OBJECTS = 3000;
/** Verdict of a scene: its numbers, over when the triangles drawn pass the class budget, advice on draw calls and instances. Never detail (greeble) advice. */
function sceneVerdict(rep, cb) {
  const hi = cb.budget[1], drawn = rep.triangles.drawn, dc = rep.draw_calls.instanced;
  const facts = `${rep.objects} objects, ${drawn} triangles drawn (${rep.triangles.unique} unique), ${dc} draw calls`;
  if (drawn > hi) return `scene: ${facts}: over the ${cb.class} budget by ${drawn - hi} triangles drawn (${Math.round((drawn / hi) * 100)}% of ${hi}); fewer placements, lower-poly models, or zones that stream`;
  const adv = [];
  if (dc > SCENE_DRAW_CALLS) adv.push(`${dc} draw calls is many: share materials between the models (export atlas:true) or merge small pieces`);
  if (rep.objects > SCENE_OBJECTS) adv.push(`${rep.objects} objects is many: repeat / scatter placements are GPU-instanced (one draw per model); split the place into zones that stream`);
  return `scene: ${facts}; within the ${cb.class} budget of ${hi} triangles drawn${adv.length ? `; ${adv.join('; ')}` : ''}`;
}
/**
 * X6: the budget of a composition (two or more placed models, e.g. objects on a ground sheet): each placed model's
 * class budget summed with the model's own class for its own parts. -> {class, budget, level, verdict} | null
 */
function compositionBudget(def, engine, tris) {
  const placed = (def.parts || []).filter((p) => p && p.type === 'model' && !p.hidden && typeof p.model === 'string');
  if (placed.length < 2) return null;
  const own = classSpec(def).triangle_budget;
  let lo = 0, hi = own[1];
  const names = [];
  for (const p of placed) { const d = models(engine).get(p.model); if (!d || !isSmooth(d)) continue; const b = classSpec(d).triangle_budget, n = Math.max(1, p.array?.count ?? 1); lo += b[0] * n; hi += b[1] * n; names.push(p.model); }
  if (!names.length) return null;
  const level = tris > hi ? 'over' : 'within';
  return { class: `composition (${names.length} placed models)`, budget: [lo, hi], level, verdict: `composition of ${placed.length} placed models (${[...new Set(names)].slice(0, 6).join(', ')}): ${tris} triangles ${level === 'over' ? `over the sum of their class budgets (${hi})` : `within the sum of their class budgets (${hi})`}` };
}
function partsBrief(s, name) {
  if (s.scene) { const { parts: _p, ...rest } = s; return rest; } // scenes: placements are listed by name in scene
  if (!Array.isArray(s.parts) || s.parts.length <= 64) return s;
  const types = {};
  for (const p of s.parts) { const t = types[p.type] || (types[p.type] = { parts: 0, triangles: 0 }); t.parts++; t.triangles += p.triangles || 0; }
  const heaviest = [...s.parts].sort((x, y) => (y.triangles || 0) - (x.triangles || 0)).slice(0, 5);
  return { ...s, parts: { count: s.parts.length, types, heaviest, all: `art_model info {name:"${name}"}` } };
}
const WEAR_KEYS = ['wear', 'edges', 'cavity', 'streaks'];
/**
 * X1: which blueprint materials carry wear (their own keys or a library material's defaults) and whether the built parts
 * got it: build_layers plates take it; a build_hull skin takes the role colour only. -> null when no role has wear.
 */
function wearReport(def) {
  const bp = def.blueprint;
  if (!bp || typeof bp !== 'object') return null;
  const roles = {}, settings = (m) => { const s = {}; for (const k of WEAR_KEYS) if (m && Number(m[k]) > 0) s[k] = Number(m[k]); return Object.keys(s).length ? s : null; };
  for (const [role, m] of Object.entries(bp.materials || {})) {
    let spec = m;
    try { if (typeof m === 'string' && Object.hasOwn(MATERIAL_LIBRARY, m)) spec = libMaterial(m); else if (m && typeof m === 'object' && m.lib !== undefined) spec = libMaterial(m.lib, m); } catch { continue; }
    const s = settings(spec);
    if (s) roles[role] = s;
  }
  for (const v of Object.values(bp.views || {})) for (const p of (v && v.paths) || []) if (p && typeof p.material === 'string' && !roles[p.material] && !(bp.materials || {})[p.material] && Object.hasOwn(MATERIAL_LIBRARY, p.material)) { const s = settings(MATERIAL_LIBRARY[p.material]); if (s) roles[p.material] = s; }
  if (!Object.keys(roles).length) return null;
  const parts = (def.parts || []).filter((p) => p && !p.hidden), worn = parts.filter((p) => p.wear !== undefined).length, hulls = parts.filter((p) => p.type === 'build_hull').length;
  return { roles, parts_with_wear: worn, ...(hulls ? { note: `${hulls} build_hull part${hulls > 1 ? 's take' : ' takes'} the role colours only (no wear on the skin); wear shows on build_layers plates` } : !worn ? { note: 'no built part carries wear yet: build_layers applies it' } : {}) };
}
const FX_CARDS = new Set(['fog_card', 'god_ray']);
/** Bounds without the faces of fx cards (fog_card, god_ray): null when there are none, or nothing else. */
function solidBounds(mesh, def) {
  const parts = def.parts || [], isFx = (pi) => pi !== undefined && FX_CARDS.has(parts[pi]?.type);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  let skipped = false, any = false;
  const take = (g, v) => { for (let q = 0; q < 3; q++) { const x = g.pos[v * 3 + q]; if (x < min[q]) min[q] = x; if (x > max[q]) max[q] = x; } any = true; };
  for (const g of mesh.groups.values()) {
    if (!g.faces || !g.faces.length) { for (let v = 0; v < g.pos.length / 3; v++) take(g, v); continue; }
    for (const f of g.faces) { if (isFx(f.pi)) { skipped = true; continue; } for (let v = f.v; v < f.v + f.vc; v++) take(g, v); }
  }
  return skipped && any ? { min, max } : null;
}
function summary(def, built, engine = null, { positions = false } = {}) {
  const stored = def;
  def = expandDef(def);
  const { mesh, parts, origin } = built;
  // X1: haze and light-shaft cards (additive fx) do not count toward the reported size; size_with_fx_m keeps it
  const bAll = mesh.bounds(), bSolid = solidBounds(mesh, def), b = bSolid ?? bAll, gbm = groundlessBounds(mesh), scale = Number(def.scale ?? 32), grid = Number(def.grid ?? 32);
  const size = b.max.map((v, i) => v - b.min[i]);
  const groups = [...mesh.groups.values()];
  const tris = mesh.triangles;
  const warnings = [];
  checkRig(def, built);
  // plant parts have their own budgets (detail): the class verdict counts the other parts only
  const plantTris = (built.parts || []).reduce((t, p) => t + (p.plant ? p.triangles : 0), 0);
  // a scene is judged on what it draws (objects, triangles drawn, draw calls), not on a per-piece detail range
  const scRep = built.scene ? sceneReport(built, stored, { issues: false, ...(engine ? sceneAtlas(engine, stored) : {}) }).summary : null;
  const smooth = isSmooth(def), cb = smooth ? classBudget(def, scRep ? scRep.triangles.drawn : tris - plantTris, { detail: !scRep && !plantTris }) : null;
  if (scRep && cb) cb.verdict = sceneVerdict(scRep, cb);
  // X6: a model that places several models (objects on a ground sheet) is judged against the sum of their budgets
  const comp = smooth && cb && !scRep && engine ? compositionBudget(def, engine, tris) : null;
  if (comp) Object.assign(cb, comp);
  if (smooth) {
    if (cb.level === 'over') warnings.push(scRep ? `${cb.verdict}` : `${tris} triangles: ${cb.verdict} (lower segments, decimate, or a larger class)`);
    const sizeM = size.map((v) => toMetres(def, v));
    const sw = tris ? sizeWarning(def, sizeM) : null;
    if (sw) warnings.push(sw);
    // every other stored length (sockets, offsets, bevels, ...) against the model's size and class
    const lw = tris && !isInternal(stored) ? lengthWarning(stored, sizeM) : null;
    if (lw) warnings.push(lw);
  }
  else if (tris > 20000) warnings.push(`${tris} triangles: heavy for a kit piece (aim < 2000; lower segments/res, fewer ruins)`);
  // livery / clean surface: the export packs the colours into one palette texture, so count draw calls
  if (paletteExport(def)) { const dc = drawCalls(groups); if (dc > 8) warnings.push(`${dc} draw calls on export (${groups.length} materials; plain colours share one palette texture): reuse textures`); }
  else if (groups.length > 8) warnings.push(`${groups.length} materials: reuse textures, or export atlas:true`);
  // ship parts (shipkit.js): livery, anchors, gear stance, value / contrast warnings
  const ship = shipReply(def, (v) => (smooth ? toMetres(def, v) : v), { positions, label: smooth ? ' m' : ' px', mesh });
  warnings.push(...ship.warnings);
  for (const g of groups) if (g.tex.width * g.tex.height > 1 && !g.tex.ctm && (g.tex.width & (g.tex.width - 1) || g.tex.height & (g.tex.height - 1))) { warnings.push(`texture ${g.tex.name} is ${g.tex.width}x${g.tex.height} (not power of two: fine for WebGL2, WebGL1 cannot REPEAT it)`); break; }
  return {
    triangles: tris, parts, materials: groups.map((g) => (g.overlay ? `overlay:${g.tex.name}` : g.tex.name)), origin,
    ...(built.materialMerge ? { material_merge: `${built.materialMerge.before} -> ${built.materialMerge.after} materials: ${built.materialMerge.merged.reduce((n, m) => n + m.from.length, 0)} look-alike wear variants merged into ${built.materialMerge.merged.length} (${MERGE_POLICY}; merge_materials:false keeps them)`, material_merged: built.materialMerge.merged.slice(0, 12).map((m) => `${m.into} <- ${m.from.join(', ')}`) } : {}),
    ...(smooth && wearReport(stored) ? { wear: wearReport(stored) } : {}), // X1: the wear each blueprint material asks for and where it went
    ...(built.baked && (built.baked.ctm_cells || built.baked.overlay_shells) ? { baked: built.baked } : {}),
    // smooth: metres (internal unit fixed at 1/32 m); pixel: px as before
    ...(smooth ? { ...styleReply(def), bounds_m: { min: b.min.map((v) => r6(toMetres(def, v))), max: b.max.map((v) => r6(toMetres(def, v))), size: size.map((v) => r6(toMetres(def, v))) }, size_m: size.map((v) => r6(toMetres(def, v))), ...(gbm ? { bounds_without_ground_m: { min: gbm.min.map((v) => r6(toMetres(def, v))), max: gbm.max.map((v) => r6(toMetres(def, v))) } } : {}), ...(bSolid ? { size_with_fx_m: bAll.max.map((v, i) => r6(toMetres(def, v - bAll.min[i]))) } : {}), size_cells: size.map((v) => r4(v / grid)), grid_m: r6(toMetres(def, grid)), budget: { class: cb.class, triangles: cb.budget, verdict: plantTris && tris === plantTris ? PLANT_VERDICT : plantTris ? `${cb.verdict}; plant parts (${plantTris} triangles) not counted: their budgets are in parts[i].plant` : cb.verdict } }
      : { bounds_px: { min: b.min.map(r4), max: b.max.map(r4), size: size.map(r4) }, size_units: size.map((v) => r4(v / scale)), size_cells: size.map((v) => r4(v / grid)), px_per_unit: scale, grid, style: 'pixel' }),
    ...(built.normals ? { normals: built.normals } : {}), // P1.1 normal pass (smooth)
    ...(built.bevels ? { bevels: built.bevels } : {}), // P1.2: triangles added by bevels, share of the class budget
    ...(warnings.length ? { warnings } : {}),
    ...(ship.block ? { ship: ship.block } : {}),
    ...(rigOf(def, built) ? { rig: rigSummary(def, rigOf(def, built)) } : {}),
    ...(smooth ? exportSockets(def, built) : {}),
    ...(def.skeleton ? { skeleton: skeletonInfo(def) } : {}),
    ...unwrapSummary(def, built),
    ...(built.scene ? { scene: engine ? sceneBrief(sceneRun(engine, stored, { built, want: (r) => r.issues.slice(0, 3) }), stored) : sceneReport(built, stored, { issues: false, ...sceneAtlas(engine, stored) }).summary } : {}),
    ...(built.scene?.spec?.vista ? { vista: `far view set (clouds, skyline, traffic; seed ${built.scene.spec.vista.seed}): preview {name:"${def.name}", env:"pink_dusk"} draws it, with a "vista" shot looking out` } : {}),
  };
}
/**
 * Smooth models: the socket node names the default export writes (exact names, _l / _r or _2 for repeated ones,
 * socket_<name> for one a part already has), so nobody has to export to learn them. {} when there are no sockets.
 */
function exportSockets(def, built) {
  const info = rigOf(def, built), marks = (built.markers || []).filter((k) => k.kind !== 'light' && k.data?.socket);
  if (!(info && info.sockets.length) && !marks.length) return {};
  const taken = new Map((info ? info.nodes.map((n) => n.name) : [def.name]).map((n) => [n, 'part']));
  const names = [], notes = [];
  if (info && info.sockets.length) {
    const r = resolveSocketNames(info.sockets.map((s) => ({ key: s.key, exact: s.exact, x: s.world[0] })), 'smooth', taken);
    names.push(...r.names); notes.push(...r.notes);
    for (const n of r.names) taken.set(n, 'node');
  }
  if (marks.length) {
    const r = resolveSocketNames(marks.map((k) => ({ key: String(k.data.socket), exact: k.data.exact === true, x: k.pos[0], instance: k.instance ? `${k.instance}_${k.part}` : undefined })), 'smooth', taken);
    names.push(...r.names); notes.push(...r.notes);
  }
  return { export_sockets: names, ...(notes.length ? { export_sockets_note: notes.join('; ') } : {}) };
}
/** Rig node tree of a built model (cached on the build), or null for plain models. */
function rigOf(def, built, force = false) {
  const k = force ? '_rigF' : '_rig';
  if (built[k] === undefined) built[k] = rigInfo(def, built, force) || (force ? null : false);
  return built[k] || null;
}
/** Stored poses and clips must resolve against the current nodes (a removed part would only fail at export). */
function checkRig(def, built) {
  if (!def.poses && !def.clips) return;
  const info = rigOf(def, built, true);
  const fix = 'remove or replace it with poses/clips:{<name>:null|{..}}';
  for (const [n, p] of Object.entries(def.poses || {})) {
    try { resolveOffsets(def, info, { parts: p?.parts }); } catch (e) { throw new Error(`pose "${n}": ${e.message} (${fix})`); }
  }
  for (const [n, c] of Object.entries(def.clips || {})) {
    try { clipKeys(def, info, c); } catch (e) { throw new Error(`clip "${n}": ${e.message} (${fix})`); }
  }
}
const groupsOf = (mesh) => [...mesh.groups.values()].filter((g) => g.idx.length);
const MATERIAL_PRESETS_LIST = Object.fromEntries(['painted_metal', 'bare_metal', 'rubber', 'plastic', 'glass', 'emissive_panel', 'fabric'].map((k) => [k, 1]));

/** Poses of a clip at n evenly spaced times: [{time, pose: Map node -> local TRS}], frame ms. */
function clipSamples(def, info, clipName, n, fps) {
  const clip = (def.clips || {})[clipName];
  if (!clip) throw new Error(`unknown clip "${clipName}" (clips: ${Object.keys(def.clips || {}).join(', ') || 'none'}; add one with art_model animate)`);
  const ck = clipKeys(def, info, clip);
  const count = Math.max(1, Math.min(240, Math.round(Number(n ?? Math.max(1, Math.round(ck.duration * (fps ?? 15)) + (ck.loop ? 0 : 1))))));
  const step = ck.loop ? ck.duration / count : count > 1 ? ck.duration / (count - 1) : 0;
  const out = [];
  for (let i = 0; i < count; i++) { const time = i * step; out.push({ time, pose: sampleClip(info, ck, time) }); }
  return { samples: out, ms: Math.max(10, Math.round((ck.loop ? ck.duration / count : step || ck.duration || 0.1) * 1000)), loop: ck.loop, duration: ck.duration };
}

/**
 * hide / only in a place preview: the model's parts filtered by name (a part and its children), as a mesh; null when the call has neither.
 * Same rule as the posed previews (rigOf + posedWorld), so the names are the part names of the model.
 */
export function placeFilter(def, built, a) {
  for (const k of ['only', 'hide']) if (a[k] !== undefined && a[k] !== null && !Array.isArray(a[k])) throw new Error(`${k} must be a list of part names (e.g. ${k}:["roof"])`);
  if (!(a.only && a.only.length) && !(a.hide && a.hide.length)) return null;
  const info = rigOf(def, built, true);
  return posedWorld(info, resolveOffsets(def, info, {}), { only: a.only, hide: a.hide }).mesh;
}

/** Builder of one scale figure of height h (px) for the place previews (never stored, never exported). */
const figureBuilder = (engine) => (h) => build(engine, figureDef(h)).mesh;

function previewImage(engine, def, a) {
  const smooth = isSmooth(def);
  def = expandDef(def);
  if (wantsPlace(a)) placeGuard(a);
  const t0 = performance.now();
  let built = build(engine, def, a.bump !== undefined ? { bump: a.bump } : {});
  if (a.damage !== undefined && a.damage !== null) {
    // a damage state is a static mesh: no channel / skinned pose on top of it
    if (a.channel !== undefined || (isSkinned(def) && (a.clip !== undefined || a.pose !== undefined || a.bones || a.morph))) throw new Error('damage previews one static state: drop channel / clip / pose, or drop damage');
    built = damagedBuilt(def, built, a.damage);
  }
  if (a.channel !== undefined) {
    const posing = a.pose !== undefined || a.bones || a.morph || a.parts;
    if (a.clip !== undefined) throw new Error('channel previews one pose: pass pose / bones (skinned) instead of clip, or drop channel for the clip contact sheet');
    if (posing && !isSkinned(def)) throw new Error('channel with pose / parts / morph is available on skinned models only: preview the channel at rest, or drop channel for the posed preview');
    if (!posing) return channelPreview(def, built, a);
    // skinned: the channel on the deformed (posed) mesh
    const { S, sk } = skinnedOf(skinCtx(BASE, engine, built), def, built);
    const ss = skinSamples(S, sk, { ...a, frames: 1 });
    return { ...channelPreview(def, { ...built, mesh: skinPosed(S, sk, ss.samples[0].state).mesh }, a), pose: a.pose ?? null, skinned: true };
  }
  if (isSkinned(def) && (a.clip !== undefined || a.pose !== undefined || a.bones || a.morph)) {
    // skinned: deformed mesh (LBS) for a pose, or a contact sheet of a skeleton clip
    const { S, sk } = skinnedOf(skinCtx(BASE, engine, built), def, built);
    const ss = skinSamples(S, sk, { ...a, frames: a.frames ?? (a.clip !== undefined ? 6 : 1) });
    const posed = ss.samples.map((s) => skinPosed(S, sk, s.state).mesh);
    if (a.clip !== undefined) {
      const SZ = Math.max(32, Math.min(512, Math.round(a.size ?? 192)));
      const fit = [];
      for (const m of posed) { const b = m.bounds(); for (const x of [b.min[0], b.max[0]]) for (const y of [b.min[1], b.max[1]]) for (const z of [b.min[2], b.max[2]]) fit.push([x, y, z]); }
      const cam = makeCamera(a.view ?? 'side', SZ, SZ, fit, { fov: a.fov });
      const items = posed.map((m, i) => ({ img: renderCamera(groupsOf(m), cam, SZ, SZ), label: `t=${ss.samples[i].time.toFixed(2)}s` }));
      const img = packImages(items, { labels: true, checker: false, columns: Math.min(items.length, a.columns ?? 3) });
      return { image: encodePNG(img.width, img.height, img.data), clip: a.clip, view: cam.label, frames: ss.samples.map((s) => +s.time.toFixed(3)), triangles: posed[0].triangles, skinned: true, ms: Math.round(performance.now() - t0) };
    }
    const img = renderViews(groupsOf(posed[0]), { views: a.views || (a.view ? [a.view] : undefined), size: a.size ?? (a.views?.length === 1 || a.view ? 384 : 192) });
    return { image: encodePNG(img.width, img.height, img.data), pose: a.pose ?? null, views: img.views, triangles: posed[0].triangles, skinned: true, ms: Math.round(performance.now() - t0) };
  }
  const render = a.mood ? moodOpts(built.markers, a.mood) : undefined;
  // a posed preview bakes its own AO (ao + pose), so previewExtras only takes ao without a pose
  const posedAO = a.ao && a.clip === undefined && (a.pose !== undefined || a.parts) && a.lod === undefined && !a.morph;
  const ex = posedAO ? null : previewExtras(def, built, a, { variantDef: variantOf(engine, def), buildDef: (d) => build(engine, d, { tex: built.tex }), render });
  if (ex) return ex;
  if (a.clip !== undefined || a.pose !== undefined || a.parts) {
    const info = rigOf(def, built, true);
    const filter = { only: a.only, hide: a.hide };
    if (a.clip !== undefined) {
      // contact sheet of the clip from one view
      const { samples } = clipSamples(def, info, a.clip, a.frames ?? 6);
      const S = Math.max(32, Math.min(512, Math.round(a.size ?? 192)));
      const posed = samples.map((s) => posedWorld(info, s.pose, filter));
      const full = samples.map((s) => (a.only || a.hide ? posedWorld(info, s.pose) : null));
      const fit = [];
      posed.forEach((p, i) => { const b = (full[i] || p).mesh.bounds(); for (const x of [b.min[0], b.max[0]]) for (const y of [b.min[1], b.max[1]]) for (const z of [b.min[2], b.max[2]]) fit.push([x, y, z]); });
      const view = a.view ?? (a.views && a.views.length === 1 ? a.views[0] : 'side');
      const cam = makeCamera(view, S, S, fit, { fov: a.fov });
      const items = posed.map((p, i) => ({ img: renderCamera(groupsOf(p.mesh), cam, S, S), label: `t=${samples[i].time.toFixed(2)}s` }));
      const img = packImages(items, { labels: true, checker: false, columns: Math.min(items.length, a.columns ?? 3) });
      return { image: encodePNG(img.width, img.height, img.data), clip: a.clip, view: cam.label, frames: samples.map((s) => +s.time.toFixed(3)), triangles: built.mesh.triangles, ms: Math.round(performance.now() - t0) };
    }
    const { mesh } = posedWorld(info, resolveOffsets(def, info, { pose: a.pose, parts: a.parts }), filter);
    const aoInfo = posedAO ? bakeAO([{ meshes: [mesh] }], a.ao === true ? {} : a.ao).stats : null;
    if (a.view !== undefined && (a.view === 'fp' || (typeof a.view === 'object' && a.view.pos))) {
      const S = Math.max(32, Math.min(1024, Math.round(a.size ?? 384)));
      const img = renderCamera(groupsOf(mesh), makeCamera(a.view, S, S, [], { fov: a.fov }), S, S);
      return { image: encodePNG(img.width, img.height, img.data), pose: a.pose ?? null, views: [{ view: 'fp', pixels: img.drawn }], triangles: mesh.triangles, ms: Math.round(performance.now() - t0) };
    }
    const img = renderViews(groupsOf(mesh), { views: a.views || (a.view ? [a.view] : undefined), size: a.size ?? (a.views?.length === 1 || a.view ? 384 : 192), ...(render ? { render } : {}) });
    return { image: encodePNG(img.width, img.height, img.data), pose: a.pose ?? null, views: img.views, triangles: mesh.triangles, ...(aoInfo ? { ao: aoInfo } : {}), ms: Math.round(performance.now() - t0) };
  }
  const groups = [...built.mesh.groups.values()].filter((g) => g.idx.length);
  if (wantsPlace(a)) {
    // shots, fog, a camera-following sky, a scale figure (src/placeview.js); the three.js preview takes the same plan
    const ppm = Number(def.scale ?? 32);
    const filtered = placeFilter(def, built, a), pg = filtered ? groupsOf(filtered) : groups;
    const P = placeSetup(pg, built.markers || [], a, { ppm, smooth, buildFigure: figureBuilder(engine) });
    // INT4: size:[w,h] / width + height / aspect (a fitted camera with a set or env) keeps its frame; only the size is read here
    const wh = previewViewOpts({ size: a.size, width: a.width, height: a.height, aspect: a.aspect }, {}).size;
    const r = renderPlaceSoftware(pg, P, { size: wh ?? placeSize(a), render, views: placeViews(a), ppm });
    return { image: r.image, views: r.views, triangles: filtered ? filtered.triangles : built.mesh.triangles, ...P.info, ms: Math.round(performance.now() - t0) };
  }
  const vo = previewViewOpts(a, { partBounds: built.partBounds, parts: def.parts });
  const img = renderViews(groups, { views: a.views ?? (a.view !== undefined ? [a.view] : undefined), size: vo.size ?? (Array.isArray(a.size) ? undefined : a.size) ?? (a.views?.length === 1 || a.view !== undefined ? 384 : 192), ...(vo.size && (a.views ?? [a.view]).length === 1 ? { labels: false } : {}), ...(vo.bounds ? { bounds: vo.bounds } : {}), ...(render ? { render } : {}) });
  return { image: encodePNG(img.width, img.height, img.data), views: img.views, triangles: built.mesh.triangles, ...(vo.notes.length ? { notes: vo.notes } : {}), ms: Math.round(performance.now() - t0) };
}

// ---------- sprite renders: quantize, dither, outline ----------
function quantizeFrames(images, W, pal, dither, strength = 1) {
  const spread = 40 * strength, cache = new Map();
  for (const d of images) for (let i = 0; i < d.length; i += 4) {
    if (!d[i + 3]) continue;
    const px = (i / 4) % W, py = Math.floor(i / 4 / W);
    const off = dither ? ((BAYER4[py & 3][px & 3] + 0.5) / 16 - 0.5) * spread : 0;
    const r = d[i] + off, g = d[i + 1] + off, b = d[i + 2] + off;
    const key = `${Math.round(r)},${Math.round(g)},${Math.round(b)}`;
    let best = cache.get(key);
    if (!best) {
      let bd = Infinity;
      for (const p of pal) {
        const rm = (r + p[0]) / 2;
        const dd = (2 + rm / 256) * (r - p[0]) ** 2 + 4 * (g - p[1]) ** 2 + (2 + (255 - rm) / 256) * (b - p[2]) ** 2;
        if (dd < bd) { bd = dd; best = p; }
      }
      cache.set(key, best);
    }
    d[i] = best[0]; d[i + 1] = best[1]; d[i + 2] = best[2];
  }
}
function outlineFrame(d, W, H, c) {
  const solid = (x, y) => x >= 0 && y >= 0 && x < W && y < H && d[(y * W + x) * 4 + 3] >= 128;
  const add = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!d[(y * W + x) * 4 + 3] && (solid(x - 1, y) || solid(x + 1, y) || solid(x, y - 1) || solid(x, y + 1))) add.push((y * W + x) * 4);
  for (const o of add) d.set([c[0], c[1], c[2], c[3] ?? 255], o);
}
/** [from, to, step] | number -> list of angles (inclusive). */
function range(v, name) {
  if (v === undefined || v === null) return [0];
  if (typeof v === 'number') return [v];
  if (!Array.isArray(v) || v.length < 2 || v.some((x) => !Number.isFinite(Number(x)))) throw new Error(`sweep.${name} must be a number or [from, to, step] degrees`);
  const [a, b] = v.map(Number), st = Math.abs(Number(v[2] ?? (b - a))) || 1, out = [];
  const dir = b >= a ? 1 : -1;
  for (let x = a; dir > 0 ? x <= b + 1e-9 : x >= b - 1e-9; x += dir * st) { out.push(+x.toFixed(6)); if (out.length > 400) throw new Error('sweep: too many angles (max 400)'); }
  return out;
}
/** Put n frames into a canvas under an animation tag (replace the tag's frames, reuse a blank canvas, or append). */
function placeFrames(engine, outName, FW, FH, tag, imgs, { durations, loop, project, label, source, meta }) {
  let out = engine.docs.get(outName);
  if (out) {
    if (out.width !== FW || (out.frameHeight || out.height) !== FH) throw new Error(`canvas "${outName}" frames are ${out.width}x${out.frameHeight || out.height}, the render is ${FW}x${FH} (pass size:[${out.width},${out.frameHeight || out.height}] or another canvas)`);
    out.checkpoint(`model render ${tag}`);
    if (!out.frameHeight) out.frameHeight = FH;
  } else {
    out = new Doc({ name: outName, width: FW, height: FH, frameHeight: FH });
    if (project) out.project = project;
    out.meta = {};
    out._fresh = true;
    engine.attach(out);
  }
  const n = imgs.length;
  let start;
  const old = out.animations[tag];
  const blankSingle = out.frames === 1 && !Object.keys(out.animations).length && !out.layers.some((l) => l.data.some((v, i) => i % 4 === 3 && v));
  if (old) {
    const sorted = [...old.frames].sort((x, y) => x - y);
    const contiguous = sorted.every((f, i) => f === sorted[0] + i) && new Set(old.frames).size === old.frames.length;
    if (contiguous && sorted.length === n) start = sorted[0];
    else {
      const keep = [...Array(out.frames).keys()].filter((f) => !old.frames.includes(f));
      delete out.animations[tag];
      out.reorderFrames(keep.length ? keep : [-1]);
      if (!keep.length) { start = 0; out.reorderFrames([...Array(n).fill(-1)]); }
    }
  }
  if (start === undefined) {
    const total = (blankSingle ? 0 : out.frames) + n;
    if (total * FH > MAX_SIZE) throw new Error(`canvas "${outName}" would hold ${total} frames of ${FH}px (${total * FH}px tall, max ${MAX_SIZE}): render into another canvas, fewer frames or a smaller size`);
    if (blankSingle) { out.reorderFrames(Array(n).fill(-1)); start = 0; }
    else { start = out.frames; out.reorderFrames([...Array(out.frames).keys(), ...Array(n).fill(-1)]); }
  }
  let layer = out.layers.find((l) => l.name === 'render');
  if (!layer) { layer = out.layers[0]; if (out._fresh) layer.name = 'render'; }
  delete out._fresh;
  imgs.forEach((img, i) => layer.data.set(img, (start + i) * FW * FH * 4));
  out.setAnimation(tag, { from: start, to: start + n - 1, durations, loop });
  out.meta = { ...(out.meta || {}), ...meta, anchors: { ...(out.meta?.anchors || {}), ...(meta.anchors || {}) } };
  out.touch?.();
  engine.changed(out, { op: 'model', source, label, structural: true });
  return { out, start };
}

/**
 * The palette atlas by default (shipkit.js paletteExport): a livery / clean-surface ship, or a scene that places one
 * (model parts, in groups too), so a scene of ships exports opaque + glass like the ship itself.
 */
function paletteOf(engine, def) {
  if (paletteExport(def)) return true;
  if (!def.scene) return false;
  const seen = new Set();
  const walk = (parts) => (parts || []).some((p) => {
    if (p?.type === 'group') return walk(p.parts);
    if (p?.type !== 'model' || typeof p.model !== 'string' || seen.has(p.model)) return false;
    seen.add(p.model);
    try { return paletteExport(getModel(engine, p.model)); } catch { return false; }
  });
  return walk(def.parts);
}
/** Atlas options of a scene's draw-call estimate: what its export does (atlas: the export arg, else paletteOf; palette: the project's). */
function sceneAtlas(engine, def, arg) {
  const atlas = arg === undefined ? paletteOf(engine, def) : !!arg;
  return atlas ? { atlas, palette: atlasPalette(engine, def).palette ?? null } : {};
}
/** Model-level options kept on create/update (besides name and parts). */
export const MODEL_KEYS = ['style', 'class', 'texel_density', 'grid', 'scale', 'origin', 'notes', 'project', 'overlays', 'uv_origin', 'rig', 'sockets', 'poses', 'clips', 'weapon', 'arms', 'merge', 'morphs', 'cull', 'greeble_kind', 'fp', 'skeleton', 'skin', 'materials', 'melee', 'damage', 'fracture', 'unwrap', 'normals', 'crease', 'scene', 'livery', 'surface', 'blueprint', 'facet_tone', 'presentation', 'merge_materials', 'refs', 'refs_history'];
/**
 * unwrap on create / update: validated early, stored without the action-only keys. create without
 * unwrap stores the default (new models get one atlas); unwrap:false is stored (per-part textures);
 * null on update removes the key.
 */
const withUnwrap = (a, create = false, prev = null) => {
  if (a.unwrap === undefined || a.unwrap === null) return create ? { ...a, unwrap: defaultUnwrap() } : a;
  if (a.unwrap === false) return a;
  // one check for create / update and the unwrap action (smooth: metres, messages in metres)
  const st = Object.fromEntries(['style', 'class', 'texel_density'].map((k) => [k, a[k] !== undefined ? a[k] : prev?.[k]]).filter(([, v]) => v !== undefined));
  unwrapOpts(st, a.unwrap);
  return { ...a, unwrap: storedUnwrap(a.unwrap) };
};
/** Automatic unwrap (create / update / preview / render / export); see uvAuto. */
const autoUnwrap = uvAuto({ getModel, saveModel, build, isSkinned });
/** The model def with a current atlas (re-baked when the geometry or a part texture changed). */
const freshDef = (engine, def, source) => (def.unwrap ? autoUnwrap(engine, def, source)?.built ? getModel(engine, def.name) : def : def);

/** Part index from a number or a part name. */
function partIndex(parts, k, what) {
  if (/^\d+$/.test(String(k))) return Number(k);
  const i = parts.findIndex((p) => p && (p.name === k || p.id === k));
  if (i < 0) throw new Error(`${what}: no part ${JSON.stringify(k)} (indices 0..${parts.length - 1} or part names: ${parts.filter((p) => p?.name).map((p) => p.name).join(', ') || 'none'})`);
  return i;
}

function applyPatch(def, a) {
  let parts = a.parts !== undefined ? [...a.parts] : [...def.parts];
  // scene documents: set / remove by placement, group or scatter name, anywhere in the groups (src/scene/edit.js)
  const sdef = { ...def, ...(a.scene !== undefined ? { scene: a.scene ?? undefined } : {}), parts };
  if (isScene(sdef) && (a.set || a.remove)) {
    // numbers = top-level indices; a plain part's own name / id stays a top-level edit; every other key is a scene name
    const notes = [], top = (k) => /^\d+$/.test(String(k)) || (!sceneKnows({ ...sdef, parts }, k) && parts.some((p) => p && (p.name === k || p.id === k)));
    if (a.set) for (const [k, patch] of Object.entries(a.set)) if (!top(k)) { parts = sceneSet(sdef, parts, k, patch, notes); delete (a = { ...a, set: { ...a.set } }).set[k]; }
    if (a.remove) { const rest = [], named = []; for (const k of a.remove) (top(k) ? rest : named).push(k); if (named.length) parts = sceneRemoveAll(sdef, parts, named, notes); a = { ...a, remove: rest };
      // Z3 (X4): removing every object used to end in "model needs parts"; say what to do instead
      if (named.length && !parts.length && !(Array.isArray(a.add) && a.add.length)) throw new Error(`remove: that takes every object out of "${def.name}" and a scene needs at least one part. Keep one (the ground), or replace them in the same call: update {name, remove:[..], add:[{type:"model", model, name, at}]}; to drop the whole scene: art_model {action:"delete", name:${JSON.stringify(def.name)}}. Nothing was changed.`); }
    if (notes.length) PATCH_NOTES.push(...notes);
  }
  if (a.set) for (const [k, patch] of Object.entries(a.set)) {
    const i = partIndex(parts, k, 'set');
    if (!parts[i]) throw new Error(`set: no part ${i} (have 0..${parts.length - 1})`);
    if (patch === null) { parts[i] = null; continue; }
    const p = { ...parts[i] };
    // X10 item 2: a list field (a cloth's marks, a part's decals) patched by an object keyed by item id or index merges those items
    for (const [f, v] of Object.entries(patch)) if (v === null) delete p[f]; else if (isListPatch(p[f], v)) p[f] = patchList(p[f], v, `set.${k}.${f}`); else p[f] = v;
    parts[i] = p;
  }
  if (a.remove) for (const i of [...a.remove].map((k) => partIndex(parts, k, 'remove')).sort((x, y) => y - x)) { if (!parts[i]) throw new Error(`remove: no part ${i}`); parts.splice(i, 1); }
  if (a.add) parts.push(...[].concat(a.add));
  const next = { ...def, parts: parts.filter(Boolean) };
  for (const k of MODEL_KEYS) if (a[k] !== undefined) { if (a[k] === null) delete next[k]; else next[k] = a[k]; }
  // scene:{..} on update merges key by key (paths / regions / zones / ground / seed; null removes one)
  if (a.scene && typeof a.scene === 'object' && def.scene && typeof def.scene === 'object') next.scene = Object.fromEntries(Object.entries({ ...def.scene, ...a.scene }).filter(([, v]) => v !== null));
  return next;
}
/** Notes of the last scene patch (applyPatch), read by model_update. */
const PATCH_NOTES = [];

// ---------- scene checks: every printed fix is checked in memory first; results cached by content ----------
const SCENE_CHECK_VERSION = 'e1.3+e8.2'; // e1.3: scatter prefers walk surfaces (F1); e8: check fixes never move an object further than a designer would
const SCENE_CHECKS = new Map(); // model name -> {hash, rep, done}
/** Content hash of a scene: its definition and every model it places (recursively). */
function sceneHash(engine, def) {
  const h = crypto.createHash('sha1');
  h.update(SCENE_CHECK_VERSION); h.update(JSON.stringify(def));
  const seen = new Set();
  const walk = (parts) => {
    for (const p of parts || []) {
      if (!p || typeof p !== 'object') continue;
      const names = [p.model, ...(p.models && typeof p.models === 'object' ? (Array.isArray(p.models) ? p.models : Object.keys(p.models)) : []), ...Object.values(p.overrides || {}).map((o) => o && o.model)];
      for (const n of names) {
        if (typeof n !== 'string' || seen.has(n)) continue;
        seen.add(n);
        const sub = models(engine).get(n) ?? plantVariant(n, (x) => models(engine).get(x));
        h.update(`|${n}|${sub ? JSON.stringify(sub) : '?'}`);
        if (sub) walk(sub.parts);
      }
      if (Array.isArray(p.parts)) walk(p.parts);
    }
  };
  walk(def.parts);
  return h.digest('hex');
}
const sceneCacheFile = (engine, name) => path.join(engine.home, 'cache', 'scene-check', `${name}.json`);
/**
 * The scene report of a stored definition with the fixes of the issues want(rep) settled (each applied
 * in memory and re-checked). Cached in memory and on disk by content hash, so check pages and repeated
 * checks never rebuild an unchanged scene.
 */
function sceneRun(engine, def, { built = null, want = (r) => r.issues.slice(0, 3) } = {}) {
  const hash = sceneHash(engine, def);
  let ent = SCENE_CHECKS.get(def.name);
  if (!ent || ent.hash !== hash) {
    ent = null;
    try { const d = JSON.parse(fs.readFileSync(sceneCacheFile(engine, def.name), 'utf8')); if (d.hash === hash) ent = { hash, rep: d.rep, done: new Map(d.done) }; } catch { /* none */ }
  }
  const cache = new Map();
  let fresh = false;
  if (!ent) {
    built = built || build(engine, def, { instances: true, sceneCache: cache });
    ent = { hash, rep: sceneReport(built, def, { full: true, ...sceneAtlas(engine, def) }), done: new Map() };
    fresh = true;
  }
  const list = want(ent.rep);
  const open = list.filter((x) => x.cands && !ent.done.has(x.key));
  if (open.length) {
    const tex = texResolver(engine, {});
    const ctx = (d) => ({ ...buildCtx(engine, d, tex, { sceneCache: cache }), instances: true });
    const S0 = built ? built.scene : sceneExpand(def, ctx(def));
    const before = sceneState(S0, def);
    const expand = (fix) => { const n = PATCH_NOTES.length; try { const d = applyPatch(def, fix); return sceneExpand(d, ctx(d)); } finally { PATCH_NOTES.length = n; } };
    settleFixes(list, def, before, expand, ent.done);
  } else settleFixes(list, def, null, null, ent.done);
  SCENE_CHECKS.set(def.name, ent);
  if (fresh || open.length) {
    try { fs.mkdirSync(path.dirname(sceneCacheFile(engine, def.name)), { recursive: true }); fs.writeFileSync(sceneCacheFile(engine, def.name), JSON.stringify({ hash, rep: ent.rep, done: [...ent.done] })); } catch { /* the cache is optional */ }
  }
  return ent.rep;
}
// ---------- E8: the place critique (art_asset critique on a scene, src/scene/critique/), cached by content ----------
const PLACE_CRITIQUES = new Map(); // model name -> {hash, res}
const critiqueCacheFile = (engine, name) => path.join(engine.home, 'cache', 'scene-critique', `${name}.json`);
/** art_asset critique {name, offset?, plan?} on a scene: a page of the critique (the plan image with plan:true). */
function placeCritiqueRun(engine, def, a = {}) {
  const P0 = projectOf(engine, def);
  // (the library names too: the constructive fixes pick plants, lamps, benches and landmarks from it)
  const hash = `${CRITIQUE_VERSION}|${sceneHash(engine, def)}|${P0 ? JSON.stringify(P0.style) : ''}|${[...models(engine).keys()].sort().join(',')}`;
  let res = null;
  const mem = PLACE_CRITIQUES.get(def.name);
  if (mem && mem.hash === hash) res = mem.res;
  if (!res && !a.plan) { try { const d = JSON.parse(fs.readFileSync(critiqueCacheFile(engine, def.name), 'utf8')); if (d.hash === hash) res = d.res; } catch { /* none */ } }
  const upm = unitsPerMetre(def);
  if (res && a.scoreOnly) return res.score;
  if (!res || a.plan) {
    const cache = new Map();
    const built = build(engine, def, { instances: true, sceneCache: cache });
    // (the first three hard issues with their fixes settled, as art_model check prints them: the critique tells a
    // fixable check from one that needs a hand edit)
    const rep = sceneRun(engine, def, { built });
    const hardTop = (rep.issues || []).slice(0, 3).map((x) => ({ issue: x.issue, a: x.a ?? x.name ?? null, b: x.b ?? null, depth_m: x.depth_m ?? null, fix: !!x.fix, hint: x.hint ?? null }));
    const tex = texResolver(engine, {});
    const ctx = (d) => ({ ...buildCtx(engine, d, tex, { sceneCache: cache }), instances: true });
    const before = sceneState(built.scene, def);
    const expandFix = (fix) => { const n = PATCH_NOTES.length; try { const d = applyPatch(def, fix); return { S: sceneExpand(d, ctx(d)), def: d }; } finally { PATCH_NOTES.length = n; } };
    // (a one-model place is edited on its parts: the model is built again, root parts included)
    const rebuild = (fix) => { const n = PATCH_NOTES.length; try { const d = applyPatch(def, fix); return { built: build(engine, d, { instances: true, sceneCache: new Map() }), def: d }; } finally { PATCH_NOTES.length = n; } };
    const full = placeCritique({ built, def, style: P0 ? P0.style : null, variants: (n) => { try { return variantCount(getModel(engine, n)); } catch { return 1; } }, hard: rep.summary.issues, hardTop, library: [...models(engine).values()].map((d) => ({ name: d.name, class: d.class ?? null, scene: isScene(d), ...(d.archetype?.id ? { archetype: d.archetype.id } : {}) })), ...(a.scoreOnly ? {} : { expandFix, rebuild }), subBuild: subBuilder(engine), checkClean: (S2, fix, mayLose) => fixClean(before, S2, def, fix, mayLose) });
    if (a.scoreOnly) return full.score; // (E5 dress: the score alone, no fixes verified, nothing cached)
    const { _views, ...keep } = full;
    res = JSON.parse(JSON.stringify(keep));
    PLACE_CRITIQUES.set(def.name, { hash, res });
    try { fs.mkdirSync(path.dirname(critiqueCacheFile(engine, def.name)), { recursive: true }); fs.writeFileSync(critiqueCacheFile(engine, def.name), JSON.stringify({ hash, res })); } catch { /* the cache is optional */ }
    if (a.plan) { const img = placePlanImage(full, 512); return { ...placePage(res, def, upm, a.offset), image: encodePNG(img.width, img.height, img.data) }; }
  }
  return placePage(res, def, upm, a.offset);
}
const UPDATE_KEYS = new Set([...MODEL_KEYS, 'name', 'action', 'parts', 'set', 'add', 'remove', 'undo', 'overwrite', 'unwrap', 'template', 'source', 'reply']);

/** create {template}: the template's parts/sockets/poses/clips, then the caller's overrides. */
function fromTemplate(a) {
  const make = MODEL_TEMPLATES[a.template];
  if (!make) throw new Error(`unknown template "${a.template}" (templates: ${Object.keys(MODEL_TEMPLATES).join(', ')})`);
  if (a.parts !== undefined) throw new Error('template: change the template parts with set:{<part name>:{..}}, add:[..] and remove:[names] (parts replaces nothing here)');
  const t = make(a);
  const base = { name: a.name, parts: t.parts, sockets: t.sockets, poses: t.poses, clips: t.clips, notes: t.notes, ...(t.weapon ? { weapon: t.weapon } : {}), ...(t.melee ? { melee: t.melee, scale: t.scale, grid: t.grid } : {}) };
  const merged = applyPatch(base, { set: a.set, add: a.add, remove: a.remove });
  for (const k of ['sockets', 'poses', 'clips']) if (a[k] !== undefined && a[k] !== null) {
    merged[k] = { ...(merged[k] || {}) };
    for (const [n, v] of Object.entries(a[k])) { if (v === null) delete merged[k][n]; else merged[k][n] = v; }
    if (!Object.keys(merged[k]).length) delete merged[k];
  }
  for (const k of ['sockets', 'poses', 'clips']) if (merged[k] === undefined) delete merged[k];
  return merged;
}

/** CTM tilesets used by a built model (for the runtime json next to the .glb). */
function ctmUsed(built) {
  const out = {};
  const scan = (mesh) => { for (const g of mesh.groups.values()) if (g.tex.ctm) out[g.tex.canvas] = { ...g.tex.ctm, atlas: `${g.tex.canvas}.png`, atlas_size: [g.tex.width, g.tex.height] }; };
  scan(built.mesh);
  for (const it of built.instances) scan(it.mesh);
  return out;
}

export const MODEL_OPS = {
  ...BLUEPRINT_OPS, // W3: blueprint, build_layers, linework (src/blueprintops.js)
  ...FIGURE_OPS, // O1: figure (src/figureops.js)
  ...PLACE_OPS, // P1: build_place from a place plan (src/place/ops.js)
  /**
   * Connected-texture tileset (OptiFine/Continuity CTM) as a new canvas: atlas + meta.ctm.
   * Faces textured with it are baked per world cell from their neighbours (all pieces).
   */
  model_ctm(a, source) {
    const o = { ...(a.ctm || {}), ...a };
    const method = o.method || 'full';
    if (!CTM_METHODS.includes(method)) throw new Error(`method must be one of ${CTM_METHODS.join(', ')}`);
    const tex = texResolver(this);
    const img = (r) => (r === undefined || r === null ? null : tex(r));
    const base = img(o.base), template = img(o.template), overlay = img(o.overlay);
    const variants = o.variants ? [].concat(o.variants).map(img) : null;
    const firstVariant = o.variants ? [].concat(o.variants)[0] : undefined;
    const baseName = o.base ?? (method === 'random' ? (typeof firstVariant === 'string' ? firstVariant : firstVariant?.canvas) : undefined);
    const name = o.canvas || o.new_name || o.name || `${baseName || o.template || o.overlay}_${method.replace('+', '_')}`;
    if (!NAME_RE.test(name)) throw new Error('ctm output canvas name must be 1-64 chars of letters, digits, _ - .');
    if (this.docs.has(name) && !o.overwrite) throw new Error(`Canvas "${name}" exists (pass overwrite: true to rebuild the tileset)`);
    const border = o.border ? { ...o.border } : undefined;
    if (border) for (const k of ['color', 'light', 'dark']) if (border[k] !== undefined) { const c = parseColor(border[k]); border[k] = [c[0], c[1], c[2], c[3] ?? 255]; }
    const r = generateCTM({ method, base, template, overlay, variants, tile: o.tile, border, connect: o.connect, weights: o.weights, seed: o.seed, creep: o.creep });
    const meta = { ...r.meta, base: baseName ?? null };
    if (method === 'overlay') meta.from = o.from ?? null;
    const d = new Doc({ name, width: r.width, height: r.height });
    d.layers[0].data.set(r.data);
    d.meta = { ctm: meta, build: false };
    this.attach(d);
    this.changed(d, { op: 'ctm', source, label: `ctm ${method} tileset`, structural: true });
    return {
      canvas: name, size: `${r.width}x${r.height}`, method, tile: meta.tile, tiles: meta.count, order: meta.order, connect: meta.connect,
      use: method === 'overlay'
        ? `overlays:[{texture:"${name}", from:"<canvas or ctm_tag that creeps in>"}] on the receiving parts`
        : `texture:"${name}" on floor/wall/box parts (world-tiled faces); touching same-${meta.connect} faces connect across pieces`,
    };
  },
  model_create(a0, source) {
    // scenes: placed models stay instanced (no one-atlas unwrap); smooth scenes are sized as structures
    if (isScene(a0)) a0 = { unwrap: false, ...(a0.style === 'smooth' && a0.class === undefined ? { class: 'structure' } : {}), ...a0 };
    // plants (E4): ramp-shaded and instanced, so no one-atlas unwrap; a tall smooth tree is sized as a structure
    else if (allPlants(a0)) a0 = { unwrap: false, ...(a0.style === 'smooth' && a0.class === undefined && a0.parts.some(tallPlant) ? { class: 'structure' } : {}), ...a0 };
    const a = withUnwrap(a0, true);
    if (!NAME_RE.test(a.name || '')) throw new Error('model "name" must be 1-64 chars of letters, digits, _ - .');
    if (models(this).has(a.name) && !a.overwrite) throw new Error(`Model "${a.name}" exists (overwrite:true replaces it; art_model update changes it)`);
    const hint = shipLengthHint(a);
    let tpl, def, built, styleNotes = [];
    try {
      tpl = a.template !== undefined ? fromTemplate(a) : null;
      if (a.style === 'smooth' && tpl) throw new Error(`template "${a.template}" is built in px (style "pixel"): create it without style:"smooth", or build the parts in metres yourself (smooth templates come with art_asset)`);
      def = a.style === 'smooth' ? { name: a.name, parts: a.parts, ...(a.grid !== undefined ? { grid: a.grid } : {}), ...(a.scale !== undefined ? { scale: a.scale } : {}), origin: a.origin ?? 'auto' }
        : { name: a.name, parts: tpl ? tpl.parts : a.parts, grid: a.grid ?? tpl?.grid ?? 32, scale: a.scale ?? tpl?.scale ?? 32, origin: a.origin ?? 'auto' };
      if (tpl) { for (const k of ['sockets', 'poses', 'clips', 'weapon', 'melee']) if (tpl[k]) def[k] = tpl[k]; if (a.notes === undefined) def.notes = tpl.notes; def.template = a.template; }
      for (const k of MODEL_KEYS) if (a[k] !== undefined && a[k] !== null && def[k] === undefined) def[k] = k === 'refs' ? mergeRefs(null, a[k]) : a[k];
      // X1 / FM1: overwrite keeps the stored blueprint (and its form) unless a new one is given (build_hull and form parts read it)
      const old = a.overwrite && a.blueprint === undefined ? models(this).get(a.name) : null;
      if (old && old.blueprint !== undefined && def.blueprint === undefined) def.blueprint = old.blueprint;
      linkProjects(this, def);
      // G1: a smooth model joining a clean project (wear "none") gets the default atlas without grime or edge wear
      if (a0.unwrap === undefined && def.style === 'smooth' && projectOf(this, def)?.style.wear === 'none') def.unwrap = cleanUnwrap(def.unwrap);
      styleNotes = [...normStyle(def), ...aliasParts(def), ...(old && old.blueprint !== undefined && def.blueprint === old.blueprint ? ['overwrite: kept the stored blueprint (pass blueprint to replace it)'] : [])];
      def.created = Date.now();
      built = build(this, def);
      styleNotes.push(...(expandDef(def)._expanded?.notes ?? []));
      if (isSmooth(def) && !built.scene) styleNotes.push(...markerLengthNotes(built.markers, built.mesh, UNITS_PER_METRE));
    } catch (e) {
      if (!hint) throw e;
      const [first, ...usage] = String(e.message).split('\n'); // before the usage block
      e.message = [`${first} (${hint.text})`, ...usage].join('\n');
      throw e;
    }
    // new models: one cohesive atlas; unsupported or too big = per-part textures (unwrap:false) + one note
    const uw = def.unwrap ? autoUnwrap(this, def, source, { create: true, force: true }) : null;
    if (uw?.note) def = { ...def, unwrap: false }; // a copy: the expanded definitions cached per object still carry the unwrap
    else if (uw?.built) { def = uw.def; built = uw.built; }
    const s = summary(def, built, this);
    // a new model under an old name must not undo into the old one; overwriting a scene keeps the old one for undo
    const prevDef = models(this).get(def.name);
    if (prevDef && isScene(prevDef) && built.scene) pushHistory(modelDir(this), prevDef); else dropHistory(modelDir(this), def.name);
    saveModel(this, def, source, 'model created');
    let next = hint && hint.length < 64 ? `NOTE: ${hint.text}. ` : '';
    next += built.scene ? `scene: fix the issues with update {name:"${def.name}", set:{<name>:{at|move|yaw|model|on}}, remove:[<name>], add:[..]} (undo:true reverts), check {name} = all issues + plan map, preview, export (instanced glb + manifest)` : `art_model preview {name:"${def.name}"} to look at it, update {set:{i:{..}}|add|remove} to iterate, export {name} for .glb`;
    if (uw?.built) next += `. Texture = one atlas ${s.unwrap?.canvas ?? `${def.name}_uv`} (paint its "paint" layer; unwrap:false = per-part textures)`;
    if (s.rig) next += `. Rig: pose {name, pose, parts:{<node>:{rot,at}}}, animate {name, clip, keys:[{pose|parts, t}]}, preview {name, clip, view:"fp"|"side"}, render {name, canvas, clip} = pixel sprites`;
    // origin "auto" keeps part coordinates (kit pieces snap to the grid); a standalone prop or vehicle
    // that is off-centre is easier to place in an engine with origin:"bottom"
    if (def.origin === 'auto' && s.origin === 'parts' && !built.scene && !allPlants(def)) { // a plant stands on its own base point (a trunk that leans is off-centre on purpose)
      const { min, max } = s.bounds_px ?? s.bounds_m, cx = (min[0] + max[0]) / 2, cz = (min[2] + max[2]) / 2, tol = s.bounds_m ? 0.5 / UNITS_PER_METRE : 0.5;
      if (Math.abs(cx) > tol || Math.abs(cz) > tol || Math.abs(min[1]) > tol) next += `. Not centred (bbox centre x ${r4(cx)}, z ${r4(cz)}, bottom y ${r4(min[1])}): for a prop / ship / vehicle use update {name:"${def.name}", origin:"bottom"} (centre on X/Z, bottom on y=0)`;
    }
    const tnote = templateNote(def, s);
    // G1: one line naming the project style applied (models outside a styled project: no line)
    const ps = styleLine(this, def, s.triangles);
    if (ps && Array.isArray(s.warnings)) s.warnings = s.warnings.map((w) => contrastWording(this, def, w));
    const pv = variantsReply(def, built);
    if (allPlants(def)) next += `. Plants: scatter it in a scene {type:"scatter", models:{"${def.name}":1}, ..}; export {name, wind:true} writes the sway data for packages/three applyWind`;
    return { model: def.name, ...partsBrief(s, def.name), ...(pv ? { plant_variants: pv } : {}), ...(tnote ? { template_note: tnote } : {}), ...(uw?.note ? { unwrap_note: unwrapNote(def, uw.note) } : {}), ...(styleNotes.length ? { style_notes: styleNotes } : {}), ...(ps ? { project_style: ps } : {}), next };
  },
  model_update(a0, source) {
    // scenes: undo:true (or a step count) restores the definition before the last update(s)
    if (a0.undo) {
      const cur = storedModel(this, a0.name, 'update');
      const h = popHistory(modelDir(this), a0.name, a0.undo === true ? 1 : a0.undo);
      if (!h) throw new Error(`undo: no earlier version of "${a0.name}" (scene updates are remembered, up to 20)`);
      const back = { ...h.def, created: cur.created ?? h.def.created };
      const built = build(this, back);
      const s = summary(back, built, this);
      saveModel(this, back, source, 'model undo');
      return { model: back.name, undone: true, history_left: h.left, ...partsBrief(s, back.name) };
    }
    // X10 item 2: presentation {patch} merges into the stored one; every presentation is checked here, not at preview
    const pp = presentationOnUpdate(a0, models(this).get(a0.name));
    a0 = pp.a;
    // Y2: refs {patch} merges into the stored set by id ({id:null} removes one); every ref is checked here
    if (a0.refs && typeof a0.refs === 'object') { const m = mergeRefs(models(this).get(a0.name)?.refs, a0.refs); a0 = { ...a0, refs: Object.keys(m).length ? m : null }; }
    const a = withUnwrap(a0, false, models(this).get(a0.name));
    const def = storedModel(this, a.name, 'update');
    // scenes: an unknown update field is an error (a typo would otherwise do nothing)
    if (isScene(def)) {
      if (a0.redo !== undefined) throw new Error('update: there is no redo (undo:true steps back one scene update; to go forward again, repeat the update)');
      checkKeys(a0, UPDATE_KEYS, 'update');
    }
    PATCH_NOTES.length = 0;
    // a style switch converts every stored length first (the real size is kept: 32 px = 1 m at the
    // default scale); the update's own parts / set / add are then read in the new style
    const switching = a.style !== undefined && a.style !== null && styleOf({ style: a.style }) !== styleOf(def);
    const nestNotes = [];
    let next = applyPatch(switching ? restyled(def, styleOf({ style: a.style }), (n) => models(this).get(n), nestNotes) : def, a);
    // a scene switched to smooth is a structure (tens of metres), not the default prop
    if (switching && isSmooth(next) && next.class === undefined && isScene(next)) { next.class = 'structure'; nestNotes.push('class set to "structure" (a scene is sized like a building, not a prop; set class to change it)'); }
    const styleNotes = [...normStyle(next, { prev: def }), ...aliasParts(next), ...nestNotes];
    const built = build(this, next);
    styleNotes.push(...(expandDef(next)._expanded?.notes ?? []));
    if (isSmooth(next) && !built.scene) styleNotes.push(...markerLengthNotes(built.markers, built.mesh, UNITS_PER_METRE));
    let s = summary(next, built, this);
    if (isScene(def) || built.scene) pushHistory(modelDir(this), def); // undo:true restores it
    saveModel(this, next, source, 'model updated');
    // an unwrapped model re-bakes its atlas when the parts changed (paint is kept) or new unwrap options came
    const uw = next.unwrap ? autoUnwrap(this, next, source, { built, force: !!a.unwrap }) : null;
    if (uw?.built) { next = uw.def; s = summary(next, uw.built, this); }
    const editNotes = PATCH_NOTES.splice(0);
    const ps = styleLine(this, next, s.triangles);
    if (ps && Array.isArray(s.warnings)) s.warnings = s.warnings.map((w) => contrastWording(this, next, w));
    const pv = variantsReply(next, built);
    // X10 item 10: a scene of many placed models listed 60+ material keys on every update; reply:"full" lists them all
    const pb = partsBrief(s, next.name);
    if (Array.isArray(pb.materials) && pb.materials.length > 24 && !wantsFull(a0)) pb.materials = capList(pb.materials, 24, 'materials');
    return { model: next.name, ...(pp.changed ? { presentation_patched: pp.changed } : {}), ...pb, ...(pv ? { plant_variants: pv } : {}), ...(uw?.note ? { unwrap_note: unwrapNote(next, uw.note) } : {}), ...(styleNotes.length ? { style_notes: styleNotes } : {}), ...(editNotes.length ? { edit_notes: editNotes } : {}), ...(ps ? { project_style: ps } : {}) };
  },
  model_info(a) {
    const def = getModel(this, a.name);
    let s;
    try { s = summary(def, build(this, def), this, { positions: true }); } catch (e) { s = { error: e.message }; }
    const opts = Object.fromEntries(MODEL_KEYS.filter((k) => def[k] !== undefined && k !== 'notes').map((k) => [k, def[k]]));
    return { model: def.name, parts_def: def.parts, notes: def.notes, options: opts, ...(def.template ? { template: def.template } : {}), ...s };
  },
  /** Store a named pose: per-node offsets from the rest pose. parts:null deletes it. */
  model_pose(a, source) {
    const raw = storedModel(this, a.name, 'pose');
    if (raw.skeleton && (a.sheet !== undefined || a.grip !== undefined || a.ik !== undefined || a.hands !== undefined)) return figurePose(this, BASE, raw, a, source); // O1: pose from a drawing (O2: hand shapes)
    if (raw.skeleton) return skelPose(this, BASE, raw, a, source);
    const def = expandDef(raw);
    if (!/^[\w.-]{1,64}$/.test(a.pose || '')) throw new Error('pose needs a "pose" name (e.g. "grip_rifle")');
    const built = build(this, def);
    const info = rigOf(def, built, true);
    const poses = { ...(raw.poses || {}) };
    if (a.parts === null || a.delete) delete poses[a.pose];
    else {
      if (!a.parts || typeof a.parts !== 'object') throw new Error('pose needs parts: {<part name>: {rot?:[x,y,z] deg, at?:[dx,dy,dz] px, scale?}} (offsets from the rest pose; base?:<pose> starts from another pose)');
      let parts = a.parts;
      if (a.base !== undefined) { const b = a.base === 'rest' && !poses.rest ? { parts: {} } : poses[a.base] ?? def.poses?.[a.base]; if (!b) throw new Error(`base: unknown pose "${a.base}"`); parts = { ...b.parts, ...a.parts }; }
      resolveOffsets(def, info, { parts });
      poses[a.pose] = { parts };
    }
    const next = { ...raw, poses };
    if (!Object.keys(poses).length) delete next.poses;
    saveModel(this, next, source, `pose ${a.pose}`);
    return { model: def.name, pose: a.pose, poses: Object.keys(poses), nodes: info.nodes.map((n) => n.name), next: `art_model preview {name:"${def.name}", pose:"${a.pose}"} (view:"fp" = first-person camera)` };
  },
  /** Store an animation clip: keys [{pose|parts, t (s), ease?}], loop?, events?:[{t, name}], duration?. keys:null deletes it. */
  model_animate(a, source) {
    const def = storedModel(this, a.name, 'animate');
    if (a.hold) return holdAnimate(this, def, a, source);
    if (def.skeleton && a.lock !== undefined) { const L = withLocks(def, a); return { ...skelAnimate(this, BASE, def, L.args, source), locks: L.locks }; } // O2: hand locks
    if (def.skeleton) return skelAnimate(this, BASE, def, a, source);
    if (!/^[\w.-]{1,64}$/.test(a.clip || '')) throw new Error('animate needs a "clip" name (e.g. "reload_empty")');
    const clips = { ...(def.clips || {}) };
    let r = null;
    if (a.keys === null || a.delete) delete clips[a.clip];
    else {
      const clip = { keys: a.keys };
      for (const k of ['loop', 'events', 'duration', 'ease']) if (a[k] !== undefined && a[k] !== null) clip[k] = a[k];
      const xdef = expandDef(def), info = rigOf(xdef, build(this, xdef), true);
      const ck = clipKeys(xdef, info, clip);
      r = { duration: ck.duration, keys: ck.keys.length, loop: ck.loop, nodes: [...new Set(ck.keys.flatMap((k) => [...k.off.keys()]))], events: clip.events || [] };
      clips[a.clip] = clip;
    }
    const next = { ...def, clips };
    if (!Object.keys(clips).length) delete next.clips;
    saveModel(this, next, source, `clip ${a.clip}`);
    return { model: def.name, clip: a.clip, ...(r || { deleted: true }), clips: Object.keys(clips), next: `art_model preview {name:"${def.name}", clip:"${a.clip}", frames:6, view:"side"|"fp"} to check it; export writes it as a glTF animation; render {name, clip, canvas} makes sprite frames` };
  },
  /**
   * Render pose / clip / angle frames into a canvas as crisp pixel art (nearest texels, no AA,
   * transparent background), optional palette quantize + ordered dither + 1 px outline, with
   * per-frame socket anchors in meta.anchors[animation] (spritesheet json frames[].anchors).
   */
  model_render(a, source) {
    const def = expandDef(freshDef(this, getModel(this, a.name), source));
    let built = build(this, def);
    if (a.damage !== undefined && a.damage !== null) {
      if (isSkinned(def)) throw new Error('damage renders a static state of a rigid model; skinned models: preview {name, damage}');
      built = damagedBuilt(def, built, a.damage);
    }
    // skinned models: frames come from the skeleton clip / pose, deformed by linear blend skinning
    const skinned = isSkinned(def) && !a.hold ? skinnedOf(skinCtx(BASE, this, built), def, built) : null;
    if (skinned && (a.only || a.hide)) throw new Error('only / hide are for rigid rigs; a skinned model renders as one mesh');
    const info = skinned ? { sockets: Object.keys(def.skeleton.sockets || {}).map((k) => ({ name: `socket_${k}` })) } : rigOf(def, built, true);
    const size = a.size === undefined ? [64, 64] : typeof a.size === 'number' ? [a.size, a.size] : Array.isArray(a.size) ? a.size : [];
    const [FW, FH] = size.map((v) => Math.round(Number(v)));
    if (!(FW >= 4 && FH >= 4 && FW <= 1024 && FH <= 1024)) throw new Error('size must be [w, h] px, 4..1024');
    for (const k of ['only', 'hide']) if (a[k] !== undefined && !Array.isArray(a[k])) throw new Error(`${k} must be a list of part (node) names`);
    if (a.only && !skinned) subtree(info, a.only);
    if (a.hide && !skinned) subtree(info, a.hide);
    // poses: clip samples | one pose | rest
    let samples, ms = a.duration ?? 100, loop = a.loop;
    // hold: arms solved onto a gun (or a gun carried by arms) every frame: carry state, grips, dead zone
    const hold = a.hold ? holdSetup(this, def, built, info, a) : null;
    if (hold) { samples = hold.samples; ms = a.duration ?? hold.ms ?? ms; loop = loop ?? hold.loop; }
    else if (skinned) { const ss = skinSamples(skinned.S, skinned.sk, a); samples = ss.samples.map((x) => ({ ...x, skin: true })); ms = a.duration ?? ss.ms; loop = loop ?? ss.loop; }
    else if (a.clip !== undefined) {
      const cs = clipSamples(def, info, a.clip, a.frames, a.fps);
      samples = cs.samples; ms = a.duration ?? cs.ms; loop = loop ?? cs.loop;
    } else samples = [{ time: 0, pose: resolveOffsets(def, info, { pose: a.pose, parts: a.parts }) }];
    // angles: sweep grid (row-major: pitch rows x yaw columns) | list | front
    let angles = [{ yaw: 0, pitch: 0, roll: 0 }], grid = null;
    if (a.sweep) {
      const yaws = range(a.sweep.yaw, 'yaw'), pitches = range(a.sweep.pitch, 'pitch'), rolls = range(a.sweep.roll, 'roll');
      angles = [];
      for (const roll of rolls) for (const pitch of pitches) for (const yaw of yaws) angles.push({ yaw, pitch, roll });
      grid = { columns: yaws.length, rows: pitches.length * rolls.length, yaw: yaws, pitch: pitches, ...(rolls.length > 1 ? { roll: rolls } : {}) };
    } else if (a.angles) {
      if (!Array.isArray(a.angles) || !a.angles.length) throw new Error('angles must be [{yaw?, pitch?, roll?}, ...] degrees');
      angles = a.angles.map((x) => {
        if (!x || typeof x !== 'object') throw new Error('angles must be [{yaw?, pitch?, roll?}, ...] degrees');
        return { yaw: Number(x.yaw ?? 0), pitch: Number(x.pitch ?? 0), roll: Number(x.roll ?? 0) };
      });
    }
    if (a.pivot && !(Array.isArray(a.pivot) && a.pivot.length === 3 && a.pivot.every((v) => Number.isFinite(Number(v))))) throw new Error('pivot must be [x,y,z] px');
    const pivot = a.pivot ? a.pivot.map(Number) : [0, 0, 0];
    const frames = [];
    for (const ang of angles) for (const s of samples) frames.push({ ang, s });
    if (frames.length > 400) throw new Error(`${frames.length} frames: max 400 per render (fewer frames or angles)`);
    const filter = { only: a.only, hide: a.hide };
    const posed = frames.map(({ ang, s }) => {
      const pre = ang.yaw || ang.pitch || ang.roll ? angleMatrix(ang, pivot) : null;
      if (s.skin) { const full = skinPosed(skinned.S, skinned.sk, s.state, pre); return { full, shown: full }; }
      if (s.self) {
        const full = holdPosed(s.self, pre);
        if (a.hold.both) full.mesh.add(holdPosed(s.other, pre).mesh);
        const shown = a.only || a.hide ? holdPosed(s.self, pre, filter) : full;
        return { full, shown };
      }
      const full = posedWorld(info, s.pose, { pre });
      const shown = a.only || a.hide ? posedWorld(info, s.pose, { pre, ...filter }) : full;
      return { full, shown };
    });
    // one camera for every frame (fitted to the FULL model, so layers rendered with only/hide line up)
    const fit = [];
    for (const p of posed) { const b = p.full.mesh.bounds(); for (const x of [b.min[0], b.max[0]]) for (const y of [b.min[1], b.max[1]]) for (const z of [b.min[2], b.max[2]]) fit.push([x, y, z]); }
    const camSpec = a.camera ?? 'fp';
    const cam = makeCamera(camSpec, FW, FH, fit, { fov: a.fov, zoom: a.zoom, margin: a.margin });
    // the camera keeps the model centre on the frame centre (stable across frames); a fixed zoom or a
    // perspective camera can push the bounds out of the frame: say where, instead of cropping silently
    let clipped = null;
    { let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const p of fit) { const q = cam.project(p); if (!q || q[4]) continue; x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); }
      const over = { left: Math.floor(-x0), right: Math.floor(x1 - FW), top: Math.floor(-y0), bottom: Math.floor(y1 - FH) };
      const sides = Object.entries(over).filter(([, v]) => v >= 1);
      if (x0 !== Infinity && sides.length) clipped = { px: Object.fromEntries(sides), fix: `the model bounds leave the ${FW}x${FH} frame (${sides.map(([k, v]) => `${k} ${v} px`).join(', ')}): ${a.zoom ? 'lower zoom or ' : ''}raise size, or pass margin` }; }
    const L = a.light || {};
    const lopts = { bg: null };
    if (L.dir && !(Array.isArray(L.dir) && L.dir.length === 3 && L.dir.every((v) => Number.isFinite(Number(v))))) throw new Error('light.dir must be [x,y,z] (toward the light)');
    if (L.dir) { const d = L.dir.map(Number), l = Math.hypot(...d) || 1; lopts.light = d.map((v) => v / l); }
    if (L.ambient !== undefined) lopts.ambient = Math.max(0, Math.min(1, Number(L.ambient)));
    if (L.color) { const c = parseColor(L.color); lopts.color = [c[0] / 255, c[1] / 255, c[2] / 255]; }
    const imgs = posed.map((p) => renderCamera(groupsOf(p.shown.mesh), cam, FW, FH, lopts).data);
    let colors, qpal;
    if (a.quantize) {
      const q = a.quantize === true ? { colors: 16 } : a.quantize;
      let pal;
      if (q.palette === 'project' || q.palette === 'canvas') {
        const proj = def.project && this.projects?.get(def.project);
        const outDoc = this.docs.get(a.canvas || '');
        const src = q.palette === 'project' ? proj?.palette || outDoc?.fullPalette : outDoc?.fullPalette;
        pal = Object.values(src || {}).map((c) => parseColor(c)).filter((c) => (c[3] ?? 255) > 0);
        if (!pal.length) throw new Error(`quantize palette:"${q.palette}": no palette (set the model's project, or give colors:[..] / colors:<n>)`);
      } else if (Array.isArray(q.colors)) pal = q.colors.map((c) => parseColor(c));
      else pal = medianCut(imgs, Math.max(2, Math.min(256, Math.round(Number(q.colors ?? 16)))));
      if (pal.length) quantizeFrames(imgs, FW, pal, q.dither === true || q.dither === 'bayer', Number(q.strength ?? 1));
      colors = pal.length; qpal = pal;
    }
    if (a.outline) {
      // outline:true = the darkest quantize colour, else near-black
      const dark = qpal?.length ? qpal.reduce((m, c) => (c[0] * 2 + c[1] * 3 + c[2] < m[0] * 2 + m[1] * 3 + m[2] ? c : m)) : null;
      const c = a.outline === true ? (dark ? [dark[0], dark[1], dark[2], 255] : parseColor('#1a1a1a')) : parseColor(a.outline);
      for (const d of imgs) outlineFrame(d, FW, FH, c);
    }
    // per-frame socket anchors: frame pixel [x, y] (0.1 px) + screen rotation of the socket's forward (-Z) axis
    const anchors = posed.map((p) => {
      const out = {};
      for (const [name, s] of p.full.sockets) {
        const P = cam.project(s.pos), Q = cam.project([s.pos[0] + s.forward[0] * 4, s.pos[1] + s.forward[1] * 4, s.pos[2] + s.forward[2] * 4]);
        const dx = Q[0] - P[0], dy = Q[1] - P[1];
        const rot = Math.hypot(dx, dy) > 1e-3 ? Math.round((Math.atan2(dy, dx) * 180) / Math.PI * 10) / 10 : 0;
        out[name] = [Math.round((P[0] - 0.5) * 10) / 10, Math.round((P[1] - 0.5) * 10) / 10, rot];
      }
      return out;
    });
    const clipName = a.clip ?? (hold ? hold.clip ?? undefined : undefined); // hold:{clip} renders that gun clip
    const tag = a.animation ?? (clipName !== undefined ? clipName : a.sweep || a.angles ? 'angles' : a.pose ?? 'rest');
    if (!/^[\w.-]{1,64}$/.test(tag)) throw new Error('animation (tag) must be 1-64 chars of letters, digits, _ - .');
    const outName = a.canvas || `${def.name}_${tag}`;
    if (!NAME_RE.test(outName)) throw new Error('canvas name must be 1-64 chars of letters, digits, _ - .');
    const renderMeta = { model: def.name, camera: typeof camSpec === 'string' ? camSpec : { ...camSpec }, size: [FW, FH], clip: a.clip, pose: a.pose, only: a.only, hide: a.hide, ...(grid ? { grid } : {}) };
    const { out, start } = placeFrames(this, outName, FW, FH, tag, imgs, {
      durations: imgs.map(() => Math.max(10, Math.round(ms))), loop: loop !== false, project: def.project, label: `model ${def.name}: render ${tag} (${imgs.length} frames)`, source,
      meta: { anchors: { [tag]: anchors }, renders: { ...(this.docs.get(outName)?.meta?.renders || {}), [tag]: renderMeta } },
    });
    // contact sheet for the agent (frames scaled up to >= 96 px)
    const k = Math.max(1, Math.min(8, Math.ceil(96 / Math.max(FW, FH))));
    const shown = imgs.slice(0, 24).map((d, i) => {
      const W = FW * k, H = FH * k, big = new Uint8ClampedArray(W * H * 4);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const s = (Math.floor(y / k) * FW + Math.floor(x / k)) * 4; big.set(d.subarray(s, s + 4), (y * W + x) * 4); }
      return { img: { width: W, height: H, data: big }, label: String(start + i) };
    });
    const sheet = packImages(shown, { labels: true, checker: true, columns: grid ? Math.min(grid.columns, 8) : Math.min(shown.length, 6) });
    return {
      canvas: out.name, animation: tag, frames: [start, start + imgs.length - 1], count: imgs.length, size: `${FW}x${FH}`, camera: cam.label, ...(grid ? { grid } : {}),
      ...(colors ? { colors } : {}), ...(hold ? { hold: holdReport(hold) } : {}), ...(clipped ? { clipped } : {}), anchors: info.sockets.map((s) => s.name), image: encodePNG(sheet.width, sheet.height, sheet.data),
      next: `art_animation export {canvas:"${out.name}", format:"spritesheet"} (json frames[].anchors = socket positions per frame; json:false = png only). Arms: art_rig animate {..., ik_from:{canvas:"${out.name}", animation:"${tag}", map:{hand_f:"socket_grip_r"}}}`,
    };
  },
  /**
   * Weapon-handling validation for first-person rigs: every frame of every gun clip (+ the rest
   * pose) in every carry state: hand-to-grip distance, over-extension, gun-body penetration,
   * muzzle flags, gun visibility through the fp camera. -> pass/fail + failing frames.
   */
  model_check(a) {
    // scene documents: placement checks (overlaps, floating, off ground, empty areas) + plan map, paged
    if (!a.hold && isScene(getModel(this, a.name))) { const sd = getModel(this, a.name); return sceneCheck(sceneRun(this, sd, { want: (r) => pageIssues(r, a.page) }), sd, a.page); }
    const def = unitDef(getModel(this, a.name)); // smooth: internal units, like the meshes
    const built = build(this, def), info = rigOf(def, built, true);
    if (!a.hold) throw new Error('check needs hold:{weapon:<gun model>} (on arms) or {arms:<arms model>} (on a gun); on a scene (art_help places) it checks the placements');
    const probe = holdSetup(this, def, built, info, { ...a, hold: { ...a.hold, clip: undefined }, clip: undefined, pose: undefined });
    const W = probe.gun.weapon;
    const clips = a.clips || (a.hold.clip ? [a.hold.clip] : [null, ...Object.keys(probe.gun.def.clips || {})]);
    const carries = a.carries || (a.hold.carry ? [a.hold.carry] : Object.keys(W.states));
    const out = [];
    let frames = 0, failed = 0;
    const worst = { hand_grip: 0, reach: 0, penetration: 0, visible: null };
    const t0 = performance.now();
    for (const clip of clips) for (const carry of carries) {
      const hs = holdSetup(this, def, built, info, { hold: { ...a.hold, clip: clip ?? undefined, carry }, frames: a.frames ?? (clip ? 8 : 1) });
      for (const [i, s] of hs.samples.entries()) {
        const m = s.sol.metrics;
        const visible = a.visibility === false || m.hidden ? null : gunVisibility(s);
        const issues = frameIssues3D(m, visible, W);
        frames++;
        for (const v of Object.values(m.hand_grip)) worst.hand_grip = Math.max(worst.hand_grip, v);
        for (const v of Object.values(m.reach)) worst.reach = Math.max(worst.reach, v);
        worst.penetration = Math.max(worst.penetration, m.penetration);
        if (visible !== null) { worst.visible = worst.visible === null ? visible.visible : Math.min(worst.visible, visible.visible); worst.onscreen = worst.onscreen === undefined ? visible.onscreen : Math.min(worst.onscreen, visible.onscreen); }
        if (issues.length) { failed++; if (out.length < (a.limit ?? 40)) out.push({ clip: clip ?? 'rest', carry, frame: i, t: +s.time.toFixed(3), issues }); }
      }
    }
    return {
      model: def.name, gun: probe.gun.def.name, arms: probe.arms.def.name, pass: failed === 0, frames_checked: frames, frames_failed: failed, worst, carries, clips: clips.map((c) => c ?? 'rest'),
      ...(isSmooth(def) ? { worst_m: { hand_grip: r6(worst.hand_grip / UNITS_PER_METRE), penetration: r6(worst.penetration / UNITS_PER_METRE) }, units: 'worst hand_grip / penetration: internal units (1/32 m), worst_m: metres; reach is a fraction of the arm length' } : {}),
      summary: failed ? `FAIL: ${failed} of ${frames} frames violate weapon constraints (first: ${out[0].clip}/${out[0].carry} frame ${out[0].frame}: ${out[0].issues[0]})` : `PASS: ${frames} frames (${clips.length} clips x ${carries.length} carry states) hold the gun correctly`,
      ...(out.length ? { issues: out } : {}), ms: Math.round(performance.now() - t0),
    };
  },
  model_list() {
    return { models: [...models(this).values()].sort((x, y) => (y.updated || 0) - (x.updated || 0)).map((m) => ({ name: m.name, parts: m.parts.length, types: [...new Set(m.parts.map((p) => p.type))], project: m.project, updated: m.updated })), part_types: Object.keys(PART_DOCS) };
  },
  model_delete(a, source) {
    const def0 = storedModel(this, a.name, 'delete');
    // the atlas canvas is user paint: it stays (named in the reply)
    const uvc = def0.unwrap && typeof def0.unwrap === 'object' && def0.unwrap.canvas ? def0.unwrap.canvas : `${a.name}_uv`;
    const kept = this.docs.get(uvc)?.meta?.uv?.model === a.name ? { atlas_kept: `${uvc} (art_canvas {canvas:"${uvc}", action:"delete"} removes it)` } : {};
    // the model file goes to the trash (art_cleanup restore), unless cleanup.trash_deletes is false
    const trash = this.cleanup?.trashFiles('model', a.name, source, 'art_model delete');
    if (trash) return { deleted: a.name, trash, ...kept };
    models(this).delete(a.name);
    fs.rmSync(path.join(modelDir(this), `${a.name}.json`), { force: true });
    fs.rmSync(path.join(modelDir(this), `${a.name}.mesh.bin`), { force: true });
    dropHistory(modelDir(this), a.name);
    this.emit('event', { type: 'model', model: a.name, deleted: true, source, ts: Date.now() });
    return { deleted: a.name, ...kept };
  },
  model_preview(a00, source) {
    // Y3: a fitted view asked at another aspect is rendered at its own shape, then centred between bars (fit_box)
    const { fit_box: box, ...a0 } = fitViews(this, a00), boxDone = (r) => (r && r.image ? { ...r, ...letterboxPNG(r.image, box) } : r);
    const boxed = (r) => (!box ? r : r && typeof r.then === 'function' ? r.then(boxDone) : boxDone(r));
    // X2: a view {fit:"<form camera id>"} = that fitted camera, at its image size (INT5: the wrapper resolves them first, in metres; this catches direct calls)
    if (a0.match !== undefined && a0.match !== null) return matchLook(this, a0, source);   // RL1 E: the look from a reference image
    const stored = getModel(this, a0.name);
    // RL1: set / light (and the model's stored presentation) first: they need the look name withLook replaces
    const a1 = withFxPreview(withKeyLight(withLook(withStage(a0, stored))));   // look:"hangar" = env:{preset:"hangar"} (a presentation look); F1: fx_time, post, facet_sky
    const { def, a, note: shown } = restShown(withFxTime(freshDef(this, stored, source), a1.fx_time), a1);   // X6: hide / only at rest (turntable too)
    const pu = presentationUse(a0, stored), pres = { ...(pu.note ? { presentation: pu.note } : {}), ...(shown ? { shown } : {}) };   // X3: which stored keys were used
    // renderer: "three" = three.js in a headless browser (async, falls back to this software image with a note)
    if (previewRenderer(def, a) === 'three') return boxed(threePreview(this, def, a, THREE_HELPERS).then((r) => ({ model: def.name, ...r, ...pres })));
    if (a.env !== undefined && a.env !== null) { const r = softwareEnvPreview(this, def, a, previewImage, envList(a.env)); return boxed({ model: def.name, ...r, ...(a.set || a.light ? { notes: [...(r.notes || []), stageSoftwareNote] } : {}), ...pres }); }   // env (E6) on the software preview: its nearest mood, with a note
    return boxed({ model: def.name, ...previewImage(this, def, a), renderer: 'software', ...(shown ? { shown } : {}) });
  },
  /**
   * Materials v2 editor: material {name} lists presets, model materials and the textures in use;
   * material {name, material, preset?, set?:{..}, delete?} creates / edits / deletes a model
   * material (parts use it by material:"<name>"; a material named like a canvas applies to its faces).
   */
  model_material(a, source) {
    const def = storedModel(this, a.name, 'material');
    const r = materialOp(def, a);
    if (r.list) {
      const built = build(this, def);
      const textures = {};
      for (const g of built.mesh.groups.values()) if (!g.overlay) textures[g.tex.name || g.tex.key] = textureChannels(g.tex);
      return {
        model: def.name, materials: Object.fromEntries(Object.entries(r.mats).map(([k, v]) => [k, { spec: v, resolved: describeMaterial(v, r.mats) }])), textures,
        presets: { '0.7': Object.keys(MATERIAL_PRESETS_LIST), v2: Object.keys(V2_PRESETS) },
        next: `art_model material {name:"${def.name}", material:"hull", preset:"painted_hull", set:{clearcoat:{factor:1, rough:0.1}}}; preview {name:"${def.name}", channel:["lit","normal","orm","emissive"]}`,
      };
    }
    const next = { ...def, materials: r.mats };
    if (!Object.keys(r.mats).length) delete next.materials;
    const s = summary(next, build(this, next), this);
    saveModel(this, next, source, r.deleted ? `material ${r.name} deleted` : `material ${r.name}`);
    if (next.unwrap) autoUnwrap(this, next, source); // faces that change material move in or out of the atlas
    const users = def.parts.map((p, i) => (p && (p.material === r.name || p.material?.preset === r.name) ? (p.name ?? p.id ?? i) : null)).filter((x) => x !== null);
    return { model: def.name, material: r.name, ...(r.deleted ? { deleted: true } : { spec: r.spec, resolved: r.resolved }), used_by: { parts: users, canvas_faces: s.materials.filter((m) => m === r.name || m.startsWith(`${r.name}_`)).length }, next: `art_model preview {name:"${def.name}", channel:["lit","normal","orm","emissive"]} shows each channel; export {name:"${def.name}", profile:"three"} writes the extensions` };
  },
  model_export(a, source) {
    const def = expandDef(freshDef(this, getModel(this, a.name), source));
    if (isSmooth(def) && a.scale !== undefined) throw new Error(`export scale is fixed in style:"smooth" (the glb is in metres; texture resolution is texel_density, now ${def.texel_density} px per metre): export without scale (update {name:"${def.name}", texel_density} changes the texture resolution)`);
    const scale = Number(a.scale ?? def.scale ?? 32);
    let file = this.resolvePath(a.path || `${def.name}.glb`, this.exportDir);
    if (/[\\/]$/.test(a.path || '') || (fs.existsSync(file) && fs.statSync(file).isDirectory())) file = path.join(file, `${def.name}.glb`);
    if (!/\.glb$/i.test(file)) file += '.glb';
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const normal = !!a.normal_maps;
    if (normal) {
      // make missing "<canvas>_n" normal maps with the normal_map op (they stay editable canvases)
      const probe = build(this, def);
      for (const c of probe.tex.used) if (!this.docs.has(`${c}_n`) && !/_n$/.test(c)) this.run('normal_map', { canvas: c }, 'agent');
    }
    const { glb, stats, built, info, rigClips, ctm, ctmNames, ext, v2, kit, uv, socketNames, socketNotes } = assembleGLB(this, def, { normal, instances: !!a.instances, scale, up: a.up, atlas: a.atlas === undefined ? paletteOf(this, def) : !!a.atlas, ctmFile: path.basename(file).replace(/\.glb$/i, '.ctm.json'), file, args: a, ...(a.bump !== undefined ? { bump: a.bump } : {}) });
    // damage states / fracture: extra files next to the plain glb (which stays unchanged); built and
    // validated before anything is written, so a bad damage arg leaves the previous export intact
    let dmg = null;
    if (wantsDamage(def, a)) {
      // skinned models: every state is skinned on the one armature (the weights come from this build's skinned mesh)
      const db = build(this, def, { normal });
      dmg = damageExport(this, def, db, a, { file, scale, skinned: isSkinned(def) ? () => skinnedOf(skinCtx(BASE, this, db), def, db) : null });
    }
    fs.writeFileSync(file, glb);
    // scenes: the stream manifest <name>.scene.json, and one glb per named zone
    const sceneOut = built.scene ? sceneExport(def, built, { file, socketNames, atlas: sceneAtlas(this, def, a.atlas), assemble: (zone) => assembleGLB(this, def, { normal, scale, up: a.up, file, args: a, zone, ...(a.bump !== undefined ? { bump: a.bump } : {}) }) }) : null;
    if (ext) ext.after();
    if (v2) for (const [f, buf] of v2.side) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, buf); }
    if (dmg) dmg.after();
    let ctmFile;
    if (ctmNames.length) {
      // runtime CTM: tilesets + rules (faces are already baked; this is for re-tiling in the engine)
      ctmFile = file.replace(/\.glb$/i, '.ctm.json');
      const dir = path.dirname(file);
      for (const n of ctmNames) { const d = this.get(n); fs.writeFileSync(path.join(dir, `${n}.png`), encodePNG(d.width, d.height, d.composite())); }
      fs.writeFileSync(ctmFile, JSON.stringify({ px_per_unit: scale, bits: 'N1 NE2 E4 SE8 S16 SW32 W64 NW128 (N = up on walls, -Z on floors)', tilesets: ctm, baked: built.baked }, null, 2));
    }
    const meta = {
      name: def.name, file: path.basename(file), generator: 'agent-art', format: 'glTF 2.0 binary',
      units: { px_per_unit: scale, ...(isSmooth(def) ? { metres_per_unit: 1, internal_units_per_metre: scale, texel_density: def.texel_density, style: 'smooth', class: def.class } : {}), up: a.up === 'z' ? 'Z (root node rotated +90deg about X)' : 'Y (glTF standard)', front: a.up === 'z' ? '-Y' : '+Z', note: 'Z-up engines (Three.js with camera.up = Z): object.rotation.x = Math.PI / 2 maps glTF +Y up to +Z up, or export with up:"z"' },
      origin: built.origin, grid_px: Number(def.grid ?? 32), ...stats, instances: a.instances ? built.instances.length : undefined,
      parts: built.parts, baked: built.baked || undefined, ctm: ctmFile ? path.basename(ctmFile) : undefined,
      ...(info ? { rig: { ...rigMeta(info, scale, { sockets: socketMode(a, def), names: socketNames }), clips: rigClips } } : {}),
      materials_note: (isSmooth(def) ? 'style smooth: LINEAR magnification + LINEAR_MIPMAP_LINEAR minification (three.js builds the mipmaps at load), REPEAT wrap; textures with filter:"nearest" keep a NEAREST sampler. ' : '') + 'NEAREST filters + REPEAT wrap; alphaMode MASK (cutoff 0.5) where the texture has transparency; BLEND (baseColorFactor alpha = opacity, extras.depthWrite false) for parts with opacity < 1 or glass, doubleSided for glass / double_sided; emissive from layer "emissive" / <canvas>_emissive; overlay materials (name overlay_*) sample TEXCOORD_1, strength = COLOR_0 alpha',
      ...(ext ? ext.meta : {}),
      ...(v2 ? v2.meta : {}),
      ...(kit ? kit.meta : {}),
      ...(dmg ? { damage: { manifest: path.basename(file).replace(/\.glb$/i, '.damage.json'), files: dmg.result.damage.files } } : {}),
      ...(uv ? { uv } : {}),
      ...(sceneOut ? { scene: { manifest: path.basename(sceneOut.scene_manifest), ...(sceneOut.zones ? { zones: sceneOut.zones } : {}) } } : {}),
    };
    const metaFile = file.replace(/\.glb$/i, '.meta.json');
    // smooth: world lengths under px-named keys are reported in metres (<key>_m)
    fs.writeFileSync(metaFile, JSON.stringify(isSmooth(def) ? metresReply(meta) : meta, null, 2));
    const { warning: texWarning, ...cohRest } = exportCohesion(this, def, built) || {};
    const coh = texWarning || cohRest.pass === false ? cohRest : null;
    const uvNote = uv && a.bake_ao && uv.cohesion.includes('ao') ? `AO is already painted into ${uv.canvas}; bake_ao adds engine AO on top: use strength 0.5 or drop it` : null;
    const reply = { ...(texWarning ? { texture_warning: texWarning } : {}), file, meta: metaFile, ...(isSmooth(def) ? styleReply(def) : {}), ...(ctmFile ? { ctm: ctmFile } : {}), ...(uv ? { unwrap: { canvas: uv.canvas, size: uv.size } } : {}), ...(coh ? { cohesion: coh } : {}), ...(uvNote ? { unwrap_note: uvNote } : {}), bytes: glb.length, triangles: stats.triangles, vertices: stats.vertices, materials: stats.materials, nodes: stats.nodes, bounds_units: stats.bounds, atlased: stats.atlased, ...(info ? { animations: Object.keys(rigClips), sockets: socketNames } : socketNames?.length ? { sockets: socketNames } : {}), ...socketHint(info, built, a, def, socketNotes), ...(ext ? ext.result : {}), ...(v2 ? v2.result : {}), ...(kit ? kit.result : {}), ...(dmg ? dmg.result : {}), ...(sceneOut || {}) };
    // K3 (D): the last step still states what to do next
    if (reply.next === undefined) reply.next = `load ${path.basename(file)} in the game (three.js GLTFLoader; the meta file lists sockets and clips); after a change, export {name:"${def.name}"} again (same path overwrites)`;
    return isSmooth(def) ? metresReply(reply) : reply;
  },
  ...MODEL_EXTRA_OPS,
  ...skinOps({ getModel, saveModel, build, variantOf: (engine, def) => variantOf(engine, def), writeGLB }),
  ...refOpsFor({ build }), // Y2: refs {name, refs|outline|measure|build|turntable|overlay} (src/refops.js)
  ...formOpsFor({ build }), // FM1: form {name, form|merge|edit|undo|to_form|overlay} (src/formops.js)
  ...meshOpsFor({ getModel, build, saveModel, modelDir, hasModel: (engine, n) => models(engine).has(n), posed: (engine, def, pose) => posedBuilt(engine, def, pose) }),
  ...kitOps({ getModel, saveModel, build, models, autoUnwrap }),
  ...damageOps({ getModel, build, saveModel }),
  ...uvOps({ getModel, saveModel, build, isSkinned, suggest: suggestUnwrap }),
  ...assetOps({ getModel, build, saveModel, placeCritique: placeCritiqueRun }), // art_asset (src/asset/ops.js); E8: scenes get the place critique
  // art_project brief / review (G1, src/projectreview.js): the style brief and the set review
  ...projectStyleOps({ models, getModel, build, preview: (engine, a) => MODEL_OPS.model_preview.call(engine, a) }),
};
const ARG_CHECKED = new Set(['model_export', 'model_preview']);
// smooth models: every op converts its length args (style.js ACTION_ARGS) from metres at this one
// boundary, so no op body sees metres where it expects model units
for (const [op, fn] of Object.entries(MODEL_OPS)) {
  if (typeof fn !== 'function') continue;
  const w = {
    [op](a, source) {
      const notes = ARG_CHECKED.has(op) ? checkOpArgs(op, a) : null; // unknown args of export / preview (options.js)
      const tt = op === 'model_preview' ? turntableNote(a) : null;   // X6: the turntable's cell and sheet size
      const aim = op === 'model_preview' || op === 'model_update' ? aimArgs(this, a) : { a, aimed: [] };   // X6: lights aimed in image terms
      const r = fn.call(this, smoothArgs(this, op, op === 'model_preview' ? sheetViews(this, aim.a) : aim.a), source);
      if ((!notes || !notes.length) && !tt && !aim.aimed.length) return r;
      const add = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? { ...x, ...(tt ? { turntable: tt(x) } : {}), ...(tt && a.refs ? refsBeside(this, a) : {}), ...(aim.aimed.length ? { aimed: aim.aimed } : {}), ...(notes && notes.length ? { notes: [...(x.notes || []), ...notes] } : {}) } : x);
      return r && typeof r.then === 'function' ? r.then(add) : add(r);
    },
  }[op];
  w.inner = fn; // the op itself (the length scan reads its source)
  MODEL_OPS[op] = w;
}
/**
 * X6: lights given in image terms (from_view) -> model directions, through the call's fitted camera (or the one named
 * by from_view.cam, or the model's first form camera); the ground is the model's ground parts, else the plane through
 * its lowest point (src/preview3/aimlight.js).
 */
function aimArgs(engine, a) {
  if (!a || typeof a.name !== 'string' || !JSON.stringify([a.light ?? null, a.env ?? null, a.presentation ?? null]).includes('"from_view"')) return { a, aimed: [] };
  const def = models(engine).get(a.name);
  if (!def) return { a, aimed: [] };
  const aimCamera = (fv) => {
    const c = fv.cam;
    if (typeof c === 'string') return resolveFit(engine, a.name, { fit: c });
    if (c && typeof c === 'object') return typeof c.fit === 'string' ? resolveFit(engine, a.name, c) : c;
    const v = [a.view, ...(Array.isArray(a.views) ? a.views : [])].find((x) => x && typeof x === 'object' && (typeof x.fit === 'string' || Array.isArray(x.pos)));
    if (v) return typeof v.fit === 'string' ? resolveFit(engine, a.name, v) : v;
    const first = Object.keys(def.blueprint?.form?.cameras ?? {})[0];
    if (first) return resolveFit(engine, a.name, { fit: first });
    throw new Error('from_view needs a camera: cam:"<form camera id>" (form {name, form:{cameras:{..}}}), or a view {fit:"<id>"} on the call');
  };
  const aimPlane = (cam) => {
    if (!cam.size) throw new Error('from_view: the camera needs size:[W, H] (the image pixels the points are in)');
    const g = groundParts(def);
    const T = g.keys.length ? modelTris(engine, a.name, { only: g.keys }) : null;
    const pl = T && T.length ? receiverPlane(T, cam.pos) : null;
    if (pl) return pl;
    const all = modelTris(engine, a.name);
    let minY = 0; if (all && all.length) { minY = Infinity; for (let i = 1; i < all.length; i += 3) minY = Math.min(minY, all[i]); }
    return { n: [0, 1, 0], d: minY };
  };
  return aimLights(a, { aimCamera, aimPlane });
}
/** Y2: preview {views:"turntable", refs:true}: a second sheet pairs each angle with its nearest reference. */
function refsBeside(engine, a) {
  try { const r = engine.run('model_refs', { name: a.name, turntable: { n: Number(String(a.views).split(':')[1] ?? 8) }, hide: a.hide, only: a.only }); return { refs_sheet: r.refs_sheet, refs_used: r.refs_used, refs_legend: r.legend }; } catch (e) { return { refs_note: e.message }; }
}
/**
 * X6: a turntable reply states its cells and sheet size and how to change them: -> (reply) -> string | null.
 * The cell size is size (a number, each cell; default 192) or the fitted camera's image size.
 */
function turntableNote(a) {
  if (!a || typeof a.views !== 'string' || !/^turntable(:\d+)?$/.test(a.views)) return null;
  const n = Math.max(3, Math.min(12, Number(a.views.split(':')[1] ?? 8)));
  return (x) => {
    const img = x && x.image ? Buffer.from(x.image) : null, sw = img && img.length > 24 ? img.readUInt32BE(16) : 0, sh = img && img.length > 24 ? img.readUInt32BE(20) : 0;
    const cols = Math.min(n, 3), cw = sw ? Math.round((sw - 6) / cols - 6) : null;
    return `${n} cells${cw ? ` of about ${cw} px wide` : ''} in ${cols} columns${sw ? `, sheet ${sw}x${sh} px` : ''}; size:<px> sets each cell (up to 2048; 512 for detail), frame:"<part ids>" fits the views to those parts, hide:[ids] / only:[ids] leave parts out`;
  };
}
/** DS1: preview views:["sheet:<id>"] = the camera of that design-sheet view (metres, before the unit conversion). */
function sheetViews(engine, a) {
  // FM2: views:"turntable" (or "turntable:6") = 8 (n) angles round the model at 20 deg pitch in one contact sheet
  if (a && typeof a.views === 'string' && /^turntable(:\d+)?$/.test(a.views)) {
    const n = Math.max(3, Math.min(12, Number(a.views.split(':')[1] ?? 8)));
    const { view: _v, ...rest } = turntableSize(engine, a);
    a = { ...rest, views: turntableViews(engine, a, n) };
  }
  // INT5: {fit:"<id>"} views resolve here, before the smooth unit conversion (a fitted camera is metres, like a typed one)
  if (a && a.name && (Array.isArray(a.views) || (a.view && typeof a.view === 'object'))) a = fitViews(engine, a);
  if (!a || !Array.isArray(a.views) || !a.views.some((v) => typeof v === 'string' && v.startsWith('sheet:'))) return a;
  const def = models(engine).get(a.name);
  if (!def?.blueprint) throw new Error(`views "sheet:<id>" need a stored blueprint with a sheet: model "${a.name}" has none`);
  return { ...a, views: a.views.map((v) => (typeof v === 'string' && v.startsWith('sheet:') ? sheetCamera(def.blueprint, v.slice(6)) : v)) };
}
/**
 * INT5: the turntable's n views. A camera in view ({fit:"<form camera id>"} or {pos, look, fov, up?}) = that camera
 * swung round the vertical through its look point (0 deg = the camera itself; its fov, height and image size kept).
 * A set, look or env with no camera = perspective views at 20 deg pitch (orthographic views show no set). Otherwise
 * orthographic views at 20 deg pitch. Lengths are the caller's (metres on a smooth model, converted after this).
 */
function turntableViews(engine, a, n) {
  const yaws = Array.from({ length: n }, (_, i) => Math.round((360 * i) / n));
  const v0 = a.view && typeof a.view === 'object' && !Array.isArray(a.view) ? a.view : null;
  const cam = v0 && (typeof v0.fit === 'string' || Array.isArray(v0.pos)) ? resolveFit(engine, a.name, v0) : null;
  if (cam) {
    if (!Array.isArray(cam.pos) || cam.pos.length !== 3) throw new Error('turntable view: a camera needs pos:[x,y,z] (and look, fov) or fit:"<form camera id>"');
    const look = (Array.isArray(cam.look) ? cam.look : [0, 0, 0]).map(Number), pos = cam.pos.map(Number);
    const rot = (p, deg, about) => { const t = (deg * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t), x = p[0] - about[0], z = p[2] - about[2]; return [about[0] + x * c + z * s, p[1], about[2] - x * s + z * c]; };
    const { fit: _f, image: _i, size: _s, label: _l, ...rest } = cam;
    // X7: swing round the model's centre (the fitted camera's look point can sit far off the model: the orbit then left
    // the model out of frame); camera and look point turn together, so 0 deg is the camera itself
    const piv = modelPivot(engine, a) ?? look;
    return yaws.map((y) => ({ ...rest, pos: rot(pos, y, piv).map((x) => +x.toFixed(5)), look: rot(look, y, piv).map((x) => +x.toFixed(5)),...(Array.isArray(cam.up) ? { up: rot(cam.up.map(Number), y, [0, 0, 0]).map((x) => +x.toFixed(5)) } : {}), label: `${y} deg` }));
  }
  const present = (a.set !== undefined && a.set !== null && a.set !== false) || (a.look !== undefined && a.look !== null) || (a.env !== undefined && a.env !== null);
  return yaws.map((y) => ({ yaw: y, pitch: 20, ...(present ? { perspective: true, fov: 30 } : {}), label: `${y} deg` }));
}
/** X7: the centre of the model's bounds without ground parts (the caller's units: metres on a smooth model), or null. */
function modelPivot(engine, a) {
  try {
    const def = models(engine).get(a.name);
    if (!def) return null;
    const { mesh } = build(engine, def);
    const b = groundlessBounds(mesh) ?? mesh.bounds();
    const c = b.min.map((v, i) => (v + b.max[i]) / 2);
    return isSmooth(def) ? c.map((v) => toMetres(def, v)) : c;
  } catch { return null; }
}
/** INT5: a turntable round a fitted camera keeps the camera's image size (like a single {fit} view). */
function turntableSize(engine, a) {
  if (!a || typeof a.views !== 'string' || !/^turntable(:\d+)?$/.test(a.views) || !a.view || typeof a.view.fit !== 'string') return a;
  if (a.size !== undefined || a.width !== undefined || a.height !== undefined) return a;
  const c = resolveFit(engine, a.name, a.view);
  return c.size ? { ...a, size: c.size } : a;
}
function smoothArgs(engine, op, a) {
  if (!a || typeof a.name !== 'string') return a;
  const def = models(engine).get(a.name);
  return def && isSmooth(def) ? argsToInternal(def, a, op) : a;
}
/** A stored definition restated in the other style, same real size (lengths x 1/scale or x 32). */
// every stored length (style.js DEF_LENGTHS, all fields: parts, sockets, morph set patches, unwrap options, ...)
// Placed models (type:"model" parts) keep their real size too: a pixel parent places any child 1:1 in
// its own units, a smooth parent through metres (build.js nestScale), so a child whose units differ
// from the parent's (a pixel model at another scale) gets its part scale multiplied by the change.
function restyled(def, to, getDef = () => null, notes = []) {
  let d, _drop; // eslint-disable-line no-unused-vars
  if (to === 'smooth') ({ scale: _drop, ...d } = scaleLengths({ ...def, grid: def.grid ?? 32 }, 1 / Number(def.scale ?? 32), { all: true }));
  else ({ style: _drop, ...d } = scaleLengths({ ...def, grid: def.grid ?? 1 }, UNITS_PER_METRE, { all: true })); // scale left unset: the pixel default (32 px per unit = 1 m)
  if (Array.isArray(d.parts)) d.parts = d.parts.map((p, i) => {
    if (!p || p.type !== 'model' || !p.model) return p;
    const sub = getDef(p.model);
    if (!sub) return p;
    const upm = (x) => (isSmooth(x) ? UNITS_PER_METRE : Number(x.scale ?? 32));
    const nest = (parent) => (!isSmooth(parent) && !isSmooth(sub) ? 1 : upm(parent) / upm(sub)); // as build.js nestScale
    // metres per child unit = nest(parent) / units per metre of the parent; c = before / after
    const after = to === 'smooth' ? { style: 'smooth' } : { scale: UNITS_PER_METRE };
    const c = (nest(def) / upm(def)) / (nest(after) / upm(after));
    if (!(Number.isFinite(c) && Math.abs(c - 1) > 1e-12)) return p;
    const mul = (v) => (Array.isArray(v) ? v.map((x) => Number(x) * c) : (v === undefined || v === null ? 1 : Number(v)) * c);
    notes.push(`part ${i} (model "${p.model}", ${isSmooth(sub) ? 'smooth' : `pixel scale ${upm(sub)}`}): placed models are sized in metres in style:"smooth" and 1:1 in pixel units, so its part scale is multiplied by ${+c.toFixed(6)} to keep its real size`);
    return p.transform && p.transform.scale !== undefined ? { ...p, transform: { ...p.transform, scale: mul(p.transform.scale) } } : { ...p, scale: mul(p.scale) };
  });
  return d;
}
/** Helpers the skinning ops share with the rest of art_model. */
const BASE = { getModel, saveModel, build, variantOf: (engine, def) => variantOf(engine, def), writeGLB };
/** O2: the built model with its mesh skinned into a stored pose (compare a figure in a matching pose). */
function posedBuilt(engine, def, pose) {
  if (!def.skin || !def.skeleton) throw new Error(`pose: model "${def.name}" has no skin (figure {name} or skin {name} first)`);
  const built = build(engine, def), { S, sk } = skinnedOf(skinCtx(BASE, engine, built), def, built);
  if (pose !== 'rest' && !S.poses[pose]) throw new Error(`pose: unknown pose "${pose}" (poses: ${Object.keys(S.poses).join(', ') || 'none'})`);
  return { ...built, mesh: skinPosed(S, sk, poseState(S, pose === 'rest' ? {} : { pose })).mesh };
}
/** What the three.js preview (src/preview3/model.js) needs from here; `software` is its fallback image. */
const THREE_HELPERS = { build, placeFilter, rigOf, clipSamples, variantOf, models, base: BASE, assembleGLB: (...x) => assembleGLB(...x), software: previewImage };

// ---------- weapon handling (first-person): arms holding a gun model ----------
/** A definition in the units its meshes are built in: smooth -> internal (expanded), pixel unchanged. */
function unitDef(def) { return isSmooth(def) ? expandDef(def) : def; }
/** Clip keys built in internal units -> the stored definition's units (smooth: metres). */
function keysToStored(def, keys) { return isSmooth(def) ? keys.map((k) => ({ ...k, parts: partsOffsets(k.parts, 1 / UNITS_PER_METRE) })) : keys; }
/**
 * hold:{weapon:<gun> (rendering arms) | arms:<arms> (rendering the gun), clip?, carry?, attach?, both?, fix?}
 * -> per-frame samples of the rendered model (pose + root transform + hidden nodes) and the other model.
 */
function holdSetup(engine, def, built, info, a) {
  def = unitDef(def);
  const h = a.hold;
  if (!h || typeof h !== 'object' || Array.isArray(h)) throw new Error('hold must be {weapon:<gun model>} (on an arms model) or {arms:<arms model>} (on a gun), with carry?, attach?, clip?, both?, fix?');
  const selfGun = !!def.weapon;
  const otherName = selfGun ? h.arms : h.weapon;
  if (!otherName) throw new Error(selfGun ? 'hold on a gun needs arms:<arms model>' : 'hold on an arms model needs weapon:<gun model>');
  const odef = unitDef(getModel(engine, otherName)), obuilt = build(engine, odef), oinfo = rigOf(odef, obuilt, true);
  const [gdef, gbuilt, ginfo, adef, ainfo] = selfGun ? [def, built, info, odef, oinfo] : [odef, obuilt, oinfo, def, info];
  if (!gdef.weapon) throw new Error(`hold: model "${gdef.name}" has no weapon setting (create {template:"fp_rifle", weapon:true} or update {weapon:{grips:{grip_main:"grip_r", grip_support:"grip_l"}}})`);
  const gun = { def: gdef, info: ginfo, weapon: normalizeWeapon3D(gdef, ginfo, gbuilt) };
  const arms = { def: adef, info: ainfo, chainsInfo: armsChains(adef, ainfo) };
  if (h.carry !== undefined) { const st = typeof h.carry === 'string' ? h.carry : h.carry?.state; if (!gun.weapon.states[st]) throw new Error(`hold.carry: unknown state "${st}" (states: ${Object.keys(gun.weapon.states).join(', ')})`); }
  if (h.attach !== undefined) for (const n of [].concat(h.attach)) if (!gun.weapon.attachments[n]) throw new Error(`hold.attach: unknown attachment "${n}" (attachments: ${Object.keys(gun.weapon.attachments).join(', ') || 'none'})`);
  const clip = h.clip ?? a.clip;
  let gs, ms, loop;
  if (clip !== undefined && (gdef.clips || {})[clip]) { const cs = clipSamples(gdef, ginfo, clip, a.frames, a.fps); gs = cs.samples; ms = cs.ms; loop = cs.loop; }
  else if (clip !== undefined) throw new Error(`hold: the gun "${gdef.name}" has no clip "${clip}" (clips: ${Object.keys(gdef.clips || {}).join(', ') || 'none'})`);
  else gs = [{ time: 0, pose: selfGun ? resolveOffsets(gdef, ginfo, { pose: a.pose, parts: a.parts }) : new Map() }];
  const armsBase = selfGun ? new Map() : resolveOffsets(adef, ainfo, { pose: a.pose, parts: a.parts });
  const samples = gs.map((s) => {
    const sol = solveHold3D(gun, arms, { gunPose: s.pose, armsPose: armsBase, carry: h.carry, attach: h.attach, fix: !!h.fix });
    const inactive = Object.entries(gun.weapon.attachments).filter(([n]) => !sol.active.includes(n)).flatMap(([, x]) => x.parts);
    const gunHide = sol.hidden ? [ginfo.root] : inactive;
    const gunS = { info: ginfo, pose: s.pose, pre: sol.pre, hide: gunHide }, armS = { info: ainfo, pose: sol.arms, pre: null, hide: [] };
    return { time: s.time, self: selfGun ? gunS : armS, other: selfGun ? armS : gunS, gun: gunS, arms: armS, sol };
  });
  return { samples, ms, loop, gun, arms, clip: clip ?? null };
}

/** Posed world of one hold side under an optional angle transform. */
function holdPosed(side, angPre, extra = {}) {
  const pre = side.pre ? (angPre ? matMul(angPre, side.pre) : side.pre) : angPre;
  const hide = [...side.hide, ...(extra.hide || [])];
  return posedWorld(side.info, side.pose, { pre, ...extra, ...(hide.length ? { hide } : { hide: undefined }) });
}

/**
 * Gun visibility through the fp camera: onscreen = gun pixels in the frame / frame area (a gun
 * pushed off screen or holstered reads as gone); visible = share of those not covered by the arms.
 */
function gunVisibility(sample, size = [96, 72]) {
  const [w, h] = size;
  const cam = makeCamera('fp', w, h, [], {});
  const g = holdPosed(sample.gun, null).mesh, ar = holdPosed(sample.arms, null).mesh;
  if (!g.triangles) return null;
  const draw = (m) => renderCamera(groupsOf(m), cam, w, h, { bg: null }).data;
  const both = g.clone(); both.add(ar.clone());
  const G = draw(g), B = draw(both), A = ar.triangles ? draw(ar) : new Uint8ClampedArray(G.length);
  let own = 0, vis = 0;
  for (let i = 0; i < G.length; i += 4) {
    if (!G[i + 3]) continue;
    own++;
    if (B[i + 3] && (B[i] !== A[i] || B[i + 1] !== A[i + 1] || B[i + 2] !== A[i + 2] || !A[i + 3])) vis++;
  }
  return { visible: own ? Math.round((vis / own) * 100) / 100 : 0, onscreen: Math.round((own / (w * h)) * 1000) / 1000 };
}

/** Compact per-frame hold metrics for render replies. */
function holdReport(hold) {
  const W = hold.gun.weapon;
  const bad = [];
  hold.samples.forEach((s, i) => { const is = frameIssues3D(s.sol.metrics, null, W); if (is.length) bad.push({ frame: i, issues: is }); });
  return { gun: hold.gun.def.name, arms: hold.arms.def.name, states: [...new Set(hold.samples.map((s) => s.sol.metrics.state))], pass: !bad.length, ...(bad.length ? { issues: bad.slice(0, 6) } : {}), corrections: [...new Set(hold.samples.flatMap((s) => s.sol.metrics.corrections))] };
}

/**
 * animate {name:<arms>, clip, hold:{weapon:<gun>, clip?, carry?, attach?, fps?, bake_weapon?}}: bake an arms clip that
 * holds the gun on every key (sampled at fps, default 30); bake_weapon:"<clip>" also writes the gun's
 * carried / corrected motion as a clip on the gun model.
 */
function holdAnimate(engine, def, a, source) {
  if (!/^[\w.-]{1,64}$/.test(a.clip || '')) throw new Error('animate needs a "clip" name');
  if (def.weapon) throw new Error('animate {hold} bakes the ARMS clip: call it on the arms model with hold:{weapon:<gun>}');
  // smooth: solve in internal units (xdef, like the meshes); offsets go back to metres before saving
  const xdef = unitDef(def), built = build(engine, xdef), info = rigOf(xdef, built, true);
  const fps = Number(a.hold.fps ?? a.fps ?? 30);
  const graw = getModel(engine, a.hold.weapon), gx = unitDef(graw);
  const gclip = a.hold.clip ?? (graw.clips || {})[a.clip] ? (a.hold.clip ?? a.clip) : undefined;
  const probe = gclip ? clipSamples(gx, rigOf(gx, build(engine, gx), true), gclip, undefined, fps) : null;
  const hs = holdSetup(engine, xdef, built, info, { hold: { ...a.hold, clip: gclip }, frames: probe ? probe.samples.length + (probe.loop ? 0 : 0) : 1 });
  const chains = Object.values(hs.arms.chainsInfo.chains).flat();
  const keys = hs.samples.map((s) => ({ t: +s.time.toFixed(4), parts: Object.fromEntries(chains.filter((n) => s.sol.arms.has(n)).map((n) => [n, offsetOf(info.byName.get(n), s.sol.arms.get(n))])) }));
  const duration = probe ? probe.duration : 0;
  const clip = { keys: keys.length > 1 ? keys : [{ ...keys[0], t: 0 }], ...(probe?.loop ? { loop: true, duration } : duration ? { duration } : {}) };
  const ck = clipKeys(xdef, info, clip);
  const clips = { ...(def.clips || {}), [a.clip]: { ...clip, keys: keysToStored(def, clip.keys) } };
  saveModel(engine, { ...def, clips }, source, `clip ${a.clip} (held)`);
  let baked = null;
  if (a.hold.bake_weapon) {
    // the gun's top nodes carry the carry-state / correction transform per key
    const g = hs.gun, top = g.info.nodes.filter((n) => n.parent === g.info.root);
    const gkeys = hs.samples.map((s) => {
      const parts = {};
      for (const n of top) {
        const off = s.gun.pose.get(n.name);
        const L = off && off.q ? trsMatrix(off.t, off.q, off.s) : (() => { const x = nodeTRS(n, off); return trsMatrix(x.t, x.q, x.s); })();
        const M = matMul(s.sol.pre, L);
        parts[n.name] = offsetOf(n, { t: [M[3], M[7], M[11]], q: quatOfMat(M) });
      }
      for (const [nn, o] of s.gun.pose) if (!top.some((x) => x.name === nn)) { const node = g.info.byName.get(nn); if (node && o.q) parts[nn] = offsetOf(node, o); else if (o.rot) parts[nn] = { rot: o.rot, at: o.at, scale: o.scale }; }
      return { t: +s.time.toFixed(4), parts };
    });
    const gclips = { ...(graw.clips || {}), [a.hold.bake_weapon]: { keys: keysToStored(graw, gkeys), ...(probe?.loop ? { loop: true, duration } : duration ? { duration } : {}) } };
    saveModel(engine, { ...graw, clips: gclips }, source, `clip ${a.hold.bake_weapon} (carried)`);
    baked = a.hold.bake_weapon;
  }
  return { model: def.name, clip: a.clip, keys: ck.keys.length, duration: ck.duration, loop: ck.loop, held: holdReport(hs), ...(baked ? { weapon_clip: `${hs.gun.def.name}/${baked}` } : {}), next: `export {name:"${def.name}"} ships the held clip as a glTF animation; check {name:"${def.name}", hold:{weapon:"${hs.gun.def.name}"}} validates every clip and carry state` };
}

/** Workspace model definitions (name -> def), loaded on first use. */
export function modelDefs(engine) {
  return models(engine);
}
provideModelDefs(modelDefs); provideModelBuild((engine, def) => build(engine, def)); // DS1: design sheets render the built model; blueprintops.js / figureops.js read the store through src/modelstore.js (X5)

/**
 * preview {match:"<reference.png>", ...} (RL1 E): render the current look, estimate the reference's look (key light,
 * colour, exposure, contrast, backdrop, bloom), render again with it; the image is reference | before | after, the
 * reply carries the settings to keep and both measured differences.
 */
async function matchLook(engine, a0, source) {
  // X5: a stored presentation (look, set, lights) is the starting point; showroom only when the model has none
  const pres0 = getModel(engine, a0.name)?.presentation;
  const a1 = a0.look === undefined && (a0.env === undefined || a0.env === null) && !(pres0 && (pres0.look || pres0.env)) ? { ...a0, look: 'showroom' } : a0;
  // INT4: a .jpg / .jpeg reference goes through FM1's decoder (baseline JPEG); PNG paths and canvas names as before
  const ref = typeof a0.match === 'string' && /\.jpe?g$/i.test(a0.match) ? loadPhoto(engine, a0.match) : loadImage(engine, a0.match, 'match');
  const stored = getModel(engine, a1.name);
  const ax = withFxPreview(withKeyLight(withLook(withStage({ ...a1, match: undefined }, stored))));
  const { def, a } = restShown(withFxTime(freshDef(engine, stored, source), ax.fx_time), ax);   // X6: hide / only
  const base = resolveEnvironment(a.env && typeof a.env === 'object' && !Array.isArray(a.env) ? a.env : a.env ?? 'studio');
  // INT4: a placed camera (compare perspective's preview_view, FM1's fitted camera): the key light from the model's shading
  const v0 = (a.views ?? (a.view !== undefined ? [a.view] : []))[0];
  const fitted = v0 && typeof v0 === 'object' && Array.isArray(v0.pos) && Array.isArray(v0.look);
  // the call's lengths are already internal units here (style conversion at the op's entry): the mesh is read unscaled
  // X3: cast shadow on a ground plane (ground:<y> | true = the model's lowest point, which a set's floor also uses)
  // and facet shading per material, combined with a confidence (src/preview3/lightest.js)
  // X6: the ground can be a part of the model: ground:"<part id>" | ["<id>", ..], or parts / paths / masses with
  // ground:true (used when the call gives no ground). Those parts receive the shadow, the rest casts it.
  const gKeys = typeof a0.ground === 'string' ? a0.ground.split(',').map((x) => x.trim()).filter(Boolean) : Array.isArray(a0.ground) ? a0.ground : null;
  const split = gKeys || a0.ground === undefined || a0.ground === null ? splitGround(def, gKeys) : null;
  const fitLight = fitted ? (img) => {
    if (split && split.rest) {
      const Tr = trisWithGroups(build(engine, split.ground).mesh).T, { T, G } = trisWithGroups(build(engine, split.rest).mesh);
      const sh = lightFromReceiver(T, Tr, v0, img);
      return { ...estimateLight(T, v0, img, { G, shadow: sh }), ground_parts: split.keys };
    }
    const { T, G } = trisWithGroups(build(engine, def).mesh);
    let minY = Infinity; for (let i = 1; i < T.length; i += 3) minY = Math.min(minY, T[i]);
    const ground = typeof a0.ground === 'number' ? a0.ground : a0.ground === true || (a0.ground !== false && a.set) ? minY : null;
    return estimateLight(T, v0, img, { ground, G });
  } : null;
  const r = await matchPreview(a, (args) => threePreview(engine, def, args, THREE_HELPERS), () => ref, base, fitLight);
  const W = r.before.width, H = r.before.height, refImg = { width: W, height: H, data: resampleRef(r.ref, W, H) };
  const sheet = packImages([{ img: refImg, label: 'reference' }, { img: r.before, label: 'before' }, { img: r.afterImg, label: 'after (matched)' }], { labels: true, checker: false, columns: 3 });
  const { image: _i, views: _v, ...rest } = r.after;
  // X3: inside the model's silhouette through the fitted camera, a full-frame photo gets tone / edge / placement scores
  let photo = null;
  if (fitted) {
    const cam = camOf({ ...v0, size: [W, H] }), { id } = rasterFaces(trisWithGroups(build(engine, split?.rest ?? def).mesh).T, cam, W, H);   // X6: the ground parts are not the subject
    const mask = new Uint8Array(W * H); for (let k = 0; k < W * H; k++) mask[k] = id[k] >= 0 ? 1 : 0;
    const after = photoCompare(refImg, r.afterImg, mask, [r.ref.width, r.ref.height]), before = photoCompare(refImg, r.before, mask, [r.ref.width, r.ref.height]);
    photo = { ...after, before: before.why ? before : { tone_mean_diff: before.tone.mean_diff, edges_f1: before.edges.f1 }, note: 'scores inside the model silhouette (fitted camera); worst boxes are reference image pixels [x0, y0, x1, y1]' };
  }
  return { model: def.name, image: encodePNG(sheet.width, sheet.height, sheet.data), ...rest, look_match: { ...r.look_match, ...(photo ? { silhouette: photo } : {}) }, next: `keep the look: ${r.look_match.keep}; edit any field of settings and preview again` };
}
/**
 * X6: hide / only on a preview of the model at rest (no pose, clip, parts, place): the shown parts as a definition
 * (src/model/partfilter.js), so every renderer, turntable and camera fit sees only them. A posed or place preview keeps
 * its own node filter. -> {def, a (without hide / only when applied), note}
 */
function restShown(def, a) {
  if (!(a.hide || a.only) || a.clip !== undefined || a.pose !== undefined || a.parts || wantsPlace(a) || isSkinned(def)) return { def, a };
  const f = filterDef(def, { hide: a.hide, only: a.only });
  if (!f) return { def, a };
  const { hide: _h, only: _o, ...rest } = a;
  return { def: f.def, a: rest, note: f.note };
}
const resampleRef = (img, w, h) => { const out = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const sx = Math.min(img.width - 1, Math.floor(((x + 0.5) * img.width) / w)), sy = Math.min(img.height - 1, Math.floor(((y + 0.5) * img.height) / h)); out.set(img.data.subarray((sy * img.width + sx) * 4, (sy * img.width + sx) * 4 + 4), (y * w + x) * 4); out[(y * w + x) * 4 + 3] = 255; } return out; };

/** Small game-camera thumbnail (PNG Buffer) of a model definition, for the UI. */
export function modelThumbnail(engine, def, size = 128) {
  return previewImage(engine, def, { views: ['game'], size }).image;
}

/**
 * Build a model as an in-memory .glb (same scene as art_model export, no files written).
 * Used by export and by the web UI's 3D viewer.
 */
export function assembleGLB(engine, def0, { normal = false, instances = false, scale = Number(def0.scale ?? 32), up, atlas = false, ctmFile, bump, file = `${def0.name}.glb`, args = {}, zone = null } = {}) {
  let def = expandDef(def0);
  if (isSkinned(def)) {
    // skinned: one skinned mesh + bone tree + baked clips (art_model skeleton / skin)
    const bad = ['impostor', 'collision', 'occluder', 'cull', 'static', 'split', 'walk'].filter((k) => args[k]);
    if (instances || atlas || bad.length) throw new Error(`${[...bad, instances && 'instances', atlas && 'atlas'].filter(Boolean).join(', ')}: not available on skinned models yet`);
    const built = build(engine, def, { normal, ...(bump !== undefined ? { bump } : {}) });
    return assembleSkinned(skinCtx(BASE, engine, built), def, built, { scale, up, file, args });
  }
  const keepGpu = (!(rigLayout(def) || def.sockets || def.clips) || !!args.static) && args.profile !== 'roblox' && args.profile !== 'minimal';
  // scenes: placements export as EXT_mesh_gpu_instancing sets (three); instances:false = merged; roblox / minimal = one node per placement
  const sceneMode = isScene(def) ? (args.instances === false ? 'merged' : args.profile === 'roblox' || args.profile === 'minimal' ? 'nodes' : 'gpu') : null;
  let built = build(engine, def, { normal, instances: sceneMode ? sceneMode !== 'merged' : instances, keepGpu, ...(bump !== undefined ? { bump } : {}) });
  let info = rigOf(def, built);
  const kitMeta = {}, kitResult = {};
  if (args.static) {
    // bake a pose (rest by default) into one plain mesh: LODs, impostors and cull apply; sockets become marker nodes
    if (!info) throw new Error('static: the model has no rig (named parts / sockets / clips): export it without static');
    const pose = args.static === true ? undefined : String(args.static);
    const pw = posedWorld(info, resolveOffsets(def, info, { pose }));
    const moved = (k) => {
      if (!k.node || !info.byName.has(k.node)) return k;
      const n = info.byName.get(k.node), W = pw.world.get(k.node), R = n.R, d = [k.pos[0] - n.joint[0], k.pos[1] - n.joint[1], k.pos[2] - n.joint[2]];
      const l = [R[0] * d[0] + R[4] * d[1] + R[8] * d[2], R[1] * d[0] + R[5] * d[1] + R[9] * d[2], R[2] * d[0] + R[6] * d[1] + R[10] * d[2]];
      const { node, ...rest } = k;
      return { ...rest, pos: [W[0] * l[0] + W[1] * l[1] + W[2] * l[2] + W[3], W[4] * l[0] + W[5] * l[1] + W[6] * l[2] + W[7], W[8] * l[0] + W[9] * l[1] + W[10] * l[2] + W[11]] };
    };
    const sockets = [...pw.sockets].map(([name, s]) => ({ kind: 'socket', pos: s.pos, dir: s.forward, data: { socket: name.replace(/^socket_/, ''), ...(info.sockets.find((x) => x.name === name)?.exact ? { exact: true } : {}) } }));
    built = { ...built, mesh: pw.mesh, layout: null, markers: [...(built.markers || []).map(moved), ...sockets] };
    def = { ...def, sockets: undefined, clips: undefined, poses: undefined };
    info = null;
    kitMeta.static = { pose: pose ?? 'rest', note: 'rig baked into one mesh; sockets exported as marker nodes socket_<name> (extras.marker "socket", dir = look)' };
    kitResult.static = pose ?? 'rest';
  }
  let meshes = [], nodes = [], animations, rigClips, rigIndex = null, socketNames = null, sceneExtras = null;
  const socketNotes = [];
  if (info) {
    // rig: one node (own mesh, local TRS) per named part, sockets as empty nodes, clips as animations
    const rs = rigScene(def, info, { sockets: socketMode(args, def) });
    ({ meshes, nodes, animations } = rs);
    // RL1: facet_tone on each rig node's mesh (the node meshes are split from the parts, without the built mesh's tone)
    const tone = normFacetTone(def0.facet_tone);
    if (tone) meshes = meshes.map((m) => { const groups = [...m.groups]; applyFacetTone({ groups: new Map(groups.map((g, i) => [i, g])) }, tone); return { ...m, groups }; });
    rigIndex = rs.index;
    rigClips = rs.clips;
    socketNames = rs.socketNames;
    socketNotes.push(...rs.socketNotes);
    const meshOf = new Map();
    for (const [k, it] of built.instances.entries()) {
      if (!meshOf.has(it.model)) { meshes.push({ name: it.model, groups: it.mesh.groups.values() }); meshOf.set(it.model, meshes.length - 1); }
      nodes.push({ name: `${it.model}_${k}`, mesh: meshOf.get(it.model), matrix: it.matrix, instance: { model: it.model } });
      nodes[0].children.push(nodes.length - 1);
    }
    if (!meshes.length) throw new Error('model has no triangles to export');
  } else if (sceneMode && sceneMode !== 'merged') {
    // zone files (scene export) keep the root parts in the "rest" zone only
    if (built.mesh.triangles && (!zone || zone.root)) { meshes.push({ name: def.name, groups: built.mesh.groups.values() }); nodes.push({ name: def.name, mesh: 0 }); }
    const r = sceneInstanceNodes(built, { mode: sceneMode, keep: zone ? zone.keep : null, meshBase: meshes.length });
    meshes.push(...r.meshes); nodes.push(...r.nodes);
    if (!nodes.length) throw new Error(zone ? `zone ${zone.name} has nothing in it` : 'model has no triangles to export');
    sceneExtras = { scene: { mode: sceneMode, sets: r.sets.length, instances: r.sets.reduce((t, x) => t + x.count, 0), ...(zone ? { zone: zone.name } : {}), ...(built.scene.spec.environment ? { environment: built.scene.spec.environment } : {}), ...(built.scene.spec.vista ? { vista: built.scene.spec.vista } : {}) } };
    // a zone file carries the sockets of its own placements only
    if (zone && zone.keepPos && built.markers) built = { ...built, markers: built.markers.filter((k) => k.kind !== 'socket' || !k.data?.placement || zone.keepPos(k.pos)) };
    kitMeta.scene_sets = r.sets;
  } else {
    if (built.mesh.triangles) { meshes.push({ name: def.name, groups: built.mesh.groups.values() }); nodes.push({ name: def.name, mesh: 0 }); }
    const meshOf = new Map();
    for (const [k, it] of built.instances.entries()) {
      if (!meshOf.has(it.model)) { meshes.push({ name: it.model, groups: it.mesh.groups.values() }); meshOf.set(it.model, meshes.length - 1); }
      nodes.push({ name: `${it.model}_${k}`, mesh: meshOf.get(it.model), matrix: it.matrix });
    }
    if (!nodes.length && !built.gpu) throw new Error('model has no triangles to export'); // GPU-instanced greebles become nodes in exportExtras
    if (instances) for (const n of nodes.slice(built.mesh.triangles ? 1 : 0)) n.instance = { model: n.name.replace(/_\d+$/, '') };
  }
  const ctm = ctmUsed(built);
  const ctmNames = Object.keys(ctm);
  let extras = ctmNames.length ? { ctm: { file: ctmFile || `${def.name}.ctm.json`, tilesets: ctmNames } } : undefined;
  if (sceneExtras) extras = { ...(extras || {}), ...sceneExtras };
  if (info) extras = { ...(extras || {}), rig: { nodes: info.nodes.length, sockets: socketNames, clips: Object.keys(rigClips) } };
  const uvx = uvExtras(engine, built);
  if (uvx) extras = { ...(extras || {}), uv: uvx };
  // surface / render-cost extras (only when asked for: plain exports are unchanged); side files are written by ext.after()
  const ext = wantsExtras(def, built, args) ? exportExtras(engine, def, built, args, { scale, file, info, meshes, nodes, writeGLB, variantDef: variantOf(engine, def), buildDef: (d) => build(engine, d, { tex: built.tex, normal, keepGpu }) }) : null;
  if (ext) ({ meshes, nodes } = ext);
  // walkability (export walk:true): navmesh node + collider / trigger marker nodes; otherwise those markers stay out
  if (built.markers && built.markers.some((k) => WALK_KINDS.has(k.kind))) {
    if (args.walk) {
      const nav = navMesh(built.markers);
      if (nav.triangles) {
        meshes = [...meshes, { name: `${def.name}_walk`, groups: nav.groups.values() }];
        nodes = [...nodes, { name: `${def.name}_walk`, mesh: meshes.length - 1, proxy: true, extras: { navmesh: true, visible: false, note: 'walkable surface (one quad per walk area): hide it, feed it to the navmesh / character controller' } }];
      }
      const ks = built.markers.filter((k) => WALK_KINDS.has(k.kind));
      kitMeta.walk = { areas: ks.filter((k) => k.kind === 'walk').length, colliders: ks.filter((k) => k.kind === 'collider').length, triggers: ks.filter((k) => k.kind === 'trigger').length, navmesh: `${def.name}_walk`, note: 'collider_<n> = box colliders (extras w/h/d units, room); trigger_<n> = door / ladder / lift trigger volumes; walk_<n> = walk areas; seat_<n> / spawn_<n> = seat sockets and spawn points' };
      kitResult.walk = { navmesh_triangles: nav.triangles, colliders: kitMeta.walk.colliders, triggers: kitMeta.walk.triggers, areas: kitMeta.walk.areas };
    } else built = { ...built, markers: built.markers.filter((k) => !WALK_KINDS.has(k.kind)), walkMarkers: built.markers.filter((k) => WALK_KINDS.has(k.kind)) }; // walkMarkers: the three.js place preview still finds the tagged floors
  }
  // lights + markers (plumes, hardpoints, doors, screens, spawns) as empty nodes with extras
  if (built.markers && built.markers.length) {
    const r = addMarkerNodes(nodes, built.markers, scale, info ? { info, index: rigIndex } : null, { sockets: socketMode(args, def) });
    nodes = r.nodes;
    socketNotes.push(...r.socketNotes);
    if (r.socketNames.length) socketNames = [...(socketNames || []), ...r.socketNames]; // socket markers are listed with the rig sockets
    kitMeta.markers = { lights: r.lights, nodes: r.count, list: markerMeta(built.markers, scale), note: 'Empty nodes light_<n> (extras.light {type, color, intensity, range units, dir?, angle?}) and <kind>_<n> / socket_<name> (extras.marker). Place real lights sparingly: the biggest intensity x range first; emissive textures already glow.' };
    kitResult.markers = r.count; kitResult.lights = r.lights;
  }
  const budget = normBudget(args.budget);
  if (args.split || budget) {
    meshes = materialize(meshes);
    const lim = args.split === true || args.split === undefined ? ROBLOX_TRIS : Number(args.split);
    if (!(lim >= 100)) throw new Error('split must be true (20000 triangles per mesh, the Roblox MeshPart limit) or a triangle count >= 100');
    if (args.split) {
      const r = splitScene(meshes, nodes, lim);
      ({ meshes, nodes } = r);
      kitMeta.split = { max_triangles: lim, meshes: r.split };
      kitResult.split = r.split.length ? r.split.map((x) => `${x.mesh}: ${x.triangles} -> ${x.chunks} meshes`) : 'no mesh over the limit';
    }
    if (budget) {
      const tris = sceneTriangles(meshes, nodes), dc = sceneDrawCalls(meshes, nodes);
      const big = meshes.map((m) => ({ name: m.name, t: m.groups.reduce((s, g) => s + g.idx.length / 3, 0) })).filter((m) => m.t > budget.mesh);
      if (tris > budget.triangles) throw new Error(`budget ${budget.name}: ${tris} triangles > ${budget.triangles} (art_model budget {name:"${def.name}"} lists the costliest parts; lower hull rings / segments, greeble density, or use lods)`);
      if (big.length) throw new Error(`budget ${budget.name}: mesh ${big.map((m) => `${m.name} (${m.t})`).join(', ')} over ${budget.mesh} triangles per mesh: export with split:true`);
      kitMeta.budget = { class: budget.name, triangles: tris, limit: budget.triangles, mesh_limit: budget.mesh, draw_calls: dc };
      kitResult.budget = { class: budget.name, triangles: tris, limit: budget.triangles, draw_calls: dc };
    }
  }
  // materials v2 (profiles, packing, extensions, tangents, vertex data): only when something asks for it
  meshes = meshes.map((m) => ({ ...m, groups: [...m.groups] })); // group iterators -> arrays (read twice below)
  const v2 = exportV2(def, built, args, { meshes, nodes, ext, scale, file, info });
  if (v2) meshes = v2.meshes;
  // E4 plants: export {wind:true} writes _WIND = [sway weight, flutter] on plant primitives (packages/three applyWind)
  const windPrims = args.wind ? windAttributes(meshes) : 0;
  if (args.wind) kitResult.wind = windPrims ? { primitives: windPrims, attribute: '_WIND [sway weight 0 base..1 top, flutter 0 trunk..1 foliage]', runtime: 'packages/three applyWind(scene)' } : 'no plant materials in this export: nothing written';
  if (isSmooth(def)) extras = { ...(extras || {}), style: 'smooth', class: def.class, texel_density: def.texel_density, units: 'metres' };
  // RL1: the presentation (look, set, light) rides in asset.extras: packages/three createStudio + createSet + createLightRig rebuild it
  if (def0.presentation) extras = { ...(extras || {}), presentation: checkPresentation(def0.presentation) };
  const { glb, stats } = writeGLB({ meshes, nodes, animations }, { scale, up, atlas, ...(atlas ? atlasPalette(engine, def0) : {}), name: def.name, extras, ...(isSmooth(def) ? { sampling: 'smooth' } : {}), ...(v2 ? { ...v2.glbOpts, v2: v2.v2 } : ext ? ext.glbOpts : {}) });
  if (v2) finishV2(v2, glb, stats);
  const kit = Object.keys(kitMeta).length || Object.keys(kitResult).length ? { meta: kitMeta, result: kitResult } : null;
  return { glb, stats, built, info, rigClips, ctm, ctmNames, ext, v2, kit, uv: uvx, socketNames, socketNotes };
}
/** Atlas facts for the glTF asset extras / meta (art_model unwrap), or null. */
function uvExtras(engine, built) {
  const u = built.unwrap;
  if (!u || !u.canvas || u.stale || u.missing || u.error) return null;
  const b = engine.docs.get(u.canvas)?.meta?.uv?.baked || {};
  return { canvas: u.canvas, size: u.size, texel_px: u.texel, ...(isSmooth(built.def) ? { px_per_metre: +(UNITS_PER_METRE / u.texel).toFixed(1) } : {}), islands: u.islands, hash: u.hash, cohesion: b.passes || [] };
}
/** The cohesion report an export checks (multi-part textured models only), or null when it does not check the model. */
function cohesionOf(engine, def, built) {
  if (built.mesh.faces.length > 5000 || allPlants(def)) return null; // plants: shared ramp textures by design
  const parts = new Set();
  for (const g of built.mesh.groups.values()) if (!g.overlay && g.faces && g.tex.width * g.tex.height > 1) for (const f of g.faces) if (f.pi !== undefined) parts.add(f.pi);
  if (parts.size < 2 && !def.unwrap) return null;
  const doc = built.unwrap?.canvas ? engine.docs.get(built.unwrap.canvas) : null;
  return cohesionCheck(def, built, { anchor: anchorOf(def, built), atlasDoc: doc?.meta?.uv ? doc : null, full: true });
}
/** Export reply: the cohesion report when it fails (multi-part textured models only). */
function exportCohesion(engine, def, built) {
  try {
    const r = cohesionOf(engine, def, built);
    if (!r || r.pass) return null;
    const warning = seamWarning(engine, def, built, r);
    return { pass: false, score: r.score, issues: r.issues.slice(0, 3).map((x) => `${x.id}: ${x.detail}`), fix: r.issues.find((x) => x.level === 'error')?.fix, ...(warning ? { warning } : {}) };
  } catch { return null; }
}
const SHIP_TEMPLATES = new Set(['fighter', 'dropship', 'hauler', 'capital_ring']);
/** Create reply for a ship template: it is a stock outline, and the triangles may be over the budget of its class. */
function templateNote(def, s) {
  if (!SHIP_TEMPLATES.has(def.template)) return null;
  const size = s.bounds_px?.size, tris = s.triangles;
  let note = `Stock ${def.template} outline: every seed gives the same silhouette. Make it yours by changing ${def.template === 'fighter' ? 'layout, wings, proportions and livery' : 'layout, proportions and livery'} (art_help {topic:"3d", section:"ship-kits"}).`;
  if (size && tris) {
    const cls = shipClass(Math.max(size[0], size[2]), Number(def.scale ?? 32)), B = SCALE_CLASSES[cls].triangles;
    if (tris > B) note += ` ${tris} triangles is over the ${cls} class budget of ${B} by ${tris - B} (${Math.round((tris / B) * 100)}%): lower hull rings / segments or greeble density (art_model budget {name:"${def.name}"} lists the costliest parts).`;
  }
  return note;
}
/** Total size of the regular files under `dir`, stopping early once it passes `limit`. */
function dirBytes(dir, limit) {
  let total = 0;
  const walk = (d) => {
    for (const e of fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }) : []) {
      if (total > limit) return;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else total += fs.statSync(p).size;
    }
  };
  walk(dir);
  return total;
}
/** Remove `trial-*` folders of earlier suggest runs older than an hour (a run that was killed before its cleanup). */
function sweepTrials(home) {
  try {
    for (const e of fs.readdirSync(home, { withFileTypes: true })) {
      if (!e.isDirectory() || !e.name.startsWith('trial-')) continue;
      const p = path.join(home, e.name);
      if (Date.now() - fs.statSync(p).mtimeMs > 3600e3) fs.rmSync(p, { recursive: true, force: true });
    }
  } catch { /* nothing to sweep */ }
}
/**
 * Run `fn(trialEngine)` on a throwaway copy of the workspace (the models and canvases) in a `trial-*` folder inside the
 * Agent Art home (never the system temp directory), removed in a finally, so a trial unwrap never touches the real atlas.
 * Returns {value}, or {skipped: why} when the workspace is too big to copy (> 40 MB) or the trial threw.
 */
function onWorkspaceCopy(engine, fn) {
  let tmp = null, trial = null;
  try {
    const dirs = [['models', modelDir(engine)], ['canvases', engine.canvasDir]];
    if (dirs.reduce((s, [, d]) => s + dirBytes(d, 40e6), 0) > 40e6) return { skipped: 'the workspace is over 40 MB, too big to copy for a trial' };
    engine.flush?.();
    tmp = fs.mkdtempSync(path.join(engine.home, 'trial-'));
    for (const [n, d] of dirs) if (fs.existsSync(d)) fs.cpSync(d, path.join(tmp, n), { recursive: true });
    trial = new engine.constructor({ home: tmp });
    return { value: fn(trial) };
  } catch (e) { return { skipped: `the trial failed: ${String(e.message).split('\n')[0].slice(0, 100)}` }; } finally {
    if (trial) { for (const t of trial.saveTimers.values()) clearTimeout(t); trial.saveTimers.clear(); }
    if (tmp) try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* swept by the next run */ }
  }
}
/**
 * Atlas-keeping re-unwraps tried in this order (all of them keep the atlas: contact shading, edge wear, paint): the
 * seam placement `front` straight at the viewer, a finer texel (which also evens out the density), a wider hinge angle,
 * the seam placement turned a little to the left. The first one that raises the score with no seam left on a visible
 * face is the fix.
 */
const ATLAS_TRIES = [{ front: [0, 0, 1] }, { texel: 0.5 }, { angle: 70 }, { front: [-0.3, 0.45, 1] }];
const tryLabel = (u) => Object.entries(u).map(([k, v]) => `${k}:${JSON.stringify(v)}`).join(',');
const hasAtlas = (built) => !!(built.unwrap && built.unwrap.canvas && !built.unwrap.stale && !built.unwrap.missing);
const FLAT_FIX = (def) => (SHIP_TEMPLATES.has(def.template) ? `art_model create {name:"${def.name}", template:"${def.template}", seed:<same>, length:<same>, textures:"flat", overwrite:true} (flat colours have no texture seams; edits made after create are lost)` : null);
/**
 * art_model unwrap {name, unwrap:{do:"suggest", seconds?}}: the call that clears a texture seam on a visible face. The
 * candidates run in a fixed order, each on a copy of the workspace (the real atlas is not touched), so the same model
 * gives the same answer. The deadline (seconds, default 8) is a hard one: it is checked between the unwrap steps and
 * every 256 texels of the bake, a candidate it cuts is listed under not_tried (with the reason), and no other fix is
 * named in its place.
 */
function suggestUnwrap(engine, def, o) {
  // (engine.clock: the time source; a test passes a virtual one so the deadline does not depend on the machine's speed)
  const now = () => (engine.clock ? engine.clock() : Date.now()), t0 = now(), limit = o.seconds ?? 8, deadline = t0 + limit * 1000, n = def.name;
  sweepTrials(engine.home);
  const built = build(engine, def), r = cohesionOf(engine, def, built);
  const done = (extra) => ({ model: n, ...(r ? { cohesion_score: r.score } : {}), ...extra, seconds: +((now() - t0) / 1000).toFixed(1), deadline_seconds: limit });
  if (!r) return done({ suggest: null, note: `the cohesion check covers textured models of up to 5000 faces (this one has ${built.mesh.faces.length}) and parts that share an atlas, so there is no seam report to fix` });
  const seams = r.issues.filter((x) => x.id === 'front_seam');
  if (!seams.length) return done({ suggest: null, note: 'no texture seam on a visible face, so there is nothing to fix here (art_model unwrap {name, unwrap:{do:"check"}} lists the other cohesion issues)' });
  if (!hasAtlas(built)) return done({ suggest: seamFix(def, built), note: 'this model has no current atlas, so there is no re-unwrap to try' });
  const tried = [], notTried = [];
  let found = null;
  for (const unwrap of ATLAS_TRIES) {
    if (found) break;
    const label = tryLabel(unwrap);
    if (now() >= deadline) { notTried.push(`${label} (deadline reached)`); continue; }
    const res = onWorkspaceCopy(engine, (trial) => {
      trial.deadline = deadline; trial.clock = engine.clock;
      try { trial.run('model_unwrap', { name: n, unwrap }); } catch (e) { if (e.deadline) return { cut: true }; throw e; }
      const d = models(trial).get(n), r2 = cohesionOf(trial, d, build(trial, d));
      return { score: r2 ? r2.score : 100, seam: !!r2 && r2.issues.some((x) => x.id === 'front_seam') };
    });
    if (res.skipped) { notTried.push(`${label} (${res.skipped})`); continue; }
    if (res.value.cut) { notTried.push(`${label} (cut by the ${limit} s deadline while it ran)`); continue; }
    tried.push(`${label}: score ${res.value.score}${res.value.seam ? ', seam stays' : ''}`);
    if (res.value.score > r.score && !res.value.seam) found = { call: `art_model unwrap {name:"${n}", unwrap:${JSON.stringify(unwrap)}}`, score: res.value.score };
  }
  const lists = () => ({ tried, ...(notTried.length ? { not_tried: notTried } : {}) });
  if (found) return done({ suggest: `${found.call} (keeps the atlas; seam moved off the visible face: score ${r.score} -> ${found.score})`, ...lists() });
  // no atlas-keeping call helped: per-part textures, with what that loses
  let off = null;
  if (now() < deadline) {
    try {
      const d2 = { ...def, unwrap: false }, r2 = cohesionOf(engine, d2, build(engine, d2)), s2 = r2 ? r2.score : 100;
      if (s2 > r.score && !(r2?.issues || []).some((x) => x.id === 'front_seam')) off = `art_model update {name:"${n}", unwrap:false} (per-part textures, no seam on a visible face: score ${r.score} -> ${s2}); it drops the atlas: contact shading, edge wear and painted detail are lost`;
    } catch { /* no result for unwrap:false */ }
  } else notTried.push('unwrap:false (deadline reached)');
  const flat = FLAT_FIX(def);
  const fallback = off || flat;
  const note = notTried.length
    ? `${notTried.length} of ${ATLAS_TRIES.length + 1} candidates were not tried (see not_tried); run again with a longer deadline: unwrap:{do:"suggest", seconds:${Math.min(120, Math.max(30, limit * 4))}}${fallback ? `. Until then: ${fallback}` : ''}`
    : fallback ? `no re-unwrap that keeps the atlas clears this seam. ${fallback}` : 'no single call clears this seam: fix the parts named in the export warning one by one (tile:true or wrap:"repeat" on them)';
  return done({ suggest: notTried.length ? null : fallback, note, ...lists() });
}
/** The cheap fix for a seam on a model without a current atlas (nothing to try), or null. */
function seamFix(def, built) {
  if (!hasAtlas(built) && built.mesh.triangles <= 6000) return `art_model unwrap {name:"${def.name}"} (one atlas with the seams moved to the back)`;
  return FLAT_FIX(def);
}
/**
 * First line of the export reply when a texture seam sits on a visible face: what is wrong and the one call that
 * clears it. Nothing is tried here (an export must stay fast). Models without an atlas get the unwrap call (auto unwrap
 * works up to 6000 triangles), template ships over that limit the flat-colour template, models with an atlas the call
 * that tries the re-unwraps on a copy (unwrap {do:"suggest"}, any size, 8 s by default).
 */
function seamWarning(engine, def, built, r) {
  const seams = r.issues.filter((x) => x.id === 'front_seam');
  if (!seams.length) return null;
  const n = def.name, edges = seams.reduce((s, x) => s + (Number(/\((\d+) edge/.exec(x.detail)?.[1]) || 1), 0);
  const where = [...new Set(seams.flatMap((x) => x.parts))].slice(0, 3).join(', ');
  const head = `Texture seam on a visible face (${edges} edge${edges > 1 ? 's' : ''}${where ? `: ${where}` : ''}; cohesion score ${r.score}/100).`;
  const fix = hasAtlas(built) ? `art_model unwrap {name:"${n}", unwrap:{do:"suggest"}} (tries the re-unwraps that keep the atlas on a copy, within 8 s, and names the call that clears the seam)` : seamFix(def, built);
  return fix ? `${head} Fix: ${fix}. Then export again.` : `${head} No single call clears it: fix the parts named above one by one (tile:true or wrap:"repeat" on them; cohesion.fix lists the options).`;
}

/** Export reply: how socket nodes are named, and how to get the exact name (rig sockets and socket markers). */
function socketHint(info, built, a, def, renamed = []) {
  const prefixed = !socketMode(a, def) && ((info?.sockets || []).some((s) => !s.exact) || (built.markers || []).some((k) => k.data?.socket && !k.data.exact));
  const note = [...(prefixed ? ['for socket nodes named exactly <name> export with socket_prefix:false (the pixel style writes socket_<name>)'] : []), ...renamed];
  return note.length ? { socket_note: note.join('; ') } : {};
}

/** Per-part fallback note of the automatic unwrap; smooth models say what it means for their density. */
function unwrapNote(def, note) {
  if (!isSmooth(def)) return note;
  return `${note}. Smooth model: the automatic one-atlas unwrap did not run, so the part textures map at texel_density ${classSpec(def).texel_density} px per metre (tiled) without the cohesion bake; multiple atlases come with a later package`;
}

/** X2: preview / match views given as {fit:"<form camera id>"} -> the fitted camera object; its image size when none is set. */
function fitViews(engine, a) {
  if (!a || !a.name) return a;
  let size = null;
  const one = (v) => { const c = resolveFit(engine, a.name, v); if (c === v) return v; size = size ?? c.size; const { image: _i, size: _s, ...cam } = c; return cam; };
  let out = a;
  if (a.view && typeof a.view === 'object') out = { ...out, view: one(a.view) };
  if (Array.isArray(a.views)) out = { ...out, views: a.views.map(one) };
  if (size && out.size === undefined && out.width === undefined && out.height === undefined) out = { ...out, size };
  // Y3: one fitted view at a requested size keeps the reference's shape and framing: size:n = the longer side n px;
  // another aspect = the same frame centred between bars (fit_box, applied to the finished image)
  else if (size && !(Array.isArray(out.views) && out.views.length > 1) && typeof out.views !== 'string') {
    const f = fitFrame(size, out);
    if (f) { const { width: _w, height: _h, ...rest } = out; out = { ...rest, size: f.size, ...(f.box ? { fit_box: f.box } : {}) }; }
  }
  return out;
}
