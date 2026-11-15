// Shading normals from an exact solid: per triangle corner, the surface normal of the solid's own
// face at that corner. Curved faces then shade smoothly (no dents from the library's faceting);
// across a face border each side keeps its own face's normal, so feature edges stay sharp.
import type { RegionMesh } from "../kernel/mesh/types.ts";

type V3 = [number, number, number];

/** What this needs of an exact part: the surface normal of a named face near a point. */
export type NormalSource = {
  onFace(name: string, point: V3, dir: V3): { normal: V3 } | null;
};

/** How the document's edges are shaded (`documentNormals`). */
export type ShadingOptions = {
  /** Folds the document calls soft (vertex pairs, e.g. a rails body's `rails.soft`): always smooth. */
  soft?: ArrayLike<number>;
  /** Bodies or regions drawn flat per facet (a faceted body whose facet borders are not hard edges). */
  faceted?: string[] | boolean;
  /** An edge nothing states is smooth when its fold is under this, degrees (default 35). */
  angle?: number;
  /** A stated hard edge folding less than this is drawn smooth (station rings), degrees (default 4). */
  least?: number;
  /**
   * A region border (not a stated hard edge) is hard from this fold up, degrees (default 20): a
   * face border of a hard-surface part stays sharp, a paint line or a soft rail between panels of a
   * body whose soft folds were not handed over is smooth.
   */
  border?: number;
};

export type ShadingCounts = {
  smooth: { soft: number; least: number; border: number; unstated: number };
  hard: {
    stated: number;
    borders: number;
    folds: number;
    faceted: number;
    open: number;
  };
  angle: number;
  least: number;
  border: number;
};

/** The reply line of `documentNormals`' counts. */
export function shadingText(c: ShadingCounts): string {
  const s = c.smooth;
  const h = c.hard;
  const ns = s.soft + s.least + s.border + s.unstated;
  const nh = h.stated + h.borders + h.folds + h.faceted + h.open;
  return (
    `shading from the document: smooth across ${ns} edges (soft folds ${s.soft}, stated hard edges folding under ${c.least} deg ${s.least}, region borders folding under ${c.border} deg ${s.border}, unstated folds under ${c.angle} deg ${s.unstated}); ` +
    `hard across ${nh} (stated hard edges ${h.stated}, region borders ${h.borders}, unstated folds over ${c.angle} deg ${h.folds}, faceted bodies ${h.faceted}, open or shared by 3 faces ${h.open})`
  );
}

/**
 * Corner normals (9 numbers per triangle) from what the document states about its edges. An edge
 * is smooth (the two faces share the corner normals) when it is a soft fold; else hard when it
 * lies in a faceted body, is a stated hard edge folding `least` degrees or more, a region border
 * folding `border` degrees or more, or an unstated fold of `angle` degrees or more; else smooth. A smooth corner's normal is
 * the angle-weighted mean of the faces round it that smooth edges join. Vertices at the same place
 * are one (to 1 micrometre), so a mesh with split corners shades the same.
 */
export function documentNormals(
  m: {
    positions: ArrayLike<number>;
    indices: ArrayLike<number>;
    region?: ArrayLike<number>;
    regionNames?: string[];
    hardEdges?: ArrayLike<number>;
  },
  o: ShadingOptions = {},
  isFaceted?: (regionName: string) => boolean,
): { normals: Float32Array; counts: ShadingCounts } {
  const angle = o.angle ?? 35;
  const least = o.least ?? 4;
  const border = o.border ?? 20;
  if (!(border >= 0 && border <= 180))
    throw new Error(
      `look: shading border ${border} must be degrees from 0 to 180 (default 20)`,
    );
  if (!(angle > 0 && angle <= 180))
    throw new Error(
      `look: shading angle ${angle} must be degrees above 0 up to 180 (default 35)`,
    );
  if (!(least >= 0 && least <= 180))
    throw new Error(
      `look: shading least ${least} must be degrees from 0 to 180 (default 4)`,
    );
  const P = m.positions;
  const I = m.indices;
  const T = I.length / 3;
  // one id per place
  const weld = new Int32Array(P.length / 3);
  const at = new Map<string, number>();
  for (let v = 0; v < weld.length; v++) {
    const k = `${Math.round(P[v * 3] * 1e6)},${Math.round(P[v * 3 + 1] * 1e6)},${Math.round(P[v * 3 + 2] * 1e6)}`;
    let id = at.get(k);
    if (id === undefined) {
      id = at.size;
      at.set(k, id);
    }
    weld[v] = id;
  }
  const W = at.size;
  const ek = (a: number, b: number) => (a < b ? a * W + b : b * W + a);
  const pairs = (list: ArrayLike<number> | undefined) => {
    const s = new Set<number>();
    if (list)
      for (let i = 0; i + 1 < list.length; i += 2)
        s.add(ek(weld[list[i]], weld[list[i + 1]]));
    return s;
  };
  const soft = pairs(o.soft);
  const hard = pairs(m.hardEdges);
  // face normals and corner angles
  const fn = new Float64Array(T * 3);
  const ca = new Float64Array(T * 3);
  for (let t = 0; t < T; t++) {
    const p = [0, 1, 2].map((k) => {
      const v = I[t * 3 + k] * 3;
      return [P[v], P[v + 1], P[v + 2]];
    });
    const e1 = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]];
    const e2 = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
    const n = [
      e1[1] * e2[2] - e1[2] * e2[1],
      e1[2] * e2[0] - e1[0] * e2[2],
      e1[0] * e2[1] - e1[1] * e2[0],
    ];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    fn[t * 3] = n[0] / l;
    fn[t * 3 + 1] = n[1] / l;
    fn[t * 3 + 2] = n[2] / l;
    for (let k = 0; k < 3; k++) {
      const a = p[k];
      const b = p[(k + 1) % 3];
      const c = p[(k + 2) % 3];
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const d =
        (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) /
        (Math.hypot(u[0], u[1], u[2]) * Math.hypot(w[0], w[1], w[2]) || 1);
      ca[t * 3 + k] = Math.acos(Math.max(-1, Math.min(1, d)));
    }
  }
  const names = m.regionNames ?? [];
  const facetedRegion = names.map((n) => !!isFaceted?.(n));
  const allFaceted = o.faceted === true;
  // edges: the triangles on each
  const onEdge = new Map<number, number[]>();
  for (let t = 0; t < T; t++)
    for (let k = 0; k < 3; k++) {
      const key = ek(weld[I[t * 3 + k]], weld[I[t * 3 + ((k + 1) % 3)]]);
      const l = onEdge.get(key);
      if (l) l.push(t);
      else onEdge.set(key, [t]);
    }
  // union of corners (t * 3 + k) across smooth edges
  const parent = new Int32Array(T * 3).map((_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const cornerOf = (t: number, w: number) => {
    for (let k = 0; k < 3; k++) if (weld[I[t * 3 + k]] === w) return t * 3 + k;
    return -1;
  };
  const counts: ShadingCounts = {
    smooth: { soft: 0, least: 0, border: 0, unstated: 0 },
    hard: { stated: 0, borders: 0, folds: 0, faceted: 0, open: 0 },
    angle,
    least,
    border,
  };
  const deg = 180 / Math.PI;
  for (const [key, ts] of onEdge) {
    if (ts.length !== 2) {
      if (ts.length > 2) counts.hard.open++;
      continue;
    }
    const [t1, t2] = ts;
    const d =
      fn[t1 * 3] * fn[t2 * 3] +
      fn[t1 * 3 + 1] * fn[t2 * 3 + 1] +
      fn[t1 * 3 + 2] * fn[t2 * 3 + 2];
    const fold = Math.acos(Math.max(-1, Math.min(1, d))) * deg;
    const r1 = m.region ? m.region[t1] : 0;
    const r2 = m.region ? m.region[t2] : 0;
    let smooth: boolean;
    if (soft.has(key)) {
      smooth = true;
      counts.smooth.soft++;
    } else if (
      (allFaceted || facetedRegion[r1] || facetedRegion[r2]) &&
      fold > 1e-3
    ) {
      smooth = false;
      counts.hard.faceted++;
    } else if (hard.has(key)) {
      smooth = fold < least;
      if (smooth) counts.smooth.least++;
      else counts.hard.stated++;
    } else if (r1 !== r2) {
      smooth = fold < border;
      if (smooth) counts.smooth.border++;
      else counts.hard.borders++;
    } else {
      smooth = fold < angle;
      if (smooth) counts.smooth.unstated++;
      else counts.hard.folds++;
    }
    if (!smooth) continue;
    const a = Math.floor(key / W);
    const b = key % W;
    for (const w of [a, b]) {
      const c1 = cornerOf(t1, w);
      const c2 = cornerOf(t2, w);
      if (c1 >= 0 && c2 >= 0) parent[find(c1)] = find(c2);
    }
  }
  const sum = new Float64Array(T * 9);
  for (let c = 0; c < T * 3; c++) {
    const r = find(c);
    const t = Math.floor(c / 3);
    for (let a = 0; a < 3; a++) sum[r * 3 + a] += fn[t * 3 + a] * ca[c];
  }
  const out = new Float32Array(T * 9);
  for (let c = 0; c < T * 3; c++) {
    const r = find(c);
    const t = Math.floor(c / 3);
    let x = sum[r * 3];
    let y = sum[r * 3 + 1];
    let z = sum[r * 3 + 2];
    const l = Math.hypot(x, y, z);
    if (!(l > 1e-12)) {
      x = fn[t * 3];
      y = fn[t * 3 + 1];
      z = fn[t * 3 + 2];
    } else {
      x /= l;
      y /= l;
      z /= l;
    }
    out[c * 3] = x;
    out[c * 3 + 1] = y;
    out[c * 3 + 2] = z;
  }
  return { normals: out, counts };
}

/**
 * Corner normals (9 numbers per triangle) for a region mesh of `part` (one region per named
 * face, as `partMesh` makes it). A corner whose face gives no normal keeps the flat one.
 */
export function exactNormals(part: NormalSource, m: RegionMesh): Float32Array {
  const P = m.positions;
  const T = m.triangles.length / 3;
  const out = new Float32Array(T * 9);
  const cache = new Map<string, V3>();
  for (let t = 0; t < T; t++) {
    const ids = [
      m.triangles[3 * t],
      m.triangles[3 * t + 1],
      m.triangles[3 * t + 2],
    ];
    const v = ids.map((i) => [P[3 * i], P[3 * i + 1], P[3 * i + 2]] as V3);
    const e1: V3 = [v[1][0] - v[0][0], v[1][1] - v[0][1], v[1][2] - v[0][2]];
    const e2: V3 = [v[2][0] - v[0][0], v[2][1] - v[0][1], v[2][2] - v[0][2]];
    const n: V3 = [
      e1[1] * e2[2] - e1[2] * e2[1],
      e1[2] * e2[0] - e1[0] * e2[2],
      e1[0] * e2[1] - e1[1] * e2[0],
    ];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    const flat: V3 = [n[0] / l, n[1] / l, n[2] / l];
    const region = m.region[t];
    const name = m.regions[region]?.name;
    for (let k = 0; k < 3; k++) {
      let nn = flat;
      if (name) {
        const key = `${ids[k]}/${region}`;
        let c = cache.get(key);
        if (!c) {
          const on = part.onFace(name, v[k], flat);
          c = on ? on.normal : flat;
          // the face's normal points out of the solid; keep it on the triangle's side
          if (c[0] * flat[0] + c[1] * flat[1] + c[2] * flat[2] < 0)
            c = [-c[0], -c[1], -c[2]];
          cache.set(key, c);
        }
        nn = c;
      }
      out.set(nn, t * 9 + k * 3);
    }
  }
  return out;
}
