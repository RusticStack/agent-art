// A humanoid starting skeleton placed from stated landmarks (not a fixed template: the landmarks
// decide every joint). Standard humanoid bone names, .L / .R pairs, a three-bone spine, clavicles,
// optional forearm twist bones, mitten or five-finger hands, joint limits per axis measured from
// anatomical neutral (the arm's rest abduction is read from the landmarks), and sockets for both
// hands, the head, the back, the hips and the chest. Every x angle is a flexion: forward for the
// spine, neck, shoulder, hip and elbow, backward for the knee, toward the palm for wrist and
// fingers, toes up for the foot.

import type { V3 } from "./math.ts";
import {
  DEG,
  add,
  cross,
  dist,
  len,
  lerp,
  mirrorX,
  norm,
  perp,
  scl,
  sub,
} from "./math.ts";
import type { BoneSpec, Limits, SkeletonSpec, SocketSpec } from "./skeleton.ts";
import { mirrorLimits } from "./skeleton.ts";

/** Landmark names. Sided ones end in .L (the body's left, +X) or .R; a missing side is mirrored. */
export const HUMANOID_LANDMARKS = {
  required: [
    "crown",
    "chin",
    "neck",
    "pelvis",
    "shoulder",
    "elbow",
    "wrist",
    "hand_tip",
    "hip",
    "knee",
    "ankle",
    "toe",
  ],
  sided: [
    "shoulder",
    "elbow",
    "wrist",
    "hand_tip",
    "thumb_base",
    "thumb_tip",
    "hip",
    "knee",
    "ankle",
    "toe",
    "index_base",
    "little_base",
  ],
  optional: ["thumb_base", "thumb_tip", "index_base", "little_base"],
};

export interface HumanoidOptions {
  /** "mitten" (default): one three-bone finger chain and a thumb; "five": five fingers; "none". */
  fingers?: "mitten" | "five" | "none";
  /** Forearm twist bones that take half the hand's twist (default true). */
  twist?: boolean;
  /** The left palm's facing, world (default: down, or toward the body when the arm hangs). */
  palm?: V3;
}

const SIDES = ["L", "R"] as const;

function need(lm: Record<string, V3>, name: string): V3 {
  const v = lm[name];
  if (!Array.isArray(v) || v.length !== 3 || !v.every(Number.isFinite))
    throw new Error(`humanoid: landmark "${name}" must be [x, y, z] metres`);
  return v;
}

/** Fills each sided landmark from its mirror when only one side is stated. */
function sided(lm: Record<string, V3>): Record<string, V3> {
  const out: Record<string, V3> = { ...lm };
  for (const n of HUMANOID_LANDMARKS.sided) {
    const l = lm[`${n}.L`],
      r = lm[`${n}.R`];
    if (l && !r) out[`${n}.R`] = mirrorX(l);
    if (r && !l) out[`${n}.L`] = mirrorX(r);
  }
  return out;
}

/** The skeleton statement from landmarks. Throws naming the missing landmarks with an example. */
export function humanoidSkeleton(
  landmarks: Record<string, V3>,
  opts: HumanoidOptions = {},
): SkeletonSpec {
  const lm = sided(landmarks ?? {});
  const missing = HUMANOID_LANDMARKS.required.filter((n) =>
    HUMANOID_LANDMARKS.sided.includes(n) ? !lm[`${n}.L`] : !lm[n],
  );
  if (missing.length)
    throw new Error(
      `humanoid: landmarks missing: ${missing.map((n) => (HUMANOID_LANDMARKS.sided.includes(n) ? `${n}.L` : n)).join(", ")}; e.g. { crown: [0, 1.75, 0], chin: [0, 1.55, 0.06], neck: [0, 1.45, 0], pelvis: [0, 0.95, 0], "shoulder.L": [0.19, 1.42, 0], "elbow.L": [0.45, 1.42, 0], "wrist.L": [0.7, 1.42, 0], "hand_tip.L": [0.88, 1.42, 0], "hip.L": [0.09, 0.9, 0], "knee.L": [0.1, 0.5, 0.01], "ankle.L": [0.1, 0.08, -0.01], "toe.L": [0.1, 0, 0.17] }`,
    );
  const fingers = opts.fingers ?? "mitten";
  const twist = opts.twist !== false;
  const pelvis = need(lm, "pelvis"),
    neck = need(lm, "neck");
  const chin = need(lm, "chin"),
    crown = need(lm, "crown");
  const up: V3 = [0, 1, 0];
  const bones: BoneSpec[] = [];
  const sockets: SocketSpec[] = [];
  const spineAt = (s: number) => lerp(pelvis, neck, s);
  const lim = (
    x?: [number, number],
    y?: [number, number],
    z?: [number, number],
  ): Limits => ({
    ...(x ? { x } : {}),
    ...(y ? { y } : {}),
    ...(z ? { z } : {}),
  });
  bones.push({
    name: "hips",
    head: pelvis,
    tail: spineAt(0.2),
    bend: [0, 0, 1],
  });
  bones.push({
    name: "spine",
    parent: "hips",
    head: spineAt(0.2),
    tail: spineAt(0.45),
    bend: [0, 0, 1],
    limits: lim([-30, 45], [-30, 30], [-25, 25]),
  });
  bones.push({
    name: "chest",
    parent: "spine",
    head: spineAt(0.45),
    tail: spineAt(0.72),
    bend: [0, 0, 1],
    limits: lim([-25, 35], [-30, 30], [-20, 20]),
  });
  bones.push({
    name: "upper_chest",
    parent: "chest",
    head: spineAt(0.72),
    tail: neck,
    bend: [0, 0, 1],
    limits: lim([-15, 25], [-20, 20], [-15, 15]),
  });
  const hs = Math.max(
    0,
    Math.min(1, (chin[1] - neck[1]) / (crown[1] - neck[1] || 1)),
  );
  const headBase = lerp(neck, crown, hs);
  bones.push({
    name: "neck",
    parent: "upper_chest",
    head: neck,
    tail: headBase,
    bend: [0, 0, 1],
    limits: lim([-40, 50], [-60, 60], [-35, 35]),
  });
  bones.push({
    name: "head",
    parent: "neck",
    head: headBase,
    tail: crown,
    bend: [0, 0, 1],
    limits: lim([-35, 40], [-50, 50], [-25, 25]),
  });
  sockets.push({
    name: "head",
    bone: "head",
    at: lerp(headBase, crown, 0.5),
    axis: [0, 0, 1],
  });
  sockets.push({
    name: "back",
    bone: "upper_chest",
    at: add(spineAt(0.75), [0, 0, -0.14]),
    axis: [0, 0, -1],
  });
  sockets.push({
    name: "chest",
    bone: "upper_chest",
    at: add(spineAt(0.75), [0, 0, 0.12]),
    axis: [0, 0, 1],
  });
  sockets.push({ name: "hips", bone: "hips", at: pelvis, axis: [0, 0, 1] });

  for (const S of SIDES) {
    const s = S === "L" ? 1 : -1;
    const g = (n: string) => need(lm, `${n}.${S}`);
    const shoulder = g("shoulder"),
      elbow = g("elbow"),
      wrist = g("wrist"),
      tip = g("hand_tip");
    const hip = g("hip"),
      knee = g("knee"),
      ankle = g("ankle"),
      toe = g("toe");
    const mir = (l: Limits) => (S === "L" ? l : mirrorLimits(l));
    // clavicle from beside the neck base to the shoulder joint
    const clav = add(
      lerp(neck, [shoulder[0], neck[1], shoulder[2]], 0.12),
      [0, -0.02, 0.02],
    );
    bones.push({
      name: `shoulder.${S}`,
      parent: "upper_chest",
      head: clav,
      tail: shoulder,
      bend: up,
      limits: mir(lim([-10, 30], [-10, 10], [-25, 25])),
    });
    // upper arm: abduction limits measured from the rest pose
    const armDir = norm(sub(elbow, shoulder));
    const abd = Math.acos(Math.max(-1, Math.min(1, -armDir[1]))) / DEG;
    bones.push({
      name: `upper_arm.${S}`,
      parent: `shoulder.${S}`,
      head: shoulder,
      tail: elbow,
      bend: [0, 0, 1],
      limits: mir(
        lim(
          [-60, 170],
          [-90, 90],
          [-Math.round(abd) - 10, 180 - Math.round(abd)],
        ),
      ),
    });
    const fore = norm(sub(wrist, elbow));
    const mid = lerp(elbow, wrist, 0.5);
    bones.push({
      name: `forearm.${S}`,
      parent: `upper_arm.${S}`,
      head: elbow,
      tail: twist ? mid : wrist,
      bend: [0, 0, 1],
      limits: mir(lim([0, 150], [-90, 90], [-5, 5])),
    });
    if (twist)
      bones.push({
        name: `forearm_twist.${S}`,
        parent: `forearm.${S}`,
        head: mid,
        tail: wrist,
        bend: [0, 0, 1],
        follow: { bone: `hand.${S}`, axis: "y", share: 0.5 },
        limits: mir(lim([0, 0], [-90, 90], [0, 0])),
      });
    // palm: down, or toward the body when the forearm hangs
    let palm: V3 = opts.palm
      ? S === "L"
        ? norm(opts.palm)
        : mirrorX(norm(opts.palm))
      : perp([0, -1, 0], fore);
    if (len(palm) < 0.3) palm = perp([-s, 0, 0], fore);
    palm = norm(perp(palm, fore));
    const handDir = norm(sub(tip, wrist));
    const handLen = dist(wrist, tip);
    const knuckles = lerp(wrist, tip, 0.45);
    const thumbSide = norm(scl(cross(palm, handDir), s));
    const handParent = twist ? `forearm_twist.${S}` : `forearm.${S}`;
    bones.push({
      name: `hand.${S}`,
      parent: handParent,
      head: wrist,
      tail: knuckles,
      bend: palm,
      limits: mir(lim([-70, 80], [-90, 90], [-30, 20])),
    });
    sockets.push({
      name: `grip.${S}`,
      bone: `hand.${S}`,
      at: add(lerp(wrist, knuckles, 0.7), scl(palm, 0.03)),
      axis: thumbSide,
    });
    const thumbBase =
      lm[`thumb_base.${S}`] ??
      add(
        lerp(wrist, knuckles, 0.45),
        add(scl(thumbSide, 0.32 * handLen), scl(palm, 0.08 * handLen)),
      );
    const thumbTip =
      lm[`thumb_tip.${S}`] ??
      add(
        thumbBase,
        add(scl(handDir, 0.32 * handLen), scl(thumbSide, 0.12 * handLen)),
      );
    const fingerLimits = mir(lim([-10, 100], [-5, 5], [-15, 15]));
    const chain = (
      name: string,
      from: V3,
      to: V3,
      bend: V3,
      parts: number[],
      limits: Limits,
    ) => {
      let prev = `hand.${S}`;
      let a = from;
      parts.forEach((t, i) => {
        const b = lerp(from, to, t);
        const n = `${name}_${i + 1}.${S}`;
        bones.push({ name: n, parent: prev, head: a, tail: b, bend, limits });
        prev = n;
        a = b;
      });
    };
    if (fingers !== "none") {
      const tb = norm(add(palm, scl(thumbSide, -0.6)));
      chain(
        "thumb",
        lerp(wrist, thumbBase, 0.35),
        thumbTip,
        tb,
        [0.4, 0.72, 1],
        mir(lim([-20, 80], [-10, 10], [-30, 40])),
      );
      if (fingers === "mitten")
        chain("fingers", knuckles, tip, palm, [0.45, 0.75, 1], fingerLimits);
      else {
        const ib =
          lm[`index_base.${S}`] ??
          add(knuckles, scl(thumbSide, 0.18 * handLen));
        const lb =
          lm[`little_base.${S}`] ??
          add(knuckles, scl(thumbSide, -0.18 * handLen));
        const names = ["index", "middle", "ring", "little"];
        const reach = [0.97, 1, 0.96, 0.8];
        names.forEach((n, i) => {
          const base = lerp(ib, lb, i / 3);
          const end = add(
            base,
            scl(handDir, (handLen - dist(wrist, knuckles)) * reach[i]),
          );
          chain(n, base, end, palm, [0.45, 0.75, 1], fingerLimits);
        });
      }
    }
    // leg
    const legDir = norm(sub(knee, hip));
    const legAbd = (Math.atan2(s * legDir[0], -legDir[1]) / DEG) | 0;
    bones.push({
      name: `upper_leg.${S}`,
      parent: "hips",
      head: hip,
      tail: knee,
      bend: [0, 0, 1],
      limits: mir(lim([-30, 125], [-45, 45], [-30 - legAbd, 45 - legAbd])),
    });
    bones.push({
      name: `lower_leg.${S}`,
      parent: `upper_leg.${S}`,
      head: knee,
      tail: ankle,
      bend: [0, 0, -1],
      limits: mir(lim([0, 150], [-10, 10], [-5, 5])),
    });
    const ball: V3 = [
      lerp(ankle, toe, 0.72)[0],
      toe[1] + 0.25 * (ankle[1] - toe[1]) * 0.3,
      lerp(ankle, toe, 0.72)[2],
    ];
    bones.push({
      name: `foot.${S}`,
      parent: `lower_leg.${S}`,
      head: ankle,
      tail: ball,
      bend: up,
      limits: mir(lim([-50, 30], [-20, 20], [-25, 25])),
    });
    bones.push({
      name: `toes.${S}`,
      parent: `foot.${S}`,
      head: ball,
      tail: toe,
      bend: up,
      limits: mir(lim([-30, 60], [0, 0], [0, 0])),
    });
  }
  return { bones, sockets };
}
