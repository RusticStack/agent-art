// Parallel pipelines measure (OPT6): four pipelines of 20 kit renders each, run at the same time
// on one home (canvases-200 plus the kit models), each call a fresh `agent-art tool` process.
//   node scripts/perf/pipelines.mjs [--mode in-process|broker] [--pipelines 4] [--renders 20] [--json out.json]
// Reports total wall, the sum over pipelines of each pipeline's largest client peak RSS (the
// clients alive at one time), the broker's own peak RSS (broker mode), and a hash of every reply
// and every file of the home after the run, so the two modes can be compared byte for byte.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { ROOT, PERF_DIR, COMPILE_CACHE, hashTree, normalize, untimed } from './measure.mjs';
import { buildFixture } from './fixtures.mjs';

const a = process.argv.slice(2);
const opt = (n, d) => { const i = a.indexOf(n); return i < 0 ? d : a[i + 1]; };
const mode = opt('--mode', 'in-process');
const P = Number(opt('--pipelines', 4)), N = Number(opt('--renders', 20));
const jsonOut = opt('--json');
const HERE = path.join(ROOT, 'scripts', 'perf');
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

async function fixture() {
  const dir = path.join(PERF_DIR, 'fixtures', 'pipelines');
  const done = path.join(dir, 'done');
  if (fs.existsSync(done)) return path.join(dir, 'home');
  const kit = path.join(dir, 'kit'), c200 = path.join(dir, 'c200'), home = path.join(dir, 'home');
  await buildFixture('kit', kit, 1);
  await buildFixture('canvases-200', c200, 1);
  fs.rmSync(home, { recursive: true, force: true });
  fs.cpSync(c200, home, { recursive: true });
  for (const sub of fs.readdirSync(kit)) if (sub !== 'cache') fs.cpSync(path.join(kit, sub), path.join(home, sub), { recursive: true, force: false, errorOnExist: false });
  fs.rmSync(path.join(home, 'cache'), { recursive: true, force: true });
  fs.writeFileSync(done, '');
  return home;
}

function call(home, work, p, i) {
  const args = { action: 'render', name: 'kit_rig', canvas: `p${p}_r${String(i).padStart(2, '0')}`, clip: 'sway', frames: 16, camera: 'side', size: [160, 120] };
  const argsFile = path.join(work, `args-${p}-${i}.json`);
  fs.writeFileSync(argsFile, JSON.stringify(args));
  const probeOut = path.join(work, `probe-${p}-${i}.jsonl`);
  const env = { ...process.env, AGENT_ART_HOME: home, PROBE_OUT: probeOut, AGENT_ART_DEBUG: '', AGENT_ART_OPEN: '', NODE_COMPILE_CACHE: COMPILE_CACHE, AGENT_ART_NO_BROKER: mode === 'broker' ? '' : '1' };
  delete env.PERF_GO;
  const argv = ['--import', pathToFileURL(path.join(HERE, 'probe.mjs')).href, path.join(ROOT, 'bin', 'agent-art.js'), 'tool', 'art_model', '@' + argsFile, '--port', '1', '--out', path.join(work, `view-${p}-${i}.png`)];
  return new Promise((resolve) => {
    const child = spawn(process.execPath, argv, { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '', err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('exit', (code) => {
      const probe = fs.existsSync(probeOut) ? JSON.parse(fs.readFileSync(probeOut, 'utf8').trim().split('\n').pop()) : {};
      resolve({ code, out, err, rss: probe.peak_rss_mb ?? 0 });
    });
  });
}

const home0 = await fixture();
const work = path.join(PERF_DIR, 'runs', `pipelines-${mode}`);
fs.rmSync(work, { recursive: true, force: true });
const home = path.join(work, 'home');
fs.cpSync(home0, home, { recursive: true });
// warm the compile cache once (not measured)
await call(home, work, 9, 99);
fs.rmSync(path.join(home, 'canvases', 'p9_r99.json'), { force: true });
const t0 = performance.now();
const results = await Promise.all(Array.from({ length: P }, async (_, p) => {
  const rs = [];
  for (let i = 0; i < N; i++) rs.push(await call(home, work, p, i));
  return rs;
}));
const wall = Math.round(performance.now() - t0);
let brokerRss = 0;
const lock = path.join(home, 'cache', 'broker.json');
if (mode === 'broker' && fs.existsSync(lock)) {
  const b = JSON.parse(fs.readFileSync(lock, 'utf8'));
  try {
    const h = await (await fetch(`http://127.0.0.1:${b.port}/broker/health`, { headers: { 'x-agent-art-broker': b.token } })).json();
    brokerRss = h.peak_rss_mb;
    await fetch(`http://127.0.0.1:${b.port}/broker/stop`, { method: 'POST', headers: { 'x-agent-art-broker': b.token } });
  } catch { /* gone */ }
  await new Promise((r) => setTimeout(r, 1500));
}
const failed = results.flat().filter((r) => r.code !== 0);
const replies = results.map((rs) => rs.map((r) => untimed(normalize(normalize(r.out, home), work)).replace(/view-\d+-\d+\.png/g, 'view.png')));
const files = hashTree(home);
const clientPeakSum = Math.round(results.reduce((s, rs) => s + Math.max(...rs.map((r) => r.rss)), 0));
const report = {
  mode, pipelines: P, renders: N, wall_ms: wall, failed: failed.length,
  client_peak_sum_mb: clientPeakSum, broker_peak_rss_mb: brokerRss, total_peak_mb: Math.round(clientPeakSum + brokerRss),
  client_rss_median_mb: [...results.flat().map((r) => r.rss)].sort((x, y) => x - y)[Math.floor(P * N / 2)],
  replies_sha: sha(JSON.stringify(replies)), files_sha: sha(JSON.stringify(files)),
  first_error: failed[0]?.err.slice(-400),
};
console.log(JSON.stringify(report, null, 1));
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(report, null, 1));
fs.writeFileSync(path.join(work, 'replies.json'), JSON.stringify(replies, null, 1));
