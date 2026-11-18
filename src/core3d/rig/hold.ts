// A held object as a statement. The object is a closed mesh with stated grip frames (the pistol
// grip's axis and trigger side, a trigger point, the fore-end's axis, the stock's butt point, the
// sight line). A stance says how it is carried: shouldered (butt in the shoulder pocket, sight
// line through the eye), low ready (butt in the pocket, muzzle down), a pistol in two hands or in
// one (sight line through the eye at arm's length). The solver turns the neck, head, spine and the
// firing shoulder so the butt meets the pocket, places each arm (elbow at a stated height, the
// forearm's turn chosen so the wrist stays inside the comfortable part of its range, not at the
// stop), then closes the fingers and opposes the thumbs to contact, the trigger finger laid along
// the frame or on the stated trigger point. The reply reports reach errors, joint angles against
// their limits, crossings and contacts.

import type { Quat, V3 } from "./math.ts";
import {
  add,
  anglesOfQ,
  cross,
  dist,
  dot,
  len,
  norm,
  perp,
  qAxis,
  qConj,
  qMul,
  qNorm,
  qOfAngles,
  qRot,
  rApply,
  scl,
  sub,
} from "./math.ts";
import type { TriMesh } from "./geom.ts";
import { vcount } from "./geom.ts";
import type { Skeleton } from "./skeleton.ts";
import { boneIndex, segmentPoint } from "./skeleton.ts";
import { INFLUENCES } from "./weights.ts";
import type { Pose, PoseSpec } from "./pose.ts";
import { forward, solvePose } from "./pose.ts";
import { skinWithCorrectives } from "./corrective.ts";
import { crossings } from "./measure.ts";
import type { Contact, GripObject, HandBody } from "./grip.ts";
import {
  alignRotation,
  closeFingers,
  closeThumb,
  objectDepth,
} from "./grip.ts";
import { handShape, padPoint } from "./thumb.ts";
import { armContacts, bodyTurn, coupleGirdle, spreadSpine } from "./girdle.ts";

/** The grip frames of a held object, in the object's own space (metres). */
export interface HoldFrames {
  /** The pistol grip: its centre, its axis (up toward the frame) and its front (the trigger side). */
  grip: { at: V3; axis: V3; front: V3 };
  /** Where the trigger finger's pad goes ("on"). */
  trigger?: V3;
  /** The fore-end: its centre and its axis (toward the muzzle). */
  fore?: { at: V3; axis: V3 };
  /** The stock's butt point (it sits in the shoulder pocket). */
  butt?: V3;
  /** The sight line, rear to front. */
  sight?: { rear: V3; front: V3 };
}

export type HoldStance =
  "shouldered" | "low_ready" | "pistol_two" | "pistol_one";

export interface HoldSpec {
  name: string;
  object: TriMesh & { frames: HoldFrames; name?: string };
  stance: HoldStance;
  /** The firing hand (default "R"). */
  hand?: "L" | "R";
  /**
   * The firing-side eye at rest (world, metres): the iris front (the base's `right_eye` landmark);
   * the sight point is `SIGHT_BEHIND_IRIS` behind it. The head bone carries it.
   */
  eye: V3;
  /** Where the muzzle points (world, metres; default straight ahead of the eye). */
  aim?: V3;
  /** Elbow heights below the shoulder joint, metres (defaults by stance). */
  elbows?: { firing?: number; support?: number };
  /** The trigger finger: laid along the frame (default) or on the trigger point. */
  trigger?: "along" | "on";
  /** The shoulder pocket at rest (world, metres), e.g. from landmarks by `pocketFromLandmarks`. */
  pocket?: V3;
  /** How far the grip may turn in the firing hand to free the wrist, degrees (default 12). */
  gripTolerance?: number;
  /** The first-person camera's vertical field of view, degrees (default 60), and near plane, metres (default 0.05). */
  camera?: { fov?: number; near?: number };
  /**
   * The object's world placement given (rotation, translation): the stance then only says how the
   * hands hold it, the body is not turned to it and the head does not look (first-person views,
   * `fpView`).
   */
  place?: { q: Quat; t: V3 };
  /** The body's pose before the arms are placed (default rest). */
  start?: Pose;
  /** Cost per metre of an elbow off its stated height (default 200; first-person views hold it harder). */
  elbowWeight?: number;
}

/**
 * How far the sight point sits behind the iris front, metres, along the rest forward (+z): the
 * eyeball's front pole stands 2.1 mm ahead of the domed lid surface the holds were solved to.
 */
export const SIGHT_BEHIND_IRIS = 0.0021;

/** The first-person camera at the eye: where it looks (the aim), its up, field of view and near plane. */
export interface HoldCamera {
  at: V3;
  look: V3;
  up: V3;
  /** Vertical field of view, degrees. */
  fov: number;
  /** Near plane, metres. */
  near: number;
}

export interface HoldReport {
  /** The object's world placement (rotation, translation) and the placed mesh. */
  place: { q: Quat; t: V3 };
  mesh: TriMesh;
  /** The firing-side eye in the solved pose (world). */
  eyeAt: V3;
  /** Per hand: the palm's distance to its target (mm) and the turn left (degrees). */
  hands: {
    side: string;
    role: string;
    mm: number;
    degrees: number;
    /** The target's turns used within their tolerance (degrees). */
    turned?: { name: string; degrees: number }[];
    /** Crossings of this arm with the torso or the other arm before the fingers close. */
    contacts?: number;
  }[];
  /** Clavicle lift and forward swing per side, degrees. */
  girdle: Record<string, { lift: number; swing: number }>;
  camera: HoldCamera;
  /** Butt to shoulder pocket (mm), and the eye's distance from the sight line (mm). */
  butt?: number;
  eye?: number;
  /** Joints within the last 10 % of their range, as text. */
  nearStop: string[];
  /** Arm joint angles against limits, as text. */
  angles: string[];
  contacts: Contact[];
  /** Trigger pad to the trigger point (mm), when on the trigger. */
  trigger?: number;
  crossings: number;
}

const DEFAULT_ELBOWS: Record<HoldStance, { firing: number; support: number }> =
  {
    shouldered: { firing: 0.05, support: 0.2 },
    low_ready: { firing: 0.2, support: 0.25 },
    pistol_two: { firing: 0.03, support: 0.16 },
    pistol_one: { firing: 0.02, support: 0.45 },
  };

const clonePose = (p: Pose): Pose => ({
  name: p.name,
  root: [...p.root] as V3,
  angles: p.angles.map((a) => ({ ...a })),
});

const specOf = (
  sk: Skeleton,
  p: Pose,
  name: string,
  skip: Set<number>,
): PoseSpec => {
  const bones: Record<string, { x: number; y: number; z: number }> = {};
  p.angles.forEach((a, i) => {
    if (!skip.has(i) && (a.x || a.y || a.z)) bones[sk.bones[i].name] = { ...a };
  });
  return { name, bones, root: [...p.root] as V3 };
};

/** Linear blend of one rest vertex in a pose (no correctives: a reference point on the torso). */
function skinPoint(
  h: HandBody,
  posed: ReturnType<typeof forward>,
  v: number,
): V3 {
  const P = h.mesh.positions;
  const p: V3 = [P[3 * v], P[3 * v + 1], P[3 * v + 2]];
  let q: V3 = [0, 0, 0];
  for (let k = 0; k < INFLUENCES; k++) {
    const b = h.w.joints[v * INFLUENCES + k];
    if (b >= 0)
      q = add(q, scl(rApply(posed.skin[b], p), h.w.shares[v * INFLUENCES + k]));
  }
  return q;
}

/**
 * The shoulder pocket of a side: the front-most skin vertex on the torso and shoulder bones,
 * a little inside and below the shoulder joint (chosen at run time from the weights, not stored).
 */
export function shoulderPocket(h: HandBody, side: "L" | "R", at?: V3): number {
  const sk = h.sk;
  const J = sk.bones[boneIndex(sk, `upper_arm.${side}`, "hold")].head;
  const torso = new Set(
    ["upper_chest", "chest", `shoulder.${side}`].map((n) =>
      boneIndex(sk, n, "hold"),
    ),
  );
  const s = side === "L" ? 1 : -1;
  const want: V3 = at ?? [J[0] - s * 0.045, J[1] - 0.03, J[2]];
  let best = -1,
    bz = -Infinity;
  const P = h.mesh.positions;
  for (let v = 0; v < vcount(h.mesh); v++) {
    let on = 0;
    for (let k = 0; k < INFLUENCES; k++)
      if (torso.has(h.w.joints[v * INFLUENCES + k]))
        on += h.w.shares[v * INFLUENCES + k];
    if (on < 0.7) continue;
    if (Math.hypot(P[3 * v] - want[0], P[3 * v + 1] - want[1]) > 0.03) continue;
    if (P[3 * v + 2] > bz) {
      bz = P[3 * v + 2];
      best = v;
    }
  }
  if (best < 0)
    throw new Error(
      `hold: no skin in front of the ${side} shoulder (is the body weighted on chest and shoulder?)`,
    );
  return best;
}

/**
 * The shoulder pocket at rest from two landmarks: the hollow between the chest and the front of
 * the shoulder, 72 % of the way from the throat's notch to the shoulder and 35 mm below the
 * shoulder's height (only its side and height are used; the skin in front gives the depth).
 */
export function pocketFromLandmarks(shoulder: V3, neckFront: V3): V3 {
  return [
    neckFront[0] + (shoulder[0] - neckFront[0]) * 0.72,
    shoulder[1] - 0.035,
    shoulder[2],
  ];
}

const radiusCache = new WeakMap<object, Map<string, number>>();

/**
 * A bone's skin radius: a quantile (0..1) of the rest distances of its own vertices (share at
 * least a half) to the bone. A low quantile gives the torso's front-to-back half depth.
 */
export function boneRadius(h: HandBody, b: number, quantile: number): number {
  const key = `${b}:${quantile}`;
  const c = radiusCache.get(h.w)?.get(key);
  if (c !== undefined) return c;
  const bone = h.sk.bones[b];
  const P = h.mesh.positions;
  const d: number[] = [];
  for (let v = 0; v < vcount(h.mesh); v++) {
    let s = 0;
    for (let k = 0; k < INFLUENCES; k++)
      if (h.w.joints[v * INFLUENCES + k] === b)
        s += h.w.shares[v * INFLUENCES + k];
    if (s >= 0.5)
      d.push(
        segmentPoint(
          [P[3 * v], P[3 * v + 1], P[3 * v + 2]],
          bone.head,
          bone.tail,
        ).d,
      );
  }
  d.sort((x, y) => x - y);
  const r = d.length
    ? d[Math.min(d.length - 1, Math.floor(d.length * quantile))]
    : 0.03;
  if (!radiusCache.has(h.w)) radiusCache.set(h.w, new Map());
  radiusCache.get(h.w)!.set(key, r);
  return r;
}

/**
 * Where the object's outer surface is from a point along a direction, metres: searched from 10 cm
 * out inward (1 mm steps, then halving), so a start point that reads outside (a bore line between
 * joined parts) still finds the outer surface. 0 when nothing along the ray is inside; then a line
 * goes into `note` when one is given.
 */
export function surfaceAlong(
  depth: (p: V3) => number,
  from: V3,
  dir: V3,
  note?: string[],
): number {
  const at = (m: number) => depth(add(from, scl(dir, m)));
  let hi = 0.1;
  if (at(hi) > 0) return hi;
  let lo = -1;
  for (let m = hi - 0.001; m >= 0; m -= 0.001) {
    if (at(m) > 0) {
      lo = m;
      break;
    }
    hi = m;
  }
  if (lo < 0) {
    note?.push(
      "surface search: nothing inside along the ray from the start point; 0 used",
    );
    return 0;
  }
  for (let i = 0; i < 20; i++) {
    const m = (lo + hi) / 2;
    if (at(m) > 0) lo = m;
    else hi = m;
  }
  return (lo + hi) / 2;
}

/** A turn the target may take within a tolerance: about `axis` through `pivot`, up to `range` degrees. */
export interface TargetTurn {
  axis: V3;
  pivot: V3;
  range: number;
  /** What the turn is, for the reply ("grip roll"). */
  name: string;
  /** A slide along `axis` instead of a turn (range in millimetres). */
  slide?: boolean;
}

interface ArmTarget {
  side: "L" | "R";
  palm: V3;
  facing: V3;
  across: V3;
  /** Elbow height below the shoulder joint, metres. */
  drop: number;
  /** Cost per metre off that height (default 200). */
  dropWeight?: number;
  /** The clavicle follows the arm by the girdle's ratios. */
  couple?: boolean;
  /** Turns of the whole target (palm and facing) allowed to free the wrist. */
  turns?: TargetTurn[];
  /** A point the index pad must reach (the trigger), world: its miss is part of the cost. */
  trigger?: V3;
}

/** Comfort excess of an angle set against limits: degrees beyond the middle `share` of each range. */
function excess(
  a: { x: number; y: number; z: number },
  lim: Skeleton["bones"][number]["limits"],
  share = 0.8,
): number {
  let e = 0;
  for (const ax of ["x", "y", "z"] as const) {
    const l = lim[ax];
    if (!l || l[1] - l[0] < 1e-6) continue;
    const m = (l[0] + l[1]) / 2,
      half = (l[1] - l[0]) / 2;
    e += Math.max(0, Math.abs(a[ax] - m) - share * half);
  }
  return e;
}

/** The weights of the arm placement's cost (per degree, per metre). */
export const ARM_COST = {
  /** Wrist beyond the middle 60 % of its range, per degree (the wrist is kept off its stops). */
  wrist: 3,
  /** Forearm and upper arm beyond the middle 80 %, per degree. */
  arm: 1,
  /** The target turned within its tolerance, per degree. */
  turn: 0.15,
  /** A crossing of the arm's skin with the torso or the other arm (checked on the skinned body). */
  contact: 40,
  /** The index pad's miss of the trigger point, per millimetre. */
  trigger: 2,
};

/** One evaluated arm placement. */
interface ArmTry {
  phi: number;
  fy: number;
  turn: number[];
  cost: number;
  p: Pose;
  /** The index pad's estimated miss of the trigger, mm (0 without a trigger). */
  padMiss: number;
}

/**
 * Places one arm: the wrist by the two-bone reach for each elbow swivel, the forearm's own turn
 * (pronation) and the hand's angles that give the wanted hand turn; the swivel, the forearm turn
 * and the target's allowed turns that keep the wrist inside the middle of its range, with the
 * elbow at the stated height and the clavicle following the arm (girdle). The best placements are
 * then skinned and the arm's crossings with the torso and the other arm counted: the one with the
 * fewest is taken (the elbow moves out), and what remains is reported.
 */
function placeArm(
  h: HandBody,
  pose: Pose,
  t: ArmTarget,
): {
  pose: Pose;
  mm: number;
  degrees: number;
  turned: { name: string; degrees: number }[];
  contacts: number;
  padMiss: number;
} {
  const sk = h.sk;
  const S = t.side;
  const hi = boneIndex(sk, `hand.${S}`, "hold");
  const fi = boneIndex(sk, `forearm.${S}`, "hold");
  const ui = boneIndex(sk, `upper_arm.${S}`, "hold");
  const ci = sk.byName.get(`shoulder.${S}`);
  const sock = sk.sockets.find((s) => s.name === `grip.${S}`);
  const palmN: V3 = [0, 0, 1];
  const acrossL: V3 = sock?.axis ? norm(perp(sock.axis, palmN)) : [1, 0, 0];
  const at: V3 = sock
    ? sub(sock.local, scl(palmN, 0.025))
    : [0, sk.bones[hi].length * 0.6, 0];
  const turns = t.turns ?? [];
  const pads = t.trigger ? indexPads(h, S) : null;
  const wantOf = (tu: number[]) => {
    let q: Quat = [0, 0, 0, 1];
    let palm = t.palm;
    turns.forEach((r, k) => {
      if (!tu[k]) return;
      if (r.slide) {
        palm = add(palm, scl(norm(r.axis), tu[k] / 1000));
        return;
      }
      const R = qAxis(norm(r.axis), (tu[k] * Math.PI) / 180);
      palm = add(r.pivot, qRot(R, sub(palm, r.pivot)));
      q = qMul(R, q);
    });
    const facing = qRot(q, norm(t.facing)),
      across = qRot(q, norm(t.across));
    return { want: alignRotation(palmN, acrossL, facing, across), palm };
  };
  const arm = new Set<number>([ui, fi, hi]);
  const tw = sk.byName.get(`forearm_twist.${S}`);
  if (tw !== undefined) arm.add(tw);
  if (t.couple && ci !== undefined) arm.add(ci);
  const base = specOf(sk, pose, pose.name, arm);
  // a clavicle the stance has set stays where it is (stated, so the skeleton's girdle leaves it)
  if (!t.couple && ci !== undefined)
    base.bones = { ...base.bones, [`shoulder.${S}`]: { ...pose.angles[ci] } };
  const restCl = ci !== undefined ? { ...pose.angles[ci] } : null;
  const P0 = forward(sk, pose);
  const shoulder0 = P0.world[ui].t;
  const armBones = [ui, fi, ...(tw !== undefined ? [tw] : [])];
  const O: "L" | "R" = S === "L" ? "R" : "L";
  const radii = new Map<number, number>();
  for (const b of armBones) radii.set(b, boneRadius(h, b, 0.5));
  const others = [
    ...["spine", "chest", "upper_chest"].map((n) => {
      const b = boneIndex(sk, n, "hold");
      return { bone: b, r: boneRadius(h, b, 0.3) };
    }),
    ...[`upper_arm.${O}`, `forearm.${O}`, `forearm_twist.${O}`]
      .filter((n) => sk.byName.has(n))
      .map((n) => {
        const b = boneIndex(sk, n, "hold");
        return { bone: b, r: boneRadius(h, b, 0.5) };
      }),
  ];
  const wrap = (v: number) => ((((v + 180) % 360) + 360) % 360) - 180;
  const evalAt = (phi: number, fy: number, tu: number[]): ArmTry => {
    const { want, palm } = wantOf(tu);
    const handAngles = (p: Pose) => {
      for (let it = 0; it < 8; it++) {
        const C = forward(sk, p).world[hi].q;
        p.angles[hi] = anglesOfQ(
          qNorm(qMul(qOfAngles(p.angles[hi]), qMul(qConj(C), want))),
        );
      }
    };
    const wrist = sub(palm, qRot(want, at));
    const axis = norm(sub(wrist, shoulder0));
    const u1 = norm(perp([0, -1, 0], axis));
    const u2 = cross(axis, u1);
    const pole = add(scl(u1, Math.cos(phi)), scl(u2, Math.sin(phi)));
    let spec: PoseSpec = {
      ...base,
      reach: [{ bone: `hand.${S}`, target: wrist, pole }],
    };
    let r = solvePose(sk, spec);
    if (t.couple && ci !== undefined) {
      // the clavicle follows the arm, then the arm reaches again from the moved shoulder
      for (let k = 0; k < 2; k++) {
        coupleGirdle(sk, r.pose, [S]);
        const c = r.pose.angles[ci];
        spec = {
          ...spec,
          bones: {
            ...(spec.bones ?? {}),
            [`shoulder.${S}`]: { x: c.x, y: restCl?.y ?? 0, z: c.z },
          },
        };
        r = solvePose(sk, spec);
      }
    }
    const p = r.pose;
    const fl = sk.bones[fi].limits.y ?? [-90, 90];
    p.angles[fi].y = Math.max(fl[0], Math.min(fl[1], fy));
    handAngles(p);
    // the same turn as its second angle set, when that one sits better inside the limits
    const a = p.angles[hi];
    const alt = { x: wrap(180 - a.x), y: wrap(a.y + 180), z: wrap(a.z + 180) };
    if (excess(alt, sk.bones[hi].limits) < excess(a, sk.bones[hi].limits))
      p.angles[hi] = alt;
    // the cost is read inside the limits (where the arm ends), with what the limits cost the palm
    const wantA = { ...p.angles[hi] };
    for (const i of arm)
      for (const ax of ["x", "y", "z"] as const) {
        const l = sk.bones[i].limits[ax];
        if (l)
          p.angles[i][ax] = Math.max(l[0], Math.min(l[1], p.angles[i][ax]));
      }
    const posed = forward(sk, p);
    const offMm = dist(rApply(posed.world[hi], at), palm) * 1000;
    const qe = qMul(want, qConj(posed.world[hi].q));
    const offDeg =
      (2 * Math.acos(Math.min(1, Math.abs(qe[3])))) / (Math.PI / 180);
    // the index pad's reach to the trigger from where the hand ends (a grid of index poses)
    let padMiss = 0;
    if (t.trigger) {
      const W = posed.world[hi];
      const local = qRot(qConj(W.q), sub(t.trigger, W.t));
      padMiss = Infinity;
      for (const q of pads!) padMiss = Math.min(padMiss, dist(q.pad, local));
      padMiss *= 1000;
    }
    const shoulder = posed.world[ui].t;
    const elbowY = posed.world[fi].t[1];
    // the arm stays clear of the torso and of the other arm (bone capsules)
    let pen = 0;
    const seg = (b: number) => ({
      a: posed.world[b].t,
      b: rApply(posed.world[b], [0, sk.bones[b].length, 0]),
    });
    for (const b of armBones) {
      const s = seg(b);
      for (const f of [0.35, 0.7, 1]) {
        const q = add(s.a, scl(sub(s.b, s.a), f));
        for (const o of others) {
          const so = seg(o.bone);
          pen = Math.max(
            pen,
            o.r + radii.get(b)! - segmentPoint(q, so.a, so.b).d,
          );
        }
      }
    }
    const cost =
      Math.max(0, pen) * 2000 +
      excess(wantA, sk.bones[hi].limits, 0.6) * ARM_COST.wrist +
      offMm * 2 +
      offDeg * 2 +
      padMiss * ARM_COST.trigger +
      excess(p.angles[fi], sk.bones[fi].limits) * ARM_COST.arm +
      excess(p.angles[ui], sk.bones[ui].limits) * ARM_COST.arm +
      Math.abs(elbowY - (shoulder[1] - t.drop)) * (t.dropWeight ?? 200) +
      r.miss[0].metres * 1000 +
      tu.reduce((s, x) => s + Math.abs(x), 0) * ARM_COST.turn;
    return { phi, fy, turn: tu, cost, p, padMiss };
  };
  const zero = turns.map(() => 0);
  const grid: ArmTry[] = [];
  for (let k = -12; k < 12; k++)
    for (let fy = -80; fy <= 80; fy += 20)
      grid.push(evalAt((k * Math.PI) / 12, fy, zero));
  grid.sort((x, y) => x.cost - y.cost);
  // the best few, with elbows at least 30 degrees of swivel apart
  const starts: ArmTry[] = [];
  for (const g of grid) {
    if (starts.length >= 4) break;
    if (
      starts.every(
        (s) => Math.abs(wrap(((s.phi - g.phi) * 180) / Math.PI)) >= 30,
      )
    )
      starts.push(g);
  }
  const refine = (s0: ArmTry): ArmTry => {
    let best = s0;
    let dp = Math.PI / 24,
      df = 10,
      dt = turns.map((r) => r.range / 2);
    for (let round = 0; round < 4; round++) {
      const moves: [number, number, number[]][] = [
        [dp, 0, zero],
        [-dp, 0, zero],
        [0, df, zero],
        [0, -df, zero],
      ];
      turns.forEach((_, k) => {
        for (const s of [-1, 1]) {
          const d = turns.map(() => 0);
          d[k] = s * dt[k];
          moves.push([0, 0, d]);
        }
      });
      for (const [a, b, d] of moves) {
        const tu = best.turn.map((x, k) =>
          Math.max(-turns[k].range, Math.min(turns[k].range, x + d[k])),
        );
        const e = evalAt(best.phi + a, best.fy + b, tu);
        if (e.cost < best.cost) best = e;
      }
      dp /= 2;
      df /= 2;
      dt = dt.map((x) => x / 2);
    }
    return best;
  };
  const refined = starts.map(refine).sort((x, y) => x.cost - y.cost);
  // the skin decides among the placements: fewest crossings of this arm with the torso and the
  // other arm (the elbow moves out), then the cost
  let chosen = refined[0];
  let contacts = 0;
  const contactOf = (p: Pose) =>
    armContacts(
      h.mesh,
      sk,
      h.w,
      skinWithCorrectives(h.mesh, sk, h.w, p, h.correctives ?? []).positions,
      [S],
    );
  {
    let bestScore = Infinity;
    for (const c of refined) {
      if (c.cost > refined[0].cost + 60) continue;
      const k = contactOf(c.p);
      const n = k.torso + k.arms + k.self;
      const score = c.cost + n * ARM_COST.contact;
      if (score < bestScore) {
        bestScore = score;
        chosen = c;
        contacts = n;
      }
      if (n === 0 && c === refined[0]) break;
    }
  }
  // inside the limits at the end; what that costs is reported as the turn left
  const p = chosen.p;
  for (const i of arm)
    for (const ax of ["x", "y", "z"] as const) {
      const l = sk.bones[i].limits[ax];
      if (l) p.angles[i][ax] = Math.max(l[0], Math.min(l[1], p.angles[i][ax]));
    }
  const posed = forward(sk, p);
  const { want, palm } = wantOf(chosen.turn);
  const err = qMul(want, qConj(posed.world[hi].q));
  return {
    pose: p,
    mm: dist(rApply(posed.world[hi], at), palm) * 1000,
    degrees: (2 * Math.acos(Math.min(1, Math.abs(err[3]))) * 180) / Math.PI,
    turned: turns
      .map((r, k) => ({ name: r.name, degrees: chosen.turn[k] }))
      .filter((x) => Math.abs(x.degrees) > 0.05),
    contacts,
    padMiss: chosen.padMiss,
  };
}

const padCache = new WeakMap<object, Map<string, { pad: V3 }[]>>();

/**
 * Where the index pad can be, in the hand bone's own frame: a grid over the index finger's three
 * joints and its spread (computed once per skeleton and side).
 */
export function indexPads(h: HandBody, side: "L" | "R"): { pad: V3 }[] {
  const c = padCache.get(h.sk)?.get(side);
  if (c) return c;
  const sk = h.sk;
  const S = handShape(h, side);
  const idx = S.fingers[0];
  const r = S.radius.get(idx[2])!;
  const hi = boneIndex(sk, `hand.${side}`, "hold");
  const p = solvePose(sk, { name: "pads" }).pose;
  const zl = sk.bones[idx[0]].limits.z ?? [-20, 20];
  const out: { pad: V3 }[] = [];
  for (let a0 = 0; a0 <= 80; a0 += 10)
    for (let a1 = 0; a1 <= 90; a1 += 15)
      for (let a2 = 0; a2 <= 60; a2 += 15)
        for (const z of [zl[0], 0, zl[1]]) {
          p.angles[idx[0]] = { x: a0, y: 0, z };
          p.angles[idx[1]] = { x: a1, y: 0, z: 0 };
          p.angles[idx[2]] = { x: a2, y: 0, z: 0 };
          const P = forward(sk, p);
          const W = P.world[hi];
          out.push({
            pad: qRot(qConj(W.q), sub(padPoint(sk, P, idx[2], r), W.t)),
          });
        }
  if (!padCache.has(sk)) padCache.set(sk, new Map());
  padCache.get(sk)!.set(side, out);
  return out;
}

/** Places a trigger finger's pad on a point: a search over its three joints and its spread. */
export function triggerOn(
  h: HandBody,
  pose: Pose,
  side: "L" | "R",
  point: V3,
  depth: (p: V3) => number,
): { pose: Pose; mm: number } {
  const sk = h.sk;
  const S = handShape(h, side);
  const idx = S.fingers[0];
  const r = idx.map((b) => S.radius.get(b)!);
  const mid = S.fingers[1];
  const rm = mid.map((b) => S.radius.get(b)!);
  const p = clonePose(pose);
  const lim = (b: number, ax: "x" | "z") => sk.bones[b].limits[ax] ?? [-20, 90];
  let best = { a: [0, 0, 0, 0], cost: Infinity, mm: Infinity };
  const set = (a: number[]) => {
    idx.forEach((b, k) => (p.angles[b].x = a[k]));
    p.angles[idx[0]].z = a[3];
  };
  const evalA = (a: number[]) => {
    set(a);
    const P = forward(sk, p);
    const pad = padPoint(sk, P, idx[2], r[2]);
    let over = 0;
    idx.forEach((b, k) => {
      for (const f of [0.4, 0.8]) {
        const q = rApply(P.world[b], [0, f * sk.bones[b].length, 0]);
        over = Math.max(over, depth(q) + r[k]);
      }
    });
    // and the index stays out of the curled middle finger beside it
    let side = 0;
    mid.forEach((b, k) => {
      const q = rApply(P.world[idx[k]], [0, 0.5 * sk.bones[idx[k]].length, 0]);
      const m = rApply(P.world[b], [0, 0.5 * sk.bones[b].length, 0]);
      side = Math.max(side, r[k] + rm[k] - dist(q, m));
    });
    const d = dist(pad, point);
    return {
      cost: d + 0.3 * Math.max(0, over - 0.004) + 0.5 * Math.max(0, side),
      mm: d * 1000,
    };
  };
  const zl = lim(idx[0], "z");
  for (let a0 = 0; a0 <= 80; a0 += 10)
    for (let a1 = 0; a1 <= 90; a1 += 10)
      for (let a2 = 0; a2 <= 60; a2 += 10)
        for (const z of [zl[0], zl[0] / 2, 0, zl[1] / 2, zl[1]]) {
          const a = [a0, a1, a2, z];
          const e = evalA(a);
          if (e.cost < best.cost) best = { a, ...e };
        }
  let step = [5, 5, 5, 4];
  for (let round = 0; round < 5; round++) {
    for (let k = 0; k < 4; k++)
      for (const s of [-1, 1]) {
        const a = [...best.a];
        a[k] += s * step[k];
        const e = evalA(a);
        if (e.cost < best.cost) best = { a, ...e };
      }
    step = step.map((x) => x / 2);
  }
  set(best.a);
  idx.forEach((b) => {
    const l = lim(b, "x");
    p.angles[b].x = Math.max(l[0], Math.min(l[1], p.angles[b].x));
  });
  return { pose: p, mm: best.mm };
}

/** Solves a hold statement on a body. */
export function solveHold(
  h: HandBody,
  spec: HoldSpec,
): { pose: Pose; report: HoldReport; reply: string } {
  const sk = h.sk;
  const fr = spec.object.frames;
  if (!fr?.grip)
    throw new Error(
      "hold: the object needs frames.grip { at, axis, front }, e.g. { at: [0, -0.08, 0.1], axis: [0, 1, -0.3], front: [0, 0, 1] }",
    );
  const F = spec.hand ?? "R";
  const Sd: "L" | "R" = F === "R" ? "L" : "R";
  const st = spec.stance;
  const two = st !== "pistol_one";
  const rifle = st === "shouldered" || st === "low_ready";
  if (rifle && (!fr.butt || !fr.fore))
    throw new Error(
      `hold "${spec.name}": a ${st} hold needs frames.butt and frames.fore`,
    );
  if ((st === "shouldered" || !rifle) && !fr.sight)
    throw new Error(
      `hold "${spec.name}": a ${st} hold needs frames.sight { rear, front }`,
    );
  const elb = { ...DEFAULT_ELBOWS[st], ...(spec.elbows ?? {}) };
  const head = boneIndex(sk, "head", "hold");
  // the sight point: behind the iris front, where the eye's front sat before the eyeballs (P7.10)
  const sightEye: V3 = [
    spec.eye[0],
    spec.eye[1],
    spec.eye[2] - SIGHT_BEHIND_IRIS,
  ];
  const eyeLocal = rApply(
    { q: qConj(sk.bones[head].rest.q), t: [0, 0, 0] },
    sub(sightEye, sk.bones[head].rest.t),
  );
  const eyeAt = (P: ReturnType<typeof forward>) =>
    rApply(P.world[head], eyeLocal);
  // object frame: bore along the sight line (or the fore-end), up square to it
  const boreO = norm(
    fr.sight ? sub(fr.sight.front, fr.sight.rear) : fr.fore!.axis,
  );
  const upO = norm(perp([0, 1, 0], boreO));
  const pocketV = rifle ? shoulderPocket(h, F, spec.pocket) : -1;
  const gripTol = spec.gripTolerance ?? 12;
  const sF = F === "R" ? -1 : 1; // the firing side's world X sign
  let pose = spec.start
    ? clonePose(spec.start)
    : solvePose(sk, { name: spec.name }).pose;
  const given = spec.place;
  const placeFor = (p: Pose) => {
    const P = forward(sk, p);
    const E = eyeAt(P);
    if (given) {
      const d = qRot(given.q, boreO);
      const butt =
        rifle && fr.butt
          ? dist(add(qRot(given.q, fr.butt), given.t), skinPoint(h, P, pocketV))
          : undefined;
      return { q: given.q, t: given.t, E, butt, d };
    }
    const aim = spec.aim ?? add(E, [0, 0, 10]);
    let d = norm(sub(aim, E));
    // low ready: the muzzle 30 degrees down and 15 degrees in toward the support side
    if (st === "low_ready") {
      const h0 = norm(perp(d, [0, 1, 0]));
      const inward = qRot(qAxis([0, 1, 0], (15 * Math.PI * -sF) / 180), h0);
      d = norm(add(inward, [0, -Math.tan((30 * Math.PI) / 180), 0]));
    }
    const upW = norm(perp([0, 1, 0], d));
    const q = alignRotation(boreO, upO, d, upW);
    let t: V3;
    let butt: number | undefined;
    if (rifle) {
      const pocket = skinPoint(h, P, pocketV);
      if (st === "shouldered") {
        const rel = qRot(q, sub(fr.butt!, fr.sight!.rear));
        const e = dot(sub(sub(pocket, E), rel), d);
        t = sub(add(E, scl(d, e)), qRot(q, fr.sight!.rear));
      } else t = sub(pocket, qRot(q, fr.butt!));
      butt = dist(add(qRot(q, fr.butt!), t), pocket);
    } else {
      // a pistol at arm's length on the sight line
      const ua = sk.bones[boneIndex(sk, `upper_arm.${F}`, "hold")].length;
      const fa = sk.bones[boneIndex(sk, `forearm.${F}`, "hold")].length;
      const twb = sk.byName.get(`forearm_twist.${F}`);
      const tl = twb !== undefined ? sk.bones[twb].length : 0;
      const reach = (ua + fa + tl) * (two ? 0.7 : 0.78);
      t = sub(add(E, scl(d, reach)), qRot(q, fr.sight!.rear));
    }
    return { q, t, E, butt, d };
  };
  // a long gun: the whole body turns at the hips (the stance bladed, support shoulder forward), the
  // trunk leans and twists (shared over the spine bones), the neck and head bring the eye to the
  // sight line, and the firing clavicle rolls forward and lifts the pocket to the butt; the
  // fore-end stays within the support arm's comfortable reach (0.9 of its length). Each variable
  // costs per degree away from its preferred value.
  const girdle: Record<string, { lift: number; swing: number }> = {};
  if (rifle && !given) {
    const sgnF = F === "R" ? 1 : -1; // the clavicle's forward sign
    const vars: {
      name: string;
      lo: number;
      hi: number;
      prefer: number;
      cost: number;
    }[] = [
      { name: "yaw", lo: -60, hi: 60, prefer: 0, cost: 0.01 },
      { name: "twist", lo: -35, hi: 35, prefer: 0, cost: 0.1 },
      { name: "lean", lo: -5, hi: 25, prefer: 5, cost: 0.04 },
      { name: "neck x", lo: -10, hi: 28, prefer: 0, cost: 0.06 },
      { name: "head x", lo: -15, hi: 22, prefer: 0, cost: 0.06 },
      { name: "head z", lo: -20, hi: 20, prefer: 0, cost: 0.03 },
      { name: "head y", lo: -30, hi: 30, prefer: 0, cost: 0.03 },
      { name: "firing lift", lo: -10, hi: 30, prefer: 0, cost: 0.03 },
      { name: "firing roll", lo: 0, hi: 25, prefer: 12, cost: 0.03 },
      { name: "support lift", lo: -10, hi: 30, prefer: 0, cost: 0.03 },
    ];
    const ids = {
      neck: boneIndex(sk, "neck", "hold"),
      head: boneIndex(sk, "head", "hold"),
      cF: boneIndex(sk, `shoulder.${F}`, "hold"),
      cS: boneIndex(sk, `shoulder.${Sd}`, "hold"),
    };
    const poseOf = (v: number[]): Pose => {
      const p = solvePose(sk, { name: spec.name }).pose;
      bodyTurn(sk, p, { yaw: v[0] });
      spreadSpine(sk, p, { x: v[2], y: v[1] });
      p.angles[ids.neck].x = v[3];
      p.angles[ids.head] = { x: v[4], y: v[6], z: v[5] };
      p.angles[ids.cF] = { x: v[7], y: 0, z: sgnF * v[8] };
      p.angles[ids.cS] = { x: v[9], y: 0, z: 0 };
      return p;
    };
    const su = boneIndex(sk, `upper_arm.${Sd}`, "hold");
    const armLen =
      sk.bones[su].length +
      sk.bones[boneIndex(sk, `forearm.${Sd}`, "hold")].length +
      (sk.byName.get(`forearm_twist.${Sd}`) !== undefined
        ? sk.bones[sk.byName.get(`forearm_twist.${Sd}`)!].length
        : 0) +
      0.6 * sk.bones[boneIndex(sk, `hand.${Sd}`, "hold")].length;
    const cost = (v: number[]) => {
      const p = poseOf(v);
      const pl = placeFor(p);
      const fore = add(qRot(pl.q, fr.fore!.at), pl.t);
      const reachLeft = Math.max(
        0,
        dist(forward(sk, p).world[su].t, fore) - 0.9 * armLen,
      );
      return (
        (st === "shouldered" ? pl.butt! : 0) * 1000 +
        reachLeft * 1000 +
        vars.reduce((a, x, k) => a + x.cost * Math.abs(v[k] - x.prefer), 0)
      );
    };
    let v = vars.map((x) => Math.max(x.lo, Math.min(x.hi, x.prefer)));
    // the stance turns the body by the side of the firing hand first: a coarse look at the yaw
    let best = cost(v);
    for (let y = -50; y <= 50; y += 10) {
      const w = [...v];
      w[0] = y;
      const c = cost(w);
      if (c < best) [best, v] = [c, w];
    }
    let step = 8;
    for (let round = 0; round < 6; round++) {
      let moved = true;
      while (moved) {
        moved = false;
        vars.forEach((x, k) => {
          for (const s of [-1, 1]) {
            const w = [...v];
            w[k] = Math.max(x.lo, Math.min(x.hi, w[k] + s * step));
            const c = cost(w);
            if (c < best - 1e-6) {
              best = c;
              v = w;
              moved = true;
            }
          }
        });
      }
      step /= 2;
    }
    pose = poseOf(v);
  }
  if (st !== "shouldered" && !given) {
    // the head looks along the aim
    const P = forward(sk, pose);
    const E = eyeAt(P);
    const aim = spec.aim ?? add(E, [0, st === "low_ready" ? -1.5 : 0, 10]);
    pose = solvePose(sk, {
      ...specOf(sk, pose, spec.name, new Set()),
      look: { at: aim },
    }).pose;
  }
  const place = placeFor(pose);
  const toW = (p: V3) => add(qRot(place.q, p), place.t);
  const dirW = (p: V3) => qRot(place.q, p);
  const O = spec.object;
  const Pw = new Float64Array(O.positions.length);
  for (let v = 0; v < O.positions.length / 3; v++)
    Pw.set(
      toW([O.positions[3 * v], O.positions[3 * v + 1], O.positions[3 * v + 2]]),
      3 * v,
    );
  const objMesh: TriMesh = {
    positions: Pw,
    triangles: Uint32Array.from(O.triangles),
  };
  const obj: GripObject = {
    kind: "mesh",
    name: O.name ?? "the object",
    positions: Pw,
    triangles: objMesh.triangles,
  };
  const depth = objectDepth(obj);
  // the firing hand: palm on the grip's side, its across line up the grip toward the frame
  const gAt = toW(fr.grip.at),
    gAx = norm(dirW(fr.grip.axis)),
    gFr = norm(perp(dirW(fr.grip.front), gAx));
  const sideF = norm(scl(cross(gAx, gFr), F === "R" ? 1 : -1)); // out of the grip toward the firing hand
  const fixSide = dot(sideF, [sF, 0, 0]) < 0 ? scl(sideF, -1) : sideF;
  const half = surfaceAlong(depth, gAt, fixSide);
  // the web of the hand high on the back of the grip: the palm's centre a little above the grip's
  // middle and behind it. The grip may turn in the hand and the palm slide along it within the
  // stated tolerance (degrees, 15 mm), to free the wrist and, with the trigger finger on the
  // trigger, so the index pad reaches the trigger point
  const firingPalm = add(
    add(gAt, scl(fixSide, half + 0.006)),
    add(scl(gFr, -0.024), scl(gAx, 0.012)),
  );
  const onTrigger =
    spec.trigger === "on" && fr.trigger ? toW(fr.trigger) : null;
  const targets: (ArmTarget & { role: string })[] = [
    {
      role: "firing",
      side: F,
      palm: firingPalm,
      facing: scl(fixSide, -1),
      across: gAx,
      drop: elb.firing,
      ...(spec.elbowWeight ? { dropWeight: spec.elbowWeight } : {}),
      couple: !rifle,
      turns: [
        { name: "grip roll", axis: gAx, pivot: gAt, range: gripTol },
        {
          name: "grip pitch",
          axis: fixSide,
          pivot: firingPalm,
          range: gripTol,
        },
        {
          name: "slide up the grip (mm)",
          axis: gAx,
          pivot: gAt,
          range: 20,
          slide: true,
        },
        {
          name: "slide forward (mm)",
          axis: gFr,
          pivot: gAt,
          range: 25,
          slide: true,
        },
      ],
      ...(onTrigger ? { trigger: onTrigger } : {}),
    },
  ];
  if (two && rifle) {
    // the support palm under the fore-end, its thumb toward the muzzle so the fingers wrap round
    // the far side; it may sit up to 40 degrees round the fore-end and spin 20 degrees
    const fAt = toW(fr.fore!.at),
      fAx = norm(dirW(fr.fore!.axis));
    const down = norm(perp([0, -1, 0], fAx));
    const r = surfaceAlong(depth, fAt, down);
    const palm = add(fAt, scl(down, r + 0.008));
    targets.push({
      role: "support",
      side: Sd,
      palm,
      facing: scl(down, -1),
      across: fAx,
      drop: elb.support,
      ...(spec.elbowWeight ? { dropWeight: spec.elbowWeight } : {}),
      couple: true,
      turns: [
        { name: "round the fore-end", axis: fAx, pivot: fAt, range: 40 },
        { name: "spin", axis: down, pivot: palm, range: 20 },
      ],
    });
  } else if (two) {
    // the support hand on the other side of the grip, over the firing hand's fingers
    const sideS = scl(fixSide, -1);
    const palm = add(add(gAt, scl(sideS, half + 0.045)), scl(gAx, -0.02));
    targets.push({
      role: "support",
      side: Sd,
      palm,
      facing: scl(fixSide, 1),
      across: norm(add(gFr, scl(gAx, 0.6))),
      drop: elb.support,
      ...(spec.elbowWeight ? { dropWeight: spec.elbowWeight } : {}),
      couple: true,
      turns: [{ name: "spin", axis: fixSide, pivot: palm, range: 30 }],
    });
  }
  const hands: HoldReport["hands"] = [];
  let padEstimate: number | undefined;
  for (const t of targets) {
    const r = placeArm(h, pose, t);
    pose = r.pose;
    hands.push({
      side: t.side,
      role: t.role,
      mm: r.mm,
      degrees: r.degrees,
      turned: r.turned,
      contacts: r.contacts,
    });
    if (t.trigger) padEstimate = r.padMiss;
  }
  for (const S of two ? [F, Sd] : [F]) {
    const c = pose.angles[boneIndex(sk, `shoulder.${S}`, "hold")];
    girdle[S] = { lift: c.x, swing: S === "R" ? c.z : -c.z };
  }
  if (!two) {
    // the free arm hangs relaxed
    pose.angles[boneIndex(sk, `forearm.${Sd}`, "hold")].x = 10;
  }
  // fingers: firing hand round the grip, the trigger finger along the frame or on the trigger
  const contacts: Contact[] = [];
  let trig: number | undefined;
  const fc = closeFingers(h, pose, F, {
    fingers: ["middle", "ring", "little"],
    object: obj,
  });
  pose = fc.pose;
  contacts.push(...fc.contacts);
  const idx = handShape(h, F).fingers[0];
  if (spec.trigger === "on" && fr.trigger) {
    const r = triggerOn(h, pose, F, toW(fr.trigger), depth);
    pose = r.pose;
    trig = r.mm;
  } else {
    // along the frame: straight, closed only until it lies on the frame's side
    idx.forEach((b) => (pose.angles[b].x = 0));
    const c = closeFingers(h, pose, F, {
      fingers: ["index"],
      object: obj,
      amount: { index: 0.25 },
    });
    pose = c.pose;
    contacts.push(...c.contacts);
  }
  // the object joined with one hand's skin (a hand closes over the other one)
  const withHand = (S: "L" | "R", label: string): GripObject => {
    const P = skinWithCorrectives(
      h.mesh,
      sk,
      h.w,
      pose,
      h.correctives ?? [],
    ).positions;
    const own = new Set<number>([
      boneIndex(sk, `hand.${S}`, "hold"),
      ...handShape(h, S).fingers.flat(),
      ...handShape(h, S).thumb,
    ]);
    const on = new Uint8Array(vcount(h.mesh));
    for (let v = 0; v < on.length; v++) {
      let s = 0;
      for (let k = 0; k < INFLUENCES; k++)
        if (own.has(h.w.joints[v * INFLUENCES + k]))
          s += h.w.shares[v * INFLUENCES + k];
      on[v] = s >= 0.5 ? 1 : 0;
    }
    const T = h.mesh.triangles;
    const tri: number[] = [];
    const n0 = Pw.length / 3;
    for (let i = 0; i < T.length; i += 3)
      if (on[T[i]] && on[T[i + 1]] && on[T[i + 2]])
        tri.push(T[i] + n0, T[i + 1] + n0, T[i + 2] + n0);
    const pos = new Float64Array(Pw.length + P.length);
    pos.set(Pw);
    pos.set(P, Pw.length);
    return {
      kind: "mesh",
      name: `${obj.name} and the ${label} hand`,
      positions: pos,
      triangles: Uint32Array.from([...Array.from(objMesh.triangles), ...tri]),
    };
  };
  // a pistol in two hands: the firing thumb closes last, onto the support hand (thumbs side by
  // side along the frame on the support side), not through it
  const pistolTwo = two && !rifle;
  if (!pistolTwo) {
    const ft = closeThumb(h, pose, F, { object: obj });
    pose = ft.pose;
    contacts.push(...ft.contacts);
  }
  if (two) {
    // the support fingers close over the firing hand: the pistol joined with that hand's skin
    const target: GripObject = rifle ? obj : withHand(F, "firing");
    const sc = closeFingers(h, pose, Sd, {
      fingers: ["index", "middle", "ring", "little"],
      object: target,
    });
    pose = sc.pose;
    contacts.push(...sc.contacts);
    const stc = closeThumb(h, pose, Sd, { object: target });
    pose = stc.pose;
    contacts.push(...stc.contacts);
  }
  if (pistolTwo) {
    const ft = closeThumb(h, pose, F, { object: withHand(Sd, "support") });
    pose = ft.pose;
    contacts.push(...ft.contacts);
  }
  // report
  const posed = forward(sk, pose);
  const E = eyeAt(posed);
  let eyeMm: number | undefined;
  if (fr.sight && st !== "low_ready") {
    const a = toW(fr.sight.rear),
      b = toW(fr.sight.front);
    const u = norm(sub(b, a));
    eyeMm = len(perp(sub(E, a), u)) * 1000;
  }
  const nearStop: string[] = [];
  const angles: string[] = [];
  for (const S of two ? [F, Sd] : [F])
    for (const n of [`upper_arm.${S}`, `forearm.${S}`, `hand.${S}`]) {
      const i = boneIndex(sk, n, "hold");
      const a = pose.angles[i];
      const parts: string[] = [];
      for (const ax of ["x", "y", "z"] as const) {
        const l = sk.bones[i].limits[ax];
        if (!l || l[1] - l[0] < 1e-6) continue;
        const f = (a[ax] - l[0]) / (l[1] - l[0]);
        parts.push(`${ax} ${Math.round(a[ax])} (${l[0]}..${l[1]})`);
        if (f < 0.05 || f > 0.95)
          nearStop.push(
            `${n} ${ax} ${Math.round(a[ax])} near its stop (${l[0]}..${l[1]})`,
          );
      }
      angles.push(`${n} ${parts.join(", ")}`);
    }
  const P = skinWithCorrectives(
    h.mesh,
    sk,
    h.w,
    pose,
    h.correctives ?? [],
  ).positions;
  const cr = crossings(P, h.mesh.triangles).count;
  const report: HoldReport = {
    place: { q: place.q, t: place.t },
    mesh: objMesh,
    eyeAt: E,
    hands,
    ...(place.butt !== undefined ? { butt: placeFor(pose).butt! * 1000 } : {}),
    ...(eyeMm !== undefined ? { eye: eyeMm } : {}),
    nearStop,
    angles,
    contacts,
    ...(trig !== undefined ? { trigger: trig } : {}),
    crossings: cr,
    girdle,
    camera: {
      at: E,
      look: place.d,
      up: norm(perp([0, 1, 0], place.d)),
      fov: spec.camera?.fov ?? 60,
      near: spec.camera?.near ?? 0.05,
    },
  };
  const reply = [
    `hold "${spec.name}" (${st}, ${F === "R" ? "right" : "left"} hand fires): ${cr} crossings on the body`,
    hands
      .map(
        (x) =>
          `${x.role} palm ${x.mm.toFixed(1)} mm and ${x.degrees.toFixed(1)} degrees from its target${x.turned?.length ? ` (target moved: ${x.turned.map((t) => (/\(mm\)$/.test(t.name) ? `${t.name.replace(/ \(mm\)$/, "")} ${t.degrees.toFixed(0)} mm` : `${t.name} ${t.degrees.toFixed(0)} degrees`)).join(", ")})` : ""}${x.contacts ? `, arm against the body: ${x.contacts} crossings left` : ""}`,
      )
      .join("; "),
    `clavicles (lift, forward swing): ${Object.entries(girdle)
      .map(([s, g]) => `${s} ${g.lift.toFixed(0)}, ${g.swing.toFixed(0)}`)
      .join("; ")} degrees`,
    [
      report.butt !== undefined
        ? `butt ${report.butt.toFixed(1)} mm from the shoulder pocket`
        : "",
      report.eye !== undefined
        ? `eye ${report.eye.toFixed(1)} mm off the sight line`
        : "",
      trig !== undefined
        ? `trigger pad ${trig.toFixed(1)} mm from the trigger point${padEstimate !== undefined ? ` (reach from the placed hand ${padEstimate.toFixed(1)} mm)` : ""}`
        : spec.trigger === "on"
          ? "no trigger point stated: finger along the frame"
          : "trigger finger along the frame",
    ]
      .filter(Boolean)
      .join("; "),
    nearStop.length
      ? `near a stop: ${nearStop.join("; ")}`
      : "every arm joint inside the middle 90 % of its range",
    `contacts: ${contacts.map((c) => `${c.finger} ${c.bone.endsWith(".L") ? "L" : "R"} on ${c.with}`).join(", ") || "none"}`,
    `angles: ${angles.join("; ")}`,
  ].join("\n");
  return { pose, report, reply };
}
