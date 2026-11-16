// A part of a rigged body as its own closed mesh with the same skeleton: the triangles whose
// corners are all kept, every open loop left by the cut closed by a fan to its centre. Weights,
// and any per-vertex offsets (morphs, correctives), follow the kept vertices; a cap's centre takes
// the mean of its loop. Used for first-person arms (the body from the upper arms down).

import type { V3 } from "./math.ts";
import type { TriMesh } from "./geom.ts";
import { vcount } from "./geom.ts";
import type { Weights } from "./weights.ts";
import { INFLUENCES, packWeights } from "./weights.ts";

export interface CutPart {
  positions: Float64Array;
  triangles: Uint32Array;
  /** Per new vertex: the body vertex it came from, -1 for a cap's centre. */
  from: Int32Array;
  /** The loops closed (vertex counts). */
  loops: number[];
}

/** Cuts out the vertices `keep` allows and closes the cut. */
export function cutPart(m: TriMesh, keep: (v: number) => boolean): CutPart {
  const nv = vcount(m);
  const T = m.triangles;
  const kept: number[] = [];
  for (let t = 0; t < T.length / 3; t++)
    if (keep(T[3 * t]) && keep(T[3 * t + 1]) && keep(T[3 * t + 2]))
      kept.push(t);
  if (!kept.length)
    throw new Error("cut: nothing is kept; check the place the part is cut by");
  const map = new Int32Array(nv).fill(-1);
  const from: number[] = [];
  const P: number[] = [];
  const tris: number[] = [];
  for (const t of kept)
    for (let k = 0; k < 3; k++) {
      const v = T[3 * t + k];
      if (map[v] < 0) {
        map[v] = from.length;
        from.push(v);
        P.push(
          m.positions[3 * v],
          m.positions[3 * v + 1],
          m.positions[3 * v + 2],
        );
      }
      tris.push(map[v]);
    }
  // open edges: directed edges with no partner; follow them into loops
  const next = new Map<number, number>();
  const has = new Set<string>();
  for (let i = 0; i < tris.length; i += 3)
    for (let k = 0; k < 3; k++)
      has.add(`${tris[i + k]},${tris[i + ((k + 1) % 3)]}`);
  for (let i = 0; i < tris.length; i += 3)
    for (let k = 0; k < 3; k++) {
      const a = tris[i + k],
        b = tris[i + ((k + 1) % 3)];
      if (!has.has(`${b},${a}`)) next.set(a, b);
    }
  const loops: number[] = [];
  const seen = new Set<number>();
  for (const s of next.keys()) {
    if (seen.has(s)) continue;
    const loop: number[] = [];
    let v = s;
    while (!seen.has(v) && next.has(v)) {
      seen.add(v);
      loop.push(v);
      v = next.get(v)!;
    }
    if (loop.length < 3) continue;
    const c: V3 = [0, 0, 0];
    for (const u of loop)
      for (let q = 0; q < 3; q++) c[q] += P[3 * u + q] / loop.length;
    const ci = from.length;
    from.push(-1);
    P.push(...c);
    // the open edge runs a -> b on the kept side; the cap runs b -> a
    for (let k = 0; k < loop.length; k++)
      tris.push(loop[(k + 1) % loop.length], loop[k], ci);
    loops.push(loop.length);
  }
  return {
    positions: Float64Array.from(P),
    triangles: Uint32Array.from(tris),
    from: Int32Array.from(from),
    loops,
  };
}

/** The part's weights: kept vertices keep theirs; a cap centre takes the mean of its loop's. */
export function cutWeights(part: CutPart, w: Weights, bones: number): Weights {
  const n = part.from.length;
  const dense = Array.from({ length: bones }, () => new Float64Array(n));
  for (let i = 0; i < n; i++) {
    const v = part.from[i];
    if (v < 0) continue;
    for (let k = 0; k < INFLUENCES; k++) {
      const b = w.joints[v * INFLUENCES + k];
      if (b >= 0) dense[b][i] += w.shares[v * INFLUENCES + k];
    }
  }
  fillCaps(part, (i, src) => {
    for (const d of dense) {
      let s = 0;
      for (const u of src) s += d[u];
      d[i] = s / src.length;
    }
  });
  return packWeights(dense, n);
}

/** Per-vertex offsets (3 per body vertex) carried onto the part. */
export function cutOffsets(part: CutPart, o: ArrayLike<number>): Float64Array {
  const n = part.from.length;
  const out = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) {
    const v = part.from[i];
    if (v >= 0) for (let q = 0; q < 3; q++) out[3 * i + q] = o[3 * v + q];
  }
  fillCaps(part, (i, src) => {
    for (let q = 0; q < 3; q++) {
      let s = 0;
      for (const u of src) s += out[3 * u + q];
      out[3 * i + q] = s / src.length;
    }
  });
  return out;
}

/** Calls fill(centre, loop vertices) for each cap centre. */
function fillCaps(
  part: CutPart,
  fill: (i: number, src: number[]) => void,
): void {
  const T = part.triangles;
  const src = new Map<number, Set<number>>();
  for (let t = 0; t < T.length; t += 3)
    for (let k = 0; k < 3; k++)
      if (part.from[T[t + k]] < 0) {
        const s = src.get(T[t + k]) ?? new Set<number>();
        s.add(T[t + ((k + 1) % 3)]);
        s.add(T[t + ((k + 2) % 3)]);
        src.set(T[t + k], s);
      }
  for (const [i, s] of src) fill(i, [...s]);
}
