// P0.3 three.js preview through a real headless browser: the image is lit, not blank and shows the ground shadow;
// it is deterministic across calls and across fresh browser launches; the service recovers from a lost context and a
// crashed page, keeps to its time budget, queues past its page bound, closes when idle, and never leaves a browser
// behind (exit, uncaught exception, SIGINT / SIGTERM, a hard kill, and the one-shot CLI bridge).
// Optional, like the AGENT_ART_THREE tests, but only for an expected absence: without Playwright or its Chromium
// (npx playwright install chromium), or with AGENT_ART_PREVIEW_BROWSER=none, every test here skips with that reason
// (the fallback is tested in preview3.test.js). Any other start-up failure (a page that throws, no WebGL, a timeout) is
// a failure, not a skip. AGENT_ART_PREVIEW_REQUIRE=1 (CI with a browser) turns the skip into a failure too.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { Engine } from '../src/engine.js';
import { decodePNG } from '../src/png.js';
import { RenderService, PreviewError, setPreviewService, closePreview, previewService } from '../src/preview3/service.js';
import { pageAssets } from '../src/preview3/page.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aa-p03b-'));
const crate = (e) => e.run('model_create', { name: 'crate', parts: [{ type: 'box', w: 32, h: 32, d: 32, color: '#8a5a32', bevel: 2 }] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// one probe decides whether this file can run at all
const REQUIRE = /^(1|true|yes)$/i.test(process.env.AGENT_ART_PREVIEW_REQUIRE || '');
let skip = null, probeError = null;
{
  const s = new RenderService({ idleMs: 60_000 });
  try { await s.start(); } catch (e) {
    if (e instanceof PreviewError && e.unavailable && !REQUIRE) skip = `no browser for the three.js preview: ${e.message}`;
    else probeError = e;
  }
  await s.close();
}
after(() => closePreview());
const skipRest = skip || (probeError ? 'the preview did not start (see the first test)' : false);

test('the preview browser starts (a broken page or a failed start is a failure, never a skip)', { skip: skip || false }, () => {
  if (probeError) assert.fail(`the three.js preview did not start: ${probeError.message}${REQUIRE ? ' (AGENT_ART_PREVIEW_REQUIRE=1)' : ''}`);
});

/** Render a crate preview with a service; returns the reply. */
async function shot(service, a = {}) {
  const old = setPreviewService(service);
  try {
    const e = new Engine({ home: tmp() });
    crate(e);
    return await e.run('model_preview', { name: 'crate', renderer: 'three', views: ['iso'], size: 256, ...a });
  } finally { setPreviewService(old); }
}

test('three preview: lit, not blank, the ground shadow, same layout as the software sheet', { skip: skipRest }, async () => {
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

test('three preview: deterministic across calls and across fresh browser launches', { skip: skipRest }, async () => {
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

test('three preview: a lost WebGL context and a crashed page are retried on a fresh page', { skip: skipRest }, async () => {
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

test('three preview: the time budget fails over to the software image with a note; pages are bounded and queue', { skip: skipRest }, async () => {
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
  test(`no orphan browser: the owner process ${mode === 'kill' ? 'is killed hard' : mode === 'exit' ? 'calls process.exit()' : mode === 'throw' ? 'dies of an uncaught exception' : `gets ${mode.toUpperCase()}`}`, { skip: skipRest, timeout: 180_000 }, async () => {
    const c = await child(mode === 'kill' ? 'wait' : mode);
    assert.match(c.line, /^three /, `the child rendered with three: ${c.line}`);
    // the browser tree while the owner is alive (exit / throw may already be tearing it down: then the marker is gone fast)
    const tree = mode === 'kill' ? browserTree(c.pid) : null;
    if (tree) assert.ok(tree.roots.length === 1, `one browser carries the owner's marker (${tree.roots})`);
    if (mode === 'kill') c.child.kill('SIGKILL');
    const ex = await c.exited;
    if (mode === 'throw') assert.equal(ex.code, 1, c.err());
    // a hard kill is noticed by Chromium through its closed pipe: seconds on an idle machine, longer under a loaded suite
    const left = tree ? await gone(tree.all, 30_000) : await gone(browserTree(c.pid).all);
    assert.deepEqual(left, [], `browser processes outlived the owner (${mode})`);
    assert.deepEqual(browserTree(c.pid).roots, [], 'nothing carries the marker any more');
  });
}

test('no orphan browser and no idle wait: the CLI bridge renders one preview and exits', { skip: skipRest, timeout: 180_000 }, async () => {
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

test('idle shutdown: the browser closes after the idle timeout and starts again on the next preview', { skip: skipRest }, async () => {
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

// ---- what the picture shows ----
const sha = (b) => crypto.createHash('sha256').update(Buffer.from(b)).digest('hex');

test('three preview: AO on darkens creases; ao:false turns it off; the reply says which', { skip: skipRest }, async () => {
  const s = new RenderService();
  const old = setPreviewService(s);
  try {
    const e = new Engine({ home: tmp() });
    // a box on a plate: AO darkens the inner corner where they meet
    e.run('model_create', { name: 'k', parts: [{ type: 'box', w: 64, h: 4, d: 64, color: '#c8c8c8' }, { type: 'box', w: 24, h: 24, d: 24, color: '#c8c8c8', at: [0, 4, 0] }] });
    const on = await e.run('model_preview', { name: 'k', renderer: 'three', views: ['iso'], size: 256 });
    const off = await e.run('model_preview', { name: 'k', renderer: 'three', views: ['iso'], size: 256, ao: false });
    assert.equal(on.ao, 'screen-space (GTAO)');
    assert.equal(off.ao, 'off');
    const a = decodePNG(Buffer.from(on.image)).data, b = decodePNG(Buffer.from(off.image)).data;
    let darker = 0, sum = 0;
    for (let i = 0; i < a.length; i += 4) { const d = (b[i] + b[i + 1] + b[i + 2]) - (a[i] + a[i + 1] + a[i + 2]); sum += d; if (d > 15) darker++; }
    assert.ok(darker > 200 && sum > 0, `AO darkens part of the picture (${darker} px clearly darker, net ${sum})`);
  } finally { setPreviewService(old); await s.close(); }
});

test('three preview: a camera that looks away from the model gives a valid empty three image, not a failure', { skip: skipRest }, async () => {
  const s = new RenderService();
  const old = setPreviewService(s);
  try {
    const e = new Engine({ home: tmp() });
    crate(e);
    const r = await e.run('model_preview', { name: 'crate', renderer: 'three', views: [{ pos: [0, 10, 100], look: [0, 10, 200] }] });
    assert.match(r.renderer, /^three \((GPU|software GL)\)$/);
    assert.equal(r.views[0].pixels, 0);
    assert.equal(s.stats.retries, 0, 'no retry for an empty but valid frame');
  } finally { setPreviewService(old); await s.close(); }
});

test('three preview cache: texture edits, a deleted and recreated texture, a trash restore and a geometry edit all show', { skip: skipRest }, async () => {
  const s = new RenderService();
  const old = setPreviewService(s);
  try {
    const e = new Engine({ home: tmp() });
    const paint = (c) => { e.run('create', { name: 'skin', width: 16, height: 16 }); e.run('draw', { canvas: 'skin', commands: [{ op: 'rect', x: 0, y: 0, w: 16, h: 16, color: c }] }); };
    paint('#2040ff');
    e.run('model_create', { name: 'm', unwrap: false, parts: [{ type: 'box', w: 32, h: 32, d: 32, texture: 'skin' }] });
    const three = async () => sha((await e.run('model_preview', { name: 'm', renderer: 'three', views: ['front'], size: 96 })).image);
    const soft = () => sha(e.run('model_preview', { name: 'm', views: ['front'], size: 96 }).image);
    const blue = await three(), blueSoft = soft();
    assert.equal(await three(), blue, 'unchanged model: the same picture (from the cache)');
    // 1. edit the texture's pixels
    e.run('draw', { canvas: 'skin', commands: [{ op: 'rect', x: 0, y: 0, w: 16, h: 8, color: '#ffff00' }] });
    const edited = await three();
    assert.notEqual(edited, blue, 'a pixel edit shows');
    e.run('undo', { canvas: 'skin' });
    assert.equal(await three(), blue, 'undo brings the old picture back');
    // 2. delete the texture and recreate it with the same name and the same number of edits
    const t1 = e.run('delete', { canvas: 'skin' });
    paint('#ff2020');
    const red = await three();
    assert.notEqual(soft(), blueSoft, 'the software preview changed');
    assert.notEqual(red, blue, 'and so does the three preview (no stale texture)');
    // 3. restore the first texture from the trash
    e.run('delete', { canvas: 'skin' });
    assert.ok(t1.trash, `the delete went to the trash: ${JSON.stringify(t1)}`);
    e.run('cleanup_restore', { ids: [t1.trash] });
    assert.equal(await three(), blue, 'the restored texture shows again');
    // 4. a geometry edit
    e.run('model_update', { name: 'm', set: { 0: { w: 48 } } });
    assert.notEqual(await three(), blue, 'a geometry edit shows');
  } finally { setPreviewService(old); await s.close(); }
});

// ---- failures are fast and say what broke ----
test('a broken page fails fast with its own error in the note, without trying other browsers', { skip: skipRest }, async () => {
  const good = pageAssets({ ...process.env });
  for (const [html, want] of [
    [good.html.replace('<body', '<body><script>throw new Error("broken preview page")</script><span'), /broken preview page/],
    [good.html.replace(/src="[^"]+page\.js"/, 'src="/app/missing.js"'), /404 for \/app\/missing\.js/],
  ]) {
    const s = new RenderService({ assets: { ...good, html } });
    const old = setPreviewService(s);
    try {
      const e = new Engine({ home: tmp() });
      crate(e);
      const t0 = Date.now();
      const r = await e.run('model_preview', { name: 'crate', renderer: 'three', views: ['iso'], size: 64 });
      const ms = Date.now() - t0;
      assert.match(r.renderer, /^software \(preview page failed: /);
      assert.match(r.renderer, want);
      assert.ok(ms < 15_000, `fell back in ${ms} ms`);
      assert.equal(s.stats.launches, 0);
    } finally { setPreviewService(old); await s.close(); }
  }
});

test('network isolation: no request, WebSocket or iframe from the page reaches a local listener; bad URLs get a 400', { skip: skipRest, timeout: 120_000 }, async () => {
  let hits = 0;
  const server = net.createServer((c) => { hits++; c.destroy(); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  let unhandled = 0;
  const onUnhandled = () => { unhandled++; };
  process.on('unhandledRejection', onUnhandled);
  const s = new RenderService();
  try {
    await s.start();
    const page = s.slots[0].page;
    const res = await page.evaluate(async (p) => {
      const t = (x) => Promise.race([x, new Promise((r) => setTimeout(() => r('timeout'), 2000))]);
      const u = `http://127.0.0.1:${p}/x`;
      const out = {};
      out.fetch = await t(fetch(u).then(() => 'ok', () => 'err'));
      out.ws = await t(new Promise((r) => { const w = new WebSocket(`ws://127.0.0.1:${p}/`); w.onopen = () => r('open'); w.onerror = () => r('error'); w.onclose = () => r('closed'); }));
      out.img = await t(new Promise((r) => { const i = new Image(); i.onload = () => r('ok'); i.onerror = () => r('err'); i.src = u; }));
      out.beacon = navigator.sendBeacon(u, 'x');
      out.iframe = await t(new Promise((r) => { const f = document.createElement('iframe'); f.onload = () => r('load'); f.src = u; document.body.appendChild(f); }));
      out.name = await t(fetch('http://example.com/').then(() => 'ok', () => 'err'));
      out.bad = await fetch('/app/%E0%A4%A').then((x) => x.status, () => 'err');
      return out;
    }, port);
    await sleep(1500);
    assert.equal(hits, 0, `a connection reached the listener: ${JSON.stringify(res)}`);
    assert.notEqual(res.ws, 'open');
    assert.notEqual(res.fetch, 'ok');
    assert.equal(res.bad, 400, 'a malformed URL is answered 400');
    assert.equal(unhandled, 0, 'nothing the page asks for throws into this process');
    // the preview origin still works after all that
    const r = await shot(s);
    assert.match(r.renderer, /^three /);
  } finally {
    process.off('unhandledRejection', onUnhandled);
    await s.close();
    server.close();
  }
});

test('P0.1: a smooth model previews with three.js by default, at its real size (the same drawn pixels as its pixel twin)', { skip: skipRest }, async () => {
  const s = new RenderService();
  const old = setPreviewService(s);
  try {
    const e = new Engine({ home: tmp() });
    e.run('model_create', { name: 'px', unwrap: false, parts: [{ type: 'box', w: 32, h: 16, d: 16, color: '#8a5a32' }] });
    e.run('model_create', { name: 'sm', unwrap: false, style: 'smooth', parts: [{ type: 'box', w: 1, h: 0.5, d: 0.5, color: '#8a5a32' }] });
    const a = await e.run('model_preview', { name: 'px', renderer: 'three', views: ['iso', 'front'], size: 128 });
    const b = await e.run('model_preview', { name: 'sm', views: ['iso', 'front'], size: 128 });
    assert.match(b.renderer, /^three \((GPU|software GL)(, retried)?\)$/, b.renderer);
    assert.deepEqual(b.views.map((v) => v.view), a.views.map((v) => v.view));
    b.views.forEach((v, i) => { assert.ok(v.pixels > 200, `${v.view} draws the model`); assert.ok(Math.abs(v.pixels - a.views[i].pixels) <= Math.max(4, a.views[i].pixels * 0.01), `${v.view}: ${v.pixels} vs pixel twin ${a.views[i].pixels}`); });
  } finally { setPreviewService(old); await s.close(); }
});

test('E1: a mirrored scene instance faces outward in three.js (lit and coloured like its original, not black)', { skip: skipRest }, async () => {
  const s = new RenderService();
  const old = setPreviewService(s);
  try {
    const e = new Engine({ home: tmp() });
    const S = { style: 'smooth', unwrap: false };
    e.run('model_create', { name: 'deck', ...S, class: 'structure', parts: [{ type: 'box', w: 12, h: 0.2, d: 12, color: '#dddddd' }] });
    e.run('model_create', { name: 'asym', ...S, parts: [{ type: 'box', w: 1, h: 1, d: 1, color: '#3388ff' }, { type: 'wedge', w: 1, h: 0.6, d: 1, at: [1, 0, 0], turn: 1, color: '#ffcc00' }] });
    e.run('model_create', { name: 'mir', ...S, scene: { ground: 'deck' }, parts: [{ type: 'model', model: 'deck', name: 'deck' }, { type: 'group', name: 'g', mirror: 'x', parts: [{ type: 'model', model: 'asym', name: 'a', at: [3, 0, 0] }] }] });
    const r = await e.run('model_preview', { name: 'mir', renderer: 'three', views: ['top'], size: 256 });
    assert.match(r.renderer, /^three/);
    const img = decodePNG(Buffer.from(r.image));
    // colourful pixels (blue box, yellow wedge) on each side of the image centre: the mirrored copy is at -x
    let left = 0, right = 0;
    for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 4, d = img.data;
      const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
      if (mx > 120 && mx - mn > 80) { if (x < img.width / 2) left++; else right++; }
    }
    assert.ok(right > 50, `the original copy is drawn (${right} px)`);
    assert.ok(left > right * 0.6, `the mirrored copy is drawn lit and coloured, not inside out (${left} px vs ${right} px)`);
  } finally { setPreviewService(old); await s.close(); }
});
