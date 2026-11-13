// Camera, ground plane and subject proportions from a geometry model's point map. Not product code.
// Usage: node camera-proportions.mjs <job.json>
// job: { picture, points, w, h, outline: [[x,y],...] in picture pixels (agent's rough outline),
//        truth?: { L, W, H } (metres from real views), out: prefix }
// Writes <out>-camera.json, <out>-box.png (recovered camera + truth box over the picture),
// <out>-side.png and <out>-top.png (subject point cloud seen from the side and from above).
import { readFileSync, writeFileSync } from 'node:fs'
import { sharp } from './lib.mjs'

const job = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const { w, h } = job
const P = new Float32Array(readFileSync(job.points).buffer.slice(0))
const meta = await sharp(job.picture).metadata()
const sx = w / meta.width, sy = h / meta.height
const poly = job.outline.map(([x, y]) => [x * sx, y * sy])

const inPoly = (x, y) => {
  let c = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c
  }
  return c
}
const ok = (i) => Number.isFinite(P[i * 3 + 2]) && P[i * 3 + 2] > 0

// 1. Focal length and depth shift: fit x/(z+s) * f = u, y/(z+s) * f = v (u, v in pixels from the centre).
const idx = []
for (let i = 0; i < w * h; i += 7) if (ok(i)) idx.push(i)
let zs = idx.map((i) => P[i * 3 + 2]).sort((a, b) => a - b)
const zmin = zs[0], zmed = zs[zs.length >> 1]
function fitF(s) {
  let num = 0, den = 0, res = 0
  for (const i of idx) {
    const u = (i % w) + 0.5 - w / 2, v = Math.floor(i / w) + 0.5 - h / 2
    const z = P[i * 3 + 2] + s
    const a = P[i * 3] / z, b = P[i * 3 + 1] / z
    num += u * a + v * b
    den += a * a + b * b
  }
  const f = num / den
  for (const i of idx) {
    const u = (i % w) + 0.5 - w / 2, v = Math.floor(i / w) + 0.5 - h / 2
    const z = P[i * 3 + 2] + s
    res += (P[i * 3] / z * f - u) ** 2 + (P[i * 3 + 1] / z * f - v) ** 2
  }
  return { f, rms: Math.sqrt(res / idx.length / 2) }
}
let best = { s: 0, ...fitF(0) }
for (let k = 0; k <= 200; k++) {
  const s = -0.95 * zmin + (k / 200) * 3 * zmed
  const r = fitF(s)
  if (r.rms < best.rms) best = { s, ...r }
}
const at0 = fitF(0)
// The exported map is affine-invariant: apply the recovered depth shift, then use its focal length.
for (let i = 0; i < w * h; i++) P[i * 3 + 2] += best.s
const f = best.f
zs = zs.map((z) => z + best.s)
const fovX = (2 * Math.atan(w / 2 / f) * 180) / Math.PI
const fovY = (2 * Math.atan(h / 2 / f) * 180) / Math.PI

// 2. Ground plane: RANSAC on points outside the outline in the lower 60 % of the picture.
const ground = []
for (let i = 0; i < w * h; i += 3) {
  const x = i % w, y = Math.floor(i / w)
  if (y > h * 0.4 && ok(i) && !inPoly(x, y)) ground.push(i)
}
const pt = (i) => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const norm = (a) => { const l = Math.hypot(...a); return a.map((v) => v / l) }
let seed = 12345
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
let plane = null, bestIn = -1
const tol = 0.004 * zmed
for (let it = 0; it < 400; it++) {
  const a = pt(ground[Math.floor(rnd() * ground.length)]), b = pt(ground[Math.floor(rnd() * ground.length)]), c = pt(ground[Math.floor(rnd() * ground.length)])
  let n = cross(sub(b, a), sub(c, a))
  if (Math.hypot(...n) < 1e-9) continue
  n = norm(n)
  if (n[1] > 0) n = n.map((v) => -v) // up points toward smaller image y (camera y is down)
  const d = -dot(n, a)
  let cnt = 0
  for (let k = 0; k < ground.length; k += 5) if (Math.abs(dot(n, pt(ground[k])) + d) < tol) cnt++
  if (cnt > bestIn) { bestIn = cnt; plane = { n, d } }
}
const tilt = (Math.acos(Math.abs(plane.n[1])) * 180) / Math.PI // angle between camera down axis and up
const elev = (Math.asin(Math.abs(dot(plane.n, [0, 0, 1]))) * 180) / Math.PI // camera looks down by this much

if (job.cameraOnly) {
  const r = { focalPx: +f.toFixed(1), fovXdeg: +fovX.toFixed(1), fovYdeg: +fovY.toFixed(1), shiftFit: { bestShift: +best.s.toFixed(4), rmsAtBest: +best.rms.toFixed(2), rmsAtZero: +at0.rms.toFixed(2) }, ground: { normalCam: plane.n.map((v) => +v.toFixed(3)), inlierShare: +(bestIn / Math.ceil(ground.length / 5)).toFixed(2), cameraLooksDownDeg: +elev.toFixed(1), rollDeg: +tilt.toFixed(1) } }
  writeFileSync(job.out + '-camera.json', JSON.stringify(r, null, 1))
  console.log(JSON.stringify(r))
  process.exit(0)
}
// 3. Subject points: inside the outline and above the ground by more than 1 % of the depth scale.
// Flying pixels at depth edges are dropped: a pixel whose depth differs from a neighbour within
// 2 pixels by more than 1.5 % is not kept.
const smooth = (i) => {
  const x = i % w, y = Math.floor(i / w), z = P[i * 3 + 2]
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
    const X = x + dx, Y = y + dy
    if (X < 0 || Y < 0 || X >= w || Y >= h) return false
    if (Math.abs(P[(Y * w + X) * 3 + 2] - z) > 0.015 * z) return false
  }
  return true
}
const subj = []
for (let i = 0; i < w * h; i++) {
  if (!ok(i) || !inPoly(i % w, Math.floor(i / w)) || !smooth(i)) continue
  const p = pt(i)
  const ht = dot(plane.n, p) + plane.d
  if (ht > 0.01 * zmed) subj.push(p)
}
// ground frame: e3 = up; e1 = long axis. Points lower than 10 % of the subject height are floor
// left inside the rough outline and are dropped.
const up = plane.n
const proj0 = subj.map((p) => { const ht = dot(up, p) + plane.d; return [p[0] - up[0] * ht, p[1] - up[1] * ht, p[2] - up[2] * ht, ht] })
const hTop = proj0.map((p) => p[3]).sort((a, b) => a - b)[Math.floor(0.995 * (proj0.length - 1))]
const proj = proj0.filter((p) => p[3] > 0.1 * hTop)
const mean = [0, 0, 0]
for (const p of proj) for (let c = 0; c < 3; c++) mean[c] += p[c] / proj.length
const t1 = norm(cross(up, [0, 0, 1])), t2 = cross(up, t1)
const pct = (arr, q) => { const s = [...arr].sort((a, b) => a - b); return s[Math.floor(q * (s.length - 1))] }
// long axis: principal direction of the upper half of the subject (the spine of a vehicle or weapon)
let cxx = 0, cxz = 0, czz = 0
const hiPts = proj.filter((p) => p[3] > 0.5 * hTop)
const hm = [0, 0, 0]
for (const p of hiPts) for (let c = 0; c < 3; c++) hm[c] += p[c] / hiPts.length
for (const p of hiPts) {
  const d = sub(p, hm), a = dot(d, t1), b = dot(d, t2)
  cxx += a * a; cxz += a * b; czz += b * b
}
const ang = 0.5 * Math.atan2(2 * cxz, cxx - czz)
const e1 = t1.map((v, k) => Math.cos(ang) * v + Math.sin(ang) * t2[k])
const e2 = cross(up, e1)
const A = proj.map((p) => dot(sub(p, mean), e1)), B = proj.map((p) => dot(sub(p, mean), e2)), Hh = proj.map((p) => p[3])
const ext = (arr) => [pct(arr, 0.005), pct(arr, 0.995)]
const [a0, a1] = ext(A), [b0, b1] = ext(B), [, h1] = ext(Hh)
const L = a1 - a0, Wd = b1 - b0, Ht = h1
const rec = {
  focalPx: +f.toFixed(1), fovXdeg: +fovX.toFixed(1), fovYdeg: +fovY.toFixed(1),
  shiftFit: { bestShift: +best.s.toFixed(4), rmsAtBest: +best.rms.toFixed(2), rmsAtZero: +at0.rms.toFixed(2), zmed: +zmed.toFixed(3) },
  ground: { normalCam: up.map((v) => +v.toFixed(3)), inlierShare: +(bestIn / Math.ceil(ground.length / 5)).toFixed(2), cameraLooksDownDeg: +elev.toFixed(1), rollDeg: +tilt.toFixed(1) },
  subjectPoints: subj.length,
  measured: { L: +L.toFixed(3), W: +Wd.toFixed(3), H: +Ht.toFixed(3), W_over_L: +(Wd / L).toFixed(3), H_over_L: +(Ht / L).toFixed(3) },
}
if (job.truth) {
  const T = job.truth
  rec.truth = { W_over_L: +(T.W / T.L).toFixed(3), H_over_L: +(T.H / T.L).toFixed(3) }
  rec.errorPct = { W_over_L: +((100 * (Wd / L - T.W / T.L)) / (T.W / T.L)).toFixed(1), H_over_L: +((100 * (Ht / L - T.H / T.L)) / (T.H / T.L)).toFixed(1) }
}
writeFileSync(job.out + '-camera.json', JSON.stringify(rec, null, 1))
console.log(JSON.stringify(rec))

// 4. Box from the real views (if given), scaled so its length equals the measured length, drawn with the recovered camera.
const base = await sharp(job.picture).resize(w, h, { fit: 'fill' }).removeAlpha().raw().toBuffer()
const img = new Uint8Array(base)
const put = (x, y, c) => { x = Math.round(x); y = Math.round(y); for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < w && Y < h) { const i = (Y * w + X) * 3; img[i] = c[0]; img[i + 1] = c[1]; img[i + 2] = c[2] } } }
const line = (p, q, c) => { const n = Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1])); for (let k = 0; k <= n; k++) put(p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n, c) }
const toPix = (p) => [(p[0] / p[2]) * f + w / 2, (p[1] / p[2]) * f + h / 2]
for (let k = 0; k < poly.length; k++) line(poly[k], poly[(k + 1) % poly.length], [255, 255, 0])
const drawBox = (bl, bw, bh, c) => {
  const ca = (a0 + a1) / 2, cb = (b0 + b1) / 2
  const corners = []
  for (const i of [-1, 1]) for (const j of [-1, 1]) for (const k of [0, 1]) {
    const p = mean.map((m, q) => m + e1[q] * (ca + (i * bl) / 2) + e2[q] * (cb + (j * bw) / 2) + up[q] * k * bh)
    corners.push(toPix(p))
  }
  const E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]]
  for (const [p, q] of E) line(corners[p], corners[q], c)
}
drawBox(L, Wd, Ht, [0, 220, 255]) // measured box (cyan)
if (job.truth) drawBox(L, (L * job.truth.W) / job.truth.L, (L * job.truth.H) / job.truth.L, [255, 40, 200]) // real-view box (magenta)
await sharp(Buffer.from(img), { raw: { width: w, height: h, channels: 3 } }).png().toFile(job.out + '-box.png')

// 5. Point cloud from the side (e1 across, up) and from above (e1 across, e2 down).
async function scatter(file, ax, ay, flipY) {
  const S = 400, pad = 20
  const xs = proj.map(ax), ys = proj.map(ay)
  const [x0, x1] = ext(xs), [y0, y1] = [Math.min(0, pct(ys, 0.005)), pct(ys, 0.995)]
  const sc = (S - 2 * pad) / Math.max(x1 - x0, y1 - y0)
  const W2 = Math.ceil((x1 - x0) * sc) + 2 * pad, H2 = Math.ceil((y1 - y0) * sc) + 2 * pad
  const buf = new Uint8Array(W2 * H2 * 3).fill(30)
  for (let k = 0; k < proj.length; k++) {
    const X = Math.round(pad + (xs[k] - x0) * sc), Yr = (ys[k] - y0) * sc
    const Y = Math.round(flipY ? H2 - pad - Yr : pad + Yr)
    if (X < 0 || Y < 0 || X >= W2 || Y >= H2) continue
    const i = (Y * W2 + X) * 3
    const t = Math.min(1, proj[k][3] / (h1 || 1))
    buf[i] = 120 + 135 * t; buf[i + 1] = 200; buf[i + 2] = 255 - 135 * t
  }
  await sharp(Buffer.from(buf), { raw: { width: W2, height: H2, channels: 3 } }).png().toFile(file)
}
await scatter(job.out + '-side.png', (p) => dot(sub(p, mean), e1), (p) => p[3], true)
await scatter(job.out + '-top.png', (p) => dot(sub(p, mean), e1), (p) => dot(sub(p, mean), e2), false)
