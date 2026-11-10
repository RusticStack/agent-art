// Loads glb variants in headless Chromium with GLTFLoader + MeshoptDecoder + KTX2Loader and records
// load / first-render time, renderer.info and the GPU texture formats picked.
//   node browser.mjs <t170|t187> <runs> <file.glb,file.glb,...>      (files are in OUTDIR or ASSETS)
// Appends to OUTDIR/browser.jsonl and writes OUTDIR/shots/<file>.<t>.png of the first run.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ASSETS, OUTDIR, here, repo, decodePNG, psnr } from './lib.mjs';

process.env.PLAYWRIGHT_BROWSERS_PATH ||= 'C:\\dev-overflow\\playwright';
const require = createRequire(path.join(repo, 'package.json'));
const { chromium } = require('playwright');

const [T, runsS, filesS, extraS] = process.argv.slice(2);
const runs = +runsS || 3;
const files = filesS.split(',');
const gpuArgs = (extraS || '').split(' ').filter(Boolean);
const roots = { t170: path.join(repo, 'node_modules/three'), t187: path.join(here, 'node_modules/three187') };
const MIME = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.html': 'text/html', '.glb': 'model/gltf-binary' };

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  let file;
  if (u.pathname === '/viewer.html') {
    res.setHeader('content-type', 'text/html');
    return res.end(fs.readFileSync(path.join(here, 'viewer.html'), 'utf8').replaceAll('@T@', u.searchParams.get('t')));
  }
  const m = u.pathname.match(/^\/(t170|t187)\/(.*)$/);
  if (m) file = path.join(roots[m[1]], m[2]);
  else if (u.pathname.startsWith('/glb/')) {
    const n = decodeURIComponent(u.pathname.slice(5));
    file = fs.existsSync(path.join(OUTDIR, n)) ? path.join(OUTDIR, n) : path.join(ASSETS, n);
  }
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.statusCode = 404; return res.end('nf'); }
  res.setHeader('content-type', MIME[path.extname(file)] || 'application/octet-stream');
  res.setHeader('content-length', fs.statSync(file).size);
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
fs.mkdirSync(path.join(OUTDIR, 'shots'), { recursive: true });

const browser = await chromium.launch({ headless: true, args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', ...gpuArgs] });
const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
for (const file of files) {
  const res = [];
  for (let i = 0; i < runs; i++) {
    const page = await browser.newPage({ viewport: { width: 512, height: 512 } });
    const logs = [];
    page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) logs.push(m.text().slice(0, 200)); });
    page.on('pageerror', (e) => logs.push('pageerror ' + String(e).slice(0, 200)));
    try {
      await page.goto(`http://127.0.0.1:${port}/viewer.html?t=${T}&file=${encodeURIComponent(file)}`);
      const r = await page.evaluate(() => window.__result, undefined);
      r.logs = logs.slice(0, 5);
      if (i === 0 && r.png) fs.writeFileSync(path.join(OUTDIR, 'shots', `${file}.${T}.png`), Buffer.from(r.png.split(',')[1], 'base64'));
      delete r.png;
      res.push(r);
    } catch (e) { res.push({ file, error: String(e).slice(0, 300), logs }); }
    await page.close();
  }
  const ok = res.filter((r) => !r.error);
  const rec = ok.length ? {
    ...ok[0], runs: ok.length,
    fetch_ms: Math.round(med(ok.map((r) => r.fetch_ms))), parse_ms: Math.round(med(ok.map((r) => r.parse_ms))), first_render_ms: Math.round(med(ok.map((r) => r.first_render_ms))),
    frame_ms: +med(ok.map((r) => r.frame_ms)).toFixed(1), total_ms: Math.round(med(ok.map((r) => r.total_ms))),
    parse_ms_all: ok.map((r) => Math.round(r.parse_ms)), first_render_ms_all: ok.map((r) => Math.round(r.first_render_ms)),
  } : { file, error: res[0]?.error, logs: res[0]?.logs };
  rec.three = T; rec.gpu_args = gpuArgs.join(' ');
  console.log(JSON.stringify(rec).slice(0, 1800));
  fs.appendFileSync(path.join(OUTDIR, 'browser.jsonl'), JSON.stringify(rec) + '\n');
}
await browser.close();
server.close();
