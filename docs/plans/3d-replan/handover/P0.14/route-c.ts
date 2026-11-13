// P0.14 route C: the measured smooth form of route A, faceted by our own planar clustering. Not product code.
// 1. Dense form: route A's loft, with a flat tip cap and creases as seams (split vertices).
// 2. Variational shape approximation (Cohen-Steiner, Alliez, Desbrun 2004), L2,1 metric with a small
//    distance term: seeds, flood by error, refit the plane proxies, repeat. Regions never grow across a
//    crease (crease edges are not shared by index). Runs on the port half; the starboard half takes the
//    mirrored labels with its own mirrored planes.
// 3. Each region is made planar: every vertex position is moved to the least-squares meeting point of the
//    planes of its regions (one plane: projected; two: onto the line; three: the corner), then the flat
//    interiors are removed by the simplifier at a 1 mm error, leaving each region as one facet polygon.
// 4. Comparison: meshoptimizer's simplify with the crease vertices locked, same triangle count.
// 5. Local override: the first 1.6 m of nose takes four planes stated by hand (from key points).
// 6. Perspective: the sheet command is orthographic, so the mesh is projected through a pinhole camera
//    here and rendered as a flat `front` view (the studio turns the model, so lighting stays the same).
// Run: node docs/plans/3d-replan/handover/P0.14/route-c.ts <privateDir> <evidenceDir>...

import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { loadMesh } from "../../../../../src/core3d/backends/mesh.ts";
import type { Mesh } from "../../../../../src/core3d/look/mesh.ts";
import { buildSmooth } from "./route-a.ts";
import { SLICE, sectionKeys, world, orientOutward, sheets, pictures } from "./common.ts";
import type { V3, Crop } from "./common.ts";
import fs from "node:fs";
import path from "node:path";

type M = { positions: Float32Array; indices: Uint32Array };

// ---------- geometry per triangle ----------
function triInfo(m: M) {
  const P = m.positions, I = m.indices, T = I.length / 3;
  const n = new Float64Array(T * 3), c = new Float64Array(T * 3), a = new Float64Array(T);
  for (let t = 0; t < T; t++) {
    const i = I[t * 3] * 3, j = I[t * 3 + 1] * 3, k = I[t * 3 + 2] * 3;
    const u = [P[j] - P[i], P[j + 1] - P[i + 1], P[j + 2] - P[i + 2]];
    const v = [P[k] - P[i], P[k + 1] - P[i + 1], P[k + 2] - P[i + 2]];
    const x = u[1] * v[2] - u[2] * v[1], y = u[2] * v[0] - u[0] * v[2], z = u[0] * v[1] - u[1] * v[0];
    const l = Math.hypot(x, y, z) || 1e-12;
    n.set([x / l, y / l, z / l], t * 3);
    a[t] = l / 2;
    for (let q = 0; q < 3; q++) c[t * 3 + q] = (P[i + q] + P[j + q] + P[k + q]) / 3;
  }
  return { T, n, c, a };
}

function adjacency(m: M): number[][] {
  const I = m.indices, T = I.length / 3;
  const e = new Map<string, number[]>();
  for (let t = 0; t < T; t++)
    for (let q = 0; q < 3; q++) {
      const a = I[t * 3 + q], b = I[t * 3 + ((q + 1) % 3)];
      const k = a < b ? `${a},${b}` : `${b},${a}`;
      (e.get(k) ?? e.set(k, []).get(k)!).push(t);
    }
  const adj: number[][] = Array.from({ length: T }, () => []);
  for (const ts of e.values()) if (ts.length === 2) { adj[ts[0]].push(ts[1]); adj[ts[1]].push(ts[0]); }
  return adj;
}

// ---------- tiny binary heap ----------
class Heap {
  k: number[] = []; v: number[][] = [];
  push(key: number, val: number[]) {
    this.k.push(key); this.v.push(val);
    let i = this.k.length - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (this.k[p] <= this.k[i]) break; this.sw(i, p); i = p; }
  }
  pop(): number[] | undefined {
    if (!this.k.length) return undefined;
    const top = this.v[0];
    const lk = this.k.pop()!, lv = this.v.pop()!;
    if (this.k.length) {
      this.k[0] = lk; this.v[0] = lv;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1; let s = i;
        if (l < this.k.length && this.k[l] < this.k[s]) s = l;
        if (r < this.k.length && this.k[r] < this.k[s]) s = r;
        if (s === i) break; this.sw(i, s); i = s;
      }
    }
    return top;
  }
  sw(a: number, b: number) { [this.k[a], this.k[b]] = [this.k[b], this.k[a]]; [this.v[a], this.v[b]] = [this.v[b], this.v[a]]; }
}

type Proxy = { n: V3; p: V3 };

/** Seeded random, explicit seed. */
function rng(seed: number) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

/**
 * VSA over the triangles in `active`. k regions. Returns label per triangle (-1 for inactive).
 * Error of triangle t to proxy r: area * |n_t - n_r|^2 + W * area * (n_r . (c_t - p_r))^2 / L^2.
 */
function vsa(info: ReturnType<typeof triInfo>, adj: number[][], active: boolean[], k: number, seed: number, iters = 20, fixed?: Int32Array) {
  const { T, n, c, a } = info;
  const W = Number(process.env.P014_W ?? 40), L = 1; // distance weight, metres
  const err = (t: number, r: Proxy) => {
    const dn = (n[t * 3] - r.n[0]) ** 2 + (n[t * 3 + 1] - r.n[1]) ** 2 + (n[t * 3 + 2] - r.n[2]) ** 2;
    const d = r.n[0] * (c[t * 3] - r.p[0]) + r.n[1] * (c[t * 3 + 1] - r.p[1]) + r.n[2] * (c[t * 3 + 2] - r.p[2]);
    return a[t] * (dn + (W * d * d) / (L * L));
  };
  const proxyOf = (t: number): Proxy => ({ n: [n[t * 3], n[t * 3 + 1], n[t * 3 + 2]], p: [c[t * 3], c[t * 3 + 1], c[t * 3 + 2]] });
  const rand = rng(seed);
  // one seed per crease-bounded patch first, then area-weighted random seeds
  const comp = new Int32Array(T).fill(-1);
  const seeds: number[] = [];
  for (let t = 0; t < T; t++) {
    if (!active[t] || comp[t] >= 0 || (fixed && fixed[t] >= 0)) continue;
    const id = seeds.length; seeds.push(t);
    const st = [t]; comp[t] = id;
    while (st.length) { const x = st.pop()!; for (const y of adj[x]) if (active[y] && comp[y] < 0 && !(fixed && fixed[y] >= 0)) { comp[y] = id; st.push(y); } }
  }
  const act = [...Array(T).keys()].filter((t) => active[t] && !(fixed && fixed[t] >= 0));
  void rand;
  let proxies = seeds.map(proxyOf);
  let label = new Int32Array(T).fill(-1);
  const lloyd = (n_: number) => {
    for (let it = 0; it < n_; it++) {
      label = new Int32Array(T).fill(-1);
      const h = new Heap();
      seeds.forEach((s, r) => { label[s] = r; for (const y of adj[s]) h.push(err(y, proxies[r]), [y, r]); });
      for (let x; (x = h.pop()); ) {
        const [t, r] = x;
        if (label[t] >= 0 || !active[t] || (fixed && fixed[t] >= 0)) continue;
        label[t] = r;
        for (const y of adj[t]) if (label[y] < 0) h.push(err(y, proxies[r]), [y, r]);
      }
      const acc = proxies.map(() => [0, 0, 0, 0, 0, 0, 0]);
      for (const t of act) {
        const r = label[t]; if (r < 0) continue;
        const q = acc[r];
        for (let i = 0; i < 3; i++) { q[i] += a[t] * n[t * 3 + i]; q[3 + i] += a[t] * c[t * 3 + i]; }
        q[6] += a[t];
      }
      proxies = acc.map((q, r) => {
        if (q[6] === 0) return proxies[r];
        const l = Math.hypot(q[0], q[1], q[2]) || 1;
        return { n: [q[0] / l, q[1] / l, q[2] / l] as V3, p: [q[3] / q[6], q[4] / q[6], q[5] / q[6]] as V3 };
      });
      const best = proxies.map(() => [Infinity, -1]);
      for (const t of act) { const r = label[t]; if (r < 0) continue; const e = err(t, proxies[r]); if (e < best[r][0]) best[r] = [e, t]; }
      best.forEach(([, t], r) => { if (t >= 0) seeds[r] = t; });
    }
  };
  // greedy insertion: a new region where a triangle is farthest from its region's plane
  lloyd(3);
  while (seeds.length < k) {
    let worst = -1, wd = -1;
    for (const t of act) {
      const r = label[t]; if (r < 0) continue; const p = proxies[r];
      const d = Math.abs(p.n[0] * (c[t * 3] - p.p[0]) + p.n[1] * (c[t * 3 + 1] - p.p[1]) + p.n[2] * (c[t * 3 + 2] - p.p[2])) + (1 - (n[t * 3] * p.n[0] + n[t * 3 + 1] * p.n[1] + n[t * 3 + 2] * p.n[2]));
      if (d > wd && !seeds.includes(t)) { wd = d; worst = t; }
    }
    if (worst < 0) break;
    seeds.push(worst); proxies.push(proxyOf(worst));
    lloyd(2);
  }
  lloyd(iters);
  return { label, count: seeds.length };
}

// ---------- the whole pipeline ----------

type FacetResult = { mesh: M; facets: number; tris: number; maxArea: number; medArea: number; maxDev: number; volRatio: number; watertight: boolean; ms: number; fallback: number };

const key3 = (P: ArrayLike<number>, i: number) => `${P[i * 3].toFixed(4)},${P[i * 3 + 1].toFixed(4)},${P[i * 3 + 2].toFixed(4)}`;

export function signedVolume(m: M): number {
  const P = m.positions, I = m.indices; let v = 0;
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
    v += (P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c])) / 6;
  }
  return v;
}

/** Closed by position: every edge (vertices compared by position) used exactly twice. */
export function watertight(m: M): boolean {
  const P = m.positions, I = m.indices; const e = new Map<string, number>();
  for (let t = 0; t < I.length; t += 3) for (let q = 0; q < 3; q++) {
    const a = key3(P, I[t + q]), b = key3(P, I[t + ((q + 1) % 3)]);
    if (a === b) continue;
    const k = a < b ? a + "|" + b : b + "|" + a; e.set(k, (e.get(k) ?? 0) + 1);
  }
  for (const v of e.values()) if (v !== 2) return false;
  return true;
}

/** Labels for the whole mesh from VSA on the port half, mirrored to starboard. `override` labels win. */
function facetLabels(dense: M, info: ReturnType<typeof triInfo>, adj: number[][], k: number, seed: number, override?: Int32Array) {
  const { T, c } = info;
  const port = Array.from({ length: T }, (_, t) => c[t * 3] >= -1e-6);
  const fixedPort = override ? Int32Array.from(override, (v, t) => (port[t] ? v : -1)) : undefined;
  const { label: lp, count } = vsa(info, adj, port, Math.max(1, Math.round(k / 2)), seed, 20, fixedPort);
  const label = new Int32Array(T).fill(-1);
  const portKey = new Map<string, number>();
  // mirror key: |x| so both sides round the same way, 2 mm cells
  const mk = (x: number, y: number, z: number) => `${Math.round(Math.abs(x) * 10)},${Math.round(y * 10)},${Math.round(z * 10)}`;
  // nearest port triangle to the mirrored centroid (the diagonals of the two halves run the other way)
  const nearest = (t: number, reach = 0.04): number | undefined => {
    const x = Math.abs(c[t * 3]), y = c[t * 3 + 1], z = c[t * 3 + 2];
    let best: number | undefined, bd = reach; // squared metres
    const gx = Math.round(x * 10), gy = Math.round(y * 10), gz = Math.round(z * 10);
    const R = reach > 0.04 ? 4 : 1;
    for (let i = -R; i <= R; i++) for (let j = -R; j <= R; j++) for (let k = -R; k <= R; k++)
      for (const q of grid.get(`${gx + i},${gy + j},${gz + k}`) ?? []) {
        const d = (c[q * 3] - x) ** 2 + (c[q * 3 + 1] - y) ** 2 + (c[q * 3 + 2] - z) ** 2;
        if (d < bd) { bd = d; best = q; }
      }
    return best;
  };
  const grid = new Map<string, number[]>();
  for (let t = 0; t < T; t++) if (port[t]) {
    label[t] = lp[t] >= 0 ? lp[t] : -1;
    const gk = mk(c[t * 3], c[t * 3 + 1], c[t * 3 + 2]);
    (grid.get(gk) ?? grid.set(gk, []).get(gk)!).push(t);
  }
  const base = count;
  if (process.env.P014_DEBUG) { let un = 0, miss = 0; for (let t = 0; t < T; t++) { if (port[t] && lp[t] < 0) un++; if (!port[t] && nearest(t) === undefined) miss++; } console.log("port unlabeled", un, "starboard without mirror", miss, "of", T); }
  for (let t = 0; t < T; t++) if (!port[t]) {
    const m = nearest(t) ?? nearest(t, 0.16); // 40 cm for the few the first look misses
    if (m !== undefined && label[m] >= 0) label[t] = base + label[m];
  }
  // straighten region borders: a triangle whose neighbours (2 of 3) agree on another label joins them
  for (let pass = 0; pass < 4; pass++)
    for (let t = 0; t < T; t++) {
      const nb = adj[t].map((y) => label[y]);
      for (const l of nb) if (l !== label[t] && l >= 0 && nb.filter((x) => x === l).length >= 2) { label[t] = l; break; }
    }
  // override labels (hand facets) take numbers after the mirrored ones
  const ovBase = 2 * base;
  if (override) for (let t = 0; t < T; t++) if (override[t] >= 0) label[t] = ovBase + override[t];
  // starboard triangles without a mirror (under the port wing): spread neighbour labels, then new regions
  let changed = true;
  while (changed) {
    changed = false;
    for (let t = 0; t < T; t++) if (label[t] < 0) {
      const nb = adj[t].map((y) => label[y]).filter((l) => l >= 0 && l < 2 * base && l >= base);
      if (nb.length) { label[t] = nb[0]; changed = true; }
    }
  }
  let next = ovBase + 100;
  for (let t = 0; t < T; t++) if (label[t] < 0) {
    const st = [t]; label[t] = next;
    while (st.length) { const x = st.pop()!; for (const y of adj[x]) if (label[y] < 0) { label[y] = next; st.push(y); } }
    next++;
  }
  return { label, base };
}

/** Move vertices onto their regions' planes, then let the simplifier drop flat interiors. */
async function rebuild(dense: M, info: ReturnType<typeof triInfo>, label: Int32Array, planesFixed?: Map<number, Proxy>, mirrorBase?: number): Promise<FacetResult> {
  const t0 = performance.now();
  const { T, n, c, a } = info;
  // plane per region (area-weighted normal and centroid), or a stated plane
  const acc = new Map<number, number[]>();
  for (let t = 0; t < T; t++) {
    const q = acc.get(label[t]) ?? acc.set(label[t], [0, 0, 0, 0, 0, 0, 0]).get(label[t])!;
    for (let i = 0; i < 3; i++) { q[i] += a[t] * n[t * 3 + i]; q[3 + i] += a[t] * c[t * 3 + i]; }
    q[6] += a[t];
  }
  const planes = new Map<number, Proxy>();
  for (const [r, q] of acc) {
    const l = Math.hypot(q[0], q[1], q[2]) || 1;
    planes.set(r, planesFixed?.get(r) ?? { n: [q[0] / l, q[1] / l, q[2] / l], p: [q[3] / q[6], q[4] / q[6], q[5] / q[6]] });
  }
  // a mirrored region takes the mirror of its port plane (symmetry), not a fit of its own
  if (mirrorBase !== undefined)
    for (const r of planes.keys())
      if (r >= mirrorBase && r < 2 * mirrorBase && planes.has(r - mirrorBase)) {
        const pl = planes.get(r - mirrorBase)!;
        planes.set(r, { n: [-pl.n[0], pl.n[1], pl.n[2]], p: [-pl.p[0], pl.p[1], pl.p[2]] });
      }
  // regions per vertex position (seam copies share a position and move together)
  const P = dense.positions, I = dense.indices;
  const byPos = new Map<string, { verts: number[]; regions: Set<number> }>();
  for (let t = 0; t < T; t++) for (let q = 0; q < 3; q++) {
    const v = I[t * 3 + q], k = key3(P, v);
    const g = byPos.get(k) ?? byPos.set(k, { verts: [], regions: new Set() }).get(k)!;
    if (!g.verts.includes(v)) g.verts.push(v);
    g.regions.add(label[t]);
  }
  const out = Float32Array.from(P);
  let maxDev = 0;
  const lambda = 0.05;
  let fallback = 0;
  for (const g of byPos.values()) {
    const v0 = g.verts[0];
    const p0 = [P[v0 * 3], P[v0 * 3 + 1], P[v0 * 3 + 2]];
    // minimise sum (n.p - n.q)^2 + lambda |p - p0|^2
    const A = [lambda, 0, 0, 0, lambda, 0, 0, 0, lambda];
    const b = [lambda * p0[0], lambda * p0[1], lambda * p0[2]];
    for (const r of g.regions) {
      const pl = planes.get(r)!; const d = pl.n[0] * pl.p[0] + pl.n[1] * pl.p[1] + pl.n[2] * pl.p[2];
      for (let i = 0; i < 3; i++) { for (let j = 0; j < 3; j++) A[i * 3 + j] += pl.n[i] * pl.n[j]; b[i] += pl.n[i] * d; }
    }
    let p = solve3(A, b);
    // planes nearly parallel make the corner ill-posed: then take the mean of the projections
    if (!(Math.hypot(p[0] - p0[0], p[1] - p0[1], p[2] - p0[2]) < 0.3)) {
      p = [0, 0, 0];
      for (const r of g.regions) {
        const pl = planes.get(r)!;
        const d = pl.n[0] * (p0[0] - pl.p[0]) + pl.n[1] * (p0[1] - pl.p[1]) + pl.n[2] * (p0[2] - pl.p[2]);
        for (let i = 0; i < 3; i++) p[i] += (p0[i] - d * pl.n[i]) / g.regions.size;
      }
      fallback++;
    }
    const dev = Math.hypot(p[0] - p0[0], p[1] - p0[1], p[2] - p0[2]);
    if (dev > maxDev) { maxDev = dev; if (process.env.P014_DEBUG) console.log("dev", dev.toFixed(3), "at", p0.map((x) => x.toFixed(2)).join(","), "regions", [...g.regions].map((r) => r + ":" + planes.get(r)!.n.map((x) => x.toFixed(2)).join("/") + "@" + (acc.get(r)![6]).toFixed(2)).join(" ")); }
    for (const v of g.verts) out.set(p, v * 3);
  }
  const lib = await loadMesh();
  const flat = Uint32Array.from(I);
  const idx = lib.simplify(Float64Array.from(out), flat, 0, 3e-4); // 3e-4 of the extent: about 3 mm
  const mesh = orientOutward({ positions: out, indices: idx }) as M;
  // facet areas by region, from the dense triangles (same planes)
  const areas = [...acc.values()].map((q) => q[6]).sort((x, y) => x - y);
  const volRatio = signedVolume(mesh) / signedVolume(orientOutward(dense) as M);
  return { mesh, facets: acc.size, tris: idx.length / 3, maxArea: areas[areas.length - 1], medArea: areas[areas.length >> 1], maxDev, volRatio, watertight: watertight(mesh), ms: performance.now() - t0, fallback };
}

function solve3(A: number[], b: number[]): number[] {
  const det = (m: number[]) => m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
  const D = det(A);
  const col = (k: number) => { const m = A.slice(); for (let i = 0; i < 3; i++) m[i * 3 + k] = b[i]; return det(m); };
  return [col(0) / D, col(1) / D, col(2) / D];
}

/** The library simplify with crease vertices locked, as the comparison. Called directly: the backend has no lock. */
async function libraryLocked(dense: M, targetTris: number) {
  const { MeshoptSimplifier: S } = await import("meshoptimizer");
  await S.ready;
  const P = dense.positions, I = dense.indices;
  const count = new Map<string, number>();
  for (let v = 0; v < P.length / 3; v++) { const k = key3(P, v); count.set(k, (count.get(k) ?? 0) + 1); }
  const lock = new Uint8Array(P.length / 3);
  for (let v = 0; v < lock.length; v++) if ((count.get(key3(P, v)) ?? 0) > 1) lock[v] = 1; // a seam copy and its twin
  const t0 = performance.now();
  const [idx, error] = S.simplifyWithAttributes(Uint32Array.from(I), Float32Array.from(P), 3, new Float32Array(0), 0, [], lock, targetTris * 3, 1, []);
  const mesh = orientOutward({ positions: P, indices: Uint32Array.from(idx) }) as M;
  const volRatio = signedVolume(mesh) / signedVolume(orientOutward(dense) as M);
  return { mesh, tris: idx.length / 3, error, volRatio, watertight: watertight(mesh), locked: lock.reduce((s, x) => s + x, 0), ms: performance.now() - t0 };
}

/** Hand facets on the nose: four planes, each through three key points, for the first `upTo` metres. */
function noseOverride(info: ReturnType<typeof triInfo>, upTo: number) {
  const { T, n, c } = info;
  const kp = (s: number, side: 1 | -1, name: string) => world(s, sectionKeys(s, side).find((k) => k.name === name)!.p);
  const plane = (A: V3, B: V3, C: V3): Proxy => {
    const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], v = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
    const x = u[1] * v[2] - u[2] * v[1], y = u[2] * v[0] - u[0] * v[2], z = u[0] * v[1] - u[1] * v[0];
    const l = Math.hypot(x, y, z); return { n: [x / l, y / l, z / l], p: A };
  };
  const s0 = 0.35, s1 = upTo;
  // 0 port deck, 1 starboard deck, 2 port side, 3 starboard side
  const planes = [
    plane(kp(s0, 1, "spine"), kp(s1, 1, "chine"), kp(s1, 1, "spine")),
    plane(kp(s0, -1, "spine"), kp(s1, -1, "spine"), kp(s1, -1, "chine")),
    plane(kp(s0, 1, "chine"), kp(s1, 1, "lowChine"), kp(s1, 1, "chine")),
    plane(kp(s0, -1, "chine"), kp(s1, -1, "chine"), kp(s1, -1, "lowChine")),
  ];
  const ov = new Int32Array(T).fill(-1);
  for (let t = 0; t < T; t++) {
    const s = SLICE - c[t * 3 + 2];
    if (s > s1 || s < s0 + 1e-3) continue;
    const ny = -n[t * 3 + 1]; // the dense loft winds inward: outward normal is -n
    if (ny < -0.2) continue; // the belly stays with the clustering
    const port = c[t * 3] >= 0;
    ov[t] = ny > 0.55 ? (port ? 0 : 1) : port ? 2 : 3;
  }
  // plane normals face outward as the triangles do
  return { ov, planes };
}

// ---------- perspective picture ----------

/** Project the mesh through a pinhole camera at (az, el), `dist` metres from the slice centre. */
export function perspective(m: M, az: number, el: number, dist: number): Mesh {
  const A = (az * Math.PI) / 180, E = (el * Math.PI) / 180;
  const f = [Math.sin(A) * Math.cos(E), Math.sin(E), Math.cos(A) * Math.cos(E)];
  const r = norm([f[2], 0, -f[0]]); // up x f
  const u = [f[1] * r[2] - f[2] * r[1], f[2] * r[0] - f[0] * r[2], f[0] * r[1] - f[1] * r[0]];
  const P = m.positions;
  let cx = 0, cy = 0, cz = 0; const nv = P.length / 3;
  for (let i = 0; i < nv; i++) { cx += P[i * 3] / nv; cy += P[i * 3 + 1] / nv; cz += P[i * 3 + 2] / nv; }
  const out = new Float32Array(P.length);
  for (let i = 0; i < nv; i++) {
    const p = [P[i * 3] - cx, P[i * 3 + 1] - cy, P[i * 3 + 2] - cz];
    const x = p[0] * r[0] + p[1] * r[1] + p[2] * r[2];
    const y = p[0] * u[0] + p[1] * u[1] + p[2] * u[2];
    const z = p[0] * f[0] + p[1] * f[1] + p[2] * f[2];
    const k = dist / (dist - z);
    out.set([x * k, y * k, z], i * 3);
  }
  return { positions: out, indices: m.indices };
}
const norm = (v: number[]) => { const l = Math.hypot(v[0], v[1], v[2]); return v.map((x) => x / l); };

async function pictureSheet(studio: Studio, mesh: M, name: string, privateDir: string, az: number, el: number, dist: number) {
  const pics = pictures();
  const crop = pics.targetCrop.split(",").map(Number) as Crop;
  const pm = perspective(mesh, az, el, dist);
  const s = await studio.sheet(pm, { views: ["front"], tile: 900, reference: { file: pics.target, crop, view: "front" } });
  const f = path.join(privateDir, `${name}-perspective.png`);
  fs.writeFileSync(f, s.png);
  return f;
}

if (process.argv[1]?.endsWith("route-c.ts")) {
  const [privateDir, ...evidence] = process.argv.slice(2);
  const CAP = Number(process.env.P014_CAP ?? 0.35); // tip cap: the point cut off 0.35 m back (about 0.3 m wide)
  const az = 40, el = 45, dist = Number(process.env.P014_DIST ?? 16);
  const counts = (process.env.P014_COUNTS ?? "80,150,300").split(",").map(Number);
  const seed = 7;
  const dense = buildSmooth({ cap: CAP }) as M;
  const info = triInfo(dense);
  const adj = adjacency(dense);
  console.log(`dense form: ${info.T} triangles, volume ${signedVolume(orientOutward(dense) as M).toFixed(3)} m3, watertight ${watertight(dense)}`);
  const studio = new Studio();
  const lines: string[] = [];
  for (const k of counts) {
    const t0 = performance.now();
    const { label, base } = facetLabels(dense, info, adj, k, seed);
    const tl = performance.now() - t0;
    const r = await rebuild(dense, info, label, undefined, base);
    const L = await libraryLocked(dense, r.tris);
    lines.push(`C ${k}: ${r.facets} facets, ${r.tris} triangles, facet area max ${r.maxArea.toFixed(2)} m2 median ${r.medArea.toFixed(3)} m2, max deviation ${(r.maxDev * 1000).toFixed(0)} mm, volume ratio ${r.volRatio.toFixed(4)}, watertight ${r.watertight}, ${r.fallback} corners averaged, cluster ${tl.toFixed(0)} ms + rebuild ${r.ms.toFixed(0)} ms`);
    lines.push(`  library locked at ${r.tris}: ${L.tris} triangles (${L.locked} vertices locked), error ${L.error.toFixed(4)} of extent, volume ratio ${L.volRatio.toFixed(4)}, watertight ${L.watertight}, ${L.ms.toFixed(0)} ms`);
    const files = [
      await pictureSheet(studio, r.mesh, `route-c-${k}`, privateDir, az, el, dist),
      await pictureSheet(studio, L.mesh, `library-locked-${k}`, privateDir, az, el, dist),
    ];
    if (k === Number(process.env.P014_FULL ?? 150)) files.push(...(await sheets(studio, r.mesh as Mesh, `route-c-${k}`, { privateDir, evidenceDirs: evidence, angle: `${az}:${el}` })));
    for (const d of evidence) {
      fs.mkdirSync(d, { recursive: true });
      const s = await studio.sheet(r.mesh as Mesh, { views: [`${az}:${el}`, "top", "left", "front", "front_left", "front_right", "back_left", "front_left_low"], tile: 760 });
      fs.writeFileSync(path.join(d, `route-c-${k}-clay.png`), s.png);
      const s2 = await studio.sheet(L.mesh as Mesh, { views: [`${az}:${el}`, "top", "left", "front"], tile: 760 });
      fs.writeFileSync(path.join(d, `library-locked-${k}-clay.png`), s2.png);
    }
    for (const f of files) lines.push("  " + f);
  }
  // local override on the nose, at the middle count
  {
    const k = 150;
    const { ov, planes } = noseOverride(info, 1.6);
    const { label, base } = facetLabels(dense, info, adj, k, seed, ov);
    // labels of the override regions after facetLabels: ovBase + i, find them
    const fixed = new Map<number, Proxy>();
    const ovLabels = new Map<number, number>();
    for (let t = 0; t < info.T; t++) if (ov[t] >= 0) ovLabels.set(ov[t], label[t]);
    for (const [i, l] of ovLabels) fixed.set(l, planes[i]);
    const r = await rebuild(dense, info, label, fixed, base);
    lines.push(`C ${k} with 4 hand facets on the first 1.6 m: ${r.facets} facets, ${r.tris} triangles, max deviation ${(r.maxDev * 1000).toFixed(0)} mm, volume ratio ${r.volRatio.toFixed(4)}, watertight ${r.watertight}`);
    lines.push("  " + (await pictureSheet(studio, r.mesh, `route-c-${k}-hand-nose`, privateDir, az, el, dist)));
    for (const d of evidence) {
      const s = await studio.sheet(r.mesh as Mesh, { views: [`${az}:${el}`, "front_left", "top", "front"], tile: 760 });
      fs.writeFileSync(path.join(d, `route-c-${k}-hand-nose-clay.png`), s.png);
    }
  }
  await studio.close();
  for (const l of lines) console.log(l);
}
