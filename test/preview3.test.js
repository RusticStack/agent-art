// P0.3 three.js preview, the parts that need no browser: the renderer choice (one default function), option mapping,
// camera fitting, the page's request answers, and the fallback when the browser is unavailable (forced off here, so
// these run the same on every machine). The real-browser tests are in preview3-browser.test.js.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Engine } from '../src/engine.js';
import { decodePNG } from '../src/png.js';
import { defaultPreviewRenderer, previewRenderer, softwareOnly, threeOptions, threeSize, shotImage, LIGHTINGS, THREE_MAX } from '../src/preview3/options.js';
import { viewCameras, frameCamera, boundsOf } from '../src/preview3/cameras.js';
import { pageAssets, answer, ORIGIN } from '../src/preview3/page.js';
import { RenderService, PreviewError, loadPlaywright, launchLadder, setPreviewService, closePreview, INSTALL_HINT } from '../src/preview3/service.js';
import { renderViews } from '../src/raster3d.js';
import { restKey } from '../src/preview3/model.js';
import { modelDefs } from '../src/modelops.js';
import { parseGLB } from '../src/gltfcheck.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-p03-'));
const crate = (e) => e.run('model_create', { name: 'crate', parts: [{ type: 'box', w: 32, h: 32, d: 32, color: '#8a5a32', bevel: 2 }] });
after(() => closePreview());

test('default renderer: one function decides; smooth-style models three, everything else software', () => {
  assert.equal(defaultPreviewRenderer({ name: 'a', parts: [] }), 'software');
  assert.equal(defaultPreviewRenderer({ name: 'a', style: 'pixel' }), 'software');
  // P0.1: smooth-style models default to the three.js preview (pixel stays software, byte-identical)
  assert.equal(defaultPreviewRenderer({ name: 'a', style: 'smooth' }), 'three');
  assert.equal(defaultPreviewRenderer(undefined), 'software');
  // no renderer argument = the default function; explicit names win; anything else is an error naming both
  for (const def of [{ style: 'pixel' }, { style: 'smooth' }]) {
    assert.equal(previewRenderer(def, {}), defaultPreviewRenderer(def));
    assert.equal(previewRenderer(def, { renderer: 'software' }), 'software');
    assert.equal(previewRenderer(def, { renderer: 'three' }), 'three');
  }
  assert.throws(() => previewRenderer({}, { renderer: 'webgpu' }), /renderer must be "three" .* or "software"/);
});

test('three options: lighting rigs, ao, background, size clamp; software-only options are named', () => {
  assert.deepEqual(threeOptions({}), { lighting: 'studio', ao: true, background: null });
  assert.deepEqual(threeOptions({ lighting: 'interior', ao: false, background: '#20232a' }), { lighting: 'interior', ao: false, background: [32, 35, 42] });
  assert.equal(threeOptions({ ao: { samples: 8 } }).ao, true, 'an AO object (software bake options) still means AO on');
  assert.equal(threeOptions({ background: 'transparent' }).background, null);
  assert.deepEqual(LIGHTINGS, ['studio', 'exterior_day', 'interior']);
  assert.throws(() => threeOptions({ lighting: 'moon' }), /lighting must be one of studio, exterior_day, interior/);
  assert.throws(() => threeOptions({ background: 'nope' }), /Unknown color/);
  assert.equal(threeSize(undefined, 192), 192);
  assert.equal(threeSize(4096, 192), THREE_MAX);
  assert.equal(threeSize(8, 192), 32);
  assert.equal(threeSize(1500, 192), 1500, 'above the software 1024 cap');
  assert.equal(softwareOnly({ channel: 'normal' }), 'channel views are software-only');
  assert.equal(softwareOnly({ mood: true }), 'mood lighting is software-only');
  assert.equal(softwareOnly({ views: ['iso'], ao: true, lod: 1, pose: 'x', clip: 'y', damage: 'd' }), null);
});

test('shot images: rows flipped, premultiplied alpha undone, or composited over the background', () => {
  // 1 x 2 image, bottom-up: row 0 (bottom) = half-covered red (premultiplied 100,0,0,128), row 1 (top) = empty
  const px = Buffer.from([100, 0, 0, 128, 0, 0, 0, 0]);
  const straight = shotImage(px, 1, 2);
  assert.deepEqual([...straight.data], [0, 0, 0, 0, 199, 0, 0, 128]);
  const over = shotImage(px.toString('base64'), 1, 2, [32, 35, 42]);
  assert.deepEqual([...over.data], [32, 35, 42, 255, Math.round(100 + 32 * (127 / 255)), Math.round(35 * (127 / 255)), Math.round(42 * (127 / 255)), 255]);
});

test('cameras: the software framing (shared ortho scale, labels, game perspective, placed fp camera) in model units', () => {
  // a 64 x 32 x 32 px box at scale 32
  const pos = [];
  for (const x of [-32, 32]) for (const y of [0, 32]) for (const z of [-16, 16]) pos.push(x, y, z);
  const groups = [{ pos }];
  const b = boundsOf(groups);
  assert.deepEqual(b.center, [0, 16, 0]);
  const { cams, labels } = viewCameras(groups, ['game', 'front', 'side', 'top', 'iso', 'fp'], 192, 32);
  assert.deepEqual(labels.map((l) => l.label), ['game', 'front', 'side', 'top', 'iso', 'fp']);
  assert.deepEqual(labels.map((l) => l.sub), ['38 DEG PERSP', null, null, null, 'ORTHO 3/4', '60 DEG EYE'], 'the software sheet labels');
  const soft = renderViews([{ pos, nrm: new Float32Array(pos.length), uv: new Float32Array(pos.length / 3 * 2), idx: [0, 1, 2], tex: { width: 1, height: 1, data: new Uint8ClampedArray([255, 255, 255, 255]) } }], { views: ['game', 'front', 'side', 'top', 'iso'], size: 192 });
  assert.deepEqual(labels.slice(0, 5).map((l) => l.label), soft.views.map((v) => v.view), 'same labels in the same order as renderViews');
  const ortho = cams.filter((c) => c.type === 'ortho');
  assert.equal(ortho.length, 4);
  const spans = ortho.map((c) => +(c.right - c.left).toFixed(6));
  assert.ok(spans.every((s) => s === spans[0]), `one scale for every ortho view: ${spans}`);
  // the widest ortho view (iso here) fills the frame minus the 6 % margins; the 2-unit front view then has room to spare
  assert.ok(spans[0] > 2 / (1 - (2 * 12) / 192) && spans[0] < 4, `shared span ${spans[0]}`);
  const solo = viewCameras(groups, ['front'], 192, 32).cams[0];
  assert.ok(Math.abs((solo.right - solo.left) - 2 / (1 - (2 * 12) / 192)) < 1e-6, 'front alone: exactly the box plus margins');
  const game = cams[0];
  assert.equal(game.type, 'persp');
  assert.ok(game.fov > 1 && game.fov < 60 && Array.isArray(game.offset));
  assert.deepEqual(cams[5].pos, [0, 0, 0], 'fp: the eye at the model origin');
  assert.deepEqual(cams[5].basis[2], [0, 0, 1], 'fp: looking down -Z');
  assert.equal(cams[5].fov, 60);
  assert.equal(cams[5].fixed, true, 'placed cameras show no ground');
  // a clip sheet camera fitted to points: ortho side view with the makeCamera margin
  const side = frameCamera('side', 100, 100, [[-32, 0, -16], [32, 32, 16]], 32).cam;
  assert.equal(side.type, 'ortho');
  const m = Math.max(2, Math.round(100 * 0.06));
  assert.ok(Math.abs((side.right - side.left) - (1 / ((100 - 2 * m) / 32)) * 100 / 32) < 1e-9);
  assert.throws(() => boundsOf([{ pos: [] }]), /no triangles/);
});

test('page requests: only the preview origin, no path escapes, job .glb files from memory', () => {
  const assets = pageAssets({ AGENT_ART_PREVIEW_PAGE: 'source' });
  assert.equal(assets.mode, 'source', assets.error);
  assert.match(assets.html, /type="importmap"/);
  const glbs = new Map([['abc/0.glb', Buffer.from('glTF')]]);
  assert.equal(answer(assets, glbs, 'https://example.com/x.js').status, 403);
  assert.equal(answer(assets, glbs, `${ORIGIN}/index.html`).status, 200);
  assert.equal(answer(assets, glbs, `${ORIGIN}/app/page.js`).status, 200);
  assert.equal(answer(assets, glbs, `${ORIGIN}/pkg/index.js`).status, 200);
  assert.equal(answer(assets, glbs, `${ORIGIN}/m/three/build/three.module.js`).status, 200);
  assert.equal(answer(assets, glbs, `${ORIGIN}/app/..%2F..%2Fpackage.json`).status, 404);
  assert.equal(answer(assets, glbs, `${ORIGIN}/pkg/../../../package.json`).status, 404);
  const g = answer(assets, glbs, `${ORIGIN}/glb/abc/0.glb`);
  assert.equal(g.status, 200); assert.equal(g.contentType, 'model/gltf-binary');
  assert.equal(answer(assets, glbs, `${ORIGIN}/glb/abc/1.glb`).status, 404);
  assert.equal(answer(assets, glbs, `${ORIGIN}/app/%E0%A4%A`).status, 400, 'malformed percent-encoding: 400, not a throw');
  const bundle = pageAssets({ AGENT_ART_PREVIEW_PAGE: 'bundle' });
  if (bundle.error) assert.match(bundle.error, /npm run build:ui/);
  else assert.match(bundle.html, /\/dist\/page\.js/);
});

test('browser resolution: off by env, the ladder (hardware first, SwiftShader last), forced rungs', () => {
  assert.throws(() => loadPlaywright({ AGENT_ART_PREVIEW_BROWSER: 'none' }), (e) => e instanceof PreviewError && /browser off/.test(e.message) && e.unavailable);
  // an explicit AGENT_ART_PLAYWRIGHT that does not load is reported (a failure, not "not installed"), never replaced by another install
  const bad = path.join(tmp(), 'no-playwright-here');
  assert.throws(() => loadPlaywright({ AGENT_ART_PLAYWRIGHT: bad }), (e) => e instanceof PreviewError && e.message.startsWith(`AGENT_ART_PLAYWRIGHT=${bad} is not a Playwright install`) && !e.unavailable);
  assert.throws(() => loadPlaywright({ AGENT_ART_PLAYWRIGHT: 'node:path' }), /is not a Playwright install \(it has no chromium export\)/);
  assert.deepEqual(launchLadder('').map((r) => r.name), ['hardware', 'gpu-shell', 'swiftshader']);
  assert.equal(launchLadder('').at(0).opts.channel, 'chromium');
  assert.deepEqual(launchLadder('swiftshader').map((r) => r.name), ['swiftshader']);
  assert.ok(launchLadder('swiftshader')[0].opts.args.includes('--use-gl=swiftshader'));
  assert.deepEqual(launchLadder('hardware').map((r) => r.name), ['hardware', 'gpu-shell']);
  assert.ok(launchLadder('', 'win32')[1].opts.args.includes('--use-angle=d3d11'));
  assert.ok(!launchLadder('', 'linux')[1].opts.args.includes('--use-angle=d3d11'));
  assert.match(INSTALL_HINT, /npx playwright install chromium/);
});

test('fallback: with the browser unavailable, renderer:"three" returns the software image and a one-line note', async () => {
  const old = setPreviewService(new RenderService({ env: { AGENT_ART_PREVIEW_BROWSER: 'none' } }));
  try {
    const e = new Engine({ home: tmp() });
    crate(e);
    const soft = e.run('model_preview', { name: 'crate' });
    assert.equal(soft.renderer, 'software', 'the reply always names the renderer');
    for (const a of [{}, { views: ['iso'], size: 256 }]) {
      const r = await e.run('model_preview', { name: 'crate', renderer: 'three', ...a });
      const s = e.run('model_preview', { name: 'crate', renderer: 'software', ...a });
      assert.ok(Buffer.from(r.image).equals(Buffer.from(s.image)), 'the software image, byte for byte');
      assert.equal(r.renderer, 'software (browser off (AGENT_ART_PREVIEW_BROWSER=none))');
      assert.ok(!r.renderer.includes('\n') && r.renderer.length < 120, 'one short line');
      assert.deepEqual(r.views, s.views);
    }
    // a wrong AGENT_ART_PLAYWRIGHT is said in the note
    const bad = path.join(tmp(), 'nowhere');
    setPreviewService(new RenderService({ env: { AGENT_ART_PLAYWRIGHT: bad } }));
    const w = await e.run('model_preview', { name: 'crate', renderer: 'three' });
    assert.ok(w.renderer.startsWith(`software (AGENT_ART_PLAYWRIGHT=${bad} is not a Playwright install`), w.renderer);
    // software-only options fall back with their own note even when a browser exists
    const ch = await e.run('model_preview', { name: 'crate', renderer: 'three', channel: 'normal' });
    assert.equal(ch.renderer, 'software (channel views are software-only)');
    assert.ok(ch.image);
    // bad three options are errors, not fallbacks
    await assert.rejects(async () => e.run('model_preview', { name: 'crate', renderer: 'three', lighting: 'moon' }), /lighting must be one of/);
    await assert.rejects(async () => e.run('model_preview', { name: 'crate', renderer: 'opengl' }), /renderer must be/);
  } finally { await closePreview(); setPreviewService(old); }
});

test('rest-model cache key: changes with pixel edits, a deleted and recreated canvas, a trash restore and a geometry edit', () => {
  const e = new Engine({ home: tmp() });
  const h = { models: modelDefs };
  const paint = (c) => { e.run('create', { name: 'skin', width: 16, height: 16 }); e.run('draw', { canvas: 'skin', commands: [{ op: 'rect', x: 0, y: 0, w: 16, h: 16, color: c }] }); };
  paint('#2040ff');
  e.run('model_create', { name: 'm', unwrap: false, parts: [{ type: 'box', w: 32, h: 32, d: 32, texture: 'skin' }] });
  const key = () => restKey(e, modelDefs(e).get('m'), {}, h);
  const seen = new Set();
  const fresh = (what) => { const k = key(); assert.ok(!seen.has(k), `${what}: a new key`); seen.add(k); };
  fresh('start');
  assert.ok(seen.has(key()), 'unchanged: the same key');
  e.run('draw', { canvas: 'skin', commands: [{ op: 'rect', x: 0, y: 0, w: 4, h: 4, color: '#ffff00' }] });
  fresh('pixel edit');
  const t = e.run('delete', { canvas: 'skin' });
  paint('#2040ff');   // same name, same number of edits, same pixels even
  e.run('draw', { canvas: 'skin', commands: [{ op: 'rect', x: 0, y: 0, w: 4, h: 4, color: '#ffff00' }] });
  fresh('deleted and recreated');
  e.run('delete', { canvas: 'skin' });
  e.run('cleanup_restore', { ids: [t.trash] });
  fresh('restored from the trash');
  e.run('model_update', { name: 'm', set: { 0: { w: 40 } } });
  fresh('geometry edit');
});

test('pixel default: preview without renderer is the software image (sync, as before), renderer:"software" is the same bytes', () => {
  const e = new Engine({ home: tmp() });
  crate(e);
  for (const a of [{}, { views: ['game'], size: 384 }, { ao: true }]) {
    const d = e.run('model_preview', { name: 'crate', ...a });
    assert.ok(!(d instanceof Promise), 'the software path stays synchronous');
    const s = e.run('model_preview', { name: 'crate', renderer: 'software', ...a });
    assert.ok(Buffer.from(d.image).equals(Buffer.from(s.image)));
    const img = decodePNG(Buffer.from(d.image));
    assert.ok(img.width > 0);
  }
});

// ---------- P0.1 x P0.3: smooth models preview with three.js by default ----------
/** A service stand-in that records what the preview sends to the page (no browser): glbs and cameras; blank shots. */
class RecordingService {
  constructor() { this.jobs = []; }
  async render(glbs, opts) { this.jobs.push({ glbs, opts }); return { shots: opts.shots.map(() => ({ rgba: new Uint8Array(opts.width * opts.height * 4), drawn: 0 })), info: { kind: 'gpu' }, ao: opts.ao ? 'on' : 'off', ms: {} }; }
}
const r4 = (x) => (Array.isArray(x) ? x.map(r4) : typeof x === 'number' ? +x.toFixed(4) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, r4(v)])) : x);
/** Positions of every mesh primitive in a glb (world units = metres), rounded and sorted. */
function glbPositions(buf) {
  const g = parseGLB(buf), out = [];
  for (const m of g.json.meshes) for (const p of m.primitives) { const P = g.accessor(p.attributes.POSITION); for (let i = 0; i < P.length; i += 3) out.push([P[i], P[i + 1], P[i + 2]].map((v) => v.toFixed(4)).join(',')); }
  return { pos: out.sort().join(';'), json: g.json };
}

test('smooth default renderer: the three preview gets the pixel twin\'s geometry and cameras in metres, smooth extras and LINEAR samplers', async () => {
  const runs = {};
  for (const [lab, smooth] of [['pixel', false], ['smooth', true]]) {
    const rec = new RecordingService(), old = setPreviewService(rec);
    try {
      const e = new Engine({ home: tmp() });
      e.run('create', { name: 'tex', width: 16, height: 16 });
      e.run('draw', { canvas: 'tex', commands: [{ op: 'rect', x: 0, y: 0, w: 16, h: 16, color: '#8a5a32' }, { op: 'rect', x: 4, y: 4, w: 8, h: 8, color: '#d0b080' }] });
      const k = smooth ? 1 / 32 : 1;
      e.run('model_create', { name: 'm', unwrap: false, ...(smooth ? { style: 'smooth', texel_density: 32 } : {}), parts: [{ type: 'box', name: 'body', w: 40 * k, h: 30 * k, d: 20 * k, texture: 'tex' }, { type: 'box', name: 'lid', parent: 'body', w: 40 * k, h: 4 * k, d: 20 * k, at: [0, 30 * k, 0], texture: 'tex' }], poses: { up: { parts: { lid: { at: [0, 6 * k, 0] } } } } });
      const three = smooth ? {} : { renderer: 'three' }; // smooth: the default
      const replies = [
        await e.run('model_preview', { name: 'm', views: ['iso', 'front'], size: 96, ...three }),
        await e.run('model_preview', { name: 'm', pose: 'up', views: ['side'], size: 96, ...three }),
        await e.run('model_preview', { name: 'm', parts: { lid: { at: [0, 4 * k, 0] } }, view: { pos: [60 * k, 50 * k, 120 * k], look: [0, 15 * k, 0] }, size: 96, ...three }),
      ];
      for (const r of replies) assert.match(r.renderer, /^three \(GPU\)$/, `${lab}: ${r.renderer}`);
      runs[lab] = rec.jobs.map((j) => ({ cams: r4(j.opts.cams), glbs: j.glbs.map(glbPositions) }));
    } finally { setPreviewService(old); }
  }
  assert.equal(runs.smooth.length, 3);
  for (const [i, job] of runs.smooth.entries()) {
    assert.deepEqual(job.cams, runs.pixel[i].cams, `job ${i}: cameras (metres) match the pixel twin`);
    job.glbs.forEach((g, j) => {
      assert.equal(g.pos, runs.pixel[i].glbs[j].pos, `job ${i} glb ${j}: geometry matches the pixel twin`);
      assert.equal(g.json.asset.extras.style, 'smooth');
      assert.equal(g.json.asset.extras.units, 'metres');
      assert.equal(g.json.asset.extras.texel_density, 32);
      assert.deepEqual([g.json.samplers[0].magFilter, g.json.samplers[0].minFilter], [9729, 9987], 'LINEAR / LINEAR_MIPMAP_LINEAR');
      const px = runs.pixel[i].glbs[j].json;
      assert.equal(px.asset.extras.style, undefined);
      assert.deepEqual([px.samplers[0].magFilter, px.samplers[0].minFilter], [9728, 9728], 'pixel stays NEAREST');
    });
  }
});

test('smooth default renderer: with the browser off the preview falls back to the software image with a note', async () => {
  const old = setPreviewService(new RenderService({ env: { AGENT_ART_PREVIEW_BROWSER: 'none' } }));
  try {
    const e = new Engine({ home: tmp() });
    e.run('model_create', { name: 's', unwrap: false, style: 'smooth', parts: [{ type: 'box', w: 0.5, h: 0.5, d: 0.5, color: '#8a5a32' }] });
    const r = await e.run('model_preview', { name: 's' });
    assert.equal(r.renderer, 'software (browser off (AGENT_ART_PREVIEW_BROWSER=none))');
    const s = e.run('model_preview', { name: 's', renderer: 'software' });
    assert.equal(s.renderer, 'software');
    assert.ok(Buffer.from(r.image).equals(Buffer.from(s.image)), 'the software image, byte for byte');
    // a pixel model is untouched: sync software preview, no note
    crate(e);
    const p = e.run('model_preview', { name: 'crate' });
    assert.equal(p.renderer, 'software');
    assert.ok(!(p instanceof Promise));
  } finally { await closePreview(); setPreviewService(old); }
});
