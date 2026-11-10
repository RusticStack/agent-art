// Chart generation is the slow part of xatlas on organic meshes (hand_100k: ~25 s). Which options buy time?
//   node probe-speed-levers.mjs [case]
import { buildCase } from './lib/meshes.mjs';
import { facetsOf, UNWRAP_LIMITS } from '../../../../src/uvunwrap.js';
import { soupOf, metricsOf } from './lib/core.mjs';
import { initXatlas, runXatlas } from './lib/methods.mjs';
await initXatlas();
UNWRAP_LIMITS.facets = 1e9;
const name = process.argv[2] || 'hand_100k';
const c = buildCase(name);
const soup = soupOf(facetsOf(c.mesh, c.anchor, (g) => !g.tex?.material));
const variants = {
  default: {},
  maxCost1: { maxCost: 1 },
  maxChartArea50k: { maxChartArea: 50000 },
  maxChartArea20k: { maxChartArea: 20000 },
  maxChartArea20k_cost1: { maxChartArea: 20000, maxCost: 1 },
  maxBoundary400: { maxBoundaryLength: 400 },
};
console.log(name, 'tris', soup.nt);
for (const [k, chart] of Object.entries(variants)) {
  const r = runXatlas(soup, { chart }), m = metricsOf(soup, r.res);
  console.log(k.padEnd(22), 'charts', String(m.charts).padStart(4), 'charts_ms', r.timing.charts_ms.toFixed(0).padStart(6), 'pack_ms', r.timing.pack_ms.toFixed(0).padStart(4), 'atlas', m.atlas.join('x'), 'fill', m.fill, 'angle mean/p95', m.stretch_angle.mean, m.stretch_angle.p95, 'area p95/max(>=4px2)', m.stretch_visible.area_p95, m.stretch_visible.area_max);
}
