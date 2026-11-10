// gzip / brotli size of glb files.   node wire.mjs <name,name,...>   (names resolve in OUTDIR, then ASSETS)
import fs from 'node:fs';
import path from 'node:path';
import { ASSETS, OUTDIR, wire } from './lib.mjs';
for (const f of process.argv[2].split(',')) {
  const p = fs.existsSync(path.join(OUTDIR, f)) ? path.join(OUTDIR, f) : path.join(ASSETS, f);
  const b = fs.readFileSync(p);
  console.log(JSON.stringify({ file: f, bytes: b.length, ...wire(b) }));
}
