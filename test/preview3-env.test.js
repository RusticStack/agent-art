// E6: the env option of art_model preview (a time of day drawn by packages/three's environment), its software fallback
// (nearest mood, with a note), the four-times sheet, the scene export's environment block, and the presets copy that
// keeps Node and the runtime package on the same numbers. The browser tests skip without Playwright / Chromium, like
// preview3-browser.test.js; the rest runs everywhere (a recording service stands in for the browser).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Engine } from '../src/engine.js';
import { decodePNG } from '../src/png.js';
import { parseGLB } from '../src/gltfcheck.js';
import { RenderService, PreviewError, setPreviewService, closePreview } from '../src/preview3/service.js';
import { previewRenderer } from '../src/preview3/options.js';
import { envList, envSoftwareArgs, envWithPlaceOptions, envNightNote, TIMES } from '../src/preview3/env.js';
import { ENV_PRESETS } from '../src/preview3/envpresets.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-e6-'));
after(() => closePreview());

/** A small smooth place: a deck, a block, an emissive sign. */
function place(e, name = 'plaza') {
  e.run('model_create', { name, style: 'smooth', unwrap: false, parts: [
    { type: 'box', name: 'deck', w: 20, h: 0.5, d: 20, color: '#eeeeee' },
    { type: 'box', name: 'block', w: 3, h: 4, d: 3, at: [0, 0.5, 0], color: '#2bb3b1' },
    { type: 'box', name: 'sign', w: 3, h: 1, d: 0.2, at: [-5, 2, 4], color: '#101418', material: { emissive: { color: '#47e0ff', strength: 2 } } },
  ] });
}
const EYE = [{ label: 'eye', pos: [-8, 1.7, 9], look: [2, 2, -4], fov: 65 }];

/** A service stand-in that records the page jobs (no browser); blank shots. */
class RecordingService {
  constructor() { this.jobs = []; }
  async render(glbs, opts) { this.jobs.push({ glbs, opts }); return { shots: opts.shots.map(() => ({ rgba: new Uint8Array(opts.width * opts.height * 4), drawn: 0 })), info: { kind: 'gpu' }, ao: opts.ao ? 'on' : 'off', ms: {} }; }
}

test('the Node presets are a byte-identical copy of the runtime package\'s', () => {
  const a = fs.readFileSync(path.join(ROOT, 'packages', 'three', 'src', 'envpresets.js'), 'utf8');
  const b = fs.readFileSync(path.join(ROOT, 'src', 'preview3', 'envpresets.js'), 'utf8');
  assert.equal(b, a, 'copy packages/three/src/envpresets.js to src/preview3/envpresets.js');
});

test('env values: a name, "times", a list, overrides; unknown names and fields are errors that name the valid ones', () => {
  assert.deepEqual(envList('times').map((e) => e.name), TIMES);
  assert.deepEqual(envList(['night', { preset: 'noon', sun: { elevation: 30 } }]).map((e) => e.label), ['night', 'noon*']);
  assert.equal(envList({ time: 18.5 })[0].name, 'time 18.5');
  assert.equal(envList(undefined), null);
  assert.throws(() => envList('pink_dask'), /did you mean "pink_dusk"/);
  assert.throws(() => envList({ preset: 'noon', haze: { thick: 1 } }), /haze has no "thick"/);
  assert.throws(() => envList([]), /env is empty/);
  assert.throws(() => envList(['noon', 'noon', 'noon', 'noon', 'noon', 'noon', 'noon']), /at most 6/);
  // the place options steer the preset: sky -> sky gradient, fog -> haze (metres from model units)
  const [m] = envWithPlaceOptions(envList('pink_dusk'), { sky: { top: '#112233' }, fog: { color: '#ffffff', density: 0.01 / 32, start: 64 } }, 32);
  assert.equal(m.params.sky.zenith, '#112233');
  assert.equal(m.params.sky.horizon, ENV_PRESETS.pink_dusk.sky.horizon);
  assert.deepEqual([m.params.haze.color, +m.params.haze.density.toFixed(6), m.params.haze.start], ['#ffffff', 0.01, 2]);
  // the software mapping: sky, fog (per model unit) and mood from the preset
  const s = envSoftwareArgs({ name: 'x', env: 'night' }, envList('night')[0], 32);
  assert.equal(s.env, undefined);
  assert.deepEqual(s.sky, { top: ENV_PRESETS.night.sky.zenith, horizon: ENV_PRESETS.night.sky.horizon, ground: ENV_PRESETS.night.sky.ground });
  assert.equal(s.fog.density, ENV_PRESETS.night.haze.density / 32);
  assert.equal(s.mood.key.color, ENV_PRESETS.night.sun.color);
});

test('review 7: mood steers the preset in three.js (key -> sun, ambient -> fill, mood.sky -> sky); the call\'s own sky wins', () => {
  const mood = { key: { dir: [0, 1, 1], color: '#ffaa66', strength: 1.2 }, ambient: 0.4, ambient_color: '#334466', fill: { color: '#221133' }, sky: { top: '#000011', horizon: '#ff8844' } };
  const [m] = envWithPlaceOptions(envList('noon'), { mood }, 32);
  assert.equal(m.params.sun.color, '#ffaa66');
  assert.equal(m.params.sun.elevation, 45);
  assert.equal(m.params.sun.azimuth, 0);
  assert.equal(m.params.sun.intensity, 2.4);
  assert.deepEqual([m.params.ambient.intensity, m.params.ambient.sky, m.params.ambient.ground], [0.6, '#334466', '#221133']);
  assert.deepEqual([m.params.sky.zenith, m.params.sky.horizon], ['#000011', '#ff8844']);
  assert.equal(m.label, 'noon*');
  const [w] = envWithPlaceOptions(envList('noon'), { mood, sky: { top: '#123456' } }, 32);
  assert.equal(w.params.sky.zenith, '#123456', 'the place sky option wins over mood.sky');
  assert.equal(w.params.sky.horizon, ENV_PRESETS.noon.sky.horizon);
  assert.equal(envWithPlaceOptions(envList('noon'), { mood: 'dusk' }, 32)[0].label, 'noon', 'a named mood leaves the preset alone');
});

test('review 10: a night env over a place with no emissive material says so; with one, or by day, it does not', async () => {
  class Counting extends RecordingService {
    constructor(n) { super(); this.n = n; }
    async render(glbs, opts) { return { ...(await super.render(glbs, opts)), emissive: this.n }; }
  }
  for (const [n, env, want] of [[0, 'night', true], [2, 'night', false], [0, 'noon', false], [0, 'times', true]]) {
    const old = setPreviewService(new Counting(n));
    try {
      const e = new Engine({ home: tmp() });
      place(e);
      const r = await e.run('model_preview', { name: 'plaza', views: EYE, size: 64, env });
      assert.equal((r.notes || []).some((s) => s === envNightNote), want, `${env} with ${n} emissive: ${JSON.stringify(r.notes)}`);
    } finally { setPreviewService(old); }
  }
});

test('env picks the three.js preview by default; without env nothing changes', () => {
  assert.equal(previewRenderer({ name: 'p' }, {}), 'software');
  assert.equal(previewRenderer({ name: 'p' }, { env: 'noon' }), 'three');
  assert.equal(previewRenderer({ name: 'p' }, { env: 'noon', renderer: 'software' }), 'software');
  assert.equal(previewRenderer({ name: 'p', style: 'smooth' }, {}), 'three');
});

test('env on the page job: shots x environments, a column per time of day, the env specs instead of fog, the reply names the preset', async () => {
  const rec = new RecordingService(), old = setPreviewService(rec);
  try {
    const e = new Engine({ home: tmp() });
    place(e);
    const one = await e.run('model_preview', { name: 'plaza', views: EYE, size: 96, env: 'pink_dusk' });
    assert.equal(one.env, 'pink dusk');
    assert.deepEqual(rec.jobs[0].opts.envs, [{ preset: 'pink_dusk' }]);
    assert.deepEqual(rec.jobs[0].opts.shots, [[0, 0, 0]]);
    assert.equal(rec.jobs[0].opts.catcher, true);   // not a place preview: a shadow catcher under the model
    const four = await e.run('model_preview', { name: 'plaza', views: [...EYE, 'iso'], size: 96, env: 'times' });
    assert.deepEqual(four.env, ['noon', 'golden hour', 'pink dusk', 'night']);
    const job = rec.jobs[1].opts;
    assert.deepEqual(job.envs, TIMES.map((p) => ({ preset: p })));
    assert.deepEqual(job.shots, [[0, 0, 0], [0, 0, 1], [0, 0, 2], [0, 0, 3], [0, 1, 0], [0, 1, 1], [0, 1, 2], [0, 1, 3]]);
    const img = decodePNG(Buffer.from(four.image));
    const single = decodePNG(Buffer.from(one.image));
    assert.ok(img.width >= 4 * 96 && img.width < 5 * 96 + 64, `four columns (${img.width} px)`);
    assert.ok(img.height > 2 * 96 && single.width < 2 * 96, `two rows; one env = one tile (${img.height}, ${single.width})`);
    // a place preview: fog and the lighting rig give way to the environment, and the reply says so
    const pl = await e.run('model_preview', { name: 'plaza', shots: ['eye'], size: 96, env: { preset: 'night', emissive: 3 }, fog: { color: '#223344', density: 0.004 } });
    const pj = rec.jobs[2].opts;
    assert.equal(pj.fog, undefined);
    assert.equal(pj.envs[0].haze.color, '#223344');
    assert.equal(pj.envs[0].emissive, 3);
    assert.match(pl.lighting, /^env night\*/);
    assert.equal(pl.env, 'night*');
  } finally { setPreviewService(old); }
});

test('env without a browser (AGENT_ART_PREVIEW_BROWSER=none): the software preview draws the nearest mood and says so', async () => {
  const old = setPreviewService(new RenderService({ env: { AGENT_ART_PREVIEW_BROWSER: 'none' } }));
  try {
    const e = new Engine({ home: tmp() });
    place(e);
    const r = await e.run('model_preview', { name: 'plaza', views: EYE, size: 96, env: 'pink_dusk' });
    assert.match(r.renderer, /^software \(browser off/);
    assert.equal(r.env, 'pink dusk');
    assert.ok(r.notes.some((n) => /nearest mood/.test(n) && /renderer:"three"/.test(n)), JSON.stringify(r.notes));
    const img = decodePNG(Buffer.from(r.image));
    // the dusk sky is behind the model: the top row is pinkish, not the dark sheet background
    const top = [0, 1, 2].map((k) => img.data[(16 * img.width + Math.floor(img.width / 2)) * 4 + k]);
    assert.ok(top[0] > 120 && top[0] > top[2] - 40, `sky colour at the top ${top}`);
    const both = await e.run('model_preview', { name: 'plaza', views: EYE, size: 96, env: ['noon', 'night'] });
    assert.ok(decodePNG(Buffer.from(both.image)).height > 2 * 96, 'one software sheet per env, stacked');
    const sw = await e.run('model_preview', { name: 'plaza', views: EYE, size: 96, env: 'night', renderer: 'software' });
    assert.equal(sw.renderer, 'software');
    assert.ok(sw.notes.some((n) => /nearest mood/.test(n)));
  } finally { await closePreview(); setPreviewService(old); }
});

test('scene export: scene.environment goes into the manifest and the glb (asset.extras.scene.environment); a bad one is an error', () => {
  const e = new Engine({ home: tmp() });
  const S = { style: 'smooth', unwrap: false };
  e.run('model_create', { name: 'deck', ...S, class: 'structure', parts: [{ type: 'box', w: 20, h: 0.5, d: 20, color: '#dddddd' }] });
  e.run('model_create', { name: 'crate', ...S, parts: [{ type: 'box', w: 0.5, h: 0.5, d: 0.5, color: '#886644' }] });
  const def = (environment) => ({ name: 'sc', ...S, overwrite: true, scene: { ground: 'deck', ...(environment ? { environment } : {}) }, parts: [{ type: 'model', model: 'deck', name: 'deck' }, { type: 'model', model: 'crate', at: [1, 0, 1], on: 'deck' }] });
  e.run('model_create', def({ preset: 'pink_dusk', sun: { elevation: 6 } }));
  const r = e.run('model_export', { name: 'sc', path: path.join(tmp(), 'sc.glb') });
  const m = JSON.parse(fs.readFileSync(r.scene_manifest, 'utf8'));
  assert.deepEqual(m.environment, { preset: 'pink_dusk', sun: { elevation: 6 } });
  assert.deepEqual(parseGLB(fs.readFileSync(r.file)).json.asset.extras.scene.environment, { preset: 'pink_dusk', sun: { elevation: 6 } });
  e.run('model_create', def('night'));
  const r2 = e.run('model_export', { name: 'sc', path: path.join(tmp(), 'sc2.glb') });
  assert.deepEqual(JSON.parse(fs.readFileSync(r2.scene_manifest, 'utf8')).environment, { preset: 'night' });
  e.run('model_create', def(null));
  const r3 = e.run('model_export', { name: 'sc', path: path.join(tmp(), 'sc3.glb') });
  assert.equal('environment' in JSON.parse(fs.readFileSync(r3.scene_manifest, 'utf8')), false, 'additive: no block without scene.environment');
  assert.throws(() => e.run('model_create', def({ preset: 'twilight' })), /scene\.environment: unknown environment preset "twilight"/);
});

// ---------- with a browser ----------
let skip = null;
{
  const s = new RenderService({ idleMs: 60_000 });
  try { await s.start(); } catch (e) { skip = e instanceof PreviewError && e.unavailable ? `no browser for the three.js preview: ${e.message}` : null; if (!skip) throw e; }
  await s.close();
}

test('three preview with env: the four-times sheet differs per column, the sky fills the frame, pixels count the model only', { skip: skip || false }, async () => {
  const s = new RenderService(), old = setPreviewService(s);
  try {
    const e = new Engine({ home: tmp() });
    place(e);
    const r = await e.run('model_preview', { name: 'plaza', views: EYE, size: 128, env: 'times' });
    assert.match(r.renderer, /^three \(/);
    assert.deepEqual(r.env, ['noon', 'golden hour', 'pink dusk', 'night']);
    const img = decodePNG(Buffer.from(r.image));
    const tileW = Math.floor(img.width / 4);
    const meanTop = (k) => { const s0 = [0, 0, 0]; let n = 0; for (let y = 6; y < 20; y++) for (let x = k * tileW + 20; x < k * tileW + tileW - 20; x++) { const i = (y * img.width + x) * 4; s0[0] += img.data[i]; s0[1] += img.data[i + 1]; s0[2] += img.data[i + 2]; n++; } return s0.map((v) => v / n); };
    const skies = [0, 1, 2, 3].map(meanTop);
    const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    assert.ok(skies[0][2] > skies[0][0], `noon sky is blue ${skies[0]}`);
    assert.ok(lum(skies[3]) < lum(skies[0]) - 60, `night sky is dark ${skies[3]} vs ${skies[0]}`);
    assert.ok(skies[2][0] > skies[2][1], `pink dusk sky leans red ${skies[2]}`);
    for (const v of r.views) assert.ok(v.pixels > 1000 && v.pixels < 128 * 128 * 0.9, `pixels count the model, not the sky (${v.pixels})`);
  } finally { await s.close(); setPreviewService(old); }
});
