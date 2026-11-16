// The starter pieces: each one statement, fitted to either base and any morphed person by
// `wearPiece`. They are examples of the statement as much as assets: copy one and change it.
import type { CutSpec, SoftSpec, FoldSpec, ZoneSpec } from "./soft.ts";
import { mirrorName } from "./body.ts";

/** A statement mirrored to the other side (names left <-> right, x negated). */
export function mirrored<T>(x: T): T {
  if (typeof x === "string") return mirrorName(x) as T;
  if (Array.isArray(x)) {
    if (x.length === 3 && x.every((n) => typeof n === "number"))
      return [-(x[0] as number), x[1], x[2]] as T;
    return x.map((y) => mirrored(y)) as T;
  }
  if (x && typeof x === "object") {
    const o: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(x))
      o[k] = k === "name" && typeof v === "string" ? `${v}_r` : mirrored(v);
    return o as T;
  }
  return x;
}

/** The statement and its mirror. */
export const both = <T>(x: T): T[] => [x, mirrored(x)];

const collar = (
  drop: number,
  tilt: number,
  band = 0.012,
  roll = 0.003,
): CutSpec => ({
  name: "collar",
  at: { bone: "neck", t: 0, offset: [0, -drop, 0] },
  out: { dir: "up", tilt: ["front", tilt] },
  band: { width: band, roll },
});
const hem = (below: number, band = 0.02, roll = 0.0025): CutSpec => ({
  name: "hem",
  at: { landmark: "navel", offset: [0, -below, 0] },
  out: "down",
  within: ["torso"],
  band: { width: band, roll },
});
const sleeve = (
  bone: string,
  t: number,
  band = 0.015,
  roll = 0.002,
): CutSpec => ({
  name: "cuff",
  at: { bone: `${bone}.L`, t },
  out: { bone: `${bone}.L` },
  within: ["left_arm"],
  band: { width: band, roll },
});
const elbowFolds = (): FoldSpec[] =>
  both({
    kind: "compress",
    at: { landmark: "left_elbow" },
    axis: { bone: "upper_arm.L" },
    count: 3,
    depth: 0.006,
    length: 0.12,
  } as FoldSpec);
const kneeFolds = (): FoldSpec[] =>
  both({
    kind: "compress",
    at: { landmark: "left_knee" },
    axis: { bone: "lower_leg.L" },
    count: 3,
    depth: 0.007,
    length: 0.14,
  } as FoldSpec);
const waistLoose = (mm: number): ZoneSpec => ({
  near: { landmark: "navel", offset: [0, -0.04, -0.08] },
  radius: 0.2,
  clearance: mm,
});

const UPPER = [
  "torso",
  "neck",
  "left_shoulder",
  "right_shoulder",
  "left_arm",
  "right_arm",
];
const LOWER = ["torso", "left_leg", "right_leg"];

/** The face opening of a hood: a plane in front of the ears, leaning back toward the chin. */
const faceOpening = (lean: number): CutSpec => ({
  name: "face",
  at: { landmark: "left_eye", offset: [-0.033, 0.03, -0.035] },
  out: { dir: "front", tilt: ["down", lean] },
  within: ["head", "neck"],
  band: { width: 0.022, roll: 0.006 },
});
const hoodZones = (): ZoneSpec[] => [
  {
    near: { landmark: "crown", offset: [0, 0.01, 0.02] },
    radius: 0.12,
    clearance: 0.03,
  },
  {
    near: { landmark: "crown", offset: [0, -0.08, -0.08] },
    radius: 0.12,
    clearance: 0.04,
  },
  { near: { landmark: "neck_front" }, radius: 0.06, clearance: 0.012 },
];
/** A yoke over the shoulders and the back: the cloak's top. */
const CLOAK_REGIONS = [
  "torso",
  "neck",
  "left_shoulder",
  "right_shoulder",
  "left_upper_arm",
  "right_upper_arm",
];
const cloakCuts = (): CutSpec[] => [
  ...both({
    name: "shoulder",
    at: { bone: "upper_arm.L", t: 0.22 },
    out: { bone: "upper_arm.L" },
    within: ["left_arm"],
    band: { width: 0.02, roll: 0.005 },
  } as CutSpec),
  {
    name: "front",
    at: { bone: "neck", t: 0, offset: [0, -0.05, 0.03] },
    out: { dir: "front", tilt: ["down", 38] },
    within: CLOAK_REGIONS,
    band: { width: 0.02, roll: 0.005 },
  },
  {
    name: "fall",
    at: { landmark: "left_shoulder", offset: [0, -0.07, 0] },
    out: "down",
    within: ["torso"],
  },
];
const cloak = (name: string, hood: "up" | "down"): SoftSpec => ({
  name,
  kind: "soft",
  layer: "outer",
  regions: hood === "up" ? ["head", ...CLOAK_REGIONS] : CLOAK_REGIONS,
  cuts: [
    ...(hood === "up" ? [faceOpening(22)] : []),
    ...cloakCuts(),
    ...(hood === "down"
      ? [
          {
            name: "neck",
            at: { bone: "neck", t: 0.5, offset: [0, 0.01, 0] },
            out: "up",
            band: { width: 0.03, roll: 0.012 },
          } as CutSpec,
        ]
      : []),
  ],
  clearance: 0.012,
  zones:
    hood === "up"
      ? hoodZones()
      : [
          {
            near: { bone: "neck", t: 0, offset: [0, 0, -0.06] },
            radius: 0.12,
            clearance: 0.05,
          },
        ],
  thickness: 0.006,
  facet: 0.045,
  stiffness: 0.6,
  folds:
    hood === "down"
      ? [
          {
            kind: "compress",
            at: { bone: "neck", t: 0, offset: [0, 0, -0.07] },
            axis: "up",
            count: 2,
            depth: 0.012,
            length: 0.1,
          },
        ]
      : [
          {
            kind: "bulge",
            at: { landmark: "crown", offset: [0, 0.02, 0.07] },
            radius: 0.07,
            depth: 0.012,
          },
        ],
  hang: {
    from: "fall",
    to: { landmark: "left_knee", offset: [0, 0.06, 0] },
    catch: ["torso", "left_leg", "right_leg"],
    clearance: 0.025,
    flare: 0.1,
    folds: { count: 7, depth: 0.02 },
    follow: 0.35,
  },
});

export const PIECES: Record<string, SoftSpec> = {
  cloak_hood_up: cloak("cloak_hood_up", "up"),
  cloak_hood_down: cloak("cloak_hood_down", "down"),
  tshirt: {
    name: "tshirt",
    kind: "soft",
    layer: "under",
    regions: UPPER,
    cuts: [collar(0.04, 30), hem(0.1), ...both(sleeve("upper_arm", 0.45))],
    clearance: 0.005,
    zones: [waistLoose(0.014)],
    thickness: 0.003,
    stiffness: 0.4,
    folds: [
      {
        kind: "hang",
        from: { landmark: "left_nipple", offset: [-0.05, -0.05, 0] },
        count: 3,
        depth: 0.006,
        length: 0.18,
        width: 0.2,
      },
    ],
  },
  longsleeve: {
    name: "longsleeve",
    kind: "soft",
    layer: "under",
    regions: UPPER,
    cuts: [
      collar(0.035, 30),
      hem(0.12),
      ...both(sleeve("forearm", 0.92, 0.02, 0.0025)),
    ],
    clearance: 0.005,
    zones: [waistLoose(0.012)],
    thickness: 0.003,
    stiffness: 0.4,
    folds: elbowFolds(),
  },
  trousers: {
    name: "trousers",
    kind: "soft",
    layer: "mid",
    regions: LOWER,
    cuts: [
      {
        name: "waist",
        at: { landmark: "navel", offset: [0, -0.035, 0] },
        out: { dir: "up", tilt: ["front", -8] },
        within: ["torso"],
        band: { width: 0.035, roll: 0.004 },
      },
      ...both({
        name: "ankle",
        at: { landmark: "left_ankle", offset: [0, 0.035, 0] },
        out: "down",
        within: ["left_leg"],
        band: { width: 0.025, roll: 0.003 },
      } as CutSpec),
    ],
    clearance: 0.007,
    zones: [
      ...both({
        near: { landmark: "left_ankle", offset: [0, 0.12, 0] },
        radius: 0.16,
        clearance: 0.018,
      } as ZoneSpec),
      ...both({
        near: { landmark: "left_knee" },
        radius: 0.12,
        clearance: 0.012,
      } as ZoneSpec),
    ],
    thickness: 0.004,
    stiffness: 0.55,
    folds: kneeFolds(),
  },
};
