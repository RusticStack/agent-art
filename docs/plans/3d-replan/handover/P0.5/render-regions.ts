// Scratch script (not product code): one picture per proof case, every named region in its
// own colour, with a short legend. A plain software render, for checking regions by eye.
// Run from the worktree root: node docs/plans/3d-replan/handover/P0.5/render-regions.ts <outDir>
import { mkdirSync } from 'node:fs'
import sharp from 'sharp'
import { loadCad } from '../../../../../src/core3d/backends/cad.ts'
import { loadMesh } from '../../../../../src/core3d/backends/mesh.ts'
import { NamedSolid } from '../../../../../src/core3d/kernel/named-solid.ts'
import type { RegionView } from '../../../../../src/core3d/kernel/named-solid.ts'
import { buildCaseA, caseC } from '../../../../../test/3d/kernel/cases.ts'

type V = [number, number, number]
const out = process.argv[2] ?? 'evidence/P0.5'
mkdirSync(out, { recursive: true })
const W = 1400
const H = 900

const colour = (i: number): V => {
  const h = (i * 0.61803398875) % 1
  const s = 0.65
  const l = 0.55
  const f = (n: number) => {
    const k = (n + h * 12) % 12
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))
  }
  return [f(0) * 255, f(8) * 255, f(4) * 255]
}

const norm = (v: V): V => {
  const l = Math.hypot(...v) || 1
  return [v[0] / l, v[1] / l, v[2] / l]
}
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

async function render(view: RegionView, eye: V, up: V, file: string, title: string, legendPick: (n: string) => boolean) {
  const f = norm(eye.map((v) => -v) as V)
  const r = norm(cross(f, up))
  const u = cross(r, f)
  const P = view.positions
  const nV = P.length / 3
  const sx = new Float64Array(nV)
  const sy = new Float64Array(nV)
  const sz = new Float64Array(nV)
  for (let i = 0; i < nV; i++) {
    const p: V = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]
    sx[i] = dot(p, r)
    sy[i] = dot(p, u)
    sz[i] = dot(p, f)
  }
  const [x0, x1] = [Math.min(...sx), Math.max(...sx)]
  const [y0, y1] = [Math.min(...sy), Math.max(...sy)]
  const plotW = W - 470
  const k = Math.min((plotW - 60) / (x1 - x0), (H - 120) / (y1 - y0))
  const ox = 30 + (plotW - 60 - (x1 - x0) * k) / 2
  const oy = 80 + (H - 120 - (y1 - y0) * k) / 2
  const px = (i: number) => ox + (sx[i] - x0) * k
  const py = (i: number) => oy + (y1 - sy[i]) * k
  const img = Buffer.alloc(W * H * 3, 236)
  const zb = new Float64Array(W * H).fill(Infinity)
  const light = norm([0.4, 0.8, 0.5].map((v, i) => v) as V)
  const L = norm([dot(light, r) * 0 + -f[0] + u[0] * 0.6 + r[0] * 0.3, -f[1] + u[1] * 0.6 + r[1] * 0.3, -f[2] + u[2] * 0.6 + r[2] * 0.3])
  const T = view.triangles
  for (let t = 0; t < T.length / 3; t++) {
    const [a, b, c] = [T[t * 3], T[t * 3 + 1], T[t * 3 + 2]]
    const pa: V = [P[a * 3], P[a * 3 + 1], P[a * 3 + 2]]
    const pb: V = [P[b * 3], P[b * 3 + 1], P[b * 3 + 2]]
    const pc: V = [P[c * 3], P[c * 3 + 1], P[c * 3 + 2]]
    const n = norm(cross([pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]], [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]]))
    if (dot(n, f) > 0) continue // back face
    const shade = 0.35 + 0.65 * Math.max(0, dot(n, L))
    const reg = view.regionOfTriangle[t]
    const col = reg < 0 ? ([255, 0, 255] as V) : colour(reg)
    const X = [px(a), px(b), px(c)]
    const Y = [py(a), py(b), py(c)]
    const Z = [sz[a], sz[b], sz[c]]
    const minX = Math.max(0, Math.floor(Math.min(...X)))
    const maxX = Math.min(W - 1, Math.ceil(Math.max(...X)))
    const minY = Math.max(0, Math.floor(Math.min(...Y)))
    const maxY = Math.min(H - 1, Math.ceil(Math.max(...Y)))
    const den = (Y[1] - Y[2]) * (X[0] - X[2]) + (X[2] - X[1]) * (Y[0] - Y[2])
    if (Math.abs(den) < 1e-12) continue
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const w0 = ((Y[1] - Y[2]) * (x + 0.5 - X[2]) + (X[2] - X[1]) * (y + 0.5 - Y[2])) / den
        const w1 = ((Y[2] - Y[0]) * (x + 0.5 - X[2]) + (X[0] - X[2]) * (y + 0.5 - Y[2])) / den
        const w2 = 1 - w0 - w1
        if (w0 < 0 || w1 < 0 || w2 < 0) continue
        const z = w0 * Z[0] + w1 * Z[1] + w2 * Z[2]
        const o = y * W + x
        if (z >= zb[o]) continue
        zb[o] = z
        img[o * 3] = col[0] * shade
        img[o * 3 + 1] = col[1] * shade
        img[o * 3 + 2] = col[2] * shade
      }
    }
  }
  const legend = view.names.map((n, i) => ({ n, i })).filter(({ n }) => legendPick(n)).slice(0, 18)
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  const rows = legend
    .map(({ n, i }, row) => {
      const c = colour(i).map(Math.round)
      return `<rect x="${W - 450}" y="${90 + row * 34}" width="24" height="24" fill="rgb(${c.join(',')})" stroke="#333"/><text x="${W - 418}" y="${108 + row * 34}" font-family="Consolas, monospace" font-size="13" fill="#111">${esc(n)}</text>`
    })
    .join('')
  const unnamed = [...view.regionOfTriangle].filter((x) => x < 0).length
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><text x="24" y="44" font-family="Segoe UI, sans-serif" font-size="26" fill="#111">${esc(title)}</text><text x="${W - 450}" y="70" font-family="Segoe UI, sans-serif" font-size="18" fill="#333">${view.names.length} regions, ${T.length / 3} triangles, ${unnamed} unnamed</text>${rows}</svg>`
  await sharp(img, { raw: { width: W, height: H, channels: 3 } })
    .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
    .png()
    .toFile(`${out}/${file}`)
  console.log('wrote', `${out}/${file}`)
}

const cad = await loadCad()
const lib = await loadMesh()

// Case A: 40 cuts, chamfer on the +Z outline, meshed into the mesh library
{
  const { part } = buildCaseA(cad)
  part.chamfer({ id: 'rim', edges: { between: ['body:cap.end', 'body:side.*'] }, distance: 0.0008 })
  const view = NamedSolid.fromExact(lib, part, 0.0001).regions()
  const pick = new Set(['body:cap.end', 'body:side.4', 'body:side.5', 'body:side.7', 'slot3:wall.0', 'slot3:wall.1', 'hole5:wall.0', 'hole5:floor', 'vent2:floor', 'vent2:wall.0', 'rim:chamfer[body:cap.end|body:side.5]', 'rim:chamfer[body:cap.end|body:side.7]'])
  await render(view, [0.35, 0.45, 1], [0, 1, 0], 'case-a-regions.png', 'Case A: exact part, 40 cuts, chamfer by query, meshed (view from +Z)', (n) => pick.has(n))
}
// Case B: refused chamfer, then the retry with the largest working value on the pocket rim (seen from -Z)
{
  const { part } = buildCaseA(cad)
  const rim = { between: ['panel:wall.*', 'body:cap.start'] as [string, string] }
  const reply = part.chamfer({ id: 'rimChamfer', edges: rim, distance: 0.002 })
  const value = reply.ok ? 0.002 : reply.largestWorking!
  part.chamfer({ id: 'rimChamfer', edges: rim, distance: value })
  const view = NamedSolid.fromExact(lib, part, 0.0001).regions()
  await render(view, [0.3, 0.4, -1], [0, 1, 0], 'case-b-regions.png', `Case B: pocket rim chamfer refused at 2 mm, retried at ${(value * 1000).toFixed(2)} mm (view from -Z)`, (n) => n.startsWith('panel') || n.startsWith('rimChamfer') || n === 'body:cap.start')
}
// Case C: faceted skin with a hard box cut
{
  const { skin } = caseC(lib)
  await render(skin.regions(), [-1, -0.6, 0.8], [0, 0, 1], 'case-c-regions.png', 'Case C: distance-field skin, 600 facets, hard box cut', () => true)
}
console.log('rss after all three cases, MB', (process.memoryUsage().rss / 1e6).toFixed(0))
