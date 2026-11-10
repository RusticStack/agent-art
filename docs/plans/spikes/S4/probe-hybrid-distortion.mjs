// Why does the xatlas pack of in-house charts stretch some triangles (hybrid, fighter p95 ~2)?
// Groups the stretched triangles by their chart's size in texels.   node probe-hybrid-distortion.mjs [case]
import { buildCase } from './lib/meshes.mjs';
import { facetsOf } from '../../../../src/uvunwrap.js';
import { soupOf } from './lib/core.mjs';
import { initXatlas, runInhouse, runHybrid } from './lib/methods.mjs';
await initXatlas();
const c = buildCase(process.argv[2] || 'fighter');
const topo = facetsOf(c.mesh, c.anchor, (g) => !g.tex?.material);
const soup = soupOf(topo);
const inh = runInhouse(topo, soup, { capped: false });
const hy = runHybrid(soup, inh);
// per in-house chart: bbox before; per hybrid chart: bbox after; compare the size of the SAME triangle set
const ext = (uv, tris) => { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const s of tris) for (let k = 0; k < 3; k++) { const x = uv[s * 6 + k * 2], y = uv[s * 6 + k * 2 + 1]; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } return [x1 - x0, y1 - y0]; };
const byChart = new Map();
inh.res.chart.forEach((ci, s) => { if (!byChart.has(ci)) byChart.set(ci, []); byChart.get(ci).push(s); });
const rows = [];
for (const [ci, tris] of byChart) {
  const a = ext(inh.res.uv, tris), b = ext(hy.res.uv, tris);
  const diag = (e) => Math.hypot(e[0], e[1]);
  rows.push({ ci, n: tris.length, in: a.map((v) => +v.toFixed(2)), out: b.map((v) => +v.toFixed(2)), ratio: diag(b) / diag(a) });
}
const bad = rows.filter((r) => Math.abs(r.ratio - 1) > 0.05).sort((p, q) => q.ratio - p.ratio);
console.log('charts', rows.length, 'with diagonal changed > 5 %:', bad.length);
const bucket = (d) => (d < 4 ? '<4 texels' : d < 8 ? '4-8' : d < 16 ? '8-16' : d < 64 ? '16-64' : '>=64');
const hist = {};
for (const r of rows) { const k = bucket(Math.hypot(...r.in)); hist[k] ??= { n: 0, bad: 0 }; hist[k].n++; if (Math.abs(r.ratio - 1) > 0.05) hist[k].bad++; }
console.log('by in-house chart diagonal:', JSON.stringify(hist));
console.log('worst 8:', JSON.stringify(bad.slice(0, 8)));
const big = bad.filter((r) => Math.hypot(...r.in) >= 64);
console.log('charts >= 64 texels diagonal that changed > 5 %:', big.length, JSON.stringify(big.slice(0, 6)));
// uniform scale vs anisotropic: a pure scale keeps out.x/in.x == out.y/in.y (after allowing a 90 degree turn)
const aniso = (r) => { const sx = r.out[0] / r.in[0], sy = r.out[1] / r.in[1], tx = r.out[1] / r.in[0], ty = r.out[0] / r.in[1]; return Math.min(Math.abs(sx - sy) / Math.max(sx, sy), Math.abs(tx - ty) / Math.max(tx, ty)); };
console.log('of those, bounding boxes (pure rotations by non-90 angles also change a bbox, so this is only a hint) with anisotropy > 3 %:', big.filter((r) => aniso(r) > 0.03).length);
