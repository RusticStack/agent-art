// The fit check: every piece on the body in the rest pose and in the stated test poses (arms up,
// elbow 120, squat, stride, a two-hand hold), skinned as a file plays it (the pose's correctives,
// then linear blend with the transferred weights). Per pose it reports the least clearance
// between the piece's inner side and the body, the triangle pairs that cross the body, and those
// that cross the pieces under it. `fixFit` pushes the piece out where it comes too near: at rest
// by moving the piece, in a pose by a corrective key of that pose on the piece.
import type { V3 } from "../../rig/math.ts";
import { qConj, qOfAngles, qRot } from "../../rig/math.ts";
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
import { solveHold } from "../../rig/hold.ts";
import {
  boxMesh,
  cylinderMesh,
  joinMeshes,
  pistolGripMesh,
} from "../../rig/grip.ts";
import { landmarkAt } from "../../soft/fixed/mesh.ts";

const pointOfLandmark = (body: WearBody, name: string): V3 =>
  landmarkAt(body.base, name, body.positions) as V3;
import type { WearBody } from "./body.ts";
import { cross3, dot3, len3, scale3, sub3, unit3, wearBody } from "./body.ts";
import { corner } from "./anchor.ts";
import type { WearPiece } from "./soft.ts";
import { ROLE, resolveRest } from "./soft.ts";

export interface FitPose {
  name: string;
  pose: PoseSpec;
  /** The bone whose rotation drives a fix made in this pose (its mirror takes the other side). */
  driver: string;
  /** How the pose was made when it differs from the statement (a stand-in). */
  note?: string;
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

/** Kneeling on the right knee, the left foot forward. */
export const KNEEL: FitPose = {
  name: "kneel",
  pose: {
    name: "kneel",
    bones: {
      "upper_leg.L": { x: 85 },
      "lower_leg.L": { x: 95 },
      "foot.L": { x: 5 },
      "upper_leg.R": { x: -5 },
      "lower_leg.R": { x: 115 },
      "foot.R": { x: -40 },
      spine: { x: 8 },
    },
    root: [0, -0.43, -0.05],
  },
  driver: "upper_leg.L",
};

/** A stand-in carbine for the rifle hold (boxes and a cylinder, metres, its own frames). */
function standInCarbine() {
  const gAxis = norm3([0, 1, 0.35]);
  const grip: V3 = [0, -0.125, 0.1];
  return {
    ...joinMeshes([
      boxMesh([0, -0.035, 0.24], [0.05, 0.07, 0.5]),
      boxMesh([0, -0.055, -0.14], [0.04, 0.11, 0.27]),
      pistolGripMesh(grip, gAxis, [0, 0, 1], {
        width: 0.03,
        depth: 0.045,
        height: 0.11,
      }),
      cylinderMesh([0, -0.048, 0.33], [0, 0, 1], 0.027, 0.22, 16),
    ]),
    name: "carbine",
    frames: {
      grip: { at: grip, axis: gAxis, front: [0, 0, 1] as V3 },
      fore: { at: [0, -0.048, 0.32] as V3, axis: [0, 0, 1] as V3 },
      butt: [0, -0.055, -0.275] as V3,
      sight: { rear: [0, 0.012, 0.02] as V3, front: [0, 0.012, 0.46] as V3 },
    },
  };
}
const norm3 = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/**
 * The rig's rifle hold on this body (the hold solver with a stand-in carbine, shouldered), as a
 * test pose: the solved angles stated per bone.
 */
export function rifleHold(body: WearBody): FitPose {
  const eye = pointOfLandmark(body, "right_eye");
  const s = solveHold(
    {
      mesh: { positions: body.positions, triangles: body.triangles },
      sk: body.skeleton,
      w: body.weights,
      correctives: body.correctives,
    },
    { name: "rifle hold", object: standInCarbine(), stance: "shouldered", eye },
  );
  const bones: Record<string, { x: number; y: number; z: number }> = {};
  s.pose.angles.forEach((a, i) => {
    if (a.x || a.y || a.z) bones[body.skeleton.bones[i].name] = { ...a };
  });
  return {
    name: "rifle hold",
    pose: { name: "rifle hold", bones, root: s.pose.root },
    driver: "upper_arm.R",
  };
}

/** Every test pose of a dressed person: the five, kneel and the rifle hold. */
export function allPoses(body: WearBody): FitPose[] {
  let hold: FitPose;
  try {
    hold = rifleHold(body);
  } catch (e) {
    // the hold solver can miss the shoulder pocket on some shapes (a lean build): the angles
    // solved on the unmorphed base of the same sex stand in, and the pose says so
    if (!Object.values(body.morphs).some((x) => x)) throw e;
    const h = rifleHold(wearBody(body.sex));
    hold = {
      ...h,
      name: "rifle hold",
      note: `solved on the unmorphed ${body.sex} base: ${(e as Error).message}`,
    };
  }
  return [...FIT_POSES, KNEEL, hold];
}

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
  /** Triangle pairs crossing the body where the piece lies on it. */
  crossBody: number;
  /**
   * Pairs crossing another part of the body or of a lower layer that comes onto the piece in this
   * pose (a hand pressed to the face through a glove): a contact, not counted as a crossing.
   */
  contact: number;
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
  // the body faces the piece lies on (within 5 cm of it at rest): a crossing there is the piece's;
  // a crossing with another part of the body (a hand pressed to the face through a glove, an arm
  // across the chest through a chest rig and the sleeve under it) is a contact, counted apart
  const own = ownFaces(body, piece.positions, piece.triangles);
  const ownFace = (u: WearPiece, f: number) =>
    own[u.anchors.tri[u.triangles[3 * f]]] === 1;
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
    const cb = crossPairs(
      pp,
      piece.triangles,
      bp,
      body.triangles,
      (t) => own[t] === 1,
    );
    let contact = cb.other;
    const crossLower: Record<string, number> = {};
    const marked = new Set(cb.a);
    for (const u of under) {
      const up = posePiece(body, u, pose);
      const c = crossPairs(pp, piece.triangles, up, u.triangles, (f) =>
        ownFace(u, f),
      );
      crossLower[u.name] = c.count;
      contact += c.other;
      for (const t of c.a) marked.add(t);
    }
    out.push({
      pose: name,
      clearanceMin: cmin,
      inside,
      crossBody: cb.count,
      contact,
      crossLower,
      marked,
      bodyMarked: cb.b,
      worstAt: worst,
    });
  }
  const mm = (x: number) => `${(x * 1000).toFixed(1)} mm`;
  const lines = out.map((p) => {
    const low = Object.entries(p.crossLower).filter(([, n]) => n > 0);
    return `  ${p.pose}: clearance min ${mm(p.clearanceMin)}${p.inside ? ` (${p.inside} inner vertices inside)` : ""}, ${p.crossBody} crossings with the body${low.length ? `, with ${low.map(([k, n]) => `${k} ${n}`).join(", ")}` : under.length ? ", none with the layers under it" : ""}${p.contact ? `; ${p.contact} contact pairs (another body part pressed onto it)` : ""}`;
  });
  const bad = out.filter((p) => p.crossBody > 0 || p.clearanceMin < 0);
  return {
    piece: piece.name,
    poses: out,
    reply: `fit ${piece.name}: ${bad.length ? `${bad.length} of ${out.length} poses cross; run fixFit(body, piece) or raise clearance near ${bad.map((b) => `${b.pose} [${b.worstAt.map((x) => x.toFixed(2)).join(", ")}]`).join("; ")}` : `clear in all ${out.length} poses`}\n${lines.join("\n")}`,
  };
}

/** The bone with the largest share of a vertex. */
function mainBone(piece: { weights: WearPiece["weights"] }, v: number): number {
  let b = -1,
    s = -1;
  for (let k = 0; k < INFLUENCES; k++) {
    const x = piece.weights.shares[v * INFLUENCES + k];
    if (x > s) ((s = x), (b = piece.weights.joints[v * INFLUENCES + k]));
  }
  return b;
}

/**
 * Body faces a piece lies on (within 5 cm of it at rest): a crossing there is the piece's own; a
 * crossing with any other body face is a contact (another part of the body coming onto it).
 */
export function ownFaces(
  body: WearBody,
  P: Float64Array,
  T: Uint32Array,
): Uint8Array {
  const tree = new TriTree({ positions: P, triangles: T });
  const BT = body.triangles;
  const own = new Uint8Array(BT.length / 3);
  for (let t = 0; t < own.length; t++) {
    const c: V3 = [0, 0, 0];
    for (let k = 0; k < 3; k++)
      for (let j = 0; j < 3; j++)
        c[j] += body.positions[3 * BT[3 * t + k] + j] / 3;
    if (tree.closest(c, 0.05).tri >= 0) own[t] = 1;
  }
  return own;
}

/**
 * The keys a fix writes. A push found in a pose is stored per vertex on the bone that moves it
 * there (its moved bone of largest share, else the nearest moved bone above it), as a key at that
 * bone's angles in the pose. Every bone that carries a push in any pose gets a key in every pose
 * that turns it, so in a test pose each such bone sits exactly on its own key (weight 1) and no key
 * made for another pose acts there: the poses are fixed apart. Between poses the keys blend by that
 * one joint's angle. A new key carries what the bone's own correctives give at its angles (they
 * drop out where it takes weight 1), and is keyed on direction only where they are (ball joints).
 */
interface KeyBook {
  /** The correctives before the fix (what a new key carries). */
  orig: Corrective[];
  list: Corrective[];
  /** "bone|angles" -> index in list. */
  at: Map<string, number>;
  prefix: string;
  rest: Float64Array;
}

const moved = (a: { x: number; y: number; z: number }) =>
  Math.abs(a.x) + Math.abs(a.y) + Math.abs(a.z) > 1e-3;

/** Per vertex: the bone that carries its fix in this pose (-1: none moved). */
function driversOf(
  sk: WearBody["skeleton"],
  pose: Pose,
  w: WearPiece["weights"],
  nv: number,
  fallback: (v: number) => number,
): Int32Array {
  const out = new Int32Array(nv).fill(-1);
  for (let v = 0; v < nv; v++) {
    let best = -1,
      bs = 0;
    for (let k = 0; k < INFLUENCES; k++) {
      const j = w.joints[v * INFLUENCES + k];
      const s = w.shares[v * INFLUENCES + k];
      if (j >= 0 && s > bs && moved(pose.angles[j])) ((bs = s), (best = j));
    }
    if (best < 0) {
      let b = mainBone({ weights: w }, v);
      while (b >= 0 && !moved(pose.angles[b])) b = sk.bones[b].parent;
      best = b;
    }
    out[v] = best >= 0 ? best : fallback(v);
  }
  return out;
}

function keyId(
  name: string,
  a: { x?: number; y?: number; z?: number },
  swing: boolean,
): string {
  if (!swing)
    return `${name}|${[a.x ?? 0, a.y ?? 0, a.z ?? 0].map((x) => x.toFixed(3)).join(",")}`;
  const d = qRot(qOfAngles(a), [0, 1, 0]);
  return `${name}|swing ${d.map((x) => x.toFixed(4)).join(",")}`;
}

/** The keys an earlier fix made (a later fix adds to them), by bone and angles. */
function fitKeys(list: Corrective[], prefix: string): Map<string, number> {
  const m = new Map<string, number>();
  list.forEach((c, k) => {
    if (c.name.startsWith(prefix))
      m.set(keyId(c.driver.bone, c.driver.angles, !!c.driver.swing), k);
  });
  return m;
}

/** The key of this bone at this pose's angles (made, carrying the bone's own correctives). */
function keyFor(
  book: KeyBook,
  sk: WearBody["skeleton"],
  pose: Pose,
  poseName: string,
  bone: number,
  cwOrig: number[],
): number {
  const name = sk.bones[bone].name;
  const own = book.orig
    .map((c, k) => ({ c, k }))
    .filter((x) => x.c.driver.bone === name);
  const swing = own.length > 0 && own.every((x) => x.c.driver.swing);
  const id = keyId(name, pose.angles[bone], swing);
  const have = book.at.get(id);
  if (have !== undefined) return have;
  const offsets = new Float64Array(book.rest.length);
  for (const { c, k } of own) {
    const s = cwOrig[k];
    if (s)
      for (let i = 0; i < offsets.length; i++) offsets[i] += c.offsets[i] * s;
  }
  const a = pose.angles[bone];
  const key = keyFrom(
    `${book.prefix}_${poseName.replace(/\s+/g, "_")}_${name}`,
    {
      bone: name,
      angles: { x: a.x, y: a.y, z: a.z },
      ...(swing ? { swing: true } : {}),
    },
    offsets,
    book.rest,
  );
  // a key of the bone already at these angles (a base corrective at the elbow's 120 degrees) would
  // win the tie between two keys at one angle and leave the new key off: the new key takes its
  // place, carrying it, so in every pose it weighs in as that key did plus the push found here
  const tie = own.find(
    (x) =>
      !!x.c.driver.swing === swing &&
      keyId(name, x.c.driver.angles, swing) === id,
  );
  if (tie) {
    book.list[tie.k] = key;
    book.at.set(id, tie.k);
    return tie.k;
  }
  book.list.push(key);
  book.at.set(id, book.list.length - 1);
  return book.list.length - 1;
}

/** Adds a rest-space move per vertex to the key of its driver bone. */
function addToKeys(
  book: KeyBook,
  drivers: Int32Array,
  keyOfBone: Map<number, number>,
  off: Float64Array,
): void {
  const touched = new Map<number, Float64Array>();
  for (let v = 0; v < drivers.length; v++) {
    const b = drivers[v];
    if (b < 0) continue;
    const l = Math.hypot(off[3 * v], off[3 * v + 1], off[3 * v + 2]);
    if (!l) continue;
    const k = keyOfBone.get(b);
    if (k === undefined) continue;
    let o = touched.get(k);
    if (!o) touched.set(k, (o = Float64Array.from(book.list[k].offsets)));
    for (let j = 0; j < 3; j++) o[3 * v + j] += off[3 * v + j];
  }
  for (const [k, o] of touched) {
    const c = book.list[k];
    book.list[k] = keyFrom(c.name, c.driver, o, book.rest);
  }
}

/** Per pose: the posed skeleton, body surface, the pieces under and the keys of this pose. */
interface PoseWork {
  fp: FitPose;
  pose: Pose;
  posed: ReturnType<typeof forward>;
  bp: Posed;
  under: { P: Float64Array; T: Uint32Array; keep: Uint8Array }[];
  drivers: Int32Array;
  keyOfBone: Map<number, number>;
}

/** The pose's fallback bone for a vertex (the pose's driver, on the vertex's side). */
const fallbackOf =
  (body: WearBody, fp: FitPose, P: ArrayLike<number>) => (v: number) => {
    const side = fp.pose.mirror ? (P[3 * v] >= 0 ? "L" : "R") : null;
    const name = side ? fp.driver.replace(/\.[LR]$/, `.${side}`) : fp.driver;
    return body.skeleton.byName.get(name) ?? -1;
  };

const halves = new WeakMap<WearBody, Float64Array>();
/** Half the thickness of each body part (leaf): half the smallest side of its box at rest. */
function partHalf(body: WearBody): Float64Array {
  const had = halves.get(body);
  if (had) return had;
  const n = body.leafNames.length;
  const lo = new Float64Array(3 * n).fill(Infinity);
  const hi = new Float64Array(3 * n).fill(-Infinity);
  const T = body.triangles;
  for (let t = 0; t < T.length / 3; t++) {
    const l = body.leafOfFace[t];
    if (l < 0) continue;
    for (let k = 0; k < 3; k++)
      for (let j = 0; j < 3; j++) {
        const x = body.positions[3 * T[3 * t + k] + j];
        if (x < lo[3 * l + j]) lo[3 * l + j] = x;
        if (x > hi[3 * l + j]) hi[3 * l + j] = x;
      }
  }
  const half = new Float64Array(n);
  for (let l = 0; l < n; l++)
    half[l] =
      Math.min(
        hi[3 * l] - lo[3 * l],
        hi[3 * l + 1] - lo[3 * l + 1],
        hi[3 * l + 2] - lo[3 * l + 2],
      ) / 2;
  halves.set(body, half);
  return half;
}

/**
 * Pushes a piece out where it crosses the body faces it lies on or the pieces under it, or comes
 * nearer the body than `gap` metres (and than it was at rest). At rest the piece itself moves (out
 * along the body's normal, its outer side with it). In each test pose the push is found in steps
 * (at most 16; the best step is kept, so a pose never ends worse than it started) and stored on
 * keys per bone (see KeyBook), named `fit_<piece>_<pose>_<bone>`: a test pose sees only its own
 * keys. A crossing with another part of the body that comes onto the piece (a contact) is not
 * pushed. A push spreads two rings over the cloth, so the surface moves as a whole.
 * Returns the new piece and the before/after counts per pose.
 */
export function fixFit(
  body: WearBody,
  piece: WearPiece,
  opts: {
    gap?: number;
    under?: WearPiece[];
    poses?: FitPose[];
    passes?: number;
    /** Push steps per pose and round (default 40; the best step is kept). */
    steps?: number;
  } = {},
): { piece: WearPiece; reply: string } {
  const gap = opts.gap ?? 0.002;
  const steps = Math.max(1, opts.steps ?? 40);
  const poses = opts.poses ?? FIT_POSES;
  const under = opts.under ?? [];
  const rounds = Math.max(1, opts.passes ?? 2);
  const nv = piece.positions.length / 3;
  const P = Float64Array.from(piece.positions);
  const PT = piece.triangles;
  // pairs: a soft piece's outer vertex v and inner vertex v + N move together
  const N = piece.kind === "soft" ? (piece.shell ?? nv / 2) : 0;
  // at rest: faces crossing the body or a piece under it step out (outer and inner together);
  // kept only when that leaves fewer crossings than were there
  const restCount = (Q: Float64Array) =>
    crossPairs(Q, PT, body.positions, body.triangles).count +
    under.reduce(
      (s, u) => s + crossPairs(Q, PT, u.positions, u.triangles).count,
      0,
    );
  const restBefore = restCount(P);
  let restLeft = restBefore;
  if (restBefore) {
    const Q = Float64Array.from(P);
    resolveRest(body, Q, PT, N, piece.anchors, under);
    const after = restCount(Q);
    if (after < restBefore) {
      P.set(Q);
      restLeft = after;
    }
  }
  const nbr = neighbours(PT, nv);
  // a push at a crossing goes no deeper than half the part the point stands on is thick (a
  // finger's push past that comes out through the next finger), between 10 and 25 mm
  const half = partHalf(body);
  const deep = new Float64Array(nv);
  for (let v = 0; v < nv; v++)
    deep[v] = Math.min(
      0.025,
      Math.max(0.01, half[body.leafOfFace[piece.anchors.tri[v]]] ?? 0.025),
    );
  const restSurf = posedSurface(body.positions, body.triangles);
  const restD = new Float64Array(nv);
  for (let v = 0; v < nv; v++) restD[v] = signedTo(restSurf, corner(P, v)).d;
  // what the check counts: the body faces the piece lies on, and those faces of the pieces under
  const own = ownFaces(body, P, PT);
  const underKeep = under.map((u) => {
    const k = new Uint8Array(u.triangles.length / 3);
    for (let f = 0; f < k.length; f++)
      k[f] = own[u.anchors.tri[u.triangles[3 * f]]];
    return k;
  });
  const book: KeyBook = {
    orig: piece.correctives,
    list: [...piece.correctives],
    at: fitKeys(piece.correctives, "fit_" + piece.name + "_"),
    prefix: `fit_${piece.name}`,
    rest: P,
  };
  const work: PoseWork[] = poses.map((fp) => {
    const pose = solveFitPose(body, fp.pose);
    return {
      fp,
      pose,
      posed: forward(body.skeleton, pose),
      bp: posedSurface(poseBody(body, pose), body.triangles),
      under: under.length
        ? [
            joinSurfaces(
              under.map((u, i) => ({
                P: posePiece(body, u, pose),
                T: u.triangles,
                keep: underKeep[i],
              })),
            ),
          ]
        : [],
      drivers: driversOf(
        body.skeleton,
        pose,
        piece.weights,
        nv,
        fallbackOf(body, fp, P),
      ),
      keyOfBone: new Map(),
    };
  });
  // every bone that carries a push in some pose gets a key in every pose that turns it
  const carriers = new Set<number>();
  for (const w of work) for (const b of w.drivers) if (b >= 0) carriers.add(b);
  for (const w of work) {
    const cw = correctiveWeights(body.skeleton, w.pose, book.orig);
    for (const b of carriers)
      if (moved(w.pose.angles[b]))
        w.keyOfBone.set(
          b,
          keyFor(book, body.skeleton, w.pose, w.fp.name, b, cw),
        );
  }
  const first = new Map<string, number>();
  const left = new Map<string, number>();
  const pushes = new Map<string, number>();
  for (let round = 0; round < rounds; round++) {
    let any = false;
    for (const w of work) {
      const { fp, pose, posed, bp } = w;
      const cw = correctiveWeights(body.skeleton, pose, book.list);
      const mix = new Float64Array(nv * 3);
      book.list.forEach((c, k) => {
        if (cw[k])
          for (let i = 0; i < mix.length; i++) mix[i] += c.offsets[i] * cw[k];
      });
      const off = new Float64Array(nv * 3);
      const bestOff = new Float64Array(nv * 3);
      let best = Infinity,
        bestHits = 0,
        stall = 0,
        count = 0,
        bestCount = 0;
      for (let it = 0; it < steps; it++) {
        const rest = new Float64Array(nv * 3);
        for (let i = 0; i < rest.length; i++) rest[i] = P[i] + mix[i] + off[i];
        const pp = skinLinear(rest, piece.weights, posed);
        const want = new Float64Array(nv * 3);
        const wantLen = new Float64Array(nv);
        const ask = (v: number, n: V3, d: number) => {
          if (d <= wantLen[v]) return;
          wantLen[v] = d;
          for (let k = 0; k < 3; k++) want[3 * v + k] = n[k] * d;
        };
        const near: { d: number; n: V3 }[] = [];
        let close = 0;
        for (let v = 0; v < nv; v++) {
          const r = signedTo(bp, corner(pp, v));
          near.push(r);
          // only what the pose brought nearer than it is at rest (a point built close, a sole's
          // welt tucked into the shell, is left as it was built)
          const g = Math.min(gap, restD[v]);
          if (r.d < g - 0.0003) {
            ask(v, r.n, Math.min(0.006, Math.max(0.0015, g - r.d)));
            close++;
          }
        }
        // a face crossing another surface: its corners behind that face's plane step out along
        // the face's normal (turned to the outward side), so a crease is left the way it came in
        const byPair = (
          pairs: [number, number][],
          OP: Float64Array,
          OT: Uint32Array,
          orient: boolean,
        ) => {
          for (const [fa, fb] of pairs) {
            const a = corner(OP, OT[3 * fb]),
              b = corner(OP, OT[3 * fb + 1]),
              c = corner(OP, OT[3 * fb + 2]);
            const n = unit3(cross3(sub3(b, a), sub3(c, a)));
            for (let k = 0; k < 3; k++) {
              const v = PT[3 * fa + k];
              let nn = n;
              if (orient && dot3(nn, near[v].n) < 0) nn = scale3(n, -1);
              const h = dot3(sub3(corner(pp, v), a), nn);
              if (h < gap)
                ask(v, nn, Math.min(deep[v], Math.max(0.0015, gap - h)));
            }
          }
        };
        const cb = crossPairs(
          pp,
          PT,
          bp.P,
          body.triangles,
          (t) => own[t] === 1,
        );
        let hits = cb.count;
        byPair(cb.pairs, bp.P, body.triangles, false);
        for (const u of w.under) {
          const cu = crossPairs(pp, PT, u.P, u.T, (f) => u.keep[f] === 1);
          hits += cu.count;
          byPair(cu.pairs, u.P, u.T, true);
        }
        if (it === 0) first.set(fp.name, first.get(fp.name) ?? hits);
        // crossings first, then the points nearer than the gap
        const score = hits * 1000 + close;
        if (score < best) {
          best = score;
          bestHits = hits;
          bestOff.set(off);
          bestCount = count;
          stall = 0;
        } else if (++stall >= 6) break;
        let asks = 0;
        for (let v = 0; v < nv; v++) if (wantLen[v] > 0) asks++;
        if (!asks) break;
        // this step's push, in rest space through each vertex's blend
        const delta = new Float64Array(nv * 3);
        const set = new Uint8Array(nv);
        for (let v = 0; v < nv; v++) {
          if (!(wantLen[v] > 0) || w.drivers[v] < 0) continue;
          const back = restPush(piece, posed, v, corner(want, v));
          if (!back) continue;
          for (let k = 0; k < 3; k++) delta[3 * v + k] = back[k];
          set[v] = 1;
          count++;
        }
        // the push spreads two rings, half as far each ring: the cloth moves as a surface
        for (let ring = 0; ring < 2; ring++) {
          const next = new Uint8Array(set);
          const add = new Float64Array(nv * 3);
          for (let v = 0; v < nv; v++) {
            if (set[v]) continue;
            let n = 0;
            const s: V3 = [0, 0, 0];
            for (const u of nbr[v])
              if (set[u]) {
                n++;
                for (let k = 0; k < 3; k++) s[k] += delta[3 * u + k];
              }
            if (!n) continue;
            for (let k = 0; k < 3; k++) add[3 * v + k] = (s[k] / n) * 0.5;
            next[v] = 1;
          }
          for (let i = 0; i < add.length; i++) delta[i] += add[i];
          set.set(next);
        }
        // a detail that must move takes the cloth it sits on with it (it follows its host below)
        if (piece.follow)
          for (let v = 0; v < nv; v++) {
            const h = piece.follow[v];
            if (h < 0) continue;
            const a = Math.hypot(
              delta[3 * v],
              delta[3 * v + 1],
              delta[3 * v + 2],
            );
            const b = Math.hypot(
              delta[3 * h],
              delta[3 * h + 1],
              delta[3 * h + 2],
            );
            if (a > b)
              for (let k = 0; k < 3; k++) delta[3 * h + k] = delta[3 * v + k];
          }
        // outer and inner of a pair move by the larger push of the two; but where only the inner
        // side is pressed (a pinch: the forearm folding into the sleeve at the elbow), the cloth
        // thins there: the inner side moves alone, never nearer the outer than 0.3 mm
        if (N)
          for (let v = 0; v < N; v++) {
            const u = v + N;
            if (wantLen[u] > 0 && !(wantLen[v] > 0)) {
              const t = Math.hypot(
                pp[3 * v] - pp[3 * u],
                pp[3 * v + 1] - pp[3 * u + 1],
                pp[3 * v + 2] - pp[3 * u + 2],
              );
              const room = Math.max(0, t - 0.0003);
              const l = Math.hypot(
                delta[3 * u],
                delta[3 * u + 1],
                delta[3 * u + 2],
              );
              // what the thinning cannot take moves the pair out together
              if (l > room)
                for (let k = 0; k < 3; k++)
                  delta[3 * v + k] += (delta[3 * u + k] * (l - room)) / l;
              continue;
            }
            const a = Math.hypot(
              delta[3 * v],
              delta[3 * v + 1],
              delta[3 * v + 2],
            );
            const b = Math.hypot(
              delta[3 * u],
              delta[3 * u + 1],
              delta[3 * u + 2],
            );
            const [from, to] = a >= b ? [v, u] : [u, v];
            for (let k = 0; k < 3; k++) delta[3 * to + k] = delta[3 * from + k];
          }
        for (let i = 0; i < off.length; i++) off[i] += delta[i];
        // details move with the cloth they sit on
        if (piece.follow)
          for (let v = 0; v < nv; v++) {
            const h = piece.follow[v];
            if (h >= 0)
              for (let k = 0; k < 3; k++) off[3 * v + k] = off[3 * h + k];
          }
      }
      left.set(fp.name, bestHits);
      if (!bestCount) continue;
      any = true;
      pushes.set(fp.name, (pushes.get(fp.name) ?? 0) + bestCount);
      addToKeys(book, w.drivers, w.keyOfBone, bestOff);
    }
    if (!any) break;
  }
  const current: WearPiece = {
    ...piece,
    positions: P,
    correctives: book.list,
  };
  const lines = work.map(({ fp, keyOfBone }) => {
    const m = pushes.get(fp.name) ?? 0;
    const a = first.get(fp.name) ?? 0,
      b = left.get(fp.name) ?? 0;
    return `  ${fp.name}: ${a} -> ${b} crossings${m ? `, ${m} vertex pushes` : ""} (${keyOfBone.size} keys)`;
  });
  return {
    piece: current,
    reply: `fixFit ${piece.name}: ${restLeft ? `${restLeft} face pairs still cross at rest` : "clear at rest"}; ${book.list.length - book.orig.length} keys\n${lines.join("\n")}`,
  };
}

/**
 * The rest-space move that gives a posed move `d` of vertex `v` under linear blend: the blend's
 * linear part (the shares' rotations summed) inverted, so a vertex shared by two bones bent far
 * apart (the crotch in a squat) still moves where it is pushed. Falls back to the main bone when
 * the blend is near singular.
 */
function restPush(
  piece: { weights: WearPiece["weights"] },
  posed: ReturnType<typeof forward>,
  v: number,
  d: V3,
): V3 | null {
  const M = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let k = 0; k < INFLUENCES; k++) {
    const j = piece.weights.joints[v * INFLUENCES + k];
    const s = piece.weights.shares[v * INFLUENCES + k];
    if (j < 0 || !s) continue;
    const q = posed.skin[j].q;
    for (let c = 0; c < 3; c++) {
      const e: V3 = [0, 0, 0];
      e[c] = 1;
      const r = qRot(q, e);
      for (let rr = 0; rr < 3; rr++) M[3 * rr + c] += s * r[rr];
    }
  }
  const [a, b, c, dd, e, f, g, h, i] = M;
  const det = a * (e * i - f * h) - b * (dd * i - f * g) + c * (dd * h - e * g);
  if (Math.abs(det) < 0.15) {
    const mb = mainBone(piece, v);
    return mb < 0 ? null : qRot(qConj(posed.skin[mb].q), d);
  }
  const inv = [
    (e * i - f * h) / det,
    (c * h - b * i) / det,
    (b * f - c * e) / det,
    (f * g - dd * i) / det,
    (a * i - c * g) / det,
    (c * dd - a * f) / det,
    (dd * h - e * g) / det,
    (b * g - a * h) / det,
    (a * e - b * dd) / det,
  ];
  const out: V3 = [
    inv[0] * d[0] + inv[1] * d[1] + inv[2] * d[2],
    inv[3] * d[0] + inv[4] * d[1] + inv[5] * d[2],
    inv[6] * d[0] + inv[7] * d[1] + inv[8] * d[2],
  ];
  // never more than twice the asked length (a nearly flat blend would throw the cloth far)
  const l = len3(out),
    lim = 2 * len3(d);
  return l > lim ? scale3(out, lim / l) : out;
}

/**
 * Flesh under cloth gives way: in each test pose, skin covered by the pieces (within `reach` of
 * one at rest) that a piece still crosses where it lies on that skin (where the body folds onto
 * itself: the crotch and the hip front in a squat, the back of the knee in a kneel, the inner
 * elbow) moves in behind the cloth, at most `depth` metres, spread two rings. The moves are body
 * keys per bone as in fixFit, named `fit_body_<pose>_<bone>`; the best step per pose is kept, so a
 * pose never ends with more crossings than it started with, and a test pose sees only its own
 * keys. Uncovered skin never moves; rest positions never move.
 * Returns the body with the keys added and a reply per pose.
 */
export function compressBody(
  body: WearBody,
  pieces: WearPiece[],
  opts: {
    poses?: FitPose[];
    gap?: number;
    depth?: number;
    reach?: number;
    passes?: number;
  } = {},
): { body: WearBody; reply: string } {
  const poses = opts.poses ?? FIT_POSES;
  const gap = opts.gap ?? 0.0015;
  const depth = opts.depth ?? 0.03;
  const reach = opts.reach ?? 0.04;
  const rounds = Math.max(1, opts.passes ?? 2);
  const BP = body.positions;
  const BT = body.triangles;
  const nv = BP.length / 3;
  // covered skin: a piece lies within reach of it at rest
  const covered = new Uint8Array(nv);
  for (const p of pieces) {
    const tree = new TriTree({
      positions: p.positions,
      triangles: p.triangles,
    });
    for (let v = 0; v < nv; v++)
      if (!covered[v] && tree.closest(corner(BP, v), reach).tri >= 0)
        covered[v] = 1;
  }
  // per piece the body faces it lies on (what the check counts); per joined face its piece
  const owns = pieces.map((p) => ownFaces(body, p.positions, p.triangles));
  const pieceOf = new Int32Array(
    pieces.reduce((s, p) => s + p.triangles.length / 3, 0),
  );
  {
    let o = 0;
    pieces.forEach((p, i) => {
      pieceOf.fill(i, o, o + p.triangles.length / 3);
      o += p.triangles.length / 3;
    });
  }
  // skin already crossed at rest is a fault of the piece's build, not of a pose: left alone
  const restJoined = joinSurfaces(
    pieces.map((p) => ({ P: p.positions, T: p.triangles })),
  );
  const crossedAtRest = crossPairs(restJoined.P, restJoined.T, BP, BT).b;
  const nbr = neighbours(BT, nv);
  const carrier = { weights: body.weights };
  const book: KeyBook = {
    orig: body.correctives,
    list: [...body.correctives],
    at: fitKeys(body.correctives, "fit_body_"),
    prefix: "fit_body",
    rest: BP,
  };
  const work = poses.map((fp) => {
    const pose = solveFitPose(body, fp.pose);
    const drivers = driversOf(
      body.skeleton,
      pose,
      body.weights,
      nv,
      fallbackOf(body, fp, BP),
    );
    for (let v = 0; v < nv; v++) if (!covered[v]) drivers[v] = -1;
    return {
      fp,
      pose,
      posed: forward(body.skeleton, pose),
      // the pieces posed and joined into one surface (one crossing test per step)
      joined: joinSurfaces(
        pieces.map((p) => ({ P: posePiece(body, p, pose), T: p.triangles })),
      ),
      drivers,
      keyOfBone: new Map<number, number>(),
      acc: new Float64Array(nv * 3),
    };
  });
  const carriers = new Set<number>();
  const used = new Set<number>();
  const left = new Map<
    string,
    { first: number; pairs: number; moved: number; largest: number }
  >();
  for (let round = 0; round < rounds; round++) {
    let any = false;
    for (const w of work) {
      const { fp, pose, posed, joined } = w;
      const cw = correctiveWeights(body.skeleton, pose, book.list);
      const mix = new Float64Array(nv * 3);
      book.list.forEach((c, k) => {
        if (cw[k])
          for (let i = 0; i < mix.length; i++) mix[i] += c.offsets[i] * cw[k];
      });
      const off = new Float64Array(nv * 3);
      let count = 0,
        bestPairs = Infinity,
        bestCount = 0,
        stall = 0,
        firstPairs = -1;
      const bestOff = new Float64Array(nv * 3);
      for (let it = 0; it < 20; it++) {
        const rest = new Float64Array(nv * 3);
        for (let i = 0; i < rest.length; i++) rest[i] = BP[i] + mix[i] + off[i];
        const bp = skinLinear(rest, body.weights, posed);
        const vn = vertexNormals({ positions: bp, triangles: BT });
        const want = new Float64Array(nv * 3);
        const wantLen = new Float64Array(nv);
        let pairs = 0;
        // counted as the check counts them (the piece first: the count depends on the order)
        const c = crossPairs(joined.P, joined.T, bp, BT);
        for (const [fq, fb] of c.pairs) {
          if (!owns[pieceOf[fq]][fb] || crossedAtRest.has(fb)) continue;
          pairs++;
          const a = corner(joined.P, joined.T[3 * fq]),
            b = corner(joined.P, joined.T[3 * fq + 1]),
            cc = corner(joined.P, joined.T[3 * fq + 2]);
          const n0 = unit3(cross3(sub3(b, a), sub3(cc, a)));
          for (let k = 0; k < 3; k++) {
            const v = BT[3 * fb + k];
            if (w.drivers[v] < 0) continue;
            const own: V3 = [vn[3 * v], vn[3 * v + 1], vn[3 * v + 2]];
            // the cloth face's outward side is the skin's outward side
            const n = dot3(n0, own) < 0 ? scale3(n0, -1) : n0;
            const h = dot3(sub3(corner(bp, v), a), n);
            const d = Math.min(0.004, Math.max(0.0015, h + gap));
            if (d > wantLen[v]) {
              wantLen[v] = d;
              for (let j = 0; j < 3; j++) want[3 * v + j] = -n[j] * d;
            }
          }
        }
        if (firstPairs < 0) firstPairs = pairs;
        if (pairs < bestPairs) {
          bestPairs = pairs;
          bestOff.set(off);
          bestCount = count;
          stall = 0;
        } else if (++stall >= 4) break;
        if (!pairs) break;
        const delta = new Float64Array(nv * 3);
        const set = new Uint8Array(nv);
        for (let v = 0; v < nv; v++) {
          if (!(wantLen[v] > 0)) continue;
          const back = restPush(carrier, posed, v, corner(want, v));
          if (!back) continue;
          for (let k = 0; k < 3; k++) delta[3 * v + k] = back[k];
          set[v] = 1;
          count++;
        }
        for (let ring = 0; ring < 2; ring++) {
          const next = new Uint8Array(set);
          const add = new Float64Array(nv * 3);
          for (let v = 0; v < nv; v++) {
            if (set[v] || w.drivers[v] < 0) continue;
            let n = 0;
            const s: V3 = [0, 0, 0];
            for (const u of nbr[v])
              if (set[u]) {
                n++;
                for (let k = 0; k < 3; k++) s[k] += delta[3 * u + k];
              }
            if (!n) continue;
            for (let k = 0; k < 3; k++) add[3 * v + k] = (s[k] / n) * 0.5;
            next[v] = 1;
          }
          for (let i = 0; i < add.length; i++) delta[i] += add[i];
          set.set(next);
        }
        for (let v = 0; v < nv; v++) {
          for (let k = 0; k < 3; k++) off[3 * v + k] += delta[3 * v + k];
          // never deeper than depth in this pose (with what earlier rounds gave it)
          const l = Math.hypot(
            off[3 * v] + w.acc[3 * v],
            off[3 * v + 1] + w.acc[3 * v + 1],
            off[3 * v + 2] + w.acc[3 * v + 2],
          );
          if (l > depth)
            for (let k = 0; k < 3; k++)
              off[3 * v + k] =
                ((off[3 * v + k] + w.acc[3 * v + k]) * depth) / l -
                w.acc[3 * v + k];
        }
      }
      // the best step is kept; a pose the skin could not help gets nothing
      const prev = left.get(fp.name);
      let largest = prev?.largest ?? 0;
      for (let v = 0; v < nv; v++)
        largest = Math.max(
          largest,
          Math.hypot(bestOff[3 * v], bestOff[3 * v + 1], bestOff[3 * v + 2]),
        );
      left.set(fp.name, {
        first: prev?.first ?? firstPairs,
        pairs: bestPairs === Infinity ? 0 : bestPairs,
        moved: (prev?.moved ?? 0) + bestCount,
        largest,
      });
      if (!bestCount || bestPairs >= firstPairs) continue;
      any = true;
      // the bones that carry this pose's push get their keys (in every pose that turns them)
      for (let v = 0; v < nv; v++) {
        const b = w.drivers[v];
        if (
          b >= 0 &&
          Math.hypot(bestOff[3 * v], bestOff[3 * v + 1], bestOff[3 * v + 2])
        )
          used.add(b);
      }
      for (const b of used)
        if (!carriers.has(b)) {
          carriers.add(b);
          for (const x of work)
            if (moved(x.pose.angles[b]))
              x.keyOfBone.set(
                b,
                keyFor(
                  book,
                  body.skeleton,
                  x.pose,
                  x.fp.name,
                  b,
                  correctiveWeights(body.skeleton, x.pose, book.orig),
                ),
              );
        }
      addToKeys(book, w.drivers, w.keyOfBone, bestOff);
      for (let i = 0; i < bestOff.length; i++) w.acc[i] += bestOff[i];
    }
    if (!any) break;
  }
  const lines = poses.map((fp) => {
    const l = left.get(fp.name);
    if (!l?.moved) return `  ${fp.name}: no covered skin crossed`;
    return `  ${fp.name}: ${l.first} -> ${l.pairs} pairs; covered skin moved in up to ${(l.largest * 1000).toFixed(1)} mm`;
  });
  return {
    body: { ...body, correctives: book.list },
    reply: `compressBody: ${book.list.length - body.correctives.length} body keys\n${lines.join("\n")}`,
  };
}

/** Several surfaces as one (positions and faces appended; per-face keep flags joined, default 1). */
function joinSurfaces(
  parts: { P: Float64Array; T: Uint32Array; keep?: Uint8Array }[],
): { P: Float64Array; T: Uint32Array; keep: Uint8Array } {
  const P = new Float64Array(parts.reduce((s, x) => s + x.P.length, 0));
  const T = new Uint32Array(parts.reduce((s, x) => s + x.T.length, 0));
  const keep = new Uint8Array(T.length / 3).fill(1);
  let o = 0,
    ot = 0;
  for (const x of parts) {
    P.set(x.P, o);
    for (let i = 0; i < x.T.length; i++) T[ot + i] = x.T[i] + o / 3;
    if (x.keep) keep.set(x.keep, ot / 3);
    o += x.P.length;
    ot += x.T.length;
  }
  return { P, T, keep };
}

function keyFrom(
  name: string,
  driver: Corrective["driver"],
  offsets: Float64Array,
  P: Float64Array,
): Corrective {
  let count = 0,
    largest = 0,
    at: V3 = [0, 0, 0];
  for (let v = 0; v < offsets.length / 3; v++) {
    const l = Math.hypot(
      offsets[3 * v],
      offsets[3 * v + 1],
      offsets[3 * v + 2],
    );
    if (l > 5e-5) count++;
    if (l > largest) ((largest = l), (at = corner(P, v)));
  }
  return { name, driver, offsets, vertices: count, largest, at };
}

/** Neighbour lists of a face list. */
function neighbours(F: ArrayLike<number>, nv: number): number[][] {
  const s: Set<number>[] = Array.from({ length: nv }, () => new Set());
  for (let f = 0; f < F.length / 3; f++)
    for (let k = 0; k < 3; k++) {
      const a = F[3 * f + k],
        b = F[3 * f + ((k + 1) % 3)];
      s[a].add(b);
      s[b].add(a);
    }
  return s.map((x) => [...x]);
}
