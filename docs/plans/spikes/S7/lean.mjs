// "Lean" post-processor prototype: compresses a .glb written by src/glb.js using only the
// meshoptimizer package (EXT_meshopt_compression) and ktx2-encoder (KHR_texture_basisu), no
// glTF-Transform. It edits the glTF JSON and the BIN chunk in place, so accessor, texture, image,
// material and node indices never change (agent-art keeps texture indices inside material.extras).
//
//   compressGLB(glb: Buffer, opts) -> Promise<{ glb: Buffer, report }>
//   opts.geometry: 'none' | 'mo' (float32 kept, exponential filter) | 'moq' (adds octahedral int8 normals/tangents, uint16 UVs, KHR_mesh_quantization)
//   opts.ktx2: null | { plan: {base, emissive, normal, orm, other} (keys of SETTINGS), minSize = 128, keepNearest = true }
//   opts.trilinear: rewrite samplers to LINEAR / LINEAR_MIPMAP_LINEAR first (what a smooth-style export would write)
//
//   node lean.mjs <asset> <geo>+<ktx plan>,...      e.g. node lean.mjs heavy_2k moq+k_mix,mo+none
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ASSETS, OUTDIR, repo, ms, wire, decodePNG } from './lib.mjs';
import { encodeRGBA } from './textures.mjs';
import { KTX_PLANS } from './variants.mjs';
import { MeshoptEncoder } from 'meshoptimizer';

const { parseGLB } = await import(pathToFileURL(path.join(repo, 'src/gltfvalidate.js')).href);
const CS = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const NC = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const pad4 = (n) => (n + 3) & ~3;
// oct filter wants vec4 float input (w = 0 for normals)
const pad4f = (F, type) => { if (type === 'VEC4') return F; const o = new Float32Array(F.length / 3 * 4); for (let i = 0; i < F.length / 3; i++) o.set(F.subarray(i * 3, i * 3 + 3), i * 4); return o; };

export async function compressGLB(glb, opts = {}) {
  await MeshoptEncoder.ready;
  const report = { steps: {}, textures: [] };
  const { json, bin } = parseGLB(glb);
  const accs = json.accessors || [], views = json.bufferViews || [];
  const keep = new Map(); // bufferView index -> replacement { bytes, ext? }  (bytes go into the new BIN)
  const newBytes = new Map(); // bufferView -> Buffer of new data (images)

  if (opts.trilinear) for (const s of json.samplers || []) { s.magFilter = 9729; s.minFilter = 9987; }

  // ---------------- geometry ----------------
  const tG = performance.now();
  const compressed = new Map(); // view index -> { data: Uint8Array (compressed), ext }
  if (opts.geometry && opts.geometry !== 'none') {
    const q = opts.geometry === 'moq';
    const used = new Map(); // accessor -> number of references among primitives (to know if reorder can touch it)
    const prims = [];
    for (const m of json.meshes || []) for (const p of m.primitives) {
      prims.push(p);
      for (const ai of [p.indices, ...Object.values(p.attributes), ...(p.targets || []).flatMap((t) => Object.values(t))]) if (ai !== undefined) used.set(ai, (used.get(ai) || 0) + 1);
    }
    const bytesOf = (ai) => { const a = accs[ai], v = views[a.bufferView]; const n = a.count * NC[a.type] * CS[a.componentType]; return bin.subarray(v.byteOffset + (a.byteOffset || 0), v.byteOffset + (a.byteOffset || 0) + n); };
    const data = new Map(); // accessor -> { bytes: Uint8Array (own copy), count }
    const attrEntries = (p) => [
      ...Object.entries(p.attributes).map(([k, ai]) => [k, ai]),
      ...(p.targets || []).flatMap((t, ti) => Object.entries(t).map(([k, ai]) => [`T${ti}_${k}`, ai])),
    ];
    // reorder (vertex cache + fetch) per primitive when its accessors are private to it
    for (const p of prims) {
      if (p.indices === undefined || p.mode !== undefined && p.mode !== 4) continue;
      const list = attrEntries(p).map(([, ai]) => ai);
      if (used.get(p.indices) !== 1 || list.some((ai) => used.get(ai) !== 1)) continue;
      const ic = accs[p.indices];
      const idx = Uint32Array.from(ic.componentType === 5125 ? new Uint32Array(new Uint8Array(bytesOf(p.indices)).buffer) : new Uint16Array(new Uint8Array(bytesOf(p.indices)).buffer));
      const vc = accs[p.attributes.POSITION].count;
      const [remap, unique] = MeshoptEncoder.reorderMesh(idx, true, true);
      for (const ai of list) {
        const a = accs[ai], es = NC[a.type] * CS[a.componentType], src = bytesOf(ai), dst = new Uint8Array(unique * es);
        for (let i = 0; i < vc; i++) { const r = remap[i]; if (r !== 0xffffffff && r < unique) dst.set(src.subarray(i * es, i * es + es), r * es); }
        data.set(ai, { bytes: dst });
        a.count = unique;
      }
      const big = ic.componentType === 5125;
      const ib = big ? new Uint8Array(idx.buffer) : new Uint8Array(Uint16Array.from(idx).buffer);
      data.set(p.indices, { bytes: ib });
    }
    const get = (ai) => data.get(ai)?.bytes || bytesOf(ai);
    const emit = (ai, opts2) => {
      const a = accs[ai], v = views[a.bufferView];
      const src = get(ai);
      let count = a.count, stride = opts2.stride, mode = opts2.mode, filter, out;
      if (opts2.encode) { const r = opts2.encode(src); out = r.bytes; filter = r.filter; stride = r.stride ?? stride; if (r.accessor) Object.assign(a, r.accessor); }
      else out = src;
      const enc = MeshoptEncoder.encodeGltfBuffer(out, count, stride, mode);
      compressed.set(a.bufferView, { data: enc, ext: { count, byteStride: stride, mode, ...(filter ? { filter } : {}) }, rawLength: count * stride, target: v.target });
      a.byteOffset = 0;
    };
    const f32 = (u8) => new Float32Array(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength));
    const seen = new Set();
    for (const p of prims) {
      if (p.indices !== undefined && !seen.has(p.indices)) { seen.add(p.indices); emit(p.indices, { stride: CS[accs[p.indices].componentType], mode: 'TRIANGLES' }); }
      for (const [k, ai] of attrEntries(p)) {
        if (seen.has(ai)) continue; seen.add(ai);
        const a = accs[ai], es = NC[a.type] * CS[a.componentType];
        const base = k.replace(/^T\d+_/, '');
        if (es % 4 || es > 256) continue; // meshopt needs 4-byte multiples
        const isF = a.componentType === 5126;
        if (isF && base === 'POSITION') emit(ai, { stride: es, mode: 'ATTRIBUTES', encode: (u8) => ({ bytes: MeshoptEncoder.encodeFilterExp(f32(u8), a.count, es, +(process.env.BITS_POS || 14), 'SharedVector'), filter: 'EXPONENTIAL' }) });
        else if (isF && (base === 'NORMAL' || base === 'TANGENT') && a.type !== 'SCALAR' && !k.startsWith('T')) {
          if (q) emit(ai, { stride: 4, mode: 'ATTRIBUTES', encode: (u8) => ({ bytes: MeshoptEncoder.encodeFilterOct(pad4f(f32(u8), a.type), a.count, 4, 8), filter: 'OCTAHEDRAL', accessor: { componentType: 5120, normalized: true } }) });
          else emit(ai, { stride: es, mode: 'ATTRIBUTES', encode: (u8) => ({ bytes: MeshoptEncoder.encodeFilterExp(f32(u8), a.count, es, 10, 'SharedVector'), filter: 'EXPONENTIAL' }) });
        } else if (isF && /^TEXCOORD_/.test(base) && a.type === 'VEC2' && !(opts.exactUV ?? process.env.UV_EXACT === '1')) { // exactUV: lossless float UVs (nearest-filtered pixel art flips texels on any rounding)
          const F = f32(get(ai));
          let inRange = true; for (let i = 0; i < F.length; i++) if (!(F[i] >= 0 && F[i] <= 1)) { inRange = false; break; }
          if (q && inRange) emit(ai, { stride: 4, mode: 'ATTRIBUTES', encode: () => { const u = new Uint16Array(F.length); for (let i = 0; i < F.length; i++) u[i] = Math.round(F[i] * 65535); return { bytes: new Uint8Array(u.buffer), accessor: { componentType: 5123, normalized: true } }; } });
          else emit(ai, { stride: es, mode: 'ATTRIBUTES', encode: (u8) => ({ bytes: MeshoptEncoder.encodeFilterExp(f32(u8), a.count, es, +(process.env.BITS_UV || 12), 'SharedVector'), filter: 'EXPONENTIAL' }) });
        } else emit(ai, { stride: es, mode: 'ATTRIBUTES' });
      }
    }
    if (q) report.quantization = true;
  }
  report.steps.geometry_ms = ms(tG);

  // ---------------- textures ----------------
  const tT = performance.now();
  if (opts.ktx2) {
    const plan = opts.ktx2.plan, minSize = opts.ktx2.minSize ?? 128, keepNearest = opts.ktx2.keepNearest ?? true;
    // texture kind from the material slots (agent-art extras carry linear data maps)
    const kind = new Map();
    const mark = (ti, k) => { if (ti !== undefined && !kind.has(ti)) kind.set(ti, k); };
    for (const m of json.materials || []) {
      const pb = m.pbrMetallicRoughness || {};
      mark(pb.baseColorTexture?.index, 'base'); mark(m.emissiveTexture?.index, 'emissive'); mark(m.normalTexture?.index, 'normal');
      mark(pb.metallicRoughnessTexture?.index, 'orm'); mark(m.occlusionTexture?.index, 'orm');
      for (const e of Object.values(m.extensions || {})) for (const [k, v] of Object.entries(e)) if (v && typeof v === 'object' && Number.isInteger(v.index)) mark(v.index, /Normal/.test(k) ? 'normal' : /Color|sheenColor/.test(k) ? 'base' : 'orm');
      const ex = m.extras || {};
      for (const k of ['lightMap', 'heightTexture', 'bentNormalTexture', 'thicknessTexture', 'unityMaskTexture', 'emissiveMaskTexture']) if (ex[k] && Number.isInteger(ex[k].index)) mark(ex[k].index, k === 'lightMap' ? 'base' : k === 'bentNormalTexture' ? 'normal' : 'orm');
      if (ex.detail) for (const k of ['texture', 'normal']) if (ex.detail[k] && Number.isInteger(ex.detail[k].index)) mark(ex.detail[k].index, k === 'normal' ? 'normal' : 'base');
    }
    let any = false;
    for (const [ti, t] of (json.textures || []).entries()) {
      if (t.source === undefined) continue;
      const im = json.images[t.source];
      if (im.mimeType !== 'image/png') continue;
      const s = json.samplers?.[t.sampler ?? 0];
      const v = views[im.bufferView];
      const png = Buffer.from(bin.subarray(v.byteOffset, v.byteOffset + v.byteLength));
      const img = decodePNG(png);
      const nearest = s && s.magFilter === 9728;
      if (img.width < minSize || img.height < minSize || (keepNearest && nearest)) { report.textures.push({ texture: ti, kept: 'png', why: nearest && keepNearest ? 'nearest sampler' : 'small', size: `${img.width}x${img.height}`, bytes: png.length }); continue; }
      const k = kind.get(ti) || 'other';
      const setting = plan[k] || plan.other;
      const mips = s && [9984, 9985, 9986, 9987].includes(s.minFilter);
      const r = await (opts.ktx2.encode || encodeRGBA)(img.data, img.width, img.height, k === 'other' ? 'orm' : k, setting, { generateMipmap: !!mips });
      report.textures.push({ texture: ti, kind: k, setting, mips: !!mips, size: `${img.width}x${img.height}`, png: png.length, ktx2: r.bytes.length, ms: r.enc_ms });
      newBytes.set(im.bufferView, Buffer.from(r.bytes));
      im.mimeType = 'image/ktx2';
      t.extensions = { ...(t.extensions || {}), KHR_texture_basisu: { source: t.source } };
      delete t.source;
      any = true;
    }
    if (any) { json.extensionsUsed = [...new Set([...(json.extensionsUsed || []), 'KHR_texture_basisu'])]; json.extensionsRequired = [...new Set([...(json.extensionsRequired || []), 'KHR_texture_basisu'])]; }
  }
  report.steps.ktx2_ms = ms(tT);

  // ---------------- reassemble the BIN chunk ----------------
  const parts = []; let off = 0;
  const put = (b) => { const o = off; parts.push(Buffer.from(b.buffer, b.byteOffset, b.byteLength)); off += b.byteLength; const p = pad4(off) - off; if (p) { parts.push(Buffer.alloc(p)); off += p; } return o; };
  let fallbackLen = 0;
  const fbIndex = (json.buffers || []).length; // the fallback buffer goes after the real one
  for (const [vi, v] of views.entries()) {
    if (compressed.has(vi)) {
      const c = compressed.get(vi);
      const o = put(c.data);
      const fo = fallbackLen; fallbackLen += pad4(c.rawLength);
      const nv = { buffer: fbIndex, byteOffset: fo, byteLength: c.rawLength, ...(c.target ? { target: c.target } : {}), ...(v.name ? { name: v.name } : {}) };
      if (c.ext.mode === 'ATTRIBUTES') nv.byteStride = c.ext.byteStride;
      nv.extensions = { EXT_meshopt_compression: { buffer: 0, byteOffset: o, byteLength: c.data.byteLength, ...c.ext } };
      json.bufferViews[vi] = nv;
    } else {
      const src = newBytes.get(vi) || bin.subarray(v.byteOffset, v.byteOffset + v.byteLength);
      const o = put(src);
      json.bufferViews[vi] = { ...v, byteOffset: o, byteLength: src.byteLength };
    }
  }
  json.buffers = [{ byteLength: off }];
  if (compressed.size) {
    json.buffers.push({ byteLength: fallbackLen, extensions: { EXT_meshopt_compression: { fallback: true } } });
    json.extensionsUsed = [...new Set([...(json.extensionsUsed || []), 'EXT_meshopt_compression', ...(report.quantization ? ['KHR_mesh_quantization'] : [])])];
    json.extensionsRequired = [...new Set([...(json.extensionsRequired || []), 'EXT_meshopt_compression', ...(report.quantization ? ['KHR_mesh_quantization'] : [])])];
  }
  const binBuf = Buffer.concat([...parts, Buffer.alloc(pad4(off) - off)]);
  let js = Buffer.from(JSON.stringify(json), 'utf8');
  js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
  const head = Buffer.alloc(12);
  head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + js.length + 8 + binBuf.length, 8);
  const ch = (len, type) => { const b = Buffer.alloc(8); b.writeUInt32LE(len, 0); b.writeUInt32LE(type, 4); return b; };
  return { glb: Buffer.concat([head, ch(js.length, 0x4e4f534a), js, ch(binBuf.length, 0x004e4942), binBuf]), report };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [asset, list] = process.argv.slice(2);
  const src = fs.readFileSync(path.join(ASSETS, `${asset}.glb`));
  for (const spec of list.split(',')) {
    const [geo, plan] = spec.split('+');
    const t = performance.now();
    const trilinear = asset.startsWith('heavy');
    const { glb, report } = await compressGLB(src, { geometry: geo, trilinear, ktx2: plan && plan !== 'none' ? { plan: KTX_PLANS[plan] } : null });
    const total_ms = ms(t);
    const name = `${asset}.lean_${geo}_${plan || 'none'}${process.env.UV_EXACT === '1' ? '_uvx' : ''}.glb`;
    fs.writeFileSync(path.join(OUTDIR, name), glb);
    const rec = { asset, variant: `lean_${geo}_${plan || 'none'}`, file: name, bytes: glb.length, ...wire(glb), steps: report.steps, total_ms, textures: report.textures.map((x) => ({ ...x })) };
    console.log(JSON.stringify(rec).slice(0, 700));
    fs.appendFileSync(path.join(OUTDIR, 'variants.jsonl'), JSON.stringify(rec) + '\n');
  }
}
