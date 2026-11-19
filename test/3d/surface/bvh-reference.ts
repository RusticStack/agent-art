// The ray tree as it was before the flat leaf arrays (kept as the tests' reference): a bounding volume tree over a mesh's triangles for the occlusion bake: rays from texels, any
// hit within a distance. Median split on the longest axis, four triangles per leaf.

export class BvhReference {
  private readonly P: Float64Array;
  private readonly tri: Uint32Array;
  /** Per node: min xyz, max xyz. */
  private box: Float64Array;
  /** Per node: first child (inner) or first item (leaf); count 0 for an inner node. */
  private first: Int32Array;
  private count: Int32Array;
  private second: Int32Array;
  private items: Int32Array;
  private nodes = 0;
  private stack = new Int32Array(128);

  constructor(positions: Float64Array, triangles: Uint32Array) {
    this.P = positions;
    this.tri = triangles;
    const T = triangles.length / 3;
    const cap = Math.max(1, 2 * Math.ceil(T / 2) + 1) * 2;
    this.box = new Float64Array(cap * 6);
    this.first = new Int32Array(cap);
    this.count = new Int32Array(cap);
    this.second = new Int32Array(cap);
    this.items = Int32Array.from({ length: T }, (_, i) => i);
    const cen = new Float64Array(T * 3);
    for (let t = 0; t < T; t++)
      for (let a = 0; a < 3; a++)
        cen[t * 3 + a] =
          (positions[triangles[t * 3] * 3 + a] +
            positions[triangles[t * 3 + 1] * 3 + a] +
            positions[triangles[t * 3 + 2] * 3 + a]) /
          3;
    this.build(cen, 0, T);
  }

  private build(cen: Float64Array, lo: number, hi: number): number {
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
    for (let i = lo; i < hi; i++) {
      const t = this.items[i];
      for (let k = 0; k < 3; k++) {
        const v = this.tri[t * 3 + k] * 3;
        for (let a = 0; a < 3; a++) {
          const x = this.P[v + a];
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
    if (hi - lo <= 4) {
      this.first[n] = lo;
      this.count[n] = hi - lo;
      return n;
    }
    const ext = [d0 - c0, d1 - c1, d2 - c2];
    const axis =
      ext[0] >= ext[1] && ext[0] >= ext[2] ? 0 : ext[1] >= ext[2] ? 1 : 2;
    const mid = (lo + hi) >> 1;
    // partial sort around the median (nth element)
    const items = this.items;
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
    this.count[n] = 0;
    this.first[n] = this.build(cen, lo, mid);
    this.second[n] = this.build(cen, mid, hi);
    return n;
  }

  /** True when the ray o + s d (d unit) hits a triangle with 0 < s < tmax. */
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
    const st = this.stack;
    let sp = 0;
    st[sp++] = 0;
    const b = this.box,
      P = this.P,
      tr = this.tri;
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
      const c = this.count[n];
      if (c) {
        const f = this.first[n];
        for (let i = f; i < f + c; i++) {
          const t = this.items[i];
          const a = tr[t * 3] * 3,
            bb = tr[t * 3 + 1] * 3,
            cc = tr[t * 3 + 2] * 3;
          const e1x = P[bb] - P[a],
            e1y = P[bb + 1] - P[a + 1],
            e1z = P[bb + 2] - P[a + 2];
          const e2x = P[cc] - P[a],
            e2y = P[cc + 1] - P[a + 1],
            e2z = P[cc + 2] - P[a + 2];
          const px = dy * e2z - dz * e2y,
            py = dz * e2x - dx * e2z,
            pz = dx * e2y - dy * e2x;
          const det = e1x * px + e1y * py + e1z * pz;
          if (det > -1e-18 && det < 1e-18) continue;
          const inv = 1 / det;
          const sx = ox - P[a],
            sy = oy - P[a + 1],
            sz = oz - P[a + 2];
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
          this.stack = bigger;
          return this.anyHit(ox, oy, oz, dx, dy, dz, tmax);
        }
        st[sp++] = this.first[n];
        st[sp++] = this.second[n];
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
    const st: number[] = [0];
    const b = this.box,
      P = this.P,
      tr = this.tri;
    let best = -1,
      bs = tmax;
    while (st.length) {
      const n = st.pop()!;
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
      const c = this.count[n];
      if (!c) {
        st.push(this.first[n], this.second[n]);
        continue;
      }
      const f = this.first[n];
      for (let i = f; i < f + c; i++) {
        const t = this.items[i];
        const a = tr[t * 3] * 3,
          bb = tr[t * 3 + 1] * 3,
          cc = tr[t * 3 + 2] * 3;
        const e1x = P[bb] - P[a],
          e1y = P[bb + 1] - P[a + 1],
          e1z = P[bb + 2] - P[a + 2];
        const e2x = P[cc] - P[a],
          e2y = P[cc + 1] - P[a + 1],
          e2z = P[cc + 2] - P[a + 2];
        const px = dy * e2z - dz * e2y,
          py = dz * e2x - dx * e2z,
          pz = dx * e2y - dy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (det > -1e-18 && det < 1e-18) continue;
        const inv = 1 / det;
        const sx = ox - P[a],
          sy = oy - P[a + 1],
          sz = oz - P[a + 2];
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
          best = t;
        }
      }
    }
    return { tri: best, s: bs };
  }
}
