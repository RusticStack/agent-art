// Runs depth and geometry models on a list of pictures. Not product code.
// Usage: node run-geom.mjs <list file> <out dir> <model: moge-s|moge-b|dav2> <ep: cpu|dml>
// Writes per picture: depth and normal pictures, raw points (Float32, H*W*3), and a JSON record.
import { writeFileSync, mkdirSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { HOME, ort, readList, session, loadCHW, peakRssMB, cmap, writeRGB } from './lib.mjs'

const [, , listFile, outDir, model, ep = 'cpu'] = process.argv
const files = {
  'moge-s': HOME + '/models/moge2-vits/model.onnx',
  'moge-b': HOME + '/models/moge2-vitb/model.onnx',
  dav2: HOME + '/models/dav2-small/model.onnx',
}
const { s, loadMs } = await session(files[model], ep)
console.log(`load ${model} ${ep} ${loadMs.toFixed(0)} ms`)

for (const { label, path } of readList(listFile)) {
  const dir = `${outDir}/${label}`
  mkdirSync(dir, { recursive: true })
  const tag = `${model}-${ep}`
  // Working size: long side 742 (multiple of 14), aspect kept to a multiple of 14.
  const probe = await loadCHW(path, 14, 14)
  const long = 742
  const sc = long / Math.max(probe.W, probe.H)
  const w = Math.round((probe.W * sc) / 14) * 14
  const h = Math.round((probe.H * sc) / 14) * 14
  const isDav = model === 'dav2'
  const { chw } = await loadCHW(path, w, h, isDav ? [0.485, 0.456, 0.406] : [0, 0, 0], isDav ? [0.229, 0.224, 0.225] : [1, 1, 1])
  const feeds = isDav
    ? { pixel_values: new ort.Tensor('float32', chw, [1, 3, h, w]) }
    : { image: new ort.Tensor('float32', chw, [1, 3, h, w]), num_tokens: new ort.Tensor('int64', BigInt64Array.from([2500n]), []) }
  const t = performance.now()
  let out
  try {
    out = await s.run(feeds)
  } catch (e) {
    console.log(label, 'FAILED', String(e.message || e).slice(0, 300))
    continue
  }
  const runMs = performance.now() - t
  const rec = { label, model, ep, w, h, loadMs: Math.round(loadMs), runMs: Math.round(runMs), peakMB: peakRssMB() }
  let depth
  if (isDav) {
    const d = out.predicted_depth
    const [, oh, ow] = d.dims
    depth = { data: d.data, w: ow, h: oh, inverse: true }
  } else {
    const p = out.points.data
    const [, oh, ow] = out.points.dims
    const z = new Float32Array(ow * oh)
    for (let i = 0; i < ow * oh; i++) z[i] = p[i * 3 + 2]
    depth = { data: z, w: ow, h: oh, inverse: false }
    writeFileSync(`${dir}/${tag}-points.bin`, Buffer.from(p.buffer, p.byteOffset, p.byteLength))
    const m = out.mask.data
    writeFileSync(`${dir}/${tag}-mask.bin`, Buffer.from(m.buffer, m.byteOffset, m.byteLength))
    rec.scale = out.scale ? out.scale.data[0] : null
    rec.outputs = Object.keys(out)
    rec.pointsDims = out.points.dims
    // normals picture
    const n = out.normal.data
    const rgb = new Uint8Array(ow * oh * 3)
    for (let i = 0; i < ow * oh; i++) for (let c = 0; c < 3; c++) rgb[i * 3 + c] = Math.round((n[i * 3 + c] * 0.5 + 0.5) * 255)
    await writeRGB(`${dir}/${tag}-normal.png`, rgb, ow, oh)
    writeFileSync(`${dir}/${tag}-normal.bin`, Buffer.from(n.buffer, n.byteOffset, n.byteLength))
  }
  // depth picture, robust range (2nd to 98th percentile), near = warm
  const vals = Array.from(depth.data).filter(Number.isFinite).sort((a, b) => a - b)
  const lo = vals[Math.floor(vals.length * 0.02)], hi = vals[Math.floor(vals.length * 0.98)]
  const rgb = new Uint8Array(depth.w * depth.h * 3)
  for (let i = 0; i < depth.w * depth.h; i++) {
    let t = (depth.data[i] - lo) / (hi - lo || 1)
    if (!depth.inverse) t = 1 - t
    const [r, g, b] = cmap(t)
    rgb[i * 3] = r; rgb[i * 3 + 1] = g; rgb[i * 3 + 2] = b
  }
  await writeRGB(`${dir}/${tag}-depth.png`, rgb, depth.w, depth.h)
  writeFileSync(`${dir}/${tag}.json`, JSON.stringify(rec, null, 1))
  console.log(JSON.stringify(rec))
}
console.log('peakMB', peakRssMB())
