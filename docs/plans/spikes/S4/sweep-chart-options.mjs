// Sweep of xatlas chart options on one case: node sweep-chart-options.mjs <case>
import { buildCase } from './lib/meshes.mjs';
import { facetsOf } from '../../../../src/uvunwrap.js';
import { soupOf, metricsOf } from './lib/core.mjs';
import { initXatlas, runXatlas } from './lib/methods.mjs';
await initXatlas();
const name = process.argv[2] || 'hand_10k';
const c = buildCase(name);
const soup = soupOf(facetsOf(c.mesh, c.anchor, (g) => !g.tex?.material));
const variants = {
  default: {},
  maxCost0_5: { maxCost: 0.5 },
  maxCost1: { maxCost: 1 },
  maxCost4: { maxCost: 4 },
  maxCost8: { maxCost: 8 },
  iter3: { maxIterations: 3 },
  cost1_iter3: { maxCost: 1, maxIterations: 3 },
  normDev4: { normalDeviationWeight: 4 },
  round0: { roundnessWeight: 0 },
  maxArea20k: { maxChartArea: 20000 },
};
console.log(name, 'tris', soup.nt);
for (const [k, chart] of Object.entries(variants)) {
  const r = runXatlas(soup, { chart }), m = metricsOf(soup, r.res);
  console.log(k.padEnd(12), 'charts', String(m.charts).padStart(4), 'atlas', m.atlas.join('x').padEnd(9), 'fill', m.fill, 'angle mean/p95/max', m.stretch_angle.mean, m.stretch_angle.p95, m.stretch_angle.max, 'area mean/p95/max', m.stretch_area.mean, m.stretch_area.p95, m.stretch_area.max, 'ms', r.timing.total_ms.toFixed(0));
}
