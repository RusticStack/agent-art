// First-person arms as shooters build them: a separate rig in VIEW space, not a body with a camera
// in its head. Both arms are cut from the painted body at mid upper arm (closed, weights, hand and
// finger bones with their correctives, paint kept); each upper arm is a free root. The weapon is
// its own free root with its magazine and bolt (or slide) as further roots, so a clip can move
// them. A pose is stated as the weapon's place in the frame; each hand goes on its grip frame,
// each forearm is aimed by an elbow target so it leaves the frame through the bottom edge, and the
// upper arm follows to a free shoulder out of frame. The arm solve is analytic (two bones to the
// wrist and the elbow); the fingers close with the hold solver's grip code.
//
// View space: the camera at the origin looking along +Z, up +Y; the frame's right is -X (the
// body's right side, as everywhere in the toolset). Offsets in statements are right, down, forward.

import type { Quat, Rigid, V3 } from "./math.ts";
import {
  DEG,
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
  rInv,
  scl,
  sub,
} from "./math.ts";
import type { TriMesh } from "./geom.ts";
import { vcount } from "./geom.ts";
import type { Pose, Posed } from "./pose.ts";
import {
  affectedBones,
  forwardPackedBone,
  forwardPackedMoved,
  forwardWorld,
  forwardWorldMoved,
  packFrames,
  packedOut,
  rotAddS,
  skinOf,
} from "./pose.ts";
import type { Skeleton } from "./skeleton.ts";
import { boneIndex, buildSkeleton, skeletonStatement } from "./skeleton.ts";
import type { BoneSpec } from "./skeleton.ts";
import type { Weights } from "./weights.ts";
import { INFLUENCES, packWeights } from "./weights.ts";
import type { Corrective } from "./corrective.ts";
import {
  correctiveWeights,
  skinCorrectedAt,
  skinLinear,
  withCorrectives,
} from "./corrective.ts";
import type { GripObject, HandBody } from "./grip.ts";
import { alignRotation, closeFingers, closeThumb } from "./grip.ts";
import { handShape, padPoint } from "./thumb.ts";
import type { HoldFrames } from "./hold.ts";
import { indexPads, surfaceAlong, triggerOn } from "./hold.ts";
import type { CutPart } from "./cut.ts";
import { cutOffsets, cutPart, cutWeights } from "./cut.ts";
import { crossings } from "./measure.ts";
import {
  END_FOLLOWS,
  END_LEAD,
  END_UPTO,
  FINGER_RANGES,
  clampFingers,
  triggerSpread,
} from "./fpfingers.ts";
import type { GraspFingers, GraspPlace, GripPart } from "./grasp.ts";
import {
  graspFingers,
  graspPlace,
  gunPart,
  handCapsules,
  partShape,
  partWithHand,
  unionData,
  unionDepth,
  unionDepth3,
} from "./grasp.ts";

export type Side = "L" | "R";

/** The weapon's frames (weapon space: +Z toward the muzzle, +Y up, metres). */
export interface FpGunFrames extends HoldFrames {
  /** The magazine: where its top seats and the way it comes out (a direction). */
  magazine?: { at: V3; out: V3 };
  /** The bolt handle or the slide: where the hand takes it and the pull (direction and length, metres). */
  bolt?: { at: V3; pull: V3 };
  /** The muzzle's end. */
  muzzle?: V3;
  /** The straight trigger finger's line on the firing side, above the trigger guard ("indexed"). */
  index?: { from: V3; to: V3 };
  /** The rear of the receiver (the frame target's "rear" anchor; default the butt, then the rear sight). */
  rear?: V3;
  /** Parts a hand grips by contact (grasp.ts); a "handguard" takes the support hand of a long gun. */
  parts?: GripPart[];
}

/** A weapon for the arms: meshes in weapon space, its parts that move in clips, its frames. */
export interface FpGun {
  name: string;
  /** Everything that does not move against the receiver. */
  body: TriMesh;
  /** Moves in a reload (rides the magazine node). */
  magazine?: TriMesh;
  /** The bolt handle or the slide (rides the bolt node). */
  bolt?: TriMesh;
  frames: FpGunFrames;
}

export interface FpCam {
  /** The world's vertical field of view, degrees (what the level is drawn with). */
  fov: number;
  /** The weapon's vertical field of view, degrees (arms and weapon are drawn with it). */
  weaponFov: number;
  near: number;
  aspect: number;
}

export interface FpRig {
  sk: Skeleton;
  /** Arms first, then the weapon's body, magazine and bolt. */
  mesh: TriMesh;
  w: Weights;
  correctives: Corrective[];
  /** Per vertex of the arms: the body vertex it came from (-1 a cap centre). */
  from: Int32Array;
  /** Vertex and triangle ranges: arms [0, armsV), weapon parts after. */
  armsV: number;
  armsT: number;
  parts: { name: string; v0: number; v1: number; t0: number; t1: number }[];
  /** Arm vertices on each side, and those of the cut ring. */
  sideOf: Int8Array;
  ring: number[];
  /** Per arm triangle: the body triangle it came from (-1 a cap). */
  triFrom: Int32Array;
  gun: FpGun;
  camera: FpCam;
  /** The rest eye the arms were moved from (body world). */
  eye: V3;
  scale: number;
  cut: number;
  /** One body per side (that arm alone) for the finger solves. */
  sides: Record<Side, HandBody>;
  /** Bone ids. */
  roots: {
    arm: Record<Side, number>;
    weapon: number;
    magazine: number;
    bolt: number;
  };
  reply: string;
}

/** A pose of the arms rig: angles per bone (a root's angles are its rotation) and each root's head. */
export interface FpPose {
  name: string;
  angles: { x: number; y: number; z: number }[];
  /** Per bone; used for roots: the head's place in view space. */
  at: V3[];
}

/** right, down, forward -> view space. */
export const rdf = (o: readonly number[]): V3 => [-o[0], -o[1], o[2]];

/**
 * Builds the arms rig: both arms cut from the body at `cut` of the upper arm (default 0.5), moved
 * so the rest eye is the origin, scaled about each shoulder by `scale` (default 1), and the weapon
 * joined as three rigid parts on their own nodes.
 */
export function fpRig(
  person: HandBody,
  opts: {
    gun: FpGun;
    eye: V3;
    cut?: number;
    scale?: number;
    camera?: Partial<FpCam>;
  },
): FpRig {
  const cut = opts.cut ?? 0.5;
  const k = opts.scale ?? 1;
  const bsk = person.sk;
  const eye = opts.eye;
  const sides: Side[] = ["L", "R"];
  // the arm chains of the body
  const chain = new Map<number, Side>();
  for (const S of sides) {
    const walk = (i: number) => {
      chain.set(i, S);
      for (const c of bsk.bones[i].children) walk(c);
    };
    walk(boneIndex(bsk, `upper_arm.${S}`, "first-person arms"));
  }
  const shoulder: Record<Side, V3> = {
    L: bsk.bones[boneIndex(bsk, "upper_arm.L", "fp")].head,
    R: bsk.bones[boneIndex(bsk, "upper_arm.R", "fp")].head,
  };
  const move = (p: V3, S: Side): V3 =>
    sub(add(shoulder[S], scl(sub(p, shoulder[S]), k)), eye);
  // keep: mostly on an arm chain and past the cut plane
  const P0 = person.mesh.positions;
  const ownerSide = (v: number): Side | null => {
    const s: Record<Side, number> = { L: 0, R: 0 };
    for (let q = 0; q < INFLUENCES; q++) {
      const b = person.w.joints[v * INFLUENCES + q];
      const c = b >= 0 ? chain.get(b) : undefined;
      if (c) s[c] += person.w.shares[v * INFLUENCES + q];
    }
    return s.L >= 0.5 ? "L" : s.R >= 0.5 ? "R" : null;
  };
  const planes = Object.fromEntries(
    sides.map((S) => {
      const b = bsk.bones[boneIndex(bsk, `upper_arm.${S}`, "fp")];
      return [
        S,
        {
          at: add(b.head, scl(sub(b.tail, b.head), cut)),
          d: norm(sub(b.tail, b.head)),
        },
      ];
    }),
  ) as Record<Side, { at: V3; d: V3 }>;
  const keep = (v: number) => {
    const S = ownerSide(v);
    if (!S) return false;
    const p: V3 = [P0[3 * v], P0[3 * v + 1], P0[3 * v + 2]];
    return dot(sub(p, planes[S].at), planes[S].d) > 0;
  };
  const part: CutPart = cutPart(person.mesh, keep);
  const armsV = part.from.length;
  const armsT = part.triangles.length / 3;
  // which body triangle each kept triangle came from (cutPart keeps them in order, caps after)
  const triFrom = new Int32Array(armsT).fill(-1);
  {
    const T = person.mesh.triangles;
    let n = 0;
    for (let t = 0; t < T.length / 3; t++)
      if (keep(T[3 * t]) && keep(T[3 * t + 1]) && keep(T[3 * t + 2]))
        triFrom[n++] = t;
  }
  // side of each arm vertex (a cap centre: its ring's)
  const sideOf = new Int8Array(armsV);
  for (let i = 0; i < armsV; i++) {
    const v = part.from[i];
    if (v >= 0) sideOf[i] = ownerSide(v) === "L" ? 0 : 1;
  }
  const ringSet = new Set<number>();
  {
    const T = part.triangles;
    for (let t = 0; t < T.length; t += 3)
      for (let q = 0; q < 3; q++)
        if (part.from[T[t + q]] < 0) {
          const a = T[t + ((q + 1) % 3)],
            b = T[t + ((q + 2) % 3)];
          ringSet.add(a);
          ringSet.add(b);
          sideOf[T[t + q]] = sideOf[a];
        }
  }
  // the skeleton: the two arm chains (upper arms as roots), then the weapon's three roots
  const st = skeletonStatement(bsk);
  const bones: BoneSpec[] = [];
  for (const b of st.bones) {
    const i = bsk.byName.get(b.name)!;
    const S = chain.get(i);
    if (!S) continue;
    const isRoot = b.name === `upper_arm.${S}`;
    bones.push({
      ...b,
      parent: isRoot ? null : b.parent,
      head: move(b.head, S),
      tail: move(b.tail, S),
      // a free root turns any way: its limits are the arm solve's business
      ...(isRoot ? { limits: {} } : {}),
    });
  }
  const g = opts.gun;
  const magAt = g.frames.magazine?.at ?? [0, -0.05, 0];
  const boltAt = g.frames.bolt?.at ?? [0, 0, 0];
  bones.push(
    { name: "weapon", parent: null, head: [0, 0, 0], tail: [0, 0.1, 0] },
    {
      name: "weapon_magazine",
      parent: null,
      head: magAt,
      tail: add(magAt, [0, 0.1, 0]),
    },
    {
      name: "weapon_bolt",
      parent: null,
      head: boltAt,
      tail: add(boltAt, [0, 0.1, 0]),
    },
  );
  const sk = buildSkeleton({
    bones,
    ...(st.sockets
      ? {
          sockets: st.sockets
            .filter((s) => chain.has(bsk.byName.get(s.bone) ?? -1))
            .map((s) => {
              const S = chain.get(bsk.byName.get(s.bone)!)!;
              return { ...s, at: move(s.at, S) };
            }),
        }
      : {}),
  }).skeleton;
  // the mesh: arms moved, then the weapon parts
  const partsIn: [string, TriMesh | undefined][] = [
    ["weapon", g.body],
    ["weapon_magazine", g.magazine],
    ["weapon_bolt", g.bolt],
  ];
  let nv = armsV,
    nt = armsT;
  for (const [, m] of partsIn)
    if (m) ((nv += vcount(m)), (nt += m.triangles.length / 3));
  const positions = new Float64Array(nv * 3);
  const triangles = new Uint32Array(nt * 3);
  for (let i = 0; i < armsV; i++) {
    const S: Side = sideOf[i] ? "R" : "L";
    positions.set(
      move(
        [
          part.positions[3 * i],
          part.positions[3 * i + 1],
          part.positions[3 * i + 2],
        ],
        S,
      ),
      3 * i,
    );
  }
  triangles.set(part.triangles);
  const parts: FpRig["parts"] = [];
  let v0 = armsV,
    t0 = armsT;
  for (const [name, m] of partsIn) {
    if (!m) continue;
    positions.set(m.positions, 3 * v0);
    for (let i = 0; i < m.triangles.length; i++)
      triangles[3 * t0 + i] = m.triangles[i] + v0;
    parts.push({
      name,
      v0,
      v1: v0 + vcount(m),
      t0,
      t1: t0 + m.triangles.length / 3,
    });
    v0 += vcount(m);
    t0 += m.triangles.length / 3;
  }
  // weights: by bone name; shares on bones the arms rig does not have go to the upper arm
  const bw = cutWeights(part, person.w, bsk.bones.length);
  const dense = sk.bones.map(() => new Float64Array(nv));
  for (let i = 0; i < armsV; i++) {
    const S: Side = sideOf[i] ? "R" : "L";
    const up = sk.byName.get(`upper_arm.${S}`)!;
    for (let q = 0; q < INFLUENCES; q++) {
      const b = bw.joints[i * INFLUENCES + q];
      if (b < 0) continue;
      const j = sk.byName.get(bsk.bones[b].name) ?? up;
      dense[j][i] += bw.shares[i * INFLUENCES + q];
    }
  }
  for (const p of parts) {
    const j = sk.byName.get(p.name)!;
    for (let v = p.v0; v < p.v1; v++) dense[j][v] = 1;
  }
  const w = packWeights(dense, nv);
  // correctives: those driven by a bone below the upper arm (a root's angles are its place in
  // view, not a bend)
  const correctives: Corrective[] = [];
  for (const c of person.correctives ?? []) {
    const bi = sk.byName.get(c.driver.bone);
    if (bi === undefined || sk.bones[bi].parent < 0) continue;
    const o = cutOffsets(part, c.offsets);
    const out = new Float64Array(nv * 3);
    let moved = 0;
    for (let i = 0; i < armsV; i++) {
      for (let q = 0; q < 3; q++) out[3 * i + q] = o[3 * i + q] * k;
      if (o[3 * i] || o[3 * i + 1] || o[3 * i + 2]) moved++;
    }
    if (moved) correctives.push({ ...c, offsets: out, vertices: moved });
  }
  const mesh = { positions, triangles };
  // one body per side for the finger solves (that arm alone, same skeleton)
  const sideBody = (s: number): HandBody => {
    const sp = cutPart(
      {
        positions: positions.subarray(0, armsV * 3),
        triangles: part.triangles,
      },
      (v) => sideOf[v] === s,
    );
    const sw = cutWeights(sp, w, sk.bones.length);
    const sc = correctives.map((c) => ({
      ...c,
      offsets: cutOffsets(sp, c.offsets),
    }));
    return {
      mesh: { positions: sp.positions, triangles: sp.triangles },
      sk,
      w: sw,
      correctives: sc,
    };
  };
  const camera: FpCam = {
    fov: opts.camera?.fov ?? 60,
    weaponFov: opts.camera?.weaponFov ?? 50,
    near: opts.camera?.near ?? 0.02,
    aspect: opts.camera?.aspect ?? 16 / 9,
  };
  const bi = (n: string) => boneIndex(sk, n, "fp rig");
  return {
    sk,
    mesh,
    w,
    correctives,
    from: part.from,
    armsV,
    armsT,
    parts,
    sideOf,
    // the cut ring: the closed loops on a cut plane (a worn piece's own openings, closed too, are
    // not the cut)
    ring: [...ringSet].filter((v) => {
      const o = part.from[v];
      if (o < 0) return false;
      const p: V3 = [P0[3 * o], P0[3 * o + 1], P0[3 * o + 2]];
      const S: Side = sideOf[v] ? "R" : "L";
      return Math.abs(dot(sub(p, planes[S].at), planes[S].d)) < 0.02;
    }),
    triFrom,
    gun: g,
    camera,
    eye,
    scale: k,
    cut,
    sides: { L: sideBody(0), R: sideBody(1) },
    roots: {
      arm: { L: bi("upper_arm.L"), R: bi("upper_arm.R") },
      weapon: bi("weapon"),
      magazine: bi("weapon_magazine"),
      bolt: bi("weapon_bolt"),
    },
    reply: `first-person arms rig: ${armsV} arm vertices, ${armsT} triangles (cut at ${Math.round(cut * 100)} % of each upper arm, ${part.loops.length} cuts closed), arms scaled ${k} about the shoulder; ${sk.bones.length} bones (upper_arm.L, upper_arm.R, weapon, weapon_magazine, weapon_bolt are free roots in view space); ${correctives.length} correctives carried; weapon "${g.name}" ${parts.map((p) => `${p.name} ${p.t1 - p.t0} tris`).join(", ")}; camera world fov ${camera.fov}, weapon fov ${camera.weaponFov} degrees (vertical), near ${camera.near} m`,
  };
}

// ------------------------------------------------------------------ posing

/** The rest pose: every root at its rest head. */
export function fpRest(rig: FpRig, name = "rest"): FpPose {
  return {
    name,
    angles: rig.sk.bones.map(() => ({ x: 0, y: 0, z: 0 })),
    at: rig.sk.bones.map((b) => [...b.head] as V3),
  };
}

export function clonePose(p: FpPose, name = p.name): FpPose {
  return {
    name,
    angles: p.angles.map((a) => ({ ...a })),
    at: p.at.map((a) => [...a] as V3),
  };
}

const rootOf = (sk: Skeleton, i: number): number => {
  while (sk.bones[i].parent >= 0) i = sk.bones[i].parent;
  return i;
};

/** The posed frames: each root at its stated head, the rest by angles. */
export function fpForward(rig: FpRig, pose: FpPose): Posed {
  const world = fpBase(rig, pose).world;
  return { world, skin: skinOf(rig.sk, world) };
}

/**
 * Test only: when `full` is set, fpForwardMoved and fpSkinAt run the whole recomputation (the
 * reference path the differential test compares against).
 */
export const FP_REFERENCE = { full: false };

/** World frames of a pose before (raw) and after the roots are moved to their stated heads. */
export interface FpBase {
  raw: Rigid[];
  world: Rigid[];
}

const placeRoot = (rig: FpRig, pose: FpPose, i: number, wr: Rigid): Rigid => {
  const sk = rig.sk;
  const r = rootOf(sk, i);
  const d = sub(pose.at[r], sk.bones[r].rest.t);
  return { q: wr.q, t: add(wr.t, d) };
};

/** The posed frames of a pose, kept for fpForwardMoved. */
export function fpBase(rig: FpRig, pose: FpPose): FpBase {
  const raw = forwardWorld(rig.sk, {
    name: pose.name,
    angles: pose.angles,
    root: [0, 0, 0],
  });
  return { raw, world: raw.map((wr, i) => placeRoot(rig, pose, i, wr)) };
}

/**
 * The posed world frames after only the angles of `moved` changed since `base` (no root moved):
 * the same bits as fpForward(rig, pose).world, computing only the bones that move.
 */
export function fpForwardMoved(
  rig: FpRig,
  pose: FpPose,
  base: FpBase,
  moved: readonly number[],
): FpBase {
  if (FP_REFERENCE.full) return fpBase(rig, pose);
  const p = { name: pose.name, angles: pose.angles, root: [0, 0, 0] as V3 };
  const raw = forwardWorldMoved(rig.sk, p, base.raw, moved);
  const world = base.world.slice();
  for (const i of affectedBones(rig.sk, moved))
    world[i] = placeRoot(rig, pose, i, raw[i]);
  return { raw, world };
}

/** A pose's frames packed for the search kernel (pose.ts packFrames layout). */
export interface FpPacked {
  raw: Float64Array;
  world: Float64Array;
  /** Per bone: its root's move to the stated head (placeRoot's d). */
  d: Float64Array;
}

/** The frames of `base` packed, to be moved in place by fpForwardPacked. */
export function fpPack(rig: FpRig, pose: FpPose, base: FpBase): FpPacked {
  const sk = rig.sk;
  const n = sk.bones.length;
  const d = new Float64Array(3 * n);
  for (let i = 0; i < n; i++) {
    const r = rootOf(sk, i);
    d.set(sub(pose.at[r], sk.bones[r].rest.t), 3 * i);
  }
  return { raw: packFrames(base.raw), world: packFrames(base.world), d };
}

/**
 * fpForwardMoved on packed frames, in place: the bones `moved` affects are posed again (the others
 * keep the frames `pk` was packed from). Same bits as fpForwardMoved.
 */
export function fpForwardPacked(
  rig: FpRig,
  pose: FpPose,
  pk: FpPacked,
  moved: readonly number[],
): void {
  const aff = forwardPackedMoved(rig.sk, pose.angles, pk.raw, moved);
  const { raw, world, d } = pk;
  for (let n = 0; n < aff.length; n++) {
    const o = 7 * aff[n],
      k = 3 * aff[n];
    world[o] = raw[o];
    world[o + 1] = raw[o + 1];
    world[o + 2] = raw[o + 2];
    world[o + 3] = raw[o + 3];
    world[o + 4] = raw[o + 4] + d[k];
    world[o + 5] = raw[o + 5] + d[k + 1];
    world[o + 6] = raw[o + 6] + d[k + 2];
  }
}

let oneRaw = new Float64Array(0);
/**
 * fpForward(rig, pose).world[i] alone: bone i's chain posed on packed frames, the same bits.
 */
export function fpWorldOf(rig: FpRig, pose: FpPose, i: number): Rigid {
  if (FP_REFERENCE.full) return fpForward(rig, pose).world[i];
  const sk = rig.sk;
  if (oneRaw.length < 7 * sk.bones.length)
    oneRaw = new Float64Array(7 * sk.bones.length);
  const o = forwardPackedBone(sk, pose.angles, oneRaw, i);
  const r = rootOf(sk, i);
  const d = sub(pose.at[r], sk.bones[r].rest.t);
  const R = oneRaw;
  return {
    q: [R[o], R[o + 1], R[o + 2], R[o + 3]],
    t: [R[o + 4] + d[0], R[o + 5] + d[1], R[o + 6] + d[2]],
  };
}

/** A root's world placement set (rotation and head). */
export function setRoot(
  rig: FpRig,
  pose: FpPose,
  i: number,
  q: Quat,
  at: V3,
): void {
  pose.angles[i] = anglesOfQ(qMul(qConj(rig.sk.bones[i].rest.q), q));
  pose.at[i] = [...at] as V3;
}

/** The rig's mesh in a pose (correctives, then linear blend: what a file plays). */
export function fpSkin(rig: FpRig, pose: FpPose): Float64Array {
  const cw = correctiveWeights(
    rig.sk,
    { name: pose.name, angles: pose.angles, root: [0, 0, 0] },
    rig.correctives,
  );
  return skinLinear(
    withCorrectives(rig.mesh.positions, rig.correctives, cw),
    rig.w,
    fpForward(rig, pose),
  );
}

/**
 * fpSkin for the listed vertices only (the hand's, in the grip search): the same bits at those
 * vertices; the others are 0.
 */
export function fpSkinAt(
  rig: FpRig,
  pose: FpPose,
  verts: Iterable<number>,
): Float64Array {
  if (FP_REFERENCE.full) return fpSkin(rig, pose);
  const cw = correctiveWeights(
    rig.sk,
    { name: pose.name, angles: pose.angles, root: [0, 0, 0] },
    rig.correctives,
  );
  return skinCorrectedAt(
    rig.mesh.positions,
    rig.correctives,
    cw,
    rig.w,
    fpForward(rig, pose),
    verts,
  );
}

/** For grip.ts calls on one side's body: a body pose with that arm's root moved into place. */
const sidePose = (rig: FpRig, pose: FpPose, S: Side): Pose => {
  const r = rig.roots.arm[S];
  return {
    name: pose.name,
    angles: pose.angles,
    root: sub(pose.at[r], rig.sk.bones[r].rest.t),
  };
};

// ------------------------------------------------------------------ weapon placement

/** Where the weapon sits in view: an anchor point at right, down, forward, turned and canted. */
export interface FpPlace {
  /** "grip" (the grip frame's centre, default) or "sight" (the rear sight). */
  anchor?: "grip" | "sight";
  offset: [number, number, number];
  /** Muzzle turned in toward the frame's centre, degrees. */
  yaw?: number;
  /** Muzzle raised (negative lowers it), degrees. */
  pitch?: number;
  /** Top canted in toward the centre, degrees. */
  roll?: number;
}

/** The weapon's rigid placement in view space (right-handed firing unless stated). */
export function placeGun(g: FpGun, w: FpPlace, hand: Side = "R"): Rigid {
  const fr = g.frames;
  const bore = norm(
    fr.sight
      ? sub(fr.sight.front, fr.sight.rear)
      : (fr.fore?.axis ?? [0, 0, 1]),
  );
  const upO = norm(perp([0, 1, 0], bore));
  const s = hand === "R" ? 1 : -1;
  // the frame's right is -X: a right-hand weapon's muzzle turns left (+X), i.e. about +Y by +yaw
  let q = alignRotation(bore, upO, [0, 0, 1], [0, 1, 0]);
  const yaw = qAxis([0, 1, 0], s * (w.yaw ?? 0) * DEG);
  const pitch = qAxis([1, 0, 0], -(w.pitch ?? 0) * DEG);
  q = qMul(yaw, qMul(pitch, q));
  const b = qRot(q, bore);
  // canted in: the top toward the centre (for a right hand: toward +X), about the bore
  const roll = qAxis(b, -s * (w.roll ?? 0) * DEG);
  q = qNorm(qMul(roll, q));
  const anchor = w.anchor === "sight" && fr.sight ? fr.sight.rear : fr.grip.at;
  const at = rdf([s * w.offset[0], w.offset[1], w.offset[2]]);
  return { q, t: sub(at, qRot(q, anchor)) };
}

/** Puts the weapon and its moving parts at a placement; magazine and bolt offsets in weapon space. */
export function setGun(
  rig: FpRig,
  pose: FpPose,
  place: Rigid,
  opts: { magazine?: Rigid; bolt?: number } = {},
): void {
  const fr = rig.gun.frames;
  setRoot(rig, pose, rig.roots.weapon, place.q, place.t);
  const magRest = rig.sk.bones[rig.roots.magazine].rest.t;
  const m = opts.magazine ?? { q: [0, 0, 0, 1], t: [0, 0, 0] };
  // the magazine's own placement in weapon space: about its seat
  const mq = qMul(place.q, m.q);
  setRoot(rig, pose, rig.roots.magazine, mq, rApply(place, add(magRest, m.t)));
  const boltRest = rig.sk.bones[rig.roots.bolt].rest.t;
  const pull = fr.bolt ? scl(fr.bolt.pull, opts.bolt ?? 0) : [0, 0, 0];
  setRoot(
    rig,
    pose,
    rig.roots.bolt,
    place.q,
    rApply(place, add(boltRest, pull as V3)),
  );
}

// ------------------------------------------------------------------ hand targets

export interface HandGoal {
  side: Side;
  /** Hand bone's world rotation and the palm point's world place. */
  q: Quat;
  palm: V3;
  /** The palm point in the hand bone's frame. */
  local: V3;
  /** Turns the goal may take to free the wrist: about `axis` through `pivot`, up to `range` degrees either way. */
  turns?: {
    name: string;
    axis: V3;
    pivot: V3;
    range: number;
    slide?: boolean;
  }[];
  /** A point the index pad must reach (the trigger, world): its miss is part of the arm's cost. */
  trigger?: V3;
}

/** A goal turned by its allowed turns (degrees, one per turn). */
export function turnGoal(g: HandGoal, by: number[]): HandGoal {
  let q = g.q,
    palm = g.palm;
  (g.turns ?? []).forEach((t, k) => {
    if (!by[k]) return;
    if (t.slide) {
      palm = add(palm, scl(norm(t.axis), by[k] / 1000));
      return;
    }
    const R = qAxis(norm(t.axis), by[k] * DEG);
    palm = add(t.pivot, qRot(R, sub(palm, t.pivot)));
    q = qNorm(qMul(R, q));
  });
  return { ...g, q, palm, turns: [] };
}

/** The palm point and the line across the palm in a hand bone's frame (from the grip socket). */
function palmFrame(rig: FpRig, S: Side): { at: V3; across: V3 } {
  const sk = rig.sk;
  const hi = boneIndex(sk, `hand.${S}`, "fp");
  const sock = sk.sockets.find((s) => s.name === `grip.${S}`);
  const palmN: V3 = [0, 0, 1];
  return {
    at: sock
      ? sub(sock.local, scl(palmN, 0.025))
      : [0, sk.bones[hi].length * 0.6, 0],
    across: sock?.axis ? norm(perp(sock.axis, palmN)) : [1, 0, 0],
  };
}

/** A hand goal from a palm point, the way the palm faces and the line across it (world). */
export function handGoal(
  rig: FpRig,
  S: Side,
  palm: V3,
  facing: V3,
  across: V3,
): HandGoal {
  const pf = palmFrame(rig, S);
  return {
    side: S,
    q: alignRotation([0, 0, 1], pf.across, norm(facing), norm(across)),
    palm,
    local: pf.at,
  };
}

export type GripRole = "firing" | "support" | "wrap" | "magwell";

/**
 * The hand goals on a placed weapon: the firing hand on the grip (web high on the back of the
 * grip), the support hand under the fore-end (a long gun), round the firing hand (a pistol, "wrap")
 * or on the magazine well ("magwell").
 */
export function gripGoals(
  rig: FpRig,
  place: Rigid,
  hand: Side = "R",
  support: GripRole | "none" = "support",
): HandGoal[] {
  const fr = rig.gun.frames;
  const toW = (p: V3) => rApply(place, p);
  const dirW = (p: V3) => qRot(place.q, p);
  const depth = unionDepth(gunObject(rig, place));
  const F = hand,
    Sd: Side = F === "R" ? "L" : "R";
  const sF = F === "R" ? -1 : 1;
  const gAt = toW(fr.grip.at),
    gAx = norm(dirW(fr.grip.axis)),
    gFr = norm(perp(dirW(fr.grip.front), gAx));
  const sideF0 = norm(scl(cross(gAx, gFr), F === "R" ? 1 : -1));
  const right = qRot(place.q, [sF, 0, 0]);
  const fixSide = dot(sideF0, right) < 0 ? scl(sideF0, -1) : sideF0;
  const half = surfaceAlong(depth, gAt, fixSide);
  const firingPalm = add(
    add(gAt, scl(fixSide, half + 0.006)),
    add(scl(gFr, -0.024), scl(gAx, 0.012)),
  );
  const out = [
    {
      ...handGoal(rig, F, firingPalm, scl(fixSide, -1), gAx),
      turns: [
        { name: "grip roll", axis: gAx, pivot: gAt, range: 12 },
        { name: "grip pitch", axis: fixSide, pivot: firingPalm, range: 12 },
        {
          name: "slide up the grip (mm)",
          axis: gAx,
          pivot: gAt,
          range: 15,
          slide: true,
        },
        {
          name: "slide forward (mm)",
          axis: gFr,
          pivot: gAt,
          range: 30,
          slide: true,
        },
      ],
      ...(fr.trigger ? { trigger: toW(fr.trigger) } : {}),
    },
  ];
  if (support === "support" && fr.fore) {
    const fAt = toW(fr.fore.at),
      fAx = norm(dirW(fr.fore.axis));
    // under the fore-end, turned a little toward the support side so the fingers wrap the far side
    const down0 = norm(perp(qRot(place.q, [0, -1, 0]), fAx));
    const out1 = norm(perp(qRot(place.q, [-sF, 0, 0]), fAx));
    const down = norm(add(down0, scl(out1, 0.15)));
    const r = surfaceAlong(depth, fAt, down);
    const palm = add(fAt, scl(down, r + 0.008));
    out.push({
      ...handGoal(rig, Sd, palm, scl(down, -1), fAx),
      turns: [
        { name: "round the fore-end", axis: fAx, pivot: fAt, range: 30 },
        // past about 30 degrees of spin the fingers lie along the fore-end instead of round it
        { name: "spin", axis: down, pivot: palm, range: 30 },
        {
          name: "slide along the fore-end (mm)",
          axis: fAx,
          pivot: fAt,
          range: 30,
          slide: true,
        },
      ],
    });
  } else if (support === "magwell" && fr.magazine) {
    const mAt = toW(fr.magazine.at);
    const side = qRot(place.q, [-sF, 0, 0]);
    const r = surfaceAlong(depth, mAt, side);
    const palm = add(mAt, scl(side, r + 0.008));
    out.push({
      ...handGoal(rig, Sd, palm, scl(side, -1), norm(dirW([0, 0.3, 1]))),
      turns: [{ name: "spin", axis: side, pivot: palm, range: 50 }],
    });
  } else if (support === "wrap" || (support === "support" && !fr.fore)) {
    const sideS = scl(fixSide, -1);
    const palm = add(add(gAt, scl(sideS, half + 0.045)), scl(gAx, -0.02));
    out.push({
      ...handGoal(rig, Sd, palm, fixSide, norm(add(gFr, scl(gAx, 0.6)))),
      turns: [
        { name: "spin", axis: fixSide, pivot: palm, range: 40 },
        {
          name: "slide down the grip (mm)",
          axis: gAx,
          pivot: palm,
          range: 15,
          slide: true,
        },
      ],
    });
  }
  return out;
}

/** The weapon's mesh at a placement, as a grip object. */
export function gunObject(rig: FpRig, place: Rigid, pose?: FpPose): GripObject {
  const n = rig.mesh.positions.length / 3 - rig.armsV;
  const P = new Float64Array(n * 3);
  const posed = pose ? fpForward(rig, pose) : null;
  for (const p of rig.parts) {
    const j = rig.sk.byName.get(p.name)!;
    for (let v = p.v0; v < p.v1; v++) {
      const r: V3 = [
        rig.mesh.positions[3 * v],
        rig.mesh.positions[3 * v + 1],
        rig.mesh.positions[3 * v + 2],
      ];
      P.set(
        posed ? rApply(posed.skin[j], r) : rApply(place, r),
        3 * (v - rig.armsV),
      );
    }
  }
  const T = Uint32Array.from(rig.mesh.triangles)
    .subarray(rig.armsT * 3)
    .map((x) => x - rig.armsV);
  return { kind: "mesh", name: rig.gun.name, positions: P, triangles: T };
}

// ------------------------------------------------------------------ the arm solve

/** The wrist's comfortable range: flex/extend (x) and deviation (z), degrees. */
export const WRIST_COMFORT = {
  x: [-45, 50] as [number, number],
  z: [-12, 22] as [number, number],
};

export interface ArmAim {
  /** Where the elbow should be (view space): the forearm points from the wrist toward it. */
  elbow: V3;
  /** Where the shoulder should be (view space): the upper arm runs from the elbow toward it. */
  shoulder: V3;
  /** How far the forearm may turn away from the elbow target to keep the wrist comfortable, degrees (default 55). */
  cone?: number;
  /** A previous forearm direction to stay near (clips), and the goal turns used then. */
  prev?: V3;
  prevTurns?: number[];
  /** How hard the palm keeps to its goal against wrist comfort (default 1; clips hold with 2). */
  hold?: number;
}

export interface ArmResult {
  /** Palm point off its goal, mm, and the hand's turn off its goal, degrees. */
  mm: number;
  degrees: number;
  /** Wrist angles (x flex, z deviation) and the forearm's pronation share, degrees. */
  wrist: { x: number; y: number; z: number };
  pronation: { forearm: number; hand: number };
  elbowAngle: number;
  /** The forearm direction used (wrist to elbow, view space) and its turn from the target. */
  dir: V3;
  turned: number;
}

const lengthsOf = (rig: FpRig, S: Side) => {
  const sk = rig.sk;
  const u = sk.bones[boneIndex(sk, `upper_arm.${S}`, "fp")];
  const f = sk.bones[boneIndex(sk, `forearm.${S}`, "fp")];
  const h = sk.bones[boneIndex(sk, `hand.${S}`, "fp")];
  return { Lu: dist(u.head, f.head), Ll: dist(f.head, h.head) };
};

/** One evaluation: the arm set from a forearm direction (wrist to elbow); returns the angles. */
function armFrom(
  rig: FpRig,
  pose: FpPose,
  goal: HandGoal,
  aim: ArmAim,
  d: V3,
): { cost: number; r: ArmResult } {
  const sk = rig.sk;
  const S = goal.side;
  const ui = rig.roots.arm[S];
  const fi = boneIndex(sk, `forearm.${S}`, "fp");
  const ti = sk.byName.get(`forearm_twist.${S}`);
  const hi = boneIndex(sk, `hand.${S}`, "fp");
  const { Lu, Ll } = lengthsOf(rig, S);
  const W = sub(goal.palm, qRot(goal.q, goal.local));
  const E = add(W, scl(d, Ll));
  const Sh = add(E, scl(norm(sub(aim.shoulder, E)), Lu));
  // the upper arm: its Y along shoulder -> elbow; its twist so the forearm's hinge is square to the
  // arm's plane and a positive bend carries the forearm to the wrist
  const bu = sk.bones[ui];
  const bf = sk.bones[fi];
  const Yu = norm(sub(E, Sh));
  const D = norm(sub(W, E));
  const restY = qRot(bu.rest.q, [0, 1, 0]);
  const q0 = qMul(qFromTo(restY, Yu), bu.rest.q);
  // forearm frame at zero angles, relative to the upper arm
  const rel = qMul(qConj(bu.rest.q), bf.rest.q);
  const X0 = qRot(qMul(q0, rel), [1, 0, 0]);
  const Xpar = scl(Yu, dot(X0, Yu));
  const Xperp = sub(X0, Xpar);
  const A = dot(Xperp, D),
    B = dot(cross(Yu, Xperp), D),
    C = dot(Xpar, D);
  const R = Math.hypot(A, B);
  const base = Math.atan2(B, A);
  const cands: number[] = [];
  if (R > 1e-9) {
    const c = Math.max(-1, Math.min(1, -C / R));
    const a = Math.acos(c);
    cands.push(base + a, base - a);
  } else cands.push(0);
  let best: { q: Quat; bend: number } | null = null;
  for (const th of cands) {
    const qu = qMul(qAxis(Yu, th), q0);
    const qf0 = qMul(qu, rel);
    const Xf = qRot(qf0, [1, 0, 0]);
    const Yf = qRot(qf0, [0, 1, 0]);
    const bend = Math.atan2(dot(cross(Yf, D), Xf), dot(Yf, D)) / DEG;
    const score = bend >= -1 && bend <= 160 ? 0 : 1;
    if (!best || score < (best.bend >= -1 && best.bend <= 160 ? 0 : 1))
      best = { q: qu, bend };
  }
  setRoot(rig, pose, ui, best!.q, Sh);
  const fl = bf.limits.x ?? [0, 150];
  pose.angles[fi] = {
    x: Math.max(fl[0], Math.min(fl[1], best!.bend)),
    y: 0,
    z: 0,
  };
  if (ti !== undefined) pose.angles[ti] = { x: 0, y: 0, z: 0 };
  // the hand: its local angles for the goal rotation, the twist (pronation) shared with the forearm
  const handLocal = () => {
    for (let it = 0; it < 3; it++) {
      const C2 = fpWorldOf(rig, pose, hi).q;
      pose.angles[hi] = anglesOfQ(
        qNorm(qMul(qOfAngles(pose.angles[hi]), qMul(qConj(C2), goal.q))),
      );
    }
  };
  pose.angles[hi] = { x: 0, y: 0, z: 0 };
  handLocal();
  const hl = sk.bones[hi].limits;
  const yl = hl.y ?? [-90, 90];
  // past 70 degrees of hand twist the forearm takes the rest of the pronation
  const over =
    Math.abs(pose.angles[hi].y) > 70
      ? pose.angles[hi].y - Math.sign(pose.angles[hi].y) * 70
      : 0;
  if (over) {
    const fyl = bf.limits.y ?? [-90, 90];
    pose.angles[fi].y = Math.max(fyl[0], Math.min(fyl[1], over));
    handLocal();
  }
  const a = pose.angles[hi];
  // wrist comfort excess, degrees
  const ex = (v: number, r: [number, number]) =>
    Math.max(0, r[0] - v, v - r[1]);
  const wristEx =
    ex(a.x, WRIST_COMFORT.x) +
    ex(a.z, WRIST_COMFORT.z) +
    ex(a.y, [yl[0] * 0.85, yl[1] * 0.85]);
  // hold inside the limits
  for (const ax of ["x", "y", "z"] as const) {
    const l = hl[ax];
    if (l) a[ax] = Math.max(l[0], Math.min(l[1], a[ax]));
  }
  const Hw = fpWorldOf(rig, pose, hi);
  const mm = dist(rApply(Hw, goal.local), goal.palm) * 1000;
  const qe = qMul(goal.q, qConj(Hw.q));
  const degrees = (2 * Math.acos(Math.min(1, Math.abs(qe[3])))) / DEG;
  const d0 = norm(sub(aim.elbow, W));
  const turned = Math.acos(Math.max(-1, Math.min(1, dot(d, d0)))) / DEG;
  const prevT = aim.prev
    ? Math.acos(Math.max(-1, Math.min(1, dot(d, aim.prev)))) / DEG
    : 0;
  const bendEx = Math.max(0, best!.bend - fl[1], fl[0] - best!.bend);
  const bendPref = Math.max(0, 20 - best!.bend, best!.bend - 120);
  // the forearm stays clear of the camera (it would fill the frame): its nearest point to the eye
  const seg = sub(E, W);
  const sAt = Math.max(
    0,
    Math.min(1, -dot(W, seg) / Math.max(1e-9, dot(seg, seg))),
  );
  const near = len(add(W, scl(seg, sAt)));
  const seg2 = sub(Sh, E);
  const s2 = Math.max(
    0,
    Math.min(1, -dot(E, seg2) / Math.max(1e-9, dot(seg2, seg2))),
  );
  const near2 = len(add(E, scl(seg2, s2)));
  const nearCost = (Math.max(0, 0.2 - near) + Math.max(0, 0.16 - near2)) * 3000;
  let padMiss = 0;
  if (goal.trigger) {
    const local = qRot(qConj(Hw.q), sub(goal.trigger, Hw.t));
    padMiss = Infinity;
    for (const q of indexPads(rig.sides[S], S))
      padMiss = Math.min(padMiss, dist(q.pad, local));
    padMiss *= 1000;
  }
  const cost =
    wristEx * 4 +
    mm * 10 * (aim.hold ?? 1) +
    degrees * 5 * (aim.hold ?? 1) +
    turned * 0.6 +
    prevT * 2 +
    bendEx * 5 +
    bendPref * 1.5 +
    padMiss * 2 +
    nearCost;
  return {
    cost,
    r: {
      mm,
      degrees,
      wrist: { ...a },
      pronation: { forearm: pose.angles[fi].y, hand: a.y },
      elbowAngle: pose.angles[fi].x,
      dir: d,
      turned,
    },
  };
}

function qFromTo(a: V3, b: V3): Quat {
  const d = dot(a, b);
  if (d < -0.999999) {
    const ax = norm(
      Math.abs(a[0]) < 0.9 ? cross(a, [1, 0, 0]) : cross(a, [0, 1, 0]),
    );
    return qAxis(ax, Math.PI);
  }
  const c = cross(a, b);
  return qNorm([c[0], c[1], c[2], 1 + d]);
}

/**
 * Places one arm on its hand goal: the goal's allowed turns (grip roll, round the fore-end, spin)
 * and the forearm direction are searched together, the direction in a cone round the elbow target,
 * so the wrist stays inside its comfortable range (WRIST_COMFORT) and the elbow bends between 20
 * and 120 degrees; the elbow is put at the forearm's length from the wrist and the shoulder at the
 * upper arm's length from the elbow toward the shoulder target.
 */
export function solveArm(
  rig: FpRig,
  pose: FpPose,
  goal0: HandGoal,
  aim: ArmAim,
): ArmResult & { turned: number; goal: HandGoal; turns: number[] } {
  const turns = goal0.turns ?? [];
  const cone = (aim.cone ?? 60) * DEG;
  const frameOf = (g: HandGoal) => {
    const W = sub(g.palm, qRot(g.q, g.local));
    const d0 = norm(sub(aim.elbow, W));
    const u1 = norm(perp(Math.abs(d0[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], d0));
    return { d0, u1, u2: cross(d0, u1) };
  };
  const evalAt = (tu: number[], t: number, p: number) => {
    const g = turnGoal(goal0, tu);
    const f = frameOf(g);
    const d = norm(
      add(
        scl(f.d0, Math.cos(t)),
        add(
          scl(f.u1, Math.sin(t) * Math.cos(p)),
          scl(f.u2, Math.sin(t) * Math.sin(p)),
        ),
      ),
    );
    const e = armFrom(rig, pose, g, aim, d);
    const turnCost = tu.reduce((s, x) => s + Math.abs(x), 0) * 0.08;
    return { cost: e.cost + turnCost, tu, t, p, g, r: e.r };
  };
  type Try = ReturnType<typeof evalAt>;
  const search = (tu: number[], fine: boolean): Try => {
    let best = evalAt(tu, 0, 0);
    const tryAt = (t: number, p: number) => {
      const e = evalAt(tu, Math.max(0, Math.min(cone, t)), p);
      if (e.cost < best.cost) best = e;
    };
    if (aim.prev) {
      const f = frameOf(turnGoal(goal0, tu));
      tryAt(
        Math.acos(Math.max(-1, Math.min(1, dot(aim.prev, f.d0)))),
        Math.atan2(dot(aim.prev, f.u2), dot(aim.prev, f.u1)),
      );
    }
    const rings = fine ? 4 : 2;
    for (let i = 1; i <= rings; i++)
      for (let j = 0; j < (fine ? 12 : 8); j++)
        tryAt((cone * i) / rings, (j * 2 * Math.PI) / (fine ? 12 : 8));
    let dt = cone / (fine ? 8 : 4),
      dp = Math.PI / (fine ? 12 : 8);
    for (let round = 0; round < (fine ? 6 : 3); round++) {
      const b = best;
      for (const [a, c] of [
        [dt, 0],
        [-dt, 0],
        [0, dp],
        [0, -dp],
      ])
        tryAt(b.t + a, b.p + c);
      dt /= 2;
      dp /= 2;
    }
    return best;
  };
  // the turns on a coarse grid, then the best refined together with the direction
  const grids = turns.map((t, k) =>
    (turns.length <= 2 ? [-1, -0.5, 0, 0.5, 1] : k < 2 ? [-1, 0, 1] : [0]).map(
      (s) => s * t.range,
    ),
  );
  let best: Try | null = null;
  const combos: number[][] = [[]];
  for (const g of grids) {
    const next: number[][] = [];
    for (const c of combos) for (const x of g) next.push([...c, x]);
    combos.splice(0, combos.length, ...next);
  }
  if (aim.prev && aim.prevTurns?.length === turns.length)
    combos.push(aim.prevTurns);
  for (const tu of combos) {
    const e = search(tu, false);
    if (!best || e.cost < best.cost) best = e;
  }
  let b = search(best!.tu, true);
  let steps = turns.map((t) => t.range / 4);
  for (let round = 0; round < 4 && turns.length; round++) {
    for (let k = 0; k < turns.length; k++)
      for (const s of [-1, 1]) {
        const tu = [...b.tu];
        tu[k] = Math.max(
          -turns[k].range,
          Math.min(turns[k].range, tu[k] + s * steps[k]),
        );
        const e = search(tu, false);
        if (e.cost < b.cost) b = e;
      }
    steps = steps.map((x) => x / 2);
  }
  b = search(b.tu, true);
  const fin = evalAt(b.tu, b.t, b.p);
  return { ...fin.r, goal: fin.g, turns: b.tu };
}
// ------------------------------------------------------------------ fingers

export interface FingerReport {
  trigger?: number;
  contacts: number;
}

/**
 * Closes the fingers on the weapon (grip.ts's grip code on each arm alone): firing hand round the
 * grip, its index on the trigger ("on") or along the frame; the support hand round the fore-end or
 * the firing hand; thumbs last (a pistol's firing thumb onto the support hand, side by side).
 */
export function closeHands(
  rig: FpRig,
  pose: FpPose,
  opts: {
    hand?: Side;
    support?: GripRole | "none";
    trigger?: "on" | "along";
    gun?: GripObject;
    /** Sides whose fingers are already set (a grasp): left as they are. */
    keep?: Side[];
  } = {},
): FingerReport {
  const keep = new Set(opts.keep ?? []);
  const F = opts.hand ?? "R",
    Sd: Side = F === "R" ? "L" : "R";
  const sup = opts.support ?? "support";
  const posed = fpForward(rig, pose);
  const place = posed.world[rig.roots.weapon];
  const obj = opts.gun ?? gunObject(rig, place, pose);
  // the depth as data on scalars (the packed trigger search), and on a tuple: the same bits
  const depth3 = unionDepth3(unionData(obj));
  const depth = (q: V3) => depth3(q[0], q[1], q[2]);
  const fr = rig.gun.frames;
  const copyFingers = (src: Pose, S: Side) => {
    const hs = handShape(rig.sides[S], S);
    for (const b of [...hs.thumb, ...hs.fingers.flat()])
      pose.angles[b] = { ...src.angles[b] };
  };
  // fingers start open
  for (const S of ["L", "R"] as Side[]) {
    if (keep.has(S)) continue;
    const hs = handShape(rig.sides[S], S);
    for (const b of [...hs.thumb, ...hs.fingers.flat()])
      pose.angles[b] = { x: 0, y: 0, z: 0 };
  }
  let contacts = 0;
  // fingers that touch something, per side (0 index .. 3 little); the rest take a relaxed curl
  const order = ["index", "middle", "ring", "little"];
  const touched: Record<Side, Set<number>> = { L: new Set(), R: new Set() };
  const mark = (S: Side, cs: { finger: string }[]) => {
    for (const c of cs)
      if (order.includes(c.finger)) touched[S].add(order.indexOf(c.finger));
  };
  const hF = rig.sides[F];
  let trig: number | undefined;
  const pistolTwo = sup === "wrap" || (sup === "support" && !fr.fore);
  if (!keep.has(F)) {
    let p = sidePose(rig, pose, F);
    const fc = closeFingers(hF, p, F, {
      fingers: ["middle", "ring", "little"],
      object: obj,
    });
    p = fc.pose;
    contacts += fc.contacts.length;
    mark(F, fc.contacts);
    if (opts.trigger !== "along" && fr.trigger) {
      const r = triggerOn(hF, p, F, rApply(place, fr.trigger), depth);
      p = r.pose;
      trig = r.mm;
      touched[F].add(0);
    } else {
      const c = closeFingers(hF, p, F, {
        fingers: ["index"],
        object: obj,
        amount: { index: 0.25 },
      });
      p = c.pose;
    }
    if (!pistolTwo) {
      const t = closeThumb(hF, p, F, { object: obj });
      p = t.pose;
    }
    copyFingers(p, F);
  } else for (let f = 0; f < 4; f++) touched[F].add(f);
  if (sup !== "none") {
    const hS = rig.sides[Sd];
    // a hand closing over the other: the weapon joined with that hand's skin
    const withHand = (S: Side): GripObject => {
      const P = fpSkin(rig, pose);
      const pos: number[] = Array.from(
        obj.kind === "mesh" ? obj.positions : [],
      );
      const tri: number[] = Array.from(
        obj.kind === "mesh" ? obj.triangles : [],
      );
      const hs = handShape(rig.sides[S], S);
      const own = new Set([hs.hand, ...hs.thumb, ...hs.fingers.flat()]);
      const map = new Map<number, number>();
      const T = rig.mesh.triangles;
      const isOwn = (v: number) => {
        if (v >= rig.armsV) return false;
        let s = 0;
        for (let q = 0; q < INFLUENCES; q++)
          if (own.has(rig.w.joints[v * INFLUENCES + q]))
            s += rig.w.shares[v * INFLUENCES + q];
        return s >= 0.5;
      };
      for (let t = 0; t < rig.armsT * 3; t += 3)
        if (isOwn(T[t]) && isOwn(T[t + 1]) && isOwn(T[t + 2]))
          for (let q = 0; q < 3; q++) {
            const v = T[t + q];
            if (!map.has(v)) {
              map.set(v, pos.length / 3);
              pos.push(P[3 * v], P[3 * v + 1], P[3 * v + 2]);
            }
            tri.push(map.get(v)!);
          }
      return {
        kind: "mesh",
        name: `${obj.name} and a hand`,
        positions: Float64Array.from(pos),
        triangles: Uint32Array.from(tri),
      };
    };
    const target = pistolTwo ? withHand(F) : obj;
    let q = sidePose(rig, pose, Sd);
    const sc = closeFingers(hS, q, Sd, {
      fingers: ["index", "middle", "ring", "little"],
      object: target,
    });
    q = sc.pose;
    contacts += sc.contacts.length;
    mark(Sd, sc.contacts);
    const st = closeThumb(hS, q, Sd, { object: target });
    q = st.pose;
    copyFingers(q, Sd);
    if (pistolTwo && !keep.has(F)) {
      const ft = closeThumb(hF, sidePose(rig, pose, F), F, {
        object: withHand(Sd),
      });
      copyFingers(ft.pose, F);
    }
  }
  // every joint inside its range; free fingers curl (the index laid along the frame stays straight)
  const free = {} as Record<Side, number[]>;
  for (const S of ["L", "R"] as Side[])
    free[S] = [0, 1, 2, 3].filter(
      (f) =>
        !touched[S].has(f) && !(S === F && f === 0 && opts.trigger === "along"),
    );
  clampFingers(rig, pose, { free });
  if (trig !== undefined && fr.trigger) {
    trig = triggerMm(rig, pose, F) ?? trig;
    // the clamp may have pulled the pad off the trigger: search again inside the ranges
    if (trig > 3) trig = triggerInRange(rig, pose, F, depth, depth3);
  }
  return { ...(trig !== undefined ? { trigger: trig } : {}), contacts };
}

/**
 * Puts the trigger finger's pad on the trigger with every index joint inside its range
 * (`FINGER_RANGES`): a pattern search over the three flexions and the base spread, keeping the
 * finger out of the weapon. Changes `pose` in place; returns the pad's miss in millimetres.
 */
function triggerInRange(
  rig: FpRig,
  pose: FpPose,
  F: Side,
  depth: (p: V3) => number,
  /** depth on scalars, the same bits (the packed search's form). */
  depth3: (x: number, y: number, z: number) => number = (x, y, z) =>
    depth([x, y, z]),
): number {
  const sk = rig.sk;
  const hs = handShape(rig.sides[F], F);
  const idx = hs.fingers[0];
  const rad = idx.map((b) => hs.radius.get(b)!);
  const R = FINGER_RANGES.finger;
  const Z = triggerSpread(rig, F);
  const lo = [R[0].x[0], R[1].x[0], R[2].x[0], Z[0]];
  const hi = [R[0].x[1], R[1].x[1], R[2].x[1], Z[1]];
  const set = (a: number[]) => {
    idx.forEach((b, k) => (pose.angles[b] = { ...pose.angles[b], x: a[k] }));
    pose.angles[idx[0]] = { ...pose.angles[idx[0]], z: a[3] };
  };
  const evalA = (a: number[]) => {
    set(a);
    const P = fpForward(rig, pose);
    const t = rApply(P.world[rig.roots.weapon], rig.gun.frames.trigger!);
    const d = dist(padPoint(sk, P, idx[2], rad[2]), t);
    let over = 0;
    idx.forEach((b, k) => {
      for (const f of [0.4, 0.8]) {
        const q = rApply(P.world[b], [0, f * sk.bones[b].length, 0]);
        over = Math.max(over, depth(q) + rad[k]);
      }
    });
    // the end joint follows the middle joint
    const tendon =
      Math.max(0, a[1] * END_FOLLOWS - a[2]) +
      10 * Math.max(0, a[2] - (a[1] * END_UPTO + END_LEAD));
    return { cost: d + 0.3 * Math.max(0, over - 0.004) + 0.001 * tendon, d };
  };
  // the packed form of evalA: the index chain posed in place on packed frames, same bits
  let evalP = evalA;
  if (!FP_REFERENCE.full) {
    for (const b of idx) pose.angles[b] = { ...pose.angles[b] };
    const pk = fpPack(rig, pose, fpBase(rig, pose));
    const W = pk.world;
    const PK = packedOut();
    const wo = 7 * rig.roots.weapon;
    const tr = rig.gun.frames.trigger!;
    rotAddS(
      W[wo],
      W[wo + 1],
      W[wo + 2],
      W[wo + 3],
      tr[0],
      tr[1],
      tr[2],
      W[wo + 4],
      W[wo + 5],
      W[wo + 6],
    );
    const tx = PK[4],
      ty = PK[5],
      tz = PK[6];
    const LEN = idx.map((b) => sk.bones[b].length);
    evalP = (a: number[]) => {
      for (let k = 0; k < 3; k++) pose.angles[idx[k]].x = a[k];
      pose.angles[idx[0]].z = a[3];
      fpForwardPacked(rig, pose, pk, idx);
      const o2 = 7 * idx[2];
      rotAddS(
        W[o2],
        W[o2 + 1],
        W[o2 + 2],
        W[o2 + 3],
        0,
        LEN[2] - 1.2 * rad[2],
        0.6 * rad[2],
        W[o2 + 4],
        W[o2 + 5],
        W[o2 + 6],
      );
      const d = Math.hypot(PK[4] - tx, PK[5] - ty, PK[6] - tz);
      let over = 0;
      for (let k = 0; k < 3; k++) {
        const o = 7 * idx[k];
        for (const f of [0.4, 0.8]) {
          rotAddS(
            W[o],
            W[o + 1],
            W[o + 2],
            W[o + 3],
            0,
            f * LEN[k],
            0,
            W[o + 4],
            W[o + 5],
            W[o + 6],
          );
          over = Math.max(over, depth3(PK[4], PK[5], PK[6]) + rad[k]);
        }
      }
      const tendon =
        Math.max(0, a[1] * END_FOLLOWS - a[2]) +
        10 * Math.max(0, a[2] - (a[1] * END_UPTO + END_LEAD));
      return { cost: d + 0.3 * Math.max(0, over - 0.004) + 0.001 * tendon, d };
    };
  }
  let a = [
    pose.angles[idx[0]].x,
    pose.angles[idx[1]].x,
    pose.angles[idx[2]].x,
    pose.angles[idx[0]].z,
  ];
  let best = evalP(a);
  // a grid over the three flexions (end at a third, two thirds or the tie's top of the middle) and
  // five spreads: a finger reaching round into the guard needs the curl chosen as a whole
  for (let a0 = 0; a0 <= 90; a0 += 6)
    for (let a1 = 0; a1 <= 100; a1 += 6)
      for (const share of [END_FOLLOWS, 2 / 3, 0])
        for (let zi = 0; zi <= 4; zi++) {
          const z = lo[3] + ((hi[3] - lo[3]) * zi) / 4;
          const end = share
            ? Math.max(a1 * share, 5)
            : Math.min(R[2].x[1], a1 * END_UPTO + END_LEAD);
          const c = [a0, a1, end, z];
          const e = evalP(c);
          if (e.cost < best.cost) ((best = e), (a = c));
        }
  const step = [5, 5, 5, 4];
  for (let round = 0; round < 40; round++) {
    let moved = false;
    for (let k = 0; k < 4; k++)
      for (const s of [-1, 1]) {
        const c = [...a];
        c[k] = Math.max(lo[k], Math.min(hi[k], c[k] + s * step[k]));
        const e = evalP(c);
        if (e.cost < best.cost) ((best = e), (a = c), (moved = true));
      }
    if (!moved) {
      for (let k = 0; k < 4; k++) step[k] /= 2;
      if (step[0] < 0.3) break;
    }
  }
  set(a);
  return best.d * 1000;
}

/**
 * The trigger finger "indexed": straight along the frame above the trigger guard, its pad and its
 * middle phalanx on the gun's index line (rames.index), flexions at most 10/15/10 and the spread
 * inside its range, out of the weapon. Changes pose; returns the pad's and the middle phalanx's
 * capsule distance to the line, mm.
 */
function triggerIndexed(
  rig: FpRig,
  pose: FpPose,
  F: Side,
  depth: (p: V3) => number,
): { pad: number; middle: number } {
  const sk = rig.sk;
  const hs = handShape(rig.sides[F], F);
  const idx = hs.fingers[0];
  const rad = idx.map((b) => hs.radius.get(b)!);
  const Z = triggerSpread(rig, F);
  const lo = [0, 0, 0, Z[0]],
    hi = [10, 15, 10, Z[1]];
  const line = rig.gun.frames.index!;
  const set = (a: number[]) => {
    idx.forEach((b, k) => (pose.angles[b] = { ...pose.angles[b], x: a[k] }));
    pose.angles[idx[0]] = { ...pose.angles[idx[0]], z: a[3] };
  };
  const toLine = (p: V3, W: Rigid) => {
    const a = rApply(W, line.from),
      b = rApply(W, line.to);
    const ab = sub(b, a);
    const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / dot(ab, ab)));
    return dist(p, add(a, scl(ab, t)));
  };
  const evalA = (a: number[]) => {
    set(a);
    const P = fpForward(rig, pose);
    const W = P.world[rig.roots.weapon];
    const pad = toLine(padPoint(sk, P, idx[2], rad[2]), W);
    const mid = Math.abs(
      toLine(
        rApply(P.world[idx[1]], [0, 0.5 * sk.bones[idx[1]].length, 0]),
        W,
      ) - rad[1],
    );
    let over = 0;
    idx.forEach((b, k) => {
      for (const f of [0.4, 0.8]) {
        const q = rApply(P.world[b], [0, f * sk.bones[b].length, 0]);
        over = Math.max(over, depth(q) + rad[k]);
      }
    });
    const tendon =
      Math.max(0, a[1] * END_FOLLOWS - a[2]) +
      10 * Math.max(0, a[2] - (a[1] * END_UPTO + END_LEAD));
    return {
      cost: pad + mid + 0.3 * Math.max(0, over - 0.004) + 0.001 * tendon,
      pad,
      mid,
    };
  };
  let a = [0, 0, 0, (Z[0] + Z[1]) / 2];
  let best = evalA(a);
  for (let a0 = 0; a0 <= 10; a0 += 5)
    for (let a1 = 0; a1 <= 15; a1 += 5)
      for (let z = Z[0]; z <= Z[1]; z += 5) {
        const c = [a0, a1, Math.min(10, a1 / 3 + 2), z];
        const e = evalA(c);
        if (e.cost < best.cost) ((best = e), (a = c));
      }
  const step = [2, 2, 2, 2];
  for (let round = 0; round < 40; round++) {
    let moved = false;
    for (let k = 0; k < 4; k++)
      for (const s of [-1, 1]) {
        const c = [...a];
        c[k] = Math.max(lo[k], Math.min(hi[k], c[k] + s * step[k]));
        const e = evalA(c);
        if (e.cost < best.cost) ((best = e), (a = c), (moved = true));
      }
    if (!moved) {
      for (let k = 0; k < 4; k++) step[k] /= 2;
      if (step[0] < 0.2) break;
    }
  }
  set(a);
  return { pad: best.pad * 1000, middle: best.mid * 1000 };
}

/** The index pad's distance to the trigger point (mm) in a pose. */
export function triggerMm(
  rig: FpRig,
  pose: FpPose,
  F: Side = "R",
): number | undefined {
  const t = rig.gun.frames.trigger;
  if (!t) return undefined;
  const sk = rig.sk;
  const posed = fpForward(rig, pose);
  const hs = handShape(rig.sides[F], F);
  const idx = hs.fingers[0];
  const pad = padPoint(sk, posed, idx[2], hs.radius.get(idx[2])!);
  return dist(pad, rApply(posed.world[rig.roots.weapon], t)) * 1000;
}

// ------------------------------------------------------------------ composition presets

export type FpPresetName =
  "ready" | "ads" | "lowered" | "sprint" | "pistol_two";

export interface FpComposition {
  place: FpPlace;
  /** Elbow and shoulder targets, right, down, forward of the camera (metres), per role. */
  firing: {
    elbow: [number, number, number];
    shoulder: [number, number, number];
  };
  support?: {
    elbow: [number, number, number];
    shoulder: [number, number, number];
  };
  /** How the support hand holds (default: under the fore-end for a long gun, round the firing hand for a pistol). */
  grip?: GripRole | "none";
}

/**
 * The composition presets, per weapon size. Offsets: right, down, forward of the camera (m);
 * turns in degrees. Every number can be stated instead (`fpCompose(rig, { ...preset, ... })`).
 */
export const FP_COMPOSITIONS: Record<
  "long" | "pistol",
  Partial<Record<FpPresetName, FpComposition>>
> = {
  long: {
    ready: {
      place: {
        anchor: "sight",
        offset: [0.07, 0.016, 0.24],
        yaw: 4,
        pitch: 0,
        roll: 6,
      },
      firing: { elbow: [0.26, 0.5, 0.0], shoulder: [0.2, 0.28, -0.12] },
      support: { elbow: [-0.05, 0.5, 0.15], shoulder: [-0.2, 0.28, -0.12] },
    },
    ads: {
      place: {
        anchor: "sight",
        offset: [0, 0, 0.18],
        yaw: 0,
        pitch: 0,
        roll: 0,
      },
      firing: { elbow: [0.24, 0.45, -0.05], shoulder: [0.2, 0.28, -0.14] },
      support: { elbow: [-0.06, 0.45, 0.1], shoulder: [-0.2, 0.28, -0.12] },
    },
    lowered: {
      place: {
        anchor: "grip",
        offset: [0.1, 0.24, 0.36],
        yaw: 18,
        pitch: -15,
        roll: 18,
      },
      firing: { elbow: [0.24, 0.55, -0.05], shoulder: [0.2, 0.28, -0.12] },
      support: { elbow: [-0.02, 0.55, 0.05], shoulder: [-0.2, 0.28, -0.12] },
    },
    sprint: {
      place: {
        anchor: "grip",
        offset: [0.1, 0.25, 0.26],
        yaw: 55,
        pitch: 20,
        roll: 35,
      },
      firing: { elbow: [0.24, 0.5, -0.05], shoulder: [0.2, 0.28, -0.12] },
      support: { elbow: [-0.1, 0.5, 0.05], shoulder: [-0.2, 0.28, -0.12] },
    },
  },
  pistol: {
    pistol_two: {
      place: {
        anchor: "sight",
        offset: [0.05, 0.06, 0.38],
        yaw: 3,
        pitch: 1,
        roll: 2,
      },
      firing: { elbow: [0.18, 0.5, 0.02], shoulder: [0.2, 0.28, -0.12] },
      support: { elbow: [-0.08, 0.5, 0.06], shoulder: [-0.2, 0.28, -0.12] },
      grip: "wrap",
    },
    ready: {
      place: {
        anchor: "grip",
        offset: [0.1, 0.2, 0.34],
        yaw: 4,
        pitch: 2,
        roll: 4,
      },
      firing: { elbow: [0.2, 0.5, 0.0], shoulder: [0.2, 0.28, -0.12] },
      support: { elbow: [-0.06, 0.5, 0.04], shoulder: [-0.2, 0.28, -0.12] },
      grip: "wrap",
    },
    ads: {
      place: {
        anchor: "sight",
        offset: [0, 0.05, 0.38],
        yaw: 0,
        pitch: 0,
        roll: 0,
      },
      firing: { elbow: [0.16, 0.5, 0.06], shoulder: [0.2, 0.28, -0.12] },
      support: { elbow: [-0.1, 0.5, 0.08], shoulder: [-0.2, 0.28, -0.12] },
      grip: "wrap",
    },
    lowered: {
      place: {
        anchor: "grip",
        offset: [0.06, 0.3, 0.3],
        yaw: 6,
        pitch: -35,
        roll: 4,
      },
      firing: { elbow: [0.16, 0.55, -0.04], shoulder: [0.2, 0.28, -0.12] },
      support: { elbow: [-0.1, 0.55, 0.0], shoulder: [-0.2, 0.28, -0.12] },
      grip: "wrap",
    },
    sprint: {
      place: {
        anchor: "grip",
        offset: [0.14, 0.28, 0.26],
        yaw: 20,
        pitch: 55,
        roll: 15,
      },
      firing: { elbow: [0.24, 0.5, -0.04], shoulder: [0.2, 0.28, -0.12] },
      grip: "none",
    },
  },
};

export interface FpComposed {
  pose: FpPose;
  place: Rigid;
  arms: (ArmResult & { side: Side; role: string })[];
  fingers: FingerReport;
  /** The support hand's grip by contact, when the weapon states its hand guard (grasp.ts). */
  grasp?: { place: GraspPlace; fingers?: GraspFingers };
  /** The firing hand's grip by contact, when the weapon states its pistol grip (grasp.ts), and the
   * trigger finger: "on" (pad to the trigger, mm) or "indexed" (pad and middle phalanx to the index line, mm). */
  /** The second hand closed over the firing hand on a stated grip (a pistol in two hands). */
  second?: { place: GraspPlace; fingers?: GraspFingers };
  fire?: {
    place: GraspPlace;
    fingers?: GraspFingers;
    trigger?: { state: "on" | "indexed"; mm: number; middleMm?: number };
  };
  ms: number;
}

/** Long gun or pistol: a weapon with a fore-end is a long gun. */
export const gunSize = (g: FpGun): "long" | "pistol" =>
  g.frames.fore ? "long" : "pistol";

/** Hangs a free arm out of frame (low, down along the side). */
function hangArm(rig: FpRig, pose: FpPose, S: Side): void {
  const ui = rig.roots.arm[S];
  const b = rig.sk.bones[ui];
  const s = S === "R" ? 1 : -1;
  setRoot(rig, pose, ui, b.rest.q, rdf([s * 0.22, 0.32, -0.15]));
}

/**
 * A composed frame: the weapon placed, both hands on their grip frames, forearms aimed by their
 * elbow targets, fingers closed. Takes about a second.
 */
export function fpCompose(
  rig: FpRig,
  c: FpComposition,
  opts: {
    hand?: Side;
    name?: string;
    base?: FpPose;
    fingers?: boolean;
    prev?: Partial<Record<Side, V3>>;
    /** The trigger finger when the weapon states its grip: on the trigger (default) or indexed along the frame. */
    trigger?: "on" | "indexed";
  } = {},
): FpComposed {
  const t0 = performance.now();
  const F = opts.hand ?? "R",
    Sd: Side = F === "R" ? "L" : "R";
  const pose = opts.base
    ? clonePose(opts.base, opts.name)
    : fpRest(rig, opts.name ?? "composed");
  const place = placeGun(rig.gun, c.place, F);
  setGun(rig, pose, place);
  const role = c.grip ?? (rig.gun.frames.fore ? "support" : "wrap");
  const goals = gripGoals(rig, place, F, role);
  const s = F === "R" ? 1 : -1;
  const flip = (o: [number, number, number]): V3 => rdf([s * o[0], o[1], o[2]]);
  const arms: FpComposed["arms"] = [];
  // a long gun that states its hand guard: the support hand grips it by contact (grasp.ts)
  const guard = role === "support" ? gunPart(rig, "handguard") : null;
  let grasp: FpComposed["grasp"];
  // a weapon that states its pistol grip: the firing hand grips it by contact
  const firePart = gunPart(rig, "pistol_grip") ?? gunPart(rig, "pistol_frame");
  let fire: FpComposed["fire"];
  let second: FpComposed["second"];
  const aimOf: Partial<Record<Side, ArmAim>> = {};
  for (const g of goals) {
    const t = g.side === F ? c.firing : (c.support ?? c.firing);
    const aim = {
      elbow: flip(t.elbow),
      shoulder: flip(t.shoulder),
      ...(opts.prev?.[g.side] ? { prev: opts.prev[g.side] } : {}),
    };
    aimOf[g.side] = aim;
    let r: ArmResult;
    if (guard && g.side === Sd) {
      grasp = { place: graspPlace(rig, pose, place, guard, Sd, aim) };
      r = grasp.place.arm;
    } else if (firePart && g.side === F) {
      fire = { place: graspPlace(rig, pose, place, firePart, F, aim) };
      r = fire.place.arm;
    } else r = solveArm(rig, pose, g, aim);
    arms.push({
      ...r,
      side: g.side,
      role: g.side === F ? "firing" : "support",
    });
  }
  if (goals.length < 2) hangArm(rig, pose, Sd);
  let fingers: FingerReport = { contacts: 0 };
  if (opts.fingers !== false) {
    if (fire && firePart) {
      fire.fingers = graspFingers(rig, pose, place, firePart, F);
      const depth = unionDepth(rig.gun.body);
      const wDepth = (q: V3) =>
        depth(rApply(rInv(fpForward(rig, pose).world[rig.roots.weapon]), q));
      if ((opts.trigger ?? "on") === "indexed" && rig.gun.frames.index) {
        const t = triggerIndexed(rig, pose, F, wDepth);
        fire.trigger = { state: "indexed", mm: t.pad, middleMm: t.middle };
      } else if (rig.gun.frames.trigger) {
        triggerInRange(rig, pose, F, wDepth);
        fire.trigger = { state: "on", mm: triggerMm(rig, pose, F) ?? NaN };
      }
    }
    // a pistol in two hands: the support hand placed and closed on the grip joined with the firing
    // hand's capsules
    const sg = firePart?.part.second;
    if (fire && firePart && sg && role === "wrap" && aimOf[Sd]) {
      const ps2 = partWithHand(
        partShape({ ...firePart.part, grip: sg }, rig.gun.body),
        handCapsules(rig, pose, F),
      );
      second = { place: graspPlace(rig, pose, place, ps2, Sd, aimOf[Sd]!) };
      const k = arms.findIndex((a) => a.side === Sd);
      if (k >= 0) arms[k] = { ...second.place.arm, side: Sd, role: "support" };
      second.fingers = graspFingers(rig, pose, place, ps2, Sd);
    }
    fingers = closeHands(rig, pose, {
      hand: F,
      support: goals.length < 2 || guard || second ? "none" : role,
      ...(fire ? { keep: second ? [F, Sd] : [F] } : {}),
    });
    if (guard && grasp)
      grasp.fingers = graspFingers(rig, pose, place, guard, Sd);
  }
  return {
    pose,
    place,
    arms,
    fingers,
    ...(grasp ? { grasp } : {}),
    ...(fire ? { fire } : {}),
    ...(second ? { second } : {}),
    ms: performance.now() - t0,
  };
}

// ------------------------------------------------------------------ the frame check

export interface FpFrameReport {
  /** Share of the frame covered by forearms and hands, by the weapon, by upper arms (0..1). */
  cover: { arms: number; weapon: number; upper: number };
  /** Per arm: the frame edge its forearm leaves through ("bottom", "left", "right", "top", "inside", "out"). */
  edges: Record<Side, string>;
  /** The cut ring's nearest approach to the frame: degrees outside (negative: inside). */
  cutMargin: number;
  /** Arm skin crossings (with itself), and arm skin into the weapon. */
  crossings: number;
  intoGun: number;
  /** Palm points off their goals, mm; trigger pad off the trigger, mm. */
  palms: Record<string, number>;
  trigger?: number;
  /** Where the rear sight and the muzzle sit in the frame (-1..1, x right, y up). */
  sight?: [number, number];
  muzzle?: [number, number];
}

/** A view-space point in the weapon camera's frame: x right, y up, -1..1 at the edges (null behind). */
export function toFrame(cam: FpCam, p: V3): [number, number] | null {
  if (p[2] < cam.near) return null;
  const ty = Math.tan((cam.weaponFov * DEG) / 2);
  const tx = ty * cam.aspect;
  return [-p[0] / p[2] / tx, p[1] / p[2] / ty];
}

/**
 * The frame check: cover shares (a 320 x 180 depth raster), the edge each forearm leaves through,
 * the cut's margin outside the frame, crossings, palms and trigger.
 */
export function fpFrame(
  rig: FpRig,
  pose: FpPose,
  composed?: { arms?: { side: Side; role: string; mm: number }[] },
): FpFrameReport {
  const cam = rig.camera;
  const P = fpSkin(rig, pose);
  const sk = rig.sk;
  const W = 320,
    H = 180;
  const zb = new Float64Array(W * H);
  const cls = new Uint8Array(W * H);
  // classes: 1 forearm and hand, 2 upper arm and caps, 3 weapon
  const upperB = new Set([rig.roots.arm.L, rig.roots.arm.R]);
  const ownerOf = (v: number) => {
    let b = -1,
      s = 0;
    for (let q = 0; q < INFLUENCES; q++)
      if (rig.w.shares[v * INFLUENCES + q] > s) {
        s = rig.w.shares[v * INFLUENCES + q];
        b = rig.w.joints[v * INFLUENCES + q];
      }
    return b;
  };
  const T = rig.mesh.triangles;
  const ty = Math.tan((cam.weaponFov * DEG) / 2);
  const tx = ty * cam.aspect;
  const proj = (v: number): V3 | null => {
    const z = P[3 * v + 2];
    if (z < cam.near) return null;
    return [
      ((-P[3 * v] / z / tx + 1) / 2) * W,
      ((1 - P[3 * v + 1] / z / ty) / 2) * H,
      1 / z,
    ];
  };
  for (let t = 0; t < T.length / 3; t++) {
    const a = proj(T[3 * t]),
      b = proj(T[3 * t + 1]),
      c = proj(T[3 * t + 2]);
    if (!a || !b || !c) continue;
    const k =
      t >= rig.armsT
        ? 3
        : rig.from[T[3 * t]] < 0 ||
            rig.from[T[3 * t + 1]] < 0 ||
            rig.from[T[3 * t + 2]] < 0
          ? 2
          : upperB.has(ownerOf(T[3 * t]))
            ? 2
            : 1;
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(area) < 1e-9) continue;
    const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0])));
    const x1 = Math.min(W - 1, Math.ceil(Math.max(a[0], b[0], c[0])));
    const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1])));
    const y1 = Math.min(H - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5,
          py = y + 0.5;
        const w0 =
          ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / area;
        const w1 =
          ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const z = w0 * a[2] + w1 * b[2] + w2 * c[2];
        const i = y * W + x;
        if (z <= zb[i]) continue;
        zb[i] = z;
        cls[i] = k;
      }
  }
  const cnt = [0, 0, 0, 0];
  for (let i = 0; i < cls.length; i++) cnt[cls[i]]++;
  const posed = fpForward(rig, pose);
  // forearm exit: walk from the wrist toward the elbow (and on past it a forearm's length)
  const edges = {} as Record<Side, string>;
  for (const S of ["L", "R"] as Side[]) {
    const fi = boneIndex(sk, `forearm.${S}`, "fp");
    const hi = boneIndex(sk, `hand.${S}`, "fp");
    const E = posed.world[fi].t,
      Wr = posed.world[hi].t;
    const f0 = toFrame(cam, Wr);
    let edge = "out";
    if (f0 && Math.abs(f0[0]) <= 1 && Math.abs(f0[1]) <= 1) {
      edge = "inside";
      for (let s = 0; s <= 2.0001; s += 0.01) {
        const p = add(Wr, scl(sub(E, Wr), s));
        const f = toFrame(cam, p);
        if (!f) {
          edge = "bottom"; // behind the camera: below it, out of view
          break;
        }
        if (f[1] < -1) {
          edge = "bottom";
          break;
        }
        if (f[1] > 1) {
          edge = "top";
          break;
        }
        if (f[0] > 1) {
          edge = "right";
          break;
        }
        if (f[0] < -1) {
          edge = "left";
          break;
        }
      }
    }
    edges[S] = edge;
  }
  // the cut ring: degrees outside the nearest edge
  let margin = Infinity;
  for (const v of rig.ring) {
    const p: V3 = [P[3 * v], P[3 * v + 1], P[3 * v + 2]];
    const f = toFrame(cam, p);
    if (!f) continue;
    const out = Math.max(
      Math.atan(Math.abs(f[0]) * tx) - Math.atan(tx),
      Math.atan(Math.abs(f[1]) * ty) - Math.atan(ty),
    );
    margin = Math.min(margin, out / DEG);
  }
  // crossings: arms alone, and arms with the weapon
  const armsP = P.subarray(0, rig.armsV * 3);
  const armsTri = Uint32Array.from(T).subarray(0, rig.armsT * 3);
  const c1 = crossings(armsP, armsTri).count;
  const c2 = crossings(P, T).count;
  const gunT = Uint32Array.from(T)
    .subarray(rig.armsT * 3)
    .map((x) => x - rig.armsV);
  const c3 = crossings(P.subarray(rig.armsV * 3), gunT).count;
  const sightF = rig.gun.frames.sight
    ? toFrame(
        cam,
        rApply(posed.world[rig.roots.weapon], rig.gun.frames.sight.rear),
      )
    : null;
  const mz = rig.gun.frames.muzzle ?? rig.gun.frames.sight?.front;
  const muzzleF = mz
    ? toFrame(cam, rApply(posed.world[rig.roots.weapon], mz))
    : null;
  const trig = triggerMm(rig, pose);
  return {
    cover: {
      arms: cnt[1] / (W * H),
      weapon: cnt[3] / (W * H),
      upper: cnt[2] / (W * H),
    },
    edges,
    cutMargin: margin === Infinity ? 90 : margin,
    crossings: c1,
    intoGun: Math.max(0, c2 - c1 - c3),
    palms: Object.fromEntries(
      (composed?.arms ?? []).map((a) => [a.role, a.mm]),
    ),
    ...(trig !== undefined ? { trigger: trig } : {}),
    ...(sightF ? { sight: sightF } : {}),
    ...(muzzleF ? { muzzle: muzzleF } : {}),
  };
}

/** One line per frame check (the reply). */
export function frameLine(name: string, f: FpFrameReport): string {
  const p = (x: number) => `${Math.round(x * 100)} %`;
  return `${name}: arms ${p(f.cover.arms)} of the frame, weapon ${p(f.cover.weapon)}, upper arm ${p(f.cover.upper)}; forearms leave by R ${f.edges.R}, L ${f.edges.L}; cut ${f.cutMargin.toFixed(1)} degrees outside the frame; ${f.crossings} crossings, ${f.intoGun} into the weapon; palms ${Object.entries(
    f.palms,
  )
    .map(([k, v]) => `${k} ${v.toFixed(1)} mm`)
    .join(
      ", ",
    )}${f.trigger !== undefined ? `; trigger pad ${f.trigger.toFixed(1)} mm` : ""}`;
}
