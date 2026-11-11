// The warm render service behind `preview {renderer:"three"}`: one headless Chromium owned by this process,
// started on the first three preview, reused across calls, closed after an idle timeout and on exit.
//
// Playwright is an OPTIONAL dependency, resolved lazily here and nowhere else: the server starts and every op works
// without it (the preview falls back to the software rasterizer with a one-line note). Resolution order:
// AGENT_ART_PLAYWRIGHT (a module name or a package folder), playwright, playwright-core, @playwright/test.
// AGENT_ART_PREVIEW_BROWSER=none turns the browser off (the fallback test uses it); =hardware|swiftshader forces a rung.
//
// Launch ladder (docs/plans/spikes/S2.md, "Playwright launch options"): full Chromium in new headless (hardware GPU,
// no flags), then chromium-headless-shell with the GPU flags, then SwiftShader. The page reports the GL renderer
// string, so the reply says which GPU kind drew the image.
//
// Lifecycle: pages run one job each (at most MAX_PAGES at once, the rest queue). A crashed page, a lost WebGL context
// or a shader that failed to compile is retried once on a fresh page; a render over the time budget closes its page and fails.
// Every failure is a PreviewError the caller turns into the software image plus a note. No orphan browsers: the idle
// timer closes the browser; Playwright kills it when this process exits (exit, SIGINT/SIGTERM/SIGHUP, uncaught
// exception); and the browser talks over a pipe, so it exits by itself if this process is killed hard. The CLI closes
// the service before it exits (closePreview), so a one-shot `agent-art tool` call does not wait for the idle timer.
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import { pageAssets, answer, ORIGIN } from './page.js';

export const INSTALL_HINT = 'npm i playwright && npx playwright install chromium';
const shortErr = (e) => String(e?.message || e).split('\n')[0].replace(/\s+/g, ' ').slice(0, 160);
const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);

export class PreviewError extends Error {
  /**
   * @param {string} message one line, said in the reply's renderer note
   * @param {{ unavailable?: boolean }} [o] unavailable: the browser is not installed or turned off (an expected state,
   *   not a fault: tests skip on it); every other PreviewError is a failure of the preview itself
   */
  constructor(message, { unavailable = false } = {}) { super(message); this.name = 'PreviewError'; this.unavailable = unavailable; }
}

/** Resolve Playwright (or say why not). Never throws anything but PreviewError. */
export function loadPlaywright(env = process.env) {
  const sw = String(env.AGENT_ART_PREVIEW_BROWSER || '').toLowerCase();
  if (/^(none|off|0|false|no)$/.test(sw)) throw new PreviewError(`browser off (AGENT_ART_PREVIEW_BROWSER=${env.AGENT_ART_PREVIEW_BROWSER})`, { unavailable: true });
  const req = createRequire(import.meta.url);
  const pick = (m) => (m?.chromium ? m : m?.default?.chromium ? m.default : null);
  if (env.AGENT_ART_PLAYWRIGHT) {
    // an explicit choice is used or reported, never silently replaced by another install
    let m, why = 'it has no chromium export';
    try { m = req(env.AGENT_ART_PLAYWRIGHT); } catch (e) { why = shortErr(e); }
    const pw = pick(m);
    if (pw) return pw;
    throw new PreviewError(`AGENT_ART_PLAYWRIGHT=${env.AGENT_ART_PLAYWRIGHT} is not a Playwright install (${why})`);
  }
  for (const t of ['playwright', 'playwright-core', '@playwright/test']) {
    try { const pw = pick(req(t)); if (pw) return pw; } catch { /* next */ }
  }
  throw new PreviewError(`no Playwright found (${INSTALL_HINT})`, { unavailable: true });
}

const MARK = `--agent-art-preview=${process.pid}`;
/** The ladder; `force` (hardware | swiftshader) starts at that rung. */
export function launchLadder(force = '', platform = process.platform) {
  const gpu = ['--enable-gpu', '--ignore-gpu-blocklist', ...(platform === 'win32' ? ['--use-angle=d3d11'] : [])];
  const all = [
    { name: 'hardware', opts: { headless: true, channel: 'chromium', args: [MARK] } },
    { name: 'gpu-shell', opts: { headless: true, args: [...gpu, MARK] } },
    { name: 'swiftshader', opts: { headless: true, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', MARK] } },
  ];
  if (force === 'swiftshader') return all.slice(2);
  if (force === 'hardware') return all.slice(0, 2);
  return all;
}
/** The marker every browser of this process carries on its command line (tests look for leftovers by it). */
export const BROWSER_MARK = MARK;

const FAIL_TTL = 60_000;
/** The page failed to load or threw: a fault of the page, not of the browser rung. */
class PageFault extends Error {}

// Network isolation: requests to the preview origin are answered by interception (they never reach the network
// stack), WebSockets are closed by routeWebSocket, and everything else that would open a connection (an iframe
// navigation, a speculative preconnect, an IP literal) is sent to a proxy whose host cannot resolve.
const ISOLATION_ARGS = ['--host-resolver-rules=MAP * ~NOTFOUND', '--disable-background-networking', '--disable-features=NetworkPrediction,Prerender2'];
const ISOLATION_PROXY = { server: 'http://agent-art-no-network.invalid:9', bypass: '<-loopback>' };

export class RenderService {
  /** assets: the page to serve instead of pageAssets(env) (tests: a broken page). */
  constructor({ env = process.env, idleMs, timeoutMs, maxPages, startMs, assets } = {}) {
    this.assetsOverride = assets || null;
    this.env = env;
    this.idleMs = num(idleMs ?? env.AGENT_ART_PREVIEW_IDLE_MS, 120_000);
    this.timeoutMs = num(timeoutMs ?? env.AGENT_ART_PREVIEW_TIMEOUT_MS, 30_000);
    this.maxPages = Math.max(1, Math.min(4, Math.round(num(maxPages ?? env.AGENT_ART_PREVIEW_PAGES, 2))));
    this.startMs = num(startMs ?? env.AGENT_ART_PREVIEW_START_MS, 15_000);
    this.browser = null; this.context = null; this.rung = null; this.info = null;
    this.starting = null; this.failed = null;   // failed: {message, at} of the last start that found no browser
    this.slots = []; this.waiters = []; this.opening = 0;
    this.glbs = new Map();
    this.timer = null;
    this.stats = { launches: 0, renders: 0, retries: 0, crashes: 0, lost: 0, timeouts: 0, closed: 0 };
  }

  /** Launch (once) the first rung that gives a page with WebGL. Rejects with PreviewError. */
  start() {
    if (this.browser) return Promise.resolve();
    // a failed start is remembered for a minute: every preview in between falls back at once instead of relaunching
    if (this.failed && Date.now() - this.failed.at < FAIL_TTL) return Promise.reject(new PreviewError(this.failed.message));
    if (!this.starting) {
      this.starting = this._start().then(() => { this.failed = null; }, (e) => {
        const err = e instanceof PreviewError ? e : new PreviewError(`browser start failed (${shortErr(e)})`);
        this.failed = { message: err.message, at: Date.now() };
        throw err;
      }).finally(() => { this.starting = null; });
    }
    return this.starting;
  }
  async _start() {
    const pw = loadPlaywright(this.env);
    const assets = this.assetsOverride || pageAssets(this.env);
    if (assets.error) throw new PreviewError(assets.error);
    this.assets = assets;
    const force = String(this.env.AGENT_ART_PREVIEW_BROWSER || '').toLowerCase();
    // the whole start-up (every rung) has one budget: a broken setup falls back in seconds, not minutes
    const deadline = Date.now() + this.startMs;
    const left = () => Math.max(1000, deadline - Date.now());
    const why = [];
    for (const rung of launchLadder(force)) {
      if (Date.now() >= deadline) { why.push(`${rung.name}: start-up budget of ${Math.round(this.startMs / 1000)} s used up`); break; }
      let browser = null;
      try {
        const t0 = performance.now();
        browser = await pw.chromium.launch({ ...rung.opts, args: [...rung.opts.args, ...ISOLATION_ARGS], proxy: ISOLATION_PROXY, timeout: left() });
        const context = await browser.newContext({ viewport: { width: 64, height: 64 }, deviceScaleFactor: 1, serviceWorkers: 'block' });
        await context.route('**/*', async (route) => {
          // every request gets an answer, and nothing a page asks for can throw into this process
          try {
            let r;
            try { r = answer(this.assets, this.glbs, route.request().url()); } catch (e) { r = { status: 500, body: shortErr(e) }; }
            if (r.status === 403) await route.abort('blockedbyclient');
            else await route.fulfill({ status: r.status, contentType: r.contentType, body: r.body, headers: { 'cache-control': 'no-store' } });
          } catch { /* the page or browser went away mid-request */ }
        });
        // WebSockets are not HTTP requests: close every one before it connects anywhere
        await context.routeWebSocket(/.*/, (ws) => ws.close());
        this.browser = browser; this.context = context; this.rung = rung.name;
        const slot = await this._newSlot(left());
        this.info = { ...slot.info, rung: rung.name, page: assets.mode, launch_ms: Math.round(performance.now() - t0) };
        this.stats.launches++;
        browser.on('disconnected', () => { if (this.browser === browser) this._reset(); });
        this._arm();
        return;
      } catch (e) {
        this.browser = null; this.context = null; this.slots = [];
        await browser?.close().catch(() => {});
        // the page itself is broken (a script error, a missing file): another browser would not help; say what broke
        if (e instanceof PageFault) throw new PreviewError(`preview page failed: ${e.message}`);
        why.push(`${rung.name}: ${shortErr(e)}`);
      }
    }
    const missing = why.some((w) => /Executable doesn't exist|browserType\.launch: .*(not found|install)/i.test(w));
    if (missing) throw new PreviewError('no Chromium for Playwright (npx playwright install chromium)', { unavailable: true });
    throw new PreviewError(`no WebGL browser (${why[why.length - 1] || 'launch failed'})`);
  }

  /** Open a page and wait until it is ready; a page error, a failed page file or a crash ends the wait at once (PageFault). */
  async _newSlot(budget = this.startMs) {
    const page = await this.context.newPage();
    const slot = { page, busy: false, dead: false, info: null };
    let fault = null, onFault;
    const faulted = new Promise((_, rej) => { onFault = (m) => { if (!fault) { fault = new PageFault(m); rej(fault); } }; });
    faulted.catch(() => {});
    const onError = (err) => onFault(shortErr(err));
    const onConsole = (m) => { if (m.type() === 'error') onFault(shortErr(m.text())); };
    const onResponse = (r) => { if (r.status() >= 400 && r.url().startsWith(ORIGIN)) onFault(`${r.status()} for ${new URL(r.url()).pathname}`); };
    page.on('pageerror', onError); page.on('console', onConsole); page.on('response', onResponse);
    page.on('crash', () => { slot.dead = true; this.stats.crashes++; onFault('the page crashed'); });
    page.on('close', () => { slot.dead = true; });
    try {
      const t = Math.max(1000, budget);
      await Promise.race([page.goto(`${ORIGIN}/index.html`, { timeout: t }), faulted]);
      await Promise.race([page.waitForFunction(() => document.body?.dataset.state === 'ready', null, { timeout: t }), faulted]);
      slot.info = await page.evaluate(() => /** @type {any} */ (window).agentArtPreview.init());   // WebGL: a rung failure, not a PageFault
    } catch (e) {
      await page.close().catch(() => {});   // no WebGL, or the page did not load: do not keep a broken page
      throw e;
    } finally {
      page.off('pageerror', onError); page.off('console', onConsole); page.off('response', onResponse);
    }
    this.slots.push(slot);
    return slot;
  }
  async _acquire() {
    for (;;) {
      this.slots = this.slots.filter((s) => !s.dead);
      const free = this.slots.find((s) => !s.busy);
      if (free) { free.busy = true; return free; }
      if (this.slots.length + this.opening < this.maxPages) {
        this.opening++;   // pages being opened count against the bound too (the open is async)
        try { const s = await this._newSlot(); s.busy = true; return s; } finally { this.opening--; }
      }
      await new Promise((r) => this.waiters.push(r));
    }
  }
  _release(slot) {
    slot.busy = false;
    const w = this.waiters.shift();
    if (w) w();
  }
  async _kill(slot) {
    slot.dead = true;
    this.slots = this.slots.filter((s) => s !== slot);
    // a page stuck in a GPU call may not close quickly: do not wait on it for more than a few seconds
    let t;
    await Promise.race([slot.page.close().catch(() => {}), new Promise((r) => { t = setTimeout(r, 5000); t.unref?.(); })]);
    clearTimeout(t);
    const w = this.waiters.shift();
    if (w) w();
  }

  /**
   * Render a job: glbs (Buffers) + the page job (cams, shots, size, lighting, ao). -> {shots, info, ms, retried}
   * Rejects with PreviewError (the caller falls back to the software image).
   */
  async render(glbs, job) {
    await this.start();
    this._disarm();
    const id = crypto.randomBytes(12).toString('hex');
    const urls = glbs.map((b, i) => { const k = `${id}/${i}.glb`; this.glbs.set(k, b); return `${ORIGIN}/glb/${k}`; });
    let retried = 0, lastWhy = '';
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        if (!this.browser) await this.start();
        let timer, slot = null;
        try {
          slot = await this._acquire();
          const run = slot.page.evaluate((j) => /** @type {any} */ (window).agentArtPreview.render(j), { ...job, glbs: urls, timeout: this.timeoutMs });
          run.catch(() => {});   // after a timeout the page is closed under it: that rejection is expected, not unhandled
          const budget = this.timeoutMs < 10_000 ? `${this.timeoutMs} ms` : `${Math.round(this.timeoutMs / 1000)} s`;
          const out = await Promise.race([run, new Promise((_, rej) => { timer = setTimeout(() => rej(new PreviewError(`three render timed out after ${budget}`)), this.timeoutMs); })]);
          clearTimeout(timer);
          // a failed frame is told by the GPU state, not by its content: an empty frame (a camera looking away) is valid
          if (out.lost || out.shaderErrors || !out.idle) {
            this.stats.lost++;
            lastWhy = out.lost ? 'WebGL context lost' : out.shaderErrors ? `${out.shaderErrors} shader error(s)` : 'renderer never went idle';
            await this._kill(slot);
            retried++; this.stats.retries++;
            continue;
          }
          this._release(slot);
          this.stats.renders++;
          this.last = { ...out.ms, textureHits: out.textureHits, retried };   // the page's own timing of the last render (bench, debugging)
          return { ...out, info: { ...out.info, rung: this.rung, page: this.assets.mode }, retried };
        } catch (e) {
          clearTimeout(timer);
          if (e instanceof PreviewError) { this.stats.timeouts++; if (slot) await this._kill(slot); throw e; }
          // page crash / closed / evaluate failure: one more try on a fresh page
          lastWhy = shortErr(e);
          if (slot) await this._kill(slot);
          if (!this.browser?.isConnected()) this._reset();
          retried++; this.stats.retries++;
        }
      }
      throw new PreviewError(`three render failed twice (${lastWhy})`);
    } finally {
      for (let i = 0; i < glbs.length; i++) this.glbs.delete(`${id}/${i}.glb`);
      this._arm();
    }
  }

  _arm() {
    this._disarm();
    if (!this.browser) return;
    this.timer = setTimeout(() => { if (!this.slots.some((s) => s.busy)) this.close(); else this._arm(); }, this.idleMs);
    this.timer.unref?.();
  }
  _disarm() { if (this.timer) { clearTimeout(this.timer); this.timer = null; } }
  _reset() { this.browser = null; this.context = null; this.slots = []; this.info = null; }

  /** True while a browser is up. */
  get alive() { return !!this.browser && this.browser.isConnected(); }

  /** Close the browser (idempotent). */
  async close() {
    this._disarm();
    if (this.starting) await this.starting.catch(() => {});
    const b = this.browser;
    this._reset();
    for (const w of this.waiters.splice(0)) w();
    if (b) { this.stats.closed++; await b.close().catch(() => {}); }
  }
}

/** The process-wide service (lazy). */
let service = null;
export function previewService() {
  if (!service) service = new RenderService();
  return service;
}
/** Close the process-wide service if one was started (the CLI calls this before it exits). */
export async function closePreview() {
  const s = service;
  service = null;
  if (s) await s.close();
}
/** For tests: a fresh service with its own settings replaces the process-wide one. */
export function setPreviewService(s) {
  const old = service;
  service = s;
  return old;
}
