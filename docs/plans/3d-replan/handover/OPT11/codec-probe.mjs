// OPT11 (measure, not product code): store record compression on a real store.
// Use: node docs/plans/3d-replan/handover/OPT11/codec-probe.mjs <store dir> [<max files>]
// For every *.bin file (up to max, largest and smallest alike): zstd levels 1, 3, 6, 9 and brotli
// 4: total ratio, encode and decode MB/s over the raw bytes. Prints one JSON object.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const [dir, maxArg] = process.argv.slice(2);
const files = [];
const walk = (d) => {
  for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) walk(p);
    else if (f.name.endsWith('.bin')) files.push({ p, size: fs.statSync(p).size });
  }
};
walk(dir);
files.sort((a, b) => a.p.localeCompare(b.p));
const max = Number(maxArg ?? 1e9);
const pick = files.length <= max ? files : files.filter((_, i) => i % Math.ceil(files.length / max) === 0);
const codecs = {
  'zstd-1': [(b) => zlib.zstdCompressSync(b, { params: { [zlib.constants.ZSTD_c_compressionLevel]: 1 } }), (b) => zlib.zstdDecompressSync(b)],
  'zstd-3': [(b) => zlib.zstdCompressSync(b, { params: { [zlib.constants.ZSTD_c_compressionLevel]: 3 } }), (b) => zlib.zstdDecompressSync(b)],
  'zstd-6': [(b) => zlib.zstdCompressSync(b, { params: { [zlib.constants.ZSTD_c_compressionLevel]: 6 } }), (b) => zlib.zstdDecompressSync(b)],
  'zstd-9': [(b) => zlib.zstdCompressSync(b, { params: { [zlib.constants.ZSTD_c_compressionLevel]: 9 } }), (b) => zlib.zstdDecompressSync(b)],
  'brotli-4': [(b) => zlib.brotliCompressSync(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } }), (b) => zlib.brotliDecompressSync(b)],
};
const out = { files: pick.length, of: files.length, rawMB: 0, codecs: {} };
for (const f of pick) out.rawMB += f.size / 2 ** 20;
for (const [name, [enc, dec]] of Object.entries(codecs)) {
  let packed = 0, te = 0, td = 0;
  for (const f of pick) {
    const b = fs.readFileSync(f.p);
    let t = performance.now();
    const c = enc(b);
    te += performance.now() - t;
    t = performance.now();
    const d = dec(c);
    td += performance.now() - t;
    if (!d.equals(b)) throw new Error(`${name}: round trip differs on ${f.p}`);
    packed += c.length;
  }
  out.codecs[name] = { ratio: +(packed / 2 ** 20 / out.rawMB).toFixed(3), encMBs: Math.round(out.rawMB / (te / 1000)), decMBs: Math.round(out.rawMB / (td / 1000)) };
}
out.rawMB = Math.round(out.rawMB);
console.log(JSON.stringify(out));
