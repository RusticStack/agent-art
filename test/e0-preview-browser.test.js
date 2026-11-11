// E0: seeing a place, through the real headless browser (the three.js page: Fog, the scale figure as an extra glb, fixed
// cameras without a ground catcher, the plan overlay). Skips only for an expected absence (no Playwright / Chromium, or
// AGENT_ART_PREVIEW_BROWSER=none), like preview3-browser.test.js; the options and the job sent to the page are covered
// without a browser in e0-preview.test.js.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { decodePNG } from '../src/png.js';
import { RenderService, PreviewError, setPreviewService, closePreview } from '../src/preview3/service.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-e0b-'));
const REQUIRE = /^(1|true|yes)$/i.test(process.env.AGENT_ART_PREVIEW_REQUIRE || '');
let skip = null, probeError = null;
{
  const s = new RenderService({ idleMs: 60_000 });
  try { await s.start(); } catch (e) {
    if (e instanceof PreviewError && e.unavailable && !REQUIRE) skip = `no browser for the three.js preview: ${e.message}`;
    else probeError = e;
  }
  await s.close();
}
after(() => closePreview());
const skipRest = skip || (probeError ? 'the preview did not start (see the first test)' : false);

test('the preview browser starts (E0)', { skip: skip || false }, () => {
  if (probeError) assert.fail(`the three.js preview did not start: ${probeError.message}`);
});

const posts = [];
for (let x = -900; x <= 900; x += 100) for (const z of [-620, 620]) posts.push({ type: 'box', w: 4, h: 40, d: 4, at: [x, 0, z], color: '#8c8f94' });
const plaza = (e) => e.run('model_create', {
  name: 'plaza', unwrap: false,
  parts: [
    { type: 'box', w: 1920, h: 24, d: 1280, at: [0, -24, 0], color: '#d9d6cf' },
    { type: 'box', w: 120, h: 900, d: 120, at: [700, 0, -400], color: '#6a8fa8' },
    { type: 'box', w: 90, h: 90, d: 90, at: [-200, 0, -300], color: '#c97a4a' },
    { type: 'box', w: 60000, h: 40, d: 60000, at: [0, -4200, 0], color: '#fbe6ea' },
    ...posts,
  ],
});

test('three preview of a place: eye, plan and aerial with fog and a figure, in one call', { skip: skipRest, timeout: 120_000 }, async () => {
  const s = new RenderService();
  const old = setPreviewService(s);
  try {
    const e = new Engine({ home: tmp() });
    plaza(e);
    const a = { name: 'plaza', renderer: 'three', shots: ['eye', 'plan', 'aerial'], fog: { color: '#f3c3bd', start: 640, end: 6400 }, size: 160 };
    const r = await e.run('model_preview', { ...a, figure: true });
    assert.match(r.renderer, /^three \((GPU|software GL)(, retried)?\)$/);
    assert.equal(r.shots.length, 5, 'eye x 3, plan, aerial');
    assert.ok(r.views.every((v) => v.pixels > 800), `every shot has drawn pixels: ${r.views.map((v) => v.pixels)}`);
    const img = decodePNG(Buffer.from(r.image));
    assert.ok(img.width >= 160 * 3);
    const plain = await e.run('model_preview', { ...a });
    assert.notEqual(Buffer.from(r.image).toString('base64'), Buffer.from(plain.image).toString('base64'), 'the figure changes the picture');
    // fog: the picture contains the fog colour (distance haze) somewhere
    let hazy = 0;
    for (let i = 0; i < img.data.length; i += 4) if (Math.abs(img.data[i] - 243) < 14 && Math.abs(img.data[i + 1] - 195) < 14 && Math.abs(img.data[i + 2] - 189) < 14) hazy++;
    assert.ok(hazy > 200, `fog colour shows in the shots (${hazy} px)`);
  } finally { setPreviewService(old); await s.close(); }
});

test('three preview of a roofed hangar: the eyes stand inside, plan and aerial come from the cut model (review fixes)', { skip: skipRest, timeout: 120_000 }, async () => {
  const s = new RenderService();
  const old = setPreviewService(s);
  try {
    const e = new Engine({ home: tmp() });
    const bx = (w, h, d, at, name, texture = '#9aa3ab') => ({ type: 'box', w, h, d, at, texture, name });
    e.run('model_create', { name: 'hangar', style: 'smooth', unwrap: false, parts: [
      bx(30, 0.3, 20, [0, -0.3, 0], 'floor', '#7d838a'), bx(30, 8, 0.4, [0, 0, -10], 'wall_n'), bx(0.4, 8, 20, [-15, 0, 0], 'wall_w'), bx(0.4, 8, 20, [15, 0, 0], 'wall_e'),
      bx(10, 8, 0.4, [-10, 0, 10], 'wall_s1'), bx(10, 8, 0.4, [10, 0, 10], 'wall_s2'), bx(30.4, 0.4, 20.4, [0, 8, 0], 'roof', '#5c6168'), bx(9, 2.5, 5, [-3, 0.5, -2], 'ship', '#c9cfd6'),
    ] });
    const r = await e.run('model_preview', { name: 'hangar', renderer: 'three', shots: ['eye', 'plan', 'aerial'], size: 128 });
    assert.match(r.renderer, /^three/);
    assert.ok(r.shots.filter((x) => x.shot === 'eye').every((x) => Math.abs(x.pos[1] - 1.7) < 0.05), 'eyes 1.7 m over the floor, not on the roof');
    assert.match(r.section, /cut at 1\.7 m/);
    assert.match(r.lighting, /exterior_day/);
    assert.ok(r.views.every((v) => v.pixels > 800), `every shot has drawn pixels: ${r.views.map((v) => v.pixels)}`);
    const roofOnly = await e.run('model_preview', { name: 'hangar', renderer: 'three', shots: ['eye', 'plan', 'aerial'], cut: false, size: 128 });
    assert.notEqual(Buffer.from(r.image).toString('base64'), Buffer.from(roofOnly.image).toString('base64'), 'cut:false keeps the roof in the plan and the aerial');
  } finally { setPreviewService(old); await s.close(); }
});
