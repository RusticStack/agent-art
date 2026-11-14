// UV unwrap, our own (technology.md section 2: chart cutting along hard edges, then packing).
//
// Charts: grown from the largest triangle outwards, each triangle laid flat across the edge it
// shares with a placed one (an exact unfold, so every triangle keeps its true shape). A chart
// never crosses a region border, a hard edge or an edge sharper than `angle`. A triangle whose
// far corner would land beside an earlier copy of the same corner (a surface that does not
// unroll: the copies disagree by more than 2 % of its longest edge but less than 3 edges) or that
// would overlap the chart waits for another chart. So flat faces come out undistorted, a round
// band (a cylinder, a cone, a fillet) unrolls into one strip cut once along its length, and a
// doubly curved skin splits into patches whose corners agree within 2 %.
//
// Packing: each chart turned to its smallest box, scaled by its texel density (texels per metre),
// and packed in rows (tallest first) with `margin` texels between charts and half that at the
// border. Deterministic: no random choice anywhere.

import type { RegionMesh } from "../kernel/mesh/types.ts";
import { resolve } from "./select.ts";
import type { Selector } from "./select.ts";
import { topology } from "./topology.ts";
import type { Topology } from "./topology.ts";

export interface UnwrapOptions {
  /** Texels per metre for the whole asset. Without it, the largest density that fits `size`. */
  density?: number;
  /** Atlas side in texels (square). Default: 1024 when no density is given, else the smallest power of two that fits. */
  size?: number;
  /** Texels between charts (half at the atlas border). Default 8. */
  margin?: number;
  /** Charts do not fold across edges sharper than this, degrees. Default 50. */
  angle?: number;
  /** Other densities for some regions, as a factor of the asset density or as texels per metre. */
  regions?: (Selector & { factor?: number; density?: number })[];
  /** Body owners from the recipe (`bodyOwners`), for `body` selectors. */
  owners?: Map<string, string>;
  /** Largest atlas side, texels. Default 8192. */
  maxSize?: number;
}

export interface Chart {
  id: number;
  /** Region index (mesh.regions) of its triangles. */
  region: number;
  triangles: number;
  /** Surface area, m². */
  area: number;
  /** Place in the atlas: x, y, width, height in texels (without margin). */
  box: [number, number, number, number];
  /** Texels per metre asked for this chart. */
  density: number;
  /** Largest stretch of any of its triangles (1 = none). */
  stretch: number;
  /** Times the chart was cut open inside (a round band closed on itself: 1). */
  cuts: number;
}

export interface UVLayout {
  size: number;
  /** Texels per metre of the asset (regions may differ, see charts). */
  density: number;
  margin: number;
  /** Per triangle corner: u, v from 0 to 1, v down (the image's rows; glTF convention). */
  uv: Float32Array;
  /** Per triangle: its chart. */
  chartOf: Uint32Array;
  charts: Chart[];
  /** Region names of the mesh, by index. */
  regionNames: string[];
  stats: {
    charts: number;
    /** Share of the atlas covered by triangles, 0..1. */
    coverage: number;
    /** Measured texels per metre over the charts: smallest and largest (charts over 1 mm²). */
    densityRange: [number, number];
    /** Worst stretch over all triangles and the chart it is in. */
    worstStretch: number;
    worstChart: number;
    ms: number;
  };
}

// ---------- a small binary heap of candidates ----------

class Heap {
  key: number[] = [];
  tri: number[] = [];
  from: number[] = [];
  edge: number[] = [];
  get size() {
    return this.key.length;
  }
  private less(i: number, j: number) {
    return (
      this.key[i] < this.key[j] ||
      (this.key[i] === this.key[j] &&
        (this.tri[i] < this.tri[j] ||
          (this.tri[i] === this.tri[j] && this.from[i] < this.from[j])))
    );
  }
  private swap(i: number, j: number) {
    for (const a of [this.key, this.tri, this.from, this.edge]) {
      const x = a[i];
      a[i] = a[j];
      a[j] = x;
    }
  }
  push(k: number, t: number, f: number, e: number) {
    this.key.push(k);
    this.tri.push(t);
    this.from.push(f);
    this.edge.push(e);
    let i = this.key.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(i, p)) break;
      this.swap(i, p);
      i = p;
    }
  }
  pop(): [number, number, number] {
    const out: [number, number, number] = [
      this.tri[0],
      this.from[0],
      this.edge[0],
    ];
    const last = this.key.length - 1;
    this.swap(0, last);
    this.key.pop();
    this.tri.pop();
    this.from.pop();
    this.edge.pop();
    let i = 0;
    for (;;) {
      const l = i * 2 + 1,
        r = l + 1;
      let s = i;
      if (l < this.key.length && this.less(l, s)) s = l;
      if (r < this.key.length && this.less(r, s)) s = r;
      if (s === i) break;
      this.swap(i, s);
      i = s;
    }
    return out;
  }
}

// ---------- 2D helpers ----------

const area2 = (
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);

/** True when two triangles overlap with positive area (touching edges and corners do not count). */
export function trianglesOverlap(
  a: ArrayLike<number>,
  b: ArrayLike<number>,
  eps: number,
): boolean {
  for (const [p, q] of [
    [a, b],
    [b, a],
  ]) {
    for (let k = 0; k < 3; k++) {
      const x0 = p[k * 2],
        y0 = p[k * 2 + 1];
      const x1 = p[((k + 1) % 3) * 2],
        y1 = p[((k + 1) % 3) * 2 + 1];
      const nx = y0 - y1,
        ny = x1 - x0;
      const l = Math.hypot(nx, ny);
      if (l === 0) continue;
      let pmin = Infinity,
        pmax = -Infinity,
        qmin = Infinity,
        qmax = -Infinity;
      for (let j = 0; j < 3; j++) {
        const s = (p[j * 2] * nx + p[j * 2 + 1] * ny) / l;
        const r = (q[j * 2] * nx + q[j * 2 + 1] * ny) / l;
        if (s < pmin) pmin = s;
        if (s > pmax) pmax = s;
        if (r < qmin) qmin = r;
        if (r > qmax) qmax = r;
      }
      if (pmax <= qmin + eps || qmax <= pmin + eps) return false;
    }
  }
  return true;
}

// ---------- charts ----------

interface ChartBuild {
  region: number;
  tris: number[];
  cuts: number;
}

function growCharts(
  m: RegionMesh,
  topo: Topology,
  angle: number,
): { charts: ChartBuild[]; uvc: Float64Array; chartOf: Int32Array } {
  const T = m.triangles.length / 3;
  const P = m.positions;
  const tr = m.triangles;
  const W = topo.weld;
  const chartOf = new Int32Array(T).fill(-1);
  const uvc = new Float64Array(T * 6);
  const order = Array.from({ length: T }, (_, i) => i).sort(
    (a, b) => topo.area[b] - topo.area[a] || a - b,
  );
  const charts: ChartBuild[] = [];
  const pt = (v: number): [number, number, number] => [
    P[v * 3],
    P[v * 3 + 1],
    P[v * 3 + 2],
  ];
  const longest = (t: number) => {
    let L = 0;
    for (let k = 0; k < 3; k++) {
      const a = pt(tr[t * 3 + k]),
        b = pt(tr[t * 3 + ((k + 1) % 3)]);
      L = Math.max(L, Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]));
    }
    return L;
  };
  const border = (t: number, k: number, q: number) =>
    m.region[t] !== m.region[q] ||
    topo.hard[t * 3 + k] === 1 ||
    Math.abs(topo.dihedral[t * 3 + k]) > angle;

  for (const seed of order) {
    if (chartOf[seed] >= 0) continue;
    const id = charts.length;
    const chart: ChartBuild = { region: m.region[seed], tris: [], cuts: 0 };
    charts.push(chart);
    // copies of each welded corner placed in this chart: flat list of u, v
    const copies = new Map<number, number[]>();
    // grid of placed triangles for the overlap test
    const cell = Math.max(longest(seed), 1e-6);
    const grid = new Map<number, number[]>();
    const cellKey = (i: number, j: number) => (i + 1048576) * 2097152 + j;
    const seen = new Map<number, number>();
    let pass = 0;
    const gridAdd = (t: number) => {
      const c = uvc.subarray(t * 6, t * 6 + 6);
      const i0 = Math.floor(Math.min(c[0], c[2], c[4]) / cell),
        i1 = Math.floor(Math.max(c[0], c[2], c[4]) / cell);
      const j0 = Math.floor(Math.min(c[1], c[3], c[5]) / cell),
        j1 = Math.floor(Math.max(c[1], c[3], c[5]) / cell);
      for (let i = i0; i <= i1; i++)
        for (let j = j0; j <= j1; j++) {
          const k = cellKey(i, j);
          let l = grid.get(k);
          if (!l) grid.set(k, (l = []));
          l.push(t);
        }
    };
    const overlaps = (c: number[], eps: number) => {
      pass++;
      const i0 = Math.floor(Math.min(c[0], c[2], c[4]) / cell),
        i1 = Math.floor(Math.max(c[0], c[2], c[4]) / cell);
      const j0 = Math.floor(Math.min(c[1], c[3], c[5]) / cell),
        j1 = Math.floor(Math.max(c[1], c[3], c[5]) / cell);
      for (let i = i0; i <= i1; i++)
        for (let j = j0; j <= j1; j++) {
          const l = grid.get(cellKey(i, j));
          if (!l) continue;
          for (const q of l) {
            if (seen.get(q) === pass) continue;
            seen.set(q, pass);
            if (trianglesOverlap(c, uvc.subarray(q * 6, q * 6 + 6), eps))
              return true;
          }
        }
      return false;
    };
    const addCopy = (w: number, u: number, v: number) => {
      let l = copies.get(w);
      if (!l) copies.set(w, (l = []));
      for (let i = 0; i < l.length; i += 2)
        if (l[i] === u && l[i + 1] === v) return;
      l.push(u, v);
    };
    const accept = (t: number, heap: Heap) => {
      chartOf[t] = id;
      chart.tris.push(t);
      for (let k = 0; k < 3; k++)
        addCopy(W[tr[t * 3 + k]], uvc[t * 6 + k * 2], uvc[t * 6 + k * 2 + 1]);
      gridAdd(t);
      for (let k = 0; k < 3; k++) {
        const q = topo.nb[t * 3 + k];
        if (q < 0 || chartOf[q] >= 0 || border(t, k, q)) continue;
        heap.push(Math.abs(topo.dihedral[t * 3 + k]), q, t, k);
      }
    };

    // the seed, laid in its own plane along its longest edge (a triangle with two corners at one
    // point still lies flat at its true size)
    {
      let k0 = 0,
        best = -1;
      for (let k = 0; k < 3; k++) {
        const p = pt(tr[seed * 3 + k]),
          q = pt(tr[seed * 3 + ((k + 1) % 3)]);
        const l = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
        if (l > best) {
          best = l;
          k0 = k;
        }
      }
      const k1 = (k0 + 1) % 3,
        k2 = (k0 + 2) % 3;
      const a = pt(tr[seed * 3 + k0]),
        b = pt(tr[seed * 3 + k1]),
        c = pt(tr[seed * 3 + k2]);
      const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const l1 = Math.hypot(e1[0], e1[1], e1[2]);
      if (l1 > 0) for (let i = 0; i < 3; i++) e1[i] /= l1;
      const n = topo.normal.subarray(seed * 3, seed * 3 + 3);
      const e2 = [
        n[1] * e1[2] - n[2] * e1[1],
        n[2] * e1[0] - n[0] * e1[2],
        n[0] * e1[1] - n[1] * e1[0],
      ];
      const ca = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const flat = [
        0,
        0,
        l1,
        0,
        ca[0] * e1[0] + ca[1] * e1[1] + ca[2] * e1[2],
        ca[0] * e2[0] + ca[1] * e2[1] + ca[2] * e2[2],
      ];
      for (const [k, j] of [
        [k0, 0],
        [k1, 1],
        [k2, 2],
      ]) {
        uvc[seed * 6 + k * 2] = flat[j * 2] || 0;
        uvc[seed * 6 + k * 2 + 1] = flat[j * 2 + 1] || 0;
      }
    }
    const heap = new Heap();
    accept(seed, heap);
    while (heap.size) {
      const [t, p, kp] = heap.pop();
      if (chartOf[t] >= 0) continue;
      // corners of t on the shared edge
      const wa = W[tr[p * 3 + kp]],
        wb = W[tr[p * 3 + ((kp + 1) % 3)]];
      let ia = -1,
        ib = -1,
        ic = -1;
      for (let k = 0; k < 3; k++) {
        const w = W[tr[t * 3 + k]];
        if (w === wa && ia < 0) ia = k;
        else if (w === wb && ib < 0) ib = k;
        else ic = k;
      }
      if (ia < 0 || ib < 0 || ic < 0) continue;
      const A = [uvc[p * 6 + kp * 2], uvc[p * 6 + kp * 2 + 1]];
      const kb = (kp + 1) % 3;
      const B = [uvc[p * 6 + kb * 2], uvc[p * 6 + kb * 2 + 1]];
      const a = pt(tr[t * 3 + ia]),
        b = pt(tr[t * 3 + ib]),
        c = pt(tr[t * 3 + ic]);
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const L2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
      if (!(L2 > 0)) continue;
      const ca = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const s = (ca[0] * d[0] + ca[1] * d[1] + ca[2] * d[2]) / L2;
      const h = Math.hypot(
        ca[0] - s * d[0],
        ca[1] - s * d[1],
        ca[2] - s * d[2],
      );
      const D = [B[0] - A[0], B[1] - A[1]];
      const Dl = Math.hypot(D[0], D[1]) || 1;
      const place = (side: number) => [
        A[0] + s * D[0] - (side * h * D[1]) / Dl,
        A[1] + s * D[1] + (side * h * D[0]) / Dl,
      ];
      const corners = new Array<number>(6);
      const put = (k: number, q: number[]) => {
        corners[k * 2] = q[0];
        corners[k * 2 + 1] = q[1];
      };
      put(ia, A);
      put(ib, B);
      let C = place(1);
      put(ic, C);
      if (
        area2(
          corners[0],
          corners[1],
          corners[2],
          corners[3],
          corners[4],
          corners[5],
        ) < 0
      ) {
        C = place(-1);
        put(ic, C);
      }
      // does the far corner agree with an earlier copy of it?
      const L = longest(t);
      const list = copies.get(W[tr[t * 3 + ic]]);
      let cut = false;
      if (list) {
        let best = Infinity,
          bi = -1;
        for (let i = 0; i < list.length; i += 2) {
          const dd = Math.hypot(list[i] - C[0], list[i + 1] - C[1]);
          if (dd < best) {
            best = dd;
            bi = i;
          }
        }
        if (best <= 0.02 * L) put(ic, [list[bi], list[bi + 1]]);
        else if (best < 3 * L) continue;
        else cut = true;
      }
      // overlap test on the triangle shrunk 2 % to its centre: shared edges and a snapped corner
      // do not count, a fold over the chart does
      if (topo.area[t] > 0) {
        const gx = (corners[0] + corners[2] + corners[4]) / 3,
          gy = (corners[1] + corners[3] + corners[5]) / 3;
        const shrunk = corners.map((v, i) =>
          i % 2 ? gy + (v - gy) * 0.98 : gx + (v - gx) * 0.98,
        );
        if (overlaps(shrunk, 1e-9 * L)) continue;
      }
      if (cut) chart.cuts++;
      uvc.set(corners, t * 6);
      accept(t, heap);
    }
  }
  return { charts, uvc, chartOf };
}

// ---------- chart frame: smallest box ----------

function hull(pts: number[][]): number[][] {
  const p = pts
    .slice()
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
    .filter(
      (q, i, all) =>
        i === 0 || q[0] !== all[i - 1][0] || q[1] !== all[i - 1][1],
    );
  if (p.length < 3) return p;
  const cross = (o: number[], a: number[], b: number[]) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: number[][] = [];
  for (const q of p) {
    while (
      lower.length >= 2 &&
      cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0
    )
      lower.pop();
    lower.push(q);
  }
  const upper: number[][] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (
      upper.length >= 2 &&
      cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0
    )
      upper.pop();
    upper.push(q);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/** Turns the chart to its smallest box (wider than tall, read as seen from outside), origin at 0. */
function frameChart(uvc: Float64Array, tris: number[]): [number, number] {
  const pts: number[][] = [];
  for (const t of tris)
    for (let k = 0; k < 3; k++)
      pts.push([uvc[t * 6 + k * 2], uvc[t * 6 + k * 2 + 1]]);
  const h = hull(pts);
  let best = Infinity,
    cos = 1,
    sin = 0;
  for (let i = 0; i < h.length; i++) {
    const a = h[i],
      b = h[(i + 1) % h.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!(l > 0)) continue;
    const c = (b[0] - a[0]) / l,
      s = (b[1] - a[1]) / l;
    let x0 = Infinity,
      x1 = -Infinity,
      y0 = Infinity,
      y1 = -Infinity;
    for (const q of h) {
      const x = q[0] * c + q[1] * s,
        y = -q[0] * s + q[1] * c;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
    const area = (x1 - x0) * (y1 - y0);
    if (area < best - 1e-18) {
      best = area;
      cos = c;
      sin = s;
    }
  }
  let x0 = Infinity,
    x1 = -Infinity,
    y0 = Infinity,
    y1 = -Infinity;
  for (const t of tris)
    for (let k = 0; k < 3; k++) {
      const u = uvc[t * 6 + k * 2],
        v = uvc[t * 6 + k * 2 + 1];
      const x = u * cos + v * sin,
        y = -u * sin + v * cos;
      uvc[t * 6 + k * 2] = x;
      uvc[t * 6 + k * 2 + 1] = y;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  const turn = y1 - y0 > x1 - x0;
  // to image axes (y down): flip v so the chart reads as the surface seen from outside
  for (const t of tris)
    for (let k = 0; k < 3; k++) {
      const x = uvc[t * 6 + k * 2] - x0,
        y = y1 - uvc[t * 6 + k * 2 + 1];
      // a quarter turn keeps the reading: (x, y) -> (y, w - x)
      uvc[t * 6 + k * 2] = turn ? y : x;
      uvc[t * 6 + k * 2 + 1] = turn ? x1 - x0 - x : y;
    }
  return turn ? [y1 - y0, x1 - x0] : [x1 - x0, y1 - y0];
}

/**
 * Largest stretch of a triangle: its shape in the chart against its true shape (1 = none).
 * `texel` is one texel in metres: what is smaller than a texel cannot show stretch and is skipped.
 */
function stretchOf(
  m: RegionMesh,
  uvc: Float64Array,
  t: number,
  texel: number,
): number {
  const P = m.positions;
  const tr = m.triangles;
  const p = [0, 1, 2].map((k) => tr[t * 3 + k] * 3);
  const e1 = [0, 1, 2].map((a) => P[p[1] + a] - P[p[0] + a]);
  const e2 = [0, 1, 2].map((a) => P[p[2] + a] - P[p[0] + a]);
  const l1 = Math.hypot(e1[0], e1[1], e1[2]);
  if (!(l1 > 0)) return 1;
  const edge = (k: number) => {
    const i = p[k],
      j = p[(k + 1) % 3];
    return Math.hypot(P[j] - P[i], P[j + 1] - P[i + 1], P[j + 2] - P[i + 2]);
  };
  if (Math.max(edge(0), edge(1), edge(2)) < texel) return 1;
  const x2 = (e1[0] * e2[0] + e1[1] * e2[1] + e1[2] * e2[2]) / l1;
  const y2 = Math.sqrt(
    Math.max(0, e2[0] ** 2 + e2[1] ** 2 + e2[2] ** 2 - x2 * x2),
  );
  if (!(y2 > l1 * 1e-9)) return 1;
  const u0 = uvc[t * 6],
    v0 = uvc[t * 6 + 1];
  const lmax = Math.max(edge(0), edge(1), edge(2));
  if (
    y2 * l1 < 0.05 * lmax * lmax ||
    Math.min(edge(0), edge(1), edge(2)) < texel
  ) {
    // a needle, or a triangle with an edge under a texel: its singular values blow up on a
    // sub-texel shift, so measure its edges of a texel or more instead
    let worst = 1;
    for (let k = 0; k < 3; k++) {
      const l3 = edge(k);
      if (!(l3 >= texel)) continue;
      const k1 = (k + 1) % 3;
      const lu = Math.hypot(
        uvc[t * 6 + k1 * 2] - uvc[t * 6 + k * 2],
        uvc[t * 6 + k1 * 2 + 1] - uvc[t * 6 + k * 2 + 1],
      );
      worst = Math.max(worst, lu / l3, lu > 0 ? l3 / lu : Infinity);
    }
    return worst;
  }
  const du1 = uvc[t * 6 + 2] - u0,
    dv1 = uvc[t * 6 + 3] - v0;
  const du2 = uvc[t * 6 + 4] - u0,
    dv2 = uvc[t * 6 + 5] - v0;
  // J maps local (x, y) to (u, v): columns J e_x = (du1, dv1) / l1; J e_y from the second edge
  const a = du1 / l1,
    c = dv1 / l1;
  const b = (du2 - a * x2) / y2,
    d = (dv2 - c * x2) / y2;
  const s1 = a * a + b * b + c * c + d * d;
  const det = Math.abs(a * d - b * c);
  const r = Math.sqrt(Math.max(0, s1 * s1 - 4 * det * det));
  const smax = Math.sqrt((s1 + r) / 2),
    smin = Math.sqrt(Math.max(0, (s1 - r) / 2));
  if (!(smin > 1e-12)) return Infinity;
  return Math.max(smax, 1 / smin);
}

// ---------- packing ----------

interface Box {
  w: number;
  h: number;
}

/** Rows, tallest first. Returns top-left corners, or null when it does not fit in side x side. */
function packRows(
  boxes: Box[],
  side: number,
): { x: number; y: number }[] | null {
  const order = boxes
    .map((_, i) => i)
    .sort(
      (a, b) => boxes[b].h - boxes[a].h || boxes[b].w - boxes[a].w || a - b,
    );
  const out = new Array<{ x: number; y: number }>(boxes.length);
  let x = 0,
    y = 0,
    row = 0;
  for (const i of order) {
    const b = boxes[i];
    if (b.w > side) return null;
    if (x + b.w > side) {
      y += row;
      x = 0;
      row = 0;
    }
    if (y + b.h > side) return null;
    out[i] = { x, y };
    x += b.w;
    row = Math.max(row, b.h);
  }
  return out;
}

// ---------- the call ----------

export function unwrap(m: RegionMesh, opts: UnwrapOptions = {}): UVLayout {
  const t0 = performance.now();
  const margin = opts.margin ?? 8;
  if (!(margin >= 0 && margin <= 64))
    throw new Error(
      `unwrap: margin ${margin} must be 0 to 64 texels (default 8)`,
    );
  const angle = ((opts.angle ?? 50) * Math.PI) / 180;
  if (!(angle > 0 && angle <= Math.PI))
    throw new Error(
      `unwrap: angle ${opts.angle} must be 1 to 180 degrees (default 50)`,
    );
  const maxSize = opts.maxSize ?? 8192;
  if (opts.density !== undefined && !(opts.density > 0))
    throw new Error(
      `unwrap: density ${opts.density} must be texels per metre above 0 (e.g. 2000)`,
    );
  if (opts.size !== undefined && !(opts.size >= 16 && opts.size <= maxSize))
    throw new Error(
      `unwrap: size ${opts.size} must be 16 to ${maxSize} texels`,
    );
  const T = m.triangles.length / 3;
  if (!T) throw new Error("unwrap: the mesh has no triangles");
  const names = m.regions.map((r) => r.name);

  const topo = topology(m);
  const { charts: built, uvc, chartOf } = growCharts(m, topo, angle);

  // density factor per region
  const factor = new Float64Array(names.length).fill(1);
  for (const r of opts.regions ?? []) {
    const { regions, missing } = resolve(names, r, opts.owners);
    if (missing.length)
      throw new Error(
        `unwrap: ${missing.join(", ")} names no region; regions start ${[...new Set(names.map((n) => n.split(":")[0]))].slice(0, 10).join(", ")}`,
      );
    for (const i of regions)
      factor[i] =
        r.factor ?? (r.density && opts.density ? r.density / opts.density : 1);
    if (r.density && !opts.density)
      for (const i of regions) factor[i] = -r.density; // fixed density, resolved below
  }

  const dims = built.map((c) => frameChart(uvc, c.tris));
  const areas = built.map((c) => c.tris.reduce((s, t) => s + topo.area[t], 0));
  const boxesAt = (d: number): Box[] =>
    built.map((c, i) => {
      const f = factor[c.region];
      const s = f < 0 ? -f : d * f;
      return {
        w: Math.ceil(dims[i][0] * s) + margin + 1,
        h: Math.ceil(dims[i][1] * s) + margin + 1,
      };
    });
  const inner = (side: number) => side - margin;
  const fits = (d: number, side: number) => packRows(boxesAt(d), inner(side));

  let size: number;
  let density: number;
  if (opts.density !== undefined) {
    density = opts.density;
    if (opts.size !== undefined) {
      size = opts.size;
      if (!fits(density, size)) {
        const most = largestDensity(fits, size);
        throw new Error(
          `unwrap: ${built.length} charts at ${density} texels/m do not fit ${size} x ${size}; at most ${Math.floor(most)} texels/m fits there. Give density ${Math.floor(most)} or a larger size`,
        );
      }
    } else {
      const total = areas.reduce((s, a) => s + a, 0) * density * density;
      size = 16;
      while (size < Math.sqrt(total) * 1.1) size *= 2;
      while (size <= maxSize && !fits(density, size)) size *= 2;
      if (size > maxSize) {
        const most = largestDensity(fits, maxSize);
        throw new Error(
          `unwrap: ${built.length} charts at ${density} texels/m need more than ${maxSize} x ${maxSize}; at most ${Math.floor(most)} texels/m fits ${maxSize}`,
        );
      }
    }
  } else {
    size = opts.size ?? 1024;
    density = largestDensity(fits, size);
    if (!(density > 0))
      throw new Error(
        `unwrap: ${built.length} charts with a ${margin} texel margin do not fit ${size} x ${size} at any density; give a larger size or a smaller margin`,
      );
  }
  const boxes = boxesAt(density);
  const at = fits(density, size)!;
  const uv = new Float32Array(T * 6);
  const charts: Chart[] = [];
  let covered = 0;
  let worst = 1,
    worstChart = 0;
  let dmin = Infinity,
    dmax = 0;
  built.forEach((c, i) => {
    const f = factor[c.region];
    const s = f < 0 ? -f : density * f;
    const ox = at[i].x + margin / 2 + 0.5,
      oy = at[i].y + margin / 2 + 0.5;
    let stretch = 1;
    let uvArea = 0;
    for (const t of c.tris) {
      stretch = Math.max(stretch, stretchOf(m, uvc, t, 1 / s));
      for (let k = 0; k < 3; k++) {
        uv[t * 6 + k * 2] = (ox + uvc[t * 6 + k * 2] * s) / size;
        uv[t * 6 + k * 2 + 1] = (oy + uvc[t * 6 + k * 2 + 1] * s) / size;
      }
      uvArea +=
        Math.abs(
          area2(
            uvc[t * 6],
            uvc[t * 6 + 1],
            uvc[t * 6 + 2],
            uvc[t * 6 + 3],
            uvc[t * 6 + 4],
            uvc[t * 6 + 5],
          ),
        ) / 2;
    }
    covered += uvArea * s * s;
    if (areas[i] > 1e-6) {
      const d = s * Math.sqrt(uvArea / areas[i]);
      dmin = Math.min(dmin, d);
      dmax = Math.max(dmax, d);
    }
    if (stretch > worst) {
      worst = stretch;
      worstChart = i;
    }
    charts.push({
      id: i,
      region: c.region,
      triangles: c.tris.length,
      area: areas[i],
      box: [
        Math.round(ox - 0.5),
        Math.round(oy - 0.5),
        boxes[i].w - margin - 1,
        boxes[i].h - margin - 1,
      ],
      density: s,
      stretch,
      cuts: c.cuts,
    });
  });
  if (!(dmin <= dmax)) dmin = dmax = density;
  return {
    size,
    density,
    margin,
    uv,
    chartOf: Uint32Array.from(chartOf),
    charts,
    regionNames: names,
    stats: {
      charts: charts.length,
      coverage: covered / (size * size),
      densityRange: [dmin, dmax],
      worstStretch: worst,
      worstChart,
      ms: performance.now() - t0,
    },
  };
}

/** Largest density (texels per metre) whose packing fits, by halving the interval. */
function largestDensity(
  fits: (d: number, side: number) => unknown,
  side: number,
): number {
  let lo = 0,
    hi = 1;
  while (fits(hi, side) && hi < 1e9) {
    lo = hi;
    hi *= 2;
  }
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid, side)) lo = mid;
    else hi = mid;
    if (hi - lo < lo * 1e-4) break;
  }
  return lo;
}

/** The reply line: most important first. */
export function unwrapLine(l: UVLayout): string {
  const s = l.stats;
  const worst = l.charts[s.worstChart];
  return (
    `unwrap: ${s.charts} charts on ${l.size} x ${l.size} texels at ${Math.round(l.density)} texels/m ` +
    `(${(1000 / l.density).toFixed(2)} mm per texel), coverage ${(s.coverage * 100).toFixed(0)} %, ` +
    `density ${Math.round(s.densityRange[0])} to ${Math.round(s.densityRange[1])} texels/m, ` +
    `worst stretch ${s.worstStretch.toFixed(3)} (chart ${worst?.id ?? 0}, ${worst ? l.regionNames[worst.region] : "-"}), ` +
    `margin ${l.margin} texels, ${s.ms.toFixed(0)} ms`
  );
}
