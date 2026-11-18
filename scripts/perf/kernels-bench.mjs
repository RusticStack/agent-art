// Times the kernel library per mode (TypeScript, WASM, native) on seeded inputs of a realistic
// size: the crossing count of a joined body-and-piece sized soup, and the subset and whole-mesh
// skinning of a body-sized rig. Prints the median of 7 per mode, in ms.
// Use: node scripts/perf/kernels-bench.mjs
import { makeMesh } from '../../src/core3d/kernel/mesh/types.ts';
import { selfCrossings } from '../../src/core3d/kernel/mesh/validity.ts';
import { loadKernels, useKernels } from '../../src/core3d/backends/kernels.ts';
import { skinCorrectedAt, skinLinear } from '../../src/core3d/rig/corrective.ts';

const rnd = (seed) => {
  let s = seed >>> 0 || 1;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0), s / 4294967296);
};
const r = rnd(7);

// a closed grid sphere of about 30k triangles, folded through itself in one patch
const nu = 160, nv = 96;
const P = [];
for (let j = 0; j <= nv; j++)
  for (let i = 0; i < nu; i++) {
    const th = (Math.PI * j) / nv, ph = (2 * Math.PI * i) / nu;
    const rad = i > 20 && i < 40 && j > 30 && j < 50 ? -0.4 : 1 + (r() - 0.5) * 0.01;
    P.push(rad * Math.sin(th) * Math.cos(ph), rad * Math.sin(th) * Math.sin(ph), rad * Math.cos(th));
  }
const T = [];
for (let j = 0; j < nv; j++)
  for (let i = 0; i < nu; i++) {
    const a = j * nu + i, b = j * nu + ((i + 1) % nu), c = a + nu, d = b + nu;
    T.push(a, c, b, b, c, d);
  }
const mesh = makeMesh({ positions: P, triangles: T });

// a body-sized rig: 20k vertices, 60 bones, 6 correctives, a 3k-vertex hand subset
const NV = 20000, B = 60, K = 6;
const rest = Float64Array.from({ length: NV * 3 }, () => r() - 0.5);
const joints = Int16Array.from({ length: NV * 4 }, (_, i) => (i % 4 === 3 && r() < 0.5 ? -1 : Math.floor(r() * B)));
const shares = Float64Array.from({ length: NV * 4 }, () => r() / 4);
const skin = Array.from({ length: B }, () => {
  const q = [r() - 0.5, r() - 0.5, r() - 0.5, r() - 0.5];
  const l = Math.hypot(...q);
  return { q: q.map((x) => x / l), t: [r(), r(), r()] };
});
const list = Array.from({ length: K }, () => ({ offsets: Float64Array.from({ length: NV * 3 }, () => (r() < 0.8 ? 0 : r() * 0.01)) }));
const weights = list.map((_, k) => (k % 2 ? 0 : r()));
const verts = Array.from({ length: 3000 }, (_, i) => (i * 7) % NV);
const w = { joints, shares }, posed = { world: skin, skin };

const median = (fn, n = 7) => {
  fn();
  const t = [];
  for (let i = 0; i < n; i++) {
    const t0 = performance.now();
    fn();
    t.push(performance.now() - t0);
  }
  return t.sort((a, b) => a - b)[n >> 1];
};

const rows = [];
for (const mode of ['js', 'wasm', 'native']) {
  const k = mode === 'js' ? null : loadKernels(mode);
  if (typeof k === 'string') { rows.push(`${mode}: not loaded (${k})`); continue; }
  useKernels(k);
  const cross = median(() => selfCrossings(mesh, 100000));
  const sub = median(() => skinCorrectedAt(rest, list, weights, w, posed, verts), 21);
  const all = median(() => skinLinear(rest, w, posed));
  const count = selfCrossings(mesh, 1).count;
  rows.push(`${mode.padEnd(6)} crossings ${cross.toFixed(2)} ms (${T.length / 3} triangles, ${count} hits) | subset skin ${sub.toFixed(3)} ms (${verts.length} of ${NV}, ${K} correctives) | whole skin ${all.toFixed(2)} ms`);
}
useKernels(undefined);
console.log(rows.join('\n'));
