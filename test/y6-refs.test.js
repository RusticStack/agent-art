// Y6: references that carry the subject's detail. The subject is cut from real-picture backdrops (studio gradient,
// a studded mat, a floor shadow, a scene with hints) against a known truth; the outline keeps every corner and
// through-hole; the inside is cut into closed regions at four levels; compare scores regions and edges per view and
// keeps a record per run. Every picture here is made up and drawn in the test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { encodePNG } from '../src/png.js';
import { modelDefs } from '../src/modelstore.js';
import { newImage, drawText, maskOutline, maskLoops, simplifyLoop } from '../src/model/refs.js';
import { segment, regionLevels, regionRecords, lettering, fillPoly } from '../src/model/refseg.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-y6-'));
const EVID = process.env.Y6_EVIDENCE || null;
const keep = (file, name) => { if (EVID) { fs.mkdirSync(EVID, { recursive: true }); fs.copyFileSync(file, path.join(EVID, name)); } };
const save = (dir, name, img) => { const f = path.join(dir, name); fs.writeFileSync(f, encodePNG(img.width, img.height, img.data)); return f; };
// a small deterministic noise source
const rng = (seed) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
/** A smoke picture of a mask against its truth: the picture, red = mask only (extra), blue = truth only (missed). */
const smoke = (name, img, M, T) => { if (!EVID) return; const d = Uint8ClampedArray.from(img.data); for (let q = 0; q < M.length; q++) { if (M[q] && !T[q]) { d[q * 4] = 255; d[q * 4 + 1] = 40; d[q * 4 + 2] = 40; } else if (!M[q] && T[q]) { d[q * 4] = 40; d[q * 4 + 1] = 90; d[q * 4 + 2] = 255; } else if (!M[q]) { d[q * 4] = d[q * 4] * 0.5 + 100; d[q * 4 + 1] *= 0.5; d[q * 4 + 2] = d[q * 4 + 2] * 0.5 + 80; } } fs.mkdirSync(EVID, { recursive: true }); fs.writeFileSync(path.join(EVID, name), encodePNG(img.width, img.height, d)); if (process.env.Y6_RAW) fs.writeFileSync(path.join(EVID, name.replace('.png', '-pic.png')), encodePNG(img.width, img.height, img.data)); };
const iou = (A, B) => { let i = 0, u = 0; for (let q = 0; q < A.length; q++) { if (A[q] && B[q]) i++; if (A[q] || B[q]) u++; } return i / u; };

// A made-up tool seen from the side: a stepped body, a stock with a through-opening, a guard loop, a grip with a
// cut-out, a tube on top, a nose block. Polygons in a 640 x 300 frame; holes listed apart.
const TOOL = {
  parts: [
    { id: 'body', col: [52, 78, 84], pts: [[150, 110], [470, 110], [470, 96], [520, 96], [520, 150], [470, 150], [470, 170], [150, 170]] },
    { id: 'top', col: [96, 132, 138], pts: [[200, 78], [380, 78], [396, 94], [396, 110], [200, 110]] },
    { id: 'tube', col: [150, 170, 172], pts: [[388, 84], [560, 84], [560, 96], [388, 96]] },
    { id: 'nose', col: [36, 52, 56], pts: [[520, 100], [590, 100], [590, 146], [520, 146]] },
    { id: 'stock', col: [40, 60, 66], pts: [[40, 104], [150, 104], [150, 176], [120, 214], [40, 214]] },
    { id: 'pad', col: [28, 38, 42], pts: [[26, 98], [40, 98], [40, 222], [26, 222]] },
    { id: 'guard', col: [44, 66, 72], pts: [[250, 170], [340, 170], [340, 216], [250, 216]] },
    { id: 'grip', col: [34, 50, 54], pts: [[346, 170], [392, 170], [420, 262], [366, 262]] },
    { id: 'fore', col: [46, 70, 76], pts: [[430, 170], [500, 170], [488, 248], [442, 248]] },
    { id: 'plate', col: [178, 120, 60], pts: [[220, 124], [300, 124], [300, 150], [220, 150]] },
    { id: 'window', col: [20, 26, 30], pts: [[320, 122], [440, 122], [440, 156], [320, 156]] },
  ],
  holes: [[[60, 124], [132, 124], [132, 172], [108, 198], [60, 198]], [[262, 182], [328, 182], [328, 206], [262, 206]], [[448, 186], [482, 186], [476, 232], [454, 232]]],
};
/** The tool drawn over a backdrop function bgAt(x, y) -> [r,g,b]; -> {img, truth}. shadow: a soft dark patch under it. */
function drawTool(W, H, bgAt, o = {}) {
  const img = newImage(W, H), truth = new Uint8Array(W * H), tmpM = new Uint8Array(W * H), k = W / 640, sc = (P) => P.map(([x, y]) => [x * k + (o.dx ?? 0), y * k + (o.dy ?? 0)]), rnd = rng(o.seed ?? 7);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const c = bgAt(x, y), q = (y * W + x) * 4; img.data[q] = c[0]; img.data[q + 1] = c[1]; img.data[q + 2] = c[2]; }
  if (o.shadow) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const dx = (x - 330 * k) / (300 * k), dy = (y - 250 * k) / (60 * k), s = Math.exp(-(dx * dx + dy * dy) * 1.6) * 0.5, q = (y * W + x) * 4; for (let c = 0; c < 3; c++) img.data[q + c] *= 1 - s; }
  const under = Uint8ClampedArray.from(img.data);
  for (const p of TOOL.parts) { tmpM.fill(0); fillPoly(tmpM, W, H, sc(p.pts)); for (let q = 0; q < W * H; q++) if (tmpM[q]) { truth[q] = 1; const n = o.noise ? (rnd() - 0.5) * o.noise : 0; img.data[q * 4] = p.col[0] + n; img.data[q * 4 + 1] = p.col[1] + n; img.data[q * 4 + 2] = p.col[2] + n; } }
  for (const h of TOOL.holes) { tmpM.fill(0); fillPoly(tmpM, W, H, sc(h)); for (let q = 0; q < W * H; q++) if (tmpM[q]) { truth[q] = 0; for (let c = 0; c < 3; c++) img.data[q * 4 + c] = under[q * 4 + c] * (o.holeShade ?? 1); } }
  if (o.noise) for (let q = 0; q < W * H; q++) if (!truth[q]) { const n = (rnd() - 0.5) * o.noise; for (let c = 0; c < 3; c++) img.data[q * 4 + c] += n; }
  return { img, truth };
}
const gradient = (W, H) => (x, y) => { const g = 232 - 70 * (y / H) - 40 * Math.hypot(x / W - 0.5, y / H - 0.5); return [g, g + 2, g + 8]; };
// a studded mat: a regular lattice of soft bumps (lit above, dark below) on a dark blue-grey sheet with a vignette
const mat = (W, H) => (x, y) => { const v = 1 - 0.35 * ((x / W - 0.5) ** 2 + (y / H - 0.5) ** 2) * 2, px = 46, py = 40, row = Math.floor(y / py), u = ((x + (row % 2) * px / 2) % px) - px / 2, w = (y % py) - py / 2, d = Math.hypot(u, w), b = d < 7 ? (w < 0 ? 30 : -26) * (1 - d / 7) : 0; return [(72 + b) * v, (84 + b) * v, (98 + b) * v]; };

test('subject mask: studio gradient, studded mat and floor shadow against the known mask (IoU >= 0.97), every through-hole found', () => {
  const W = 640, H = 300, cases = { gradient: drawTool(W, H, gradient(W, H), { noise: 4 }), pattern: drawTool(W, H, mat(W, H), { noise: 5, holeShade: 0.8 }), shadow: drawTool(W, H, gradient(W, H), { noise: 4, shadow: true }) }, got = {};
  for (const [name, c] of Object.entries(cases)) {
    const t0 = Date.now(), sm = segment(c.img, {}), v = iou(sm.mask, c.truth); got[name] = { iou: Math.round(v * 1000) / 1000, holes: sm.holes, kind: sm.backdrop.kind, ms: Date.now() - t0 }; smoke(`mask-${name}.png`, c.img, sm.mask, c.truth);
    assert.ok(v >= 0.97, `${name}: IoU ${v.toFixed(3)} (${JSON.stringify(sm.backdrop)})`);
    // four through-holes: stock, guard, grip cut-out and the pocket under the tube. On the mat the pocket shows shaded mat of the body's own tone (no visible edge), so three are required there
    assert.ok(name === 'pattern' ? sm.holes >= 3 : sm.holes === 4, `${name}: through-holes, got ${sm.holes}`);
    assert.equal(sm.touches.length, 0);
  }
  assert.equal(got.pattern.kind, 'pattern', 'the mat is modelled as a repeating pattern');
  // the shadow is not subject: the mask's lowest row is the grip's, not the shadow's
  assert.ok(segment(cases.shadow.img, {}).box[3] <= 264, 'the floor shadow is left out');
  if (EVID) console.log('mask cases', JSON.stringify(got));
});

test('outline: pixel accuracy (mean under 2 px against the drawn truth), no corner cut, holes as their own loops', () => {
  const W = 640, H = 300, c = drawTool(W, H, mat(W, H), { noise: 5, holeShade: 0.8 }), sm = segment(c.img, {}), ol = maskOutline(sm.mask, W, H);
  assert.ok(ol.eps <= 1, `never simplified past 1 px without a point cap (eps ${ol.eps})`);
  assert.ok(ol.holes.length >= 3);
  // every drawn corner of the silhouette has an outline point within 2.5 px; the mean distance of outline points to the true edge is under 2 px
  const tl = maskLoops(c.truth, W, H), trueOuter = simplifyLoop(tl[0].pts, 2);
  const segD = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); };
  const toLoop = (p, P) => Math.min(...P.map((a, i) => segD(p, a, P[(i + 1) % P.length]))), mean = ol.outer.reduce((s, p) => s + toLoop(p, tl[0].pts), 0) / ol.outer.length;
  assert.ok(mean < 2, `mean outline error ${mean.toFixed(2)} px`);
  // every true corner of the silhouette lies within 3 px of the outline (no chord skips a step)
  const miss = trueOuter.filter((p) => toLoop(p, ol.outer) > 3);
  assert.ok(trueOuter.length >= 24 && miss.length === 0, `corners cut: ${JSON.stringify(miss)}`);
  if (EVID) console.log('outline', JSON.stringify({ points: ol.outer.length, eps: ol.eps, mean_px: Math.round(mean * 100) / 100, corners: trueOuter.length }));
  // a point cap is still honoured when asked for (and says the error it cost)
  const capped = maskOutline(sm.mask, W, H, { points: 24 }); assert.ok(capped.outer.length <= 24 && capped.eps > 1);
});

test('mask hints: keep / drop polygons, seeds, a lasso in a scene, a hand-made mask; doubt boxes say where the edge is unsure', () => {
  const W = 640, H = 300;
  // a scene: floor and wall of two tones, crates behind, a light strip. The subject is found inside a rough lasso
  const scene = (x, y) => (y > 228 ? [96, 92, 86] : (x > 500 && y > 150) || (x < 110 && y > 120 && y < 228 && x > 8) ? [120, 96, 60] : y < 30 ? [210, 214, 220] : [150, 156, 166]);
  const c = drawTool(W, H, scene, { noise: 3 });
  const plain = segment(c.img, {}), lasso = segment(c.img, { mask: { within: [[4, 60], [614, 60], [614, 284], [4, 284]], bg_seed: [[560, 200], [60, 140], [300, 240]] } });
  smoke('mask-scene-lasso.png', c.img, lasso.mask, c.truth); smoke('mask-scene-auto.png', c.img, plain.mask, c.truth);
  assert.ok(iou(lasso.mask, c.truth) >= 0.9, `lasso + seeds: ${iou(lasso.mask, c.truth).toFixed(3)} (auto alone ${iou(plain.mask, c.truth).toFixed(3)})`);
  // a part the colour of the backdrop is lost by the automatic cut and comes back with keep; drop removes a patch
  const g = drawTool(W, H, gradient(W, H), { noise: 3 }), q0 = (y, x) => (y * W + x) * 4;
  for (let y = 60; y < 78; y++) for (let x = 230; x < 330; x++) { const b = gradient(W, H)(x, y); g.img.data.set([b[0], b[1], b[2]], q0(y, x)); g.truth[y * W + x] = 1; } // a pale block on top, backdrop-coloured
  const auto = segment(g.img, {}); assert.ok(!auto.mask[68 * W + 280], 'the pale block is not found by colour alone');
  const kept = segment(g.img, { mask: { keep: [[230, 60], [330, 60], [330, 78], [230, 78]] } }); assert.ok(kept.mask[68 * W + 280] && iou(kept.mask, g.truth) >= 0.97);
  const dropped = segment(g.img, { mask: { drop: [[520, 90], [600, 90], [600, 160], [520, 160]] } }); assert.ok(!dropped.mask[120 * W + 560], 'drop cuts the nose block off');
  // a seed keeps a piece that stands apart; a hand-made mask is taken as it is
  const hand = newImage(W, H, [0, 0, 0]); for (let y = 100; y < 200; y++) for (let x = 100; x < 300; x++) hand.data.set([255, 255, 255], q0(y, x));
  const hm = segment(g.img, { mask: { image: hand } }); assert.deepEqual(hm.box, [100, 100, 300, 200]); assert.equal(hm.backdrop.kind, 'hand-made mask');
  assert.throws(() => segment(g.img, { mask: { keeep: [] } }), /unknown field keeep/);
  // a part whose colour is the backdrop's own: the reply says where the edge is unsure
  const low = drawTool(W, H, () => [60, 80, 86], { noise: 3 }), ls = segment(low.img, {});
  assert.ok(ls.doubt.length >= 1 && Array.isArray(ls.doubt[0].box) && /mask:\{/.test(ls.doubt[0].why), JSON.stringify(ls.doubt));
});

test('regions: the inside as closed, nested regions at four levels with tone, material and depth guesses, stable ids', () => {
  const W = 640, H = 300, c = drawTool(W, H, gradient(W, H), { noise: 4 }), sm = segment(c.img, {});
  const RL = regionLevels(c.img, sm.mask), recs = regionRecords(c.img, RL, { loops: maskLoops, simplify: simplifyLoop });
  assert.equal(RL.levels.length, 4);
  for (let i = 1; i < 4; i++) assert.ok(RL.levels[i].count >= RL.levels[i - 1].count, 'finer levels have at least as many regions');
  const l2 = recs.filter((r) => r.level === 2);
  // each drawn part is one region of level 2 (its centre lies in a region whose box matches the part's within 3 px)
  const boxOf = (P) => [Math.min(...P.map((p) => p[0])), Math.min(...P.map((p) => p[1])), Math.max(...P.map((p) => p[0])), Math.max(...P.map((p) => p[1]))];
  const lost = [];
  for (const p of TOOL.parts.filter((x) => !['body', 'stock', 'guard', 'fore'].includes(x.id))) { const b = boxOf(p.pts), hit = l2.find((r) => r.box.every((v, k) => Math.abs(v - b[k]) <= 3)); if (!hit) lost.push(p.id); }
  if (EVID) console.log('regions', JSON.stringify({ fine: RL.fine, counts: RL.levels.map((l) => l.count), l2: l2.map((r) => [r.id, ...r.box, r.tone]) }));
  assert.deepEqual(lost, [], `parts with no region of their own at level 2: ${lost}`);
  const plate = l2.find((r) => Math.abs(r.box[0] - 220) <= 3 && Math.abs(r.box[1] - 124) <= 3), win = l2.find((r) => Math.abs(r.box[0] - 320) <= 3 && Math.abs(r.box[1] - 122) <= 3);
  assert.match(plate.tone, /orange/); assert.match(plate.guess, /accent/); assert.equal(plate.order, 1); assert.equal(plate.relief, 'raised');
  assert.equal(win.relief, 'recessed'); assert.match(win.guess, /dark/); assert.ok(win.inside);
  assert.ok(plate.pts.length >= 4 && plate.pts.length <= 8, 'a rectangle stays a few points');
  // ids nest and are the same on a second run
  const l3 = recs.filter((r) => r.level === 3); assert.ok(l3.every((r) => r.id.startsWith(r.parent + '.')));
  const again = regionRecords(c.img, regionLevels(c.img, sm.mask), { loops: maskLoops, simplify: simplifyLoop });
  assert.deepEqual(again.map((r) => r.id + r.box), recs.map((r) => r.id + r.box));
});

test('lettering: a picture stored mirrored is told by its letters', () => {
  const img = newImage(420, 90, [60, 70, 76]);
  drawText(img, 'KEEL FORGE BRD 52', 20, 20, [200, 210, 214], 3); drawText(img, 'PRESS LEFT BELL', 20, 52, [20, 24, 26], 3);
  const n = lettering(img); assert.equal(n.reads, 'normal', JSON.stringify(n));
  const mir = newImage(420, 90); for (let y = 0; y < 90; y++) for (let x = 0; x < 420; x++) for (let k = 0; k < 3; k++) mir.data[(y * 420 + x) * 4 + k] = img.data[(y * 420 + 419 - x) * 4 + k];
  const m = lettering(mir); assert.equal(m.reads, 'mirrored', JSON.stringify(m));
  assert.equal(lettering(newImage(200, 80, [90, 90, 90])).reads, 'none');
});

// ---- through the tool ----
function setup() {
  const dir = tmp(), e = new Engine({ home: dir }), W = 640, H = 300, c = drawTool(W, H, mat(W, H), { noise: 5, holeShade: 0.8 });
  drawText(c.img, 'KEEL FORGE', 206 , 84, [30, 40, 44], 2);
  const f = save(dir, 'tool-side.png', c.img);
  e.run('model_refs', { name: 'tool', refs: { side: { image: f, view: 'side', align: { length: 0.564 } } } }); // 564 px = 0.564 m: 1 px = 1 mm
  return { dir, e, f, c };
}
test('refs outline / regions through the tool: compact reply, files on disk, the three-panel sheet, crop zoom', () => {
  const { e } = setup();
  const o = e.run('model_refs', { name: 'tool', outline: { id: 'side' } });
  assert.ok(o.mask.holes >= 3); assert.equal(o.mask.backdrop.kind, 'pattern'); assert.ok(o.simplify_px <= 1);
  assert.ok(Math.abs(o.size_m[0] - 0.564) < 0.004, JSON.stringify(o.size_m));
  assert.ok(o.points >= 30, `the outline keeps its corners (${o.points} points)`); assert.ok(o.mask.time_ms >= 0);
  assert.ok(fs.existsSync(o.check)); keep(o.check, 'outline-mat-check.png');
  const r = e.run('model_refs', { name: 'tool', regions: { id: 'side', level: 2 } });
  assert.equal(r.level, 2); assert.ok(r.levels[1] <= r.levels[2] && r.levels[2] <= r.levels[4]);
  assert.ok(r.openings.length >= 3); assert.ok(r.openings[0].size_m[0] > 0.02);
  assert.ok(r.regions.length >= 8 && r.regions[0].tone && r.regions[0].guess && r.regions[0].size_m && r.regions[0].centre_m, JSON.stringify(r.regions[0]));
  assert.equal(r.regions[0].pts, undefined, 'compact by default'); assert.ok(r.regions[0].points >= 4);
  const all = JSON.parse(fs.readFileSync(r.regions_file, 'utf8')); assert.equal(all.levels.length, 4); assert.ok(all.levels[1].regions[0].pts.length >= 4);
  assert.equal(r.sheet_px[0], 640 * r.zoom); assert.ok(fs.existsSync(r.sheet)); keep(r.sheet, 'regions-sheet.png');
  const z = e.run('model_refs', { name: 'tool', regions: { id: 'side', level: 3, crop: [200, 70, 260, 110], reply: 'full' } });
  assert.ok(z.zoom >= 4 && z.regions[0].pts && z.regions[0].pts_px); keep(z.sheet, 'regions-sheet-crop.png');
  assert.equal(r.lettering.reads, 'normal');
  // the same picture stored mirrored: the outline reply says so
  e.run('model_refs', { name: 'tool', refs: { side: { flip: 'u' } } });
  assert.match(e.run('model_refs', { name: 'tool', outline: { id: 'side' } }).mirrored, /mirror image/);
});

test('compare: regions and edges scored per view, the regions the model lacks named in picture pixels and metres, a record per run', () => {
  const { e } = setup();
  // a model with the masses but none of the parts on its side: a body, a stock, a grip (1 px = 1 mm; z right, y up)
  const mm = (x0, y0, x1, y1, name, extra = {}) => ({ type: 'box', name, w: 0.04, h: (y1 - y0) / 1000, d: (x1 - x0) / 1000, at: [0, (300 - y1) / 1000, ((x0 + x1) / 2 - 320) / 1000], ...extra });
  const base = [mm(150, 110, 520, 170, 'body'), mm(26, 98, 150, 222, 'stock', { w: 0.034 }), mm(340, 170, 420, 262, 'grip', { w: 0.03 }), mm(520, 100, 590, 146, 'nose', { w: 0.036 }), mm(200, 78, 396, 110, 'top', { w: 0.046 })];
  e.run('model_update', { name: 'tool', style: 'smooth', unwrap: false, parts: base });
  const c1 = e.run('model_compare', { name: 'tool', refs: 'all', size: 512 });
  const v = c1.views[0];
  assert.ok(v.regions && v.regions.counted >= 6 && v.regions.missing >= 2, JSON.stringify(v.regions));
  assert.ok(v.edges.score >= 0 && v.edges.tol_px >= 2 && v.edges.tol_cm > 0);
  assert.equal(c1.sheet_px[0], 8 * 2 + 512 * 4 + 6 * 3, 'four columns');
  assert.ok(c1.worst.length >= 2); const w = c1.worst[0];
  assert.equal(w.view, 'side'); assert.ok(['missing in model', 'misplaced', 'wrong size'].includes(w.kind)); assert.equal(w.box_px.length, 4); assert.match(w.at_m, /z -?[\d.]+\.\.-?[\d.]+ m, y /); assert.ok(w.size_m[0] > 0);
  assert.equal(c1.since_last_run, undefined, 'first run: nothing to compare with');
  keep(c1.sheet, 'compare-regions-before.png');
  // the plate and the window added as raised / sunk blocks: more regions found, and the reply says the view got better
  e.run('model_update', { name: 'tool', parts: [...base, mm(220, 124, 300, 150, 'plate', { w: 0.05 }), mm(320, 122, 440, 156, 'window', { w: 0.046 }), mm(396, 84, 560, 96, 'tube', { w: 0.03 })] });
  const c2 = e.run('model_compare', { name: 'tool', refs: 'all', size: 512 });
  assert.ok(c2.views[0].regions.found > v.regions.found, `${c2.views[0].regions.found} > ${v.regions.found}`);
  assert.ok(c2.since_last_run && c2.since_last_run[0].ref === 'side' && /better/.test(c2.since_last_run[0].regions), JSON.stringify(c2.since_last_run));
  assert.equal(modelDefs(e).get('tool').refs_history.length, 2);
  keep(c2.sheet, 'compare-regions-after.png');
  // inner:false is the three-column sheet of before
  assert.equal(e.run('model_compare', { name: 'tool', refs: 'all', size: 300, inner: false, history: false }).sheet_px[0], 8 * 2 + 300 * 3 + 6 * 2);
  // a side picture facing the other way: the hint fires from the profile even when the overlap hardly changes
  e.run('model_refs', { name: 'tool', refs: { side: { flip: 'u' } } });
  assert.match(e.run('model_compare', { name: 'tool', refs: ['side'], size: 300, history: false }).views[0].fix, /mirrored|face the other way/);
});
