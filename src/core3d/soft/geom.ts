// Small vector and mesh helpers shared by the soft-body files. Metres, right-handed, Y up.
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";

export type V2 = [number, number];
export type { Vec3 };

export const add = (a: Vec3, b: Vec3): Vec3 => [
  a[0] + b[0],
  a[1] + b[1],
  a[2] + b[2],
];
export const sub = (a: Vec3, b: Vec3): Vec3 => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
];
export const mul = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: Vec3, b: Vec3): number =>
  a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
export const dist = (a: Vec3, b: Vec3): number =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const norm = (a: Vec3): Vec3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

export const pointOf = (P: ArrayLike<number>, v: number): Vec3 => [
  P[v * 3],
  P[v * 3 + 1],
  P[v * 3 + 2],
];

/** Rounded to 1 mm for replies. */
export const r3 = (v: Vec3): Vec3 =>
  v.map((x) => Math.round(x * 1000) / 1000 + 0) as Vec3;

/** "12 mm" or "0.31 m" for replies. */
export function metres(m: number): string {
  const a = Math.abs(m);
  if (a < 0.1) return `${+(m * 1000).toFixed(a < 0.01 ? 2 : 1)} mm`;
  return `${+m.toFixed(3)} m`;
}

export const at3 = (p: Vec3): string =>
  `(${r3(p)
    .map((x) => x.toFixed(3))
    .join(", ")}) m`;

/** Closest point on segment ab to p, and its parameter. */
export function closestOnSegment(
  p: Vec3,
  a: Vec3,
  b: Vec3,
): { q: Vec3; t: number; d: number } {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  const t = l2 > 0 ? Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2)) : 0;
  const q = lerp3(a, b, t);
  return { q, t, d: dist(p, q) };
}

/** Closest point on a polyline. */
export function closestOnPolyline(
  p: Vec3,
  line: Vec3[],
): { q: Vec3; d: number; seg: number } {
  if (line.length === 1) return { q: line[0], d: dist(p, line[0]), seg: 0 };
  let best = { q: line[0], d: Infinity, seg: 0 };
  for (let i = 0; i + 1 < line.length; i++) {
    const c = closestOnSegment(p, line[i], line[i + 1]);
    if (c.d < best.d) best = { q: c.q, d: c.d, seg: i };
  }
  return best;
}

/** Signed volume of a closed mesh (positive when wound outward). */
export function signedVolume(
  P: ArrayLike<number>,
  T: ArrayLike<number>,
): number {
  let v = 0;
  for (let t = 0; t < T.length; t += 3) {
    const a = pointOf(P, T[t]);
    const b = pointOf(P, T[t + 1]);
    const c = pointOf(P, T[t + 2]);
    v += dot(a, cross(b, c));
  }
  return v / 6;
}

/** Per-vertex area-weighted normals. */
export function vertexNormals(m: RegionMesh): Float64Array {
  const N = new Float64Array(m.positions.length);
  const P = m.positions;
  const T = m.triangles;
  for (let t = 0; t < T.length; t += 3) {
    const a = pointOf(P, T[t]);
    const n = cross(sub(pointOf(P, T[t + 1]), a), sub(pointOf(P, T[t + 2]), a));
    for (let k = 0; k < 3; k++)
      for (let c = 0; c < 3; c++) N[T[t + k] * 3 + c] += n[c];
  }
  for (let v = 0; v < N.length; v += 3) {
    const l = Math.hypot(N[v], N[v + 1], N[v + 2]) || 1;
    N[v] /= l;
    N[v + 1] /= l;
    N[v + 2] /= l;
  }
  return N;
}

/** Vertex neighbours (by triangle edges). */
export function vertexNeighbours(m: RegionMesh): number[][] {
  const V = m.positions.length / 3;
  const nb: Set<number>[] = Array.from({ length: V }, () => new Set<number>());
  const T = m.triangles;
  for (let t = 0; t < T.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = T[t + k];
      const b = T[t + ((k + 1) % 3)];
      nb[a].add(b);
      nb[b].add(a);
    }
  return nb.map((s) => [...s]);
}

/** A uniform hash grid over points for nearest and radius queries. */
export class PointGrid {
  readonly cell: number;
  private map = new Map<string, number[]>();
  private P: ArrayLike<number>;
  constructor(P: ArrayLike<number>, cell: number) {
    this.P = P;
    this.cell = cell;
    for (let v = 0; v < P.length / 3; v++) {
      const k = this.key(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]);
      const l = this.map.get(k);
      if (l) l.push(v);
      else this.map.set(k, [v]);
    }
  }
  private key(x: number, y: number, z: number): string {
    return `${Math.floor(x / this.cell)},${Math.floor(y / this.cell)},${Math.floor(z / this.cell)}`;
  }
  /** Vertices within r of p. */
  within(p: Vec3, r: number): number[] {
    const out: number[] = [];
    const c = this.cell;
    const n = Math.ceil(r / c);
    const ix = Math.floor(p[0] / c);
    const iy = Math.floor(p[1] / c);
    const iz = Math.floor(p[2] / c);
    for (let x = ix - n; x <= ix + n; x++)
      for (let y = iy - n; y <= iy + n; y++)
        for (let z = iz - n; z <= iz + n; z++) {
          const l = this.map.get(`${x},${y},${z}`);
          if (!l) continue;
          for (const v of l)
            if (
              Math.hypot(
                this.P[v * 3] - p[0],
                this.P[v * 3 + 1] - p[1],
                this.P[v * 3 + 2] - p[2],
              ) <= r
            )
              out.push(v);
        }
    return out;
  }
  /** Nearest vertex to p (searching outwards). */
  nearest(p: Vec3, maxR = Infinity): number {
    let r = this.cell;
    for (let i = 0; i < 64 && r <= maxR * 2; i++, r *= 2) {
      const l = this.within(p, r);
      if (l.length) {
        let best = l[0];
        let bd = Infinity;
        for (const v of l) {
          const d = Math.hypot(
            this.P[v * 3] - p[0],
            this.P[v * 3 + 1] - p[1],
            this.P[v * 3 + 2] - p[2],
          );
          if (d < bd) {
            bd = d;
            best = v;
          }
        }
        return best;
      }
    }
    return -1;
  }
}

/** Mesh bounding box. */
export function boxOf(P: ArrayLike<number>): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3)
    for (let a = 0; a < 3; a++) {
      min[a] = Math.min(min[a], P[i + a]);
      max[a] = Math.max(max[a], P[i + a]);
    }
  return { min, max };
}
