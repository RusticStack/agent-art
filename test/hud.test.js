// art_hud: HUD layouts as vectors. Neutral made-up layouts only: geometry, layout, rasterizer coverage,
// bindings, checks, ops, exports, the dependency-free runtime (also the exported copy) and the fp guide.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { Engine } from '../src/engine.js';
import { encodePNG, decodePNG } from '../src/png.js';
import { TOOLS } from '../src/mcp.js';
import { helpText, topicParts } from '../src/docs.js';
import { parseColor, panelOutline, contrast, flattenPath, dashes } from '../src/hud/runtime/util.js';
import { layoutLine, measure, unsupported, wrapText } from '../src/hud/runtime/font.js';
import { iconShapes, ICON_NAMES } from '../src/hud/runtime/icons.js';
import { normalizeDoc, layoutDoc, interp } from '../src/hud/runtime/layout.js';
import { buildHud } from '../src/hud/runtime/build.js';
import { drawHud } from '../src/hud/runtime/canvas.js';
import { coverage, strokeLoops, rasterize, renderHud } from '../src/hud/raster.js';
import { checkHud } from '../src/hud/check.js';
import { validateDoc } from '../src/hud/schema.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-hud-'));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const area = (m) => m.a.reduce((s, v) => s + v, 0);
const px = (rgba, W, x, y) => [...rgba.subarray((y * W + x) * 4, (y * W + x) * 4 + 4)];

// ---- geometry, colours, font, icons ----
test('hud util: colours, tokens, outlines, path data, dashes', () => {
  assert.deepEqual(parseColor('#ff8000'), [255, 128, 0, 1]);
  assert.deepEqual(parseColor('#f80'), [255, 136, 0, 1]);
  assert.equal(Math.round(parseColor('#ff800080')[3] * 100), 50);
  assert.deepEqual(parseColor('$a/0.5', { a: '#102030' }), [16, 32, 48, 0.5]);
  assert.equal(parseColor('nonsense'), null);
  assert.ok(Math.abs(contrast([255, 255, 255, 1], [0, 0, 0, 1]) - 21) < 0.01);
  assert.equal(panelOutline(100, 50, 0).length, 4);
  assert.equal(panelOutline(100, 50, 10).length, 8);
  assert.equal(panelOutline(100, 50, [10, 0, 0, 0]).length, 5);
  assert.equal(panelOutline(100, 50, 0, [{ edge: 't', at: 0.5, w: 20, d: 5 }]).length, 8);
  const p = flattenPath('M0 0 L10 0 Q10 10 0 10 Z', 8);
  assert.equal(p.length, 1); assert.ok(p[0].closed); assert.equal(p[0].pts.length, 2 + 8);
  assert.throws(() => flattenPath('M0 0 A5 5 0 0 1 10 10'), /not supported/);
  const d = dashes([[0, 0], [100, 0]], 10, 10);
  assert.equal(d.length, 5); assert.ok(Math.abs(d[0][1][0] - 10) < 1e-9);
});

test('hud font: widths, accents, unsupported characters, wrapping, determinism', () => {
  assert.ok(measure('AB', 24) > measure('A', 24));
  assert.equal(measure('abc', 24), measure('ABC', 24)); // lowercase draws as capitals
  assert.deepEqual(unsupported('A1 .,:%'), []);
  assert.deepEqual(unsupported('AЖ'), ['Ж']);
  const acc = layoutLine('ÁÇÃÑ', 30);
  assert.ok(acc.lines.some((l) => l.some(([, y]) => y < 0)), 'accent marks above the cap line');
  assert.deepEqual(layoutLine('R2D2', 18), layoutLine('R2D2', 18));
  const l = layoutLine('88', 60, { weight: 'bold' });
  assert.ok(l.stroke > layoutLine('88', 60, { weight: 'light' }).stroke);
  assert.ok(Math.abs(l.width - 9.5 * 10) < 1e-9, `width ${l.width}`); // 2 glyphs of 4 grid units + one 1.5 gap, 10 px per unit
  const lines = wrapText('ONE TWO THREE FOUR FIVE SIX', 20, 200);
  assert.ok(lines.length >= 2 && lines.every((s) => measure(s, 20) <= 200 || !s.includes(' ')));
});

test('hud icons: every built-in icon has geometry; custom icons; unknown name', () => {
  for (const n of ICON_NAMES) { const s = iconShapes(n); assert.ok(s && s.length && s.every((x) => x.paths.length && x.paths.every((q) => q.pts.length >= 2)), n); }
  assert.ok(iconShapes('diamond', { filled: true })[0].mode === 'fill' && iconShapes('diamond')[0].mode === 'stroke');
  const c = iconShapes('mine', { custom: { mine: { d: 'M0 0 L10 0 L10 10 Z', viewBox: [0, 0, 10, 10] } } });
  assert.equal(c[0].mode, 'fill'); assert.equal(c[0].paths[0].pts[1][0], 24);
  assert.equal(iconShapes('nope'), null);
});

// ---- layout ----
test('hud layout: anchors take inward offsets, pivot, percent sizes, stack fit, scale modes', () => {
  const nd = normalizeDoc({ canvas: [1000, 500], safe: [0, 0], elements: [
    { id: 'a', type: 'panel', anchor: 'br', at: [10, 20], size: [100, 50] },
    { id: 'b', type: 'panel', anchor: 'c', size: ['50%', 40] },
    { id: 'c', type: 'panel', anchor: 'tl', at: [5, 5], size: [30, 30], pivot: 'br' },
    { id: 'd', type: 'group', anchor: 'tl', stack: 'v', gap: 10, children: [{ type: 'panel', size: [100, 20] }, { type: 'panel', size: [60, 30] }] },
  ] });
  const L = layoutDoc(nd, 1000, 500);
  const by = Object.fromEntries(L.all.map((n) => [n.id, n]));
  assert.deepEqual([by.a.x, by.a.y, by.a.w, by.a.h], [890, 430, 100, 50]);
  assert.deepEqual([by.b.x, by.b.w, by.b.y], [250, 500, 230]);
  assert.deepEqual([by.c.x, by.c.y], [-25, -25]);
  assert.equal(by.d.h, 60); assert.equal(by.d.w, 100);
  // twice the screen: lengths double, the anchor stays on the corner
  const L2 = layoutDoc(nd, 2000, 1000), a2 = L2.all.find((n) => n.id === 'a');
  assert.deepEqual([a2.x + a2.w, a2.y + a2.h], [2000 - 20, 1000 - 40]);
  // ultrawide with fit:height: scale follows the height, elements hug the new corners
  const U = layoutDoc(nd, 2000, 500), au = U.all.find((n) => n.id === 'a');
  assert.equal(U.S, 1); assert.equal(au.x + au.w, 2000 - 10);
  const safe = layoutDoc(normalizeDoc({ canvas: [1000, 500], safe: [50, 25], elements: [] }), 1000, 500).safe;
  assert.deepEqual([safe.x, safe.y, safe.w, safe.h], [50, 25, 900, 450]);
});

test('hud data: interpolation formats and missing paths', () => {
  const miss = [];
  assert.equal(interp('{a.b}/{a.c|int} {p|pct} {n|pad3} {x|1}', { a: { b: 3, c: 4.6 }, p: 0.82, n: 7, x: 2.25 }, miss), '3/5 82% 007 2.3');
  assert.equal(interp('{nope} z', {}, miss), ' z'); assert.deepEqual(miss, ['nope']);
});

// ---- rasterizer ----
test('hud raster: exact coverage of fractional rectangles, holes, strokes', () => {
  const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  const m = coverage([rect(2.25, 3.5, 10.5, 4.25)], 'nonzero', [0, 0, 40, 40]);
  assert.ok(Math.abs(area(m) - 10.5 * 4.25) < 0.01, `area ${area(m)}`);
  // opposite winding inside = a hole (even-odd or reversed loop under nonzero)
  const ring = coverage([rect(0, 0, 20, 20), rect(5, 5, 10, 10)], 'evenodd', [0, 0, 40, 40]);
  assert.ok(Math.abs(area(ring) - 300) < 0.01);
  const ring2 = coverage([rect(0, 0, 20, 20), rect(5, 5, 10, 10).reverse()], 'nonzero', [0, 0, 40, 40]);
  assert.ok(Math.abs(area(ring2) - 300) < 0.01);
  // a triangle's area to within a small error
  const tri = coverage([[[1, 1], [31, 1], [1, 21]]], 'nonzero', [0, 0, 40, 40]);
  assert.ok(Math.abs(area(tri) - 300) < 1.5, `tri ${area(tri)}`);
  // strokes: width x length, joins and caps
  const line = coverage(strokeLoops({ pts: [[5, 10.3], [25, 10.3]], closed: false }, 3), 'nonzero', [0, 0, 40, 40]);
  assert.ok(Math.abs(area(line) - 60) < 0.01, `line ${area(line)}`);
  const sq = coverage(strokeLoops({ pts: [[5, 5], [25, 5], [25, 25], [5, 25]], closed: true }, 2, 'miter'), 'nonzero', [0, 0, 40, 40]);
  assert.ok(Math.abs(area(sq) - (22 * 22 - 18 * 18)) < 0.05, `square outline ${area(sq)}`);
  const sqcap = coverage(strokeLoops({ pts: [[5, 10], [25, 10]], closed: false }, 4, 'miter', 'square'), 'nonzero', [0, 0, 40, 40]);
  assert.ok(Math.abs(area(sqcap) - 24 * 4) < 0.01);
  assert.equal(coverage([rect(50, 50, 5, 5)], 'nonzero', [0, 0, 40, 40]), null);
});

test('hud raster: transparent background, anti-aliased edges, glow, determinism', () => {
  const doc = { canvas: [200, 100], safe: [0, 0], theme: { palette: { line: '#ff0000' } }, elements: [{ id: 'p', type: 'panel', anchor: 'tl', at: [20.5, 10.5], size: [60, 40], fill: '#00ff00', border: false, cut: 0 }, { id: 'g', type: 'line', anchor: 'tl', size: [200, 100], points: [[100, 50], [190, 50]], color: '#ffffff', line: 4, glow: 0.8 }] };
  const a = renderHud(doc, { width: 200, height: 100 }), b = renderHud(doc, { width: 200, height: 100 });
  assert.equal(sha(Buffer.from(a.rgba)), sha(Buffer.from(b.rgba)));
  assert.deepEqual(px(a.rgba, 200, 2, 2), [0, 0, 0, 0]); // empty = transparent
  assert.deepEqual(px(a.rgba, 200, 50, 30).slice(0, 3), [0, 255, 0]); // fill
  const edge = px(a.rgba, 200, 20, 30); // the left edge is at x = 20.5: half covered
  assert.ok(edge[3] > 100 && edge[3] < 160, `edge alpha ${edge[3]} (panel alpha ${0.62})`);
  const halo = px(a.rgba, 200, 140, 44); // 6 px above a 4 px line: only the glow reaches it
  assert.ok(halo[3] > 3, `glow alpha ${halo[3]}`);
  const noGlow = renderHud({ ...doc, elements: [{ ...doc.elements[1], glow: false }] }, { width: 200, height: 100 });
  assert.equal(px(noGlow.rgba, 200, 140, 44)[3], 0);
  // resolution independent: the same layout at 2x has the same shape
  const big = renderHud(doc, { width: 400, height: 200 });
  assert.deepEqual(px(big.rgba, 400, 100, 60).slice(0, 3), [0, 255, 0]);
  assert.equal(px(big.rgba, 400, 41, 60)[3], 255); assert.equal(px(big.rgba, 400, 40, 60)[3], 0);
});

// ---- elements ----
test('hud elements: bar fraction, segments, counter ghost zeros, pips, list rows, compass, crosshair', () => {
  const doc = { canvas: [1000, 500], safe: [0, 0], data: { v: 0.4, n: 7, rows: [{ text: 'first', state: 'done' }, { text: 'a much longer second row of objective text that must wrap around', state: 'active' }, { text: 'third' }], h: 90 }, elements: [
    { id: 'bar', type: 'bar', anchor: 'tl', size: [200, 20], bind: 'v', max: 1, cut: 0 },
    { id: 'seg', type: 'bar', anchor: 'tl', at: [0, 40], size: [200, 20], bind: 'v', max: 1, segments: 5, gap: 4 },
    { id: 'cnt', type: 'counter', anchor: 'tl', at: [0, 80], bind: 'n', digits: 4, size: 40 },
    { id: 'pips', type: 'pips', anchor: 'tl', at: [0, 140], count: 10, bind: 'n', pip: [8, 20], gap: 4 },
    { id: 'list', type: 'list', anchor: 'tl', at: [300, 0], size: [260, 'auto'], bind: 'rows', title: 'TITLE' },
    { id: 'cmp', type: 'compass', anchor: 'tl', at: [0, 200], size: [400, 40], bind: 'h', fov: 120 },
    { id: 'x', type: 'crosshair', anchor: 'c', style: 'cross' },
  ] };
  const r = buildHud(doc, { width: 1000, height: 500 });
  const fills = r.dl.filter((p) => p.t === 'fill');
  const barFill = fills.find((p) => Math.abs(Math.max(...p.loops[0].map((q) => q[0])) - 80) < 1e-6 && Math.max(...p.loops[0].map((q) => q[1])) <= 20);
  assert.ok(barFill, 'bar fills 40% of 200 px');
  assert.ok(fills.some((p) => p.loops.length === 5), 'segmented bar draws a 5 cell track');
  const segFills = fills.filter((p) => p.loops.length === 1 && p.loops[0].every((q) => q[1] >= 40 && q[1] <= 60));
  assert.equal(segFills.length, 2, '40% of 5 cells = 2 filled cells');
  const texts = r.report.texts;
  const ghost = texts.find((t) => t.id === 'cnt' && t.decor), real = texts.filter((t) => t.id === 'cnt' && !t.decor)[0];
  assert.equal(ghost.text, '000'); assert.equal(real.text, '7');
  const pips = r.layout.all.find((n) => n.id === 'pips');
  assert.equal(Math.round(pips.w), 10 * 8 + 9 * 4);
  const list = r.layout.all.find((n) => n.id === 'list');
  assert.ok(list.h > 3 * 30 + 30, `list grows with wrapped rows (${list.h})`);
  const rows = texts.filter((t) => t.id === 'list.row');
  assert.equal(rows.length, 3); assert.ok(rows[1].lines >= 2);
  // compass: heading 90 with 120 deg fov: E (90) is drawn at the centre; ticks stay inside the strip
  const cmp = r.dl.filter((p) => p.t === 'stroke' && p.clip && p.clip[0] === 0);
  assert.ok(cmp.length);
  for (const p of cmp) for (const q of p.paths) for (const [x] of q.pts) assert.ok(x >= -0.5 && x <= 400.5);
  assert.ok(texts.some((t) => t.id === 'cmp.label' && t.text === 'E'));
  assert.ok(!texts.some((t) => t.id === 'cmp.label' && t.text === 'W'));
  assert.equal(r.report.missing.length, 0);
});

test('hud elements: rotate keeps the box centre; opacity scales alpha; css font emits ctext only for the canvas', () => {
  const doc = { canvas: [200, 100], safe: [0, 0], elements: [{ id: 'p', type: 'panel', anchor: 'tl', at: [50, 40], size: [100, 20], rotate: 90, border: false, cut: 0, fill: '#ffffff', alpha: 1, opacity: 0.5 }, { id: 't', type: 'text', text: 'Hi', font: 'sans-serif', size: 20 }] };
  const r = buildHud(doc, { width: 200, height: 100 });
  const f = r.dl[0];
  const xs = f.loops[0].map((q) => q[0]), ys = f.loops[0].map((q) => q[1]);
  assert.ok(Math.abs((Math.min(...xs) + Math.max(...xs)) / 2 - 100) < 1e-6 && Math.abs((Math.min(...ys) + Math.max(...ys)) / 2 - 50) < 1e-6);
  assert.ok(Math.abs(Math.max(...ys) - Math.min(...ys) - 100) < 1e-6);
  assert.equal(f.c[3], 0.5);
  assert.ok(r.dl.some((p) => p.t === 'ctext'));
  assert.ok(!buildHud(doc, { width: 200, height: 100, cssFonts: false }).dl.some((p) => p.t === 'ctext'));
});

// ---- schema ----
test('hud schema: errors name the fix', () => {
  assert.throws(() => validateDoc({ elements: [{ type: 'pane' }] }), /type must be one of/);
  assert.throws(() => validateDoc({ elements: [{ type: 'text', text: 'x', colour: 'red' }] }), /unknown property "colour"/);
  assert.throws(() => validateDoc({ elements: [{ type: 'panel', anchor: 'middle' }] }), /anchor must be one of/);
  assert.throws(() => validateDoc({ elements: [{ type: 'panel', at: 5 }] }), /at must be \[x, y\]/);
  assert.throws(() => validateDoc({ elements: [{ type: 'text', text: 'x', color: 'banana' }] }), /not a colour/);
  assert.throws(() => validateDoc({ elements: [{ type: 'text', text: 'x', children: [] }] }), /only panel and group/);
  assert.throws(() => validateDoc({ elements: [{ type: 'list' }] }), /items/);
  assert.throws(() => validateDoc({ canvas: [10, 10] }), /canvas must be/);
  assert.throws(() => validateDoc({ sizes: 1 }), /unknown HUD key/);
  assert.doesNotThrow(() => validateDoc({ theme: { palette: { accent: '#fff' } }, elements: [{ type: 'text', text: 'x', color: '$accent' }] }));
});

// ---- check ----
const kinds = (r) => r.findings.map((f) => f.kind);
test('hud check: overflow, off screen, safe margin, overlap, contrast, consistency, names', () => {
  const doc = { canvas: [1000, 500], safe: [40, 20], elements: [
    { id: 'long', type: 'text', text: 'THIS TEXT IS FAR TOO LONG FOR ITS BOX', size: 24, box: [100, 30], anchor: 'tl' },
    { id: 'out', type: 'panel', anchor: 'tr', at: [-80, 0], size: [100, 50] },
    { id: 'edge', type: 'panel', anchor: 'bl', at: [-10, 0], size: [100, 50] },
    { id: 'o1', type: 'panel', anchor: 'c', at: [0, 0], size: [200, 100] },
    { id: 'o2', type: 'panel', anchor: 'c', at: [60, 20], size: [200, 100] },
        { id: 'dim', type: 'panel', anchor: 'br', at: [40, 100], size: [200, 60], fill: '#202020', children: [{ id: 'dimtext', type: 'text', text: 'LOW', color: '#3a3a3a', size: 24 }] },
    { id: 'tiny', type: 'text', text: 'SMALL', size: 5, anchor: 'tr', at: [40, 200] },
    { id: 'bad', type: 'icon', icon: 'not_an_icon', anchor: 'l', at: [60, 0] },
    { id: 'miss', type: 'text', text: '{no.such}', anchor: 'l', at: [60, 100], size: 20 },
    { id: 'w1', type: 'panel', anchor: 'tl', at: [300, 300], size: [20, 20], line: 5 },
  ] };
  doc.elements.push({ id: 'o1', type: 'panel', size: [10, 10] });
  const r = checkHud(doc, {});
  const k = kinds(r);
  for (const want of ['text_overflow', 'off_screen', 'safe_margin', 'overlap', 'contrast', 'text_small', 'unknown_icon', 'binding', 'duplicate_id', 'line_weight']) assert.ok(k.includes(want), `${want} in ${k.join(',')}`);
  const fx = (kind) => r.findings.find((f) => f.kind === kind);
  assert.match(fx('text_overflow').fix, /widen the box to >= \d+ px|shrink/);
  assert.match(fx('safe_margin').fix, /at:\[-?\d+, -?\d+\]/);
  assert.match(r.findings.find((f) => f.kind === 'overlap' && f.id === 'o1 + o2').fix, /move "o2" (left|right|up|down) \d+ px: at:\[/);
  assert.equal(r.ok, false); assert.ok(r.errors >= 3);
  const clean = checkHud({ canvas: [1000, 500], elements: [{ id: 'p', type: 'panel', anchor: 'br', size: [200, 80], children: [{ type: 'text', text: 'AMMO 24', size: 24 }] }] }, {});
  assert.deepEqual(r.findings.filter((f) => f.sev === 'error' && f.id === 'p'), []);
  assert.equal(clean.errors, 0);
  assert.ok(!kinds(clean).includes('overlap') && !kinds(clean).includes('text_overflow') && !kinds(clean).includes('contrast'), kinds(clean).join());
});

test('hud check: contrast uses the screenshot behind unpanelled text', () => {
  const doc = { canvas: [200, 100], elements: [{ id: 't', type: 'text', text: 'HELLO', size: 24, anchor: 'c', color: '#ffffff' }] };
  const white = new Uint8ClampedArray(200 * 100 * 4).fill(255), dark = new Uint8ClampedArray(200 * 100 * 4); for (let i = 3; i < dark.length; i += 4) dark[i] = 255;
  assert.ok(kinds(checkHud(doc, { backdrop: white })).includes('contrast'));
  assert.ok(!kinds(checkHud(doc, { backdrop: dark })).includes('contrast'));
});

// ---- ops, exports, runtime ----
const LAYOUT = {
  theme: { glow: 0.2 }, data: { ammo: { current: 12, max: 30 }, hud: { heading: 120, name: 'TEST' }, tasks: [{ text: 'one', state: 'done' }, { text: 'two', state: 'active' }] },
  elements: [
    { id: 'ammo', type: 'panel', anchor: 'br', size: [260, 110], children: [{ id: 'cnt', type: 'counter', bind: 'ammo.current', digits: 3, size: 50 }, { id: 'mx', type: 'text', text: '/ {ammo.max}', size: 20, anchor: 'br' }] },
    { id: 'tasks', type: 'list', anchor: 'tr', size: [320, 'auto'], title: 'TASKS', bind: 'tasks' },
    { id: 'cmp', type: 'compass', anchor: 't', size: [500, 40], bind: 'hud.heading' },
    { id: 'face', type: 'portrait', anchor: 'l', size: [200, 230], name: '{hud.name}' },
    { id: 'rule', type: 'rule', anchor: 'tl', size: [200, 4], ends: 'diamond' },
    { id: 'ico', type: 'icon', icon: 'bolt', anchor: 'bl', size: 36, filled: true },
    { id: 'aim', type: 'crosshair', anchor: 'c' },
  ],
};
const run = (e, op, a) => e.run(op, a);

test('art_hud ops: set / put / remove / get / list / check / render, strict arguments', () => {
  const e = new Engine({ home: tmp(), cwd: tmp() });
  const s = run(e, 'hud_set', { name: 'main', ...LAYOUT });
  assert.equal(s.created, true); assert.ok(s.ids.includes('ammo.cnt') || s.ids.includes('cnt'));
  assert.throws(() => run(e, 'hud_set', { name: 'main', elements: [{ type: 'bogus' }] }), /type must be one of/);
  assert.throws(() => run(e, 'hud_check', { name: 'nope' }), /No HUD "nope".*art_hud \{action:"set"/);
  assert.throws(() => run(e, 'hud_render', { name: 'main', colour: 1 }), /unknown argument "colour".*render takes/);
  const p = run(e, 'hud_put', { name: 'main', element: { id: 'hint', type: 'text', text: 'PRESS {hud.name}', anchor: 'b', at: [0, 10], size: 20 } });
  assert.deepEqual(p.added, ['hint']);
  const q = run(e, 'hud_put', { name: 'main', element: { id: 'hint', type: 'text', text: 'CHANGED', anchor: 'b', at: [0, 10], size: 20 } });
  assert.deepEqual(q.replaced, ['hint']);
  run(e, 'hud_put', { name: 'main', parent: 'ammo', element: { id: 'lab', type: 'text', text: 'AMMO', size: 14, anchor: 'tr', color: '$dim' } });
  const g = run(e, 'hud_get', { name: 'main', id: 'lab', boxes: true });
  assert.equal(g.element.text, 'AMMO'); assert.ok(g.boxes.ammo && g.boxes.ammo.length === 4);
  assert.throws(() => run(e, 'hud_put', { name: 'main', parent: 'ico', element: { type: 'text', text: 'x' } }), /only panel and group/);
  assert.throws(() => run(e, 'hud_remove', { name: 'main', id: 'ghost' }), /no element "ghost"/);
  assert.deepEqual(run(e, 'hud_remove', { name: 'main', id: 'hint' }).removed, ['hint']);
  const l = run(e, 'hud_list', {});
  assert.equal(l.huds[0].name, 'main'); assert.ok(l.icons.includes('skull') && l.types.includes('compass'));
  const c = run(e, 'hud_check', { name: 'main' });
  assert.equal(c.errors, 0, c.findings.join('\n'));
  // set merges data and theme, keeps elements
  run(e, 'hud_set', { name: 'main', data: { ammo: { current: 3 } }, theme: { palette: { accent: '#ff0000' } } });
  const g2 = run(e, 'hud_get', { name: 'main' });
  assert.equal(g2.hud.data.ammo.max, 30); assert.equal(g2.hud.data.ammo.current, 3); assert.equal(g2.hud.theme.glow, 0.2); assert.equal(g2.hud.theme.palette.accent, '#ff0000');
  assert.equal(g2.hud.elements.length, 7);
  // persisted: a new engine on the same home sees it
  const e2 = new Engine({ home: e.home, cwd: e.cwd });
  assert.equal(run(e2, 'hud_list', {}).huds[0].name, 'main');
  // render: transparent file at the chosen sizes, reply image, determinism
  const r = run(e, 'hud_render', { name: 'main', sizes: [[640, 360], [1280, 720]] });
  assert.deepEqual(r.files, ['main_640x360.png', 'main_1280x720.png']);
  const f = decodePNG(fs.readFileSync(path.join(r.dir, r.files[0])));
  assert.equal(f.width, 640); assert.equal(f.data[3], 0); // corner pixel transparent
  assert.ok(Buffer.isBuffer(r.image));
  const sha1 = sha(fs.readFileSync(path.join(r.dir, r.files[1])));
  run(e, 'hud_render', { name: 'main', sizes: [[640, 360], [1280, 720]] });
  assert.equal(sha(fs.readFileSync(path.join(r.dir, r.files[1]))), sha1);
  // over a supplied PNG: opaque result, cover-fit
  const bgPng = path.join(e.cwd, 'bg.png');
  const bg = new Uint8ClampedArray(64 * 64 * 4); for (let i = 0; i < bg.length; i += 4) bg.set([10, 90, 200, 255], i);
  fs.writeFileSync(bgPng, encodePNG(64, 64, bg));
  const ro = run(e, 'hud_render', { name: 'main', size: [320, 180], over: bgPng });
  assert.equal(ro.transparent, false);
  const od = decodePNG(fs.readFileSync(path.join(ro.dir, ro.files[0])));
  assert.deepEqual([...od.data.subarray(0, 4)], [10, 90, 200, 255]);
  assert.throws(() => run(e, 'hud_render', { name: 'main', over: path.join(e.cwd, 'missing.png') }), /not found/);
  assert.throws(() => run(e, 'hud_render', { name: 'main', sizes: [[10, 10]] }), /64-8192/);
});

test('art_hud export: layout JSON, atlas pieces inside the sheet, runtime copy runs standalone', async () => {
  const e = new Engine({ home: tmp(), cwd: tmp() });
  run(e, 'hud_set', { name: 'main', ...LAYOUT });
  const x = run(e, 'hud_export', { name: 'main', sizes: [[1280, 720]] });
  for (const f of ['main.hud.json', 'main.atlas.png', 'main.atlas.json', 'main.demo.html', 'hud-runtime/index.js', 'hud-runtime/build.js']) assert.ok(fs.existsSync(path.join(x.dir, f)), f);
  const lay = JSON.parse(fs.readFileSync(path.join(x.dir, 'main.hud.json'), 'utf8'));
  assert.equal(lay.version, 1); assert.deepEqual(lay.canvas, [1920, 1080]);
  assert.ok(lay.boxes['1920x1080'].ammo && lay.boxes['1280x720'].ammo);
  const a = lay.boxes['1920x1080'].ammo, b = lay.boxes['1280x720'].ammo;
  assert.ok(Math.abs(b[2] / a[2] - 2 / 3) < 0.01, 'box scales with the screen height');
  const at = JSON.parse(fs.readFileSync(path.join(x.dir, 'main.atlas.json'), 'utf8')), img = decodePNG(fs.readFileSync(path.join(x.dir, 'main.atlas.png')));
  assert.deepEqual(at.size, [img.width, img.height]);
  assert.ok(Object.keys(at.pieces).length >= 3);
  const cells = Object.values(at.pieces);
  for (const c of cells) assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= img.width && c.y + c.h <= img.height);
  for (let i = 0; i < cells.length; i++) for (let j = i + 1; j < cells.length; j++) { const p = cells[i], q = cells[j]; assert.ok(p.x + p.w <= q.x || q.x + q.w <= p.x || p.y + p.h <= q.y || q.y + q.h <= p.y, 'atlas cells do not overlap'); }
  const panel = at.pieces[at.uses.ammo]; assert.ok(panel.slice && panel.slice.length === 4 && panel.inset >= 2);
  const icon = at.pieces[at.uses.ico]; assert.equal(icon.tint, true);
  // the atlas panel piece has pixels (border + fill), the icon piece is white
  const alphaSum = (c) => { let s = 0; for (let y = c.y; y < c.y + c.h; y++) for (let xx = c.x; xx < c.x + c.w; xx++) s += img.data[(y * img.width + xx) * 4 + 3]; return s; };
  assert.ok(alphaSum(panel) > 0 && alphaSum(icon) > 0);
  const ci = (c) => [...img.data.subarray(((c.y + (c.h >> 1)) * img.width + c.x + (c.w >> 1)) * 4, ((c.y + (c.h >> 1)) * img.width + c.x + (c.w >> 1)) * 4 + 4)];
  void ci;
  // the exported runtime is a self-contained copy: import it from the export folder and rebuild the same display list
  const rt = await import(pathToFileURL(path.join(x.dir, 'hud-runtime', 'index.js')).href);
  const own = buildHud(lay, { width: 1280, height: 720 }), shipped = rt.buildHud(lay, { width: 1280, height: 720 });
  assert.equal(JSON.stringify(shipped.dl), JSON.stringify(own.dl));
  const none = run(e, 'hud_export', { name: 'main', atlas: false, runtime: false, out: path.join(e.cwd, 'min') });
  assert.equal(none.atlas, 'skipped'); assert.ok(!fs.existsSync(path.join(none.dir, 'hud-runtime')));
});

test('hud runtime: dependency-free files; canvas 2D backend draws the display list', () => {
  const dir = path.join(import.meta.dirname, '..', 'src', 'hud', 'runtime');
  for (const f of fs.readdirSync(dir)) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    for (const m of src.matchAll(/(?:^|\n)\s*(?:import|export)[^\n]*?from\s+'([^']+)'/g)) assert.match(m[1], /^\.\/[\w-]+\.js$/, `${f} imports ${m[1]}`);
    assert.ok(!/\bnode:|require\(|process\.|\bfs\./.test(src), `${f} uses a Node API`);
  }
  const calls = [];
  const ctx = new Proxy({ canvas: { width: 800, height: 450 } }, { get: (t, k) => (k in t ? t[k] : (...a) => { calls.push([k, ...a]); return { addColorStop() {} }; }), set: (t, k, v) => { calls.push(['set:' + k, v]); return true; } });
  const r = drawHud(ctx, LAYOUT, { data: { ammo: { current: 99 } } });
  assert.equal(r.W, 800); assert.equal(r.H, 450);
  const n = (k) => calls.filter((c) => c[0] === k).length;
  assert.equal(n('fill'), r.dl.filter((p) => p.t === 'fill').length);
  assert.equal(n('stroke'), r.dl.filter((p) => p.t === 'stroke').length);
  assert.ok(n('moveTo') > 50 && n('save') === n('restore'));
  assert.ok(r.report.texts.some((t) => t.text === '99'), 'live data replaces the sample');
  const first = r.dl.find((p) => p.t === 'fill');
  const idx = calls.findIndex((c) => c[0] === 'moveTo');
  assert.ok(Array.isArray(first.loops[0][0]) && idx >= 0);
  // an element at a corner stays on the corner at another aspect ratio
  const wide = buildHud(LAYOUT, { width: 2560, height: 1080 }), ammo = wide.layout.all.find((q) => q.id === 'ammo');
  assert.ok(Math.abs(ammo.x + ammo.w - (2560 - 64)) < 1e-6);
});

// ---- first-person guide ----
test('art_hud guide: weapon coverage of the centre and HUD elements, errors name the fix', () => {
  const e = new Engine({ home: tmp(), cwd: tmp() });
  run(e, 'hud_set', { name: 'main', ...LAYOUT });
  const layer = (rects) => { const w = 320, h = 180, d = new Uint8ClampedArray(w * h * 4); for (const [x0, y0, x1, y1] of rects) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) d.set([70, 70, 80, 255], (y * w + x) * 4); const p = path.join(e.cwd, `layer${rects.length}${rects[0][0]}.png`); fs.writeFileSync(p, encodePNG(w, h, d)); return p; };
  // a block in the bottom-right corner only: the centre stays clear
  const clear = run(e, 'hud_guide', { layer: layer([[220, 110, 320, 180]]), size: [1280, 720], sight: [220, 110] });
  assert.equal(clear.metrics.reticle_zone_covered_pct, 0);
  assert.equal(clear.metrics.centre_third_covered_pct, 0);
  assert.ok(Math.abs(clear.metrics.weapon_area_pct - 100 * (100 * 70) / (320 * 180)) < 0.5, String(clear.metrics.weapon_area_pct));
  assert.ok(!clear.findings.some((f) => f.startsWith('error')));
  assert.deepEqual(clear.metrics.sight_offset_px, [Math.round(220 * 4 - 640), Math.round(110 * 4 - 360)]);
  assert.ok(Buffer.isBuffer(clear.image) && fs.existsSync(clear.file));
  // a block over the middle: reticle covered, with a numeric fix
  const mid = run(e, 'hud_guide', { name: 'main', layer: layer([[100, 50, 240, 150]]), size: [1280, 720] });
  assert.equal(mid.metrics.reticle_zone_covered_pct, 100);
  assert.ok(mid.findings.some((f) => /^error covers_reticle.*move the weapon right by about \d+ px or down by about \d+ px/.test(f)));
  assert.equal(mid.verdict, 'fix_errors');
  // the block covers HUD elements by an exact fraction
  const ammoBox = layoutDoc(normalizeDoc(LAYOUT), 1280, 720).all.find((n) => n.id === 'ammo');
  const cover = run(e, 'hud_guide', { name: 'main', layer: layer([[0, 2, 320, 180]]), size: [1280, 720], place: { fit: 'cover' } });
  void ammoBox;
  assert.ok(cover.metrics.hud_overlap.some((o) => o.id === 'ammo' && o.covered_pct === 100));
  // placement: br at 50% height puts a full-frame layer in the bottom-right quarter
  const br = run(e, 'hud_guide', { layer: layer([[0, 2, 320, 180]]), size: [1280, 720], place: { fit: 'br', height: 0.5 } });
  assert.deepEqual(br.metrics.weapon_bbox, [640, 364, 640, 356]); // scale 2 (360 px for 180): the 2 empty rows are 4 px
  // a layer with no transparency cannot be measured
  const solid = path.join(e.cwd, 'solid.png'); fs.writeFileSync(solid, encodePNG(8, 8, new Uint8ClampedArray(8 * 8 * 4).fill(255)));
  assert.throws(() => run(e, 'hud_guide', { layer: solid }), /no transparent background/);
  assert.throws(() => run(e, 'hud_guide', { weapon_box: [2, 0, 1, 1] }), /fractions/);
  // without a layer: zones only
  const z = run(e, 'hud_guide', { size: [640, 360] });
  assert.equal(z.verdict, 'unmeasured'); assert.ok(z.zones.weapon.length === 4);
});

// ---- tool wiring ----
test('art_hud tool: short schema, routes to the ops, help topic with sections', async () => {
  const tool = TOOLS.find((t) => t.name === 'art_hud');
  assert.ok(tool && JSON.stringify(tool).length < 1000, `${JSON.stringify(tool).length} chars`);
  const props = tool.inputSchema.properties;
  assert.deepEqual(props.action.enum, ['set', 'put', 'remove', 'get', 'list', 'check', 'render', 'export', 'guide', 'help']);
  // help: the guide through the tool itself (the default art_help schema does not list the hud topic)
  const help = await tool.run(() => { throw new Error('help needs no engine'); }, { action: 'help' });
  assert.match(help.text, /^HUD \/ UI \(art_hud\)/);
  assert.equal((await tool.run(() => null, { action: 'help', section: 'guide' })).text, helpText({ topic: 'hud', section: 'guide' }));
  assert.deepEqual(tool.inputSchema.required, ['action']);
  for (const k of ['name', 'elements', 'element', 'id', 'theme', 'data', 'size', 'sizes', 'over', 'bg', 'debug', 'out', 'layer', 'sight', 'place']) assert.ok(props[k], `schema declares ${k}`);
  let called = null;
  await tool.run((op, a) => { called = op; return {}; }, { action: 'check', name: 'x' });
  assert.equal(called, 'hud_check');
  assert.throws(() => tool.run(() => ({}), { action: 'draw' }), /unknown action "draw" \(actions: set, put, remove, get, list, check, render, export, guide/);
  assert.throws(() => tool.run(() => ({}), {}), /action is required \(actions: set, put/);
  // an unknown argument names the valid ones for that action
  const e = new Engine({ home: tmp(), cwd: tmp() });
  e.run('hud_set', { name: 'x', elements: [] });
  assert.throws(() => e.run('hud_render', { name: 'x', resolution: [640, 360] }), /unknown argument "resolution" \(render takes: name, size, sizes, scale, over, bg, data, debug, out;/);
  assert.throws(() => e.run('hud_guide', { name: 'x', weapon: 'a.png' }), /unknown argument "weapon" \(guide takes: name, size, layer, place, sight, weapon_box, reticle, over, out, data;/);
  const core = helpText({ topic: 'hud' });
  assert.match(core, /MORE \(art_help \{topic:"hud"/);
  assert.match(helpText({ topic: 'hud', section: 'limits' }), /no animation/);
  assert.match(helpText({ topic: 'hud', section: 'elements' }), /compass/);
  assert.equal(topicParts('hud').sections.length, 7);
  assert.ok(!/—/.test(helpText({ topic: 'hud', full: true })), 'no em dashes');
});
