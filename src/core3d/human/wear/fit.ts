// The fit check: every piece on the body in the rest pose and in the stated test poses (arms up,
// elbow 120, squat, stride, a two-hand hold), skinned as a file plays it (the pose's correctives,
// then linear blend with the transferred weights). Per pose it reports the least clearance
// between the piece's inner side and the body, the triangle pairs that cross the body, and those
// that cross the pieces under it. `fixFit` pushes the piece out where it comes too near: at rest
// by moving the piece, in a pose by a corrective key of that pose on the piece.
import type { V3 } from "../../rig/math.ts";
import { qConj, qRot } from "../../rig/math.ts";
import type { PoseSpec, Pose } from "../../rig/pose.ts";
import { forward, restPose, solvePose } from "../../rig/pose.ts";
import { TriTree, faceNormals, vertexNormals } from "../../rig/geom.ts";
import type { Corrective } from "../../rig/corrective.ts";
import {
  correctiveWeights,
  skinLinear,
  skinWithCorrectives,
} from "../../rig/corrective.ts";
import { crossPairs } from "./cross.ts";
import { INFLUENCES } from "../../rig/weights.ts";
import type { WearBody } from "./body.ts";
import { dot3, len3, scale3, sub3, unit3 } from "./body.ts";
import { corner } from "./anchor.ts";
import type { WearPiece } from "./soft.ts";
import { ROLE, resolveRest } from "./soft.ts";

export interface FitPose {
  name: string;
  pose: PoseSpec;
  /** The bone whose rotation drives a fix made in this pose (its mirror takes the other side). */
  driver: string;
}

/** The test poses (left side stated, mirrored where the pose is two-sided). */
export const FIT_POSES: FitPose[] = [
  {
    name: "arms up",
    pose: {
      name: "arms up",
      bones: { "upper_arm.L": { z: 100 }, "forearm.L": { x: 20 } },
      mirror: "left_to_right",
    },
    driver: "upper_arm.L",
  },
  {
    name: "elbow 120",
    pose: {
      name: "elbow 120",
      bones: { "upper_arm.L": { x: 35 }, "forearm.L": { x: 120 } },
      mirror: "left_to_right",
    },
    driver: "forearm.L",
  },
  {
    name: "squat",
    pose: {
      name: "squat",
      bones: {
        "upper_leg.L": { x: 100, z: -12 },
        "lower_leg.L": { x: 115 },
        "foot.L": { x: -25 },
        spine: { x: 15 },
        chest: { x: 10 },
      },
      mirror: "left_to_right",
      root: [0, -0.36, -0.05],
    },
    driver: "upper_leg.L",
  },
  {
    name: "stride",
    pose: {
      name: "stride",
      bones: {
        "upper_leg.L": { x: 40 },
        "lower_leg.L": { x: 35 },
        "upper_leg.R": { x: -18 },
        "lower_leg.R": { x: 30 },
        "upper_arm.L": { x: -20 },
        "upper_arm.R": { x: 25 },
      },
    },
    driver: "upper_leg.L",
  },
  {
    name: "hold",
    pose: {
      name: "hold",
      bones: {
        "upper_arm.R": { x: 55, z: -25 },
        "forearm.R": { x: 95 },
        "upper_arm.L": { x: 70, z: -40 },
        "forearm.L": { x: 60 },
        chest: { y: -12 },
      },
    },
    driver: "upper_arm.L",
  },
];

export interface PosedPiece {
  positions: Float64Array;
  triangles: Uint32Array;
}

/** A pose spec solved on the body's skeleton. */
export function solveFitPose(body: WearBody, p: PoseSpec): Pose {
  return solvePose(body.skeleton, p).pose;
}

/** The body in a pose (as a file plays it). */
export function poseBody(body: WearBody, pose: Pose): Float64Array {
  if (pose.name === "rest") return body.positions;
  return skinWithCorrectives(
    body.mesh,
    body.skeleton,
    body.weights,
    pose,
    body.correctives,
  ).positions;
}

/** A piece in a pose (its correctives, then linear blend with its weights). */
export function posePiece(
  body: WearBody,
  piece: WearPiece,
  pose: Pose,
): Float64Array {
  if (pose.name === "rest") return piece.positions;
  return skinWithCorrectives(
    { positions: piece.positions, triangles: piece.triangles },
    body.skeleton,
    piece.weights,
    pose,
    piece.correctives,
  ).positions;
}

export interface PoseFit {
  pose: string;
  /** Least distance of the inner side to the body (metres; negative is inside). */
  clearanceMin: number;
  /** Inner vertices inside the body. */
  inside: number;
  /** Triangle pairs crossing the body. */
  crossBody: number;
  /** Triangle pairs crossing the pieces under it, by piece. */
  crossLower: Record<string, number>;
  /** Piece faces in a crossing (for marking). */
  marked: Set<number>;
  /** Body faces in a crossing with this piece. */
  bodyMarked: Set<number>;
  /** Where the worst clearance is (posed), metres. */
  worstAt: V3;
}

export interface FitReport {
  piece: string;
  poses: PoseFit[];
  reply: string;
}

interface Posed {
  P: Float64Array;
  tree: TriTree;
  fn: Float64Array;
  vn: Float64Array;
  T: Uint32Array;
}
function posedSurface(P: Float64Array, T: Uint32Array): Posed {
  const m = { positions: P, triangles: T };
  return {
    P,
    tree: new TriTree(m),
    fn: faceNormals(m),
    vn: vertexNormals(m),
    T,
  };
}

/** Signed distance of a point to a posed closed surface (closest point, its face's side). */
function signedTo(s: Posed, p: V3, reach = 0.3): { d: number; n: V3 } {
  const c = s.tree.closest(p, reach);
  if (c.tri < 0) return { d: reach, n: [0, 1, 0] };
  const fn: V3 = [s.fn[3 * c.tri], s.fn[3 * c.tri + 1], s.fn[3 * c.tri + 2]];
  // the side by the corners' normals at the closest point (a point nearest an edge or a corner
  // of a thin part, a finger or an ear, is judged by both faces, not one)
  const vn: V3 = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const v = s.T[3 * c.tri + k];
    for (let j = 0; j < 3; j++) vn[j] += s.vn[3 * v + j] * c.bary[k];
  }
  const d = sub3(p, c.point);
  const l = len3(d);
  const sgn = dot3(d, len3(vn) > 1e-9 ? vn : fn) >= 0 ? 1 : -1;
  return { d: sgn * l, n: l > 1e-9 ? scale3(unit3(d), sgn) : fn };
}

/** Clearance and crossings of one piece over the body and the pieces under it, in each pose. */
export function fitCheck(
  body: WearBody,
  piece: WearPiece,
  under: WearPiece[] = [],
  poses: FitPose[] = FIT_POSES,
): FitReport {
  const all = [
    { name: "rest", pose: restPose(body.skeleton) },
    ...poses.map((p) => ({ name: p.name, pose: solveFitPose(body, p.pose) })),
  ];
  const out: PoseFit[] = [];
  const innerV = new Uint8Array(piece.positions.length / 3);
  for (let f = 0; f < piece.role.length; f++)
    if (piece.kind === "rigid" || piece.role[f] === ROLE.inner)
      for (let k = 0; k < 3; k++) innerV[piece.triangles[3 * f + k]] = 1;
  for (const { name, pose } of all) {
    const bp = poseBody(body, pose);
    const pp = posePiece(body, piece, pose);
    const s = posedSurface(bp, body.triangles);
    let cmin = Infinity,
      inside = 0,
      worst: V3 = [0, 0, 0];
    for (let v = 0; v < innerV.length; v++) {
      if (!innerV[v]) continue;
      const d = signedTo(s, corner(pp, v)).d;
      if (d < 0) inside++;
      if (d < cmin) ((cmin = d), (worst = corner(pp, v)));
    }
    const cb = crossPairs(pp, piece.triangles, bp, body.triangles);
    const crossLower: Record<string, number> = {};
    const marked = new Set(cb.a);
    for (const u of under) {
      const up = posePiece(body, u, pose);
      const c = crossPairs(pp, piece.triangles, up, u.triangles);
      crossLower[u.name] = c.count;
      for (const t of c.a) marked.add(t);
    }
    out.push({
      pose: name,
      clearanceMin: cmin,
      inside,
      crossBody: cb.count,
      crossLower,
      marked,
      bodyMarked: cb.b,
      worstAt: worst,
    });
  }
  const mm = (x: number) => `${(x * 1000).toFixed(1)} mm`;
  const lines = out.map((p) => {
    const low = Object.entries(p.crossLower).filter(([, n]) => n > 0);
    return `  ${p.pose}: clearance min ${mm(p.clearanceMin)}${p.inside ? ` (${p.inside} inner vertices inside)` : ""}, ${p.crossBody} crossings with the body${low.length ? `, with ${low.map(([k, n]) => `${k} ${n}`).join(", ")}` : under.length ? ", none with the layers under it" : ""}`;
  });
  const bad = out.filter((p) => p.crossBody > 0 || p.clearanceMin < 0);
  return {
    piece: piece.name,
    poses: out,
    reply: `fit ${piece.name}: ${bad.length ? `${bad.length} of ${out.length} poses cross; run fixFit(body, piece) or raise clearance near ${bad.map((b) => `${b.pose} [${b.worstAt.map((x) => x.toFixed(2)).join(", ")}]`).join("; ")}` : `clear in all ${out.length} poses`}\n${lines.join("\n")}`,
  };
}

/** The bone with the largest share of a vertex. */
function mainBone(piece: WearPiece, v: number): number {
  let b = -1,
    s = -1;
  for (let k = 0; k < INFLUENCES; k++) {
    const x = piece.weights.shares[v * INFLUENCES + k];
    if (x > s) ((s = x), (b = piece.weights.joints[v * INFLUENCES + k]));
  }
  return b;
}

/**
 * Pushes a piece out where it comes nearer the body (or a piece under it) than `gap` metres:
 * at rest the piece itself moves (out along the body's normal, its outer side with it); in each
 * test pose a corrective key of that pose is added to the piece (named `fit_<piece>_<pose>_L|R`,
 * driven by the pose's driver bone on each side). Returns the new piece and the before/after
 * counts.
 */
export function fixFit(
  body: WearBody,
  piece: WearPiece,
  opts: {
    gap?: number;
    under?: WearPiece[];
    poses?: FitPose[];
    passes?: number;
  } = {},
): { piece: WearPiece; reply: string } {
  const gap = opts.gap ?? 0.002;
  const poses = opts.poses ?? FIT_POSES;
  const under = opts.under ?? [];
  const nv = piece.positions.length / 3;
  const P = Float64Array.from(piece.positions);
  // pairs: a soft piece's outer vertex v and inner vertex v + N move together
  const N = piece.kind === "soft" ? (piece.shell ?? nv / 2) : 0;
  // at rest: faces crossing the body or a piece under it step out (outer and inner together)
  const restLeft = resolveRest(
    body,
    P,
    piece.triangles,
    N,
    piece.anchors,
    under,
  );
  let current: WearPiece = { ...piece, positions: P };
  const fixes: Corrective[] = [];
  const lines: string[] = [];
  for (const fp of poses) {
    const pose = solveFitPose(body, fp.pose);
    const posed = forward(body.skeleton, pose);
    const bp = posedSurface(poseBody(body, pose), body.triangles);
    // the pose's corrective mix of the piece, plus the push found here (rest space)
    const cw0 = correctiveWeights(body.skeleton, pose, current.correctives);
    const mix = new Float64Array(nv * 3);
    current.correctives.forEach((c, k) => {
      if (cw0[k])
        for (let i = 0; i < mix.length; i++) mix[i] += c.offsets[i] * cw0[k];
    });
    const off = new Float64Array(nv * 3);
    const posedUnder = under.map((u) => ({
      P: posePiece(body, u, pose),
      T: u.triangles,
    }));
    let moved = 0;
    for (let it = 0; it < 8; it++) {
      const rest = new Float64Array(nv * 3);
      for (let i = 0; i < rest.length; i++) rest[i] = P[i] + mix[i] + off[i];
      const pp = skinLinear(rest, current.weights, posed);
      const push = new Set<number>();
      for (let v = 0; v < nv; v++)
        if (signedTo(bp, corner(pp, v)).d < gap) push.add(v);
      const hit = crossPairs(pp, piece.triangles, bp.P, body.triangles).a;
      for (const u of posedUnder)
        for (const t of crossPairs(pp, piece.triangles, u.P, u.T).a) hit.add(t);
      for (const t of hit)
        for (let k = 0; k < 3; k++) push.add(piece.triangles[3 * t + k]);
      if (!push.size) break;
      const done = new Set<number>();
      for (const v of push) {
        const paired = N > 0 && v < 2 * N;
        const key = paired ? v % N : v;
        if (done.has(key)) continue;
        done.add(key);
        const r = signedTo(bp, corner(pp, v));
        const b = mainBone(current, v);
        if (b < 0) continue;
        // posed push back to rest space through the vertex's main bone
        const d = Math.max(0.0015, gap - r.d);
        const back = qRot(qConj(posed.skin[b].q), scale3(r.n, d));
        const vs = paired ? [key, key + N] : [v];
        for (const u of vs)
          for (let k = 0; k < 3; k++) off[3 * u + k] += back[k];
        moved++;
      }
      // details move with the cloth they sit on
      if (piece.follow)
        for (let v = 0; v < nv; v++) {
          const h = piece.follow[v];
          if (h >= 0)
            for (let k = 0; k < 3; k++) off[3 * v + k] = off[3 * h + k];
        }
    }
    if (!moved) {
      lines.push(`  ${fp.name}: nothing within ${gap * 1000} mm`);
      continue;
    }
    // the key carries what the piece's own correctives give in this pose, plus the push
    const cw = correctiveWeights(body.skeleton, pose, current.correctives);
    const sides = fp.pose.mirror
      ? ["L", "R"]
      : [fp.driver.endsWith(".R") ? "R" : "L"];
    for (const S of sides) {
      const bone = fp.driver.replace(/\.[LR]$/, `.${S}`);
      const bi = body.skeleton.byName.get(bone);
      if (bi === undefined) continue;
      const own = new Float64Array(nv * 3);
      current.correctives.forEach((c, k) => {
        if (c.driver.bone !== bone || !cw[k]) return;
        for (let i = 0; i < own.length; i++) own[i] += c.offsets[i] * cw[k];
      });
      const offsets = new Float64Array(nv * 3);
      let count = 0,
        largest = 0,
        at: V3 = [0, 0, 0];
      for (let v = 0; v < nv; v++) {
        const x = P[3 * v];
        const mine = !fp.pose.mirror || (S === "L" ? x >= 0 : x < 0);
        for (let k = 0; k < 3; k++)
          offsets[3 * v + k] = own[3 * v + k] + (mine ? off[3 * v + k] : 0);
        const l = Math.hypot(
          offsets[3 * v],
          offsets[3 * v + 1],
          offsets[3 * v + 2],
        );
        if (l > 5e-5) count++;
        if (l > largest) ((largest = l), (at = corner(P, v)));
      }
      fixes.push({
        name: `fit_${piece.name}_${fp.name.replace(/\s+/g, "_")}_${S}`,
        driver: { bone, angles: { ...pose.angles[bi] } },
        offsets,
        vertices: count,
        largest,
        at,
      });
    }
    lines.push(
      `  ${fp.name}: ${moved} vertices pushed out (corrective key${sides.length > 1 ? "s" : ""} on ${sides.map((s) => fp.driver.replace(/\.[LR]$/, `.${s}`)).join(", ")})`,
    );
    current = {
      ...current,
      correctives: [...current.correctives, ...fixes.splice(0)],
    };
  }
  return {
    piece: current,
    reply: `fixFit ${piece.name}: ${restLeft ? `${restLeft} face pairs still cross at rest` : "clear at rest"}\n${lines.join("\n")}`,
  };
}
