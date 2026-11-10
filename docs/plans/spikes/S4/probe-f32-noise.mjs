// Is the stretch of the xatlas-packed in-house charts (hybrid) just float32 noise on sliver triangles?
// Re-measure the in-house result after rounding its UVs to float32, with and without slivers.
//   node probe-f32-noise.mjs [case]
import { buildCase } from './lib/meshes.mjs';
import { facetsOf } from '../../../../src/uvunwrap.js';
import { soupOf, metricsOf } from './lib/core.mjs';
import { initXatlas, runInhouse, runHybrid } from './lib/methods.mjs';
await initXatlas();
const c = buildCase(process.argv[2] || 'fighter');
const topo = facetsOf(c.mesh, c.anchor, (g) => !g.tex?.material);
const soup = soupOf(topo);
const inh = runInhouse(topo, soup, { capped: false });
const f32 = { ...inh.res, uv: Float64Array.from(inh.res.uv, Math.fround) };
const show = (l, r) => { const m = metricsOf(soup, r); console.log(l.padEnd(28), 'angle mean/p95/p99/max', m.stretch_angle.mean, m.stretch_angle.p95, m.stretch_angle.p99, m.stretch_angle.max, '| area p99/max', m.stretch_area.p99, m.stretch_area.max); };
show('in-house f64', inh.res);
show('in-house rounded to f32', f32);
const hy = runHybrid(soup, inh);
show('hybrid (xatlas pack)', hy.res);
// slivers: smallest altitude of the 3D triangle (px)
let n = 0; const alt = new Float64Array(soup.nt);
for (let s = 0; s < soup.nt; s++) {
  const P = soup.P, T = soup.T, a = T[s * 3] * 3, b = T[s * 3 + 1] * 3, cc = T[s * 3 + 2] * 3;
  const e = [[P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], [P[cc] - P[b], P[cc + 1] - P[b + 1], P[cc + 2] - P[b + 2]], [P[a] - P[cc], P[a + 1] - P[cc + 1], P[a + 2] - P[cc + 2]]];
  const L = e.map((v) => Math.hypot(...v)), x = e[0], y = e[1];
  const A = Math.hypot(x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]);
  alt[s] = A / Math.max(...L); if (alt[s] < 0.05) n++;
}
console.log('triangles with min altitude < 0.05 px:', n, 'of', soup.nt);
