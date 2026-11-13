// P0.14 round E: the hull slice as several bodies, each lofted from its own few straight-sided
// sections, joined by the mesh kernel, then faceted from seeds by our own code. Not product code.
// Run from the worktree root:
//   P014_PICTURES=<list> node docs/plans/3d-replan/handover/P0.14/route-e.ts <outDir> <privateDir> [bodies.json] [settings.json]
// Data: bodies-e.json (bodies) and facets-e.json (runs and camera) beside this file.
// Axes as P0.11: Y up, nose to +Z, port (left) is +X. Metres. s is the distance back from the tip.

import fs from "node:fs";
import path from "node:path";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import {
  MeshKernel,
  makeMesh,
  checkMesh,
} from "../../../../../src/core3d/kernel/mesh/index.ts";
import type { RegionMesh } from "../../../../../src/core3d/kernel/mesh/index.ts";
import { weldMap } from "../../../../../src/core3d/kernel/mesh/validity.ts";
import { monotone, pictures } from "./common.ts";
import type { V3, Crop } from "./common.ts";
import { project } from "./route-d.ts";
import { handCam } from "./route-d2.ts";
import type { Cam } from "./route-d.ts";

// ---------- small vector helpers ----------
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => mul(a, 1 / (len(a) || 1));
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- bodies ----------

export type Body = {
  name: string;
  symmetric?: boolean;
  mirror?: boolean;
  smooth?: boolean;
  along?: "s" | "x";
  stations: number[][];
  shape: [number, number][];
};
export type BodiesFile = {
  bodies: Body[];
  intake?: { s0: number; s1: number; lip: number };
  cut: number;
};

const STEP = 0.1; // ring spacing along the body (m)
const EDGE = 0.06; // dense point spacing around a section (m)

/** One station row interpolated at position a along the body (linear, or monotone cubic when smooth). */
function stationAt(b: Body, a: number): number[] {
  const xs = b.stations.map((r) => r[0]);
  return b.stations[0].map((_, k) => {
    if (k === 0) return a;
    const ys = b.stations.map((r) => r[k]);
    if (b.smooth) return monotone(xs, ys)(a);
    let i = 0;
    while (i < xs.length - 2 && a > xs[i + 1]) i++;
    const t = (a - xs[i]) / (xs[i + 1] - xs[i]);
    return ys[i] + t * (ys[i + 1] - ys[i]);
  });
}

/** Section points (world) of a station row; the half ring for symmetric bodies. */
function sectionPoints(b: Body, r: number[], cut: number): V3[] {
  if (b.along === "x") {
    const [x, sLE, sTE, yc, t] = r;
    return b.shape.map(([f, g]) => [
      x,
      yc + g * t,
      cut - (sLE + f * (sTE - sLE)),
    ]);
  }
  const [s, top, bot, xin, xout] = r;
  return b.shape.map(([f, g]) => [
    xin + f * (xout - xin),
    top + g * (bot - top),
    cut - s,
  ]);
}

/** Dense closed loft of one body: rings every STEP, edges split every EDGE, caps by concentric rings. */
export function loft(b: Body, cut: number): { pos: number[]; tri: number[] } {
  const a0 = b.stations[0][0],
    a1 = b.stations[b.stations.length - 1][0];
  const at: number[] = [];
  const n = Math.max(1, Math.ceil((a1 - a0) / STEP));
  for (let i = 0; i <= n; i++) at.push(a0 + ((a1 - a0) * i) / n);
  const raw = at.map((a) => sectionPoints(b, stationAt(b, a), cut));
  const closedShape = !b.symmetric;
  const segs = closedShape ? b.shape.length : b.shape.length - 1;
  const cnt: number[] = [];
  for (let j = 0; j < segs; j++) {
    let m = 1;
    for (const ring of raw)
      m = Math.max(
        m,
        Math.ceil(len(sub(ring[(j + 1) % ring.length], ring[j])) / EDGE),
      );
    cnt.push(m);
  }
  const rings: V3[][] = raw.map((ring) => {
    const out: V3[] = [];
    for (let j = 0; j < segs; j++) {
      const p = ring[j],
        q = ring[(j + 1) % ring.length];
      for (let k = 0; k < cnt[j]; k++)
        out.push(add(p, mul(sub(q, p), k / cnt[j])));
    }
    if (!closedShape) {
      out.push(ring[ring.length - 1]);
      // mirror the half (without its two centre points) to close the ring
      const half = out
        .slice(1, -1)
        .reverse()
        .map((p): V3 => [-p[0], p[1], p[2]]);
      out.push(...half);
    }
    return out;
  });
  const pos: number[] = [];
  const tri: number[] = [];
  const addP = (p: V3) => (pos.push(...p), pos.length / 3 - 1);
  const idx = rings.map((r) => r.map(addP));
  const R = idx[0].length;
  for (let i = 0; i + 1 < idx.length; i++)
    for (let j = 0; j < R; j++) {
      const a = idx[i][j],
        b2 = idx[i][(j + 1) % R],
        c = idx[i + 1][(j + 1) % R],
        d = idx[i + 1][j];
      tri.push(a, b2, c, a, c, d);
    }
  // caps: concentric rings to the centroid
  const cap = (ring: V3[], ids: number[], flip: boolean) => {
    const c = mul(
      ring.reduce((s, p) => add(s, p), [0, 0, 0] as V3),
      1 / ring.length,
    );
    let prev = ids;
    for (const k of [0.75, 0.5, 0.25]) {
      const nx = ring.map((p) => addP(add(c, mul(sub(p, c), k))));
      for (let j = 0; j < R; j++) {
        const a = prev[j],
          b2 = prev[(j + 1) % R],
          cc = nx[(j + 1) % R],
          d = nx[j];
        if (flip) tri.push(a, cc, b2, a, d, cc);
        else tri.push(a, b2, cc, a, cc, d);
      }
      prev = nx;
    }
    const ci = addP(c);
    for (let j = 0; j < R; j++)
      flip
        ? tri.push(prev[j], ci, prev[(j + 1) % R])
        : tri.push(prev[j], prev[(j + 1) % R], ci);
  };
  cap(rings[0], idx[0], true);
  cap(rings[rings.length - 1], idx[idx.length - 1], false);
  // outward winding by signed volume
  let vol = 0;
  for (let t = 0; t < tri.length; t += 3) {
    const p = (i: number): V3 => [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]];
    vol += dot(p(tri[t]), cross(p(tri[t + 1]), p(tri[t + 2])));
  }
  if (vol < 0)
    for (let t = 0; t < tri.length; t += 3)
      [tri[t + 1], tri[t + 2]] = [tri[t + 2], tri[t + 1]];
  return { pos, tri };
}

const mirrorX = (m: RegionMesh, name: string): RegionMesh => {
  const p = Float64Array.from(m.positions);
  for (let i = 0; i < p.length; i += 3) p[i] = -p[i];
  const t = Uint32Array.from(m.triangles);
  for (let i = 0; i < t.length; i += 3)
    [t[i + 1], t[i + 2]] = [t[i + 2], t[i + 1]];
  return makeMesh({
    positions: p,
    triangles: t,
    region: m.region,
    regionNames: m.regions.map(() => name),
  });
};

/** The dense form: every body lofted, the intake mouth cut, then one union. */
export function denseForm(
  k: MeshKernel,
  f: BodiesFile,
): { mesh: RegionMesh; parts: Record<string, RegionMesh> } {
  const list: RegionMesh[] = [];
  const parts: Record<string, RegionMesh> = {};
  for (const b of f.bodies) {
    const l = loft(b, f.cut);
    let m = makeMesh({
      positions: l.pos,
      triangles: l.tri,
      regionNames: [`${b.name}:port`],
    });
    if (b.name === "shoulder" && f.intake) {
      // the intake mouth: a recess into the shoulder's front face, leaving a lip of the stated width
      const r0 = stationAt(b, f.intake.s0 + 0.1),
        lip = f.intake.lip;
      const box = k.box(
        "intake",
        [r0[3] + 0.04, r0[2] + lip, f.cut - f.intake.s1],
        [r0[4] - lip, r0[1] - lip, f.cut - f.intake.s0 + 0.2],
        "mouth",
      );
      m = k.difference(m, box, "shoulder");
      m = makeMesh({
        positions: m.positions,
        triangles: m.triangles,
        regionNames: m.regions.map(() => "shoulder:port"),
        region: m.region,
      });
    }
    parts[b.name] = m;
    list.push(m);
    if (b.mirror) list.push(mirrorX(m, `${b.name}:starboard`));
  }
  const mesh = k.combineMany("union", list, "slice");
  return { mesh, parts };
}

// ---------- facets from seeds ----------

export type FacetOptions = {
  /** Facet size in metres: the spacing of the seed points. */
  size: number;
  /** Size per region name prefix (body), overriding `size`. */
  sizeByRegion?: Record<string, number>;
  /** 0 = even spacing, 1 = spacing varies from half to double. */
  uneven: number;
  /** Dense edges whose face angle is over this are kept creases (degrees). */
  creaseDegrees: number;
  /** Largest distance (m) a kept crease may be cut by a facet edge before a corner is added. */
  creaseTolerance: number;
  /** Triangles under this angle (degrees) are removed by merging their short edge. */
  minAngle: number;
  seed: number;
};

type Half = { P: V3[]; T: number[]; reg: number[]; cap: boolean[] };

/** Weld a region mesh into shared vertices. */
function welded(m: RegionMesh): { P: V3[]; T: number[]; reg: number[] } {
  const w = weldMap(m);
  const map = new Map<number, number>();
  const P: V3[] = [];
  for (let v = 0; v < w.length; v++)
    if (!map.has(w[v])) {
      map.set(w[v], P.length);
      P.push([
        m.positions[w[v] * 3],
        m.positions[w[v] * 3 + 1],
        m.positions[w[v] * 3 + 2],
      ]);
    }
  const T: number[] = [];
  const reg: number[] = [];
  for (let t = 0; t < m.triangles.length / 3; t++) {
    const a = map.get(w[m.triangles[t * 3]])!,
      b = map.get(w[m.triangles[t * 3 + 1]])!,
      c = map.get(w[m.triangles[t * 3 + 2]])!;
    if (a === b || b === c || a === c) continue;
    T.push(a, b, c);
    reg.push(m.region[t]);
  }
  return { P, T, reg };
}

export type FacetResult = {
  P: V3[];
  T: number[];
  group: number[];
  crease: Uint8Array;
  facets: number;
  report: Record<string, number | string | boolean>;
};

/**
 * Facets from seeds on a closed dense mesh, symmetric about x = 0.
 * Seeds are spread on the port half at the stated size and unevenness (more along kept creases);
 * each seed's group grows over the dense triangles by distance along the surface without crossing a
 * kept crease; points where three or more groups meet become corners; each group's corners in order
 * make its polygon, cut into triangles by best-angle ear clipping. The half is mirrored and joined.
 */
export function seedFacets(
  k: MeshKernel,
  dense: RegionMesh,
  o: FacetOptions,
): FacetResult {
  const t0 = performance.now();
  const halves = k.split(dense, [1, 0, 0], 0, "half");
  const half = halves[0]!;
  const W = welded(half);
  const capR = new Set(
    half.regions
      .map((r, i) => (r.name.endsWith(":cut") ? i : -1))
      .filter((i) => i >= 0),
  );
  const H: Half = {
    P: W.P,
    T: W.T,
    reg: W.reg,
    cap: W.reg.map((r) => capR.has(r)),
  };
  const nT = H.T.length / 3,
    nV = H.P.length;
  const vt = (t: number, e: number) => H.T[t * 3 + (e % 3)];
  // neighbours, normals, centroids
  const nb = new Int32Array(nT * 3).fill(-1);
  const em = new Map<number, number>();
  for (let t = 0; t < nT; t++)
    for (let e = 0; e < 3; e++) {
      const a = vt(t, e),
        b = vt(t, e + 1);
      const key = Math.min(a, b) * nV + Math.max(a, b);
      const o2 = em.get(key);
      if (o2 === undefined) em.set(key, t * 3 + e);
      else {
        nb[t * 3 + e] = Math.floor(o2 / 3);
        nb[o2] = t;
      }
    }
  const N: V3[] = [],
    C: V3[] = [],
    A: number[] = [];
  for (let t = 0; t < nT; t++) {
    const p = H.P[vt(t, 0)],
      q = H.P[vt(t, 1)],
      r = H.P[vt(t, 2)];
    const c = cross(sub(q, p), sub(r, p));
    N.push(norm(c));
    A.push(len(c) / 2);
    C.push(mul(add(add(p, q), r), 1 / 3));
  }
  const cosC = Math.cos((o.creaseDegrees * Math.PI) / 180);
  const creaseE = new Uint8Array(nT * 3);
  const creaseV = new Uint8Array(nV);
  for (let t = 0; t < nT; t++)
    for (let e = 0; e < 3; e++) {
      const u = nb[t * 3 + e];
      if (u < 0 || dot(N[t], N[u]) < cosC || H.cap[t] !== H.cap[u]) {
        creaseE[t * 3 + e] = 1;
        creaseV[vt(t, e)] = creaseV[vt(t, e + 1)] = 1;
      }
    }
  const sizeAt = (t: number) => {
    const name = half.regions[H.reg[t]]?.name ?? "";
    for (const [k2, v] of Object.entries(o.sizeByRegion ?? {}))
      if (name.startsWith(k2 + ":")) return v;
    return o.size;
  };
  // seeds by dart throwing over a grid
  const rand = rng(o.seed);
  const order = [...Array(nT).keys()].filter((t) => !H.cap[t]);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const nearCrease = (t: number) =>
    creaseV[vt(t, 0)] || creaseV[vt(t, 1)] || creaseV[vt(t, 2)];
  const cell = o.size * 2;
  const grid = new Map<string, number[]>();
  const gk = (p: V3) =>
    `${Math.floor(p[0] / cell)},${Math.floor(p[1] / cell)},${Math.floor(p[2] / cell)}`;
  const seeds: number[] = [];
  for (const t of order) {
    let r = sizeAt(t) * Math.exp(o.uneven * Math.LN2 * (2 * rand() - 1));
    if (nearCrease(t)) r *= 0.6;
    r = Math.min(r, cell);
    const p = C[t];
    let ok = true;
    const [gx, gy, gz] = gk(p).split(",").map(Number);
    for (let dx = -1; dx <= 1 && ok; dx++)
      for (let dy = -1; dy <= 1 && ok; dy++)
        for (let dz = -1; dz <= 1 && ok; dz++)
          for (const s of grid.get(`${gx + dx},${gy + dy},${gz + dz}`) ?? [])
            if (len(sub(C[s], p)) < r) {
              ok = false;
              break;
            }
    if (!ok) continue;
    seeds.push(t);
    const key = gk(p);
    (grid.get(key) ?? grid.set(key, []).get(key)!).push(t);
  }
  // multi-source flood by distance along the surface; groups never cross a kept crease
  const group = new Int32Array(nT);
  const dist = new Float64Array(nT);
  const flood = () => {
    group.fill(-1);
    dist.fill(Infinity);
    const heap: [number, number][] = [];
    const push = (d: number, t: number) => {
      heap.push([d, t]);
      let i = heap.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heap[p][0] <= heap[i][0]) break;
        [heap[p], heap[i]] = [heap[i], heap[p]];
        i = p;
      }
    };
    const pop = () => {
      const top = heap[0];
      const last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        let i = 0;
        for (;;) {
          const l = 2 * i + 1,
            r = l + 1;
          let m = i;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === i) break;
          [heap[m], heap[i]] = [heap[i], heap[m]];
          i = m;
        }
      }
      return top;
    };
    for (let t = 0; t < nT; t++) if (H.cap[t]) group[t] = 0;
    const run = (list: number[], g0: number) => {
      list.forEach((t, i) => {
        if (group[t] >= 0 && group[t] !== 0 && dist[t] === 0) return;
        dist[t] = 0;
        group[t] = g0 + i;
        push(0, t);
      });
      while (heap.length) {
        const [d, t] = pop();
        if (d > dist[t]) continue;
        for (let e = 0; e < 3; e++) {
          const u = nb[t * 3 + e];
          if (u < 0 || creaseE[t * 3 + e] || H.cap[u]) continue;
          const nd = d + len(sub(C[u], C[t]));
          if (nd < dist[u]) {
            dist[u] = nd;
            group[u] = group[t];
            push(nd, u);
          }
        }
      }
    };
    run(seeds, 1);
    // patches no seed reached get a seed of their own
    for (let t = 0; t < nT; t++)
      if (group[t] < 0) {
        seeds.push(t);
        run([t], seeds.length);
      }
  };
  flood();

  // corners and loops, with repair passes
  const forced = new Set<number>();
  let loops = new Map<number, number[]>();
  let corner = new Uint8Array(nV);
  let passes = 0;
  for (; passes < 60; passes++) {
    const vg = new Map<number, Set<number>>();
    for (let t = 0; t < nT; t++)
      for (let e = 0; e < 3; e++) {
        const v = vt(t, e);
        (vg.get(v) ?? vg.set(v, new Set()).get(v)!).add(group[t]);
      }
    corner = new Uint8Array(nV);
    for (const [v, s] of vg) if (s.size >= 3 || forced.has(v)) corner[v] = 1;
    // boundary loops per group
    const nexts = new Map<number, Map<number, number>>();
    const bad = new Set<number>();
    for (let t = 0; t < nT; t++)
      for (let e = 0; e < 3; e++) {
        const u = nb[t * 3 + e];
        if (u >= 0 && group[u] === group[t]) continue;
        const g = group[t];
        const m = nexts.get(g) ?? nexts.set(g, new Map()).get(g)!;
        if (m.has(vt(t, e))) bad.add(g);
        m.set(vt(t, e), vt(t, e + 1));
      }
    loops = new Map();
    for (const [g, m] of nexts) {
      if (bad.has(g)) continue;
      const start = m.keys().next().value!;
      const loop = [start];
      let v = m.get(start)!;
      while (v !== start && loop.length <= m.size) {
        loop.push(v);
        v = m.get(v)!;
      }
      if (loop.length !== m.size) bad.add(g);
      else loops.set(g, loop);
    }
    bad.delete(0);
    if (bad.size) {
      // a group that is not a disc: one more seed at its farthest triangle, flood again
      for (const g of bad) {
        let far = -1;
        for (let t = 0; t < nT; t++)
          if (group[t] === g && (far < 0 || dist[t] > dist[far])) far = t;
        seeds.push(far);
      }
      flood();
      continue;
    }
    let changed = false;
    for (const [g, loop] of loops) {
      if (g === 0) continue;
      const cs = loop.filter((v) => corner[v]);
      if (cs.length < 3) {
        // too few corners: three spread points of the loop become corners
        for (const f of [0, 1, 2])
          forced.add(loop[Math.floor((f * loop.length) / 3)]);
        changed = true;
        continue;
      }
      // a run along a kept crease is cut by a straight edge: add a corner where it strays too far
      const ci = loop.map((v, i) => (corner[v] ? i : -1)).filter((i) => i >= 0);
      for (let q = 0; q < ci.length; q++) {
        const i0 = ci[q],
          i1 = ci[(q + 1) % ci.length];
        const run: number[] = [];
        for (
          let i = (i0 + 1) % loop.length;
          i !== i1;
          i = (i + 1) % loop.length
        )
          run.push(loop[i]);
        if (!run.length || !run.every((v) => creaseV[v])) continue;
        const a = H.P[loop[i0]],
          b = H.P[loop[i1]];
        const ab = sub(b, a),
          L = len(ab) || 1;
        let worst = 0,
          wv = -1;
        for (const v of run) {
          const d = len(cross(sub(H.P[v], a), ab)) / L;
          if (d > worst) {
            worst = d;
            wv = v;
          }
        }
        if (worst > o.creaseTolerance) {
          forced.add(wv);
          changed = true;
        }
      }
    }
    if (!changed) break;
  }

  // polygons to triangles
  const out = new Map<number, number>();
  const OP: V3[] = [];
  const OC: number[] = [];
  const oid = (v: number) => {
    let i = out.get(v);
    if (i === undefined) {
      i = OP.length;
      out.set(v, i);
      OP.push(H.P[v]);
      OC.push(creaseV[v] || Math.abs(H.P[v][0]) < 1e-4 ? 1 : 0);
    }
    return i;
  };
  const OT: number[] = [];
  const OG: number[] = [];
  for (const [g, loop] of loops) {
    if (g === 0) continue;
    const poly = loop.filter((v) => corner[v]).map(oid);
    for (const tr of earClip(poly.map((i) => OP[i]))) {
      OT.push(poly[tr[0]], poly[tr[1]], poly[tr[2]]);
      OG.push(g);
    }
  }
  const crease = Uint8Array.from(OC);
  const removed = collapseSlivers(OP, OT, OG, crease, o.minAngle);
  // mirror and join along the plane
  const full = mirrorJoin(OP, OT, OG, crease);
  const ms = performance.now() - t0;
  return {
    ...full,
    facets: new Set(OG).size * 2,
    report: {
      seeds: seeds.length,
      passes,
      forcedCorners: forced.size,
      slivers: removed,
      ms: Math.round(ms),
    },
  };
}

/** Best-angle ear clipping of a polygon in 3D (projected on its Newell plane). */
export function earClip(P: V3[]): [number, number, number][] {
  const n0 = P.length;
  if (n0 < 3) return [];
  let Nn: V3 = [0, 0, 0];
  for (let i = 0; i < n0; i++) {
    const a = P[i],
      b = P[(i + 1) % n0];
    Nn = add(Nn, [
      (a[1] - b[1]) * (a[2] + b[2]),
      (a[2] - b[2]) * (a[0] + b[0]),
      (a[0] - b[0]) * (a[1] + b[1]),
    ]);
  }
  Nn = norm(Nn);
  const ux = norm(
    Math.abs(Nn[0]) < 0.9 ? cross(Nn, [1, 0, 0]) : cross(Nn, [0, 1, 0]),
  );
  const uy = cross(Nn, ux);
  const Q = P.map((p) => [dot(p, ux), dot(p, uy)]);
  const idx = [...Array(n0).keys()];
  const res: [number, number, number][] = [];
  const ang = (a: V3, b: V3, c: V3) => {
    const u = norm(sub(b, a)),
      v = norm(sub(c, a));
    return Math.acos(Math.max(-1, Math.min(1, dot(u, v))));
  };
  const minAng = (a: number, b: number, c: number) =>
    Math.min(
      ang(P[a], P[b], P[c]),
      ang(P[b], P[c], P[a]),
      ang(P[c], P[a], P[b]),
    );
  const cr2 = (a: number, b: number, c: number) =>
    (Q[b][0] - Q[a][0]) * (Q[c][1] - Q[a][1]) -
    (Q[b][1] - Q[a][1]) * (Q[c][0] - Q[a][0]);
  while (idx.length > 3) {
    let best = -1,
      bs = -1,
      fb = -1,
      fs = -1;
    for (let i = 0; i < idx.length; i++) {
      const a = idx[(i + idx.length - 1) % idx.length],
        b = idx[i],
        c = idx[(i + 1) % idx.length];
      const s = minAng(a, b, c);
      if (s > fs) {
        fs = s;
        fb = i;
      }
      if (cr2(a, b, c) <= 0) continue;
      let inside = false;
      for (const j of idx) {
        if (j === a || j === b || j === c) continue;
        if (cr2(a, b, j) > 0 && cr2(b, c, j) > 0 && cr2(c, a, j) > 0) {
          inside = true;
          break;
        }
      }
      if (!inside && s > bs) {
        bs = s;
        best = i;
      }
    }
    const i = best >= 0 ? best : fb;
    res.push([
      idx[(i + idx.length - 1) % idx.length],
      idx[i],
      idx[(i + 1) % idx.length],
    ]);
    idx.splice(i, 1);
  }
  res.push([idx[0], idx[1], idx[2]]);
  return res;
}

function triAngles(P: V3[], a: number, b: number, c: number): number {
  const f = (p: V3, q: V3, r: V3) =>
    Math.acos(Math.max(-1, Math.min(1, dot(norm(sub(q, p)), norm(sub(r, p))))));
  return Math.min(
    f(P[a], P[b], P[c]),
    f(P[b], P[c], P[a]),
    f(P[c], P[a], P[b]),
  );
}

/** Remove triangles under the angle by merging their short edge; a vertex on a kept crease never moves. */
function collapseSlivers(
  P: V3[],
  T: number[],
  G: number[],
  crease: Uint8Array,
  minDeg: number,
): number {
  const lim = (minDeg * Math.PI) / 180;
  let removed = 0;
  for (let pass = 0; pass < 20; pass++) {
    let any = false;
    const vtris = new Map<number, number[]>();
    T.forEach((v, i) => {
      if (v >= 0)
        (vtris.get(v) ?? vtris.set(v, []).get(v)!).push(Math.floor(i / 3));
    });
    for (let t = 0; t < T.length / 3; t++) {
      if (T[t * 3] < 0) continue;
      const [a, b, c] = [T[t * 3], T[t * 3 + 1], T[t * 3 + 2]];
      if (triAngles(P, a, b, c) >= lim) continue;
      const es: [number, number][] = [
        [a, b],
        [b, c],
        [c, a],
      ];
      es.sort(
        (x, y) => len(sub(P[x[0]], P[x[1]])) - len(sub(P[y[0]], P[y[1]])),
      );
      for (const [x, y] of es) {
        for (const [from, to] of [
          [x, y],
          [y, x],
        ]) {
          // a vertex on a kept crease moves only along it (onto another crease vertex), and one on the
          // symmetry plane only onto the plane
          if (
            crease[from] &&
            (!crease[to] || pass < 3 || len(sub(P[from], P[to])) > 0.12)
          )
            continue;
          if (Math.abs(P[from][0]) < 1e-4 && Math.abs(P[to][0]) >= 1e-4)
            continue;
          const tf = (vtris.get(from) ?? []).filter((u) => T[u * 3] >= 0);
          const nbr = (v: number) =>
            new Set(
              (vtris.get(v) ?? [])
                .filter((u) => T[u * 3] >= 0)
                .flatMap((u) => [T[u * 3], T[u * 3 + 1], T[u * 3 + 2]]),
            );
          const nf = nbr(from),
            nt = nbr(to);
          let common = 0;
          for (const v of nf) if (v !== from && v !== to && nt.has(v)) common++;
          if (common !== 2) continue;
          // no flipped or new sliver triangles
          let okk = true;
          for (const u of tf) {
            const tri = [T[u * 3], T[u * 3 + 1], T[u * 3 + 2]];
            if (tri.includes(to)) continue;
            const nn = tri.map((v) => (v === from ? to : v));
            const n0 = cross(
              sub(P[tri[1]], P[tri[0]]),
              sub(P[tri[2]], P[tri[0]]),
            );
            const n1 = cross(sub(P[nn[1]], P[nn[0]]), sub(P[nn[2]], P[nn[0]]));
            if (dot(norm(n0), norm(n1)) < 0.5) {
              okk = false;
              break;
            }
          }
          if (!okk) continue;
          for (const u of tf) {
            const tri = [T[u * 3], T[u * 3 + 1], T[u * 3 + 2]];
            if (tri.includes(to)) {
              T[u * 3] = T[u * 3 + 1] = T[u * 3 + 2] = -1;
              removed++;
              continue;
            }
            for (let e = 0; e < 3; e++)
              if (T[u * 3 + e] === from) T[u * 3 + e] = to;
            (vtris.get(to) ?? vtris.set(to, []).get(to)!).push(u);
          }
          vtris.set(from, []);
          any = true;
          break;
        }
        if (T[t * 3] < 0 || any) break;
      }
    }
    if (!any && pass >= 3) break;
  }
  // compact
  const keepT: number[] = [],
    keepG: number[] = [];
  for (let t = 0; t < T.length / 3; t++)
    if (T[t * 3] >= 0) {
      keepT.push(T[t * 3], T[t * 3 + 1], T[t * 3 + 2]);
      keepG.push(G[t]);
    }
  T.splice(0, T.length, ...keepT);
  G.splice(0, G.length, ...keepG);
  return removed;
}

function mirrorJoin(P: V3[], T: number[], G: number[], crease: Uint8Array) {
  const used = new Set(T);
  const map = new Map<number, number>();
  const FP: V3[] = [];
  const FC: number[] = [];
  for (const v of used) {
    map.set(v, FP.length);
    FP.push(P[v]);
    FC.push(crease[v]);
  }
  const mir = new Map<number, number>();
  for (const v of used) {
    if (Math.abs(P[v][0]) < 1e-4) {
      mir.set(v, map.get(v)!);
      FP[map.get(v)!] = [0, P[v][1], P[v][2]];
      continue;
    }
    mir.set(v, FP.length);
    FP.push([-P[v][0], P[v][1], P[v][2]]);
    FC.push(crease[v]);
  }
  const FT: number[] = [],
    FG: number[] = [];
  for (let t = 0; t < T.length; t += 3) {
    FT.push(map.get(T[t])!, map.get(T[t + 1])!, map.get(T[t + 2])!);
    FG.push(G[t / 3]);
  }
  for (let t = 0; t < T.length; t += 3) {
    FT.push(mir.get(T[t])!, mir.get(T[t + 2])!, mir.get(T[t + 1])!);
    FG.push(-G[t / 3]);
  }
  return { P: FP, T: FT, group: FG, crease: Uint8Array.from(FC) };
}

// ---------- nose override ----------

/**
 * Replace everything ahead of station sBack by four stated flat facets (top, port, bottom, starboard)
 * around a small flat cap of the stated half width and height. Closure is kept: the facets are built
 * on the open border the removal leaves.
 */
export function noseOverride(
  r: FacetResult,
  cut: number,
  sBack: number,
  cap: { hw: number; top: number; bot: number },
) {
  const { P, T, group } = r;
  const zLim = cut - sBack;
  const keepT: number[] = [],
    keepG: number[] = [];
  for (let t = 0; t < T.length; t += 3) {
    if (P[T[t]][2] > zLim && P[T[t + 1]][2] > zLim && P[T[t + 2]][2] > zLim)
      continue;
    keepT.push(T[t], T[t + 1], T[t + 2]);
    keepG.push(group[t / 3]);
  }
  // open border: directed edges without a twin
  const has = new Set<string>();
  for (let t = 0; t < keepT.length; t += 3)
    for (let e = 0; e < 3; e++)
      has.add(`${keepT[t + e]},${keepT[t + ((e + 1) % 3)]}`);
  const next = new Map<number, number>();
  for (let t = 0; t < keepT.length; t += 3)
    for (let e = 0; e < 3; e++) {
      const a = keepT[t + e],
        b = keepT[t + ((e + 1) % 3)];
      if (!has.has(`${b},${a}`)) next.set(b, a); // border walked the other way round (the hole's own order)
    }
  const start = next.keys().next().value!;
  const loop = [start];
  for (
    let v = next.get(start)!;
    v !== start && loop.length <= next.size;
    v = next.get(v)!
  )
    loop.push(v);
  if (loop.length !== next.size)
    throw new Error(
      `nose override: open border is ${next.size} edges in more than one loop`,
    );
  // sectors by angle around the axis at the border's centre
  const cy = loop.reduce((s, v) => s + P[v][1], 0) / loop.length;
  const angOf = (v: number) => Math.atan2(P[v][1] - cy, P[v][0]);
  const bounds = [
    Math.PI / 4,
    (3 * Math.PI) / 4,
    (-3 * Math.PI) / 4,
    -Math.PI / 4,
  ]; // top | stb | bottom | port
  const pick = bounds.map((b) => {
    let best = 0,
      bd = Infinity;
    loop.forEach((v, i) => {
      const d = Math.abs(
        Math.atan2(Math.sin(angOf(v) - b), Math.cos(angOf(v) - b)),
      );
      if (d < bd) {
        bd = d;
        best = i;
      }
    });
    return best;
  });
  const z = cut;
  const NP = P.slice();
  const capPts: V3[] = [
    [cap.hw, cap.top, z],
    [-cap.hw, cap.top, z],
    [-cap.hw, cap.bot, z],
    [cap.hw, cap.bot, z],
  ]; // at the bounds' angles
  const capIdx = capPts.map((p) => (NP.push(p), NP.length - 1));
  const NT = keepT.slice(),
    NG = keepG.slice();
  let gid = 1e6;
  const emit = (poly: number[]) => {
    // flat facet: move the border's inner points onto the plane of the facet's ends and cap corners
    const ends = [
      poly[0],
      poly[poly.length - 1],
      ...poly.filter((v) => capIdx.includes(v)),
    ];
    const c = mul(
      ends.reduce((s, v) => add(s, NP[v]), [0, 0, 0] as V3),
      1 / ends.length,
    );
    let nn: V3 = [0, 0, 0];
    for (let i = 0; i < poly.length; i++) {
      const a = NP[poly[i]],
        b = NP[poly[(i + 1) % poly.length]];
      nn = add(nn, [
        (a[1] - b[1]) * (a[2] + b[2]),
        (a[2] - b[2]) * (a[0] + b[0]),
        (a[0] - b[0]) * (a[1] + b[1]),
      ]);
    }
    nn = norm(nn);
    for (const v of poly.slice(1, -1))
      if (!capIdx.includes(v))
        NP[v] = sub(NP[v], mul(nn, dot(sub(NP[v], c), nn)));
    const tris = earClip(poly.map((v) => NP[v]));
    for (const t of tris) {
      NT.push(poly[t[0]], poly[t[1]], poly[t[2]]);
      NG.push(gid);
    }
    gid++;
  };
  // walk the loop between picked border points; each sector joins two cap corners
  const order = [0, 1, 2, 3].sort((a, b) => pick[a] - pick[b]);
  for (let q = 0; q < 4; q++) {
    const s0 = order[q],
      s1 = order[(q + 1) % 4];
    const run: number[] = [];
    for (let i = pick[s0]; ; i = (i + 1) % loop.length) {
      run.push(loop[i]);
      if (i === pick[s1]) break;
    }
    emit([...run, capIdx[s1], capIdx[s0]]);
  }
  // the cap itself
  const capPoly = order.map((i) => capIdx[i]);
  emit(capPoly);
  return {
    P: NP,
    T: NT,
    group: NG,
    crease: r.crease,
    facets: new Set(NG).size,
    report: r.report,
  };
}

// ---------- measures ----------

function closestOnTri(p: V3, a: V3, b: V3, c: V3): number {
  const ab = sub(b, a),
    ac = sub(c, a),
    ap = sub(p, a);
  const d1 = dot(ab, ap),
    d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return len(ap);
  const bp = sub(p, b),
    d3 = dot(ab, bp),
    d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return len(bp);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0)
    return len(sub(p, add(a, mul(ab, d1 / (d1 - d3)))));
  const cp = sub(p, c),
    d5 = dot(ab, cp),
    d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return len(cp);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0)
    return len(sub(p, add(a, mul(ac, d2 / (d2 - d6)))));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0)
    return len(
      sub(p, add(b, mul(sub(c, b), (d4 - d3) / (d4 - d3 + (d5 - d6))))),
    );
  const den = 1 / (va + vb + vc);
  return len(sub(p, add(a, add(mul(ab, vb * den), mul(ac, vc * den)))));
}

const volume = (P: ArrayLike<number> | V3[], T: ArrayLike<number>) => {
  const g = (i: number): V3 =>
    Array.isArray(P) && Array.isArray(P[0])
      ? (P as V3[])[i]
      : [
          (P as ArrayLike<number>)[i * 3],
          (P as ArrayLike<number>)[i * 3 + 1],
          (P as ArrayLike<number>)[i * 3 + 2],
        ];
  let v = 0;
  for (let t = 0; t < T.length; t += 3)
    v += dot(g(T[t]), cross(g(T[t + 1]), g(T[t + 2])));
  return v / 6;
};

export function measure(
  r: { P: V3[]; T: number[]; group: number[] },
  dense: RegionMesh,
  cut: number,
) {
  const { P, T, group } = r;
  const areas = new Map<number, number>();
  let minA = Infinity;
  for (let t = 0; t < T.length; t += 3) {
    const a =
      len(cross(sub(P[T[t + 1]], P[T[t]]), sub(P[T[t + 2]], P[T[t]]))) / 2;
    areas.set(group[t / 3], (areas.get(group[t / 3]) ?? 0) + a);
    minA = Math.min(minA, triAngles(P, T[t], T[t + 1], T[t + 2]));
  }
  const fa = [...areas.values()].sort((a, b) => a - b);
  // deviation: every 3rd dense vertex to the faceted surface (grid of triangle boxes)
  const cell = 0.5;
  const grid = new Map<string, number[]>();
  for (let t = 0; t < T.length; t += 3) {
    const ps = [P[T[t]], P[T[t + 1]], P[T[t + 2]]];
    const lo = [0, 1, 2].map((k) =>
      Math.floor(Math.min(...ps.map((p) => p[k])) / cell),
    );
    const hi = [0, 1, 2].map((k) =>
      Math.floor(Math.max(...ps.map((p) => p[k])) / cell),
    );
    for (let x = lo[0]; x <= hi[0]; x++)
      for (let y = lo[1]; y <= hi[1]; y++)
        for (let z = lo[2]; z <= hi[2]; z++) {
          const k = `${x},${y},${z}`;
          (grid.get(k) ?? grid.set(k, []).get(k)!).push(t);
        }
  }
  let maxDev = 0,
    where = "";
  const D = dense.positions;
  for (let v = 0; v < D.length / 3; v += 3) {
    const p: V3 = [D[v * 3], D[v * 3 + 1], D[v * 3 + 2]];
    let best = Infinity;
    for (let rr = 0; rr <= 2 && best > rr * cell; rr++)
      for (let x = -rr; x <= rr; x++)
        for (let y = -rr; y <= rr; y++)
          for (let z = -rr; z <= rr; z++) {
            if (Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) !== rr)
              continue;
            for (const t of grid.get(
              `${Math.floor(p[0] / cell) + x},${Math.floor(p[1] / cell) + y},${Math.floor(p[2] / cell) + z}`,
            ) ?? [])
              best = Math.min(
                best,
                closestOnTri(p, P[T[t]], P[T[t + 1]], P[T[t + 2]]),
              );
          }
    if (best < Infinity && best > maxDev) {
      maxDev = best;
      where = `x ${p[0].toFixed(2)}, y ${p[1].toFixed(2)}, s ${(cut - p[2]).toFixed(2)} m`;
    }
  }
  const m = makeMesh({ positions: P.flat(), triangles: T });
  const chk = checkMesh(m);
  return {
    facets: areas.size,
    triangles: T.length / 3,
    largest: fa[fa.length - 1],
    median: fa[Math.floor(fa.length / 2)],
    smallest: fa[0],
    minAngle: (minA * 180) / Math.PI,
    maxDev,
    where,
    volRatio: volume(P, T) / volume(dense.positions, dense.triangles),
    valid: chk.ok,
    pieces: chk.pieces,
    message: chk.message,
  };
}

// ---------- pictures ----------

export type Light = {
  key: V3;
  fill: V3;
  keyStrength: number;
  fillStrength: number;
  ambient: number;
};
export const LIGHT: Light = {
  key: [0.55, 0.4, 0.75],
  fill: [-0.6, 0.3, -0.4],
  keyStrength: 0.85,
  fillStrength: 0.15,
  ambient: 0.2,
};

/** Tone 0..1 of a face normal under one key light and a weak fill. */
export function toneOf(n: V3, l: Light = LIGHT): number {
  return Math.min(
    1,
    l.ambient +
      l.keyStrength * Math.max(0, dot(n, norm(l.key))) +
      l.fillStrength * Math.max(0, dot(n, norm(l.fill))),
  );
}

/** Flat-shaded painter render through a pinhole camera, tone per triangle from its normal. */
export function paint(
  P: V3[],
  T: number[],
  cam: Cam,
  w: number,
  h: number,
  edges = false,
  bg = "#2b2f36",
): string {
  const items: { z: number; d: string; c: string }[] = [];
  for (let t = 0; t < T.length; t += 3) {
    const a = P[T[t]],
      b = P[T[t + 1]],
      c = P[T[t + 2]];
    const n = norm(cross(sub(b, a), sub(c, a)));
    if (dot(n, sub(cam.c as V3, a)) <= 0) continue;
    const g = Math.round(18 + 237 * Math.pow(toneOf(n), 1.5));
    const pa = project(cam, a),
      pb = project(cam, b),
      pc = project(cam, c);
    const z =
      len(sub(a, cam.c as V3)) +
      len(sub(b, cam.c as V3)) +
      len(sub(c, cam.c as V3));
    items.push({
      z,
      d: `M${pa[0].toFixed(1)},${pa[1].toFixed(1)}L${pb[0].toFixed(1)},${pb[1].toFixed(1)}L${pc[0].toFixed(1)},${pc[1].toFixed(1)}Z`,
      c: `rgb(${g},${g},${g + 4})`,
    });
  }
  items.sort((x, y) => y.z - x.z);
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="${bg}"/>`;
  for (const it of items)
    svg += `<path d="${it.d}" fill="${it.c}" stroke="${edges ? "#333" : it.c}" stroke-width="${edges ? 0.7 : 0.6}"/>`;
  return svg + "</svg>";
}

/** Near-orthographic camera from far away along (az, el), framing the slice. */
function farCam(
  az: number,
  el: number,
  w: number,
  h: number,
  look: V3,
  extent: number,
): Cam {
  const dist = 400;
  return handCam(
    {
      az,
      el,
      dist,
      fov: (2 * Math.atan(extent / 2 / dist) * 180) / Math.PI,
      look,
      roll: 0,
    },
    w,
    h,
  );
}

// ---------- main ----------

type Run = {
  name: string;
  size: number;
  uneven: number;
  seed: number;
  sizeByRegion?: Record<string, number>;
};
type Settings = {
  creaseDegrees: number;
  creaseTolerance: number;
  minAngle: number;
  runs: Run[];
  sheets: string[];
  middle: string;
  camera: {
    az: number;
    el: number;
    dist: number;
    fov: number;
    look: V3;
    roll: number;
  };
  nose: { sBack: number; hw: number; top: number; bot: number };
};

if (process.argv[1]?.endsWith("route-e.ts")) {
  const [outDir, privateDir, bodiesFile, settingsFile] = process.argv.slice(2);
  const here = import.meta.dirname;
  const bf: BodiesFile = JSON.parse(
    fs.readFileSync(bodiesFile ?? path.join(here, "bodies-e.json"), "utf8"),
  );
  const st: Settings = JSON.parse(
    fs.readFileSync(settingsFile ?? path.join(here, "facets-e.json"), "utf8"),
  );
  const tag = process.env.E_TAG ?? "r1";
  const sharp = (await import("sharp")).default;
  const pics = pictures();
  const k = await MeshKernel.load();
  let t0 = performance.now();
  const { mesh: dense } = denseForm(k, bf);
  console.log(
    `dense form: ${dense.triangles.length / 3} triangles, ${dense.regions.length} regions, valid ${dense.check?.ok ?? checkMesh(dense).ok}, ${(performance.now() - t0).toFixed(0)} ms`,
  );
  fs.mkdirSync(privateDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });
  const meta = await sharp(pics.target).metadata();
  const W = meta.width!,
    Hh = meta.height!;
  const cam = handCam(st.camera, W, Hh);
  const crop = pics.targetCrop.split(",").map(Number) as Crop;
  const ext = { left: crop[0], top: crop[1], width: crop[2], height: crop[3] };
  const ref = await sharp(pics.target).extract(ext).png().toBuffer();
  const svgPng = async (svg: string) =>
    sharp(Buffer.from(svg)).extract(ext).png().toBuffer();
  const asMesh = (r: { P: V3[]; T: number[] }) => ({
    positions: Float32Array.from(r.P.flat()),
    indices: Uint32Array.from(r.T),
  });
  const DP: V3[] = [];
  for (let i = 0; i < dense.positions.length; i += 3)
    DP.push([
      dense.positions[i],
      dense.positions[i + 1],
      dense.positions[i + 2],
    ]);
  const DT = Array.from(dense.triangles);

  // the dense form beside the picture
  const sheetPersp = async (P: V3[], T: number[], file: string) => {
    await sharp({
      create: {
        width: ext.width * 2,
        height: ext.height,
        channels: 3,
        background: "#1d2128",
      },
    })
      .composite([
        { input: ref, left: 0, top: 0 },
        {
          input: await svgPng(paint(P, T, cam, W, Hh)),
          left: ext.width,
          top: 0,
        },
      ])
      .png()
      .toFile(file);
    console.log(`  ${file}`);
  };
  await sheetPersp(
    DP,
    DT,
    path.join(privateDir, `route-e-${tag}-dense-perspective.png`),
  );

  // form check: outline of each body over the top and side views (largest gap per body, px)
  const views = {
    top: { noseX: 22, centreY: 440, ppm: 70.88 },
    side: { noseX: 38, tipY: 456, ppm: 69.49 },
  };
  for (const kv of ["top", "side"] as const) {
    const { data, info } = await sharp(pics[kv])
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const gy = (x: number, y: number) => data[y * info.width + x];
    const vw = views[kv];
    const X = (s: number) => Math.round(vw.noseX + s * vw.ppm);
    const Y = (m: number) =>
      kv === "top"
        ? views.top.centreY - m * vw.ppm
        : views.side.tipY - m * vw.ppm;
    let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${info.width}" height="${info.height}">`;
    const lines: string[] = [];
    for (const b of bf.bodies) {
      if (b.along === "x") continue;
      const a0 = b.stations[0][0],
        a1 = b.stations[b.stations.length - 1][0];
      const rows: {
        lab: string;
        f: (r: number[]) => number;
        check?: (s: number) => boolean;
        dir: number;
      }[] =
        kv === "top"
          ? [
              {
                lab: "outer",
                f: (r) => r[4] * Math.max(...b.shape.map((p) => p[0])),
                dir: 1,
                check: (s) => (b.name === "hood" ? s <= 6.4 : s >= 7.6),
              },
            ]
          : [
              {
                lab: "top",
                f: (r) =>
                  r[1] + Math.min(...b.shape.map((p) => p[1])) * (r[2] - r[1]),
                dir: 1,
                check: (s) => b.name === "hood" && s <= 9.4,
              },
              {
                lab: "bottom",
                f: (r) => r[2],
                dir: -1,
                check: (s) => b.name === "hood" && s <= 4.8,
              },
            ];
      for (const row of rows) {
        const dd: string[] = [];
        let worst = 0,
          at = "";
        for (let s = a0; s <= a1 + 1e-9; s += 0.1) {
          const r = stationAt(b, s);
          const yv = Y(row.f(r));
          dd.push(`${dd.length ? "L" : "M"}${X(s)},${yv.toFixed(1)}`);
          if (!row.check?.(s) || s < 0.4) continue;
          let y = row.dir > 0 ? 1 : info.height - 2;
          if (b.name !== "hood") {
            // a body inside the silhouette: the nearest bright-to-dark step (within 40 px) is its edge
            let bestY = -1;
            for (let d = 0; d <= 40 && bestY < 0; d++)
              for (const yy of [Math.round(yv) - d, Math.round(yv) + d])
                if (gy(X(s), yy) > 60 !== gy(X(s), yy - 1) > 60) {
                  bestY = yy;
                  break;
                }
            if (bestY < 0) continue;
            y = bestY;
          } else
            while (y > 0 && y < info.height - 1 && gy(X(s), y) <= 40)
              y += row.dir;
          if (y <= 0 || y >= info.height - 1) continue;
          if (Math.abs(y - yv) > worst) {
            worst = Math.abs(y - yv);
            at = `s ${s.toFixed(1)}`;
          }
        }
        svg += `<path d="${dd.join("")}" fill="none" stroke="${b.name === "hood" ? "#ff3030" : b.name === "shoulder" ? "#30ff60" : "#30d0ff"}" stroke-width="1.5"/>`;
        if (at)
          lines.push(
            `${b.name} ${row.lab} ${worst.toFixed(0)} px (${(worst / vw.ppm).toFixed(2)} m) at ${at}`,
          );
      }
    }
    // wing leading edge in the top view
    const wing = bf.bodies.find((b) => b.along === "x");
    if (kv === "top" && wing) {
      const [r0, r1] = [
        wing.stations[0],
        wing.stations[wing.stations.length - 1],
      ];
      svg += `<path d="M${X(r0[1])},${Y(r0[0])}L${X(r1[1])},${Y(r1[0])}" stroke="#30d0ff" stroke-width="1.5"/>`;
    }
    svg += "</svg>";
    const out = path.join(privateDir, `route-e-${tag}-form-${kv}.png`);
    await sharp(
      await sharp(pics[kv])
        .composite([{ input: Buffer.from(svg) }])
        .png()
        .toBuffer(),
    )
      .extract({
        left: 0,
        top: kv === "top" ? 250 : 280,
        width: 900,
        height: kv === "top" ? 380 : 320,
      })
      .resize(1800)
      .png()
      .toFile(out);
    console.log(`form ${kv}: ${lines.join("; ")}`);
    console.log(`  ${out}`);
  }

  // facet runs
  const results: Record<string, FacetResult> = {};
  for (const run of st.runs) {
    const r = seedFacets(k, dense, {
      size: run.size,
      sizeByRegion: run.sizeByRegion,
      uneven: run.uneven,
      seed: run.seed,
      creaseDegrees: st.creaseDegrees,
      creaseTolerance: st.creaseTolerance,
      minAngle: st.minAngle,
    });
    const m = measure(r, dense, bf.cut);
    results[run.name] = r;
    console.log(
      `${run.name} (size ${run.size} m, uneven ${run.uneven}, seed ${run.seed}): ${m.facets} facets, ${m.triangles} triangles; area largest ${m.largest.toFixed(2)}, median ${m.median.toFixed(3)}, smallest ${m.smallest.toFixed(4)} m2; smallest angle ${m.minAngle.toFixed(1)} deg; deviation ${(m.maxDev * 1000).toFixed(0)} mm at ${m.where}; volume ratio ${m.volRatio.toFixed(3)}; valid ${m.valid} (${m.message}); ${JSON.stringify(r.report)}`,
    );
  }
  // nose override on the middle run
  const mid = results[st.middle];
  try {
    const nr = noseOverride(mid, bf.cut, st.nose.sBack, st.nose);
    const m = measure(nr, dense, bf.cut);
    results[`${st.middle}-nose`] = nr;
    console.log(
      `${st.middle} with nose override: ${m.facets} facets, ${m.triangles} triangles; smallest angle ${m.minAngle.toFixed(1)} deg; deviation ${(m.maxDev * 1000).toFixed(0)} mm; volume ratio ${m.volRatio.toFixed(3)}; valid ${m.valid} (${m.message})`,
    );
  } catch (e) {
    console.log(`nose override failed: ${(e as Error).message}`);
  }

  // sheets
  for (const name of st.sheets) {
    const r = results[name];
    if (!r) continue;
    await sheetPersp(
      r.P,
      r.T,
      path.join(privateDir, `route-e-${tag}-${name}-perspective.png`),
    );
  }
  // middle: six views with the key light, the real views, clay
  const m6 = results[`${st.middle}-nose`] ?? mid;
  const tile = 600;
  const look: V3 = [0, 0, bf.cut / 2];
  const six = [
    [0, 0],
    [180, 0],
    [90, 0],
    [-90, 0],
    [0.01, 89],
    [0.01, -89],
  ] as const;
  const tiles = await Promise.all(
    six.map(async ([az, el]) =>
      sharp(
        Buffer.from(
          paint(
            m6.P,
            m6.T,
            farCam(az, el, tile, tile, look, 11.5),
            tile,
            tile,
            false,
            "#4d5a6a",
          ),
        ),
      )
        .png()
        .toBuffer(),
    ),
  );
  const f6 = path.join(outDir, `route-e-${tag}-six.png`);
  await sharp({
    create: {
      width: tile * 3,
      height: tile * 2,
      channels: 3,
      background: "#000",
    },
  })
    .composite(
      tiles.map((input, i) => ({
        input,
        left: (i % 3) * tile,
        top: Math.floor(i / 3) * tile,
      })),
    )
    .png()
    .toFile(f6);
  const studio = new Studio();
  const crp = (kk: string): Crop =>
    pics[kk + "Crop"].split(",").map(Number) as Crop;
  const top = await studio.sheet(asMesh(m6), {
    views: ["top"],
    tile: 760,
    reference: {
      file: pics.top,
      crop: crp("top"),
      view: pics.topView ?? "top",
    },
  });
  const side = await studio.sheet(asMesh(m6), {
    views: ["left"],
    tile: 760,
    reference: {
      file: pics.side,
      crop: crp("side"),
      view: pics.sideView ?? "left",
    },
  });
  const clay = await studio.sheet(asMesh(m6), {
    views: [
      "front_left",
      "front_right",
      "top",
      "left",
      "front",
      "front_left_low",
    ],
    tile: 700,
    columns: 3,
  });
  await studio.close();
  const fr = path.join(privateDir, `route-e-${tag}-real-views.png`);
  await sharp({
    create: {
      width: Math.max(top.width, side.width),
      height: top.height + side.height,
      channels: 3,
      background: "#4d6a86",
    },
  })
    .composite([
      { input: Buffer.from(top.png), top: 0, left: 0 },
      { input: Buffer.from(side.png), top: top.height, left: 0 },
    ])
    .png()
    .toFile(fr);
  const fc = path.join(outDir, `route-e-${tag}-clay.png`);
  fs.writeFileSync(fc, clay.png);
  for (const f of [f6, fc]) {
    fs.mkdirSync("C:/dev-overflow/claude-tmp/P0.14/evidence", {
      recursive: true,
    });
    fs.copyFileSync(
      f,
      path.join("C:/dev-overflow/claude-tmp/P0.14/evidence", path.basename(f)),
    );
  }
  console.log(`  ${f6}\n  ${fc}\n  ${fr}`);
  t0 = performance.now();
}
