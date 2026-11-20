// Perf harness: runs named cases (test/perf/cases/*.json) in a child process and records
// wall time, peak RSS / heap / external / array buffers, user and system CPU (preload
// probe.mjs), the peak working set of the whole process tree, and GPU
// utilisation and dedicated memory from the Windows counters (treemon.ps1).
//
// Use: node scripts/perf/measure.mjs [case ...] [--runs 3] [--json out.json] [--table]
//   no case names = every case. Work folders go under PERF_DIR (default
//   C:/dev-overflow/claude-tmp/OPT1/perf, or <os tmp>/agent-art-perf off Windows): runs/<pid>-<t>/<case>-<i>.
//   Fixture homes come from the shared cache (fixture-cache.mjs) and are copied into each run.
//
// A case file: {name, fixture: "empty"|"canvases-200"|"canvases-2000"|"kit"|"hard-store", seed?,
//   profile?, pre?: [{tool, args}] (unmeasured, after the fixture), and either
//   tool + args (one `agent-art tool` call) or op3d (scripts/perf/run3d.mjs op)}.
// untime?: [key]: reply keys holding a wall-clock stamp (art_list "updated" = the engine start), hashed as <T>.
// store?: {project, fixture, seed?} makes a bound case (the store copy always keeps its file times): the fixture home of store.fixture is copied
//   to <home>/spaces/<project>, and the call runs in a project folder whose .agent-art.json names
//   the project (a small project folder beside the flat home of c.fixture).
// A bound case, a case with count_opens:true, or any case under PERF_COUNT_OPENS=1 counts the files
//   the call opens in the flat home (outside spaces/) and in the stores (probe.mjs, PROBE_OPENS):
//   a bound call opens none of the flat home's.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildFixture } from './fixtures.mjs';
import { cachedFixture } from './fixture-cache.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.join(HERE, '..', '..');
export const CASES_DIR = path.join(ROOT, 'test', 'perf', 'cases');
export const PERF_DIR = process.env.PERF_DIR || (process.platform === 'win32' ? 'C:/dev-overflow/claude-tmp/OPT1/perf' : path.join(os.tmpdir(), 'agent-art-perf'));
/** Node's compile cache for every measured child, so runs are warm and repeatable. */
export const COMPILE_CACHE = path.join(PERF_DIR, 'compile-cache');
/** This process's own run folders: two harness processes on one PERF_DIR never share a home.
 *  A run's folder is removed when it passes (PERF_KEEP_RUNS=1 keeps it) and kept when it fails. */
export const RUNS_DIR = path.join(PERF_DIR, 'runs', `${process.pid}-${Date.now().toString(36)}`);

export function loadCases(names = []) {
  const all = fs.readdirSync(CASES_DIR).filter((f) => f.endsWith('.json')).sort().map((f) => {
    const c = JSON.parse(fs.readFileSync(path.join(CASES_DIR, f), 'utf8'));
    if (c.name !== f.slice(0, -5)) throw new Error(`${f}: name "${c.name}" must match the file name`);
    return c;
  });
  if (!names.length) return all;
  return names.map((n) => all.find((c) => c.name === n) || (() => { throw new Error(`unknown case "${n}"; known: ${all.map((c) => c.name).join(', ')}`); })());
}

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** Home paths that are caches, not outputs: the hard build store carries per-write bytes. */
export const SKIP = /^cache\//;
/** JSON keys that hold wall-clock stamps or timings, dropped before hashing. */
export const VOLATILE = /^(created|updated|modified|ts|ms|timings?)$|_ms$/;

/** sha256 of a file; JSON is hashed without volatile keys and with the home folder replaced. */
export function hashFile(p, home) {
  const buf = fs.readFileSync(p);
  if (!p.endsWith('.json')) return sha(buf);
  try {
    return sha(normalize(JSON.stringify(JSON.parse(buf.toString('utf8')), (k, v) => (VOLATILE.test(k) ? undefined : v)), home));
  } catch {
    return sha(buf);
  }
}

/** Reply text without timings: "ms":123 and "x_ms":123 become <T>. */
export const untimed = (t) => t.replace(/"(\w*_)?ms":\s*[\d.]+/g, '"$1ms":<T>');

/** sha256 of every file under dir, by forward-slash relative path. */
export function hashTree(dir) {
  const out = {};
  const walk = (d) => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else {
        const rel = path.relative(dir, p).split(path.sep).join('/');
        if (!SKIP.test(rel)) out[rel] = hashFile(p, dir);
      }
    }
  };
  walk(dir);
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** Reply text with the run's own folders replaced, so two runs compare. */
export function normalize(text, home, folder = null) {
  let t = text.replace(/\r\n/g, '\n');
  for (const p of [home, ROOT, ...(folder ? [folder] : [])]) {
    const bs = path.resolve(p).split('/').join('\\');
    const to = p === home ? '<HOME>' : p === folder ? '<DIR>' : '<ROOT>';
    // JSON-escaped backslashes first, then plain backslashes, then forward slashes
    for (const v of [bs.split('\\').join('\\\\'), bs, bs.split('\\').join('/')]) {
      t = t.split(v).join(to);
      t = t.split(v.toLowerCase()).join(to);
    }
  }
  return t;
}

const fixtureCache = new Map();
async function fixtureHome(c) {
  const seed = c.seed ?? 1;
  const key = `${c.fixture}-${seed}${c.pre ? '-' + sha(JSON.stringify(c.pre)).slice(0, 8) : ''}`;
  if (fixtureCache.has(key)) return fixtureCache.get(key);
  const pre = c.pre?.length ? c.pre : null;
  const dir = await cachedFixture({ name: c.fixture, seed, pre, profile: pre ? c.profile || 'default' : null }, async (dir) => {
    await buildFixture(c.fixture, dir, seed);
    if (pre) {
      const { Engine } = await import('../../src/engine.js');
      const { runTool } = await import('../../src/mcp.js');
      const engine = new Engine({ home: dir });
      try { for (const p of pre) await runTool(p.tool, p.args, (op, a) => engine.run(op, a), undefined, c.profile || 'default'); } finally { engine.flush(); }
    }
  }, (l) => console.error(l));
  fixtureCache.set(key, dir);
  return dir;
}

/** Starts the Windows tree monitor on process pid: { ready, done } promises; done gives its JSON. */
export function startMonitor(pid, seriesOut = null) {
  if (process.platform !== 'win32') return { ready: Promise.resolve(), done: Promise.resolve({ note: 'tree and GPU counters are Windows only' }) };
  const script = fs.readFileSync(path.join(HERE, 'treemon.ps1'), 'utf8');
  const enc = Buffer.from(script, 'utf16le').toString('base64');
  const m = spawn('powershell', ['-NoProfile', '-NonInteractive', '-EncodedCommand', enc], { env: { ...process.env, PERF_ROOT_PID: String(pid), PERF_SERIES_OUT: seriesOut ?? "" }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let buf = '';
  let onReady;
  const ready = new Promise((r) => (onReady = r));
  m.stdout.on('data', (d) => { buf += d; if (buf.includes('READY')) onReady(); });
  const done = new Promise((resolve) => m.on('exit', () => {
    onReady();
    const line = buf.split(/\r?\n/).find((l) => l.startsWith('{'));
    try { resolve(JSON.parse(line)); } catch { resolve({ note: `monitor gave no result: ${buf.slice(0, 200)}` }); }
  }));
  return { ready, done };
}

/**
 * Renderer delta (render-spec "Memory gate"): per sheet call (marks from run3d.mjs, {start, end}
 * in unix ms), the largest tree working set sampled from the call to its return, minus the tree
 * working set at the last sample before the call; the largest over the run's sheet calls, in MB.
 * Null without marks or samples (non-sheet cases, or off Windows).
 */
export function rendererDelta(seriesText, marksText) {
  const lines = (t) => t.split('\n').map((l) => l.trim()).filter(Boolean);
  const S = lines(seriesText).map((l) => l.split(' ').map(Number));
  const M = lines(marksText).map((l) => JSON.parse(l));
  if (!S.length || !M.length) return null;
  let best = null;
  for (const { start, end } of M) {
    let base = null, peak = null;
    for (const [t, b] of S) {
      if (t < start) base = b;
      else if (t <= end && (peak === null || b > peak)) peak = b;
    }
    if (base === null || peak === null) continue;
    const d = (peak - base) / 1048576;
    if (best === null || d > best) best = d;
  }
  return best === null ? null : Math.round(best * 10) / 10;
}

/** Wait until the broker of a run's home has removed its lock (it has exited), up to 5 s. */
async function waitGone(home) {
  const f = path.join(home, 'cache', 'broker.json');
  for (let i = 0; i < 100 && fs.existsSync(f); i++) await new Promise((r) => setTimeout(r, 50));
  await new Promise((r) => setTimeout(r, 150));
}

/** Runs case c once in a fresh copy of its fixture home. Returns metrics and output hashes.
 *  `cold` is true when the compile cache folder did not exist before this run. */
export async function runOnce(c, i = 0, { timeoutMs = 30 * 60_000, env: extraEnv = {} } = {}) {
  const fix = await fixtureHome(c);
  const work = path.join(RUNS_DIR, `${c.name}-${i}`);
  fs.rmSync(work, { recursive: true, force: true });
  const home = path.join(work, 'home');
  fs.cpSync(fix, home, { recursive: true });
  // a bound case: the project store beside the flat home, and the project folder the call starts in
  let folder = null, out = path.join(home, 'views', 'view.png');
  if (c.store) {
    const store = path.join(home, 'spaces', c.store.project);
    fs.cpSync(await fixtureHome({ fixture: c.store.fixture, seed: c.store.seed }), store, { recursive: true, preserveTimestamps: true });
    folder = path.join(work, 'folder');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, '.agent-art.json'), JSON.stringify({ version: 1, project: c.store.project }));
    out = path.join(store, 'views', 'view.png');
  }
  const before = hashTree(home);
  const probeOut = path.join(work, 'probe.jsonl');
  const go = path.join(work, 'go');
  let argv;
  if (c.op3d) argv = [path.join(ROOT, 'scripts', 'perf', 'run3d.mjs'), c.op3d];
  else {
    const argsFile = path.join(work, 'args.json');
    fs.writeFileSync(argsFile, JSON.stringify(c.args ?? {}));
    argv = [path.join(ROOT, 'bin', 'agent-art.js'), 'tool', c.tool, '@' + argsFile, '--port', '1', '--out', out];
    if (c.profile) argv.push('--profile', c.profile);
  }
  const freeMb = Math.round(os.freemem() / 1048576);
  const cold = !fs.existsSync(COMPILE_CACHE);
  // cases run in the measured process (AGENT_ART_NO_BROKER=1) unless the caller asks for the broker (corpus --broker)
  const seriesOut = path.join(work, 'series.txt');
  const marksOut = path.join(work, 'marks.jsonl');
  const env = { ...process.env, PERF_SERIES_OUT: seriesOut, PERF_MARKS: marksOut, AGENT_ART_HOME: home, PROBE_OUT: probeOut, ...(c.store || c.count_opens || process.env.PERF_COUNT_OPENS ? { PROBE_OPENS: home } : {}), PERF_GO: go, AGENT_ART_DEBUG: '', AGENT_ART_OPEN: '', NODE_COMPILE_CACHE: COMPILE_CACHE, AGENT_ART_NO_BROKER: '1', AGENT_ART_PROJECT: '', ...extraEnv };
  delete env.NODE_DISABLE_COMPILE_CACHE;
  const child = spawn(process.execPath, ['--import', pathToFileURL(path.join(HERE, 'probe.mjs')).href, ...argv], { cwd: folder ?? ROOT, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let stdout = '', stderr = '';
  child.stdout.on('data', (d) => (stdout += d));
  child.stderr.on('data', (d) => (stderr += d));
  const exited = new Promise((r) => child.on('exit', (code) => r(code)));
  const mon = startMonitor(child.pid, c.op3d ? seriesOut : null);
  await mon.ready;
  const t0 = performance.now();
  fs.writeFileSync(go, '');
  const timer = setTimeout(() => child.kill(), timeoutMs);
  const code = await exited;
  const wall = Math.round(performance.now() - t0);
  clearTimeout(timer);
  const tree = await mon.done;
  const probe = fs.existsSync(probeOut) ? JSON.parse(fs.readFileSync(probeOut, 'utf8').trim().split('\n').pop()) : {};
  const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : '');
  const renderer_delta_mb = rendererDelta(read(seriesOut), read(marksOut));
  const after = hashTree(home);
  if (!env.AGENT_ART_NO_BROKER) { const { stopBroker } = await import('../../src/broker.js'); if (await stopBroker(home)) await waitGone(home); }
  const files = Object.fromEntries(Object.entries(after).filter(([k, v]) => before[k] !== v));
  const removed = Object.keys(before).filter((k) => !(k in after));
  let reply = untimed(normalize(stdout, home, folder));
  for (const k of c.untime ?? []) reply = reply.replace(new RegExp(`"${k}":\\s*\\d+`, 'g'), `"${k}":<T>`);
  if (code === 0 && !process.env.PERF_KEEP_RUNS) fs.rmSync(work, { recursive: true, force: true });
  return {
    case: c.name, run: i, cold, code, free_mb_at_start: freeMb, wall_ms: wall, ...probe, ...tree, renderer_delta_mb,
    outputs: { reply: sha(reply), files, removed },
    reply_head: reply.slice(0, 300), stderr_tail: stderr.slice(-300),
  };
}

const r1 = (x) => Math.round(x * 10) / 10;
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); const n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
const METRICS = [['wall_ms', 'wall ms'], ['peak_rss_mb', 'node peak RSS MB'], ['tree_peak_ws_mb', 'tree peak WS MB'], ['tree_sum_own_peak_mb', 'tree sum of peaks MB'], ['renderer_delta_mb', 'renderer delta MB'], ['peak_heap_mb', 'heap MB'], ['peak_external_mb', 'external MB'], ['allocated_mb', 'allocated MB'], ['cpu_user_ms', 'CPU user ms'], ['cpu_sys_ms', 'CPU sys ms'], ['gpu_util_peak_pct', 'GPU peak %'], ['gpu_dedicated_peak_mb', 'GPU ded. MB'], ['opens_flat', 'flat-home opens'], ['opens_store', 'store opens']];

/** Median and spread (min-max) of each metric over a case's runs. */
export function summarize(runs) {
  const s = { case: runs[0].case, runs: runs.length, ok: runs.every((r) => r.code === 0), free_mb_at_start: runs.map((r) => r.free_mb_at_start), same_outputs: new Set(runs.map((r) => JSON.stringify(r.outputs))).size === 1 };
  for (const [k] of METRICS) {
    const xs = runs.map((r) => r[k]).filter((x) => typeof x === 'number');
    s[k] = xs.length ? { median: r1(median(xs)), min: r1(Math.min(...xs)), max: r1(Math.max(...xs)) } : 'n/a';
  }
  return s;
}

export function tableOf(summaries) {
  const cell = (v) => (v === 'n/a' ? 'n/a' : v.min === v.max ? `${v.median}` : `${v.median} (${v.min}-${v.max})`);
  const head = `| case | ok | ${METRICS.map(([, l]) => l).join(' | ')} | free MB at start | same outputs |`;
  const sep = `|${'---|'.repeat(METRICS.length + 4)}`;
  const rows = summaries.map((s) => `| ${s.case} | ${s.ok ? 'yes' : 'NO'} | ${METRICS.map(([k]) => cell(s[k])).join(' | ')} | ${s.free_mb_at_start.join(' / ')} | ${s.same_outputs ? 'yes' : 'NO'} |`);
  return [head, sep, ...rows].join('\n');
}

export async function measure(cases, runs = 3, log = () => {}) {
  const out = [];
  for (const c of cases) {
    const rs = [];
    let cold;
    for (let i = 0; rs.length < runs; i++) {
      const r = await runOnce(c, i);
      log(`${c.name} #${i}${r.cold ? ' (cold compile cache, not counted)' : ''}: code ${r.code}, ${r.wall_ms} ms, node ${r.peak_rss_mb} MB, tree ${r.tree_peak_ws_mb} MB${r.renderer_delta_mb != null ? `, renderer delta ${r.renderer_delta_mb} MB` : ''}, free ${r.free_mb_at_start} MB`);
      if (r.code !== 0) log(`  stderr: ${r.stderr_tail}`);
      if (r.cold && !cold) cold = r;
      else rs.push(r);
    }
    out.push({ summary: summarize(rs), runs: rs, ...(cold ? { cold } : {}) });
  }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const a = process.argv.slice(2);
  const opt = (n) => { const i = a.indexOf(n); if (i < 0) return undefined; const v = a[i + 1]; a.splice(i, 2); return v; };
  const runs = Number(opt('--runs') ?? 3);
  const json = opt('--json');
  const res = await measure(loadCases(a.filter((x) => !x.startsWith('--'))), runs, (l) => console.error(l));
  if (json) fs.writeFileSync(json, JSON.stringify(res, null, 1));
  console.log(tableOf(res.map((r) => r.summary)));
  for (const r of res) if (r.cold) console.log(`cold first run (empty compile cache): ${r.cold.case} ${r.cold.wall_ms} ms wall, node ${r.cold.peak_rss_mb} MB`);
  if (res.some((r) => !r.summary.ok)) process.exitCode = 1;
}
