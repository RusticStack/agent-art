// Edge refinement: split every edge longer than a stated length at its midpoint (both triangles
// that share it), pass after pass, until none is longer. The surface does not move (every new
// vertex lies on an existing edge), regions are kept per triangle, and a closed manifold stays
// one. Used where a coarse skin (a loft of long flat bands) must be meshed finer before a method
// that needs short edges (seeded faceting) runs on it.
import { checkMesh } from "./validity.ts";
import type { RegionMesh } from "./types.ts";

export interface RefineReport {
  /** Median edge length before and after, metres. */
  before: number;
  after: number;
  /** Longest edge after, metres. */
  longest: number;
  passes: number;
  triangles: number;
}

function medianEdge(P: ArrayLike<number>, T: ArrayLike<number>): number {
  const lens: number[] = [];
  for (let t = 0; t < T.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = T[t + k];
      const b = T[t + ((k + 1) % 3)];
      if (a < b)
        lens.push(
          Math.hypot(
            P[a * 3] - P[b * 3],
            P[a * 3 + 1] - P[b * 3 + 1],
            P[a * 3 + 2] - P[b * 3 + 2],
          ),
        );
    }
  lens.sort((x, y) => x - y);
  return lens[Math.floor(lens.length / 2)] ?? 0;
}

/** The mesh with no edge longer than `maxEdge` (see the module comment). */
export function refineEdges(
  m: RegionMesh,
  maxEdge: number,
  maxTriangles = 400000,
): { mesh: RegionMesh; report: RefineReport } {
  const P: number[] = Array.from(m.positions);
  const T: number[] = Array.from(m.triangles);
  const R: number[] = Array.from(m.region);
  const before = medianEdge(P, T);
  const len = (a: number, b: number) =>
    Math.hypot(
      P[a * 3] - P[b * 3],
      P[a * 3 + 1] - P[b * 3 + 1],
      P[a * 3 + 2] - P[b * 3 + 2],
    );
  let passes = 0;
  for (; passes < 64; passes++) {
    const edges = new Map<number, number[]>();
    const nV = P.length / 3;
    const key = (a: number, b: number) => (a < b ? a * nV + b : b * nV + a);
    const long: { a: number; b: number; l: number }[] = [];
    for (let t = 0; t < T.length / 3; t++)
      for (let k = 0; k < 3; k++) {
        const a = T[t * 3 + k];
        const b = T[t * 3 + ((k + 1) % 3)];
        const kk = key(a, b);
        const list = edges.get(kk);
        if (list) list.push(t);
        else {
          edges.set(kk, [t]);
          const l = len(a, b);
          if (l > maxEdge) long.push({ a, b, l });
        }
      }
    if (!long.length || T.length / 3 > maxTriangles) break;
    long.sort((x, y) => y.l - x.l);
    const touched = new Uint8Array(T.length / 3);
    for (const e of long) {
      const tris = edges.get(key(e.a, e.b)) ?? [];
      if (tris.some((t) => touched[t])) continue;
      const mi = P.length / 3;
      for (let q = 0; q < 3; q++) P.push((P[e.a * 3 + q] + P[e.b * 3 + q]) / 2);
      for (const t of tris) {
        touched[t] = 1;
        const v = [T[t * 3], T[t * 3 + 1], T[t * 3 + 2]];
        // the corner order with the split edge first: (p, q, r) where p-q is the edge
        let s = 0;
        while (!(
          (v[s] === e.a && v[(s + 1) % 3] === e.b) ||
          (v[s] === e.b && v[(s + 1) % 3] === e.a)
        ))
          s++;
        const p = v[s];
        const q = v[(s + 1) % 3];
        const r = v[(s + 2) % 3];
        T[t * 3] = p;
        T[t * 3 + 1] = mi;
        T[t * 3 + 2] = r;
        T.push(mi, q, r);
        R.push(R[t]);
      }
    }
  }
  const mesh: RegionMesh = {
    ...m,
    positions: Float64Array.from(P),
    triangles: Uint32Array.from(T),
    region: Uint32Array.from(R),
  };
  delete (mesh as { tone?: unknown }).tone;
  mesh.check = checkMesh(mesh);
  let longest = 0;
  for (let t = 0; t < T.length; t += 3)
    for (let k = 0; k < 3; k++)
      longest = Math.max(longest, len(T[t + k], T[t + ((k + 1) % 3)]));
  return {
    mesh,
    report: {
      before,
      after: medianEdge(P, T),
      longest,
      passes,
      triangles: T.length / 3,
    },
  };
}
