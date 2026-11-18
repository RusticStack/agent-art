// Finger joints of the first-person hands kept inside their anatomical range. Each finger has three
// joints (base, middle, end); the thumb three bones. Angles are the bone's local angles in degrees:
// x flexes toward the palm, y twists about the bone, z spreads sideways. A finger never bends
// backward at any joint, spreads only a few degrees past its base joint, and its end joint follows
// its middle joint (the shared tendon: at least a third of it, at most 0.9 of it plus 15 degrees). A finger that rests on nothing
// takes a relaxed curl instead of standing straight.

import type { FpPose, FpRig, Side } from "./fparms.ts";
import { handShape } from "./thumb.ts";

type R = [number, number];
export interface JointRange {
  x: R;
  y: R;
  z: R;
}

/** The ranges, per finger joint (base, middle, end) and per thumb bone, degrees. */
export const FINGER_RANGES: { finger: JointRange[]; thumb: JointRange[] } = {
  finger: [
    { x: [0, 90], y: [-5, 5], z: [-10, 10] },
    { x: [0, 100], y: [-3, 3], z: [-3, 3] },
    { x: [0, 75], y: [-3, 3], z: [-3, 3] },
  ],
  thumb: [
    { x: [-15, 45], y: [-45, 45], z: [-35, 35] },
    { x: [0, 55], y: [-8, 8], z: [-8, 8] },
    { x: [0, 80], y: [-5, 5], z: [-5, 5] },
  ],
};

/** The least curl of a finger that touches nothing (base, middle, end), degrees. */
export const RELAXED: [number, number, number] = [15, 28, 14];
/** The end joint flexes at least this share of the middle joint. */
export const END_FOLLOWS = 1 / 3;
/** And at most this share of the middle joint plus END_LEAD degrees (no hooked tip on a straight finger). */
export const END_UPTO = 0.9;
export const END_LEAD = 15;

export interface FingerIssue {
  side: Side;
  bone: string;
  axis: "x" | "y" | "z" | "coupling" | "straight";
  value: number;
  range?: R;
}

const fingersOf = (rig: FpRig, S: Side) => {
  const hs = handShape(rig.sides[S], S);
  return { thumb: hs.thumb, fingers: hs.fingers };
};

/** Every joint outside its range, every end joint off its middle joint, every straight free finger. */
export function fingerIssues(
  rig: FpRig,
  pose: FpPose,
  opts: { free?: Partial<Record<Side, number[]>>; tol?: number } = {},
): FingerIssue[] {
  const tol = opts.tol ?? 0.5;
  const out: FingerIssue[] = [];
  for (const S of ["L", "R"] as Side[]) {
    const { thumb, fingers } = fingersOf(rig, S);
    const check = (b: number, r: JointRange) => {
      const a = pose.angles[b];
      for (const ax of ["x", "y", "z"] as const)
        if (a[ax] < r[ax][0] - tol || a[ax] > r[ax][1] + tol)
          out.push({
            side: S,
            bone: rig.sk.bones[b].name,
            axis: ax,
            value: a[ax],
            range: r[ax],
          });
    };
    thumb.forEach((b, k) => check(b, FINGER_RANGES.thumb[k]));
    fingers.forEach((ch, f) => {
      ch.forEach((b, k) => check(b, FINGER_RANGES.finger[k]));
      const mid = pose.angles[ch[1]].x,
        end = pose.angles[ch[2]].x;
      if (
        end < mid * END_FOLLOWS - tol ||
        end > mid * END_UPTO + END_LEAD + tol
      )
        out.push({
          side: S,
          bone: rig.sk.bones[ch[2]].name,
          axis: "coupling",
          value: end,
        });
      if (opts.free?.[S]?.includes(f)) {
        const sum = ch.reduce((s, b) => s + pose.angles[b].x, 0);
        if (sum < RELAXED[0] + RELAXED[1] + RELAXED[2] - tol)
          out.push({
            side: S,
            bone: rig.sk.bones[ch[0]].name,
            axis: "straight",
            value: sum,
          });
      }
    });
  }
  return out;
}

/**
 * Puts every finger joint inside its range: clamps each axis, makes the end joint follow the middle
 * joint, and gives the fingers in `free` (per side, finger index 0 index .. 3 little) at least the
 * relaxed curl. Returns how many angles it changed.
 */
export function clampFingers(
  rig: FpRig,
  pose: FpPose,
  opts: { free?: Partial<Record<Side, number[]>> } = {},
): number {
  let n = 0;
  const set = (b: number, ax: "x" | "y" | "z", v: number) => {
    if (Math.abs(pose.angles[b][ax] - v) > 1e-9) {
      pose.angles[b] = { ...pose.angles[b], [ax]: v };
      n++;
    }
  };
  for (const S of ["L", "R"] as Side[]) {
    const { thumb, fingers } = fingersOf(rig, S);
    const clamp = (b: number, r: JointRange) => {
      for (const ax of ["x", "y", "z"] as const)
        set(b, ax, Math.max(r[ax][0], Math.min(r[ax][1], pose.angles[b][ax])));
    };
    thumb.forEach((b, k) => clamp(b, FINGER_RANGES.thumb[k]));
    fingers.forEach((ch, f) => {
      if (opts.free?.[S]?.includes(f))
        ch.forEach((b, k) =>
          set(b, "x", Math.max(pose.angles[b].x, RELAXED[k])),
        );
      ch.forEach((b, k) => clamp(b, FINGER_RANGES.finger[k]));
      const mid = pose.angles[ch[1]].x;
      set(
        ch[2],
        "x",
        Math.min(
          FINGER_RANGES.finger[2].x[1],
          Math.min(
            mid * END_UPTO + END_LEAD,
            Math.max(pose.angles[ch[2]].x, mid * END_FOLLOWS),
          ),
        ),
      );
    });
  }
  return n;
}

/** One line on the fingers of a pose: issues by kind, the worst, per side. */
export function fingerReport(
  rig: FpRig,
  pose: FpPose,
  opts: { free?: Partial<Record<Side, number[]>> } = {},
): { issues: FingerIssue[]; reply: string } {
  const issues = fingerIssues(rig, pose, opts);
  if (!issues.length)
    return { issues, reply: "every finger joint inside its range" };
  const by = new Map<string, number>();
  for (const i of issues) by.set(i.axis, (by.get(i.axis) ?? 0) + 1);
  const worst = issues
    .slice(0, 4)
    .map(
      (i) =>
        `${i.bone} ${i.axis} ${i.value.toFixed(0)}${i.range ? ` (${i.range[0]} to ${i.range[1]})` : ""}`,
    )
    .join(", ");
  return {
    issues,
    reply: `${issues.length} finger joints off: ${[...by].map(([k, v]) => `${v} ${k}`).join(", ")}; ${worst}`,
  };
}
