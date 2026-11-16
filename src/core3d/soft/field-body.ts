// A field body: a signed distance (negative inside) sampled on a grid, closed into a surface by the
// mesh library, its triangles named by the part nearest to them, then faceted to a stated facet
// size (the faceted look: flat facets of irregular triangles). Shared by `branches` and
// `foliage` (soft/branches.ts, soft/foliage.ts).
// Axes: metres, Y up.
import type { MeshKernel } from "../kernel/mesh/index.ts";
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import { cleanData } from "../kernel/mesh/solid.ts";
import { checkMesh } from "../kernel/mesh/validity.ts";

export interface FieldPart {
  /** Region name (`<op>:<part>`, with `~<material>` when it has one). */
  name: string;
}

export interface FieldBodyIn {
  op: string;
  /** Signed distance at a point, metres, negative inside. */
  dist: (p: Vec3) => number;
  /** Index into `parts` of the part nearest to a point (names its triangle). */
  partAt: (p: Vec3) => number;
  parts: FieldPart[];
  lo: Vec3;
  hi: Vec3;
  /** Grid step, metres. */
  resolution: number;
  /** Mean facet size, metres (square root of twice a triangle's area), or a triangle count. */
  facets: { size?: number; triangles?: number } | false;
}

export interface FieldBodyOut {
  mesh: RegionMesh;
  dense: number;
  triangles: number;
  pieces: number;
  ms: number;
}

export function areaOf(m: RegionMesh): number {
  const P = m.positions,
    T = m.triangles;
  let a = 0;
  for (let t = 0; t < T.length; t += 3) {
    const i = T[t] * 3,
      j = T[t + 1] * 3,
      k = T[t + 2] * 3;
    const ux = P[j] - P[i],
      uy = P[j + 1] - P[i + 1],
      uz = P[j + 2] - P[i + 2];
    const vx = P[k] - P[i],
      vy = P[k + 1] - P[i + 1],
      vz = P[k + 2] - P[i + 2];
    a +=
      0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
  }
  return a;
}

/** Samples, closes, names and facets a field body. */
export function fieldBody(kernel: MeshKernel, f: FieldBodyIn): FieldBodyOut {
  const t0 = performance.now();
  const pad = 2 * f.resolution;
  const lo = f.lo.map((x) => x - pad) as Vec3;
  const hi = f.hi.map((x) => x + pad) as Vec3;
  const lib = kernel.lib;
  const d = cleanData(
    lib.data(
      lib.levelSet(
        (p) => {
          // far from every part (no part's box holds the point): plainly outside
          const v = f.dist(p);
          return Number.isFinite(v) ? -v : -10;
        },
        lo,
        hi,
        f.resolution,
      ),
    ),
  );
  const T = d.triangles.length / 3;
  const region = new Uint32Array(T);
  const P = d.positions;
  for (let t = 0; t < T; t++) {
    const c: Vec3 = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      const v = d.triangles[t * 3 + k] * 3;
      c[0] += P[v] / 3;
      c[1] += P[v + 1] / 3;
      c[2] += P[v + 2] / 3;
    }
    region[t] = f.partAt(c);
  }
  // only the parts that own triangles, in their stated order
  const used = [...new Set(region)].sort((a, b) => a - b);
  const remap = new Map(used.map((r, i) => [r, i]));
  for (let t = 0; t < T; t++) region[t] = remap.get(region[t])!;
  let mesh: RegionMesh = {
    positions: P,
    triangles: d.triangles,
    region,
    regions: used.map((r) => ({
      name: f.parts[r].name,
      op: f.op,
    })),
    hardEdges: new Uint32Array(0),
  };
  const dense = T;
  if (f.facets !== false && T > 0) {
    const area = areaOf(mesh);
    const size = f.facets.size ?? 0.25;
    const budget = Math.max(
      12,
      Math.round(f.facets.triangles ?? (2 * area) / (size * size)),
    );
    if (budget < T) mesh = kernel.facet(mesh, { budget }).mesh;
  }
  mesh.check = checkMesh(mesh);
  return {
    mesh,
    dense,
    triangles: mesh.triangles.length / 3,
    pieces: mesh.check?.pieces ?? 1,
    ms: performance.now() - t0,
  };
}

/** Polynomial smooth minimum over a width of `k` metres (a blended union). */
export function smin(a: number, b: number, k: number): number {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/** A bin grid over boxes: the boxes that can touch a point. */
export class BoxBins {
  private cell: number;
  private lo: Vec3;
  private n: [number, number, number];
  private bins: number[][];
  constructor(boxes: { lo: Vec3; hi: Vec3 }[], cell: number) {
    const lo: Vec3 = [Infinity, Infinity, Infinity];
    const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const b of boxes)
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], b.lo[k]);
        hi[k] = Math.max(hi[k], b.hi[k]);
      }
    this.cell = cell;
    this.lo = lo;
    this.n = [0, 1, 2].map((k) =>
      Math.max(1, Math.ceil((hi[k] - lo[k]) / cell)),
    ) as [number, number, number];
    this.bins = Array.from(
      { length: this.n[0] * this.n[1] * this.n[2] },
      () => [],
    );
    boxes.forEach((b, i) => {
      const a = [0, 1, 2].map((k) => this.idx(b.lo[k], k));
      const z = [0, 1, 2].map((k) => this.idx(b.hi[k], k));
      for (let x = a[0]; x <= z[0]; x++)
        for (let y = a[1]; y <= z[1]; y++)
          for (let w = a[2]; w <= z[2]; w++)
            this.bins[(x * this.n[1] + y) * this.n[2] + w].push(i);
    });
  }
  private idx(v: number, k: number): number {
    return Math.min(
      this.n[k] - 1,
      Math.max(0, Math.floor((v - this.lo[k]) / this.cell)),
    );
  }
  /** Boxes whose bin holds the point (empty outside every box's bins). */
  at(p: Vec3): number[] {
    for (let k = 0; k < 3; k++)
      if (p[k] < this.lo[k] || p[k] > this.lo[k] + this.n[k] * this.cell)
        return [];
    return this.bins[
      (this.idx(p[0], 0) * this.n[1] + this.idx(p[1], 1)) * this.n[2] +
        this.idx(p[2], 2)
    ];
  }
}
