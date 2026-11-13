// INT5: FM2 (form surface) with X2 (whole-model overlay, fitted cameras): the overlay paints the materials the
// preview shows, the turntable swings a fitted camera (with a set / look), {fit} views are metres.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { encodePNG, decodePNG } from '../src/png.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-int5-'));
const P8 = (x0, y0, z0, x1, y1, z1, p = '') => ({ [`${p}a`]: [x0, y0, z0], [`${p}b`]: [x1, y0, z0], [`${p}c`]: [x1, y1, z0], [`${p}d`]: [x0, y1, z0], [`${p}e`]: [x0, y0, z1], [`${p}f`]: [x1, y0, z1], [`${p}g`]: [x1, y1, z1], [`${p}h`]: [x0, y1, z1] });
const BOXF = (p = '') => [[`${p}a`, `${p}b`, `${p}c`, `${p}d`], [`${p}e`, `${p}f`, `${p}g`, `${p}h`], [`${p}a`, `${p}b`, `${p}f`, `${p}e`], [`${p}c`, `${p}d`, `${p}h`, `${p}g`], [`${p}a`, `${p}e`, `${p}h`, `${p}d`], [`${p}b`, `${p}c`, `${p}g`, `${p}f`]];
/** A flat grey reference image (w x h) written to dir. */
function grey(dir, w = 200, h = 150, v = 90) {
  const d = new Uint8Array(w * h * 4);
  for (let i = 0; i < d.length; i += 4) d.set([v, v, v, 255], i);
  const file = path.join(dir, 'ref.png');
  fs.writeFileSync(file, encodePNG(w, h, d));
  return file;
}
const CAM = { pos: [0, 0.6, 3], look: [0, 0.2, 0], fov: 30 };
const centre = (png) => { const im = decodePNG(png), q = (Math.floor(im.height / 2) * im.width + Math.floor(im.width / 2)) * 4; return [im.data[q], im.data[q + 1], im.data[q + 2]]; };

test('INT5 #1: the overlay paints glass see-through and emissive glowing like the preview; materials:false keeps the grey', () => {
  const dir = tmp(), e = new Engine({ home: dir }), image = grey(dir);
  const mk = (name, mat) => e.run('model_form', { name, form: { points: P8(-0.3, 0, -0.3, 0.3, 0.4, 0.3), cameras: { ref: { image, ...CAM } }, masses: [{ id: 'b', faces: BOXF(), material: mat }] } });
  mk('lit', 'lamp');
  mk('pane', 'glass');
  mk('worn', { lib: 'painted_metal', color: '#c4782c', edges: 0.6, grime: 0.4 });
  const ov = (name, extra = {}) => e.run('model_form', { name, overlay: { cam: 'ref', labels: false, wire: false, diff: false, ...extra } });
  const lit = ov('lit'), litGrey = ov('lit', { materials: false });
  assert.ok(lit.overlay_drew.emissive_tris > 0, JSON.stringify(lit.overlay_drew));
  assert.equal(litGrey.overlay_drew.materials, false);
  const [a, b] = [centre(lit.image), centre(litGrey.image)];
  assert.ok(a[0] + a[1] + a[2] > b[0] + b[1] + b[2] + 60, `the lamp glows in the overlay (${a} vs grey ${b})`);
  assert.ok(a[0] > a[2] + 20, `in its own warm colour (${a})`);
  const pane = ov('pane'), paneGrey = ov('pane', { materials: false });
  assert.ok(pane.overlay_drew.glass_tris > 0, JSON.stringify(pane.overlay_drew));
  const [g, h] = [centre(pane.image), centre(paneGrey.image)];
  const off = (c) => Math.abs(c[0] - 90) + Math.abs(c[1] - 90) + Math.abs(c[2] - 90);
  assert.ok(off(g) < off(h), `the photo shows through glass (${g}) more than through the grey model (${h})`);
  assert.ok(g[2] > g[0], `glass is tinted its own blue (${g})`);
  const worn = centre(ov('worn').image);
  assert.ok(worn[0] > worn[2] + 15, `a painted form mass shows its paint colour (${worn})`);
  assert.match(lit.legend, /glass see-through, emissive glowing/);
});

test('INT5 #1: the turntable swings a fitted camera (its size, set and look kept); a {fit} view is metres like a typed camera', () => {
  const dir = tmp(), e = new Engine({ home: dir }), image = grey(dir, 160, 100);
  e.run('model_form', { name: 'tt', form: { points: P8(-0.5, 0, -0.8, 0.5, 0.5, 0.8), cameras: { ref: { image, ...CAM } }, masses: [{ id: 'body', faces: BOXF(), material: 'painted_metal', wear: 0.4 }] } });
  // {fit:"ref"} = the same pixels as the camera typed in metres at the image size (it was a blank frame on smooth models)
  const fit = e.run('model_preview', { name: 'tt', view: { fit: 'ref' }, renderer: 'software' });
  const typed = e.run('model_preview', { name: 'tt', view: CAM, size: [160, 100], renderer: 'software' });
  assert.ok(Buffer.compare(fit.image, typed.image) === 0, 'a fitted view frames like the typed camera');
  const im = decodePNG(fit.image);
  let drawn = 0; for (let i = 0; i < im.data.length; i += 4) if (Math.abs(im.data[i] - im.data[0]) + Math.abs(im.data[i + 2] - im.data[2]) > 30) drawn++;
  assert.ok(drawn > 500, `the model is in the frame (${drawn} px)`);
  // the turntable round the fitted camera: 0 deg is the camera itself, the others swing about its look point
  const tt = e.run('model_preview', { name: 'tt', views: 'turntable:4', view: { fit: 'ref' }, set: 'hangar_floor', look: 'hangar', renderer: 'software' });
  assert.equal(tt.views.length, 4);
  assert.deepEqual(tt.views.map((v) => v.view ?? v.label), ['0 deg', '90 deg', '180 deg', '270 deg']);
  const tt0 = e.run('model_preview', { name: 'tt', views: 'turntable:3', view: CAM, renderer: 'software' });
  assert.equal(tt0.views.length, 3);
  // a set / look with no camera: perspective views (an orthographic view shows no set)
  const ts = e.run('model_preview', { name: 'tt', views: 'turntable:3', set: 'hangar_floor', renderer: 'software' });
  assert.equal(ts.views.length, 3);
  assert.ok(ts.image && tt.image && tt0.image);
});

test('INT5 #3: the facade check leaves parts thin by design alone (glass pane, hologram, wire frame, ground:true mat, decals, other builders) and still names a bare sheet', () => {
  const e = new Engine({ home: tmp() });
  const box = { id: 'body', faces: BOXF(), material: 'painted_metal' };
  const pts = { ...P8(-0.5, 0, -0.5, 0.5, 0.4, 0.5), q0: [-0.4, 0.5, 0.6], q1: [0.4, 0.5, 0.6], q2: [0.4, 0.9, 0.6], q3: [-0.4, 0.9, 0.6], m0: [-2, -0.01, -2], m1: [2, -0.01, -2], m2: [2, -0.01, 2], m3: [-2, -0.01, 2] };
  const Q = [['q0', 'q1', 'q2', 'q3']];
  const cases = {
    glass: [box, { id: 'pane', faces: Q, material: 'glass' }],
    tinted: [box, { id: 'pane', faces: Q, material: { lib: 'tinted_glass' } }],
    holo: [box, { id: 'hud', faces: Q, holo: true }],
    wire: [box, { id: 'frame', faces: Q, wire: { r: 0.01, only: true } }],
    ground: [box, { id: 'mat', faces: [['m0', 'm1', 'm2', 'm3']], ground: true }],
    decal: [{ ...box, decals: [{ face: 'body.f1', text: 'SAFE STEP' }] }],
  };
  for (const [k, masses] of Object.entries(cases)) {
    const f = e.run('model_form', { name: `f_${k}`, form: { points: pts, masses } }).facade;
    assert.ok(!f.warning && !f.panels, `${k}: no facade warning (${JSON.stringify(f)})`);
    assert.equal(f.open_masses, 0, k);
    if (k !== 'decal') assert.match(f.exempt[0], /\((glass|holo|wire|ground)\)$/, k);
  }
  // a bare sheet is still a facade
  const bare = e.run('model_form', { name: 'f_bare', form: { points: pts, masses: [box, { id: 'sheet', faces: Q }] } }).facade;
  assert.deepEqual(bare.panels, ['sheet']);
  assert.match(bare.warning, /a facade/);
  // parts from other builders (a bp_decal, a glass plane) never enter the form's check
  e.run('model_create', { name: 'mixed', style: 'smooth', class: 'hero_prop', parts: [
    { type: 'plane', size: [1, 1], at: [0, 0.7, 0.7], glass: true },
    { type: 'bp_decal', plane: 'xy', size: [0.4, 0.2], px: [64, 32], shapes: [], text: [{ s: 'A1', box: [0, 0, 1, 1] }], at: [0, 0.2, 0.52] },
  ] });
  const mixed = e.run('model_form', { name: 'mixed', form: { points: pts, masses: [box] } }).facade;
  assert.ok(!mixed.warning && !mixed.panels && mixed.open_masses === 0, JSON.stringify(mixed));
});

// INT5 + X3: the hot-spot cap (a surface at most 3) must not take away an interior's warm pool: peak:false keeps it
import { camOf } from '../src/model/formcam.js';
import { RenderService, PreviewError, setPreviewService, closePreview } from '../src/preview3/service.js';
const REQUIRE = /^(1|true|yes)$/i.test(process.env.AGENT_ART_PREVIEW_REQUIRE || '');
let skipB = null;
{
  const s = new RenderService({ idleMs: 60_000 });
  try { await s.start(); } catch (err) { if (err instanceof PreviewError && err.unavailable && !REQUIRE) skipB = `no browser for the three.js preview: ${err.message}`; else throw err; }
  await s.close();
}
test.after(() => closePreview());
test('INT5 + X3: a tub with emissive lamps and a point light inside shows a clear warm pool with peak:false (the cap alone leaves a faint tint)', { skip: skipB || false, timeout: 180_000 }, async () => {
  const s = new RenderService(), old = setPreviewService(s);
  try {
    const e = new Engine({ home: tmp() });
    const rim = { r0: [-1, 1, -1], r1: [1, 1, -1], r2: [1, 1, 1], r3: [-1, 1, 1] };
    const r = e.run('model_form', { name: 'pit', form: { points: { ...rim, ...P8(-0.9, 0.8, -0.95, -0.7, 0.9, -0.85, 'l'), ...P8(0.7, 0.8, -0.95, 0.9, 0.9, -0.85, 'k') }, masses: [
      { id: 'tub', tub: { rim: ['r0', 'r1', 'r2', 'r3'], depth: 0.9, wall: 0.06 }, material: { lib: 'painted_metal', color: '#8a9096' } },
      { id: 'lamp1', faces: BOXF('l'), material: 'lamp' }, { id: 'lamp2', faces: BOXF('k'), material: 'lamp' }] } });
    assert.equal(r.facade.open_masses, 0);
    const W = 320, H = 240, CAM2 = { pos: [0, 3.2, 2.2], look: [0, 0.2, 0], fov: 45 };
    // X9: env contrast 1 = the light balance this test was written for (the looks' default 2.2 raises the key a little and
    // the warm floor clips at 250, which narrows the warmth gap it measures by a level or two)
    const base = { name: 'pit', renderer: 'three', set: false, views: [CAM2], size: [W, H], env: { preset: 'showroom', contrast: 1 } };
    const L = { name: 'pool', kind: 'point', at: [0, 0.55, 0], color: '#ff9a40', range: 1.5 };
    const q = camOf({ ...CAM2, size: [W, H] }).project([0, 0.12, 0]);
    const floor = async (light) => {
      const x = await e.run('model_preview', { ...base, light });
      const img = decodePNG(Buffer.from(x.image));
      let R = 0, G = 0, B = 0, n = 0;
      for (let y = Math.round(q[1]) - 12; y <= Math.round(q[1]) + 12; y++) for (let x2 = Math.round(q[0]) - 12; x2 <= Math.round(q[0]) + 12; x2++) { const i = (y * W + x2) * 4; R += img.data[i]; G += img.data[i + 1]; B += img.data[i + 2]; n++; }
      return { c: [R / n, G / n, B / n], capped: x.light_capped };
    };
    const off = await floor({ ...L, intensity: 0 }), capped = await floor({ ...L, intensity: 30 }), pool = await floor({ ...L, intensity: 6, peak: false });
    const sum = (c) => c[0] + c[1] + c[2];
    assert.match(capped.capped ?? '', /pool: intensity 30 ->/, 'the default caps a light this close to the walls');
    assert.equal(pool.capped, undefined, 'peak:false is not capped');
    assert.ok(pool.c[0] - pool.c[2] > 30, `a warm pool on the floor (${pool.c.map(Math.round)})`);
    assert.ok(sum(pool.c) > sum(off.c) + 120, `clearly brighter than the unlit floor (${pool.c.map(Math.round)} vs ${off.c.map(Math.round)})`);
    assert.ok(pool.c[0] - pool.c[2] > capped.c[0] - capped.c[2] + 15, `warmer than the capped light (${pool.c.map(Math.round)} vs ${capped.c.map(Math.round)})`);
  } finally { setPreviewService(old); await s.close(); }
});