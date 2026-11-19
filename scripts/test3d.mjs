// Runs chosen test files with as many test processes at once as free memory allows.
// Use: node scripts/test3d.mjs [file|folder ...] [--jobs N] [--memory-mb M] [--list]
//      npm run t3d -- test/3d/look test/3d/hard/border.test.ts
//   No path = test/3d. Every file runs in its own test process (node --test with the test preload),
//   except the look folder: its files run together in one process with --test-isolation=none in
//   chunks of LOOK_CHUNK files, one process start per chunk instead of per file. The files in SOLO stay
//   in their own process (none since the browser backend left, OPT18 B6c).
//   Memory: each job is given the memory class of its folder (CLASSES, measured peak of the whole
//   process tree, docs/perf/test-memory.md). Jobs start, heaviest first, while their classes fit in
//   the budget: --memory-mb, else TEST3D_MEMORY_MB, else 75 % of the free memory at start
//   (os.freemem, process.availableMemory) less 1 GB. A job also waits while the machine's free
//   memory is below its class plus 1 GB (other processes), unless nothing of ours runs.
//   At most --jobs (default: cores - 1) at once, and of those at most LOOK_JOBS look chunks
//   (TEST3D_LOOK_JOBS, default 2: B7). Output of a passing job is one line; a failing job
//   prints its whole output. Exit 1 when any job fails.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MB = 1048576;

/** Peak tree memory (MB) of one test process per folder, rounded up from measured runs
 *  (docs/perf/test-memory.md). `look-shared` is the whole look folder in one process. */
export const CLASSES = {
  'look-shared': 2700, look: 900, compare: 900, surface: 700, hard: 500, kernel: 500, soft: 500, human: 500,
  fit: 500, place: 500, rig: 500, ref: 500, fixed: 400, export: 400, doc: 300, default: 500,
};
export const SOLO = new Set();
/** Look files per shared process. The look tests close their Studio in a top-level after(), which in
 *  one process runs only when the whole process ends, so every file keeps what it holds until then:
 *  a chunk bounds that. TEST3D_LOOK_CHUNK overrides. */
export const LOOK_CHUNK = Math.max(1, Number(process.env.TEST3D_LOOK_CHUNK) || 6);
/** Shared look jobs at once, at most. Each one draws with the native renderer on every core
 *  (kernelThreads), so more at once only share the cores and add a process each (about 300 to
 *  450 MB at peak, docs/perf/baseline.md B7). TEST3D_LOOK_JOBS overrides. */
export const LOOK_JOBS = Math.max(1, Number(process.env.TEST3D_LOOK_JOBS) || 2);
const TEST_FILE = /\.test\.(m?js|ts)$/;

const rel = (p) => path.relative(ROOT, path.resolve(ROOT, p)).split(path.sep).join('/');

/** Test files under each path (a file, or every *.test.{js,mjs,ts} below a folder), sorted. */
export function collect(paths) {
  const out = new Set();
  const walk = (r) => {
    const abs = path.join(ROOT, r);
    const st = fs.statSync(abs, { throwIfNoEntry: false });
    if (!st) throw new Error(`no such file or folder: ${r}`);
    if (st.isFile()) { out.add(r); return; }
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      if (e.isDirectory()) walk(`${r}/${e.name}`);
      else if (TEST_FILE.test(e.name)) out.add(`${r}/${e.name}`);
    }
  };
  for (const p of paths.length ? paths : ['test/3d']) walk(rel(p));
  return [...out].sort();
}

const folderOf = (f) => (f.match(/^test\/3d\/([^/]+)\//) || [])[1];

/** Jobs for the files: the look group (shared renderer) and one job per other file, heaviest first. */
export function plan(files, chunk = LOOK_CHUNK) {
  const look = files.filter((f) => folderOf(f) === 'look' && !SOLO.has(f));
  const shared = look.length > 1 ? look : [];
  const jobs = [];
  for (let i = 0; i < shared.length; i += chunk) {
    const part = shared.slice(i, i + chunk);
    jobs.push({ name: `test/3d/look (shared renderer, ${part.length} files from ${path.posix.basename(part[0])})`, files: part, shared: true, mb: CLASSES['look-shared'] });
  }
  for (const f of files) if (!shared.includes(f)) jobs.push({ name: f, files: [f], shared: false, mb: CLASSES[folderOf(f)] ?? CLASSES.default });
  return jobs.sort((a, b) => b.mb - a.mb || (a.name < b.name ? -1 : 1));
}

const freeMb = () => Math.floor(Math.min(os.freemem(), process.availableMemory?.() ?? Infinity) / MB);

/** Memory budget in MB for this run. */
export function budgetMb(opt) {
  const set = Number(opt ?? process.env.TEST3D_MEMORY_MB);
  if (set > 0) return set;
  return Math.max(1024, Math.floor(freeMb() * 0.75) - 1024);
}

function runJob(job) {
  const args = ['--import', pathToFileURL(path.join(ROOT, 'scripts', 'preload.mjs')).href, '--test', '--test-reporter=spec', '--test-reporter-destination=stdout'];
  if (job.shared) args.push('--test-isolation=none');
  args.push(...job.files);
  const t0 = performance.now();
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('exit', (code) => resolve({ job, code, ms: Math.round(performance.now() - t0), out }));
  });
}

/** Whether `job` may start now: under the look cap, and (unless nothing of ours runs) within the
 *  budget and the machine's free memory. */
export function canStart(job, { running, used, looks, budget, free, lookJobs = LOOK_JOBS }) {
  if (job.shared && looks >= lookJobs) return false;
  return running === 0 || (used + job.mb <= budget && free >= job.mb + 1024);
}

export async function run(files, { jobs: maxJobs = Math.max(1, os.availableParallelism() - 1), memoryMb, log = console.log } = {}) {
  const queue = plan(files);
  const budget = budgetMb(memoryMb);
  log(`test3d: ${files.length} file(s) in ${queue.length} job(s); budget ${budget} MB, free ${freeMb()} MB, at most ${maxJobs} at once`);
  const running = new Set();
  let used = 0, failed = 0, looks = 0;
  const results = [];
  await new Promise((done) => {
    const tick = () => {
      while (queue.length && running.size < maxJobs) {
        const i = queue.findIndex((j) => canStart(j, { running: running.size, used, looks, budget, free: freeMb() }));
        if (i < 0) break;
        const [job] = queue.splice(i, 1);
        used += job.mb;
        if (job.shared) looks++;
        const p = runJob(job).then((r) => {
          running.delete(p);
          used -= job.mb;
          if (job.shared) looks--;
          results.push(r);
          if (r.code !== 0) { failed++; log(`FAIL ${job.name} (${r.ms} ms)\n${r.out}`); } else log(`ok   ${job.name} (${r.ms} ms)`);
          if (!queue.length && !running.size) done(); else tick();
        });
        running.add(p);
      }
    };
    if (!queue.length) done(); else tick();
  });
  log(failed ? `test3d: ${failed} job(s) failed` : `test3d: all ${results.length} job(s) passed`);
  return { failed, results };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const a = process.argv.slice(2);
  const opt = (k) => { const i = a.indexOf(k); if (i < 0) return undefined; const v = a[i + 1]; a.splice(i, 2); return v; };
  const jobs = opt('--jobs');
  const memoryMb = opt('--memory-mb');
  const list = a.includes('--list');
  const files = collect(a.filter((x) => !x.startsWith('--')));
  if (list) {
    for (const j of plan(files)) console.log(`${String(j.mb).padStart(5)} MB  ${j.name}${j.shared ? ` [${j.files.length} files]` : ''}`);
    console.log(`budget ${budgetMb(memoryMb)} MB`);
  } else {
    const { failed } = await run(files, { ...(jobs ? { jobs: Number(jobs) } : {}), memoryMb });
    process.exitCode = failed ? 1 : 0;
  }
}
