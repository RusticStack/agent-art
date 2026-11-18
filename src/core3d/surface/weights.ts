// A weight per mesh vertex, 0 to 1, from a stated rule: the distance from a point (a crown, a
// root), the height along an axis, or values given. The export writes it as the vertex
// attribute `_SWAY` (base colour untouched), so a game can sway foliage by it (0 still at the base, 1 at the tips).
// The bake and the maps do not change it: it rides on the mesh's own vertices.
// Axes: metres, Y up.
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";

export type WeightSpec =
  | {
      /** 0 at `radius[0]` metres from this point, 1 at `radius[1]` (default 0 to the farthest vertex). */
      from: Vec3;
      radius?: [number, number];
      /** Bends the ramp: above 1 keeps more of the body still (default 1). */
      power?: number;
    }
  | {
      /** 0 at height `from`, 1 at `to` along the axis (metres from `origin`, default [0, 0, 0]). */
      along: { axis: Vec3; origin?: Vec3; from: number; to: number };
      power?: number;
    }
  | { values: ArrayLike<number> };

export const WEIGHT_EXAMPLE =
  '{ "from": [0, 0, 0], "radius": [0.1, 0.9] } or { "along": { "axis": [0, 1, 0], "from": 0, "to": 3 } }';

/** The weights, one per vertex, and the words for the reply. */
export function vertexWeights(
  m: RegionMesh,
  w: WeightSpec,
): { weights: Float32Array; words: string } {
  const V = m.positions.length / 3;
  const out = new Float32Array(V);
  const P = m.positions;
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  if ("values" in w) {
    if (w.values.length !== V)
      throw new Error(
        `vertex weights: ${w.values.length} values for ${V} vertices; give one per vertex, or ${WEIGHT_EXAMPLE}`,
      );
    for (let v = 0; v < V; v++) out[v] = Math.min(1, Math.max(0, w.values[v]));
    return { weights: out, words: `vertex weight: ${V} stated values` };
  }
  const pw = w.power ?? 1;
  if ("from" in w) {
    const c = w.from;
    const d = new Float64Array(V);
    let far = 0;
    for (let v = 0; v < V; v++) {
      d[v] = Math.hypot(
        P[v * 3] - c[0],
        P[v * 3 + 1] - c[1],
        P[v * 3 + 2] - c[2],
      );
      far = Math.max(far, d[v]);
    }
    const [a, b] = w.radius ?? [0, far];
    if (!(b > a))
      throw new Error(
        `vertex weights: radius [${a}, ${b}] needs the second above the first; ${WEIGHT_EXAMPLE}`,
      );
    for (let v = 0; v < V; v++)
      out[v] = Math.pow(Math.min(1, Math.max(0, (d[v] - a) / (b - a))), pw);
    return {
      weights: out,
      words: `vertex weight: distance from [${c.map(r3).join(", ")}], 0 at ${r3(a)} m to 1 at ${r3(b)} m${pw !== 1 ? `, power ${pw}` : ""}`,
    };
  }
  const ax = w.along.axis;
  const l = Math.hypot(ax[0], ax[1], ax[2]);
  if (!(l > 0) || !(w.along.to !== w.along.from))
    throw new Error(
      `vertex weights: "along" needs an axis that is not 0 and from unlike to; ${WEIGHT_EXAMPLE}`,
    );
  const o = w.along.origin ?? [0, 0, 0];
  for (let v = 0; v < V; v++) {
    const s =
      ((P[v * 3] - o[0]) * ax[0] +
        (P[v * 3 + 1] - o[1]) * ax[1] +
        (P[v * 3 + 2] - o[2]) * ax[2]) /
      l;
    out[v] = Math.pow(
      Math.min(
        1,
        Math.max(0, (s - w.along.from) / (w.along.to - w.along.from)),
      ),
      pw,
    );
  }
  return {
    weights: out,
    words: `vertex weight: along [${ax.map(r3).join(", ")}], 0 at ${w.along.from} m to 1 at ${w.along.to} m`,
  };
}
