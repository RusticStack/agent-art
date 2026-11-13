// X13 item 2: emissive pools. A small emissive lamp lights the wall next to it (a bounded glow light per emissive
// group; emissive:{glow_light:false} opts out), and a pool light gives a clear warm pool on a seat in a dark cavity
// while the cavity's far corner stays dark (falloff; falloff:0 = the old even fill), under the look's contrast 2.2.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { decodePNG } from '../src/png.js';
import { camOf } from '../src/model/formcam.js';
import { RenderService, PreviewError, setPreviewService, closePreview } from '../src/preview3/service.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-x13p-'));
const P8 = (x0, y0, z0, x1, y1, z1, p = '') => ({ [`${p}a`]: [x0, y0, z0], [`${p}b`]: [x1, y0, z0], [`${p}c`]: [x1, y1, z0], [`${p}d`]: [x0, y1, z0], [`${p}e`]: [x0, y0, z1], [`${p}f`]: [x1, y0, z1], [`${p}g`]: [x1, y1, z1], [`${p}h`]: [x0, y1, z1] });
const BOXF = (p = '') => [[`${p}a`, `${p}d`, `${p}c`, `${p}b`], [`${p}e`, `${p}f`, `${p}g`, `${p}h`], [`${p}a`, `${p}b`, `${p}f`, `${p}e`], [`${p}c`, `${p}d`, `${p}h`, `${p}g`], [`${p}a`, `${p}e`, `${p}h`, `${p}d`], [`${p}b`, `${p}c`, `${p}g`, `${p}f`]];
// a cabin 2 x 1.2 x 2 m with a roof and a front wall over its upper half: the inside is a dark cavity
const ROOM = { A: [-1, 0, -1], B: [-1, 0, 1], C: [1, 0, 1], D: [1, 0, -1], E: [-1, 1.2, -1], F: [-1, 1.2, 1], G: [1, 1.2, 1], I: [1, 1.2, -1], B2: [-1, 0.65, 1], C2: [1, 0.65, 1] };
const ROOMF = [['A', 'B', 'C', 'D'], ['E', 'I', 'G', 'F'], ['A', 'D', 'I', 'E'], ['A', 'E', 'F', 'B'], ['D', 'C', 'G', 'I'], ['B2', 'F', 'G', 'C2']];
const GREY = { lib: 'painted_metal', color: '#8a9096', wear: 0 };
const W = 320, H = 240, VIEW = { pos: [0.3, 0.55, 3.0], look: [0, 0.3, -0.4], fov: 42 };
const lum = (p) => 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2];
const r0 = (c) => c.map(Math.round);
function cabin(e, name, extra = []) {
  return e.run('model_form', { name, form: { points: { ...ROOM, ...P8(-0.6, 0, -0.75, -0.2, 0.4, -0.35, 's'), ...P8(1.15, 0, 0.1, 1.7, 0.8, 0.9, 'u'), ...P8(0.5, 0, -0.75, 0.7, 0.12, -0.63, 'l') }, masses: [
    { id: 'room', faces: ROOMF, thickness: 0.05, material: GREY }, { id: 'seat', faces: BOXF('s'), material: GREY }, { id: 'hull', faces: BOXF('u'), material: GREY }, ...extra] } });
}
async function shot(e, name, extra = {}) {
  const r = await e.run('model_preview', { name, renderer: 'three', views: [VIEW], size: [W, H], look: 'showroom', set: false, ...extra });
  const im = decodePNG(Buffer.from(r.image)), cam = camOf({ ...VIEW, size: [W, H] });
  return { r, at: (p3, s = 3) => { const q = cam.project(p3), c = [0, 0, 0]; let n = 0; for (let y = Math.round(q[1]) - s; y <= Math.round(q[1]) + s; y++) for (let x = Math.round(q[0]) - s; x <= Math.round(q[0]) + s; x++) { const i = (y * im.width + x) * 4; c[0] += im.data[i]; c[1] += im.data[i + 1]; c[2] += im.data[i + 2]; n++; } return c.map((v) => v / n); } };
}

const REQUIRE = /^(1|true|yes)$/i.test(process.env.AGENT_ART_PREVIEW_REQUIRE || '');
let skip = null;
{
  const s = new RenderService({ idleMs: 60_000 });
  try { await s.start(); } catch (err) { if (err instanceof PreviewError && err.unavailable && !REQUIRE) skip = `no browser for the three.js preview: ${err.message}`; else throw err; }
  await s.close();
}
test.after(() => closePreview());

test('X13 #2: a small emissive lamp lights the wall next to it in its own colour; glow_light:false opts out; the far corner is unchanged', { skip: skip || false, timeout: 240_000 }, async () => {
  const s = new RenderService(), old = setPreviewService(s);
  try {
    const e = new Engine({ home: tmp() });
    cabin(e, 'lit', [{ id: 'lamp', faces: BOXF('l'), material: { color: '#ff3020', emissive: { strength: 4 } } }]);
    cabin(e, 'off', [{ id: 'lamp', faces: BOXF('l'), material: { color: '#ff3020', emissive: { strength: 4, glow_light: false } } }]);
    const [lit, off] = [await shot(e, 'lit'), await shot(e, 'off')];
    const wall = [0.6, 0.25, -0.99], far = [-0.85, 0.9, -0.99];
    const nl = lit.at(wall), no = off.at(wall), fl = lit.at(far), fo = off.at(far);
    console.log(`wall by the lamp: glow ${r0(nl)} / off ${r0(no)}; far corner: glow ${r0(fl)} / off ${r0(fo)}`);
    assert.ok(lum(nl) > 2 * lum(no) + 10, `the lamp lights the wall next to it (${r0(nl)} vs ${r0(no)})`);
    assert.ok(nl[0] - no[0] > 3 * Math.abs(nl[2] - no[2]), `in the lamp's red (${r0(nl)} vs ${r0(no)})`);
    assert.ok(Math.abs(lum(fl) - lum(fo)) < 0.15 * lum(fo) + 3, `the far corner is unchanged (${r0(fl)} vs ${r0(fo)})`);
  } finally { setPreviewService(old); await s.close(); }
});

test('X13 #2: a pool light gives a clear warm pool on a seat in a dark cavity; the far corner stays dark (contrast 2.2)', { skip: skip || false, timeout: 240_000 }, async () => {
  const s = new RenderService(), old = setPreviewService(s);
  try {
    const e = new Engine({ home: tmp() });
    cabin(e, 'pit');
    const pool = { name: 'pool', kind: 'pool', at: [-0.4, 0.9, -0.15], aim: [-0.4, 0.3, -0.55] };
    const [none, lit, even] = [await shot(e, 'pit'), await shot(e, 'pit', { light: pool }), await shot(e, 'pit', { light: { ...pool, falloff: 0 } })];
    const seat = [-0.4, 0.4, -0.5], far = [0.8, 0.6, -0.99], hull = [1.42, 0.5, 0.9];
    const S = lit.at(seat, 2), S0 = none.at(seat, 2), Se = even.at(seat, 2), F = lit.at(far), F0 = none.at(far), Hl = lit.at(hull);
    console.log(`seat: pool ${r0(S)} (unlit ${r0(S0)}, falloff 0 ${r0(Se)}); far corner: pool ${r0(F)} (unlit ${r0(F0)}); hull outside ${r0(Hl)}; ${lit.r.light_range ?? ''}`);
    assert.ok(S[0] - S[2] > 30, `a warm pool on the seat (${r0(S)})`);
    assert.ok(lum(S) > 1.6 * lum(S0), `the pool lifts the seat (${r0(S)} vs unlit ${r0(S0)})`);
    assert.ok(lum(S) > 4 * lum(F), `the pool is clearly brighter than the cavity's far corner (${r0(S)} vs ${r0(F)})`);
    assert.ok(lum(S) > 1.2 * lum(Hl), `the pool reads against the hull outside (${r0(S)} vs ${r0(Hl)})`);
    assert.ok(lum(F) < lum(F0) * 1.3 + 4, `the far corner stays dark (${r0(F)} vs unlit ${r0(F0)})`);
    assert.ok(lum(S) > 1.5 * lum(Se), `clearer than the old even fill, falloff 0 (${r0(S)} vs ${r0(Se)})`);
  } finally { setPreviewService(old); await s.close(); }
});
