// art_model preview {renderer:"three"}: the same model states, views and contact sheets as the software preview
// (src/modelops.js previewImage), drawn by three.js through the runtime package in a headless browser.
//
// The model goes to the page as .glb built in memory (nothing is written to the workspace):
//   - the model at rest: assembleGLB, the export path's scene (rig nodes, GPU instances, materials v2 with the
//     "three" profile: what the web viewer's Material / Rendered modes load);
//   - a changed state (pose, clip frame, skinned pose, damage, morph, lod): that state's mesh, written by writeGLB
//     with the same materials v2 pass (one .glb per clip frame).
// Cameras are fitted in Node with the software rules (./cameras.js), so the framing matches; the shots come back as
// RGBA and are packed with the software's packImages (same labels, same sheet layout, same pixel size).
// Any failure of the browser path returns the software image with renderer:"software (<why>)".
import { writeGLB } from '../glb.js';
import { exportV2, finishV2 } from '../matops.js';
import { encodePNG } from '../png.js';
import { packImages } from '../sheet.js';
import { expandDef } from '../kitparts.js';
import { isSmooth } from '../model/style.js';
import { isSkinned, skinCtx, skinnedOf, skinSamples, skinPosed } from '../skinops.js';
import { resolveOffsets, posedWorld } from '../modelrig.js';
import { damagedBuilt } from '../damageops.js';
import { previewExtrasMesh } from '../modelexport.js';
import { viewCameras, frameCamera, fixedCam, boundsOf } from './cameras.js';
import { groundlessBounds } from '../model/mesh.js';
import { wantsPlace, placeGuard, placeSize, placeViews, figureDef, placeSetup, planScale, drawPlanOverlay, overBackground } from '../placeview.js';
import { skyImage, cameraPitch } from '../raster3d.js';
import { softwareOnly, threeOptions, threeSize, shotImage, tileBudget, previewViewOpts } from './options.js';
import { previewService, PreviewError } from './service.js';
import { envList, envReply, envWithPlaceOptions, envSoftwareArgs, envSoftwareNote, envNightNote } from './env.js';
import { resolveVista, vistaLayout, VISTA_KINDS } from './vistapresets.js';
import { decodePNG } from '../png.js';
import { fxJob, fxReply } from '../fx3d/preview.js';
import { stageJob, stageReply, stageSoftwareNote } from './stage.js';
import { blackShots, blackReply } from './renderguard.js';

const groupsOf = (mesh) => [...mesh.groups.values()].filter((g) => g.idx.length);
const DEFAULT_VIEWS = ['game', 'front', 'side', 'top', 'iso'];

/** The export options of a preview .glb: the "three" profile's materials, no tangents (three derives them per pixel). */
const PREVIEW_ARGS = Object.freeze({ profile: 'three', tangents: false });

/** Style smooth (P0.1): the asset extras and LINEAR sampling an exported smooth .glb carries (modelops.js assembleGLB). */
const styleOpts = (def) => (isSmooth(def) ? { extras: { style: 'smooth', class: def.class, texel_density: def.texel_density, units: 'metres' }, sampling: 'smooth' } : {});

/** One state's mesh as an in-memory .glb with the export's materials v2 pass (profile three, no tangents). */
function meshGLB(def, built, mesh, scale) {
  let meshes = [{ name: def.name, groups: groupsOf(mesh) }];
  const nodes = [{ name: def.name, mesh: 0 }];
  try {
    const v2 = exportV2(def, built, { ...PREVIEW_ARGS }, { meshes, nodes, ext: null, scale, file: `${def.name}.glb`, info: null });
    if (v2) {
      const { glb, stats } = writeGLB({ meshes: v2.meshes, nodes }, { scale, name: def.name, ...styleOpts(def), ...v2.glbOpts, v2: v2.v2 });
      finishV2(v2, glb, stats);
      return glb;
    }
  } catch { /* plain materials below */ }
  meshes = [{ name: def.name, groups: groupsOf(mesh) }];
  return writeGLB({ meshes, nodes }, { scale, name: def.name, ...styleOpts(def) }).glb;
}

/** Bounding-box corners of meshes (px): the fit points makeCamera takes for a clip sheet. */
function corners(meshes) {
  const fit = [];
  for (const m of meshes) { const b = m.bounds(); for (const x of [b.min[0], b.max[0]]) for (const y of [b.min[1], b.max[1]]) for (const z of [b.min[2], b.max[2]]) fit.push([x, y, z]); }
  return fit;
}

/**
 * The plan of a preview: what to load, which cameras, how to pack, and the reply fields the software path gives.
 * Throws the software path's errors for the same bad arguments.
 */
function plan(engine, def, a, h, smooth = false) {
  const scale = Number(def.scale ?? 32);
  if (wantsPlace(a)) placeGuard(a);
  const views = (mesh, glb, vlist, size, reply, built0 = null) => {
    // FM1: size:[w,h] / width + height / aspect, frame:[part ids], notes on view keys no camera reads
    const vo = previewViewOpts(a, built0 || {});
    const S = threeSize(size, (vlist?.length === 1 ? 384 : 192)), [W, H] = vo.size ? vo.size.map((v) => threeSize(v, S)) : [S, S];
    // X4: a ground sheet (cloth, ground:true parts) is left out of the framing: the views fit the object on it
    const gb = vo.bounds ? null : groundlessBounds(mesh), fb = vo.bounds ?? gb;
    const { cams, labels } = viewCameras(groupsOf(mesh), vlist || DEFAULT_VIEWS, W === H ? S : [W, H], scale, fb ? { bounds: fb } : {});
    return { glbs: [glb], meshes: [mesh], cams, shots: cams.map((_, i) => [0, i]), W, H, labels, ...(vo.size && cams.length === 1 ? { single: true } : {}), pack: { columns: Math.min(cams.length, 3) }, reply: { ...reply, ...(gb ? { framing: 'the ground sheet is left out of the framing (frame:[ids] to choose)' } : {}), triangles: mesh.triangles, ...(vo.notes.length ? { notes: vo.notes } : {}) } };
  };
  const damage = a.damage !== undefined && a.damage !== null;
  const posing = a.clip !== undefined || a.pose !== undefined || a.bones || a.morph;
  if (!damage && !(isSkinned(def) && posing) && a.lod === undefined && !a.morph && a.clip === undefined && a.pose === undefined && !a.parts) {
    // the model at rest: one build, inside the export path (the software preview also builds once)
    if (wantsPlace(a) && (a.only || a.hide)) {
      // hide / only: the parts filtered by name, exported like the rest model (the filtered scene is built once, not cached)
      const built = h.build(engine, def, a.bump !== undefined ? { bump: a.bump } : {});
      const mesh = h.placeFilter(def, built, a);
      if (mesh) return placePlan(engine, def, a, h, { glb: meshGLB(def, built, mesh, scale), mesh, markers: built.markers || [], built }, scale, smooth);
    }
    const r = restModel(engine, def, a, h, scale);
    if (wantsPlace(a)) return placePlan(engine, def, a, h, r, scale, smooth);
    const mb = r.mesh.bounds();
    return { ...views(r.mesh, r.glb, a.views ?? (a.view !== undefined ? [a.view] : undefined), Array.isArray(a.size) ? undefined : a.size, {}, { partBounds: r.built?.partBounds, parts: def.parts }), vista: r.built?.scene?.spec?.vista ?? null, leaves: r.built?.scene?.spec?.leaves ?? null, vistaBox: { min: mb.min.map((v) => v / scale), max: mb.max.map((v) => v / scale) } };
  }
  let built = h.build(engine, def, a.bump !== undefined ? { bump: a.bump } : {});
  if (damage) {
    if (isSkinned(def) && posing) throw new Error('damage previews one static state: drop channel / clip / pose, or drop damage');
    built = damagedBuilt(def, built, a.damage);
  }
  const clipSheet = (meshes, fitMeshes, view, times, reply) => {
    const S = threeSize(a.size, 192);
    const { cam, label } = frameCamera(view, S, S, corners(fitMeshes), scale, { fov: a.fov });
    return {
      glbs: meshes.map((m) => meshGLB(def, built, m, scale)), cams: [cam], shots: meshes.map((_, i) => [i, 0]), W: S, H: S,
      labels: times.map((t) => ({ label: `t=${t.toFixed(2)}s`, sub: null })), pack: { columns: Math.min(meshes.length, a.columns ?? 3) },
      reply: { ...reply, view: label, frames: times.map((t) => +t.toFixed(3)) },
    };
  };
  if (isSkinned(def) && (a.clip !== undefined || a.pose !== undefined || a.bones || a.morph)) {
    const { S: Sk, sk } = skinnedOf(skinCtx(h.base, engine, built), def, built);
    const ss = skinSamples(Sk, sk, { ...a, frames: a.frames ?? (a.clip !== undefined ? 6 : 1) });
    const posed = ss.samples.map((s) => skinPosed(Sk, sk, s.state).mesh);
    if (a.clip !== undefined) return clipSheet(posed, posed, a.view ?? 'side', ss.samples.map((s) => s.time), { clip: a.clip, triangles: posed[0].triangles, skinned: true });
    return views(posed[0], meshGLB(def, built, posed[0], scale), a.views || (a.view ? [a.view] : undefined), a.size, { pose: a.pose ?? null, skinned: true });
  }
  const posedAO = a.ao && a.clip === undefined && (a.pose !== undefined || a.parts) && a.lod === undefined && !a.morph;
  if (!posedAO && (a.lod !== undefined || a.morph)) {
    const { mesh, lodInfo } = previewExtrasMesh(def, built, a, { variantDef: h.variantOf(engine, def), buildDef: (d) => h.build(engine, d, { tex: built.tex }) });
    return views(mesh, meshGLB(def, built, mesh, scale), a.views, a.size, lodInfo ? { lod: lodInfo } : {});
  }
  if (a.clip !== undefined || a.pose !== undefined || a.parts) {
    const info = h.rigOf(def, built, true);
    const filter = { only: a.only, hide: a.hide };
    if (a.clip !== undefined) {
      const { samples } = h.clipSamples(def, info, a.clip, a.frames ?? 6);
      const posed = samples.map((s) => posedWorld(info, s.pose, filter).mesh);
      const full = a.only || a.hide ? samples.map((s) => posedWorld(info, s.pose).mesh) : posed;
      const view = a.view ?? (a.views && a.views.length === 1 ? a.views[0] : 'side');
      return clipSheet(posed, full, view, samples.map((s) => s.time), { clip: a.clip, triangles: built.mesh.triangles });
    }
    const { mesh } = posedWorld(info, resolveOffsets(def, info, { pose: a.pose, parts: a.parts }), filter);
    if (a.view !== undefined && (a.view === 'fp' || (typeof a.view === 'object' && a.view.pos))) {
      const S = threeSize(a.size, 384);
      const { cam } = frameCamera(a.view, S, S, [], scale, { fov: a.fov });
      return { glbs: [meshGLB(def, built, mesh, scale)], cams: [cam], shots: [[0, 0]], W: S, H: S, single: true, labels: [{ label: 'fp' }], reply: { pose: a.pose ?? null, triangles: mesh.triangles } };
    }
    return views(mesh, meshGLB(def, built, mesh, scale), a.views || (a.view ? [a.view] : undefined), a.size, { pose: a.pose ?? null });
  }
  return views(built.mesh, meshGLB(def, built, built.mesh, scale), a.views, a.size, {});   // a damage state, at rest
}

const hexOf = (c) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

/**
 * A place preview (src/placeview.js: named shots, fog, sky, scale figure): the same cameras the software preview uses, placed
 * with the page's fixed cameras; fog goes to the page (three.js Fog / FogExp2), the sky and the plan's scale bar are drawn by
 * Node behind and over the shot ({post} per camera, applied after the shot comes back). A roofed place's plan and aerial
 * come from a second .glb cut at the section height. r: {glb, mesh, markers, built}.
 */
function placePlan(engine, def, a, h, r, scale, smooth) {
  const groups = groupsOf(r.mesh);
  const P = placeSetup(groups, r.markers || [], a, { ppm: scale, smooth, buildFigure: (hp) => h.build(engine, figureDef(hp)).mesh });
  const S = threeSize(placeSize(a), 192), b = boundsOf(groups), an = P.analysis;
  const glbs = [r.glb];
  let sectionIdx = 0;
  if (P.section) {
    const cutGroups = P.section.groups.filter((g) => g.idx.length);
    sectionIdx = glbs.push(meshGLB(def, r.built, { groups: new Map(cutGroups.map((g, i) => [i, g])) }, scale)) - 1;
  }
  const cams = [], labels = [], post = [], which = [];
  for (const s of P.shots) {
    if (s.kind === 'ortho') {
      cams.push({ ...frameCamera('top', S, S, s.fit, scale).cam, fixed: true });
      post.push({ plan: planScale(s.fit, S) });
    } else {
      const reach = Math.hypot(s.pos[0] - b.center[0], s.pos[1] - b.center[1], s.pos[2] - b.center[2]) + b.radius * 1.2;
      const cam = fixedCam({ pos: s.pos, look: s.look, fov: s.fov, label: s.label }, scale, b, { near: (s.shot === 'aerial' ? 1 : 0.1) * scale, far: reach }).cam;
      cams.push(cam);
      post.push({ sky: P.sky ? { pitch: cameraPitch(cam.basis[2]), fov: s.fov } : null });
    }
    which.push(P.section && (s.shot === 'plan' || s.shot === 'aerial') ? sectionIdx : 0);
    labels.push({ label: s.label, sub: s.sub });
  }
  const free = placeViews(a);
  const vlist = free && free.length ? free : P.shots.length || P.vistaAsked ? [] : undefined;
  if (vlist === undefined || vlist.length) {
    const v = viewCameras(groups, vlist || ['game', 'front', 'side', 'top', 'iso'], S, scale);
    v.cams.forEach((cam, i) => {
      cams.push(cam); labels.push(v.labels[i]); which.push(0);
      post.push({ sky: P.sky && cam.type === 'persp' ? { pitch: cameraPitch(cam.basis[2]), fov: cam.fov } : null });
    });
  }
  // a huge scene cannot be drawn in many tiles inside the page's time: keep the first eye, the plan, the aerial, then the rest in order
  const cut = [];
  const maxTiles = Math.max(1, Math.floor(tileBudget() / Math.max(1, r.mesh.triangles)));
  if (cams.length > maxTiles) {
    const rank = (l, i) => (/^eye 1/.test(l) ? 0 : l === 'plan' ? 1 : l === 'aerial' ? 2 : 3 + i);
    const order = labels.map((x, i) => [rank(x.label, i), i]).sort((p, q) => p[0] - q[0]).map((p) => p[1]);
    const keep = new Set(order.slice(0, maxTiles));
    const pick = (arr) => arr.filter((_, i) => keep.has(i));
    cut.push(...labels.filter((_, i) => !keep.has(i)).map((x) => x.label));
    const tiles = [which, cams, labels, post].map(pick);
    [which, cams, labels, post].forEach((arr, k) => arr.splice(0, arr.length, ...tiles[k]));
  }
  let figureIdx = -1;
  if (P.figureMesh) {
    const meshes = [{ name: 'figures', groups: groupsOf(P.figureMesh) }];
    figureIdx = glbs.push(writeGLB({ meshes, nodes: [{ name: 'figures', mesh: 0 }] }, { scale, name: 'figures' }).glb) - 1;
  }
  const f = P.fog;
  const job = {
    ...(f ? { fog: f.kind === 'exp2' ? { color: hexOf(f.color), density: f.density * scale } : { color: hexOf(f.color), near: f.start / scale, far: f.end / scale } } : {}),
    ...(figureIdx >= 0 ? { extras: [figureIdx] } : {}),
    fit: { min: [an.box.min[0] / scale, an.y0 / scale, an.box.min[1] / scale], max: [an.box.max[0] / scale, an.y1 / scale, an.box.max[1] / scale] },
  };
  const lit = a.lighting === undefined ? { lighting: 'exterior_day (the default for places; lighting:"studio" | "interior" changes it)' } : { lighting: a.lighting };
  return { glbs, cams, shots: cams.map((_, i) => [which[i], i]), W: S, H: S, labels, pack: { columns: Math.min(cams.length, 3) }, vistaAsked: !!P.vistaAsked, reply: { ...P.info, ...lit, ...(cut.length ? { tiles_cut: cut, notes: [...(P.info.notes || []), `three draws ${cams.length} of ${cams.length + cut.length} tiles (${r.mesh.triangles} triangles would not fit the page time): cut ${cut.join(', ')}; renderer:"software" draws them all`] } : {}), triangles: r.mesh.triangles }, job, post, sky: P.sky, scale, vista: r.built?.scene?.spec?.vista ?? null, leaves: r.built?.scene?.spec?.leaves ?? null, vistaBox: job.fit, floorM: (P.info?.place?.floor_level ?? 0) };
}

/**
 * The model at rest as the export path builds it ({glb, mesh}: mesh = every triangle in px, for the camera fit), kept
 * for the last few model versions: a second preview of an unchanged model (other views, size, lighting) skips the
 * build. The key covers what the build reads: the definition, bump, and a stamp of every canvas and model. A stamp is
 * the object's identity (a process-wide counter given to each Doc / definition object the first time it is seen) plus
 * its edit count and time: a canvas deleted and recreated, or restored from the trash, is a new object, so it never
 * matches an older stamp even when its name and edit count are the same.
 *
 * Preview-only export: the rest-pose scene without clip baking, with the "three" profile's materials (height-derived
 * normal maps, ORM packing) but without its tangent generation (three derives the normal-map frame per pixel).
 */
const REST = new WeakMap();
const IDS = new WeakMap();
let nextId = 1;
const idOf = (o) => { let i = IDS.get(o); if (!i) IDS.set(o, (i = nextId++)); return i; };
export function restKey(engine, def, a, h) {
  const docs = [...engine.docs.values()].map((d) => `${d.name}#${idOf(d)}:${d.version}:${d.updated ?? 0}`).join(',');
  const mods = [...h.models(engine).values()].map((m) => `${m.name}#${idOf(m)}:${m.updated || 0}`).join(',');
  return JSON.stringify([def, a.bump ?? null, docs, mods]);
}
function restModel(engine, def, a, h, scale) {
  const key = restKey(engine, def, a, h);
  let cache = REST.get(engine);
  if (!cache) REST.set(engine, (cache = new Map()));
  const hit = cache.get(key);
  if (hit) { cache.delete(key); cache.set(key, hit); return hit; }
  const opts = { scale, ...(a.bump !== undefined ? { bump: a.bump } : {}) };
  const rest = def.clips ? { ...def, clips: undefined } : def;
  let r;
  try { r = h.assembleGLB(engine, rest, { ...opts, args: { ...PREVIEW_ARGS } }); } catch { r = h.assembleGLB(engine, rest, opts); }
  // GPU-instanced greebles stay instances in the .glb; the camera fit sees them merged, like the software preview
  let mesh = r.built.mesh;
  if (r.built.gpu?.length) { mesh = mesh.clone(); for (const it of r.built.gpu) for (const M of it.mats) mesh.add(it.mesh.clone().transform(M)); }
  if (r.built.scene && r.built.instances.length) { mesh = mesh.clone(); for (const it of r.built.instances) mesh.add(it.mesh.clone().transform(it.matrix)); } // scene placements: GPU instances in the glb
  const out = { glb: r.glb, mesh, markers: [...(r.built.markers || []), ...(r.built.walkMarkers || [])], built: r.built }; // walk markers left out of the glb still tag the floors
  cache.set(key, out);
  while (cache.size > 2) cache.delete(cache.keys().next().value);
  return out;
}

/**
 * The three.js preview of a model. h: modelops helpers {build, rigOf, clipSamples, variantOf, models, base, assembleGLB,
 * software(engine, def, a) -> the software preview reply}.
 */
/** X10: the base plane (lowest y, metres) of the ground parts (a mat, ground:true) in a mesh, or null when none. */
export function groundTop(mesh, scale) {
  if (!mesh || !mesh.groups) return null;
  let top = Infinity;
  for (const g of mesh.groups.values()) if (g.faces) for (const f of g.faces) if (f.gnd) for (let q = f.v; q < f.v + f.vc; q++) top = Math.min(top, g.pos[q * 3 + 1]);
  return top === Infinity ? null : +(top / scale).toFixed(4);
}
/** Y4: the middle of every part's box in the glb's units (metres), for naming a mesh in a glare warning by part / mass id. */
export function partCentres(mesh, def) {
  if (!mesh || !mesh.groups) return null;
  const scale = Number(def.scale ?? 32) || 1, parts = def.parts || [], box = new Map();
  for (const g of mesh.groups.values()) if (g.faces) for (const f of g.faces) {
    if (f.pid === undefined || f.gnd) continue;
    let b = box.get(f.pid); if (!b) box.set(f.pid, (b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]));
    for (let q = f.v; q < f.v + f.vc; q++) for (let k = 0; k < 3; k++) { const v = g.pos[q * 3 + k]; if (v < b[k]) b[k] = v; if (v > b[k + 3]) b[k + 3] = v; }
  }
  return [...box].map(([pid, b]) => { const q = parts[pid]; return { id: q ? q.id ?? q.name ?? `part ${pid}` : `part ${pid}`, c: [0, 1, 2].map((k) => (b[k] + b[k + 3]) / 2 / scale) }; });
}
export async function threePreview(engine, def0, a, h) {
  const smooth = isSmooth(def0), def = expandDef(def0);
  const t0 = performance.now();
  const envs = a.env !== undefined && a.env !== null ? envWithPlaceOptions(envList(a.env), a, Number(def.scale ?? 32)) : null;
  const fallback0 = (why) => (envs ? softwareEnvPreview(engine, def0, a, h.software, envs, why) : { ...h.software(engine, def0, a), renderer: `software (${why})` });
  const fallback = (why) => { const r = fallback0(why); return a.set || a.light ? { ...r, notes: [...(r.notes || []), stageSoftwareNote] } : r; };
  const only = softwareOnly(a);
  if (only) return fallback(only);
  const o = threeOptions(wantsPlace(a) && a.lighting === undefined ? { ...a, lighting: 'exterior_day' } : a);   // places are outdoors unless said otherwise
  const p = plan(engine, def, a, h, smooth);
  if (envs && p.vista && p.vistaBox) vistaShot(p, envs, wantsPlace(a));
  if (p.vistaAsked && envs && !p.labels.some((l) => l.label === 'vista')) noVistaShot(p);
  if (envs) envPlan(p, envs, wantsPlace(a), a, o.background);
  else if (p.vista) p.reply = { ...p.reply, notes: [...(p.reply.notes || []), VISTA_NOTE] };
  const tPlan = performance.now();
  // X10 item 8: the set floor: set.floor (a height, "y0") as given; else a ground part's top (a mat, ground:true); else the lowest point
  let floorWhy = null;
  if (envs && a.set && typeof a.set === 'object') {
    const f = a.set.floor, gy = f === undefined ? groundTop(p.meshes && p.meshes[0], Number(def.scale ?? 32)) : null;
    if (typeof f === 'number') floorWhy = f === 0 ? 'set.floor y0' : 'set.floor';
    else if (gy !== null) { a = { ...a, set: { ...a.set, floor: gy } }; floorWhy = 'the base of the ground part'; }
    else floorWhy = 'the model\'s lowest point (set.floor:"y0" or a height in metres moves it)';
  }
  let res;
  try {
    res = await (h.service || previewService()).render(p.glbs, { cams: p.cams, shots: p.shots, width: p.W, height: p.H, lighting: o.lighting, ao: o.ao, ...(a.light_follow === false ? { follow: false } : {}), ...(p.job || {}), ...fxJob(a), ...(envs ? stageJob(a) : {}) });
  } catch (e) {
    if (e instanceof PreviewError) return fallback(e.message);
    throw e;
  }
  const tRender = performance.now();
  // X10 item 3: a near-uniformly black view says so and names the geometry that can blacken a frame
  const black = blackShots(res.shots, p.W, p.H);
  if (black.length) { const parts = def.parts || []; p.reply = { ...p.reply, ...blackReply(black, p.labels, p.meshes && p.meshes[0], (pid) => { const q = parts[pid]; return q ? q.id ?? q.name ?? `part ${pid}` : `part ${pid}`; }, res.shots) }; }
  const imgs = res.shots.map((s, i) => {
    const po = p.post && p.post[i];
    if (po && po.plan) return drawPlanOverlay(shotImage(s.rgba, p.W, p.H, [30, 33, 40]), po.plan, p.scale);   // the plan on the software preview's backdrop
    if (po && po.env) return shotImage(s.rgba, p.W, p.H, po.env);   // env: the sky is in the shot (perspective), or its horizon behind it (orthographic)
    if (po && po.sky) return overBackground(shotImage(s.rgba, p.W, p.H, null), skyImage(p.W, p.H, p.sky, po.sky));
    return shotImage(s.rgba, p.W, p.H, o.background);
  });
  let image, viewsOut;
  if (p.single) {
    image = encodePNG(p.W, p.H, imgs[0].data);
    viewsOut = [{ view: 'fp', pixels: res.shots[0].drawn }];
  } else {
    const items = imgs.map((img, i) => ({ img, label: p.labels[i].label, sub: p.labels[i].sub }));
    const sheet = packImages(items, { labels: true, checker: false, columns: p.pack.columns });
    image = encodePNG(sheet.width, sheet.height, sheet.data);
    viewsOut = p.reply.frames ? null : items.map((it, i) => ({ view: it.label, pixels: res.shots[i].drawn }));
  }
  if (process.env.AGENT_ART_PREVIEW_DEBUG) process.stderr.write(`[preview3] plan ${Math.round(tPlan - t0)} ms, render ${Math.round(tRender - tPlan)} ms (page ${JSON.stringify(res.ms)}), pack ${Math.round(performance.now() - tRender)} ms, glb ${p.glbs.map((b) => b.length).join('+')} B, texture hits ${res.textureHits ?? 0}\n`);
  const kind = res.info?.kind === 'software' ? 'software GL' : 'GPU';
  if (res.vista && p.reply.vista) { const v = res.vista; p.reply = { ...p.reply, vista: `${v.skyline} structures, ${v.clouds} clouds, ${v.traffic} traffic lights, ${v.beacons} beacons around the place; ${v.triangles} triangles, ${v.drawCalls} draws (tier ${v.tier}); reaches ${v.reach} m from the centre. In frame: ${p.vistaFrames || 'n/a'}` }; }
  if (envs && res.emissive === 0 && envs.some((e) => e.params.emissive >= 2)) p.reply = { ...p.reply, notes: [...(p.reply.notes || []), envNightNote] };
  return {
    image, ...p.reply, ...(viewsOut ? { views: viewsOut } : {}), ...(fxReply(a) ? { fx: fxReply(a) } : {}), ...(envs ? stageReply(a, res.set, res.rig, res.shots, res.shots.some((s) => s && s.glare && s.glare.length) ? partCentres(p.meshes && p.meshes[0], def) : null) : {}), ...(floorWhy && a.set ? { floor: floorWhy } : {}),
    ao: res.ao === 'off' ? 'off' : 'screen-space (GTAO)',
    renderer: `three (${kind}${res.retried ? ', retried' : ''})`, ms: Math.round(performance.now() - t0),
  };
}

/** A camera basis like cameras.js fixedCam: [x, y, z], z from the look point to the eye. */
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const norm3 = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return v.map((x) => x / l); };
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** The vista's structures in a perspective camera's frame (deck or top inside the view), by the same layout the page draws. */
function inFrame(cam, L) {
  if (cam.type !== 'persp') return 0;
  const [xc, yc, zc] = cam.basis, t = Math.tan(((cam.fov ?? 60) * Math.PI) / 360);
  const sees = (q) => { const v = sub3(q, cam.pos), z = -dot3(v, zc); return z > 1 && Math.abs(dot3(v, xc) / z) < t && Math.abs(dot3(v, yc) / z) < t; };
  return L.skyline.filter((s) => sees([s.x, s.y, s.z]) || sees([s.x, s.y + VISTA_KINDS[s.kind].y1 * s.hs * s.s, s.z])).length;
}
/**
 * A place with a vista, previewed with env: one more shot, from the deck edge at eye height looking out toward the
 * densest 45-degree sector of the skyline (a place preview), and the count of structures each view has in frame (the
 * reply says which views show the vista). Layout = the page's (same code, same bounds, first env's sea height).
 */
function vistaShot(p, envs, place) {
  const spec = p.vista, b = p.vistaBox;
  const L = vistaLayout(resolveVista(spec, envs[0].params), b, { tier: spec.tier ?? 'medium', seaY: envs[0].params.cloud_sea.height });
  if (place && L.skyline.length) {
    const [cx, cz] = L.centre, sec = new Array(8).fill(0);
    for (const s of L.skyline) sec[Math.floor(((Math.atan2(s.z - cz, s.x - cx) + 2 * Math.PI) % (2 * Math.PI)) / (Math.PI / 4)) % 8]++;
    const best = sec.indexOf(Math.max(...sec)), a = ((best + 0.5) * Math.PI) / 4, dir = [Math.cos(a), 0, Math.sin(a)];
    // from the centre to the box edge along that bearing, 1.5 m back from it, at eye height on the floor
    const hx = (b.max[0] - b.min[0]) / 2, hz = (b.max[2] - b.min[2]) / 2;
    const reach = Math.max(1, Math.min(Math.abs(dir[0]) > 1e-6 ? hx / Math.abs(dir[0]) : Infinity, Math.abs(dir[2]) > 1e-6 ? hz / Math.abs(dir[2]) : Infinity) - 1.5);
    const y = (p.floorM ?? 0) + 1.7, pos = [cx + dir[0] * reach, y, cz + dir[2] * reach], look = [cx + dir[0] * 400, y + 8, cz + dir[2] * 400];
    const zc = norm3(sub3(pos, look)), xc = norm3(cross3([0, 1, 0], zc)), yc = cross3(zc, xc);
    p.cams.push({ type: 'persp', fixed: true, basis: [xc, yc, zc], pos, fov: 70, near: 0.1, far: 2000 });
    p.shots.push([0, p.cams.length - 1]);
    p.labels.push({ label: 'vista', sub: 'OUT FROM THE EDGE' });
    if (p.post) p.post.push({ sky: null });
    if (!p.pack.columns) p.pack = { ...p.pack, columns: 1 };   // shots:["vista"] alone: this is the only tile
    p.reply = { ...p.reply, notes: [...(p.reply.notes || []), `shot "vista" added: from the deck edge at eye height toward the densest part of the skyline (bearing ${Math.round((a * 180) / Math.PI)} deg from +x); free views:[{pos, look}] looking out show more of it`] };
  }
  // which views have the vista in frame (a view looking down at the place shows little of it)
  const counts = p.shots.map(([, c], i) => [p.labels[i].label, inFrame(p.cams[c], L)]);
  p.vistaFrames = counts.map(([l, n]) => `${l} ${n}${n ? '' : ' (looks away from it)'}`).join(', ');
}
/** shots:["vista"] asked, but no vista shot could be made: an error when it was the only shot, else a note that says why. */
function noVistaShot(p) {
  const why = !p.vista ? 'this model has no scene.vista (art_help {topic:"3d", section:"time-of-day"})' : 'the vista has no skyline to look at';
  if (!p.cams.length) throw new Error(`shots "vista" shows nothing: ${why}`);
  p.reply = { ...p.reply, notes: [...(p.reply.notes || []), `shot "vista" is skipped: ${why}`] };
}
/** A place with scene.vista previewed without env: the vista needs the time of day. */
const VISTA_NOTE = 'scene.vista (clouds, skyline, traffic) is drawn with env: preview {env:"pink_dusk"}';
const rgbOf = (hex) => [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16));

/**
 * Turn a plan into its env version (in place): every shot once per environment ([glb, cam, env]; a row per view, a
 * column per time of day when there are several), the page job carries the env specs instead of the fog, and the
 * reply names the environment. Orthographic views get the env's horizon behind them (a plan keeps its backdrop).
 */
function envPlan(p, envs, place, a, background = null) {
  const n = envs.length, shots = [], labels = [], post = [];
  p.shots.forEach(([g, c], i) => envs.forEach((e, k) => {
    shots.push([g, c, k]);
    labels.push(n > 1 ? { label: p.labels[i].label, sub: e.label.toUpperCase() } : p.labels[i]);
    const po = p.post && p.post[i];
    // X1: a background works with every look and env: the sky is left out of the shot and the background goes behind it
    post.push(po && po.plan ? po : { env: background ?? (p.cams[c].type === 'persp' ? [0, 0, 0] : rgbOf(e.params.sky.horizon)) });
  }));
  // the page draws every tile of a call in one go: keep what fits its time, in order
  const tris = Math.max(1, p.reply.triangles || 1), maxTiles = Math.max(n, Math.floor(tileBudget() / tris));
  const notes = [];
  if (shots.length > maxTiles) {
    const keep = Math.floor(maxTiles / n) * n;
    notes.push(`three draws ${keep} of ${shots.length} env tiles (${tris} triangles would not fit the page time): fewer views or one env draws the rest`);
    shots.length = keep; labels.length = keep; post.length = keep;
  }
  p.shots = shots; p.labels = labels; p.post = post;
  if (n > 1) { p.single = false; p.pack = { columns: n }; }
  const { fog: _f, ...job } = p.job || {};
  p.job = { ...job, envs: envs.map((e) => e.spec), ...(background ? { backdrop: true } : {}), ...(place ? {} : { catcher: true }), ...(p.vista ? { vista: p.vista } : {}), ...(p.leaves ? { leaves: p.leaves } : {}) };
  const reply = { ...p.reply, env: envReply(envs), ...(p.vista ? { vista: 'clouds, skyline and traffic around the place (scene.vista, tier medium)' } : {}) };
  if (place || a.lighting !== undefined) reply.lighting = `env ${envs.map((e) => e.label).join(', ')} (sky, sun and shadow, haze, clouds; ${a.lighting !== undefined ? `lighting:"${a.lighting}" is not used with env` : 'replaces the lighting rig'})`;
  delete reply.fog;
  if (notes.length) reply.notes = [...(reply.notes || []), ...notes];
  p.reply = reply;
}

/**
 * The software preview of env: each environment mapped to the software's sky, fog and mood lighting, one sheet per
 * environment stacked in a column (labelled with the env), and a note that says what was left out.
 */
export function softwareEnvPreview(engine, def0, a, software, envs, why = '') {
  const ppm = Number(def0.scale ?? 32);
  const replies = envs.map((e) => software(engine, def0, envSoftwareArgs(a, e, ppm)));
  const first = replies[0];
  let image = first.image;
  if (replies.length > 1) {
    const items = replies.map((r, i) => ({ img: decodePNG(Buffer.from(r.image)), label: envs[i].label }));
    const sheet = packImages(items, { labels: true, checker: false, columns: 1 });
    image = encodePNG(sheet.width, sheet.height, sheet.data);
  }
  const { image: _i, ...rest } = first;
  return { image, ...rest, env: envReply(envs), renderer: why ? `software (${why})` : 'software', notes: [...(rest.notes || []), envSoftwareNote(envs, why)] };
}
