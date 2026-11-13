// Small tools for seeded faceting: vectors, a seeded random source, smooth noise, a binary heap
// and a bounding volume tree over triangles (ray hits and closest points).

import type { Vec3 } from "./types.ts";

export const sub = (a: Vec3, b: Vec3): Vec3 => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
];
export const add = (a: Vec3, b: Vec3): Vec3 => [
  a[0] + b[0],
  a[1] + b[1],
  a[2] + b[2],
];
export const scale = (a: Vec3, k: number): Vec3 => [
  a[0] * k,
  a[1] * k,
  a[2] * k,
];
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

/** Point v of a flat position array. */
export const pt = (P: ArrayLike<number>, v: number): Vec3 => [
  P[v * 3],
  P[v * 3 + 1],
  P[v * 3 + 2],
];

/** Unnormalised normal of triangle (a, b, c): length is twice the area. */
export function triN(
  P: ArrayLike<number>,
  a: number,
  b: number,
  c: number,
): Vec3 {
  const ux = P[b * 3] - P[a * 3];
  const uy = P[b * 3 + 1] - P[a * 3 + 1];
  const uz = P[b * 3 + 2] - P[a * 3 + 2];
  const wx = P[c * 3] - P[a * 3];
  const wy = P[c * 3 + 1] - P[a * 3 + 1];
  const wz = P[c * 3 + 2] - P[a * 3 + 2];
  return [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx];
}

/** The three corner angles of a triangle, degrees. */
export function angles3(a: Vec3, b: Vec3, c: Vec3): [number, number, number] {
  const ang = (p: Vec3, q: Vec3, r: Vec3) => {
    const u = sub(q, p);
    const w = sub(r, p);
    const lu = len(u);
    const lw = len(w);
    if (lu === 0 || lw === 0) return 0;
    const c0 = Math.max(-1, Math.min(1, dot(u, w) / (lu * lw)));
    return (Math.acos(c0) * 180) / Math.PI;
  };
  return [ang(a, b, c), ang(b, c, a), ang(c, a, b)];
}

export const minAngleOf = (a: Vec3, b: Vec3, c: Vec3): number =>
  Math.min(...angles3(a, b, c));

/** Seeded random numbers in [0, 1) (mulberry32). */
export function rng(seed: number): () => number {
  let s = seed >>> 0 || 0x9e3779b9;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth value noise in [-1, 1] on a lattice of spacing `cell`, seeded. */
export function noise3(seed: number, cell: number): (p: Vec3) => number {
  const h = (x: number, y: number, z: number) => {
    let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263);
    n ^= Math.imul(z, 2147483647) ^ Math.imul(seed + 1, 1274126177);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return (((n ^ (n >>> 16)) >>> 0) / 4294967295) * 2 - 1;
  };
  const sm = (t: number) => t * t * (3 - 2 * t);
  return (p) => {
    const fx = p[0] / cell;
    const fy = p[1] / cell;
    const fz = p[2] / cell;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const z0 = Math.floor(fz);
    const tx = sm(fx - x0);
    const ty = sm(fy - y0);
    const tz = sm(fz - z0);
    let out = 0;
    for (let i = 0; i < 2; i++)
      for (let j = 0; j < 2; j++)
        for (let k = 0; k < 2; k++)
          out +=
            h(x0 + i, y0 + j, z0 + k) *
            (i ? tx : 1 - tx) *
            (j ? ty : 1 - ty) *
            (k ? tz : 1 - tz);
    return out;
  };
}

/** Binary min-heap of (key, value) with lazy deletion by the caller. */
export class Heap {
  keys: number[] = [];
  vals: number[] = [];
  get size(): number {
    return this.keys.length;
  }
  push(key: number, val: number): void {
    const K = this.keys;
    const V = this.vals;
    let i = K.length;
    K.push(key);
    V.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (K[p] <= key) break;
      K[i] = K[p];
      V[i] = V[p];
      i = p;
    }
    K[i] = key;
    V[i] = val;
  }
  /** Pops the smallest; returns its value, its key in `lastKey`. */
  lastKey = 0;
  pop(): number {
    const K = this.keys;
    const V = this.vals;
    const top = V[0];
    this.lastKey = K[0];
    const k = K.pop() as number;
    const v = V.pop() as number;
    const n = K.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && K[c + 1] < K[c]) c++;
        if (K[c] >= k) break;
        K[i] = K[c];
        V[i] = V[c];
        i = c;
      }
      K[i] = k;
      V[i] = v;
    }
    return top;
  }
}

/** Bounding volume tree over a triangle list: first ray hit and closest point. */
export class TriTree {
  private P: ArrayLike<number>;
  private T: ArrayLike<number>;
  private order: Int32Array;
  private lo: Float64Array;
  private hi: Float64Array;
  private left: Int32Array;
  private right: Int32Array;
  private start: Int32Array;
  private count: Int32Array;
  private nodes = 0;

  /** `tris` lists the triangles to include (default all). */
  constructor(P: ArrayLike<number>, T: ArrayLike<number>, tris?: number[]) {
    this.P = P;
    this.T = T;
    const list = tris ?? Array.from({ length: T.length / 3 }, (_, i) => i);
    const n = list.length;
    this.order = Int32Array.from(list);
    const cap = Math.max(1, 2 * n);
    this.lo = new Float64Array(cap * 3);
    this.hi = new Float64Array(cap * 3);
    this.left = new Int32Array(cap).fill(-1);
    this.right = new Int32Array(cap).fill(-1);
    this.start = new Int32Array(cap);
    this.count = new Int32Array(cap);
    const cen = new Float64Array(T.length);
    for (const t of list)
      for (let a = 0; a < 3; a++)
        cen[t * 3 + a] =
          (P[T[t * 3] * 3 + a] +
            P[T[t * 3 + 1] * 3 + a] +
            P[T[t * 3 + 2] * 3 + a]) /
          3;
    if (n > 0) this.build(0, n, cen);
  }

  private build(s: number, e: number, cen: Float64Array): number {
    const id = this.nodes++;
    const P = this.P;
    const T = this.T;
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    const clo = [Infinity, Infinity, Infinity];
    const chi = [-Infinity, -Infinity, -Infinity];
    for (let i = s; i < e; i++) {
      const t = this.order[i];
      for (let k = 0; k < 3; k++) {
        const v = T[t * 3 + k];
        for (let a = 0; a < 3; a++) {
          const x = P[v * 3 + a];
          if (x < lo[a]) lo[a] = x;
          if (x > hi[a]) hi[a] = x;
        }
      }
      for (let a = 0; a < 3; a++) {
        const c = cen[t * 3 + a];
        if (c < clo[a]) clo[a] = c;
        if (c > chi[a]) chi[a] = c;
      }
    }
    for (let a = 0; a < 3; a++) {
      this.lo[id * 3 + a] = lo[a];
      this.hi[id * 3 + a] = hi[a];
    }
    if (e - s <= 4) {
      this.start[id] = s;
      this.count[id] = e - s;
      return id;
    }
    let ax = 0;
    for (let a = 1; a < 3; a++) if (chi[a] - clo[a] > chi[ax] - clo[ax]) ax = a;
    const sorted = Array.from(this.order.subarray(s, e)).sort(
      (x, y) => cen[x * 3 + ax] - cen[y * 3 + ax],
    );
    this.order.set(sorted, s);
    const m = (s + e) >> 1;
    this.count[id] = 0;
    this.left[id] = this.build(s, m, cen);
    this.right[id] = this.build(m, e, cen);
    return id;
  }

  /** First hit along origin + t * dir for t in (tMin, tMax); null if none. */
  ray(
    o: Vec3,
    d: Vec3,
    tMin = 1e-9,
    tMax = Infinity,
    skip?: (t: number) => boolean,
  ): { tri: number; t: number } | null {
    if (this.nodes === 0) return null;
    let best: { tri: number; t: number } | null = null;
    let bestT = tMax;
    const inv = [1 / d[0], 1 / d[1], 1 / d[2]];
    const stack = [0];
    while (stack.length) {
      const n = stack.pop() as number;
      let t0 = tMin;
      let t1 = bestT;
      for (let a = 0; a < 3; a++) {
        let ta = (this.lo[n * 3 + a] - o[a]) * inv[a];
        let tb = (this.hi[n * 3 + a] - o[a]) * inv[a];
        if (ta > tb) [ta, tb] = [tb, ta];
        if (Number.isNaN(ta)) ta = -Infinity;
        if (Number.isNaN(tb)) tb = Infinity;
        t0 = Math.max(t0, ta);
        t1 = Math.min(t1, tb);
      }
      if (t0 > t1 * (1 + 1e-12) + 1e-15) continue;
      if (this.left[n] < 0) {
        for (let i = this.start[n]; i < this.start[n] + this.count[n]; i++) {
          const tri = this.order[i];
          if (skip && skip(tri)) continue;
          const h = this.rayTri(o, d, tri);
          if (h !== null && h > tMin && h < bestT) {
            bestT = h;
            best = { tri, t: h };
          }
        }
      } else stack.push(this.left[n], this.right[n]);
    }
    return best;
  }

  private rayTri(o: Vec3, d: Vec3, tri: number): number | null {
    const P = this.P;
    const T = this.T;
    const a = T[tri * 3];
    const b = T[tri * 3 + 1];
    const c = T[tri * 3 + 2];
    const e1: Vec3 = [
      P[b * 3] - P[a * 3],
      P[b * 3 + 1] - P[a * 3 + 1],
      P[b * 3 + 2] - P[a * 3 + 2],
    ];
    const e2: Vec3 = [
      P[c * 3] - P[a * 3],
      P[c * 3 + 1] - P[a * 3 + 1],
      P[c * 3 + 2] - P[a * 3 + 2],
    ];
    const h = cross(d, e2);
    const det = dot(e1, h);
    if (Math.abs(det) < 1e-300) return null;
    const f = 1 / det;
    const s: Vec3 = [o[0] - P[a * 3], o[1] - P[a * 3 + 1], o[2] - P[a * 3 + 2]];
    const u = f * dot(s, h);
    if (u < -1e-12 || u > 1 + 1e-12) return null;
    const q = cross(s, e1);
    const v = f * dot(d, q);
    if (v < -1e-12 || u + v > 1 + 1e-12) return null;
    return f * dot(e2, q);
  }

  /** Closest point on the tree's triangles to p, within maxDist. */
  closest(
    p: Vec3,
    maxDist = Infinity,
  ): { tri: number; point: Vec3; dist: number } | null {
    if (this.nodes === 0) return null;
    let best: { tri: number; point: Vec3; dist: number } | null = null;
    let bd2 = maxDist === Infinity ? Infinity : maxDist * maxDist;
    const stack = [0];
    while (stack.length) {
      const n = stack.pop() as number;
      let d2 = 0;
      for (let a = 0; a < 3; a++) {
        const x = p[a];
        const l = this.lo[n * 3 + a];
        const h = this.hi[n * 3 + a];
        if (x < l) d2 += (l - x) * (l - x);
        else if (x > h) d2 += (x - h) * (x - h);
      }
      if (d2 > bd2) continue;
      if (this.left[n] < 0) {
        for (let i = this.start[n]; i < this.start[n] + this.count[n]; i++) {
          const tri = this.order[i];
          const T = this.T;
          const q = closestOnTri(
            p,
            pt(this.P, T[tri * 3]),
            pt(this.P, T[tri * 3 + 1]),
            pt(this.P, T[tri * 3 + 2]),
          );
          const dd =
            (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2;
          if (dd < bd2) {
            bd2 = dd;
            best = { tri, point: q, dist: Math.sqrt(dd) };
          }
        }
      } else {
        // nearer child last so it pops first
        const L = this.left[n];
        const R = this.right[n];
        const cl = this.centreDist(L, p);
        const cr = this.centreDist(R, p);
        if (cl < cr) stack.push(R, L);
        else stack.push(L, R);
      }
    }
    return best;
  }

  private centreDist(n: number, p: Vec3): number {
    let d = 0;
    for (let a = 0; a < 3; a++) {
      const c = (this.lo[n * 3 + a] + this.hi[n * 3 + a]) / 2;
      d += (c - p[a]) ** 2;
    }
    return d;
  }
}

/** Closest point to p on triangle (a, b, c) (Ericson). */
export function closestOnTri(p: Vec3, a: Vec3, b: Vec3, c: Vec3): Vec3 {
  const ab = sub(b, a);
  const ac = sub(c, a);
  const ap = sub(p, a);
  const d1 = dot(ab, ap);
  const d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b);
  const d3 = dot(ab, bp);
  const d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return add(a, scale(ab, d1 / (d1 - d3)));
  const cp = sub(p, c);
  const d5 = dot(ab, cp);
  const d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return add(a, scale(ac, d2 / (d2 - d6)));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0)
    return add(b, scale(sub(c, b), (d4 - d3) / (d4 - d3 + (d5 - d6))));
  const den = 1 / (va + vb + vc);
  return add(a, add(scale(ab, vb * den), scale(ac, vc * den)));
}

/** Edge key of an unordered vertex pair. */
export const ekey = (a: number, b: number): number =>
  a < b ? a * 4194304 + b : b * 4194304 + a;
