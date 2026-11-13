// Checks whether the TripoSR field graph depends on its triplane input. Not product code.
import { HOME, ort } from './lib.mjs'
const s = await ort.InferenceSession.create(HOME + '/models/triposr/nerf.onnx')
const n = 4096
const xyz = new Float32Array(n * 3).map((_, i) => ((i * 7919) % 1000) / 1000 * 1.2 - 0.6)
for (const fill of [0, 1, 'rand']) {
  const tp = new Float32Array(3 * 40 * 64 * 64).map((_, i) => (fill === 'rand' ? Math.sin(i * 12.9898) * 3 : fill))
  const o = await s.run({ triplane: new ort.Tensor('float32', tp, [1, 3, 40, 64, 64]), xyz: new ort.Tensor('float32', xyz, [n, 3]) })
  const d = o.density.data
  let mx = -Infinity, sum = 0
  for (const v of d) { mx = Math.max(mx, v); sum += v }
  console.log('triplane', fill, 'density dims', o.density.dims, 'max', mx.toFixed(4), 'mean', (sum / d.length).toFixed(5))
}
