// Shared helpers for the S7 measurements.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const here = path.dirname(fileURLToPath(import.meta.url));
export const repo = path.resolve(here, '../../../..');
export const ASSETS = 'C:/dev-overflow/claude-tmp/s7/assets';
export const OUTDIR = 'C:/dev-overflow/claude-tmp/s7/out';
fs.mkdirSync(OUTDIR, { recursive: true });
export const { decodePNG, encodePNG } = await import(pathToFileURL(path.join(repo, 'src', 'png.js')).href);
const require = createRequire(import.meta.url);

export const ms = (t) => Math.round(performance.now() - t);
export const kb = (n) => Math.round(n / 1024);
export const mb = (n) => +(n / 1048576).toFixed(2);

/** gzip(6) and brotli(q9, 16 MB window) sizes: what an HTTP server would send. */
export function wire(buf) {
  const gz = zlib.gzipSync(buf, { level: 6 }).length;
  const br = zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9, [zlib.constants.BROTLI_PARAM_LGWIN]: 24, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } }).length;
  return { gzip: gz, brotli: br };
}

/** gltf-transform IO with every extension and the meshopt codec registered. */
export async function makeIO() {
  const { NodeIO } = await import('@gltf-transform/core');
  const { ALL_EXTENSIONS } = await import('@gltf-transform/extensions');
  const { MeshoptEncoder, MeshoptDecoder } = await import('meshoptimizer');
  await MeshoptEncoder.ready; await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
  return { io, MeshoptEncoder, MeshoptDecoder };
}

/** Basis transcoder from three's examples (decode only), used to decode .ktx2 back to RGBA8 in Node. */
let basisP;
export function basis() {
  if (!basisP) {
    const dir = path.join(repo, 'node_modules/three/examples/jsm/libs/basis');
    const mod = { exports: {} };
    new Function('module', 'exports', 'require', '__dirname', '__filename', fs.readFileSync(path.join(dir, 'basis_transcoder.js'), 'utf8'))(mod, mod.exports, require, dir, path.join(dir, 'basis_transcoder.js'));
    const BASIS = mod.exports;
    basisP = BASIS({ wasmBinary: fs.readFileSync(path.join(dir, 'basis_transcoder.wasm')) }).then((m) => { m.initializeBasis(); return m; });
  }
  return basisP;
}

/** -> { width, height, levels, uastc, hasAlpha, data: Uint8Array RGBA8 of level 0 } */
export async function decodeKTX2(bytes) {
  const B = await basis();
  const f = new B.KTX2File(new Uint8Array(bytes));
  try {
    if (!f.isValid()) throw new Error('ktx2 not valid for the transcoder');
    const info = { width: f.getWidth(), height: f.getHeight(), levels: f.getLevels(), uastc: f.isUASTC(), hasAlpha: f.getHasAlpha() };
    if (!f.startTranscoding()) throw new Error('startTranscoding failed');
    const RGBA32 = 13;
    const dst = new Uint8Array(f.getImageTranscodedSizeInBytes(0, 0, 0, RGBA32));
    if (!f.transcodeImage(dst, 0, 0, 0, RGBA32, 0, -1, -1)) throw new Error('transcodeImage failed');
    return { ...info, data: dst };
  } finally { f.close(); f.delete(); }
}

/** PSNR over RGB (peak 255) between two RGBA8 buffers; also alpha PSNR if alpha differs. */
export function psnr(a, b, channels = [0, 1, 2]) {
  let se = 0, n = 0;
  for (let i = 0; i < a.length; i += 4) for (const c of channels) { const d = a[i + c] - b[i + c]; se += d * d; n++; }
  const mse = se / n;
  return mse === 0 ? 99 : +(10 * Math.log10(255 * 255 / mse)).toFixed(2);
}

/** Normal map error: angle in degrees between source and decoded tangent-space normals (RGB as-is, and RG with Z rebuilt). */
export function normalError(a, b) {
  const hist = new Uint32Array(181);
  let sum = 0, sumRG = 0, n = 0;
  const dec = (r, g, bb) => { let x = r / 127.5 - 1, y = g / 127.5 - 1, z = bb / 127.5 - 1; const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };
  const stride = Math.max(1, Math.floor((a.length / 4) / 1_000_000)); // sample up to ~1M texels
  for (let i = 0; i < a.length; i += 4 * stride) {
    const s = dec(a[i], a[i + 1], a[i + 2]);
    const d = dec(b[i], b[i + 1], b[i + 2]);
    const ang = Math.acos(Math.max(-1, Math.min(1, s[0] * d[0] + s[1] * d[1] + s[2] * d[2]))) * 180 / Math.PI;
    sum += ang; hist[Math.min(180, Math.round(ang))]++;
    // RG-only reconstruction (what a shader that rebuilds Z from XY sees)
    let x = b[i] / 127.5 - 1, y = b[i + 1] / 127.5 - 1; const zz = Math.sqrt(Math.max(0, 1 - x * x - y * y));
    const l = Math.hypot(x, y, zz) || 1; x /= l; y /= l;
    const angRG = Math.acos(Math.max(-1, Math.min(1, s[0] * x + s[1] * y + s[2] * (zz / l)))) * 180 / Math.PI;
    sumRG += angRG; n++;
  }
  let acc = 0, p99 = 0; for (let k = 0; k <= 180; k++) { acc += hist[k]; if (acc >= n * 0.99) { p99 = k; break; } }
  return { mean_deg: +(sum / n).toFixed(2), p99_deg: p99, mean_deg_rg_only: +(sumRG / n).toFixed(2) };
}

/** Slot of a gltf-transform texture from the material edges that reference it. */
export function slotsOf(texture, root) {
  const edges = texture.getGraph().listParentEdges(texture).filter((e) => e.getParent() !== root);
  return [...new Set(edges.map((e) => e.getName()))];
}
export function kindOf(slots) {
  if (slots.includes('normalTexture')) return 'normal';
  if (slots.includes('metallicRoughnessTexture') || slots.includes('occlusionTexture')) return 'orm';
  if (slots.includes('emissiveTexture')) return 'emissive';
  if (slots.includes('baseColorTexture')) return 'base';
  return 'other';
}
