// Two-stage route: xatlas makes charts (stage 1), its UVs go back in as a UV mesh and are packed again (stage 2),
// which is how xatlas charts and supplied (rigid) charts could share one atlas. Does a second pack cost quality?
//   node probe-two-stage.mjs [case]
import { buildCase } from './lib/meshes.mjs';
import { facetsOf } from '../../../../src/uvunwrap.js';
import { soupOf, metricsOf } from './lib/core.mjs';
import { initXatlas, runXatlas, runHybrid } from './lib/methods.mjs';
await initXatlas();
const c = buildCase(process.argv[2] || 'hand_10k');
const soup = soupOf(facetsOf(c.mesh, c.anchor, (g) => !g.tex?.material));
const s1 = runXatlas(soup);
const s2 = runHybrid(soup, s1);
for (const [l, r] of [['stage 1 (xatlas charts + pack)', s1], ['stage 2 (repacked as UV mesh)', s2]]) {
  const m = metricsOf(soup, r.res);
  console.log(l.padEnd(32), 'charts', m.charts, 'atlas', m.atlas.join('x'), 'fill', m.fill, 'angle mean/p95', m.stretch_angle.mean, m.stretch_angle.p95, 'area mean/p95', m.stretch_area.mean, m.stretch_area.p95, 'density', m.density);
}
