// Smoke test for "the package works outside the web UI": serve the repository root over HTTP, open the basic example
// in headless Chromium (software GL) with a glb made right here, and check that it reaches the idle state and draws
// something. Not part of npm test (it needs a Playwright browser); run it by hand or in CI that has one:
//   node packages/three/scripts/smoke.mjs [--shot out.png] [--rig studio|exterior_day|interior]
// Exit 0 on success. The server is closed in all cases.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const arg = (name) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; };
const RIG = arg('--rig') ?? 'studio';
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && fs.existsSync('C:\\dev-overflow')) process.env.PLAYWRIGHT_BROWSERS_PATH = 'C:\\dev-overflow\\playwright';
const { chromium } = await import('@playwright/test');

/** A unit box as a .glb (one mesh, one material), written by hand so the smoke test needs no model tooling. */
function boxGlb() {
  const v = [[-1, 0, -1], [1, 0, -1], [1, 2, -1], [-1, 2, -1], [-1, 0, 1], [1, 0, 1], [1, 2, 1], [-1, 2, 1]];
  const idx = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5];
  const pos = Buffer.from(new Float32Array(v.flat()).buffer);
  const ind = Buffer.from(new Uint16Array(idx).buffer);
  const bin = Buffer.concat([pos, ind]);
  const json = {
    asset: { version: '2.0', generator: 'agent-art-three smoke', extras: { style: 'pixel', class: 'prop', texel_density: 16 } },
    scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: 'box' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.8, 0.45, 0.2, 1], metallicFactor: 0, roughnessFactor: 0.8 } }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min: [-1, 0, -1], max: [1, 2, 1] },
      { bufferView: 1, componentType: 5123, count: idx.length, type: 'SCALAR' },
    ],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: pos.length, target: 34962 }, { buffer: 0, byteOffset: pos.length, byteLength: ind.length, target: 34963 }],
    buffers: [{ byteLength: bin.length }],
  };
  const pad = (b, fill) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4, fill)]);
  const j = pad(Buffer.from(JSON.stringify(json)), 0x20), b = pad(bin, 0);
  const head = Buffer.alloc(12); head.write('glTF', 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + j.length + 8 + b.length, 8);
  const ch = (len, type) => { const h = Buffer.alloc(8); h.writeUInt32LE(len, 0); h.write(type, 4); return h; };
  return Buffer.concat([head, ch(j.length, 'JSON'), j, ch(b.length, 'BIN\0'), b]);
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.glb': 'model/gltf-binary' };
const glb = boxGlb();
const server = http.createServer((req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p === '/__smoke.glb') { res.writeHead(200, { 'content-type': 'model/gltf-binary' }); res.end(glb); return; }
  const file = path.resolve(ROOT, '.' + p);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = /** @type {import('node:net').AddressInfo} */ (server.address()).port;

let browser, code = 1;
try {
  browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`http://127.0.0.1:${port}/packages/three/examples/basic/index.html?glb=/__smoke.glb&rig=${RIG}`);
  await page.waitForFunction(() => ['ready', 'error'].includes(document.body.dataset.state ?? ''), null, { timeout: 60_000 });
  const state = await page.evaluate(() => document.body.dataset.state);
  const status = await page.evaluate(() => document.getElementById('status')?.textContent);
  if (state !== 'ready') throw new Error(`example ended in state ${state}: ${status}\n${errors.join('\n')}`);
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
  if (colours.distinct < 4) throw new Error(`the canvas looks empty (${colours.distinct} distinct colours)`);
  const shot = arg('--shot');
  if (shot) await page.screenshot({ path: shot });
  if (errors.length) throw new Error('console errors:\n' + errors.join('\n'));
  console.log(`smoke ok: ${status} · canvas ${colours.width}x${colours.height}, ${colours.distinct}+ distinct colours`);
  code = 0;
} catch (e) {
  console.error('smoke FAILED:', e?.message ?? e);
} finally {
  await browser?.close();
  server.close();
}
process.exit(code);
