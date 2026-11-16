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
 * A point of a stated patch, on the left (x >= 0; mirrored to the right, x = 0 is on the midline):
 * `front` the surface seen at (x, y) from the front, `near` the surface point closest to (x, y, z),
 * `between` the point at share t from one named point to another (both on the same side). A
 * `between` point is not on the dense surface: the lid line is the chord between the lids, so it
 * does not sink into the closed lid seam.
 */
export type PatchPt =
  | { front: [number, number] }
  | { near: [number, number, number] }
  | { between: [string | PatchPt, string | PatchPt, number] };

/**
 * A stated patch: the dense surface inside `outline` is replaced by planes between named points.
 * `outline` runs on the left from the top midline point to the bottom one (both ends on x = 0);
 * `midline` lists the inner midline points from top to bottom. The triangles are the constrained
 * Delaunay triangulation of the left half, seen from `centre` (azimuth and elevation, so the
 * nose's underside and the lid planes open up), with `edges` kept as stated edges; the right half
 * is the mirror. Every patch corner is kept and every patch edge is a crease through faceting.
 */
export interface Patch {
  centre: [number, number, number];
  points: Record<string, PatchPt>;
  outline: string[];
  midline: string[];
  edges: [string, string][];
}

/**
 * The face from the brow to the chin and between the cheeks (statement frame, metres): brow
 * ridge, socket, upper lid, lid line, lower lid and under-eye rows round each eye; nose bridge,
 * two side planes, tip, wings and the underside with the nostrils; upper lip two planes a side
 * with the centre notch, the mouth line, the lower lip, the fold under it and the chin.
 */
export const FACE: Patch = {
  centre: [0, 1.46, 0.03],
  points: {
    // midline, top to bottom
    fore_m: { front: [0, 1.515] },
    glab_m: { front: [0, 1.5005] },
    root_m: { front: [0, 1.4855] },
    dors_m: { front: [0, 1.469] },
    tip_m: { front: [0, 1.4525] },
    colu_m: { near: [0, 1.4465, 0.147] },
    sub_m: { front: [0, 1.4405] },
    bow_m: { front: [0, 1.4325] },
    mouth_m: {
      between: [{ front: [0, 1.4285] }, { front: [0, 1.4225] }, 0.5],
    },
    lob_m: { front: [0, 1.4145] },
    fold_m: { front: [0, 1.4105] },
    chin_m: { front: [0, 1.4] },
    chinlow_m: { front: [0, 1.389] },
    // outline, top to bottom
    fore1: { front: [0.022, 1.515] },
    fore2: { front: [0.044, 1.5105] },
    temple: { front: [0.057, 1.4955] },
    ck_out: { front: [0.058, 1.476] },
    ck_low: { front: [0.055, 1.452] },
    jaw_hi: { front: [0.051, 1.43] },
    jaw1: { front: [0.046, 1.41] },
    chin_s: { front: [0.024, 1.394] },
    // under the jaw and the chin, to where the neck begins
    uj: { near: [0.045, 1.398, 0.075] },
    uc_s: { near: [0.024, 1.386, 0.092] },
    uc_m: { near: [0, 1.385, 0.095] },
    // brow ridge and the socket's top
    br_in: { front: [0.012, 1.501] },
    br_mid: { front: [0.03, 1.5045] },
    br_out: { front: [0.047, 1.4995] },
    // socket: chords from the lids to the brow, so the socket is a shallow plane, not the fold
    cr_in: { between: ["e_in", "br_in", 0.5] },
    cr_mid: { between: ["ul", "br_mid", 0.45] },
    cr_out: { between: ["e_out", "br_out", 0.5] },
    // lids: corners, the upper lid's apex, the lid line (chords across the closed lids), the
    // lower lid's edge under the eye
    e_in: { front: [0.0135, 1.4855] },
    e_out: { front: [0.0495, 1.4885] },
    ul: { front: [0.0305, 1.4915] },
    ld1: {
      between: [{ front: [0.024, 1.4905] }, { front: [0.024, 1.481] }, 0.5],
    },
    ld2: {
      between: [{ front: [0.04, 1.4905] }, { front: [0.04, 1.4825] }, 0.5],
    },
    ue1: { front: [0.024, 1.4765] },
    ue2: { front: [0.041, 1.478] },
    // where the nose's side plane meets the cheek
    nj: { front: [0.0145, 1.4715] },
    // nose: side of the bridge, side plane, tip side, wing, underside
    ns_top: { front: [0.007, 1.481] },
    ns_mid: { front: [0.0095, 1.466] },
    tip_s: { front: [0.0065, 1.4515] },
    wing_t: { front: [0.0125, 1.4545] },
    ac: { front: [0.0185, 1.4555] },
    wing_o: { front: [0.0178, 1.4475] },
    wing_b: { near: [0.0125, 1.4435, 0.133] },
    nostril: { near: [0.006, 1.4455, 0.14] },
    // cheek: cheekbone, nasolabial fold, beside the mouth and the chin
    cb1: { front: [0.03, 1.462] },
    cb2: { front: [0.046, 1.463] },
    nl1: { front: [0.0205, 1.441] },
    nl2: { front: [0.027, 1.4285] },
    ck_m: { front: [0.037, 1.418] },
    // lips
    pk: { front: [0.0055, 1.4335] },
    ub: { front: [0.0135, 1.431] },
    corner: { front: [0.0225, 1.427] },
    ml: {
      between: [{ front: [0.011, 1.4285] }, { front: [0.011, 1.4235] }, 0.5],
    },
    lb: { front: [0.012, 1.4145] },
    fold_s: { front: [0.014, 1.4095] },
    chin_s2: { front: [0.013, 1.399] },
    jaw_m: { front: [0.033, 1.404] },
  },
  outline: [
    "fore_m",
    "fore1",
    "fore2",
    "temple",
    "ck_out",
    "ck_low",
    "jaw_hi",
    "jaw1",
    "uj",
    "uc_s",
    "uc_m",
  ],
  midline: [
    "glab_m",
    "root_m",
    "dors_m",
    "tip_m",
    "colu_m",
    "sub_m",
    "bow_m",
    "mouth_m",
    "lob_m",
    "fold_m",
    "chin_m",
    "chinlow_m",
  ],
  edges: [
    ["br_in", "br_mid"],
    ["br_mid", "br_out"],
    ["cr_in", "cr_mid"],
    ["cr_mid", "cr_out"],
    ["e_in", "ld1"],
    ["ld1", "ld2"],
    ["ld2", "e_out"],
    ["e_in", "ue1"],
    ["ue1", "ue2"],
    ["ue2", "e_out"],
    ["e_in", "nj"],
    ["ns_top", "ns_mid"],
    ["ns_mid", "wing_t"],
    ["wing_t", "ac"],
    ["ac", "wing_o"],
    ["wing_o", "wing_b"],
    ["tip_s", "wing_t"],
    ["nj", "ac"],
    ["wing_o", "nl1"],
    ["nl1", "nl2"],
    ["bow_m", "pk"],
    ["pk", "ub"],
    ["ub", "corner"],
    ["mouth_m", "ml"],
    ["ml", "corner"],
    ["lb", "corner"],
    ["lob_m", "lb"],
    ["cb1", "cb2"],
  ],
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

/**
 * Crease lines of the head outside the face patch (left side; mirrored). A `patch` point is the
 * named corner of the face patch.
 */
export const FACE_LINES: (Pt | { patch: string })[][] = [
  // jaw line from the face patch to under the ear
  [{ patch: "jaw1" }, { side: [1.422, 0.075] }, { side: [1.44, 0.05] }],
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
