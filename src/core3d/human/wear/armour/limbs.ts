// Limb armour, our own designs in flat panels: the armoured glove's plates (a knuckle bar, a
// back-of-hand plate, a plate on every finger segment, each on its own finger bone, over the
// fabric glove of the clothing kit), forearm guards, thigh, knee and shin plates, and the
// armoured boot's toe cap and ankle guard (over the clothing kit's boot). Left side stated; the
// right is the mirror.
import type { ArmourSpec } from "./plate.ts";
import { mirrorArmour } from "./plate.ts";

/** The back of the left hand: square to the hand bone and the line across the knuckles. */
const DORSAL = {
  cross: [
    {
      from: { bone: "little_1.L", t: 0 },
      to: { bone: "index_1.L", t: 0 },
    },
    { bone: "hand.L" },
  ],
} as const;
const ACROSS = {
  from: { bone: "little_1.L", t: 0 },
  to: { bone: "index_1.L", t: 0 },
} as const;

/** A plate over the back of one finger segment: three flat panels with a keel, bound to that bone. */
export function fingerPlate(finger: string, seg: 1 | 2 | 3): ArmourSpec {
  const bone = `${finger}_${seg}.L`;
  const last = seg === 3 || (finger === "thumb" && seg === 2);
  // the little finger lies close to the ring finger: a narrower plate
  const w = finger === "little" ? 40 : 52;
  return {
    name: `glove_${finger}_${seg}`,
    kind: "armour",
    bind: "body",
    frame: {
      wrap: {
        from: { bone, t: 0 },
        to: { bone, t: 1 },
        front: DORSAL as never,
        side: ACROSS as never,
      },
    },
    regions: [`left_${finger}_${seg}`, "left_hand_back"],
    bone,
    outline: last
      ? [
          [-50, 0.12],
          [50, 0.12],
          [44, 0.7],
          [0, 0.86],
          [-44, 0.7],
        ]
      : { box: [-w, w, 0.12, 0.86], cut: [10, 0.12] },
    facets: { around: [-75, -28, 0, 28, 75], along: [0, 0.5, 1] },
    clearance: 0.0025,
    thickness: 0.0028,
    ridge: { height: 0.0012, width: 20 },
    edge: { bevel: 0.0009 },
    reach: 0.06,
  };
}

const FINGERS = ["index", "middle", "ring", "little"];

/** Knuckle bar: a raised faceted bar across the four knuckles, on the hand bone. */
export const glove_knuckles: ArmourSpec = {
  name: "glove_knuckles",
  kind: "armour",
  bind: "body",
  frame: {
    wrap: {
      from: { bone: "little_1.L", t: -0.05 },
      to: { bone: "index_1.L", t: -0.05 },
      front: DORSAL as never,
      side: { bone: "hand.L" },
    },
  },
  regions: ["left_hand_back", ...FINGERS.map((f) => `left_${f}_1`)],
  bone: "hand.L",
  outline: { box: [-46, 46, -0.12, 1.12], cut: [14, 0.08] },
  facets: { around: [-60, -20, 20, 60], along: [-0.2, 0.33, 0.66, 1.2] },
  clearance: 0.003,
  thickness: 0.005,
  edge: { bevel: 0.0015 },
  reach: 0.08,
  family: "fittings",
};

/** Back-of-hand plate: an angular plate from the wrist to behind the knuckles. */
export const glove_back: ArmourSpec = {
  name: "glove_back",
  kind: "armour",
  bind: "body",
  frame: {
    wrap: {
      from: { bone: "hand.L", t: 0.05 },
      to: { bone: "index_1.L", t: -0.3 },
      front: DORSAL as never,
      side: ACROSS as never,
    },
  },
  regions: ["left_hand_back"],
  bone: "hand.L",
  outline: [
    [-50, 0.1],
    [50, 0.1],
    [58, 0.7],
    [40, 1.0],
    [-40, 1.0],
    [-58, 0.7],
  ],
  facets: { around: [-70, -30, 0, 30, 70], along: [0, 0.5, 1.1] },
  clearance: 0.003,
  thickness: 0.004,
  ridge: { height: 0.002, width: 16 },
  edge: { bevel: 0.0012 },
  rim: { width: 0.004, height: 0.0012 },
  reach: 0.1,
};

/** Forearm guard: a faceted bracer over the back of the forearm, with a raised rim. */
export const bracer: ArmourSpec = {
  name: "bracer",
  kind: "armour",
  bind: "body",
  frame: {
    wrap: {
      from: { bone: "forearm.L", t: 0.15 },
      to: { bone: "forearm.L", t: 0.95 },
      front: { region: "left_hand_back" },
      side: "front",
    },
  },
  regions: ["left_forearm"],
  bone: "forearm.L",
  outline: [
    [-80, 0.08],
    [80, 0.08],
    [86, 0.8],
    [60, 0.96],
    [-60, 0.96],
    [-86, 0.8],
  ],
  facets: { around: [-100, -55, -18, 18, 55, 100], along: [0, 0.35, 0.7, 1] },
  clearance: 0.006,
  thickness: 0.005,
  edge: { bevel: 0.0018 },
  rim: { width: 0.007, height: 0.002 },
  reach: 0.15,
};

const thigh = {
  from: { bone: "upper_leg.L", t: 0.05 },
  to: { bone: "upper_leg.L", t: 1 },
  front: "front",
  side: "left",
} as const;
const shin = {
  from: { bone: "lower_leg.L", t: 0 },
  to: { bone: "lower_leg.L", t: 1 },
  front: "front",
  side: "left",
} as const;

/** Thigh plate: a long faceted plate down the front and outside of the thigh. */
export const thigh_plate: ArmourSpec = {
  name: "thigh_plate",
  kind: "armour",
  bind: "body",
  frame: { wrap: thigh },
  regions: ["left_thigh"],
  bone: "upper_leg.L",
  outline: [
    [-50, 0.22],
    [40, 0.18],
    [96, 0.26],
    [100, 0.72],
    [60, 0.84],
    [-40, 0.84],
    [-56, 0.7],
  ],
  facets: { around: [-70, -30, 10, 50, 110], along: [0.1, 0.45, 0.9] },
  clearance: 0.008,
  thickness: 0.007,
  edge: { bevel: 0.0025 },
  rim: { width: 0.01, height: 0.003 },
  lines: [
    {
      points: [
        [-30, 0.5],
        [80, 0.5],
      ],
    },
  ],
  reach: 0.25,
};

/** Knee cop: a pointed faceted cap over the knee, bound across the knee. */
export const knee_cop: ArmourSpec = {
  name: "knee_cop",
  kind: "armour",
  bind: "body",
  frame: {
    wrap: {
      from: { bone: "upper_leg.L", t: 0.82 },
      to: { bone: "lower_leg.L", t: 0.16 },
      front: "front",
      side: "left",
    },
  },
  regions: ["left_thigh", "left_shin"],
  bone: "lower_leg.L",
  outline: [
    [0, 0.0],
    [44, 0.12],
    [62, 0.5],
    [44, 0.9],
    [0, 1.02],
    [-44, 0.9],
    [-62, 0.5],
    [-44, 0.12],
  ],
  facets: {
    around: [-70, -30, 0, 30, 70],
    along: [-0.05, 0.5, 1.05],
    lift: [[0, 0.5, 0.012]],
  },
  clearance: 0.01,
  thickness: 0.007,
  edge: { bevel: 0.0025 },
  rim: { width: 0.007, height: 0.0025 },
  fasteners: {
    at: [
      [50, 0.5],
      [-50, 0.5],
    ],
  },
  reach: 0.2,
};

/** Shin plate: the front of the shin down to the instep, angular, with a keel. */
export const shin_plate: ArmourSpec = {
  name: "shin_plate",
  kind: "armour",
  bind: "body",
  frame: { wrap: shin },
  regions: ["left_shin"],
  bone: "lower_leg.L",
  outline: [
    [-56, 0.18],
    [56, 0.18],
    [64, 0.8],
    [40, 0.98],
    [-40, 0.98],
    [-64, 0.8],
  ],
  facets: { around: [-80, -40, 0, 40, 80], along: [0.1, 0.5, 0.75, 1.02] },
  clearance: 0.007,
  thickness: 0.007,
  ridge: { height: 0.004, width: 18 },
  edge: { bevel: 0.0025 },
  rim: { width: 0.008, height: 0.0025 },
  reach: 0.2,
};

/** Toe cap: a faceted cap over the boot's toe, on the toes bone. */
export const toe_cap: ArmourSpec = {
  name: "toe_cap",
  kind: "armour",
  bind: "body",
  frame: {
    wrap: {
      from: { bone: "foot.L", t: 0.55 },
      to: { bone: "toes.L", t: 1.1 },
      front: "up",
      side: "left",
    },
  },
  regions: [
    "left_foot",
    "left_toe_1",
    "left_toe_2",
    "left_toe_3",
    "left_toe_4",
    "left_toe_5",
  ],
  bone: "toes.L",
  outline: { box: [-80, 80, 0.3, 1.05], cut: [20, 0.15] },
  facets: { around: [-100, -45, 0, 45, 100], along: [0.25, 0.65, 1.1] },
  clearance: 0.004,
  thickness: 0.005,
  edge: { bevel: 0.0018 },
  reach: 0.12,
};

/** Ankle guard: a plate round the outside of the ankle, over the boot. */
export const ankle_guard: ArmourSpec = {
  name: "ankle_guard",
  kind: "armour",
  bind: "body",
  frame: {
    wrap: {
      from: { bone: "lower_leg.L", t: 0.86 },
      to: { bone: "foot.L", t: 0.2 },
      front: "front",
      side: "left",
    },
  },
  regions: ["left_shin", "left_foot"],
  bone: "foot.L",
  outline: { box: [30, 150, 0.0, 0.7], cut: [16, 0.12] },
  facets: { around: [20, 60, 100, 160], along: [-0.05, 0.4, 0.75] },
  clearance: 0.004,
  thickness: 0.005,
  edge: { bevel: 0.0018 },
  reach: 0.15,
};

const left: ArmourSpec[] = [
  glove_back,
  glove_knuckles,
  ...FINGERS.flatMap((f) =>
    [1, 2, 3].map((s) => fingerPlate(f, s as 1 | 2 | 3)),
  ),
  fingerPlate("thumb", 1),
  fingerPlate("thumb", 2),
  bracer,
  thigh_plate,
  knee_cop,
  shin_plate,
  toe_cap,
  ankle_guard,
];

export const LIMBS: Record<string, ArmourSpec> = {};
for (const s of left) {
  LIMBS[s.name] = s;
  const r = mirrorArmour(s);
  LIMBS[r.name] = r;
}

/** The names of the armoured glove's plates (left; `_r` the right). */
export const GLOVE_PLATES = left
  .filter((s) => s.name.startsWith("glove_"))
  .map((s) => s.name);
