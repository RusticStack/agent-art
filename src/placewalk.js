// Seeing a place, part 2: what the place IS. The footprint (backdrops left out), the walkable surfaces (with solid
// volumes and ceilings taken into account), a solid index for rays, and the cameras that stand on those surfaces:
// eye shots, walk frames, scale figures. src/placeview.js (options, reply, renderers) calls this. Units: internal px.
import { cross, dot, norm } from './model3d.js';
import { makeCamera, renderCamera } from './raster3d.js';

const D2R = Math.PI / 180;
export const EYE_M = 1.7, FIGURE_M = 1.8, MIN_AREA_M2 = 2.5;
export const FOV = { eye: 65, walk: 70, aerial: 40 };
const CEILING_M = 20;   // a surface this far above a floor or nearer is its ceiling (the floor is an interior)

// ---------- the footprint of the place ----------
const pct = (arr, p) => arr[Math.min(arr.length - 1, Math.max(0, Math.round(p * (arr.length - 1))))];

/**
 * Backdrops: flat, huge parts (a cloud sea, a far ground, a sky slab) separated vertically from the rest of the scene.
 * A part is a set of triangles that share vertices. The largest flat part is a backdrop when its footprint is more than
 * 25 times that of everything else and it lies clear above or below it (a ground the scene stands on is not one).
 * Marks their vertices in `back`; returns [{min, max}] (px).
 */
function findBackdrops(groups, bases, n, ppm, back, comp = null) {
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  // weld: vertices at the same place belong to one part (a flat-shaded box has 24 vertices, one per face corner)
  const q = Math.max(1e-6, 0.01 * ppm), size = 1 << Math.ceil(Math.log2(Math.max(16, n * 2))), table = new Int32Array(size).fill(-1);
  const qx = new Int32Array(n), qy = new Int32Array(n), qz = new Int32Array(n);
  groups.forEach((g, gi) => {
    const base = bases[gi], P = g.pos;
    for (let i = 0, nv = P.length / 3; i < nv; i++) {
      const v = base + i, x = (qx[v] = Math.round(P[i * 3] / q)), y = (qy[v] = Math.round(P[i * 3 + 1] / q)), z = (qz[v] = Math.round(P[i * 3 + 2] / q));
      let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & (size - 1);
      for (;;) {
        const j = table[h];
        if (j < 0) { table[h] = v; break; }
        if (qx[j] === x && qy[j] === y && qz[j] === z) { const a = find(v), b = find(j); if (a !== b) parent[b] = a; break; }
        h = (h + 1) & (size - 1);
      }
    }
  });
  groups.forEach((g, gi) => {
    const base = bases[gi], idx = g.idx;
    for (let f = 0; f < idx.length; f += 3) {
      const A = base + idx[f], B = base + idx[f + 1], C = base + idx[f + 2];
      let ra = find(A); const rb = find(B); if (ra !== rb) parent[rb] = ra;
      const rc = find(C); ra = find(A); if (ra !== rc) parent[rc] = ra;
    }
  });
  const rootIdx = new Int32Array(n).fill(-1), mn = [], mx = [];
  for (let i = 0; i < n; i++) {
    const r = find(i);
    let c = rootIdx[r];
    if (c < 0) { c = rootIdx[r] = mn.length; mn.push([Infinity, Infinity, Infinity]); mx.push([-Infinity, -Infinity, -Infinity]); }
  }
  if (comp) { comp.of = (i) => rootIdx[find(i)]; comp.mn = mn; comp.mx = mx; }
  groups.forEach((g, gi) => {
    const base = bases[gi], P = g.pos;
    for (let i = 0, nv = P.length / 3; i < nv; i++) {
      const c = rootIdx[find(base + i)], lo = mn[c], hi = mx[c];
      for (let k = 0; k < 3; k++) { const v = P[i * 3 + k]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
    }
  });
  // candidates: flat parts, biggest footprint first. The scene a candidate is judged against is every part with less than a
  // 25th of its footprint, so two huge planes (a cloud sea below, a slab above) do not hide each other.
  const nC = mn.length, foot = new Float64Array(nC), order = Array.from({ length: nC }, (_, c) => c);
  for (let c = 0; c < nC; c++) foot[c] = (mx[c][0] - mn[c][0]) * (mx[c][2] - mn[c][2]);
  order.sort((p, q) => foot[p] - foot[q]);
  const pre = new Float64Array((nC + 1) * 6);   // bounds of the k smallest parts
  for (let d = 0; d < 3; d++) { pre[d] = Infinity; pre[3 + d] = -Infinity; }
  for (let k = 0; k < nC; k++) { const c = order[k]; for (let d = 0; d < 3; d++) { pre[(k + 1) * 6 + d] = Math.min(pre[k * 6 + d], mn[c][d]); pre[(k + 1) * 6 + 3 + d] = Math.max(pre[k * 6 + 3 + d], mx[c][d]); } }
  const flagged = new Uint8Array(nC), out = [];
  for (let it = 0, top = nC - 1; it < 4 && top >= 0; it++, top--) {
    const best = order[top], ba = foot[best];
    const ex = mx[best][0] - mn[best][0], ez = mx[best][2] - mn[best][2], ey = mx[best][1] - mn[best][1];
    if (!(ey <= 0.02 * Math.max(ex, ez))) break;
    let lo = 0, hi = nC;   // k = how many parts have less than a 25th of the footprint
    while (lo < hi) { const mid = (lo + hi) >> 1; if (foot[order[mid]] < ba / 25) lo = mid + 1; else hi = mid; }
    if (lo === 0) break;
    const Rmin = [pre[lo * 6], pre[lo * 6 + 1], pre[lo * 6 + 2]], Rmax = [pre[lo * 6 + 3], pre[lo * 6 + 4], pre[lo * 6 + 5]];
    const ra = Math.max(1e-9, (Rmax[0] - Rmin[0]) * (Rmax[2] - Rmin[2]));
    const gap = Math.max(Rmin[1] - mx[best][1], mn[best][1] - Rmax[1]);   // clear space between the slab and the rest, above or below
    if (ba > 25 * ra && gap > Math.max(1.5 * ppm, 0.1 * Math.sqrt(ra))) {
      flagged[best] = 1;
      out.push({ min: mn[best].slice(), max: mx[best].slice() });
    } else break;
  }
  if (out.length) for (let i = 0; i < n; i++) if (flagged[rootIdx[find(i)]]) back[i] = 1;
  return out;
}

/**
 * Strays: small parts far from the rest (one crate 500 m from a deck). Whatever the vertex count, a part whose size is
 * under a fifth of the biggest part's and whose box lies more than 3 footprint-widths (of the bigger parts together)
 * from them is left out of the framing, the mass and the floors. Marks their vertices in `back`; returns [{min, max}] (px).
 */
function findStrays(n, ppm, back, comp, quads = []) {
  const { of, mn, mx } = comp, nC = mn.length, cnt = new Int32Array(nC);
  for (let i = 0; i < n; i++) if (!back[i]) cnt[of(i)]++;
  const ext = (c) => [mx[c][0] - mn[c][0], mx[c][1] - mn[c][1], mx[c][2] - mn[c][2]];
  const diag = new Float64Array(nC);
  let maxD = 0;
  for (let c = 0; c < nC; c++) if (cnt[c]) { const e = ext(c); diag[c] = Math.hypot(e[0], e[1], e[2]); if (diag[c] > maxD) maxD = diag[c]; }
  if (!(maxD > 0)) return [];
  const core = { min: [Infinity, Infinity], max: [-Infinity, -Infinity] };
  for (let c = 0; c < nC; c++) if (cnt[c] && diag[c] >= 0.2 * maxD) for (const [d, k] of [[0, 0], [1, 2]]) { core.min[d] = Math.min(core.min[d], mn[c][k]); core.max[d] = Math.max(core.max[d], mx[c][k]); }
  const width = Math.max(core.max[0] - core.min[0], core.max[1] - core.min[1], 4 * ppm);
  // Connected parts: parts whose boxes touch or overlap (within half a metre) are one structure, chained through bridges,
  // stairs and walkways built from separate parts; a walk area (a quad) joins the parts it lies on. A structure that holds a
  // big part, or is big itself, is part of the place: only a small structure far from the core is a stray.
  const tol = 0.5 * ppm, live = [];
  for (let c = 0; c < nC; c++) if (cnt[c]) live.push(c);
  const boxes = live.map((c) => ({ mn: mn[c], mx: mx[c] })).concat(quads);
  const par = boxes.map((_, i) => i), fnd = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  const byX = boxes.map((_, i) => i).sort((a, b) => boxes[a].mn[0] - boxes[b].mn[0]);
  let active = [];
  for (const i of byX) {
    const B = boxes[i];
    active = active.filter((j) => boxes[j].mx[0] + tol >= B.mn[0]);
    for (const j of active) {
      const A = boxes[j];
      if (A.mn[1] - tol <= B.mx[1] && B.mn[1] - tol <= A.mx[1] && A.mn[2] - tol <= B.mx[2] && B.mn[2] - tol <= A.mx[2]) { const a = fnd(i), b = fnd(j); if (a !== b) par[b] = a; }
    }
    active.push(i);
  }
  const groups = new Map();
  live.forEach((c, k) => { const r = fnd(k); let g = groups.get(r); if (!g) groups.set(r, g = { cs: [], mn: [Infinity, Infinity, Infinity], mx: [-Infinity, -Infinity, -Infinity], big: false }); g.cs.push(c); for (let d = 0; d < 3; d++) { g.mn[d] = Math.min(g.mn[d], mn[c][d]); g.mx[d] = Math.max(g.mx[d], mx[c][d]); } if (diag[c] >= 0.2 * maxD) g.big = true; });
  const out = [], flagged = new Uint8Array(nC);
  for (const g of groups.values()) {
    if (g.big || Math.hypot(g.mx[0] - g.mn[0], g.mx[1] - g.mn[1], g.mx[2] - g.mn[2]) >= 0.2 * maxD) continue;
    const gx = Math.max(0, core.min[0] - g.mx[0], g.mn[0] - core.max[0]), gz = Math.max(0, core.min[1] - g.mx[2], g.mn[2] - core.max[1]);
    if (Math.hypot(gx, gz) > 3 * width) for (const c of g.cs) { flagged[c] = 1; out.push({ min: mn[c].slice(), max: mx[c].slice() }); }
  }
  if (out.length) for (let i = 0; i < n; i++) if (flagged[of(i)]) back[i] = 1;
  return out;
}

/**
 * The core of the scene: a footprint box trimmed of backdrops and outliers (a vista platform far away or a cloud sea
 * does not shrink the plaza in every shot), the mass centre (area-weighted triangle centres, ground planes left out),
 * the tallest point and the base level of the core. Units px.
 */
export function analyse(groups, ppm = 32, markers = null) {
  let n = 0;
  const bases = [];
  for (const g of groups) { bases.push(n); n += g.pos.length / 3; }
  if (!n) throw new Error('model has no triangles to preview');
  const back = new Uint8Array(n);
  const comp = {};
  const backdrops = findBackdrops(groups, bases, n, ppm, back, comp);
  let strays = [];
  if (comp.of) {
    let live = 0;
    for (let i = 0; i < n; i++) if (!back[i]) live++;
    // the walk areas (tagged floors) join the parts they lie on: anything on a walk area is part of the place
    const quads = (markers || []).filter((k) => k.kind === 'walk' && (k.data?.kind ?? 'walk') !== 'seat' && k.data?.w > 0 && k.data?.d > 0 && (k.pos || k.at)).map((k) => {
      const q = quadOf(k), mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (const p of q) for (let d = 0; d < 3; d++) { mn[d] = Math.min(mn[d], p[d]); mx[d] = Math.max(mx[d], p[d]); }
      return { mn, mx };
    });
    if (live) strays = findStrays(n, ppm, back, comp, quads);
  }
  let m = 0;
  for (let i = 0; i < n; i++) if (!back[i]) m++;
  if (!m) { back.fill(0); backdrops.length = 0; strays.length = 0; m = n; }
  const X = new Float32Array(m), Y = new Float32Array(m), Z = new Float32Array(m);
  let k = 0;
  groups.forEach((g, gi) => { const base = bases[gi]; for (let i = 0; i < g.pos.length; i += 3) if (!back[base + i / 3]) { X[k] = g.pos[i]; Y[k] = g.pos[i + 1]; Z[k] = g.pos[i + 2]; k++; } });
  const sorted = (A) => Float32Array.from(A).sort();
  const sx = sorted(X), sy = sorted(Y), sz = sorted(Z), p = m > 400 ? 0.015 : 0;
  const full = { min: [sx[0], sy[0], sz[0]], max: [sx[m - 1], sy[m - 1], sz[m - 1]] };
  const lo = [pct(sx, p), pct(sy, p), pct(sz, p)], hi = [pct(sx, 1 - p), pct(sy, 1 - p), pct(sz, 1 - p)];
  const mx = Math.max(1e-3, (hi[0] - lo[0]) * 0.05), mz = Math.max(1e-3, (hi[2] - lo[2]) * 0.05);
  const box = { min: [Math.max(full.min[0], lo[0] - mx), Math.max(full.min[2], lo[2] - mz)], max: [Math.min(full.max[0], hi[0] + mx), Math.min(full.max[2], hi[2] + mz)] };
  const inBox = (x, z) => x >= box.min[0] && x <= box.max[0] && z >= box.min[1] && z <= box.max[1];
  let y1 = -Infinity, tall = null;
  const inY = [];
  for (let i = 0; i < m; i++) if (inBox(X[i], Z[i])) { inY.push(Y[i]); if (Y[i] > y1) { y1 = Y[i]; tall = [X[i], Y[i], Z[i]]; } }
  // the base level is the low end of the vertices inside the core box: a cloud sea whose corners lie outside it is below the place
  const y0 = inY.length ? pct(Float32Array.from(inY).sort(), p) : Math.max(full.min[1], lo[1]);
  const span = [box.max[0] - box.min[0], y1 - y0, box.max[1] - box.min[1]];
  const diag = Math.hypot(span[0], span[1], span[2]) || 1, area = Math.max(1e-6, span[0] * span[2]);
  let wsum = 0, mass = [0, 0, 0];
  groups.forEach((g, gi) => {
    const base = bases[gi], P = g.pos;
    for (let f = 0; f < g.idx.length; f += 3) {
      const ia = g.idx[f], ib = g.idx[f + 1], ic = g.idx[f + 2];
      if (back[base + ia]) continue;
      const a = ia * 3, b = ib * 3, c = ic * 3;
      const cx = (P[a] + P[b] + P[c]) / 3, cz = (P[a + 2] + P[b + 2] + P[c + 2]) / 3;
      if (!inBox(cx, cz)) continue;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      const w = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
      if (w > area * 0.02) continue;   // a ground plane or a wall-sized slab is not the mass of the place
      wsum += w; mass[0] += w * cx; mass[1] += (w * (P[a + 1] + P[b + 1] + P[c + 1])) / 3; mass[2] += w * cz;
    }
  });
  mass = wsum > 0 ? mass.map((v) => v / wsum) : [(box.min[0] + box.max[0]) / 2, (y0 + y1) / 2, (box.min[1] + box.max[1]) / 2];
  return { box, full, y0, y1, span, diag, mass, tall, centre: [(box.min[0] + box.max[0]) / 2, (y0 + y1) / 2, (box.min[1] + box.max[1]) / 2], back, bases, backdrops, strays, ppm };
}

// ---------- a lighter copy of the scene for probes and rays ----------
/**
 * The scene without its backdrops and, above `budget` triangles, decimated: every large triangle (walls, floors,
 * roofs) is kept and an even share of the small ones. Vertices are compacted, so a probe render projects only these.
 * Returns the same groups when nothing needs to change.
 */
export function proxyGroups(groups, an, budget = 90000) {
  let total = 0;
  for (const g of groups) total += g.idx.length / 3;
  if (total <= budget && !an.backdrops.length && !(an.strays && an.strays.length)) return groups;
  const area = (P, a, b, c) => { const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2], vx = P[c * 3] - P[a * 3], vy = P[c * 3 + 1] - P[a * 3 + 1], vz = P[c * 3 + 2] - P[a * 3 + 2]; return Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2; };
  // the area above which a triangle is always kept: the quantile that leaves half the budget to the large ones
  let T = 0;
  if (total > budget) {
    const sample = [], stepS = Math.max(1, Math.floor(total / 6000));
    let s = 0;
    groups.forEach((g, gi) => { for (let f = 0; f < g.idx.length; f += 3, s++) if (s % stepS === 0 && !an.back[an.bases[gi] + g.idx[f]]) sample.push(area(g.pos, g.idx[f], g.idx[f + 1], g.idx[f + 2])); });
    sample.sort((p, q) => p - q);
    T = sample.length ? sample[Math.min(sample.length - 1, Math.floor(sample.length * (1 - (budget * 0.5) / total)))] : 0;
  }
  let small = 0;
  if (total > budget) groups.forEach((g, gi) => { for (let f = 0; f < g.idx.length; f += 3) if (!an.back[an.bases[gi] + g.idx[f]] && area(g.pos, g.idx[f], g.idx[f + 1], g.idx[f + 2]) <= T) small++; });
  const stride = Math.max(1, Math.ceil(small / (budget * 0.5)));
  const out = [];
  let count = 0;
  groups.forEach((g, gi) => {
    const base = an.bases[gi], nv = g.pos.length / 3, map = new Int32Array(nv).fill(-1);
    const idx = [], keepV = [];
    for (let f = 0; f < g.idx.length; f += 3) {
      const a = g.idx[f], b = g.idx[f + 1], c = g.idx[f + 2];
      if (an.back[base + a]) continue;
      if (total > budget && area(g.pos, a, b, c) <= T && (count++ % stride)) continue;
      for (const v of [a, b, c]) { if (map[v] < 0) { map[v] = keepV.length; keepV.push(v); } idx.push(map[v]); }
    }
    if (!idx.length) return;
    const take = (arr, s) => { if (!arr || !arr.length) return arr; const o = new Array(keepV.length * s); keepV.forEach((v, i) => { for (let c = 0; c < s; c++) o[i * s + c] = arr[v * s + c]; }); return o; };
    const ng = { ...g, pos: take(g.pos, 3), nrm: take(g.nrm, 3), uv: take(g.uv, 2), idx };
    delete ng.faces;
    if (g.uv1 && g.uv1.length) ng.uv1 = take(g.uv1, 2);
    if (g.uv0 && g.uv0.length) ng.uv0 = take(g.uv0, 2);
    if (g.alpha && g.alpha.length) ng.alpha = take(g.alpha, 1);
    if (g.ao && g.ao.length) ng.ao = take(g.ao, 1);
    out.push(ng);
  });
  return out;
}

// ---------- solids: rays against the scene ----------
/** A grid over the footprint holding the (proxy) triangles; trace(o, d, maxDist) -> distance to the first surface or Infinity. */
export function buildSolids(groups, an, ppm) {
  const pad = Math.max(ppm, 0.05 * Math.max(an.span[0], an.span[2]));
  const x0 = an.box.min[0] - pad, z0 = an.box.min[1] - pad, x1 = an.box.max[0] + pad, z1 = an.box.max[1] + pad;
  const N = 64, cx = (x1 - x0) / N, cz = (z1 - z0) / N;
  let nt = 0;
  for (const g of groups) nt += g.idx.length / 3;
  const T = new Float32Array(nt * 9), lists = new Array(N * N);
  let t = 0;
  for (const g of groups) {
    const P = g.pos;
    for (let f = 0; f < g.idx.length; f += 3) {
      const a = g.idx[f] * 3, b = g.idx[f + 1] * 3, c = g.idx[f + 2] * 3;
      const lox = Math.min(P[a], P[b], P[c]), hix = Math.max(P[a], P[b], P[c]), loz = Math.min(P[a + 2], P[b + 2], P[c + 2]), hiz = Math.max(P[a + 2], P[b + 2], P[c + 2]);
      if (hix < x0 || lox > x1 || hiz < z0 || loz > z1) continue;
      const i0 = Math.max(0, Math.floor((lox - x0) / cx)), i1 = Math.min(N - 1, Math.floor((hix - x0) / cx)), j0 = Math.max(0, Math.floor((loz - z0) / cz)), j1 = Math.min(N - 1, Math.floor((hiz - z0) / cz));
      T.set([P[a], P[a + 1], P[a + 2], P[b], P[b + 1], P[b + 2], P[c], P[c + 1], P[c + 2]], t * 9);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) (lists[j * N + i] || (lists[j * N + i] = [])).push(t);
      t++;
    }
  }
  const stamp = new Int32Array(Math.max(1, t));
  let cur = 0;
  const hitTri = (id, ox, oy, oz, dx, dy, dz) => {   // Moller-Trumbore, both faces; the distance along d or Infinity
    const o = id * 9;
    const e1x = T[o + 3] - T[o], e1y = T[o + 4] - T[o + 1], e1z = T[o + 5] - T[o + 2], e2x = T[o + 6] - T[o], e2y = T[o + 7] - T[o + 1], e2z = T[o + 8] - T[o + 2];
    const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x, det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-12) return Infinity;
    const inv = 1 / det, sx = ox - T[o], sy = oy - T[o + 1], sz = oz - T[o + 2], u = (sx * px + sy * py + sz * pz) * inv;
    if (u < 0 || u > 1) return Infinity;
    const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x, v = (dx * qx + dy * qy + dz * qz) * inv;
    if (v < 0 || u + v > 1) return Infinity;
    const d = (e2x * qx + e2y * qy + e2z * qz) * inv;
    return d > 1e-4 * ppm ? d : Infinity;
  };
  return {
    count: t,
    /** Distance along the unit direction d from o to the first triangle within maxDist, else Infinity. */
    trace(o, d, maxDist) {
      cur++;
      const len = Math.hypot(d[0], d[1], d[2]) || 1, dx = d[0] / len, dy = d[1] / len, dz = d[2] / len;
      const steps = Math.max(1, Math.ceil((maxDist * Math.hypot(dx, dz)) / (Math.min(cx, cz) * 0.5)));
      let best = Infinity, last = -1;
      for (let s = 0; s <= steps; s++) {
        const dd = (maxDist * s) / steps, x = o[0] + dx * dd, z = o[2] + dz * dd;
        const i = Math.floor((x - x0) / cx), j = Math.floor((z - z0) / cz);
        if (i < 0 || j < 0 || i >= N || j >= N) { if (s && best === Infinity && (x < x0 - cx || x > x1 + cx || z < z0 - cz || z > z1 + cz)) break; continue; }
        const key = j * N + i;
        if (key === last) continue;
        last = key;
        const L = lists[key];
        if (!L) continue;
        for (const id of L) {
          if (stamp[id] === cur) continue;
          stamp[id] = cur;
          const h = hitTri(id, o[0], o[1], o[2], dx, dy, dz);
          if (h < best && h <= maxDist) best = h;
        }
        if (best <= dd) break;   // nothing nearer can lie in a cell further along
      }
      return best;
    },
  };
}

// ---------- walkable surfaces ----------
/** Call cb(ix, iz, y) for every grid cell centre inside the triangle (x, z plan; y interpolated). */
function rasterTri(ax, ay, az, bx, by, bz, cx, cy, cz, grid, cb) {
  const { x0, z0, c, nx, nz } = grid;
  const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
  if (Math.abs(area) < 1e-9) return;
  const ix0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - x0) / c - 0.5)), ix1 = Math.min(nx - 1, Math.ceil((Math.max(ax, bx, cx) - x0) / c - 0.5));
  const iz0 = Math.max(0, Math.floor((Math.min(az, bz, cz) - z0) / c - 0.5)), iz1 = Math.min(nz - 1, Math.ceil((Math.max(az, bz, cz) - z0) / c - 0.5));
  for (let iz = iz0; iz <= iz1; iz++) {
    const pz = z0 + (iz + 0.5) * c;
    for (let ix = ix0; ix <= ix1; ix++) {
      const px = x0 + (ix + 0.5) * c;
      const l0 = ((bx - px) * (cz - pz) - (cx - px) * (bz - pz)) / area, l1 = ((cx - px) * (az - pz) - (ax - px) * (cz - pz)) / area, l2 = 1 - l0 - l1;
      if (l0 < 0 || l1 < 0 || l2 < 0) continue;
      cb(ix, iz, l0 * ay + l1 * by + l2 * cy);
    }
  }
}

const quadOf = (k) => {
  const f = norm(k.dir || [0, 0, 1]);
  let s = cross([0, 1, 0], f);
  if (Math.hypot(...s) < 1e-6) s = [1, 0, 0];
  s = norm(s);
  const w = Number(k.data.w), d = Number(k.data.d), c = k.pos || k.at;
  const at = (a, b) => [c[0] + s[0] * a * w / 2 + f[0] * b * d / 2, c[1] + s[1] * a * w / 2 + f[1] * b * d / 2, c[2] + s[2] * a * w / 2 + f[2] * b * d / 2];
  return [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)];
};

/**
 * Walkable areas of the model on a grid over the footprint.
 * -> {source, c (cell px), areas:[{id, area_m2, level:[min, max], centre, nodes, covered, ceiling, over, score, li}], levels (heights), grid, ...}
 * source: "tagged" (walk markers) or "top-facing" (the fallback: no walk area is tagged). A guessed floor needs 1.8 m of head
 * room, nothing thin on top of it, and no solid volume in the standing column (a floor under a building is not walkable).
 * areas are ordered best first: a covered floor (an interior) beats the roof slab over it; a bigger area beats a smaller.
 */
export function findWalkable(groups, markers, an, ppm) {
  const spanX = an.box.max[0] - an.box.min[0], spanZ = an.box.max[1] - an.box.min[1];
  const c = Math.max(0.25 * ppm, Math.max(spanX, spanZ) / 170);
  const grid = { x0: an.box.min[0], z0: an.box.min[1], c, nx: Math.max(1, Math.ceil(spanX / c)), nz: Math.max(1, Math.ceil(spanZ / c)) };
  const N = grid.nx * grid.nz;
  const quads = (markers || []).filter((k) => k.kind === 'walk' && (k.data?.kind ?? 'walk') !== 'seat' && k.data?.w > 0 && k.data?.d > 0 && (k.pos || k.at));
  const tagged = quads.length > 0;
  const up = new Array(N), dn = new Array(N), fl = new Array(N);
  const push = (arr, i, y) => { (arr[i] || (arr[i] = [])).push(y); };
  if (tagged) {
    for (const k of quads) { const q = quadOf(k); for (const t of [[0, 1, 2], [0, 2, 3]]) rasterTri(q[t[0]][0], q[t[0]][1], q[t[0]][2], q[t[1]][0], q[t[1]][1], q[t[1]][2], q[t[2]][0], q[t[2]][1], q[t[2]][2], grid, (ix, iz, y) => { push(fl, iz * grid.nx + ix, y); }); }
  }
  // collider markers (a pool, a planter, a fountain: kind "collider" boxes) take their footprint out of a tagged floor where
  // they stand higher than a step (0.3 m) above it and start below head height
  const blk = [];
  if (tagged) {
    for (const k of markers || []) {
      if (k.kind !== 'collider' || !(k.data?.w > 0 && k.data?.d > 0) || !(k.pos || k.at)) continue;
      const q = quadOf(k), c0 = k.pos || k.at, hh = Number(k.data.h) || 0, yLo = c0[1] - hh / 2, yHi = c0[1] + hh / 2;
      for (const t of [[0, 1, 2], [0, 2, 3]]) rasterTri(q[t[0]][0], 0, q[t[0]][2], q[t[1]][0], 0, q[t[1]][2], q[t[2]][0], 0, q[t[2]][2], grid, (ix, iz) => { (blk[iz * grid.nx + ix] || (blk[iz * grid.nx + ix] = [])).push([yLo, yHi]); });
    }
  }
  let curNy = 0, curPlant = false;
  const hit = (ix, iz, y) => {   // one callback for every triangle (no allocation per triangle)
    const i = iz * grid.nx + ix;
    if (curNy > 0) { push(up, i, y); if (!tagged && curNy >= 0.85 && !curPlant) push(fl, i, y); } else push(dn, i, y);
  };
  groups.forEach((g, gi) => {
    const base = an.bases[gi], P = g.pos, nrm = g.nrm && g.nrm.length ? g.nrm : null;
    curPlant = !!(g.tex && g.tex.plant);   // plant faces (tree crowns, hedge tops) are never a floor; they still block like any solid
    for (let f = 0; f < g.idx.length; f += 3) {
      const ia = g.idx[f], ib = g.idx[f + 1], ic = g.idx[f + 2];
      if (an.back[base + ia]) continue;
      const a = ia * 3, b = ib * 3, cc = ic * 3;
      const ax = P[a], ay = P[a + 1], az = P[a + 2], bx = P[b], by = P[b + 1], bz = P[b + 2], cx = P[cc], cy = P[cc + 1], cz = P[cc + 2];
      if (Math.max(ax, bx, cx) < an.box.min[0] || Math.min(ax, bx, cx) > an.box.max[0] || Math.max(az, bz, cz) < an.box.min[1] || Math.min(az, bz, cz) > an.box.max[1]) continue;
      curNy = nrm ? (nrm[ia * 3 + 1] + nrm[ib * 3 + 1] + nrm[ic * 3 + 1]) / 3 : (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
      rasterTri(ax, ay, az, bx, by, bz, cx, cy, cz, grid, hit);
    }
  });
  // valid levels per cell: a floor with nothing thin on top of it, 1.8 m of head room, no solid in the standing column
  const head = EYE_M * ppm + 0.1 * ppm, thin = 0.8 * ppm, minY = an.y0 - 0.5 * ppm;
  const insideAt = (i, yy) => {   // inside a closed solid: the nearest surface above the point faces up (seen from inside)
    let best = Infinity, isUp = false;
    for (const h of up[i] || []) if (h > yy && h < best) { best = h; isUp = true; }
    for (const h of dn[i] || []) if (h > yy && h < best) { best = h; isUp = false; }
    return isUp && best < Infinity;
  };
  const levels = new Array(N);
  let total = 0;
  for (let i = 0; i < N; i++) {
    if (!fl[i]) continue;
    const F = fl[i].slice().sort((p, q) => p - q), uniq = [];
    for (const y of F) if (!uniq.length || y - uniq[uniq.length - 1] > 0.05 * ppm) uniq.push(y);
    const keep = [];
    for (const y of uniq) {
      if (blk[i] && blk[i].some(([lo, hi]) => hi > y + 0.3 * ppm && lo < y + head)) continue;
      if (!tagged) {
        if (y < minY) continue;
        if (uniq.some((f) => f > y + 0.03 * ppm && f <= y + thin)) continue;
        const over = (arr) => arr && arr.some((h) => h > y + thin + 0.1 * ppm && h <= y + head);
        if (over(up[i]) || over(dn[i])) continue;
        if (insideAt(i, y + 0.45 * ppm) || insideAt(i, y + 1.0 * ppm) || insideAt(i, y + EYE_M * ppm)) continue;
      }
      keep.push(y);
    }
    if (keep.length) { levels[i] = keep; total += keep.length; }
  }
  // nodes (cell, level); connected components over 8 neighbours whose levels differ by at most a step
  const start = new Int32Array(N + 1), nodeCell = new Int32Array(total), nodeY = new Float32Array(total);
  let m = 0;
  for (let i = 0; i < N; i++) { start[i] = m; for (const y of levels[i] || []) { nodeCell[m] = i; nodeY[m++] = y; } }
  start[N] = m;
  const step = 0.4 * ppm, comp = new Int32Array(total).fill(-1);
  const around = (node, diag8, fn) => {
    const i = nodeCell[node], ix = i % grid.nx, iz = (i - ix) / grid.nx;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if ((!dx && !dz) || (!diag8 && dx && dz)) continue;
      const jx = ix + dx, jz = iz + dz;
      if (jx < 0 || jz < 0 || jx >= grid.nx || jz >= grid.nz) continue;
      const j = jz * grid.nx + jx;
      for (let q = start[j]; q < start[j + 1]; q++) if (Math.abs(nodeY[q] - nodeY[node]) <= step) fn(q);
    }
  };
  const comps = [];
  for (let s = 0; s < total; s++) {
    if (comp[s] >= 0) continue;
    const id = comps.length, stack = [s], nodes = [];
    comp[s] = id;
    while (stack.length) { const u = stack.pop(); nodes.push(u); around(u, true, (q) => { if (comp[q] < 0) { comp[q] = id; stack.push(q); } }); }
    comps.push(nodes);
  }
  const cm2 = (c * c) / (ppm * ppm);
  // ceiling over each node: the underside of something within CEILING_M above the head room; and whether a lower floor lies under it
  const ceilOf = (u) => {
    const i = nodeCell[u], y = nodeY[u] + head;
    let best = Infinity;
    for (const h of dn[i] || []) if (h > y && h < best) best = h;
    return best - nodeY[u] <= CEILING_M * ppm ? best - nodeY[u] : Infinity;
  };
  let areas = comps.map((nodes, id) => {
    let sxx = 0, szz = 0, ymin = Infinity, ymax = -Infinity, cov = 0, over = 0;
    const gaps = [];
    for (const u of nodes) {
      const i = nodeCell[u];
      sxx += i % grid.nx; szz += Math.floor(i / grid.nx); ymin = Math.min(ymin, nodeY[u]); ymax = Math.max(ymax, nodeY[u]);
      const g = ceilOf(u);
      if (g < Infinity) { cov++; gaps.push(g); }
      for (let q = start[i]; q < start[i + 1]; q++) if (nodeY[q] < nodeY[u] - 1.0 * ppm) { over++; break; }
    }
    gaps.sort((p, q) => p - q);
    const ix = sxx / nodes.length, iz = szz / nodes.length, area_m2 = nodes.length * cm2, covered = cov / nodes.length, overlap = over / nodes.length;
    const score = area_m2 * (covered >= 0.5 ? 1.8 : 1) * (covered < 0.5 && overlap >= 0.5 ? 0.35 : 1);   // a roof slab over a lower floor counts for little (chooseFloor refines this)
    const ys = nodes.map((u) => nodeY[u]).sort((p, q) => p - q);
    return { id, nodes, area_m2, level: [ymin, ymax], mid: ys[ys.length >> 1], centre: [grid.x0 + (ix + 0.5) * c, grid.z0 + (iz + 0.5) * c], covered, ceiling: gaps.length ? gaps[gaps.length >> 1] : null, over: overlap, score };
  }).filter((a) => tagged || a.area_m2 >= MIN_AREA_M2);
  // clearance: steps from the edge of the area, by a breadth-first sweep from the boundary nodes
  const clear = new Float32Array(total).fill(-1);
  for (const A of areas) {
    const q = [];
    for (const u of A.nodes) {
      let cnt = 0;
      around(u, false, () => { cnt++; });
      if (cnt < 4) { clear[u] = 0; q.push(u); }
    }
    for (let h = 0; h < q.length; h++) { const u = q[h]; around(u, false, (v) => { if (clear[v] < 0) { clear[v] = clear[u] + 1; q.push(v); } }); }
    for (const u of A.nodes) if (clear[u] < 0) clear[u] = 0;
  }
  // a strip narrower than a person (a wall top, a kerb) is not a place to stand
  for (const A of areas) { A.maxClear = 0; for (const u of A.nodes) if (clear[u] > A.maxClear) A.maxClear = clear[u]; }
  if (!tagged) areas = areas.filter((A) => A.maxClear * c >= 0.4 * ppm);
  areas.sort((p, q) => q.score - p.score);
  // floor levels (lowest first): plateaus of node heights. A height bin (0.5 m) holding a tenth of the fullest bin is a floor;
  // bins within 1 m merge, so a ramp or a stair belongs to the levels it joins
  const bins = new Map();
  for (const A of areas) for (const u of A.nodes) { const b = Math.round(nodeY[u] / (0.5 * ppm)); bins.set(b, (bins.get(b) || 0) + 1); }
  let maxBin = 1;
  for (const n of bins.values()) if (n > maxBin) maxBin = n;
  const plateaus = [...bins].filter(([, n]) => n >= Math.max(MIN_AREA_M2 / cm2, 0.03 * maxBin)).map(([b, n]) => [b * 0.5 * ppm, n]).sort((p, q) => p[0] - q[0]);
  const lv = [];
  for (const [y, n] of plateaus) { const L = lv[lv.length - 1]; if (L && y - L.last <= 1.0 * ppm) { L.sum += y * n; L.n += n; L.last = y; } else lv.push({ sum: y * n, n, last: y }); }
  const levelsList = lv.map((l) => l.sum / l.n);
  if (!levelsList.length && areas.length) levelsList.push(areas[0].mid);
  for (const A of areas) A.li = levelIndex(levelsList, A.mid);
  return { source: tagged ? 'tagged' : 'top-facing', c, grid, areas, levels: levelsList, nodeCell, nodeY, clear, around, hits: { up, dn }, start, ppm };
}

const levelIndex = (levels, y) => levels.reduce((b, v, i) => (Math.abs(v - y) < Math.abs(levels[b] - y) ? i : b), 0);
/** The level number (1 = lowest floor) a height belongs to. */
export const levelOf = (W, y) => (W.levels.length ? levelIndex(W.levels, y) + 1 : 1);

export const cellOf = (W, x, z) => {
  const ix = Math.floor((x - W.grid.x0) / W.grid.c), iz = Math.floor((z - W.grid.z0) / W.grid.c);
  return ix < 0 || iz < 0 || ix >= W.grid.nx || iz >= W.grid.nz ? -1 : iz * W.grid.nx + ix;
};
/** Floor level (px) at x, z: the walkable node nearest in height to `ref` (the lowest without one), or null when there is none. */
export function floorAt(W, x, z, ref) {
  const i = cellOf(W, x, z);
  if (i < 0) return null;
  let best = null;
  for (let q = W.start[i]; q < W.start[i + 1]; q++) if (best === null || (ref === undefined ? false : Math.abs(W.nodeY[q] - ref) < Math.abs(best - ref))) best = W.nodeY[q];
  return best;
}
/** Whether the point lies inside a closed solid: the nearest surface above it faces up (seen from inside). */
export function insideSolid(W, x, y, z) {
  const i = cellOf(W, x, z);
  if (i < 0) return false;
  let best = Infinity, isUp = false;
  for (const h of W.hits.up[i] || []) if (h > y && h < best) { best = h; isUp = true; }
  for (const h of W.hits.dn[i] || []) if (h > y && h < best) { best = h; isUp = false; }
  return isUp && best < Infinity;
}
const nodeXZ = (W, u) => { const i = W.nodeCell[u]; return [W.grid.x0 + ((i % W.grid.nx) + 0.5) * W.grid.c, W.grid.z0 + (Math.floor(i / W.grid.nx) + 0.5) * W.grid.c]; };

// ---------- which floor ----------
/**
 * How open the covered floor is to the outside: the share of horizontal rays (12 directions at chest height from up to 24
 * spread points of the biggest covered floor) that leave the place without meeting a wall. A hangar with a door is closed
 * (about 0.1), a mezzanine or a colonnade is open (1). null when no floor has a ceiling over it.
 */
export function openness(W, S, an, ppm) {
  const cov = W.areas.filter((a) => a.covered >= 0.5).sort((p, q) => q.area_m2 - p.area_m2)[0];
  if (!cov || !S) return null;
  const stride = Math.max(1, Math.floor(cov.nodes.length / 24)), reach = 3 * an.diag + 10 * ppm;
  let out = 0, all = 0;
  for (let s = 0; s < cov.nodes.length; s += stride) {
    const u = cov.nodes[s], [x, z] = nodeXZ(W, u);
    for (let k = 0; k < 12; k++) {
      const ang = (k * Math.PI) / 6 + 0.13;
      all++;
      if (S.trace([x, W.nodeY[u] + 1.0 * ppm, z], [Math.sin(ang), 0, Math.cos(ang)], reach) === Infinity) out++;
    }
  }
  return all ? out / all : null;
}

/**
 * The floor the shots stand on. Tagged walk areas win. A guess prefers a covered floor (an interior) over the slab that
 * roofs it when the place is closed in (openness below 0.35), and a bigger area over a smaller; `floor` (a height) or `at`
 * ([x, z]) override it. -> {primary, pool (areas shots may use), how: 'tagged' | 'guessed' | 'floor' | 'at', interior,
 * sealed, line}. Throws with the walkable levels when an override matches nothing.
 */
export function chooseFloor(W, S, an, opts, ppm, U, unit) {
  const A = W.areas;
  const open = W.source === 'tagged' ? null : openness(W, S, an, ppm);
  const sealed = open !== null && open < 0.35;
  for (const a of A) a.score = a.area_m2 * (a.covered >= 0.5 ? 1.8 : 1) * (W.source !== 'tagged' && sealed && a.covered < 0.5 && a.over >= 0.5 ? 0.1 : 1);
  A.sort((p, q) => q.score - p.score);
  const lvl = (a) => a.mid;
  const list = () => A.slice(0, 5).map((a) => `${U(lvl(a))} ${unit} (${+a.area_m2.toFixed(0)} m2${a.covered >= 0.5 ? ', covered' : ''})`).join('; ');
  let primary = A[0], how = W.source === 'tagged' ? 'tagged' : 'guessed';
  if (opts.floor !== undefined && opts.floor !== null) {
    const h = Number(opts.floor);
    if (!Number.isFinite(h)) throw new Error('floor must be a height in model units (e.g. floor:8.4)');
    const near = A.filter((a) => h >= a.level[0] - 0.5 * ppm && h <= a.level[1] + 0.5 * ppm).sort((p, q) => Math.abs(lvl(p) - h) - Math.abs(lvl(q) - h) || q.score - p.score)[0];
    if (!near) throw new Error(`floor ${U(h)} ${unit}: no walkable surface at that height. Walkable levels: ${list()}`);
    primary = near; how = 'floor';
  } else if (opts.at !== undefined && opts.at !== null) {
    const p = opts.at;
    if (!Array.isArray(p) || p.length < 2 || !p.slice(0, 2).every((v) => Number.isFinite(Number(v)))) throw new Error('at must be [x, z] in model units (e.g. at:[4, -2])');
    const i = cellOf(W, Number(p[0]), Number(p[1]));
    const near = i < 0 ? null : A.filter((a) => a.nodes.some((u) => W.nodeCell[u] === i)).sort((x, y) => x.level[0] - y.level[0])[0];   // the lowest surface under that point
    if (!near) throw new Error(`at [${U(Number(p[0]))}, ${U(Number(p[1]))}]: no walkable surface at that spot. Walkable levels: ${list()}`);
    primary = near; how = 'at';
  }
  const forced = how === 'floor' || how === 'at';
  const pool = forced ? [primary] : A.filter((a) => a === primary || (a.score >= 0.1 * primary.score && a.area_m2 >= 20)).slice(0, 4);
  const interior = primary.covered >= 0.5;
  const f = (a) => `${U(lvl(a))} ${unit}, ${+a.area_m2.toFixed(0)} m2`;
  const parts = [];
  if (how === 'tagged') parts.push(`walk markers (${A.length} tagged area${A.length === 1 ? '' : 's'}): shots on the biggest, ${f(primary)}`);
  else if (how === 'guessed') parts.push(`guessed, no walk area is tagged: ${interior ? 'covered floor (interior)' : 'open floor'} at ${f(primary)}${interior && primary.ceiling ? `, ceiling ${U(primary.ceiling)} ${unit} above` : ''}`);
  else parts.push(`${how} option: floor at ${f(primary)}`);
  const skipped = A.filter((a) => a !== primary && !pool.includes(a)).sort((p, q) => q.area_m2 - p.area_m2)[0];
  if (skipped && !forced) parts.push(`${skipped.covered < 0.5 && skipped.over >= 0.5 && sealed ? 'roof slab' : 'smaller surface'} at ${f(skipped)} skipped`);
  if (W.levels.length > 1 && pool.length > 1) parts.push(`${W.levels.length} levels, shots spread over them`);
  if (!forced) parts.push('override: floor:<height> or at:[x, z]');
  return { primary, pool, how, interior, sealed, open, line: parts.join('; ') };
}

// ---------- cameras ----------
export const basisOf = (pos, look) => {
  const zc = norm([pos[0] - look[0], pos[1] - look[1], pos[2] - look[2]]);
  const up = Math.abs(zc[1]) > 0.999 ? [0, 0, -1] : [0, 1, 0];
  const xc = norm(cross(up, zc));
  return [xc, cross(zc, xc), zc];
};
const angleDiff = (p, q) => Math.abs(((p - q + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);

/** The drawn fraction and the near fraction of a small probe render. */
function probe(proxy, pos, look, fov, ppm) {
  const P = 24, aux = { normal: new Uint8ClampedArray(P * P * 4), depth: new Uint8ClampedArray(P * P * 4), zmin: 0, zmax: 1 / (0.25 * ppm) };
  const img = renderCamera(proxy, makeCamera({ pos, look, fov }, P, P, [], {}), P, P, { bg: null, ambient: 1, aux });
  let near = 0, sky = 0;
  for (let i = 0; i < P * P; i++) { if (img.data[i * 4 + 3] < 128) sky++; else if (aux.depth[i * 4] >= 16) near++; }   // depth byte 16 = about 4 m (z = 1 / distance)
  return { near: near / (P * P), sky: sky / (P * P), drawn: 1 - sky / (P * P) };
}

/**
 * Eye cameras: candidate points on the floors of the pool, aimed at the mass centre and the tallest structure (not in an
 * interior: the tallest point there is the building's own wall). One eye per floor level first, then the best views.
 * ctx: {W, an, ppm, proxy, S (solids), pool, interior}
 */
export function eyeShots(ctx, count, eyeH) {
  const { W, an, ppm, proxy, S, pool, interior } = ctx;
  const diag = an.diag, minD = Math.min(Math.max(4 * ppm, 0.12 * diag), 0.35 * diag);
  const targets = [{ name: 'mass centre', p: an.mass }];
  if (!interior && an.tall && Math.hypot(an.tall[0] - an.mass[0], an.tall[2] - an.mass[2]) > 0.12 * diag && an.tall[1] - an.y0 > 4 * ppm) targets.push({ name: 'tallest structure', p: an.tall });
  // cells with something standing above a floor level and below its ceiling (the weight of a direction's view)
  const structMemo = new Map();
  const structFor = (A) => {
    if (structMemo.has(A)) return structMemo.get(A);
    const ref = A.mid, out = [];
    for (let i = 0; i < W.hits.up.length; i++) {
      const ups = W.hits.up[i];
      if (!ups) continue;
      let ceil = Infinity;
      for (const h of W.hits.dn[i] || []) if (h > ref + EYE_M * ppm && h < ceil) ceil = h;
      if (ups.some((h) => h > ref + 1.0 * ppm && h < ceil - 0.2 * ppm)) out.push([W.grid.x0 + ((i % W.grid.nx) + 0.5) * W.grid.c, W.grid.z0 + (Math.floor(i / W.grid.nx) + 0.5) * W.grid.c]);
    }
    structMemo.set(A, out);
    return out;
  };
  const cands = [];
  pool.forEach((A, ai) => {
    const struct = structFor(A);
    const good = A.nodes.filter((u) => W.clear[u] * W.c >= Math.min(1.2 * ppm, 0.25 * Math.sqrt(A.area_m2) * ppm));
    const pl = good.length ? good : A.nodes.slice().sort((p, q) => W.clear[q] - W.clear[p]).slice(0, 40);
    const stride = Math.max(1, Math.floor(pl.length / 90));
    for (let s = 0; s < pl.length; s += stride) {
      const u = pl[s], [x, z] = nodeXZ(W, u), ey = W.nodeY[u] + eyeH;
      if (insideSolid(W, x, ey, z)) continue;
      targets.forEach((T, ti) => {
        const dx = T.p[0] - x, dz = T.p[2] - z, D = Math.hypot(dx, dz);
        if (D < minD) return;
        const ly = ti ? ey + Math.min((T.p[1] - ey) * 0.55, D * 0.55) : Math.max(ey - 0.3 * ppm, Math.min(T.p[1], ey + D * 0.35));
        const L3 = Math.hypot(D, ly - ey), hit = S.trace([x, ey, z], [dx, ly - ey, dz], L3 * 0.97);
        const vis = Math.min(1, (hit === Infinity ? L3 : hit) / L3), dir = Math.atan2(dx, dz);
        let cov = 0;
        for (const [sx, sz] of struct) {
          const ex = sx - x, ez = sz - z, d = Math.hypot(ex, ez);
          if (d < 2 * ppm || d > 0.9 * diag) continue;
          if (angleDiff(Math.atan2(ex, ez), dir) < (FOV.eye / 2) * D2R) cov++;
        }
        cands.push({ x, z, y: W.nodeY[u], ey, ly, ai, A, bear: Math.atan2(x - an.mass[0], z - an.mass[2]), tx: T.p[0], tz: T.p[2], tname: T.name, ti, D, vis, dir, cov, dScore: 1 - Math.min(1, Math.abs(D / diag - 0.4) / 0.4) });
      });
    }
  });
  const maxCov = Math.max(1, ...cands.map((q) => q.cov));
  for (const q of cands) q.score = 0.45 * q.vis + 0.35 * (q.cov / maxCov) + 0.2 * q.dScore;
  cands.sort((p, q) => q.score - p.score);
  // the best candidates are looked at through a tiny render: a view filled by something within 4 m (a canopy, a trunk, a
  // wall) or mostly empty sky is a poor shot however open the line to the target is
  if (cands.length) {
    const bins = new Map(), keep = new Set();
    for (const q of cands) {   // the best two of every 30 degrees around the centre and distance band, at most 24 per floor
      const key = `${q.ai}:${q.ti}:${Math.floor((q.bear + Math.PI) / (Math.PI / 6))}:${Math.floor(q.D / (0.15 * diag))}`, n = bins.get(key) || 0;
      if (n < 2 && keep.size < 24 * pool.length) { bins.set(key, n + 1); keep.add(q); }
    }
    for (const q of cands) {
      if (!keep.has(q)) { q.score *= 0.5; continue; }
      const pr = probe(proxy, [q.x, q.ey, q.z], [q.tx, q.ly, q.tz], FOV.eye, ppm);
      q.score *= (pr.near > 0.35 ? 0.02 : 1 - 1.5 * pr.near) * (pr.sky > 0.75 ? 0.5 : 1);
    }
    cands.sort((p, q) => q.score - p.score);
  }
  const chosen = [];
  const apart = (q, dmin, amin, bmin = 0) => chosen.every((o) => Math.hypot(q.x - o.x, q.z - o.z) >= dmin && (angleDiff(q.dir, o.dir) >= amin * D2R || q.ti !== o.ti) && angleDiff(q.bear, o.bear) >= bmin * D2R);
  const take = (q) => { if (q && chosen.length < count) chosen.push(q); };
  take(cands.find((q) => q.ti === 0) || cands[0]);
  // a second floor level gets its own eye when its best view is nearly as good
  if (pool.length > 1 && count > 1 && chosen.length) take(cands.find((q) => q.ai !== chosen[0].ai && q.score >= 0.4 * cands[0].score && apart(q, 0.08 * diag, 0, 0)));
  if (targets.length > 1 && count > 1) take(cands.find((q) => q.ti === 1 && !chosen.includes(q) && apart(q, 0.12 * diag, 0, 45)));
  for (const [dmin, amin, bmin] of [[0.18 * diag, 55, 70], [0.18 * diag, 55, 0], [0.18 * diag, 0, 0], [0.08 * diag, 0, 0], [0.04 * diag, 0, 0]]) while (chosen.length < count) { const q = cands.find((o) => !chosen.includes(o) && apart(o, dmin, amin, bmin)); if (!q) break; chosen.push(q); }
  // an eye on an upper level that looks out over nothing (a terrace over a plaza: the aim is level, the place is far below)
  // is turned to the centre of mass; if even that sees mostly sky the shot is dropped
  const notes = [];
  const lowest = Math.min(...W.areas.map((a) => a.mid)), SKY = 0.6;
  for (const q of chosen.slice()) {
    if (q.y <= lowest + 0.5 * ppm) continue;
    const pr = probe(proxy, [q.x, q.ey, q.z], [q.tx, q.ly, q.tz], FOV.eye, ppm);
    if (pr.sky <= SKY) continue;
    const m = an.mass, D = Math.hypot(m[0] - q.x, m[2] - q.z), at = `level ${levelOf(W, q.y)}`;
    // toward the centre of mass: straight at it, or no steeper than 35, 22 or 12 degrees down (a steep look from a terrace
    // sees little but the terrace floor); the try with the least sky (and floor underfoot) wins
    let aimed = null, best = Infinity;
    if (D >= minD) for (const maxDown of [null, 35, 22, 12]) {
      const ly = maxDown === null ? m[1] : Math.max(m[1], q.ey - D * Math.tan(maxDown * D2R)), look = [m[0], ly, m[2]];
      const pr2 = probe(proxy, [q.x, q.ey, q.z], look, FOV.eye, ppm), sc = pr2.sky + 0.5 * pr2.near;
      if (pr2.sky <= SKY && pr2.near <= 0.6 && sc < best) { best = sc; aimed = look; }
    }
    if (aimed) {
      Object.assign(q, { tx: aimed[0], ly: aimed[1], tz: aimed[2], tname: 'mass centre' });
      notes.push(`eye on ${at}: the view was mostly sky (${Math.round(100 * pr.sky)}%), re-aimed toward the centre of mass`);
    } else {
      chosen.splice(chosen.indexOf(q), 1);
      notes.push(`eye on ${at}: dropped, it sees mostly sky (${Math.round(100 * pr.sky)}%) and so does the centre of mass: add a free camera in views from there if you want it`);
    }
  }
  const out = chosen.map((q, i) => ({ shot: 'eye', label: `eye ${i + 1}`, kind: 'persp', pos: [q.x, q.ey, q.z], look: [q.tx, q.ly, q.tz], fov: FOV.eye, aim: q.tname, floor: q.y, area: q.A, sub: `EYE ${+(eyeH / ppm).toFixed(1)} M` }));
  out.notes = notes;
  return out;
}

/**
 * The longest walkable path of the primary area (two sweeps of the cheapest-path search, hugging the middle of the area)
 * as eye-level frames. The path is cut where a solid crosses it; a frame whose view is blocked within 1.5 m is turned to
 * the open side or moved back; the last frame looks at the place or back along the path, never off its end.
 * -> {shots, length, notes, weak (labels of frames that still see under 5% drawn pixels)}
 */
export function walkShots(ctx, frames, eyeH) {
  const { W, an, ppm, proxy, S } = ctx, A = ctx.primary, inA = new Set(A.nodes), notes = [], weak = [];
  const cost = (v) => W.c * (1 + 4 / (1 + (W.clear[v] * W.c) / ppm));
  const search = (src) => {
    const dist = new Map([[src, 0]]), prev = new Map(), heap = [[0, src]];
    const pushH = (e) => { heap.push(e); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const popH = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let s = i; if (l < heap.length && heap[l][0] < heap[s][0]) s = l; if (r < heap.length && heap[r][0] < heap[s][0]) s = r; if (s === i) break; [heap[s], heap[i]] = [heap[i], heap[s]]; i = s; } } return top; };
    while (heap.length) {
      const [d, u] = popH();
      if (d > dist.get(u)) continue;
      W.around(u, true, (v) => {
        if (!inA.has(v)) return;
        const i = W.nodeCell[u], j = W.nodeCell[v], nd = d + cost(v) * ((i % W.grid.nx !== j % W.grid.nx) && (Math.floor(i / W.grid.nx) !== Math.floor(j / W.grid.nx)) ? 1.414 : 1);
        if (nd < (dist.get(v) ?? Infinity)) { dist.set(v, nd); prev.set(v, u); pushH([nd, v]); }
      });
    }
    let far = src, fd = -1;
    for (const [v, d] of dist) if (d > fd) { fd = d; far = v; }
    return { far, prev };
  };
  const centre = A.nodes.reduce((b, u) => (W.clear[u] > W.clear[b] ? u : b), A.nodes[0]);
  const a = search(centre).far, b = search(a);
  const path = [];
  for (let v = b.far; v !== undefined; v = b.prev.get(v)) path.push(v);
  let pts = path.map((u) => { const [x, z] = nodeXZ(W, u); return [x, W.nodeY[u], z]; });
  if (pts.length < 2) return { shots: [], length: 0, notes, weak };
  // cut the path where a solid crosses it (head, chest and knee height)
  const crosses = (p, q) => [0.4, 1.0, eyeH / ppm].some((h) => { const o = [p[0], p[1] + h * ppm, p[2]], d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], L = Math.hypot(...d); return S.trace(o, d, L) < L; });
  for (let i = 0; i + 1 < pts.length; i++) {
    if (!crosses(pts[i], pts[i + 1])) continue;
    const left = pts.slice(0, i + 1), right = pts.slice(i + 1);
    pts = left.length >= right.length ? left : right;
    notes.push('walk: a solid crosses the path, so the walk keeps the longer clear stretch');
    break;
  }
  if (pts.length < 2) return { shots: [], length: 0, notes, weak };
  const acc = [0];
  for (let i = 1; i < pts.length; i++) acc.push(acc[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][2] - pts[i - 1][2]));
  const L = acc[acc.length - 1];
  // smoothed copy: only the heading comes from it, the stations stand on the (clear) path itself
  const sm = pts.map((_, i) => { const lo = Math.max(0, i - 3), hi = Math.min(pts.length - 1, i + 3), n = hi - lo + 1; return [0, 1, 2].map((k) => { let s = 0; for (let j = lo; j <= hi; j++) s += pts[j][k]; return s / n; }); });
  const out = [], lookD = 6 * ppm;
  const free = (P, dir) => S.trace([P[0], P[1] + eyeH, P[2]], [dir[0], 0, dir[2]], 12 * ppm);
  for (let f = 0; f < frames; f++) {
    const s0 = L * (0.04 + (0.92 * f) / Math.max(1, frames - 1)), last = f === frames - 1;
    let P = null, dir = null, pickedBack = false;
    for (const back of [0, 1, 2, 3]) {   // stations moved back along the path when the view is blocked
      const s = Math.max(0, s0 - back * ppm), i = Math.max(1, acc.findIndex((v) => v >= s)), t = (s - acc[i - 1]) / Math.max(1e-6, acc[i] - acc[i - 1]);
      P = [0, 1, 2].map((k) => pts[i - 1][k] + (pts[i][k] - pts[i - 1][k]) * t);
      const j0 = Math.max(0, i - 4), j1 = Math.min(sm.length - 1, i + 3), fwd = norm([sm[j1][0] - sm[j0][0], 0, sm[j1][2] - sm[j0][2]]);
      const toCentre = norm([an.mass[0] - P[0], 0, an.mass[2] - P[2]]), backward = [-fwd[0], 0, -fwd[2]];
      const prefs = last ? [Math.hypot(an.mass[0] - P[0], an.mass[2] - P[2]) > 3 * ppm ? toCentre : null, backward, fwd] : [fwd];
      for (const d of prefs) if (d && free(P, d) >= 1.5 * ppm) { dir = d; break; }
      if (!dir) {   // turn toward the open side: the nearest to the preferred heading with room
        const base = Math.atan2(prefs[0] ? prefs[0][0] : fwd[0], prefs[0] ? prefs[0][2] : fwd[2]);
        let bestD = null, bestC = 0;
        for (const da of [30, -30, 60, -60, 90, -90, 120, -120, 150, -150, 180]) {
          const ang = base + da * D2R, d = [Math.sin(ang), 0, Math.cos(ang)], c = free(P, d);
          if (c >= 4 * ppm) { bestD = d; break; }
          if (c > bestC && c >= 1.5 * ppm) { bestC = c; bestD = d; }
        }
        if (bestD) dir = bestD;
      }
      if (dir) { pickedBack = back > 0; break; }
    }
    if (!dir) { const d = norm([an.mass[0] - P[0], 0, an.mass[2] - P[2]]); dir = Math.hypot(...d) > 1e-6 ? d : [0, 0, -1]; }
    let look = [P[0] + dir[0] * lookD, P[1] + eyeH, P[2] + dir[2] * lookD], pos = [P[0], P[1] + eyeH, P[2]];
    // a frame that sees almost nothing (a blank wall, empty sky) turns to the direction with the most to see
    let pr = probe(proxy, pos, look, FOV.walk, ppm);
    if (pr.drawn < 0.05) {
      const base = Math.atan2(dir[0], dir[2]);
      let best = pr, bestLook = look;
      for (const da of [60, -60, 120, -120, 180, 30, -30, 90, -90]) {
        const ang = base + da * D2R, d = [Math.sin(ang), 0, Math.cos(ang)];
        if (free(P, d) < 1.5 * ppm) continue;
        const lk = [P[0] + d[0] * lookD, P[1] + eyeH, P[2] + d[2] * lookD], q = probe(proxy, pos, lk, FOV.walk, ppm);
        if (q.drawn > best.drawn + 0.02) { best = q; bestLook = lk; }
      }
      look = bestLook; pr = best;
    }
    if (pr.drawn < 0.05) weak.push(`walk ${f + 1}`);
    out.push({ shot: 'walk', label: `walk ${f + 1}`, kind: 'persp', pos, look, fov: FOV.walk, aim: last ? 'the place / back along the path' : 'along the path', floor: P[1], area: A, sub: `WALK ${f + 1}/${frames}`, moved: pickedBack });
  }
  return { shots: out, length: L, notes, weak };
}

// ---------- the scale figure ----------
const columnFree = (S, x, y, z, ppm) => [0.25, 0.9, 1.6].every((h) => S.trace([x, y + h * ppm, z], [0, 1, 0], 0.3 * ppm) === Infinity)
  && [0, 1, 2, 3].every((k) => S.trace([x, y + 0.9 * ppm, z], [Math.cos((k * Math.PI) / 2), 0, Math.sin((k * Math.PI) / 2)], 0.3 * ppm) === Infinity);

/**
 * Figure positions: explicit [[x, z] | [x, y, z]] or automatic: one beside the line of sight of each eye camera (off the
 * centre of the frame, on the same floor, never inside a solid, seen without a wall between, apart from other figures
 * and cameras), else beside the middle of the primary area; a prop gets one beside it at ground level.
 * ctx: {W | null, an, ppm, S | null, primary | null}. -> {spots, notes}
 */
export function figureSpots(spec, ctx, eyes) {
  const { W, an, ppm, S, primary } = ctx, notes = [];
  const ground = (x, z) => (W && floorAt(W, x, z, primary ? primary.mid : undefined)) ?? an.y0;
  if (Array.isArray(spec) && spec.length) {
    const spots = spec.map((p) => (p.length >= 3 ? [p[0], p[1], p[2]] : [p[0], ground(p[0], p[1]), p[1]]));
    if (S) spots.forEach((p, i) => { if (!columnFree(S, p[0], p[1], p[2], ppm)) notes.push(`figure ${i + 1} stands inside a solid: move it`); });
    return { spots, notes };
  }
  const out = [], cams = eyes.map((e) => e.pos);
  const okSpot = (x, y, z, eye) => {
    if (out.some((o) => Math.hypot(o[0] - x, o[2] - z) < 2.5 * ppm)) return false;
    if (cams.some((c) => Math.hypot(c[0] - x, c[2] - z) < 1.2 * ppm && Math.abs(c[1] - y) < 3 * ppm)) return false;
    if (S && !columnFree(S, x, y, z, ppm)) return false;
    if (S && eye) { const o = eye.pos, d = [x - o[0], y + 0.9 * ppm - o[1], z - o[2]], L = Math.hypot(...d); if (S.trace(o, d, L * 0.95) < L * 0.95) return false; }
    return true;
  };
  eyes.forEach((e, i) => {
    const dx = e.look[0] - e.pos[0], dz = e.look[2] - e.pos[2], D = Math.hypot(dx, dz) || 1, fx = dx / D, fz = dz / D, rx = fz, rz = -fx;   // forward and right (y up)
    const side0 = i % 2 ? 1 : -1;
    for (const side of [side0, -side0]) for (const d of [5, 4, 6, 3.5, 3].map((m) => m * ppm)) {
      const lat = d * Math.tan((e.fov / 2) * D2R) * 0.42 * side;   // about a third of the way in from the frame's edge
      const x = e.pos[0] + fx * d + rx * lat, z = e.pos[2] + fz * d + rz * lat, y = W ? floorAt(W, x, z, e.floor) : null;
      if (y === null || Math.abs(y - e.floor) > 0.6 * ppm) continue;
      if (okSpot(x, y, z, e)) { out.push([x, y, z]); return; }
    }
  });
  if (!out.length) {
    if (primary && W) {
      const u = primary.nodes.reduce((b, v) => (W.clear[v] > W.clear[b] ? v : b), primary.nodes[0]), [x, z] = nodeXZ(W, u);
      for (const [ox, oz] of [[0, 0], [1.2, 0], [-1.2, 0], [0, 1.2], [0, -1.2]]) {
        const px = x + ox * ppm, pz = z + oz * ppm, y = floorAt(W, px, pz, W.nodeY[u]);
        if (y !== null && Math.abs(y - W.nodeY[u]) < 0.6 * ppm && okSpot(px, y, pz, null)) { out.push([px, y, pz]); break; }
      }
      if (!out.length) out.push([x, W.nodeY[u], z]);
    } else {
      // a prop or an object without a floor: beside it at ground level, never inside
      out.push([an.box.max[0] + 0.7 * ppm, an.y0, (an.box.min[1] + an.box.max[1]) / 2]);
      notes.push('figure stands beside the model at ground level (no floor to stand on)');
    }
  } else if (out.length < eyes.length) notes.push(`${out.length} figure${out.length === 1 ? '' : 's'} for ${eyes.length} eye shots: the others had no clear spot (small room or blocked view)`);
  return { spots: out, notes };
}

// ---------- the section: the scene cut at a height ----------
/** The groups cut off above y = yc (new vertices on the plane, attributes interpolated); touched groups draw both faces, so a cut solid reads as filled. */
export function clipGroupsY(groups, yc) {
  const out = [];
  for (const g of groups) {
    const P = g.pos, n = P.length / 3;
    let above = 0;
    for (let i = 0; i < n; i++) if (P[i * 3 + 1] > yc) above++;
    if (!above) { out.push(g); continue; }
    const attrs = [['pos', 3], ['nrm', 3], ['uv', 2], ['uv1', 2], ['uv0', 2], ['alpha', 1], ['ao', 1]].filter(([k]) => g[k] && g[k].length);
    const extra = Object.fromEntries(attrs.map(([k]) => [k, []]));
    let count = n;
    const cut = new Map();
    const at = (k, s, i, c) => (i < n ? g[k][i * s + c] : extra[k][(i - n) * s + c]);
    const cutAt = (i, j) => {
      const a = i < j ? i : j, b = i < j ? j : i, key = `${a},${b}`;
      let v = cut.get(key);
      if (v !== undefined) return v;
      const ya = at('pos', 3, a, 1), yb = at('pos', 3, b, 1), t = (yc - ya) / (yb - ya);
      for (const [k, s] of attrs) {
        const vals = [];
        for (let c = 0; c < s; c++) { const va = at(k, s, a, c), vb = at(k, s, b, c); vals.push(va + (vb - va) * t); }
        if (k === 'pos') vals[1] = yc;
        if (k === 'nrm') { const l = Math.hypot(vals[0], vals[1], vals[2]) || 1; vals[0] /= l; vals[1] /= l; vals[2] /= l; }
        extra[k].push(...vals);
      }
      v = count++; cut.set(key, v);
      return v;
    };
    const idx = [];
    for (let f = 0; f < g.idx.length; f += 3) {
      const t = [g.idx[f], g.idx[f + 1], g.idx[f + 2]], ins = t.map((v) => at('pos', 3, v, 1) <= yc);
      if (ins[0] && ins[1] && ins[2]) { idx.push(t[0], t[1], t[2]); continue; }
      if (!ins[0] && !ins[1] && !ins[2]) continue;
      const poly = [];
      for (let k = 0; k < 3; k++) { const a = t[k], b = t[(k + 1) % 3], ia = ins[k], ib = ins[(k + 1) % 3]; if (ia) poly.push(a); if (ia !== ib) poly.push(cutAt(a, b)); }
      for (let k = 1; k + 1 < poly.length; k++) idx.push(poly[0], poly[k], poly[k + 1]);
    }
    if (!idx.length) continue;
    const ng = { ...g, idx, tex: { ...g.tex, material: { ...(g.tex.material || {}), double_sided: true } } };
    delete ng.faces;
    for (const [k] of attrs) ng[k] = g[k].concat(extra[k]);
    out.push(ng);
  }
  return out;
}
