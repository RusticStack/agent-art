// Quadric edge-collapse reduction that keeps a closed surface closed: an edge collapses only when
// the two ends share exactly the two corners opposite it (the link condition: no pinch, no edge
// used by more than two triangles) and no triangle round it turns over or folds flat. The library
// reduction (meshoptimizer, backends/mesh.ts) is quicker but does not hold the link condition, so
// a thin limb or a ragged mass can come back with an edge shared by four triangles; field bodies
// fall back to this one then (soft/field-body.ts).
// Axes: metres.

/** A 4x4 symmetric quadric as 10 numbers. */
type Q = Float64Array;

function planeQ(
  P: Float64Array,
  a: number,
  b: number,
  c: number,
  out: Q,
  w: number,
) {
  const ux = P[b * 3] - P[a * 3],
    uy = P[b * 3 + 1] - P[a * 3 + 1],
    uz = P[b * 3 + 2] - P[a * 3 + 2];
  const vx = P[c * 3] - P[a * 3],
    vy = P[c * 3 + 1] - P[a * 3 + 1],
    vz = P[c * 3 + 2] - P[a * 3 + 2];
  let nx = uy * vz - uz * vy,
    ny = uz * vx - ux * vz,
    nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz);
  if (l < 1e-18) return;
  const area = l / 2;
  nx /= l;
  ny /= l;
  nz /= l;
  const d = -(nx * P[a * 3] + ny * P[a * 3 + 1] + nz * P[a * 3 + 2]);
  const k = area * w;
  out[0] += k * nx * nx;
  out[1] += k * nx * ny;
  out[2] += k * nx * nz;
  out[3] += k * nx * d;
  out[4] += k * ny * ny;
  out[5] += k * ny * nz;
  out[6] += k * ny * d;
  out[7] += k * nz * nz;
  out[8] += k * nz * d;
  out[9] += k * d * d;
}

function qCost(q: Q, x: number, y: number, z: number): number {
  return (
    q[0] * x * x +
    2 * q[1] * x * y +
    2 * q[2] * x * z +
    2 * q[3] * x +
    q[4] * y * y +
    2 * q[5] * y * z +
    2 * q[6] * y +
    q[7] * z * z +
    2 * q[8] * z +
    q[9]
  );
}

/** A binary min-heap of (cost, a, b, stamp). */
class Heap {
  c: number[] = [];
  a: number[] = [];
  b: number[] = [];
  s: number[] = [];
  get size() {
    return this.c.length;
  }
  push(c: number, a: number, b: number, s: number) {
    let i = this.c.length;
    this.c.push(c);
    this.a.push(a);
    this.b.push(b);
    this.s.push(s);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.c[p] <= this.c[i]) break;
      this.swap(i, p);
      i = p;
    }
  }
  pop(): [number, number, number, number] {
    const top: [number, number, number, number] = [
      this.c[0],
      this.a[0],
      this.b[0],
      this.s[0],
    ];
    const n = this.c.length - 1;
    this.swap(0, n);
    this.c.pop();
    this.a.pop();
    this.b.pop();
    this.s.pop();
    let i = 0;
    for (;;) {
      const l = 2 * i + 1,
        r = l + 1;
      let m = i;
      if (l < n && this.c[l] < this.c[m]) m = l;
      if (r < n && this.c[r] < this.c[m]) m = r;
      if (m === i) break;
      this.swap(i, m);
      i = m;
    }
    return top;
  }
  private swap(i: number, j: number) {
    for (const arr of [this.c, this.a, this.b, this.s]) {
      const t = arr[i];
      arr[i] = arr[j];
      arr[j] = t;
    }
  }
}

/**
 * Reduces a closed surface to about `target` triangles by edge collapses that keep it closed and
 * free of pinches and turned-over triangles. Returns new positions and triangles (compacted).
 * Pieces stop at four vertices (a tetrahedron).
 */
export function collapseTo(
  P0: Float64Array,
  T0: Uint32Array,
  target: number,
): { positions: Float64Array; triangles: Uint32Array } {
  const V = P0.length / 3;
  const F = T0.length / 3;
  const P = Float64Array.from(P0);
  const T = Uint32Array.from(T0);
  const alive = new Uint8Array(F).fill(1);
  const vFaces: Set<number>[] = Array.from({ length: V }, () => new Set());
  for (let f = 0; f < F; f++)
    for (let k = 0; k < 3; k++) vFaces[T[f * 3 + k]].add(f);
  const Qs: Q[] = Array.from({ length: V }, () => new Float64Array(10));
  for (let f = 0; f < F; f++) {
    const a = T[f * 3],
      b = T[f * 3 + 1],
      c = T[f * 3 + 2];
    for (const v of [a, b, c]) planeQ(P, a, b, c, Qs[v], 1);
  }
  const stamp = new Uint32Array(V);
  const gone = new Uint8Array(V);
  const nbrs = (v: number) => {
    const s = new Set<number>();
    for (const f of vFaces[v])
      for (let k = 0; k < 3; k++) {
        const w = T[f * 3 + k];
        if (w !== v) s.add(w);
      }
    return s;
  };
  // the best place for the merged vertex: the quadric's minimum, else the better end or middle
  const place = (a: number, b: number): [number, number, number, number] => {
    const q = new Float64Array(10);
    for (let i = 0; i < 10; i++) q[i] = Qs[a][i] + Qs[b][i];
    const cands: [number, number, number][] = [
      [P[a * 3], P[a * 3 + 1], P[a * 3 + 2]],
      [P[b * 3], P[b * 3 + 1], P[b * 3 + 2]],
      [
        (P[a * 3] + P[b * 3]) / 2,
        (P[a * 3 + 1] + P[b * 3 + 1]) / 2,
        (P[a * 3 + 2] + P[b * 3 + 2]) / 2,
      ],
    ];
    // solve the 3x3 system (Cramer), kept only when well conditioned and near the edge
    const A = [
      [q[0], q[1], q[2]],
      [q[1], q[4], q[5]],
      [q[2], q[5], q[7]],
    ];
    const rhs = [-q[3], -q[6], -q[8]];
    const det =
      A[0][0] * (A[1][1] * A[2][2] - A[1][2] * A[2][1]) -
      A[0][1] * (A[1][0] * A[2][2] - A[1][2] * A[2][0]) +
      A[0][2] * (A[1][0] * A[2][1] - A[1][1] * A[2][0]);
    const scale = Math.abs(A[0][0]) + Math.abs(A[1][1]) + Math.abs(A[2][2]);
    if (Math.abs(det) > 1e-9 * scale * scale * scale && scale > 0) {
      const col = (j: number) =>
        A.map((r, i) => r.map((x, k) => (k === j ? rhs[i] : x)));
      const d3 = (M: number[][]) =>
        M[0][0] * (M[1][1] * M[2][2] - M[1][2] * M[2][1]) -
        M[0][1] * (M[1][0] * M[2][2] - M[1][2] * M[2][0]) +
        M[0][2] * (M[1][0] * M[2][1] - M[1][1] * M[2][0]);
      const x: [number, number, number] = [
        d3(col(0)) / det,
        d3(col(1)) / det,
        d3(col(2)) / det,
      ];
      const len = Math.hypot(
        P[a * 3] - P[b * 3],
        P[a * 3 + 1] - P[b * 3 + 1],
        P[a * 3 + 2] - P[b * 3 + 2],
      );
      const m = cands[2];
      if (Math.hypot(x[0] - m[0], x[1] - m[1], x[2] - m[2]) < len * 1.5)
        cands.push(x);
    }
    let best = cands[0],
      bc = Infinity;
    for (const c of cands) {
      const e = qCost(q, c[0], c[1], c[2]);
      if (e < bc) {
        bc = e;
        best = c;
      }
    }
    return [best[0], best[1], best[2], Math.max(0, bc)];
  };
  const heap = new Heap();
  const pushEdge = (a: number, b: number) => {
    const [, , , c] = place(a, b);
    heap.push(c, a, b, stamp[a] * 65536 + stamp[b]);
  };
  // every edge once
  for (let f = 0; f < F; f++)
    for (let k = 0; k < 3; k++) {
      const a = T[f * 3 + k],
        b = T[f * 3 + ((k + 1) % 3)];
      if (a < b) pushEdge(a, b);
    }
  const faceN = (
    f: number,
    sub: number,
    x: number,
    y: number,
    z: number,
  ): [number, number, number] | null => {
    const p = [0, 1, 2].map((k) => {
      const v = T[f * 3 + k];
      return v === sub ? [x, y, z] : [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]];
    });
    const ux = p[1][0] - p[0][0],
      uy = p[1][1] - p[0][1],
      uz = p[1][2] - p[0][2];
    const vx = p[2][0] - p[0][0],
      vy = p[2][1] - p[0][1],
      vz = p[2][2] - p[0][2];
    const n: [number, number, number] = [
      uy * vz - uz * vy,
      uz * vx - ux * vz,
      ux * vy - uy * vx,
    ];
    const l = Math.hypot(...n);
    if (l < 1e-14) return null;
    return [n[0] / l, n[1] / l, n[2] / l];
  };
  let faces = F;
  while (faces > target && heap.size) {
    const [, a, b, s] = heap.pop();
    if (gone[a] || gone[b]) continue;
    if (s !== stamp[a] * 65536 + stamp[b]) continue;
    // the edge still exists
    let shared = 0;
    for (const f of vFaces[a]) if (vFaces[b].has(f)) shared++;
    if (shared !== 2) continue;
    // link condition: common neighbours are exactly the two opposite corners
    const na = nbrs(a),
      nb = nbrs(b);
    let common = 0;
    for (const w of na) if (nb.has(w)) common++;
    if (common !== 2) continue;
    // a piece this small stays (a tetrahedron)
    if (na.size + nb.size - common <= 4) continue;
    const [x, y, z] = place(a, b);
    // no triangle round the collapse turns over or goes flat
    let ok = true;
    for (const v of [a, b]) {
      for (const f of vFaces[v]) {
        if (vFaces[a].has(f) && vFaces[b].has(f)) continue;
        const before = faceN(f, -1, 0, 0, 0);
        const after = faceN(f, v, x, y, z);
        if (
          !before ||
          !after ||
          before[0] * after[0] + before[1] * after[1] + before[2] * after[2] <
            0.25
        ) {
          ok = false;
          break;
        }
      }
      if (!ok) break;
    }
    if (!ok) continue;
    // collapse b into a
    for (const f of [...vFaces[b]]) {
      if (vFaces[a].has(f)) {
        alive[f] = 0;
        faces--;
        for (let k = 0; k < 3; k++) vFaces[T[f * 3 + k]].delete(f);
        continue;
      }
      for (let k = 0; k < 3; k++) if (T[f * 3 + k] === b) T[f * 3 + k] = a;
      vFaces[a].add(f);
    }
    vFaces[b].clear();
    gone[b] = 1;
    P[a * 3] = x;
    P[a * 3 + 1] = y;
    P[a * 3 + 2] = z;
    for (let i = 0; i < 10; i++) Qs[a][i] += Qs[b][i];
    // the edges at a change cost: older entries for them go stale
    stamp[a]++;
    for (const w of nbrs(a)) pushEdge(Math.min(a, w), Math.max(a, w));
  }
  // compact
  const map = new Int32Array(V).fill(-1);
  const pos: number[] = [];
  const tri: number[] = [];
  for (let f = 0; f < F; f++) {
    if (!alive[f]) continue;
    for (let k = 0; k < 3; k++) {
      const v = T[f * 3 + k];
      if (map[v] < 0) {
        map[v] = pos.length / 3;
        pos.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]);
      }
      tri.push(map[v]);
    }
  }
  return {
    positions: Float64Array.from(pos),
    triangles: Uint32Array.from(tri),
  };
}
