// Shared by smoke.mjs and browser-tests.mjs: a static server over the repository root plus a few generated glb files,
// and a headless Chromium (software GL, the same flags as the e2e suite). Dev-only (needs @playwright/test and a
// Playwright browser); nothing under src/ imports it.
import fs from 'node:fs';
import zlib from 'node:zlib';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && fs.existsSync('C:\\dev-overflow')) process.env.PLAYWRIGHT_BROWSERS_PATH = 'C:\\dev-overflow\\playwright';

/** A 2 x 2 RGBA png (four different colours), encoded here so the tests ship no binary fixture. */
export function tinyPng() {
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const t = Buffer.from(type), len = Buffer.alloc(4), cr = Buffer.alloc(4); len.writeUInt32BE(data.length); cr.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, cr]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(2, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.from([0, 255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255, 255]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/**
 * A box as a .glb (one mesh, one material), written by hand so the tests need no model tooling.
 * @param {{ size?: [number, number, number], color?: number[], extras?: object, texture?: 'nearest' | 'linear' }} [o] size is x, y, z; the box sits on y = 0.
 */
export function boxGlb({ size = [2, 2, 2], color = [0.8, 0.45, 0.2, 1], extras = { style: 'pixel', class: 'prop', texel_density: 16 }, texture } = {}) {
  const [sx, sy, sz] = size.map((v) => v / 2);
  const v = [[-sx, 0, -sz], [sx, 0, -sz], [sx, 2 * sy, -sz], [-sx, 2 * sy, -sz], [-sx, 0, sz], [sx, 0, sz], [sx, 2 * sy, sz], [-sx, 2 * sy, sz]];
  const idx = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 3, 7, 6, 3, 6, 2, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5];
  const flat = new Float32Array(v.flat());
  const pos = Buffer.from(flat.buffer);
  const ind = Buffer.from(new Uint16Array(idx).buffer);
  const uv = Buffer.from(new Float32Array(v.flatMap((p) => [p[0] > 0 ? 1 : 0, p[2] > 0 ? 1 : 0])).buffer);
  const png = texture ? tinyPng() : null;
  const parts = [pos, ind, uv, ...(png ? [png] : [])];
  const offsets = []; let at = 0;
  for (const p of parts) { offsets.push(at); at += p.length + ((4 - (p.length % 4)) % 4); }
  const bin = Buffer.concat(parts.map((p) => Buffer.concat([p, Buffer.alloc((4 - (p.length % 4)) % 4)])));
  const min = [-sx, 0, -sz], max = [sx, 2 * sy, sz];
  const json = {
    asset: { version: '2.0', generator: 'agent-art-three tests', ...(extras ? { extras } : {}) },
    scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: 'box' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 2 }, indices: 1, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: color, metallicFactor: 0, roughnessFactor: 0.8, ...(png ? { baseColorTexture: { index: 0 } } : {}) } }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 8, type: 'VEC3', min, max },
      { bufferView: 1, componentType: 5123, count: idx.length, type: 'SCALAR' },
      { bufferView: 2, componentType: 5126, count: 8, type: 'VEC2' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: offsets[0], byteLength: pos.length, target: 34962 },
      { buffer: 0, byteOffset: offsets[1], byteLength: ind.length, target: 34963 },
      { buffer: 0, byteOffset: offsets[2], byteLength: uv.length, target: 34962 },
      ...(png ? [{ buffer: 0, byteOffset: offsets[3], byteLength: png.length }] : []),
    ],
    buffers: [{ byteLength: bin.length }],
    ...(png ? {
      images: [{ bufferView: 3, mimeType: 'image/png' }],
      samplers: [texture === 'linear' ? { magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 } : { magFilter: 9728, minFilter: 9728, wrapS: 10497, wrapT: 10497 }],
      textures: [{ sampler: 0, source: 0 }],
    } : {}),
  };
  const pad = (b, fill) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4, fill)]);
  const j = pad(Buffer.from(JSON.stringify(json)), 0x20), b = pad(bin, 0);
  const head = Buffer.alloc(12); head.write('glTF', 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + j.length + 8 + b.length, 8);
  const ch = (len, type) => { const h = Buffer.alloc(8); h.writeUInt32LE(len, 0); h.write(type, 4); return h; };
  return Buffer.concat([head, ch(j.length, 'JSON'), j, ch(b.length, 'BIN\0'), b]);
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.glb': 'model/gltf-binary' };

/**
 * Serve the repository root over HTTP on a free port; `glbs` maps a URL path to a Buffer served from memory.
 * @param {Record<string, Buffer>} [glbs]
 * @returns {Promise<{ port: number, close: () => void }>}
 */
export async function serve(glbs = {}) {
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    if (glbs[p]) { res.writeHead(200, { 'content-type': 'model/gltf-binary', 'content-length': glbs[p].length }); res.end(glbs[p]); return; }
    const file = path.resolve(ROOT, '.' + p);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = /** @type {import('node:net').AddressInfo} */ (server.address()).port;
  return { port, close: () => server.close() };
}

/** Headless Chromium on software GL (the e2e suite's flags), or with gpu: full Chromium in new headless on the hardware GPU (frame timings). Call browser.close() when done. */
export async function launch({ gpu = false } = {}) {
  const { chromium } = await import('@playwright/test');
  if (gpu) return chromium.launch({ headless: true, channel: 'chromium' });
  return chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
}
