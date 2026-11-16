// Thumb opposition as its own stated motion. The thumb's base bone (its metacarpal) swings across
// the palm along a stated path (flexion toward the little finger, palmar abduction out in front of
// the palm, a turn of the pad toward the fingers, all inside the skeleton's limits), then the two
// outer joints curl. `opposeThumb` walks that path by an amount; `thumbTo` searches the path and
// the curls so the thumb meets a goal: an object from the side opposite the fingers (a grip), the
// curled fingers (a fist) or the index fingertip pad (a pinch). The search uses the bones as
// capsules (radius measured from the skin); the caller then closes to contact on the skin.

import type { Quat, V3 } from "./math.ts";
import { dist, dot, qConj, qRot, rApply, sub } from "./math.ts";
import type { TriMesh } from "./geom.ts";
import { vcount } from "./geom.ts";
import type { Skeleton } from "./skeleton.ts";
import { boneIndex, segmentPoint } from "./skeleton.ts";
import type { Weights } from "./weights.ts";
import { INFLUENCES } from "./weights.ts";
import type { Pose, Posed } from "./pose.ts";
import { forward } from "./pose.ts";

/** What the thumb needs of a body (the same shape as grip.ts's HandBody). */
interface Body {
  mesh: TriMesh;
  sk: Skeleton;
  w: Weights;
}

const FINGERS4 = ["index", "middle", "ring", "little"] as const;

/** Per hand: bone ids and each segment's skin radius (median vertex distance to its bone at rest). */
export interface HandShape {
  hand: number;
  thumb: number[];
  fingers: number[][];
  radius: Map<number, number>;
  /** The palm's surface height along the hand bone's Z (toward the palm), metres. */
  palmZ: number;
  /** The palm's extent across (X) and along (Y) in the hand bone's frame, metres. */
  palmX: [number, number];
  palmY: [number, number];
}

const shapes = new WeakMap<Weights, Map<string, HandShape>>();

/** The hand's bones and segment radii (cached per weights and side). */
export function handShape(h: Body, side: "L" | "R"): HandShape {
  const cached = shapes.get(h.w)?.get(side);
  if (cached) return cached;
  const sk = h.sk;
  const bi = (n: string) => boneIndex(sk, n, "thumb");
  const hand = bi(`hand.${side}`);
  const thumb = [1, 2, 3].map((k) => bi(`thumb_${k}.${side}`));
  const fingers = FINGERS4.map((f) =>
    [1, 2, 3].map((k) => bi(`${f}_${k}.${side}`)),
  );
  const radius = new Map<number, number>();
  const nv = vcount(h.mesh);
  const P = h.mesh.positions;
  const owner = (v: number) => {
    let b = -1,
      s = 0;
    for (let k = 0; k < INFLUENCES; k++)
      if (h.w.shares[v * INFLUENCES + k] > s) {
        s = h.w.shares[v * INFLUENCES + k];
        b = h.w.joints[v * INFLUENCES + k];
      }
    return s >= 0.5 ? b : -1;
  };
  const by = new Map<number, number[]>();
  for (let v = 0; v < nv; v++) {
    const b = owner(v);
    if (b < 0) continue;
    if (!by.has(b)) by.set(b, []);
    by.get(b)!.push(v);
  }
  for (const b of [...thumb, ...fingers.flat()]) {
    const bone = sk.bones[b];
    const d = (by.get(b) ?? []).map(
      (v) =>
        segmentPoint(
          [P[3 * v], P[3 * v + 1], P[3 * v + 2]],
          bone.head,
          bone.tail,
        ).d,
    );
    d.sort((a, c) => a - c);
    radius.set(b, d.length ? d[d.length >> 1] : 0.008);
  }
  // the palm: vertices owned by the hand bone, in its rest frame
  const H = sk.bones[hand].rest;
  const inv = qConj(H.q);
  const zs: number[] = [];
  let x0 = Infinity,
    x1 = -Infinity,
    y0 = Infinity,
    y1 = -Infinity;
  for (const v of by.get(hand) ?? []) {
    const l = qRot(inv, sub([P[3 * v], P[3 * v + 1], P[3 * v + 2]], H.t));
    if (l[2] > 0) zs.push(l[2]);
    x0 = Math.min(x0, l[0]);
    x1 = Math.max(x1, l[0]);
    y0 = Math.min(y0, l[1]);
    y1 = Math.max(y1, l[1]);
  }
  zs.sort((a, c) => a - c);
  const out: HandShape = {
    hand,
    thumb,
    fingers,
    radius,
    palmZ: zs.length ? zs[Math.floor(zs.length * 0.75)] : 0.01,
    palmX: [x0, x1],
    palmY: [y0, y1],
  };
  if (!shapes.has(h.w)) shapes.set(h.w, new Map());
  shapes.get(h.w)!.set(side, out);
  return out;
}

/** The stated opposition path of the thumb's base bone at amount s (0 rest .. 1 fully opposed), degrees. */
export function oppositionAngles(
  sk: Skeleton,
  side: "L" | "R",
  s: number,
): { x: number; y: number; z: number } {
  const b = sk.bones[boneIndex(sk, `thumb_1.${side}`, "thumb")];
  const sg = side === "L" ? 1 : -1;
  const lx = b.limits.x ?? [-15, 45];
  // limits in the left side's terms (the right side's are mirrored: y and z negated)
  const ly = b.limits.y
    ? sg > 0
      ? b.limits.y
      : ([-b.limits.y[1], -b.limits.y[0]] as [number, number])
    : [-10, 10];
  const lz = b.limits.z
    ? sg > 0
      ? b.limits.z
      : ([-b.limits.z[1], -b.limits.z[0]] as [number, number])
    : [-30, 40];
  const c = Math.max(0, Math.min(1, s));
  // flexion across the palm toward its upper limit, palmar abduction (out in front of the palm) to
  // half its upper limit, the pad turned toward the fingers to its upper limit
  return {
    x: c * 0.95 * lx[1],
    y: sg * c * ly[1],
    z: sg * c * 0.5 * lz[1],
  };
}

const clamp = (v: number, l?: [number, number]) =>
  l ? Math.min(l[1], Math.max(l[0], v)) : v;

/** Sets the thumb on its opposition path at `amount` and curls the outer joints by `curl` (0..1 of their limits). */
export function opposeThumb(
  h: Body,
  base: Pose,
  side: "L" | "R",
  amount: number,
  curl = amount * 0.5,
): Pose {
  const pose: Pose = {
    name: base.name,
    root: [...base.root] as V3,
    angles: base.angles.map((a) => ({ ...a })),
  };
  const t = handShape(h, side).thumb;
  pose.angles[t[0]] = oppositionAngles(h.sk, side, amount);
  for (const k of [1, 2]) {
    const lim = h.sk.bones[t[k]].limits.x ?? [0, 80];
    pose.angles[t[k]] = { x: clamp(curl * lim[1], lim), y: 0, z: 0 };
  }
  return pose;
}

export interface ThumbGoal {
  /** Depth inside the held object, metres (positive inside), when the thumb closes on an object. */
  depth?: (p: V3) => number;
  /** Where the thumb tip should end: over the curled fingers' middle segments, or on the index tip's pad. */
  toward: "fingers" | "index_tip";
  /** For "index_tip": the index finger curls too (its three joints share one 0..1 amount). */
  moveIndex?: boolean;
  /** The furthest the base bone may go along the opposition path (0..1, default 1). */
  maxAmount?: number;
}

export interface ThumbResult {
  pose: Pose;
  /** Opposition amount, the extra abduction (degrees) and the two curls (degrees). */
  path: {
    amount: number;
    abduction: number;
    curl: [number, number];
    index?: number;
  };
  /** Capsule estimates, metres: the tip's gap to the goal, the deepest overlap with object or hand. */
  goalGap: number;
  overlap: number;
}

/** Capsule sample points of a bone (fractions along it) with the tip pulled in by the radius. */
function samples(
  sk: Skeleton,
  P: Posed,
  b: number,
  r: number,
  fr: number[],
): V3[] {
  const L = sk.bones[b].length;
  return fr.map((f) => rApply(P.world[b], [0, Math.min(f * L, L - r), 0]));
}

/** The pad point of a bone's end (the pad faces the bone's bend, its Z). */
export function padPoint(sk: Skeleton, P: Posed, b: number, r: number): V3 {
  const L = sk.bones[b].length;
  return rApply(P.world[b], [0, L - 1.2 * r, 0.6 * r]);
}

/**
 * Searches the thumb's opposition path, an abduction offset and the two outer curls (and the index
 * curl for a pinch) for the goal, on bone capsules. Overlap with the object, the fingers and the
 * palm costs most; then the distal segment's gap to the object; then the tip's distance to the goal.
 */
export function thumbTo(
  h: Body,
  base: Pose,
  side: "L" | "R",
  goal: ThumbGoal,
): ThumbResult {
  const sk = h.sk;
  const S = handShape(h, side);
  const t = S.thumb;
  const sg = side === "L" ? 1 : -1;
  const rT = t.map((b) => S.radius.get(b)!);
  const lim = (b: number) => sk.bones[b].limits.x ?? [0, 80];
  const z1 = sk.bones[t[0]].limits.z ?? [-30, 40];
  const idx = S.fingers[0];
  const pose: Pose = {
    name: base.name,
    root: [...base.root] as V3,
    angles: base.angles.map((a) => ({ ...a })),
  };
  const set = (a: number, dz: number, c2: number, c3: number, ic: number) => {
    const o = oppositionAngles(sk, side, a);
    pose.angles[t[0]] = { x: o.x, y: o.y, z: clamp(o.z + sg * dz, z1) };
    pose.angles[t[1]] = { x: clamp(c2, lim(t[1])), y: 0, z: 0 };
    pose.angles[t[2]] = { x: clamp(c3, lim(t[2])), y: 0, z: 0 };
    if (goal.moveIndex)
      idx.forEach((b, q) => (pose.angles[b].x = ic * [60, 70, 40][q]));
  };
  const eval1 = (): { cost: number; gap: number; over: number } => {
    const P = forward(sk, pose);
    const Hq: Quat = P.world[S.hand].q;
    const Ht = P.world[S.hand].t;
    const inv = qConj(Hq);
    let over = 0;
    let distal = Infinity;
    for (let k = 0; k < 3; k++) {
      for (const p of samples(sk, P, t[k], rT[k], [0.35, 0.7, 1])) {
        if (goal.depth) {
          const g = -goal.depth(p) - rT[k];
          over = Math.max(over, -g);
          if (k === 2) distal = Math.min(distal, g);
        }
        // the four fingers as capsules (a pinch's index tip is the goal, not an obstacle)
        S.fingers.forEach((chain, fi) =>
          chain.forEach((b, j) => {
            if (goal.toward === "index_tip" && fi === 0 && j === 2 && k === 2)
              return;
            const e = P.world[b];
            const q = segmentPoint(
              p,
              e.t,
              rApply(e, [0, sk.bones[b].length, 0]),
            );
            over = Math.max(over, rT[k] + S.radius.get(b)! - q.d);
          }),
        );
        // the palm: outer thumb segments may not sink below its surface over the palm
        if (k > 0) {
          const l = qRot(inv, sub(p, Ht));
          if (
            l[0] > S.palmX[0] &&
            l[0] < S.palmX[1] &&
            l[1] > S.palmY[0] &&
            l[1] < S.palmY[1]
          )
            over = Math.max(over, S.palmZ + rT[k] - l[2]);
        }
      }
    }
    let gap: number;
    if (goal.toward === "index_tip") {
      gap = dist(
        padPoint(sk, P, t[2], rT[2]),
        padPoint(sk, P, idx[2], S.radius.get(idx[2])!),
      );
    } else {
      // the tip over the middle of the index or middle finger's second segment, touching it
      const tip = samples(sk, P, t[2], rT[2], [1])[0];
      gap = Infinity;
      const hz = qRot(Hq, [0, 0, 1]);
      for (const chain of S.fingers.slice(0, 2)) {
        const b = chain[1];
        const e = P.world[b];
        const q = segmentPoint(tip, e.t, rApply(e, [0, sk.bones[b].length, 0]));
        // over the curled fingers means on their outer side (away from the palm)
        const under = goal.depth ? 0 : Math.max(0, -dot(sub(tip, q.q), hz));
        gap = Math.min(
          gap,
          Math.max(0, q.d - rT[2] - S.radius.get(b)!) + 2 * under,
        );
      }
    }
    const contact =
      goal.depth && Number.isFinite(distal) ? Math.abs(distal) : 0;
    return {
      cost: 40 * Math.max(0, over - 0.0005) + contact + 0.5 * gap,
      gap,
      over,
    };
  };
  const zHi = Math.abs(z1[sg > 0 ? 1 : 0]);
  let best = {
    a: 0,
    dz: 0,
    c2: 0,
    c3: 0,
    ic: 0,
    cost: Infinity,
    gap: 0,
    over: 0,
  };
  const L2 = lim(t[1])[1],
    L3 = lim(t[2])[1];
  const cap = Math.max(0, Math.min(1, goal.maxAmount ?? 1));
  for (let ia = 0; ia <= Math.round(cap * 10); ia++)
    for (const fz of [-0.5, -0.25, 0, 0.25, 0.5])
      for (let i2 = 0; i2 <= 5; i2++)
        for (let i3 = 0; i3 <= 5; i3++)
          for (let ii = 0; ii <= (goal.moveIndex ? 6 : 0); ii++) {
            const c = {
              a: ia / 10,
              dz: fz * zHi,
              c2: (L2 * i2) / 5,
              c3: (L3 * i3) / 5,
              ic: ii / 6,
            };
            set(c.a, c.dz, c.c2, c.c3, c.ic);
            const e = eval1();
            if (e.cost < best.cost) best = { ...c, ...e };
          }
  // refine by coordinate steps, halving
  let step = { a: 0.05, dz: zHi * 0.12, c2: L2 / 10, c3: L3 / 10, ic: 0.08 };
  for (let round = 0; round < 5; round++) {
    const keys: ("a" | "dz" | "c2" | "c3" | "ic")[] = ["a", "dz", "c2", "c3"];
    if (goal.moveIndex) keys.push("ic");
    for (const key of keys)
      for (const dir of [-1, 1]) {
        const c = { ...best, [key]: best[key] + dir * step[key] };
        c.a = Math.max(0, Math.min(cap, c.a));
        c.ic = Math.max(0, Math.min(1, c.ic));
        set(c.a, c.dz, c.c2, c.c3, c.ic);
        const e = eval1();
        if (e.cost < best.cost) best = { ...c, ...e };
      }
    step = {
      a: step.a / 2,
      dz: step.dz / 2,
      c2: step.c2 / 2,
      c3: step.c3 / 2,
      ic: step.ic / 2,
    };
  }
  set(best.a, best.dz, best.c2, best.c3, best.ic);
  return {
    pose,
    path: {
      amount: Math.round(best.a * 100) / 100,
      abduction: Math.round(best.dz),
      curl: [Math.round(pose.angles[t[1]].x), Math.round(pose.angles[t[2]].x)],
      ...(goal.moveIndex ? { index: Math.round(best.ic * 100) / 100 } : {}),
    },
    goalGap: best.gap,
    overlap: best.over,
  };
}
