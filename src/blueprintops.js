// art_model blueprint / build_layers / linework (W3): design in 2D first, build 3D from the drawing.
// The blueprint lives on the model definition (def.blueprint); build_layers and linework write parts that
// carry the "bp:" / "bp_line:" marker in their id, so a rebuild replaces exactly what they made and keeps
// every hand-made part.
import fs from 'node:fs';
import path from 'node:path';
import { expandOutlineFrom, sheetUnderlays } from './refops.js';
import { encodePNG, decodePNG } from './png.js';
import { bodyReview, sidesReview } from './model/bodyreview.js'; // Y1: loose touching parts, plate stack
import { sidesDefault } from './model/bpsides.js';
import { modelDefs } from './modelstore.js'; // not from modelops.js: that import made a cycle (X5)
import { reviewBlueprint as reviewBp } from './model/bpreview.js';
import { depthData, depthReview } from './model/bpsection.js';
import { perspectiveOutlines } from './model/bpperspective.js';
import { expandProposals, acceptProposals, proposeMasses } from './model/bpexpand.js';
import { normBlueprint, validate, layerParts, lineParts, sheetImage, traceImage, VIEWS, materialFields } from './model/blueprint.js';
import { describeFields } from './model/matlib.js';
import { drawFigureOverlay, figureViewPoints } from './figureops.js';
import { FIGURE_MATERIALS } from './model/figure.js';
import { withPlan, planSheets } from './place/ops.js';
import { buildModel } from './modelstore.js';
import { renderSheet, reviewSheet, checkSheet } from './model/dsheet.js';
import { patchBlueprint } from './model/bppatch.js';
import { meshTris3 } from './model/compare2.js';
import { unitsPerMetre } from './model/style.js';
import { decodeImage } from './jpeg.js';
import { resolveFit } from './formops.js';
import { filterDef } from './model/partfilter.js';
import { autoFixBlueprint } from './model/bpfix.js';
import { widthReview } from './model/bpwidth.js';
import { dryLayerProblems, noEffectWarnings } from './model/bpdry.js';

const BP = 'bp:', LN = 'bp_line:';
const isBp = (p) => p && typeof p.id === 'string' && (p.id.startsWith(BP) || p.id.startsWith(LN));
const isLine = (p) => p && typeof p.id === 'string' && p.id.startsWith(LN);
/** Ids get the build marker; boolean targets follow. */
const mark = (parts, pre) => parts.map((p, i) => ({ ...p, id: p.id !== undefined ? `${pre}${p.id}` : `${pre}~${i}`, ...(p.target !== undefined ? { target: `${BP}${p.target}` } : {}) }));
const r4 = (v) => Math.round(v * 1e4) / 1e4;
/** FM1: a path id drawn in the top and the side view (a hull mass: the ship / vehicle route). */

function stored(engine, name) {
  if (!name) throw new Error('model "name" is required (the model the blueprint belongs to)'); // K2: was no model "undefined"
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
/** HS1 (D): the 2D review plus the depth review (review:"depth" adds the per-part lateral table and generated top / front outlines). */
function reviewBlueprint(bp, mode = true) {
  const r = reviewBp(bp);
  let N;
  try { N = normBlueprint(bp); } catch { return r; }
  if (!N.views.side) return r;
  const dd = depthData(N, 'side'), warnings = depthReview(N, 'side');
  return { ...r, depth: mode === 'depth' ? { ...dd, warnings } : { layering: dd.layering, warnings, more: 'review:"depth" adds the lateral extent per part and generated top / front outlines' } };
}
/** HS1 (D): depth layering of a build: distinct outer depth planes per region; a flat build is called out. */
function layeringReply(N, views) {
  if (!views.includes('side') || !N.views.side) return {};
  const L = depthData(N, 'side').layering;
  const flat = L.regions > 0 && (L.flat_regions > L.regions / 2 || L.planes_avg < 1.6);
  return { depth: { planes_avg: L.planes_avg, flat_regions: `${L.flat_regions}/${L.regions}`, ...(L.groups ? { groups: L.groups } : {}), ...(L.ground ? { ground_left_out: L.ground } : {}), ...(flat ? { flat: 'most of the side shows one depth plane: give parts sections, a wrap, x spans at different depths or steps (blueprint {name, review:"depth"})' } : {}) } };
}
/**
 * RL1: what each material role of the built paths applied (colour, metal, rough, clearcoat ..., wear keys), so the
 * author sees that a library material and its wear took effect: {materials:{<role>:"<summary>"}}.
 */
function materialsApplied(N, views, mats) {
  const roles = new Set();
  for (const v of views) for (const p of [].concat(N.views?.[v]?.paths ?? N.views?.[v] ?? [])) if (p.op !== 'line' && p.material) roles.add(p.material);
  const out = {};
  for (const role of [...roles].slice(0, 16)) { try { out[role] = describeFields(materialFields(role, mats)); } catch { /* reported by the build */ } }
  return Object.keys(out).length ? { materials: out } : {};
}
/** Y1: what each joined body came to (one line per body: closed, triangles, self-intersections, the fix when not closed). */
function bodiesReply(engine, name, r) {
  const js = (r.parts ?? []).filter((p) => p.join);
  if (!js.length) return {};
  const P = modelDefs(engine).get(name)?.parts ?? [];
  return { bodies: js.map((p) => ({ id: String(P[p.i]?.id ?? p.i).replace(/^bp:/, ''), parts: p.join.parts, triangles: p.join.triangles, closed: p.join.closed, self_intersections: p.join.self_intersections, chamfered_edges: p.join.chamfered_edges, fillets: p.join.fillets, ...(p.join.notes ? { notes: p.join.notes } : {}) })) };
}
const brief = (r) => ({ triangles: r.triangles, ...(r.size_m ? { size_m: r.size_m } : {}), ...(r.wear ? { wear: r.wear } : {}), ...(r.warnings ? { warnings: r.warnings } : {}) });

export const BLUEPRINT_OPS = {
  /**
   * blueprint {name, blueprint?} stores (validated) | {name, from_image:{canvas|path, width_m, view?, tolerance?, depth?}}
   * traces paths in | {name} reads the counts | sheet:true (or views) renders the drawing.
   */
  model_blueprint(a) {
    if (!a.name) throw new Error('blueprint needs name (the model the blueprint belongs to)');
    let bp = a.blueprint;
    let traced = null;
    // DS1: a patch changes the stored blueprint by id (add / set / remove items, put keys) without sending it again
    if (a.patch !== undefined) {
      const base = bp ?? modelDefs(this).get(a.name)?.blueprint;
      if (!base) throw new Error(`model "${a.name}" has no blueprint to patch: send blueprint {..} once first`);
      const p = patchBlueprint(base, a.patch);
      bp = p.bp;
      a = { ...a, patched: p.changed };
    }
    // X10: sheet views given as a list: items with an id become the keyed object; others are refused with the right form
    if (a.sheet && typeof a.sheet === 'object' && Array.isArray(a.sheet.views)) {
      const L = a.sheet.views;
      if (!L.every((x) => x && typeof x === 'object' && typeof (x.id ?? x.name) === 'string')) throw new Error(`sheet.views is a list; it is an object keyed by view id: sheet:{views:{side:{cam:"side"}, ref:{cam:{fit:"ref"}, underlay:{..}}}} (a list works when every item has an id)`);
      a = { ...a, sheet: { ...a.sheet, views: Object.fromEntries(L.map(({ id, name, ...v }) => [id ?? name, v])) } };
    }
    // X2: sheet:{views:{..}} on the call is stored on the blueprint (as patch put "sheet.views.<id>" would), then drawn
    if (a.sheet && typeof a.sheet === 'object' && a.sheet.views && typeof a.sheet.views === 'object') {
      const base = bp ?? modelDefs(this).get(a.name)?.blueprint;
      if (!base) throw new Error(`model "${a.name}" has no blueprint to add sheet views to: send blueprint {..} once first`);
      bp = { ...base, sheet: { ...(base.sheet ?? {}), views: { ...(base.sheet?.views ?? {}), ...a.sheet.views } } };
      const { views: sv, ...so } = a.sheet;
      a = { ...a, sheet: so, sheet_views_stored: Object.keys(sv) };
    }
    // T2 (D6, H5): expand a sparse drawing: proposals from named recipes (+ masses from the outlines); accept stores them
    if (a.expand !== undefined && a.expand !== false && a.expand !== null) {
      const x = a.expand === true ? {} : a.expand;
      if (typeof x !== 'object') throw new Error('expand must be true or {seed?, recipes?:[panel_lines, edge_stamps, vents, hatches, greebles], views?, density?:1, masses?:true|{top, side, neck}, accept?:true|[recipes], drop?:[ids]}');
      const base = bp ?? modelDefs(this).get(a.name)?.blueprint;
      if (!base) throw new Error(`model "${a.name}" has no blueprint: send blueprint {..} with expand, or store one first`);
      const r = expandProposals(base, x);
      const ms = x.masses ? proposeMasses(base, x.masses === true ? {} : x.masses) : [];
      const drop = new Set(Array.isArray(x.drop) ? x.drop : []);
      const keep = r.proposals.filter(({ recipe, path }) => !drop.has(path.id ?? path.id_prefix) && (x.accept === true || (Array.isArray(x.accept) && x.accept.includes(recipe))));
      const expanded = acceptProposals(base, x.accept ? keep : r.proposals);
      const withMasses = ms.length ? { ...expanded, views: { ...expanded.views, top: { ...expanded.views.top, paths: [...(expanded.views.top?.paths ?? []), ...ms.map((m) => ({ id: m.id, pts: m.top.pts, depth: m.top.depth }))] }, side: { ...expanded.views.side, paths: [...(expanded.views.side?.paths ?? []), ...ms.map((m) => ({ id: m.id, pts: m.side.pts, depth: m.side.depth }))] } } } : expanded;
      const summary = { seed: x.seed ?? 1, hosts: r.hosts, proposed: r.counts, ...(r.dropped ? { dropped_invalid: r.dropped } : {}), ...(ms.length ? { masses: ms.map((m) => m.id) } : {}) };
      if (!x.accept) {
        const sh = a.sheet === false ? {} : sheetReply(this, a.name, withMasses, a);
        return { model: a.name, stored: false, expand: summary, ...(x.list ? { proposals: r.proposals.map(({ view, recipe, path }) => ({ view, recipe, ...path })) } : {}), ...sh, next: `look at the sheet (proposals drawn in); expand {..same, accept:true} stores them all, accept:["panel_lines", ..] only those recipes, drop:["<id>", ..] leaves some out, another seed gives another layout${ms.length ? `; masses: build_hull path:[${ms.map((m) => `"${m.id}"`).join(', ')}] with blend` : ''}` };
      }
      bp = withMasses;
      a = { ...a, expand_summary: { ...summary, accepted: keep.length } };
    }
    if (a.from_image) {
      const f = a.from_image;
      let img;
      if (f.canvas) { const d = this.docs.get(f.canvas); if (!d) throw new Error(`from_image: no canvas "${f.canvas}"`); img = d.composite ? d.composite() : { width: d.width, height: d.height, data: d.layers[0].data }; }
      else if (f.path) img = decodePNG(fs.readFileSync(f.path));
      else throw new Error('from_image needs canvas:"<name>" or path:"<png file>", plus width_m (how wide the image is in metres)');
      const view = f.view ?? 'side';
      if (!VIEWS.includes(view)) throw new Error(`from_image view must be one of ${VIEWS.join(', ')}`);
      // T2 (D2): a perspective photo: camera from vanishing lines, the outline rectified onto the view, with a confidence
      if (f.perspective !== undefined && f.perspective !== false && f.perspective !== null) {
        const pr = perspectiveOutlines(img, f, view, (im, o) => traceImage(im, { tolerance: f.tolerance, backdrop: f.backdrop, select: f.select, threshold: f.threshold, box: f.box, seed: f.seed, edge: f.edge, simplify_px: f.simplify_px, min_area_px: f.min_area_px, prefix: f.prefix ?? 'traced', ...o }));
        const r4p = (P) => P.map((q) => q.map((x) => Math.round(x * 1000) / 1000));
        traced = { view, perspective: { ...(pr.camera ? { camera: pr.camera, confidence: pr.confidence } : {}), lines: pr.lines, detected: pr.detected, ...(pr.candidates ? { candidates: Object.fromEntries(Object.entries(pr.candidates).filter(([v]) => v !== view).map(([v, c]) => [v, { pts: r4p(c.pts) }])) } : {}) } };
        if (!pr.reliable && !f.force && !a.force) return { model: a.name, stored: false, traced, problems: pr.why, next: 'mark the vanishing lines yourself (perspective:{lines:{x:[[x0,y0,x1,y1],..] along the length, z:[..] across}}), use a straighter photo, or draw the outline by hand; force:true stores it anyway' };
        if (pr.why.length) traced.warnings = pr.why;
        const prev = bp ?? modelDefs(this).get(a.name)?.blueprint ?? { units: 'm', views: {} };
        const own = [{ id: `${f.prefix ?? 'traced'}_0`, op: 'add', depth: f.depth ?? 0.04, pts: pr.candidates[view].pts }];
        bp = { ...prev, views: { ...prev.views, [view]: { paths: own.concat(f.append ? (prev.views?.[view]?.paths ?? []) : []) } } };
      }
      if (!traced) {
      const paths = traceImage(img, { width_m: f.width_m ?? 1, size_m: f.size_m, center: f.center, holes: f.holes, tolerance: f.tolerance, depth: f.depth, prefix: f.prefix ?? 'traced', backdrop: f.backdrop, select: f.select, threshold: f.threshold, keep: f.keep, crop: f.crop, flip: f.flip, bands: f.bands, fill_holes_px: f.fill_holes_px, min_area_px: f.min_area_px, simplify_px: f.simplify_px, box: f.box, seed: f.seed, edge: f.edge, inner: f.inner, split: f.split });
      const rp = paths.report;
      traced = { view, paths: paths.length, points: paths.reduce((s, p) => s + p.pts.length, 0), ...(rp ? { reliable: rp.reliable, solid: rp.solid, border: rp.border, ...(rp.contrast !== undefined ? { contrast: rp.contrast } : {}) } : {}), ...(paths.masses !== undefined ? { masses: paths.masses } : {}) };
      // T2 (D3): inner edges are candidates (not stored unless accept_inner:true): the author keeps, drops or edits them
      if (paths.inner) { traced.inner = paths.inner.slice(0, 16).map((p) => ({ id: p.id, ...(p.open ? { open: true } : {}), pts: p.pts.map((q) => q.map((x) => Math.round(x * 1000) / 1000)), strength: p.strength })); traced.inner_count = paths.inner.length; traced.inner_next = f.accept_inner ? 'stored as op groove paths; edit or delete them' : 'add the ones you want to the view as {op:\"groove\"|\"add\"|\"cut\", ..} paths (accept_inner:true stores all as grooves)'; }
      // W3d: a box / seed trace that cannot be trusted is not stored (force:true stores it); a plain trace only warns
      if (rp && !rp.reliable && (f.box !== undefined || f.seed !== undefined) && !f.force && !a.force) return { model: a.name, stored: false, traced, problems: rp.why, next: 'fix the trace (box, seed, tolerance, edge) and run from_image again; force:true stores it anyway. A perspective photo: from_image perspective:true (or perspective:{lines}) rectifies it' };
      if (rp && !rp.reliable) traced.warnings = rp.why;
      const prev = bp ?? modelDefs(this).get(a.name)?.blueprint ?? { units: 'm', views: {} };
      bp = { ...prev, views: { ...prev.views, [view]: { paths: paths.concat(f.accept_inner && paths.inner ? paths.inner.map(({ strength: _s, ...p }) => p) : [], f.append ? (prev.views?.[view]?.paths ?? []) : []) } } };
      }
    }
    if (bp !== undefined) {
      // Y5: a new weapon-class blueprint builds both sides (stored as sides:"both"); a stored blueprint keeps its rule
      const sd0 = modelDefs(this).get(a.name), sd = a.from_image ? { blueprint: bp } : sidesDefault(bp, sd0, a.class ?? sd0?.class ?? ((bp.plan || bp.buildings || bp.rooms) ? 'structure' : 'fp_weapon'));
      bp = sd.blueprint;
      const fx = autoFixBlueprint(bp); bp = fx.bp;   // X6: safe fixes (id case, bevel clamp, revolve x_at), each listed
      const rep0 = withDry(withSheet(withPlan(validate(bp), bp), bp), bp), rep = fx.fixes.length ? { ...rep0, auto_fixed: fx.fixes } : rep0;
      if (!rep.ok && !a.force) return { model: a.name, stored: false, ...rep, next: 'fix the problems (each names the path) and send the blueprint again; force:true stores it anyway' };
      const def = modelDefs(this).get(a.name);
      if (def) this.run('model_update', { name: a.name, blueprint: bp }); else this.run('model_create', { name: a.name, style: 'smooth', class: a.class ?? ((bp.plan || bp.buildings || bp.rooms) ? 'structure' : 'fp_weapon'), normals: 'flat', unwrap: false, parts: [{ type: 'box', w: 0.01, h: 0.01, d: 0.01, hidden: true, id: BP + 'placeholder' }], blueprint: bp });
      const out = { model: a.name, stored: true, ...(sd.rule ? { sides_rule: sd.rule } : {}), ...(a.patched ? { patched: a.patched } : {}), ...(a.sheet_views_stored ? { sheet_views_stored: a.sheet_views_stored } : {}), ...(traced ? { traced } : {}), ...(a.expand_summary ? { expand: a.expand_summary } : {}), ...rep, ...(a.review ? { review: reviewBlueprint(bp, a.review), ...sheetReview(this, a.name, bp) } : {}) };
      // X10 item 10: a patch reply lists how the stamps it added or changed grew (not every stamp again); reply:"full" all
      if (a.patch && Array.isArray(out.stamps_grew) && a.reply !== 'full') {
        const touched = new Set([...Object.values(a.patch.add ?? {}).flatMap((L) => (Array.isArray(L) ? L : [L])).map((p) => p && (p.id_prefix ?? p.id)), ...Object.keys(a.patch.set ?? {}).map((k) => k.split(':').pop())].filter(Boolean));
        const keep = out.stamps_grew.filter((s) => touched.has(s.split(' (')[0]));
        if (keep.length < out.stamps_grew.length) { const n = out.stamps_grew.length - keep.length; if (keep.length) out.stamps_grew = keep; else delete out.stamps_grew; out.stamps_unchanged = `${n} stamp${n > 1 ? 's' : ''} not touched by this patch (reply:"full" lists where each grew)`; }
      }
      const nextBuild = buildStep(bp, a.name);
      if (a.sheet === false) return { ...out, next: nextBuild };
      a = { ...a, sheet: a.sheet && typeof a.sheet === 'object' ? a.sheet : true }; // X2: sheet:{path, view, size} was dropped here
      Object.assign(out, sheetReply(this, a.name, bp, a));
      return { ...out, next: `look at the sheet; then ${nextBuild}` }; // X1: the builder for the route (build_hull for masses drawn in top + side)
    }
    const def = stored(this, a.name);
    if (!def.blueprint) throw new Error(`model "${a.name}" has no blueprint: blueprint {name, blueprint:{units:"m", views:{side:{paths:[..]}}}}`);
    const rep = withSheet(withPlan(validate(def.blueprint), def.blueprint), def.blueprint);
    return { model: a.name, ...rep, ...(a.review ? { review: reviewBlueprint(def.blueprint, a.review), ...sheetReview(this, a.name, def.blueprint) } : {}), ...(a.sheet ? sheetReply(this, a.name, def.blueprint, a) : {}), next: rep.ok ? `${a.review ? 'act on the hints (send the blueprint again), or ' : ''}${buildStep(def.blueprint, a.name)}` : 'fix the problems (each names the path) and send the blueprint again' }; // K2: the next step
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
    const wr = views.includes('side') ? widthReview(N, def.class) : null;   // X6: built thickness against real widths
    return { model: a.name, built: counts, parts: made.length, ...materialsApplied(N, views, { ...(N.materials ?? {}), ...(a.materials ?? {}) }), ...brief(r), ...bodiesReply(this, a.name, r), ...bodyReview(N, views[0]), ...(views.includes('side') ? sidesReview(N) : {}), ...layeringReply(N, views), ...(wr ? { thickness: wr } : {}), next: `preview {name:"${a.name}", renderer:"three"}; linework {name:"${a.name}"} adds seams, vents, labels and glow from the line paths` };
  },
  /** linework {name, view?, rims?, lift?, t?, sink?}: line paths -> thin raised (or sunk) plates on their host face. */
  model_linework(a) {
    const def = stored(this, a.name);
    if (!def.blueprint) throw new Error(`model "${a.name}" has no blueprint yet: blueprint {name, blueprint} first`);
    const N = normBlueprint(def.blueprint);
    const v = a.view ?? 'side';
    const r = lineParts(N, v, { rims: a.rims, lift: a.lift, t: a.t, sink: a.sink, sink_all: a.sink_all, atlas: a.atlas, contrast: a.contrast, materials: { ...(N.materials ?? {}), ...(a.materials ?? {}) } });
    const made = r.parts.map((p, i) => ({ ...p, id: `${LN}${p.tag}~${i}`, ...(p.target !== undefined ? { target: `${BP}${p.target}` } : {}) }));
    const res = writeParts(this, a.name, (p) => !isLine(p), made);
    return { model: a.name, lines: r.count, parts: made.length, ...(r.skipped.length ? { skipped: r.skipped.slice(0, 10), skipped_why: 'no add path under the line (draw it inside a part)' } : {}), ...(r.wrapped ? { wrapped_as_decals: r.wrapped.slice(0, 10), wrapped_why: 'a raised line on a round or shaped part is laid as a decal that bends with its face (a flat strip would stand off it); sink:true cuts it in instead' } : {}), ...brief(res), next: `compare {name:"${a.name}"} checks the build against the drawing; preview {name:"${a.name}", renderer:"three"} to look at it` }; // K2: the next step
  },
};
/**
 * K3 (C8): the sheet's views with a back panel: the front view without the folded back paths, and a back view (seen
 * from behind: u = -x) = a figure's body outlines mirrored + the paths drawn in views.back.
 */
function sheetViews(N, bp) {
  const ids = N.backIds ?? new Set();
  const views = { ...N.views };
  if (views.front) { const f = views.front.filter((p) => !ids.has(p.id)); if (f.length) views.front = f; else delete views.front; }
  if (N.back || bp.figure) {
    const raw = (Array.isArray(bp.views?.front) ? bp.views.front : bp.views?.front?.paths) ?? [];
    const worn = new Set(raw.filter((p) => p && typeof p.on === 'string').map((p) => p.id));
    const mx = (L) => L.map(([x, y]) => [-x, y]).reverse();
    const body = bp.figure ? (views.front ?? []).filter((p) => !worn.has(p.id) && p.op === 'add').map((p) => ({ ...p, pts: mx(p.pts), holes: p.holes.map(mx) })) : [];
    const back = [...body, ...(N.back ?? [])];
    if (back.length || bp.figure) views.back = back;
  }
  return { ...N, views };
}
function sheetReply(engine, name, bp, a) {
  // DS1: a design sheet (blueprint.sheet, or sheet:{..} on the call): free cameras, concept paint, underlays
  if (bp.sheet !== undefined || (a.sheet && typeof a.sheet === 'object')) return designReply(engine, name, bp, a);
  const N = sheetViews(normBlueprint(bp), bp);
  const views = (a.views ?? Object.keys(N.views)).filter((v) => N.views[v]);
  // DS1: the views share one scale (a narrow front view is no longer blown up to the full width)
  const size = a.size ?? 1024, ext = (v) => { const us = N.views[v].flatMap((p) => p.pts.map((q) => q[0])); return Math.max(1e-6, Math.max(...us) - Math.min(...us)); };
  const k = bp.figure ? null : Math.min(...views.map((v) => (size - 32) / ext(v)));
  const widthOf = (v) => (k ? Math.max(96, Math.round(ext(v) * k + 32)) : size);
  // O1: a figure's joint markers and bones are drawn over its views
  const ims = views.map((v) => (bp.figure ? drawFigureOverlay(sheetImage(N, v, { width: size, fit: figureViewPoints(bp, v), mats: { ...FIGURE_MATERIALS, ...(N.materials ?? {}) } }), bp, v) : sheetImage(N, v, { width: widthOf(v) })));
  // Y2: each view's reference under its drawing (refs:false on the call leaves them out)
  const under = bp.figure || a.refs === false ? [] : sheetUnderlays(engine, name, views, ims, modelTris(engine, name));
  const info = views.map((v, i) => ({ view: v, paths: N.views[v].length, px_per_m: r4(ims[i].scale_px_per_m), ...(under.find((u) => u.view === v) ? { underlay: under.find((u) => u.view === v) } : {}) }));
  const pl = planSheets(bp, { width: size, views: a.views }); // P1: the plan and the wall elevations
  ims.push(...pl.images); info.push(...pl.info);
  // DS1: rooms are also drawn from inside: the plan with each item as built, a wall elevation per room, the seat eyes
  if (bp.rooms && !a.views) { try { const r = renderSheet({ ...bp, sheet: roomSheet(bp) }, { width: size }); ims.push({ width: r.width, height: r.height, data: r.data }); info.push(...r.views.map((x) => ({ view: x.view, px_per_m: x.px_per_m }))); } catch (e) { info.push({ view: 'rooms (inside)', error: e.message }); } }
  if (!ims.length) return { sheet: [] };
  const g = grid(ims), png = encodePNG(g.width, g.height, g.data);
  const file = sheetFile(engine, a, png); // X2: sheet:{path} writes the file on this route too
  return { image: png, sheet: info, ...(under.length ? { refs_used: under.filter((u) => !u.error).map((u) => u.ref) } : {}), ...(file ? { sheet_file: file } : {}) };
}
/** X2: sheet view cameras given as {fit:"<form camera id>"} -> the fitted camera object (up, offset and size kept). */
function withFitCams(engine, name, bp) {
  const V = bp.sheet?.views;
  if (!V || !Object.values(V).some((v) => v && v.cam && typeof v.cam === 'object' && typeof v.cam.fit === 'string')) return bp;
  return { ...bp, sheet: { ...bp.sheet, views: Object.fromEntries(Object.entries(V).map(([k, v]) => [k, v && v.cam && typeof v.cam.fit === 'string' ? { ...v, cam: (({ image: _i, ...c }) => c)(resolveFit(engine, name, v.cam)) } : v])) } };
}
/** X2: write the sheet PNG to sheet:{path} (or path on the call); -> the file or null. */
function sheetFile(engine, a, png) {
  const p = (a.sheet && typeof a.sheet === 'object' ? a.sheet.path : null) ?? null;
  if (!p) return null;
  let file = engine.resolvePath ? engine.resolvePath(p, engine.exportDir) : p;
  if (!/\.png$/i.test(file)) file += '.png';
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, png);
  return file;
}
/** X10 item 6: what build_layers would refuse joins the problems at store; options that do nothing join the warnings. */
function withDry(rep, bp) {
  const dry = rep.ok ? dryLayerProblems(bp) : [], ne = noEffectWarnings(bp);
  if (!dry.length && !ne.length) return rep;
  return { ...rep, ...(dry.length ? { ok: false, problems: [...(rep.problems ?? []), ...dry] } : {}), ...(ne.length ? { warnings: [...(rep.warnings ?? []), ...ne] } : {}) };
}
/** DS1: sheet problems join the validation report. */
function withSheet(rep, bp) {
  const p = checkSheet(bp);
  return p.length ? { ...rep, ok: false, problems: [...(rep.problems ?? []), ...p] } : rep;
}
/** DS1: review of the concept paint against the construction (only for a sheet with paint). */
function sheetReview(engine, name, bp) {
  if (!bp.sheet || !Object.values(bp.sheet.views ?? {}).some((v) => v?.paint?.length)) return {};
  try { return { sheet_review: reviewSheet(withFitCams(engine, name, bp), { T: modelTris(engine, name) }) }; } catch (e) { return { sheet_review: [{ error: e.message }] }; }
}
/** DS1: the default inside views of a blueprint's rooms. */
function roomSheet(bp) {
  const views = { rooms_plan: { cam: 'top', label: 'ROOMS PLAN' } };
  for (const [id, r] of Object.entries(bp.rooms ?? {})) {
    views[`${id}_wall0`.replace(/[^a-z0-9_]/g, '_')] = { cam: { room: id, wall: 0 } };
    (r?.items ?? []).forEach((it, i) => { if (it && it.kind === 'seat' && Array.isArray(it.at)) views[`eye_${it.id ?? `seat${i}`}`.replace(/[^a-z0-9_]/g, '_')] = { cam: { eye: it.id ?? `seat${i}`, fov: 75 } }; });
  }
  return { views, width: 1024 };
}
/** DS1: the design sheet reply: the contact image (or one view, larger), the views listing with cameras. */
function designReply(engine, name, bp0, a) {
  const o = a.sheet && typeof a.sheet === 'object' ? a.sheet : {};
  const bp = withFitCams(engine, name, bp0);
  const sh = bp.sheet ?? {};
  const T = needsModel(sh, o) ? modelTris(engine, name, { hide: o.hide ?? sh.hide, only: o.only ?? sh.only }) : null;
  const r = renderSheet(bp.sheet === undefined ? { ...bp, sheet: {} } : bp, { T, images: underlays(engine, sh), only: o.view ?? null, width: o.size ?? (o.view ? 2048 : undefined), show: o.show });
  const ims = [{ width: r.width, height: r.height, data: r.data }], info = [...r.views];
  if (!o.view) { const pl = planSheets(bp, { width: 1024, views: a.views }); ims.push(...pl.images); info.push(...pl.info); }
  const g = ims.length > 1 ? grid(ims) : ims[0];
  const png = encodePNG(g.width, g.height, g.data);
  const file = sheetFile(engine, a, png);
  return { image: png, sheet: info, sheet_px: [g.width, g.height], ...(file ? { sheet_file: file } : {}), ...(T === null && needsModel(sh, o) ? { sheet_note: 'underlay "model" / cut lines need a built model: build it, then render the sheet again' } : {}) };
}
const needsModel = (sh, o) => o.model === true || Object.values(sh.views ?? {}).some((v) => v && (v.underlay === 'model' || v.underlay?.model || v.section || v.cut));
/** Triangles (metres) of the built model, or null. */
export function modelTris(engine, name, filter = null) {
  const def0 = modelDefs(engine).get(name);
  const f = def0 && filter ? filterDef(def0, filter, 'sheet') : null, def = f ? f.def : def0;   // X6: sheet:{hide, only}
  if (!def || !(def.parts ?? []).some((p) => p && !p.hidden)) return null;
  try { const b = buildModel(engine, def); return b?.mesh ? meshTris3(b.mesh, unitsPerMetre(def), b.shift || [0, 0, 0]) : null; } catch { return null; }
}
/** Underlay images of a sheet: PNG paths and canvases by name. */
export function underlays(engine, sh) {
  const out = {};
  for (const v of Object.values(sh.views ?? {})) {
    const u = v?.underlay; if (!u || typeof u !== 'object') continue;
    try {
      if (u.canvas) { const d = engine.docs.get(u.canvas); if (d) out[u.canvas] = { width: d.width, height: d.height, data: d.composite() }; }
      else if (u.image) { const fp = engine.resolvePath ? engine.resolvePath(u.image, engine.exportDir) : u.image; out[u.image] = decodeImage(fs.readFileSync(fp)); } // X2: JPEG too
    } catch { /* reported as a view note */ }
  }
  return out;
}

/** K2: the call that builds a stored blueprint (place, figure or layered parts). */
function buildStep(bp, name) {
  if (bp.plan || bp.buildings || bp.rooms) return `build_place {name:"${name}"} builds the place`;
  if (bp.figure) return `figure {name:"${name}"} builds the body, skeleton and skin`;
  // X1: a path drawn with the same id in the top and side views is a mass (the ship route): build_hull, not build_layers
  const ids = (v) => new Set(((bp.views ?? {})[v]?.paths ?? []).map((p) => p && p.id).filter(Boolean));
  const top = ids('top'), hull = [...ids('side')].filter((id) => top.has(id));
  // X2: a form-only blueprint (masses, no drawn paths) is built by its form part, not by build_layers
  if (bp.form && Array.isArray(bp.form.masses) && bp.form.masses.length && !Object.values(bp.views ?? {}).some((v) => (Array.isArray(v) ? v : v?.paths ?? []).length)) return `preview {name:"${name}", renderer:"three"} (the form part builds the masses; form {name, edit} changes them)`;
  if (hull.length) return `create {name:"${name}", style:"smooth", overwrite:true, parts:[{type:"build_hull", id:"${hull[0]}", path:${hull.length > 1 ? JSON.stringify(hull.slice(0, 6)) : `"${hull[0]}"`}, layers:true}]} builds the mass${hull.length > 1 ? 'es' : ''} drawn in the top and side views (${hull.slice(0, 6).join(', ')}) and lays the other paths on the skin; then compare {name:"${name}"}. Plate-only parts: build_layers {name:"${name}", view:"side"}`;
  return `build_layers {name:"${name}", view:"side"} builds plates (a build_hull part builds volumes from the top + side paths); linework {name} adds the line paths`;
}

// Y2: blueprint paths with outline_from:"<ref id>" take their points (and holes) from that reference's silhouette
const blueprint0 = BLUEPRINT_OPS.model_blueprint;
BLUEPRINT_OPS.model_blueprint = function model_blueprint(a) {
  const notes = a && a.name ? [...(a.blueprint && typeof a.blueprint === 'object' ? expandOutlineFrom(this, a.name, a.blueprint) : []), ...(a.patch && typeof a.patch === 'object' ? expandOutlineFrom(this, a.name, a.patch) : [])] : [];
  const r = blueprint0.call(this, a);
  return notes.length && r && typeof r === 'object' ? { ...r, outline_from: notes } : r;
};
