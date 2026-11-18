// Checks of armour: the plate's own surface is faired (no stair-step along the body's facets),
// lames keep their overlap as the joint bends, and the fit in every test pose (the wear fit check).
import type { V3 } from "../../../rig/math.ts";
import { TriTree } from "../../../rig/geom.ts";
import type { Pose } from "../../../rig/pose.ts";
import type { WearBody } from "../body.ts";
import { cross3, dot3, len3, sub3, unit3 } from "../body.ts";
import { corner } from "../anchor.ts";
import type { FitPose } from "../fit.ts";
import { posePiece, solveFitPose } from "../fit.ts";
import { restPose } from "../../../rig/pose.ts";
import type { ArmourPiece } from "./plate.ts";
import { FACE } from "./plate.ts";

function faceNormal(P: ArrayLike<number>, T: ArrayLike<number>, f: number): V3 {
  const a = corner(P, T[3 * f]),
    b = corner(P, T[3 * f + 1]),
    c = corner(P, T[3 * f + 2]);
  return unit3(cross3(sub3(b, a), sub3(c, a)));
}

/** Angles between neighbouring faces (degrees) over the faces `keep` passes. */
function dihedrals(
  P: ArrayLike<number>,
  T: ArrayLike<number>,
  keep: (f: number) => boolean,
): number[] {
  const byEdge = new Map<string, number>();
  const out: number[] = [];
  for (let f = 0; f < T.length / 3; f++) {
    if (!keep(f)) continue;
    for (let k = 0; k < 3; k++) {
      const a = T[3 * f + k],
        b = T[3 * f + ((k + 1) % 3)];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      const g = byEdge.get(key);
      if (g === undefined) byEdge.set(key, f);
      else {
        const d = dot3(faceNormal(P, T, f), faceNormal(P, T, g));
        out.push((Math.acos(Math.max(-1, Math.min(1, d))) * 180) / Math.PI);
      }
    }
  }
  return out;
}

export interface Fairness {
  /** Mean and largest angle between neighbouring top faces of the plate, degrees. */
  plateMean: number;
  plateMax: number;
  /** Mean angle between neighbouring body faces under the plate, degrees. */
  bodyMean: number;
  /** Top faces / body faces under it. */
  faces: number;
  bodyFaces: number;
}

/**
 * How faired a plate is against the body under it: a plate that copies the body's triangles has
 * the body's facet angles (a stair-step); a designed surface bends less from face to face.
 */
export function fairness(body: WearBody, p: ArmourPiece): Fairness {
  const top = (f: number) => p.faceKind[f] === FACE.top;
  const pd = dihedrals(p.positions, p.triangles, top);
  // the body faces under the plate: closest to its top faces
  const under = new Set<number>();
  let faces = 0;
  for (let f = 0; f < p.role.length; f++) {
    if (!top(f)) continue;
    faces++;
    const c: V3 = [0, 0, 0];
    for (let k = 0; k < 3; k++)
      for (let j = 0; j < 3; j++)
        c[j] += p.positions[3 * p.triangles[3 * f + k] + j] / 3;
    const h = body.tree.closest(c, 0.2);
    if (h.tri >= 0) under.add(h.tri);
  }
  const bd = dihedrals(body.positions, body.triangles, (f) => under.has(f));
  const mean = (x: number[]) =>
    x.length ? x.reduce((s, v) => s + v, 0) / x.length : 0;
  return {
    plateMean: mean(pd),
    plateMax: pd.length ? Math.max(...pd) : 0,
    bodyMean: mean(bd),
    faces,
    bodyFaces: under.size,
  };
}

export interface LameOverlap {
  pose: string;
  /** Per pair of lames: share of the upper lame's lower edge still lying over the next lame (0..1). */
  kept: number[];
  /** Largest distance of that edge from the next lame, metres. */
  worst: number;
}

/**
 * The overlap of lames in each pose: a lower edge point is kept when it lies within `reach`
 * metres of the next lame (default: twice the thickness plus 4 mm).
 */
export function lameOverlap(
  body: WearBody,
  p: ArmourPiece,
  poses: FitPose[],
  reach = 2 * p.surface.thickness + 0.004,
): LameOverlap[] {
  const all: { name: string; pose: Pose }[] = [
    { name: "rest", pose: restPose(body.skeleton) },
    ...poses.map((x) => ({ name: x.name, pose: solveFitPose(body, x.pose) })),
  ];
  return all.map(({ name, pose }) => {
    const P = posePiece(body, p, pose);
    const kept: number[] = [];
    let worst = 0;
    for (const e of p.overlapEdge) {
      const T: number[] = [];
      for (let f = 0; f < p.lame.length; f++)
        if (p.lame[f] === e.lame + 1 && p.faceKind[f] === FACE.top)
          T.push(
            p.triangles[3 * f],
            p.triangles[3 * f + 1],
            p.triangles[3 * f + 2],
          );
      const tree = new TriTree({
        positions: P,
        triangles: Uint32Array.from(T),
      });
      let ok = 0;
      for (const v of e.vertices) {
        const c = tree.closest(corner(P, v), 0.2);
        const d = c.tri >= 0 ? len3(sub3(corner(P, v), c.point)) : 0.2;
        worst = Math.max(worst, d);
        if (d <= reach) ok++;
      }
      kept.push(e.vertices.length ? ok / e.vertices.length : 1);
    }
    return { pose: name, kept, worst };
  });
}
