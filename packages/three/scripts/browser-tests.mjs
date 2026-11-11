// Real-browser tests of the package (software GL), the ones a unit test with a fake renderer cannot do: pixels after a
// context loss, node-material output, shadows, determinism across fresh browser launches, the example page.
//   node packages/three/scripts/browser-tests.mjs [--only <scenario>] [--log-json out.json]
// Not part of `npm test` (it needs a Playwright browser): `npm run test:three:browser`. Exit 0 when every check passes.
import fs from 'node:fs';
import { boxGlb, launch, serve } from './harness.mjs';

const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null;
const jsonPerf = process.argv.includes('--perf-json') ? process.argv[process.argv.indexOf('--perf-json') + 1] : null;
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : '  ' + JSON.stringify(detail)}`); };
const near = (a, b, tol) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= tol);

const glbs = {
  '/__box.glb': boxGlb(),
  '/__linear.glb': boxGlb({ texture: 'linear' }),
  '/__nearest.glb': boxGlb({ texture: 'nearest' }),
};
// a plant exported by Agent Art with wind:true (E4), when the repository's tool is next to the package
try {
  const fs2 = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const { Engine } = await import('../../../src/engine.js');
  const home = fs2.mkdtempSync(path.join(os.tmpdir(), 'aa3-wind-'));
  const e = new Engine({ home });
  e.run('model_create', { name: 'tree', style: 'smooth', parts: [{ type: 'tree', kind: 'blossom', h: 5, seed: 2 }] });
  e.run('model_create', { name: 'grove', style: 'smooth', scene: { seed: 1 }, parts: [{ type: 'scatter', model: 'tree', within: [[-12, -12], [12, -12], [12, 12], [-12, 12]], count: 12, seed: 3 }] });
  const r = e.run('model_export', { name: 'grove', wind: true, path: path.join(home, 'grove.glb') });
  glbs['/__grove.glb'] = fs2.readFileSync(r.file);
  fs2.rmSync(home, { recursive: true, force: true });
} catch (err) { console.log(`(no exported plant glb: ${String(err?.message ?? err).slice(0, 120)})`); }
const srv = await serve(glbs);
const base = `http://127.0.0.1:${srv.port}`;
const browsers = [];

async function page(b) {
  const p = await b.newPage({ viewport: { width: 800, height: 600 } });
  const errors = [];
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await p.goto(`${base}/packages/three/test/browser/page.html`);
  await p.waitForFunction(() => window.labReady === true, null, { timeout: 30_000 });
  return Object.assign(p, { errors });
}
const run = (p, name, arg) => p.evaluate(([n, a]) => window.lab.scenarios[n](a), [name, arg]);
const want = (name) => !only || only === name;

try {
  const b = await launch({ gpu: process.argv.includes('--gpu') }); browsers.push(b);

  if (want('contextLoss')) {
    for (const rig of ['studio', 'exterior_day', 'interior']) for (const [label, o] of [['no postfx', { postfx: false }], ['postfx + AO', { postfx: true, ao: true }], ['postfx, no AO', { postfx: true, ao: false }]]) {
      const p = await page(b);
      const r = await run(p, 'contextLoss', { rig, ...o });
      check(`context loss: ${rig}, ${label}: the picture comes back unchanged`, r.lost && r.diff.max <= 2, r);
      await p.close();
    }
  }

  if (want('background')) {
    const p = await page(b);
    const r = await run(p, 'background');
    check('background: without PostFX the clear colour is drawn as is', near(r.plain, [21, 23, 28], 1), r);
    const same = (frames, expected) => frames.every((f) => near(f, expected, 1));
    for (const ao of ['NoAO', 'AO']) {
      check(`background (clearSpace "screen", ${ao}): the same on frames 1..5 and equal to the sRGB-numbers tone-mapped colour`, same(r['screen' + ao], r.expectedScreen), r['screen' + ao]);
      check(`background (clearSpace "linear", ${ao}): the same on frames 1..5 and equal to the colour-managed tone-mapped colour`, same(r['linear' + ao], r.expectedLinear), r['linear' + ao]);
    }
    await p.close();
  }

  if (want('nodeOutput')) {
    const p = await page(b);
    const r = await run(p, 'nodeOutput');
    for (const [k, v] of Object.entries(r)) check(`node materials: ${k}: node patch equals the standard-material patch`, near(v.std, v.node, 1) && v.std[0] > 100, v);
    await p.close();
  }

  if (want('whenIdle')) {
    const p = await page(b);
    const r = await run(p, 'whenIdle');
    check('whenIdle: a busy renderer rejects at the timeout', !r.busyTimeout.ok && r.busyTimeout.err !== 'HUNG' && r.busyTimeout.ms < 1500, r.busyTimeout);
    check('whenIdle: the timeout fires with no animation frames (hidden tab)', !r.noFrames.ok && r.noFrames.err !== 'HUNG' && r.noFrames.ms < 1500, r.noFrames);
    check('whenIdle: disposing the renderer rejects a waiting call at once', !r.disposedWhileWaiting.ok && r.disposedWhileWaiting.err !== 'HUNG' && r.disposedWhileWaiting.ms < 1000 && /dispos/i.test(r.disposedWhileWaiting.err), r.disposedWhileWaiting);
    check('whenIdle: an already disposed renderer rejects at once', !r.alreadyDisposed.ok && r.alreadyDisposed.ms < 500 && /dispos/i.test(r.alreadyDisposed.err), r.alreadyDisposed);
    check('whenIdle: a renderer not made by createRenderer is refused with a clear message', !r.untrackedRenderer.ok && /createRenderer/.test(r.untrackedRenderer.err) && r.untrackedRenderer.ms < 500, r.untrackedRenderer);
    check('whenIdle: an object it cannot watch is refused', !r.emptyObject.ok && r.emptyObject.ms < 500, r.emptyObject);
    await p.close();
  }

  if (want('shadowCasters')) {
    const p = await page(b);
    const r = await run(p, 'shadowCasters');
    check('rig: shadowCasters changes the picture (the model casts a shadow)', r.n > 300 && r.darker > 100, r);
    await p.close();
  }

  if (want('rigOwnership')) {
    const p = await page(b);
    const r = await run(p, 'rigOwnership');
    check('rig: a second live rig on one scene throws a clear error', r.sameSceneThrew === true && /scene/.test(r.sameSceneMessage ?? ''), r);
    check('rig: disposing one of two rigs sharing a renderer leaves the other\'s environment and shadows', r.afterFirstDisposed.env2 && r.afterFirstDisposed.shadows && r.afterFirstDisposed.cInfo.environment && r.afterFirstDisposed.cInfo.shadows && r.afterFirstDisposed.env1 === null, r.afterFirstDisposed);
    check('rig: disposing the last rig restores tone mapping, exposure and shadows', r.afterAllDisposed.toneMapping === r.expectedToneMapping && r.afterAllDisposed.exposure === 1.3 && r.afterAllDisposed.shadows === false && r.afterAllDisposed.env2 === null, r);
    await p.close();
  }

  if (want('frameLong')) {
    const p = await page(b);
    const r = await run(p, 'frameLong');
    check('frameObject: a long asset fills the frame width (projected box fit)', r.box.x >= 0.85 && r.box.x <= 1.0 && r.box.y <= 1.0, r);
    check('frameObject: fit "sphere" keeps the old (bounding sphere) framing', r.sphere.x < 0.6, r);
    await p.close();
  }

  if (want('loadAsset')) {
    const p = await page(b);
    const r = await run(p, 'loadAsset');
    check('loadAsset: an aborted signal rejects with AbortError (in flight and before the call)', r.abortInFlight === 'AbortError' && r.abortBefore === 'AbortError', r);
    check('loadAsset: a renderer disposed while a load is in flight makes the load reject, nothing leaks', r.disposedInFlight !== 'resolved' && /dispos/i.test(r.disposedInFlight) && r.geometriesAfter === 0, r);
    check('loadAsset: linear-sampler textures get anisotropy, nearest ones stay at 1', r.linear.aniso === Math.min(8, r.linear.maxAniso) && r.linear.aniso > 1 && r.nearest.aniso === 1 && r.nearest.filter[0] === 1003 /* NearestFilter */, r);
    await p.close();
  }

  if (want('wind')) {
    for (const [label, arg] of [['standard material', {}], ['standard material, wind before the first frame', { early: true }], ['standard material, plain mesh', { instanced: false }], ['node material (TSL)', { nodes: true }], ...(glbs['/__grove.glb'] ? [['exported scene (wind:true, instanced)', { url: '/__grove.glb' }]] : [])]) {
      let p = await page(b);
      let r = await run(p, 'wind', arg);
      // a lost context (the GPU process reset under load) is not the helper's failure: one retry on a fresh page
      if (r.lost) { console.log(`  (wind ${label}: the WebGL context was lost during the run; retrying once)`); await p.close(); p = await page(b); r = await run(p, 'wind', arg); }
      check(`wind (${label}): the context stayed up`, !r.lost, r);
      check(`wind (${label}): the patched shader compiles and runs (no console errors)`, p.errors.length === 0 && r.materials >= 1 && r.meshes >= 1, { r, errors: p.errors });
      check(`wind (${label}): _wind is there and _winddir is written per instance`, r.hasWind && r.winddir && r.winddir.itemSize === 4 && (arg.url || (arg.instanced === false ? !r.winddir.instanced : r.winddir.instanced && r.winddir.count === 5)), r);
      check(`wind (${label}): the plants move between two clock times`, r.moved.frames >= 6 && r.moved.n > 30, r.moved);
      check(`wind (${label}): a mesh without _wind is left alone; dispose restores the picture and removes _winddir`, r.plainUntouched && r.attrRemoved && r.restored.max <= 2, r);
      await p.close();
    }
    {
      let p = await page(b);
      let r = await run(p, 'windShadow', {});
      if (r.lost) { console.log('  (wind shadows: the WebGL context was lost during the run; retrying once)'); await p.close(); p = await page(b); r = await run(p, 'windShadow', {}); }
      check('wind shadows: the context stayed up and nothing failed to compile', !r.lost && p.errors.length === 0, { r, errors: p.errors });
      check('wind shadows: the shadow on the ground moves with the plant (pixels of the ground only)', r.shadow.darkA > 200 && r.shadow.darkB > 200 && r.shadow.moved.n > 200, r.shadow);
      check('wind shadows: dispose takes the shadow material off', r.shadow.restored, r.shadow);
      check('wind bounds: a plant outside the view that sways into it is drawn (bounds grown, not culled)', !r.cull.originalSphereInView && r.cull.seen > 100, r.cull);
      check('wind twice on one scene: compiles once, no errors, still moves', p.errors.length === 0 && r.twice.moved.n > 30, r.twice);
      await p.close();
    }
  }

  if (want('water')) {
    for (const [label, variant] of [['plain mesh', 'plain'], ['InstancedMesh', 'instanced'], ['environment applied before', 'envBefore'], ['environment applied after', 'envAfter']]) {
      let p = await page(b);
      let r = await run(p, 'water', { variant });
      // a lost context (the GPU process reset under load) is not the helper's failure: one retry on a fresh page
      if (r.lost) { console.log(`  (water ${label}: the WebGL context was lost during the run; retrying once)`); await p.close(); p = await page(b); r = await run(p, 'water', { variant }); }
      const t = r.tiers;
      check(`water (${label}): the context stayed up, no shader errors, no console errors`, !r.lost && r.shaderErrors === 0 && p.errors.length === 0, { r, errors: p.errors });
      check(`water (${label}): every tier patches one mesh and one material and changes the picture`, ['low', 'medium', 'high'].every((k) => t[k].meshes === 1 && t[k].materials === 1 && t[k].vsPlain.n > 200), t);
      check(`water (${label}): low, medium and high look different`, r.lowVsMedium.n > 50 && r.mediumVsHigh.n > 50, { lowVsMedium: r.lowVsMedium, mediumVsHigh: r.mediumVsHigh });
      check(`water (${label}): medium is animated (two clock times differ) and deterministic (the same time twice gives the same pixels)`, t.medium.moved.n > 50 && t.medium.backAtSameTime.max === 0 && ['low', 'medium', 'high'].every((k) => t[k].repeat.max === 0), t);
      if (variant !== 'envAfter') check(`water (${label}): dispose gives back the pixels of the plain material`, ['low', 'medium', 'high'].every((k) => t[k].restored.max <= 2), t);
      await p.close();
    }
  }

  if (want('example')) {
    for (const q of ['', '&nodes=1']) {
      const p = await b.newPage({ viewport: { width: 640, height: 480 } });
      const errors = [];
      p.on('pageerror', (e) => errors.push(String(e)));
      p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      await p.goto(`${base}/packages/three/examples/basic/index.html?glb=/__box.glb${q}`);
      await p.waitForFunction(() => ['ready', 'error'].includes(document.body.dataset.state ?? ''), null, { timeout: 60_000 });
      const state = await p.evaluate(() => [document.body.dataset.state, document.getElementById('status')?.textContent]);
      check(`example page (${q || 'default'}) reaches ready without console errors`, state[0] === 'ready' && errors.length === 0, { state, errors });
      await p.close();
    }
  }

  if (want('envPresets')) {
    const p = await page(b);
    const r = await run(p, 'envPresets');
    for (const [name, v] of Object.entries(r)) check(`environment ${name}: renders without shader errors, not blank, sky drawn`, v.errors === 0 && v.mean > 15 && v.sd > 3 && v.sky.some((x) => x > 10), v);
    check('environment: the presets look different (sky colour)', new Set(Object.values(r).map((v) => v.sky.join(','))).size === Object.keys(r).length, Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v.sky])));
    check('environment: no console errors', p.errors.filter((e) => !/GPU stall|lose_context|CONTEXT_LOST/i.test(e)).length === 0, p.errors.slice(0, 5));
    await p.close();
  }

  if (want('envShadow')) {
    const p = await page(b);
    const r = await run(p, 'envShadow');
    check('environment: the sun casts a shadow (pixels darker with shadows on than off)', r.errors === 0 && r.darker > 150, r);
    await p.close();
  }

  if (want('envHaze')) {
    const p = await page(b);
    const r = await run(p, 'envHaze');
    check('environment: haze moves the far tower toward the haze colour', r.towerToHaze[1] < r.towerToHaze[0] - 15, r);
    check('environment: haze leaves a near block almost unchanged', r.blockChange < 25, r);
    await p.close();
  }

  if (want('envHazeStart')) {
    const p = await page(b);
    const r = await run(p, 'envHazeStart');
    check('environment: nothing nearer than haze.start is hazed (dense haze starting past the block leaves it as it was)', r.lateChange < 4 && r.late.block.some((v) => v > 0), r);
    check('environment: the same haze starting at 0 changes the block', r.earlyChange > 20, r);
    await p.close();
  }

  if (want('envBias')) {
    const p = await page(b);
    const r = await run(p, 'envBias');
    check('environment shadow bias: no acne on a plane lit at 15 degrees', r.litPixels > 1000 && r.acne <= r.litPixels * 0.002, r);
    check('environment shadow bias: the shadow touches the foot of a low-poly box (not detached)', r.contactDarkening > 15, r);
    await p.close();
  }

  if (want('envNodeHaze')) {
    const p = await page(b);
    const r = await run(p, 'envNodeHaze');
    check('environment: a node-material box and a standard box at the same distance get the same haze with mountNodeHaze', r.diffMounted <= 6 && r.hazeAmount > 20, r);
    await p.close();
  }

  if (want('envEmissive')) {
    const p = await page(b);
    const r = await run(p, 'envEmissive');
    check('environment night: the emissive boost brightens the sign', r.signGain > 5, r);
    check('environment night: bloom spreads light around the sign', r.bloomed.bloom && r.ringGain > 1, r);
    await p.close();
  }

  if (want('envPerf')) {
    const p = await page(b);
    const r = await run(p, 'envPerf', { frames: process.argv.includes('--perf') ? 30 : 5, w: 1280, h: 720 });
    console.log(`     envPerf on ${r.gl}: ${r.triangles} triangles, baseline (exterior_day rig, no PostFX) ${r.baseline} ms; pink_dusk + PostFX: low ${r.low.ms} ms, medium ${r.medium.ms} ms, high ${r.high.ms} ms`);
    check('environment: every tier renders the 100k-triangle place without shader errors', r.triangles > 90000 && ['low', 'medium', 'high'].every((t) => r[t].errors === 0), r);
    if (jsonPerf) fs.writeFileSync(jsonPerf, JSON.stringify(r, null, 1));
    await p.close();
  }

  if (want('vistaRender')) {
    const p = await page(b);
    const r = await run(p, 'vistaRender');
    for (const [preset, v] of Object.entries(r)) {
      check(`vista ${preset}: renders without shader errors and changes the far view`, v.errors === 0 && v.changed > 200, v);
      check(`vista ${preset}: dispose gives the scene and the picture back`, v.childrenBack && v.restored <= 2, v);
      check(`vista ${preset}: the same seed draws the same pixels`, v.same, v);
    }
    check('vista: no console errors', p.errors.filter((e) => !/GPU stall|lose_context|CONTEXT_LOST/i.test(e)).length === 0, p.errors.slice(0, 5));
    await p.close();
  }

  if (want('vistaDepth')) {
    const p = await page(b);
    const r = await run(p, 'vistaDepth');
    for (const v of r) check(`vista depth at ${v.distance} m (${v.preset}, ${v.kind}): two frames 3 cm apart change only edge lines, no patches (no depth fighting)`, v.errors === 0 && v.covered > 500 && v.patch <= v.covered * 0.0005 && v.changed <= v.covered * 0.02, v);
    await p.close();
  }

  if (want('vistaPerf')) {
    const p = await page(b);
    const r = await run(p, 'vistaPerf', { frames: process.argv.includes('--perf') ? 30 : 5, w: 1280, h: 720 });
    console.log(`     vistaPerf on ${r.gl}: ${r.triangles} triangles, pink_dusk + PostFX + bloom; no vista ${r.none.ms} ms; vista low ${r.low.ms} ms (${r.low.info.drawCalls} draws, ${r.low.info.triangles} tris), medium ${r.medium.ms} ms (${r.medium.info.drawCalls}, ${r.medium.info.triangles}), high ${r.high.ms} ms (${r.high.info.drawCalls}, ${r.high.info.triangles})`);
    check('vista: every tier renders the 100k-triangle place without shader errors', ['none', 'low', 'medium', 'high'].every((t) => r[t].errors === 0), r);
    if (jsonPerf) fs.writeFileSync(jsonPerf.replace(/(\.json)?$/, '-vista.json'), JSON.stringify(r, null, 1));
    await p.close();
  }

  if (want('determinism')) {
    const hashes = [];
    for (let i = 0; i < 2; i++) {
      const b2 = await launch(); browsers.push(b2);
      const p = await page(b2);
      const r = await run(p, 'determinism');
      hashes.push(r);
      await p.close();
      await b2.close();
    }
    check('determinism: PostFX + AO output is identical across two fresh browser launches', hashes[0].hash === hashes[1].hash, hashes.map((h) => h.hash));
    check('determinism: two PostFX never share a noise-texture UUID, Math.random stays native', hashes.every((h) => h.uuids[0] !== h.uuids[1] && h.mathRandomNative), hashes);
  }
} catch (e) {
  check('browser tests ran to the end', false, String(e?.stack ?? e));
} finally {
  for (const b of browsers) await b.close().catch(() => {});
  srv.close();
}
const failed = results.filter((r) => !r.ok);
const jl = process.argv.indexOf('--log-json');
if (jl > 0) fs.writeFileSync(process.argv[jl + 1], JSON.stringify(results, null, 1));
console.log(`\n${results.length - failed.length} of ${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
