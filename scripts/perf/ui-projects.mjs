// Web UI start-up load per project (OPT18 A4): requests, bytes and canvas files the server opens
// when the UI starts, then when the asset graph opens, for a home whose canvases are split across
// two project stores (plus a flat home), bound (`/?project=a`) vs unbound (`/`).
//
//   PERF_DIR=... node scripts/perf/ui-projects.mjs [--per 200] [--runs 3] [--json out.json]
//
// Needs dist/ui (npm run build:ui) and Playwright's chromium. One fresh server per run (cold
// start). Canvas files opened are counted in the server process by a preload that wraps fs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
// --root <checkout>: measure another checkout (its src, bin and dist/ui) with this script; --tag names its fixture copy
const ROOT = path.resolve(arg('--root', path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..')));
const TAG = arg('--tag', '');
const PER = Number(arg('--per', 200));
const RUNS = Number(arg('--runs', 3));
const PERF_DIR = process.env.PERF_DIR || path.join(os.tmpdir(), 'agent-art-perf');
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && fs.existsSync('C:\\dev-overflow')) process.env.PLAYWRIGHT_BROWSERS_PATH = 'C:\\dev-overflow\\playwright';

/** Fixture: flat home with 2*PER canvases, spaces/a and spaces/b with PER each. Built once. */
async function fixture() {
  const dir = path.join(PERF_DIR, 'fixtures', `ui-projects-${PER}${TAG ? '-' + TAG : ''}`);
  if (fs.existsSync(path.join(dir, 'done'))) return dir;
  fs.rmSync(dir, { recursive: true, force: true });
  const { Engine } = await import(pathToFileURL(path.join(ROOT, 'src', 'engine.js')).href);
  const make = (home, prefix, n) => {
    const e = new Engine({ home, sharedHome: dir });
    for (let i = 0; i < n; i++) {
      const name = `${prefix}_${String(i).padStart(4, '0')}`;
      e.run('create', { name, width: 32, height: 32 });
      e.run('draw', { canvas: name, commands: [{ op: 'rect', x: i % 16, y: 2, w: 8, h: 8, color: '#c04040' }] });
      if (i > 0 && i % 4 === 0) e.run('graph_link', { from: `canvas:${name}`, rel: 'variant_of', to: `canvas:${prefix}_${String(i - 1).padStart(4, '0')}` });
    }
    e.flush();
  };
  make(dir, 'flat', 2 * PER);
  make(path.join(dir, 'spaces', 'a'), 'a', PER);
  make(path.join(dir, 'spaces', 'b'), 'b', PER);
  fs.writeFileSync(path.join(dir, 'done'), '1');
  return dir;
}

/** Preload for the server: counts distinct canvas files opened, per store, into a JSON file. */
function preload(outFile) {
  const f = path.join(PERF_DIR, 'ui-projects-preload.mjs');
  fs.writeFileSync(f, `import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const OUT = ${JSON.stringify(outFile)};
const seen = { flat: new Set(), a: new Set(), b: new Set() };
const note = (p) => {
  const s = String(p?.href ?? p ?? '').replaceAll('\\\\', '/');
  if (!/\\/canvases\\/[^/]+\\.json$/.test(s)) return;
  const m = s.match(/\\/spaces\\/([^/]+)\\/canvases\\//);
  (seen[m ? m[1] : 'flat'] ??= new Set()).add(s);
};
for (const k of ['readFileSync', 'openSync', 'readFile', 'open', 'createReadStream']) {
  const orig = fs[k]; fs[k] = function (p, ...r) { note(p); return orig.call(this, p, ...r); };
}
for (const k of ['readFile', 'open']) { const orig = fs.promises[k]; fs.promises[k] = function (p, ...r) { note(p); return orig.call(this, p, ...r); }; }
syncBuiltinESMExports();
setInterval(() => { try { fs.writeFileSync(OUT + '.tmp', JSON.stringify(Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, v.size])))); fs.renameSync(OUT + '.tmp', OUT); } catch {} }, 100).unref();
`);
  return f;
}

const freePort = () => new Promise((res, rej) => { const s = net.createServer(); s.unref(); s.on('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
/** The counts file (retried: the server rewrites it every 100 ms). */
async function readCounts(f) { for (let i = 0; ; i++) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { if (i > 40) throw e; await sleep(50); } } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function startServer(home, port, counts) {
  const cwd = path.join(PERF_DIR, 'unbound-cwd');
  fs.mkdirSync(cwd, { recursive: true });
  const log = fs.openSync(path.join(PERF_DIR, 'ui-projects-server.log'), 'a');
  const child = spawn(process.execPath, ['--import', pathToFileURL(preload(counts)).href, path.join(ROOT, 'bin', 'agent-art.js'), 'serve', '--port', String(port), '--home', home],
    { cwd, stdio: ['ignore', log, log], windowsHide: true, env: { ...process.env, AGENT_ART_OPEN: '', AGENT_ART_PROJECT: '' } });
  for (let t = 0; t < 150; t++) {
    try { const h = await (await fetch(`http://127.0.0.1:${port}/api/health`)).json(); if (h.app === 'agent-art') return child; } catch { /* not up */ }
    await sleep(100);
  }
  child.kill();
  throw new Error('server did not come up');
}

async function quiet(inflight, ms = 800, max = 30000) {
  const t0 = Date.now();
  let since = Date.now();
  while (Date.now() - t0 < max) {
    if (inflight.size) since = Date.now();
    else if (Date.now() - since >= ms) return;
    await sleep(50);
  }
}

async function runOne(browser, home, query) {
  const counts = path.join(PERF_DIR, `ui-projects-counts-${process.pid}.json`);
  fs.rmSync(counts, { force: true });
  const port = await freePort();
  const child = await startServer(home, port, counts);
  await sleep(300);
  const base = await readCounts(counts);
  const page = await browser.newPage();
  const inflight = new Set();
  const tally = { req: 0, bytes: 0, urls: [] };
  page.on('request', (r) => { if (!r.url().includes('/api/events')) inflight.add(r); tally.req++; tally.urls.push(r.url().replace(/^https?:\/\/[^/]+/, '')); });
  const done = async (r) => { inflight.delete(r); try { const s = await r.sizes(); tally.bytes += s.responseBodySize + s.responseHeadersSize; } catch { /* aborted */ } };
  page.on('requestfinished', done);
  page.on('requestfailed', (r) => inflight.delete(r));
  // opened: canvas files opened since the server was up (server start excluded); thumbs: canvases whose PNG the page asked for
  const snap = async () => { await sleep(250); const c = await readCounts(counts); const thumbs = new Set(tally.urls.map((u) => u.match(/^\/api\/canvas\/([^/?]+)\/png/)?.[1]).filter(Boolean)).size; return { requests: tally.req, kb: +(tally.bytes / 1024).toFixed(1), opened: Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v - (base[k] || 0)])), thumbs }; };
  const t0 = performance.now();
  await page.goto(`http://127.0.0.1:${port}/${query}`);
  await page.waitForSelector('#graphBtn');
  const paint = Math.round(performance.now() - t0);
  await quiet(inflight);
  const start = { ...(await snap()), ms: Math.round(performance.now() - t0), paint };
  await page.click('#graphBtn');
  await page.locator('.vtoolbar').filter({ hasText: /\d+ nodes/ }).first().waitFor({ timeout: 30000 });
  await quiet(inflight);
  const nodes = Number((await page.locator('.vtoolbar').first().textContent()).match(/(\d+) nodes/)?.[1]);
  const graph = { ...(await snap()), nodes };
  const health = await (await fetch(`http://127.0.0.1:${port}/api/health`)).json();
  await page.close();
  child.kill();
  await sleep(300);
  return { base: base, start, graph, live: health.projects ?? null, urls: tally.urls };
}

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

const home = await fixture();
const { chromium } = await import('@playwright/test');
const browser = await chromium.launch();
const out = {};
for (const [label, query] of [['unbound', ''], ['bound-a', '?project=a']]) {
  const runs = [];
  for (let i = 0; i < RUNS; i++) runs.push(await runOne(browser, home, query));
  const pick = (f) => median(runs.map(f));
  out[label] = {
    start: { requests: pick((r) => r.start.requests), kb: pick((r) => r.start.kb), ms: pick((r) => r.start.ms), msAll: runs.map((r) => r.start.ms), paint: pick((r) => r.start.paint), paintAll: runs.map((r) => r.start.paint), opened: runs[0].start.opened, thumbs: runs[0].start.thumbs },
    graph: { requests: pick((r) => r.graph.requests), kb: pick((r) => r.graph.kb), nodes: pick((r) => r.graph.nodes), opened: runs[0].graph.opened, thumbs: runs[0].graph.thumbs },
    serverStartOpened: runs[0].base, live: runs[0].live,
    apiUrls: [...new Set(runs[0].urls.filter((u) => u.startsWith('/api/')).map((u) => u.replace(/\/api\/canvas\/[^/?]+/, '/api/canvas/*')))].slice(0, 30),
  };
}
await browser.close();
const json = JSON.stringify({ per: PER, runs: RUNS, root: ROOT, home, out }, null, 2);
if (arg('--json')) fs.writeFileSync(arg('--json'), json);
console.log(json);
