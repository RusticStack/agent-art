// X11: vector lettering, composite badges, glyph stamps, barcodes (item 1); set fixtures and markings (item 2);
// material merge (item 3); glare guard (item 4); sheet underlay (item 5). Neutral made-up content only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { markLoops, marksToShapes, stepLoops } from '../src/model/marks.js';
import { decalRaster } from '../src/model/bpdecal.js';
import { vfontLoops, vfontWidth } from '../src/model/vfont.js';
import { encodePNG } from '../src/png.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-x11-'));
const EV = process.env.X11_EVIDENCE;
const hexOf = (D, W, x, y) => { const o = (y * W + x) * 4; return [D[o], D[o + 1], D[o + 2], D[o + 3]]; };
/** Rasterise marks in a w x h metre box at px pixels per metre. */
function raster(marks, w, h, ppm = 1000, defs = {}) {
  const W = Math.round(w * ppm), H = Math.round(h * ppm), { shapes } = marksToShapes(marks, [0, 0, w, h], defs);
  const D = decalRaster(W, H, shapes, []);
  return { D, W, H, at: (u, v) => hexOf(D, W, Math.min(W - 1, Math.floor(u * ppm)), Math.min(H - 1, Math.floor((h - v) * ppm))) };
}

// ---- item 1: lettering, badges, stamps, barcodes --------------------------------------------------------------------
test('item 1: "sans" letters are smooth outlines with counters; weight thickens, slant leans, tracking spaces, stencil cuts bridges', () => {
  // an O at cap height 0.2 m: the ring is covered, its middle is open (a counter, not a filled block)
  const O = raster([{ text: 'O', at: [0.15, 0.15], h: 0.2, font: 'sans', color: '#ffffff' }], 0.3, 0.3);
  assert.equal(O.at(0.15, 0.15)[3], 0, 'counter open');
  assert.equal(O.at(0.15, 0.245)[3], 255, 'top of the ring covered');
  // smooth: anti-aliased edge pixels exist on the rounded corners (not cell steps)
  let soft = 0;
  for (let i = 3; i < O.D.length; i += 4) if (O.D[i] > 0 && O.D[i] < 255) soft++;
  assert.ok(soft > 40, `${soft} soft edge pixels`);
  // stencil: the same O has a gap at its top middle
  const S = raster([{ text: 'O', at: [0.15, 0.15], h: 0.2, font: 'sans_stencil', color: '#ffffff' }], 0.3, 0.3);
  assert.equal(S.at(0.15, 0.245)[3], 0, 'stencil bridge at the top');
  assert.equal(S.at(0.075, 0.15)[3], 255, 'left side still covered');
  // weight: more covered pixels; tracking: a wider string; slant: the top of an I moves right
  const cov = (r) => { let n = 0; for (let i = 3; i < r.D.length; i += 4) n += r.D[i]; return n; };
  const light = raster([{ text: 'H', at: [0.15, 0.15], h: 0.2, font: 'sans', weight: 0 }], 0.3, 0.3), heavy = raster([{ text: 'H', at: [0.15, 0.15], h: 0.2, font: 'sans', weight: 1 }], 0.3, 0.3);
  assert.ok(cov(heavy) > cov(light) * 1.5, `weight ${cov(light)} -> ${cov(heavy)}`);
  assert.ok(vfontWidth('ABC', { tracking: 0.2 }) > vfontWidth('ABC') + 0.39, 'tracking adds 0.2 cap per gap');
  const I = vfontLoops('I', { slant: 15 }).flat(), top = I.filter((p) => p[1] > 0.45), bot = I.filter((p) => p[1] < -0.45);
  assert.ok(Math.min(...top.map((p) => p[0])) > Math.min(...bot.map((p) => p[0])) + 0.2, 'slant leans right');
  // stepped: every corner on the cell grid
  const L = markLoops({ text: 'R8', at: [0, 0], h: 0.2, font: 'sans' }), R = stepLoops(L.loops, 0.01, true);
  assert.ok(R.length > 10);
  for (const r of R) for (const [u, v] of r) assert.ok(Math.abs(u / 0.01 - Math.round(u / 0.01)) < 1e-6 && Math.abs(v / 0.01 - Math.round(v / 0.01)) < 1e-6);
  // every listed character has a glyph; an unknown one says what to use
  assert.ok(vfontLoops('AZ09.,:-+/!?#%()=_*<>"\'').length > 30);
  assert.throws(() => vfontLoops('A&B'), /no glyph for "&".*stamp/);
  // decal text in any decal ({s, box, font:"sans"}) is drawn fitted to its box
  const D = decalRaster(200, 60, [], [{ s: 'AB 12', box: [0, 0, 1, 1], font: 'sans', color: '#ff0000' }]);
  let red = 0;
  for (let i = 0; i < D.length; i += 4) if (D[i + 3] === 255 && D[i] === 255) red++;
  assert.ok(red > 1500, `${red} red pixels`);
  if (EV) fs.writeFileSync(path.join(EV, 'font-sheet.png'), encodePNG(200, 60, Buffer.from(D.buffer)));
});

test('item 1: a badge is one mark: framed shape, fill, hazard border, stripes inside, fitted lines of text; arrow text sits on its body', () => {
  const b = { badge: 'triangle', point: 'down', at: [0.2, 0.2], size: [0.36, 0.3], fill: '#d8a020', border: { w: 0.03, hazard: true, color: '#e8b520', color2: '#101010', stripe: 0.012 }, text: ['WARN', 'ZONE 2'], text_color: '#202020' };
  const r = raster([b], 0.4, 0.4);
  // the hazard border has both stripe colours along its top edge
  const seen = new Set();
  for (let u = 0.05; u < 0.35; u += 0.003) seen.add(r.at(u, 0.335).slice(0, 3).join(','));
  assert.ok(seen.has('232,181,32') && seen.has('16,16,16'), [...seen].join(' '));
  // text inside the fill: the dark text colour appears in the inner area, the fill colour too
  let txt = 0, fill = 0;
  for (let u = 0.1; u < 0.3; u += 0.002) for (let v = 0.2; v < 0.3; v += 0.002) { const c = r.at(u, v).slice(0, 3).join(','); if (c === '32,32,32') txt++; if (c === '216,160,32') fill++; }
  assert.ok(txt > 30 && fill > 30, `text ${txt} fill ${fill}`);
  // the composite lists as plain marks: fill, border, text lines (two)
  const { shapes } = marksToShapes([b], [0, 0, 0.4, 0.4]);
  assert.equal(shapes.length, 4);
  assert.equal(shapes[1].pattern, 'hazard');
  // stripes are clipped inside the badge (nothing outside its outline)
  const s = raster([{ badge: 'chamfer', at: [0.2, 0.1], size: [0.3, 0.12], fill: null, stripes: { w: 0.01, color: '#ffffff' } }], 0.4, 0.2);
  assert.equal(s.at(0.052, 0.042)[3], 0, 'chamfered corner left empty');
  let on = 0;
  for (let u = 0.1; u < 0.3; u += 0.002) if (s.at(u, 0.1)[3] === 255) on++;
  assert.ok(on > 20 && on < 90, `${on} striped samples across the middle`);
  // an arrow pointing right: its text stays out of the head
  const a = raster([{ badge: 'arrow', at: [0.2, 0.05], size: [0.36, 0.08], fill: '#e0b020', text: 'GO', text_color: '#000000' }], 0.4, 0.1);
  let headInk = 0;
  for (let u = 0.33; u < 0.38; u += 0.002) for (let v = 0.02; v < 0.08; v += 0.002) if (a.at(u, v).join(',') === '0,0,0,255') headInk++;
  assert.equal(headInk, 0, 'no text in the arrow head');
  assert.throws(() => marksToShapes([{ badge: 'hexagon', at: [0, 0], size: [1, 1] }], [0, 0, 1, 1]), /badge must be "rect", "chamfer", "triangle", "arrow" or "pill"/);
});

test('item 1: a glyph stamp from an authored outline with a hole repeats count times with a gap; a barcode is seeded', () => {
  const star = { pts: [[0, 0], [5, 3], [10, 0], [8, 6], [10, 10], [5, 8], [0, 10], [2, 6]], holes: [[[4, 4], [6, 4], [6, 6], [4, 6]]] };
  const { shapes } = marksToShapes([{ stamp: star, at: [0.5, 0.1], size: 0.1, count: 5, gap: 0.02 }], [0, 0, 1, 0.2]);
  assert.equal(shapes.length, 5);
  assert.ok(shapes.every((s) => s.holes && s.holes.length === 1));
  const xs = shapes.map((s) => Math.min(...s.pts.map((p) => p[0])));
  for (let i = 1; i < 5; i++) assert.ok(Math.abs(xs[i] - xs[i - 1] - 0.12) < 1e-9, 'pitch = width 0.1 + gap 0.02');
  const r = raster([{ stamp: star, at: [0.5, 0.1], size: 0.1, count: 5, gap: 0.02, color: '#ffffff' }], 1, 0.2);
  assert.equal(r.at(0.5, 0.1)[3], 0, 'the hole in the middle stamp');
  assert.equal(r.at(0.5, 0.086)[3], 255, 'its body under the hole');
  // stepped stamps keep the hole
  const st = marksToShapes([{ stamp: star, at: [0.5, 0.1], size: 0.1, style: 'stepped', cell: 0.005 }], [0, 0, 1, 0.2]).shapes;
  assert.ok(st[0].multi.length > 5);
  // barcode: same seed same bars, other seed other bars, guard bars at both ends
  const bars = (seed) => marksToShapes([{ barcode: seed, box: [0, 0, 0.3, 0.05] }], [0, 0, 0.3, 0.05]).shapes[0].multi.map((L) => L[0][0].toFixed(5)).join(',');
  assert.equal(bars(7), bars(7));
  assert.notEqual(bars(7), bars(8));
  assert.throws(() => marksToShapes([{ barcode: 1 }], [0, 0, 1, 1]), /needs box/);
});

test('item 1: the new marks work on a blueprint part, a faceted form face and cloth, smooth and stepped', () => {
  const e = new Engine({ home: tmp() });
  const MK = [{ text: 'A1', at: [0, 0.03], h: 0.04, font: 'sans' }, { badge: 'arrow', at: [0, -0.03], size: [0.16, 0.04], text: 'UP' }, { stamp: { pts: [[0, 0], [1, 0], [0.5, 1]] }, at: [0.1, 0], size: 0.02, count: 3 }, { barcode: 3, box: [-0.1, -0.08, 0, -0.06] }];
  // blueprint decal path: marks and text in "sans"
  const sq = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
  for (const style of [undefined, 'stepped']) {
    e.run('model_blueprint', { name: `bp${style ?? ''}`, sheet: false, blueprint: { units: 'm', views: { side: { paths: [
      { id: 'plate', pts: sq(-0.2, -0.1, 0.2, 0.1), x: [0.01, 0.02] },
      { id: 'tx', op: 'decal', pts: sq(-0.18, -0.09, 0.18, 0.09), fill: false, text: 'AB', font: 'sans', host: 'plate', marks: MK.map((m) => ({ ...m, at: m.at ? [m.at[0], m.at[1]] : m.at })), ...(style ? { style, cell: 0.004 } : {}) },
    ] } } } });
  }
  // faceted form face by id and by "<id>.<n>"
  const PLATE = { p0: [0, 0, 0], p1: [1, 0, 0], p2: [1, 0, 0.5], p3: [0, 0, 0.5], q0: [0, -0.1, 0], q1: [1, -0.1, 0], q2: [1, -0.1, 0.5], q3: [0, -0.1, 0.5] };
  const F = [{ pts: ['p0', 'p1', 'p2', 'p3'], id: 'deck' }, ['q3', 'q2', 'q1', 'q0'], ['p0', 'q0', 'q1', 'p1'], ['p1', 'q1', 'q2', 'p2'], ['p2', 'q2', 'q3', 'p3'], ['p3', 'q3', 'q0', 'p0']];
  for (const style of [undefined, 'stepped']) {
    const r = e.run('model_form', { name: `fm${style ?? ''}`, form: { points: PLATE, masses: [{ id: 'pl', faces: F, facet: { size: 0.2, seed: 2, bump: 0.005 }, decals: [{ face: 'deck', size: [0.4, 0.2], text: 'K7', font: 'sans_stencil', marks: MK, ...(style ? { style, cell: 0.004 } : {}) }, { face: 'deck.1', size: [0.1, 0.1], marks: [MK[1]] }] }] } });
    assert.ok(r.masses[0].closed, JSON.stringify(r).slice(0, 200));
  }
  // cloth marks
  const c = e.run('model_create', { name: 'cl', style: 'smooth', unwrap: false, parts: [{ type: 'cloth', size: [0.5, 0.3], facet: 0.05, marks: MK, mark_style: 'stepped', mark_cell: 0.005 }] });
  assert.ok(c.materials.length >= 1, JSON.stringify(c).slice(0, 300));
});

// ---- the three.js preview (skips only when no browser is installed) ------------------------------------------------
import { after } from 'node:test';
import { decodePNG } from '../src/png.js';
import { RenderService, PreviewError, setPreviewService, closePreview } from '../src/preview3/service.js';
const REQUIRE = /^(1|true|yes)$/i.test(process.env.AGENT_ART_PREVIEW_REQUIRE || '');
let skipB = null;
{
  const s = new RenderService({ idleMs: 60_000 });
  try { await s.start(); } catch (e) { if (e instanceof PreviewError && e.unavailable && !REQUIRE) skipB = `no browser for the three.js preview: ${e.message}`; else throw e; }
  await s.close();
}
after(() => closePreview());
const withService = async (fn) => { const s = new RenderService(); const old = setPreviewService(s); try { return await fn(); } finally { setPreviewService(old); await s.close(); } };
const lum = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];

test('item 1 smoke: a grey slab with sans text, a stencil word, a badge row, stamps and a barcode (three.js)', { skip: skipB || false, timeout: 240_000 }, async () => {
  await withService(async () => {
    const e = new Engine({ home: tmp() });
    const marks = [
      { text: 'UNIT 7 BRAVO', at: [-0.1, 0.13], h: 0.06, font: 'sans', color: '#f0eee6' },
      { stamp: { pts: [[0, 10], [5, 6], [10, 10], [8, 4], [5, 0], [2, 4]] }, at: [-0.2, 0.04], size: 0.04, count: 5, gap: 0.012, color: '#f0eee6' },
      { barcode: 11, box: [-0.02, 0.02, 0.14, 0.06], color: '#f0eee6' },
      { badge: 'triangle', point: 'down', at: [0.33, 0.08], size: [0.2, 0.17], fill: '#d8a020', border: { w: 0.02, hazard: true, stripe: 0.01 }, text: ['KEEP', 'CLEAR'] },
      { badge: 'arrow', dir: 'left', at: [-0.25, -0.1], size: [0.24, 0.06], fill: '#e0b020', text: 'EXIT' },
      { text: 'SAFE STEP', at: [0.12, -0.1], h: 0.05, font: 'sans_stencil', color: '#f0eee6' },
    ];
    e.run('model_form', { name: 'sl', form: { mirror: false, masses: [{ id: 'b', box: { at: [0, 0.2, 0], size: [1, 0.4, 0.1] }, material: { color: '#8c9096' }, decals: [{ face: 'b.box0_front', size: [0.96, 0.36], marks }] }] } });
    const p = await e.run('model_preview', { name: 'sl', renderer: 'three', look: 'showroom', set: false, views: [{ pos: [0, 0.2, 1.4], look: [0, 0.2, 0], fov: 42 }], size: [720, 360] });
    if (EV) { fs.mkdirSync(EV, { recursive: true }); fs.writeFileSync(path.join(EV, 'item1-lettering.png'), Buffer.from(p.image)); }
    const img = decodePNG(Buffer.from(p.image));
    let bright = 0;
    for (let i = 0; i < img.data.length; i += 4) if (lum(img.data, i) > 170) bright++;
    assert.ok(bright > 2000, `${bright} bright lettering pixels`);
  });
});

// ---- item 2: set fixtures and markings -----------------------------------------------------------------------------
import { resolveSet } from '../src/preview3/stagepresets.js';
import { expandText } from '../src/preview3/stage.js';

test('item 2: wall fixtures resolve with kind defaults and say the fix; markings take cut, dash, stepped cells, poly and marks; cloth ground', () => {
  const p = resolveSet({ kind: 'hangar_floor', insets: 0.6, bolts: 3, walls: { sides: ['back', 'left'], panel: 1.5, fixtures: [{ kind: 'console', wall: 'back', at: [-1, 0] }, { kind: 'light_strip', wall: 'left', at: 0.5 }, { kind: 'pillar', wall: 'back', at: [2, 0] }] } });
  assert.equal(p.walls.fixtures.length, 3);
  assert.deepEqual(p.walls.fixtures[0].size, [1.4, 1.1, 0.7]);
  assert.deepEqual(p.walls.fixtures[1].at, [0.5, 2.6], 'a light strip defaults to 2.6 m up');
  assert.equal(p.walls.panel, 1.5); assert.equal(p.insets, 0.6); assert.equal(p.bolts, 3);
  assert.throws(() => resolveSet({ walls: { sides: ['back'], fixtures: [{ kind: 'console', wall: 'front' }] } }), /wall must be one of the walls' sides \(back\)/);
  assert.throws(() => resolveSet({ walls: { fixtures: [{ kind: 'lamp' }] } }), /kind must be one of console, pillar, pipe_run, light_strip, panel, vent, door, crate/);
  assert.equal(resolveSet({ walls: { fixtures: 2 } }).walls.fixtures, 2, 'the old count still works');
  // markings
  const m = resolveSet({ markings: [{ kind: 'box', at: [0, 0], size: [4, 3], w: 0.15, cut: 0.6, dash: 0.5, gap: 0.3 }, { kind: 'pad', at: [0, 0], size: [2, 2], cut: 0.4, style: 'stepped', cell: 0.1 }] }).markings;
  assert.equal(m[0].cut, 0.6); assert.equal(m[0].dash, 0.5); assert.equal(m[1].cell, 0.1);
  assert.throws(() => resolveSet({ markings: [{ kind: 'line', from: [0, 0], to: [1, 0], style: 'stepped' }] }), /needs cell/);
  // marks (badge, sans text) become poly markings in x / z (v up = -z); sans text markings too
  const ex = expandText(resolveSet({ markings: [{ kind: 'marks', marks: [{ badge: 'chamfer', at: [1, 2], size: [2, 0.8], text: 'BAY 4', fill: '#2a4060', border: { w: 0.08, hazard: true } }] }, { kind: 'text', text: 'PAD A', at: [0, 3], h: 0.5, font: 'sans' }] }));
  assert.ok(ex.markings.every((x) => x.kind === 'poly'), ex.markings.map((x) => x.kind).join());
  assert.equal(ex.markings.filter((x) => x.color2).length, 1, 'the hazard border keeps its stripes');
  const zs = ex.markings[0].loops.flat().map((q) => q[1]);
  assert.ok(Math.abs(Math.min(...zs) + 2.4) < 1e-6 && Math.abs(Math.max(...zs) + 1.6) < 1e-6, `badge at v 2 -> z -2: ${Math.min(...zs)}..${Math.max(...zs)}`);
  assert.ok(resolveSet(ex), 'the expanded set resolves again (the page re-checks it)');
  // cloth ground: a faceted sheet mesh built for the page
  const c = expandText(resolveSet({ kind: 'hangar_floor', cloth: { size: [3, 2], facet: 0.2, fold: 0.03, seed: 4 } }));
  assert.ok(c.cloth.mesh.idx.length / 3 > 200, `${c.cloth.mesh.idx.length / 3} cloth facets`);
  const ys = c.cloth.mesh.pos.filter((_, i) => i % 3 === 1);
  assert.ok(Math.max(...ys) > 0.005 && Math.min(...ys) >= 0, 'folds rise off the floor');
  assert.equal(expandText(resolveSet({ cloth: true })).cloth.mesh.unit, true, 'no size: a unit sheet fitted on the page');
});

import { camOf } from '../src/model/formcam.js';
const L3 = (img, x, y) => { let s = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += lum(img.data, ((Math.round(y) + dy) * img.width + Math.round(x) + dx) * 4); return s / 9; };
const FIX = [
  { kind: 'console', wall: 'back', at: [-2.2, 0] }, { kind: 'pillar', wall: 'back', at: [-3.4, 0] }, { kind: 'pipe_run', wall: 'back', at: [0, 3.1], size: [6, 0.5, 0.3] },
  { kind: 'light_strip', wall: 'back', at: [0, 2.4], size: [2, 0.12, 0.1], intensity: 1.5 }, { kind: 'panel', wall: 'back', at: [1.6, 0.4] }, { kind: 'vent', wall: 'back', at: [3.2, 1] },
  { kind: 'door', wall: 'left', at: [0, 0] }, { kind: 'crate', wall: 'left', at: [2, 0] },
];
const SETX = (fixtures, extra = {}) => ({ kind: 'hangar_floor', insets: 0.7, bolts: 2, walls: { sides: ['back', 'left'], distance: 4, height: 4.5, panel: 1.5, fixtures }, ...extra });

test('item 2: wall fixtures render on the walls, a light strip lights the wall round it, the model framing does not change (three.js)', { skip: skipB || false, timeout: 400_000 }, async () => {
  await withService(async () => {
    const e = new Engine({ home: tmp() });
    e.run('model_form', { name: 'bx', form: { mirror: false, masses: [{ id: 'b', box: { at: [0, 0.4, 0], size: [1, 0.8, 0.8] }, material: { color: '#8c9096' } }] } });
    const cam = { pos: [0, 1.7, 3.5], look: [0, 1.6, -4], fov: 60 }, size = [640, 400], C = camOf({ ...cam, size });
    const shot = async (set) => { const r = await e.run('model_preview', { name: 'bx', renderer: 'three', look: 'bay', set, views: [cam], size }); return { r, img: decodePNG(Buffer.from(r.image)) }; };
    const a = await shot(SETX(FIX)), b = await shot(SETX(FIX.filter((f) => f.kind !== 'light_strip')));
    assert.match(a.r.set, /8 wall fixtures/);
    if (EV) fs.writeFileSync(path.join(EV, 'item2-fixtures.png'), Buffer.from(a.r.image));
    // the wall just under and beside the strip is brighter with the strip than without it
    const at = (img, q) => { const [x, y] = C.project(q); return L3(img, x, y); };
    const near = [[0, 2.0, -3.98], [1.3, 2.4, -3.98], [-1.3, 2.4, -3.98]];
    for (const q of near) assert.ok(at(a.img, q) > at(b.img, q) + 8, `wall at ${q}: ${at(a.img, q).toFixed(1)} with the strip, ${at(b.img, q).toFixed(1)} without`);
    // framing: the default views fit the model alone (same picture of the model with or without fixtures)
    const v = { yaw: 30, pitch: 20 };
    const f1 = decodePNG(Buffer.from((await e.run('model_preview', { name: 'bx', renderer: 'three', look: 'bay', set: SETX([]), views: [v], size: 256 })).image));
    const f2 = decodePNG(Buffer.from((await e.run('model_preview', { name: 'bx', renderer: 'three', look: 'bay', set: SETX(FIX), views: [v], size: 256 })).image));
    let diff = 0, n = 0;
    for (let y = 96; y < 160; y++) for (let x = 96; x < 160; x++) { const i = (y * 256 + x) * 4; diff += Math.abs(lum(f1.data, i) - lum(f2.data, i)); n++; }
    assert.ok(diff / n < 6, `model area changes by ${(diff / n).toFixed(2)} levels with fixtures`);
  });
});

test('item 2: floor markings from above: chamfered dashed outline, a cut pad, stepped marks, a badge, sans text, a cloth ground (three.js)', { skip: skipB || false, timeout: 300_000 }, async () => {
  await withService(async () => {
    const e = new Engine({ home: tmp() });
    e.run('model_form', { name: 'bx', form: { mirror: false, masses: [{ id: 'b', box: { at: [0, 0.2, 0], size: [0.4, 0.4, 0.4] }, material: { color: '#8c9096' } }] } });
    const markings = [
      { kind: 'box', at: [0, 0], size: [5, 4], w: 0.14, cut: 0.8, color: '#e0e0e0' },
      { kind: 'line', from: [-2.5, 2.6], to: [2.5, 2.6], w: 0.14, dash: 0.4, gap: 0.4, color: '#e0b020' },
      { kind: 'pad', at: [-1.5, -1.2], size: [1.2, 0.8], cut: 0.25, color: '#2a6040', color2: '#e0e0e0', w: 0.06 },
      { kind: 'marks', marks: [{ badge: 'arrow', at: [1.4, 1.2], size: [1.4, 0.45], text: 'TAXI', fill: '#e0b020' }, { frame: [0.6, -1.7, 2.2, -0.7], w: 0.12, cut: 0.25, style: 'stepped', cell: 0.06, color: '#c04040' }] },
      { kind: 'text', text: 'PAD 07', at: [0, -1.6], h: 0.4, font: 'sans', color: '#f0f0f0' },
    ];
    const cam = { pos: [0, 9, 0.001], look: [0, 0, 0], fov: 40 }, size = [640, 640], C = camOf({ ...cam, size });
    const r = await e.run('model_preview', { name: 'bx', renderer: 'three', look: 'bay', set: { kind: 'hangar_floor', markings, cloth: { size: [1.4, 1.1], facet: 0.12, fold: 0.04, color: '#6a3a30' } }, views: [cam], size });
    if (EV) fs.writeFileSync(path.join(EV, 'item2-markings-top.png'), Buffer.from(r.image));
    assert.match(r.set, /cloth ground of \d+ facets/);
    const img = decodePNG(Buffer.from(r.image)), at = (q) => { const [x, y] = C.project(q); return L3(img, x, y); }, floor = at([0.9, 0, 0.6]);
    assert.ok(at([0, 0, 2]) > floor + 30, `outline edge painted: ${at([0, 0, 2]).toFixed(1)} vs floor ${floor.toFixed(1)}`);
    assert.ok(at([2.5 - 0.02, 0, 2 - 0.02]) < floor + 12, `chamfered corner left bare: ${at([2.48, 0, 1.98]).toFixed(1)}`);
    // the dashed line: painted and bare samples along it
    const dl = [...Array(20)].map((_, i) => at([-2 + i * 0.2 + 0.1, 0, 2.6]));
    assert.ok(dl.some((v) => v > floor + 30) && dl.some((v) => v < floor + 12), dl.map((v) => v.toFixed(0)).join(' '));
  });
});

// ---- item 3: material count ----------------------------------------------------------------------------------------
test('item 3: look-alike wear variants merge (reply says how many and what), the render changes by under 1 level on average, merge_materials:false opts out', () => {
  const e = new Engine({ home: tmp() });
  const cols = ['#8c949c', '#8a929a', '#9a7a50', '#506070', '#b0b4b8', '#8e969e', '#8b939b', '#8d959d'];
  const parts = cols.map((c, i) => ({ type: 'plate', size: [0.4, 0.3], t: 0.05, bevel: 0.01, at: [i * 0.5 - 1.75, 0, 0], color: c, wear: { amount: 0.3, edges: 0.5, cavity: 0.4, grime: 0.3, seed: 1 + (i % 3) } }));
  const a = e.run('model_create', { name: 'mg', style: 'smooth', unwrap: false, parts });
  const b = e.run('model_create', { name: 'kp', style: 'smooth', unwrap: false, parts, merge_materials: false });
  assert.equal(b.materials.length, 24, 'opt-out keeps every variant');
  assert.equal(b.material_merge, undefined);
  assert.ok(a.materials.length <= 18, `${a.materials.length} materials after the merge`);
  assert.match(a.material_merge, /^24 -> \d+ materials: \d+ look-alike wear variants merged into \d+ \(wear variants of one flat colour merge when colour is within 6\/255/);
  assert.ok(a.material_merged.length >= 1 && a.material_merged.every((s) => /<-/.test(s)), JSON.stringify(a.material_merged));
  // the picture barely changes: mean absolute difference < 1 level, under 0.2 % of pixels over 8 levels (anti-aliased edges)
  const view = { yaw: 25, pitch: 35 };
  const A = decodePNG(Buffer.from(e.run('model_preview', { name: 'mg', renderer: 'software', views: [view], size: 256 }).image));
  const B = decodePNG(Buffer.from(e.run('model_preview', { name: 'kp', renderer: 'software', views: [view], size: 256 }).image));
  let sum = 0, mx = 0, over = 0;
  for (let i = 0; i < A.data.length; i += 4) { let m = 0; for (let k = 0; k < 3; k++) { const d = Math.abs(A.data[i + k] - B.data[i + k]); sum += d; m = Math.max(m, d); } mx = Math.max(mx, m); if (m > 8) over++; }
  const mean = sum / (A.data.length * 0.75), share = over / (A.data.length / 4);
  assert.ok(mean < 1 && share < 0.002, `render change mean ${mean.toFixed(3)} levels, ${(share * 100).toFixed(3)} % of pixels over 8 levels (max ${mx})`);
});

// ---- item 4: glare -------------------------------------------------------------------------------------------------
test('item 4: three uncapped point lights near a pale face clip it to white: the reply warns with the light id; capped lights and an ordinary key do not warn (three.js)', { skip: skipB || false, timeout: 300_000 }, async () => {
  await withService(async () => {
    const e = new Engine({ home: tmp() });
    e.run('model_form', { name: 'pb', form: { mirror: false, masses: [{ id: 'b', box: { at: [0, 0.3, 0], size: [1, 0.6, 0.6] }, material: { color: '#e8dcc4', metal: 0.1, rough: 0.35 } }] } });
    const three = (peak) => [0, 1, 2].map((i) => ({ name: `p${i}`, kind: 'point', at: [-0.3 + i * 0.3, 0.4, 0.62], intensity: 1.2, color: '#fff2dd', ...(peak ? {} : { peak: false }) }));
    const cam = { pos: [0.5, 0.7, 2], look: [0, 0.3, 0], fov: 40 }, size = [480, 320];
    const shot = (light) => e.run('model_preview', { name: 'pb', renderer: 'three', look: 'showroom', set: false, light, views: [cam], size });
    const clipped = (r) => { const img = decodePNG(Buffer.from(r.image)); let n = 0; for (let i = 0; i < img.data.length; i += 4) if (Math.min(img.data[i], img.data[i + 1], img.data[i + 2]) >= 250) n++; return n; };
    const a = await shot(three(false));
    if (EV) fs.writeFileSync(path.join(EV, 'item4-glare-uncapped.png'), Buffer.from(a.image));
    assert.ok(clipped(a) > 2000, `the reproduction clips: ${clipped(a)} px`);
    assert.match(a.glare_warning ?? '', /view 1: \S+ \d+ % of \d+ px clip to white; brightest light "p[012]" \(point, 0\.\d+ m away\)/);
    const b = await shot(three(true));
    assert.equal(b.glare_warning, undefined, b.glare_warning);
    assert.match(b.light_capped, /p0: intensity 1.2 ->/);
    // an ordinary key light: not capped, no warning, the highlight stays bright
    const c = await shot([{ name: 'key', kind: 'point', at: [0.8, 1.4, 1.2], intensity: 3, color: '#ffffff' }]);
    assert.equal(c.glare_warning, undefined);
    assert.equal(c.light_capped, undefined);
    const img = decodePNG(Buffer.from(c.image));
    let top = 0;
    for (let i = 0; i < img.data.length; i += 4) top = Math.max(top, lum(img.data, i));
    assert.ok(top > 150, `the key's highlight peaks at ${top.toFixed(0)}`);
  });
});
