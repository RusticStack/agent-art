// art_model blueprint / build_layers / linework (W3): design in 2D first, build 3D from the drawing.
// The blueprint lives on the model definition (def.blueprint); build_layers and linework write parts that
// carry the "bp:" / "bp_line:" marker in their id, so a rebuild replaces exactly what they made and keeps
// every hand-made part.
import fs from 'node:fs';
import { encodePNG, decodePNG } from './png.js';
import { modelDefs } from './modelops.js';
import { reviewBlueprint } from './model/bpreview.js';
import { normBlueprint, validate, layerParts, lineParts, sheetImage, traceImage, VIEWS } from './model/blueprint.js';
import { drawFigureOverlay, figureViewPoints } from './figureops.js';
import { FIGURE_MATERIALS } from './model/figure.js';
import { withPlan, planSheets } from './place/ops.js';

const BP = 'bp:', LN = 'bp_line:';
const isBp = (p) => p && typeof p.id === 'string' && (p.id.startsWith(BP) || p.id.startsWith(LN));
const isLine = (p) => p && typeof p.id === 'string' && p.id.startsWith(LN);
/** Ids get the build marker; boolean targets follow. */
const mark = (parts, pre) => parts.map((p, i) => ({ ...p, id: p.id !== undefined ? `${pre}${p.id}` : `${pre}~${i}`, ...(p.target !== undefined ? { target: `${BP}${p.target}` } : {}) }));
const r4 = (v) => Math.round(v * 1e4) / 1e4;

function stored(engine, name) {
  const def = modelDefs(engine).get(name);
  if (!def) throw new Error(`no model "${name}": blueprint {name, blueprint:{units:"m", views:{side:{paths:[..]}}}} creates it`);
  return def;
}
function grid(images, gap = 8) {
  const W = Math.max(...images.map((i) => i.width)), H = images.reduce((s, i) => s + i.height, 0) + gap * (images.length - 1);
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) data.set([24, 26, 31, 255], i * 4);
  let y0 = 0;
  for (const im of images) { for (let y = 0; y < im.height; y++) data.set(im.data.subarray(y * im.width * 4, (y + 1) * im.width * 4), ((y0 + y) * W) * 4); y0 += im.height + gap; }
  return { width: W, height: H, data };
}
/** Write parts into the model: the earlier build of the same kind is replaced, everything else kept. */
function writeParts(engine, name, keep, made, extra = {}) {
  const def = modelDefs(engine).get(name);
  if (def && def.style !== 'smooth') throw new Error(`model "${name}" is in the pixel style; a blueprint builds parts in metres: use a new name, or update {name, style:"smooth"} first`);
  const parts = [...(def?.parts ?? []).filter(keep), ...made];
  if (!def) return engine.run('model_create', { name, style: 'smooth', class: 'fp_weapon', normals: 'flat', unwrap: false, parts, ...extra });
  return engine.run('model_update', { name, parts, ...extra });
}
const brief = (r) => ({ triangles: r.triangles, ...(r.size_m ? { size_m: r.size_m } : {}), ...(r.warnings ? { warnings: r.warnings } : {}) });

export const BLUEPRINT_OPS = {
  /**
   * blueprint {name, blueprint?} stores (validated) | {name, from_image:{canvas|path, width_m, view?, tolerance?, depth?}}
   * traces paths in | {name} reads the counts | sheet:true (or views) renders the drawing.
   */
  model_blueprint(a) {
    if (!a.name) throw new Error('blueprint needs name (the model the blueprint belongs to)');
    let bp = a.blueprint;
    let traced = null;
    if (a.from_image) {
      const f = a.from_image;
      let img;
      if (f.canvas) { const d = this.docs.get(f.canvas); if (!d) throw new Error(`from_image: no canvas "${f.canvas}"`); img = d.composite ? d.composite() : { width: d.width, height: d.height, data: d.layers[0].data }; }
      else if (f.path) img = decodePNG(fs.readFileSync(f.path));
      else throw new Error('from_image needs canvas:"<name>" or path:"<png file>", plus width_m (how wide the image is in metres)');
      const view = f.view ?? 'side';
      if (!VIEWS.includes(view)) throw new Error(`from_image view must be one of ${VIEWS.join(', ')}`);
      const paths = traceImage(img, { width_m: f.width_m ?? 1, size_m: f.size_m, center: f.center, holes: f.holes, tolerance: f.tolerance, depth: f.depth, prefix: f.prefix ?? 'traced', backdrop: f.backdrop, select: f.select, threshold: f.threshold, keep: f.keep, crop: f.crop, flip: f.flip, bands: f.bands, fill_holes_px: f.fill_holes_px, min_area_px: f.min_area_px, simplify_px: f.simplify_px, box: f.box, seed: f.seed, edge: f.edge });
      const rp = paths.report;
      traced = { view, paths: paths.length, points: paths.reduce((s, p) => s + p.pts.length, 0), ...(rp ? { reliable: rp.reliable, solid: rp.solid, border: rp.border, ...(rp.contrast !== undefined ? { contrast: rp.contrast } : {}) } : {}) };
      // W3d: a box / seed trace that cannot be trusted is not stored (force:true stores it); a plain trace only warns
      if (rp && !rp.reliable && (f.box !== undefined || f.seed !== undefined) && !f.force && !a.force) return { model: a.name, stored: false, traced, problems: rp.why, next: 'fix the trace (box, seed, tolerance, edge) and run from_image again; force:true stores it anyway. A perspective photo cannot give an orthographic outline: trace a straight side view, or draw the outline by hand' };
      if (rp && !rp.reliable) traced.warnings = rp.why;
      const prev = bp ?? modelDefs(this).get(a.name)?.blueprint ?? { units: 'm', views: {} };
      bp = { ...prev, views: { ...prev.views, [view]: { paths: paths.concat(f.append ? (prev.views?.[view]?.paths ?? []) : []) } } };
    }
    if (bp !== undefined) {
      const rep = withPlan(validate(bp), bp);
      if (!rep.ok && !a.force) return { model: a.name, stored: false, ...rep, next: 'fix the problems (each names the path) and send the blueprint again; force:true stores it anyway' };
      const def = modelDefs(this).get(a.name);
      if (def) this.run('model_update', { name: a.name, blueprint: bp }); else this.run('model_create', { name: a.name, style: 'smooth', class: a.class ?? ((bp.plan || bp.buildings || bp.rooms) ? 'structure' : 'fp_weapon'), normals: 'flat', unwrap: false, parts: [{ type: 'box', w: 0.01, h: 0.01, d: 0.01, hidden: true, id: BP + 'placeholder' }], blueprint: bp });
      const out = { model: a.name, stored: true, ...(traced ? { traced } : {}), ...rep, ...(a.review ? { review: reviewBlueprint(bp) } : {}) };
      const nextBuild = (bp.plan || bp.buildings || bp.rooms) ? `build_place {name:"${a.name}"} builds the place` : `build_layers {name:"${a.name}", view:"side"} builds it; linework {name} adds the line paths`;
      if (a.sheet === false) return { ...out, next: nextBuild };
      a = { ...a, sheet: true };
      Object.assign(out, sheetReply(this, a.name, bp, a));
      return { ...out, next: `look at the sheet; then ${(bp.plan || bp.buildings || bp.rooms) ? `build_place {name:"${a.name}"}` : `build_layers {name:"${a.name}", view:"side"}`}` };
    }
    const def = stored(this, a.name);
    if (!def.blueprint) throw new Error(`model "${a.name}" has no blueprint: blueprint {name, blueprint:{units:"m", views:{side:{paths:[..]}}}}`);
    const rep = withPlan(validate(def.blueprint), def.blueprint);
    return { model: a.name, ...rep, ...(a.review ? { review: reviewBlueprint(def.blueprint) } : {}), ...(a.sheet ? sheetReply(this, a.name, def.blueprint, a) : {}) };
  },
  /** build_layers {name, view?:"side", materials?}: the view's add / cut paths -> parts (replaces the last build). */
  model_build_layers(a) {
    const def = stored(this, a.name);
    if (!def.blueprint) throw new Error(`model "${a.name}" has no blueprint yet: blueprint {name, blueprint} first`);
    const N = normBlueprint(def.blueprint);
    const views = a.views ?? [a.view ?? 'side'];
    const made = [], counts = {}, named = new Set();
    for (const v of views) { const r = layerParts(N, v, { ...(N.materials ?? {}), ...(a.materials ?? {}) }, named); made.push(...mark(r.parts, BP)); counts[v] = r.counts; }
    const extra = {};
    if (N.sockets && a.sockets !== false) extra.sockets = N.sockets;
    const r = writeParts(this, a.name, (p) => !isBp(p) || isLine(p), made, extra);
    return { model: a.name, built: counts, parts: made.length, ...brief(r), next: `preview {name:"${a.name}", renderer:"three"}; linework {name:"${a.name}"} adds seams, vents, labels and glow from the line paths` };
  },
  /** linework {name, view?, rims?, lift?, t?, sink?}: line paths -> thin raised (or sunk) plates on their host face. */
  model_linework(a) {
    const def = stored(this, a.name);
    if (!def.blueprint) throw new Error(`model "${a.name}" has no blueprint yet`);
    const N = normBlueprint(def.blueprint);
    const v = a.view ?? 'side';
    const r = lineParts(N, v, { rims: a.rims, lift: a.lift, t: a.t, sink: a.sink, sink_all: a.sink_all, atlas: a.atlas, materials: { ...(N.materials ?? {}), ...(a.materials ?? {}) } });
    const made = r.parts.map((p, i) => ({ ...p, id: `${LN}${p.tag}~${i}`, ...(p.target !== undefined ? { target: `${BP}${p.target}` } : {}) }));
    const res = writeParts(this, a.name, (p) => !isLine(p), made);
    return { model: a.name, lines: r.count, parts: made.length, ...(r.skipped.length ? { skipped: r.skipped.slice(0, 10), skipped_why: 'no add path under the line (draw it inside a part)' } : {}), ...brief(res) };
  },
};
function sheetReply(engine, name, bp, a) {
  const N = normBlueprint(bp);
  const views = (a.views ?? Object.keys(N.views)).filter((v) => N.views[v]);
  // O1: a figure's joint markers and bones are drawn over its views
  const ims = views.map((v) => (bp.figure ? drawFigureOverlay(sheetImage(N, v, { width: a.size ?? 1024, fit: figureViewPoints(bp, v), mats: { ...FIGURE_MATERIALS, ...(N.materials ?? {}) } }), bp, v) : sheetImage(N, v, { width: a.size ?? 1024 })));
  const info = views.map((v, i) => ({ view: v, paths: N.views[v].length, px_per_m: r4(ims[i].scale_px_per_m) }));
  const pl = planSheets(bp, { width: a.size ?? 1024, views: a.views }); // P1: the plan and the wall elevations
  ims.push(...pl.images); info.push(...pl.info);
  if (!ims.length) return { sheet: [] };
  const g = grid(ims);
  return { image: encodePNG(g.width, g.height, g.data), sheet: info };
}
