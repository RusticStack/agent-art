// Runs the whole matrix, one child process per (case, method), sequentially (timings stay honest).
//   node run-all.mjs [pass-name] [--only case1,case2] [--methods m1,m2]
// Writes results/<pass>.jsonl (one JSON line per measurement). A second pass under another name
// is how cross-process determinism is checked (compare "hash" fields).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('.', import.meta.url));
const args = process.argv.slice(2);
const flag = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const pass = args[0] && !args[0].startsWith('--') ? args[0] : 'pass1';
const only = flag('--only')?.split(',');
const methodsOnly = flag('--methods')?.split(',');

const CASES = [
  ['column', 80], ['column_static', 80], ['arch', 284], ['crate', 68], ['hull_section', 140], ['boxes', 24],
  ['hull_fighter', 2088], ['hull_smooth', 2808], ['limb', 5948], ['hand_3k', 2696], ['hand_10k', 9688], ['fighter', 10712], ['hand_20k', 19176], ['gunship', 37448], ['hand_100k', 98508],
];
const BASE = ['inhouse', 'xatlas', 'xatlas_q', 'hybrid', 'hybrid_norot'];
const methodsFor = (name, tris) => {
  const m = [...BASE];
  if (tris <= 20000) m.push('xatlas_bf', 'hybrid_bf');
  if (['fighter', 'hand_20k', 'gunship', 'hand_100k'].includes(name)) m.push('xatlas_2048');
  return methodsOnly ? m.filter((x) => methodsOnly.includes(x)) : m;
};
fs.mkdirSync(`${dir}results`, { recursive: true });
const file = `${dir}results/${pass}.jsonl`;
fs.writeFileSync(file, '');
for (const [name, tris] of CASES) {
  if (only && !only.includes(name)) continue;
  for (const method of methodsFor(name, tris)) {
    const t0 = Date.now();
    const r = spawnSync(process.execPath, [`${dir}run-one.mjs`, name, method], { encoding: 'utf8', timeout: 900000, maxBuffer: 1 << 26 });
    let line = r.stdout.trim().split('\n').pop();
    if (!line || !line.startsWith('{')) line = JSON.stringify({ case: name, method, ok: false, error: `no output (status ${r.status}, signal ${r.signal}) ${String(r.stderr).slice(0, 400)}` });
    fs.appendFileSync(file, line + '\n');
    const j = JSON.parse(line);
    console.log(`${name.padEnd(14)} ${method.padEnd(13)} ${j.ok ? 'ok ' : 'ERR'} ${((Date.now() - t0) / 1000).toFixed(1)}s ${j.ok ? `atlas ${j.metrics.atlas.join('x')} charts ${j.metrics.charts} fill ${j.metrics.fill}` : String(j.error).slice(0, 120)}`);
  }
}
console.log('done', file);
