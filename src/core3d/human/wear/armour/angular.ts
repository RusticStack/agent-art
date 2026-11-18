// Angular armour: shells built from large flat panels (the `facets` statement), our own designs.
// A heavy helmet (crest, cheek pieces, a designed visor, ear cups, a jaw guard), a light helmet
// with goggles and a chin strap, chest armour as centre and side plates over a carrier with a
// back plate, side straps and a cummerbund, a segmented abdomen, boxy pauldrons with lames.
// Every piece fits either base and any morphed person; copy one and change its numbers.
import type { ArmourSpec } from "./plate.ts";
import { mirrorArmour } from "./plate.ts";

const head = {
  centre: {
    between: [{ landmark: "left_ear_top" }, { landmark: "right_ear_top" }],
    offset: [0, 0.012, -0.004],
  },
  pole: "up",
  front: "front",
  side: "left",
} as const;

/** Mirror a list of [around, b] points to a closed outline: the given half (around >= 0, front to back) and its mirror back to front. */
export function symmetric(half: [number, number][]): [number, number][] {
  const back = [...half]
    .reverse()
    .filter(
      (p) => Math.abs(p[0]) > 1e-9 && Math.abs(Math.abs(p[0]) - 180) > 1e-9,
    )
    .map(([a, b]) => [-a, b] as [number, number]);
  return [...half, ...back];
}

/** Heavy helmet shell: a faceted dome in twelve columns and six rows, a crest, cut round the visor, down over the ears and the nape. */
export const helmet_heavy: ArmourSpec = {
  name: "helmet_heavy",
  kind: "armour",
  frame: { cap: head as never },
  regions: ["head"],
  bone: "head",
  outline: symmetric([
    [0, 58],
    [28, 61],
    [52, 70],
    [68, 88],
    [74, 112],
    [86, 134],
    [112, 132],
    [140, 122],
    [180, 118],
  ]),
  facets: {
    around: [-180, -140, -100, -60, -20, 0, 20, 60, 100, 140, 180],
    along: [0, 30, 58, 84, 110, 136, 150],
    lift: [
      // the brow comes forward, the cheeks out
      [0, 50, 0.006],
      [30, 50, 0.004],
      [-30, 50, 0.004],
    ],
  },
  clearance: 0.012,
  thickness: 0.006,
  ridge: { height: 0.01, width: 10 },
  edge: { bevel: 0.003 },
  rim: { width: 0.008, height: 0.003 },
  pad: { thickness: 0.006, margin: 3 },
  insets: [
    // a lit strip each side of the crest at the back
    {
      outline: [
        [160, 40],
        [168, 40],
        [166, 92],
        [160, 92],
      ],
      height: 0.002,
      emissive: "#ff5a3c",
    },
    {
      outline: [
        [-160, 40],
        [-160, 92],
        [-166, 92],
        [-168, 40],
      ],
      height: 0.002,
      emissive: "#ff5a3c",
    },
  ],
  lines: [
    {
      points: [
        [-100, 40],
        [-60, 34],
        [0, 30],
        [60, 34],
        [100, 40],
      ],
    },
  ],
  vents: [{ at: [130, 96], count: 3, length: 0.026, spacing: 0.007 }],
  fasteners: {
    at: [
      [100, 92],
      [-100, 92],
    ],
  },
};

/** Heavy visor: a dark glass shape of its own (a notch at the brow, wings over the eyes, narrowing to the chin), in flat panes. */
export const visor_heavy: ArmourSpec = {
  name: "visor_heavy",
  kind: "armour",
  frame: { cap: head as never },
  regions: ["head"],
  bone: "head",
  outline: symmetric([
    [0, 60],
    [20, 61],
    [40, 66],
    [62, 78],
    [70, 96],
    [62, 108],
    [36, 114],
    [16, 122],
    [0, 126],
  ]),
  facets: {
    around: [-90, -60, -30, -12, 0, 12, 30, 60, 90],
    along: [50, 72, 94, 116, 138],
    lift: [[0, 94, 0.006]],
  },
  clearance: 0.03,
  thickness: 0.004,
  edge: { bevel: 0.0015 },
  glass: { tint: "#141a20", transmission: 0.35 },
  family: "glass",
};

/** Jaw guard: an angular plate under the visor round the jaw, with a vent. */
export const jaw_heavy: ArmourSpec = {
  name: "jaw_heavy",
  kind: "armour",
  frame: { cap: head as never },
  regions: ["head", "neck"],
  bone: "head",
  outline: symmetric([
    [0, 124],
    [20, 120],
    [40, 112],
    [62, 106],
    [80, 116],
    [84, 134],
    [50, 150],
    [0, 156],
  ]),
  facets: {
    around: [-100, -70, -40, -14, 0, 14, 40, 70, 100],
    along: [96, 116, 136, 160],
    lift: [[0, 136, 0.008]],
  },
  clearance: 0.028,
  thickness: 0.006,
  edge: { bevel: 0.003 },
  rim: { width: 0.006, height: 0.0025 },
  vents: [{ at: [0, 142], count: 3, length: 0.026, spacing: 0.006 }],
};

/** Cheek piece: a plate from the ear forward to the visor's side, standing over the shell. */
export const cheek_heavy: ArmourSpec = {
  name: "cheek_heavy",
  kind: "armour",
  frame: { cap: head as never },
  regions: ["head"],
  bone: "head",
  outline: [
    [66, 84],
    [96, 86],
    [112, 104],
    [104, 132],
    [80, 136],
    [70, 116],
  ],
  facets: {
    around: [56, 76, 96, 120],
    along: [76, 96, 116, 142],
    lift: [[76, 116, 0.004]],
  },
  clearance: 0.004,
  thickness: 0.006,
  edge: { bevel: 0.003 },
  fasteners: { at: [[100, 100]] },
};

/** Ear cup: an eight-sided box over the ear, standing over the cheek piece. */
export const earcup_heavy: ArmourSpec = {
  name: "earcup_heavy",
  kind: "armour",
  frame: { cap: head as never },
  regions: ["head"],
  bone: "head",
  outline: [
    [104, 88],
    [114, 92],
    [118, 102],
    [114, 112],
    [104, 116],
    [94, 112],
    [90, 102],
    [94, 92],
  ],
  facets: { around: [86, 104, 122], along: [84, 102, 120] },
  clearance: 0.003,
  thickness: 0.01,
  edge: { bevel: 0.003 },
  family: "fittings",
};

const torso = {
  from: { bone: "spine", t: 0.2 },
  to: { bone: "neck", t: 0.3 },
  front: "front",
  side: "left",
} as const;
const TRUNK = [
  "chest",
  "upper_back",
  "belly",
  "lower_back",
  "left_breast",
  "right_breast",
  "neck",
];

/** Plate carrier: a fabric vest round the trunk, cut low under the arms, with a cummerbund round the waist. */
export const carrier: ArmourSpec = {
  name: "carrier",
  kind: "armour",
  layer: "outer",
  frame: { wrap: torso },
  bone: "chest",
  bind: "body",
  // round the trunk from the back seam (-178) over the front (0) to the back seam (178)
  outline: [
    [-179.5, 0.92],
    [-150, 0.92],
    [-128, 0.74],
    [-108, 0.42],
    [-84, 0.42],
    [-66, 0.6],
    [-54, 0.8],
    [-36, 0.94],
    [36, 0.94],
    [54, 0.8],
    [66, 0.6],
    [84, 0.42],
    [108, 0.42],
    [128, 0.74],
    [150, 0.92],
    [179.5, 0.92],
    [179.5, -0.24],
    [90, -0.16],
    [30, -0.08],
    [0, -0.06],
    [-30, -0.08],
    [-90, -0.16],
    [-179.5, -0.24],
  ],
  facets: {
    around: [-180, -150, -120, -90, -60, -30, 0, 30, 60, 90, 120, 150, 180],
    along: [-0.36, -0.1, 0.15, 0.4, 0.62, 0.8, 1],
  },
  regions: [
    ...TRUNK,
    "left_shoulder",
    "right_shoulder",
    "pelvis",
    "left_hip",
    "right_hip",
  ],
  clearance: 0.006,
  thickness: 0.008,
  edge: { roll: 0.004 },
  family: "carrier",
  lines: [
    {
      points: [
        [-178, 0.0],
        [-90, 0.0],
        [0, 0.0],
        [90, 0.0],
        [178, 0.0],
      ],
      width: 0.003,
    },
  ],
};
/** Chest centre plate: collarbone to the lower ribs, a keel down the sternum, a raised rim, a notch at the throat. */
export const chest_centre: ArmourSpec = {
  name: "chest_centre",
  kind: "armour",
  bind: "body",
  frame: { wrap: torso },
  regions: TRUNK,
  bone: "upper_chest",
  outline: symmetric([
    [0, 0.84],
    [10, 0.86],
    [24, 0.92],
    [34, 0.84],
    [34, 0.48],
    [24, 0.34],
    [0, 0.3],
  ]),
  facets: {
    around: [-50, -30, -12, 0, 12, 30, 50],
    along: [0.26, 0.44, 0.62, 0.8, 0.96],
    lift: [[0, 0.64, 0.004]],
  },
  clearance: 0.004,
  thickness: 0.008,
  ridge: { height: 0.006, width: 13 },
  edge: { bevel: 0.003 },
  rim: { width: 0.012, height: 0.003 },
  insets: [
    {
      outline: [
        [-8, 0.5],
        [8, 0.5],
        [6, 0.58],
        [-6, 0.58],
      ],
      height: 0.003,
      emissive: "#ff5a3c",
    },
  ],
  fasteners: {
    at: [
      [26, 0.86],
      [-26, 0.86],
    ],
  },
};

/** Chest side plate: from the centre plate's edge round the ribs to under the arm, over the centre plate. */
export const chest_side: ArmourSpec = {
  name: "chest_side",
  kind: "armour",
  bind: "body",
  frame: { wrap: torso },
  regions: TRUNK,
  bone: "upper_chest",
  outline: [
    [28, 0.9],
    [48, 0.84],
    [60, 0.7],
    [64, 0.46],
    [54, 0.34],
    [30, 0.36],
    [26, 0.62],
  ],
  facets: {
    around: [20, 40, 58, 76],
    along: [0.28, 0.5, 0.72, 0.94],
  },
  clearance: 0.004,
  thickness: 0.008,
  edge: { bevel: 0.003 },
  rim: { width: 0.01, height: 0.003 },
  lines: [
    {
      points: [
        [34, 0.62],
        [62, 0.6],
      ],
    },
  ],
};

/** Back plate: shoulder blades to the small of the back, a raised spine plate. */
export const back_plate: ArmourSpec = {
  name: "back_plate",
  kind: "armour",
  bind: "body",
  frame: { wrap: torso },
  regions: TRUNK,
  bone: "upper_chest",
  outline: [
    [138, 0.86],
    [160, 0.94],
    [200, 0.94],
    [222, 0.86],
    [226, 0.3],
    [206, -0.04],
    [154, -0.04],
    [134, 0.3],
  ],
  facets: {
    around: [128, 154, 168, 180, 192, 206, 232],
    along: [-0.08, 0.2, 0.5, 0.74, 0.98],
  },
  clearance: 0.004,
  thickness: 0.008,
  edge: { bevel: 0.003 },
  rim: { width: 0.012, height: 0.003 },
  insets: [
    {
      outline: [
        [168, 0.48],
        [192, 0.48],
        [194, 0.84],
        [166, 0.84],
      ],
      height: 0.004,
    },
  ],
  vents: [{ at: [180, 0.6], count: 4, length: 0.04, spacing: 0.008 }],
};

/** Abdomen: three overlapping lames from the lower ribs to the belt, bound from the chest down to the hips. */
export const abdomen: ArmourSpec = {
  name: "abdomen",
  kind: "armour",
  frame: { wrap: torso },
  regions: TRUNK,
  bone: "spine",
  outline: { box: [-36, 36, 0.0, 0.36], cut: [8, 0.05] },
  facets: {
    around: [-50, -24, 0, 24, 50],
    along: [-0.3, -0.1, 0.12, 0.4],
  },
  clearance: 0.012,
  thickness: 0.006,
  ridge: { height: 0.004, width: 14 },
  edge: { bevel: 0.0025 },
  lames: {
    count: 3,
    overlap: 0.03,
    bones: ["hips", "spine", "chest"],
    blend: [1, 0.5, 0],
  },
};

const upperArm = {
  from: { bone: "upper_arm.L", t: -0.25 },
  to: { bone: "upper_arm.L", t: 0.6 },
  front: "up",
  side: "front",
} as const;

/** Boxy pauldron: a big faceted shell over the deltoid, flat top, square shoulders, a raised rim. */
export const pauldron_heavy: ArmourSpec = {
  name: "pauldron_heavy",
  kind: "armour",
  bind: "body",
  frame: { wrap: upperArm },
  regions: ["left_shoulder", "left_upper_arm"],
  bone: "upper_arm.L",
  reach: 0.2,
  outline: { box: [-108, 108, -0.14, 0.54], cut: [18, 0.1] },
  facets: {
    around: [-120, -64, -18, 18, 64, 120],
    along: [-0.2, 0.08, 0.32, 0.58],
    lift: [
      [-20, 0.08, 0.006],
      [20, 0.08, 0.006],
    ],
  },
  clearance: 0.022,
  thickness: 0.009,
  edge: { bevel: 0.003 },
  rim: { width: 0.014, height: 0.004 },
  fasteners: {
    at: [
      [-70, 0.3],
      [70, 0.3],
    ],
  },
};

/** Two lames under the pauldron down the upper arm, bound from the shoulder to the arm. */
export const pauldron_lames: ArmourSpec = {
  name: "pauldron_lames",
  kind: "armour",
  bind: "body",
  frame: { wrap: upperArm },
  regions: ["left_shoulder", "left_upper_arm"],
  bone: "upper_arm.L",
  outline: { box: [-88, 88, 0.48, 0.82], cut: [10, 0.04] },
  facets: {
    around: [-90, -45, 0, 45, 90],
    along: [0.42, 0.64, 0.88],
  },
  clearance: 0.012,
  thickness: 0.006,
  edge: { bevel: 0.0025 },
  lames: {
    count: 2,
    overlap: 0.06,
    bones: ["shoulder.L", "upper_arm.L"],
    blend: [0.3, 0],
  },
};

/** Back pack: a thick faceted case over the back plate, with vents and a lit strip. */
export const back_pack: ArmourSpec = {
  name: "back_pack",
  kind: "armour",
  bind: "body",
  frame: { wrap: torso },
  regions: TRUNK,
  bone: "upper_chest",
  outline: [
    [150, 0.9],
    [210, 0.9],
    [216, 0.4],
    [200, 0.22],
    [160, 0.22],
    [144, 0.4],
  ],
  facets: {
    around: [140, 162, 180, 198, 220],
    along: [0.18, 0.5, 0.94],
    lift: [[180, 0.5, 0.01]],
  },
  clearance: 0.006,
  thickness: 0.06,
  edge: { bevel: 0.008 },
  family: "fittings",
  insets: [
    {
      outline: [
        [166, 0.82],
        [194, 0.82],
        [194, 0.86],
        [166, 0.86],
      ],
      height: 0.002,
      emissive: "#ff5a3c",
    },
  ],
  vents: [{ at: [180, 0.4], count: 5, length: 0.07, spacing: 0.01 }],
  fasteners: {
    at: [
      [156, 0.8],
      [204, 0.8],
      [156, 0.3],
      [204, 0.3],
    ],
  },
};

/** Light helmet: a low faceted shell cut above the ears, a brow plate, rails for the goggles. */
export const helmet_light: ArmourSpec = {
  name: "helmet_light",
  kind: "armour",
  frame: { cap: head as never },
  regions: ["head"],
  bone: "head",
  outline: symmetric([
    [0, 60],
    [36, 64],
    [66, 76],
    [92, 84],
    [120, 92],
    [150, 102],
    [180, 106],
  ]),
  facets: {
    around: [-180, -135, -90, -50, -18, 0, 18, 50, 90, 135, 180],
    along: [0, 32, 62, 90, 112],
    lift: [[0, 62, 0.004]],
  },
  clearance: 0.01,
  thickness: 0.005,
  ridge: { height: 0.005, width: 9 },
  edge: { bevel: 0.002 },
  rim: { width: 0.006, height: 0.002 },
  pad: { thickness: 0.005, margin: 2.5 },
  insets: [
    {
      outline: [
        [80, 70],
        [116, 76],
        [116, 82],
        [80, 76],
      ],
      height: 0.005,
      family: "fittings",
    },
    {
      outline: [
        [-80, 70],
        [-80, 76],
        [-116, 82],
        [-116, 76],
      ],
      height: 0.005,
      family: "fittings",
    },
  ],
  fasteners: {
    at: [
      [98, 74],
      [-98, 74],
    ],
  },
};

/** Goggle lenses: two angular panes of tinted glass over the eyes. */
export const goggles_glass: ArmourSpec = {
  name: "goggles_glass",
  kind: "armour",
  frame: { cap: head as never },
  regions: ["head"],
  bone: "head",
  outline: symmetric([
    [0, 80],
    [16, 74],
    [44, 72],
    [60, 80],
    [58, 92],
    [40, 98],
    [14, 94],
    [0, 90],
  ]),
  facets: { around: [-70, -40, -12, 0, 12, 40, 70], along: [66, 84, 104] },
  clearance: 0.017,
  thickness: 0.003,
  edge: { bevel: 0.001 },
  glass: { tint: "#6a4416", transmission: 0.5 },
  family: "glass",
};

/** The goggles' frame: a faceted rubber surround a little behind the lenses. */
export const goggles_rim: ArmourSpec = {
  name: "goggles_rim",
  kind: "armour",
  frame: { cap: head as never },
  regions: ["head"],
  bone: "head",
  outline: symmetric([
    [0, 76],
    [16, 69],
    [48, 68],
    [66, 78],
    [64, 96],
    [42, 102],
    [12, 98],
    [0, 94],
  ]),
  facets: { around: [-76, -44, -12, 0, 12, 44, 76], along: [62, 84, 108] },
  clearance: 0.009,
  thickness: 0.007,
  edge: { bevel: 0.002 },
  family: "rubber",
};

/** Chin strap: a band from the helmet's side under the jaw. */
export const chin_strap: ArmourSpec = {
  name: "chin_strap",
  kind: "armour",
  bind: "body",
  frame: { cap: head as never },
  regions: ["head", "neck"],
  bone: "head",
  outline: [
    [98, 94],
    [88, 110],
    [46, 144],
    [0, 154],
    [-46, 144],
    [-88, 110],
    [-98, 94],
    [-92, 92],
    [-80, 104],
    [-40, 136],
    [0, 146],
    [40, 136],
    [80, 104],
    [92, 92],
  ],
  facets: {
    around: [-110, -70, -35, 0, 35, 70, 110],
    along: [86, 118, 160],
  },
  clearance: 0.003,
  thickness: 0.003,
  edge: { roll: 0.0012 },
  family: "carrier",
};

/** Light shoulder plate: one boxy faceted plate on the shoulder. */
export const shoulder_light: ArmourSpec = {
  name: "shoulder_light",
  kind: "armour",
  bind: "body",
  frame: { wrap: upperArm },
  regions: ["left_shoulder", "left_upper_arm"],
  bone: "upper_arm.L",
  reach: 0.2,
  outline: { box: [-80, 80, -0.05, 0.42], cut: [14, 0.08] },
  facets: {
    around: [-95, -40, 0, 40, 95],
    along: [-0.1, 0.18, 0.46],
  },
  clearance: 0.014,
  thickness: 0.006,
  edge: { bevel: 0.0025 },
  rim: { width: 0.008, height: 0.0025 },
};

export const ANGULAR: Record<string, ArmourSpec> = {
  back_pack,
  helmet_light,
  goggles_glass,
  goggles_rim,
  chin_strap,
  shoulder_light,
  shoulder_light_r: mirrorArmour(shoulder_light),
  carrier,
  chest_centre,
  chest_side,
  chest_side_r: mirrorArmour(chest_side),
  back_plate,
  abdomen,
  pauldron_heavy,
  pauldron_heavy_r: mirrorArmour(pauldron_heavy),
  pauldron_lames,
  pauldron_lames_r: mirrorArmour(pauldron_lames),
  helmet_heavy,
  visor_heavy,
  jaw_heavy,
  cheek_heavy,
  cheek_heavy_r: mirrorArmour(cheek_heavy),
  earcup_heavy,
  earcup_heavy_r: mirrorArmour(earcup_heavy),
};
