// Runs every benchmark cell in its own child process (10 min cap) and appends to results.jsonl.
// node run-all.mjs [filterRegex]    cells already in results.jsonl are skipped.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const resFile = path.join(dir, 'results.jsonl');
const filter = process.argv[2] ? new RegExp(process.argv[2]) : null;
const done = new Set();
if (fs.existsSync(resFile)) for (const l of fs.readFileSync(resFile, 'utf8').split('\n')) if (l.trim()) { const r = JSON.parse(l); done.add(`${r.case}|${r.op}|${r.engine}`); }

const OPS = ['union', 'subtract', 'intersect'];
const SMALL = ['boxes-offset', 'cyl-box', 'sphere-box', 'hull-box', 'cutters-50', 'touch-face', 'flush-faces', 'share-edge', 'sliver-1e-3', 'sliver-1e-5', 'rod-0.01', 'open-shell'];
const cells = [];
for (const c of SMALL) { cells.push([c, 'none', 'none']); for (const op of OPS) for (const e of ['robust', 'bsp', 'manifold', 'manifold-pos']) cells.push([c, op, e]); }
for (const fam of ['sphere-box', 'sphere-sphere']) {
  for (const sz of ['10k', '100k', '1M']) {
    const c = `${fam}-${sz}`;
    cells.push([c, 'none', 'none']);
    for (const op of OPS) {
      const engines = ['robust', 'manifold', 'manifold-pos'];
      if (sz === '10k' || (sz === '100k' && fam === 'sphere-box' && op === 'union')) engines.splice(1, 0, 'bsp');
      for (const e of engines) cells.push([c, op, e]);
    }
  }
}
cells.push(['cutters-50-100k', 'none', 'none']);
for (const op of OPS) for (const e of ['robust', 'manifold', 'manifold-pos']) cells.push(['cutters-50-100k', op, e]);
cells.push(['cutters-50-100k', 'subtract', 'bsp']);
for (const c of ['unionall-200', 'unionall-kitbash-138k', 'unionall-kitbash-348k']) { cells.push([c, 'none', 'none']); for (const e of ['robust', 'manifold', 'manifold-pos']) cells.push([c, 'unionall', e]); }

for (const [c, op, e] of cells) {
  const key = `${c}|${op}|${e}`;
  if (done.has(key) || (filter && !filter.test(key))) continue;
  const t = Date.now();
  const r = spawnSync(process.execPath, ['--max-old-space-size=24000', path.join(dir, 'bench.mjs'), c, op, e], { encoding: 'utf8', timeout: 600000, killSignal: 'SIGKILL', maxBuffer: 1 << 26 });
  let line = (r.stdout || '').split('\n').find((l) => l.startsWith('RESULT '));
  let rec;
  if (line) rec = JSON.parse(line.slice(7));
  else rec = { case: c, op, engine: e, timeout: r.error?.code === 'ETIMEDOUT' || r.signal === 'SIGKILL', error: r.error?.code === 'ETIMEDOUT' ? '>600 s (killed)' : `exit ${r.status} ${r.signal || ''} ${(r.stderr || '').slice(-300)}`, wallMs: Date.now() - t };
  fs.appendFileSync(resFile, JSON.stringify(rec) + '\n');
  console.log(key, rec.error ? `ERR ${rec.error}` : `${rec.ms ?? ''} ms, ${rec.outTris ?? ''} tris, closed=${rec.report?.closed}`, `(${Date.now() - t} ms wall)`);
}
console.log('ALL DONE');
