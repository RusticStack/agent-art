// Gait cycles as keyframed clips: a walk (or a crouch-walk) stated by its step length, period,
// pelvis height and the body's carriage. Each key is a whole-body pose solved on the ground
// (solveBody): a foot in stance stays where it was planted while the pelvis moves on (the clip
// carries root motion), a swinging foot travels to its next plant raised off the ground and rolls
// from the ball at lift-off to the heel at touch-down. The reply states how far each planted foot
// slides between keys (the clip interpolates the bones) and how the end meets the start.

import type { V3 } from "./math.ts";
import type { HandBody } from "./grip.ts";
import type { BoneAngles, Clip, Pose } from "./pose.ts";
import { forward, sampleClip } from "./pose.ts";
import { boneIndex } from "./skeleton.ts";
import type { BodySpec } from "./stance.ts";
import { restGround, solveBody } from "./stance.ts";

export interface GaitSpec {
  name: string;
  /** One step's length (heel to heel), metres. */
  step: number;
  /** A full cycle (two steps), seconds. */
  period: number;
  /** Pelvis height above the ground at mid-stance, metres, and its rise and fall. */
  height: number;
  bob?: number;
  /** The share of the cycle a foot is on the ground (default 0.6). */
  stance?: number;
  /** Swinging foot's clearance, metres (default 0.05). */
  clearance?: number;
  /** Feet apart (ankle x either side of the middle), metres (default the rest stance). */
  width?: number;
  /** The trunk's carriage: bend forward, and the twist that answers the stride, degrees. */
  trunk?: { x?: number; twist?: number };
  /** Arm swing forward and back at the shoulder, degrees, and the elbow's bend. */
  arms?: { swing?: number; elbow?: number; out?: number };
  /** Further bone angles held through the cycle. */
  bones?: Record<string, BoneAngles>;
  /** Keys per cycle (default 12). */
  keys?: number;
}

export interface GaitReport {
  clip: Clip;
  /** Per foot, the largest slide of the planted foot within one stance (mm). */
  slide: Record<"L" | "R", number>;
  /** The largest angle difference between the clip's end and start (degrees) and the root's advance (m). */
  loop: { degrees: number; advance: number };
  crossings: number[];
  reply: string;
}

const smooth = (s: number) => s * s * (3 - 2 * s);

/** Solves a gait cycle into a clip with root motion. */
export function gaitClip(h: HandBody, spec: GaitSpec): GaitReport {
  const sk = h.sk;
  const n = spec.keys ?? 12;
  const T = spec.period;
  const D = 2 * spec.step;
  const v = D / T;
  const sf = spec.stance ?? 0.6;
  const clear = spec.clearance ?? 0.05;
  const ground = restGround(h);
  const hips = sk.bones[sk.order[0]].head;
  const ankleX = (S: "L" | "R") =>
    spec.width !== undefined
      ? (S === "L" ? 1 : -1) * spec.width
      : sk.bones[boneIndex(sk, `foot.${S}`, "gait")].head[0];
  const ankleZ0 = sk.bones[boneIndex(sk, "foot.L", "gait")].head[2] - hips[2];
  // a foot's phase: 0 touch-down (heel), sf lift-off (ball), 1 the next touch-down
  const footAt = (S: "L" | "R", phi: number) => {
    const p = (((phi + (S === "R" ? 0.5 : 0)) % 1) + 1) % 1;
    // the plant: touch-down a half stance ahead of the pelvis
    const touchT = (phi - p) * T; // time of this stance's touch-down
    const zTouch = v * touchT + v * (sf / 2) * T + hips[2] + ankleZ0;
    if (p < sf) {
      const s = p / sf;
      return {
        at: [ankleX(S), zTouch] as [number, number],
        // rolls: on the heel just after touch-down, onto the ball before lift-off
        toe: s < 0.15 ? 12 * (1 - s / 0.15) : 0,
        heel: s > 0.7 ? 22 * ((s - 0.7) / 0.3) : 0,
        raise: 0,
      };
    }
    const s = (p - sf) / (1 - sf);
    const e = smooth(s);
    return {
      at: [ankleX(S), zTouch + D * e] as [number, number],
      toe: s > 0.75 ? 12 * ((s - 0.75) / 0.25) : 0,
      heel: s < 0.3 ? 22 * (1 - s / 0.3) : 0,
      raise: clear * Math.sin(Math.PI * s),
    };
  };
  const poses: Pose[] = [];
  const times: number[] = [];
  const crossings: number[] = [];
  for (let k = 0; k <= n; k++) {
    const phi = k / n;
    const t = phi * T;
    const z = hips[2] + v * t;
    // swing of the arms against the legs: the left arm forward as the right leg swings forward
    const pr = Math.cos(2 * Math.PI * phi);
    const sw = spec.arms?.swing ?? 18;
    const el = spec.arms?.elbow ?? 15;
    const out = spec.arms?.out ?? 0;
    const bones: Record<string, BoneAngles> = {
      "upper_arm.L": { x: sw * -pr, y: 0, z: -out },
      "upper_arm.R": { x: sw * pr, y: 0, z: out },
      "forearm.L": { x: el + 0.4 * sw * Math.max(0, -pr), y: 0, z: 0 },
      "forearm.R": { x: el + 0.4 * sw * Math.max(0, pr), y: 0, z: 0 },
      ...(spec.bones ?? {}),
    };
    const fL = footAt("L", phi),
      fR = footAt("R", phi);
    const body: BodySpec = {
      name: `${spec.name} ${k}`,
      bones,
      trunk: { x: spec.trunk?.x ?? 0, y: (spec.trunk?.twist ?? 4) * pr },
      pelvis: {
        height:
          ground +
          spec.height +
          (spec.bob ?? 0.02) * Math.cos(4 * Math.PI * (phi - sf / 2)),
        at: [hips[0], z],
        yaw: -(spec.trunk?.twist ?? 4) * pr * 0.6,
      },
      feet: {
        L: { at: fL.at, heel: fL.heel, toe: fL.toe, raise: fL.raise },
        R: { at: fR.at, heel: fR.heel, toe: fR.toe, raise: fR.raise },
      },
      balance: false,
    };
    const b = solveBody(h, body);
    poses.push(b.pose);
    times.push(t);
    crossings.push(b.crossings);
  }
  const clip: Clip = { name: spec.name, times, poses, ease: "linear", fps: 30 };
  // the planted feet: the ball's world place sampled at the clip's frames within each stance
  const slide = { L: 0, R: 0 };
  for (const S of ["L", "R"] as const) {
    const ti = boneIndex(sk, `toes.${S}`, "gait");
    const off = S === "R" ? 0.5 : 0;
    // the middle of stance (between the heel and the ball rolls): the foot is flat there
    const lo = 0.15 * sf,
      hi = 0.7 * sf;
    let first: V3 | null = null;
    for (let f = 0; f <= 30; f++) {
      const p = lo + ((hi - lo) * f) / 30;
      const phi = (((p - off) % 1) + 1) % 1;
      const P = forward(sk, sampleClip(sk, clip, phi * T));
      const at = P.world[ti].t;
      if (!first) first = [...at] as V3;
      slide[S] = Math.max(
        slide[S],
        Math.hypot(at[0] - first[0], at[2] - first[2]) * 1000,
      );
    }
  }
  // the loop: the last key against the first, the root moved on by one cycle
  let degrees = 0;
  const a0 = poses[0].angles,
    a1 = poses[n].angles;
  for (let i = 0; i < a0.length; i++)
    for (const ax of ["x", "y", "z"] as const)
      degrees = Math.max(degrees, Math.abs(a1[i][ax] - a0[i][ax]));
  const advance = poses[n].root[2] - poses[0].root[2];
  const reply = [
    `gait "${spec.name}": ${n} keys over ${T.toFixed(2)} s, step ${spec.step.toFixed(2)} m, ${(v * 3.6).toFixed(1)} km/h; pelvis ${spec.height.toFixed(2)} m`,
    `planted feet slide: L ${slide.L.toFixed(1)} mm, R ${slide.R.toFixed(1)} mm (mid-stance, between keys)`,
    `loop: end against start ${degrees.toFixed(1)} degrees at most, root advanced ${advance.toFixed(3)} m per cycle`,
    `crossings per key: ${crossings.join(", ")}`,
  ].join("\n");
  return { clip, slide, loop: { degrees, advance }, crossings, reply };
}
