// Probe: Khronos KTX-Software 4.4.2 "Web-libktx" (libktx.js + libktx.wasm, official release asset) as a Node
// KTX2 writer. Does it run, how fast, and does it accept 4096x4096?
//   node libktx.mjs <dir with libktx.js/.wasm> <label 2k|4k> <kind> <etc1s|uastc> [mips]
import fs from 'node:fs';
import path from 'node:path';
import { ASSETS, OUTDIR, ms, psnr, normalError, decodeKTX2 } from './lib.mjs';
import { buildMips } from './mips.mjs';

const [dir, label, kind, mode, mips] = process.argv.slice(2);
const n = label === '4k' ? 4096 : 2048;
const mod = { exports: {} };
new Function('module', 'exports', 'require', '__dirname', '__filename', fs.readFileSync(path.join(dir, 'libktx.js'), 'utf8') + '\n;module.exports = createKtxModule;')(mod, mod.exports, (await import('node:module')).createRequire(import.meta.url), dir, path.join(dir, 'libktx.js'));
const ktx = await mod.exports({ locateFile: (f) => path.join(dir, f) });
const rgba = new Uint8Array(fs.readFileSync(path.join(ASSETS, `heavy_${label}_${kind}.rgba`)));
const srgb = kind === 'base';
const ci = new ktx.textureCreateInfo();
ci.vkFormat = srgb ? ktx.VkFormat.R8G8B8A8_SRGB : ktx.VkFormat.R8G8B8A8_UNORM;
ci.baseWidth = n; ci.baseHeight = n; ci.baseDepth = 1; ci.numDimensions = 2; ci.numLevels = mips === 'mips' ? Math.log2(n) + 1 : 1; ci.numLayers = 1; ci.numFaces = 1; ci.isArray = false; ci.generateMipmaps = false;
const tex = new ktx.texture(ci, ktx.TextureCreateStorageEnum.ALLOC_STORAGE);
const tm = performance.now();
const chain = mips === 'mips' ? buildMips(rgba, n, n, kind) : [{ data: rgba }];
const mip_ms = ms(tm);
let rc = 0;
for (const [i, l] of chain.entries()) rc = tex.setImageFromMemory(i, 0, 0, l.data);
const p = new ktx.basisParams();
p.uastc = mode === 'uastc'; p.qualityLevel = 128; p.compressionLevel = 2; p.threadCount = 1; p.normalMap = process.env.NMAP === '1' && kind === 'normal'; // libktx normalMap mode swizzles to RRR1/RG: do not use with three.js p.verbose = false;
if (mode === 'uastc') p.uastcFlags = ktx.PackUASTCFlags?.Level_Default ?? 2;
const t0 = performance.now();
rc = tex.compressBasis(p);
if (mode === 'uastc') tex.deflateZstd(19);
const enc_ms = ms(t0);
const out = Buffer.from(tex.writeToMemory());
fs.writeFileSync(path.join(OUTDIR, `libktx_${label}_${kind}_${mode}.ktx2`), out);
const rec = { engine: 'libktx.wasm 4.4.2', label, kind, mode, mips: mips === 'mips', rc: String(rc.value ?? rc), enc_ms, mip_ms, bytes: out.length };
try { const dec = await decodeKTX2(out); rec.psnr_rgb = psnr(rgba, dec.data); rec.levels = dec.levels; if (kind === 'normal') Object.assign(rec, normalError(rgba, dec.data)); } catch (e) { rec.decode_error = String(e.message).slice(0, 100); }
console.log(JSON.stringify(rec));
fs.appendFileSync(path.join(OUTDIR, 'textures.jsonl'), JSON.stringify(rec) + '\n');
