// Does ktx2-encoder's isNormalMap preset change normal-map quality / size?   node normalmode.mjs
import fs from 'node:fs';
import path from 'node:path';
import { ASSETS, decodeKTX2, normalError } from './lib.mjs';
import { encodeRGBA } from './textures.mjs';
const src = new Uint8ClampedArray(fs.readFileSync(path.join(ASSETS, 'heavy_2k_normal.rgba')));
for (const setting of ['e128', 'u1']) for (const nm of [true, false]) {
  const r = await encodeRGBA(src, 2048, 2048, 'normal', setting, { isNormalMap: nm });
  const d = await decodeKTX2(r.bytes);
  console.log(JSON.stringify({ setting, isNormalMap: nm, bytes: r.bytes.length, enc_ms: r.enc_ms, ...normalError(src, d.data) }));
}
