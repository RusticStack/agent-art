// Closest point on a triangle mesh through a uniform grid of triangle boxes: the reference
// surface a remesher projects onto, and the place a point is stored at (triangle, barycentric).

export interface SurfacePoint {
  face: number;
  bary: [number, number, number];
  at: [number, number, number];
  d: number;
}

/** Closest point of triangle (a, b, c) to p (Ericson's region test). */
export function closestOnTri(
  p: ArrayLike<number>,
  a: ArrayLike<number>,
  b: ArrayLike<number>,
  c: ArrayLike<number>,
): { bary: [number, number, number]; at: [number, number, number] } {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const dot = (u: number[], v: number[]) =>
    u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const mk = (u: number, v: number, w: number) => ({
    bary: [u, v, w] as [number, number, number],
    at: [0, 1, 2].map((k) => u * a[k] + v * b[k] + w * c[k]) as [
      number,
      number,
      number,
    ],
  });
  const d1 = dot(ab, ap),
    d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return mk(1, 0, 0);
  const bp = [p[0] - b[0], p[1] - b[1], p[2] - b[2]];
  const d3 = dot(ab, bp),
    d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return mk(0, 1, 0);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return mk(1 - v, v, 0);
  }
  const cp = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
  const d5 = dot(ab, cp),
    d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return mk(0, 0, 1);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return mk(1 - w, 0, w);
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return mk(0, 1 - w, w);
  }
  const den = 1 / (va + vb + vc);
  const v = vb * den,
    w = vc * den;
  return mk(1 - v - w, v, w);
}

/** A grid over the triangles of a mesh (only those `use` allows) for closest-point queries. */
export class SurfaceGrid {
  readonly P: ArrayLike<number>;
  readonly T: ArrayLike<number>;
  private cell: number;
  private lo: [number, number, number];
  private dims: [number, number, number];
  private cells = new Map<number, number[]>();

  constructor(
    P: ArrayLike<number>,
    T: ArrayLike<number>,
    use?: (face: number) => boolean,
    cell = 0.01,
  ) {
    this.P = P;
    this.T = T;
    this.cell = cell;
    const lo: [number, number, number] = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < P.length; i += 3)
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], P[i + k]);
        hi[k] = Math.max(hi[k], P[i + k]);
      }
    this.lo = lo;
    this.dims = [0, 1, 2].map((k) =>
      Math.max(1, Math.ceil((hi[k] - lo[k]) / cell) + 1),
    ) as [number, number, number];
    for (let t = 0; t < T.length / 3; t++) {
      if (use && !use(t)) continue;
      const mn = [Infinity, Infinity, Infinity],
        mx = [-Infinity, -Infinity, -Infinity];
      for (let j = 0; j < 3; j++)
        for (let k = 0; k < 3; k++) {
          const x = P[T[t * 3 + j] * 3 + k];
          mn[k] = Math.min(mn[k], x);
          mx[k] = Math.max(mx[k], x);
        }
      const a = mn.map((x, k) => Math.floor((x - lo[k]) / cell));
      const b = mx.map((x, k) => Math.floor((x - lo[k]) / cell));
      for (let i = a[0]; i <= b[0]; i++)
        for (let j = a[1]; j <= b[1]; j++)
          for (let k = a[2]; k <= b[2]; k++) {
            const key = (i * this.dims[1] + j) * this.dims[2] + k;
            const l = this.cells.get(key);
            if (l) l.push(t);
            else this.cells.set(key, [t]);
          }
    }
  }

  /** The closest point on the allowed triangles (searching outward ring by ring of cells). */
  closest(p: ArrayLike<number>, maxRings = 40): SurfacePoint {
    const c = [0, 1, 2].map((k) => Math.floor((p[k] - this.lo[k]) / this.cell));
    let best: SurfacePoint = {
      face: -1,
      bary: [1, 0, 0],
      at: [p[0], p[1], p[2]],
      d: Infinity,
    };
    const seen = new Set<number>();
    for (let r = 0; r <= maxRings; r++) {
      // every point in a cell at ring r is at least (r - 1) cells away
      if (best.d < (r - 1) * this.cell) break;
      for (let i = c[0] - r; i <= c[0] + r; i++)
        for (let j = c[1] - r; j <= c[1] + r; j++)
          for (let k = c[2] - r; k <= c[2] + r; k++) {
            if (
              Math.max(
                Math.abs(i - c[0]),
                Math.abs(j - c[1]),
                Math.abs(k - c[2]),
              ) !== r ||
              i < 0 ||
              j < 0 ||
              k < 0 ||
              i >= this.dims[0] ||
              j >= this.dims[1] ||
              k >= this.dims[2]
            )
              continue;
            const l = this.cells.get((i * this.dims[1] + j) * this.dims[2] + k);
            if (!l) continue;
            for (const t of l) {
              if (seen.has(t)) continue;
              seen.add(t);
              const T = this.T,
                P = this.P;
              const a = T[t * 3] * 3,
                b = T[t * 3 + 1] * 3,
                cc = T[t * 3 + 2] * 3;
              const q = closestOnTri(
                p,
                [P[a], P[a + 1], P[a + 2]],
                [P[b], P[b + 1], P[b + 2]],
                [P[cc], P[cc + 1], P[cc + 2]],
              );
              const d = Math.hypot(
                q.at[0] - p[0],
                q.at[1] - p[1],
                q.at[2] - p[2],
              );
              if (d < best.d) best = { face: t, bary: q.bary, at: q.at, d };
            }
          }
    }
    return best;
  }
}

/** The point at (face, bary) of a mesh with positions X (stride values per vertex). */
export function readAt(
  X: ArrayLike<number>,
  T: ArrayLike<number>,
  face: number,
  bary: ArrayLike<number>,
  stride = 3,
): Float64Array {
  const out = new Float64Array(stride);
  for (let j = 0; j < 3; j++) {
    const v = T[face * 3 + j];
    for (let k = 0; k < stride; k++) out[k] += bary[j] * X[v * stride + k];
  }
  return out;
}
