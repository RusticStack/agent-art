// Builds compressed variants of a .glb with glTF-Transform + meshoptimizer + ktx2-encoder and
// records size (raw, gzip, brotli) and time per step.
//   node variants.mjs <asset name> <variant,variant,...>
// Variants: plain quant mo_f32 mo_med mo_high | k_e k_enm k_u k_unm k_mix | all_e all_u all_mix
import fs from 'node:fs';
import path from 'node:path';
import { ASSETS, OUTDIR, ms, wire, makeIO, decodePNG, slotsOf, kindOf } from './lib.mjs';
import { encodeRGBA } from './textures.mjs';

const { reorder, quantize, meshopt, dedup, prune, weld } = await import('@gltf-transform/functions');
const { EXTMeshoptCompression, KHRTextureBasisu, KHRMeshQuantization } = await import('@gltf-transform/extensions');
const { TextureInfo } = await import('@gltf-transform/core');

// per-kind texture settings for each ktx2 flavour (keys of SETTINGS in textures.mjs)
export const KTX_PLANS = {
  k_e: { base: 'e128', emissive: 'e128', normal: 'e128', orm: 'e128', other: 'e128' },
  k_enm: { base: 'e128nm', emissive: 'e128nm', normal: 'e128nm', orm: 'e128nm', other: 'e128nm' },
  k_u: { base: 'u2', emissive: 'u2', normal: 'u2', orm: 'u2', other: 'u2' },
  k_unm: { base: 'u2nm', emissive: 'u2nm', normal: 'u2nm', orm: 'u2nm', other: 'u2nm' },
  k_mix: { base: 'e200', emissive: 'e200', normal: 'u2rdo', orm: 'e200', other: 'e200' },
  // the recommendation: ETC1S for colour data, UASTC level 2 (+ zstd) for normals
  k_rec: { base: 'e128', emissive: 'e128', normal: 'u1', orm: 'e200', other: 'e200' },
};
const GEO = {
  plain: [],
  quant: ['quant'],
  mo_f32: ['mo_f32'],
  mo_med: ['mo_med'],
  mo_high: ['mo_high'],
};
const VARIANTS = {
  ...Object.fromEntries(Object.keys(GEO).map((k) => [k, { geo: k }])),
  ...Object.fromEntries(Object.keys(KTX_PLANS).map((k) => [k, { ktx: k }])),
  all_e: { geo: 'mo_high', ktx: 'k_e' },
  all_u: { geo: 'mo_high', ktx: 'k_u' },
  all_mix: { geo: 'mo_high', ktx: 'k_mix' },
};

/** For the heavy synthetic assets: ORM texture also drives occlusion, and the sampler is trilinear like a smooth-style export would be. */
function prep(doc, asset) {
  if (!asset.startsWith('heavy')) return;
  for (const m of doc.getRoot().listMaterials()) {
    const mr = m.getMetallicRoughnessTexture();
    if (mr && !m.getOcclusionTexture()) m.setOcclusionTexture(mr);
    for (const info of [m.getBaseColorTextureInfo(), m.getNormalTextureInfo(), m.getOcclusionTextureInfo(), m.getMetallicRoughnessTextureInfo()]) {
      if (info) { info.setMinFilter(TextureInfo.MinFilter.LINEAR_MIPMAP_LINEAR); info.setMagFilter(TextureInfo.MagFilter.LINEAR); }
    }
  }
}

async function geometryStep(doc, geo, io, enc) {
  const t = performance.now();
  if (geo === 'quant') await doc.transform(quantize());
  else if (geo === 'mo_f32') {
    await doc.transform(reorder({ encoder: enc, target: 'size' }));
    doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  } else if (geo === 'mo_med') await doc.transform(meshopt({ encoder: enc, level: 'medium' }));
  else if (geo === 'mo_high') await doc.transform(meshopt({ encoder: enc, level: 'high' }));
  return ms(t);
}

async function ktxStep(doc, plan, log) {
  const t = performance.now();
  const root = doc.getRoot();
  let any = false;
  for (const tex of root.listTextures()) {
    if (tex.getMimeType() !== 'image/png') continue;
    const kind = kindOf(slotsOf(tex, root));
    const setting = KTX_PLANS[plan][kind] || KTX_PLANS[plan].other;
    const img = decodePNG(Buffer.from(tex.getImage()));
    const t1 = performance.now();
    const r = await encodeRGBA(img.data, img.width, img.height, kind === 'other' ? 'orm' : kind, setting);
    log.push({ texture: tex.getName() || tex.getURI(), kind, size: `${img.width}x${img.height}`, setting, png: tex.getImage().byteLength, ktx2: r.bytes.length, ms: ms(t1) });
    tex.setImage(r.bytes).setMimeType('image/ktx2');
    any = true;
  }
  if (any) doc.createExtension(KHRTextureBasisu).setRequired(true);
  return ms(t);
}

export async function buildVariant(asset, name, outDir = OUTDIR) {
  const v = VARIANTS[name];
  if (!v) throw new Error(`unknown variant ${name}`);
  const { io, MeshoptEncoder } = await makeIO();
  let t = performance.now();
  const doc = await io.read(path.join(ASSETS, `${asset}.glb`));
  const read_ms = ms(t);
  prep(doc, asset);
  const rec = { asset, variant: name, steps: { read_ms } };
  if (v.geo) rec.steps.geometry_ms = await geometryStep(doc, v.geo, io, MeshoptEncoder);
  const tlog = [];
  if (v.ktx) { rec.steps.ktx2_ms = await ktxStep(doc, v.ktx, tlog); rec.textures = tlog; }
  t = performance.now();
  const buf = Buffer.from(await io.writeBinary(doc));
  rec.steps.write_ms = ms(t); // meshopt encoding happens here
  const file = path.join(outDir, `${asset}.${name}.glb`);
  fs.writeFileSync(file, buf);
  const imgBytes = doc.getRoot().listTextures().reduce((s, x) => s + (x.getImage()?.byteLength || 0), 0);
  rec.bytes = buf.length; rec.image_bytes = imgBytes; rec.geometry_bytes = buf.length - imgBytes;
  Object.assign(rec, wire(buf));
  rec.total_ms = Object.values(rec.steps).reduce((s, x) => s + x, 0);
  rec.extensions = doc.getRoot().listExtensionsUsed().map((e) => e.extensionName);
  return rec;
}

if (process.argv[1] && import.meta.url === new URL(`file:///${path.resolve(process.argv[1]).replace(/\\/g, '/')}`).href) {
  const [asset, list] = process.argv.slice(2);
  for (const name of list.split(',')) {
    try {
      const rec = await buildVariant(asset, name);
      console.log(JSON.stringify(rec));
      fs.appendFileSync(path.join(OUTDIR, 'variants.jsonl'), JSON.stringify(rec) + '\n');
    } catch (e) {
      const rec = { asset, variant: name, error: String(e.stack || e).slice(0, 600) };
      console.log(JSON.stringify(rec));
      fs.appendFileSync(path.join(OUTDIR, 'variants.jsonl'), JSON.stringify(rec) + '\n');
    }
  }
}
