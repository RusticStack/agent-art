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
