// Does the bundled basis_encoder.wasm itself refuse a 4096x4096 source, or only ktx2-encoder's JS guard?
//   node probe4k.mjs <n> <etc1s|uastc>
import fs from 'node:fs';
import path from 'node:path';
import { ASSETS, ms } from './lib.mjs';
const n = +process.argv[2] || 4096, mode = process.argv[3] || 'etc1s';
import { here } from './lib.mjs';
const dir = path.join(here, 'node_modules/ktx2-encoder');
const BASIS = (await import(new URL(`file:///${path.join(dir, 'dist/basis/basis_encoder.js').replace(/\\/g, '/')}`).href)).default;
const m = await BASIS();
m.initializeBasis();
const enc = new m.BasisEncoder();
const src = fs.readFileSync(path.join(ASSETS, 'heavy_4k_base.rgba'));
let rgba = src;
if (n < 4096) { rgba = Buffer.alloc(n * n * 4); for (let y = 0; y < n; y++) src.copy(rgba, y * n * 4, y * 4096 * 4, y * 4096 * 4 + n * 4); }
enc.setSliceSourceImage(0, new Uint8Array(rgba), n, n, 0);
enc.setUASTC(mode === 'uastc'); enc.setCreateKTX2File(true); enc.setMipGen(true); enc.setQualityLevel(128);
enc.setKTX2AndBasisSRGBTransferFunc ? enc.setKTX2AndBasisSRGBTransferFunc(true) : enc.setKTX2SRGBTransferFunc(true);
enc.setPerceptual(true);
enc.setDebug(false);
const out = new Uint8Array(n * n * 4 * 2);
const t = performance.now();
const len = enc.encode(out);
console.log(JSON.stringify({ n, mode, bytes: len, ms: ms(t), ok: len > 0 }));
enc.delete();
