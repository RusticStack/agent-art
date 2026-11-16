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
  ear: 0.012,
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
  // eye: upper lid plane, under-eye plane (flat ground for the painted lids)
  [
    { front: [0.02, 1.494] },
    { front: [0.046, 1.495] },
    { front: [0.033, 1.49] },
  ],
  [
    { front: [0.022, 1.478] },
    { front: [0.034, 1.472] },
    { front: [0.046, 1.48] },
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
const fingerRings: RingSpec[] = F.flatMap((f, i) => {
  const b = (k: number) => `finger${i + 1}-${k}.L`;
  const w = [1, 2, 3].map((k) => `left_${f}_${k}`);
  const hand = [...w, "left_palm", "left_hand_back"];
  const R = 0.03;
  const at = (name: string, bone: string, t: number): RingSpec => ({
    name: `left_${f}_${name}`,
    bone,
    t,
    n: 6,
    offset: 30,
    ref: "hand_back",
    within: name === "base" ? hand : w,
    radius: R,
  });
  return i === 0
    ? [at("knuckle_2", b(3), 0), at("nail", b(3), 0.55)]
    : [
        at("base", b(1), 0.55),
        at("knuckle_2", b(2), 0),
        at("knuckle_3", b(3), 0),
        at("nail", b(3), 0.55),
      ];
});

export const RINGS: RingSpec[] = [
  {
    name: "neck",
    bone: "neck01",
    t: 0.5,
    n: 10,
    offset: 0,
    ref: "front",
    within: ["neck", "jaw", "scalp", "chest", "upper_back"],
    radius: 0.12,
  },
  {
    name: "left_shoulder",
    bone: "upperarm01.L",
    t: 0.35,
    n: 10,
    offset: 18,
    ref: "front",
    within: ["left_shoulder", "left_upper_arm"],
    radius: 0.12,
  },
  {
    name: "left_elbow",
    bone: "lowerarm01.L",
    t: 0,
    n: 8,
    offset: 22.5,
    ref: "front",
    within: ["left_upper_arm", "left_forearm"],
    radius: 0.1,
  },
  {
    name: "left_wrist",
    bone: "wrist.L",
    t: 0,
    n: 8,
    offset: 22.5,
    ref: "hand_back",
    within: ["left_forearm", "left_palm", "left_hand_back"],
    radius: 0.08,
  },
  {
    name: "left_hip",
    bone: "upperleg02.L",
    t: 0.1,
    n: 10,
    offset: 18,
    ref: "front",
    within: ["left_thigh", "left_hip", "left_buttock", "pelvis"],
    radius: 0.15,
  },
  {
    name: "left_knee",
    bone: "lowerleg01.L",
    t: 0,
    n: 10,
    offset: 18,
    ref: "front",
    within: ["left_thigh", "left_shin"],
    radius: 0.12,
  },
  {
    name: "left_ankle",
    bone: "lowerleg02.L",
    t: 0.88,
    n: 8,
    offset: 22.5,
    ref: "front",
    within: ["left_shin", "left_foot"],
    radius: 0.1,
  },
  ...fingerRings,
];

/** Seeding and faceting settings. */
export const FACETING = {
  uneven: 0.6,
  seed: 11,
  creaseDegrees: 0,
  minAngle: 12,
} as const;
