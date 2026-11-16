// The trunk and the shoulder girdle. A raised or forward arm takes its clavicle with it (stated
// ratios: the clavicle lifts with the arm's raise and swings forward with the arm's forward swing),
// a bend or twist of the trunk is shared over the three spine bones, the whole body turns about
// the vertical at the hips, and the arm's skin is checked against the torso's (a forearm may not
// pass through the chest). Every function works from bone names and weights, so a remade body
// reruns them unchanged.

import type { Quat } from "./math.ts";
import { DEG, anglesOfQ, qAxis, qConj, qMul, qNorm, qRot } from "./math.ts";
import type { TriMesh } from "./geom.ts";
import type { Skeleton } from "./skeleton.ts";
import { boneIndex } from "./skeleton.ts";
import type { Weights } from "./weights.ts";
import { INFLUENCES } from "./weights.ts";
import type { Pose } from "./pose.ts";
import { anglesForWorld, forward } from "./pose.ts";
import { crossings } from "./measure.ts";

/**
 * The girdle's ratios. `lift`: the clavicle rises by `share` of the arm's raise beyond its rest
 * raise (degrees of clavicle per degree of arm). `swing`: the clavicle swings forward by `share`
 * of the arm's forward swing (0 with the arm out to the side, 90 straight forward, more across
 * the chest), scaled by how far the arm stands out from the body. Both stay inside the clavicle's
 * limits.
 */
export const GIRDLE = {
  lift: { share: 0.3 },
  swing: { share: 0.25 },
};

export type GirdleRatios = typeof GIRDLE;

const clamp = (v: number, l?: [number, number]) =>
  l ? Math.max(l[0], Math.min(l[1], v)) : v;

/** The upper arm's raise (degrees from hanging straight down) and forward swing, in the chest's frame. */
export function armDirection(
  sk: Skeleton,
  pose: Pose,
  side: "L" | "R",
): { raise: number; swing: number; out: number } {
  const P = forward(sk, pose);
  const ui = boneIndex(sk, `upper_arm.${side}`, "girdle");
  const ci = sk.byName.get("upper_chest") ?? sk.bones[ui].parent;
  const d = qRot(P.world[ui].q, [0, 1, 0]);
  // the chest's own frame at rest is world-aligned for the humanoid set: take its turn off
  const rel = qRot(qConj(qMul(P.world[ci].q, qConj(sk.bones[ci].rest.q))), d);
  const s = side === "L" ? 1 : -1;
  const raise = Math.acos(Math.max(-1, Math.min(1, -rel[1]))) / DEG;
  const lateral = rel[0] * s;
  const out = Math.hypot(lateral, rel[2]);
  const swing = out > 1e-6 ? Math.atan2(rel[2], lateral) / DEG : 0;
  return { raise, swing, out };
}

/**
 * Sets each clavicle from its arm by the girdle's ratios, keeping the upper arm's direction in
 * the world (the hand moves with the shoulder joint; a reach solved before is solved again by the
 * caller). Returns the clavicle angles set, per side.
 */
export function coupleGirdle(
  sk: Skeleton,
  pose: Pose,
  sides: ("L" | "R")[] = ["L", "R"],
  ratios: GirdleRatios = GIRDLE,
): Record<string, { lift: number; swing: number }> {
  const out: Record<string, { lift: number; swing: number }> = {};
  const rest = {
    ...pose,
    angles: pose.angles.map(() => ({ x: 0, y: 0, z: 0 })),
  };
  for (const S of sides) {
    const ci = sk.byName.get(`shoulder.${S}`);
    const ui = sk.byName.get(`upper_arm.${S}`);
    if (ci === undefined || ui === undefined) continue;
    const r0 = armDirection(sk, rest, S);
    const a = armDirection(sk, pose, S);
    const lift = clamp(
      ratios.lift.share * Math.max(0, a.raise - r0.raise),
      sk.bones[ci].limits.x,
    );
    // forward swing counts as much as the arm stands out from the body
    const fwd =
      Math.max(0, a.swing - Math.max(0, r0.swing)) * Math.min(1, a.out / 0.7);
    const sgn = S === "R" ? 1 : -1;
    const swing = clamp(sgn * ratios.swing.share * fwd, sk.bones[ci].limits.z);
    const qw = forward(sk, pose).world[ui].q;
    pose.angles[ci] = { x: lift, y: pose.angles[ci].y, z: swing };
    pose.angles[ui] = anglesForWorld(sk, forward(sk, pose), ui, qw);
    out[S] = { lift, swing: sgn * swing };
  }
  return out;
}

/** Default shares of a trunk bend or twist over spine, chest and upper chest (sum 1). */
export const SPINE_SHARES: [number, number, number] = [0.4, 0.35, 0.25];

/**
 * Shares a whole-trunk bend (x, forward), twist (y) and side bend (z), degrees, over spine, chest
 * and upper chest by `shares`; what a bone's limit holds back goes to the others. Returns what
 * could not be placed (degrees per axis; zero when the trunk took it all).
 */
export function spreadSpine(
  sk: Skeleton,
  pose: Pose,
  total: { x?: number; y?: number; z?: number },
  shares: [number, number, number] = SPINE_SHARES,
): { x: number; y: number; z: number } {
  const ids = ["spine", "chest", "upper_chest"].map((n) =>
    boneIndex(sk, n, "spine"),
  );
  const left = { x: 0, y: 0, z: 0 };
  for (const ax of ["x", "y", "z"] as const) {
    const T = total[ax];
    if (T === undefined) continue;
    const got = ids.map((_, k) => T * shares[k]);
    // pass what the limits hold back on to bones that still have room
    for (let round = 0; round < 3; round++) {
      let spill = 0;
      const free: number[] = [];
      ids.forEach((b, k) => {
        const c = clamp(got[k], sk.bones[b].limits[ax]);
        spill += got[k] - c;
        got[k] = c;
        const l = sk.bones[b].limits[ax];
        if (!l || (T > 0 ? c < l[1] - 1e-9 : c > l[0] + 1e-9)) free.push(k);
      });
      if (Math.abs(spill) < 1e-9 || !free.length) {
        left[ax] = spill;
        break;
      }
      for (const k of free) got[k] += spill / free.length;
    }
    ids.forEach((b, k) => (pose.angles[b][ax] = got[k]));
  }
  return left;
}

/** The trunk's present bend, twist and side bend, summed over the three spine bones. */
export function spineTotal(
  sk: Skeleton,
  pose: Pose,
): { x: number; y: number; z: number } {
  const t = { x: 0, y: 0, z: 0 };
  for (const n of ["spine", "chest", "upper_chest"]) {
    const a = pose.angles[boneIndex(sk, n, "spine")];
    t.x += a.x;
    t.y += a.y;
    t.z += a.z;
  }
  return t;
}

/**
 * Turns the whole body at the hips about world axes (degrees): `yaw` about the vertical (positive
 * turns the front toward +X, the body's left), `pitch` forward (positive leans the pelvis
 * forward), `roll` toward the body's right side. Sets the root bone's own angles.
 */
export function bodyTurn(
  sk: Skeleton,
  pose: Pose,
  turn: { yaw?: number; pitch?: number; roll?: number },
): void {
  const ri = sk.order[0];
  const r = sk.bones[ri];
  let R: Quat = [0, 0, 0, 1];
  R = qMul(qAxis([0, 0, 1], (turn.roll ?? 0) * DEG), R);
  R = qMul(qAxis([1, 0, 0], (turn.pitch ?? 0) * DEG), R);
  R = qMul(qAxis([0, 1, 0], (turn.yaw ?? 0) * DEG), R);
  // world = rest * local, wanted world = R * rest
  const local = qNorm(qMul(qConj(r.rest.q), qMul(R, r.rest.q)));
  pose.angles[ri] = anglesOfQ(local);
}

/** Per triangle, the bone carrying most of its corners' shares. */
export function triangleOwners(m: TriMesh, w: Weights): Int32Array {
  const T = m.triangles;
  const out = new Int32Array(T.length / 3);
  const s = new Map<number, number>();
  for (let t = 0; t < out.length; t++) {
    s.clear();
    for (let k = 0; k < 3; k++) {
      const v = T[3 * t + k];
      for (let j = 0; j < INFLUENCES; j++) {
        const b = w.joints[v * INFLUENCES + j];
        if (b >= 0) s.set(b, (s.get(b) ?? 0) + w.shares[v * INFLUENCES + j]);
      }
    }
    let best = -1,
      bw = -1;
    for (const [b, x] of s) if (x > bw) [best, bw] = [b, x];
    out[t] = best;
  }
  return out;
}

const ownersCache = new WeakMap<object, Int32Array>();

/** The bones below a bone, itself included. */
function chainOf(sk: Skeleton, b: number): Set<number> {
  const out = new Set<number>();
  const walk = (i: number) => {
    out.add(i);
    for (const c of sk.bones[i].children) walk(c);
  };
  walk(b);
  return out;
}

/**
 * Arm against torso on a posed body: the crossing triangle pairs between one side's arm (upper
 * arm and everything below it) and the trunk (hips, spine, chest, upper chest, both clavicles,
 * neck), between the two arms, and of an upper arm or forearm folded into its own arm (`self`).
 * Counted on the arms and the trunk only, so it is quick.
 */
export function armContacts(
  m: TriMesh,
  sk: Skeleton,
  w: Weights,
  positions: ArrayLike<number>,
  sides: ("L" | "R")[] = ["L", "R"],
): { torso: number; arms: number; self: number; pairs: [number, number][] } {
  let own = ownersCache.get(w);
  if (!own) {
    own = triangleOwners(m, w);
    ownersCache.set(w, own);
  }
  const trunk = new Set<number>(
    [
      "hips",
      "spine",
      "chest",
      "upper_chest",
      "neck",
      "shoulder.L",
      "shoulder.R",
    ]
      .map((n) => sk.byName.get(n))
      .filter((x): x is number => x !== undefined),
  );
  const arm = new Map<number, string>();
  const limb = new Set<number>();
  for (const S of ["L", "R"] as const) {
    const u = sk.byName.get(`upper_arm.${S}`);
    if (u === undefined) continue;
    for (const b of chainOf(sk, u)) arm.set(b, S);
    for (const n of ["upper_arm", "forearm", "forearm_twist"]) {
      const b = sk.byName.get(`${n}.${S}`);
      if (b !== undefined) limb.add(b);
    }
  }
  const keep: number[] = [];
  const back: number[] = [];
  for (let t = 0; t < own.length; t++)
    if (trunk.has(own[t]) || arm.has(own[t])) {
      keep.push(
        m.triangles[3 * t],
        m.triangles[3 * t + 1],
        m.triangles[3 * t + 2],
      );
      back.push(t);
    }
  const c = crossings(positions, keep);
  let torso = 0,
    arms = 0,
    self = 0;
  const pairs: [number, number][] = [];
  for (const [a, b] of c.pairs) {
    const ta = back[a],
      tb = back[b];
    const sa = arm.get(own[ta]),
      sb = arm.get(own[tb]);
    if (
      sa &&
      sb &&
      sa !== sb &&
      (sides.includes(sa as "L") || sides.includes(sb as "L"))
    ) {
      // hand on hand is a grip, not a fault: only a forearm or upper arm counts
      if (!limb.has(own[ta]) && !limb.has(own[tb])) continue;
      arms++;
      pairs.push([ta, tb]);
    } else if (
      sa &&
      sa === sb &&
      sides.includes(sa as "L") &&
      (limb.has(own[ta]) || limb.has(own[tb]))
    ) {
      // the arm folded into itself (upper arm or forearm skin crossing its own arm)
      self++;
      pairs.push([ta, tb]);
    } else if (
      (sa && !sb && sides.includes(sa as "L")) ||
      (sb && !sa && sides.includes(sb as "L"))
    ) {
      torso++;
      pairs.push([ta, tb]);
    }
  }
  return { torso, arms, self, pairs };
}
