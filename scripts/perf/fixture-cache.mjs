// Shared fixture cache for the perf harness: each fixture home is built once per key and reused
// by every agent and every PERF_DIR on the machine. A cached home is read-only by convention:
// runs copy it into their own folder and never write into it.
//
// Folder: PERF_FIXTURE_CACHE (default C:/dev-overflow/claude-tmp/perf-fixtures on Windows,
// <tmp>/agent-art-perf-fixtures elsewhere), one folder <fixture>-<seed>[-<pre>]-<key> per home,
// with <folder>.json beside it (how and when it was built).
// Key: sha256 of the fixture name, seed, the `pre` calls and profile, the package version, the
// harness files that build the home, and the source files that decide its stored bytes. A change
// to any of them gives a new key, so the home is rebuilt.
// Build: in <folder>.tmp-<pid>-<rand>, renamed into place when complete. A lock folder
// <folder>.lock makes a second builder wait for the first instead of building beside it; a lock
// whose owner process is gone (or older than PERF_FIXTURE_LOCK_MIN minutes, default 180) is taken over.
// PERF_FIXTURE_REBUILD=1 ignores a cached home and builds it again.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');

export const CACHE_DIR = () => process.env.PERF_FIXTURE_CACHE
  || (process.platform === 'win32' ? 'C:/dev-overflow/claude-tmp/perf-fixtures' : path.join(os.tmpdir(), 'agent-art-perf-fixtures'));

// The canvas homes keep their key narrow, because canvases-2000 takes many minutes to build: the
// document, pixel, PNG, save and index path, and the model files of the kit part.
const CANVAS_SAVE_PATH = [
  'src/engine.js', 'src/doc.js', 'src/png.js', 'src/color.js', 'src/util.js', 'src/effects.js', 'src/shading.js',
  'src/iso.js', 'src/pixelops.js', 'src/mcp.js', 'src/zip.js', 'src/base',
];
const MODEL_PATH = ['src/modelops.js', 'src/model3d.js', 'src/modelrig.js', 'src/skin3d.js', 'src/skeleton3d.js', 'src/modelkit.js', 'src/modelexport.js'];

/** Source paths (files or folders, from the repository root) whose bytes enter the key of a fixture. */
export function keySources(name, pre) {
  const harness = ['scripts/perf/fixtures.mjs', 'scripts/perf/fixture-worker.mjs', 'scripts/perf/fixture-cache.mjs'];
  // a home with `pre` calls, the cheap homes and the hard store: every source file, they rebuild in seconds
  if (pre?.length || name === 'kit' || name === 'empty') return [...harness, 'src', 'bin'];
  if (name === 'hard-store') return [...harness, 'scripts/perf/run3d.mjs', 'src'];
  if (name === 'canvases-200') return [...harness, ...CANVAS_SAVE_PATH];
  if (name === 'canvases-2000') return [...harness, ...CANVAS_SAVE_PATH, ...MODEL_PATH];
  return [...harness, 'src', 'bin'];
}

function listFiles(rel) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) return [];
  if (fs.statSync(abs).isFile()) return [rel];
  const out = [];
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    const r = `${rel}/${e.name}`;
    if (e.isDirectory()) out.push(...listFiles(r));
    else if (/\.(m?[jt]s|json|wasm|node)$/.test(e.name)) out.push(r);
  }
  return out;
}

/** The cache key of fixture `name` with `seed`, `pre` calls and `profile`. */
export function fixtureKey(name, seed = 1, pre = null, profile = null) {
  const h = crypto.createHash('sha256');
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  h.update(JSON.stringify({ name, seed, pre: pre || null, profile: profile || null, version }));
  const files = [...new Set(keySources(name, pre).flatMap(listFiles))].sort();
  for (const f of files) {
    h.update('\0' + f + '\0');
    // line endings do not decide bytes; a checkout with CRLF gets the same key
    h.update(fs.readFileSync(path.join(ROOT, f)).toString('latin1').replace(/\r\n/g, '\n'));
  }
  return h.digest('hex').slice(0, 16);
}

const alive = (pid) => {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** Takes the lock folder; waits while another live process holds it. Returns a release function. */
async function lock(dir, log) {
  const staleMs = Number(process.env.PERF_FIXTURE_LOCK_MIN || 180) * 60_000;
  let said = false;
  for (;;) {
    try {
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, 'owner.json'), JSON.stringify({ pid: process.pid, host: os.hostname(), started: new Date().toISOString() }));
      return () => fs.rmSync(dir, { recursive: true, force: true });
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    let owner = null;
    try { owner = JSON.parse(fs.readFileSync(path.join(dir, 'owner.json'), 'utf8')); } catch { /* being written */ }
    const age = Date.now() - (fs.statSync(dir, { throwIfNoEntry: false })?.mtimeMs ?? Date.now());
    const gone = owner && owner.host === os.hostname() && !alive(owner.pid);
    if (gone || age > staleMs || (!owner && age > 60_000)) {
      log(`fixture cache: taking over the stale lock ${dir}`);
      fs.rmSync(dir, { recursive: true, force: true });
      continue;
    }
    if (!said) { log(`fixture cache: waiting for process ${owner?.pid ?? '?'} to finish building ${path.basename(dir, '.lock')}`); said = true; }
    await pause(2000);
  }
}

/** The cached home of a fixture, built by `build(tmpDir)` when missing. Returns its folder. */
export async function cachedFixture({ name, seed = 1, pre = null, profile = null }, build, log = () => {}) {
  const key = fixtureKey(name, seed, pre, profile);
  const label = `${name}-${seed}${pre?.length ? '-' + crypto.createHash('sha256').update(JSON.stringify(pre)).digest('hex').slice(0, 8) : ''}`;
  const root = CACHE_DIR();
  fs.mkdirSync(root, { recursive: true });
  const dir = path.join(root, `${label}-${key}`);
  const manifest = dir + '.json';
  const ready = () => fs.existsSync(manifest) && fs.existsSync(dir);
  if (ready() && !process.env.PERF_FIXTURE_REBUILD) return dir;
  const release = await lock(dir + '.lock', log);
  try {
    if (ready() && !process.env.PERF_FIXTURE_REBUILD) return dir; // built while this process waited
    const tmp = `${dir}.tmp-${process.pid}-${crypto.randomBytes(3).toString('hex')}`;
    const t0 = performance.now();
    log(`fixture cache: building ${path.basename(dir)}`);
    try {
      await build(tmp);
      fs.rmSync(manifest, { force: true });
      fs.rmSync(dir, { recursive: true, force: true });
      fs.renameSync(tmp, dir);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
      for (const f of fs.readdirSync(root)) if (f.startsWith(path.basename(tmp) + '-side')) fs.rmSync(path.join(root, f), { recursive: true, force: true });
    }
    const ms = Math.round(performance.now() - t0);
    fs.writeFileSync(manifest, JSON.stringify({ name, seed, pre, profile, key, built: new Date().toISOString(), build_ms: ms, pid: process.pid, node: process.version }, null, 1) + '\n');
    log(`fixture cache: built ${path.basename(dir)} in ${ms} ms`);
    return dir;
  } finally {
    release();
  }
}
