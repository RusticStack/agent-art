// A face named plainly whose face is in pieces (`<name>#k`: a side a cut split, or a side whose
// width steps along the body): the piece that stands for it in a query that wants one frame.

import { add, cross, scale, sub } from "../place/index.ts";
import type { FaceInfo, Geometry, Relation, Vec3 } from "../place/index.ts";
import type { RegionMesh } from "../kernel/mesh/types.ts";

/**
 * The piece of a face in several pieces (`<name>#k`) that holds a feature asked on the whole
 * face: the piece nearest the feature's stated point (an `offset_from` point), else the
 * largest. Null when the name is exact or has no pieces.
 */
export function hostPiece(
  geo: Geometry,
  mesh: RegionMesh,
  spec: { face: string; at?: Relation[] },
): string | null {
  const names = geo.faceNames();
  if (names.includes(spec.face)) return null;
  const pieces = names.filter((n) => n.replace(/#\d+$/, "") === spec.face);
  if (pieces.length < 2) return null;
  const pt = (spec.at ?? []).find(
    (r) =>
      (r as { rel: string }).rel === "offset_from" &&
      Array.isArray((r as { point?: unknown }).point),
  ) as { point: Vec3 } | undefined;
  const P = mesh.positions;
  const T = mesh.triangles;
  let best = pieces[0]!;
  let bestScore = Infinity;
  for (const n of pieces) {
    const r = names.indexOf(n);
    let area = 0;
    let near = Infinity;
    for (let t = 0; t < mesh.region.length; t++) {
      if (mesh.region[t] !== r) continue;
      const v = [0, 1, 2].map((k) => T[t * 3 + k]!);
      const a: Vec3 = [P[v[0]! * 3]!, P[v[0]! * 3 + 1]!, P[v[0]! * 3 + 2]!];
      const b: Vec3 = [P[v[1]! * 3]!, P[v[1]! * 3 + 1]!, P[v[1]! * 3 + 2]!];
      const c: Vec3 = [P[v[2]! * 3]!, P[v[2]! * 3 + 1]!, P[v[2]! * 3 + 2]!];
      area += Math.hypot(...cross(sub(b, a), sub(c, a))) / 2;
      if (pt) {
        const m = scale(add(add(a, b), c), 1 / 3);
        near = Math.min(near, Math.hypot(...sub(m, pt.point)));
      }
    }
    const score = pt ? near : -area;
    if (score < bestScore) {
      bestScore = score;
      best = n;
    }
  }
  return best;
}

/**
 * The face named, or for a plain name whose face is in pieces (`<name>#k`) the piece that stands
 * for it (nearest `point`, else the largest): the plain name of a side in pieces stays valid in
 * every query that wants one face's frame.
 */
export function faceOrPiece(
  geo: Geometry,
  mesh: RegionMesh,
  name: string,
  where: string,
  point?: Vec3,
): FaceInfo {
  if (geo.hasFace(name)) return geo.face(name, where);
  const piece = hostPiece(geo, mesh, {
    face: name,
    ...(point
      ? { at: [{ rel: "offset_from", point, by: [0, 0] } as Relation] }
      : {}),
  });
  return geo.face(piece ?? name, where);
}
