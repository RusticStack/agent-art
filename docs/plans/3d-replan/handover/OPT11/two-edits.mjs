// OPT11 (measure, not product code): the hard build store's size after two code edits.
// Use: node docs/plans/3d-replan/handover/OPT11/two-edits.mjs <home>
// Builds the perf hard case three times in one home (scripts/perf/run3d.mjs hard-cold, each a new
// process), with a comment appended to src/core3d/hard/profile.ts before the second and third
// build (restored after), and every file in the store dated two hours back between builds (the
// edits are taken to be at least PRUNE_IDLE_MS apart). Prints the store's files and bytes after
// each build, and the plain bytes written in all (what a store without packing or pruning holds).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const home = path.resolve(process.argv[2]);
const root = path.resolve(import.meta.dirname, '../../../../..');
const src = path.join(root, 'src/core3d/hard/profile.ts');
const dir = path.join(home, 'cache', 'hard-build');
const original = fs.readFileSync(src);
const rows = [];
let plain = 0;
const size = () => {
  let n = 0, b = 0;
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    if (!f.endsWith('.bin')) continue;
    n++;
    b += fs.statSync(path.join(dir, f)).size;
  }
  return { files: n, bytes: b };
};
try {
  fs.rmSync(home, { recursive: true, force: true });
  for (let i = 0; i < 3; i++) {
    if (i > 0) fs.writeFileSync(src, Buffer.concat([original, Buffer.from(`\n// edit ${i}\n`)]));
    const out = execFileSync(process.execPath, [path.join(root, 'scripts/perf/run3d.mjs'), 'hard-cold'], {
      env: { ...process.env, AGENT_ART_HOME: home }, encoding: 'utf8', timeout: 300000,
    });
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.bin')) continue;
      // the plain record size: a packed file says it in its header
      const b = fs.readFileSync(path.join(dir, f));
      const t = fs.statSync(path.join(dir, f)).mtimeMs;
      if (t > Date.now() - 600000) plain += b.subarray(0, 8).toString('latin1') === 'AASURC1\n' ? Number(b.readBigUInt64LE(16)) : b.length;
    }
    rows.push({ build: i, reply: out.trim().split('\n').pop(), ...size() });
    const past = new Date(Date.now() - 2 * 3600 * 1000);
    for (const f of fs.readdirSync(dir)) fs.utimesSync(path.join(dir, f), past, past);
  }
} finally {
  fs.writeFileSync(src, original);
}
console.log(JSON.stringify({ rows, plainWrittenBytes: plain }, null, 1));
