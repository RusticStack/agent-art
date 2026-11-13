// Y2: art_model refs: a model's SET of reference images, each tied to a view (src/model/refs.js holds the maths).
// refs {name, refs:{patch}} stores them (update {refs} too); outline {id} cuts a reference's silhouette into
// blueprint-ready points; compare {refs} is the judge's sheet (reference | model | outlines) with scores per view;
// measure lists proportions; build / from_refs makes a first mass from two or three silhouettes; turntable pairs
// each turntable cell with its nearest reference; overlay draws the model over one orthographic reference.
import fs from 'node:fs';
import path from 'node:path';
import { modelDefs } from './modelstore.js';
import { loadImage, wholeModelTris, solvedCamera } from './formops.js';
import { camOf } from './model/formcam.js';
import { encodePNG } from './png.js';
import {
  REF_VIEWS, REF_VIEW_NAMES, viewAxes, toBlueprint, mergeRefs, prepImage, subjectMask, maskOutline, innerEdges, refFrame, rasterView, rasterTris,
  orthoProject, viewLight, trisBounds, compareMasks, maskIoU, regionName, proportions, proportionDiffs, newImage, blit, drawText, drawLine, drawLoop,
  placeMask, overlayCell, hullFromViews, massTris, maskBox, bestShift, REF_COL, MODEL_COL,
} from './model/refs.js';
import { prepared2, maskStats, doubtBoxes, letteringOf, regionsReply, regionScores, regionCell, srcBox } from './refops2.js';

const r3 = (x) => Math.round(x * 1000) / 1000, r4 = (x) => Math.round(x * 10000) / 10000, r1 = (x) => Math.round(x * 10) / 10;
const AXN = ['x', 'y', 'z'];

/** Every reference of a model: the stored set, and each form camera that has an image (a perspective reference). */
export function allRefs(def) {
  const out = { ...(def?.refs ?? {}) };
  for (const [id, c] of Object.entries(def?.blueprint?.form?.cameras ?? {})) if (c && c.image && !out[id]) { const { image, ...cam } = c; out[id] = { image, cam, camera: true }; }
  return out;
}
function needRef(def, id, what) {
  const all = allRefs(def), r = all[id];
  if (!r) throw new Error(`${what}: no ref "${id}" on model "${def?.name}" (refs: ${Object.keys(all).join(', ') || `none: refs {name, refs:{top:{image:"<path>", view:"top"}}} adds one`})`);
  return r;
}
const segOpts = (ref, o = {}) => ({ bg: o.bg ?? ref.bg, tol: o.tol ?? ref.tol, holes: o.holes ?? ref.holes });
/** A reference's picture prepared and its subject found. */
function prepared(engine, ref, o) { void segOpts; void subjectMask; return prepared2(engine, ref, o ?? {}); } // Y6: modelled backdrop, mask hints, full size, cached
function warnings(id, sm) {
  const w = [];
  if (sm.touches.length) w.push(`ref "${id}": the subject touches the ${sm.touches.join(' and ')} edge of the picture (cut off there, or the background was not found: set crop, bg or tol)`);
  if (sm.cover > 0.85) w.push(`ref "${id}": the subject fills ${Math.round(sm.cover * 100)}% of the picture: the background was probably not found (set bg:"dark"|"light"|"#rrggbb" or a higher tol)`);
  if (sm.holes) w.push(`ref "${id}": ${sm.holes} hole${sm.holes > 1 ? 's' : ''} cut where the backdrop colour shows inside the subject. If the subject is solid there (a surface coloured like the backdrop), set holes:false on the ref`);
  if (sm.cover < 0.01) w.push(`ref "${id}": the subject is ${r1(sm.cover * 100)}% of the picture: crop to it (crop:[x,y,w,h]) for a finer outline`);
  if (sm.doubt?.length) w.push(`ref "${id}": the subject's edge is doubtful in ${sm.doubt.length} place${sm.doubt.length > 1 ? 's' : ''}: refs {name, outline:{id:"${id}"}} lists them (doubt: boxes in picture pixels) and draws them red on the check image. Correct with mask:{keep:[polygon], drop:[polygon], seed:[[u,v]], bg_seed:[[u,v]]} on the ref`);
  if (sm.other_pieces?.length) w.push(`ref "${id}": ${sm.other_pieces.length} more piece${sm.other_pieces.length > 1 ? 's' : ''} stand apart from the subject and were left out. Part of the subject: mask:{pieces:"all"} or mask:{seed:[[u,v]]} on the ref`);
  if (sm.rough > 0.12) w.push(`ref "${id}": the subject's rim is rough (${sm.rough}): the backdrop was probably not separated cleanly (mask hints, or bg / tol)`);
  return w;
}
const exportFile = (engine, name, file) => { let f = engine.resolvePath(file, engine.exportDir); if (!f.toLowerCase().endsWith('.png')) f += '.png'; fs.mkdirSync(path.dirname(f), { recursive: true }); return f; };
/** "z 1.2..3.4 m, y 0..0.8 m" of a pixel box in a view frame. */
function rangeText(view, box, fr) {
  const V = REF_VIEWS[view], ua = V.r.findIndex((c) => c), va = V.t.findIndex((c) => c);
  const u = [fr.u0 + box[0] * fr.s, fr.u0 + box[2] * fr.s].map((x) => x * V.r[ua]).sort((a, b) => a - b), v = [fr.v0 - box[3] * fr.s, fr.v0 - box[1] * fr.s].map((x) => x * V.t[va]).sort((a, b) => a - b);
  return `${AXN[ua]} ${r3(u[0])}..${r3(u[1])} m, ${AXN[va]} ${r3(v[0])}..${r3(v[1])} m`;
}

export function refOpsFor(api) {
  const { build } = api;
  const modelT = (engine, name, a = {}) => wholeModelTris(engine, build, name, a.hide || a.only ? { hide: a.hide, only: a.only } : null)?.T ?? null;

  /** One reference and the model in one pixel frame: masks, cells, frame. T = model triangles (metres). */
  function viewPair(engine, def, id, ref, T, bounds, Wc, o = {}) {
    if (ref.view) {
      const p = prepared(engine, ref, o), fr = refFrame(ref, p.prep, p.sm.box, bounds);
      const pad = Math.round(Wc * 0.06), f = (Wc - 2 * pad) / p.W, Hc = Math.round(p.H * f) + 2 * pad, cf = { s: fr.s / f, u0: fr.u0 - (pad * fr.s) / f, v0: fr.v0 + (pad * fr.s) / f };
      const A = placeMask(p.sm.mask, p.W, p.H, Wc, Hc, pad, pad, f); let rv = rasterView(T, ref.view, cf, Wc, Hc), fit = fr.fit;
      // the position is the best overlap (one part sticking out must not push the whole model off the picture); pinned points stay
      if (!(ref.align && ref.align.model_pts) && o.shift !== false) { const [dx, dy] = bestShift(A, rv.mask, Wc, Hc); if (dx || dy) { cf.u0 -= dx * cf.s; cf.v0 += dy * cf.s; rv = rasterView(T, ref.view, cf, Wc, Hc); fit = fit.replace(/, centred on [^,]*$/, '') + ', placed by best overlap'; } }
      const refCell = newImage(Wc, Hc); blit(refCell, p.prep.img, pad, pad, Math.round(p.W * f), Math.round(p.H * f));
      return { A, B: rv.mask, refCell, modelCell: rv.img, Wc, Hc, cf, fit, sm: p.sm, ortho: true, p, pad, f };
    }
    const spec = def.blueprint?.form?.cameras?.[id] ? solvedCamera(engine, def, id) : ref.cam, cam = camOf({ ...spec, size: spec.size ?? (() => { const im = loadImage(engine, ref.image); return [im.width, im.height]; })() });
    const f = Wc / cam.W, Hc = Math.round(cam.H * f);
    const rv = rasterTris(T, (X, i) => { const q = cam.project([X[i], X[i + 1], X[i + 2]]); return q ? [q[0] * f, q[1] * f, -q[2]] : null; }, Wc, Hc, viewLight(cam.xc, cam.yc));
    const p = prepared(engine, { image: ref.image, bg: ref.bg, tol: ref.tol, holes: ref.holes, mask: ref.mask }, o), A = placeMask(p.sm.mask, p.W, p.H, Wc, Hc, 0, 0, Wc / p.W);
    const refCell = newImage(Wc, Hc); blit(refCell, p.prep.img, 0, 0, Wc, Hc);
    return { A, B: rv.mask, refCell, modelCell: rv.img, Wc, Hc, cf: null, fit: 'fitted camera', sm: p.sm, ortho: false };
  }

  /** outline {id, bg?, tol?, simplify?, points?, holes?, edges?}: a reference's silhouette in blueprint metres. */
  function outline(engine, def, o0, T = undefined) {
    const o = typeof o0 === 'string' ? { id: o0 } : o0;
    if (!o || typeof o !== 'object' || typeof o.id !== 'string') throw new Error('outline must be {id:"<ref id>", bg?:"auto"|"dark"|"light"|"#rrggbb", tol?:28, simplify?:2 (px), points?:48, holes?:true, edges?:true}');
    const ref = needRef(def, o.id, 'outline');
    if (!ref.view) throw new Error(`outline: ref "${o.id}" is a perspective picture (cam). An outline in metres needs an orthographic ref: give it view:"${REF_VIEW_NAMES.join('"|"')}"`);
    const p = prepared(engine, ref, o);
    if (T === undefined) T = modelT(engine, def.name);
    const fr = refFrame(ref, p.prep, p.sm.box, T && T.length ? trisBounds(T) : null);
    const ol = maskOutline(p.sm.mask, p.W, p.H, { simplify: o.simplify, points: o.points, holes: o.holes });
    const tm = ([x, y]) => toBlueprint(ref.view, fr.u0 + x * fr.s, fr.v0 - y * fr.s).map(r4);
    const pts = ol.outer.map(tm), holes = ol.holes.map((h) => h.map(tm));
    const edges = o.edges ? innerEdges(p.prep.img, p.sm.mask, typeof o.edges === 'object' ? o.edges : {}).map((e, i) => ({ id: `e${i + 1}`, a: tm(e.a), b: tm(e.b), length_m: r3(e.length * fr.s), px: [e.a.map(Math.round), e.b.map(Math.round)] })) : null;
    return { ref, p, fr, ol, pts, holes, edges, bp: REF_VIEWS[ref.view].bp };
  }
  function outlineReply(engine, def, o0) {
    const o = typeof o0 === 'string' ? { id: o0 } : o0, r = outline(engine, def, o0), id = o.id, img = { width: r.p.W, height: r.p.H, data: Uint8ClampedArray.from(r.p.prep.img.data) };
    for (const h of r.ol.holes) drawLoop(img, h, [255, 235, 60]);
    for (const e of r.edges ?? []) { drawLine(img, e.px[0], e.px[1], MODEL_COL); drawText(img, e.id, e.px[0][0] + 2, e.px[0][1] + 2, MODEL_COL); }
    drawLoop(img, r.ol.outer, REF_COL); drawLoop(img, r.ol.outer.map(([x, y]) => [x + 1, y + 1]), REF_COL);
    const few = r.ol.outer.length <= 80, dot = few ? 2 : 1;
    r.ol.outer.forEach(([x, y], i) => { for (let a = -dot; a <= dot; a++) for (let b = -dot; b <= dot; b++) drawLine(img, [x + b, y + a], [x + b, y + a], [255, 255, 255]); if (few && i % 4 === 0) drawText(img, String(i), x + 4, y - 9, [255, 255, 255]); });
    for (const d of r.p.sm.doubt ?? []) { const [x0, y0, x1, y1] = d.box; drawLoop(img, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], [255, 40, 40]); drawLoop(img, [[x0 + 1, y0 + 1], [x1 - 1, y0 + 1], [x1 - 1, y1 - 1], [x0 + 1, y1 - 1]], [255, 40, 40]); drawText(img, 'CHECK', x0 + 3, y0 + 3, [255, 40, 40]); }
    // Y6: a long outline goes to a file; the reply stays compact unless reply:"full"
    const long = r.pts.length > 80 && o.reply !== 'full', lt = letteringOf(r.p);
    let pfile = null; if (r.pts.length > 80) { pfile = exportFile(engine, def.name, `${def.name}.ref_${id}_outline.json`).replace(/\.png$/, ''); fs.writeFileSync(pfile, JSON.stringify({ model: def.name, ref: id, view: r.ref.view, pts: r.pts, holes: r.holes })); }
    const png = encodePNG(img.width, img.height, img.data), file = exportFile(engine, def.name, o.path ?? `${def.name}.ref_${id}_outline.png`);
    fs.writeFileSync(file, png);
    const us = r.pts.map((q) => q[0]), vs = r.pts.map((q) => q[1]), w = warnings(id, r.p.sm);
    return {
      model: def.name, ref: id, view: r.ref.view, axes: `blueprint ${r.bp} view: ${r.bp === 'side' ? 'z right, y up' : r.bp === 'top' ? 'z right, x up' : 'x right, y up'} (metres)`, fit: r.fr.fit,
      points: r.pts.length, ...(long ? { pts_file: pfile, pts_note: `${r.pts.length} points and ${r.holes.length} hole${r.holes.length === 1 ? '' : 's'} are in pts_file (json: pts, holes); reply:"full" returns them here, points:<n> caps the count (the error then grows past simplify_px)` } : { pts: r.pts, ...(pfile ? { pts_file: pfile } : {}) }), ...(r.holes.length ? (long ? { holes_count: r.holes.length } : { holes: r.holes }) : {}), mask: maskStats(r.p), ...(doubtBoxes(r.p).length ? { doubt: doubtBoxes(r.p) } : {}), ...(lt.lines ? { lettering: lt, ...(lt.reads === 'mirrored' ? { mirrored: 'a guess from where the letter stems stand (read the lettering on the check image to be sure): the lettering in this picture reads mirrored, so the picture is a mirror image of the object (flip:"u" on the ref turns it back)' } : {}) } : {}), size_m: [r3(Math.max(...us) - Math.min(...us)), r3(Math.max(...vs) - Math.min(...vs))], simplify_px: r.ol.eps, traced_px: r.ol.raw, cover: r.p.sm.cover, background: r.p.sm.bg,
      ...(r.edges ? { edges: r.edges.map(({ px: _p, ...e }) => e) } : {}), ...(w.length ? { warnings: w } : {}),
      check: file, image: png, legend: 'the reference with the outline in orange (white dots = points, numbered every 4th when there are few), holes yellow, edges cyan, red boxes = places where the edge is doubtful (see doubt)',
      next: `use it as a blueprint path: blueprint {name:"${def.name}", patch or blueprint with views.${r.bp}.paths:[{id:"body", outline_from:"${id}"}]} (the points are filled in), or copy pts. Wrong shape: set bg / tol / crop on the ref, simplify (px) or points (max count)`,
    };
  }

  /** The reference ids a call names: "all" | true | [ids] | "id". */
  function pickIds(def, sel, what) {
    const all = allRefs(def), ids = sel === 'all' || sel === true || sel === undefined ? Object.keys(all) : Array.isArray(sel) ? sel : [sel];
    if (!ids.length) throw new Error(`${what}: model "${def.name}" has no refs. Set them first: refs {name:"${def.name}", refs:{top:{image:"<path>", view:"top"}, side:{image:"<path>", view:"side"}, front:{image:"<path>", view:"front"}}}`);
    for (const id of ids) needRef(def, id, what);
    return ids.map((id) => [id, all[id]]);
  }
  const needModel = (engine, def, a, what) => { const T = modelT(engine, def.name, a); if (!T || !T.length) throw new Error(`${what}: model "${def.name}" has no built parts yet. Build a first mass: refs {name:"${def.name}", build:{top:"<ref>", side:"<ref>", front:"<ref>"}} or add parts / a form`); return T; };

  /** compare {refs:"all"|[ids], size?}: the judge's sheet, a row per reference, scores worst first. */
  function compare(engine, def, a) {
    const T = needModel(engine, def, a, 'compare refs'), bounds = trisBounds(T), Wc = Math.max(128, Math.min(768, Math.round(Number((Array.isArray(a.size) ? a.size[0] : a.size) ?? 384))));
    const rows = [], inner = a.inner !== false, level = Math.max(1, Math.min(4, Math.round(Number(a.level ?? 2)))), worst = [];
    for (const [id, ref] of pickIds(def, a.refs, 'compare refs')) {
      if (!ref.view && !ref.cam) { const im = prepImage(loadImage(engine, ref.image), ref), Hc = Math.round((im.img.height * Wc) / im.img.width), cell = newImage(Wc, Hc); blit(cell, im.img, 0, 0, Wc, Hc); rows.push({ id, ref, refCell: cell, Hc, score: null, line: `${id}: ${ref.kind ?? 'style'} reference with no view: shown, not scored (set view or cam to score it)` }); continue; }
      const vp = viewPair(engine, def, id, ref, T, bounds, Wc, a), sc = compareMasks(vp.A, vp.B, vp.Wc, vp.Hc), cm = vp.cf ? vp.cf.s * 100 : null;
      const top = sc.regions.slice(0, 2).map((c) => ({ where: regionName(c), ...(vp.cf ? { at: rangeText(ref.view, c.box, vp.cf) } : {}), kind: c.missing >= c.extra ? 'model lacks shape the reference has' : 'model sticks out past the reference', share: c.share }));
      // would the reference fit better mirrored? (a picture facing the other way)
      let flipHint = '';
      if (vp.ortho && !sc.empty) { const b = maskBox(vp.A, vp.Wc, vp.Hc), F = new Uint8Array(vp.A.length); for (let y = b.y0; y < b.y1; y++) for (let x = b.x0; x < b.x1; x++) if (vp.A[y * vp.Wc + x]) F[y * vp.Wc + (b.x0 + b.x1 - 1 - x)] = 1; const fi = maskIoU(F, vp.B); if (fi > sc.iou + 0.03) flipHint = ` The reference mirrored left-right would score ${r3(fi)}: it may face the other way (refs {refs:{${id}:{flip:${ref.flip === 'u' ? 'null' : '"u"'}}}}).`; }
      // Y6: a picture facing the other way also shows in the profile (heights along the length), and in lettering
      if (vp.ortho && !sc.empty && !flipHint) { const R = proportions(vp.A, vp.Wc, vp.Hc), Mo = proportions(vp.B, vp.Wc, vp.Hc); if (R && Mo) { const dist = (rev) => { let s = 0; for (let k = 0; k < 9; k++) { const j = rev ? 8 - k : k; s += Math.abs(R.ext[j] - Mo.ext[k]) + Math.abs(R.hi[j] - Mo.hi[k]) + Math.abs(R.lo[j] - Mo.lo[k]); } return s / 27; }, d0 = dist(false), d1 = dist(true); if (d0 > 0.012 && d1 < d0 * 0.7) flipHint = ` The reference mirrored left-right fits the model's profile better (${r3(d1)} against ${r3(d0)} of the length): it may face the other way (refs {refs:{${id}:{flip:${ref.flip === 'u' ? 'null' : '"u"'}}}}).`; } }
      if (vp.p) { const lt = letteringOf(vp.p); if (lt.reads === 'mirrored') flipHint += ` The lettering in this picture reads mirrored (${lt.right} of ${lt.left + lt.right} letter stems stand on the right; a guess, read it on the sheet to be sure): the picture is a mirror image of the object.`; }
      // Y6: the reference's regions against the model's facets from the same view
      let rs = null;
      if (inner && vp.ortho && !sc.empty) { try { rs = regionScores(vp.p, level, { Wc: vp.Wc, Hc: vp.Hc, pad: vp.pad, f: vp.f, cf: vp.cf }, T, ref.view, rangeText); for (const it of rs.items.slice(0, 6)) { const { cell: _c, ...rest } = it; worst.push({ view: id, ...rest }); } } catch (e) { rs = null; } }
      const w = top[0];
      const fix = sc.empty ? (sc.empty === 'model' ? `${id}: the model is not in this view's frame (check the ref's align, or the model's position)` : `${id}: no subject found in the reference (set bg / tol / crop on the ref)`)
        : `${id}: ${sc.iou >= 0.9 ? 'close' : 'fix'} ${w ? `${w.where}${w.at ? ` (${w.at})` : ''}: ${w.kind === 'model lacks shape the reference has' ? 'the reference has shape here that the model lacks: add or extend it' : 'the model sticks out past the reference here: cut it back or narrow it'} (${Math.round(w.share * 100)}% of the difference)` : 'nothing differs'}.${flipHint}`;
      const kind = ref.kind ?? 'shape';
      rows.push({ id, ref, vp, sc, rs, kind, score: { ref: id, view: ref.view ?? 'camera', ...(kind === 'style' ? { kind } : {}), iou: sc.iou, mean_px: sc.mean_px, worst_px: sc.worst_px, ...(cm && sc.mean_px !== null ? { mean_cm: r1(sc.mean_px * cm), worst_cm: r1(sc.worst_px * cm) } : {}), worst_regions: top, ...(rs ? { regions: { level: rs.level, counted: rs.counted, found: rs.found, missing: rs.missing, misplaced: rs.misplaced, wrong_size: rs['wrong size'], score: rs.score, model_facets: rs.model_facets }, edges: rs.edges } : {}), fix: rs && rs.items[0] && sc.iou >= 0.8 ? `${fix} Inside the outline: region ${rs.items[0].region} (${rs.items[0].tone}, ${rs.items[0].at_m}) is ${rs.items[0].kind}${rs.missing + rs.misplaced + rs['wrong size'] > 1 ? `, ${rs.missing + rs.misplaced + rs['wrong size'] - 1} more in worst` : ''}.` : fix, fit: vp.fit, ...(warnings(id, vp.sm).length ? { warnings: warnings(id, vp.sm) } : {}) } });
    }
    const scored = rows.filter((r) => r.score && r.kind === 'shape');
    rows.sort((p, q) => (p.score ? p.score.iou : 2) - (q.score ? q.score.iou : 2));
    const total = scored.length ? r3(scored.reduce((s, r) => s + r.score.iou, 0) / scored.length) : null;
    // the sheet
    const cols = rows.some((r) => r.rs) ? 4 : 3, gap = 6, m = 8, lab = 14, head = 26, Wd = m * 2 + Wc * cols + gap * (cols - 1), Ht = head + rows.reduce((s, r) => s + lab + (r.vp ? r.vp.Hc : r.Hc) + gap, 0) + m;
    const sheet = newImage(Wd, Ht, [14, 15, 18]);
    drawText(sheet, `${def.name}: REFERENCE | MODEL | OUTLINES (ORANGE = REFERENCE, CYAN = MODEL)${cols === 4 ? ' | REGIONS THE MODEL LACKS (RED) OVER ITS FACET EDGES (CYAN)' : ''}${total !== null ? `   TOTAL IOU ${total}` : ''}`, m, 8);
    let y = head;
    for (const r of rows) {
      drawText(sheet, r.score ? `${r.id} (${r.score.view})  IOU ${r.sc.iou}  MEAN ${r.sc.mean_px ?? '-'} PX${r.score.mean_cm !== undefined ? ` = ${r.score.mean_cm} CM` : ''}  WORST ${r.sc.worst_px ?? '-'} PX${r.score.worst_cm !== undefined ? ` = ${r.score.worst_cm} CM` : ''}${r.rs ? `  REGIONS ${r.rs.found}/${r.rs.counted} (L${r.rs.level})  EDGES ${r.rs.edges.score}` : ''}${r.kind === 'style' ? '  (STYLE: NOT IN THE TOTAL)' : ''}` : `${r.id}: NOT SCORED (NO VIEW)`, m, y + 3, r.score && r.sc.iou < 0.6 ? [255, 120, 110] : [225, 228, 234]);
      y += lab;
      blit(sheet, r.vp ? r.vp.refCell : r.refCell, m, y);
      if (r.vp) { blit(sheet, r.vp.modelCell, m + Wc + gap, y); blit(sheet, overlayCell(r.vp.A, r.vp.B, r.vp.Wc, r.vp.Hc), m + (Wc + gap) * 2, y); if (r.sc.worst_at && r.sc.worst_px > 1) { const [wx, wy] = r.sc.worst_at, ox = m + (Wc + gap) * 2; for (let k = -6; k <= 6; k++) { drawLine(sheet, [ox + wx + k, y + wy], [ox + wx + k, y + wy], [255, 60, 60]); drawLine(sheet, [ox + wx, y + wy + k], [ox + wx, y + wy + k], [255, 60, 60]); } } }
      if (r.rs) blit(sheet, regionCell(r.vp.refCell, r.rs), m + (Wc + gap) * 3, y);
      y += (r.vp ? r.vp.Hc : r.Hc) + gap;
    }
    const png = encodePNG(sheet.width, sheet.height, sheet.data), file = exportFile(engine, def.name, a.path ?? `${def.name}.refs_compare.png`);
    fs.writeFileSync(file, png);
    const views = rows.filter((r) => r.score).map((r) => r.score), notes = rows.filter((r) => !r.score).map((r) => r.line);
    worst.sort((p, q) => q.share - p.share);
    const rsc = rows.filter((r) => r.rs && r.kind === 'shape'), total_regions = rsc.length ? r3(rsc.reduce((s, r) => s + r.rs.score, 0) / rsc.length) : null;
    // Y6: the record of every run, so the reply says what changed from EVERY side since the last one
    const now = Object.fromEntries(views.map((v) => [v.ref, { iou: v.iou, ...(v.regions ? { regions: v.regions.score, edges: v.edges.score } : {}) }])), hist = Array.isArray(def.refs_history) ? def.refs_history : [], last = hist[hist.length - 1];
    const changed = last ? views.filter((v) => last.views[v.ref]).map((v) => { const d = r3(v.iou - last.views[v.ref].iou), dr = v.regions && last.views[v.ref].regions !== undefined ? r3(v.regions.score - last.views[v.ref].regions) : null; return { ref: v.ref, iou: `${d > 0.004 ? 'better' : d < -0.004 ? 'worse' : 'same'} (${d >= 0 ? '+' : ''}${d})`, ...(dr !== null ? { regions: `${dr > 0.004 ? 'better' : dr < -0.004 ? 'worse' : 'same'} (${dr >= 0 ? '+' : ''}${dr})` } : {}) }; }) : null;
    if (a.history !== false && !a.hide && !a.only) def.refs_history = [...hist, { run: (last?.run ?? 0) + 1, total_iou: total, ...(total_regions !== null ? { total_regions } : {}), views: now }].slice(-12);
    return {
      model: def.name, total_iou: total, ...(total_regions !== null ? { total_regions } : {}), ...(changed ? { since_last_run: changed, ...(changed.some((c) => c.iou.startsWith('worse')) ? { since_note: `worse from ${changed.filter((c) => c.iou.startsWith('worse')).map((c) => c.ref).join(', ')}: the last edit helped one side and hurt another` } : {}) } : {}), views, ...(worst.length ? { worst: worst.slice(0, 8) } : {}), fix_next: views.slice(0, 3).map((v) => v.fix), ...(notes.length ? { not_scored: notes } : {}),
      sheet: file, sheet_px: [sheet.width, sheet.height], image: png,
      legend: 'a row per reference, worst first: the reference | the model alone from that view (clay) | outlines (orange = reference, cyan = model, red cross = the worst outline gap) | the reference with the model\'s facet edges (cyan) and the regions the model lacks boxed (red = missing, yellow = misplaced, pink = wrong size). iou = shared area / joined area of the two silhouettes; mean / worst = outline distance. regions = the reference\'s parts (refs {name, regions:{id}} shows them) matched to the model\'s facets from that view: found = overlap 0.5 or more; score = found area / counted area. edges = share of region edges and model facet edges that lie within tol of each other. worst = regions to build next, in picture pixels and model metres. inner:false leaves the fourth column out; level:1..4 sets the region detail',
      next: total === null ? 'no shape ref was scored: give the refs a view or cam' : total >= 0.9 ? 'outlines agree: detail and materials next, then the scene' : `fix the worst view first (${views[0].ref}), then run compare {name:"${def.name}", refs:"all"} again; refs {name, measure:true} gives the proportions as numbers`,
    };
  }

  /** measure: proportions of each orthographic reference and of the model's same view, differences worst first. */
  function measure(engine, def, a) {
    const T = needModel(engine, def, a, 'refs measure'), bounds = trisBounds(T), sel = a.measure === true || a.measure === 'all' ? 'all' : a.measure.refs ?? a.measure;
    const diffs = [], per = {}, ratio = { reference: { length: 1 }, model: { length: 1 } };
    for (const [id, ref] of pickIds(def, sel, 'refs measure')) {
      if (!ref.view || (ref.kind ?? 'shape') !== 'shape') continue;
      const vp = viewPair(engine, def, id, ref, T, bounds, 512, a), R = proportions(vp.A, vp.Wc, vp.Hc), Mo = proportions(vp.B, vp.Wc, vp.Hc);
      if (!R || !Mo) { per[id] = { error: !R ? 'no subject found in the reference' : 'the model is not in this view' }; continue; }
      per[id] = { view: ref.view, reference: { aspect: R.aspect, branches: R.branches, widest_at: R.widest_at }, model: { aspect: Mo.aspect, branches: Mo.branches, widest_at: Mo.widest_at } };
      const bp = REF_VIEWS[ref.view].bp;
      if (bp === 'top') { ratio.reference.width = R.aspect; ratio.model.width = Mo.aspect; } else if (bp === 'side') { ratio.reference.height = R.aspect; ratio.model.height = Mo.aspect; }
      for (const d of proportionDiffs(ref.view, R, Mo)) diffs.push({ ref: id, ...d });
    }
    if (!Object.keys(per).length) throw new Error('refs measure needs at least one orthographic shape ref (view:"top"|"side"|"front"|..)');
    diffs.sort((p, q) => Math.abs(q.diff) - Math.abs(p.diff));
    return {
      model: def.name, ratio, differences: diffs.slice(0, Math.max(1, Math.round(Number(a.limit ?? 12)))), differences_total: diffs.length, views: per,
      legend: 'every number is a fraction of the length seen in that view (front / rear: of the width). ratio = length : width : height. branches = where a line across the view crosses more than one piece (arms, pods, booms), from..to along the length. diff = model - reference',
      next: diffs.length ? `worst: ${diffs[0].say}. Fix it, then compare {name:"${def.name}", refs:"all"}` : 'proportions agree within 1% of the length',
    };
  }

  /** A view's mask and frame turned to the blueprint's own axes (right / rear / bottom views mirrored). */
  function canonical(view, mask, W, H, fr) {
    const V = REF_VIEWS[view], fu = V.r.some((c) => c < 0), fv = V.t.some((c) => c < 0);
    if (!fu && !fv) return { mask, W, H, fr };
    const M = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (mask[y * W + x]) M[(fv ? H - 1 - y : y) * W + (fu ? W - 1 - x : x)] = 1;
    return { mask: M, W, H, fr: { s: fr.s, u0: fu ? -(fr.u0 + W * fr.s) : fr.u0, v0: fv ? -fr.v0 + H * fr.s : fr.v0 } };
  }
  /** build {top, side?, front?, split?, stations?, as?}: a first mass from the silhouettes. */
  function fromRefs(engine, def, o, a) {
    if (!o || typeof o !== 'object' || typeof o.top !== 'string' || (typeof o.side !== 'string' && typeof o.front !== 'string')) throw new Error('refs build must be {top:"<ref id>", side:"<ref id>", front?:"<ref id>", split?:"branches", stations?:14, as?:"fuselage"} (two or three orthographic refs)');
    const fam = { top: 'top', side: 'side', front: 'front' }, used = {}, T0 = modelT(engine, def.name), mb = T0 && T0.length ? trisBounds(T0) : null;
    const refs = Object.keys(fam).filter((k) => typeof o[k] === 'string').map((k) => { const ref = needRef(def, o[k], 'refs build'); if (!ref.view || REF_VIEWS[ref.view].bp !== k) throw new Error(`refs build ${k}:"${o[k]}" must be a ${k === 'top' ? 'top or bottom' : k === 'side' ? 'side, left or right' : 'front or rear'} view ref (it is ${ref.view ?? 'a camera ref'})`); return { k, id: o[k], ref }; });
    // metres: refs with their own align first; with none, the model's length places the first
    const anyAlign = refs.some((r) => r.ref.align), bounds = anyAlign ? {} : mb ? { z: mb.z } : {};
    const V = {}, fits = {};
    for (const r of [...refs.filter((x) => x.ref.align), ...refs.filter((x) => !x.ref.align)]) {
      const p = prepared(engine, r.ref, a), fr = refFrame(r.ref, p.prep, p.sm.box, bounds), c = canonical(r.ref.view, p.sm.mask, p.W, p.H, fr), b = maskBox(c.mask, c.W, c.H);
      const ua = r.k === 'front' ? 'x' : 'z', va = r.k === 'top' ? 'x' : 'y';
      bounds[ua] ??= [c.fr.u0 + b.x0 * c.fr.s, c.fr.u0 + b.x1 * c.fr.s]; bounds[va] ??= [c.fr.v0 - b.y1 * c.fr.s, c.fr.v0 - b.y0 * c.fr.s];
      V[r.k] = c; fits[r.id] = fr.fit; used[r.k] = r;
    }
    const hull = hullFromViews(V, { split: o.split, stations: o.stations, as: o.as, mirror: o.mirror, section_points: o.section_points });
    const fr0 = engine.run('model_form', { name: def.name, merge: { points: hull.points, masses: hull.masses } });
    // agreement of the new masses with each outline
    const Tn = massTris(hull.points, hull.masses), agreement = {};
    for (const r of refs) { const c = V[r.k], view = r.k, rv = rasterView(Tn, view, c.fr, c.W, c.H); agreement[r.id] = { view: r.ref.view, iou: r3(maskIoU(c.mask, rv.mask)) }; }
    const low = Object.entries(agreement).filter(([, v]) => v.iou < 0.8).map(([k, v]) => `${k} ${v.iou}`);
    return {
      model: def.name, masses: hull.info, points: Object.keys(hull.points).length, mirrored: hull.symmetric ? 'the top outline is symmetric: both halves made the same, centred on x 0' : 'not symmetric: built as drawn',
      split: o.split ? `${hull.info.length} mass${hull.info.length > 1 ? 'es' : ''} (the centre piece and each piece of the top outline that runs beside it)` : 'one mass over the widest span (split:"branches" gives arms / pods their own masses)',
      agreement, fits, triangles: fr0.triangles, form_masses: fr0.masses,
      ...(low.length ? { note: `low agreement in ${low.join(', ')}: the section shape is one outline scaled along the length, so shapes that change a lot (a keel, drooping arms) need points moved (form {name, patch}) or an extra mass` } : {}),
      next: `compare {name:"${def.name}", refs:"all"} shows every view side by side; move points with form {name:"${def.name}", patch:{points:{<id>:[x,y,z]}}} (ids <mass prefix>s<station>_<section point>), add masses for what the outlines cannot say`,
    };
  }

  /** turntable {n?, size?}: the model round the vertical, each cell beside its nearest reference. */
  function turntable(engine, def, a) {
    const T = needModel(engine, def, a, 'turntable refs'), bounds = trisBounds(T), o = a.turntable && typeof a.turntable === 'object' ? a.turntable : {};
    const n = Math.max(3, Math.min(12, Math.round(Number(o.n ?? (typeof a.turntable === 'number' ? a.turntable : 8))))), Wc = Math.max(96, Math.min(512, Math.round(Number(o.size ?? (Array.isArray(a.size) ? a.size[0] : a.size) ?? 256))));
    const all = Object.entries(allRefs(def)).filter(([, r]) => r.view), byView = (v) => all.find(([, r]) => r.view === v || (v === 'side' && r.view === 'left') || (v === 'left' && r.view === 'side'));
    const c = ['x', 'y', 'z'].map((k) => (bounds[k][0] + bounds[k][1]) / 2), ext = Math.hypot(...['x', 'y', 'z'].map((k) => bounds[k][1] - bounds[k][0])), s = (ext * 1.08) / Wc;
    const YAW = { front: 0, right: 90, rear: 180, side: 270 }, OPP = { front: 'rear', rear: 'front', right: 'side', side: 'right' };
    const refCell = (id, ref, mirror) => { const p = prepared(engine, mirror ? { ...ref, flip: (ref.flip ?? '').includes('u') ? (ref.flip.replace('u', '') || undefined) : `u${ref.flip ?? ''}` } : ref, a), [x0, y0, x1, y1] = p.sm.box, pad = Math.round(Math.max(x1 - x0, y1 - y0) * 0.06), bw = x1 - x0 + 2 * pad, bh = y1 - y0 + 2 * pad, f = Math.min(Wc / bw, Wc / bh), cell = newImage(Wc, Wc, [30, 32, 37]); const sub = newImage(bw, bh, [30, 32, 37]); blit(sub, p.prep.img, pad - x0, pad - y0); blit(cell, sub, Math.round((Wc - bw * f) / 2), Math.round((Wc - bh * f) / 2), Math.round(bw * f), Math.round(bh * f)); drawText(cell, `REF ${id}${mirror ? ' (MIRRORED)' : ''}`, 4, 4, REF_COL); return cell; };
    const cells = [], used = new Set();
    for (let i = 0; i < n; i++) {
      const yaw = Math.round((360 * i) / n), ya = (yaw * Math.PI) / 180, pa = (20 * Math.PI) / 180, nh = [Math.sin(ya), 0, Math.cos(ya)], r = [Math.cos(ya), 0, -Math.sin(ya)], t = [-nh[0] * Math.sin(pa), Math.cos(pa), -nh[2] * Math.sin(pa)];
      const fr = { s, u0: r[0] * c[0] + r[2] * c[2] - (Wc * s) / 2, v0: t[0] * c[0] + t[1] * c[1] + t[2] * c[2] + (Wc * s) / 2 };
      const img = rasterTris(T, orthoProject(r, t, fr), Wc, Wc, viewLight(r, t)).img; drawText(img, `${yaw} DEG`, 4, 4);
      let pair = null;
      for (const [v, y0] of Object.entries(YAW)) { const d = Math.abs(((yaw - y0 + 540) % 360) - 180); if (d > 30) continue; const hit = byView(v), opp = hit ? null : byView(OPP[v]); if (hit) pair = refCell(hit[0], hit[1], false), used.add(hit[0]); else if (opp) pair = refCell(opp[0], opp[1], true), used.add(opp[0]); }
      cells.push([img, pair]);
    }
    for (const v of ['top', 'bottom']) { const hit = byView(v); if (!hit) continue; const V = REF_VIEWS[v], fr = { s, u0: V.r[2] * c[2] - (Wc * s) / 2, v0: V.t[0] * c[0] + (Wc * s) / 2 }, img = rasterTris(T, orthoProject(V.r, V.t, fr), Wc, Wc, viewLight(V.r, V.t)).img; drawText(img, v.toUpperCase(), 4, 4); cells.push([img, refCell(hit[0], hit[1], false)]); used.add(hit[0]); }
    const per = 2, gap = 6, m = 8, rowsN = Math.ceil(cells.length / per), sheet = newImage(m * 2 + per * (Wc * 2 + gap) + (per - 1) * gap * 2, m * 2 + rowsN * (Wc + gap), [14, 15, 18]);
    cells.forEach(([img, pair], i) => { const x = m + (i % per) * (Wc * 2 + gap * 3), y = m + Math.floor(i / per) * (Wc + gap); blit(sheet, img, x, y); if (pair) blit(sheet, pair, x + Wc + gap, y); else drawText(sheet, 'NO REF NEAR THIS ANGLE', x + Wc + gap + 6, y + 6, [120, 124, 132]); });
    const png = encodePNG(sheet.width, sheet.height, sheet.data), file = exportFile(engine, def.name, o.path ?? `${def.name}.refs_turntable.png`);
    fs.writeFileSync(file, png);
    return { model: def.name, refs_sheet: file, sheet_px: [sheet.width, sheet.height], cells: cells.length, cell_px: Wc, refs_used: [...used], image: png, legend: 'pairs: the model (clay, orthographic, 20 deg pitch) and beside it the reference nearest that angle (within 30 deg; a side / front picture is mirrored for the opposite side), then top / bottom', next: `compare {name:"${def.name}", refs:"all"} scores each view` };
  }

  /** overlay {id, size?, opacity?}: the model over one orthographic reference, both outlines drawn. */
  function overlay(engine, def, o, a) {
    const ref = needRef(def, o.id, 'overlay'), T = needModel(engine, def, { hide: o.hide ?? a.hide, only: o.only ?? a.only }, 'overlay');
    const vp = viewPair(engine, def, o.id, ref, T, trisBounds(T), Math.max(128, Math.min(1536, Math.round(Number(o.size ?? 768)))), a), sc = compareMasks(vp.A, vp.B, vp.Wc, vp.Hc), img = vp.refCell, al = Number(o.opacity ?? 0.5);
    for (let q = 0; q < vp.Wc * vp.Hc; q++) if (vp.B[q]) for (let k = 0; k < 3; k++) img.data[q * 4 + k] = img.data[q * 4 + k] * (1 - al) + vp.modelCell.data[q * 4 + k] * al;
    const oc = overlayCell(vp.A, vp.B, vp.Wc, vp.Hc);
    for (let q = 0; q < vp.Wc * vp.Hc; q++) { const d = q * 4, isR = oc.data[d] === REF_COL[0] && oc.data[d + 1] === REF_COL[1], isM = oc.data[d] === MODEL_COL[0] && oc.data[d + 1] === MODEL_COL[1]; if (isR || isM) { img.data[d] = oc.data[d]; img.data[d + 1] = oc.data[d + 1]; img.data[d + 2] = oc.data[d + 2]; } }
    const png = encodePNG(img.width, img.height, img.data), file = exportFile(engine, def.name, o.path ?? `${def.name}.ref_${o.id}_overlay.png`);
    fs.writeFileSync(file, png);
    return { overlay: file, image: png, overlay_ref: { ref: o.id, view: ref.view ?? 'camera', iou: sc.iou, mean_px: sc.mean_px, worst_px: sc.worst_px, fit: vp.fit }, legend: 'the reference under the model (clay); orange = the reference outline, cyan = the model outline' };
  }

  return {
    model_refs(a) {
      if (!a.name) throw new Error('refs needs name (the model the references belong to; a new name creates it)');
      let def = modelDefs(this).get(a.name);
      const reply = {};
      // set / remove
      if (a.refs !== undefined && a.compare === undefined) {
        const patch = { ...(a.refs || {}) };
        for (const id of Array.isArray(a.remove) ? a.remove : []) patch[id] = null;
        const next = mergeRefs(def?.refs, patch);
        for (const [id, r] of Object.entries(next)) if (patch[id]) loadImage(this, r.image); // a missing picture is an error now, not at compare
        if (!def) this.run('model_blueprint', { name: a.name, blueprint: { units: 'm', views: {} }, sheet: false });
        this.run('model_update', { name: a.name, refs: patch });
        // a perspective ref is a form camera of the same id, so fit:"<ref id>" works everywhere a camera is taken
        const cams = Object.fromEntries(Object.entries(patch).filter(([id, r]) => r && next[id]?.cam).map(([id]) => [id, { image: next[id].image, ...next[id].cam }]));
        if (Object.keys(cams).length) reply.cameras = this.run('model_form', { name: a.name, merge: { cameras: cams } }).cameras;
        def = modelDefs(this).get(a.name);
        reply.set = Object.keys(patch).filter((k) => patch[k]); const gone = Object.keys(patch).filter((k) => !patch[k]); if (gone.length) reply.removed = gone;
      } else if (Array.isArray(a.remove)) {
        if (!def) throw new Error(`no model "${a.name}"`);
        this.run('model_update', { name: a.name, refs: Object.fromEntries(a.remove.map((id) => [id, null])) });
        def = modelDefs(this).get(a.name); reply.removed = a.remove;
      }
      if (!def) throw new Error(`no model "${a.name}": set refs first (refs {name:"${a.name}", refs:{top:{image:"<path>", view:"top"}}})`);
      if (a.outline !== undefined && a.outline !== null && a.outline !== false) return { ...reply, ...outlineReply(this, def, a.outline) };
      if (a.regions !== undefined && a.regions !== null && a.regions !== false) {
        const o = typeof a.regions === 'string' ? { id: a.regions } : a.regions === true ? {} : a.regions, id = o.id ?? Object.keys(allRefs(def))[0];
        if (!id) throw new Error(`refs regions: model "${a.name}" has no refs (refs {name, refs:{side:{image, view:"side"}}} first)`);
        const ref = needRef(def, id, 'regions'), p = prepared(this, ref, o), T = modelT(this, def.name); let fr = null;
        if (ref.view) { try { fr = refFrame(ref, p.prep, p.sm.box, T && T.length ? trisBounds(T) : null); } catch { fr = null; } }
        return { ...reply, ...regionsReply(this, def, id, ref, p, o, fr, toBlueprint) };
      }
      if (a.compare !== undefined) return compare(this, def, { ...a, refs: a.compare === true ? 'all' : a.compare });
      if (a.measure) return { ...reply, ...measure(this, def, a) };
      if (a.build || a.from_refs) return { ...reply, ...fromRefs(this, def, a.build ?? a.from_refs, a) };
      if (a.turntable) return { ...reply, ...turntable(this, def, a) };
      if (a.overlay) return overlay(this, def, typeof a.overlay === 'string' ? { id: a.overlay } : a.overlay, a);
      // list
      const all = allRefs(def), T = modelT(this, a.name), bounds = T && T.length ? trisBounds(T) : null;
      const list = Object.entries(all).map(([id, r]) => {
        const row = { id, ...(r.view ? { view: r.view, axes: viewAxes(r.view) } : r.cam ? { cam: r.camera ? 'form camera' : r.cam.fit ? 'fitted camera' : 'camera' } : { view: 'none (shown, not scored)' }), image: path.basename(r.image), ...(r.crop ? { crop: r.crop } : {}), ...(r.flip ? { flip: r.flip } : {}), ...(r.rotate ? { rotate: r.rotate } : {}), kind: r.kind ?? 'shape', ...(r.note ? { note: r.note } : {}) };
        if (r.view && reply.set?.includes(id)) { try { const p = prepared(this, r, a); row.subject_px = [p.sm.box[2] - p.sm.box[0], p.sm.box[3] - p.sm.box[1]]; row.cover = p.sm.cover; try { row.fit = refFrame(r, p.prep, p.sm.box, bounds).fit; } catch { row.fit = 'not placed yet: no model and no align (align:{length:<metres left to right>} places it)'; } const w = warnings(id, p.sm); if (w.length) row.warnings = w; } catch (e) { row.error = e.message; } }
        return row;
      });
      const views = new Set(list.map((r) => r.view).filter(Boolean)), missing = ['top', 'side', 'front'].filter((v) => !views.has(v) && !(v === 'side' && (views.has('left') || views.has('right'))));
      return { model: a.name, ...reply, refs: list, count: list.length, ...(missing.length && list.length ? { missing_views: `${missing.join(', ')}: a model matched from one side is a different object from the others. Add every view you can find` } : {}),
        next: !list.length ? `refs {name:"${a.name}", refs:{top:{image:"<path>", view:"top", crop?:[x,y,w,h]}, side:{..}, front:{..}}} (one picture with several views: one ref per view, each with its crop)` : T && T.length ? `compare {name:"${a.name}", refs:"all"} = the judge's sheet; refs {name, outline:{id}} = a silhouette as blueprint points; refs {name, measure:true} = proportions` : `refs {name:"${a.name}", outline:{id:"<ref>"}} checks a silhouette; refs {name:"${a.name}", build:{top:"<ref>", side:"<ref>", front:"<ref>", split:"branches"}} makes the first mass from them` };
    },
  };
}

/** Blueprint paths that say outline_from:"<ref id>" get their pts (and holes) from that reference. -> notes */
export function expandOutlineFrom(engine, name, obj) {
  const notes = [], def = modelDefs(engine).get(name);
  const walk = (x) => {
    if (!x || typeof x !== 'object') return;
    if (Array.isArray(x)) { x.forEach(walk); return; }
    if (typeof x.outline_from === 'string') {
      if (!def) throw new Error(`outline_from:"${x.outline_from}": model "${name}" has no refs yet (refs {name, refs:{..}} first)`);
      const o = { id: x.outline_from, points: 64, simplify: 2, ...(x.outline_opts ?? {}) }, r = engine.run('model_refs', { name, outline: { ...o, reply: 'full', path: `${name}.ref_${o.id}_outline.png` } });
      delete x.outline_from; delete x.outline_opts;
      if (x.pts === undefined) x.pts = r.pts;
      if (x.holes === undefined && r.holes) x.holes = r.holes;
      notes.push({ path: x.id ?? null, ref: o.id, view: r.view, points: r.points, holes: r.holes?.length ?? 0, fit: r.fit, check: r.check });
    }
    for (const v of Object.values(x)) walk(v);
  };
  walk(obj);
  return notes;
}

/**
 * Underlays for a plain blueprint sheet: each view image (from sheetImage: scale_px_per_m, origin, 16 px pad) gets
 * the reference of that view blended under the drawing. -> [{view, ref, fit}]
 */
export function sheetUnderlays(engine, name, views, ims, T) {
  const def = modelDefs(engine).get(name), used = [];
  if (!def?.refs) return used;
  views.forEach((v, i) => {
    const hit = Object.entries(def.refs).find(([, r]) => r.view && REF_VIEWS[r.view].bp === v && !REF_VIEWS[r.view].r.some((c) => c < 0) && !REF_VIEWS[r.view].t.some((c) => c < 0) && (r.kind ?? 'shape') === 'shape');
    const im = ims[i];
    if (!hit || !im || !im.scale_px_per_m || !im.origin) return;
    try {
      const [id, ref] = hit, p = prepared(engine, ref, {}), k = im.scale_px_per_m, pad = 16, [u0, v0] = im.origin, V = REF_VIEWS[ref.view], ua = AXN[V.r.findIndex((c) => c)], va = AXN[V.t.findIndex((c) => c)];
      // metres from the built model when there is one, else from the drawing itself
      const bounds = T && T.length ? trisBounds(T) : { [ua]: [u0, u0 + (im.width - 2 * pad) / k], [va]: [v0, v0 + (im.height - 2 * pad) / k] };
      const fr = refFrame(ref, p.prep, p.sm.box, bounds), bg = [im.data[0], im.data[1], im.data[2]], S = p.prep.img;
      for (let Y = 0; Y < im.height; Y++) for (let X = 0; X < im.width; X++) {
        const x = Math.floor((u0 + (X - pad) / k - fr.u0) / fr.s), y = Math.floor((fr.v0 - (v0 + (im.height - pad - Y) / k)) / fr.s);
        if (x < 0 || y < 0 || x >= S.width || y >= S.height) continue;
        const d = (Y * im.width + X) * 4, s = (y * S.width + x) * 4, isBg = im.data[d] === bg[0] && im.data[d + 1] === bg[1] && im.data[d + 2] === bg[2], al = isBg ? 0.8 : 0.4;
        for (let c = 0; c < 3; c++) im.data[d + c] = im.data[d + c] * (1 - al) + S.data[s + c] * al;
      }
      used.push({ view: v, ref: id, fit: fr.fit });
    } catch (e) { used.push({ view: v, ref: hit[0], error: e.message }); }
  });
  return used;
}
