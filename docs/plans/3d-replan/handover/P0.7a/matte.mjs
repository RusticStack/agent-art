// Trial script (not product code): salient-object / matting models through the Node model runtime, no prompts.
// Usage: node matte.mjs <model folder> <dtype fp32|fp16> <device cpu|dml|webgpu> <jobs.json> <out dir> [label filter]
// Writes <label>--cut.png (alpha >= 50 %) and <label>--alpha.png (soft alpha), and runs.jsonl like seg.mjs.
import { performance } from 'node:perf_hooks'
import { mkdirSync, readFileSync, appendFileSync } from 'node:fs'
import { join, dirname, basename } from 'node:path'
import sharp from 'sharp'
import { AutoModel, AutoProcessor, RawImage, env } from '@huggingface/transformers'

const [, , modelDir, dtype, device, jobsFile, outDir, filter] = process.argv
mkdirSync(outDir, { recursive: true })
env.allowRemoteModels = false
env.localModelPath = dirname(dirname(modelDir)) + '/'
const modelId = basename(dirname(modelDir)) + '/' + basename(modelDir)
let peak = 0
const sample = () => { const r = process.memoryUsage().rss; if (r > peak) peak = r }
const timer = setInterval(sample, 25)
const mb = (b) => Math.round(b / 1048576)
const log = (o) => appendFileSync(join(outDir, 'runs.jsonl'), JSON.stringify(o) + '\n')

let t = performance.now()
let model
try {
  model = await AutoModel.from_pretrained(modelId, { dtype, device })
} catch (e) {
  log({ model: modelId, device, error: String(e.message || e).slice(0, 400) })
  console.error('LOAD FAILED', device, e.message)
  process.exit(2)
}
const processor = await AutoProcessor.from_pretrained(modelId)
const loadMs = Math.round(performance.now() - t)
sample()
log({ model: modelId, device, loadMs, rssAfterLoadMB: mb(peak) })
console.log('load', modelId, device, loadMs, 'ms')
const inputName = model.sessions.model.inputNames[0]

const jobs = JSON.parse(readFileSync(jobsFile, 'utf8'))
const want = filter ? new Set(filter.split(',')) : null
for (const job of jobs) {
  if (want && !want.has(job.label)) continue
  const image = await RawImage.read(job.path)
  t = performance.now()
  const { pixel_values } = await processor(image)
  let out
  try {
    out = await model({ [inputName]: pixel_values })
  } catch (e) {
    log({ model: modelId, device, label: job.label, error: String(e.message || e).slice(0, 400) })
    console.error('RUN FAILED', e.message)
    process.exit(3)
  }
  const ms = Math.round(performance.now() - t)
  const tensor = Object.values(out).at(-1)
  const d = tensor.dims
  const h = d.at(-2), w = d.at(-1)
  const raw = tensor.type === 'float16' ? Float32Array.from(tensor.data, Number) : tensor.data
  let lo = Infinity, hi = -Infinity
  for (let i = 0; i < w * h; i++) { const v = Number(raw[i]); if (v < lo) lo = v; if (v > hi) hi = v }
  const logits = lo < -0.01 || hi > 1.01
  const a = new Uint8Array(w * h)
  for (let i = 0; i < w * h; i++) { const v = Number(raw[i]); a[i] = Math.round(255 * (logits ? 1 / (1 + Math.exp(-v)) : v)) }
  const alpha = await sharp(a, { raw: { width: w, height: h, channels: 1 } }).resize(image.width, image.height, { fit: 'fill' }).extractChannel(0).raw().toBuffer()
  await sharp(alpha, { raw: { width: image.width, height: image.height, channels: 1 } }).png().toFile(join(outDir, `${job.label}--alpha.png`))
  const bin = Buffer.from(alpha.map((v) => (v >= 128 ? 255 : 0)))
  let area = 0
  for (const v of bin) if (v) area++
  await sharp(bin, { raw: { width: image.width, height: image.height, channels: 1 } }).png().toFile(join(outDir, `${job.label}--cut.png`))
  sample()
  log({ model: modelId, device, label: job.label, prompt: 'cut', ms, netSize: [w, h], areaPct: +(100 * area / bin.length).toFixed(2), peakMB: mb(peak) })
  console.log(job.label, ms, 'ms', 'net', w, h)
}
clearInterval(timer)
console.log('peak', mb(peak), 'MB')
