// Stable vertex ids on a frozen mesh. Freezing gives every vertex an id; the ids survive save,
// load and every operation that keeps connectivity (moving vertices, transforms, a mirrored
// copy). Operations that would change connectivity refuse a frozen mesh (see refuseIfFrozen).

import type { RegionMesh, Vec3 } from "./types.ts";
import { afterOp } from "./solid.ts";

/** Gives every vertex a stable id (its index at freezing). Freezing twice is refused. */
export function freeze(m: RegionMesh): RegionMesh {
  if (m.frozen)
    throw new Error(
      "freeze: the mesh is already frozen; ids are kept as they are.",
    );
  const n = m.positions.length / 3;
  const ids = new Uint32Array(n);
  for (let i = 0; i < n; i++) ids[i] = i;
  return { ...m, frozen: { ids, nextId: n } };
}

/** Vertex index of a stable id, or -1. */
export function vertexOfId(m: RegionMesh, id: number): number {
  if (!m.frozen)
    throw new Error("vertexOfId: the mesh is not frozen; call freeze first.");
  return m.frozen.ids.indexOf(id);
}

/** Moves vertices (connectivity unchanged, ids kept). `move` gets the vertex index, its id and position. */
export function moveVertices(
  m: RegionMesh,
  move: (v: number, id: number, p: Vec3) => Vec3,
): RegionMesh {
  const P = Float64Array.from(m.positions);
  for (let v = 0; v < P.length / 3; v++) {
    const p = move(v, m.frozen ? m.frozen.ids[v] : v, [
      P[v * 3],
      P[v * 3 + 1],
      P[v * 3 + 2],
    ]);
    P[v * 3] = p[0];
    P[v * 3 + 1] = p[1];
    P[v * 3 + 2] = p[2];
  }
  return afterOp({ ...m, positions: P });
}

/** Affine transform: 3x3 linear part (row-major) and a translation, metres. Flips winding when it mirrors. */
export function transform(
  m: RegionMesh,
  linear: number[],
  translate: Vec3 = [0, 0, 0],
): RegionMesh {
  const L = linear;
  const moved = moveVertices(m, (_v, _id, p) => [
    L[0] * p[0] + L[1] * p[1] + L[2] * p[2] + translate[0],
    L[3] * p[0] + L[4] * p[1] + L[5] * p[2] + translate[1],
    L[6] * p[0] + L[7] * p[1] + L[8] * p[2] + translate[2],
  ]);
  const det =
    L[0] * (L[4] * L[8] - L[5] * L[7]) -
    L[1] * (L[3] * L[8] - L[5] * L[6]) +
    L[2] * (L[3] * L[7] - L[4] * L[6]);
  if (det >= 0) return moved;
  const tri = Uint32Array.from(moved.triangles);
  for (let t = 0; t < tri.length; t += 3)
    [tri[t + 1], tri[t + 2]] = [tri[t + 2], tri[t + 1]];
  return afterOp({ ...moved, triangles: tri });
}
