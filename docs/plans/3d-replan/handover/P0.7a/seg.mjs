// Trial script (not product code): promptable segmentation through the Node model runtime.
// Runs one model over a jobs file. Each job is one picture with named prompts (box and/or points).
// The image encoder runs once per picture; the prompt decoder runs once per named prompt.
//
// Usage: node seg.mjs <kind sam|sam2> <model folder> <device cpu|dml|webgpu> <jobs.json> <out dir> [label filter, comma list]
// jobs.json: [{ "label": "...", "path": "<picture>", "prompts": { "<name>": { "box": [x0,y0,x1,y1], "points": [[x,y,1|0], ...] } } }]
// Writes <out dir>/<label>--<name>.png (white = inside) and appends one JSON line per prompt to <out dir>/runs.jsonl.
import { performance } from 'node:perf_hooks'
import { mkdirSync, readFileSync, appendFileSync } from 'node:fs'
import { join, dirname, basename } from 'node:path'
import sharp from 'sharp'
import { SamModel, Sam2Model, AutoProcessor, RawImage, env } from '@huggingface/transformers'

const [, , kind, modelDir, device, jobsFile, outDir, filter] = process.argv
mkdirSync(outDir, { recursive: true })
env.allowRemoteModels = false
env.localModelPath = dirname(dirname(modelDir)) + '/'
const modelId = basename(dirname(modelDir)) + '/' + basename(modelDir)

let peak = 0
const sample = () => { const r = process.memoryUsage().rss; if (r > peak) peak = r }
const timer = setInterval(sample, 25)
const mb = (b) => Math.round(b / 1048576)
const log = (o) => appendFileSync(join(outDir, 'runs.jsonl'), JSON.stringify(o) + '\n')

const Model = kind === 'sam2' ? Sam2Model : SamModel
let t = performance.now()
let model
try {
  model = await Model.from_pretrained(modelId, { dtype: 'fp32', device })
} catch (e) {
  log({ model: modelId, device, error: String(e.message || e).slice(0, 400) })
  console.error('LOAD FAILED', device, e.message)
  process.exit(2)
}
const processor = await AutoProcessor.from_pretrained(modelId)
const loadMs = Math.round(performance.now() - t)
sample()
console.log('load', modelId, device, loadMs, 'ms', mb(peak), 'MB')
log({ model: modelId, device, loadMs, rssAfterLoadMB: mb(peak) })

const jobs = JSON.parse(readFileSync(jobsFile, 'utf8'))
const want = filter ? new Set(filter.split(',')) : null
for (const job of jobs) {
  if (want && !want.has(job.label)) continue
  const image = await RawImage.read(job.path)
  t = performance.now()
  const base = await processor(image)
  let emb
  try {
    emb = await model.get_image_embeddings(base)
  } catch (e) {
    log({ model: modelId, device, label: job.label, error: String(e.message || e).slice(0, 400) })
    console.error('ENCODE FAILED', e.message)
    process.exit(3)
  }
  const encodeMs = Math.round(performance.now() - t)
  sample()
  for (const [name, p] of Object.entries(job.prompts)) {
    t = performance.now()
    const opts = {}
    let pts = p.points || []
    // The first-generation export has no box input (the runtime drops it). Box-only prompts become a click at the box centre.
    if (p.box && kind === 'sam') { if (!pts.length) pts = [[(p.box[0] + p.box[2]) / 2, (p.box[1] + p.box[3]) / 2, 1]] }
    else if (p.box) opts.input_boxes = [[p.box]]
    if (pts.length) {
      opts.input_points = [[pts.map((q) => [q[0], q[1]])]]
      opts.input_labels = [[pts.map((q) => q[2] ?? 1)]]
    }
    const inputs = await processor(image, opts)
    const out = await model({ ...inputs, ...emb })
    const masks = await processor.post_process_masks(out.pred_masks, inputs.original_sizes, inputs.reshaped_input_sizes)
    const decodeMs = Math.round(performance.now() - t)
    const m = masks[0]
    const [, n, H, W] = m.dims
    const sc = Array.from(out.iou_scores.data)
    let best = 0
    for (let i = 1; i < n; i++) if (sc[i] > sc[best]) best = i
    const px = new Uint8Array(W * H)
    let area = 0
    for (let i = 0; i < W * H; i++) { const v = m.data[best * H * W + i] ? 255 : 0; px[i] = v; if (v) area++ }
    await sharp(px, { raw: { width: W, height: H, channels: 1 } }).png().toFile(join(outDir, `${job.label}--${name}.png`))
    sample()
    const rec = { model: modelId, device, label: job.label, prompt: name, encodeMs, decodeMs, scores: sc.map((v) => +v.toFixed(3)), best, areaPct: +(100 * area / (W * H)).toFixed(2), peakMB: mb(peak) }
    log(rec)
    console.log(job.label, name, 'enc', encodeMs, 'dec', decodeMs, 'iou', sc[best].toFixed(3), 'area', rec.areaPct, '%')
  }
}
clearInterval(timer)
console.log('peak', mb(peak), 'MB')
