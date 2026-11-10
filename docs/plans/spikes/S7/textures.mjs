// KTX2 / Basis texture matrix on raw RGBA sources.
//   node textures.mjs <label> <n> <kinds comma> <settings comma> [crop]
// label = heavy_2k | heavy_4k (reads ASSETS/<label>_<kind>.rgba, n x n); settings are keys of SETTINGS.
// Appends one JSON line per run to OUTDIR/textures.jsonl.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ASSETS, OUTDIR, ms, psnr, normalError, decodeKTX2, encodePNG, wire } from './lib.mjs';
import { encodeToKTX2 } from 'ktx2-encoder';

export const SETTINGS = {
  e128: { isUASTC: false, qualityLevel: 128, compressionLevel: 2, generateMipmap: true },
  e128nm: { isUASTC: false, qualityLevel: 128, compressionLevel: 2, generateMipmap: false },
  e200: { isUASTC: false, qualityLevel: 200, compressionLevel: 2, generateMipmap: true },
  e255c4: { isUASTC: false, qualityLevel: 255, compressionLevel: 4, generateMipmap: true },
  u0: { isUASTC: true, uastcLDRQualityLevel: 0, needSupercompression: true, generateMipmap: true },
  u2: { isUASTC: true, uastcLDRQualityLevel: 2, needSupercompression: true, generateMipmap: true },
  u2nm: { isUASTC: true, uastcLDRQualityLevel: 2, needSupercompression: true, generateMipmap: false },
  u2rdo: { isUASTC: true, uastcLDRQualityLevel: 2, enableRDO: true, rdoQualityLevel: 1, needSupercompression: true, generateMipmap: true },
  u3: { isUASTC: true, uastcLDRQualityLevel: 3, needSupercompression: true, generateMipmap: true },
  u1: { isUASTC: true, uastcLDRQualityLevel: 1, needSupercompression: true, generateMipmap: true },
};
const KIND_OPTS = {
  base: { isPerceptual: true, isSetKTX2SRGBTransferFunc: true },
  emissive: { isPerceptual: true, isSetKTX2SRGBTransferFunc: true },
  normal: { isNormalMap: true, isPerceptual: false, isSetKTX2SRGBTransferFunc: false },
  orm: { isPerceptual: false, isSetKTX2SRGBTransferFunc: false },
};

export async function encodeRGBA(rgba, w, h, kind, setting, extra = {}) {
  const opts = { isKTX2File: true, ...SETTINGS[setting], ...KIND_OPTS[kind], ...extra, imageDecoder: async () => ({ width: w, height: h, data: rgba }) };
  const t = performance.now();
  const out = await encodeToKTX2(new Uint8Array(1), opts);
  return { bytes: out, enc_ms: ms(t) };
}

function crop(rgba, n, c) {
  const out = new Uint8ClampedArray(c * c * 4);
  for (let y = 0; y < c; y++) out.set(rgba.subarray(y * n * 4, y * n * 4 + c * 4), y * c * 4);
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\//, ''))) {
  const [label, nStr, kindsS, setS, cropS] = process.argv.slice(2);
  const n = +nStr, kinds = kindsS.split(','), sets = setS.split(','), c = cropS ? +cropS : 0;
  for (const kind of kinds) {
    let src = new Uint8ClampedArray(fs.readFileSync(path.join(ASSETS, `${label}_${kind}.rgba`)));
    let w = n;
    if (c) { src = crop(src, n, c); w = c; }
    const png = encodePNG(w, w, src);
    for (const s of sets) {
      try {
        const r = await encodeRGBA(src, w, w, kind, s);
        const t = performance.now();
        const dec = await decodeKTX2(r.bytes);
        const dec_ms = ms(t);
        const rec = {
          label: c ? `${label}_crop${c}` : label, kind, setting: s, size: w, png_bytes: png.length, ktx2_bytes: r.bytes.length, levels: dec.levels, uastc: dec.uastc,
          enc_ms: r.enc_ms, transcode_rgba_ms: dec_ms, psnr_rgb: psnr(src, dec.data), ...(kind === 'normal' ? normalError(src, dec.data) : {}),
        };
        console.log(JSON.stringify(rec));
        fs.appendFileSync(path.join(OUTDIR, 'textures.jsonl'), JSON.stringify(rec) + '\n');
      } catch (e) {
        console.log(JSON.stringify({ label, kind, setting: s, error: String(e.message || e).slice(0, 300) }));
        fs.appendFileSync(path.join(OUTDIR, 'textures.jsonl'), JSON.stringify({ label, kind, setting: s, error: String(e.message || e).slice(0, 300) }) + '\n');
      }
    }
  }
}
