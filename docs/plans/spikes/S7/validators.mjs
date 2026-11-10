// Runs the repo's two validators (src/gltfvalidate.js, src/gltfcheck.js) over glb files and prints the first errors.
//   node validators.mjs <file.glb,...>   (names resolve in OUTDIR, then ASSETS)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ASSETS, OUTDIR, repo } from './lib.mjs';
const { validateGLB: v1 } = await import(pathToFileURL(path.join(repo, 'src/gltfvalidate.js')).href);
const { validateGLB: v2 } = await import(pathToFileURL(path.join(repo, 'src/gltfcheck.js')).href);
for (const f of process.argv[2].split(',')) {
  const p = fs.existsSync(path.join(OUTDIR, f)) ? path.join(OUTDIR, f) : path.join(ASSETS, f);
  const buf = fs.readFileSync(p);
  let a, b;
  try { a = v1(buf); } catch (e) { a = { ok: false, errors: ['THROW ' + e.message] }; }
  try { b = v2(buf); } catch (e) { b = { ok: false, errors: ['THROW ' + e.message] }; }
  const sum = (r) => ({ ok: r.ok, n_errors: r.errors.length, errors: r.errors.slice(0, 3).map((s) => s.slice(0, 140)), warnings: (r.warnings || []).slice(0, 2).map((s) => s.slice(0, 140)) });
  console.log(JSON.stringify({ file: f, gltfvalidate: sum(a), gltfcheck: sum(b) }));
}
