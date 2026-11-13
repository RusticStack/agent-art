// Single-picture 3D scaffold with the TripoSR ONNX export. Not product code.
// Usage: node run-triposr.mjs <job.json> <ep: cpu|dml> [grid=128]
// job: { picture, outline: [[x,y],...] in picture pixels, out: prefix }
// The subject is cut out with the agent's rough outline, put on grey, scaled to 85 % of a square,
// encoded to a triplane, the density field is sampled on a grid, and the field is rendered from
// four sides (front, side, back, top) as first-hit depth shading. No mesh is extracted.
import { readFileSync, writeFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'
import { HOME, ort, sharp, session, peakRssMB } from './lib.mjs'

const job = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const ep = process.argv[3] || 'cpu'
const N = Number(process.argv[4] || 128)
const M = HOME + '/models/triposr'

// cut-out on grey
const img = sharp(job.picture).removeAlpha()
const { width: W, height: H } = await img.metadata()
const xs = job.outline.map((p) => p[0]), ys = job.outline.map((p) => p[1])
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><polygon points="${job.outline.map((p) => p.join(',')).join(' ')}" fill="white"/></svg>`
const mask = await sharp(Buffer.from(svg)).flatten({ background: '#000000' }).extractChannel(0).raw().toBuffer()
const rgb = await img.raw().toBuffer()
console.log('mask px', mask.length, mask.reduce((a, v) => a + (v > 127), 0), 'rgb', rgb.length, W, H)
for (let i = 0; i < W * H; i++) if (mask[i] < 128) for (let c = 0; c < 3; c++) rgb[i * 3 + c] = 127
const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
const side = Math.ceil(Math.max(x1 - x0, y1 - y0) / 0.85)
const cut = await sharp(rgb, { raw: { width: W, height: H, channels: 3 } })
  .extract({ left: x0, top: y0, width: x1 - x0, height: y1 - y0 })
  .raw()
  .toBuffer()
const padded = await sharp(cut, { raw: { width: x1 - x0, height: y1 - y0, channels: 3 } })
  .extend({ top: Math.floor((side - (y1 - y0)) / 2), bottom: Math.ceil((side - (y1 - y0)) / 2), left: Math.floor((side - (x1 - x0)) / 2), right: Math.ceil((side - (x1 - x0)) / 2), background: { r: 127, g: 127, b: 127 } })
  .raw()
  .toBuffer()
const crop = await sharp(padded, { raw: { width: side, height: side, channels: 3 } }).resize(512, 512).raw().toBuffer()
await sharp(crop, { raw: { width: 512, height: 512, channels: 3 } }).png().toFile(job.out + '-input.png')
const chw = new Float32Array(3 * 512 * 512)
for (let i = 0; i < 512 * 512; i++) for (let c = 0; c < 3; c++) chw[c * 512 * 512 + i] = crop[i * 3 + c] / 255

const rec = { ep, grid: N }
const a = await session(M + '/triplane.onnx', ep)
const b = await session(M + '/nerf.onnx', ep)
rec.loadMs = Math.round(a.loadMs + b.loadMs)
let t = performance.now()
const tp = (await a.s.run({ image: new ort.Tensor('float32', chw, [1, 3, 512, 512]) })).triplane
rec.encodeMs = Math.round(performance.now() - t)
rec.triplaneDims = tp.dims

// density grid, index (i,j,k) = (x,y,z) in [-R, R]
const R = 0.87
const dens = new Float32Array(N * N * N)
const CH = 262144
t = performance.now()
const total = N * N * N
for (let s0 = 0; s0 < total; s0 += CH) {
  const n = Math.min(CH, total - s0)
  const xyz = new Float32Array(n * 3)
  for (let q = 0; q < n; q++) {
    const id = s0 + q, i = Math.floor(id / (N * N)), j = Math.floor(id / N) % N, k = id % N
    xyz[q * 3] = -R + (2 * R * i) / (N - 1)
    xyz[q * 3 + 1] = -R + (2 * R * j) / (N - 1)
    xyz[q * 3 + 2] = -R + (2 * R * k) / (N - 1)
  }
  const out = await b.s.run({ triplane: tp, xyz: new ort.Tensor('float32', xyz, [n, 3]) })
  dens.set(out.density.data, s0)
}
rec.fieldMs = Math.round(performance.now() - t)
let occ = 0
{
  const s = Array.from(dens).filter((_, i) => i % 97 === 0).sort((a, b) => a - b)
  rec.densityPct = [0, 0.5, 0.9, 0.99, 1].map((q) => +s[Math.floor(q * (s.length - 1))].toFixed(3))
}
const TH = Number(process.argv[5] ?? job.threshold ?? 25) // TripoSR's mesh threshold is 25
for (let i = 0; i < total; i++) if (dens[i] > TH) occ++
rec.occupiedShare = +(occ / total).toFixed(4)

// extents of the occupied field per axis (scaffold proportions)
const ext = [[N, -1], [N, -1], [N, -1]]
for (let id = 0; id < total; id++) if (dens[id] > TH) {
  const c = [Math.floor(id / (N * N)), Math.floor(id / N) % N, id % N]
  for (let d = 0; d < 3; d++) { ext[d][0] = Math.min(ext[d][0], c[d]); ext[d][1] = Math.max(ext[d][1], c[d]) }
}
rec.extentVoxels = ext.map(([lo, hi]) => hi - lo + 1)

// first-hit renders along each axis direction
const at = (i, j, k) => dens[(i * N + j) * N + k]
async function view(name, axis, dir) {
  const buf = new Uint8Array(N * N * 3).fill(25)
  for (let u = 0; u < N; u++) for (let v = 0; v < N; v++) {
    for (let s = 0; s < N; s++) {
      const d = dir > 0 ? s : N - 1 - s
      const c = axis === 0 ? [d, u, v] : axis === 1 ? [u, d, v] : [u, v, d]
      if (at(...c) > TH) {
        const g = Math.round(235 - (180 * s) / N)
        const p = ((N - 1 - v) * N + u) * 3
        buf[p] = g; buf[p + 1] = g; buf[p + 2] = Math.min(255, g + 15)
        break
      }
    }
  }
  await sharp(Buffer.from(buf), { raw: { width: N, height: N, channels: 3 } }).resize(256, 256, { kernel: 'nearest' }).png().toFile(`${job.out}-${name}.png`)
}
await view('ax0pos', 0, 1)
await view('ax0neg', 0, -1)
await view('ax1pos', 1, 1)
await view('ax1neg', 1, -1)
await view('ax2pos', 2, 1)
await view('ax2neg', 2, -1)
rec.peakMB = peakRssMB()
writeFileSync(job.out + '-triposr.json', JSON.stringify(rec, null, 1))
console.log(JSON.stringify(rec))
