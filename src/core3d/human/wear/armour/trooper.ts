// The heavy trooper, built as forms (our own design): an under-suit, a cuirass in two forms
// (front and back, open at the armpits) with six chest plates (four on the front, a side plate
// each side), a back plate and a back unit on the back, and a helmet form (crest, face mask with breather stubs, glass eye sockets, ear
// plates). Upper body only for now; arms and legs follow as forms of their own.
import type { FormNode, FormPlateSpec, FormSpec } from "./form.ts";
import type { HelmetSpec } from "./helmet-form.ts";
import type { StackEntry } from "./stack.ts";

const TRUNK = [
  "chest",
  "upper_back",
  "belly",
  "lower_back",
  "left_breast",
  "right_breast",
  "neck",
  "left_shoulder",
  "right_shoulder",
];
/** Front angles: -66 to 66, increasing (open at the armpits). */
const front = (v: (number | { r: number })[]): FormNode[] =>
  [-66, -44, -22, 0, 22, 44, 66].map(
    (a) => [a, v[[0, 22, 44, 66].indexOf(Math.abs(a))]] as FormNode,
  );
/** Back angles: 128 to 232 (behind), increasing. */
const back = (v: (number | { r: number })[]): FormNode[] =>
  [128, 154, 180, 206, 232].map(
    (a) => [a, v[[180, 154, 128].indexOf(a > 180 ? 360 - a : a)]] as FormNode,
  );

/** The same plate on the other side: degrees negated (round the axis, 180 stays). */
const mirrored = (p: FormPlateSpec, name: string): FormPlateSpec => ({
  ...p,
  name,
  outline: p.outline
    .map(([d, a]) => [d === 180 ? 180 : -d, a] as [number, number])
    .reverse(),
});

/**
 * The torso's designed shape from silhouettes traced off the target pictures (front: waist,
 * chest and shoulder bulk; side: the chest plate's curve forward and the back), simplified into
 * our own design, in axis lengths (lower ribs to the base of the neck) round the trunk's axis.
 * The skin pushes a node out where it lies nearer than the node's standoff.
 */
const TORSO_SHAPE = {
  unit: "axis" as const,
  side: [
    [0, 0.31, -0.22],
    [0.3, 0.36, -0.25],
    [0.5, 0.4, -0.27],
    [0.7, 0.42, -0.29],
    [0.85, 0.36, -0.28],
    [0.95, 0.25, -0.24],
    [1, 0.17, -0.2],
  ] as [number, number, number][],
  front: [
    [0, 0.3],
    [0.3, 0.34],
    [0.55, 0.4],
    [0.75, 0.42],
    [0.9, 0.4],
    [1, 0.23],
  ] as [number, number][],
  round: 6,
};
const TORSO_AXIS = {
  from: { bone: "spine", t: 0.1 },
  to: { bone: "upper_chest", t: 1 },
};
const TORSO_AT = [0, 0.15, 0.3, 0.45, 0.6, 0.72, 0.84, 0.93];

/** Cuirass front: waist to collar, open at the armpits, on the upper chest. */
export const cuirass: FormSpec = {
  name: "cuirass",
  kind: "armour",
  bone: "upper_chest",
  axis: TORSO_AXIS,
  front: "front",
  regions: TRUNK,
  open: true,
  shape: TORSO_SHAPE,
  stations: TORSO_AT.map((at) => ({
    at,
    ring: front([0.012, 0.012, 0.012, 0.012]),
  })),
  ends: { from: "return", to: "return" },
  folds: [
    {
      at: [0.3, 0.6],
      deg: [-66, 66],
      max: 12,
      why: "the ribs swelling into the pectorals",
    },
    {
      at: [0.6, 0.93],
      deg: [-66, 66],
      max: 12,
      why: "the pectorals turning up into the collar",
    },
  ],
};

/** Cuirass back: waist to collar behind, open at the armpits. */
export const cuirass_back: FormSpec = {
  name: "cuirass_back",
  kind: "armour",
  bone: "upper_chest",
  axis: TORSO_AXIS,
  front: "front",
  regions: TRUNK,
  open: true,
  shape: TORSO_SHAPE,
  stations: TORSO_AT.map((at) => ({ at, ring: back([0.012, 0.012, 0.012]) })),
  ends: { from: "return", to: "return" },
  folds: [
    {
      at: [0, 0.3],
      deg: [128, 232],
      max: 22,
      why: "the lower back curving in over the spine",
    },
    {
      at: [0.72, 0.93],
      deg: [128, 232],
      max: 18,
      why: "the back turning over into the yoke",
    },
  ],
};

/**
 * Shoulder yoke: the shoulder bulk of the traced front silhouette, a mantle over each shoulder
 * from beside the neck to the shoulder's point, round the collar bone (0 up, + toward the
 * front), open underneath.
 */
const YOKE_AT = [0, 0.35, 0.7, 1];
const YOKE_ANGLES = [-90, -60, -30, 0, 30, 60, 90];
export const yoke: FormSpec = {
  name: "yoke",
  kind: "armour",
  bone: "upper_chest",
  axis: {
    from: { bone: "shoulder.L", t: 0.4 },
    to: { bone: "shoulder.L", t: 1.05 },
  },
  front: "up",
  regions: ["left_shoulder", "neck", "chest", "upper_back"],
  open: true,
  shape: {
    unit: "axis",
    side: [
      [0, 0.6, -0.6],
      [0.6, 0.55, -0.6],
      [1, 0.5, -0.6],
    ],
    front: [
      [0, 1.0],
      [0.6, 0.9],
      [1, 0.85],
    ],
    round: 4,
  },
  stations: YOKE_AT.map((at) => ({
    at,
    ring: YOKE_ANGLES.map((d) => [d, 0.014] as FormNode),
  })),
  ends: { from: "return", to: "return" },
  folds: [
    {
      at: [0, 0.35],
      deg: [-105, 0],
      max: 26,
      why: "the mantle meeting the trapezius behind the neck",
    },
    {
      at: [0, 1],
      deg: [-105, 105],
      max: 20,
      why: "the mantle following the shoulder's slope",
    },
  ],
};
export const yoke_r: FormSpec = {
  ...yoke,
  name: "yoke_r",
  axis: {
    from: { bone: "shoulder.R", t: 0.4 },
    to: { bone: "shoulder.R", t: 1.05 },
  },
  regions: ["right_shoulder", "neck", "chest", "upper_back"],
  // the axis runs to the right, so + is toward the back here
  folds: [
    {
      at: [0, 0.35],
      deg: [0, 105],
      max: 26,
      why: "the mantle meeting the trapezius behind the neck",
    },
    {
      at: [0, 1],
      deg: [-105, 105],
      max: 20,
      why: "the mantle following the shoulder's slope",
    },
  ],
};

/** Yoke plates: a front and a back plate over each shoulder. */
export const yoke_plates: FormPlateSpec = {
  name: "yoke_plates",
  kind: "armour",
  on: "yoke",
  outline: [
    [-80, 0.06],
    [80, 0.06],
    [84, 0.96],
    [-84, 0.96],
  ],
  thickness: 0.014,
  edge: { chamfer: 0.005 },
  seams: {
    lines: [
      [
        [0, 0],
        [0, 1],
      ],
    ],
    gap: 0.006,
  },
};
export const yoke_plates_r: FormPlateSpec = {
  ...yoke_plates,
  name: "yoke_plates_r",
  on: "yoke_r",
};

/** Pectoral plates: two, cut down the middle, each with a raised upper tier. */
export const chest_plates: FormPlateSpec = {
  name: "chest_plates",
  kind: "armour",
  on: "cuirass",
  outline: [
    [-58, 0.56],
    [58, 0.56],
    [60, 0.82],
    [30, 0.9],
    [-30, 0.9],
    [-60, 0.82],
  ],
  thickness: 0.016,
  edge: { chamfer: 0.005 },
  seams: {
    lines: [
      [
        [0, 0],
        [0, 1],
      ],
    ],
    gap: 0.006,
  },
  levels: [
    {
      outline: [
        [6, 0.68],
        [40, 0.68],
        [42, 0.8],
        [8, 0.85],
      ],
      height: 0.009,
    },
    {
      outline: [
        [-8, 0.85],
        [-42, 0.8],
        [-40, 0.68],
        [-6, 0.68],
      ],
      height: 0.009,
    },
  ],
};

/** Abdomen plates: four, cut down the middle and across. */
export const ab_plates: FormPlateSpec = {
  name: "ab_plates",
  kind: "armour",
  on: "cuirass",
  outline: [
    [-42, 0.06],
    [42, 0.06],
    [44, 0.5],
    [-44, 0.5],
  ],
  thickness: 0.014,
  edge: { chamfer: 0.005 },
  seams: {
    lines: [
      [
        [0, 0],
        [0, 1],
      ],
      [
        [-90, 0.28],
        [90, 0.28],
      ],
    ],
    gap: 0.006,
  },
};

/** Rib plates at the flanks. */
export const side_plates: FormPlateSpec = {
  name: "side_plates",
  kind: "armour",
  on: "cuirass",
  outline: [
    [50, 0.1],
    [66, 0.12],
    [66, 0.5],
    [50, 0.52],
  ],
  thickness: 0.014,
  edge: { chamfer: 0.005 },
};
export const side_plates_r = mirrored(side_plates, "side_plates_r");

/** Back, stacked: low plates each side, shoulder-blade plates over them, a yoke across the top, a segmented spine standing highest between them. */
export const back_low: FormPlateSpec = {
  name: "back_low",
  kind: "armour",
  on: "cuirass_back",
  outline: [
    [134, 0.06],
    [170, 0.06],
    [170, 0.5],
    [132, 0.5],
  ],
  thickness: 0.012,
  edge: { chamfer: 0.004 },
};
export const back_low_r = mirrored(back_low, "back_low_r");
export const back_blade: FormPlateSpec = {
  name: "back_blade",
  kind: "armour",
  on: "cuirass_back",
  outline: [
    [134, 0.54],
    [170, 0.54],
    [170, 0.8],
    [140, 0.83],
  ],
  thickness: 0.018,
  edge: { chamfer: 0.006 },
  levels: [
    {
      outline: [
        [142, 0.6],
        [164, 0.6],
        [164, 0.74],
        [146, 0.76],
      ],
      height: 0.009,
    },
  ],
};
export const back_blade_r = mirrored(back_blade, "back_blade_r");
export const back_yoke: FormPlateSpec = {
  name: "back_yoke",
  kind: "armour",
  on: "cuirass_back",
  outline: [
    [134, 0.86],
    [226, 0.86],
    [214, 0.97],
    [146, 0.97],
  ],
  thickness: 0.014,
  edge: { chamfer: 0.005 },
};
export const back_spine: FormPlateSpec = {
  name: "back_spine",
  kind: "armour",
  on: "cuirass_back",
  outline: [
    [173, 0.08],
    [187, 0.08],
    [187, 0.83],
    [173, 0.83],
  ],
  thickness: 0.028,
  edge: { chamfer: 0.006 },
  seams: {
    lines: [
      [
        [150, 0.33],
        [210, 0.33],
      ],
      [
        [150, 0.58],
        [210, 0.58],
      ],
    ],
    gap: 0.008,
  },
};

/**
 * The trooper's helmet from silhouettes traced off the target pictures and simplified into our
 * own design, in head heights (chin to crown) round the axis through the ear tops: a long egg
 * whose forehead slopes back to a crown set behind the axis, a deep back, a narrow chin point
 * 35 mm under the chin, the eye sockets pressed in. `t` runs from the chin point (0) to the top.
 */
export const helmet_trooper: HelmetSpec = {
  name: "helmet_trooper",
  kind: "armour",
  helmet: {
    span: {
      from: { landmark: "chin", dy: -0.035 },
      to: { landmark: "crown", dy: 0.022 },
    },
    at: [0, 0.1, 0.2, 0.3, 0.4, 0.46, 0.53, 0.6, 0.7, 0.8, 0.88, 0.94, 0.98],
    angles: [
      -157.5, -135, -112.5, -90, -67.5, -45, -22.5, 0, 22.5, 45, 67.5, 90,
      112.5, 135, 157.5, 180,
    ],
    standoff: 0.008,
    shape: {
      unit: "head",
      // side silhouette: front and back from the axis (back null: the neck seal hugs the neck)
      side: [
        [0, 0.72, -0.36],
        [0.115, 0.8, -0.37],
        [0.22, 0.85, -0.42],
        [0.31, 0.88, -0.47],
        [0.406, 0.89, -0.52],
        [0.53, 0.86, -0.56],
        [0.656, 0.76, -0.58],
        [0.78, 0.62, -0.57],
        [0.885, 0.47, -0.52],
        [0.95, 0.32, -0.43],
        [0.99, 0.15, -0.26],
        [1, 0.08, -0.17],
      ],
      // front silhouette: half width
      front: [
        [0, 0.36],
        [0.115, 0.38],
        [0.28, 0.42],
        [0.385, 0.47],
        [0.53, 0.5],
        [0.66, 0.5],
        [0.78, 0.47],
        [0.885, 0.4],
        [0.95, 0.3],
        [0.99, 0.17],
        [1, 0.1],
      ],
      // top silhouette: an egg, widest toward the back, the face its narrow end
      egg: [
        [0, 0.35],
        [0.5, 0.4],
        [1, 0.35],
      ],
      round: 2.6,
      dents: [
        { at: [0.44, 0.56], deg: [-40, -10], depth: 0.012 },
        { at: [0.44, 0.56], deg: [10, 40], depth: 0.012 },
      ],
    },
    ends: { from: "return", to: "cap" },
  },
  folds: [
    {
      at: [0, 0.31],
      deg: [-180, 180],
      max: 30,
      why: "the chin point narrowing to the front and the seal round the neck",
    },
    { at: [0.4, 0.62], deg: [-45, 45], max: 50, why: "the eye sockets" },
    { at: [0.8, 1], deg: [-180, 180], max: 25, why: "the crown closing" },
    {
      at: [0.3, 0.82],
      deg: [-67.5, 67.5],
      max: 25,
      why: "the face turning into the cheeks",
    },
    {
      at: [0.5, 0.82],
      deg: [-135, -67.5],
      max: 12,
      why: "the long back of the skull turning into the sides",
    },
    {
      at: [0.5, 0.82],
      deg: [67.5, 135],
      max: 12,
      why: "the long back of the skull turning into the sides",
    },
  ],
};

/**
 * Mask panels: white, raised, set edge to edge with narrow dark gaps between them round the two
 * eye sockets (our own pattern): a brow band, two bands up over the crown, a bridge between the
 * eyes, a cheek under each eye, a side piece beside each eye and a chin piece.
 */
const PANEL = {
  kind: "armour",
  on: "helmet_trooper",
  family: "mask",
  thickness: 0.008,
  edge: { chamfer: 0.004 },
} as const;
export const mask_brow: FormPlateSpec = {
  ...PANEL,
  name: "mask_brow",
  outline: [
    [-90, 0.62],
    [-40, 0.575],
    [0, 0.6],
    [40, 0.575],
    [90, 0.62],
    [84, 0.68],
    [40, 0.66],
    [0, 0.73],
    [-40, 0.66],
    [-84, 0.68],
  ],
};
/** Forehead panels above the brow, stopping where the dome begins. */
export const mask_crest: FormPlateSpec = {
  ...PANEL,
  name: "mask_crest",
  outline: [
    [3, 0.75],
    [22, 0.725],
    [14, 0.84],
    [3, 0.84],
  ],
};
export const mask_crest_r = mirrored(mask_crest, "mask_crest_r");
export const mask_bridge: FormPlateSpec = {
  ...PANEL,
  name: "mask_bridge",
  base: 0.002,
  outline: [
    [-8, 0.27],
    [8, 0.27],
    [8, 0.565],
    [-8, 0.565],
  ],
};
export const mask_cheek: FormPlateSpec = {
  ...PANEL,
  name: "mask_cheek",
  base: 0.002,
  outline: [
    [12, 0.25],
    [58, 0.3],
    [44, 0.435],
    [12, 0.435],
  ],
};
export const mask_cheek_r = mirrored(mask_cheek, "mask_cheek_r");
export const mask_side: FormPlateSpec = {
  ...PANEL,
  name: "mask_side",
  outline: [
    [48, 0.45],
    [62, 0.33],
    [92, 0.36],
    [88, 0.56],
    [44, 0.565],
  ],
};
export const mask_side_r = mirrored(mask_side, "mask_side_r");
export const mask_chin: FormPlateSpec = {
  ...PANEL,
  name: "mask_chin",
  outline: [
    [-36, 0.03],
    [36, 0.03],
    [54, 0.18],
    [14, 0.22],
    [0, 0.25],
    [-14, 0.22],
    [-54, 0.18],
  ],
};

/** Dark glass in each eye socket. */
export const helmet_eyes: FormPlateSpec = {
  name: "helmet_eyes",
  kind: "armour",
  on: "helmet_trooper",
  outline: [
    [12, 0.45],
    [38, 0.45],
    [38, 0.555],
    [12, 0.555],
  ],
  thickness: 0.005,
  glass: { tint: "#1a2028", transmission: 0.3 },
};
export const helmet_eyes_r = mirrored(helmet_eyes, "helmet_eyes_r");

/** Ear plate on each side. */
export const helmet_ear: FormPlateSpec = {
  name: "helmet_ear",
  kind: "armour",
  on: "helmet_trooper",
  outline: [
    [104, 0.31],
    [134, 0.31],
    [134, 0.55],
    [106, 0.55],
  ],
  thickness: 0.012,
  edge: { chamfer: 0.004 },
};
export const helmet_ear_r = mirrored(helmet_ear, "helmet_ear_r");

const HELMET_PLATES = [
  mask_brow,
  mask_crest,
  mask_crest_r,
  mask_bridge,
  mask_cheek,
  mask_cheek_r,
  mask_chin,
  mask_side,
  mask_side_r,
  helmet_eyes,
  helmet_eyes_r,
  helmet_ear,
  helmet_ear_r,
];

/** The trooper's upper body as a stack (over the under-suit). */
export const TROOPER: StackEntry[] = [
  { spec: cuirass },
  ...[chest_plates, ab_plates, side_plates, side_plates_r].map((spec) => ({
    spec,
    over: ["cuirass"],
  })),
  { spec: cuirass_back },
  { spec: yoke },
  { spec: yoke_r },
  { spec: yoke_plates, over: ["yoke"] },
  { spec: yoke_plates_r, over: ["yoke_r"] },
  ...[
    back_low,
    back_low_r,
    back_blade,
    back_blade_r,
    back_yoke,
    back_spine,
  ].map((spec) => ({
    spec,
    over: ["cuirass_back"],
  })),
  { spec: helmet_trooper },
  ...HELMET_PLATES.map((spec) => ({ spec, over: ["helmet_trooper"] })),
];
