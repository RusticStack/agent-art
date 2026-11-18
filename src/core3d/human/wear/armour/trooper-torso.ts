// The trooper's torso as stated models (our own design). Silhouettes traced from the target
// pictures (front width from a back view; the chest's curve, the back and the shoulder mantle
// from a side view), simplified: one curved breast plate with sculpted pectoral planes over a
// stepped abdomen, a back shell with shaped plates stacked on it (shoulder blades, lower back, a
// segmented spine standing highest), and a mantle over each shoulder jutting out over the deltoid.
// Corners in millimetres in the trunk frame: origin between the shoulder landmarks, x to the
// left, y up, z forward, scaled by shoulder width and by neck to navel. Plates are rays onto the
// body (or the shell under them) with a standoff; the mantles are stated in the frame.
import type { StatedSpec } from "./stated.ts";

const TRUNK_FRAME: StatedSpec["stated"]["frame"] = {
  origin: [{ landmark: "left_shoulder" }, { landmark: "right_shoulder" }],
  size: {
    x: ["left_shoulder", "right_shoulder", 316],
    y: ["neck_front", "navel", 440],
  },
};
const TRUNK = [
  "neck",
  "chest",
  "belly",
  "upper_back",
  "lower_back",
  "left_breast",
  "right_breast",
  "left_shoulder",
  "right_shoulder",
];

/**
 * Breast plate: collar, pectoral planes rising to a sternum ridge, the pectorals' lower edge
 * standing out over a stepped-in abdomen, the waist. Rows: collar (0-2), upper chest (3-5),
 * pectoral edge (6-8), under the pectorals (9-11), waist (12-14).
 */
export const breast_plate: StatedSpec = {
  name: "breast_plate",
  kind: "armour",
  bone: "chest",
  stated: {
    frame: TRUNK_FRAME,
    points: {
      m_p0: { front: [0, 15], off: 24 },
      p1: { front: [52, 18], off: 22 },
      p2: { front: [104, -8], off: 18 },
      m_p3: { front: [0, -40], off: 26 },
      p4: { front: [62, -30], off: 32 },
      p5: { front: [84, -52], off: 24 },
      m_p6: { front: [0, -150], off: 30 },
      p7: { front: [72, -155], off: 36 },
      p8: { front: [118, -150], off: 22 },
      m_p9: { front: [0, -195], off: 20 },
      p10: { front: [84, -205], off: 22 },
      p11: { front: [128, -220], off: 18 },
      m_p12: { front: [0, -305], off: 24 },
      p13: { front: [82, -305], off: 24 },
      p14: { front: [122, -292], off: 22 },
      // the flank, wrapping round the ribs (rays from the side: [z, y])
      p8s: { side: [40, -215], off: 18 },
      p11s: { side: [38, -250], off: 16 },
      p14s: { side: [30, -292], off: 20 },
    },
    faces: [
      { v: ["m_p0", "p1", "p4", "m_p3"], zone: "pec" },
      { v: ["p1", "p2", "p5", "p4"], zone: "pec" },
      { v: ["m_p3", "p4", "p7", "m_p6"], zone: "pec" },
      { v: ["p4", "p5", "p8", "p7"], zone: "pec" },
      { v: ["m_p6", "p7", "p10", "m_p9"], zone: "step" },
      { v: ["p7", "p8", "p11", "p10"], zone: "step" },
      { v: ["m_p9", "p10", "p13", "m_p12"], zone: "abdomen" },
      { v: ["p10", "p11", "p14", "p13"], zone: "abdomen" },
      { v: ["p8", "p8s", "p11s", "p11"], zone: "flank" },
      { v: ["p11", "p11s", "p14s", "p14"], zone: "flank" },
    ],
    rim: 6,
    grooves: { width: 4, depth: 2.5 },
    inside: [0, -150, -60],
  },
  regions: TRUNK,
  clear: { mm: 11, by: "push", regions: TRUNK.slice(1) },
  family: "plate",
  folds: [
    {
      zones: ["pec"],
      max: 30,
      why: "the pectoral planes turn from the sternum ridge round to the armpit",
    },
    {
      zones: ["step"],
      max: 28,
      why: "under the pectorals the plate steps in and turns round the ribs",
    },
    {
      zones: ["abdomen"],
      max: 32,
      why: "the abdomen plates wrap the belly toward the flank",
    },
    {
      zones: ["flank"],
      max: 30,
      why: "the flank turns from the front to the side of the ribs",
    },
  ],
};

/** Back shell: from the base of the neck to the waist, under the stacked plates. */
export const back_shell: StatedSpec = {
  name: "back_shell",
  kind: "armour",
  bone: "chest",
  stated: {
    frame: TRUNK_FRAME,
    points: {
      m_q0: { back: [0, 45], off: 22 },
      q1: { back: [58, 36], off: 22 },
      q2: { back: [104, -12], off: 18 },
      m_q3: { back: [0, -60], off: 22 },
      q4: { back: [72, -60], off: 30 },
      q5: { back: [110, -80], off: 22 },
      m_q6: { back: [0, -200], off: 22 },
      q7: { back: [80, -195], off: 26 },
      q8: { back: [122, -205], off: 18 },
      m_qw: { back: [0, -258], off: 24 },
      qw1: { back: [80, -258], off: 24 },
      qw2: { back: [118, -255], off: 19 },
      m_q9: { back: [0, -305], off: 24 },
      q10: { back: [80, -305], off: 24 },
      q11: { back: [115, -292], off: 22 },
      q5s: { side: [-40, -150], off: 18 },
      q8s: { side: [-40, -205], off: 16 },
      q11s: { side: [-35, -292], off: 20 },
    },
    faces: [
      { v: ["m_q0", "q1", "q4", "m_q3"], zone: "yoke" },
      { v: ["q1", "q2", "q5", "q4"], zone: "yoke" },
      { v: ["m_q3", "q4", "q7", "m_q6"], zone: "blade" },
      { v: ["q4", "q5", "q8", "q7"], zone: "blade" },
      { v: ["m_q6", "q7", "qw1", "m_qw"], zone: "low" },
      { v: ["q7", "q8", "qw2", "qw1"], zone: "low" },
      { v: ["m_qw", "qw1", "q10", "m_q9"], zone: "waist" },
      { v: ["qw1", "qw2", "q11", "q10"], zone: "waist" },
      { v: ["q5", "q8", "q8s", "q5s"], zone: "flank" },
      { v: ["q8", "qw2", "q11s", "q8s"], zone: "flank" },
      { v: ["qw2", "q11", "q11s"], zone: "flank" },
    ],
    rim: 6,
    inside: [0, -150, 60],
  },
  regions: TRUNK,
  clear: { mm: 11, by: "push", regions: TRUNK.slice(1) },
  family: "form",
  folds: [
    {
      zones: ["yoke"],
      max: 29,
      why: "the yoke turns from the base of the neck over the top of the shoulder blades",
    },
    {
      zones: ["blade"],
      max: 42,
      why: "the shell wraps round the shoulder blades to the sides (more on the female back)",
    },
    {
      zones: ["low"],
      max: 36,
      why: "the low back hollows in toward the waist",
    },
    {
      zones: ["waist"],
      max: 30,
      why: "the waist row follows the hollow of the back",
    },
    {
      zones: ["flank"],
      max: 31,
      why: "the flank turns from the back to the side of the ribs",
    },
  ],
};

/** Shoulder-blade plates stacked on the back shell, folding over its crease. */
export const back_blades: StatedSpec = {
  name: "back_blades",
  kind: "armour",
  bone: "chest",
  stated: {
    frame: TRUNK_FRAME,
    host: "back_shell",
    chamfer: 2,
    points: {
      u0: { back: [24, -20], off: 7 },
      u1: { back: [92, -34], off: 7 },
      u2: { back: [100, -66], off: 7 },
      u3: { back: [104, -150], off: 7 },
      u4: { back: [32, -165], off: 7 },
      u5: { back: [26, -62], off: 7 },
    },
    faces: [{ v: ["u0", "u1", "u2", "u5"] }, { v: ["u5", "u2", "u3", "u4"] }],
  },
  family: "plate",
  folds: [
    {
      zones: ["main"],
      max: 27,
      why: "each blade plate folds over the shell's crease between yoke and blade",
    },
  ],
};

/** Lower-back plates stacked on the back shell. */
export const back_low: StatedSpec = {
  name: "back_low",
  kind: "armour",
  bone: "chest",
  stated: {
    frame: TRUNK_FRAME,
    host: "back_shell",
    chamfer: 2,
    points: {
      l0: { back: [30, -212], off: 7 },
      l1: { back: [104, -214], off: 7 },
      l2: { back: [96, -234], off: 7 },
      l3: { back: [30, -238], off: 7 },
    },
    faces: [{ v: ["l0", "l1", "l2", "l3"] }],
  },
  family: "plate",
  folds: [],
};

/** The spine: three segments standing highest down the middle of the back. */
export const back_spine: StatedSpec = {
  name: "back_spine",
  kind: "armour",
  bone: "chest",
  stated: {
    frame: TRUNK_FRAME,
    host: "back_shell",
    chamfer: 3,
    points: {
      m_a0: { back: [0, 30], off: 12 },
      a0: { back: [16, 30], off: 12 },
      m_a1: { back: [0, -60], off: 12 },
      a1: { back: [16, -60], off: 12 },
      m_a2: { back: [0, -72], off: 12 },
      a2: { back: [16, -72], off: 12 },
      m_b0: { back: [0, -84], off: 12 },
      b0: { back: [16, -84], off: 12 },
      m_b1: { back: [0, -188], off: 12 },
      b1: { back: [16, -188], off: 12 },
      m_c0: { back: [0, -212], off: 12 },
      c0: { back: [15, -212], off: 12 },
      m_c1: { back: [0, -300], off: 12 },
      c1: { back: [13, -300], off: 12 },
    },
    faces: [
      { v: ["m_a0", "a0", "a1", "m_a1"] },
      { v: ["m_a1", "a1", "a2", "m_a2"] },
      { v: ["m_b0", "b0", "b1", "m_b1"] },
      { v: ["m_c0", "c0", "c1", "m_c1"] },
    ],
  },
  family: "plate",
  folds: [
    {
      zones: ["main"],
      max: 32,
      why: "the spine segments follow the curve of the back",
    },
  ],
};

/**
 * Shoulder mantle: a faceted cap over the shoulder, four arches across the shoulder's outward
 * line (beside the neck, over the shoulder, over the deltoid, the jutting outer end). Each arch
 * is rays onto the shoulder from above (back, top, front of it) and from behind and before for
 * the skirts, standing out more toward the outer end; a groove where the outer part steps from
 * the inner.
 */
export const mantle: StatedSpec = {
  name: "mantle",
  kind: "armour",
  bone: "shoulder.L",
  stated: {
    frame: TRUNK_FRAME,
    side: "left",
    points: {
      a0p: { top: [100, -50], off: 22 },
      a0m: { top: [100, 0], off: 22 },
      a0q: { top: [100, 50], off: 22 },
      a1b: { back: [150, -45], off: 30 },
      a1p: { top: [150, -50], off: 36 },
      a1m: { top: [150, 0], off: 36 },
      a1q: { top: [150, 50], off: 36 },
      a1f: { front: [150, -45], off: 30 },
      a2b: { back: [200, -100], off: 42 },
      a2p: { top: [200, -50], off: 48 },
      a2m: { top: [200, 0], off: 48 },
      a2q: { top: [200, 50], off: 48 },
      a2f: { front: [200, -100], off: 42 },
      a3b: { back: [246, -118], off: 42 },
      a3p: { top: [246, -36], off: 44 },
      a3m: { top: [246, 0], off: 44 },
      a3q: { top: [246, 36], off: 44 },
      a3f: { front: [246, -118], off: 46 },
    },
    faces: [
      { v: ["a1b", "a1p", "a0p"], zone: "inner" },
      { v: ["a0p", "a1p", "a1m", "a0m"], zone: "inner" },
      { v: ["a0m", "a1m", "a1q", "a0q"], zone: "inner" },
      { v: ["a0q", "a1q", "a1f"], zone: "inner" },
      { v: ["a1b", "a1p", "a2p", "a2b"], zone: "outer" },
      { v: ["a1p", "a1m", "a2m", "a2p"], zone: "outer" },
      { v: ["a1m", "a1q", "a2q", "a2m"], zone: "outer" },
      { v: ["a1q", "a1f", "a2f", "a2q"], zone: "outer" },
      { v: ["a2b", "a2p", "a3p", "a3b"], zone: "outer" },
      { v: ["a2p", "a2m", "a3m", "a3p"], zone: "outer" },
      { v: ["a2m", "a2q", "a3q", "a3m"], zone: "outer" },
      { v: ["a2q", "a2f", "a3f", "a3q"], zone: "outer" },
    ],
    rim: 6,
    grooves: { width: 4, depth: 2.5 },
    inside: [180, -60, 0],
  },
  regions: ["left_shoulder", "left_upper_arm", "upper_back", "chest", "neck"],
  clear: {
    mm: 15,
    by: "push",
    of: ["breast_plate", "back_shell", "back_blades", "back_spine"],
    most: 40,
  },
  family: "plate",
  folds: [
    {
      zones: ["inner"],
      max: 68,
      why: "the cap turns from the top of the shoulder down to its front and back skirts",
    },
    {
      zones: ["outer"],
      max: 75,
      why: "over the deltoid the cap arches round the arm from back skirt to front skirt",
    },
  ],
};
export const mantle_r: StatedSpec = {
  ...mantle,
  name: "mantle_r",
  bone: "shoulder.R",
  stated: { ...mantle.stated, side: "right" },
  regions: ["right_shoulder", "right_upper_arm", "upper_back", "chest", "neck"],
};
