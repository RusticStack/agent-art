// The stated planes of the head (P7.10): where an artist blocks in the head as flat planes
// (forehead, brow ridge, temple, socket, lids, nose bridge, sides, tip and wings, cheekbone,
// cheek hollow, the fold from nose to mouth, the lips, chin, jaw side and angle, under the jaw).
// They are not laid on the geometry (the head is a dense smooth remesh, P7.10); they stay as
// zones for paint (a soft occlusion field of at most 0.5), stated as data.
//
// Face frame of the statement: x = |x| / g, y = (y - eye line) / g, where g is the distance from
// the midline to the eye's centre (about 33 mm on the female base, 35 mm on the male).

type V3 = [number, number, number];

/** A stated plane on the head: a front point in the face frame and the way it faces (left side; mirrored). */
export interface HeadPlane {
  name: string;
  at: [number, number];
  facing: V3;
}

/** The head's planes (left side and midline; a plane with at[0] > 0 is mirrored to the right). */
export const HEAD_PLANES: HeadPlane[] = [
  // midline
  { name: "forehead_m", at: [0, 1.55], facing: [0, 0.25, 1] },
  { name: "glabella_m", at: [0, 0.4], facing: [0, 0, 1] },
  { name: "chin_m", at: [0, -2.45], facing: [0, -0.1, 1] },
  { name: "under_chin_m", at: [0, -2.85], facing: [0, -1, 0.35] },
  { name: "crown_m", at: [0, 3.25], facing: [0, 1, 0] },
  { name: "skull_back_m", at: [0, 1.6], facing: [0, 0.25, -1] },
  { name: "occiput_m", at: [0, 0.2], facing: [0, -0.25, -1] },
  // forehead, temple, skull
  { name: "forehead", at: [0.95, 1.45], facing: [0.3, 0.2, 1] },
  { name: "forehead_top", at: [0.7, 2.4], facing: [0.15, 0.7, 0.7] },
  { name: "temple", at: [1.85, 0.95], facing: [0.92, 0.05, 0.35] },
  { name: "skull_side", at: [1.8, 2.0], facing: [0.9, 0.35, 0] },
  { name: "skull_top", at: [1.0, 3.0], facing: [0.35, 0.9, 0] },
  { name: "skull_back", at: [1.0, 1.6], facing: [0.4, 0.2, -0.9] },
  { name: "occiput", at: [1.0, 0.1], facing: [0.4, -0.25, -0.9] },
  // brow ridge band and the socket
  { name: "brow_ridge", at: [0.65, 0.48], facing: [0.05, 0.25, 1] },
  { name: "brow_out", at: [1.45, 0.5], facing: [0.55, 0.2, 0.8] },
  { name: "socket_top", at: [0.75, 0.25], facing: [0.05, -0.45, 0.9] },
  { name: "socket_in", at: [0.42, 0.0], facing: [-0.55, 0.05, 0.8] },
  { name: "upper_lid", at: [1.0, 0.12], facing: [0.1, 0.3, 1] },
  { name: "lower_lid", at: [1.0, -0.17], facing: [0.1, 0.05, 1] },
  { name: "lid_out", at: [1.5, 0.0], facing: [0.6, 0, 0.8] },
  { name: "under_eye", at: [0.95, -0.42], facing: [0.1, 0.25, 1] },
  // nose
  { name: "nose_bridge", at: [0.12, -0.15], facing: [0.5, 0.15, 0.85] },
  { name: "nose_side", at: [0.3, -0.55], facing: [0.85, 0, 0.5] },
  { name: "nose_tip", at: [0.12, -0.98], facing: [0.3, 0, 1] },
  { name: "nose_wing", at: [0.45, -0.95], facing: [0.75, -0.1, 0.65] },
  { name: "nose_under", at: [0.18, -1.12], facing: [0.05, -1, 0.3] },
  // cheek
  { name: "cheekbone", at: [1.3, -0.45], facing: [0.4, 0.3, 0.85] },
  { name: "cheek_side", at: [1.9, -0.5], facing: [0.95, 0, 0.3] },
  { name: "cheek_hollow", at: [1.25, -1.2], facing: [0.5, -0.1, 0.85] },
  { name: "nasolabial", at: [0.62, -1.38], facing: [0.3, 0, 1] },
  // mouth
  { name: "upper_lip", at: [0.2, -1.62], facing: [0.05, -0.1, 1] },
  { name: "upper_lip_side", at: [0.48, -1.7], facing: [0.4, -0.25, 0.9] },
  { name: "lower_lip", at: [0.28, -1.98], facing: [0.05, 0.35, 1] },
  { name: "under_lip", at: [0.25, -2.2], facing: [0.05, -0.4, 1] },
  { name: "mouth_side", at: [0.95, -1.85], facing: [0.45, 0, 0.9] },
  // chin and jaw
  { name: "chin_side", at: [0.65, -2.45], facing: [0.4, -0.2, 0.9] },
  { name: "jaw_side", at: [1.7, -1.85], facing: [0.9, -0.1, 0.4] },
  { name: "jaw_angle", at: [1.95, -1.15], facing: [0.95, -0.15, -0.15] },
  { name: "under_jaw", at: [1.05, -2.6], facing: [0.2, -1, 0.15] },
  // ear
  { name: "ear_bowl", at: [2.2, 0.3], facing: [1, 0, 0.2] },
  { name: "ear_rim", at: [2.3, 0.85], facing: [0.7, 0.6, -0.1] },
  { name: "ear_back", at: [2.15, 0.35], facing: [0.3, 0, -1] },
];

/**
 * Plane size by zone (metres): where the form turns (lids, nose, lips, ear, fingers) planes are
 * small; where it is calm (forehead, cheek, skull, back, thigh) they are large. A face of a zone
 * farther than this from every stated plane of its kind starts a plane of its own.
 */
export const PLANE_SIZE: Record<string, number> = {
  eye: 0.009,
  nose: 0.01,
  lips: 0.01,
  ear: 0.014,
  brow: 0.02,
  chin: 0.02,
  cheek: 0.026,
  forehead: 0.035,
  jaw: 0.032,
  scalp: 0.055,
  neck: 0.045,
  chest: 0.075,
  upper_back: 0.085,
  belly: 0.07,
  lower_back: 0.085,
  pelvis: 0.07,
  breast: 0.05,
  shoulder: 0.06,
  upper_arm: 0.07,
  forearm: 0.06,
  palm: 0.022,
  hand_back: 0.026,
  hip: 0.08,
  buttock: 0.07,
  thigh: 0.085,
  shin: 0.065,
  foot: 0.045,
  toe: 0.012,
  finger: 0.012,
};

/** Plane size of a leaf region. */
export function planeSize(leaf: string): number {
  const b = leaf.replace(/^(left|right)_/, "");
  if (/^toe_\d$/.test(b)) return PLANE_SIZE.toe;
  if (/^(thumb|index|middle|ring|little)_\d$/.test(b)) return PLANE_SIZE.finger;
  return PLANE_SIZE[b] ?? 0.05;
}

/**
 * Stated plane borders on the head (face frame, left side): the edges between planes an artist
 * cuts first. The test checks that the grown planes put an edge along each.
 */
export const HEAD_BORDERS: { name: string; pts: [number, number][] }[] = [
  {
    name: "nasolabial fold",
    pts: [
      [0.55, -1.05],
      [0.68, -1.45],
      [0.78, -1.85],
    ],
  },
  {
    name: "mouth line",
    pts: [
      [0.05, -1.84],
      [0.4, -1.84],
      [0.62, -1.86],
    ],
  },
  {
    name: "brow ridge lower edge",
    pts: [
      [0.4, 0.3],
      [0.9, 0.34],
      [1.4, 0.3],
    ],
  },
  {
    name: "nose side",
    pts: [
      [0.22, -0.2],
      [0.3, -0.6],
      [0.38, -0.9],
    ],
  },
  {
    name: "jaw line",
    pts: [
      [1.8, -1.6],
      [1.4, -2.3],
      [0.7, -2.65],
    ],
  },
  {
    name: "cheekbone lower edge",
    pts: [
      [0.85, -0.75],
      [1.4, -0.85],
      [1.85, -0.8],
    ],
  },
];
