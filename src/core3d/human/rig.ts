// The base bodies' rig defaults: which source bone goes to which of our bones, where the joints
// sit (from the base's own landmarks and the blend bands of its carried source weights), the
// default weight route, and which bones may weigh on which regions. Everything is computed from
// landmarks, regions and the carried weights by name, never stored per vertex index, so a remade
// base reruns it by one call (`baseRig`).
import type { FixedMesh } from "../soft/fixed/mesh.ts";
import { landmarkAt } from "../soft/fixed/mesh.ts";
import type { SculptStatement } from "../soft/fixed/sculpt.ts";
import { sculptFixed } from "../soft/fixed/sculpt.ts";
import type { Sex } from "./base.ts";
import { baseBones } from "./base.ts";
import { FINGERS, groupRegions } from "./regions.ts";
import type { V3 } from "../rig/math.ts";
import { add, dist, lerp, mirrorX, norm, perp, scl, sub } from "../rig/math.ts";
import type { Skeleton, SkeletonSpec } from "../rig/skeleton.ts";
import { buildSkeleton, mirrorLimits } from "../rig/skeleton.ts";
import { humanoidSkeleton } from "../rig/humanoid.ts";
import type { CarriedWeights } from "../rig/carried.ts";
import { bandPoint, carriedWeights, namedShares } from "../rig/carried.ts";
import type { RegionTriMesh, WeightEdit } from "../rig/edit.ts";
import { editWeights } from "../rig/edit.ts";
import type { Weights } from "../rig/weights.ts";
import { autoWeights, denseOf, packWeights } from "../rig/weights.ts";
import type { PoseSpec } from "../rig/pose.ts";
import { GIRDLE } from "../rig/girdle.ts";
import type { Corrective } from "../rig/corrective.ts";
import { makeCorrective, mirrorCorrective } from "../rig/corrective.ts";

/** Our five-finger names in the source's order (finger1 is the thumb). */
const OUR_FINGERS = ["thumb", "index", "middle", "ring", "little"] as const;

/** Source (open human-maker hm08 skeleton) bone name to our humanoid bone name. */
export function sourceToHumanoid(src: string): string | null {
  const m = /^(.*?)(\.[LR])?$/.exec(src)!;
  const b = m[1];
  const s = m[2] ?? "";
  let f = /^finger(\d)-(\d)$/.exec(b);
  if (f) return `${OUR_FINGERS[+f[1] - 1]}_${f[2]}${s}`;
  if (/^toe\d-\d$/.test(b)) return `toes${s}`;
  const table: Record<string, string> = {
    root: "hips",
    spine05: "hips",
    pelvis: "hips",
    spine04: "spine",
    spine03: "spine",
    spine02: "chest",
    spine01: "upper_chest",
    breast: "upper_chest",
    neck01: "neck",
    neck02: "neck",
    neck03: "neck",
    clavicle: "shoulder",
    shoulder01: "shoulder",
    upperarm01: "upper_arm",
    upperarm02: "upper_arm",
    lowerarm01: "forearm",
    lowerarm02: "forearm_twist",
    wrist: "hand",
    metacarpal1: "hand",
    metacarpal2: "hand",
    metacarpal3: "hand",
    metacarpal4: "hand",
    upperleg01: "upper_leg",
    upperleg02: "upper_leg",
    lowerleg01: "lower_leg",
    lowerleg02: "lower_leg",
    foot: "foot",
  };
  if (table[b])
    return `${table[b]}${["hips", "spine", "chest", "upper_chest", "neck"].includes(table[b]) ? "" : s}`;
  // the head and every face bone (jaw, eyes, lids, lips, tongue)
  return "head";
}

/** The base's carried source weights, ready for `carriedWeights`. */
export function baseCarried(f: FixedMesh): CarriedWeights {
  const bi = f.carried.perVertex.source_bone;
  const bw = f.carried.perVertex.source_weight;
  if (!bi || !bw)
    throw new Error(
      "base rig: the body carries no source_bone / source_weight; load it with loadBase(sex)",
    );
  return {
    bones: baseBones(),
    index: bi.data,
    share: bw.data,
    stride: bi.stride,
  };
}

/**
 * The mesh with one region per triangle from the body's leaf regions (a face takes the leaf most
 * of its corners are in), so weight edits can name leaves (`left_index_2`).
 */
export function baseRegionMesh(
  f: FixedMesh,
  positions: Float64Array = f.positions,
): RegionTriMesh {
  const groups = groupRegions();
  const leaves = f.regions.filter((r) => !groups[r.name]);
  const leafOf = new Int32Array(f.positions.length / 3).fill(-1);
  leaves.forEach((r, i) => {
    for (const v of r.vertices) leafOf[v] = i;
  });
  const T = f.triangles;
  const region = new Uint32Array(T.length / 3);
  for (let t = 0; t < T.length / 3; t++) {
    const a = leafOf[T[3 * t]],
      b = leafOf[T[3 * t + 1]],
      c = leafOf[T[3 * t + 2]];
    region[t] = Math.max(0, b === c ? b : a);
  }
  return {
    positions,
    triangles: T,
    region,
    regions: leaves.map((r) => ({ name: r.name })),
  };
}

/** Leaf names of a region or group of the base. */
export function leavesOf(name: string): string[] {
  const g = groupRegions();
  return g[name] ? g[name].flatMap((n) => leavesOf(n)) : [name];
}

/**
 * Flexion limits (degrees) of the three finger joints and of the thumb's three bones: a fist is
 * the upper limits (base joint 90, middle 100, end 75).
 */
export const FINGER_X: Record<"finger" | "thumb", [number, number][]> = {
  finger: [
    [-20, 90],
    [0, 100],
    [0, 75],
  ],
  thumb: [
    [-15, 45],
    [-10, 55],
    [-10, 80],
  ],
};

export interface BaseSkeleton {
  skeleton: Skeleton;
  spec: SkeletonSpec;
  /** Joint name to where it came from: "band" (carried weights) or "landmark". */
  joints: Record<string, string>;
  reply: string;
}

/**
 * The humanoid skeleton of a base body: H2's humanoid set with five fingers, every limb and finger
 * joint at the middle of its carried blend band (a landmark when the band is missing), finger
 * hinges toward the palm, the thumb's toward the little finger's base.
 */
export function baseSkeleton(f: FixedMesh): BaseSkeleton {
  const L = (n: string) => landmarkAt(f, n, f.positions) as V3;
  const nf = L("neck_front");
  const crown = L("crown");
  const neck: V3 = [0, nf[1], (nf[2] + crown[2]) / 2 - 0.02];
  const hipsMid = lerp(L("left_hip"), L("right_hip"), 0.5);
  const lm: Record<string, V3> = {
    crown,
    chin: L("chin"),
    neck,
    pelvis: [0, hipsMid[1] + 0.06, hipsMid[2]],
    "shoulder.L": L("left_shoulder"),
    "elbow.L": L("left_elbow"),
    "wrist.L": L("left_wrist"),
    "hand_tip.L": L("left_tip_middle"),
    "thumb_base.L": L("left_knuckle_thumb"),
    "thumb_tip.L": L("left_tip_thumb"),
    "index_base.L": L("left_knuckle_index"),
    "little_base.L": L("left_knuckle_little"),
    "hip.L": L("left_hip"),
    "knee.L": L("left_knee"),
    "ankle.L": L("left_ankle"),
    "toe.L": L("left_toe_2_tip"),
  };
  const spec = humanoidSkeleton(lm, { fingers: "five" });
  const nv = f.positions.length / 3;
  const { columns } = namedShares(nv, baseCarried(f), sourceToHumanoid);
  const mesh = { positions: f.positions, triangles: f.triangles };
  const joints: Record<string, string> = {};
  const by = new Map(spec.bones.map((b) => [b.name, b]));
  const band = (a: string, b: string, fallback: V3): V3 => {
    const p = bandPoint(mesh, columns.get(a), columns.get(b));
    joints[`${a}/${b}`] = p ? "band" : "landmark";
    return p ? p.point : fallback;
  };
  const setJoint = (parent: string, child: string, at: V3) => {
    const p = by.get(parent),
      c = by.get(child);
    if (p) p.tail = at;
    if (c) c.head = at;
  };
  // left side from bands; the right side mirrors it (the base is mirror-symmetric)
  const S = ".L";
  const g = (n: string) => by.get(n + S)!;
  const shoulderJ = band(`shoulder${S}`, `upper_arm${S}`, g("upper_arm").head);
  const elbowJ = band(`upper_arm${S}`, `forearm${S}`, g("forearm").head);
  const midJ = band(
    `forearm${S}`,
    `forearm_twist${S}`,
    g("forearm_twist").head,
  );
  const wristJ = band(`forearm_twist${S}`, `hand${S}`, g("hand").head);
  setJoint(`shoulder${S}`, `upper_arm${S}`, shoulderJ);
  setJoint(`upper_arm${S}`, `forearm${S}`, elbowJ);
  // the twist bone starts where the carried forearm bones blend, kept on the elbow-wrist line
  const fl = dist(elbowJ, wristJ);
  const tMid = Math.max(0.3, Math.min(0.7, dist(elbowJ, midJ) / fl));
  setJoint(`forearm${S}`, `forearm_twist${S}`, lerp(elbowJ, wristJ, tMid));
  setJoint(`forearm_twist${S}`, `hand${S}`, wristJ);
  // the palm's facing from its own regions: palm side minus back of the hand
  const centre = (names: string[]) => {
    let c: V3 = [0, 0, 0],
      n = 0;
    for (const r of f.regions)
      if (names.includes(r.name))
        for (const v of r.vertices) {
          c = add(c, [
            f.positions[3 * v],
            f.positions[3 * v + 1],
            f.positions[3 * v + 2],
          ]);
          n++;
        }
    return scl(c, 1 / Math.max(1, n));
  };
  const palmC = centre(["left_palm"]);
  const backC = centre(["left_hand_back"]);
  // finger joints
  const base: Record<string, V3> = {};
  for (const fi of FINGERS) {
    const n = (k: number) => `${fi}_${k}${S}`;
    const tip = L(`left_tip_${fi}`);
    const j1 = band(`hand${S}`, n(1), by.get(n(1))!.head);
    const j2 = band(n(1), n(2), by.get(n(2))!.head);
    const j3 = band(n(2), n(3), by.get(n(3))!.head);
    base[fi] = j1;
    const b1 = by.get(n(1))!,
      b2 = by.get(n(2))!,
      b3 = by.get(n(3))!;
    // the thumb's first bone (its metacarpal) starts near the wrist, not at the short carried
    // band, so it has the length to swing across the palm
    b1.head = fi === "thumb" ? lerp(wristJ, j2, 0.3) : j1;
    b1.tail = j2;
    b2.head = j2;
    b2.tail = j3;
    b3.head = j3;
    b3.tail = tip;
  }
  const palmN = norm(sub(palmC, backC));
  // the hand bone runs from the wrist to the middle finger's base joint
  g("hand").tail = base.middle;
  g("hand").bend = perp(palmN, norm(sub(base.middle, wristJ)));
  for (const fi of FINGERS) {
    for (let k = 1; k <= 3; k++) {
      const b = by.get(`${fi}_${k}${S}`)!;
      b.limits = {
        ...b.limits,
        x: FINGER_X[fi === "thumb" ? "thumb" : "finger"][k - 1],
      };
      by.get(`${fi}_${k}.R`)!.limits = {
        ...by.get(`${fi}_${k}.R`)!.limits,
        x: b.limits.x,
      };
      const dir = norm(sub(b.tail, b.head));
      let bend: V3;
      if (fi === "thumb") {
        // the thumb folds across the palm toward the little finger's base
        const across = norm(sub(base.little, b.head));
        bend = perp(norm(add(scl(palmN, 0.5), across)), dir);
      } else bend = perp(palmN, dir);
      b.bend = norm(bend);
    }
  }
  // the hand socket: in the palm, its axis across the palm (thumb side)
  const thumbSide = norm(sub(base.index, base.little));
  const grip = spec.sockets?.find((s) => s.name === "grip.L");
  if (grip) {
    grip.at = add(lerp(wristJ, base.middle, 0.62), scl(palmN, 0.025));
    grip.axis = thumbSide;
  }
  // legs
  const hipJ = band("hips", `upper_leg${S}`, g("upper_leg").head);
  const kneeJ = band(`upper_leg${S}`, `lower_leg${S}`, g("lower_leg").head);
  const ankleJ = band(`lower_leg${S}`, `foot${S}`, g("foot").head);
  // the hip's band lies round the groin and buttock, below and in front of the joint: keep the
  // landmark's height and depth and take only its side from the band
  const hipAt: V3 = [
    g("upper_leg").head[0],
    g("upper_leg").head[1],
    g("upper_leg").head[2],
  ];
  void hipJ;
  setJoint("hips", `upper_leg${S}`, hipAt);
  g("upper_leg").head = hipAt;
  setJoint(`upper_leg${S}`, `lower_leg${S}`, kneeJ);
  setJoint(`lower_leg${S}`, `foot${S}`, ankleJ);
  // the arm crosses the chest when raised forward (a support hand under a rifle's fore-end):
  // 40 degrees more inward swing than the humanoid default
  const ua = g("upper_arm");
  if (ua.limits?.z)
    ua.limits = { ...ua.limits, z: [ua.limits.z[0] - 40, ua.limits.z[1]] };
  // right side: the mirror of the left
  for (const b of spec.bones) {
    if (!b.name.endsWith(".R")) continue;
    const l = by.get(b.name.replace(/\.R$/, ".L"))!;
    b.head = mirrorX(l.head);
    b.tail = mirrorX(l.tail);
    if (l.bend) b.bend = mirrorX(l.bend);
    if (l.limits) b.limits = mirrorLimits(l.limits);
  }
  for (const s of spec.sockets ?? [])
    if (s.name === "grip.R" && grip) {
      s.at = mirrorX(grip.at);
      s.axis = grip.axis ? mirrorX(grip.axis) : undefined;
    }
  // the clavicles follow the arms (the girdle's ratios) wherever a pose leaves them free
  spec.girdle = GIRDLE;
  const { skeleton, reply } = buildSkeleton(spec);
  const fromBand = Object.values(joints).filter((x) => x === "band").length;
  return {
    skeleton,
    spec,
    joints,
    reply: `${reply.split("\n")[0]}\njoints: ${fromBand} of ${Object.keys(joints).length} placed at the middle of their carried blend band, the rest at landmarks; hip joints at the landmarks; fingers bend toward the palm, the thumb toward the little finger's base`,
  };
}

/**
 * Which bones may weigh where (the finger rule): each finger bone only on its own finger (its
 * phalanx and the next ones) plus a band over the knuckle ring; the thumb's first bone also on the
 * palm's thumb side. `reach` is the surface distance of that band, metres.
 */
export function confineStatements(
  side: "L" | "R",
  reach = { knuckle: 0.012, palm: 0.02 },
): {
  op: "confine";
  bones: string[];
  to: { region: string[] };
  reach: number;
}[] {
  const s = side === "L" ? "left" : "right";
  const out: {
    op: "confine";
    bones: string[];
    to: { region: string[] };
    reach: number;
  }[] = [];
  for (const fi of FINGERS) {
    const own = [1, 2, 3].map((k) => `${s}_${fi}_${k}`);
    if (fi === "thumb")
      out.push({
        op: "confine",
        bones: [`thumb_1.${side}`],
        to: { region: [...own, `${s}_palm`, `${s}_hand_back`] },
        reach: 0,
      });
    else
      out.push({
        op: "confine",
        bones: [`${fi}_1.${side}`],
        to: { region: own },
        reach: reach.knuckle,
      });
    out.push({
      op: "confine",
      bones: [`${fi}_2.${side}`, `${fi}_3.${side}`],
      to: { region: own.slice(1) },
      reach: reach.knuckle,
    });
  }
  void reach.palm;
  return out;
}

/** The bends the defaults are measured on (left side; the right mirrors it). */
export const BENDS: { name: string; joint: string; pose: PoseSpec }[] = [
  {
    name: "elbow 90",
    joint: "forearm.L",
    pose: {
      name: "elbow 90",
      bones: { "upper_arm.L": { x: 30 }, "forearm.L": { x: 90 } },
    },
  },
  {
    name: "elbow 140",
    joint: "forearm.L",
    pose: {
      name: "elbow 140",
      // the upper arm out, back and turned so the folded forearm lays the hand
      // beside the shoulder, clear of the chest and head
      bones: {
        "upper_arm.L": { x: -28, y: 51, z: 71 },
        "forearm.L": { x: 140 },
        "hand.L": { x: -60 },
      },
    },
  },
  {
    name: "knee 120",
    joint: "lower_leg.L",
    pose: { name: "knee 120", bones: { "lower_leg.L": { x: 120 } } },
  },
  {
    name: "knee 150",
    joint: "lower_leg.L",
    pose: { name: "knee 150", bones: { "lower_leg.L": { x: 150 } } },
  },
  {
    name: "hip 110",
    joint: "upper_leg.L",
    pose: { name: "hip 110", bones: { "upper_leg.L": { x: 110 } } },
  },
  {
    name: "shoulder up",
    joint: "upper_arm.L",
    pose: { name: "shoulder up", bones: { "upper_arm.L": { z: 100 } } },
  },
  {
    name: "shoulder forward",
    joint: "upper_arm.L",
    pose: { name: "shoulder forward", bones: { "upper_arm.L": { x: 90 } } },
  },
  {
    name: "shoulder across",
    joint: "upper_arm.L",
    pose: {
      name: "shoulder across",
      bones: { "upper_arm.L": { x: 80, z: -45 } },
    },
  },
  {
    name: "hip 90",
    joint: "upper_leg.L",
    pose: { name: "hip 90", bones: { "upper_leg.L": { x: 90 } } },
  },
  {
    name: "wrist 70",
    joint: "hand.L",
    pose: { name: "wrist 70", bones: { "hand.L": { x: 70 } } },
  },
  {
    name: "wrist twist 90",
    joint: "hand.L",
    pose: { name: "wrist twist 90", bones: { "hand.L": { y: 90 } } },
  },
  {
    name: "neck 40",
    joint: "neck",
    pose: { name: "neck 40", bones: { neck: { x: 40 }, head: { x: 20 } } },
  },
  ...FINGERS.map((fi) => ({
    name: `${fi} curl`,
    joint: `${fi}_2.L`,
    // three quarters of the way to the fist limits: the tip stays clear of the palm (a full fist
    // is closed to contact by `handPose`)
    pose: { name: `${fi} curl`, curl: { [`${fi}.L`]: 0.75 } } as PoseSpec,
  })),
];

/**
 * The deep bends every default is held to (crossings 0 to 2, thickness 0.95 to 1.05, as a file
 * plays them): elbow 90, 120, 140, knee 90, 120, 150, hip 90, 110 (left; the right mirrors it).
 */
export const DEEP_BENDS: { name: string; joint: string; pose: PoseSpec }[] = [
  ...["elbow 90"].map((n) => BENDS.find((b) => b.name === n)!),
  {
    name: "elbow 120",
    joint: "forearm.L",
    pose: {
      name: "elbow 120",
      bones: {
        "upper_arm.L": { x: -28, y: 51, z: 71 },
        "forearm.L": { x: 120 },
        "hand.L": { x: -60 },
      },
    },
  },
  ...["elbow 140"].map((n) => BENDS.find((b) => b.name === n)!),
  {
    name: "knee 90",
    joint: "lower_leg.L",
    pose: { name: "knee 90", bones: { "lower_leg.L": { x: 90 } } },
  },
  ...["knee 120", "knee 150", "hip 90", "hip 110"].map((n) =>
    BENDS.find((b) => b.name === n)!,
  ),
];

/** Joint smoothing statements: a few passes in a sphere round each limb joint (both sides). */
export function jointSmoothing(sk: Skeleton): WeightEdit[] {
  const out: WeightEdit[] = [];
  const at: [string, number][] = [
    ["upper_arm", 0.05],
    ["forearm", 0.045],
    ["upper_leg", 0.07],
    ["lower_leg", 0.06],
  ];
  for (const S of ["L", "R"])
    for (const [b, r] of at) {
      const i = sk.byName.get(`${b}.${S}`);
      if (i === undefined) continue;
      out.push({
        op: "smooth",
        where: { sphere: { centre: sk.bones[i].head, radius: r } },
        passes: 3,
      });
    }
  return out;
}

/** The finger rule as weight edits on both hands. */
export function fingerRule(): WeightEdit[] {
  return [...confineStatements("L"), ...confineStatements("R")];
}

/** The weight routes measured for the default: carried, heat, carried smoothed, and an even blend. */
export function weightRoutes(
  f: FixedMesh,
  sk: Skeleton,
): Record<string, { weights: Weights; reply: string }> {
  const mesh = baseRegionMesh(f);
  const carried = carriedWeights(mesh, sk, baseCarried(f), sourceToHumanoid);
  const heat = autoWeights(mesh, sk);
  const nv = f.positions.length / 3;
  const a = denseOf(carried.weights, nv, sk.bones.length);
  const b = denseOf(heat.weights, nv, sk.bones.length);
  const blend = packWeights(
    a.map((c, i) => c.map((x, v) => 0.5 * x + 0.5 * b[i][v])),
    nv,
  );
  const smooth = editWeights(mesh, sk, carried.weights, [
    ...jointSmoothing(sk),
    ...fingerRule(),
  ]);
  const blendR = editWeights(mesh, sk, blend, fingerRule());
  return {
    carried,
    heat,
    "carried+smooth+rule": smooth,
    "blend+rule": blendR,
  };
}

export interface BaseWeights {
  weights: Weights;
  route: string;
  reply: string;
}

/** The default weights of a base body (the route chosen by measurement, see the H3 note). */
export function baseWeights(
  f: FixedMesh,
  sk: Skeleton,
  opts: { smoothing?: boolean } = {},
): BaseWeights {
  const mesh = baseRegionMesh(f);
  const carried = carriedWeights(mesh, sk, baseCarried(f), sourceToHumanoid);
  const smooth = opts.smoothing ?? DEFAULTS.smoothing;
  const e = editWeights(mesh, sk, carried.weights, [
    ...(smooth ? jointSmoothing(sk) : []),
    ...fingerRule(),
  ]);
  return {
    weights: e.weights,
    route: smooth ? "carried+smooth+rule" : "carried+rule",
    reply: `${carried.reply}\n${e.lines.length} edits: ${smooth ? "joint smoothing at shoulders, elbows, hips and knees; " : ""}the finger rule on both hands`,
  };
}

/**
 * The base rig's defaults: joint smoothing in the weights, and the corrective target per joint.
 * "volume" (the toolset's volume-keeping skin with the fold held apart, so a file keeps the
 * thickness) at the shoulders, hips, knees and wrists, where it measured thicker with no more
 * crossings; "fold" at the elbows, neck and fingers, where the volume target measured thinner or
 * crossed more (H4 bends proof). A `target` given to `baseRig` applies to every joint.
 */
export const DEFAULTS: {
  smoothing: boolean;
  volumeJoints: string[];
  keepJoints: string[];
} = {
  smoothing: true,
  volumeJoints: ["upper_arm", "upper_leg", "lower_leg", "hand"],
  // the deep-bend joints whose ring keeps its thickness (H6)
  keepJoints: ["forearm", "lower_leg", "upper_leg"],
};

/** The corrective target the base rig uses at a joint by default. */
export function defaultTarget(joint: string): "fold" | "volume" {
  return DEFAULTS.volumeJoints.includes(joint.replace(/\.[LR]$/, ""))
    ? "volume"
    : "fold";
}

/**
 * The correctives the base makes by default: per side, each stated bend's joint at its key, and
 * every finger joint at a fist. Keys of one bone blend between each other (see `correctiveWeights`).
 */
export interface CorrectiveKey {
  joint: string;
  pose: PoseSpec;
  /** Keyed on the bone's direction only (shoulder and hip: their twist does not move the weight). */
  swing?: boolean;
  /** A midline key made once more for the opposite turn ("y": the twist the other way). */
  twin?: "y";
}

/** Ball joints: their correctives are keyed on the bone's direction. */
const BALL = /^(upper_arm|upper_leg)\./;

/**
 * Keys beyond the measured bends: the arm far across the chest and overhead (both with the
 * clavicle coupled), and the trunk's twist shared over the three spine bones.
 */
export const EXTRA_KEYS: CorrectiveKey[] = [
  {
    joint: "upper_arm.L",
    pose: {
      name: "shoulder across deep",
      bones: { "upper_arm.L": { x: 75, z: -65 } },
    },
  },
  {
    joint: "upper_arm.L",
    pose: { name: "shoulder overhead", bones: { "upper_arm.L": { z: 150 } } },
  },
  ...(["spine", "chest", "upper_chest"] as const).map((j) => ({
    joint: j,
    pose: {
      name: "spine twist",
      bones: { spine: { y: 14 }, chest: { y: 13 }, upper_chest: { y: 9 } },
    },
    twin: "y" as const,
  })),
];

export const CORRECTIVE_KEYS: CorrectiveKey[] = [
  ...[
    ...BENDS.filter(
      (b) => !b.name.endsWith("curl") && b.name !== "wrist twist 90",
    ).map((b) => ({ joint: b.joint, pose: b.pose }) as CorrectiveKey),
    // the deep bends between the measured keys (a ring kept at 120 would swell a 90 bend)
    ...DEEP_BENDS.filter((d) => !BENDS.includes(d)).map(
      (b) => ({ joint: b.joint, pose: b.pose }) as CorrectiveKey,
    ),
    ...EXTRA_KEYS,
  ].map((k) => ({
    ...k,
    ...(BALL.test(k.joint) ? { swing: true } : {}),
  })),
  ...FINGERS.flatMap((fi) =>
    [1, 2, 3].map((k) => ({
      joint: `${fi}_${k}.L`,
      pose: { name: `${fi} fist`, curl: { [`${fi}.L`]: 1 } } as PoseSpec,
    })),
  ),
];

export interface BaseRig {
  skeleton: Skeleton;
  weights: Weights;
  correctives: Corrective[];
  /** The mesh with leaf regions (for weight edits by region). */
  mesh: RegionTriMesh;
  reply: string;
}

/**
 * The whole rig of a base body by one call: skeleton, default weights, correctives on both sides.
 * `correctives: false` skips them (faster, for weight work).
 */
export function baseRig(
  f: FixedMesh,
  opts: {
    correctives?: boolean;
    smoothing?: boolean;
    target?: "fold" | "volume";
    /**
     * Thickness kept at the deep-bend joints (DEFAULTS.keepJoints); default on, off when one
     * `target` is stated for every joint (the H3 / H4 results).
     */
    keep?: boolean;
  } = {},
): BaseRig {
  const t0 = performance.now();
  const sk = baseSkeleton(f);
  const bw = baseWeights(
    f,
    sk.skeleton,
    opts.smoothing === undefined ? {} : { smoothing: opts.smoothing },
  );
  const mesh = baseRegionMesh(f);
  const correctives: Corrective[] = [];
  const lines: string[] = [];
  if (opts.correctives !== false) {
    // one finger's joints are made in order, each with the ones before it on
    let acc: Float64Array | null = null;
    let lastPose = "";
    for (const k of CORRECTIVE_KEYS) {
      if (k.pose.name !== lastPose) acc = null;
      lastPose = k.pose.name;
      // (the skeleton's girdle sets the clavicle from the arm when the key is solved)
      const r = makeCorrective(mesh, sk.skeleton, bw.weights, {
        joint: k.joint,
        pose: k.pose,
        target: opts.target ?? defaultTarget(k.joint),
        ...((opts.keep ?? opts.target === undefined) &&
        DEFAULTS.keepJoints.includes(k.joint.replace(/\.[LR]$/, "")) &&
        // the elbow's deeper keys keep their fold (a forearm guard or sleeve rides there)
        !/^elbow 1[24]0/.test(k.pose.name)
          ? { keep: 1 }
          : {}),
        ...(acc ? { with: acc } : {}),
        ...(k.swing ? { swing: true } : {}),
      });
      if (r.corrective.vertices === 0) continue;
      if (/fist$|twist$/.test(k.pose.name)) {
        acc = acc ?? new Float64Array(f.positions.length);
        for (let i = 0; i < acc.length; i++) acc[i] += r.corrective.offsets[i];
      }
      correctives.push(r.corrective);
      lines.push(r.reply);
      if (k.twin === "y") {
        correctives.push(
          mirrorCorrective(
            r.corrective,
            f.mirror,
            r.corrective.name.replace(
              /_(-?\d+)_(-?\d+)$/,
              (_, y: string, z: string) => `_${-Number(y)}_${-Number(z)}`,
            ),
            r.corrective.driver.bone,
          ),
        );
      }
      // a bone on the midline (the neck) has one corrective for both sides
      if (!r.corrective.driver.bone.endsWith(".L")) continue;
      const right = mirrorCorrective(
        r.corrective,
        f.mirror,
        r.corrective.name.replace(/_L_/, "_R_"),
        r.corrective.driver.bone.replace(/\.L$/, ".R"),
      );
      correctives.push(right);
    }
  }
  return {
    skeleton: sk.skeleton,
    weights: bw.weights,
    correctives,
    mesh,
    reply: [
      sk.reply,
      bw.reply,
      `correctives: ${correctives.length} (left made, right mirrored); ${Math.round(performance.now() - t0)} ms`,
      ...lines,
    ].join("\n"),
  };
}

export type { Sex };

/**
 * Edits a corrective with H1 sculpt statements. The statements work on the body at rest with the
 * corrective fully applied (its rest-space shape), so a `move` or `inflate` there is what the
 * player adds at the full bend; the new offsets are the sculpted result minus the plain rest body.
 * `symmetric` defaults to false here (a corrective belongs to one side).
 */
export function editCorrective(
  f: FixedMesh,
  c: Corrective,
  statements: SculptStatement[],
): { corrective: Corrective; reply: string } {
  const P = Float64Array.from(f.positions);
  for (let i = 0; i < P.length; i++) P[i] += c.offsets[i] ?? 0;
  const g: FixedMesh = { ...f, positions: P };
  const lines: string[] = [];
  for (const s of statements)
    lines.push(...sculptFixed(g, { symmetric: false, ...s }));
  const offsets = new Float64Array(P.length);
  const vertices: number[] = [];
  let largest = 0,
    at = -1;
  for (let v = 0; v < P.length / 3; v++) {
    let d2 = 0;
    for (let q = 0; q < 3; q++) {
      const d = g.positions[3 * v + q] - f.positions[3 * v + q];
      offsets[3 * v + q] = d;
      d2 += d * d;
    }
    if (d2 > 2.5e-9) vertices.push(v);
    if (d2 > largest * largest) {
      largest = Math.sqrt(d2);
      at = v;
    }
  }
  const corrective: Corrective = {
    ...c,
    offsets,
    vertices: vertices.length,
    largest,
    at: [f.positions[3 * at], f.positions[3 * at + 1], f.positions[3 * at + 2]],
  };
  return {
    corrective,
    reply: `corrective ${c.name} edited by ${statements.length} sculpt statement(s): ${vertices.length} vertices offset, largest ${(largest * 1000).toFixed(1)} mm (was ${(c.largest * 1000).toFixed(1)} mm)${lines.length ? "; " + lines.join("; ") : ""}`,
  };
}
