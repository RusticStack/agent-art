// Broker: one process per workspace home that runs the CLI's tool, op and batch calls.
//
// `agent-art tool|op|batch` find the broker of their home through `<home>/cache/broker.json`
// (pid, port, token, stamp) or start it detached, and send the whole call to it. The broker runs
// each call in a worker thread on a fresh Engine of that home, exactly as a fresh CLI process does
// (same Engine code, same runTool, same packResult), so replies and written files are the same
// bytes. What is shared is the loaded and compiled program and its warm caches, and an admission
// queue: every call declares a memory class and the queue admits calls while the sum of their
// estimates stays under a budget (half of the memory available when the broker started).
//
// Off with `--in-process` or AGENT_ART_NO_BROKER=1 (the old path). When the broker cannot be
// reached or started, or it runs another version, home or set-up, the call runs in-process and
// one note goes to stderr; replies never carry broker notes.
//
// This module is loaded by the thin client, so it imports only node: built-ins at the top.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

export const BROKER_HEADER = 'x-agent-art-broker';
const MB = 1048576;

/** Memory estimate (MB) per class; the admission queue sums these. */
export const CLASS_MB = { small: 64, render: 256, heavy3d: 1536 };
const RENDER_ACTIONS = new Set(['render', 'preview', 'export', 'bake', 'unwrap', 'look', 'sheet']);
const RENDER_TOOLS = new Set(['art_planet', 'art_fp', 'art_audio', 'art_fx', 'art_sheet', 'art_export', 'art_hud', 'art_view', 'art_critique']);
/** Tools of the 2D and released lists; any other art_* tool is a 3D-profile tool. */
const RELEASED = new Set(['art_anim', 'art_animation', 'art_asset', 'art_audio', 'art_canvas', 'art_cleanup', 'art_create_canvas', 'art_critique', 'art_draw', 'art_export', 'art_fp', 'art_fx', 'art_graph', 'art_help', 'art_hud', 'art_import', 'art_info', 'art_layer', 'art_list', 'art_minecraft', 'art_model', 'art_open_ui', 'art_palette', 'art_planet', 'art_project', 'art_read', 'art_review', 'art_rig', 'art_sheet', 'art_undo', 'art_view']);

/** The memory class of one call: `small`, `render` or `heavy3d`. */
export function memoryClass(call) {
  if (call.kind === 'batch') {
    const cs = (call.items || []).map((it) => memoryClass({ kind: 'op', name: it.op }));
    return cs.includes('heavy3d') ? 'heavy3d' : cs.includes('render') ? 'render' : 'small';
  }
  const name = String(call.name || '');
  if (call.kind === 'op') return /render|preview|export|sheet|bake|planet|fx_|audio|look/.test(name) ? 'render' : 'small';
  if (!RELEASED.has(name)) return 'heavy3d';
  if (RENDER_TOOLS.has(name)) return 'render';
  if ((name === 'art_model' || name === 'art_asset' || name === 'art_rig' || name === 'art_anim') && RENDER_ACTIONS.has(String(call.args?.action || ''))) return 'render';
  return 'small';
}

/** AGENT_ART_NO_BROKER=1 (or true/yes) turns the broker off. */
export function brokerOff(env = process.env) {
  return /^(1|true|yes|on)$/i.test(String(env.AGENT_ART_NO_BROKER || ''));
}

const same = (p) => { const r = path.resolve(String(p || '')); return process.platform === 'win32' ? r.toLowerCase() : r; };
export const sameHome = (a, b) => same(a) === same(b);

/**
 * Node flags the broker is started with: the client's own, without preloads and inspector flags
 * (a measuring preload belongs to the client process only).
 */
export function forwardedFlags(execArgv = process.execArgv) {
  const out = [];
  for (let i = 0; i < execArgv.length; i++) {
    const f = execArgv[i];
    if (/^(--import|--require|-r|--loader|--experimental-loader)$/.test(f)) { i++; continue; }
    if (/^(--import|--require|--loader|--experimental-loader)=/.test(f) || /^--inspect/.test(f) || /^--max-old-space-size/.test(f)) continue;
    out.push(f);
  }
  return out;
}

/** Environment that can change what an op does: it must match between the client and the broker. */
const STAMP_ENV = /^(AGENT_ART_(?!HOME$|PORT$|DEBUG|NO_BROKER$|BROKER_|OPEN$|PROFILE$|PROJECT$).*|NODE_OPTIONS|PLAYWRIGHT_BROWSERS_PATH|EYE_DEBUG|TZ|LANG|LC_ALL)$/;

/**
 * What a client and a broker must agree on: package version and folder, the program's code (in a
 * source checkout the newest source file time), the Node version, forwarded flags and the
 * environment that ops read. Two processes with the same stamp run the same code the same way.
 */
export function brokerStamp({ root, version, env = process.env, execArgv = process.execArgv, codeTime = codeStamp(root) }) {
  const e = Object.keys(env).filter((k) => STAMP_ENV.test(k)).sort().map((k) => `${k}=${env[k]}`);
  const parts = [version, same(root), process.version, codeTime, forwardedFlags(execArgv).join(' '), ...e];
  return crypto.createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 16);
}

/** Newest modification time of the program: dist/main.js in the package, the src tree in a checkout. */
export function codeStamp(root) {
  const dist = path.join(root, 'dist', 'main.js');
  const src = path.join(root, 'src');
  let newest = 0;
  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(js|ts|json|mjs)$/.test(e.name)) { try { const t = fs.statSync(p).mtimeMs; if (t > newest) newest = t; } catch { /* gone */ } }
    }
  };
  if (fs.existsSync(path.join(src, 'engine.js'))) walk(src);
  else { try { newest = fs.statSync(dist).mtimeMs; } catch { /* none */ } }
  return String(Math.round(newest));
}

export const lockFile = (home) => path.join(home, 'cache', 'broker.json');
const startLock = (home) => path.join(home, 'cache', 'broker.lock');

function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

function readJSON(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

/**
 * GET a JSON reply from 127.0.0.1 with node:http (lighter to load than fetch, which the thin client
 * would otherwise pay for). Rejects on a network error, a timeout or a body that is not JSON.
 */
export function getJSON(url, { timeout = 1000, headers = {}, method = 'GET' } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers, timeout }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => { try { resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) }); } catch (e) { reject(e); } });
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}

async function health(b, timeout = 1500) {
  try {
    const r = await getJSON(`http://127.0.0.1:${b.port}/broker/health`, { headers: { [BROKER_HEADER]: b.token }, timeout });
    if (r.status !== 200) return null;
    const h = r.body;
    return h && h.app === 'agent-art-broker' && h.pid === b.pid ? h : null;
  } catch {
    return null;
  }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Find the broker of `home` or start it. Returns `{ broker }` (port, token, pid) or `{ note }`
 * (why this call runs in-process; one line for stderr).
 */
export async function findBroker({ home, version, root, stamp, entry = process.argv[1], startMs = 15000 }) {
  const want = (b, h) => {
    if (h.version !== version || !sameHome(h.root, root)) return { note: `note: the broker of ${home} runs Agent Art ${h.version} from ${h.root}; this CLI is ${version} from ${root}; this call runs in-process (stop it with: agent-art broker stop)` };
    if (!sameHome(h.home, home)) return { note: `note: the broker found in ${home} serves ${h.home}; this call runs in-process` };
    if (h.stamp !== stamp) return { note: `note: the broker of ${home} was started with other code, flags or environment; this call runs in-process (stop it with: agent-art broker stop)` };
    return { broker: b };
  };
  const file = lockFile(home);
  const deadline = Date.now() + startMs;
  let started = false;
  while (Date.now() < deadline) {
    const b = readJSON(file);
    if (b) {
      const h = await health(b);
      if (h) return want(b, h);
      if (!alive(b.pid)) { try { if (readJSON(file)?.pid === b.pid) fs.rmSync(file, { force: true }); } catch { /* another client took it */ } }
    }
    if (!started) {
      const got = takeStartLock(home);
      if (got) {
        started = true;
        try {
          const child = spawnBroker({ home, entry });
          if (!child) return { note: `note: the broker of ${home} could not be started; this call runs in-process` };
          const until = Date.now() + startMs;
          while (Date.now() < until) {
            const nb = readJSON(file);
            if (nb && nb.pid === child.pid) { const h = await health(nb, 3000); if (h) return want(nb, h); }
            if (child.exitCode !== null) break;
            await wait(25);
          }
          return { note: `note: the broker of ${home} did not start in ${Math.round(startMs / 1000)} s; this call runs in-process` };
        } finally {
          releaseStartLock(home);
        }
      }
    }
    await wait(40); // another client is starting it
  }
  return { note: `note: the broker of ${home} did not answer; this call runs in-process` };
}

/** The start lock: one client starts the broker; a lock whose holder died, or that is old, is taken over. */
export function takeStartLock(home) {
  const f = startLock(home);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  for (let i = 0; i < 2; i++) {
    try {
      fs.writeFileSync(f, JSON.stringify({ pid: process.pid, at: Date.now() }), { flag: 'wx' });
      return true;
    } catch (e) {
      if (e.code !== 'EEXIST') return false;
      const l = readJSON(f);
      const stale = !l || !alive(l.pid) || Date.now() - Number(l.at || 0) > 30000;
      if (!stale) return false;
      try { fs.rmSync(f, { force: true }); } catch { return false; }
    }
  }
  return false;
}
function releaseStartLock(home) {
  try { if (readJSON(startLock(home))?.pid === process.pid) fs.rmSync(startLock(home), { force: true }); } catch { /* gone */ }
}

/** Start the broker detached, through the entry (so it uses the compile cache), with explicit Node flags. */
function spawnBroker({ home, entry }) {
  if (!entry || !fs.existsSync(entry)) return null;
  const pct = Number(process.env.AGENT_ART_BROKER_HEAP_PCT) || 50;
  const args = [`--max-old-space-size-percentage=${pct}`, ...forwardedFlags(), entry, 'broker', '--home', home];
  try {
    const child = spawn(process.execPath, args, { detached: true, stdio: 'ignore', windowsHide: true, env: process.env });
    child.on('error', () => {});
    child.unref();
    return child;
  } catch {
    return null;
  }
}

/** Send one call to the broker. Returns its JSON reply ({ok, ...}). */
export async function brokerCall(b, call) {
  const body = JSON.stringify(call);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: b.port, path: '/broker/call', method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), [BROKER_HEADER]: b.token } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { reject(new Error(`the broker sent an unreadable reply (${e.message})`)); }
      });
      res.on('error', reject);
    });
    req.on('error', (e) => reject(new Error(`the broker of this home stopped during the call (${e.code || e.message}); run it again, or with --in-process`)));
    req.end(body);
  });
}

/** Ask the broker of `home` to stop. Returns true when one answered. */
export async function stopBroker(home) {
  const b = readJSON(lockFile(home));
  if (!b) return false;
  try {
    return (await getJSON(`http://127.0.0.1:${b.port}/broker/stop`, { method: 'POST', headers: { [BROKER_HEADER]: b.token }, timeout: 3000 })).status === 200;
  } catch {
    return false;
  }
}

/** Status of the broker of `home` (its health reply), or null. */
export async function brokerStatus(home) {
  const b = readJSON(lockFile(home));
  return b ? health(b) : null;
}

/**
 * Admission queue: FIFO; a call is admitted when a thread is free and the estimates of the
 * running calls plus its own stay under the budget (a call is always admitted when nothing runs).
 * `perThread` > 1 scales the threads in use with demand: one per `perThread` calls running or
 * waiting, up to `threads`. Each thread holds its own copy of the program, so fewer threads than
 * callers is where the memory is saved, and more callers get more threads so none waits long.
 */
export class Admission {
  constructor({ budgetMb, threads, perThread = 1 }) {
    this.budgetMb = budgetMb;
    this.threads = threads;
    this.perThread = perThread;
    this.used = 0;
    this.running = 0;
    this.queue = [];
  }
  admit(mb) {
    return new Promise((resolve) => { this.queue.push({ mb, resolve }); this.pump(); });
  }
  release(mb) {
    this.used -= mb;
    this.running--;
    this.pump();
  }
  pump() {
    while (this.queue.length) {
      const h = this.queue[0];
      const cap = Math.min(this.threads, Math.max(1, Math.ceil((this.running + this.queue.length) / this.perThread)));
      if (this.running > 0 && (this.running >= cap || this.used + h.mb > this.budgetMb)) return;
      this.queue.shift();
      this.used += h.mb;
      this.running++;
      h.resolve();
    }
  }
}

/**
 * Run the broker for `home` in this process: an HTTP server on 127.0.0.1 (random port), the lock
 * file, worker threads started through the entry, and an idle exit.
 */
export async function runBroker({ home, version, root, stamp, entry = process.argv[1], idleMs = Number(process.env.AGENT_ART_BROKER_IDLE_MS) || 10 * 60_000 }) {
  const { Worker } = await import('node:worker_threads');
  home = path.resolve(home);
  fs.mkdirSync(path.join(home, 'cache'), { recursive: true });
  const logFile = path.join(home, 'cache', 'broker.log');
  const log = (s) => { try { fs.appendFileSync(logFile, `${new Date().toISOString()} ${process.pid} ${s}\n`); } catch { /* best effort */ } };
  const existing = readJSON(lockFile(home));
  if (existing && existing.pid !== process.pid && (await health(existing))) { log('another broker answers; exiting'); return null; }
  const token = crypto.randomBytes(24).toString('hex');
  const budgetMb = Number(process.env.AGENT_ART_BROKER_BUDGET_MB) || Math.max(512, Math.floor(process.availableMemory() / MB / 2));
  // threads: one per two calls running or waiting, up to one per 3 logical cores (8 on 24) and as many
  // render-class calls as the budget holds. AGENT_ART_BROKER_THREADS fixes the count instead.
  const fixed = Number(process.env.AGENT_ART_BROKER_THREADS);
  const threads = fixed || Math.max(1, Math.min(Math.floor(os.availableParallelism() / 3), Math.floor(budgetMb / CLASS_MB.render)));
  const adm = new Admission({ budgetMb, threads, perThread: fixed ? 1 : 2 });
  // a small young generation per thread: about 50 MB less resident memory per thread, measured
  // one write phase (canvas files, the index) at a time per store across the threads: each store
  // hashes to one of LOCK_SLOTS slots (two stores on one slot only share a lock)
  const writeLock = new Int32Array(new SharedArrayBuffer(4 * LOCK_SLOTS));
  const idle = [];
  const workers = new Set();
  let seq = 0, calls = 0, lastActive = Date.now();

  const newWorker = () => {
    const w = new Worker(entry, { workerData: { agentArtBroker: true, home, writeLock }, argv: [], stdout: false, stderr: false, resourceLimits: { maxYoungGenerationSizeMb: Number(process.env.AGENT_ART_BROKER_YOUNG_MB) || 8 } });
    w.pending = null;
    w.on('message', (m) => { const p = w.pending; w.pending = null; p?.resolve(m); });
    const fail = (why) => { workers.delete(w); const i = idle.indexOf(w); if (i >= 0) idle.splice(i, 1); const p = w.pending; w.pending = null; p?.resolve({ ok: false, error: `the broker thread stopped during the call (${why}); run it again, or with --in-process` }); };
    w.on('error', (e) => { log(`worker error: ${e.message}`); fail(e.message); });
    w.on('exit', (code) => fail(`exit ${code}`));
    workers.add(w);
    return w;
  };
  const runOnWorker = (call) => {
    const w = idle.pop() || newWorker();
    return new Promise((resolve) => { w.pending = { resolve }; w.postMessage({ id: ++seq, call }); }).then((m) => {
      if (workers.has(w)) { w.lastUsed = Date.now(); idle.push(w); }
      return m;
    });
  };

  const server = http.createServer(async (req, res) => {
    const send = (code, obj) => { const body = JSON.stringify(obj); res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(body); };
    const got = String(req.headers[BROKER_HEADER] || '');
    if (got.length !== token.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(token))) return send(403, { ok: false, error: 'wrong broker token' });
    const url = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/broker/health') {
      return send(200, { app: 'agent-art-broker', version, root, home, stamp, pid: process.pid, threads, budget_mb: budgetMb, used_mb: adm.used, running: adm.running, queued: adm.queue.length, workers: workers.size, calls, peak_rss_mb: Math.round(process.resourceUsage().maxRSS / 1024) });
    }
    if (req.method === 'POST' && url.pathname === '/broker/stop') { send(200, { ok: true }); setImmediate(shutdown); return; }
    if (req.method === 'POST' && url.pathname === '/broker/call') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      let call;
      try { call = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (e) { return send(400, { ok: false, error: e.message }); }
      const mb = CLASS_MB[memoryClass(call)];
      await adm.admit(mb);
      calls++;
      lastActive = Date.now();
      try {
        send(200, await runOnWorker(call));
      } finally {
        adm.release(mb);
        lastActive = Date.now();
      }
      return;
    }
    send(404, { ok: false, error: 'not found' });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const port = server.address().port;
  const info = { pid: process.pid, port, token, version, root, home, stamp, started: Date.now() };
  const tmp = `${lockFile(home)}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(info));
  fs.renameSync(tmp, lockFile(home));
  log(`started on port ${port}, ${threads} threads, budget ${budgetMb} MB`);

  let stopping = false;
  function shutdown() {
    if (stopping) return;
    stopping = true;
    log(`stopping after ${calls} calls`);
    try { if (readJSON(lockFile(home))?.pid === process.pid) fs.rmSync(lockFile(home), { force: true }); } catch { /* gone */ }
    server.close();
    server.closeAllConnections?.();
    Promise.allSettled([...workers].map((w) => w.terminate())).then(() => process.exit(0));
  }
  const tick = setInterval(() => {
    const now = Date.now();
    for (const w of [...idle]) if (now - (w.lastUsed || 0) > 120_000 && idle.length > 1) { idle.splice(idle.indexOf(w), 1); workers.delete(w); w.removeAllListeners('exit'); w.terminate(); }
    if (adm.running === 0 && adm.queue.length === 0 && now - lastActive > idleMs) shutdown();
    // the lock file was taken over or removed: this broker is no longer the home's broker
    const cur = readJSON(lockFile(home));
    if (adm.running === 0 && (!cur || cur.pid !== process.pid)) shutdown();
  }, Math.min(5000, Math.max(200, Math.floor(idleMs / 4))));
  tick.unref();
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  return { server, port, shutdown };
}

/**
 * The CLI's batch image write, done in the broker thread against the caller's folder (a thread
 * cannot change the process folder). Same files and the same reply and error text as in-process:
 * fs errors name the path as the caller gave it.
 */
export function saveBatchImage(result, file, cwd) {
  if (!result || !result.image || !file) return result;
  const abs = path.resolve(cwd || process.cwd(), file);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  try {
    fs.writeFileSync(abs, Buffer.from(result.image, 'base64'));
  } catch (e) {
    if (!path.isAbsolute(file) && typeof e.message === 'string') e.message = e.message.split(abs).join(file);
    throw e;
  }
  return { ...result, image: `written to ${abs}` };
}

/** Write-lock slots of the broker: one per store, by hash. */
export const LOCK_SLOTS = 64;
/** The lock slot of a store folder. */
export function lockSlot(store) {
  return crypto.createHash('sha256').update(same(store)).digest().readUInt32LE(0) % LOCK_SLOTS;
}

/**
 * The store a call runs on: the top home, or <home>/spaces/<project> when the client bound one
 * (the client resolved and checked the binding; the name is checked again here).
 */
export function callStore(home, project) {
  if (project == null) return home;
  if (typeof project !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(project)) throw new Error(`project ${JSON.stringify(project)} is not a valid name ([a-z0-9][a-z0-9._-]{0,63})`);
  return path.join(home, 'spaces', project);
}

/** Worker thread side: run calls one at a time, each on a fresh Engine, as a fresh CLI process would. */
export async function workerMain({ workerData, parentPort }) {
  const { home, writeLock } = workerData;
  const [{ Engine }, { runTool }, { packResult }, { activeProfile }, { reachStore }] = await Promise.all([
    import('./engine.js'), import('./mcp.js'), import('./server.js'), import('./profiles.js'), import('./reach.js'),
  ]);
  const lock = (i) => { while (Atomics.compareExchange(writeLock, i, 0, 1) !== 0) Atomics.wait(writeLock, i, 1, 50); };
  const unlock = (i) => { Atomics.store(writeLock, i, 0); Atomics.notify(writeLock, i, 1); };
  // what the call writes to stdout / stderr goes back to its client, in order
  const out = { stdout: '', stderr: '' };
  const capture = (stream, key) => { stream.write = (chunk, enc, cb) => { out[key] += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString(typeof enc === 'string' ? enc : 'utf8'); if (typeof enc === 'function') enc(); else if (typeof cb === 'function') cb(); return true; }; };
  capture(process.stdout, 'stdout');
  capture(process.stderr, 'stderr');
  const runOne = async (call) => {
    // unbound: Engine({ home, cwd }) exactly as before; bound: the project's store, shared files in the top home
    const store = callStore(home, call.project);
    const engine = call.project == null ? new Engine({ home, cwd: call.cwd }) : new Engine({ home: store, sharedHome: home, cwd: call.cwd });
    const slot = lockSlot(store);
    // import / adopt write (or read) a second store: both slots for the whole call, lower slot first
    const other = reachStore(home, call);
    const held = other ? [...new Set([slot, lockSlot(other)])].sort((x, y) => x - y) : null;
    if (held) for (const i of held) lock(i);
    const run = async (op, a) => packResult(await engine.run(op, a));
    const ops = [];
    const timed = call.timing ? async (op, a) => { const t = performance.now(); try { return await run(op, a); } finally { ops.push({ op, ms: Math.round(performance.now() - t) }); } } : run;
    try {
      if (call.kind === 'op') return { ok: true, result: await run(call.name, call.args) };
      if (call.kind === 'batch') {
        const results = [];
        for (const it of call.items) {
          // the item's image is written here, before the next item runs, so a failed write stops the
          // batch at the same point as in-process (no later item touches the home)
          try { results.push({ ok: true, result: saveBatchImage(await run(it.op, it.args), it.out, call.cwd) }); } catch (e) { results.push({ ok: false, error: e.message }); if (!call.keepGoing) break; }
        }
        return { ok: true, results };
      }
      const profile = activeProfile(call.profile, { AGENT_ART_PROFILE: call.profileEnv }).join(',');
      return { ok: true, content: await runTool(call.name, call.args, timed, undefined, profile), ops };
    } catch (e) {
      return { ok: false, error: e.message, ops };
    } finally {
      if (held) { try { engine.flush(); } finally { for (const i of [...held].reverse()) unlock(i); } }
      else {
        lock(slot);
        try { engine.flush(); } finally { unlock(slot); }
      }
    }
  };
  parentPort.on('message', async ({ id, call }) => {
    out.stdout = '';
    out.stderr = '';
    let r;
    try { r = await runOne(call); } catch (e) { r = { ok: false, error: e.message }; }
    parentPort.postMessage({ id, ...r, stdout: out.stdout, stderr: out.stderr });
  });
}
