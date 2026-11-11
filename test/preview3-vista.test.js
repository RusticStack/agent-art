// E7: scene.vista (the far view: clouds, skyline, traffic) is checked like the runtime checks it, stored with the scene,
// exported to the manifest and the glb (asset.extras.scene.vista) with the project's colours, sent to the three.js
// preview with env, and drawn there. The browser test skips without Playwright / Chromium, like preview3-env.test.js.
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
import { resolveVista, vistaLayout, vistaIntrusions } from '../src/preview3/vistapresets.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-e7-'));
after(() => closePreview());

const S = { style: 'smooth', unwrap: false };
function models(e) {
  e.run('model_create', { name: 'deck', ...S, class: 'structure', parts: [{ type: 'box', w: 20, h: 0.5, d: 20, color: '#dddddd' }] });
  e.run('model_create', { name: 'crate', ...S, parts: [{ type: 'box', w: 0.5, h: 0.5, d: 0.5, color: '#886644' }] });
}
const def = (scene, extra = {}) => ({ name: 'sc', ...S, overwrite: true, ...extra, scene: { ground: 'deck', ...scene }, parts: [{ type: 'model', model: 'deck', name: 'deck' }, { type: 'model', model: 'crate', at: [1, 0, 1], on: 'deck' }] });
const EYE = [{ label: 'eye', pos: [-8, 1.7, 9], look: [2, 2, -4], fov: 65 }];

class RecordingService {
  constructor() { this.jobs = []; }
  async render(glbs, opts) { this.jobs.push({ glbs, opts }); return { shots: opts.shots.map(() => ({ rgba: new Uint8Array(opts.width * opts.height * 4), drawn: 0 })), info: { kind: 'gpu' }, ao: 'off', ms: {} }; }
}

test('the Node vista module is a byte-identical copy of the runtime package\'s', () => {
  const a = fs.readFileSync(path.join(ROOT, 'packages', 'three', 'src', 'vistapresets.js'), 'utf8');
  const b = fs.readFileSync(path.join(ROOT, 'src', 'preview3', 'vistapresets.js'), 'utf8');
  assert.equal(b, a, 'copy packages/three/src/vistapresets.js to src/preview3/vistapresets.js');
});

test('scene.vista: checked with did-you-mean, stored with the scene seed, exported to the manifest and the glb; none = no block', () => {
  const e = new Engine({ home: tmp() });
  models(e);
  e.run('model_create', def({ seed: 4, vista: { traffic: false, skyline: { count: 30 } } }));
  const r = e.run('model_export', { name: 'sc', path: path.join(tmp(), 'sc.glb') });
  const want = { seed: 4, traffic: false, skyline: { count: 30 } };
  assert.deepEqual(JSON.parse(fs.readFileSync(r.scene_manifest, 'utf8')).vista, want);
  const extras = parseGLB(fs.readFileSync(r.file)).json.asset.extras.scene;
  assert.deepEqual(extras.vista, want, 'the runtime rebuilds it from asset.extras.scene.vista');
  // the round trip: what the glb carries resolves and lays out exactly as the description does
  const b = { min: [-10, -1, -10], max: [10, 1, 10] };
  assert.deepEqual(vistaLayout(resolveVista(extras.vista), b), vistaLayout(resolveVista(want), b));
  assert.deepEqual(vistaIntrusions(vistaLayout(resolveVista(extras.vista), b), b, 40), []);
  e.run('model_create', def({ vista: true }));
  const r2 = e.run('model_export', { name: 'sc', path: path.join(tmp(), 'sc2.glb') });
  assert.deepEqual(JSON.parse(fs.readFileSync(r2.scene_manifest, 'utf8')).vista, { seed: 1 });
  e.run('model_create', def({}));
  const r3 = e.run('model_export', { name: 'sc', path: path.join(tmp(), 'sc3.glb') });
  assert.equal('vista' in JSON.parse(fs.readFileSync(r3.scene_manifest, 'utf8')), false, 'additive: no block without scene.vista');
  assert.equal('vista' in parseGLB(fs.readFileSync(r3.file)).json.asset.extras.scene, false);
  assert.throws(() => e.run('model_create', def({ vista: { skylin: {} } })), /scene\.vista has no "skylin" \(did you mean "skyline"\?\)/);
  assert.throws(() => e.run('model_create', def({ vista: { clouds: { banks: -1 } } })), /scene\.vista\.clouds\.banks must be a number >= 0/);
  assert.throws(() => e.run('model_create', def({ vistas: true })), /vistas.*did you mean "vista"/);
});

test('a scene without a vista exports the same bytes with or without the vista code path (the block is additive)', () => {
  const e = new Engine({ home: tmp() });
  models(e);
  e.run('model_create', def({}));
  const a = fs.readFileSync(e.run('model_export', { name: 'sc', path: path.join(tmp(), 'a.glb') }).file);
  e.run('model_create', def({ vista: false }));
  const b = fs.readFileSync(e.run('model_export', { name: 'sc', path: path.join(tmp(), 'b.glb') }).file);
  assert.ok(a.equals(b), 'vista:false is the same as no vista');
});

test('in a styled project the skyline takes the project roles; explicit colours win', () => {
  const e = new Engine({ home: tmp() });
  e.run('project_create', { name: 'city', style: { roles: { base: '#f4f1ea', accent: '#ff7a33', glass: '#5fa8c8', secondary: '#3a4656' } } });
  models(e);
  e.run('model_create', def({ vista: { skyline: { colors: { glass: '#123456' } } } }, { project: 'city' }));
  const r = e.run('model_export', { name: 'sc', path: path.join(tmp(), 'p.glb') });
  const v = JSON.parse(fs.readFileSync(r.scene_manifest, 'utf8')).vista;
  assert.equal(v.skyline.colors.base, '#f4f1ea');
  assert.equal(v.skyline.colors.accent, '#ff7a33');
  assert.equal(v.skyline.colors.glass, '#123456');
});

test('the preview sends the vista with env (and the reply says so); without env a note says how to see it', async () => {
  const rec = new RecordingService(), old = setPreviewService(rec);
  try {
    const e = new Engine({ home: tmp() });
    models(e);
    e.run('model_create', def({ vista: { seed: 2 } }));
    const r = await e.run('model_preview', { name: 'sc', shots: ['eye'], size: 64, env: 'pink_dusk' });
    assert.deepEqual(rec.jobs[0].opts.vista, { seed: 2 });
    assert.match(r.vista, /scene\.vista/);
    await e.run('model_preview', { name: 'sc', views: EYE, size: 64, env: 'noon' });
    assert.deepEqual(rec.jobs[1].opts.vista, { seed: 2 }, 'free views draw it too');
    const n = await e.run('model_preview', { name: 'sc', shots: ['eye'], size: 64, renderer: 'three' });
    assert.equal(rec.jobs[2].opts.vista, undefined);
    assert.ok((n.notes || []).some((s) => /scene\.vista .* is drawn with env/.test(s)), JSON.stringify(n.notes));
    e.run('model_create', def({}));
    await e.run('model_preview', { name: 'sc', shots: ['eye'], size: 64, env: 'noon' });
    assert.equal(rec.jobs[3].opts.vista, undefined, 'no vista, no job field');
  } finally { setPreviewService(old); }
});

test('the help example runs as written: update {scene:{vista:true}} says so, the preview adds a "vista" shot looking out', async () => {
  const { TOPICS } = await import('../src/docs.js');
  const doc = TOPICS['3d'];
  const lines = doc.slice(doc.indexOf('Example (3 calls):')).split('\n').slice(1, 4).map((l) => JSON.parse(l.trim()));
  assert.deepEqual(lines.map((c) => c.action), ['create', 'update', 'preview']);
  const rec = new RecordingService(), old = setPreviewService(rec);
  try {
    const e = new Engine({ home: tmp() });
    const run = (c) => e.run(`model_${c.action}`, (({ action: _a, ...rest }) => rest)(c));
    await run(lines[0]);
    const u = await run(lines[1]);
    assert.match(u.vista, /far view set .* preview .*env/);
    const pv = await run(lines[2]);
    const job = rec.jobs.at(-1).opts;
    assert.ok(job.vista, 'the page job carries the vista');
    assert.ok(pv.views.some((v) => v.view === 'vista'), JSON.stringify(pv.views.map((v) => v.view)));
    assert.ok(pv.notes.some((n) => /shot "vista" added/.test(n)), JSON.stringify(pv.notes));
    // the vista camera stands inside the place's plan, at eye height, and looks outward (level)
    const cam = job.cams.at(-1);
    assert.ok(Math.hypot(cam.pos[0], cam.pos[2]) < 14 && Math.abs(cam.pos[1] - 1.7) < 0.01, JSON.stringify(cam.pos));
    assert.ok(Math.abs(cam.basis[2][1]) < 0.1, 'looks out, not down');
  } finally { setPreviewService(old); }
});

test('the reply says which views have the vista in frame; vista.tier reaches the page', async () => {
  class Echo extends RecordingService {
    async render(glbs, opts) { const r = await super.render(glbs, opts); return { ...r, vista: { skyline: 44, clouds: 25, traffic: 30, beacons: 20, triangles: 30000, drawCalls: 8, tier: opts.vista.tier ?? 'medium', reach: 1800 } }; }
  }
  const rec = new Echo(), old = setPreviewService(rec);
  try {
    const e = new Engine({ home: tmp() });
    models(e);
    e.run('model_create', def({ vista: { seed: 2, tier: 'low' } }));
    const down = [{ label: 'straight down', pos: [0, 60, 0.1], look: [0, 0, 0], fov: 40 }, { label: 'out', pos: [0, 1.7, 9], look: [0, 4, 300], fov: 70 }];
    const r = await e.run('model_preview', { name: 'sc', views: down, size: 64, env: 'noon' });
    assert.equal(rec.jobs[0].opts.vista.tier, 'low');
    assert.match(r.vista, /tier low/);
    assert.match(r.vista, /In frame: straight down 0 \(looks away from it\), out [1-9]/);
  } finally { setPreviewService(old); }
});

// ---------- with a browser ----------
let skip = null;
{
  const s = new RenderService({ idleMs: 60_000 });
  try { await s.start(); } catch (e) { skip = e instanceof PreviewError && e.unavailable ? `no browser for the three.js preview: ${e.message}` : null; if (!skip) throw e; }
  await s.close();
}

test('three preview with a vista: it draws (software GL is enough), the horizon changes, the model pixel count does not', { skip: skip || false }, async () => {
  // software GL (SwiftShader) on purpose: the machine without a GPU must draw it too
  const s = new RenderService({ env: { ...process.env, AGENT_ART_PREVIEW_BROWSER: 'swiftshader' } }), old = setPreviewService(s);
  try {
    const e = new Engine({ home: tmp() });
    models(e);
    const view = [{ label: 'out', pos: [0, 1.7, 9], look: [0, 4, 200], fov: 70 }];
    e.run('model_create', def({}));
    const a = await e.run('model_preview', { name: 'sc', views: view, size: 160, env: 'night' });
    e.run('model_create', def({ vista: { seed: 3 } }));
    const b = await e.run('model_preview', { name: 'sc', views: view, size: 160, env: 'night' });
    assert.match(b.renderer, /^three \(software GL/);
    assert.match(b.vista, /^\d+ structures, \d+ clouds/);
    assert.equal(a.views[0].pixels, b.views[0].pixels, 'the vista is left out of the model pixel count');
    const ia = decodePNG(Buffer.from(a.image)), ib = decodePNG(Buffer.from(b.image));
    let changed = 0;
    for (let i = 0; i < ia.data.length; i += 4) if (Math.abs(ia.data[i] - ib.data[i]) + Math.abs(ia.data[i + 1] - ib.data[i + 1]) + Math.abs(ia.data[i + 2] - ib.data[i + 2]) > 30) changed++;
    assert.ok(changed > 100, `the far view changed (${changed} px)`);
  } finally { await s.close(); setPreviewService(old); }
});
