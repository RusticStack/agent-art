// Trial script (not product code): builds one comparison sheet per picture.
// Tile 1 is the original with the prompts drawn; each further tile is one model's mask over the picture:
// outside dimmed, the mask outline in a bright colour, labelled with model and time.
//
// Usage: node sheet.mjs <jobs.json> <out file> <label> <mode cut|parts> <run dir>[=Title] ...
// A run dir holds <label>--<prompt>.png masks and runs.jsonl (from seg.mjs or matte.mjs).
import sharp from 'sharp'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const [, , jobsFile, outFile, label, mode, ...runs] = process.argv
const job = JSON.parse(readFileSync(jobsFile, 'utf8')).find((j) => j.label === label)
const TW = 960
const COLS = [[255, 60, 60], [60, 220, 60], [70, 140, 255], [255, 210, 0], [255, 0, 255], [0, 230, 230], [255, 140, 0], [180, 120, 255]]

const src = sharp(job.path).removeAlpha()
const { width: W, height: H } = await src.metadata()
const rgb = await src.raw().toBuffer()
const s = TW / W
const TH = Math.round(H * s)

const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;')
const caption = (text, sub) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${TW}" height="${TH}"><rect x="0" y="0" width="${TW}" height="${sub ? 46 : 26}" fill="#000" fill-opacity="0.75"/><text x="6" y="19" fill="#fff" font-size="18" font-family="Arial" font-weight="bold">${esc(text)}</text>${sub ? `<text x="6" y="40" fill="#ddd" font-size="15" font-family="Arial">${esc(sub)}</text>` : ''}</svg>`)

async function tileFromRgb(buf, text, sub, extraSvg = '') {
  const img = sharp(buf, { raw: { width: W, height: H, channels: 3 } }).resize(TW, TH)
  const layers = [{ input: caption(text, sub) }]
  if (extraSvg) layers.unshift({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${TW}" height="${TH}">${extraSvg}</svg>`) })
  return img.composite(layers).png().toBuffer()
}

function promptSvg(prompts) {
  let svg = ''
  let k = 0
  for (const [name, p] of Object.entries(prompts)) {
    if (mode === 'cut' && name !== 'cut' && !name.startsWith('cut')) continue
    if (mode === 'parts' && name.startsWith('cut')) continue
    const c = COLS[k++ % COLS.length]
    const col = `rgb(${c.join(',')})`
    if (p.box) svg += `<rect x="${p.box[0] * s}" y="${p.box[1] * s}" width="${(p.box[2] - p.box[0]) * s}" height="${(p.box[3] - p.box[1]) * s}" fill="none" stroke="${col}" stroke-width="2"/>`
    for (const q of p.points || []) svg += `<circle cx="${q[0] * s}" cy="${q[1] * s}" r="6" fill="${q[2] === 0 ? '#f00' : '#0f0'}" stroke="#000" stroke-width="2"/>`
    if (mode === 'parts') { const at = p.box ? [p.box[0] * s, p.box[1] * s - 3] : [p.points[0][0] * s + 8, p.points[0][1] * s]; svg += `<text x="${at[0]}" y="${Math.max(60, at[1])}" fill="${col}" font-size="15" font-family="Arial" stroke="#000" stroke-width="0.7">${esc(name)}</text>` }
    if (mode === 'cut') break
  }
  return svg
}

async function readMask(dir, name) {
  const f = join(dir, `${label}--${name}.png`)
  if (!existsSync(f)) return null
  return sharp(f).resize(W, H, { kernel: 'nearest' }).greyscale().raw().toBuffer()
}

function readRuns(dir) {
  const f = join(dir, 'runs.jsonl')
  if (!existsSync(f)) return []
  return readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
}

const tiles = [await tileFromRgb(rgb, `${label}: original`, mode === 'cut' ? 'box and clicks used for the prompted models (green = inside, red = outside)' : 'part prompts', promptSvg(job.prompts))]
for (const r of runs) {
  const [dir, title] = r.split('=')
  const recs = readRuns(dir).filter((x) => x.label === label)
  const out = Buffer.alloc(W * H * 3)
  if (mode === 'cut') {
    const names = Object.keys(job.prompts).filter((n) => n.startsWith('cut'))
    const name = names.filter((n) => existsSync(join(dir, `${label}--${n}.png`))).pop() || 'cut'
    const m = await readMask(dir, name)
    if (!m) continue
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x
      const inside = m[i] > 127
      const edge = inside && (x === 0 || y === 0 || x === W - 1 || y === H - 1 || m[i - 1] <= 127 || m[i + 1] <= 127 || m[i - W] <= 127 || m[i + W] <= 127)
      for (let c = 0; c < 3; c++) out[i * 3 + c] = inside ? rgb[i * 3 + c] : Math.round(rgb[i * 3 + c] * 0.2 + (c === 2 ? 40 : 0))
      if (edge) for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const j = (y + dy) * W + x + dx; if (j >= 0 && j < W * H) { out[j * 3] = 0; out[j * 3 + 1] = 255; out[j * 3 + 2] = 0 } }
    }
    const rec = recs.find((x) => x.prompt === name) || recs[0] || {}
    const t = rec.encodeMs != null ? `encode ${(rec.encodeMs / 1000).toFixed(1)} s + prompt ${(rec.decodeMs / 1000).toFixed(1)} s` : rec.ms != null ? `${(rec.ms / 1000).toFixed(1)} s` : ''
    tiles.push(await tileFromRgb(out, `${title || dir}${name !== 'cut' ? ' (' + name + ')' : ''}`, `${t}; peak ${rec.peakMB ?? '?'} MB`))
  } else {
    for (let i = 0; i < W * H; i++) for (let c = 0; c < 3; c++) out[i * 3 + c] = Math.round(rgb[i * 3 + c] * 0.35)
    const names = Object.keys(job.prompts).filter((n) => !n.startsWith('cut'))
    let k = 0, total = 0
    for (const n of names) {
      const col = COLS[k++ % COLS.length]
      const m = await readMask(dir, n)
      if (!m) continue
      for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
        const i = y * W + x
        if (m[i] <= 127) continue
        const edge = m[i - 1] <= 127 || m[i + 1] <= 127 || m[i - W] <= 127 || m[i + W] <= 127
        for (let c = 0; c < 3; c++) out[i * 3 + c] = edge ? col[c] : Math.round(out[i * 3 + c] * 0.4 + rgb[i * 3 + c] * 0.35 + col[c] * 0.35)
      }
      const rec = recs.find((x) => x.prompt === n)
      if (rec) total += rec.decodeMs
    }
    const enc = recs[0]?.encodeMs
    tiles.push(await tileFromRgb(out, `${title || dir}: ${names.length} parts`, `encode ${((enc ?? 0) / 1000).toFixed(1)} s, all part prompts ${(total / 1000).toFixed(1)} s; colours follow the prompt tile`, promptSvg(job.prompts)))
  }
}
const cols = 2
const rows = Math.ceil(tiles.length / cols)
await sharp({ create: { width: TW * cols + 8 * (cols - 1), height: TH * rows + 8 * (rows - 1), channels: 3, background: '#202020' } })
  .composite(tiles.map((t, i) => ({ input: t, left: (i % cols) * (TW + 8), top: Math.floor(i / cols) * (TH + 8) })))
  .jpeg({ quality: 88 }).toFile(outFile)
console.log('sheet', outFile, tiles.length, 'tiles')
