// A body's surface as a lookup for details laid on it (bands, recesses): the closest point and
// its face, the lift direction at a point (the face normal; on a crease the mean of the faces that
// meet there, lengthened so the offset is the same from every face), a cast along a direction,
// and a stated line carried onto the surface with a sample at every crease it crosses.
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import { closestOnTri } from "../kernel/mesh/seeded-util.ts";
import {
  add,
  boxOf,
  cross,
  dist,
  dot,
  len,
  lerp3,
  mul,
  norm,
  sub,
} from "./geom.ts";

export interface SurfacePoint {
  at: Vec3;
  tri: number;
  /** The face normal of `tri` (outward). */
  normal: Vec3;
  region: string;
}

/** Closest-point and ray lookups on a closed region mesh. */
export class SurfaceIndex {
  readonly mesh: RegionMesh;
  readonly size: number;
  private cell: number;
  private cells = new Map<string, number[]>();
  private normals: Vec3[] = [];
  private eps: number;

  constructor(mesh: RegionMesh) {
    this.mesh = mesh;
    const { min, max } = boxOf(mesh.positions);
    this.size = Math.max(
      max[0] - min[0],
      max[1] - min[1],
      max[2] - min[2],
      1e-3,
    );
    const T = mesh.triangles;
    const n = T.length / 3;
    let edge = 0;
    for (let t = 0; t < n; t++) {
      const [a, b, c] = this.tri(t);
      edge += dist(a, b) + dist(b, c) + dist(c, a);
      const nn = cross(sub(b, a), sub(c, a));
      const l = len(nn);
      this.normals.push(l > 0 ? mul(nn, 1 / l) : [0, 1, 0]);
    }
    this.cell = Math.max(edge / (3 * Math.max(n, 1)), this.size / 200);
    this.eps = Math.max(1e-6, 2e-6 * this.size);
    for (let t = 0; t < n; t++) {
      const [a, b, c] = this.tri(t);
      const lo = [0, 1, 2].map((q) =>
        Math.floor(Math.min(a[q], b[q], c[q]) / this.cell),
      );
      const hi = [0, 1, 2].map((q) =>
        Math.floor(Math.max(a[q], b[q], c[q]) / this.cell),
      );
      for (let x = lo[0]; x <= hi[0]; x++)
        for (let y = lo[1]; y <= hi[1]; y++)
          for (let z = lo[2]; z <= hi[2]; z++) {
            const k = `${x},${y},${z}`;
            const l = this.cells.get(k);
            if (l) l.push(t);
            else this.cells.set(k, [t]);
          }
    }
  }

  tri(t: number): [Vec3, Vec3, Vec3] {
    const P = this.mesh.positions;
    const T = this.mesh.triangles;
    const v = (i: number): Vec3 => [
      P[T[i] * 3],
      P[T[i] * 3 + 1],
      P[T[i] * 3 + 2],
    ];
    return [v(t * 3), v(t * 3 + 1), v(t * 3 + 2)];
  }

  faceNormal(t: number): Vec3 {
    return this.normals[t];
  }

  regionOf(t: number): string {
    return this.mesh.regions[this.mesh.region[t]].name;
  }

  /** Triangles in the cells within `r` of p. */
  private near(p: Vec3, r: number): number[] {
    const c = this.cell;
    const lo = p.map((x) => Math.floor((x - r) / c));
    const hi = p.map((x) => Math.floor((x + r) / c));
    const out = new Set<number>();
    for (let x = lo[0]; x <= hi[0]; x++)
      for (let y = lo[1]; y <= hi[1]; y++)
        for (let z = lo[2]; z <= hi[2]; z++) {
          const l = this.cells.get(`${x},${y},${z}`);
          if (l) for (const t of l) out.add(t);
        }
    return [...out];
  }

  /** The closest point of the surface to p. */
  closest(p: Vec3): SurfacePoint {
    let r = this.cell;
    let best = { d: Infinity, at: p, tri: -1 };
    for (let round = 0; round < 40; round++) {
      for (const t of this.near(p, r)) {
        const [a, b, c] = this.tri(t);
        const q = closestOnTri(p, a, b, c);
        const d = dist(p, q);
        if (d < best.d - 1e-12) best = { d, at: q, tri: t };
      }
      if (best.tri >= 0 && best.d <= r) break;
      r *= 2;
    }
    if (best.tri < 0) {
      // far from every cell: test every triangle
      for (let t = 0; t < this.normals.length; t++) {
        const [a, b, c] = this.tri(t);
        const q = closestOnTri(p, a, b, c);
        const d = dist(p, q);
        if (d < best.d) best = { d, at: q, tri: t };
      }
    }
    return {
      at: best.at,
      tri: best.tri,
      normal: this.normals[best.tri],
      region: this.regionOf(best.tri),
    };
  }

  /** The distinct normals of the faces that touch the surface point q (one on a face, two or more on a crease). */
  facesAt(q: Vec3, r = 0): Vec3[] {
    const out: Vec3[] = [];
    const reach = Math.max(r, this.eps);
    for (const t of this.near(q, reach * 4)) {
      const [a, b, c] = this.tri(t);
      if (dist(closestOnTri(q, a, b, c), q) > reach) continue;
      const n = this.normals[t];
      if (!out.some((m) => dot(m, n) > 0.99985)) out.push(n);
    }
    return out;
  }

  /**
   * The direction to lift a surface point by and the length factor: on a face its normal (1); on a
   * crease (or within r of one) the mean of the faces' normals, lengthened so the lift clears every face by the same.
   */
  liftAt(s: SurfacePoint, r = 0): { dir: Vec3; scale: number } {
    const ns = this.facesAt(s.at, r);
    if (ns.length < 2) return { dir: s.normal, scale: 1 };
    const dir = norm(ns.reduce((a, b) => add(a, b), [0, 0, 0] as Vec3));
    const least = Math.min(...ns.map((n) => dot(n, dir)));
    return { dir, scale: 1 / Math.max(least, 0.35) };
  }

  /**
   * Where the line through p along dir meets the surface: the hit nearest to p (either side), or
   * with `first` the first hit coming from far behind p (the surface seen from that side); null if none.
   */
  cast(p: Vec3, dir: Vec3, first = false): SurfacePoint | null {
    const d = norm(dir);
    const L = this.size * 4;
    const o = sub(p, mul(d, L));
    const P = this.mesh.positions;
    const T = this.mesh.triangles;
    let best: { f: number; t: number } | null = null;
    for (let t = 0; t < T.length / 3; t++) {
      const a = T[t * 3] * 3;
      const b = T[t * 3 + 1] * 3;
      const c = T[t * 3 + 2] * 3;
      const e1: Vec3 = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]];
      const e2: Vec3 = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
      const h = cross(d, e2);
      const det = dot(e1, h);
      if (Math.abs(det) < 1e-20) continue;
      const s: Vec3 = [o[0] - P[a], o[1] - P[a + 1], o[2] - P[a + 2]];
      const u = dot(s, h) / det;
      if (u < -1e-9 || u > 1 + 1e-9) continue;
      const q = cross(s, e1);
      const v = dot(d, q) / det;
      if (v < -1e-9 || u + v > 1 + 1e-9) continue;
      const f = dot(e2, q) / det;
      // the hit nearest to p, measured along the line (p sits at f = L)
      if (
        !best ||
        (first ? f < best.f : Math.abs(f - L) < Math.abs(best.f - L))
      )
        best = { f, t };
    }
    if (!best) return null;
    return {
      at: add(o, mul(d, best.f)),
      tri: best.t,
      normal: this.normals[best.t],
      region: this.regionOf(best.t),
    };
  }

  /** Carries a stated point onto the surface: along `along` when given, else to the closest point. */
  project(p: Vec3, along?: Vec3): SurfacePoint {
    if (along) {
      const c = this.cast(p, along, true);
      if (c) return c;
    }
    return this.closest(p);
  }
}

export interface LinePoint extends SurfacePoint {
  /** Set where the line crosses a crease: the crease's direction there. */
  crease?: Vec3;
}

/**
 * A stated polyline carried onto the surface: sampled every `step` metres, each sample carried
 * onto the surface, and a sample added wherever two following samples lie on faces that meet at a
 * crease (found by halving), with the crease's direction.
 */
export function surfaceLine(
  S: SurfaceIndex,
  pts: Vec3[],
  opts: { step: number; closed?: boolean; along?: Vec3; keepWithin?: number },
): LinePoint[] {
  const seq = opts.closed ? [...pts, pts[0]] : pts;
  const raw: Vec3[] = [];
  for (let i = 0; i + 1 < seq.length; i++) {
    const a = seq[i];
    const b = seq[i + 1];
    const n = Math.max(1, Math.ceil(dist(a, b) / opts.step));
    for (let k = 0; k < n; k++) raw.push(lerp3(a, b, k / n));
  }
  if (!opts.closed) raw.push(seq[seq.length - 1]);
  // samples that land within a fifth of a step of the last kept one are dropped (a line that
  // runs along the cast direction lands on one place); the ends are kept
  // a sample already within `keepWithin` of the surface stays where it is (a chord across a
  // concave corner is not pushed out onto one wall)
  const onAll: LinePoint[] = raw.map((p) => {
    const s = S.project(p, opts.along);
    return opts.keepWithin && dist(s.at, p) <= opts.keepWithin
      ? { ...s, at: p }
      : s;
  });
  const on: LinePoint[] = [];
  const rawKept: Vec3[] = [];
  onAll.forEach((p, i) => {
    const last = on[on.length - 1];
    const isEnd = !opts.closed && i === onAll.length - 1;
    if (last && dist(last.at, p.at) < 0.2 * opts.step) {
      if (!isEnd) return;
      on.pop();
      rawKept.pop();
    }
    on.push(p);
    rawKept.push(raw[i]);
  });
  const out: LinePoint[] = [];
  const crossAt = (a: Vec3, b: Vec3, na: Vec3): LinePoint | null => {
    // halve between a and b to the place where the face turns away from na
    let lo = 0;
    let hi = 1;
    for (let it = 0; it < 30; it++) {
      const m = (lo + hi) / 2;
      const s = S.project(lerp3(a, b, m), opts.along);
      if (dot(s.normal, na) > 0.9998) lo = m;
      else hi = m;
    }
    // the two faces either side; the crease is where their planes meet (a point inside a convex
    // corner lands on one face, not on the edge, so the edge is found from the planes)
    const sa = S.project(lerp3(a, b, lo), opts.along);
    const sb = S.project(lerp3(a, b, hi), opts.along);
    const n1 = sa.normal;
    const n2 = sb.normal;
    const c = cross(n1, n2);
    if (len(c) < 1e-6) return null;
    const m = lerp3(sa.at, sb.at, 0.5);
    const d1 = dot(n1, sa.at) - dot(n1, m);
    const d2 = dot(n2, sb.at) - dot(n2, m);
    const k12 = dot(n1, n2);
    const det = 1 - k12 * k12;
    const al = (d1 - k12 * d2) / det;
    const be = (d2 - k12 * d1) / det;
    const x = add(m, add(mul(n1, al), mul(n2, be)));
    const on2 = S.closest(x);
    if (dist(on2.at, x) > 1e-4 * S.size + 1e-6) return null;
    if (S.facesAt(on2.at, 1e-5 * S.size).length < 2) return null;
    return { ...on2, crease: norm(c) };
  };
  const n = on.length;
  for (let i = 0; i < n; i++) {
    out.push(on[i]);
    const j = i + 1;
    if (j >= n) break;
    if (dot(on[i].normal, on[j].normal) > 0.9998) continue;
    const c = crossAt(rawKept[i], rawKept[j], on[i].normal);
    if (c && dist(c.at, on[i].at) > 1e-6 && dist(c.at, on[j].at) > 1e-6)
      out.push(c);
  }
  return out;
}
