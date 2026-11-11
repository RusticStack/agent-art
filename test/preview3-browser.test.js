// P0.3 three.js preview through a real headless browser: the image is lit, not blank and shows the ground shadow;
// it is deterministic across calls and across fresh browser launches; the service recovers from a lost context and a
// crashed page, keeps to its time budget, queues past its page bound, closes when idle, and never leaves a browser
// behind (exit, uncaught exception, SIGINT / SIGTERM, a hard kill, and the one-shot CLI bridge).
// Optional, like the AGENT_ART_THREE tests: without Playwright and a Chromium (npx playwright install chromium) every
// test here skips with that reason. AGENT_ART_PREVIEW_BROWSER=none skips them too (the fallback is tested in
// preview3.test.js).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Engine } from '../src/engine.js';
import { decodePNG } from '../src/png.js';
import { RenderService, PreviewError, setPreviewService, closePreview, previewService } from '../src/preview3/service.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-p03b-'));
const crate = (e) => e.run('model_create', { name: 'crate', parts: [{ type: 'box', w: 32, h: 32, d: 32, color: '#8a5a32', bevel: 2 }] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// one probe decides whether this file can run at all
let skip = null;
{
  const s = new RenderService({ idleMs: 60_000 });
  try { await s.start(); } catch (e) { skip = `no browser for the three.js preview: ${e instanceof PreviewError ? e.message : e?.message || e}`; }
  await s.close();
}
after(() => closePreview());

/** Render a crate preview with a service; returns the reply. */
async function shot(service, a = {}) {
  const old = setPreviewService(service);
  try {
    const e = new Engine({ home: tmp() });
    crate(e);
    return await e.run('model_preview', { name: 'crate', renderer: 'three', views: ['iso'], size: 256, ...a });
  } finally { setPreviewService(old); }
}

test('three preview: lit, not blank, the ground shadow, same layout as the software sheet', { skip: skip || false }, async () => {
  const s = new RenderService();
  try {
    const r = await shot(s);
    assert.match(r.renderer, /^three \((GPU|software GL)(, retried)?\)$/);   // SwiftShader may lose its first context: retried once
    const img = decodePNG(Buffer.from(r.image));
    const soft = decodePNG(Buffer.from((await shot(s, { renderer: 'software' })).image));
    assert.deepEqual([img.width, img.height], [soft.width, soft.height], 'same pixel size as the software preview (same image token cost)');
    // classify pixels against the sheet background [32, 35, 42]
    let model = 0, shadow = 0, lumMin = 255, lumMax = 0;
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const [r0, g0, b0] = [d[i], d[i + 1], d[i + 2]];
      const lum = 0.2126 * r0 + 0.7152 * g0 + 0.0722 * b0;
      if (r0 > 60 && r0 > b0 + 15) { model++; lumMin = Math.min(lumMin, lum); lumMax = Math.max(lumMax, lum); }
      else if (r0 < 28 && g0 < 31 && b0 < 37 && r0 + g0 + b0 > 0) shadow++;
    }
    assert.ok(model > 5000, `the crate is drawn (${model} px)`);
    assert.ok(lumMax - lumMin > 40, `lit: faces differ in brightness (${lumMin.toFixed(0)}..${lumMax.toFixed(0)})`);
    assert.ok(shadow > 300, `a shadow darkens the ground next to the crate (${shadow} px)`);
    assert.ok(r.views[0].pixels > 5000 && r.triangles > 0);
  } finally { await s.close(); }
});

test('three preview: deterministic across calls and across fresh browser launches', { skip: skip || false }, async () => {
  const a = new RenderService();
  const r1 = await shot(a, { views: ['game', 'iso'], size: 160 });
  const r2 = await shot(a, { views: ['game', 'iso'], size: 160 });
  const kind = a.info?.kind;
  await a.close();
  const b = new RenderService();
  const r3 = await shot(b, { views: ['game', 'iso'], size: 160 });
  const kind3 = b.info?.kind;
  await b.close();
  assert.ok(Buffer.from(r1.image).equals(Buffer.from(r2.image)), 'same call twice: identical PNG bytes');
  if (kind === kind3) assert.ok(Buffer.from(r1.image).equals(Buffer.from(r3.image)), 'a fresh browser: identical PNG bytes');
});

test('three preview: a lost WebGL context and a crashed page are retried on a fresh page', { skip: skip || false }, async () => {
  const s = new RenderService();
  try {
    await shot(s);
    // lose the context of the warm page for good: the next render sees it, drops the page and retries
    const slot = s.slots[0];
    assert.equal(await slot.page.evaluate(() => /** @type {any} */ (window).agentArtPreview.loseContext()), true);
    const r = await shot(s);
    assert.match(r.renderer, /^three \(.*retried\)$/);
    assert.ok(s.stats.lost >= 1 && s.stats.retries >= 1, JSON.stringify(s.stats));
    // crash the renderer process of the page in use: the service notices and opens a new page
    const p2 = s.slots[0].page;
    await p2.goto('chrome://crash').catch(() => {});
    const r2 = await shot(s);
    assert.match(r2.renderer, /^three /);
    assert.ok(!s.slots.some((x) => x.page === p2), 'the crashed page is gone');
  } finally { await s.close(); }
});

test('three preview: the time budget fails over to the software image with a note; pages are bounded and queue', { skip: skip || false }, async () => {
  const slow = new RenderService({ timeoutMs: 1 });
  try {
    await slow.start();
    const r = await shot(slow);
    assert.equal(r.renderer, 'software (three render timed out after 1 ms)');
    assert.ok(r.image);
  } finally { await slow.close(); }
  const s = new RenderService({ maxPages: 2 });
  try {
    const rs = await Promise.all([1, 2, 3, 4].map(() => shot(s, { size: 96 })));
    for (const r of rs) assert.match(r.renderer, /^three /);
    assert.ok(s.slots.length <= 2, `${s.slots.length} pages`);
    assert.ok(rs.every((r) => Buffer.from(r.image).equals(Buffer.from(rs[0].image))), 'parallel renders give the same picture');
  } finally { await s.close(); }
});

// ---- processes: no browser outlives its owner ----
/** Every process: [{pid, ppid, name, cmd}]. */
function processes() {
  if (process.platform === 'win32') {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress'], { encoding: 'utf8', timeout: 60_000, maxBuffer: 64 << 20 });
    return [].concat(JSON.parse(out)).map((p) => ({ pid: p.ProcessId, ppid: p.ParentProcessId, name: String(p.Name || ''), cmd: String(p.CommandLine || '') }));
  }
  const out = execFileSync('ps', ['-eo', 'pid=,ppid=,comm=,args='], { encoding: 'utf8', timeout: 30_000 });
  return out.split('\n').filter(Boolean).map((l) => { const m = l.trim().match(/^(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/); return m ? { pid: +m[1], ppid: +m[2], name: m[3], cmd: m[4] } : null; }).filter(Boolean);
}
const isChrome = (p) => /chrom/i.test(p.name) && !/powershell|pwsh|\bps\b/i.test(p.name);
/** The browser of owner `pid` (by its --agent-art-preview marker) and every process under it. */
function browserTree(pid, all = processes()) {
  const roots = all.filter((p) => isChrome(p) && p.cmd.includes(`--agent-art-preview=${pid}`));
  const tree = new Set(roots.map((p) => p.pid));
  for (let grew = true; grew;) { grew = false; for (const p of all) if (!tree.has(p.pid) && tree.has(p.ppid) && isChrome(p)) { tree.add(p.pid); grew = true; } }
  return { roots: roots.map((p) => p.pid), all: [...tree] };
}
async function gone(pids, ms = 15_000) {
  const t0 = Date.now();
  for (;;) {
    const alive = new Set(processes().filter(isChrome).map((p) => p.pid));
    const left = pids.filter((p) => alive.has(p));
    if (!left.length) return [];
    if (Date.now() - t0 > ms) return left;
    await sleep(500);
  }
}

/** Run the child fixture in `mode`; resolve when it printed READY: {child, pid, line, exited}. */
function child(mode, env = {}) {
  const home = tmp();
  const c = spawn(process.execPath, [path.join(ROOT, 'test', 'fixtures', 'preview3-child.mjs'), mode], { env: { ...process.env, AGENT_ART_HOME: home, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  const exited = new Promise((r) => c.on('exit', (code, signal) => r({ code, signal })));
  c.stderr.on('data', (b) => { err += b; });
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { c.kill(); reject(new Error(`child (${mode}) never got READY: ${out} ${err}`)); }, 120_000);
    c.stdout.on('data', (b) => {
      out += b;
      const m = out.match(/READY (\d+) (.*)/);
      if (m) { clearTimeout(t); resolve({ child: c, pid: +m[1], line: m[2], exited, err: () => err }); }
    });
    c.on('exit', () => { if (!/READY/.test(out)) { clearTimeout(t); reject(new Error(`child (${mode}) exited before READY: ${err}`)); } });
  });
}

for (const mode of ['exit', 'throw', 'sigint', 'sigterm', 'kill']) {
  test(`no orphan browser: the owner process ${mode === 'kill' ? 'is killed hard' : mode === 'exit' ? 'calls process.exit()' : mode === 'throw' ? 'dies of an uncaught exception' : `gets ${mode.toUpperCase()}`}`, { skip: skip || false, timeout: 180_000 }, async () => {
    const c = await child(mode === 'kill' ? 'wait' : mode);
    assert.match(c.line, /^three /, `the child rendered with three: ${c.line}`);
    // the browser tree while the owner is alive (exit / throw may already be tearing it down: then the marker is gone fast)
    const tree = mode === 'kill' ? browserTree(c.pid) : null;
    if (tree) assert.ok(tree.roots.length === 1, `one browser carries the owner's marker (${tree.roots})`);
    if (mode === 'kill') c.child.kill('SIGKILL');
    const ex = await c.exited;
    if (mode === 'throw') assert.equal(ex.code, 1, c.err());
    const left = tree ? await gone(tree.all) : await gone(browserTree(c.pid).all);
    assert.deepEqual(left, [], `browser processes outlived the owner (${mode})`);
    assert.deepEqual(browserTree(c.pid).roots, [], 'nothing carries the marker any more');
  });
}

test('no orphan browser and no idle wait: the CLI bridge renders one preview and exits', { skip: skip || false, timeout: 180_000 }, async () => {
  const home = tmp();
  const env = { ...process.env, AGENT_ART_HOME: home, AGENT_ART_PORT: '7397' };
  const run = (args, input) => new Promise((resolve) => {
    const c = spawn(process.execPath, [path.join(ROOT, 'bin', 'agent-art.js'), ...args], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    c.stdout.on('data', (b) => { out += b; }); c.stderr.on('data', (b) => { err += b; });
    const t0 = Date.now();
    c.on('exit', (code) => resolve({ code, out, err, ms: Date.now() - t0, pid: c.pid }));
    c.stdin.end(input);
  });
  const mk = await run(['op', 'model_create', '-'], JSON.stringify({ name: 'crate', parts: [{ type: 'box', w: 32, h: 32, d: 32, color: '#8a5a32' }] }));
  assert.equal(mk.code, 0, mk.err);
  const png = path.join(home, 'v.png');
  const r = await run(['tool', 'art_model', '-', '--out', png], JSON.stringify({ action: 'preview', name: 'crate', renderer: 'three', views: ['iso'], size: 128 }));
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /"renderer":"three \(/);
  assert.ok(fs.existsSync(png));
  assert.ok(r.ms < 60_000, `the CLI exited in ${r.ms} ms (the idle timeout is 120 s: it closed the browser itself)`);
  assert.deepEqual(await gone(browserTree(r.pid).all), []);
});

test('idle shutdown: the browser closes after the idle timeout and starts again on the next preview', { skip: skip || false }, async () => {
  const s = new RenderService({ idleMs: 400 });
  try {
    await shot(s);
    assert.ok(s.alive);
    const tree = browserTree(process.pid);
    assert.ok(tree.roots.length >= 1, 'this process owns a browser now');
    await sleep(1500);
    assert.equal(s.alive, false, 'closed after 400 ms idle');
    assert.equal(s.stats.closed, 1);
    assert.deepEqual(await gone(tree.all), [], 'its processes are gone');
    const r = await shot(s);
    assert.match(r.renderer, /^three /);
    assert.equal(s.stats.launches, 2, 'lazily started again');
  } finally { await s.close(); }
  assert.equal(previewService().alive, false);
});
