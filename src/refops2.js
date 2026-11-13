// Y6: references that carry the subject's detail. A reference's picture is prepared at full size (longest side up to
// 2048 px), its subject cut by a modelled backdrop (src/model/refseg.js) with mask hints, its inside cut into closed
// regions at four levels of detail, and those regions scored against the model's own facets from the same view.
import fs from 'node:fs';
import path from 'node:path';
import { loadImage } from './formops.js';
import { encodePNG } from './png.js';
import { prepImage, subjectMask, maskLoops, simplifyLoop, newImage, drawText, drawLine, drawLoop, REF_VIEWS, REF_COL, MODEL_COL } from './model/refs.js';
import { segment, regionLevels, regionRecords, lettering, distTo } from './model/refseg.js';

const r3 = (x) => Math.round(x * 1000) / 1000, r1 = (x) => Math.round(x * 10) / 10;
const CACHE = new Map();
/** A reference's picture prepared and its subject found (cached per picture file + options). */
export function prepared2(engine, ref, o = {}) {
  const file = engine.resolvePath(ref.image, engine.exportDir), mode = o.bg ?? ref.bg ?? 'auto', mask = o.mask ?? ref.mask ?? null, tol = o.tol ?? ref.tol, holes = o.holes ?? ref.holes;
  const src = loadImage(engine, ref.image), st = fs.statSync(file);
  const mfile = mask && typeof mask.image === 'string' ? engine.resolvePath(mask.image, engine.exportDir) : null;
  const key = JSON.stringify([file, st.mtimeMs, st.size, ref.crop, ref.flip, ref.rotate, mode, mask, mfile && fs.existsSync(mfile) ? fs.statSync(mfile).mtimeMs : 0, tol, holes]);
  let hit = CACHE.get(key);
  if (hit) return hit;
  const prep = prepImage(src, ref, 2048), t0 = Date.now(); let sm;
  if (mode === 'auto' || mask) {
    const m2 = mfile ? { ...mask, image: prepImage(loadImage(engine, mask.image), ref, 2048).img } : mask;
    sm = segment(prep.img, { tol, holes, mask: m2, toLocal: prep.toLocal });
  } else sm = { ...subjectMask(prep.img, { bg: mode, tol, holes }), doubt: [], pieces: 1, other_pieces: [], rough: null, backdrop: { kind: mode }, shadow_px: 0, hole_boxes: [] };
  sm.time_ms = Date.now() - t0;
  hit = { prep, sm, W: prep.img.width, H: prep.img.height };
  if (CACHE.size >= 8) CACHE.delete(CACHE.keys().next().value);
  CACHE.set(key, hit);
  return hit;
}
/** A local pixel box as a box of the original picture. */
export function srcBox(prep, b) { const a = prep.toSource([b[0], b[1]]), c = prep.toSource([b[2], b[3]]); return [Math.round(Math.min(a[0], c[0])), Math.round(Math.min(a[1], c[1])), Math.round(Math.max(a[0], c[0])), Math.round(Math.max(a[1], c[1]))]; }
/** What the mask found, compact. */
export const maskStats = (p) => ({ cover: p.sm.cover, holes: p.sm.holes, pieces: p.sm.pieces, ...(p.sm.rough !== null ? { rim_rough: p.sm.rough } : {}), backdrop: p.sm.backdrop, ...(p.sm.shadow_px ? { shadow_px: p.sm.shadow_px } : {}), time_ms: p.sm.time_ms });
/** Doubtful places of a mask as boxes of the original picture. */
export const doubtBoxes = (p) => (p.sm.doubt ?? []).map((d) => ({ box_px: srcBox(p.prep, d.box), why: d.why }));
export function maskWarnings(id, p) {
  const w = [], sm = p.sm;
  if (sm.doubt?.length) w.push(`ref "${id}": the subject's edge is doubtful in ${sm.doubt.length} place${sm.doubt.length > 1 ? 's' : ''} (doubt: boxes in picture pixels). Look at the check image there and correct with mask:{keep:[polygon], drop:[polygon], seed:[[u,v]], bg_seed:[[u,v]]} on the ref`);
  if (sm.other_pieces?.length) w.push(`ref "${id}": ${sm.other_pieces.length} more piece${sm.other_pieces.length > 1 ? 's' : ''} stand apart from the subject and were left out (largest ${sm.other_pieces[0].area} px at box ${JSON.stringify(srcBox(p.prep, sm.other_pieces[0].box))}). Part of the subject: mask:{pieces:"all"} or mask:{seed:[[u,v]]}; clutter: nothing to do`);
  if (sm.rough !== null && sm.rough > 0.12) w.push(`ref "${id}": the subject's rim is rough (${sm.rough}): the backdrop was probably not separated cleanly`);
  return w;
}
/** Lettering of a prepared reference (cached). */
export function letteringOf(p) { return (p.lettering ??= lettering(p.prep.img, p.sm.mask)); }

/** The regions of a prepared reference at four levels (cached). */
export function regionsOf(p, o = {}) {
  const key = JSON.stringify(o.counts ?? null); p.regions ??= new Map();
  let hit = p.regions.get(key);
  if (!hit) { const t0 = Date.now(), RL = regionLevels(p.prep.img, p.sm.mask, o.counts ? { counts: o.counts } : {}), recs = regionRecords(p.prep.img, RL, { loops: maskLoops, simplify: simplifyLoop }, 1); hit = { RL, recs, time_ms: Date.now() - t0 }; p.regions.set(key, hit); }
  return hit;
}
const PAL = [[255, 150, 40], [70, 200, 255], [120, 230, 120], [255, 100, 160], [250, 230, 80], [170, 140, 255], [90, 220, 200], [255, 120, 90]];
const exportFile = (engine, file) => { let f = engine.resolvePath(file, engine.exportDir); fs.mkdirSync(path.dirname(f), { recursive: true }); return f; };

/**
 * regions {id, level?:2, crop?:[x,y,w,h] (picture pixels), limit?, reply?:"full"}: the reference sheet (picture |
 * regions outlined and numbered | line drawing) and the regions as records. fr = the ref's frame in metres or null.
 */
export function regionsReply(engine, def, id, ref, p, o, fr, toBp) {
  const level = Math.max(1, Math.min(4, Math.round(Number(o.level ?? 2)))), R = regionsOf(p, o), recs = R.recs.filter((r) => r.level === level), { W, H } = p;
  // the window: a crop of the picture (picture pixels), zoomed so small features can be read
  let wx0 = 0, wy0 = 0, wx1 = W, wy1 = H;
  if (o.crop) { if (!Array.isArray(o.crop) || o.crop.length !== 4) throw new Error('regions crop must be [x, y, w, h] in picture pixels'); const a = p.prep.toLocal([o.crop[0], o.crop[1]]), b = p.prep.toLocal([o.crop[0] + o.crop[2], o.crop[1] + o.crop[3]]); wx0 = Math.max(0, Math.floor(Math.min(a[0], b[0]))); wy0 = Math.max(0, Math.floor(Math.min(a[1], b[1]))); wx1 = Math.min(W, Math.ceil(Math.max(a[0], b[0]))); wy1 = Math.min(H, Math.ceil(Math.max(a[1], b[1]))); if (wx1 - wx0 < 4 || wy1 - wy0 < 4) throw new Error(`regions crop ${JSON.stringify(o.crop)} is outside the picture`); }
  const z = Math.max(1, Math.min(6, Math.floor(1600 / (wx1 - wx0)))), pw = (wx1 - wx0) * z, ph = (wy1 - wy0) * z, gap = 8, head = 14;
  const sheet = newImage(pw, (ph + head) * 3 + gap * 2, [14, 15, 18]), S = p.prep.img.data;
  const panelY = (k) => k * (ph + head + gap) + head, tf = (k) => ([x, y]) => [(x - wx0) * z, panelY(k) + (y - wy0) * z];
  const clipLoop = (P, k, col) => { const t = tf(k); for (let i = 0; i < P.length; i++) { const a = t(P[i]), b = t(P[(i + 1) % P.length]); if (Math.max(a[0], b[0]) < 0 || Math.min(a[0], b[0]) > pw || Math.max(a[1], b[1]) < panelY(k) || Math.min(a[1], b[1]) > panelY(k) + ph) continue; const cl = ([x, y]) => [Math.max(0, Math.min(pw - 1, x)), Math.max(panelY(k), Math.min(panelY(k) + ph - 1, y))]; drawLine(sheet, cl(a), cl(b), col); } };
  for (let k = 0; k < 3; k++) for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) { const q = ((wy0 + ((y / z) | 0)) * W + wx0 + ((x / z) | 0)), d = ((panelY(k) + y) * pw + x) * 4; if (k === 2) { sheet.data[d] = sheet.data[d + 1] = sheet.data[d + 2] = p.sm.mask[q] ? 250 : 232; } else { const dim = k === 1 && !p.sm.mask[q] ? 0.35 : 1; sheet.data[d] = S[q * 4] * dim; sheet.data[d + 1] = S[q * 4 + 1] * dim; sheet.data[d + 2] = S[q * 4 + 2] * dim; } }
  drawText(sheet, `${id}: THE PICTURE${o.crop ? ` (CROP ${JSON.stringify(o.crop)}, ZOOM ${z})` : ''}`, 4, 3);
  drawText(sheet, `REGIONS LEVEL ${level} (${recs.length}), NUMBERED; BACKDROP DIMMED`, 4, panelY(1) - head + 3);
  drawText(sheet, 'LINE DRAWING: SILHOUETTE AND OPENINGS HEAVY, REGION EDGES THIN', 4, panelY(2) - head + 3);
  const sil = (p.silLoops ??= maskLoops(p.sm.mask, W, H).filter((l, i) => i === 0 || Math.abs(l.area) >= 12).map((l) => simplifyLoop(l.pts, 1)));
  recs.forEach((r, i) => { clipLoop(r.pts, 1, PAL[i % PAL.length]); clipLoop(r.pts, 2, [60, 62, 70]); });
  for (const l of sil) { clipLoop(l, 2, [0, 0, 0]); clipLoop(l.map(([x, y]) => [x + 1 / z, y + 1 / z]), 2, [0, 0, 0]); clipLoop(l.map(([x, y]) => [x, y + 1 / z]), 2, [0, 0, 0]); clipLoop(l, 1, [255, 255, 255]); }
  recs.forEach((r, i) => { const [cx, cy] = tf(1)(r.centre), tw = r.id.length * 4; if ((r.box[2] - r.box[0]) * z < tw + 2 || (r.box[3] - r.box[1]) * z < 9 || cx < 0 || cx >= pw || cy < panelY(1) || cy >= panelY(1) + ph) return; for (let b = -1; b <= 7; b++) for (let a = -1; a <= tw; a++) { const X = Math.round(cx - tw / 2) + a, Y = Math.round(cy - 3) + b; if (X >= 0 && X < pw && Y >= panelY(1) && Y < panelY(1) + ph) { const d = (Y * pw + X) * 4; sheet.data[d] = sheet.data[d + 1] = sheet.data[d + 2] = 0; } } drawText(sheet, r.id, Math.round(cx - tw / 2), Math.round(cy - 3), PAL[i % PAL.length]); });
  const png = encodePNG(sheet.width, sheet.height, sheet.data), file = exportFile(engine, o.path ?? `${def.name}.ref_${id}_regions_l${level}.png`);
  fs.writeFileSync(file, png);
  // records: picture pixels, and metres when the ref is placed
  const mOf = fr && ref.view ? (q) => toBp(ref.view, fr.u0 + q[0] * fr.s, fr.v0 - q[1] * fr.s).map((v) => Math.round(v * 10000) / 10000) : null;
  const rec = (r, full) => ({ id: r.id, ...(r.parent ? { parent: r.parent } : {}), box_px: srcBox(p.prep, r.box), ...(fr ? { size_m: [r3((r.box[2] - r.box[0]) * fr.s), r3((r.box[3] - r.box[1]) * fr.s)] } : {}), ...(mOf ? { centre_m: mOf(r.centre) } : {}), share: r.share, tone: r.tone, colour: r.colour, guess: r.guess, order: r.order, relief: r.relief, ...(r.inside ? { inside: r.inside } : {}), ...(full ? { pts_px: r.pts.map((q) => p.prep.toSource(q).map(r1)), ...(mOf ? { pts: r.pts.map(mOf) } : {}) } : { points: r.pts.length }) });
  const openings = (p.sm.hole_boxes ?? []).map((b, i) => ({ id: `H${i + 1}`, box_px: srcBox(p.prep, b), ...(fr ? { size_m: [r3((b[2] - b[0]) * fr.s), r3((b[3] - b[1]) * fr.s)] } : {}), kind: 'opening (backdrop seen through the subject)' }));
  const jfile = exportFile(engine, `${def.name}.ref_${id}_regions.json`);
  fs.writeFileSync(jfile, JSON.stringify({ model: def.name, ref: id, picture_px: [W, H], axes: mOf ? `pts in metres of the blueprint ${REF_VIEWS[ref.view].bp} view` : 'not placed in metres yet (give the ref align or build the model)', openings, levels: [1, 2, 3, 4].map((lv) => ({ level: lv, regions: R.recs.filter((r) => r.level === lv).map((r) => rec(r, true)) })) }));
  const inWin = recs.filter((r) => r.box[2] > wx0 && r.box[0] < wx1 && r.box[3] > wy0 && r.box[1] < wy1), limit = o.reply === 'full' ? Infinity : Math.max(1, Math.round(Number(o.limit ?? 24))), lt = letteringOf(p);
  return {
    model: def.name, ref: id, view: ref.view ?? 'camera', level, levels: Object.fromEntries(R.RL.levels.map((l) => [l.level, l.count])), openings,
    regions: inWin.slice(0, limit).map((r) => rec(r, o.reply === 'full')), regions_shown: Math.min(limit, inWin.length), regions_total: recs.length, regions_file: jfile,
    mask: maskStats(p), ...(doubtBoxes(p).length ? { doubt: doubtBoxes(p) } : {}), ...(lt.lines ? { lettering: lt } : {}),
    sheet: file, sheet_px: [sheet.width, sheet.height], zoom: z, image: png, time_ms: p.sm.time_ms + R.time_ms,
    legend: 'three panels: the picture | the same with each region outlined in its colour and numbered (ids nest: 3.2 lies inside 3 of the level above) | a line drawing (silhouette and openings heavy). tone / guess = a material guess from colour; order = how deep it nests (0 = body, 1 = sits on or in a body part); relief = recessed (darker than what surrounds it) | raised | flush: guesses, check them against the picture',
    next: `small features: regions {id:"${id}", level:${Math.min(4, level + 1)}} or zoom with crop:[x,y,w,h] (picture pixels). Build part by part from the records (regions_file has every level with pts${mOf ? ' in metres' : ''}); compare {name:"${def.name}", refs:"all"} then says which regions the model lacks`,
  };
}

/** The model from a view as facet regions: neighbours join while their facets are within crease degrees and the depth runs on. */
export function modelRegions(T, view, cf, Wc, Hc, crease = 22) {
  const V = REF_VIEWS[view], r = V.r, t = V.t, n = [r[1] * t[2] - r[2] * t[1], r[2] * t[0] - r[0] * t[2], r[0] * t[1] - r[1] * t[0]], N = Wc * Hc;
  const tri = new Int32Array(N).fill(-1), Z = new Float32Array(N).fill(-Infinity), nt = T.length / 9, NR = new Float32Array(nt * 3), PL = new Float32Array(nt * 3);
  const pr = (i) => [(T[i] * r[0] + T[i + 1] * r[1] + T[i + 2] * r[2] - cf.u0) / cf.s, (cf.v0 - (T[i] * t[0] + T[i + 1] * t[1] + T[i + 2] * t[2])) / cf.s, T[i] * n[0] + T[i + 1] * n[1] + T[i + 2] * n[2]];
  for (let k = 0; k < nt; k++) {
    const i = k * 9, a = pr(i), b = pr(i + 3), c = pr(i + 6), area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const ux = T[i + 3] - T[i], uy = T[i + 4] - T[i + 1], uz = T[i + 5] - T[i + 2], vx = T[i + 6] - T[i], vy = T[i + 7] - T[i + 1], vz = T[i + 8] - T[i + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const nl = Math.hypot(nx, ny, nz) || 1, sg = nx * n[0] + ny * n[1] + nz * n[2] < 0 ? -1 : 1; NR[k * 3] = (sg * nx) / nl; NR[k * 3 + 1] = (sg * ny) / nl; NR[k * 3 + 2] = (sg * nz) / nl;
    if (Math.abs(area) < 1e-9) continue;
    // the facet's plane in the view: depth = z0 + gx * px + gy * py
    { const gx = ((b[2] - a[2]) * (c[1] - a[1]) - (c[2] - a[2]) * (b[1] - a[1])) / area, gy = ((c[2] - a[2]) * (b[0] - a[0]) - (b[2] - a[2]) * (c[0] - a[0])) / area; PL[k * 3] = gx; PL[k * 3 + 1] = gy; PL[k * 3 + 2] = a[2] - gx * a[0] - gy * a[1]; }
    const xa = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), xb = Math.min(Wc - 1, Math.ceil(Math.max(a[0], b[0], c[0]))), ya = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), yb = Math.min(Hc - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
    for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) { const px = x + 0.5, py = y + 0.5, w0 = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / area, w1 = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / area, w2 = 1 - w0 - w1; if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue; const zz = w0 * a[2] + w1 * b[2] + w2 * c[2], q = y * Wc + x; if (zz > Z[q]) { Z[q] = zz; tri[q] = k; } }
  }
  const cosC = Math.cos((crease * Math.PI) / 180), label = new Int32Array(N).fill(-1), st = new Int32Array(N), regs = [];
  // neighbours join when their facets turn less than the crease angle and the neighbour lies on this facet's own plane (within 0.75 px of depth): a step between two parallel faces is an edge
  const joins = (p, q) => { const a = tri[p], b = tri[q]; if (b < 0) return false; if (a === b) return true; if (NR[a * 3] * NR[b * 3] + NR[a * 3 + 1] * NR[b * 3 + 1] + NR[a * 3 + 2] * NR[b * 3 + 2] < cosC) return false; const x = (q % Wc) + 0.5, y = ((q / Wc) | 0) + 0.5; return Math.abs(Z[q] - (PL[a * 3 + 2] + PL[a * 3] * x + PL[a * 3 + 1] * y)) <= cf.s * 0.75 + Math.abs(cf.s * 1.5 * Math.hypot(PL[b * 3] - PL[a * 3], PL[b * 3 + 1] - PL[a * 3 + 1])); };
  for (let s = 0; s < N; s++) { if (tri[s] < 0 || label[s] >= 0) continue; const id = regs.length, g = { n: 0, x0: Wc, y0: Hc, x1: 0, y1: 0, sx: 0, sy: 0 }; let top = 0; st[top++] = s; label[s] = id;
    while (top) { const q = st[--top], x = q % Wc, y = (q / Wc) | 0; g.n++; g.sx += x; g.sy += y; if (x < g.x0) g.x0 = x; if (x + 1 > g.x1) g.x1 = x + 1; if (y < g.y0) g.y0 = y; if (y + 1 > g.y1) g.y1 = y + 1; for (const nq of [x > 0 ? q - 1 : -1, x < Wc - 1 ? q + 1 : -1, y > 0 ? q - Wc : -1, y < Hc - 1 ? q + Wc : -1]) if (nq >= 0 && label[nq] < 0 && joins(q, nq)) { label[nq] = id; st[top++] = nq; } }
    regs.push(g); }
  return { label, regs };
}

/**
 * Reference regions (a level) against the model's facet regions in one cell frame: each reference region is found
 * (overlap IoU >= 0.5), wrong size, misplaced or missing; edges agree within tol px. g = {Wc, Hc, pad, f, cf}.
 */
export function regionScores(p, level, g, T, view, rangeText) {
  const R = regionsOf(p), Lv = R.RL.levels[level - 1], recs = R.recs.filter((r) => r.level === level), { Wc, Hc, pad, f, cf } = g, N = Wc * Hc, W = p.W, H = p.H;
  const MR = modelRegions(T, view, cf, Wc, Hc), rl = new Int32Array(N).fill(-1), ra = new Int32Array(Lv.count), ov = new Map(), K = MR.regs.length + 1;
  for (let y = 0; y < Hc; y++) { const sy = Math.floor((y + 0.5 - pad) / f); if (sy < 0 || sy >= H) continue; for (let x = 0; x < Wc; x++) { const sx = Math.floor((x + 0.5 - pad) / f); if (sx < 0 || sx >= W) continue; const l = Lv.label[sy * W + sx]; if (l < 0) continue; const q = y * Wc + x; rl[q] = l; ra[l]++; const m = MR.label[q]; if (m >= 0) ov.set(l * K + m, (ov.get(l * K + m) ?? 0) + 1); } }
  const best = new Array(Lv.count).fill(null); for (const [k, v] of ov) { const l = Math.floor(k / K), m = k % K; if (!best[l] || v > best[l].v) best[l] = { m, v }; }
  let subj = 0; for (const a of ra) subj += a;
  const minA = Math.max(30, subj * 0.003), items = [], tally = { found: 0, 'wrong size': 0, misplaced: 0, missing: 0 }; let wFound = 0, wAll = 0;
  for (const r of recs) {
    const i = r.index, a = ra[i]; if (a < minA) continue;
    const bx = [pad + r.box[0] * f, pad + r.box[1] * f, pad + r.box[2] * f, pad + r.box[3] * f], cx = pad + r.centre[0] * f, cy = pad + r.centre[1] * f, bw = bx[2] - bx[0], bh = bx[3] - bx[1];
    const b = best[i], mr = b ? MR.regs[b.m] : null, iou = b ? b.v / (a + mr.n - b.v) : 0; let kind = 'missing', note = null;
    if (iou >= 0.5) kind = 'found';
    else {
      if (mr && mr.n / a <= 4 && mr.n / a >= 0.25 && Math.hypot(mr.sx / mr.n - cx, mr.sy / mr.n - cy) <= 0.3 * Math.sqrt(a)) { kind = 'wrong size'; note = { model_size_m: [r3((mr.x1 - mr.x0) * cf.s), r3((mr.y1 - mr.y0) * cf.s)] }; }
      else { // a model facet of that size and shape somewhere near
        let hit = null, hd = Infinity; for (const m of MR.regs) { const rt = m.n / a, mw = m.x1 - m.x0, mh = m.y1 - m.y0; if (rt < 0.6 || rt > 1.6 || Math.abs(Math.log((mw / mh) / (bw / bh))) > 0.3) continue; const d = Math.hypot(m.sx / m.n - cx, m.sy / m.n - cy); if (d < hd && d <= 2.5 * Math.sqrt(a)) { hd = d; hit = m; } }
        if (hit) { kind = 'misplaced'; note = { off_m: [r3((hit.sx / hit.n - cx) * cf.s), r3(-(hit.sy / hit.n - cy) * cf.s)] }; }
      }
    }
    tally[kind]++; wAll += a; if (kind === 'found') wFound += a;
    if (kind !== 'found') items.push({ region: r.id, kind: kind === 'missing' ? 'missing in model' : kind, box_px: srcBox(p.prep, r.box), at_m: rangeText(view, bx, cf), size_m: [r3(bw * cf.s), r3(bh * cf.s)], tone: r.tone, guess: r.guess, relief: r.relief, ...(note ?? {}), share: r3(a / Math.max(1, subj)), cell: bx.map(Math.round) });
  }
  // model facets with no reference region under them (extra in model): large facets mostly outside every region's best match are not flagged; edges say it
  const edgeOf = (L) => { const E = new Uint8Array(N); for (let y = 0; y < Hc - 1; y++) for (let x = 0; x < Wc - 1; x++) { const q = y * Wc + x, l = L[q]; if (l < 0) continue; if ((L[q + 1] >= 0 && L[q + 1] !== l) || (L[q + Wc] >= 0 && L[q + Wc] !== l)) E[q] = 1; } return E; };
  const ER = edgeOf(rl), EM = edgeOf(MR.label), tol = Math.max(2, Math.round(Wc * 0.012)), DR = distTo(ER, Wc, Hc), DM = distTo(EM, Wc, Hc); let nr = 0, hr = 0, nm = 0, hm = 0;
  for (let q = 0; q < N; q++) { if (ER[q]) { nr++; if (DM[q] <= tol) hr++; } if (EM[q]) { nm++; if (DR[q] <= tol) hm++; } }
  const rec = nr ? hr / nr : 0, prec = nm ? hm / nm : 0;
  items.sort((x, y) => y.share - x.share);
  return { level, regions: recs.length, counted: tally.found + tally['wrong size'] + tally.misplaced + tally.missing, ...tally, score: r3(wAll ? wFound / wAll : 0), items, model_facets: MR.regs.filter((m) => m.n >= minA).length,
    edges: { score: r3(rec + prec ? (2 * rec * prec) / (rec + prec) : 0), reference_edges_the_model_has: r3(rec), model_edges_the_reference_has: r3(prec), tol_px: tol, tol_cm: r1(tol * cf.s * 100) }, EM, ER };
}
/** The fourth cell of a compare row: the reference with the model's facet edges (cyan) and the regions it lacks (red, numbered). */
export function regionCell(refCell, sc) {
  const img = { width: refCell.width, height: refCell.height, data: Uint8ClampedArray.from(refCell.data) }, W = img.width;
  for (let q = 0; q < sc.EM.length; q++) if (sc.EM[q]) { img.data[q * 4] = MODEL_COL[0]; img.data[q * 4 + 1] = MODEL_COL[1]; img.data[q * 4 + 2] = MODEL_COL[2]; }
  for (const it of sc.items.slice(0, 12)) { const [x0, y0, x1, y1] = it.cell, col = it.kind === 'missing in model' ? [255, 60, 60] : it.kind === 'misplaced' ? [255, 200, 0] : [255, 120, 255]; drawLoop(img, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], col); drawText(img, it.region, x0 + 2, y0 + 2, col); }
  void W; void REF_COL;
  return img;
}
