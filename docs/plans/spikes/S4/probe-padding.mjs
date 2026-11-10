// What gutter does each packer actually leave between charts, and what does that cost in fill?
//   node probe-padding.mjs [case]
import { buildCase } from './lib/meshes.mjs';
import { facetsOf } from '../../../../src/uvunwrap.js';
import { soupOf, metricsOf } from './lib/core.mjs';
import { initXatlas, runInhouse, runXatlas, runHybrid } from './lib/methods.mjs';
await initXatlas();
const c = buildCase(process.argv[2] || 'hand_10k');
const topo = facetsOf(c.mesh, c.anchor, (g) => !g.tex?.material);
const soup = soupOf(topo);
const line = (l, r) => { const m = metricsOf(soup, r.res); console.log(l.padEnd(34), 'atlas', m.atlas.join('x').padEnd(9), 'fill', String(m.fill).padEnd(6), 'min empty gap between charts (texels)', m.min_chart_gap_texels); };
for (const pad of [1, 2, 3, 4]) line(`in-house charts, in-house pad ${pad}`, runInhouse(topo, soup, { pad, capped: true }));
for (const padding of [0, 1, 2, 3, 4]) line(`xatlas padding ${padding}`, runXatlas(soup, { pack: { padding } }));
for (const padding of [0, 1, 2, 4]) line(`xatlas padding ${padding}, bilinear off`, runXatlas(soup, { pack: { padding, bilinear: false } }));
const inh = runInhouse(topo, soup, { pad: 2, capped: true });
for (const padding of [1, 2, 4]) line(`hybrid padding ${padding}`, runHybrid(soup, inh, { pack: { padding } }));
