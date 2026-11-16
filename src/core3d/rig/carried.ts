// Weights a body already carries (a source skeleton's skin weights read at each vertex, stored as
// bone indices and shares per vertex id) mapped onto our skeleton's bones by name, and joint
// places found from those weights: where two bones blend, the middle of the blend band is the
// joint. Nothing here is stored per vertex index: it is all read from the carried data and the
// positions, so it reruns on a remade body by one call.

import type { V3 } from "./math.ts";
import { add, scl } from "./math.ts";
import type { TriMesh } from "./geom.ts";
import { vcount, vtx } from "./geom.ts";
import type { Skeleton } from "./skeleton.ts";
import type { Weights } from "./weights.ts";
import { packWeights } from "./weights.ts";

/** Per vertex: `stride` source bone indices and the same number of shares. */
export interface CarriedWeights {
  bones: string[];
  index: ArrayLike<number>;
  share: ArrayLike<number>;
  stride: number;
}

/** Source bone name to our bone name (null: drop it; its share goes to the vertex's other bones). */
export type BoneNameMap = (source: string) => string | null;

/** One column per named target bone: the summed shares of the source bones mapped onto it. */
export function namedShares(
  nv: number,
  c: CarriedWeights,
  map: BoneNameMap,
): { columns: Map<string, Float64Array>; unmapped: string[] } {
  const columns = new Map<string, Float64Array>();
  const target = c.bones.map((b) => map(b));
  const unmapped = new Set<string>();
  for (let v = 0; v < nv; v++) {
    let sum = 0;
    for (let k = 0; k < c.stride; k++) {
      const s = c.share[v * c.stride + k];
      if (!(s > 0)) continue;
      const t = target[c.index[v * c.stride + k]];
      if (!t) {
        unmapped.add(c.bones[c.index[v * c.stride + k]]);
        continue;
      }
      sum += s;
    }
    if (!(sum > 0)) continue;
    for (let k = 0; k < c.stride; k++) {
      const s = c.share[v * c.stride + k];
      const t = s > 0 ? target[c.index[v * c.stride + k]] : null;
      if (!t) continue;
      let col = columns.get(t);
      if (!col) columns.set(t, (col = new Float64Array(nv)));
      col[v] += s / sum;
    }
  }
  return { columns, unmapped: [...unmapped].sort() };
}

/**
 * The carried weights on a skeleton: each source bone's share goes to the bone the map names.
 * Throws naming a mapped bone the skeleton lacks.
 */
export function carriedWeights(
  m: TriMesh,
  sk: Skeleton,
  c: CarriedWeights,
  map: BoneNameMap,
  floor = 0.01,
): { weights: Weights; reply: string } {
  const nv = vcount(m);
  const { columns, unmapped } = namedShares(nv, c, map);
  const dense = sk.bones.map(() => new Float64Array(nv));
  for (const [name, col] of columns) {
    const i = sk.byName.get(name);
    if (i === undefined)
      throw new Error(
        `carried weights: the map names bone "${name}", which the skeleton lacks (bones: ${[...sk.byName.keys()].slice(0, 10).join(", ")} ...)`,
      );
    dense[i].set(col);
  }
  const weights = packWeights(dense, nv, floor);
  let empty = 0;
  for (let v = 0; v < nv; v++) if (weights.joints[v * 4] < 0) empty++;
  return {
    weights,
    reply: `carried weights: ${c.bones.length} source bones onto ${columns.size} of ${sk.bones.length} bones by name${unmapped.length ? `; dropped (share given to the other bones): ${unmapped.slice(0, 6).join(", ")}${unmapped.length > 6 ? ` and ${unmapped.length - 6} more` : ""}` : ""}${empty ? `; ${empty} vertices kept no bone` : ""}`,
  };
}

/**
 * The middle of the blend band between two named bones: the mean of the vertices weighted by the
 * smaller of the two shares (a ring round a limb gives its axis point). Null when they never blend
 * (fewer than `least` vertices carry both).
 */
export function bandPoint(
  m: TriMesh,
  a: Float64Array | undefined,
  b: Float64Array | undefined,
  least = 3,
): { point: V3; vertices: number } | null {
  if (!a || !b) return null;
  let sum = 0,
    n = 0;
  let c: V3 = [0, 0, 0];
  for (let v = 0; v < vcount(m); v++) {
    const w = Math.min(a[v], b[v]);
    if (!(w > 0.02)) continue;
    c = add(c, scl(vtx(m, v), w));
    sum += w;
    n++;
  }
  if (n < least || !(sum > 0)) return null;
  return { point: scl(c, 1 / sum), vertices: n };
}
