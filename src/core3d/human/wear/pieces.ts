// The starter pieces: each one statement, fitted to either base and any morphed person by
// `wearPiece`. They are examples of the statement as much as assets: copy one and change it.
import type {
  CutSpec,
  SoftSpec,
  FoldSpec,
  ZoneSpec,
  FallSpec,
} from "./soft.ts";
import type { PatchSpec, SeamSpec } from "./detail.ts";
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
    // names and the references to them (an edge's cut, a hang's opening, a drape's held cuts)
    for (const [k, v] of Object.entries(x))
      o[k] =
        (k === "name" || k === "cut" || k === "from") && typeof v === "string"
          ? `${v}_r`
          : k === "size" || k === "cells"
            ? v
            : k === "hold" && Array.isArray(v)
              ? v.map((s) => `${s}_r`)
              : mirrored(v);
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
            at: { landmark: "crown", offset: [0, 0.05, -0.05] },
            radius: 0.12,
            depth: 0.06,
            shape: "point",
          },
          {
            kind: "bulge",
            at: { landmark: "crown", offset: [0, -0.06, -0.12] },
            radius: 0.1,
            depth: 0.02,
          },
        ],
  // the hang is a stated drape already: no settle (it would pull the flare and folds straight)
  drape: false,
  edges: [
    ...(hood === "up"
      ? [{ cut: "face", kind: "rim", height: 0.03, thickness: 0.008 } as const]
      : []),
    { cut: "front", kind: "band", height: 0.03, thickness: 0.006 },
  ],
  seams: [{ name: "spine", at: { bone: "spine" }, out: "left" }],
  hang: {
    from: "fall",
    to: { landmark: "left_knee", offset: [0, 0.02, 0] },
    catch: ["torso", "left_leg", "right_leg"],
    clearance: 0.03,
    flare: 0.22,
    folds: { count: 7, depth: 0.075 },
    follow: 0.35,
  },
});

/** Upper-body seams: side and shoulder line (one plane front to back), armholes. */
const upperSeams = (): SeamSpec[] => [
  { name: "side", at: { landmark: "left_shoulder" }, out: "front" },
  ...both({
    name: "armhole",
    at: { bone: "upper_arm.L", t: 0.08 },
    out: { bone: "upper_arm.L" },
    reach: 0.16,
  } as SeamSpec),
];
/** Ease under the bust and at the back waist: the cloth stands off there before it settles. */
const upperEase = (mm: number): ZoneSpec[] => [
  waistLoose(mm),
  {
    near: { landmark: "navel", offset: [0, 0.08, 0.02] },
    radius: 0.16,
    clearance: mm,
  },
];
/** Pull folds from the armpits toward the chest and back (where a sleeve pulls the body). */
const armpitPulls = (): FoldSpec[] =>
  both({
    kind: "pull",
    at: { bone: "upper_arm.L", t: 0.1, offset: [0, -0.04, 0.05] },
    to: { landmark: "navel", offset: [0.04, 0.12, 0.08] },
    count: 3,
    depth: 0.005,
    spread: 18,
  } as FoldSpec);
/** Belt loops round the waistband: front, side and back on each side. */
const beltLoops = (y: number): PatchSpec[] =>
  [
    [0.085, 0.16],
    [0.17, 0],
    [0.07, -0.22],
  ].flatMap(([x, z], i) =>
    both({
      name: `belt_loop_${i}`,
      at: { landmark: "navel", offset: [x, y, z] },
      size: [0.012, 0.05],
      thickness: 0.009,
      cells: [1, 2],
    } as PatchSpec),
  );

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
    zones: upperEase(0.016),
    thickness: 0.003,
    stiffness: 0.4,
    fall: [{ region: ["torso"], taper: 0.22 }],
    drape: { hold: ["collar"] },
    edges: [
      { cut: "collar", kind: "band", height: 0.016, thickness: 0.004 },
      { cut: "hem", kind: "band", height: 0.02, thickness: 0.0035 },
      { cut: "cuff", kind: "band", height: 0.018, thickness: 0.0035 },
      { cut: "cuff_r", kind: "band", height: 0.018, thickness: 0.0035 },
    ],
    seams: upperSeams(),
    folds: [
      {
        kind: "hang",
        from: { landmark: "left_nipple", offset: [-0.05, -0.05, 0] },
        count: 3,
        depth: 0.006,
        length: 0.18,
        width: 0.2,
      },
      ...armpitPulls(),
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
    zones: upperEase(0.014),
    thickness: 0.003,
    stiffness: 0.4,
    fall: [{ region: ["torso"], taper: 0.22 }],
    drape: { hold: ["collar"] },
    edges: [
      { cut: "collar", kind: "collar", height: 0.03, thickness: 0.003 },
      { cut: "hem", kind: "band", height: 0.02, thickness: 0.0035 },
      { cut: "cuff", kind: "band", height: 0.05, thickness: 0.004 },
      { cut: "cuff_r", kind: "band", height: 0.05, thickness: 0.004 },
    ],
    seams: upperSeams(),
    folds: [
      ...elbowFolds(),
      ...armpitPulls(),
      ...both({
        kind: "compress",
        at: { bone: "forearm.L", t: 0.8 },
        axis: { bone: "forearm.L" },
        count: 2,
        depth: 0.005,
        length: 0.08,
      } as FoldSpec),
    ],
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
    fall: [
      { region: ["left_buttock", "right_buttock", "pelvis"], taper: 0.2 },
      ...both({
        region: ["left_shin", "left_foot"],
        centre: { bone: "lower_leg.L" },
        axis: {
          from: { bone: "lower_leg.L", t: 1 },
          to: { bone: "upper_leg.L" },
        },
        taper: 0.08,
      } as FallSpec),
    ],
    drape: { hold: ["waist"] },
    edges: [
      { cut: "waist", kind: "band", height: 0.04, thickness: 0.005 },
      { cut: "ankle", kind: "band", height: 0.025, thickness: 0.004 },
      { cut: "ankle_r", kind: "band", height: 0.025, thickness: 0.004 },
    ],
    patches: [
      ...beltLoops(-0.055),
      {
        name: "fly",
        at: { landmark: "navel", offset: [0.014, -0.15, 0.12] },
        size: [0.035, 0.13],
        thickness: 0.003,
        cells: [2, 5],
      },
      ...both({
        name: "back_pocket",
        at: { landmark: "navel", offset: [0.075, -0.16, -0.3] },
        size: [0.13, 0.14],
        thickness: 0.0025,
        cells: [5, 5],
      } as PatchSpec),
    ],
    seams: [
      { name: "side", at: { bone: "hips" }, out: "front" },
      ...both({
        name: "front_pocket",
        at: { landmark: "left_hip", offset: [-0.02, 0.02, 0] },
        out: { dir: "left", tilt: ["up", 40] },
        reach: 0.12,
      } as SeamSpec),
      { name: "seat", at: { bone: "hips" }, out: "left", reach: 0.3 },
    ],
    folds: [
      ...kneeFolds(),
      ...both({
        kind: "compress",
        at: { landmark: "left_ankle", offset: [0, 0.09, 0] },
        axis: "up",
        count: 2,
        depth: 0.006,
        length: 0.1,
      } as FoldSpec),
      ...both({
        kind: "pull",
        at: { landmark: "navel", offset: [0.01, -0.2, 0.06] },
        to: { landmark: "left_hip", offset: [0.0, 0.0, 0.05] },
        count: 3,
        depth: 0.004,
        spread: 25,
      } as FoldSpec),
    ],
  },
};

/**
 * Trousers tucked into high boots: the leg ends inside the boot shaft (`hem` along the shin,
 * 0 knee to 1 ankle), hugs the shin below the boot top (no flare), and bloused a little just
 * above it. Pair with a boot whose top is above `hem`.
 */
export function tucked(base: SoftSpec, hem = 0.62, top = 0.45): SoftSpec {
  const leg = (S: "L" | "R") => `lower_leg.${S}`;
  return {
    ...base,
    name: `${base.name}_tucked`,
    cuts: base.cuts.map((c) =>
      c.name.startsWith("ankle")
        ? {
            ...c,
            at: { bone: leg(c.name.endsWith("_r") ? "R" : "L"), t: hem },
            out: {
              from: { bone: leg(c.name.endsWith("_r") ? "R" : "L"), t: 0 },
              to: { bone: leg(c.name.endsWith("_r") ? "R" : "L"), t: 1 },
            },
            band: { width: 0.015, roll: 0.001 },
          }
        : c,
    ),
    // no fall over the shin: the cloth hugs it inside the shaft
    fall: (base.fall ?? []).filter(
      (f) => !f.region.some((r) => /shin|foot/.test(r)),
    ),
    zones: [
      ...(base.zones ?? []).filter(
        (z) =>
          !(z.near && "landmark" in z.near && /ankle/.test(z.near.landmark)),
      ),
      ...both({
        near: { bone: "lower_leg.L", t: (hem + top) / 2 + 0.1 },
        radius: 0.1,
        clearance: 0.0025,
      } as ZoneSpec),
      // the blouse over the boot top
      ...both({
        near: { bone: "lower_leg.L", t: top - 0.08 },
        radius: 0.07,
        clearance: 0.016,
      } as ZoneSpec),
    ],
    edges: (base.edges ?? []).map((e) =>
      e.cut.startsWith("ankle") ? { ...e, height: 0.012, thickness: 0.002 } : e,
    ),
    folds: [
      ...(base.folds ?? []).filter(
        (f) =>
          !(
            f.kind === "compress" &&
            "landmark" in f.at &&
            /ankle/.test(f.at.landmark)
          ),
      ),
      ...both({
        kind: "compress",
        at: { bone: "lower_leg.L", t: top - 0.06 },
        axis: { bone: "lower_leg.L" },
        count: 2,
        depth: 0.006,
        length: 0.07,
      } as FoldSpec),
    ],
  };
}
PIECES.trousers_tucked = tucked(PIECES.trousers);

/**
 * A fitted hood with a short shoulder cape (a marksman's hood, worn under armour): up, it frames
 * the face with a rolled rim and falls in folds at the neck; down, it lies gathered at the back of
 * the neck.
 */
const hood = (up: boolean): SoftSpec => ({
  name: up ? "hood" : "hood_down",
  kind: "soft",
  layer: "outer",
  regions: up
    ? ["head", "neck", "torso", "left_shoulder", "right_shoulder"]
    : ["neck", "torso", "left_shoulder", "right_shoulder"],
  cuts: [
    ...(up ? [faceOpening(28)] : []),
    {
      name: "cape",
      at: { bone: "neck", t: 0, offset: [0, -0.085, 0] },
      out: { dir: "down", tilt: ["front", 12] },
      band: { width: 0.018, roll: 0.003 },
    },
    ...both({
      name: "shoulder",
      at: { landmark: "left_shoulder", offset: [0.02, 0, 0] },
      out: "left",
      within: ["left_shoulder", "left_arm"],
      band: { width: 0.018, roll: 0.003 },
    } as CutSpec),
    ...(up
      ? []
      : [
          {
            name: "neck",
            at: { bone: "neck", t: 0.6 },
            out: "up",
            band: { width: 0.02, roll: 0.008 },
          } as CutSpec,
        ]),
  ],
  clearance: 0.008,
  zones: up
    ? [
        // close over the crown and the cheeks, room behind for the gathered back
        {
          near: { landmark: "crown", offset: [0, 0.01, 0.02] },
          radius: 0.12,
          clearance: 0.016,
        },
        {
          near: { landmark: "crown", offset: [0, -0.08, -0.08] },
          radius: 0.12,
          clearance: 0.03,
        },
        { near: { landmark: "neck_front" }, radius: 0.07, clearance: 0.016 },
      ]
    : [
        {
          near: { bone: "neck", t: 0, offset: [0, 0.02, -0.06] },
          radius: 0.1,
          clearance: 0.045,
        },
      ],
  thickness: 0.004,
  facet: 0.03,
  stiffness: 0.7,
  smooth: 10,
  even: 4,
  drape: false,
  folds: up
    ? [
        {
          kind: "bulge",
          at: { landmark: "crown", offset: [0, 0.03, -0.06] },
          radius: 0.1,
          depth: 0.025,
          shape: "point",
        },
        // the back is two panels: a centre seam stands as a low ridge from the crown down, and
        // the cloth falls from it in folds toward the nape and the shoulders
        ...both({
          kind: "pull",
          at: { landmark: "crown", offset: [0.01, 0.02, -0.04] },
          to: { landmark: "left_shoulder", offset: [-0.08, 0.05, -0.08] },
          count: 4,
          depth: 0.012,
          spread: 16,
        } as FoldSpec),
        // the hood's fall bunching at the neck, front and sides
        {
          kind: "compress",
          at: { bone: "neck", t: 0.4 },
          axis: { bone: "neck" },
          count: 3,
          depth: 0.008,
          length: 0.08,
        },
        ...both({
          kind: "pull",
          at: { landmark: "left_ear_top", offset: [0.02, -0.07, 0] },
          to: { landmark: "left_shoulder", offset: [-0.04, 0, 0.03] },
          count: 2,
          depth: 0.006,
          spread: 20,
        } as FoldSpec),
      ]
    : [
        {
          kind: "compress",
          at: { bone: "neck", t: 0.3, offset: [0, 0, -0.05] },
          axis: "up",
          count: 3,
          depth: 0.012,
          length: 0.09,
        },
      ],
  edges: [
    ...(up
      ? [{ cut: "face", kind: "rim", height: 0.026, thickness: 0.006 } as const]
      : [
          { cut: "neck", kind: "rim", height: 0.03, thickness: 0.008 } as const,
        ]),
    { cut: "cape", kind: "band", height: 0.02, thickness: 0.004 },
  ],
  ridges: up
    ? [
        {
          at: { landmark: "crown", offset: [0, 0, -0.02] },
          out: "left",
          height: 0.008,
          width: 0.022,
          reach: 0.22,
        },
      ]
    : [],
  seams: [
    { name: "crown", at: { landmark: "crown" }, out: "left", reach: 0.2 },
    {
      name: "cheek",
      at: { landmark: "left_ear_top" },
      out: "front",
      reach: 0.12,
    },
  ],
});
PIECES.hood = hood(true);
PIECES.hood_down = hood(false);
