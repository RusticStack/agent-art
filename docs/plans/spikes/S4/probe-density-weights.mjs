// Can per-part texel density weights (plan T1) be done on top of xatlas?
// xatlas has ONE global texelsPerUnit, so the trick is to scale a part's positions by its weight
// before handing them over, then judge per-part density = sqrt(uv area / ORIGINAL 3D area).
//   node probe-density-weights.mjs [case] [part:weight,...]
import { buildCase } from './lib/meshes.mjs';
import { facetsOf } from '../../../../src/uvunwrap.js';
import { soupOf } from './lib/core.mjs';
import { initXatlas, runXatlas } from './lib/methods.mjs';
await initXatlas();
const name = process.argv[2] || 'column';
const weights = Object.fromEntries((process.argv[3] || '2:2,1:0.5').split(',').map((s) => s.split(':').map(Number)));
const c = buildCase(name);
const topo = facetsOf(c.mesh, c.anchor, (g) => !g.tex?.material);
const soup = soupOf(topo);
const partOfTri = Int32Array.from({ length: soup.nt }, (_, s) => topo.facets[soup.triFacet[s]].pi ?? -1);
// scale positions per part (parts are welded separately, so a vertex belongs to exactly one part)
const partOfVert = new Int32Array(soup.nv).fill(-1);
for (let s = 0; s < soup.nt; s++) for (let k = 0; k < 3; k++) partOfVert[soup.T[s * 3 + k]] = partOfTri[s];
const scaled = { ...soup, P: Float64Array.from(soup.P) };
for (let v = 0; v < soup.nv; v++) { const w = weights[partOfVert[v]] ?? 1; for (let k = 0; k < 3; k++) scaled.P[v * 3 + k] *= w; }
const r = runXatlas(scaled);
const { uv } = r.res;
const sums = new Map();
for (let s = 0; s < soup.nt; s++) {
  const P = soup.P, T = soup.T, a = T[s * 3] * 3, b = T[s * 3 + 1] * 3, cc = T[s * 3 + 2] * 3;
  const e1 = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], e2 = [P[cc] - P[a], P[cc + 1] - P[a + 1], P[cc + 2] - P[a + 2]];
  const A3 = Math.hypot(e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]) / 2;
  const Au = Math.abs((uv[s * 6 + 2] - uv[s * 6]) * (uv[s * 6 + 5] - uv[s * 6 + 1]) - (uv[s * 6 + 4] - uv[s * 6]) * (uv[s * 6 + 3] - uv[s * 6 + 1])) / 2;
  const p = partOfTri[s], e = sums.get(p) || { A3: 0, Au: 0 };
  e.A3 += A3; e.Au += Au; sums.set(p, e);
}
console.log(name, 'atlas', r.res.W, 'x', r.res.H, 'weights', JSON.stringify(weights));
for (const [p, e] of [...sums].sort((x, y) => x[0] - y[0])) console.log(' part', p, 'weight', weights[p] ?? 1, 'achieved density', Math.sqrt(e.Au / e.A3).toFixed(3), 'texels/px');
