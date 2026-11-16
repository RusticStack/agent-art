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

const SIDE_ROLE = /^(side_[a-z]+|panel_top|panel_floor)$/;

/**
 * The faces that stand where a flat side was before zones moved parts of it: the side's pieces
 * and the same statement's zone tops and floors (`panel_top`, `panel_floor`) that face the same
 * way (within 30 degrees of `normal`). Empty when `name` is not such a face. A feature named on
 * the side lands on whichever of them lies under it, by position.
 */
export function zoneFamily(
  mesh: RegionMesh,
  name: string,
  normal: Vec3,
): Set<number> {
  const out = new Set<number>();
  const base = name.replace(/#\d+$/, "");
  const k = base.indexOf(":");
  if (k < 0 || !SIDE_ROLE.test(base.slice(k + 1))) return out;
  const owner = base.slice(0, k);
  const want: number[] = [];
  mesh.regions.forEach((r, i) => {
    const b = r.name.replace(/#\d+$/, "");
    if (b.startsWith(`${owner}:`) && SIDE_ROLE.test(b.slice(owner.length + 1)))
      want.push(i);
  });
  // a zone is only there when the statement has zone faces
  if (
    !want.some((i) => /:panel_(top|floor)(#\d+)?$/.test(mesh.regions[i]!.name))
  )
    return out;
  const N = new Map<number, Vec3>(want.map((i) => [i, [0, 0, 0]]));
  const P = mesh.positions;
  const T = mesh.triangles;
  for (let t = 0; t < mesh.region.length; t++) {
    const acc = N.get(mesh.region[t]!);
    if (!acc) continue;
    const v = [0, 1, 2].map((j) => T[t * 3 + j]!);
    const a: Vec3 = [P[v[0]! * 3]!, P[v[0]! * 3 + 1]!, P[v[0]! * 3 + 2]!];
    const b: Vec3 = [P[v[1]! * 3]!, P[v[1]! * 3 + 1]!, P[v[1]! * 3 + 2]!];
    const c: Vec3 = [P[v[2]! * 3]!, P[v[2]! * 3 + 1]!, P[v[2]! * 3 + 2]!];
    const n = cross(sub(b, a), sub(c, a));
    acc[0] += n[0];
    acc[1] += n[1];
    acc[2] += n[2];
  }
  const cos30 = Math.cos(Math.PI / 6);
  for (const [i, n] of N) {
    const L = Math.hypot(...n);
    if (
      L > 0 &&
      (n[0] * normal[0] + n[1] * normal[1] + n[2] * normal[2]) / L > cos30
    )
      out.add(i);
  }
  return out;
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
