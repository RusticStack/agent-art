// Spike S4 unwrap methods. Each returns { res: {W,H,uv,chart}, timing: {...ms}, info } for a soup.
//   inhouse   : src/uvunwrap.js buildCharts (smart hinge unfold, 46 deg) + packIslands (shelf, pow2)
//   xatlas    : watlas computeCharts + packCharts
//   hybrid    : in-house charts, repacked by xatlas through addUvMesh (rotation aware packer)
// Units: model px. Density: 1 texel per model px (in-house texel:1), i.e. xatlas texelsPerUnit:1.
import { normUnwrap, buildCharts, packIslands, UNWRAP_LIMITS } from '../../../../../src/uvunwrap.js';
import * as watlas from 'watlas';

export async function initXatlas() {
  const t0 = performance.now();
  await watlas.Initialize();
  return performance.now() - t0;
}
export { watlas };

// In-house pad 2 leaves a 4 texel empty gap between islands (2 per cell side). xatlas padding 1 with bilinear on leaves the same 4 (measured by probe-padding.mjs), so each gets the same gutter.
const PAD = 2;
const XPAD = 1;
const now = () => performance.now();

// ---------- in-house ----------
/** Charts + shelf pack. capped = the tool's real limits (20000 facets, 2048 atlas); otherwise limits lifted for measurement. */
export function runInhouse(topo, soup, { capped = true, texel = 1, pad = PAD, angle = 46 } = {}) {
  const o = normUnwrap({ texel, pad, max_size: 2048, angle });
  if (!capped) { UNWRAP_LIMITS.facets = 1e9; UNWRAP_LIMITS.islands = 1e9; UNWRAP_LIMITS.texels = 1e9; o.max_size = 8192; }
  const t0 = now();
  const ch = buildCharts(topo, o);
  const t1 = now();
  const pk = packIslands(ch.charts, o);
  const t2 = now();
  const { W, H } = pk;
  const nt = soup.nt, uv = new Float64Array(nt * 6), chart = new Int32Array(nt);
  for (let s = 0; s < nt; s++) {
    const fi = soup.triFacet[s], c = ch.charts[ch.chartOf[fi]], X = ch.x2[fi], F = topo.facets[fi], tr = F.tris[soup.triLocal[s]];
    chart[s] = c.id;
    for (let k = 0; k < 3; k++) {
      uv[s * 6 + k * 2] = c.rect[0] + (X[tr[k] * 2] - c.o[0]) / texel;
      uv[s * 6 + k * 2 + 1] = c.rect[1] + (X[tr[k] * 2 + 1] - c.o[1]) / texel;
    }
  }
  return { res: { W, H, uv, chart }, timing: { charts_ms: t1 - t0, pack_ms: t2 - t1, total_ms: t2 - t0 }, info: { fill_reported_bbox: pk.fill, method: ch.method, capped }, charts: ch, o };
}

// ---------- xatlas ----------
function meshDecl(soup) {
  const P32 = Float32Array.from(soup.P);
  return { vertexPositionData: P32, vertexCount: soup.nv, vertexPositionStride: 12, indexData: Uint32Array.from(soup.T), indexCount: soup.T.length };
}
/** Read a generated atlas back into per-corner UVs (texels) in input triangle order. */
function readMesh(atlas, mesh, soup, { check = true } = {}) {
  // several atlases are stacked vertically into one virtual W x (H * n) atlas for the metrics
  const stack = atlas.atlasCount > 1 ? atlas.height : 0;
  const nt = soup.nt, idx = new Uint32Array(mesh.indexCount);
  mesh.getIndexArray(idx);
  const nvOut = mesh.vertexCount, vu = new Float64Array(nvOut * 2), xref = new Int32Array(nvOut), va = new Int32Array(nvOut);
  for (let i = 0; i < nvOut; i++) { const v = mesh.getVertex(i); vu[i * 2] = v.uv[0]; vu[i * 2 + 1] = v.uv[1]; xref[i] = v.xref; va[i] = v.atlasIndex; }
  const uv = new Float64Array(nt * 6), chart = new Int32Array(nt).fill(-1);
  if (idx.length !== nt * 3) throw new Error(`xatlas output has ${idx.length / 3} tris, input ${nt}`);
  let bad = 0;
  for (let s = 0; s < nt; s++) for (let k = 0; k < 3; k++) {
    const o = idx[s * 3 + k];
    uv[s * 6 + k * 2] = vu[o * 2]; uv[s * 6 + k * 2 + 1] = vu[o * 2 + 1] + (stack ? va[o] * stack : 0);
    if (check && xref[o] !== soup.T[s * 3 + k]) bad++;
  }
  const cf = [];
  for (let ci = 0; ci < mesh.chartCount; ci++) {
    const ch = mesh.getChart(ci), fa = new Uint32Array(ch.faceCount);
    ch.getFaceArray(fa);
    for (const f of fa) chart[f] = ci;
    cf.push(ch.type);
  }
  return { uv, chart, xrefMismatch: bad, chartTypes: cf, vertexCount: nvOut };
}
/** Plain xatlas: charts + packing. */
export function runXatlas(soup, { chart = {}, pack = {} } = {}) {
  const atlas = new watlas.Atlas();
  try {
    const t0 = now();
    atlas.addMesh(meshDecl(soup));
    const t1 = now();
    atlas.computeCharts(chart);
    const t2 = now();
    atlas.packCharts({ padding: XPAD, texelsPerUnit: 1, ...pack });
    const t3 = now();
    const W = atlas.width, H = atlas.height;
    const r = readMesh(atlas, atlas.getMesh(0), soup);
    const t4 = now();
    const types = {};
    for (const t of r.chartTypes) types[t] = (types[t] || 0) + 1;
    return { res: { W, H: atlas.atlasCount > 1 ? H * atlas.atlasCount : H, uv: r.uv, chart: r.chart }, timing: { add_ms: t1 - t0, charts_ms: t2 - t1, pack_ms: t3 - t2, readback_ms: t4 - t3, total_ms: t3 - t0 }, info: { atlasCount: atlas.atlasCount, texelsPerUnit: atlas.texelsPerUnit, xrefMismatch: r.xrefMismatch, chartTypes: types, vertexOut: r.vertexCount, W, H } };
  } finally { atlas.delete(); }
}

// ---------- hybrid: in-house charts, xatlas pack ----------
/** Charts from the in-house run (an already packed layout, so charts never touch) repacked by xatlas. */
export function runHybrid(soup, inh, { pack = {} } = {}) {
  const { W: W0, H: H0, uv: uv0, chart: chart0 } = inh.res;
  const nt = soup.nt;
  // UV mesh: vertices shared inside a chart where the UVs coincide (so xatlas finds the same islands)
  const id = new Map(), U = [], I = new Uint32Array(nt * 3);
  for (let s = 0; s < nt; s++) for (let k = 0; k < 3; k++) {
    const x = uv0[s * 6 + k * 2], y = uv0[s * 6 + k * 2 + 1];
    const key = `${chart0[s]}|${Math.round(x * 1000)}|${Math.round(y * 1000)}`;
    let v = id.get(key);
    if (v === undefined) { v = U.length / 2; id.set(key, v); U.push(x, y); }
    I[s * 3 + k] = v;
  }
  const atlas = new watlas.Atlas();
  try {
    const t0 = now();
    atlas.addUvMesh({ vertexUvData: Float32Array.from(U), vertexCount: U.length / 2, vertexStride: 8, indexData: I, indexCount: I.length });
    atlas.computeCharts({});
    atlas.packCharts({ padding: XPAD, texelsPerUnit: 1, ...pack });
    const t1 = now();
    const W = atlas.width, H = atlas.height;
    const pseudo = { nt, T: I, nv: U.length / 2 };
    const m = atlas.getMesh(0);
    const r = readMesh(atlas, m, pseudo);
    return { res: { W, H, uv: r.uv, chart: r.chart }, timing: { pack_ms: t1 - t0, total_ms: t1 - t0 }, info: { atlasCount: atlas.atlasCount, xrefMismatch: r.xrefMismatch, W, H, inhouseAtlas: [W0, H0], meshCount: atlas.meshCount, chartsOut: m.chartCount } };
  } finally { atlas.delete(); }
}
