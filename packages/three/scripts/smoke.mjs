// Smoke test for "the package works outside the web UI": serve the repository root over HTTP, open the basic example
// in headless Chromium (software GL) with a glb made right here, and check that it reaches the idle state and draws
// something, once plain and once with the node-material layer (`nodes=1`: it needs the import map's three/webgpu and
// three/tsl entries, so this is also the check that the example page's import map is complete).
// Not part of npm test (it needs a Playwright browser); run it by hand or in CI that has one:
//   node packages/three/scripts/smoke.mjs [--shot out.png] [--rig studio|exterior_day|interior]
// Exit 0 on success. The server and the browser are closed in all cases.
import { boxGlb, launch, serve } from './harness.mjs';

const arg = (name) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; };
const RIG = arg('--rig') ?? 'studio';

const server = await serve({ '/__smoke.glb': boxGlb() });
let browser, code = 1;
try {
  browser = await launch();
  for (const nodes of [false, true]) {
    const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(`http://127.0.0.1:${server.port}/packages/three/examples/basic/index.html?glb=/__smoke.glb&rig=${RIG}${nodes ? '&nodes=1' : ''}`);
    await page.waitForFunction(() => ['ready', 'error'].includes(document.body.dataset.state ?? ''), null, { timeout: 60_000 });
    const state = await page.evaluate(() => document.body.dataset.state);
    const status = await page.evaluate(() => document.getElementById('status')?.textContent);
    if (state !== 'ready') throw new Error(`example (nodes=${nodes}) ended in state ${state}: ${status}\n${errors.join('\n')}`);
    // Draw once more and read the canvas in the same task (the drawing buffer is not preserved between frames).
    const colours = await page.evaluate(() => {
      const e = /** @type {any} */ (window).example;
      e.renderer.render(e.scene, e.camera);
      const src = e.renderer.domElement, c = document.createElement('canvas');
      c.width = src.width; c.height = src.height;
      const x = c.getContext('2d');
      x.drawImage(src, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data, seen = new Set();
      for (let i = 0; i < d.length; i += 4 * 97) seen.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
      return { distinct: seen.size, width: c.width, height: c.height };
    });
    if (colours.distinct < 4) throw new Error(`the canvas looks empty (nodes=${nodes}: ${colours.distinct} distinct colours)`);
    const shot = arg('--shot');
    if (shot && !nodes) await page.screenshot({ path: shot });
    if (errors.length) throw new Error(`console errors (nodes=${nodes}):\n` + errors.join('\n'));
    console.log(`smoke ok (nodes=${nodes}): ${status} · canvas ${colours.width}x${colours.height}, ${colours.distinct}+ distinct colours`);
    await page.close();
  }
  code = 0;
} catch (e) {
  console.error('smoke FAILED:', e?.message ?? e);
} finally {
  await browser?.close();
  server.close();
}
process.exit(code);
