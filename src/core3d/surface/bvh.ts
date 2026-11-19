// A bounding volume tree over a mesh's triangles for the occlusion bake: rays from texels, any
// hit within a distance. Median split on the longest axis, four triangles per leaf.
//
// Flat typed arrays, no allocation per ray. Each leaf's triangles are stored in leaf order as
// corner a and the edges b - a, c - a (`tv`, 9 numbers each): the same subtractions the ray test
// made per hit, done once. `data()` hands the arrays to the occlusion kernel
// (backends/kernels.ts), which walks them with the same operations.

/** The tree's arrays, as the occlusion kernel reads them. */
export interface BvhData {
  /** Per node: min xyz, max xyz. */
  box: Float64Array;
  /** Per node: first child or first item, item count (0: inner), second child, split axis. */
  node: Int32Array;
  /** Per item (leaf order): a xyz, b - a, c - a. */
  tv: Float64Array;
  nodes: number;
  /** Per item (leaf order): its triangle in the list the tree was built from. */
  items: Int32Array;
}

export class Bvh {
  /** Per node: min xyz, max xyz. */
  private box: Float64Array;
  /** Per node: first child (inner) or first item (leaf), count (0 for inner), second child, split axis. */
  private node: Int32Array;
  private items: Int32Array;
  private tv: Float64Array;
  private nodes = 0;
  private stack = new Int32Array(128);

  constructor(positions: ArrayLike<number>, triangles: ArrayLike<number>) {
    const P = positions;
    const T = triangles.length / 3;
    const cap = Math.max(1, 2 * Math.ceil(T / 2) + 1) * 2;
    this.box = new Float64Array(cap * 6);
    this.node = new Int32Array(cap * 4);
    const items = new Int32Array(T);
    for (let i = 0; i < T; i++) items[i] = i;
    this.items = items;
    const cen = new Float64Array(T * 3);
    for (let t = 0; t < T; t++)
      for (let a = 0; a < 3; a++)
        cen[t * 3 + a] =
          (P[triangles[t * 3] * 3 + a] +
            P[triangles[t * 3 + 1] * 3 + a] +
            P[triangles[t * 3 + 2] * 3 + a]) /
          3;
    this.build(P, triangles, cen, 0, T);
    const tv = new Float64Array(T * 9);
    for (let i = 0; i < T; i++) {
      const t = items[i];
      const a = triangles[t * 3] * 3,
        b = triangles[t * 3 + 1] * 3,
        c = triangles[t * 3 + 2] * 3;
      for (let k = 0; k < 3; k++) {
        tv[i * 9 + k] = P[a + k];
        tv[i * 9 + 3 + k] = P[b + k] - P[a + k];
        tv[i * 9 + 6 + k] = P[c + k] - P[a + k];
      }
    }
    this.tv = tv;
  }

  private build(
    P: ArrayLike<number>,
    tri: ArrayLike<number>,
    cen: Float64Array,
    lo: number,
    hi: number,
  ): number {
    const n = this.nodes++;
    const b = this.box;
    const o = n * 6;
    b[o] = b[o + 1] = b[o + 2] = Infinity;
    b[o + 3] = b[o + 4] = b[o + 5] = -Infinity;
    let c0 = Infinity,
      c1 = Infinity,
      c2 = Infinity,
      d0 = -Infinity,
      d1 = -Infinity,
      d2 = -Infinity;
    const items = this.items;
    for (let i = lo; i < hi; i++) {
      const t = items[i];
      for (let k = 0; k < 3; k++) {
        const v = tri[t * 3 + k] * 3;
        for (let a = 0; a < 3; a++) {
          const x = P[v + a];
          if (x < b[o + a]) b[o + a] = x;
          if (x > b[o + 3 + a]) b[o + 3 + a] = x;
        }
      }
      const x = cen[t * 3],
        y = cen[t * 3 + 1],
        z = cen[t * 3 + 2];
      if (x < c0) c0 = x;
      if (x > d0) d0 = x;
      if (y < c1) c1 = y;
      if (y > d1) d1 = y;
      if (z < c2) c2 = z;
      if (z > d2) d2 = z;
    }
    const nd = this.node;
    if (hi - lo <= 4) {
      nd[n * 4] = lo;
      nd[n * 4 + 1] = hi - lo;
      return n;
    }
    const e0 = d0 - c0,
      e1 = d1 - c1,
      e2 = d2 - c2;
    const axis = e0 >= e1 && e0 >= e2 ? 0 : e1 >= e2 ? 1 : 2;
    const mid = (lo + hi) >> 1;
    // partial sort around the median (nth element)
    let l = lo,
      r = hi - 1;
    while (l < r) {
      const pv = cen[items[(l + r) >> 1] * 3 + axis];
      let i = l,
        j = r;
      while (i <= j) {
        while (cen[items[i] * 3 + axis] < pv) i++;
        while (cen[items[j] * 3 + axis] > pv) j--;
        if (i <= j) {
          const s = items[i];
          items[i] = items[j];
          items[j] = s;
          i++;
          j--;
        }
      }
      if (mid <= j) r = j;
      else if (mid >= i) l = i;
      else break;
    }
    nd[n * 4 + 1] = 0;
    nd[n * 4 + 3] = axis;
    nd[n * 4] = this.build(P, tri, cen, lo, mid);
    nd[n * 4 + 2] = this.build(P, tri, cen, mid, hi);
    return n;
  }

  /** The arrays for the occlusion kernel (shared, not copied). */
  data(): BvhData {
    return {
      box: this.box,
      node: this.node,
      tv: this.tv,
      nodes: this.nodes,
      items: this.items,
    };
  }

  /**
   * True when the ray o + s d (d unit) hits a triangle with 0 < s < tmax. The answer does not
   * depend on the visiting order, so the child on the ray's side of the split is visited first.
   */
  anyHit(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    tmax: number,
  ): boolean {
    const ix = 1 / dx,
      iy = 1 / dy,
      iz = 1 / dz;
    let st = this.stack;
    let sp = 0;
    st[sp++] = 0;
    const b = this.box,
      nd = this.node,
      tv = this.tv;
    while (sp) {
      const n = st[--sp];
      const o = n * 6;
      let t0 = ((ix >= 0 ? b[o] : b[o + 3]) - ox) * ix;
      let t1 = ((ix >= 0 ? b[o + 3] : b[o]) - ox) * ix;
      const ty0 = ((iy >= 0 ? b[o + 1] : b[o + 4]) - oy) * iy;
      const ty1 = ((iy >= 0 ? b[o + 4] : b[o + 1]) - oy) * iy;
      if (ty0 > t0) t0 = ty0;
      if (ty1 < t1) t1 = ty1;
      const tz0 = ((iz >= 0 ? b[o + 2] : b[o + 5]) - oz) * iz;
      const tz1 = ((iz >= 0 ? b[o + 5] : b[o + 2]) - oz) * iz;
      if (tz0 > t0) t0 = tz0;
      if (tz1 < t1) t1 = tz1;
      // a flat box (an axis-aligned face) has t0 = t1 up to rounding: a hair of slack keeps it
      if (t0 > t1 + 1e-9 * (Math.abs(t1) + 1e-6) || t1 < 0 || t0 > tmax)
        continue;
      const c = nd[n * 4 + 1];
      if (c) {
        const f = nd[n * 4];
        for (let i = f; i < f + c; i++) {
          const q = i * 9;
          const e1x = tv[q + 3],
            e1y = tv[q + 4],
            e1z = tv[q + 5];
          const e2x = tv[q + 6],
            e2y = tv[q + 7],
            e2z = tv[q + 8];
          const px = dy * e2z - dz * e2y,
            py = dz * e2x - dx * e2z,
            pz = dx * e2y - dy * e2x;
          const det = e1x * px + e1y * py + e1z * pz;
          if (det > -1e-18 && det < 1e-18) continue;
          const inv = 1 / det;
          const sx = ox - tv[q],
            sy = oy - tv[q + 1],
            sz = oz - tv[q + 2];
          const u = (sx * px + sy * py + sz * pz) * inv;
          if (u < 0 || u > 1) continue;
          const qx = sy * e1z - sz * e1y,
            qy = sz * e1x - sx * e1z,
            qz = sx * e1y - sy * e1x;
          const v = (dx * qx + dy * qy + dz * qz) * inv;
          if (v < 0 || u + v > 1) continue;
          const s = (e2x * qx + e2y * qy + e2z * qz) * inv;
          if (s > 0 && s < tmax) return true;
        }
      } else {
        if (sp + 2 >= st.length) {
          const bigger = new Int32Array(st.length * 2);
          bigger.set(st);
          this.stack = st = bigger;
        }
        const ax = nd[n * 4 + 3];
        const d = ax === 0 ? dx : ax === 1 ? dy : dz;
        // the near child last, so it is taken next
        if (d < 0) {
          st[sp++] = nd[n * 4];
          st[sp++] = nd[n * 4 + 2];
        } else {
          st[sp++] = nd[n * 4 + 2];
          st[sp++] = nd[n * 4];
        }
      }
    }
    return false;
  }

  /** The nearest triangle the ray o + s d meets with 0 < s < tmax, and s; triangle -1 when none. */
  firstHit(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    tmax: number,
  ): { tri: number; s: number } {
    const ix = 1 / dx,
      iy = 1 / dy,
      iz = 1 / dz;
    let st = this.stack;
    let sp = 0;
    st[sp++] = 0;
    const b = this.box,
      nd = this.node,
      tv = this.tv;
    let best = -1,
      bs = tmax;
    while (sp) {
      const n = st[--sp];
      const o = n * 6;
      let t0 = ((ix >= 0 ? b[o] : b[o + 3]) - ox) * ix;
      let t1 = ((ix >= 0 ? b[o + 3] : b[o]) - ox) * ix;
      const ty0 = ((iy >= 0 ? b[o + 1] : b[o + 4]) - oy) * iy;
      const ty1 = ((iy >= 0 ? b[o + 4] : b[o + 1]) - oy) * iy;
      if (ty0 > t0) t0 = ty0;
      if (ty1 < t1) t1 = ty1;
      const tz0 = ((iz >= 0 ? b[o + 2] : b[o + 5]) - oz) * iz;
      const tz1 = ((iz >= 0 ? b[o + 5] : b[o + 2]) - oz) * iz;
      if (tz0 > t0) t0 = tz0;
      if (tz1 < t1) t1 = tz1;
      if (t0 > t1 + 1e-9 * (Math.abs(t1) + 1e-6) || t1 < 0 || t0 > bs) continue;
      const c = nd[n * 4 + 1];
      if (!c) {
        // the visiting order decides ties (the first triangle found keeps them): first, then
        // second pushed, so the second child is taken first, as before
        if (sp + 2 >= st.length) {
          const bigger = new Int32Array(st.length * 2);
          bigger.set(st);
          this.stack = st = bigger;
        }
        st[sp++] = nd[n * 4];
        st[sp++] = nd[n * 4 + 2];
        continue;
      }
      const f = nd[n * 4];
      for (let i = f; i < f + c; i++) {
        const q = i * 9;
        const e1x = tv[q + 3],
          e1y = tv[q + 4],
          e1z = tv[q + 5];
        const e2x = tv[q + 6],
          e2y = tv[q + 7],
          e2z = tv[q + 8];
        const px = dy * e2z - dz * e2y,
          py = dz * e2x - dx * e2z,
          pz = dx * e2y - dy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (det > -1e-18 && det < 1e-18) continue;
        const inv = 1 / det;
        const sx = ox - tv[q],
          sy = oy - tv[q + 1],
          sz = oz - tv[q + 2];
        const u = (sx * px + sy * py + sz * pz) * inv;
        if (u < 0 || u > 1) continue;
        const qx = sy * e1z - sz * e1y,
          qy = sz * e1x - sx * e1z,
          qz = sx * e1y - sy * e1x;
        const v = (dx * qx + dy * qy + dz * qz) * inv;
        if (v < 0 || u + v > 1) continue;
        const s = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (s > 0 && s < bs) {
          bs = s;
          best = this.items[i];
        }
      }
    }
    return { tri: best, s: bs };
  }
}
