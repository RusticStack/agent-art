// P0.8 trial: shared mesh maths. Plain code, correct before fast. Not product code.
// Mesh: welded triangles in metres.

export type Mesh = { positions: Float64Array; indices: Uint32Array };
export type V3 = [number, number, number];

export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scl = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: V3): V3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const vtx = (m: Mesh, i: number): V3 => [
  m.positions[3 * i],
  m.positions[3 * i + 1],
  m.positions[3 * i + 2],
];

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Merge vertices closer than `eps` metres. */
export function weld(positions: ArrayLike<number>, indices: ArrayLike<number>, eps = 1e-7): Mesh {
  const map = new Map<string, number>();
  const remap = new Uint32Array(positions.length / 3);
  const out: number[] = [];
  for (let i = 0; i < remap.length; i++) {
    const k = `${Math.round(positions[3 * i] / eps)},${Math.round(positions[3 * i + 1] / eps)},${Math.round(positions[3 * i + 2] / eps)}`;
    let j = map.get(k);
    if (j === undefined) {
      j = out.length / 3;
      map.set(k, j);
      out.push(positions[3 * i], positions[3 * i + 1], positions[3 * i + 2]);
    }
    remap[i] = j;
  }
  const idx: number[] = [];
  for (let t = 0; t < indices.length; t += 3) {
    const a = remap[indices[t]], b = remap[indices[t + 1]], c = remap[indices[t + 2]];
    if (a !== b && b !== c && a !== c) idx.push(a, b, c);
  }
  return { positions: Float64Array.from(out), indices: Uint32Array.from(idx) };
}

/** 1 -> 4 midpoint subdivision, welded. */
export function subdivide(m: Mesh): Mesh {
  const pos = Array.from(m.positions);
  const mid = new Map<number, number>();
  const nv = m.positions.length / 3;
  const midpoint = (a: number, b: number) => {
    const k = a < b ? a * nv + b : b * nv + a;
    let r = mid.get(k);
    if (r === undefined) {
      r = pos.length / 3;
      pos.push((pos[3 * a] + pos[3 * b]) / 2, (pos[3 * a + 1] + pos[3 * b + 1]) / 2, (pos[3 * a + 2] + pos[3 * b + 2]) / 2);
      mid.set(k, r);
    }
    return r;
  };
  const idx: number[] = [];
  for (let t = 0; t < m.indices.length; t += 3) {
    const a = m.indices[t], b = m.indices[t + 1], c = m.indices[t + 2];
    const ab = midpoint(a, b), bc = midpoint(b, c), ca = midpoint(c, a);
    idx.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
  }
  return { positions: Float64Array.from(pos), indices: Uint32Array.from(idx) };
}

export function faceNormals(m: Mesh): Float64Array {
  const n = new Float64Array(m.indices.length);
  for (let t = 0; t < m.indices.length / 3; t++) {
    const a = vtx(m, m.indices[3 * t]), b = vtx(m, m.indices[3 * t + 1]), c = vtx(m, m.indices[3 * t + 2]);
    const f = norm(cross(sub(b, a), sub(c, a)));
    n.set(f, 3 * t);
  }
  return n;
}

/** Angle-weighted vertex normals. */
export function vertexNormals(m: Mesh): Float64Array {
  const n = new Float64Array(m.positions.length);
  for (let t = 0; t < m.indices.length / 3; t++) {
    const ids = [m.indices[3 * t], m.indices[3 * t + 1], m.indices[3 * t + 2]];
    const p = ids.map((i) => vtx(m, i));
    const f = norm(cross(sub(p[1], p[0]), sub(p[2], p[0])));
    for (let k = 0; k < 3; k++) {
      const e1 = norm(sub(p[(k + 1) % 3], p[k])), e2 = norm(sub(p[(k + 2) % 3], p[k]));
      const ang = Math.acos(Math.max(-1, Math.min(1, dot(e1, e2))));
      for (let d = 0; d < 3; d++) n[3 * ids[k] + d] += f[d] * ang;
    }
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
    n[i] /= l; n[i + 1] /= l; n[i + 2] /= l;
  }
  return n;
}

/** Vertex neighbour lists (one ring). */
export function neighbours(m: Mesh): number[][] {
  const nb: Set<number>[] = Array.from({ length: m.positions.length / 3 }, () => new Set());
  for (let t = 0; t < m.indices.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = m.indices[t + k], b = m.indices[t + ((k + 1) % 3)];
      nb[a].add(b); nb[b].add(a);
    }
  return nb.map((s) => [...s]);
}

// ---------- BVH over triangles ----------

export class BVH {
  m: Mesh;
  tri: Uint32Array; // triangle order
  // node arrays: bounds min/max, left child or first tri, count (0 = inner)
  bmin: Float64Array; bmax: Float64Array; left: Int32Array; first: Int32Array; count: Int32Array;
  nodes = 0;
  tp: Float64Array; // triangle corner positions, 9 per tri (in tri order)

  constructor(m: Mesh, leafSize = 4) {
    this.m = m;
    const n = m.indices.length / 3;
    this.tri = new Uint32Array(n);
    for (let i = 0; i < n; i++) this.tri[i] = i;
    const cap = 2 * n + 1;
    this.bmin = new Float64Array(cap * 3); this.bmax = new Float64Array(cap * 3);
    this.left = new Int32Array(cap); this.first = new Int32Array(cap); this.count = new Int32Array(cap);
    const cen = new Float64Array(n * 3);
    for (let t = 0; t < n; t++)
      for (let d = 0; d < 3; d++)
        cen[3 * t + d] = (m.positions[3 * m.indices[3 * t] + d] + m.positions[3 * m.indices[3 * t + 1] + d] + m.positions[3 * m.indices[3 * t + 2] + d]) / 3;
    this.right = new Int32Array(cap);
    const build0 = (lo: number, hi: number): number => {
      const node = this.nodes++;
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      const cmn = [Infinity, Infinity, Infinity], cmx = [-Infinity, -Infinity, -Infinity];
      for (let i = lo; i < hi; i++) {
        const t = this.tri[i];
        for (let k = 0; k < 3; k++) {
          const v = m.indices[3 * t + k];
          for (let d = 0; d < 3; d++) {
            const x = m.positions[3 * v + d];
            if (x < mn[d]) mn[d] = x;
            if (x > mx[d]) mx[d] = x;
          }
        }
        for (let d = 0; d < 3; d++) {
          const c = cen[3 * t + d];
          if (c < cmn[d]) cmn[d] = c;
          if (c > cmx[d]) cmx[d] = c;
        }
      }
      this.bmin.set(mn, 3 * node); this.bmax.set(mx, 3 * node);
      if (hi - lo <= leafSize) {
        this.first[node] = lo; this.count[node] = hi - lo;
        return node;
      }
      const ext = [cmx[0] - cmn[0], cmx[1] - cmn[1], cmx[2] - cmn[2]];
      const ax = ext[0] >= ext[1] && ext[0] >= ext[2] ? 0 : ext[1] >= ext[2] ? 1 : 2;
      const part = this.tri.subarray(lo, hi);
      const sorted = Array.from(part).sort((a, b) => cen[3 * a + ax] - cen[3 * b + ax]);
      part.set(sorted);
      const midI = (lo + hi) >> 1;
      this.count[node] = 0;
      this.left[node] = build0(lo, midI);
      this.right[node] = build0(midI, hi);
      return node;
    };
    build0(0, n);
    this.tp = new Float64Array(n * 9);
    for (let i = 0; i < n; i++) {
      const t = this.tri[i];
      for (let k = 0; k < 3; k++)
        for (let d = 0; d < 3; d++) this.tp[9 * i + 3 * k + d] = m.positions[3 * m.indices[3 * t + k] + d];
    }
  }
  right: Int32Array;

  #slab(node: number, o: V3, inv: V3, tmax: number): boolean {
    let t0 = 0, t1 = tmax;
    for (let d = 0; d < 3; d++) {
      let a = (this.bmin[3 * node + d] - o[d]) * inv[d];
      let b = (this.bmax[3 * node + d] - o[d]) * inv[d];
      if (a > b) { const s = a; a = b; b = s; }
      if (a > t0) t0 = a;
      if (b < t1) t1 = b;
      if (t0 > t1) return false;
    }
    return true;
  }

  /** Nearest hit distance along a unit ray within `tmax`, or Infinity. `anyHit` stops at the first. */
  ray(o: V3, d: V3, tmax: number, anyHit = false, skipTri = -1): { t: number; tri: number } {
    const inv: V3 = [1 / d[0], 1 / d[1], 1 / d[2]];
    const stack = [0];
    let best = tmax, bestTri = -1;
    const tp = this.tp;
    while (stack.length) {
      const node = stack.pop()!;
      if (!this.#slab(node, o, inv, best)) continue;
      if (this.count[node] > 0) {
        for (let i = this.first[node]; i < this.first[node] + this.count[node]; i++) {
          if (this.tri[i] === skipTri) continue;
          const b = 9 * i;
          const e1x = tp[b + 3] - tp[b], e1y = tp[b + 4] - tp[b + 1], e1z = tp[b + 5] - tp[b + 2];
          const e2x = tp[b + 6] - tp[b], e2y = tp[b + 7] - tp[b + 1], e2z = tp[b + 8] - tp[b + 2];
          const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
          const det = e1x * px + e1y * py + e1z * pz;
          if (Math.abs(det) < 1e-18) continue;
          const id = 1 / det;
          const sx = o[0] - tp[b], sy = o[1] - tp[b + 1], sz = o[2] - tp[b + 2];
          const u = (sx * px + sy * py + sz * pz) * id;
          if (u < 0 || u > 1) continue;
          const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
          const v = (d[0] * qx + d[1] * qy + d[2] * qz) * id;
          if (v < 0 || u + v > 1) continue;
          const t = (e2x * qx + e2y * qy + e2z * qz) * id;
          if (t > 1e-9 && t < best) {
            best = t; bestTri = this.tri[i];
            if (anyHit) return { t, tri: bestTri };
          }
        }
      } else {
        stack.push(this.left[node], this.right[node]);
      }
    }
    return { t: bestTri < 0 ? Infinity : best, tri: bestTri };
  }

  #boxDist2(node: number, p: V3): number {
    let s = 0;
    for (let d = 0; d < 3; d++) {
      const v = p[d] < this.bmin[3 * node + d] ? this.bmin[3 * node + d] - p[d] : p[d] > this.bmax[3 * node + d] ? p[d] - this.bmax[3 * node + d] : 0;
      s += v * v;
    }
    return s;
  }

  /** Closest point on the surface: point, triangle, barycentric weights of its three corners. */
  closest(p: V3): { point: V3; tri: number; bary: V3; dist: number } {
    let best = Infinity, bp: V3 = [0, 0, 0], bt = -1, bb: V3 = [1, 0, 0];
    const stack = [0];
    while (stack.length) {
      const node = stack.pop()!;
      if (this.#boxDist2(node, p) >= best) continue;
      if (this.count[node] > 0) {
        for (let i = this.first[node]; i < this.first[node] + this.count[node]; i++) {
          const b = 9 * i;
          const a: V3 = [this.tp[b], this.tp[b + 1], this.tp[b + 2]];
          const bv: V3 = [this.tp[b + 3], this.tp[b + 4], this.tp[b + 5]];
          const c: V3 = [this.tp[b + 6], this.tp[b + 7], this.tp[b + 8]];
          const r = closestOnTri(p, a, bv, c);
          const d2 = (r.point[0] - p[0]) ** 2 + (r.point[1] - p[1]) ** 2 + (r.point[2] - p[2]) ** 2;
          if (d2 < best) { best = d2; bp = r.point; bt = this.tri[i]; bb = r.bary; }
        }
      } else {
        const l = this.left[node], r = this.right[node];
        const dl = this.#boxDist2(l, p), dr = this.#boxDist2(r, p);
        if (dl < dr) stack.push(r, l); else stack.push(l, r);
      }
    }
    return { point: bp, tri: bt, bary: bb, dist: Math.sqrt(best) };
  }
}

/** Ericson, Real-Time Collision Detection 5.1.5. */
export function closestOnTri(p: V3, a: V3, b: V3, c: V3): { point: V3; bary: V3 } {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return { point: a, bary: [1, 0, 0] };
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return { point: b, bary: [0, 1, 0] };
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return { point: add(a, scl(ab, v)), bary: [1 - v, v, 0] };
  }
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return { point: c, bary: [0, 0, 1] };
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return { point: add(a, scl(ac, w)), bary: [1 - w, 0, w] };
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return { point: add(b, scl(sub(c, b), w)), bary: [0, 1 - w, w] };
  }
  const den = 1 / (va + vb + vc);
  const v = vb * den, w = vc * den;
  return { point: add(a, add(scl(ab, v), scl(ac, w))), bary: [1 - v - w, v, w] };
}

/**
 * Signed distance to a closed mesh: negative inside. Sign from the angle-weighted
 * pseudo-normal at the closest feature (vertex normal at a corner, face normal inside).
 */
export function signedDistance(bvh: BVH, vn: Float64Array, fn: Float64Array, p: V3) {
  const c = bvh.closest(p);
  const m = bvh.m;
  let n: V3;
  const zero = c.bary.filter((x) => x < 1e-9).length;
  if (zero === 2) {
    const k = c.bary.findIndex((x) => x >= 1e-9);
    const v = m.indices[3 * c.tri + k];
    n = [vn[3 * v], vn[3 * v + 1], vn[3 * v + 2]];
  } else if (zero === 1) {
    // on an edge: blend the corner normals of that edge (an approximation of the edge pseudo-normal)
    n = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      if (c.bary[k] < 1e-9) continue;
      const v = m.indices[3 * c.tri + k];
      n = add(n, [vn[3 * v], vn[3 * v + 1], vn[3 * v + 2]]);
    }
  } else n = [fn[3 * c.tri], fn[3 * c.tri + 1], fn[3 * c.tri + 2]];
  const s = dot(sub(p, c.point), n) < 0 ? -1 : 1;
  return { ...c, sd: s * c.dist };
}

// ---------- sparse symmetric matrix and conjugate gradients ----------

export class Sparse {
  n: number;
  rows: Map<number, number>[];
  constructor(n: number) {
    this.n = n;
    this.rows = Array.from({ length: n }, () => new Map());
  }
  add(i: number, j: number, v: number) {
    this.rows[i].set(j, (this.rows[i].get(j) ?? 0) + v);
  }
  compile() {
    const ptr = new Int32Array(this.n + 1);
    for (let i = 0; i < this.n; i++) ptr[i + 1] = ptr[i] + this.rows[i].size;
    const col = new Int32Array(ptr[this.n]), val = new Float64Array(ptr[this.n]);
    for (let i = 0; i < this.n; i++) {
      let k = ptr[i];
      for (const [j, v] of this.rows[i]) { col[k] = j; val[k] = v; k++; }
    }
    return { n: this.n, ptr, col, val };
  }
}
export type CSR = ReturnType<Sparse["compile"]>;

export function mul(A: CSR, x: Float64Array, y: Float64Array) {
  for (let i = 0; i < A.n; i++) {
    let s = 0;
    for (let k = A.ptr[i]; k < A.ptr[i + 1]; k++) s += A.val[k] * x[A.col[k]];
    y[i] = s;
  }
}

/** Jacobi-preconditioned conjugate gradients for a symmetric positive definite matrix. */
export function cg(A: CSR, b: Float64Array, x0?: Float64Array, tol = 1e-10, maxIt = 5000) {
  const n = A.n;
  const x = x0 ? Float64Array.from(x0) : new Float64Array(n);
  const diag = new Float64Array(n);
  for (let i = 0; i < n; i++)
    for (let k = A.ptr[i]; k < A.ptr[i + 1]; k++) if (A.col[k] === i) diag[i] = A.val[k];
  const r = new Float64Array(n), z = new Float64Array(n), p = new Float64Array(n), q = new Float64Array(n);
  mul(A, x, q);
  for (let i = 0; i < n; i++) r[i] = b[i] - q[i];
  const bn = Math.sqrt(b.reduce((s, v) => s + v * v, 0)) || 1;
  for (let i = 0; i < n; i++) { z[i] = r[i] / diag[i]; p[i] = z[i]; }
  let rz = 0;
  for (let i = 0; i < n; i++) rz += r[i] * z[i];
  let it = 0;
  for (; it < maxIt; it++) {
    let rn = 0;
    for (let i = 0; i < n; i++) rn += r[i] * r[i];
    if (Math.sqrt(rn) / bn < tol) break;
    mul(A, p, q);
    let pq = 0;
    for (let i = 0; i < n; i++) pq += p[i] * q[i];
    const a = rz / pq;
    for (let i = 0; i < n; i++) { x[i] += a * p[i]; r[i] -= a * q[i]; }
    let rz2 = 0;
    for (let i = 0; i < n; i++) { z[i] = r[i] / diag[i]; rz2 += r[i] * z[i]; }
    const beta = rz2 / rz;
    rz = rz2;
    for (let i = 0; i < n; i++) p[i] = z[i] + beta * p[i];
  }
  return { x, iterations: it };
}

/** Cotangent stiffness matrix (positive semi-definite) and lumped (barycentric) vertex areas. */
export function cotan(m: Mesh): { L: Sparse; area: Float64Array } {
  const n = m.positions.length / 3;
  const L = new Sparse(n);
  const area = new Float64Array(n);
  for (let t = 0; t < m.indices.length; t += 3) {
    const ids = [m.indices[t], m.indices[t + 1], m.indices[t + 2]];
    const p = ids.map((i) => vtx(m, i));
    const A = len(cross(sub(p[1], p[0]), sub(p[2], p[0]))) / 2;
    for (let k = 0; k < 3; k++) {
      area[ids[k]] += A / 3;
      const i = ids[(k + 1) % 3], j = ids[(k + 2) % 3];
      const u = sub(p[(k + 1) % 3], p[k]), v = sub(p[(k + 2) % 3], p[k]);
      // clamp the cotangent so badly shaped triangles do not make the matrix indefinite
      const ct = Math.max(-5, Math.min(5, dot(u, v) / (len(cross(u, v)) || 1e-12)));
      const w = Math.max(ct, 1e-4) / 2;
      L.add(i, j, -w); L.add(j, i, -w); L.add(i, i, w); L.add(j, j, w);
    }
  }
  return { L, area };
}

/** A mesh in the studio's wire form with per-triangle sRGB colours from per-vertex colours. */
export function colourMesh(m: Mesh, vcol: (v: number) => V3): { positions: Float32Array; indices: Uint32Array; faceColors: Float32Array } {
  const nt = m.indices.length / 3;
  const fc = new Float32Array(nt * 3);
  for (let t = 0; t < nt; t++) {
    const c = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      const v = vcol(m.indices[3 * t + k]);
      c[0] += v[0] / 3; c[1] += v[1] / 3; c[2] += v[2] / 3;
    }
    fc.set(c, 3 * t);
  }
  return { positions: Float32Array.from(m.positions), indices: m.indices, faceColors: fc };
}

/** Several meshes side by side in one: offsets in metres. */
export function combine(parts: { m: Mesh; off: V3; fc: Float32Array }[]) {
  const pos: number[] = [], idx: number[] = [], fc: number[] = [];
  for (const { m, off, fc: c } of parts) {
    const base = pos.length / 3;
    for (let i = 0; i < m.positions.length; i += 3) pos.push(m.positions[i] + off[0], m.positions[i + 1] + off[1], m.positions[i + 2] + off[2]);
    for (const i of m.indices) idx.push(i + base);
    for (const v of c) fc.push(v);
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx), faceColors: Float32Array.from(fc) };
}

export const flat = (m: Mesh, c: V3) => {
  const fc = new Float32Array(m.indices.length);
  for (let i = 0; i < fc.length; i += 3) fc.set(c, i);
  return fc;
};

/** Distinct colours for bones (sRGB 0..1). */
export const BONE_COLOURS: V3[] = [
  [0.85, 0.2, 0.2], [0.2, 0.7, 0.25], [0.2, 0.4, 0.9], [0.95, 0.75, 0.15], [0.7, 0.3, 0.85],
  [0.15, 0.8, 0.8], [0.95, 0.5, 0.2], [0.55, 0.85, 0.3], [0.9, 0.4, 0.65], [0.45, 0.3, 0.2], [0.9, 0.9, 0.9],
];
