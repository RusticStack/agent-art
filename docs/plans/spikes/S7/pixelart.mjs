// Do nearest-filtered pixel-art textures survive ETC1S / UASTC? Encodes every PNG of a repo glb with
// both codecs (no mips: nearest samplers never read them) and reports size, PSNR and the share of
// texels that moved by more than 16 levels in any channel.   node pixelart.mjs <asset>
import fs from 'node:fs';
import path from 'node:path';
import { ASSETS, decodePNG, decodeKTX2, psnr } from './lib.mjs';
import { parseGLBFile } from './glbfile.mjs';
import { encodeRGBA } from './textures.mjs';

const asset = process.argv[2];
const { json, bin } = parseGLBFile(path.join(ASSETS, `${asset}.glb`));
const kinds = new Map();
for (const m of json.materials) {
  const pb = m.pbrMetallicRoughness || {};
  if (pb.baseColorTexture) kinds.set(pb.baseColorTexture.index, 'base');
  if (m.normalTexture) kinds.set(m.normalTexture.index, 'normal');
  if (pb.metallicRoughnessTexture) kinds.set(pb.metallicRoughnessTexture.index, 'orm');
}
const out = {};
for (const [ti, t] of json.textures.entries()) {
  const im = json.images[t.source], v = json.bufferViews[im.bufferView];
  const png = Buffer.from(bin.subarray(v.byteOffset, v.byteOffset + v.byteLength));
  const img = decodePNG(png);
  const kind = kinds.get(ti) || 'orm';
  for (const s of ['e128nm', 'u2nm']) {
    const r = await encodeRGBA(img.data, img.width, img.height, kind, s);
    const d = await decodeKTX2(r.bytes);
    let moved = 0;
    for (let i = 0; i < img.data.length; i += 4) { let m = 0; for (let c = 0; c < 4; c++) m = Math.max(m, Math.abs(img.data[i + c] - d.data[i + c])); if (m > 16) moved++; }
    const k = `${kind}/${s}`;
    const o = (out[k] ||= { n: 0, png: 0, ktx2: 0, psnr_min: 99, psnr_sum: 0, moved_pct_max: 0, texels: 0, moved: 0 });
    o.n++; o.png += png.length; o.ktx2 += r.bytes.length; o.psnr_min = Math.min(o.psnr_min, psnr(img.data, d.data)); o.psnr_sum += psnr(img.data, d.data);
    o.texels += img.width * img.height; o.moved += moved;
  }
}
for (const [k, o] of Object.entries(out)) console.log(JSON.stringify({ asset, kind_codec: k, textures: o.n, png_bytes: o.png, ktx2_bytes: o.ktx2, psnr_min: o.psnr_min, psnr_mean: +(o.psnr_sum / o.n).toFixed(1), texels_moved_gt16_pct: +(o.moved / o.texels * 100).toFixed(2) }));
