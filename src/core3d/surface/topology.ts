// Mesh topology for the surface layer: vertices welded by position (an exact solid's tessellation
// repeats a vertex per face), edge neighbours, triangle normals and areas, signed dihedral angles.
// Plain arrays, deterministic, no library.

import type { RegionMesh } from "../kernel/mesh/types.ts";

export type V3 = [number, number, number];

export interface Topology {
  /** Per vertex: its welded id. */
  weld: Uint32Array;
  /** Number of welded vertices. */
  welded: number;
  /** Per triangle and corner k (edge k runs corner k to k+1): neighbour triangle, -1 at a border. */
  nb: Int32Array;
  /** Per triangle: unit normal (3 numbers). */
  normal: Float64Array;
  /** Per triangle: area, m². */
  area: Float64Array;
  /** Per triangle and edge k: signed dihedral angle in radians (convex positive), 0 at a border. */
  dihedral: Float64Array;
  /** Per triangle and edge k: the edge is a hard edge of the mesh. */
  hard: Uint8Array;
  /** Bounding box. */
  min: V3;
  max: V3;
}

const key3 = (x: number, y: number, z: number) =>
  `${Math.round(x * 1e7)},${Math.round(y * 1e7)},${Math.round(z * 1e7)}`;

/** Welds by position (0.1 micrometre), finds neighbours across manifold edges. */
export function topology(m: RegionMesh): Topology {
  const V = m.positions.length / 3;
  const T = m.triangles.length / 3;
  const weld = new Uint32Array(V);
  const ids = new Map<string, number>();
  for (let v = 0; v < V; v++) {
    const k = key3(
      m.positions[v * 3],
      m.positions[v * 3 + 1],
      m.positions[v * 3 + 2],
    );
    let id = ids.get(k);
    if (id === undefined) {
      id = ids.size;
      ids.set(k, id);
    }
    weld[v] = id;
  }
  const W = ids.size;
  const min: V3 = [Infinity, Infinity, Infinity];
  const max: V3 = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < V; v++)
    for (let a = 0; a < 3; a++) {
      const c = m.positions[v * 3 + a];
      if (c < min[a]) min[a] = c;
      if (c > max[a]) max[a] = c;
    }
  const normal = new Float64Array(T * 3);
  const area = new Float64Array(T);
  const P = m.positions;
  const tr = m.triangles;
  for (let t = 0; t < T; t++) {
    const a = tr[t * 3] * 3,
      b = tr[t * 3 + 1] * 3,
      c = tr[t * 3 + 2] * 3;
    const ux = P[b] - P[a],
      uy = P[b + 1] - P[a + 1],
      uz = P[b + 2] - P[a + 2];
    const wx = P[c] - P[a],
      wy = P[c + 1] - P[a + 1],
      wz = P[c + 2] - P[a + 2];
    const nx = uy * wz - uz * wy,
      ny = uz * wx - ux * wz,
      nz = ux * wy - uy * wx;
    const l = Math.hypot(nx, ny, nz);
    area[t] = l / 2;
    if (l > 0) {
      normal[t * 3] = nx / l;
      normal[t * 3 + 1] = ny / l;
      normal[t * 3 + 2] = nz / l;
    }
  }
  // edges by welded pair: number key a * W + b with a < b
  const edges = new Map<number, number[]>();
  for (let t = 0; t < T; t++)
    for (let k = 0; k < 3; k++) {
      const a = weld[tr[t * 3 + k]];
      const b = weld[tr[t * 3 + ((k + 1) % 3)]];
      if (a === b) continue;
      const key = a < b ? a * W + b : b * W + a;
      let l = edges.get(key);
      if (!l) edges.set(key, (l = []));
      l.push(t * 3 + k);
    }
  const hardSet = new Set<number>();
  for (let i = 0; i + 1 < m.hardEdges.length; i += 2) {
    const a = weld[m.hardEdges[i]];
    const b = weld[m.hardEdges[i + 1]];
    hardSet.add(a < b ? a * W + b : b * W + a);
  }
  const nb = new Int32Array(T * 3).fill(-1);
  const dihedral = new Float64Array(T * 3);
  const hard = new Uint8Array(T * 3);
  for (const [key, list] of edges) {
    const isHard = hardSet.has(key);
    if (isHard) for (const e of list) hard[e] = 1;
    if (list.length !== 2) continue;
    const [e0, e1] = list;
    const t0 = (e0 / 3) | 0,
      t1 = (e1 / 3) | 0;
    nb[e0] = t1;
    nb[e1] = t0;
    const d = signedDihedral(m, weld, normal, t0, e0 % 3, t1);
    dihedral[e0] = d;
    dihedral[e1] = d;
  }
  return { weld, welded: W, nb, normal, area, dihedral, hard, min, max };
}

/**
 * Signed angle between the normals of t0 and t1 across t0's edge k: positive where the surface
 * folds away (a convex edge), negative into a valley.
 */
function signedDihedral(
  m: RegionMesh,
  weld: Uint32Array,
  normal: Float64Array,
  t0: number,
  k: number,
  t1: number,
): number {
  const c =
    normal[t0 * 3] * normal[t1 * 3] +
    normal[t0 * 3 + 1] * normal[t1 * 3 + 1] +
    normal[t0 * 3 + 2] * normal[t1 * 3 + 2];
  const ang = Math.acos(Math.max(-1, Math.min(1, c)));
  if (ang < 1e-9) return 0;
  // the far corner of t1 lies below t0's plane on a convex edge
  const tr = m.triangles;
  const P = m.positions;
  const a = tr[t0 * 3 + k];
  let far = -1;
  const wa = weld[a],
    wb = weld[tr[t0 * 3 + ((k + 1) % 3)]];
  for (let j = 0; j < 3; j++) {
    const v = tr[t1 * 3 + j];
    if (weld[v] !== wa && weld[v] !== wb) far = v;
  }
  if (far < 0) return 0;
  const s =
    (P[far * 3] - P[a * 3]) * normal[t0 * 3] +
    (P[far * 3 + 1] - P[a * 3 + 1]) * normal[t0 * 3 + 1] +
    (P[far * 3 + 2] - P[a * 3 + 2]) * normal[t0 * 3 + 2];
  return s <= 0 ? ang : -ang;
}

export const dot3 = (a: ArrayLike<number>, b: ArrayLike<number>) =>
  a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
