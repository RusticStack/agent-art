// Mesh maths the rig layer needs: neighbours, normals, the cotangent operator and a conjugate
// gradient solve, closest points by a bounding volume tree (with a filter on triangles), surface
// distances. Ported from the P0.8 proof (handover/P0.8/geom.ts) onto the toolset's mesh form.

import type { V3 } from "./math.ts";
import { cross, dot, len, norm, sub } from "./math.ts";

/** Any closed or open triangle mesh: positions in metres, three indices per triangle. */
export interface TriMesh {
  positions: ArrayLike<number>;
  triangles: ArrayLike<number>;
}

export const vcount = (m: TriMesh): number => m.positions.length / 3;
export const vtx = (m: TriMesh, i: number): V3 => [
  m.positions[3 * i],
  m.positions[3 * i + 1],
  m.positions[3 * i + 2],
];

/** One-ring neighbours per vertex (sorted, so results do not depend on triangle order). */
export function neighbours(m: TriMesh): Int32Array[] {
  const nb: Set<number>[] = Array.from({ length: vcount(m) }, () => new Set());
  const T = m.triangles;
  for (let t = 0; t < T.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = T[t + k],
        b = T[t + ((k + 1) % 3)];
      nb[a].add(b);
      nb[b].add(a);
    }
  return nb.map((s) => Int32Array.from([...s].sort((a, b) => a - b)));
}

export function faceNormals(m: TriMesh): Float64Array {
  const T = m.triangles;
  const n = new Float64Array(T.length);
  for (let t = 0; t < T.length / 3; t++) {
    const a = vtx(m, T[3 * t]),
      b = vtx(m, T[3 * t + 1]),
      c = vtx(m, T[3 * t + 2]);
    n.set(norm(cross(sub(b, a), sub(c, a))), 3 * t);
  }
  return n;
}

/** Angle-weighted vertex normals. */
export function vertexNormals(m: TriMesh): Float64Array {
  const T = m.triangles;
  const n = new Float64Array(m.positions.length);
  for (let t = 0; t < T.length / 3; t++) {
    const ids = [T[3 * t], T[3 * t + 1], T[3 * t + 2]];
    const p = ids.map((i) => vtx(m, i));
    const f = norm(cross(sub(p[1], p[0]), sub(p[2], p[0])));
    for (let k = 0; k < 3; k++) {
      const e1 = norm(sub(p[(k + 1) % 3], p[k])),
        e2 = norm(sub(p[(k + 2) % 3], p[k]));
      const ang = Math.acos(Math.max(-1, Math.min(1, dot(e1, e2))));
      for (let d = 0; d < 3; d++) n[3 * ids[k] + d] += f[d] * ang;
    }
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
    n[i] /= l;
    n[i + 1] /= l;
    n[i + 2] /= l;
  }
  return n;
}

// ---------- sparse symmetric matrix, conjugate gradients ----------

export interface CSR {
  n: number;
  ptr: Int32Array;
  col: Int32Array;
  val: Float64Array;
}

export class Sparse {
  readonly n: number;
  readonly rows: Map<number, number>[];
  constructor(n: number) {
    this.n = n;
    this.rows = Array.from({ length: n }, () => new Map());
  }
  add(i: number, j: number, v: number): void {
    this.rows[i].set(j, (this.rows[i].get(j) ?? 0) + v);
  }
  compile(): CSR {
    const ptr = new Int32Array(this.n + 1);
    for (let i = 0; i < this.n; i++) ptr[i + 1] = ptr[i] + this.rows[i].size;
    const col = new Int32Array(ptr[this.n]),
      val = new Float64Array(ptr[this.n]);
    for (let i = 0; i < this.n; i++) {
      let k = ptr[i];
      for (const [j, v] of [...this.rows[i]].sort((a, b) => a[0] - b[0])) {
        col[k] = j;
        val[k] = v;
        k++;
      }
    }
    return { n: this.n, ptr, col, val };
  }
}

function mulCSR(A: CSR, x: Float64Array, y: Float64Array): void {
  for (let i = 0; i < A.n; i++) {
    let s = 0;
    for (let k = A.ptr[i]; k < A.ptr[i + 1]; k++) s += A.val[k] * x[A.col[k]];
    y[i] = s;
  }
}

/** Jacobi-preconditioned conjugate gradients for a symmetric positive definite matrix. */
export function cg(
  A: CSR,
  b: Float64Array,
  x0?: Float64Array,
  tol = 1e-9,
  maxIt = 5000,
): { x: Float64Array; iterations: number } {
  const n = A.n;
  const x = x0 ? Float64Array.from(x0) : new Float64Array(n);
  const diag = new Float64Array(n).fill(1);
  for (let i = 0; i < n; i++)
    for (let k = A.ptr[i]; k < A.ptr[i + 1]; k++)
      if (A.col[k] === i && A.val[k] > 0) diag[i] = A.val[k];
  const r = new Float64Array(n),
    z = new Float64Array(n),
    p = new Float64Array(n),
    q = new Float64Array(n);
  mulCSR(A, x, q);
  for (let i = 0; i < n; i++) r[i] = b[i] - q[i];
  let bn = 0;
  for (let i = 0; i < n; i++) bn += b[i] * b[i];
  bn = Math.sqrt(bn) || 1;
  for (let i = 0; i < n; i++) {
    z[i] = r[i] / diag[i];
    p[i] = z[i];
  }
  let rz = 0;
  for (let i = 0; i < n; i++) rz += r[i] * z[i];
  let it = 0;
  for (; it < maxIt; it++) {
    let rn = 0;
    for (let i = 0; i < n; i++) rn += r[i] * r[i];
    if (Math.sqrt(rn) / bn < tol) break;
    mulCSR(A, p, q);
    let pq = 0;
    for (let i = 0; i < n; i++) pq += p[i] * q[i];
    if (!(Math.abs(pq) > 1e-300)) break;
    const a = rz / pq;
    for (let i = 0; i < n; i++) {
      x[i] += a * p[i];
      r[i] -= a * q[i];
    }
    let rz2 = 0;
    for (let i = 0; i < n; i++) {
      z[i] = r[i] / diag[i];
      rz2 += r[i] * z[i];
    }
    const beta = rz2 / rz;
    rz = rz2;
    for (let i = 0; i < n; i++) p[i] = z[i] + beta * p[i];
  }
  return { x, iterations: it };
}

/** Cotangent stiffness (cotangents clamped to 1e-4..5 so the matrix stays positive) and lumped vertex areas. */
export function cotan(m: TriMesh): { L: Sparse; area: Float64Array } {
  const n = vcount(m);
  const L = new Sparse(n);
  const area = new Float64Array(n);
  const T = m.triangles;
  for (let t = 0; t < T.length; t += 3) {
    const ids = [T[t], T[t + 1], T[t + 2]];
    const p = ids.map((i) => vtx(m, i));
    const A = len(cross(sub(p[1], p[0]), sub(p[2], p[0]))) / 2;
    for (let k = 0; k < 3; k++) {
      area[ids[k]] += A / 3;
      const i = ids[(k + 1) % 3],
        j = ids[(k + 2) % 3];
      const u = sub(p[(k + 1) % 3], p[k]),
        v = sub(p[(k + 2) % 3], p[k]);
      const ct = Math.max(
        -5,
        Math.min(5, dot(u, v) / (len(cross(u, v)) || 1e-12)),
      );
      const w = Math.max(ct, 1e-4) / 2;
      L.add(i, j, -w);
      L.add(j, i, -w);
      L.add(i, i, w);
      L.add(j, j, w);
    }
  }
  return { L, area };
}

// ---------- closest point on a triangle (Ericson 5.1.5) ----------

export function closestOnTri(
  p: V3,
  a: V3,
  b: V3,
  c: V3,
): { point: V3; bary: V3 } {
  const ab = sub(b, a),
    ac = sub(c, a),
    ap = sub(p, a);
  const d1 = dot(ab, ap),
    d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return { point: a, bary: [1, 0, 0] };
  const bp = sub(p, b),
    d3 = dot(ab, bp),
    d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return { point: b, bary: [0, 1, 0] };
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return {
      point: [a[0] + ab[0] * v, a[1] + ab[1] * v, a[2] + ab[2] * v],
      bary: [1 - v, v, 0],
    };
  }
  const cp = sub(p, c),
    d5 = dot(ab, cp),
    d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return { point: c, bary: [0, 0, 1] };
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return {
      point: [a[0] + ac[0] * w, a[1] + ac[1] * w, a[2] + ac[2] * w],
      bary: [1 - w, 0, w],
    };
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return {
      point: [
        b[0] + (c[0] - b[0]) * w,
        b[1] + (c[1] - b[1]) * w,
        b[2] + (c[2] - b[2]) * w,
      ],
      bary: [0, 1 - w, w],
    };
  }
  const den = 1 / (va + vb + vc);
  const v = vb * den,
    w = vc * den;
  return {
    point: [
      a[0] + ab[0] * v + ac[0] * w,
      a[1] + ab[1] * v + ac[1] * w,
      a[2] + ab[2] * v + ac[2] * w,
    ],
    bary: [1 - v - w, v, w],
  };
}

/** A tree over triangles for closest points (with a triangle filter) and ray hits. */
/** Scratch of closestOnTriS: the point (x y z). */
const CT = new Float64Array(3);

/**
 * closestOnTri on scalars, the same expressions in the same order: the point into CT (no tuple).
 * a at (a0 a1 a2), b, c; p the query.
 */
function closestOnTriS(
  p0: number,
  p1: number,
  p2: number,
  a0: number,
  a1: number,
  a2: number,
  b0: number,
  b1: number,
  b2: number,
  c0: number,
  c1: number,
  c2: number,
): void {
  const ab0 = b0 - a0,
    ab1 = b1 - a1,
    ab2 = b2 - a2,
    ac0 = c0 - a0,
    ac1 = c1 - a1,
    ac2 = c2 - a2,
    ap0 = p0 - a0,
    ap1 = p1 - a1,
    ap2 = p2 - a2;
  const d1 = ab0 * ap0 + ab1 * ap1 + ab2 * ap2,
    d2 = ac0 * ap0 + ac1 * ap1 + ac2 * ap2;
  if (d1 <= 0 && d2 <= 0) {
    CT[0] = a0;
    CT[1] = a1;
    CT[2] = a2;
    return;
  }
  const bp0 = p0 - b0,
    bp1 = p1 - b1,
    bp2 = p2 - b2;
  const d3 = ab0 * bp0 + ab1 * bp1 + ab2 * bp2,
    d4 = ac0 * bp0 + ac1 * bp1 + ac2 * bp2;
  if (d3 >= 0 && d4 <= d3) {
    CT[0] = b0;
    CT[1] = b1;
    CT[2] = b2;
    return;
  }
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    CT[0] = a0 + ab0 * v;
    CT[1] = a1 + ab1 * v;
    CT[2] = a2 + ab2 * v;
    return;
  }
  const cp0 = p0 - c0,
    cp1 = p1 - c1,
    cp2 = p2 - c2;
  const d5 = ab0 * cp0 + ab1 * cp1 + ab2 * cp2,
    d6 = ac0 * cp0 + ac1 * cp1 + ac2 * cp2;
  if (d6 >= 0 && d5 <= d6) {
    CT[0] = c0;
    CT[1] = c1;
    CT[2] = c2;
    return;
  }
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    CT[0] = a0 + ac0 * w;
    CT[1] = a1 + ac1 * w;
    CT[2] = a2 + ac2 * w;
    return;
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    CT[0] = b0 + (c0 - b0) * w;
    CT[1] = b1 + (c1 - b1) * w;
    CT[2] = b2 + (c2 - b2) * w;
    return;
  }
  const den = 1 / (va + vb + vc);
  const v = vb * den,
    w = vc * den;
  CT[0] = a0 + ab0 * v + ac0 * w;
  CT[1] = a1 + ab1 * v + ac1 * w;
  CT[2] = a2 + ab2 * v + ac2 * w;
}

/** A TriTree's arrays as data (what the native kernel reads). */
export interface TriTreeData {
  positions: Float64Array;
  triangles: Uint32Array;
  items: Int32Array;
  /** Per node: min x y z, max x y z. */
  box: Float64Array;
  first: Int32Array;
  count: Int32Array;
  second: Int32Array;
  nodes: number;
}

export class TriTree {
  readonly m: TriMesh;
  private items: Int32Array;
  private box: Float64Array;
  private first: Int32Array;
  private count: Int32Array;
  private second: Int32Array;
  private nodes = 0;

  constructor(m: TriMesh) {
    this.m = m;
    const T = m.triangles.length / 3;
    const cap = 2 * T + 2;
    this.items = Int32Array.from({ length: T }, (_, i) => i);
    this.box = new Float64Array(cap * 6);
    this.first = new Int32Array(cap);
    this.count = new Int32Array(cap);
    this.second = new Int32Array(cap);
    const cen = new Float64Array(T * 3);
    for (let t = 0; t < T; t++)
      for (let a = 0; a < 3; a++)
        cen[3 * t + a] =
          (m.positions[3 * m.triangles[3 * t] + a] +
            m.positions[3 * m.triangles[3 * t + 1] + a] +
            m.positions[3 * m.triangles[3 * t + 2] + a]) /
          3;
    if (T) this.build(cen, 0, T);
  }

  private build(cen: Float64Array, lo: number, hi: number): number {
    const n = this.nodes++;
    const b = this.box,
      o = n * 6,
      P = this.m.positions,
      Tr = this.m.triangles;
    b[o] = b[o + 1] = b[o + 2] = Infinity;
    b[o + 3] = b[o + 4] = b[o + 5] = -Infinity;
    const cl = [Infinity, Infinity, Infinity],
      ch = [-Infinity, -Infinity, -Infinity];
    for (let i = lo; i < hi; i++) {
      const t = this.items[i];
      for (let k = 0; k < 3; k++) {
        const v = Tr[3 * t + k] * 3;
        for (let a = 0; a < 3; a++) {
          const x = P[v + a];
          if (x < b[o + a]) b[o + a] = x;
          if (x > b[o + 3 + a]) b[o + 3 + a] = x;
        }
      }
      for (let a = 0; a < 3; a++) {
        const c = cen[3 * t + a];
        if (c < cl[a]) cl[a] = c;
        if (c > ch[a]) ch[a] = c;
      }
    }
    if (hi - lo <= 4) {
      this.first[n] = lo;
      this.count[n] = hi - lo;
      return n;
    }
    const ext = [ch[0] - cl[0], ch[1] - cl[1], ch[2] - cl[2]];
    const ax =
      ext[0] >= ext[1] && ext[0] >= ext[2] ? 0 : ext[1] >= ext[2] ? 1 : 2;
    const part = Array.from(this.items.subarray(lo, hi)).sort(
      (p, q) => cen[3 * p + ax] - cen[3 * q + ax] || p - q,
    );
    this.items.set(part, lo);
    const mid = (lo + hi) >> 1;
    this.count[n] = 0;
    this.first[n] = this.build(cen, lo, mid);
    this.second[n] = this.build(cen, mid, hi);
    return n;
  }

  private boxDist2(n: number, p: V3): number {
    let s = 0;
    const o = n * 6,
      b = this.box;
    for (let a = 0; a < 3; a++) {
      const v =
        p[a] < b[o + a]
          ? b[o + a] - p[a]
          : p[a] > b[o + 3 + a]
            ? p[a] - b[o + 3 + a]
            : 0;
      s += v * v;
    }
    return s;
  }

  private corner(t: number, k: number): V3 {
    return vtx(this.m, this.m.triangles[3 * t + k]);
  }

  /** Closest surface point within `reach` metres among triangles `accept` lets through; tri -1 when none. */
  closest(
    p: V3,
    reach = Infinity,
    accept?: (tri: number, point: V3) => boolean,
  ): { point: V3; tri: number; bary: V3; dist: number } {
    let best = reach * reach,
      bp: V3 = [0, 0, 0],
      bt = -1,
      bb: V3 = [1, 0, 0];
    if (!this.nodes) return { point: bp, tri: -1, bary: bb, dist: Infinity };
    const stack = [0];
    while (stack.length) {
      const n = stack.pop()!;
      if (this.boxDist2(n, p) >= best) continue;
      if (this.count[n]) {
        for (let i = this.first[n]; i < this.first[n] + this.count[n]; i++) {
          const t = this.items[i];
          const r = closestOnTri(
            p,
            this.corner(t, 0),
            this.corner(t, 1),
            this.corner(t, 2),
          );
          const d2 =
            (r.point[0] - p[0]) ** 2 +
            (r.point[1] - p[1]) ** 2 +
            (r.point[2] - p[2]) ** 2;
          if (d2 < best && (!accept || accept(t, r.point))) {
            best = d2;
            bp = r.point;
            bt = t;
            bb = r.bary;
          }
        }
      } else {
        const l = this.first[n],
          r = this.second[n];
        if (this.boxDist2(l, p) < this.boxDist2(r, p)) stack.push(r, l);
        else stack.push(l, r);
      }
    }
    return {
      point: bp,
      tri: bt,
      bary: bb,
      dist: bt < 0 ? Infinity : Math.sqrt(best),
    };
  }

  /** The tree as data (positions and triangles copied to typed arrays once). */
  data(): TriTreeData {
    if (!this.packed)
      this.packed = {
        positions: Float64Array.from(this.m.positions),
        triangles: Uint32Array.from(this.m.triangles),
        items: this.items,
        box: this.box,
        first: this.first,
        count: this.count,
        second: this.second,
        nodes: this.nodes,
      };
    return this.packed;
  }
  private packed: TriTreeData | null = null;
  private stack3 = new Int32Array(64);

  /**
   * closest(p, reach) on scalars, the same bits and the same triangle: the triangle (-1 when none);
   * the point and the distance into `TriTree.hit` (x y z dist). No accept filter.
   */
  closest3(x: number, y: number, z: number, reach = Infinity): number {
    const H = TriTree.hit;
    let best = reach * reach,
      bt = -1;
    H[0] = 0;
    H[1] = 0;
    H[2] = 0;
    if (!this.nodes) {
      H[3] = Infinity;
      return -1;
    }
    const D = this.data();
    const P = D.positions,
      Tr = D.triangles,
      b = this.box;
    const bd2 = (n: number) => {
      const o = n * 6;
      const v0 = x < b[o] ? b[o] - x : x > b[o + 3] ? x - b[o + 3] : 0;
      const v1 = y < b[o + 1] ? b[o + 1] - y : y > b[o + 4] ? y - b[o + 4] : 0;
      const v2 = z < b[o + 2] ? b[o + 2] - z : z > b[o + 5] ? z - b[o + 5] : 0;
      let s = 0;
      s += v0 * v0;
      s += v1 * v1;
      s += v2 * v2;
      return s;
    };
    let st = this.stack3,
      sp = 0;
    st[sp++] = 0;
    while (sp) {
      const n = st[--sp];
      if (bd2(n) >= best) continue;
      if (this.count[n]) {
        for (let i = this.first[n]; i < this.first[n] + this.count[n]; i++) {
          const t = this.items[i];
          const ia = 3 * Tr[3 * t],
            ib = 3 * Tr[3 * t + 1],
            ic = 3 * Tr[3 * t + 2];
          closestOnTriS(
            x,
            y,
            z,
            P[ia],
            P[ia + 1],
            P[ia + 2],
            P[ib],
            P[ib + 1],
            P[ib + 2],
            P[ic],
            P[ic + 1],
            P[ic + 2],
          );
          const e0 = CT[0] - x,
            e1 = CT[1] - y,
            e2 = CT[2] - z;
          const d2 = e0 * e0 + e1 * e1 + e2 * e2;
          if (d2 < best) {
            best = d2;
            bt = t;
            H[0] = CT[0];
            H[1] = CT[1];
            H[2] = CT[2];
          }
        }
      } else {
        if (sp + 2 > st.length) {
          const g = new Int32Array(st.length * 2);
          g.set(st);
          st = this.stack3 = g;
        }
        const l = this.first[n],
          r = this.second[n];
        if (bd2(l) < bd2(r)) {
          st[sp++] = r;
          st[sp++] = l;
        } else {
          st[sp++] = l;
          st[sp++] = r;
        }
      }
    }
    H[3] = bt < 0 ? Infinity : Math.sqrt(best);
    return bt;
  }
  /** closest3's point and distance: x y z dist. */
  static readonly hit = new Float64Array(4);

  /** True when the segment from o along unit d meets a triangle before `tmax`. */
  anyHit(o: V3, d: V3, tmax: number, skip = -1): boolean {
    if (!this.nodes) return false;
    const inv = [1 / d[0], 1 / d[1], 1 / d[2]];
    const stack = [0];
    const b = this.box;
    while (stack.length) {
      const n = stack.pop()!;
      const ob = n * 6;
      let t0 = 0,
        t1 = tmax;
      for (let a = 0; a < 3; a++) {
        let x = (b[ob + a] - o[a]) * inv[a],
          y = (b[ob + 3 + a] - o[a]) * inv[a];
        if (x > y) [x, y] = [y, x];
        if (x > t0) t0 = x;
        if (y < t1) t1 = y;
      }
      if (t0 > t1 + 1e-12) continue;
      if (!this.count[n]) {
        stack.push(this.first[n], this.second[n]);
        continue;
      }
      for (let i = this.first[n]; i < this.first[n] + this.count[n]; i++) {
        const t = this.items[i];
        if (t === skip) continue;
        const A = this.corner(t, 0),
          B = this.corner(t, 1),
          C = this.corner(t, 2);
        const e1 = sub(B, A),
          e2 = sub(C, A);
        const pv = cross(d, e2);
        const det = dot(e1, pv);
        if (Math.abs(det) < 1e-18) continue;
        const id = 1 / det;
        const s = sub(o, A);
        const u = dot(s, pv) * id;
        if (u < 0 || u > 1) continue;
        const qv = cross(s, e1);
        const v = dot(d, qv) * id;
        if (v < 0 || u + v > 1) continue;
        const tt = dot(e2, qv) * id;
        if (tt > 1e-9 && tt < tmax) return true;
      }
    }
    return false;
  }
}

/** Surface distance (along edges, Dijkstra) from a set of seed vertices with start values. */
export function edgeDistance(
  m: TriMesh,
  nb: Int32Array[],
  seeds: Map<number, number>,
  limit = Infinity,
): Float64Array {
  const n = vcount(m);
  const D = new Float64Array(n).fill(Infinity);
  // binary heap of [dist, vertex]
  const hd: number[] = [],
    hv: number[] = [];
  const push = (d: number, v: number) => {
    hd.push(d);
    hv.push(v);
    let i = hd.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (hd[p] <= hd[i]) break;
      [hd[p], hd[i]] = [hd[i], hd[p]];
      [hv[p], hv[i]] = [hv[i], hv[p]];
      i = p;
    }
  };
  const pop = (): [number, number] => {
    const top: [number, number] = [hd[0], hv[0]];
    const ld = hd.pop()!,
      lv = hv.pop()!;
    if (hd.length) {
      hd[0] = ld;
      hv[0] = lv;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1,
          r = l + 1;
        let s = i;
        if (l < hd.length && hd[l] < hd[s]) s = l;
        if (r < hd.length && hd[r] < hd[s]) s = r;
        if (s === i) break;
        [hd[s], hd[i]] = [hd[i], hd[s]];
        [hv[s], hv[i]] = [hv[i], hv[s]];
        i = s;
      }
    }
    return top;
  };
  for (const [v, d] of [...seeds].sort((a, b) => a[0] - b[0])) {
    if (d < D[v]) {
      D[v] = d;
      push(d, v);
    }
  }
  while (hd.length) {
    const [d, v] = pop();
    if (d > D[v] || d > limit) continue;
    const pv = vtx(m, v);
    for (const u of nb[v]) {
      const nd = d + len(sub(vtx(m, u), pv));
      if (nd < D[u]) {
        D[u] = nd;
        push(nd, u);
      }
    }
  }
  return D;
}
