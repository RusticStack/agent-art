// UV unwrap, our own (technology.md section 2: chart cutting along hard edges, then packing).
//
// Charts: grown from the largest triangle outwards, each triangle laid flat across the edge it
// shares with a placed one (an exact unfold, so every triangle keeps its true shape). A chart
// never crosses a region border, a hard edge or an edge sharper than `angle`, with two
// exceptions: a finish strip (chamfer, fillet, rounded rim) is unfolded beside the face it runs
// along, in that face's chart; and a small feature (a fastener, a tooth: one operation's piece
// under `small` metres) is one chart, cut only where it would overlap itself. A triangle whose
// far corner would land beside an earlier copy of the same corner (a surface that does not
// unroll: the copies disagree by more than 2 % of its longest edge but less than 3 edges) or that
// would overlap the chart waits for another chart. So flat faces come out undistorted, a round
// band (a cylinder, a cone, a fillet) unrolls into one strip cut once along its length, and a
// doubly curved skin splits into patches whose corners agree within 2 %. An arc (an unrolled
// cone wall) is straightened into a band when its stretch stays within `straighten`. A face on
// one cylinder pierced by holes (a perforated tube, a drilled bore) is unrolled exactly as one
// chart, the holes inner loops of it, and grown into its strips from there.
//
// Packing (pack.ts): each chart turned to its smallest box and scaled by its texel density; the
// small charts of one feature packed together as one island; the density found with a skyline
// packer, then raised with a raster packer that places each chart by its true shape (small
// charts go into the holes and corners of large ones), quarter turns allowed, `margin` texels
// between charts and half that at the border. Deterministic: no random choice anywhere.

import type { RegionMesh } from "../kernel/mesh/types.ts";
import { nearestNames, resolve } from "./select.ts";
import type { Selector } from "./select.ts";
import { packRaster, packSkyline } from "./pack.ts";
import type { Box, Placed, Shape } from "./pack.ts";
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
  /** A finish strip (chamfer, round, fillet) joins the chart of a face it runs along. Default true. */
  join?: boolean;
  /** Features smaller than this (box diagonal, metres) are one piece each. Default: the model's diagonal / 30. 0: off. */
  small?: number;
  /** Arcs are straightened into bands when the along-length stretch stays at or under this. Default 1.1; 1: off. */
  straighten?: number;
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
  /** Region rule names that matched nothing while others of the rule did (the rule kept them). */
  unmatched?: string[];
  stats: {
    charts: number;
    /** Share of the atlas covered by triangles, 0..1. */
    coverage: number;
    /** Measured texels per metre over the charts: smallest and largest (charts over 1 mm²). */
    densityRange: [number, number];
    /** Worst stretch over all triangles and the chart it is in. */
    worstStretch: number;
    worstChart: number;
    /** Finish strips (chamfer, round, fillet regions) unfolded into a neighbour face's chart. */
    joined: number;
    /** Arcs straightened into bands. */
    straightened: number;
    /** Faces on one cylinder pierced by holes, unrolled whole (the holes inner loops of one chart). */
    pierced?: number;
    /** Places in the atlas: a chart, or the charts of one small feature packed together. */
    islands: number;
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

/** A finish strip: a chamfer or fillet face, or a rounded rim of a profile (`round_...`). */
export function isStripName(name: string): boolean {
  const i = name.indexOf(":");
  const role = i < 0 ? "" : name.slice(i + 1);
  return /^(chamfer|fillet|round_)/.test(role);
}

/** The operation a region belongs to for grouping: a finish face goes with its first face's op. */
function groupOp(name: string): string {
  const i = name.indexOf(":");
  const op = i < 0 ? name : name.slice(0, i);
  const role = i < 0 ? "" : name.slice(i + 1);
  const dot = role.indexOf(".");
  if (dot >= 0 && role.indexOf(":", dot) > 0) {
    const first = role.slice(dot + 1).split("|")[0];
    const j = first.indexOf(":");
    if (j > 0) return first.slice(0, j);
  }
  return op;
}

/**
 * Small features: connected pieces of one operation (a fastener, a tooth, a knurl ring) whose box
 * diagonal is under `small` metres. Per triangle: its group id, -1 when not in one.
 */
function smallGroups(m: RegionMesh, topo: Topology, small: number): Int32Array {
  const T = m.triangles.length / 3;
  const group = new Int32Array(T).fill(-1);
  if (!(small > 0)) return group;
  const opOf = m.regions.map((r) => groupOp(r.name));
  const seen = new Uint8Array(T);
  const P = m.positions;
  const tr = m.triangles;
  let next = 0;
  const stack: number[] = [];
  for (let s = 0; s < T; s++) {
    if (seen[s]) continue;
    const op = opOf[m.region[s]];
    const tris: number[] = [];
    const lo = [Infinity, Infinity, Infinity],
      hi = [-Infinity, -Infinity, -Infinity];
    seen[s] = 1;
    stack.push(s);
    while (stack.length) {
      const t = stack.pop()!;
      tris.push(t);
      for (let k = 0; k < 3; k++) {
        const v = tr[t * 3 + k] * 3;
        for (let a = 0; a < 3; a++) {
          lo[a] = Math.min(lo[a], P[v + a]);
          hi[a] = Math.max(hi[a], P[v + a]);
        }
        const q = topo.nb[t * 3 + k];
        if (q >= 0 && !seen[q] && opOf[m.region[q]] === op) {
          seen[q] = 1;
          stack.push(q);
        }
      }
    }
    if (Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) < small) {
      for (const t of tris) group[t] = next;
      next++;
    }
  }
  return group;
}

/** Border loops of each region: edges to another region or to nothing, joined at welded corners. */
function borderLoops(m: RegionMesh, topo: Topology): Int32Array {
  const T = m.triangles.length / 3;
  const W = topo.weld;
  const up = new Int32Array(topo.welded).map((_, i) => i);
  const find = (i: number): number => {
    while (up[i] !== i) {
      up[i] = up[up[i]];
      i = up[i];
    }
    return i;
  };
  const verts: Set<number>[] = m.regions.map(() => new Set<number>());
  for (let t = 0; t < T; t++)
    for (let k = 0; k < 3; k++) {
      const q = topo.nb[t * 3 + k];
      if (q >= 0 && m.region[q] === m.region[t]) continue;
      const a = W[m.triangles[t * 3 + k]],
        b = W[m.triangles[t * 3 + ((k + 1) % 3)]];
      // a vertex on two regions' borders joins both: loops are counted per region below
      verts[m.region[t]].add(a).add(b);
      up[find(a)] = find(b);
    }
  return Int32Array.from(
    verts.map((s) => new Set([...s].map((v) => find(v))).size),
  );
}

/**
 * The (u, v) of each corner of a region that lies on one cylinder (a turned face, a bore, a
 * drilled wall): u round the axis (radius x angle, from the widest gap in angle, or cut once for a
 * full band), v along it. An exact unroll, so a face pierced by many holes stays one chart with
 * the holes as inner loops. Null when the region is not one cylinder within 3 % of its radius, a
 * triangle would turn over, or an edge would stretch more than 5 %.
 */
function cylinderUV(
  m: RegionMesh,
  topo: Topology,
  tris: number[],
): { uv: Float64Array; full: boolean } | null {
  if (tris.length < 8) return null;
  const P = m.positions,
    tr = m.triangles,
    N = topo.normal;
  // the axis: across the two most different normals
  let t0 = tris[0];
  for (const t of tris) if (topo.area[t] > topo.area[t0]) t0 = t;
  const n0 = [N[t0 * 3], N[t0 * 3 + 1], N[t0 * 3 + 2]];
  let a = [0, 0, 0],
    al = 0;
  for (const t of tris) {
    const c = [
      n0[1] * N[t * 3 + 2] - n0[2] * N[t * 3 + 1],
      n0[2] * N[t * 3] - n0[0] * N[t * 3 + 2],
      n0[0] * N[t * 3 + 1] - n0[1] * N[t * 3],
    ];
    const l = Math.hypot(c[0], c[1], c[2]);
    if (l > al) {
      al = l;
      a = c;
    }
  }
  if (al < 0.3) return null;
  a = a.map((x) => x / al);
  for (const t of tris)
    if (
      Math.abs(N[t * 3] * a[0] + N[t * 3 + 1] * a[1] + N[t * 3 + 2] * a[2]) >
      0.12
    )
      return null;
  // a frame across the axis and the circle through the corners (least squares)
  const e1 = Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const d0 = e1[0] * a[0] + e1[1] * a[1] + e1[2] * a[2];
  for (let k = 0; k < 3; k++) e1[k] -= d0 * a[k];
  const l1 = Math.hypot(e1[0], e1[1], e1[2]);
  for (let k = 0; k < 3; k++) e1[k] /= l1;
  const e2 = [
    a[1] * e1[2] - a[2] * e1[1],
    a[2] * e1[0] - a[0] * e1[2],
    a[0] * e1[1] - a[1] * e1[0],
  ];
  const vs = new Set<number>();
  for (const t of tris) for (let k = 0; k < 3; k++) vs.add(tr[t * 3 + k]);
  let sx = 0,
    sy = 0,
    sxx = 0,
    syy = 0,
    sxy = 0,
    sxz = 0,
    syz = 0,
    sz = 0,
    n = 0;
  const xy = (v: number) => {
    const p = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]];
    return [
      p[0] * e1[0] + p[1] * e1[1] + p[2] * e1[2],
      p[0] * e2[0] + p[1] * e2[1] + p[2] * e2[2],
      p[0] * a[0] + p[1] * a[1] + p[2] * a[2],
    ];
  };
  for (const v of vs) {
    const [x, y] = xy(v);
    const z = x * x + y * y;
    sx += x;
    sy += y;
    sxx += x * x;
    syy += y * y;
    sxy += x * y;
    sxz += x * z;
    syz += y * z;
    sz += z;
    n++;
  }
  // x^2 + y^2 = 2 cx x + 2 cy y + c: normal equations (3 x 3), Cramer's rule
  const M = [
    [sxx, sxy, sx],
    [sxy, syy, sy],
    [sx, sy, n],
  ];
  const B = [sxz, syz, sz];
  const det3 = (q: number[][]) =>
    q[0][0] * (q[1][1] * q[2][2] - q[1][2] * q[2][1]) -
    q[0][1] * (q[1][0] * q[2][2] - q[1][2] * q[2][0]) +
    q[0][2] * (q[1][0] * q[2][1] - q[1][1] * q[2][0]);
  const D = det3(M);
  if (!(Math.abs(D) > 1e-30)) return null;
  const col = (j: number) =>
    M.map((row, i) => row.map((x, k) => (k === j ? B[i] : x)));
  const A0 = det3(col(0)) / D,
    A1 = det3(col(1)) / D,
    A2 = det3(col(2)) / D;
  const cx = A0 / 2,
    cy = A1 / 2;
  const r = Math.sqrt(Math.max(0, A2 + cx * cx + cy * cy));
  if (!(r > 1e-5)) return null;
  const ang = new Map<number, number>();
  for (const v of vs) {
    const [x, y] = xy(v);
    if (Math.abs(Math.hypot(x - cx, y - cy) - r) > 0.03 * r + 1e-6) return null;
    ang.set(v, Math.atan2(y - cy, x - cx));
  }
  // outward normals (a turned face) or inward (a bore): one side only
  let side = 0;
  for (const t of tris) {
    const [x, y] = xy(tr[t * 3]);
    const rx = x - cx,
      ry = y - cy;
    const nr =
      (N[t * 3] * e1[0] + N[t * 3 + 1] * e1[1] + N[t * 3 + 2] * e1[2]) * rx +
      (N[t * 3] * e2[0] + N[t * 3 + 1] * e2[1] + N[t * 3 + 2] * e2[2]) * ry;
    const s = nr > 0 ? 1 : -1;
    if (side && s !== side) return null;
    side = s;
  }
  // the cut: the widest gap in angle (a full band: its widest gap is a triangle's)
  const sorted = [...new Set(ang.values())].sort((x, y) => x - y);
  let gap = sorted[0] + 2 * Math.PI - sorted[sorted.length - 1],
    cut = sorted[sorted.length - 1] + gap / 2;
  for (let i = 1; i < sorted.length; i++)
    if (sorted[i] - sorted[i - 1] > gap) {
      gap = sorted[i] - sorted[i - 1];
      cut = (sorted[i] + sorted[i - 1]) / 2;
    }
  let widest = 0;
  for (const t of tris) {
    const q = [0, 1, 2].map((k) => ang.get(tr[t * 3 + k])!);
    for (let k = 0; k < 3; k++) {
      let d = Math.abs(q[k] - q[(k + 1) % 3]);
      if (d > Math.PI) d = 2 * Math.PI - d;
      widest = Math.max(widest, d);
    }
  }
  const full = gap <= widest + 1e-9;
  const wrap = (x: number) =>
    x - 2 * Math.PI * Math.floor((x + Math.PI) / (2 * Math.PI));
  const uv = new Float64Array(tris.length * 6);
  for (let j = 0; j < tris.length; j++) {
    const t = tris[j];
    const q = [0, 1, 2].map((k) => ang.get(tr[t * 3 + k])!);
    // the triangle's own angle from the cut, its corners near it
    let c = Math.atan2(
      q.reduce((s, x) => s + Math.sin(x), 0),
      q.reduce((s, x) => s + Math.cos(x), 0),
    );
    c = cut + ((((c - cut) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI));
    for (let k = 0; k < 3; k++) {
      const th = c + wrap(q[k] - c) - cut;
      uv[j * 6 + k * 2] = side * th * r;
      uv[j * 6 + k * 2 + 1] = xy(tr[t * 3 + k])[2];
    }
    if (
      area2(
        uv[j * 6],
        uv[j * 6 + 1],
        uv[j * 6 + 2],
        uv[j * 6 + 3],
        uv[j * 6 + 4],
        uv[j * 6 + 5],
      ) <= 0
    )
      return null;
    for (let k = 0; k < 3; k++) {
      const v0 = tr[t * 3 + k],
        v1 = tr[t * 3 + ((k + 1) % 3)];
      const l3 = Math.hypot(
        P[v1 * 3] - P[v0 * 3],
        P[v1 * 3 + 1] - P[v0 * 3 + 1],
        P[v1 * 3 + 2] - P[v0 * 3 + 2],
      );
      const l2 = Math.hypot(
        uv[j * 6 + ((k + 1) % 3) * 2] - uv[j * 6 + k * 2],
        uv[j * 6 + ((k + 1) % 3) * 2 + 1] - uv[j * 6 + k * 2 + 1],
      );
      if (l3 > 0 && (l2 / l3 > 1.05 || l2 / l3 < 1 / 1.05)) return null;
    }
  }
  return { uv, full };
}

/** A pierced region unrolled whole: its triangles and their corners (u, v). */
interface Pierced {
  tris: number[];
  uv: Float64Array;
  full: boolean;
}

/**
 * The regions a first growth left in more than one chart that lie on one cylinder with holes in
 * them (more border loops than a band's two), each unrolled exactly as one chart. A region the
 * growth keeps whole is left to it, so a document whose unwrap was fine unwraps as before.
 */
function piercedRegions(
  m: RegionMesh,
  topo: Topology,
  chartOf: Int32Array,
  group: Int32Array,
): Map<number, Pierced> {
  const out = new Map<number, Pierced>();
  const T = m.triangles.length / 3;
  const many = new Map<number, Set<number>>();
  for (let t = 0; t < T; t++) {
    let s = many.get(m.region[t]);
    if (!s) many.set(m.region[t], (s = new Set()));
    s.add(chartOf[t]);
  }
  const want = [...many].filter(([, s]) => s.size > 1).map(([r]) => r);
  if (!want.length) return out;
  const loops = borderLoops(m, topo);
  for (const r of want) {
    if (loops[r] <= 2) continue;
    const tris: number[] = [];
    for (let t = 0; t < T; t++)
      if (m.region[t] === r && !(group[t] >= 0)) tris.push(t);
    const c = cylinderUV(m, topo, tris);
    if (c) out.set(r, { tris, ...c });
  }
  return out;
}

function growCharts(
  m: RegionMesh,
  topo: Topology,
  angle: number,
  join: boolean,
  group: Int32Array,
  pierced: Map<number, Pierced> = new Map(),
): {
  charts: ChartBuild[];
  uvc: Float64Array;
  chartOf: Int32Array;
  pierced: number;
} {
  const T = m.triangles.length / 3;
  const P = m.positions;
  const tr = m.triangles;
  const W = topo.weld;
  const chartOf = new Int32Array(T).fill(-1);
  const uvc = new Float64Array(T * 6);
  let made = 0;
  const strip = new Uint8Array(m.regions.length);
  if (join)
    m.regions.forEach((r, i) => (strip[i] = isStripName(r.name) ? 1 : 0));
  // faces seed first, so a finish strip is reached from a face before it starts its own chart
  const order = Array.from({ length: T }, (_, i) => i).sort(
    (a, b) =>
      strip[m.region[a]] - strip[m.region[b]] ||
      topo.area[b] - topo.area[a] ||
      a - b,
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
  const joinAngle = (100 * Math.PI) / 180;
  let base = 0,
    seedGroup = -1;
  const border = (t: number, k: number, q: number) => {
    // a small feature is one piece: only the overlap test cuts it
    if (seedGroup >= 0 && group[t] === seedGroup && group[q] === seedGroup)
      return false;
    const rt = m.region[t],
      rq = m.region[q];
    if (rt === rq)
      return (
        topo.hard[t * 3 + k] === 1 || Math.abs(topo.dihedral[t * 3 + k]) > angle
      );
    // a finish strip joins the chart of a face it runs along (unfolded beside it, exact)
    if (strip[rq] && !strip[base] && rt === base)
      return Math.abs(topo.dihedral[t * 3 + k]) > joinAngle;
    return true;
  };

  for (const seed of order) {
    if (chartOf[seed] >= 0) continue;
    const id = charts.length;
    base = m.region[seed];
    const inGroup = group[seed];
    seedGroup = inGroup;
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
    const pc = pierced.get(m.region[seed]);
    if (pc) {
      // the whole pierced region at once, then grown into its strips as any chart
      pc.tris.forEach((t, j) => {
        uvc.set(pc.uv.subarray(j * 6, j * 6 + 6), t * 6);
        chartOf[t] = id;
      });
      for (const t of pc.tris) accept(t, heap);
      if (pc.full) chart.cuts++;
      made++;
    } else accept(seed, heap);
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
      // snap within 2 % of the longest edge, but never more than a tenth of the shortest
      // (a needle would be squeezed across)
      let shortest = Infinity;
      for (let k = 0; k < 3; k++) {
        const p0 = pt(tr[t * 3 + k]),
          p1 = pt(tr[t * 3 + ((k + 1) % 3)]);
        const e = Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]);
        if (e > 0) shortest = Math.min(shortest, e);
      }
      const snapTol = Math.min(0.02 * L, 0.1 * shortest);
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
        if (best <= snapTol) put(ic, [list[bi], list[bi + 1]]);
        else if (best < 3 * L && !(inGroup >= 0 && group[t] === inGroup))
          continue;
        else cut = true;
      }
      // every edge keeps its true length (within the snap): a corner matched to the wrong copy
      // across a joined border would squeeze the triangle
      {
        let bad = false;
        for (let k = 0; k < 3 && !bad; k++) {
          const k1 = (k + 1) % 3;
          const p0 = pt(tr[t * 3 + k]),
            p1 = pt(tr[t * 3 + k1]);
          const l3 = Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]);
          const l2 = Math.hypot(
            corners[k1 * 2] - corners[k * 2],
            corners[k1 * 2 + 1] - corners[k * 2 + 1],
          );
          if (Math.abs(l2 - l3) > Math.min(0.03 * L, 0.15 * l3) + 1e-12)
            bad = true;
        }
        if (bad) continue;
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
  return { charts, uvc, chartOf, pierced: made };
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
 * An arc (an unrolled cone wall, a chamfer round a curved outline) straightened into a band:
 * corners at radius r and angle a round the arc's centre go to (a * rm, r - r0), rm the middle
 * radius, so the band's along-length stretches by r / rm. Done only when that stretch stays at
 * or under `limit` and no triangle turns over. Returns true when it was straightened.
 */
function straighten(uvc: Float64Array, tris: number[], limit: number): boolean {
  if (tris.length < 4) return false;
  const xs: number[] = [],
    ys: number[] = [];
  for (const t of tris)
    for (let k = 0; k < 3; k++) {
      xs.push(uvc[t * 6 + k * 2]);
      ys.push(uvc[t * 6 + k * 2 + 1]);
    }
  const n = xs.length;
  // first centre: algebraic circle fit (x² + y² + D x + E y + F = 0), least squares
  let mx = 0,
    my = 0;
  for (let i = 0; i < n; i++) {
    mx += xs[i] / n;
    my += ys[i] / n;
  }
  let suu = 0,
    suv = 0,
    svv = 0,
    suuu = 0,
    svvv = 0,
    suvv = 0,
    svuu = 0;
  for (let i = 0; i < n; i++) {
    const u = xs[i] - mx,
      v = ys[i] - my;
    suu += u * u;
    suv += u * v;
    svv += v * v;
    suuu += u * u * u;
    svvv += v * v * v;
    suvv += u * v * v;
    svuu += v * u * u;
  }
  const det = suu * svv - suv * suv;
  if (!(Math.abs(det) > 1e-30)) return false;
  const r1 = (suuu + suvv) / 2,
    r2 = (svvv + svuu) / 2;
  let cx = mx + (r1 * svv - r2 * suv) / det,
    cy = my + (r2 * suu - r1 * suv) / det;
  // refine: the corners lie on a few concentric circles (rows of the band); Gauss-Newton on the
  // centre with each corner's radius taken as the mean of its row
  const d = new Float64Array(n);
  let rows: number[] = [];
  for (let it = 0; it < 12; it++) {
    for (let i = 0; i < n; i++) d[i] = Math.hypot(xs[i] - cx, ys[i] - cy);
    const sorted = Array.from(d).sort((a, b) => a - b);
    const span = sorted[n - 1] - sorted[0];
    if (!(span > 0)) return false;
    // rows: split where sorted radii jump by more than 5 % of the span
    const cut: number[] = [];
    for (let i = 1; i < n; i++)
      if (sorted[i] - sorted[i - 1] > 0.05 * span) cut.push(sorted[i]);
    const rowOf = (r: number) => {
      let k = 0;
      while (k < cut.length && r >= cut[k]) k++;
      return k;
    };
    const sum = new Float64Array(cut.length + 1),
      cnt = new Float64Array(cut.length + 1);
    for (let i = 0; i < n; i++) {
      const k = rowOf(d[i]);
      sum[k] += d[i];
      cnt[k]++;
    }
    rows = Array.from(sum, (s, k) => s / cnt[k]);
    let a11 = 0,
      a12 = 0,
      a22 = 0,
      b1 = 0,
      b2 = 0;
    for (let i = 0; i < n; i++) {
      if (!(d[i] > 0)) continue;
      const jx = -(xs[i] - cx) / d[i],
        jy = -(ys[i] - cy) / d[i];
      const e = d[i] - rows[rowOf(d[i])];
      a11 += jx * jx;
      a12 += jx * jy;
      a22 += jy * jy;
      b1 += jx * e;
      b2 += jy * e;
    }
    const dd = a11 * a22 - a12 * a12;
    if (!(Math.abs(dd) > 1e-30)) break;
    const sx = -(a22 * b1 - a12 * b2) / dd,
      sy = -(a11 * b2 - a12 * b1) / dd;
    cx += sx;
    cy += sy;
    if (Math.hypot(sx, sy) < 1e-9 * (1 + Math.hypot(cx, cy))) break;
  }
  let r0 = Infinity,
    rMax = 0;
  for (let i = 0; i < n; i++) {
    d[i] = Math.hypot(xs[i] - cx, ys[i] - cy);
    r0 = Math.min(r0, d[i]);
    rMax = Math.max(rMax, d[i]);
  }
  // every corner on its row within 1 % of the band width
  const width = rMax - r0;
  if (!(width > 0) || !(r0 > 0)) return false;
  const near = (r: number) =>
    rows.some((q) => Math.abs(q - r) <= 0.01 * width + 1e-12);
  for (let i = 0; i < n; i++) if (!near(d[i])) return false;
  const rm = Math.sqrt(r0 * rMax);
  if (Math.max(rm / r0, rMax / rm) > limit) return false;
  // angles from the middle of the largest empty sector
  const ang = Array.from({ length: n }, (_, i) =>
    Math.atan2(ys[i] - cy, xs[i] - cx),
  );
  const s = ang.slice().sort((a, b) => a - b);
  let gap = s[0] + 2 * Math.PI - s[n - 1],
    from = s[0];
  for (let i = 1; i < n; i++)
    if (s[i] - s[i - 1] > gap) {
      gap = s[i] - s[i - 1];
      from = s[i];
    }
  const sweep = 2 * Math.PI - gap;
  if (sweep < (20 * Math.PI) / 180) return false;
  const out = new Float64Array(n * 2);
  for (let i = 0; i < n; i++) {
    let a = ang[i] - from;
    while (a < 0) a += 2 * Math.PI;
    out[i * 2] = a * rm;
    out[i * 2 + 1] = rMax - d[i];
  }
  // no triangle may turn over (the unroll keeps one orientation)
  let sign = 0;
  for (let j = 0; j < tris.length; j++) {
    const o = j * 6;
    const before = area2(
      xs[j * 3],
      ys[j * 3],
      xs[j * 3 + 1],
      ys[j * 3 + 1],
      xs[j * 3 + 2],
      ys[j * 3 + 2],
    );
    const after = area2(
      out[o],
      out[o + 1],
      out[o + 2],
      out[o + 3],
      out[o + 4],
      out[o + 5],
    );
    if (Math.abs(before) < 1e-18) continue;
    const sg = Math.sign(before) * Math.sign(after);
    if (sg <= 0) return false;
    // each edge within the stretch limit of its unrolled (true) length
    for (let k = 0; k < 3; k++) {
      const a = j * 3 + k,
        b = j * 3 + ((k + 1) % 3);
      const l0 = Math.hypot(xs[b] - xs[a], ys[b] - ys[a]);
      const l1 = Math.hypot(
        out[b * 2] - out[a * 2],
        out[b * 2 + 1] - out[a * 2 + 1],
      );
      if (
        l0 > 1e-4 * width &&
        (l1 > l0 * limit * 1.01 || l1 * limit * 1.01 < l0)
      )
        return false;
    }
    if (!sign) sign = sg;
  }
  tris.forEach((t, j) => {
    for (let k = 0; k < 6; k++) uvc[t * 6 + k] = out[j * 6 + k];
  });
  return true;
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

/**
 * Cuts per chart: the seams inside it (edges between two of its triangles whose shared corners
 * were laid at different places), counted as connected seam lines, so a round band closed on
 * itself counts 1.
 */
function countCuts(
  m: RegionMesh,
  topo: Topology,
  charts: ChartBuild[],
  uvc: Float64Array,
  chartOf: Int32Array,
): void {
  const tr = m.triangles;
  const W = topo.weld;
  const parent = new Map<number, number>();
  const find = (x: number): number => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    let y = x;
    while (y !== r) {
      const n = parent.get(y)!;
      parent.set(y, r);
      y = n;
    }
    return r;
  };
  const uvOf = (t: number, w: number): [number, number] | null => {
    for (let k = 0; k < 3; k++)
      if (W[tr[t * 3 + k]] === w)
        return [uvc[t * 6 + k * 2], uvc[t * 6 + k * 2 + 1]];
    return null;
  };
  charts.forEach((c, id) => {
    parent.clear();
    for (const t of c.tris)
      for (let k = 0; k < 3; k++) {
        const q = topo.nb[t * 3 + k];
        if (q < 0 || chartOf[q] !== id || q < t) continue;
        const wa = W[tr[t * 3 + k]],
          wb = W[tr[t * 3 + ((k + 1) % 3)]];
        let apart = false;
        for (const w of [wa, wb]) {
          const a = uvOf(t, w),
            b = uvOf(q, w);
          if (a && b && Math.hypot(a[0] - b[0], a[1] - b[1]) > 1e-9)
            apart = true;
        }
        if (!apart) continue;
        for (const w of [wa, wb]) if (!parent.has(w)) parent.set(w, w);
        const ra = find(wa),
          rb = find(wb);
        if (ra !== rb) parent.set(ra, rb);
      }
    const roots = new Set<number>();
    for (const w of parent.keys()) roots.add(find(w));
    c.cuts = roots.size;
  });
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
  const diag = Math.hypot(
    topo.max[0] - topo.min[0],
    topo.max[1] - topo.min[1],
    topo.max[2] - topo.min[2],
  );
  const small = opts.small ?? diag / 30;
  const limit = opts.straighten ?? 1.1;
  if (!(limit >= 1))
    throw new Error(
      `unwrap: straighten ${opts.straighten} must be a stretch of 1 or more (1 = off, default 1.1)`,
    );
  const groups = smallGroups(m, topo, small);
  let grown = growCharts(m, topo, angle, opts.join ?? true, groups);
  // a pierced round face the growth broke into many charts: grown again with it whole
  const whole = piercedRegions(m, topo, grown.chartOf, groups);
  if (whole.size)
    grown = growCharts(m, topo, angle, opts.join ?? true, groups, whole);
  const { charts: built, uvc, chartOf, pierced } = grown;
  countCuts(m, topo, built, uvc, chartOf);
  const joinedSet = new Set<number>();
  for (const c of built)
    if (!isStripName(names[c.region]))
      for (const t of c.tris)
        if (m.region[t] !== c.region && isStripName(names[m.region[t]]))
          joinedSet.add(m.region[t]);
  const joined = joinedSet.size;

  // density factor per region
  const unmatched: string[] = [];
  const factor = new Float64Array(names.length).fill(1);
  for (const r of opts.regions ?? []) {
    const { regions, missing } = resolve(names, r, opts.owners);
    // the names that match are kept; each one that does not is said in `unmatched`
    if (missing.length && regions.size)
      unmatched.push(
        ...missing.map(
          (m) =>
            `unwrap region rule: ${m} names no region (near by spelling: ${nearestNames(names, m.slice(m.indexOf('"') + 1, -1), 3).join(", ")}); kept the ${regions.size} region(s) the other names match`,
        ),
      );
    else if (missing.length)
      throw new Error(
        `unwrap: ${missing.join(", ")} names no region; regions start ${[...new Set(names.map((n) => n.split(":")[0]))].slice(0, 10).join(", ")}`,
      );
    for (const i of regions)
      factor[i] =
        r.factor ?? (r.density && opts.density ? r.density / opts.density : 1);
    if (r.density && !opts.density)
      for (const i of regions) factor[i] = -r.density; // fixed density, resolved below
  }

  const areas = built.map((c) => c.tris.reduce((s, t) => s + topo.area[t], 0));
  let straightened = 0;
  const dims = built.map((c, i) => {
    const d = frameChart(uvc, c.tris);
    if (limit > 1 && areas[i] < 0.5 * d[0] * d[1]) {
      const keep = c.tris.map((t) => uvc.slice(t * 6, t * 6 + 6));
      if (straighten(uvc, c.tris, limit)) {
        const d2 = frameChart(uvc, c.tris);
        if (d2[0] * d2[1] < 0.8 * d[0] * d[1]) {
          straightened++;
          return d2;
        }
        c.tris.forEach((t, j) => uvc.set(keep[j], t * 6));
      }
    }
    return d;
  });
  // small features: the small charts of one operation that lie within one cell of `small` metres
  // are packed as one island (pieces 2 texels apart inside it, the full margin round it)
  const clusterOf = new Int32Array(built.length).fill(-1);
  const clusters: number[][] = [];
  if (small > 0) {
    const byKey = new Map<string, number[]>();
    const P = m.positions;
    built.forEach((c, i) => {
      if (Math.max(dims[i][0], dims[i][1]) >= small / 2) return;
      const g = [0, 0, 0];
      let n = 0;
      for (const t of c.tris)
        for (let k = 0; k < 3; k++) {
          const v = m.triangles[t * 3 + k] * 3;
          for (let a = 0; a < 3; a++) g[a] += P[v + a];
          n++;
        }
      const cell = g.map((x) => Math.floor(x / n / small)).join(",");
      const k = `${groupOp(names[c.region])}|${cell}`;
      let l = byKey.get(k);
      if (!l) byKey.set(k, (l = []));
      l.push(i);
    });
    for (const list of byKey.values()) {
      if (list.length < 2) continue;
      for (const i of list) clusterOf[i] = clusters.length;
      clusters.push(list);
    }
  }
  const gap = Math.min(margin, 2);
  const scaleOf = (i: number, d: number) => {
    const f = factor[built[i].region];
    return f < 0 ? -f : d * f;
  };
  /**
   * Content place per chart (texels, top-left, turned a quarter or not), or null when it does not
   * fit. `raster`: by true shape (fills holes and corners); else boxes on a skyline (fast, used to
   * find the density).
   */
  const placeAt = (
    d: number,
    side: number,
    raster: boolean,
  ): Placed[] | null => {
    const items: Shape[] = [];
    const itemOf: number[] = []; // chart index, or -1 - cluster index
    const sub: (Placed[] | null)[] = clusters.map(() => null);
    built.forEach((c, i) => {
      if (clusterOf[i] >= 0) return;
      const s = scaleOf(i, d);
      const tris = new Float64Array(raster ? c.tris.length * 6 : 0);
      if (raster)
        c.tris.forEach((t, j) => {
          for (let k = 0; k < 6; k++) tris[j * 6 + k] = uvc[t * 6 + k] * s;
        });
      items.push({ w: dims[i][0] * s + 1, h: dims[i][1] * s + 1, tris });
      itemOf.push(i);
    });
    for (let k = 0; k < clusters.length; k++) {
      const list = clusters[k];
      const bx: Box[] = list.map((i) => {
        const s = scaleOf(i, d);
        return {
          w: Math.ceil(dims[i][0] * s) + gap + 1,
          h: Math.ceil(dims[i][1] * s) + gap + 1,
        };
      });
      let area = 0,
        wmax = 0;
      for (const b of bx) {
        area += b.w * b.h;
        wmax = Math.max(wmax, Math.min(b.w, b.h));
      }
      const width = Math.max(wmax, Math.ceil(Math.sqrt(area) * 1.15));
      const at = packSkyline(bx, width, 1 << 30);
      if (!at) return null;
      let w = 0,
        h = 0;
      at.forEach((p, j) => {
        w = Math.max(w, p.x + (p.rot ? bx[j].h : bx[j].w));
        h = Math.max(h, p.y + (p.rot ? bx[j].w : bx[j].h));
      });
      sub[k] = at;
      items.push({ w: w - gap, h: h - gap, tris: [], fixed: true });
      itemOf.push(-1 - k);
    }
    let at: Placed[] | null;
    if (raster) at = packRaster(items, side, margin);
    else {
      const sky = packSkyline(
        items.map((it) => ({
          w: Math.ceil(it.w) + margin,
          h: Math.ceil(it.h) + margin,
          fixed: it.fixed,
        })),
        side - margin,
      );
      at =
        sky &&
        sky.map((p) => ({
          x: p.x + margin / 2,
          y: p.y + margin / 2,
          rot: p.rot,
        }));
    }
    if (!at) return null;
    const out = new Array<Placed>(built.length);
    at.forEach((p, j) => {
      const who = itemOf[j];
      if (who >= 0) {
        out[who] = p;
        return;
      }
      const k = -1 - who;
      clusters[k].forEach((i, q) => {
        const sp = sub[k]![q];
        out[i] = {
          x: p.x + sp.x + gap / 2,
          y: p.y + sp.y + gap / 2,
          rot: sp.rot,
        };
      });
    });
    return out;
  };
  const fits = (d: number, side: number) => placeAt(d, side, false);
  const totalArea = areas.reduce((s, a) => s + a, 0);

  let size: number;
  let density: number;
  let at: Placed[] | null = null;
  if (opts.density !== undefined) {
    density = opts.density;
    if (opts.size !== undefined) {
      size = opts.size;
      at = placeAt(density, size, true) ?? fits(density, size);
      if (!at) {
        const most = largestDensity(fits, size, totalArea);
        throw new Error(
          `unwrap: ${built.length} charts at ${density} texels/m do not fit ${size} x ${size}; at most ${Math.floor(most)} texels/m fits there. Give density ${Math.floor(most)} or a larger size`,
        );
      }
    } else {
      const total = totalArea * density * density;
      size = 16;
      while (size < Math.sqrt(total) * 1.1) size *= 2;
      while (size <= maxSize) {
        at = placeAt(density, size, true) ?? fits(density, size);
        if (at) break;
        size *= 2;
      }
      if (!at) {
        const most = largestDensity(fits, maxSize, totalArea);
        throw new Error(
          `unwrap: ${built.length} charts at ${density} texels/m need more than ${maxSize} x ${maxSize}; at most ${Math.floor(most)} texels/m fits ${maxSize}`,
        );
      }
    }
  } else {
    size = opts.size ?? 1024;
    density = largestDensity(fits, size, totalArea);
    if (!(density > 0))
      throw new Error(
        `unwrap: ${built.length} charts with a ${margin} texel margin do not fit ${size} x ${size} at any density; give a larger size or a smaller margin`,
      );
    // the raster packer fills holes and corners: raise the density while it still fits
    at = fits(density, size);
    let lo = density,
      hi = 0;
    const first = placeAt(lo, size, true);
    if (first) {
      at = first;
      for (let k = 0; k < 5; k++) {
        const d = hi ? (lo + hi) / 2 : lo * 1.06;
        const r = placeAt(d, size, true);
        if (r) {
          lo = d;
          at = r;
        } else hi = d;
        if (hi && hi - lo < lo * 0.015) break;
      }
      density = lo;
    }
  }
  at = at!;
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
    const ox = at[i].x + 0.5,
      oy = at[i].y + 0.5;
    const rot = at[i].rot;
    let stretch = 1;
    let uvArea = 0;
    for (const t of c.tris) {
      stretch = Math.max(stretch, stretchOf(m, uvc, t, 1 / s));
      for (let k = 0; k < 3; k++) {
        const x = uvc[t * 6 + k * 2],
          y = uvc[t * 6 + k * 2 + 1];
        // a quarter turn keeps the reading: (x, y) -> (h - y, x)
        uv[t * 6 + k * 2] = (ox + (rot ? dims[i][1] - y : x) * s) / size;
        uv[t * 6 + k * 2 + 1] = (oy + (rot ? x : y) * s) / size;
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
        Math.ceil(dims[i][rot ? 1 : 0] * s),
        Math.ceil(dims[i][rot ? 0 : 1] * s),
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
      joined,
      straightened,
      ...(pierced ? { pierced } : {}),
      islands:
        built.length - clusterOf.filter((k) => k >= 0).length + clusters.length,
      ms: performance.now() - t0,
    },
    ...(unmatched.length ? { unmatched } : {}),
  };
}

/** Largest density (texels per metre) whose packing fits, by halving the interval. */
function largestDensity(
  fits: (d: number, side: number) => unknown,
  side: number,
  area = 0,
): number {
  // start near full coverage (side / sqrt(area)) and halve down: fewer packings than counting up
  let lo = 0,
    hi = area > 0 ? side / Math.sqrt(area) : 1;
  if (area > 0) {
    while (hi > 1e-6 && !fits(hi / 2, side)) hi /= 2;
    lo = hi / 2;
    if (!fits(lo, side)) lo = 0;
    if (fits(hi, side)) {
      lo = hi;
      hi *= 2;
    }
  }
  while (fits(hi, side) && hi < 1e9) {
    lo = hi;
    hi *= 2;
  }
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (fits(mid, side)) lo = mid;
    else hi = mid;
    if (hi - lo < lo * 2e-3) break;
  }
  return lo;
}

/** The reply line: most important first. */
export function unwrapLine(l: UVLayout): string {
  const s = l.stats;
  const worst = l.charts[s.worstChart];
  return (
    `unwrap: ${s.charts} charts${s.islands < s.charts ? ` (${s.islands} islands: small features packed as one)` : ""} on ${l.size} x ${l.size} texels at ${Math.round(l.density)} texels/m ` +
    `(${(1000 / l.density).toFixed(2)} mm per texel), coverage ${(s.coverage * 100).toFixed(0)} %, ` +
    `density ${Math.round(s.densityRange[0])} to ${Math.round(s.densityRange[1])} texels/m, ` +
    `worst stretch ${s.worstStretch.toFixed(3)} (chart ${worst?.id ?? 0}, ${worst ? l.regionNames[worst.region] : "-"}), ` +
    `${s.joined ? `${s.joined} finish strips joined to their faces, ` : ""}` +
    `${s.straightened ? `${s.straightened} arcs straightened, ` : ""}` +
    `${s.pierced ? `${s.pierced} pierced round face${s.pierced === 1 ? "" : "s"} unrolled whole (holes inside one chart), ` : ""}` +
    `margin ${l.margin} texels, ${s.ms.toFixed(0)} ms`
  );
}
