// 4096 variant: lean meshopt geometry + the KTX2 files that libktx.mjs wrote (the npm ktx2-encoder wasm refuses 16.7 Mpix).
//   node build4k.mjs <name suffix> <base> <orm> <normal>      e.g. node build4k.mjs rec etc1s etc1s uastc
// reads OUTDIR/libktx_4k_<kind>_<mode>.ktx2, writes OUTDIR/heavy_4k.lean_moq_k4_<suffix>.glb
import fs from 'node:fs';
import path from 'node:path';
import { ASSETS, OUTDIR, wire } from './lib.mjs';
import { compressGLB } from './lean.mjs';

const [suffix, baseM, ormM, normM] = process.argv.slice(2);
const modes = { base: baseM, orm: ormM, normal: normM };
const src = fs.readFileSync(path.join(ASSETS, 'heavy_4k.glb'));
const encode = async (_rgba, _w, _h, kind) => ({ bytes: fs.readFileSync(path.join(OUTDIR, `libktx_4k_${kind}_${modes[kind]}.ktx2`)), enc_ms: 0 });
const t = performance.now();
const { glb, report } = await compressGLB(src, { geometry: 'moq', trilinear: true, ktx2: { plan: { base: 'x', emissive: 'x', normal: 'x', orm: 'x', other: 'x' }, encode } });
const name = `heavy_4k.lean_moq_k4_${suffix}.glb`;
fs.writeFileSync(path.join(OUTDIR, name), glb);
const none = (await compressGLB(src, { geometry: 'moq', trilinear: true })).glb;
fs.writeFileSync(path.join(OUTDIR, 'heavy_4k.lean_moq_none.glb'), none);
console.log(JSON.stringify({ file: name, bytes: glb.length, ...wire(glb), moq_png_bytes: none.length, textures: report.textures, ms: Math.round(performance.now() - t) }));
