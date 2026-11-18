// The starter armour: each piece one statement of our own design (plates, lames, a helmet's shell
// and visor, glove and boot plates), fitted to either base and any morphed person by
// `buildArmour`. Copy one and change it: outlines, edges, panels and lames are all numbers.
import type { ArmourSpec } from "./plate.ts";
import { mirrorArmour } from "./plate.ts";

const torso = {
  from: { bone: "spine", t: 0.2 },
  to: { bone: "neck", t: 0.3 },
  front: "front",
  side: "left",
} as const;

/** Chest plate: a faired front plate with a low keel, a raised upper panel, bevelled edge. */
export const chest_plate: ArmourSpec = {
  name: "chest_plate",
  kind: "armour",
  frame: { wrap: torso },
  regions: ["torso", "neck"],
  bone: "upper_chest",
  outline: [
    [-56, 0.36],
    [-30, 0.31],
    [0, 0.29],
    [30, 0.31],
    [56, 0.36],
    [60, 0.5],
    [50, 0.66],
    [58, 0.84],
    [40, 0.9],
    [22, 0.86],
    [0, 0.8],
    [-22, 0.86],
    [-40, 0.9],
    [-58, 0.84],
    [-50, 0.66],
    [-60, 0.5],
  ],
  clearance: 0.008,
  thickness: 0.007,
  facet: 0.045,
  smooth: 0.09,
  bulge: 0.008,
  ridge: { height: 0.004, width: 10 },
  edge: { bevel: 0.006 },
  insets: [
    {
      outline: [
        [-44, 0.62],
        [-12, 0.6],
        [-8, 0.8],
        [-40, 0.8],
      ],
      height: 0.003,
    },
    {
      outline: [
        [12, 0.6],
        [44, 0.62],
        [40, 0.8],
        [8, 0.8],
      ],
      height: 0.003,
    },
  ],
  lines: [
    {
      points: [
        [-50, 0.5],
        [0, 0.46],
        [50, 0.5],
      ],
    },
  ],
  fasteners: { rim: { every: 0.09, inset: 0.012 } },
};

/** Shoulder pauldron: a cop over the deltoid and three lames down the arm. */
export const pauldron: ArmourSpec = {
  name: "pauldron",
  kind: "armour",
  frame: {
    wrap: {
      from: { bone: "upper_arm.L", t: -0.25 },
      to: { bone: "upper_arm.L", t: 0.6 },
      front: "up",
      side: "front",
    },
  },
  regions: ["left_shoulder", "left_upper_arm", "chest", "upper_back"],
  bone: "upper_arm.L",
  outline: { box: [-88, 88, -0.05, 0.62], cut: [26, 0.12] },
  clearance: 0.01,
  thickness: 0.006,
  facet: 0.035,
  smooth: 0.07,
  bulge: 0.01,
  edge: { roll: 0.004 },
  lames: {
    count: 4,
    overlap: 0.12,
    bones: ["shoulder.L", "upper_arm.L"],
    blend: [0.45, 0.25, 0.08, 0],
  },
  fasteners: {
    at: [
      [-60, 0.15],
      [60, 0.15],
    ],
  },
};

const head = {
  centre: {
    between: [{ landmark: "left_ear_top" }, { landmark: "right_ear_top" }],
    offset: [0, 0.012, -0.004],
  },
  pole: "up",
  front: "front",
  side: "left",
} as const;

/** Full helmet: a faceted dome with brow ridge, side guards over the ears, a neck guard, rails and a front mount, padded. */
export const helmet_full: ArmourSpec = {
  name: "helmet_full",
  kind: "armour",
  frame: { cap: head as never },
  regions: ["head"],
  bone: "head",
  outline: [
    [0, 66],
    [30, 68],
    [55, 78],
    [75, 96],
    [92, 124],
    [125, 128],
    [150, 118],
    [180, 114],
    [-150, 118],
    [-125, 128],
    [-92, 124],
    [-75, 96],
    [-55, 78],
    [-30, 68],
  ],
  clearance: 0.012,
  thickness: 0.006,
  facet: 0.03,
  smooth: 0.06,
  bulge: 0.006,
  edge: { lip: 0.004 },
  pad: { thickness: 0.006, margin: 3 },
  insets: [
    // brow ridge
    {
      outline: [
        [-58, 70],
        [-30, 60],
        [0, 58],
        [30, 60],
        [58, 70],
        [52, 76],
        [28, 66],
        [0, 64],
        [-28, 66],
        [-52, 76],
      ],
      height: 0.004,
    },
    // side rails
    {
      outline: [
        [72, 74],
        [108, 80],
        [108, 86],
        [72, 80],
      ],
      height: 0.006,
      family: "fittings",
    },
    {
      outline: [
        [-72, 74],
        [-72, 80],
        [-108, 86],
        [-108, 80],
      ],
      height: 0.006,
      family: "fittings",
    },
    // front mount
    {
      outline: [
        [-12, 32],
        [12, 32],
        [10, 48],
        [-10, 48],
      ],
      height: 0.008,
      family: "fittings",
    },
    // a lit strip down the back
    {
      outline: [
        [172, 40],
        [188, 40],
        [186, 90],
        [174, 90],
      ],
      height: 0.002,
      emissive: "#ff5a3c",
    },
  ],
  lines: [
    {
      points: [
        [-90, 30],
        [0, 22],
        [90, 30],
      ],
    },
    {
      points: [
        [-150, 70],
        [180, 64],
        [150, 70],
      ],
    },
  ],
  vents: [{ at: [140, 88], count: 4, length: 0.03, spacing: 0.007 }],
  fasteners: {
    at: [
      [90, 100],
      [-90, 100],
      [140, 112],
      [-140, 112],
    ],
  },
};

/** Face shield: a dark glass visor in front of the face, from brow to chin. */
export const visor_full: ArmourSpec = {
  name: "visor_full",
  kind: "armour",
  frame: { cap: head as never },
  regions: ["head"],
  bone: "head",
  outline: [
    [0, 62],
    [35, 66],
    [62, 80],
    [72, 104],
    [62, 124],
    [30, 132],
    [0, 134],
    [-30, 132],
    [-62, 124],
    [-72, 104],
    [-62, 80],
    [-35, 66],
  ],
  clearance: 0.022,
  thickness: 0.004,
  facet: 0.03,
  smooth: 0.12,
  bulge: 0.004,
  edge: { bevel: 0.002 },
  glass: { tint: "#1c242c", transmission: 0.45 },
  family: "glass",
};

/** Chin guard: a plate under the visor round the jaw. */
export const chin_guard: ArmourSpec = {
  name: "chin_guard",
  kind: "armour",
  frame: { cap: head as never },
  regions: ["head", "neck"],
  bone: "head",
  outline: [
    [-70, 118],
    [-35, 128],
    [0, 132],
    [35, 128],
    [70, 118],
    [86, 126],
    [40, 146],
    [0, 150],
    [-40, 146],
    [-86, 126],
  ],
  clearance: 0.026,
  thickness: 0.006,
  facet: 0.025,
  smooth: 0.08,
  edge: { bevel: 0.003 },
  vents: [{ at: [0, 141], count: 3, length: 0.03, spacing: 0.006 }],
};

/** Open helmet: a dome with a brow, cut high over the ears, a short neck guard. */
export const helmet_open: ArmourSpec = {
  name: "helmet_open",
  kind: "armour",
  frame: { cap: head as never },
  regions: ["head"],
  bone: "head",
  outline: [
    [0, 64],
    [35, 67],
    [62, 78],
    [86, 84],
    [112, 86],
    [140, 104],
    [180, 106],
    [-140, 104],
    [-112, 86],
    [-86, 84],
    [-62, 78],
    [-35, 67],
  ],
  clearance: 0.011,
  thickness: 0.005,
  facet: 0.03,
  smooth: 0.06,
  bulge: 0.005,
  edge: { roll: 0.003 },
  pad: { thickness: 0.005, margin: 2.5 },
  insets: [
    {
      outline: [
        [78, 70],
        [118, 74],
        [118, 80],
        [78, 76],
      ],
      height: 0.005,
      family: "fittings",
    },
    {
      outline: [
        [-78, 70],
        [-78, 76],
        [-118, 80],
        [-118, 74],
      ],
      height: 0.005,
      family: "fittings",
    },
    {
      outline: [
        [-10, 34],
        [10, 34],
        [8, 46],
        [-8, 46],
      ],
      height: 0.007,
      family: "fittings",
    },
  ],
  lines: [
    {
      points: [
        [-80, 40],
        [0, 30],
        [80, 40],
      ],
    },
  ],
  fasteners: {
    at: [
      [95, 80],
      [-95, 80],
    ],
  },
};

/** Goggles: a two-lobed dark lens over the eyes. */
export const goggles_lens: ArmourSpec = {
  name: "goggles_lens",
  kind: "armour",
  frame: { cap: head as never },
  regions: ["head"],
  bone: "head",
  outline: [
    [0, 78],
    [20, 74],
    [45, 74],
    [58, 80],
    [56, 92],
    [40, 96],
    [14, 92],
    [0, 88],
    [-14, 92],
    [-40, 96],
    [-56, 92],
    [-58, 80],
    [-45, 74],
    [-20, 74],
  ],
  clearance: 0.016,
  thickness: 0.003,
  facet: 0.018,
  smooth: 0.08,
  edge: { bevel: 0.0015 },
  glass: { tint: "#5a3a1a", transmission: 0.5 },
  family: "glass",
};

/** The goggles' frame: a rubber band round the lens, a little behind it. */
export const goggles_frame: ArmourSpec = {
  name: "goggles_frame",
  kind: "armour",
  frame: { cap: head as never },
  regions: ["head"],
  bone: "head",
  outline: [
    [0, 74],
    [20, 70],
    [48, 70],
    [64, 78],
    [62, 95],
    [42, 100],
    [12, 96],
    [0, 92],
    [-12, 96],
    [-42, 100],
    [-62, 95],
    [-64, 78],
    [-48, 70],
    [-20, 70],
  ],
  clearance: 0.009,
  thickness: 0.006,
  facet: 0.018,
  smooth: 0.06,
  edge: { roll: 0.002 },
  family: "rubber",
};

/** Light cap: a low shell over the crown (with the cap brim of the gear library in front). */
export const helmet_cap: ArmourSpec = {
  name: "helmet_cap",
  kind: "armour",
  frame: { cap: head as never },
  regions: ["head"],
  bone: "head",
  outline: [
    [0, 62],
    [40, 66],
    [80, 80],
    [120, 88],
    [180, 92],
    [-120, 88],
    [-80, 80],
    [-40, 66],
  ],
  clearance: 0.009,
  thickness: 0.004,
  facet: 0.035,
  smooth: 0.07,
  bulge: 0.003,
  edge: { roll: 0.0025 },
  lines: [
    {
      points: [
        [0, 0],
        [0, 60],
      ],
    },
    {
      points: [
        [90, 0],
        [90, 78],
      ],
    },
    {
      points: [
        [-90, 0],
        [-90, 78],
      ],
    },
    {
      points: [
        [180, 0],
        [180, 90],
      ],
    },
  ],
  vents: [
    { at: [60, 40], count: 3, length: 0.022, spacing: 0.006, turn: 60 },
    { at: [-60, 40], count: 3, length: 0.022, spacing: 0.006, turn: -60 },
  ],
};

export const ARMOUR: Record<string, ArmourSpec> = {
  helmet_full,
  visor_full,
  chin_guard,
  helmet_open,
  goggles_lens,
  goggles_frame,
  helmet_cap,
  chest_plate,
  pauldron,
  pauldron_r: mirrorArmour(pauldron),
};
