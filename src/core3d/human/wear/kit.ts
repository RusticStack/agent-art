// The kit: more starter statements (jacket, tunic, gloves, boots, cap) and gear (plates in
// segments, straps with buckles, pouches, holster, pack, quiver, satchel, helmet, ear and eye
// protection, soles). Each fits either base by one call; copy one and change it.
import type { CutSpec, FoldSpec, SoftSpec, ZoneSpec } from "./soft.ts";
import type { CaseSpec, GearSpec, PlateSpec, StrapSpec } from "./gear.ts";
import type { WearPoint } from "./body.ts";
import type { PatchSpec } from "./detail.ts";
import { both, mirrored } from "./pieces.ts";

const up = (bone: string): { from: WearPoint; to: WearPoint } => ({
  from: { bone, t: 1 },
  to: { bone, t: 0 },
});

const glove = (fingers: "full" | "cut"): SoftSpec => ({
  name: fingers === "full" ? "glove" : "glove_fingerless",
  kind: "soft",
  layer: "outer",
  regions: ["left_hand", "left_forearm"],
  cuts: [
    {
      name: "wrist",
      at: { bone: "forearm.L", t: 0.8 },
      out: up("forearm.L"),
      within: ["left_forearm"],
      band: { width: 0.02, roll: 0.002 },
    },
    ...(fingers === "cut"
      ? ["index", "middle", "ring", "little"].map(
          (f) =>
            ({
              name: `${f}_tip`,
              at: { landmark: `left_knuckle_${f}` },
              out: {
                from: { landmark: `left_knuckle_${f}` },
                to: { landmark: `left_tip_${f}` },
              },
              within: [`left_${f}`],
              band: { width: 0.006, roll: 0.0015 },
            }) as CutSpec,
        )
      : []),
  ],
  clearance: 0.0015,
  thickness: 0.0016,
  facet: 0.012,
  smooth: 1,
  even: 1,
  stiffness: 0.1,
  drape: false,
  room: {},
  zones: [
    {
      near: { landmark: "left_knuckle_middle" },
      radius: 0.04,
      clearance: 0.0025,
    },
  ],
  edges: [{ cut: "wrist", kind: "band", height: 0.03, thickness: 0.003 }],
  // palm and back pieces and a shell per digit, for paint; a padded knuckle guard on the back
  panels: [
    { name: "palm", region: ["left_palm"] },
    { name: "back", region: ["left_hand_back"] },
    { name: "thumb", region: ["left_thumb_1", "left_thumb_2", "left_thumb_3"] },
    ...["index", "middle", "ring", "little"].map((f) => ({
      name: f,
      region: [1, 2, 3].map((k) => `left_${f}_${k}`),
    })),
  ],
  patches: [
    {
      name: "knuckle_guard",
      at: { landmark: "left_knuckle_middle", offset: [0, 0.012, -0.012] },
      size: [0.075, 0.03],
      up: up("hand.L"),
      thickness: 0.004,
      cells: [5, 2],
    },
  ],
  seams: [
    {
      name: "knuckles",
      at: { landmark: "left_knuckle_middle" },
      out: up("hand.L"),
      reach: 0.06,
    },
    {
      name: "side",
      at: { landmark: "left_knuckle_index" },
      out: "front",
      reach: 0.12,
    },
  ],
  ridges: [
    {
      at: { landmark: "left_knuckle_middle" },
      out: up("hand.L"),
      height: 0.0025,
      width: 0.012,
      reach: 0.05,
    },
  ],
});

/** Laces over a boot's tongue: `rows` crossings, each two thin bars turned left and right. */
const laces = (rows: number): PatchSpec[] =>
  Array.from({ length: rows }, (_, i) => {
    const y = -0.03 + i * 0.022;
    return [25, -25].map(
      (t, j) =>
        ({
          name: `lace_${i}_${j}`,
          at: { landmark: "left_ankle", offset: [-0.01, y, 0.08 - 0.35 * y] },
          size: [0.007, 0.052],
          up: { dir: "left", tilt: ["up", t] },
          thickness: 0.005,
          cells: [1, 3],
        }) as PatchSpec,
    );
  }).flat();

const boot = (high: boolean): SoftSpec => ({
  name: high ? "boot_high" : "boot",
  kind: "soft",
  // a low boot goes under the trouser leg; a high boot over it
  layer: high ? "outer" : "mid",
  regions: ["left_whole_foot", "left_shin"],
  cuts: [
    {
      name: "top",
      at: { bone: "lower_leg.L", t: high ? 0.45 : 0.72 },
      out: up("lower_leg.L"),
      within: ["left_shin"],
      band: { width: 0.025, roll: 0.003 },
    },
  ],
  clearance: 0.004,
  zones: [
    { near: { landmark: "left_toe_2_tip" }, radius: 0.08, clearance: 0.016 },
    { near: { landmark: "left_heel" }, radius: 0.05, clearance: 0.007 },
  ],
  thickness: 0.004,
  facet: 0.02,
  stiffness: 0.5,
  smooth: 8,
  drape: false,
  // the last: no dips between the toes or under the arch; the sole is the boot's own
  fill: { region: ["left_whole_foot"], passes: 60 },
  sole: {
    heel: { landmark: "left_heel" },
    toe: { landmark: "left_toe_2_tip" },
    height: 0.016,
    lip: 0.004,
    thickness: 0.009,
  },
  edges: [{ cut: "top", kind: "band", height: 0.022, thickness: 0.005 }],
  ridges: [
    {
      at: { landmark: "left_toe_2_tip", offset: [0, 0, -0.06] },
      out: { dir: "front", tilt: ["up", 25] },
      height: 0.003,
      width: 0.012,
      reach: 0.08,
    },
  ],
  patches: [
    {
      name: "tongue",
      at: { landmark: "left_ankle", offset: [-0.01, 0.0, 0.07] },
      size: [0.04, high ? 0.15 : 0.09],
      up: { dir: "up", tilt: ["back", 25] },
      thickness: 0.004,
      cells: [2, 5],
    },
    // a toe cap stitched over the toe box
    {
      name: "toe_cap",
      at: { landmark: "left_toe_2_tip", offset: [0, 0.022, -0.035] },
      size: [0.085, 0.075],
      up: { dir: "front", tilt: ["up", 35] },
      thickness: 0.004,
      lip: 0.003,
      cells: [5, 4],
    },
    // laces crossing the tongue: pairs of bars turned each way
    ...laces(high ? 6 : 4),
  ],
  seams: [
    {
      name: "welt",
      at: { landmark: "left_heel", offset: [0, 0.012, 0] },
      out: "up",
    },
  ],
});

const jacketCuts = (hem: number): CutSpec[] => [
  {
    name: "collar",
    at: { bone: "neck", t: 0, offset: [0, -0.03, 0] },
    out: { dir: "up", tilt: ["front", 35] },
    band: { width: 0.012, roll: 0.003 },
  },
  {
    name: "hem",
    at: { landmark: "navel", offset: [0, -hem, 0] },
    out: "down",
    within: ["torso"],
    band: { width: 0.03, roll: 0.003 },
  },
  ...both({
    name: "cuff",
    at: { bone: "forearm.L", t: 0.9 },
    out: { bone: "forearm.L" },
    within: ["left_arm"],
    band: { width: 0.03, roll: 0.003 },
  } as CutSpec),
];
const jacketFolds = (): FoldSpec[] => [
  ...both({
    kind: "compress",
    at: { landmark: "left_elbow" },
    axis: { bone: "upper_arm.L" },
    count: 3,
    depth: 0.008,
    length: 0.13,
  } as FoldSpec),
  ...both({
    kind: "pull",
    at: { bone: "upper_arm.L", t: 0.1, offset: [0, -0.04, 0.05] },
    to: { landmark: "navel", offset: [0.04, 0.12, 0.08] },
    count: 3,
    depth: 0.007,
    spread: 18,
  } as FoldSpec),
  ...both({
    kind: "compress",
    at: { bone: "forearm.L", t: 0.75 },
    axis: { bone: "forearm.L" },
    count: 2,
    depth: 0.006,
    length: 0.08,
  } as FoldSpec),
];
const UPPER = [
  "torso",
  "neck",
  "left_shoulder",
  "right_shoulder",
  "left_arm",
  "right_arm",
];

/** A fitted jacket: collar, placket, chest pockets with flaps, hem and cuff bands. */
const jacket: SoftSpec = {
  name: "jacket",
  kind: "soft",
  layer: "outer",
  regions: UPPER,
  cuts: jacketCuts(0.13),
  clearance: 0.008,
  zones: [
    {
      near: { landmark: "navel", offset: [0, 0.06, 0.02] },
      radius: 0.18,
      clearance: 0.016,
    },
    {
      near: { landmark: "navel", offset: [0, -0.05, -0.08] },
      radius: 0.2,
      clearance: 0.016,
    },
  ],
  thickness: 0.005,
  stiffness: 0.5,
  smooth: 6,
  fall: [{ region: ["torso"], taper: 0.3 }],
  drape: { hold: ["collar"] },
  edges: [
    {
      cut: "collar",
      kind: "collar",
      // a low stand with the fall folded close over it (not a funnel round the neck)
      height: 0.024,
      thickness: 0.004,
      fall: 0.036,
      spread: 0.012,
    },
    { cut: "hem", kind: "band", height: 0.035, thickness: 0.005 },
    { cut: "cuff", kind: "band", height: 0.04, thickness: 0.005 },
    { cut: "cuff_r", kind: "band", height: 0.04, thickness: 0.005 },
  ],
  patches: [
    {
      name: "placket",
      at: { landmark: "navel", offset: [0.012, 0.13, 0.2] },
      size: [0.03, 0.42],
      thickness: 0.003,
      cells: [2, 16],
    },
    ...both<PatchSpec>({
      name: "chest_pocket",
      at: { landmark: "left_nipple", offset: [-0.005, 0.03, 0.15] },
      size: [0.1, 0.12],
      thickness: 0.004,
      lip: 0.004,
    }),
    ...both<PatchSpec>({
      name: "pocket_flap",
      at: { landmark: "left_nipple", offset: [-0.005, 0.085, 0.16] },
      size: [0.108, 0.04],
      thickness: 0.009,
      lip: 0.003,
      cells: [6, 2],
    }),
  ],
  seams: [
    { name: "side", at: { landmark: "left_shoulder" }, out: "front" },
    {
      name: "yoke",
      at: { landmark: "left_shoulder", offset: [0, -0.08, 0] },
      out: "up",
      reach: 0.3,
    },
    ...both({
      name: "armhole",
      at: { bone: "upper_arm.L", t: 0.08 },
      out: { bone: "upper_arm.L" },
      reach: 0.16,
    }),
  ],
  folds: jacketFolds(),
};

/** A tunic: a long shirt falling past the hips in folds, belted later. */
const tunic: SoftSpec = {
  ...jacket,
  name: "tunic",
  layer: "mid",
  cuts: jacketCuts(0.05).map((c) =>
    c.name === "collar"
      ? {
          ...c,
          at: { bone: "neck", t: 0, offset: [0, -0.05, 0.01] },
          out: { dir: "up", tilt: ["front", 45] },
        }
      : c,
  ),
  clearance: 0.007,
  thickness: 0.004,
  patches: [],
  edges: [
    { cut: "collar", kind: "band", height: 0.02, thickness: 0.004 },
    { cut: "cuff", kind: "band", height: 0.05, thickness: 0.005 },
    { cut: "cuff_r", kind: "band", height: 0.05, thickness: 0.005 },
  ],
  hang: {
    from: "hem",
    to: { landmark: "left_knee", offset: [0, 0.2, 0] },
    catch: ["torso", "left_leg", "right_leg"],
    clearance: 0.02,
    flare: 0.25,
    folds: { count: 9, depth: 0.018 },
    follow: 0.7,
  },
  drape: false,
};

/** A soft cap: crown over the head to the brow; the brim is a case. */
const cap: SoftSpec = {
  name: "cap",
  kind: "soft",
  layer: "outer",
  regions: ["head"],
  cuts: [
    {
      name: "band",
      at: { landmark: "crown", offset: [0, -0.07, 0] },
      out: { dir: "down", tilt: ["front", -15] },
      band: { width: 0.02, roll: 0.003 },
    },
  ],
  clearance: 0.008,
  zones: [{ near: { landmark: "crown" }, radius: 0.08, clearance: 0.014 }],
  thickness: 0.003,
  smooth: 6,
  drape: false,
  edges: [{ cut: "band", kind: "band", height: 0.02, thickness: 0.004 }],
  seams: [
    { name: "panel_a", at: { landmark: "crown" }, out: "left" },
    { name: "panel_b", at: { landmark: "crown" }, out: "front" },
  ],
};

export const KIT: Record<string, SoftSpec> = {
  glove: glove("full"),
  glove_fingerless: glove("cut"),
  boot: boot(false),
  boot_high: boot(true),
  jacket,
  tunic,
  cap,
};

// ------------------------------------------------------------------- gear

const plateBase = {
  kind: "plate" as const,
  layer: "gear" as const,
  thickness: 0.006,
  facet: 0.03,
  smooth: 10,
  even: 3,
  stiffness: 0.9,
};

/** A chest plate: over the chest and belly front, curved to it, turned edges, a centre ridge. */
const chestPlate: PlateSpec = {
  ...plateBase,
  name: "chest_plate",
  bone: "upper_chest",
  regions: ["torso"],
  cuts: [
    {
      name: "neck",
      at: { landmark: "neck_front", offset: [0, -0.04, 0] },
      out: { dir: "up", tilt: ["front", 30] },
    },
    {
      name: "low",
      at: { landmark: "navel", offset: [0, 0.07, 0] },
      out: "down",
    },
    ...both({
      name: "side",
      at: { landmark: "left_nipple", offset: [0.045, 0, 0] },
      out: { dir: "left", tilt: ["back", 15] },
    } as CutSpec),
    {
      name: "back",
      at: { bone: "upper_chest", offset: [0, 0, 0.02] },
      out: "back",
    },
  ],
  clearance: 0.012,
  zones: [
    {
      near: { landmark: "navel", offset: [0, 0.12, 0.02] },
      radius: 0.15,
      clearance: 0.02,
    },
  ],
  edges: [
    { cut: "neck", kind: "rim", height: 0.015, thickness: 0.006 },
    { cut: "low", kind: "rim", height: 0.015, thickness: 0.006 },
    { cut: "side", kind: "rim", height: 0.015, thickness: 0.006 },
    { cut: "side_r", kind: "rim", height: 0.015, thickness: 0.006 },
  ],
  ridges: [
    { at: { landmark: "navel" }, out: "left", height: 0.006, width: 0.04 },
  ],
};

/** Abdomen segments: two bands below the chest plate, each on its own bone, overlapping. */
const abSegment = (i: number): PlateSpec => ({
  ...plateBase,
  name: `ab_segment_${i}`,
  bone: i === 0 ? "chest" : "spine",
  regions: ["torso"],
  cuts: [
    {
      name: "top",
      at: { landmark: "navel", offset: [0, 0.085 - i * 0.055, 0] },
      out: "up",
    },
    {
      name: "low",
      at: { landmark: "navel", offset: [0, 0.03 - i * 0.055, 0] },
      out: "down",
    },
    ...both({
      name: "side",
      at: { landmark: "navel", offset: [0.11, 0, 0] },
      out: { dir: "left", tilt: ["back", 20] },
    } as CutSpec),
    { name: "back", at: { bone: "spine" }, out: "back" },
  ],
  clearance: 0.022 + i * 0.006,
  thickness: 0.005,
  edges: [
    { cut: "low", kind: "rim", height: 0.012, thickness: 0.005 },
    { cut: "top", kind: "rim", height: 0.01, thickness: 0.004 },
  ],
});

/** A shoulder guard in three overlapping segments down the upper arm. */
const shoulderSeg = (i: number): PlateSpec => ({
  ...plateBase,
  name: `shoulder_segment_${i}`,
  bone: i === 0 ? "shoulder.L" : "upper_arm.L",
  regions: ["left_shoulder", "left_upper_arm", "torso"],
  cuts: [
    {
      name: "inner",
      at: { landmark: "left_shoulder", offset: [-0.05, 0, 0] },
      out: "right",
    },
    ...(i > 0
      ? [
          {
            name: "top",
            at: { bone: "upper_arm.L", t: 0.05 + i * 0.13 },
            out: up("upper_arm.L"),
          } as CutSpec,
        ]
      : []),
    {
      name: "low",
      at: { bone: "upper_arm.L", t: 0.2 + i * 0.13 },
      out: { bone: "upper_arm.L" },
    },
    {
      name: "under",
      at: { bone: "upper_arm.L", t: 0.3, offset: [0, -0.02, 0] },
      out: { dir: "down", tilt: ["right", 30] },
    },
  ],
  clearance: 0.016 + i * 0.007,
  thickness: 0.005,
  edges: [{ cut: "low", kind: "rim", height: 0.012, thickness: 0.006 }],
  ridges:
    i === 0
      ? [
          {
            at: { landmark: "left_shoulder" },
            out: "front",
            height: 0.006,
            width: 0.025,
          },
        ]
      : [],
});

/** A helmet shell: brow, ear covers, a nape guard, a rim and a centre ridge. */
const helmet: PlateSpec = {
  ...plateBase,
  name: "helmet",
  bone: "head",
  regions: ["head"],
  cuts: [
    {
      name: "brow",
      at: { landmark: "left_eye", offset: [-0.033, 0.035, 0] },
      out: { dir: "front", tilt: ["down", 60] },
    },
    {
      name: "low",
      at: { landmark: "chin", offset: [0, 0.05, 0] },
      out: { dir: "down", tilt: ["back", 15] },
    },
    {
      name: "face",
      // the face opening: in front of the cheeks and below the brow, never the forehead
      at: { landmark: "left_eye", offset: [-0.033, 0, -0.035] },
      out: { dir: "front", tilt: ["down", 50] },
    },
  ],
  clearance: 0.022,
  zones: [{ near: { landmark: "crown" }, radius: 0.1, clearance: 0.026 }],
  thickness: 0.008,
  smooth: 12,
  edges: [
    { cut: "brow", kind: "rim", height: 0.018, thickness: 0.009 },
    { cut: "low", kind: "rim", height: 0.015, thickness: 0.008 },
    { cut: "face", kind: "rim", height: 0.015, thickness: 0.008 },
  ],
  ridges: [
    {
      at: { landmark: "crown" },
      out: "left",
      height: 0.005,
      width: 0.03,
      reach: 0.14,
    },
  ],
};

/** A visor: a clear plate in front of the eyes. */
const visor: PlateSpec = {
  ...plateBase,
  name: "visor",
  bone: "head",
  regions: ["face", "head"],
  cuts: [
    {
      name: "top",
      at: { landmark: "left_eye", offset: [0, 0.03, 0] },
      out: "up",
    },
    {
      name: "low",
      at: { landmark: "nose_tip", offset: [0, -0.005, 0] },
      out: "down",
    },
    {
      name: "back",
      at: { landmark: "left_eye", offset: [0, 0, -0.04] },
      out: "back",
    },
  ],
  clearance: 0.03,
  thickness: 0.003,
  smooth: 16,
  stiffness: 1,
  edges: [{ cut: "top", kind: "rim", height: 0.006, thickness: 0.004 }],
};

/** Eye protection: a wrap lens close to the face, and its band round the head. */
const glasses: PlateSpec = {
  ...visor,
  name: "glasses",
  cuts: [
    {
      name: "top",
      at: { landmark: "left_eye", offset: [0, 0.022, 0] },
      out: "up",
    },
    {
      name: "low",
      at: { landmark: "left_eye", offset: [0, -0.022, 0] },
      out: "down",
    },
    {
      name: "back",
      at: { landmark: "left_eye", offset: [0, 0, -0.012] },
      out: "back",
    },
  ],
  clearance: 0.008,
  thickness: 0.0025,
  edges: [],
};

const belt = (y: number): StrapSpec => ({
  name: "belt",
  kind: "strap",
  at: { landmark: "navel", offset: [0, y, 0] },
  out: { dir: "up", tilt: ["front", -6] },
  regions: ["torso"],
  width: 0.04,
  thickness: 0.005,
  buckle: { at: { landmark: "navel", offset: [0, y, 0.1] } },
});

const pouch = (
  name: string,
  at: WearPoint,
  size: [number, number, number],
  bone = "hips",
): CaseSpec => ({
  name,
  kind: "case",
  bone,
  at,
  size,
  round: 0.01,
  flap: { height: size[1] * 0.3, thickness: 0.004, lip: 0.004 },
});

export const GEAR: Record<string, GearSpec> = {
  chest_plate: chestPlate,
  ab_segment_0: abSegment(0),
  ab_segment_1: abSegment(1),
  shoulder_segment_0: shoulderSeg(0),
  shoulder_segment_1: shoulderSeg(1),
  shoulder_segment_2: shoulderSeg(2),
  helmet,
  visor,
  glasses,
  glasses_band: {
    name: "glasses_band",
    kind: "strap",
    at: { landmark: "left_eye", offset: [0, 0.004, 0] },
    out: { dir: "up", tilt: ["front", -8] },
    regions: ["scalp", "left_ear", "right_ear"],
    width: 0.008,
    thickness: 0.002,
    gap: 0.003,
    bone: "head",
  },
  chin_strap: {
    name: "chin_strap",
    kind: "strap",
    through: [
      { landmark: "left_ear_top", offset: [0, -0.02, 0.01] },
      { landmark: "chin", offset: [0, -0.01, -0.01] },
      { landmark: "right_ear_top", offset: [0, -0.02, 0.01] },
    ],
    regions: [
      "jaw",
      "chin",
      "left_cheek",
      "right_cheek",
      "left_ear",
      "right_ear",
      "neck",
    ],
    width: 0.016,
    thickness: 0.003,
    bone: "head",
  },
  ear_band: {
    name: "ear_band",
    kind: "strap",
    through: [
      { landmark: "left_ear_top" },
      { landmark: "crown" },
      { landmark: "right_ear_top" },
    ],
    regions: ["scalp"],
    width: 0.025,
    thickness: 0.008,
    gap: 0.004,
    bone: "head",
  },
  ...Object.fromEntries(
    both({
      name: "ear_cup",
      kind: "case",
      bone: "head",
      at: { landmark: "left_ear_top", offset: [0.03, -0.03, -0.005] },
      out: "left",
      size: [0.065, 0.085, 0.035],
      round: 0.016,
      standoff: 0.002,
    } as CaseSpec).map((c) => [c.name, c]),
  ),
  cap_brim: {
    name: "cap_brim",
    kind: "case",
    bone: "head",
    at: { landmark: "crown", offset: [0, -0.068, 0.14] },
    out: { dir: "up", tilt: ["front", 12] },
    up: "front",
    size: [0.17, 0.08, 0.007],
    round: 0.003,
    free: true,
  },
  belt: belt(-0.07),
  ...Object.fromEntries(
    both(
      pouch(
        "pouch",
        { landmark: "navel", offset: [0.13, -0.125, 0.06] },
        [0.09, 0.1, 0.045],
      ),
    ).map((c) => [c.name, c]),
  ),
  ...Object.fromEntries(
    [-0.07, 0, 0.07].map((x, i) => [
      `mag_pouch_${i}`,
      pouch(
        `mag_pouch_${i}`,
        { landmark: "navel", offset: [x, 0.17, 0.2] },
        [0.062, 0.13, 0.032],
        "upper_chest",
      ),
    ]),
  ),
  ...Object.fromEntries(
    both({
      name: "shoulder_strap",
      kind: "strap",
      at: { landmark: "left_shoulder", offset: [-0.055, 0.03, 0] },
      out: { dir: "left", tilt: ["front", 8] },
      regions: ["chest", "upper_back", "left_breast", "left_shoulder"],
      width: 0.045,
      thickness: 0.006,
    } as StrapSpec).map((c) => [c.name, c]),
  ),
  rig_waist: {
    name: "rig_waist",
    kind: "strap",
    at: { landmark: "navel", offset: [0, 0.07, 0] },
    out: "up",
    regions: ["torso"],
    width: 0.04,
    thickness: 0.005,
    buckle: { at: { landmark: "navel", offset: [0.1, 0.07, 0.1] } },
  },
  chest_rig: {
    ...plateBase,
    name: "chest_rig",
    kind: "plate",
    bone: "upper_chest",
    // canvas: it moves with the chest and shoulders and is pushed out by the jacket under it
    hold: "skin",
    regions: ["torso"],
    cuts: [
      {
        name: "top",
        at: { landmark: "left_nipple", offset: [0, 0.07, 0] },
        out: "up",
      },
      {
        name: "low",
        at: { landmark: "navel", offset: [0, 0.06, 0] },
        out: "down",
      },
      ...both({
        name: "side",
        at: { landmark: "left_nipple", offset: [0.04, 0, 0] },
        out: "left",
      } as CutSpec),
      {
        name: "back",
        at: { bone: "upper_chest", offset: [0, 0, 0.03] },
        out: "back",
      },
    ],
    clearance: 0.006,
    thickness: 0.008,
    smooth: 6,
    stiffness: 0.6,
    edges: [
      { cut: "top", kind: "band", height: 0.012, thickness: 0.009 },
      { cut: "low", kind: "band", height: 0.012, thickness: 0.009 },
    ],
  },
  holster: {
    name: "holster",
    kind: "case",
    bone: "upper_leg.R",
    at: { bone: "upper_leg.R", t: 0.32, offset: [-0.1, 0, 0] },
    up: up("upper_leg.R"),
    size: [0.055, 0.19, 0.05],
    round: 0.012,
    flap: { height: 0.05, thickness: 0.005, lip: 0.004 },
  },
  thigh_strap: {
    name: "thigh_strap",
    kind: "strap",
    at: { bone: "upper_leg.R", t: 0.45 },
    out: { bone: "upper_leg.R" },
    regions: ["right_leg"],
    width: 0.03,
    thickness: 0.004,
    buckle: {
      at: { bone: "upper_leg.R", t: 0.45, offset: [0, 0, 0.12] },
      size: [0.03, 0.04],
    },
  },
  backpack: {
    name: "backpack",
    kind: "case",
    bone: "upper_chest",
    at: { bone: "upper_chest", offset: [0, -0.13, -0.3] },
    out: "back",
    size: [0.28, 0.4, 0.13],
    round: 0.04,
    standoff: 0.006,
    flap: { height: 0.13, thickness: 0.008, lip: 0.012 },
    cells: 5,
  },
  quiver: {
    name: "quiver",
    kind: "case",
    bone: "upper_chest",
    at: { bone: "upper_chest", offset: [0.07, -0.08, -0.3] },
    out: "back",
    up: { dir: "up", tilt: ["left", 22] },
    size: [0.09, 0.55, 0.09],
    round: 0.042,
    standoff: 0.008,
    cells: 6,
    // a long stiff case: it rides the upper back as one (the skin under it would twist it off
    // the shoulder blade when the arm comes up to a rifle)
    hold: "bone",
  },
  quiver_strap: {
    name: "quiver_strap",
    kind: "strap",
    through: [
      { landmark: "right_shoulder", offset: [0.03, 0.04, 0] },
      { landmark: "navel", offset: [0, 0.18, 0.15] },
      { landmark: "left_hip", offset: [0, 0.05, 0] },
    ],
    regions: ["torso", "right_shoulder"],
    width: 0.035,
    thickness: 0.005,
    buckle: { at: { landmark: "navel", offset: [0.05, 0.2, 0.2] } },
  },
  satchel: {
    name: "satchel",
    kind: "case",
    bone: "hips",
    at: { landmark: "left_hip", offset: [0.09, -0.06, 0] },
    out: { dir: "left", tilt: ["back", 20] },
    size: [0.2, 0.18, 0.06],
    round: 0.02,
    flap: { height: 0.13, thickness: 0.005, lip: 0.01 },
    cells: 5,
  },
  ...Object.fromEntries(
    both({
      name: "sole",
      kind: "case",
      bone: "foot.L",
      at: {
        between: [{ landmark: "left_heel" }, { landmark: "left_toe_2_tip" }],
        t: 0.5,
        offset: [0, -0.041, 0.005],
      },
      out: "down",
      up: "front",
      size: [0.105, 0.28, 0.02],
      round: 0.007,
      free: true,
      cells: 6,
    } as CaseSpec).map((c) => [c.name, c]),
  ),
  ...Object.fromEntries(
    both({
      name: "heel",
      kind: "case",
      bone: "foot.L",
      // under the sole's back end, from the same point as the sole so the two meet on any foot
      at: {
        between: [{ landmark: "left_heel" }, { landmark: "left_toe_2_tip" }],
        t: 0.5,
        offset: [0, -0.06, -0.075],
      },
      out: "down",
      up: "front",
      size: [0.08, 0.08, 0.018],
      round: 0.005,
      free: true,
    } as CaseSpec).map((c) => [c.name, c]),
  ),
};

/** Shoulder segments on the other side. */
for (const k of [
  "shoulder_segment_0",
  "shoulder_segment_1",
  "shoulder_segment_2",
])
  GEAR[`${k}_r`] = mirrored(GEAR[k]);
/** Gloves and boots on the other side. */
for (const k of Object.keys(KIT))
  if (KIT[k].regions.some((r) => r.startsWith("left_")))
    KIT[`${k}_r`] = mirrored(KIT[k]);

export type { ZoneSpec };
