// Khronos glTF-Validator (npm gltf-validator, Apache-2.0, JS) over glb files.
//   node khronos.mjs <file.glb,...>   (names resolve in OUTDIR, then ASSETS)
import fs from 'node:fs';
import path from 'node:path';
import validator from 'gltf-validator';
import { ASSETS, OUTDIR } from './lib.mjs';
for (const f of process.argv[2].split(',')) {
  const p = fs.existsSync(path.join(OUTDIR, f)) ? path.join(OUTDIR, f) : path.join(ASSETS, f);
  const t = performance.now();
  try {
    const r = await validator.validateBytes(new Uint8Array(fs.readFileSync(p)), { maxIssues: 20 });
    const i = r.issues;
    console.log(JSON.stringify({ file: f, errors: i.numErrors, warnings: i.numWarnings, infos: i.numInfos, hints: i.numHints, ms: Math.round(performance.now() - t), first: i.messages.filter((m) => m.severity < 2).slice(0, 3).map((m) => `${m.code} ${m.pointer}`) }));
  } catch (e) { console.log(JSON.stringify({ file: f, error: String(e).slice(0, 200) })); }
}
