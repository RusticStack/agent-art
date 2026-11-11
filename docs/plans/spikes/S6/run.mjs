// S6 orchestrator: runs child.mjs once per (family, units, stage, rep) in a fresh process with a hard
// timeout, appends one JSON line per run to <out>/results.jsonl, and prints a median table.
// usage: node run.mjs --out <dir> [--reps 3] [--timeout 600] [--heap <MB>] [--only stage,stage] [--sizes 100k,500k]
//                     [--families mixed,small] [--slow 120]  (a stage whose first run exceeds --slow s is not repeated)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SIZES } from './models.mjs';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => (v.startsWith('--') ? [...a, [v.slice(2), all[i + 1]]] : a), []));
const outDir = args.out; if (!outDir) throw new Error('--out <dir> required');
fs.mkdirSync(outDir, { recursive: true });
const reps = Number(args.reps ?? 3), timeoutS = Number(args.timeout ?? 600), slowS = Number(args.slow ?? 120);
const sizes = (args.sizes ?? '100k,500k,1M').split(',');
const families = (args.families ?? 'mixed,small').split(',');
const stages = (args.only ?? 'build,build_raw,finalize,weld,glb,tangents,bvh,preview512,preview1024,lod50,lod20,ao_vertex,unwrap,unwrap_lifted,boolean,ao_texture').split(',');
const here = path.dirname(fileURLToPath(import.meta.url));
const resFile = path.join(outDir, 'results.jsonl');
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };

for (const stage of stages) for (const fam of families) for (const size of sizes) {
  let units = SIZES[size][fam];
  if (stage.startsWith('boolean')) { if (fam !== families[0]) continue; units = { '100k': 3, '500k': 16, '1M': 32 }[size]; } // hulls of 31k split over operands A and B
  const nodeArgs = ['--expose-gc', ...(args.stack ? [`--stack-size=${args.stack}`] : []), ...(args.heap ? [`--max-old-space-size=${args.heap}`] : []), ...(args.cpuprof ? ['--cpu-prof', `--cpu-prof-dir=${args.cpuprof}`, `--cpu-prof-name=${fam}-${size}-${stage}.cpuprofile`] : []), path.join(here, 'child.mjs'), fam, String(units), stage];
  const runs = [];
  for (let r = 0; r < reps; r++) {
    const t0 = performance.now();
    const p = spawnSync(process.execPath, nodeArgs, { encoding: 'utf8', timeout: timeoutS * 1000, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, AGENT_ART_HOME: path.join(outDir, 'home') } });
    const wall = (performance.now() - t0) / 1000;
    let rec = null;
    const line = (p.stdout || '').split('\n').find((l) => l.startsWith('S6JSON '));
    if (line) rec = JSON.parse(line.slice(7));
    if (!rec) rec = { family: fam, units, stage, ok: false, error: p.error ? `timeout/err: ${p.error.code || p.error.message}` : `crashed (exit ${p.status}, signal ${p.signal}): ${(p.stderr || '').split('\n').filter(Boolean).slice(-3).join(' | ').slice(0, 300)}`, timeout: p.error?.code === 'ETIMEDOUT' };
    rec.size = size; rec.rep = r; rec.wall_s = +wall.toFixed(1); rec.heap_flag = args.heap ?? null; rec.stack_flag = args.stack ?? null;
    fs.appendFileSync(resFile, JSON.stringify(rec) + '\n');
    runs.push(rec);
    console.log(`${fam} ${size} ${stage} rep${r}: ${rec.ok ? `${rec.ms ?? ''} ms, maxRSS ${rec.max_rss_mb} MB${rec.refused ? ', REFUSED ' + rec.refused : ''}` : 'FAILED ' + rec.error} (wall ${rec.wall_s}s)`);
    if (!rec.ok || wall > slowS) break; // do not repeat failures or very slow stages
  }
  const ok = runs.filter((x) => x.ok && x.ms !== undefined);
  if (ok.length) console.log(`  -> median ${median(ok.map((x) => x.ms)).toFixed(0)} ms over ${ok.length} run(s)`);
}
