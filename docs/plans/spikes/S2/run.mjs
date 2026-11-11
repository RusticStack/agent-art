// S2 runner: drives the test page in headless Chromium with Playwright.
//   node docs/plans/spikes/S2/run.mjs probe            -> which launch flags give which GPU backend
//   node docs/plans/spikes/S2/run.mjs bench [config]   -> modes x scenes: timings, frame time, screenshots, determinism
// Writes docs/plans/spikes/S2/out/*.json (ignored) and docs/plans/spikes/S2/shots/*.png.
// Needs: npm run test:e2e:install (browsers under C:\dev-overflow\playwright on this machine).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { serve } from './serve.mjs';
import { decodePNG } from '../../../../src/png.js';

if (!process.env.PLAYWRIGHT_BROWSERS_PATH && fs.existsSync('C:\\dev-overflow')) process.env.PLAYWRIGHT_BROWSERS_PATH = 'C:\\dev-overflow\\playwright';
const { chromium } = await import('@playwright/test');

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../../../..');
const outDir = path.join(here, 'out'), shotDir = path.join(here, 'shots');
fs.mkdirSync(outDir, { recursive: true }); fs.mkdirSync(shotDir, { recursive: true });

export const CONFIGS = {
  // name: Playwright launch options
  'shell-default': { headless: true },
  'shell-swiftshader': { headless: true, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] },
  'shell-gpu-d3d11': { headless: true, args: ['--enable-gpu', '--use-angle=d3d11', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] },
  'new-default': { headless: true, channel: 'chromium' },
  'new-gpu-d3d11': { headless: true, channel: 'chromium', args: ['--enable-gpu', '--use-angle=d3d11', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] },
  'new-gpu-angle': { headless: true, channel: 'chromium', args: ['--enable-gpu', '--use-gl=angle', '--use-angle=d3d11', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] },
  'shell-swiftshader-nowatchdog': { headless: true, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-watchdog'] },
  'new-swiftshader-webgpu': { headless: true, channel: 'chromium', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader'] },
};

async function probe(server) {
  const base = `http://127.0.0.1:${server.address().port}`;
  const results = {};
  for (const [name, opts] of Object.entries(CONFIGS)) {
    const t = Date.now();
    let r;
    try {
      const browser = await chromium.launch(opts);
      const page = await browser.newPage();
      await page.goto(base + '/__probe');
      r = await page.evaluate(async () => {
        const o = {};
        const c = document.createElement('canvas'), gl = c.getContext('webgl2');
        if (gl) { const e = gl.getExtension('WEBGL_debug_renderer_info'); o.webgl2 = e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER); } else o.webgl2 = null;
        o.navigatorGpu = !!navigator.gpu;
        if (navigator.gpu) {
          try {
            const a = await navigator.gpu.requestAdapter();
            if (a) { const i = a.info || {}; o.webgpu = [i.vendor, i.architecture, i.device, i.description].filter(Boolean).join(' | ') || '(empty info)'; o.fallbackAdapter = i.isFallbackAdapter ?? a.isFallbackAdapter ?? null; }
            else o.webgpu = 'requestAdapter() returned null';
          } catch (e) { o.webgpu = 'error: ' + e.message; }
        }
        o.ua = navigator.userAgent;
        return o;
      });
      r.version = browser.version();
      await browser.close();
    } catch (e) { r = { error: String(e.message).split('\n')[0] }; }
    r.launchMs = Date.now() - t;
    results[name] = r;
    console.log(name, JSON.stringify(r));
  }
  fs.writeFileSync(path.join(outDir, 'probe.json'), JSON.stringify(results, null, 2));
}

function ensureGlb() {
  const glb = path.join(outDir, 'fighter.glb');
  if (fs.existsSync(glb)) return;
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aa-s2-'));
  const env = { ...process.env, AGENT_ART_HOME: home };
  const cli = path.join(repo, 'bin', 'agent-art.js');
  execFileSync(process.execPath, [cli, 'tool', 'art_model', JSON.stringify({ action: 'create', name: 's2fighter', template: 'fighter', seed: 3, rigged: false })], { env, stdio: 'pipe' });
  execFileSync(process.execPath, [cli, 'tool', 'art_model', JSON.stringify({ action: 'export', name: 's2fighter' })], { env, stdio: 'pipe' });
  fs.copyFileSync(path.join(home, 'exports', 's2fighter.glb'), glb);
}

async function runPage(browser, url, shotPath) {
  const page = await browser.newPage({ viewport: { width: 512, height: 512 } });
  const events = [];
  page.on('crash', () => events.push('page crash'));
  page.on('console', (m) => { if (/context|GPU|lost/i.test(m.text())) events.push(m.text().slice(0, 160)); });
  const t = Date.now();
  await page.goto(url);
  await page.waitForFunction(() => window.__s2 && window.__s2.done, null, { timeout: 180000 });
  const res = await page.evaluate(() => window.__s2);
  res.wallMs = Date.now() - t; res.events = events;
  let png = null;
  if (!res.failed) {
    // screenshot after one more explicit frame is not possible from outside; the page left its last frame presented
    png = await page.locator('canvas').screenshot();
    if (shotPath) fs.writeFileSync(shotPath, png);
  }
  await page.close();
  return { res, png };
}

function maxDiff(a, b) {
  if (!a || !b) return null;
  const A = decodePNG(a), B = decodePNG(b);
  if (A.width !== B.width || A.height !== B.height) return 'size mismatch';
  let m = 0, n = 0;
  for (let i = 0; i < A.data.length; i++) { const d = Math.abs(A.data[i] - B.data[i]); if (d > m) m = d; if (d > 0) n++; }
  return { maxChannelDiff: m, differingChannels: n };
}

async function bench(server, cfgName, modes, scenes) {
  const base = `http://127.0.0.1:${server.address().port}/docs/plans/spikes/S2/index.html`;
  const opts = CONFIGS[cfgName];
  const rows = [], pngs = {};
  for (const scene of scenes) for (const mode of modes) for (const post of [0, 1]) {
    if (post && scene !== 'box') continue;
    const url = `${base}?mode=${mode}&scene=${scene}&post=${post}`;
    const tag = `${cfgName}_${mode}_${scene}${post ? '_post' : ''}`;
    // run 1: fresh browser (cold); run 2: reload in the same browser (warm); run 3: another fresh browser (determinism)
    const tl = Date.now();
    const b1 = await chromium.launch(opts);
    const launchMs = Date.now() - tl;
    const cold = await runPage(b1, url, path.join(outDir, tag + '_1.png'));
    const warm = await runPage(b1, url, path.join(outDir, tag + '_2.png'));
    await b1.close();
    const b2 = await chromium.launch(opts);
    const cold2 = await runPage(b2, url, path.join(outDir, tag + '_3.png'));
    await b2.close();
    const row = {
      config: cfgName, mode, scene, post: !!post, launchMs,
      backend: cold.res.info?.backend, adapter: cold.res.info?.adapter, triangles: cold.res.triangles,
      coldFirstFrameMs: cold.res.timing?.toFirstFrameMs, coldCompileFrameMs: cold.res.timing?.firstFrameMs, coldWallMs: cold.res.wallMs,
      warmFirstFrameMs: warm.res.timing?.toFirstFrameMs, warmCompileFrameMs: warm.res.timing?.firstFrameMs,
      throughputMs: warm.res.throughputMs, contextLost: [cold.res.contextLost, warm.res.contextLost, cold2.res.contextLost], events: [...cold.res.events, ...warm.res.events, ...cold2.res.events].slice(0, 4),
      frameMedianMs: warm.res.frame?.median, frameP90Ms: warm.res.frame?.p90, drawCalls: warm.res.calls,
      screenshot: !!cold.png, inPageCapture: cold.res.inPageCapture,
      sameBrowserDiff: maxDiff(cold.png, warm.png), newBrowserDiff: maxDiff(cold.png, cold2.png),
      upgraded: cold.res.upgraded, webgpuDiag: cold.res.webgpuDiag, errors: [...new Set([...(cold.res.errors || []), ...(warm.res.errors || [])])].slice(0, 6),
      warnings: [...new Set(cold.res.warnings || [])].slice(0, 6),
    };
    rows.push(row); pngs[`${mode}_${scene}_${post}`] = cold.png;
    console.log(JSON.stringify(row));
  }
  const cross = {};
  for (const scene of scenes) for (const post of [0, 1]) for (const [x, y] of [['A', 'C'], ['Agl', 'C'], ['A', 'Agl'], ['B', 'C']]) {
    const a = pngs[`${x}_${scene}_${post}`], b = pngs[`${y}_${scene}_${post}`];
    if (a && b) cross[`${scene}${post ? '_post' : ''} ${x} vs ${y}`] = maxDiff(a, b);
  }
  console.log('cross', JSON.stringify(cross));
  fs.writeFileSync(path.join(outDir, `bench_${cfgName}.json`), JSON.stringify({ rows, cross }, null, 2));
  return rows;
}

const [cmd = 'probe', cfg = 'shell-swiftshader', modeArg = 'A,Agl,B,C', sceneArg = 'box,perf,gltf'] = process.argv.slice(2);
const server = await serve(0);
try {
  if (cmd === 'probe') await probe(server);
  else { ensureGlb(); await bench(server, cfg, modeArg.split(','), sceneArg.split(',')); }
} finally { server.close(); }
