// Posing: a pose is a named statement. Forward angles per bone (degrees on the bone's own x, y,
// z; limits enforced and reported), a left-to-right mirror, finger curl by one value, two-bone
// reach for hands and feet with a stated elbow or knee direction, a head look-at. Then skinning by
// linear blend or dual quaternions, with an optional volume-keeping correction at blended joints,
// and clips of plain keyframes between poses.

import type { Quat, Rigid, V3 } from "./math.ts";
import {
  DEG,
  QI,
  add,
  anglesOfQ,
  dist,
  dot,
  len,
  norm,
  perp,
  qAxis,
  qConj,
  qFromTo,
  qMul,
  qNorm,
  qOfAngles,
  qRot,
  qSlerp,
  r1,
  rApply,
  rInv,
  rMul,
  scl,
  sub,
} from "./math.ts";
import type { TriMesh } from "./geom.ts";
import { vcount, vtx } from "./geom.ts";
import type { Axis, Skeleton } from "./skeleton.ts";
import { boneIndex, isLeft, segmentPoint } from "./skeleton.ts";
import type { Weights } from "./weights.ts";
import { INFLUENCES } from "./weights.ts";
// girdle.ts imports this module too; its functions are only called at run time
import { coupleGirdle } from "./girdle.ts";

export interface BoneAngles {
  x?: number;
  y?: number;
  z?: number;
}

export interface ReachSpec {
  /** The bone whose head goes to the target (a hand or a foot); the two bones above it are solved. */
  bone: string;
  target: V3;
  /** Where the elbow or knee points, a world direction (default: the bend's own side). */
  pole?: V3;
  /** Optional: the two bones, when they are not the two above `bone`. */
  upper?: string;
  lower?: string;
}

export interface PoseSpec {
  name: string;
  bones?: Record<string, BoneAngles>;
  /** Moves the root bone, metres. */
  root?: V3;
  /** Copies one side's angles to the other (x kept, y and z negated). */
  mirror?: "left_to_right" | "right_to_left";
  /** Finger curl 0..1: "hand.L" (thumb and fingers), "thumb.L", "fingers.L", or one finger "index.L". */
  curl?: Record<string, number>;
  reach?: ReachSpec[];
  /** Turns the neck and head so the head's front looks at a point (shares 0.4 and 0.6). */
  look?: { at: V3; bones?: string[] };
}

export interface Pose {
  name: string;
  /** Per bone: the stated angles after limits (degrees). */
  angles: { x: number; y: number; z: number }[];
  root: V3;
}

export interface Posed {
  /** Each bone's posed world frame. */
  world: Rigid[];
  /** Rest space to posed space, per bone (world posed times rest inverse). */
  skin: Rigid[];
}

export interface PoseResult {
  pose: Pose;
  posed: Posed;
  reply: string;
  /** Angles that were outside a limit, with where they were held. */
  held: string[];
  /** Per reach: distance left to the target, metres. */
  miss: { bone: string; metres: number }[];
}

const AX: Axis[] = ["x", "y", "z"];
const zeroAngles = (n: number) =>
  Array.from({ length: n }, () => ({ x: 0, y: 0, z: 0 }));

/** The rest pose. */
export function restPose(sk: Skeleton): Pose {
  return { name: "rest", angles: zeroAngles(sk.bones.length), root: [0, 0, 0] };
}

/** Effective local rotation per bone, with follow rules applied. */
function effectiveAngles(sk: Skeleton, angles: Pose["angles"]): Pose["angles"] {
  const eff = angles.map((a) => ({ ...a }));
  const isAncestor = (a: number, b: number) => {
    for (let p = sk.bones[b].parent; p >= 0; p = sk.bones[p].parent)
      if (p === a) return true;
    return false;
  };
  for (const b of sk.bones) {
    if (!b.follow) continue;
    const lead = b.follow.bone,
      ax = b.follow.axis;
    const take = angles[lead][ax] * b.follow.share;
    eff[b.index][ax] += take;
    if (isAncestor(b.index, lead)) eff[lead][ax] -= take;
  }
  return eff;
}

/**
 * Per skeleton constants of forward kinematics: each bone's rest relative to its parent's rest
 * and each rest's inverse. They are the same values forward computed inline, so results keep
 * their bits. Checked against the bones' rest objects, so a skeleton built again is read again.
 */
interface SkConst {
  rests: Rigid[];
  rel: (Rigid | null)[];
  inv: Rigid[];
  /** Bones that follow another bone's angle, in bone order. */
  followers: number[];
  /** Follower index to whether it is an ancestor of its lead. */
  ancestorOfLead: boolean[];
  /** Children per bone. */
  children: number[][];
  /** Order position per bone. */
  rank: Int32Array;
  moved: Map<string, number[]>;
}
const skConsts = new WeakMap<Skeleton, SkConst>();
function skConst(sk: Skeleton): SkConst {
  const c = skConsts.get(sk);
  if (
    c &&
    c.rests.length === sk.bones.length &&
    c.rests.every((r, i) => r === sk.bones[i].rest)
  )
    return c;
  const isAncestor = (a: number, b: number) => {
    for (let p = sk.bones[b].parent; p >= 0; p = sk.bones[p].parent)
      if (p === a) return true;
    return false;
  };
  const children: number[][] = sk.bones.map(() => []);
  for (const b of sk.bones) if (b.parent >= 0) children[b.parent].push(b.index);
  const rank = new Int32Array(sk.bones.length);
  sk.order.forEach((i, k) => (rank[i] = k));
  const followers = sk.bones.filter((b) => b.follow).map((b) => b.index);
  const ancestorOfLead: boolean[] = [];
  for (const f of followers)
    ancestorOfLead[f] = isAncestor(f, sk.bones[f].follow!.bone);
  const n: SkConst = {
    rests: sk.bones.map((b) => b.rest),
    rel: sk.bones.map((b) =>
      b.parent < 0 ? null : rMul(rInv(sk.bones[b.parent].rest), b.rest),
    ),
    inv: sk.bones.map((b) => rInv(b.rest)),
    followers,
    ancestorOfLead,
    children,
    rank,
    moved: new Map(),
  };
  skConsts.set(sk, n);
  return n;
}

/** Posed world frames only (forward without the skin transforms). */
export function forwardWorld(sk: Skeleton, pose: Pose): Rigid[] {
  const C = skConst(sk);
  const eff = effectiveAngles(sk, pose.angles);
  const world: Rigid[] = new Array(sk.bones.length);
  for (const i of sk.order) {
    const b = sk.bones[i];
    const local: Rigid = { q: qOfAngles(eff[i]), t: [0, 0, 0] };
    if (b.parent < 0)
      world[i] = rMul({ q: QI, t: pose.root }, rMul(b.rest, local));
    else world[i] = rMul(world[b.parent], rMul(C.rel[i]!, local));
  }
  return world;
}

/** Skin transforms of posed world frames (world posed times rest inverse). */
export function skinOf(sk: Skeleton, world: Rigid[]): Rigid[] {
  const C = skConst(sk);
  return world.map((w, i) => rMul(w, C.inv[i]));
}

/**
 * The bones whose world frame changes when the angles of `moved` change, in parent-before-child
 * order: the moved bones, the bones that follow one of them, and every descendant.
 */
export function affectedBones(
  sk: Skeleton,
  moved: readonly number[],
): number[] {
  const C = skConst(sk);
  const key = moved.join(",");
  const got = C.moved.get(key);
  if (got) return got;
  const on = new Uint8Array(sk.bones.length);
  const stack = [...moved];
  for (const f of C.followers)
    if (moved.includes(sk.bones[f].follow!.bone)) stack.push(f);
  while (stack.length) {
    const i = stack.pop()!;
    if (on[i]) continue;
    on[i] = 1;
    for (const c of C.children[i]) stack.push(c);
  }
  const out = sk.order.filter((i) => on[i]);
  C.moved.set(key, out);
  return out;
}

/**
 * World frames after only the angles of `moved` changed since `base` was computed (forwardWorld
 * of the same skeleton and root): the affected bones are computed again with the same
 * expressions, the others are taken from `base`. Same bits as forwardWorld.
 */
export function forwardWorldMoved(
  sk: Skeleton,
  pose: Pose,
  base: Rigid[],
  moved: readonly number[],
): Rigid[] {
  const C = skConst(sk);
  const aff = affectedBones(sk, moved);
  const world = base.slice();
  for (const i of aff) {
    // the effective angles of bone i, added in the order effectiveAngles adds them
    const a = pose.angles[i];
    const e = { x: a.x, y: a.y, z: a.z };
    for (const f of C.followers) {
      const fb = sk.bones[f].follow!;
      if (f === i) e[fb.axis] += pose.angles[fb.bone][fb.axis] * fb.share;
      else if (fb.bone === i && C.ancestorOfLead[f])
        e[fb.axis] -= pose.angles[fb.bone][fb.axis] * fb.share;
    }
    const b = sk.bones[i];
    const local: Rigid = { q: qOfAngles(e), t: [0, 0, 0] };
    if (b.parent < 0)
      world[i] = rMul({ q: QI, t: pose.root }, rMul(b.rest, local));
    else world[i] = rMul(world[b.parent], rMul(C.rel[i]!, local));
  }
  return world;
}

// ------------------------------------------------------------------ packed frames (search kernel)
//
// The grip search poses a few bones thousands of times. These forms keep frames packed, 7 doubles
// per bone (q x y z w, then t x y z), and compute with the same expressions in the same order as
// qMul, qNorm, qRot, rMul and qOfAngles, so every result has the same bits as the tuple forms.

/** Frames packed 7 doubles per bone (q x y z w, t x y z). */
export function packFrames(
  frames: readonly Rigid[],
  out?: Float64Array,
): Float64Array {
  const o = out ?? new Float64Array(frames.length * 7);
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (!f) continue;
    const k = 7 * i;
    o[k] = f.q[0];
    o[k + 1] = f.q[1];
    o[k + 2] = f.q[2];
    o[k + 3] = f.q[3];
    o[k + 4] = f.t[0];
    o[k + 5] = f.t[1];
    o[k + 6] = f.t[2];
  }
  return o;
}

/** Scratch for the packed forms (one search runs at a time on a thread). */
const PK = new Float64Array(8);

/** PK[0..3] = qMul(a, b) (a, b as scalars). */
function qMulS(
  a0: number,
  a1: number,
  a2: number,
  a3: number,
  b0: number,
  b1: number,
  b2: number,
  b3: number,
): void {
  PK[0] = a3 * b0 + a0 * b3 + a1 * b2 - a2 * b1;
  PK[1] = a3 * b1 - a0 * b2 + a1 * b3 + a2 * b0;
  PK[2] = a3 * b2 + a0 * b1 - a1 * b0 + a2 * b3;
  PK[3] = a3 * b3 - a0 * b0 - a1 * b1 - a2 * b2;
}

/** PK[0..3] = qNorm(PK[0..3]). */
function qNormS(): void {
  const x = PK[0],
    y = PK[1],
    z = PK[2],
    w = PK[3];
  const l = Math.hypot(x, y, z, w) || 1;
  PK[0] = x / l;
  PK[1] = y / l;
  PK[2] = z / l;
  PK[3] = w / l;
}

/** PK[4..6] = add(qRot(q, v), t) (qRot's expressions). */
export function rotAddS(
  q0: number,
  q1: number,
  q2: number,
  q3: number,
  v0: number,
  v1: number,
  v2: number,
  t0: number,
  t1: number,
  t2: number,
): void {
  const c0 = q1 * v2 - q2 * v1,
    c1 = q2 * v0 - q0 * v2,
    c2 = q0 * v1 - q1 * v0;
  const d0 = q1 * c2 - q2 * c1,
    d1 = q2 * c0 - q0 * c2,
    d2 = q0 * c1 - q1 * c0;
  PK[4] = v0 + 2 * (q3 * c0 + d0) + t0;
  PK[5] = v1 + 2 * (q3 * c1 + d1) + t1;
  PK[6] = v2 + 2 * (q3 * c2 + d2) + t2;
}

/** PK[4..6] = qRot(q, v) (no translation added). */
export function rotS(
  q0: number,
  q1: number,
  q2: number,
  q3: number,
  v0: number,
  v1: number,
  v2: number,
): void {
  const c0 = q1 * v2 - q2 * v1,
    c1 = q2 * v0 - q0 * v2,
    c2 = q0 * v1 - q1 * v0;
  const d0 = q1 * c2 - q2 * c1,
    d1 = q2 * c0 - q0 * c2,
    d2 = q0 * c1 - q1 * c0;
  PK[4] = v0 + 2 * (q3 * c0 + d0);
  PK[5] = v1 + 2 * (q3 * c1 + d1);
  PK[6] = v2 + 2 * (q3 * c2 + d2);
}

/** The scratch the packed forms write their 3-vector results to (PK[4..6]). */
export const packedOut = (): Float64Array => PK;

/** Per skeleton packed constants: rel and rest rotations, rel's translation term (local t = 0). */
interface SkPacked {
  rel: Float64Array;
  /** add(qRot(rel.q, [0, 0, 0]), rel.t) per bone: rMul(rel, local)'s t (constant). */
  relT: Float64Array;
  /** add(qRot(rest.q, [0, 0, 0]), rest.t) per root bone. */
  restT: Float64Array;
  rest: Float64Array;
  /** Per affected bone: the follower adjustments as (follower bone, lead bone, axis 0-2, share, sign). */
  follow: Map<number, number[]>;
}
const skPacked = new WeakMap<SkConst, SkPacked>();
function skPack(sk: Skeleton, C: SkConst): SkPacked {
  const got = skPacked.get(C);
  if (got) return got;
  const n = sk.bones.length;
  const rel = new Float64Array(7 * n),
    relT = new Float64Array(3 * n),
    rest = new Float64Array(7 * n),
    restT = new Float64Array(3 * n);
  packFrames(
    sk.bones.map((b) => b.rest),
    rest,
  );
  for (let i = 0; i < n; i++) {
    const r = C.rel[i];
    const zero: Rigid = { q: QI, t: [0, 0, 0] };
    if (r) {
      packFrames([r], rel.subarray(7 * i, 7 * i + 7));
      const t = rMul(r, zero).t;
      relT.set(t, 3 * i);
    } else {
      const t = rMul(sk.bones[i].rest, zero).t;
      restT.set(t, 3 * i);
    }
  }
  const AXI = { x: 0, y: 1, z: 2 } as const;
  const follow = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const list: number[] = [];
    for (const f of C.followers) {
      const fb = sk.bones[f].follow!;
      if (f === i) list.push(fb.bone, AXI[fb.axis], fb.share, 1);
      else if (fb.bone === i && C.ancestorOfLead[f])
        list.push(fb.bone, AXI[fb.axis], fb.share, -1);
    }
    if (list.length) follow.set(i, list);
  }
  const p: SkPacked = { rel, relT, rest, restT, follow };
  skPacked.set(C, p);
  return p;
}

/**
 * forwardWorldMoved on packed frames, in place: `raw` holds forwardWorld of the same skeleton and
 * root (zero) for every bone not affected by `moved`; the affected bones are written with the
 * same expressions. Same bits as forwardWorldMoved. Returns the affected bones.
 */
export function forwardPackedMoved(
  sk: Skeleton,
  angles: Pose["angles"],
  raw: Float64Array,
  moved: readonly number[],
): number[] {
  const aff = affectedBones(sk, moved);
  forwardPackedList(sk, angles, raw, aff);
  return aff;
}

/**
 * A bone's packed constants for a chain kernel (native grip cost): rel's rotation (x y z w) and
 * rMul's translation term, or null when the bone is a root or takes follower adjustments (the
 * kernel poses neither).
 */
export function chainConsts(
  sk: Skeleton,
  i: number,
): { q: number[]; t: number[] } | null {
  const C = skConst(sk);
  const K = skPack(sk, C);
  if (sk.bones[i].parent < 0 || !C.rel[i] || K.follow.has(i)) return null;
  const o = 7 * i;
  return {
    q: Array.from(K.rel.subarray(o, o + 4)),
    t: Array.from(K.relT.subarray(3 * i, 3 * i + 3)),
  };
}

/** Each bone's chain from its root down to it (parent before child). */
const chains = new WeakMap<SkConst, number[][]>();

/**
 * World frame (root at zero) of bone `i` alone into `raw`: its chain from the root posed with
 * forwardWorld's expressions, the same bits as forwardWorld(sk, pose)[i]. Returns the offset.
 */
export function forwardPackedBone(
  sk: Skeleton,
  angles: Pose["angles"],
  raw: Float64Array,
  i: number,
): number {
  const C = skConst(sk);
  let all = chains.get(C);
  if (!all) chains.set(C, (all = []));
  let ch = all[i];
  if (!ch) {
    ch = [];
    for (let b = i; b >= 0; b = sk.bones[b].parent) ch.unshift(b);
    all[i] = ch;
  }
  forwardPackedList(sk, angles, raw, ch);
  return 7 * i;
}

/** The listed bones (parent before child; each parent listed or already in `raw`) posed in `raw`. */
function forwardPackedList(
  sk: Skeleton,
  angles: Pose["angles"],
  raw: Float64Array,
  aff: readonly number[],
): void {
  const C = skConst(sk);
  const K = skPack(sk, C);
  for (let n = 0; n < aff.length; n++) {
    const i = aff[n];
    const a = angles[i];
    let ex = a.x,
      ey = a.y,
      ez = a.z;
    const fl = K.follow.get(i);
    if (fl)
      for (let k = 0; k < fl.length; k += 4) {
        const la = angles[fl[k]];
        const ax = fl[k + 1];
        const v = (ax === 0 ? la.x : ax === 1 ? la.y : la.z) * fl[k + 2];
        if (fl[k + 3] > 0) {
          if (ax === 0) ex += v;
          else if (ax === 1) ey += v;
          else ez += v;
        } else if (ax === 0) ex -= v;
        else if (ax === 1) ey -= v;
        else ez -= v;
      }
    // qOfAngles(e): qAxis on the unit axes, then Rz (Rx Ry)
    const xa = ex * DEG,
      ya = ey * DEG,
      za = ez * DEG;
    const xs = Math.sin(xa / 2),
      xc = Math.cos(xa / 2);
    const ys = Math.sin(ya / 2),
      yc = Math.cos(ya / 2);
    const zs = Math.sin(za / 2),
      zc = Math.cos(za / 2);
    qMulS(xs, 0 * xs, 0 * xs, xc, 0 * ys, 1 * ys, 0 * ys, yc);
    qMulS(0 * zs, 0 * zs, 1 * zs, zc, PK[0], PK[1], PK[2], PK[3]);
    const l0 = PK[0],
      l1 = PK[1],
      l2 = PK[2],
      l3 = PK[3];
    const p = sk.bones[i].parent;
    const o = 7 * i;
    if (p < 0) {
      // rMul({ q: QI, t: root = 0 }, rMul(rest, local))
      const r = K.rest;
      qMulS(r[o], r[o + 1], r[o + 2], r[o + 3], l0, l1, l2, l3);
      qNormS();
      const m0 = PK[0],
        m1 = PK[1],
        m2 = PK[2],
        m3 = PK[3];
      const t0 = K.restT[3 * i],
        t1 = K.restT[3 * i + 1],
        t2 = K.restT[3 * i + 2];
      qMulS(0, 0, 0, 1, m0, m1, m2, m3);
      qNormS();
      rotAddS(0, 0, 0, 1, t0, t1, t2, 0, 0, 0);
    } else {
      const r = K.rel;
      qMulS(r[o], r[o + 1], r[o + 2], r[o + 3], l0, l1, l2, l3);
      qNormS();
      const m0 = PK[0],
        m1 = PK[1],
        m2 = PK[2],
        m3 = PK[3];
      const t0 = K.relT[3 * i],
        t1 = K.relT[3 * i + 1],
        t2 = K.relT[3 * i + 2];
      const w = 7 * p;
      const p0 = raw[w],
        p1 = raw[w + 1],
        p2 = raw[w + 2],
        p3 = raw[w + 3];
      qMulS(p0, p1, p2, p3, m0, m1, m2, m3);
      qNormS();
      rotAddS(p0, p1, p2, p3, t0, t1, t2, raw[w + 4], raw[w + 5], raw[w + 6]);
    }
    raw[o] = PK[0];
    raw[o + 1] = PK[1];
    raw[o + 2] = PK[2];
    raw[o + 3] = PK[3];
    raw[o + 4] = PK[4];
    raw[o + 5] = PK[5];
    raw[o + 6] = PK[6];
  }
}

/** Forward kinematics: posed world frames and skin transforms. */
export function forward(sk: Skeleton, pose: Pose): Posed {
  const world = forwardWorld(sk, pose);
  return { world, skin: skinOf(sk, world) };
}

/** Posed head and tail of a bone. */
export function posedEnds(
  sk: Skeleton,
  posed: Posed,
  i: number,
): { head: V3; tail: V3 } {
  const w = posed.world[i];
  return { head: w.t, tail: rApply(w, [0, sk.bones[i].length, 0]) };
}

/** Local angles that give bone i the world rotation qw, its parent posed as it is. */
export function anglesForWorld(
  sk: Skeleton,
  posed: Posed,
  i: number,
  qw: Quat,
): { x: number; y: number; z: number } {
  const b = sk.bones[i];
  const base =
    b.parent < 0
      ? b.rest.q
      : qMul(
          posed.world[b.parent].q,
          qMul(qConj(sk.bones[b.parent].rest.q), b.rest.q),
        );
  const q = qNorm(qMul(qConj(base), qw));
  const a = anglesOfQ(q);
  // the same turn has a second set of angles (x to 180 - x, y and z half a turn on); take the
  // one that breaks the bone's limits least, then the smaller
  const wrap = (v: number) => ((((v + 180) % 360) + 360) % 360) - 180;
  const alt = { x: wrap(180 - a.x), y: wrap(a.y + 180), z: wrap(a.z + 180) };
  const qa = qOfAngles(alt);
  if (
    Math.abs(qa[0] * q[0] + qa[1] * q[1] + qa[2] * q[2] + qa[3] * q[3]) <
    1 - 1e-9
  )
    return a;
  const cost = (s: { x: number; y: number; z: number }) => {
    let out = 0;
    for (const ax of AX) {
      const lim = b.limits[ax];
      if (lim) out += Math.max(0, lim[0] - s[ax], s[ax] - lim[1]);
    }
    return out * 1000 + Math.abs(s.x) + Math.abs(s.y) + Math.abs(s.z);
  };
  return cost(alt) < cost(a) ? alt : a;
}

function clampAngles(
  sk: Skeleton,
  angles: Pose["angles"],
  held: string[],
  stated: Set<number>,
): void {
  for (const b of sk.bones) {
    for (const ax of AX) {
      const lim = b.limits[ax];
      const v = angles[b.index][ax];
      if (!lim) continue;
      if (v < lim[0] - 1e-6 || v > lim[1] + 1e-6) {
        const h = Math.min(lim[1], Math.max(lim[0], v));
        if (stated.has(b.index) || Math.abs(v - h) > 0.5)
          held.push(
            `${b.name} ${ax} ${r1(v)} held at ${r1(h)} (limit ${lim[0]}..${lim[1]})`,
          );
        angles[b.index][ax] = h;
      }
    }
  }
}

const curlKeys = (sk: Skeleton, key: string): number[] => {
  const m = /^(hand|thumb|fingers|index|middle|ring|little)([._].+)$/.exec(key);
  if (!m)
    throw new Error(
      `pose curl: key "${key}" must be hand.L, thumb.L, fingers.L or a finger (index.L, middle.L, ring.L, little.L)`,
    );
  const [, what, side] = m;
  const names =
    what === "hand"
      ? ["thumb", "fingers", "index", "middle", "ring", "little"]
      : what === "fingers"
        ? ["fingers", "index", "middle", "ring", "little"]
        : [what];
  const out: number[] = [];
  for (const n of names)
    for (let k = 1; k <= 4; k++) {
      const i = sk.byName.get(`${n}_${k}${side}`);
      if (i !== undefined) out.push(i);
    }
  if (!out.length)
    throw new Error(
      `pose curl: "${key}" finds no finger bones (expected ${names[0]}_1${side} ...)`,
    );
  return out;
};

/** Solves a pose statement on a skeleton. */
export function solvePose(sk: Skeleton, spec: PoseSpec): PoseResult {
  if (!spec || typeof spec.name !== "string" || !spec.name)
    throw new Error(
      'pose: give a name, e.g. { name: "aim", bones: { "forearm.L": { x: 90 } } }',
    );
  const B = sk.bones.length;
  const angles = zeroAngles(B);
  const stated = new Set<number>();
  for (const [name, a] of Object.entries(spec.bones ?? {})) {
    const i = boneIndex(sk, name, `pose "${spec.name}"`);
    for (const ax of AX) {
      const v = a[ax];
      if (v === undefined) continue;
      if (!Number.isFinite(v))
        throw new Error(`pose "${spec.name}": ${name}.${ax} must be degrees`);
      angles[i][ax] = v;
    }
    stated.add(i);
  }
  if (spec.mirror) {
    const fromLeft = spec.mirror === "left_to_right";
    if (spec.mirror !== "left_to_right" && spec.mirror !== "right_to_left")
      throw new Error(
        `pose "${spec.name}": mirror must be "left_to_right" or "right_to_left"`,
      );
    for (const b of sk.bones) {
      if (b.mirror < 0 || isLeft(b.name) !== fromLeft) continue;
      const a = angles[b.index];
      angles[b.mirror] = { x: a.x, y: -a.y, z: -a.z };
      if (stated.has(b.index)) stated.add(b.mirror);
    }
  }
  for (const [key, c] of Object.entries(spec.curl ?? {})) {
    if (!(c >= 0 && c <= 1))
      throw new Error(`pose "${spec.name}": curl ${key} must be 0..1`);
    for (const i of curlKeys(sk, key)) {
      const hi = sk.bones[i].limits.x?.[1] ?? 90;
      angles[i].x = c * hi * (sk.bones[i].name.startsWith("thumb") ? 0.7 : 1);
    }
  }
  const held: string[] = [];
  clampAngles(sk, angles, held, stated);
  const root: V3 = spec.root ? ([...spec.root] as V3) : [0, 0, 0];
  const pose: Pose = { name: spec.name, angles, root };
  // the girdle: clavicles the statement leaves free follow their arms
  const free = (["L", "R"] as const).filter((S) => {
    const c = sk.byName.get(`shoulder.${S}`);
    return c !== undefined && !stated.has(c);
  });
  const girdle = () => {
    if (sk.spec.girdle && free.length)
      coupleGirdle(sk, pose, free, sk.spec.girdle);
  };
  girdle();
  let posed = forward(sk, pose);
  const miss: { bone: string; metres: number }[] = [];
  for (const r of spec.reach ?? []) {
    const e = boneIndex(sk, r.bone, `pose "${spec.name}" reach`);
    const skipTwist = (i: number) => {
      let p = sk.bones[i].parent;
      while (p >= 0 && sk.bones[p].follow) p = sk.bones[p].parent;
      return p;
    };
    const lower = r.lower ? boneIndex(sk, r.lower) : skipTwist(e);
    const upper = r.upper
      ? boneIndex(sk, r.upper)
      : lower >= 0
        ? skipTwist(lower)
        : -1;
    if (lower < 0 || upper < 0)
      throw new Error(
        `pose "${spec.name}": reach ${r.bone} needs two bones above it; name them with upper and lower`,
      );
    solveTwoBone(sk, pose, upper, lower, e, r.target, r.pole);
    clampAngles(sk, angles, held, new Set([upper, lower]));
    if (sk.spec.girdle && free.length)
      // the clavicle followed the arm and moved the shoulder: reach again from there
      for (let k = 0; k < 2; k++) {
        girdle();
        solveTwoBone(sk, pose, upper, lower, e, r.target, r.pole);
        clampAngles(sk, angles, held, new Set([upper, lower]));
      }
    posed = forward(sk, pose);
    const got = posed.world[e].t;
    const m = dist(got, r.target);
    miss.push({ bone: r.bone, metres: m });
  }
  if (spec.look) {
    const list = (spec.look.bones ?? ["neck", "head"]).map((n) =>
      boneIndex(sk, n, `pose "${spec.name}" look`),
    );
    const shares =
      list.length === 2 ? [0.4, 0.6] : list.map(() => 1 / list.length);
    const headI = list[list.length - 1];
    for (let k = 0; k < list.length; k++) {
      const i = list[k];
      const w = posed.world[headI];
      const centre = rApply(w, [0, sk.bones[headI].length * 0.5, 0]);
      const front = qRot(w.q, [0, 0, 1]);
      const want = norm(sub(spec.look.at, centre));
      // share of what is left: the last bone takes the rest
      const s = shares.slice(k).reduce((a, x) => a + x, 0);
      const d = qSlerp(QI, qFromTo(front, want), shares[k] / s);
      const qw = qNorm(qMul(d, posed.world[i].q));
      pose.angles[i] = anglesForWorld(sk, posed, i, qw);
      clampAngles(sk, angles, held, new Set([i]));
      posed = forward(sk, pose);
    }
    const w = posed.world[headI];
    const centre = rApply(w, [0, sk.bones[headI].length * 0.5, 0]);
    const off =
      Math.acos(
        Math.max(
          -1,
          Math.min(
            1,
            dot(qRot(w.q, [0, 0, 1]), norm(sub(spec.look.at, centre))),
          ),
        ),
      ) / DEG;
    miss.push({ bone: sk.bones[headI].name, metres: off });
  }
  const turned = angles.filter((a) => a.x || a.y || a.z).length;
  const reply = [
    `pose "${spec.name}": ${turned} bones turned${spec.root ? `, root moved ${fmtV3(root)} m` : ""}${spec.mirror ? `, mirrored ${spec.mirror.replace(/_/g, " ")}` : ""}`,
    held.length
      ? `held at limits: ${held.slice(0, 8).join("; ")}${held.length > 8 ? `; ${held.length - 8} more` : ""}`
      : "every angle within its limits",
    ...(spec.reach ?? []).map(
      (r, k) =>
        `reach ${r.bone}: ${(miss[k].metres * 1000).toFixed(1)} mm from the target${miss[k].metres > 0.005 ? " (out of reach or held by a limit)" : ""}`,
    ),
    ...(spec.look
      ? [
          `look: the head's front is ${miss[miss.length - 1].metres.toFixed(1)} degrees off the point${miss[miss.length - 1].metres > 3 ? " (held by limits)" : ""}`,
        ]
      : []),
  ].join("\n");
  return { pose, posed, reply, held, miss };
}

const fmtV3 = (v: V3) =>
  `[${v.map((x) => Math.round(x * 1000) / 1000).join(", ")}]`;

/**
 * Two-bone solve: the lower bone's own x (its hinge) is set so the end's distance from the upper
 * bone's head equals the target's (bisection inside the limits), then the upper bone swings so
 * the end meets the target, then turns about the shoulder-to-target line so the middle joint
 * points along `pole`.
 */
function solveTwoBone(
  sk: Skeleton,
  pose: Pose,
  upper: number,
  lower: number,
  end: number,
  target: V3,
  pole?: V3,
): void {
  const at = () => forward(sk, pose);
  let posed = at();
  const S = posed.world[upper].t;
  const want = dist(S, target);
  const reachOf = (x: number) => {
    pose.angles[lower].x = x;
    return dist(at().world[end].t, S);
  };
  const lim = sk.bones[lower].limits.x ?? [-180, 180];
  // the distance falls as the hinge bends; scan for the best bracket, then bisect
  const steps = 36;
  let bestX = pose.angles[lower].x,
    bestE = Infinity;
  let prevX = lim[0],
    prevE = reachOf(lim[0]) - want;
  if (Math.abs(prevE) < bestE) [bestX, bestE] = [prevX, Math.abs(prevE)];
  for (let k = 1; k <= steps; k++) {
    const x = lim[0] + ((lim[1] - lim[0]) * k) / steps;
    const e = reachOf(x) - want;
    if (Math.abs(e) < bestE) [bestX, bestE] = [x, Math.abs(e)];
    if (e > 0 !== prevE > 0) {
      let lo = prevX,
        hi = x,
        elo = prevE;
      for (let it = 0; it < 40; it++) {
        const mid = (lo + hi) / 2;
        const em = reachOf(mid) - want;
        if (em > 0 === elo > 0) [lo, elo] = [mid, em];
        else hi = mid;
      }
      const e2 = Math.abs(reachOf((lo + hi) / 2) - want);
      if (e2 < bestE) [bestX, bestE] = [(lo + hi) / 2, e2];
    }
    [prevX, prevE] = [x, e];
  }
  pose.angles[lower].x = bestX;
  posed = at();
  // swing the upper bone so the end points at the target
  const E = posed.world[end].t;
  const swing = qFromTo(norm(sub(E, S)), norm(sub(target, S)));
  pose.angles[upper] = anglesForWorld(
    sk,
    posed,
    upper,
    qNorm(qMul(swing, posed.world[upper].q)),
  );
  posed = at();
  // turn about the shoulder-target line so the middle joint points along the pole
  const axis = norm(sub(target, S));
  const mid = posed.world[lower].t;
  const cur = perp(sub(mid, S), axis);
  const pd = pole ? perp(norm(pole), axis) : null;
  if (pd && len(cur) > 1e-6 && len(pd) > 1e-6) {
    const c = norm(cur),
      w = norm(pd);
    const ang = Math.atan2(dot(axis, crossV(c, w)), dot(c, w));
    const turn = qAxis(axis, ang);
    pose.angles[upper] = anglesForWorld(
      sk,
      posed,
      upper,
      qNorm(qMul(turn, posed.world[upper].q)),
    );
  }
}
const crossV = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

// ------------------------------------------------------------------ skinning

export type SkinMethod = "linear" | "dual_quaternion";

export interface SkinOptions {
  method?: SkinMethod;
  /** Volume-keeping correction at blended joints, 0..1 (default 0: off). */
  keepVolume?: number;
}

export interface SkinResult {
  positions: Float64Array;
  /**
   * Mean over vertices blended between a bone and its parent at joints that bend (over 2
   * degrees): posed distance to the bones over rest distance (1 = kept; 1 when nothing bends).
   */
  radiusKept: number;
  /** How many vertices the correction moved. */
  corrected: number;
}

type DualQuat = { r: Quat; d: Quat };
function dqOf(a: Rigid): DualQuat {
  const t: Quat = [a.t[0], a.t[1], a.t[2], 0];
  const d = qMul(t, a.q);
  return { r: a.q, d: [d[0] * 0.5, d[1] * 0.5, d[2] * 0.5, d[3] * 0.5] };
}

/** Skins rest positions with the posed transforms. */
export function skinPositions(
  rest: TriMesh,
  sk: Skeleton,
  w: Weights,
  posed: Posed,
  opts: SkinOptions = {},
): SkinResult {
  const nv = vcount(rest);
  const out = new Float64Array(nv * 3);
  const method = opts.method ?? "linear";
  const dqs = method === "dual_quaternion" ? posed.skin.map(dqOf) : null;
  for (let v = 0; v < nv; v++) {
    const p = vtx(rest, v);
    let q: V3 = [0, 0, 0];
    if (dqs) {
      const r: Quat = [0, 0, 0, 0],
        d: Quat = [0, 0, 0, 0];
      let first: Quat | null = null;
      for (let k = 0; k < INFLUENCES; k++) {
        const b = w.joints[v * INFLUENCES + k];
        if (b < 0) continue;
        const s = w.shares[v * INFLUENCES + k];
        const dq = dqs[b];
        if (!first) first = dq.r;
        const sign =
          first[0] * dq.r[0] +
            first[1] * dq.r[1] +
            first[2] * dq.r[2] +
            first[3] * dq.r[3] <
          0
            ? -s
            : s;
        for (let c = 0; c < 4; c++) {
          r[c] += sign * dq.r[c];
          d[c] += sign * dq.d[c];
        }
      }
      const l = Math.hypot(r[0], r[1], r[2], r[3]) || 1;
      const rn: Quat = [r[0] / l, r[1] / l, r[2] / l, r[3] / l];
      const dn: Quat = [d[0] / l, d[1] / l, d[2] / l, d[3] / l];
      const tq = qMul(dn, qConj(rn));
      q = add(qRot(rn, p), [2 * tq[0], 2 * tq[1], 2 * tq[2]]);
    } else {
      for (let k = 0; k < INFLUENCES; k++) {
        const b = w.joints[v * INFLUENCES + k];
        if (b < 0) continue;
        q = add(q, scl(rApply(posed.skin[b], p), w.shares[v * INFLUENCES + k]));
      }
    }
    out[v * 3] = q[0];
    out[v * 3 + 1] = q[1];
    out[v * 3 + 2] = q[2];
  }
  // radius kept and the correction: vertices blended between a bone and its parent
  const k = Math.max(0, Math.min(1, opts.keepVolume ?? 0));
  let sum = 0,
    cnt = 0,
    corrected = 0;
  const ends = sk.bones.map((_, i) => posedEnds(sk, posed, i));
  // only joints that bend count (and are corrected): the child turned at least 2 degrees from its parent
  const bent = sk.bones.map((bn) => {
    if (bn.parent < 0) return false;
    const rel = qMul(qConj(posed.skin[bn.parent].q), posed.skin[bn.index].q);
    return 2 * Math.acos(Math.min(1, Math.abs(rel[3]))) > 2 * DEG;
  });
  for (let v = 0; v < nv; v++) {
    let a = -1,
      b = -1,
      wa = 0,
      wb = 0;
    for (let j = 0; j < INFLUENCES; j++) {
      const bj = w.joints[v * INFLUENCES + j];
      if (bj < 0) continue;
      const s = w.shares[v * INFLUENCES + j];
      if (s > wa) {
        b = a;
        wb = wa;
        a = bj;
        wa = s;
      } else if (s > wb) {
        b = bj;
        wb = s;
      }
    }
    if (a < 0 || b < 0 || wb < 0.1) continue;
    const child =
      sk.bones[a].parent === b ? a : sk.bones[b].parent === a ? b : -1;
    if (child < 0) continue;
    const par = sk.bones[child].parent;
    if (!bent[child]) continue;
    const p0 = vtx(rest, v);
    const d0 = Math.min(
      segmentPoint(p0, sk.bones[par].head, sk.bones[par].tail).d,
      segmentPoint(p0, sk.bones[child].head, sk.bones[child].tail).d,
    );
    const p: V3 = [out[v * 3], out[v * 3 + 1], out[v * 3 + 2]];
    const sp = segmentPoint(p, ends[par].head, ends[par].tail),
      sc = segmentPoint(p, ends[child].head, ends[child].tail);
    const near = sp.d < sc.d ? sp : sc;
    if (d0 < 1e-5) continue;
    let kept = near.d;
    if (k > 0 && near.d < d0 && near.d > 1e-7) {
      // radial restore: push out from the nearer bone toward the rest distance, fully once the
      // second bone's share reaches 0.25
      const blend = Math.max(0, Math.min(1, (wb - 0.05) / 0.2));
      // fade it out on the inside of the bend, where flesh is pressed together (pushing it out
      // there folds the crease over itself)
      const out1 = norm(sub(p, near.q));
      const inner = sub(
        norm(sub(ends[child].tail, ends[child].head)),
        norm(sub(ends[par].tail, ends[par].head)),
      );
      const il = len(inner);
      const side = il > 1e-6 ? Math.max(0, dot(out1, scl(inner, 1 / il))) : 0;
      const moved = add(p, scl(out1, (d0 - near.d) * k * blend * (1 - side)));
      out[v * 3] = moved[0];
      out[v * 3 + 1] = moved[1];
      out[v * 3 + 2] = moved[2];
      corrected++;
      kept = Math.min(
        segmentPoint(moved, ends[par].head, ends[par].tail).d,
        segmentPoint(moved, ends[child].head, ends[child].tail).d,
      );
    }
    sum += Math.min(kept / d0, 1.5);
    cnt++;
  }
  return { positions: out, radiusKept: cnt ? sum / cnt : 1, corrected };
}

// ------------------------------------------------------------------ clips

export interface ClipSpec {
  name: string;
  /** Keys in time order: seconds and a pose (its name or a statement). */
  keys: { t: number; pose: string | PoseSpec }[];
  /** "linear" (default) or "smooth" (ease in and out between keys; the file gets keys at fps). */
  ease?: "linear" | "smooth";
  fps?: number;
}

export interface Clip {
  name: string;
  times: number[];
  poses: Pose[];
  ease: "linear" | "smooth";
  fps: number;
}

/** Solves a clip's keys (named poses from `poses`). */
export function buildClip(
  sk: Skeleton,
  spec: ClipSpec,
  poses: Record<string, PoseSpec> = {},
): { clip: Clip; reply: string } {
  if (!spec?.keys?.length)
    throw new Error(
      `clip "${spec?.name}": give keys: [{ t: 0, pose: "rest" }, { t: 0.5, pose: "aim" }]`,
    );
  let last = -Infinity;
  const solved: Pose[] = [];
  const notes: string[] = [];
  for (const k of spec.keys) {
    if (!(k.t > last))
      throw new Error(
        `clip "${spec.name}": key times must rise (got ${k.t} after ${last})`,
      );
    last = k.t;
    if (k.pose === "rest") {
      solved.push(restPose(sk));
      continue;
    }
    const ps = typeof k.pose === "string" ? poses[k.pose] : k.pose;
    if (!ps)
      throw new Error(
        `clip "${spec.name}": pose "${String(k.pose)}" is not stated (poses: ${Object.keys(poses).join(", ") || "none"})`,
      );
    const r = solvePose(sk, ps);
    if (r.held.length)
      notes.push(`${ps.name}: ${r.held.length} angles held at limits`);
    solved.push(r.pose);
  }
  const clip: Clip = {
    name: spec.name,
    times: spec.keys.map((k) => k.t),
    poses: solved,
    ease: spec.ease ?? "linear",
    fps: spec.fps ?? 30,
  };
  return {
    clip,
    reply: `clip "${spec.name}": ${solved.length} keys over ${last.toFixed(2)} s, ${clip.ease}${notes.length ? `; ${notes.join("; ")}` : ""}`,
  };
}

/** The clip's pose at time t (each bone's rotation blended along the shorter arc). */
export function sampleClip(sk: Skeleton, clip: Clip, t: number): Pose {
  const T = clip.times;
  if (t <= T[0]) return clip.poses[0];
  if (t >= T[T.length - 1]) return clip.poses[T.length - 1];
  let i = 0;
  while (T[i + 1] < t) i++;
  let s = (t - T[i]) / (T[i + 1] - T[i]);
  if (clip.ease === "smooth") s = s * s * (3 - 2 * s);
  const a = clip.poses[i],
    b = clip.poses[i + 1];
  const angles = sk.bones.map((_, j) =>
    anglesOfQ(qSlerp(qOfAngles(a.angles[j]), qOfAngles(b.angles[j]), s)),
  );
  const root: V3 = [0, 1, 2].map(
    (q) => a.root[q] + (b.root[q] - a.root[q]) * s,
  ) as V3;
  return { name: `${clip.name}@${t.toFixed(3)}`, angles, root };
}

/** The times the file carries: the keys (linear) or every frame (smooth). */
export function clipTimes(clip: Clip): number[] {
  if (clip.ease === "linear") return [...clip.times];
  const out: number[] = [];
  const t0 = clip.times[0],
    t1 = clip.times[clip.times.length - 1];
  const n = Math.max(1, Math.round((t1 - t0) * clip.fps));
  for (let k = 0; k <= n; k++) out.push(t0 + ((t1 - t0) * k) / n);
  return out;
}

/** Each bone's local rotation relative to its parent's frame (what a file's node carries). */
export function nodeRotations(sk: Skeleton, pose: Pose): Quat[] {
  const posed = forward(sk, pose);
  return sk.bones.map((b) =>
    b.parent < 0
      ? posed.world[b.index].q
      : qNorm(qMul(qConj(posed.world[b.parent].q), posed.world[b.index].q)),
  );
}
