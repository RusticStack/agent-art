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
  /** Triangles of small loose pieces left out (under 2 % of the largest piece). */
  crumbs: number;
  /** Words when the facet budget had to rise to keep the surface closed. */
  raised: string;
  /** Words when a fold of the surface was untangled (empty when none). */
  untangled: string;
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
  // crumbs: pieces under 2 % of the largest (grid noise where a thin wall meets the ground cut)
  let tris = d.triangles;
  const kept = dropCrumbs(tris, d.positions.length / 3, 0.02);
  const crumbs = kept.dropped;
  tris = kept.triangles;
  const dense = tris.length / 3;
  // compacted to the vertices still used
  const use = new Int32Array(d.positions.length / 3).fill(-1);
  const pos: number[] = [];
  let out: Uint32Array = new Uint32Array(tris.length);
  for (let i = 0; i < tris.length; i++) {
    const v = tris[i];
    if (use[v] < 0) {
      use[v] = pos.length / 3;
      pos.push(
        d.positions[v * 3],
        d.positions[v * 3 + 1],
        d.positions[v * 3 + 2],
      );
    }
    out[i] = use[v];
  }
  let P: Float64Array = Float64Array.from(pos);
  let raised = "";
  // the grid's own surface can fold over in a few places: untangled before faceting
  const un = untangle(P, out);
  let untangled = un.crossed
    ? `the grid's surface crossed itself at ${un.crossed / 2} pair(s) of triangles: ${un.left ? `${un.left / 2} pair(s) left after smoothing ${un.moved} vertices` : `untangled by smoothing ${un.moved} vertices`}`
    : "";
  // faceting: the library's quadric reduction to the stated facet size (the kernel's region-aware
  // faceting leaves a field surface this dense unreduced), then compacted again
  if (f.facets !== false && dense > 0) {
    const one: RegionMesh = {
      positions: P,
      triangles: out,
      region: new Uint32Array(dense),
      regions: [],
      hardEdges: new Uint32Array(0),
    };
    const size = f.facets.size ?? 0.25;
    const budget = Math.max(
      12,
      Math.round(f.facets.triangles ?? (2 * areaOf(one)) / (size * size)),
    );
    // a collapse can fold a thin wall (fin) onto itself; then the budget doubles until the
    // reduced surface is closed again (in small steps), else the dense surface stays
    let fallback: { P: Float64Array; T: Uint32Array; b: number } | null = null;
    let accepted = false;
    const clean = (PP: Float64Array, TT: Uint32Array) => {
      if (!edgesClosed(TT)) return false;
      const c = checkMesh({
        positions: PP,
        triangles: TT,
        region: new Uint32Array(TT.length / 3),
        regions: [{ name: `${f.op}:body`, op: f.op }],
        hardEdges: new Uint32Array(0),
      });
      return !!c && (c.ok || /separate piece/.test(c.message ?? ""));
    };
    // the reduction's own folds depend on the collapse order: small steps up first, then doubling
    const steps = [
      1, 1.06, 1.13, 1.21, 1.3, 1.45, 1.65, 2, 2.5, 3.2, 4, 6, 8, 16,
    ];
    for (
      let n = 0;
      n < steps.length && Math.round(budget * steps[n]) < dense;
      n++
    ) {
      const b = Math.round(budget * steps[n]);
      const red0 = kernel.lib.simplify(P, out, b, 0.012);
      const use2 = new Int32Array(P.length / 3).fill(-1);
      const pos2: number[] = [];
      for (let i = 0; i < red0.length; i++) {
        const v = red0[i];
        if (use2[v] < 0) {
          use2[v] = pos2.length / 3;
          pos2.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]);
        }
        red0[i] = use2[v];
      }
      const P2 = Float64Array.from(pos2);
      // a collapse on a rough (displaced) surface can leave a zero-volume pair of facing twin
      // triangles; both go, the surface round them stays closed
      let red: Uint32Array = dropTwins(red0);
      if (!edgesClosed(red)) red = red0;
      if (!edgesClosed(red)) continue;
      let ok = clean(P2, red);
      if (!ok) {
        // a collapse that leaves a small fold: untangled in place before the budget doubles
        const u2 = untangle(P2, red, 4);
        if (u2.crossed && !u2.left) {
          ok = clean(P2, red);
          if (ok)
            untangled = [
              untangled,
              `faceting folded ${u2.crossed / 2} pair(s) of triangles: untangled by smoothing ${u2.moved} vertices`,
            ]
              .filter(Boolean)
              .join("; ");
        }
      }
      if (ok) {
        P = P2;
        out = red;
        if (n > 0)
          raised = `facet budget raised ${steps[n]} times (${budget} to ${b}) to keep it closed`;
        fallback = null;
        accepted = true;
        break;
      }
      fallback ??= { P: P2, T: red, b };
    }
    if (!accepted && budget < dense) {
      // no clean reduction: when the grid's own surface already crosses itself, the first
      // edge-closed reduction serves as well; else the grid's surface stays
      if (fallback && !clean(P, out)) {
        raised = `the grid's surface crosses itself (a wall or root folds into another): reduced to ${fallback.T.length / 3} anyway`;
        P = fallback.P;
        out = fallback.T;
      } else
        raised = `no clean reduction up to ${budget * 16} triangles: left at the grid's ${dense}`;
    }
  }
  const T = out.length / 3;
  const region = new Uint32Array(T);
  for (let t = 0; t < T; t++) {
    const c: Vec3 = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      const v = out[t * 3 + k] * 3;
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
  const mesh: RegionMesh = {
    positions: P,
    triangles: out,
    region,
    regions: used.map((r) => ({
      name: f.parts[r].name,
      op: f.op,
    })),
    hardEdges: new Uint32Array(0),
  };
  mesh.check = checkMesh(mesh);
  return {
    mesh,
    dense,
    crumbs,
    raised,
    untangled,
    triangles: mesh.triangles.length / 3,
    pieces: mesh.check?.pieces ?? 1,
    ms: performance.now() - t0,
  };
}

/** The triangles that cross another (every one, not only the first few of the check's list). */
function crossing(P: Float64Array, T: Uint32Array): number[] {
  const c = checkMesh(
    {
      positions: P,
      triangles: T,
      region: new Uint32Array(T.length / 3),
      regions: [{ name: "body", op: "body" }],
      hardEdges: new Uint32Array(0),
    },
    { listLimit: 1e7 },
  );
  const out: number[] = [];
  for (const f of c.faults)
    if (f.kind === "self-intersection") out.push(...f.triangles);
  return out;
}

/**
 * Untangles a surface that crosses itself in small folds (the library's grid moves points that lie
 * near the surface onto it, and where a thin wall, a sharp cut or a steep groove meets that, a
 * fold can cross a neighbour): the corners of each crossing triangle and their neighbours are
 * moved toward the mean of their neighbours, a ring wider each round, until nothing crosses.
 * Positions change; the triangles do not. Returns the vertices moved, or -1 when it could not.
 */
export function untangle(
  P: Float64Array,
  T: Uint32Array,
  rounds = 6,
): { moved: number; crossed: number; left: number } {
  let bad = crossing(P, T);
  const crossed = bad.length;
  if (!bad.length) return { moved: 0, crossed: 0, left: 0 };
  const V = P.length / 3;
  const nb: number[][] = Array.from({ length: V }, () => []);
  for (let t = 0; t < T.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = T[t + k],
        b = T[t + ((k + 1) % 3)];
      nb[a].push(b);
      nb[b].push(a);
    }
  const movedSet = new Set<number>();
  for (let r = 0; r < rounds && bad.length; r++) {
    let ring = new Set<number>();
    for (const t of bad) for (let k = 0; k < 3; k++) ring.add(T[t * 3 + k]);
    for (let g = 0; g <= r; g++) {
      const next = new Set(ring);
      for (const v of ring) for (const w of nb[v]) next.add(w);
      ring = next;
    }
    for (let pass = 0; pass < 4; pass++)
      for (const v of ring) {
        const n = nb[v];
        if (!n.length) continue;
        const m = [0, 0, 0];
        for (const w of n) for (let k = 0; k < 3; k++) m[k] += P[w * 3 + k];
        for (let k = 0; k < 3; k++)
          P[v * 3 + k] += 0.6 * (m[k] / n.length - P[v * 3 + k]);
        movedSet.add(v);
      }
    bad = crossing(P, T);
  }
  return { moved: movedSet.size, crossed, left: bad.length };
}

/** Without the triangles whose three corners another triangle also has (both copies go). */
function dropTwins(T: Uint32Array): Uint32Array {
  const key = (t: number) =>
    [T[t], T[t + 1], T[t + 2]].sort((a, b) => a - b).join();
  const n = new Map<string, number>();
  for (let t = 0; t < T.length; t += 3) n.set(key(t), (n.get(key(t)) ?? 0) + 1);
  const keep: number[] = [];
  for (let t = 0; t < T.length; t += 3)
    if (n.get(key(t)) === 1) keep.push(T[t], T[t + 1], T[t + 2]);
  return Uint32Array.from(keep);
}

/** Every edge used exactly twice, once each way (closed and consistently wound; pieces allowed). */
export function edgesClosed(T: Uint32Array): boolean {
  const seen = new Map<number, number>();
  let V = 0;
  for (let i = 0; i < T.length; i++) V = Math.max(V, T[i] + 1);
  for (let t = 0; t < T.length; t += 3) {
    if (T[t] === T[t + 1] || T[t + 1] === T[t + 2] || T[t] === T[t + 2])
      return false;
    for (let k = 0; k < 3; k++) {
      const a = T[t + k],
        b = T[t + ((k + 1) % 3)];
      const key = a * V + b;
      if (seen.has(key)) return false;
      seen.set(key, 1);
    }
  }
  for (const key of seen.keys()) {
    const a = Math.floor(key / V),
      b = key % V;
    if (!seen.has(b * V + a)) return false;
  }
  return true;
}

/** Triangles of the pieces (joined by shared vertices) with at least `share` of the largest's. */
function dropCrumbs(
  T: Uint32Array,
  V: number,
  share: number,
): { triangles: Uint32Array; dropped: number } {
  const parent = new Int32Array(V).map((_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  for (let t = 0; t < T.length; t += 3) {
    const a = find(T[t]);
    for (let k = 1; k < 3; k++) {
      const b = find(T[t + k]);
      if (a !== b) parent[b] = a;
    }
  }
  const count = new Map<number, number>();
  for (let t = 0; t < T.length; t += 3) {
    const r = find(T[t]);
    count.set(r, (count.get(r) ?? 0) + 1);
  }
  const most = Math.max(0, ...count.values());
  const keep: number[] = [];
  let dropped = 0;
  for (let t = 0; t < T.length; t += 3) {
    if ((count.get(find(T[t])) ?? 0) >= most * share)
      keep.push(T[t], T[t + 1], T[t + 2]);
    else dropped++;
  }
  return { triangles: Uint32Array.from(keep), dropped };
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
