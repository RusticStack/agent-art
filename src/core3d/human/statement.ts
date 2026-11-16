// The facet statement of the base bodies: what the one shared faceted topology is made from.
// It is data, read once by the base build (handover P7.1) and kept here so the topology can be
// remade and argued: facet sizes by region, the face's crease lines and stated feature planes,
// and the section rings (loops at the joints, rings on every finger segment).
//
// Frame: points are in metres in the statement frame, the source's default adult female
// (age 25, average build, average height 1.59 m) standing on y = 0, facing +Z, left at +X.
// `front(x, y)` is the surface point seen at x, y from the front (largest z), `side(y, z)` the
// one seen from the left (largest x). Lines and facets on the left are mirrored to the right.

export type Pt = { front: [number, number] } | { side: [number, number] };

export const HEIGHTS = { female: 1.66, male: 1.78 } as const;

/** Facet size (seed spacing) per leaf region in metres; left and right share the value. */
export const SIZES: Record<string, number> = {
  scalp: 0.032,
  forehead: 0.024,
  brow: 0.016,
  eye: 0.01,
  nose: 0.01,
  lips: 0.009,
  chin: 0.016,
  cheek: 0.018,
  jaw: 0.022,
  ear: 0.016,
  neck: 0.03,
  chest: 0.05,
  upper_back: 0.06,
  belly: 0.05,
  lower_back: 0.06,
  pelvis: 0.045,
  breast: 0.035,
  shoulder: 0.04,
  upper_arm: 0.045,
  forearm: 0.04,
  palm: 0.018,
  hand_back: 0.02,
  hip: 0.05,
  buttock: 0.05,
  thigh: 0.055,
  shin: 0.045,
  foot: 0.025,
  toe: 0.01,
  finger: 0.012,
};

/** Size for a leaf name (side and segment numbers stripped). */
export function sizeOf(leaf: string): number {
  const b = leaf.replace(/^(left|right)_/, "");
  if (/^toe_\d$/.test(b)) return SIZES.toe;
  if (/^(thumb|index|middle|ring|little)_\d$/.test(b)) return SIZES.finger;
  const s = SIZES[b];
  if (s === undefined) throw new Error(`no facet size for region ${leaf}`);
  return s;
}

/** Face boxes (statement frame), first match wins; `side` boxes are given for the left (+X). */
export const FACE_BOXES: {
  leaf: string;
  side: boolean;
  min: [number, number, number];
  max: [number, number, number];
}[] = [
  {
    leaf: "ear",
    side: true,
    min: [0.062, 1.425, -0.012],
    max: [0.095, 1.515, 0.075],
  },
  {
    leaf: "nose",
    side: false,
    min: [-0.02, 1.437, 0.115],
    max: [0.02, 1.49, 0.2],
  },
  {
    leaf: "lips",
    side: false,
    min: [-0.03, 1.405, 0.11],
    max: [0.03, 1.437, 0.2],
  },
  {
    leaf: "eye",
    side: true,
    min: [0.012, 1.47, 0.085],
    max: [0.058, 1.5, 0.2],
  },
  {
    leaf: "brow",
    side: true,
    min: [0.006, 1.5, 0.07],
    max: [0.065, 1.515, 0.2],
  },
  {
    leaf: "forehead",
    side: false,
    min: [-0.09, 1.515, 0.06],
    max: [0.09, 1.6, 0.2],
  },
  {
    leaf: "chin",
    side: false,
    min: [-0.03, 1.37, 0.09],
    max: [0.03, 1.405, 0.2],
  },
  {
    leaf: "cheek",
    side: true,
    min: [0.0, 1.37, 0.07],
    max: [0.095, 1.515, 0.2],
  },
];

/**
 * The closed eye (left side, mirrored): the socket inside an ellipse round `centre` (front view, metres)
 * becomes one stated patch with `corners` outline points, an upper lid plane, a lid line and a lower
 * lid plane; no seeds inside.
 */
export const EYE = {
  centre: [0.033, 1.485] as [number, number],
  rx: 0.022,
  up: 0.013,
  down: 0.014,
  corners: 8,
};

/**
 * Torso planes (left side, mirrored; x = 0 is on the midline): the only corners of the torso
 * leaves besides the rings. Front points sit on the front surface, back points on the back, both
 * by their (x, y) in the statement frame. Their size follows the target pictures: chest plates either
 * side of the sternum, rib-cage sides, an abdomen block, shoulder blades, a spine groove, buttocks.
 */
export const TORSO: (
  { front: [number, number] } | { back: [number, number] }
)[] = [
  // sternum and clavicle line
  { front: [0, 1.335] },
  { front: [0, 1.2] },
  { front: [0, 1.1] },
  { front: [0.05, 1.33] },
  { front: [0.11, 1.32] },
  // pectoral or breast: top, outer, apex, under-fold, inner
  { front: [0.07, 1.26] },
  { front: [0.135, 1.21] },
  { front: [0.098, 1.167] },
  { front: [0.08, 1.1] },
  { front: [0.025, 1.165] },
  // rib-cage side, waist and flank
  { front: [0.125, 1.08] },
  { front: [0.1, 0.99] },
  { front: [0.125, 0.94] },
  // abdomen block and navel
  { front: [0.045, 1.05] },
  { front: [0, 0.986] },
  { front: [0.05, 0.96] },
  { front: [0.045, 0.885] },
  { front: [0, 0.88] },
  // iliac crest, groin, pubis
  { front: [0.115, 0.89] },
  { front: [0.075, 0.81] },
  { front: [0, 0.8] },
  // spine groove
  { back: [0, 1.34] },
  { back: [0, 1.24] },
  { back: [0, 1.12] },
  { back: [0, 1.0] },
  { back: [0, 0.9] },
  // shoulder blade: top inner, top outer, outer, lower tip, inner
  { back: [0.05, 1.3] },
  { back: [0.12, 1.29] },
  { back: [0.14, 1.2] },
  { back: [0.085, 1.1] },
  { back: [0.045, 1.18] },
  // back side and lower back
  { back: [0.125, 1.04] },
  { back: [0.055, 1.02] },
  { back: [0.105, 0.95] },
  { back: [0.135, 0.93] },
  // buttock: top, outer, centre, cleft top
  { back: [0.07, 0.885] },
  { back: [0.15, 0.83] },
  { back: [0.085, 0.8] },
  { back: [0.02, 0.84] },
];

/** Torso leaves that get no seeds (their corners are the TORSO points and the rings). */
export const TORSO_LEAVES =
  /^(chest|upper_back|belly|lower_back|pelvis|(left|right)_(breast|buttock))$/;

/** Crease lines of the face (left side; mirrored). */
export const FACE_LINES: Pt[][] = [
  // jaw line from the chin to under the ear
  [
    { front: [0, 1.384] },
    { front: [0.03, 1.392] },
    { front: [0.055, 1.408] },
    { side: [1.422, 0.075] },
    { side: [1.44, 0.05] },
  ],
  // brow ridge
  [
    { front: [0, 1.5] },
    { front: [0.02, 1.502] },
    { front: [0.04, 1.502] },
    { front: [0.056, 1.494] },
  ],
  // side of the nose bridge to the wing
  [
    { front: [0.006, 1.483] },
    { front: [0.013, 1.456] },
    { front: [0.018, 1.447] },
  ],
  // cheekbone
  [
    { front: [0.03, 1.465] },
    { front: [0.05, 1.468] },
    { front: [0.064, 1.476] },
  ],
  // nasolabial fold
  [{ front: [0.018, 1.446] }, { front: [0.027, 1.428] }],
  // chin front
  [{ front: [0.012, 1.4] }, { front: [0.024, 1.414] }],
];

/** Stated feature planes (three corners each; left side, mirrored). */
export const FACE_FACETS: Pt[][] = [
  // nose: side plane and wing
  [
    { front: [0.005, 1.482] },
    { front: [0.011, 1.456] },
    { front: [0.017, 1.464] },
  ],
  [
    { front: [0.011, 1.456] },
    { front: [0.019, 1.446] },
    { front: [0.012, 1.444] },
  ],
  // lips: upper lip plane, lower lip plane
  [
    { front: [0.002, 1.432] },
    { front: [0.021, 1.427] },
    { front: [0.004, 1.428] },
  ],
  [
    { front: [0.002, 1.416] },
    { front: [0.004, 1.423] },
    { front: [0.02, 1.423] },
  ],
];

/**
 * Section rings, left side (mirrored). Each is a plane square to the bone at share `t` from its
 * head joint to its tail joint, with `n` corners spaced evenly round the bone from `offset`
 * degrees past the reference direction (front for limbs, the back of the hand for fingers).
 * `within` names the leaves the loop may cross.
 */
export interface RingSpec {
  name: string;
  bone: string;
  t: number;
  n: number;
  offset: number;
  ref: "front" | "hand_back" | "up";
  within: string[];
  radius: number;
}

const F = ["thumb", "index", "middle", "ring", "little"];
const HAND = [
  "left_palm",
  "left_hand_back",
  ...F.flatMap((f) => [1, 2, 3].map((k) => `left_${f}_${k}`)),
];
const ring = (
  name: string,
  bone: string,
  t: number,
  n: number,
  offset: number,
  ref: RingSpec["ref"],
  within: string[],
  radius: number,
): RingSpec => ({ name, bone, t, n, offset, ref, within, radius });
const fingerRings: RingSpec[] = F.flatMap((f, i) => {
  const b = (k: number) => `finger${i + 1}-${k}.L`;
  const w = [1, 2, 3].map((k) => `left_${f}_${k}`);
  const at = (name: string, bone: string, t: number, within = w) =>
    ring(`left_${f}_${name}`, bone, t, 6, 30, "hand_back", within, 0.03);
  return i === 0
    ? [
        at("base", b(2), 0.5, [...w, "left_palm", "left_hand_back"]),
        at("knuckle_2", b(3), 0),
        at("nail", b(3), 0.5),
        at("end", b(3), 0.85),
      ]
    : [
        at("base", b(1), 0.5, [...w, "left_palm", "left_hand_back"]),
        at("knuckle_2", b(2), 0),
        at("knuckle_3", b(3), 0),
        at("nail", b(3), 0.5),
        at("end", b(3), 0.85),
      ];
});
const ARM = ["left_shoulder", "left_upper_arm", "left_forearm"];
const LEG = ["left_thigh", "left_shin"];

export const RINGS: RingSpec[] = [
  ring(
    "neck",
    "neck01",
    0.5,
    10,
    0,
    "front",
    ["neck", "jaw", "scalp", "chest", "upper_back"],
    0.12,
  ),
  ring("left_shoulder", "upperarm01.L", 0.35, 6, 30, "hand_back", ARM, 0.12),
  ring("left_upper_arm_1", "upperarm02.L", 0.25, 6, 30, "hand_back", ARM, 0.1),
  ring("left_upper_arm_2", "upperarm02.L", 0.65, 6, 30, "hand_back", ARM, 0.1),
  ring("left_elbow", "lowerarm01.L", 0, 6, 30, "hand_back", ARM, 0.1),
  ring("left_forearm_1", "lowerarm01.L", 0.5, 6, 30, "hand_back", ARM, 0.09),
  ring("left_forearm_2", "lowerarm02.L", 0, 6, 30, "hand_back", ARM, 0.09),
  ring("left_forearm_3", "lowerarm02.L", 0.5, 6, 30, "hand_back", ARM, 0.09),
  ring(
    "left_wrist",
    "wrist.L",
    0,
    6,
    30,
    "hand_back",
    ["left_forearm", "left_palm", "left_hand_back"],
    0.08,
  ),
  ring("left_palm_mid", "metacarpal3.L", 0.4, 6, 30, "hand_back", HAND, 0.08),
  ring(
    "left_hip",
    "upperleg02.L",
    0.1,
    8,
    22.5,
    "front",
    ["left_thigh", "left_hip", "left_buttock", "pelvis"],
    0.15,
  ),
  ring("left_thigh_1", "upperleg02.L", 0.45, 8, 22.5, "front", LEG, 0.13),
  ring("left_thigh_2", "upperleg02.L", 0.8, 8, 22.5, "front", LEG, 0.12),
  ring("left_knee", "lowerleg01.L", 0, 8, 22.5, "front", LEG, 0.12),
  ring("left_shin_1", "lowerleg01.L", 0.5, 8, 22.5, "front", LEG, 0.1),
  ring("left_shin_2", "lowerleg02.L", 0, 8, 22.5, "front", LEG, 0.1),
  ring("left_shin_3", "lowerleg02.L", 0.3, 8, 22.5, "front", LEG, 0.1),
  ring("left_shin_4", "lowerleg02.L", 0.6, 8, 22.5, "front", LEG, 0.1),
  ring(
    "left_ankle",
    "lowerleg02.L",
    0.88,
    8,
    22.5,
    "front",
    ["left_shin", "left_foot"],
    0.1,
  ),
  ...fingerRings,
];

/** Rings joined by fixed strips (left names; right mirrored). A finger chain ends in a tip fan. */
export const RING_CHAINS: { rings: string[]; tip?: number }[] = [
  {
    rings: [
      "left_shoulder",
      "left_upper_arm_1",
      "left_upper_arm_2",
      "left_elbow",
      "left_forearm_1",
      "left_forearm_2",
      "left_forearm_3",
      "left_wrist",
      "left_palm_mid",
    ],
  },
  {
    rings: [
      "left_hip",
      "left_thigh_1",
      "left_thigh_2",
      "left_knee",
      "left_shin_1",
      "left_shin_2",
      "left_shin_3",
      "left_shin_4",
      "left_ankle",
    ],
  },
  {
    rings: [
      "left_thumb_base",
      "left_thumb_knuckle_2",
      "left_thumb_nail",
      "left_thumb_end",
    ],
    tip: 1,
  },
  ...F.slice(1).map((f, i) => ({
    rings: ["base", "knuckle_2", "knuckle_3", "nail", "end"].map(
      (r) => `left_${f}_${r}`,
    ),
    tip: i + 2,
  })),
];

/** Leaves that get no seeds: their corners come from the rings and the stated hand points only. */
export const RING_ONLY = /_(palm|hand_back)$/;
/** Seeding and faceting settings. */
export const FACETING = {
  /** Largest gap (metres) between a flipped midline edge and the old one (see the build note). */
  midlineFlat: 0.0015,
  /** Thin faces: an edge is flipped only between faces meeting at under this many degrees. */
  flipDegrees: 20,
  uneven: 0.6,
  seed: 11,
  creaseDegrees: 0,
  minAngle: 15,
} as const;
