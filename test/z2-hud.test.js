// Z2: the HUD limits U2 to U6 on neutral made-up layouts: the guide renders the weapon model itself (U6), tilted /
// blur-behind / nine-slice panels (U4), transitions with easing curves (U2), lower case and symbols in the built-in
// font (U3), JPEG and WebP inputs (U5).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { Engine } from '../src/engine.js';
import { encodePNG, decodePNG } from '../src/png.js';
import { decodeJPEG, decodeImage } from '../src/jpeg.js';
import { decodeWebP } from '../src/webp.js';
import { TOOLS } from '../src/mcp.js';
import { helpText } from '../src/docs.js';
import { layoutLine, measure, unsupported, glyphFor, COVERAGE } from '../src/hud/runtime/font.js';
import { buildHud } from '../src/hud/runtime/build.js';
import { easing, applyTime, timelineOf, trackValue } from '../src/hud/runtime/anim.js';
import { tiltProjection, homography, inv3, sliceCoord } from '../src/hud/runtime/fx.js';
import { renderHud, nineSlice } from '../src/hud/raster.js';
import { validateDoc } from '../src/hud/schema.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'agent-art-z2hud-'));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const px = (rgba, W, x, y) => [...rgba.subarray((y * W + x) * 4, (y * W + x) * 4 + 4)];
const near = (a, b, tol = 2) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
const solid = (w, h, f) => { const d = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set(f(x, y), (y * w + x) * 4); return { width: w, height: h, data: d }; };

// ---- U6 ----
test('U6: the first-person guide renders the weapon model itself (no hand-made transparent layer)', async () => {
  const e = new Engine({ home: tmp(), cwd: tmp() });
  e.run('model_create', { name: 'tool', unwrap: false, parts: [{ type: 'box', w: 8, h: 10, d: 60, color: '#5a6a7a' }, { type: 'box', w: 6, h: 18, d: 8, at: [0, -12, -18], color: '#333a44' }] });
  e.run('hud_set', { name: 'main', elements: [{ id: 'mag', type: 'panel', anchor: 'br', size: [300, 120] }, { id: 'aim', type: 'crosshair', anchor: 'c' }] });
  const r = await e.run('hud_guide', { name: 'main', model: 'tool', size: [960, 540] });
  assert.ok(r.metrics, 'the weapon is measured');
  assert.ok(r.metrics.weapon_area_pct > 2 && r.metrics.weapon_area_pct < 40, `weapon area ${r.metrics.weapon_area_pct}%`);
  assert.equal(r.weapon.model, 'tool');
  assert.match(r.weapon.mask, /alpha|keyed/);
  assert.ok(fs.existsSync(r.file));
  // default placement: bottom right, clear of the reticle
  const [bx, by, bw, bh] = r.metrics.weapon_bbox;
  assert.ok(bx + bw / 2 > 480 && by + bh / 2 > 270, 'the weapon sits in the bottom-right quarter');
  assert.equal(r.metrics.reticle_zone_covered_pct, 0);
  assert.ok(r.metrics.hud_overlap.some((o) => o.id === 'mag'), 'coverage of the HUD element under the weapon is reported');
  // deterministic; a placed camera draws full frame; a view object passes through
  const r2 = await e.run('hud_guide', { name: 'main', model: 'tool', size: [960, 540] });
  assert.equal(sha(fs.readFileSync(r.file)), sha(fs.readFileSync(r2.file)));
  const r3 = await e.run('hud_guide', { model: { name: 'tool', view: { pos: [30, 25, -90], look: [0, 0, 20], fov: 50 } }, size: [640, 360] });
  assert.ok(r3.metrics.weapon_area_pct > 0.5);
  // errors name the fix; the old layer input still works
  assert.throws(() => e.run('hud_guide', { model: 'tool', layer: 'x.png' }), /layer .* or model .*not both/);
  assert.throws(() => e.run('hud_guide', { model: 5 }), /model must be "<model name>"/);
  const layer = solid(64, 36, (x, y) => (x > 40 && y > 20 ? [200, 120, 40, 255] : [0, 0, 0, 0]));
  fs.writeFileSync(path.join(e.exportDir, 'layer.png'), encodePNG(64, 36, layer.data));
  const r4 = e.run('hud_guide', { layer: 'layer.png', size: [640, 360] });
  assert.ok(r4.metrics.weapon_area_pct > 5);
});

// ---- U4 ----
test('U4: perspective tilt projects a panel and its children with a stated field of view', () => {
  const pj = tiltProjection({ y: 30, fov: 45 }, 500, 300, 1080);
  const [l, r] = [pj([300, 300]), pj([700, 300])];
  assert.ok(500 - l[0] > r[0] - 500, 'the right half (turned away) is drawn shorter than the left half');
  const [rt, rb] = [pj([700, 200]), pj([700, 400])], [lt, lb] = [pj([300, 200]), pj([300, 400])];
  assert.ok(rb[1] - rt[1] < lb[1] - lt[1], 'the far edge is shorter than the near edge');
  assert.ok(Math.abs((rb[1] - rt[1]) / (lb[1] - lt[1]) - 0.858) < 0.01, `far / near edge ratio ${((rb[1] - rt[1]) / (lb[1] - lt[1])).toFixed(3)}`);
  const wide = tiltProjection({ y: 30, fov: 90 }, 500, 300, 1080);
  assert.ok(wide([700, 400])[1] - wide([700, 200])[1] < rb[1] - rt[1], 'a wider field of view gives a stronger perspective');
  assert.equal(tiltProjection({ x: 0, y: 0 }, 0, 0, 100), null);
  // through the builder: fill and border follow the projection, a stroke becomes its projected outline
  const doc = { canvas: [800, 450], safe: [0, 0], elements: [{ id: 'p', type: 'panel', anchor: 'c', size: [400, 200], cut: 0, tilt: { y: 35 }, children: [{ id: 't', type: 'text', text: 'Status', size: 30 }] }] };
  const flat = buildHud({ ...doc, elements: [{ ...doc.elements[0], tilt: undefined }] }), tl = buildHud(doc);
  const xs = (b) => b.dl[0].loops[0].map((p) => p[0]);
  assert.ok(Math.max(...xs(tl)) - Math.min(...xs(tl)) < Math.max(...xs(flat)) - Math.min(...xs(flat)) - 40, 'the tilted panel is narrower on screen');
  assert.ok(tl.dl.every((p) => p.t === 'fill'), 'strokes under a tilt are filled outlines (line weight follows the perspective)');
  const a = renderHud(doc), b = renderHud(doc);
  assert.equal(sha(Buffer.from(a.rgba)), sha(Buffer.from(b.rgba)));
  const alphaAt = (x, y) => a.rgba[(y * 800 + x) * 4 + 3];
  assert.ok(alphaAt(196, 225) > 0 && alphaAt(530, 225) > 0 && alphaAt(186, 225) === 0 && alphaAt(545, 225) === 0, 'the near (left) edge comes forward to x 192, the far edge falls back to x 535 (flat: 200 and 600)');
  assert.ok(a.rgba.some((v, i) => i % 4 === 3 && v > 0 && v < 255), 'edges are antialiased');
  assert.throws(() => validateDoc({ elements: [{ type: 'panel', tilt: { y: 120 } }] }), /tilt must be \{x, y, fov\?\}/);
  assert.throws(() => validateDoc({ elements: [{ type: 'panel', tilt: { z: 1 } }] }), /tilt has no key "z"/);
});

test('U4: blur-behind blurs the backdrop under a panel only, deterministically', () => {
  const W = 320, H = 180, bg = solid(W, H, (x) => (Math.floor(x / 8) % 2 ? [240, 240, 240, 255] : [20, 20, 20, 255])).data;
  const doc = (blur) => ({ canvas: [W, H], safe: [0, 0], elements: [{ id: 'p', type: 'panel', anchor: 'c', size: [160, 80], cut: 0, fill: '#00000000', border: false, ...(blur ? { blur } : {}) }] });
  const sharp = renderHud(doc(0), { background: bg }).rgba, soft = renderHud(doc(16), { background: bg }).rgba;
  const contrastOf = (d, y) => { let lo = 255, hi = 0; for (let x = 100; x < 220; x++) { const v = d[(y * W + x) * 4]; lo = Math.min(lo, v); hi = Math.max(hi, v); } return hi - lo; };
  assert.equal(contrastOf(sharp, 90), 220);
  assert.ok(contrastOf(soft, 90) < 30, `stripe contrast under the panel falls from 220 to ${contrastOf(soft, 90)}`);
  for (const [x, y] of [[10, 10], [70, 90], [250, 90], [160, 40], [160, 140]]) assert.deepEqual(px(soft, W, x, y), px(sharp, W, x, y), `outside the panel is untouched at ${x},${y}`);
  assert.equal(sha(Buffer.from(soft)), sha(Buffer.from(renderHud(doc(16), { background: bg }).rgba)));
  assert.ok(contrastOf(renderHud(doc(4), { background: bg }).rgba, 90) > contrastOf(soft, 90), 'a larger radius blurs more');
  assert.throws(() => validateDoc({ elements: [{ type: 'panel', blur: -1 }] }), /blur must be a radius in px/);
});

test('U4: nine-slice keeps corners (also notched ones), stretches or tiles edges and middle, and tilts', () => {
  // a 32 x 32 source: red 8 px corners with a cut top-left corner, green edges striped every 4 px, blue middle
  const src = solid(32, 32, (x, y) => {
    if (x + y < 6) return [0, 0, 0, 0];
    const cx = x < 8 || x >= 24, cy = y < 8 || y >= 24;
    if (cx && cy) return [255, 0, 0, 255];
    if (cx || cy) return (cy ? x : y) % 8 < 4 ? [0, 255, 0, 255] : [0, 120, 0, 255];
    return [0, 0, 255, 255];
  });
  const out = nineSlice(src, 120, 60, [8, 8, 8, 8]);
  assert.deepEqual(px(out, 120, 0, 0), [0, 0, 0, 0], 'the notch (cut corner) stays cut');
  for (const [x, y] of [[6, 6], [115, 3], [3, 56], [116, 56]]) assert.deepEqual(px(out, 120, x, y), [255, 0, 0, 255], `corner kept at ${x},${y}`);
  assert.deepEqual(px(out, 120, 60, 30), [0, 0, 255, 255]);
  assert.equal(px(out, 120, 60, 3)[1] > 100 && px(out, 120, 60, 3)[0] === 0, true, 'top edge');
  // corners are not stretched: the red corner is 8 px wide in the result, not 8 * 120 / 32
  assert.deepEqual(px(out, 120, 7, 12)[0] > 200 ? 'red' : 'edge', 'edge');
  assert.ok(px(out, 120, 9, 3)[0] < 60, 'the corner ends at 8 px');
  const stripes = (o) => { let n = 0; for (let x = 9; x < 111; x++) if ((o[(3 * 120 + x) * 4 + 1] > 190) !== (o[(3 * 120 + x - 1) * 4 + 1] > 190)) n++; return n; };
  const tiled = nineSlice(src, 120, 60, [8, 8, 8, 8], 1, true);
  assert.ok(stripes(tiled) > stripes(out), `tile repeats the edge pattern (${stripes(tiled)} stripe edges against ${stripes(out)} stretched)`);
  assert.deepEqual(px(nineSlice(src, 120, 60, [8, 8, 8, 8], 1, false, false), 120, 60, 30), [0, 0, 0, 0], 'center:false leaves the middle open');
  assert.equal(sliceCoord(4, 120, 32, 8, 8, 1, false), 4);
  assert.equal(sliceCoord(116, 120, 32, 8, 8, 1, false), 28);
  // through the tool: a panel with slice draws the image, and a tilt projects it
  const e = new Engine({ home: tmp(), cwd: tmp() });
  fs.writeFileSync(path.join(e.exportDir, 'frame.png'), encodePNG(32, 32, src.data));
  e.run('hud_set', { name: 'ns', canvas: [640, 360], safe: [0, 0], elements: [{ id: 'p', type: 'panel', anchor: 'c', size: [300, 150], slice: { image: 'frame.png', insets: 8 } }] });
  const r = e.run('hud_render', { name: 'ns' }), im = decodePNG(fs.readFileSync(path.join(r.dir, r.files[0])));
  assert.deepEqual(px(im.data, 640, 320, 180), [0, 0, 255, 255]);
  assert.deepEqual(px(im.data, 640, 173, 108), [255, 0, 0, 255]);
  assert.deepEqual(px(im.data, 640, 170, 105), [0, 0, 0, 0]);
  assert.equal(r.warnings, undefined);
  e.run('hud_put', { name: 'ns', element: { id: 'p', type: 'panel', anchor: 'c', size: [300, 150], tilt: { y: 40 }, slice: { image: 'frame.png', insets: 8 } } });
  const t = decodePNG(fs.readFileSync(path.join(e.run('hud_render', { name: 'ns' }).dir, 'ns_640x360.png')));
  assert.deepEqual(px(t.data, 640, 320, 180), [0, 0, 255, 255]);
  assert.equal(px(t.data, 640, 165, 180)[3] + px(t.data, 640, 430, 180)[3], 0, 'the tilted panel is narrower (flat: x 170 to 470; tilted: 172 to 422)');
  const colH = (d, x) => { let n = 0; for (let y = 0; y < 360; y++) if (d[(y * 640 + x) * 4 + 3] > 128) n++; return n; };
  assert.ok(colH(t.data, 230) > colH(t.data, 410) + 10, `near edge ${colH(t.data, 230)} px tall, far edge ${colH(t.data, 410)} px`);
  // homography round trip
  const q = [[10, 10], [110, 20], [100, 90], [5, 70]], hm = homography(q), iv = inv3(hm);
  const fwd = (u, v) => { const d = hm[6] * u + hm[7] * v + hm[8]; return [(hm[0] * u + hm[1] * v + hm[2]) / d, (hm[3] * u + hm[4] * v + hm[5]) / d]; };
  assert.ok(near(fwd(1, 1), q[2], 1e-6) && near(fwd(0, 1), q[3], 1e-6));
  const back = (x, y) => { const d = iv[6] * x + iv[7] * y + iv[8]; return [(iv[0] * x + iv[1] * y + iv[2]) / d, (iv[3] * x + iv[4] * y + iv[5]) / d]; };
  assert.ok(near(back(...q[1]), [1, 0], 1e-6));
  e.run('hud_set', { name: 'bad', elements: [{ id: 'p', type: 'panel', size: [100, 60], slice: { image: 'nope.png', insets: 8 } }] });
  assert.match(e.run('hud_render', { name: 'bad' }).warnings.join(' '), /slice image of "p" "nope.png" not found/);
  assert.throws(() => validateDoc({ elements: [{ type: 'panel', slice: { image: 'a.png' } }] }), /slice.insets must be a number or \[top, right, bottom, left\]/);
});

// ---- U2 ----
test('U2: transitions: keyed properties with easing curves, render at time t, frames, strip, exported timeline', () => {
  const lin = easing('linear'), eo = easing('ease_out'), ei = easing('ease_in'), eio = easing('ease-in-out');
  assert.equal(lin(0.5), 0.5);
  assert.ok(eo(0.5) > 0.6 && ei(0.5) < 0.4 && Math.abs(eio(0.5) - 0.5) < 1e-6);
  for (const f of [eo, ei, eio, easing('spring'), easing('overshoot'), easing('cubic-bezier(0.2,0.8,0.2,1)'), easing([0.2, 0.8, 0.2, 1])]) { assert.ok(Math.abs(f(0)) < 1e-6); assert.ok(Math.abs(f(1) - 1) < 1e-6); }
  assert.equal(easing('steps(4)')(0.3), 0.25);
  assert.equal(easing('hold')(0.99), 0);
  let peak = 0; for (let i = 0; i <= 100; i++) peak = Math.max(peak, easing('spring')(i / 100));
  assert.ok(peak > 1.05 && peak < 1.5, `spring overshoots to ${peak.toFixed(3)}`);
  assert.ok(Math.max(...Array.from({ length: 101 }, (_, i) => easing('overshoot')(i / 100))) > 1.05);
  assert.equal(easing('wobble'), null);
  assert.equal(trackValue([[0, 0], [1, 10]], 0.25, 'opacity'), 2.5);
  assert.deepEqual(trackValue([[0, [0, 0]], [2, [100, 50], 'linear']], 1, 'at'), [50, 25]);
  assert.equal(trackValue([[0, '#ff0000'], [1, '#0000ff']], 0.5, 'color'), 'rgba(128,0,128,1)');
  assert.equal(trackValue([[0.2, 5], [1, 10]], 0, 'opacity'), 5, 'held before the first key');
  const doc = { canvas: [640, 360], safe: [0, 0], elements: [
    { id: 'p', type: 'panel', anchor: 'tl', at: [0, 100], size: [200, 80], cut: 0, anim: { at: [[0, [-200, 100]], [0.4, [40, 100], 'ease_out']], opacity: [[0, 0], [0.4, 1]], fill: [[0, '#102030'], [0.4, '#203040']], scale: [[0.4, 1], [0.6, 1.2, 'overshoot'], [0.8, 1]] } },
    { id: 'still', type: 'text', text: 'READY', anchor: 'br', at: [20, 20] }] };
  validateDoc(doc);
  assert.deepEqual(timelineOf(doc), { duration: 0.8, tracks: timelineOf(doc).tracks });
  assert.equal(timelineOf(doc).tracks.length, 4);
  const at = (t) => buildHud(doc, { time: t }).layout.all.find((n) => n.id === 'p').x;
  assert.equal(at(0), -200); assert.equal(at(0.4), 40); assert.equal(at(5), 40);
  assert.ok(at(0.2) > -80 + 1, `ease_out is past the midpoint at half time (x ${at(0.2).toFixed(1)})`);
  assert.equal(applyTime(doc, 0.2).elements[1], doc.elements[1], 'elements without anim are shared');
  assert.equal(buildHud(doc).layout.all.find((n) => n.id === 'p').x, 0, 'without time the layout is drawn as written');
  assert.equal(at(0.2), buildHud(doc, { time: 1.0, loop: true }).layout.all.find((n) => n.id === 'p').x, 'loop wraps the time');
  // the tool: frames + strip, deterministic
  const e = new Engine({ home: tmp(), cwd: tmp() });
  e.run('hud_set', { name: 'tr', ...doc });
  const r = e.run('hud_render', { name: 'tr', t: [0, 0.2, 0.4], bg: '#202020' });
  assert.deepEqual(r.files, ['tr_640x360_t0000.png', 'tr_640x360_t0200.png', 'tr_640x360_t0400.png', 'tr_640x360_strip.png']);
  assert.deepEqual(r.timeline, { duration_s: 0.8, tracks: 4 });
  const f = r.files.map((n) => fs.readFileSync(path.join(r.dir, n)));
  assert.equal(new Set(f.slice(0, 3).map(sha)).size, 3, 'the three frames differ');
  const strip = decodePNG(f[3]);
  assert.equal(strip.width, 1920);
  assert.deepEqual(px(strip.data, 1920, 640 * 2 + 100, 140), px(decodePNG(f[2]).data, 640, 100, 140));
  assert.equal(sha(fs.readFileSync(path.join(e.run('hud_render', { name: 'tr', t: [0, 0.2, 0.4], bg: '#202020' }).dir, r.files[3]))), sha(f[3]));
  assert.deepEqual(e.run('hud_render', { name: 'tr', t: 0.4 }).files, ['tr_640x360_t0400.png']);
  assert.throws(() => e.run('hud_render', { name: 'tr', t: 'soon' }), /t must be a time in seconds or a list/);
  // the exported layout carries the timeline and samples
  const x = e.run('hud_export', { name: 'tr', atlas: false, runtime: false });
  const lay = JSON.parse(fs.readFileSync(path.join(x.dir, x.layout), 'utf8'));
  assert.equal(lay.timeline.duration, 0.8);
  assert.equal(lay.timeline.tracks.length, 4);
  assert.equal(lay.timeline.samples.fps, 30);
  assert.equal(lay.timeline.samples.values['p.opacity'].length, 25);
  assert.equal(lay.timeline.samples.values['p.opacity'][12], 1);
  assert.equal(buildHud(lay, { time: 0.4 }).layout.all.find((n) => n.id === 'p').x, 40, 'the exported layout replays in the runtime');
  // errors name the fix
  assert.throws(() => validateDoc({ elements: [{ type: 'panel', anim: { opacity: [[0, 0], [0.3, 1, 'wobble']] } }] }), /unknown ease "wobble" \(eases: linear, ease, ease_in/);
  assert.throws(() => validateDoc({ elements: [{ type: 'panel', anim: { opacity: [[0.3, 0], [0.1, 1]] } }] }), /key times must increase/);
  assert.throws(() => validateDoc({ elements: [{ type: 'panel', anim: { wobble: [[0, 0]] } }] }), /anim cannot key "wobble"/);
});

// ---- U3 ----
test('U3: lower case, Latin-1 lower-case accents and symbols; existing glyphs unchanged; uncovered glyphs are named', () => {
  const OLD = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 .,:;!?-_+=/\\%()[]<>*\'"#|°@&·^~ÁÀÂÃÄÇÉÈÊËÍÎÏÑÓÔÕÖÚÙÛÜabcxyzéñ';
  assert.equal(sha(JSON.stringify([layoutLine(OLD, 24, { weight: 'bold', tracking: 0.04 }), layoutLine('AMMO 24/120', 17, { mono: true }), measure(OLD, 31)])), '3b7950e3b0076d2401351bbe3772016cdc09a03981886ddde04cc0f0fc78852f', 'the capital face draws the same strokes as before');
  // mixed case: every ASCII lower-case letter has its own glyph with an x-height of 4 of 6 rows
  for (const c of 'abcdefghijklmnopqrstuvwxyz') { const g = glyphFor(c, true); assert.ok(g && g.lines.length, c); assert.notDeepEqual(g.lines, glyphFor(c).lines, `${c} differs from its capital`); }
  const ys = (s) => layoutLine(s, 24, { mixed: true }).lines.flat().map((p) => p[1]);
  assert.equal(Math.min(...ys('acemnorsuvwxz')), 8, 'x-height letters start 2 rows below the cap line');
  assert.equal(Math.min(...ys('bdhkl')), 0);
  assert.equal(Math.max(...ys('gpqy')), 32, 'descenders go 2 rows below the baseline');
  assert.notEqual(measure('Signal low', 24, { mixed: true }), measure('SIGNAL LOW', 24));
  assert.equal(measure('abc', 24), measure('ABC', 24), 'default case mode is unchanged');
  assert.deepEqual(unsupported('àáâãäåçèéêëìíîïñòóôõöùúûüýÿøæß', true), []);
  assert.equal(glyphFor('é', true).marks.length, 1);
  assert.ok(glyphFor('é', true).marks[0].lines[0][0][1] > glyphFor('É').marks[0].lines[0][0][1], 'the accent sits lower over a lower-case letter');
  assert.deepEqual(glyphFor('í', true).dots, [], 'accented i is dotless');
  assert.deepEqual(unsupported('← → ↑ ↓ ° × ÷ ± • · … € £ ¥ ¢ $ { } ` ≤ ≥ ≠ ≈ ✓ ▲ ▼ – — « » ¿ ¡ Ø Æ Å µ'), []);
  assert.deepEqual(unsupported('Яω中', true), ['Я', 'ω', '中']);
  assert.match(COVERAGE, /not covered: Cyrillic, Greek, CJK/);
  // through the tool: mixed case draws differently, and an uncovered glyph is named in the reply
  const e = new Engine({ home: tmp(), cwd: tmp() });
  const els = [{ id: 't', type: 'text', text: 'Signal low → 40°', anchor: 'tl', at: [10, 10], size: 30 }];
  e.run('hud_set', { name: 'up', canvas: [640, 200], elements: els });
  e.run('hud_set', { name: 'mx', canvas: [640, 200], theme: { text: { case: 'mixed' } }, elements: els });
  const a = e.run('hud_render', { name: 'up' }), b = e.run('hud_render', { name: 'mx' });
  assert.notEqual(sha(fs.readFileSync(path.join(a.dir, a.files[0]))), sha(fs.readFileSync(path.join(b.dir, b.files[0]))));
  assert.match(a.hint, /case:"mixed"/);
  assert.equal(b.hint, undefined); assert.equal(b.warnings, undefined);
  e.run('hud_put', { name: 'mx', element: { id: 't', type: 'text', text: 'Zone Ж', anchor: 'tl', at: [10, 10] } });
  const w = e.run('hud_render', { name: 'mx' }).warnings.join(' ');
  assert.match(w, /cannot draw \(shown as boxes\): Ж/); assert.match(w, /not covered: Cyrillic/);
  assert.match(e.run('hud_check', { name: 'mx' }).findings.join(' '), /Ж/);
  assert.match(e.run('hud_guide', { name: 'mx', size: [640, 360] }).findings.join(' '), /warn font: the built-in font cannot draw: Ж/);
  assert.throws(() => validateDoc({ elements: [{ type: 'text', text: 'a', case: 'lower' }] }), /case must be "upper"/);
});

// ---- U5 ----
const B64 = {
  base: '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/2wBDAQUFBQcGBw4ICA4eFBEUHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh7/wAARCAAMABQDAREAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwCx8O/Buh3miyzalYCacXBVW8x1wu1TjAIHUmvO8QOMc1wGZRo4OtywcE2rRevNJdU3skb8K0qOLwjqzV2pNbvsv8xmq+FrWPW7qKxiSC3j2bVLE9VBPJyeua9DhvGY7OcujUqTTnrdvT7UktlbZF5zxbheHa0YVoyale3LZ7Jb3a7jk0DC42g+4ryczxVTB4mVCo9VbbzV/wBT7fIeJaWa4CGLopqMr2TtfRtdG107mpZWcHHyV6mPxNTXU/mrLa89NTZtrGBwB8y/Q14NHiHFZY5ukk+a29+l+zXc+kr5PRzhQVeTXLe1rdbd0+xr2thbpCq4LY7nrXxWbZvXx+LliKlk5W220SXVvsfoGSYSOWYKGFotuMb2vvq2+lu5/9k=',
  prog: '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/2wBDAQUFBQcGBw4ICA4eFBEUHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh7/wgARCAAMABQDAREAAhEBAxEB/8QAFwABAAMAAAAAAAAAAAAAAAAABAECA//EABgBAAMBAQAAAAAAAAAAAAAAAAIEBQYH/9oADAMBAAIQAxAAAAHRY6sFKltTXNWoUlxdB//EABsQAQACAgMAAAAAAAAAAAAAAAIAAwEEBRET/9oACAEBAAEFAuO06HTbqnF3hAMQjEIPX//EAB4RAAEEAgMBAAAAAAAAAAAAAAEAAgMEBTERElEh/9oACAEDAQE/AcU1ksXY+q5losc8B4P3xUMk21AJWaKrPKfTZc47nSpRCtCImaC//8QAIREAAQQBAwUAAAAAAAAAAAAAAwABAgQFBhFBEiFRYeH/2gAIAQIBAT8B1BmLQLLQDPZtvXl1jTHuV2lJ+/11ZLIJHhJHJJQyBa2/TyrduZyuSXK//8QAGxAAAgEFAAAAAAAAAAAAAAAAAQIRAAMSIFH/2gAIAQEABj8CJuJJy7TBBCjX/8QAGhABAAIDAQAAAAAAAAAAAAAAAQARITFRYf/aAAgBAQABPyHSXw2MUQLVSi/IY6nDF9IYm5//2gAMAwEAAgADAAAAEHvlP//EABsRAQACAwEBAAAAAAAAAAAAAAEAESExUUHR/9oACAEDAQE/EFZ2iNvD7HCC1YOg3adg/JZQ1eFPFPOzDzCCxlVV7XR5HcWyr3lXyuz/xAAcEQEAAgMBAQEAAAAAAAAAAAABESEAMUFRYcH/2gAIAQIBAT8QlwJUhXB0XQYDFvK1wNEaMYqyNfSf3L14qyNNzyfE9yHgYa1QHV8z/8QAGxABAQADAAMAAAAAAAAAAAAAAREAITFBYZH/2gAIAQEAAT8QASK0FRIIdXN5XInoXbXtycQ+zNXJYfByKGPL3P/Z',
  ll: 'UklGRmwAAABXRUJQVlA4TGAAAAAvE8ACALkuRPQ/dlH46H84VNW2DQkgkhAiiCaCWCL4f7MEM0QCEKonTrnhiGqCkWYCkFHHL4QAAmqiyKLsiAkIOkdoerxWugeaJ97AV0exHLA8goEuvep+VMDsp2Ufrg8=',
  lossy: 'UklGRsAAAABXRUJQVlA4ILQAAACQBQCdASoUAAwAPp0+mUgloyKhMAgAsBOJbACdMoRgCmAikDgAP1m60f9twMkB93ux0zkN4AD+wk7EDPLZ8seurrzqhRZMTfUwxxnA90WhgHEbCqdvR3/j+ZDcdLnzi4/TAUOsuAWELzhLb+Vdh0/xgDPNDO6jtxNokS9MsBO23isIy7RzQfpzLOrqxu8f1fuZb/dc07Z/IN+vq7B2Q9a2/014O/8rXA/fx/N/I82fwYFpgAA=',
};
// the 20 x 12 pattern the fixtures were made from
const pattern = () => solid(20, 12, (x, y) => (x >= 3 && x <= 9 && y >= 2 && y <= 7 ? [230, 180, 40, 255] : x >= 12 && x <= 17 && y >= 5 && y <= 10 ? [30, 200, 220, 255] : [40 + x * 9, 60 + y * 12, 200 - x * 5 - y * 4, 255]));

test('U5: screenshots may be JPEG (baseline and progressive) or lossless WebP; lossy WebP names the fix', () => {
  const src = pattern(), bin = (k) => Buffer.from(B64[k], 'base64');
  // lossless WebP: bit exact
  const ll = decodeWebP(bin('ll'));
  assert.equal(`${ll.width}x${ll.height}`, '20x12');
  assert.equal(sha(Buffer.from(ll.data)), sha(Buffer.from(src.data)));
  // progressive JPEG: the same coefficients as its baseline twin, so the same pixels; close to the source
  const pj = decodeJPEG(bin('prog')), bj = decodeJPEG(bin('base'));
  assert.equal(`${pj.width}x${pj.height}`, '20x12');
  let maxd = 0, err = 0;
  for (let i = 0; i < pj.data.length; i++) { maxd = Math.max(maxd, Math.abs(pj.data[i] - bj.data[i])); err += Math.abs(pj.data[i] - src.data[i]); }
  assert.ok(maxd <= 1, `progressive against baseline: max difference ${maxd}`);
  assert.ok(err / pj.data.length < 7, `mean error against the source ${(err / pj.data.length).toFixed(2)} of 255`);
  assert.equal(decodeImage(bin('prog')).width, 20);
  assert.equal(decodeImage(bin('ll')).height, 12);
  assert.throws(() => decodeWebP(bin('lossy')), /lossy WebP \(VP8\) is not read; lossless WebP is: save the image as PNG, JPEG or lossless WebP/);
  assert.throws(() => decodeImage(Buffer.from('nope')), /PNG or a baseline JPEG/);
  // the HUD tool reads them as backdrops and layers
  const e = new Engine({ home: tmp(), cwd: tmp() });
  for (const [k, f] of [['prog', 'shot.jpg'], ['ll', 'shot.webp'], ['lossy', 'lossy.webp']]) fs.writeFileSync(path.join(e.exportDir, f), bin(k));
  fs.writeFileSync(path.join(e.exportDir, 'text.png'), 'not an image');
  e.run('hud_set', { name: 'h', canvas: [320, 192], elements: [{ id: 'aim', type: 'crosshair', anchor: 'c' }] });
  for (const f of ['shot.jpg', 'shot.webp']) {
    const r = e.run('hud_render', { name: 'h', over: f }), im = decodePNG(fs.readFileSync(path.join(r.dir, r.files[0])));
    assert.ok(near(px(im.data, 320, 100, 80), [230, 180, 40, 255], 30), `${f} is the backdrop (${px(im.data, 320, 100, 80)})`);
    assert.equal(e.run('hud_check', { name: 'h', over: f }).name, 'h');
  }
  assert.ok(e.run('hud_guide', { over: 'shot.webp', size: [320, 192] }).file);
  assert.throws(() => e.run('hud_render', { name: 'h', over: 'lossy.webp' }), /over "lossy.webp": lossy WebP \(VP8\) is not read/);
  assert.throws(() => e.run('hud_render', { name: 'h', over: 'text.png' }), /is not a PNG, JPEG or WebP file/);
});

// ---- help and schema ----
test('Z2: the HUD help states the new call shapes; new arguments are declared', () => {
  const props = Object.keys(TOOLS.find((t) => t.name === 'art_hud').inputSchema.properties);
  for (const k of ['model', 't']) assert.ok(props.includes(k), k);
  const h = helpText({ topic: 'hud', section: 'elements,export,guide,limits' });
  for (const s of ['tilt:{x, y, fov', 'blur:', 'slice:{image', 'anim:{', 'case:"mixed"', 'model:"<model name>"', 't:[0, 0.15, 0.3]', 'lossless WebP', 'cubic-bezier']) assert.ok(h.includes(s), `help mentions ${s}`);
});
