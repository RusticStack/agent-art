// Shared helpers for the P0.7b trial scripts. Not product code.
// The runtime and picture library live in a work folder outside the repository,
// named by the environment variable P07B_HOME (default below).
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'

export const HOME = process.env.P07B_HOME || 'C:/dev-overflow/claude-tmp/P0.7b'
const req = createRequire(HOME + '/package.json')
export const ort = req('onnxruntime-node')
export const sharp = req('sharp')

/** Reads "label|path" lines from a list file outside the repository. */
export function readList(file) {
  return readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.trim() && !l.startsWith('#'))
    .map((l) => {
      const [label, path] = l.split('|')
      return { label: label.trim(), path: path.trim() }
    })
}

/** Execution providers from argv flag: "cpu" or "dml". */
export function providers(name) {
  return name === 'dml' ? ['dml', 'cpu'] : ['cpu']
}

export async function session(file, ep = 'cpu') {
  const t = performance.now()
  const s = await ort.InferenceSession.create(file, {
    executionProviders: providers(ep),
    graphOptimizationLevel: 'all',
    intraOpNumThreads: 0,
  })
  return { s, loadMs: performance.now() - t }
}

/** Loads a picture resized to w x h (fill), returns Float32 CHW in [0,1] and the original size. */
export async function loadCHW(path, w, h, mean = [0, 0, 0], std = [1, 1, 1]) {
  const img = sharp(path).removeAlpha()
  const meta = await img.metadata()
  const { data } = await img.clone().resize(w, h, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true })
  const out = new Float32Array(3 * w * h)
  for (let i = 0; i < w * h; i++)
    for (let c = 0; c < 3; c++) out[c * w * h + i] = (data[i * 3 + c] / 255 - mean[c]) / std[c]
  return { chw: out, W: meta.width, H: meta.height }
}

export const peakRssMB = () => Math.round(process.resourceUsage().maxRSS / 1024)

/** Turbo-like colour map for 0..1. */
export function cmap(t) {
  t = Math.max(0, Math.min(1, t))
  const r = Math.round(255 * Math.min(1, Math.max(0, 1.5 - Math.abs(4 * t - 3))))
  const g = Math.round(255 * Math.min(1, Math.max(0, 1.5 - Math.abs(4 * t - 2))))
  const b = Math.round(255 * Math.min(1, Math.max(0, 1.5 - Math.abs(4 * t - 1))))
  return [r, g, b]
}

export async function writeRGB(file, rgb, w, h) {
  await sharp(Buffer.from(rgb.buffer, rgb.byteOffset, rgb.byteLength), { raw: { width: w, height: h, channels: 3 } })
    .png()
    .toFile(file)
}
