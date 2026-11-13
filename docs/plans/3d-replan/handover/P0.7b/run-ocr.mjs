// Text spotting with PP-OCRv5 mobile (detector + recogniser, ONNX) and a mirror check. Not product code.
// Usage: node run-ocr.mjs <picture> <out prefix> [ep]
// Every detected line is read as stored and mirrored; the side with the higher mean confidence wins.
// Writes <out>-ocr.png (boxes: green = reads as stored, red = reads better mirrored) and <out>-ocr.json.
import { readFileSync, writeFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { HOME, ort, sharp, session, peakRssMB } from './lib.mjs'

const [, , picture, out, ep = 'cpu'] = process.argv
const det = await session(HOME + '/models/ppocr-det/inference.onnx', ep)
const recS = await session(HOME + '/models/ppocr-rec/inference.onnx', ep)
const yml = readFileSync(HOME + '/models/ppocr-rec/inference.yml', 'utf8').split(/\r?\n/)
const k0 = yml.findIndex((l) => l.trim() === 'character_dict:')
const dict = []
for (let k = k0 + 1; k < yml.length; k++) {
  const m = yml[k].match(/^\s*- (.*)$/)
  if (!m) break
  let s = m[1]
  if (/^'.*'$/.test(s)) s = s.slice(1, -1).replace(/''/g, "'")
  else if (/^".*"$/.test(s)) s = JSON.parse(s)
  dict.push(s)
}
dict.push(' ')

const meta = await sharp(picture).metadata()
const W = meta.width, H = meta.height
const sc = Math.min(1, 960 / Math.max(W, H))
const w = Math.max(32, Math.round((W * sc) / 32) * 32), h = Math.max(32, Math.round((H * sc) / 32) * 32)
const px = await sharp(picture).removeAlpha().resize(w, h, { fit: 'fill' }).raw().toBuffer()
const mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225]
const chw = new Float32Array(3 * w * h)
for (let i = 0; i < w * h; i++) for (let c = 0; c < 3; c++) chw[c * w * h + i] = (px[i * 3 + (2 - c)] / 255 - mean[c]) / std[c] // BGR
let t = performance.now()
const prob = (await det.s.run({ x: new ort.Tensor('float32', chw, [1, 3, h, w]) })).fetch_name_0.data
const detMs = performance.now() - t

// connected components on prob > 0.3, axis-aligned boxes grown by the unclip ratio
const lab = new Int32Array(w * h).fill(-1)
const boxes = []
for (let i = 0; i < w * h; i++) {
  if (prob[i] <= 0.3 || lab[i] >= 0) continue
  const st = [i]; lab[i] = boxes.length
  let x0 = w, x1 = 0, y0 = h, y1 = 0, n = 0, sum = 0
  while (st.length) {
    const q = st.pop(), x = q % w, y = Math.floor(q / w)
    n++; sum += prob[q]
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const X = x + dx, Y = y + dy
      if (X < 0 || Y < 0 || X >= w || Y >= h) continue
      const r = Y * w + X
      if (prob[r] > 0.3 && lab[r] < 0) { lab[r] = boxes.length; st.push(r) }
    }
  }
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1
  if (n < 12 || sum / n < 0.6) { boxes.push(null); continue }
  const d = (bw * bh * 1.5) / (2 * (bw + bh))
  boxes.push({ x0: Math.max(0, (x0 - d) / sc), y0: Math.max(0, (y0 - d) / sc), x1: Math.min(W, (x1 + 1 + d) / sc), y1: Math.min(H, (y1 + 1 + d) / sc), score: sum / n })
}
const found = boxes.filter(Boolean)

async function read(left, top, width, height, flip) {
  let im = sharp(picture).removeAlpha().extract({ left, top, width, height })
  if (flip) im = im.flop()
  const rw = Math.min(960, Math.max(16, Math.ceil((48 * width) / height / 8) * 8))
  const b = await im.resize(rw, 48, { fit: 'fill' }).raw().toBuffer()
  const x = new Float32Array(3 * 48 * rw)
  for (let i = 0; i < 48 * rw; i++) for (let c = 0; c < 3; c++) x[c * 48 * rw + i] = (b[i * 3 + (2 - c)] / 255 - 0.5) / 0.5
  const o = await recS.s.run({ [recS.s.inputNames[0]]: new ort.Tensor('float32', x, [1, 3, 48, rw]) })
  const y = o[recS.s.outputNames[0]]
  const [, T, C] = y.dims
  let text = '', prev = 0, conf = 0, cnt = 0
  for (let s = 0; s < T; s++) {
    let bi = 0, bv = -1
    for (let c = 0; c < C; c++) if (y.data[s * C + c] > bv) { bv = y.data[s * C + c]; bi = c }
    if (bi !== 0 && bi !== prev) { text += dict[bi - 1] ?? '?'; conf += bv; cnt++ }
    prev = bi
  }
  return { text, conf: cnt ? conf / cnt : 0 }
}
t = performance.now()
const lines = []
for (const b of found) {
  const left = Math.floor(b.x0), top = Math.floor(b.y0), width = Math.max(4, Math.ceil(b.x1 - b.x0)), height = Math.max(4, Math.ceil(b.y1 - b.y0))
  if (left + width > W || top + height > H) continue
  const a = await read(left, top, width, height, false)
  const m = await read(left, top, width, height, true)
  lines.push({ box: [left, top, width, height], asStored: a, mirrored: m, mirroredWins: m.conf > a.conf + 0.05 && m.text.length >= 2 })
}
const recMs = performance.now() - t
const vote = lines.filter((l) => l.asStored.text.length >= 2 || l.mirrored.text.length >= 2)
const rec = {
  ep, detMs: Math.round(detMs), recMs: Math.round(recMs), loadMs: Math.round(det.loadMs + recS.loadMs), peakMB: peakRssMB(),
  lines: lines.length, mirroredVotes: vote.filter((l) => l.mirroredWins).length, storedVotes: vote.filter((l) => !l.mirroredWins).length,
  verdict: vote.filter((l) => l.mirroredWins).length > vote.length / 2 ? 'picture is stored mirrored' : 'picture reads as stored',
  items: lines.map((l) => ({ box: l.box, stored: l.asStored.text, sc: +l.asStored.conf.toFixed(2), mirrored: l.mirrored.text, mc: +l.mirrored.conf.toFixed(2) })),
}
writeFileSync(out + '-ocr.json', JSON.stringify(rec, null, 1))
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${lines.map((l) => {
  const [x, y, bw, bh] = l.box
  const c = l.mirroredWins ? '#ff3030' : '#30ff60'
  const txt = (l.mirroredWins ? l.mirrored.text : l.asStored.text).replace(/&/g, '&amp;').replace(/</g, '&lt;')
  return `<rect x="${x}" y="${y}" width="${bw}" height="${bh}" fill="none" stroke="${c}" stroke-width="2"/><text x="${x}" y="${Math.max(12, y - 3)}" font-size="14" font-family="Arial" fill="${c}" stroke="#000" stroke-width="0.6">${txt}</text>`
}).join('')}</svg>`
await sharp(picture).removeAlpha().composite([{ input: Buffer.from(svg), left: 0, top: 0 }]).png().toFile(out + '-ocr.png')
console.log(JSON.stringify({ ...rec, items: rec.items.slice(0, 25) }))
