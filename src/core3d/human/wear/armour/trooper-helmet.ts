// The trooper's helmet as a stated model (our own design). Corners in millimetres in the head
// frame: origin between the ear tops, x to the left, y up, z forward, scaled by the head's width
// (ear top to ear top) and height (chin to crown) of the body it is built on. The side profile
// was traced from the target pictures and simplified: a long egg sloping forward, a brow ridge
// with a recess under it, the chin jutting forward to a point, the long back of the skull. The
// dark shell is cut into a network of panels by shallow grooves; the white face is one pointed
// panel standing raised on it, with two angular eye sockets and a mouth slot cut through it and a
// crest band sweeping from the brow back over the dome; a white plate on each side of the skull.
import type { StatedFace, StatedPoint, StatedSpec } from "./stated.ts";

const HEAD_FRAME: StatedSpec["stated"]["frame"] = {
  origin: [{ landmark: "left_ear_top" }, { landmark: "right_ear_top" }],
  size: {
    x: ["left_ear_top", "right_ear_top", 146],
    y: ["chin", "crown", 229],
  },
};

/**
 * Shell corners by rows (A the bottom rim, B the mouth, N the nose, C under the brow, D the brow,
 * E the forehead, F the upper dome, G the top ring) and columns (0 the front midline, 1 the face's
 * edge, 2 the cheek, 3 the side, 4 the back corner, Q the back of the skull, 5 the back midline).
 * The rows rise toward the back: the rim runs up to the nape.
 */
const SHELL_POINTS: Record<string, StatedPoint> = {
  m_A0: [0, -167, 123],
  A1: [38, -156, 112],
  A2: [74, -125, 70],
  A3: [89, -100, 15],
  A4: [79, -92, -52],
  AQ: [48, -91, -86],
  m_A5: [0, -90, -100],
  m_B0: [0, -112, 152],
  B1: [45, -110, 138],
  B2: [81, -98, 86],
  B3: [96, -72, 15],
  B4: [87, -68, -60],
  BQ: [55, -66, -100],
  m_B5: [0, -64, -114],
  m_N0: [0, -68, 160],
  N1: [48, -70, 140],
  N2: [96, -60, 88],
  N3: [108, -38, 15],
  N4: [101, -34, -64],
  NQ: [58, -32, -106],
  m_N5: [0, -30, -120],
  m_C0: [0, -40, 146],
  C1: [52, -42, 126],
  C2: [91, -28, 86],
  C3: [99, -8, 15],
  C4: [94, -4, -66],
  CQ: [59, -2, -108],
  m_C5: [0, 0, -121],
  m_D0: [0, -14, 155],
  D1: [55, -13, 138],
  D2: [91, 4, 84],
  D3: [97, 22, 14],
  D4: [90, 26, -64],
  DQ: [57, 28, -103],
  m_D5: [0, 30, -115],
  m_E0: [0, 28, 136],
  E1: [55, 30, 118],
  E2: [85, 44, 70],
  E3: [88, 54, 10],
  E4: [80, 57, -58],
  EQ: [50, 60, -88],
  m_E5: [0, 62, -98],
  m_F0: [0, 66, 106],
  F1: [47, 68, 90],
  F2: [68, 76, 50],
  F3: [70, 82, 4],
  F4: [62, 83, -46],
  FQ: [38, 86, -62],
  m_F5: [0, 87, -70],
  m_G0: [0, 92, 62],
  G1: [36, 95, 40],
  G2: [39, 99, 2],
  G3: [33, 97, -38],
  m_G5: [0, 95, -40],
  m_T: [0, 103, 8],
};

const ROWS = ["A", "B", "N", "C", "D", "E", "F"];
const COLS = ["0", "1", "2", "3", "4", "Q", "5"];
const col = (r: string, c: number) =>
  c === 0 || c === COLS.length - 1 ? `m_${r}${COLS[c]}` : `${r}${COLS[c]}`;
/** Zone of the band between row i and i + 1, columns c and c + 1: the panels the grooves cut. */
function zoneOf(i: number, c: number): string {
  if (c === 0) return i <= 4 ? "face" : "crown";
  if (c === 1) return i <= 1 ? "jaw" : i <= 3 ? "cheek" : "temple";
  if (c === 2) return i <= 1 ? "jaw" : i <= 3 ? "side" : "temple";
  if (c === 3) return i <= 2 ? "nape" : "rear";
  return i <= 2 ? "nape_back" : "back";
}
const SHELL_FACES: StatedFace[] = [];
for (let i = 0; i + 1 < ROWS.length; i++)
  for (let c = 0; c + 1 < COLS.length; c++)
    SHELL_FACES.push({
      v: [
        col(ROWS[i], c),
        col(ROWS[i], c + 1),
        col(ROWS[i + 1], c + 1),
        col(ROWS[i + 1], c),
      ],
      zone: zoneOf(i, c),
    });
SHELL_FACES.push(
  { v: ["m_F0", "F1", "G1", "m_G0"], zone: "crown" },
  { v: ["F1", "F2", "G2", "G1"], zone: "crown" },
  { v: ["F2", "F3", "G2"], zone: "crown" },
  { v: ["F3", "F4", "G3", "G2"], zone: "crown" },
  { v: ["F4", "FQ", "G3"], zone: "crown" },
  { v: ["FQ", "m_F5", "m_G5", "G3"], zone: "crown" },
  { v: ["m_G0", "G1", "m_T"], zone: "crown" },
  { v: ["G1", "G2", "m_T"], zone: "crown" },
  { v: ["G2", "G3", "m_T"], zone: "crown" },
  { v: ["G3", "m_G5", "m_T"], zone: "crown" },
);

/** The dark shell. */
export const helmet_trooper: StatedSpec = {
  name: "helmet_trooper",
  kind: "armour",
  bone: "head",
  stated: {
    frame: HEAD_FRAME,
    points: SHELL_POINTS,
    faces: SHELL_FACES,
    rim: 7,
    grooves: { width: 4, depth: 2.5 },
    inside: [0, -20, 10],
  },
  regions: ["head", "neck"],
  clear: { mm: 8, by: "scale" },
  facts: "helmet",
  family: "form",
  folds: [
    {
      zones: ["face"],
      max: 46,
      why: "the face turns from the brow down into the recess and out to the jutting chin",
    },
    {
      zones: ["jaw"],
      max: 36,
      why: "the jaw wraps from the chin round to the cheek",
    },
    {
      zones: ["cheek"],
      max: 24,
      why: "the cheek turns from the face to the side",
    },
    {
      zones: ["side"],
      max: 17,
      why: "the side of the shell rounds over the ear",
    },
    {
      zones: ["temple"],
      max: 31,
      why: "the temple turns from the brow round to the side",
    },
    {
      zones: ["nape"],
      max: 35,
      why: "the nape turns in under the back of the skull",
    },
    {
      zones: ["nape_back"],
      max: 39,
      why: "the low back of the shell turns in toward the neck",
    },
    {
      zones: ["rear"],
      max: 21,
      why: "the rear of the shell rounds from side to back",
    },
    {
      zones: ["back"],
      max: 39,
      why: "the back of the shell rounds over the skull",
    },
    {
      zones: ["crown"],
      max: 34,
      why: "the crown rounds over the top of the head",
    },
  ],
};

/**
 * The white face: one pointed panel, 5 mm proud of the shell, from the crest on the dome down
 * over the brow to the chin point, with an angular socket each side and a mouth slot through it.
 * Corners are rays from the front (`front: [x, y]`) or from above (`top: [x, z]`) onto the shell.
 */
const H = 5;
export const helmet_mask: StatedSpec = {
  name: "helmet_mask",
  kind: "armour",
  bone: "head",
  stated: {
    frame: HEAD_FRAME,
    host: "helmet_trooper",
    chamfer: 2,
    points: {
      // crest band over the dome, down the forehead
      m_k0: { top: [0, -62], off: H },
      k0: { top: [12, -60], off: H },
      m_k1: { top: [0, -10], off: H },
      k1: { top: [14, -10], off: H },
      m_k2: { top: [0, 40], off: H },
      k2: { top: [15, 40], off: H },
      m_k3: { front: [0, 62], off: H },
      k3: { front: [15, 62], off: H },
      m_k4: { front: [0, 29], off: H },
      k4: { front: [12, 29], off: H },
      // the crest splits into the brow bars (the forehead beside it stays dark)
      m_b0: { front: [0, 6], off: H },
      b1: { front: [24, 10], off: H },
      b2: { front: [62, 2], off: H },
      b3: { front: [74, -22], off: H },
      // socket (a hole): large, angular, its inner corner running down beside the nose
      s1: { front: [12, -8], off: H },
      s2: { front: [56, -12], off: H },
      s3: { front: [66, -38], off: H },
      s4: { front: [30, -66], off: H },
      s5: { front: [11, -46], off: H },
      // nose bridge, cheek bar, mouth slot, chin
      m_n0: { front: [0, -8], off: H },
      m_n1: { front: [0, -48], off: H },
      m_n2: { front: [0, -76], off: H },
      n2: { front: [12, -76], off: H },
      c1: { front: [74, -50], off: H },
      c2: { front: [58, -92], off: H },
      // a dark cell in each cheek, framed by bars
      h1: { front: [42, -60], off: H },
      h2: { front: [62, -54], off: H },
      h3: { front: [50, -82], off: H },
      h4: { front: [32, -80], off: H },
      m_mt0: { front: [0, -93], off: H },
      mt0: { front: [28, -97], off: H },
      mt1: { front: [30, -104], off: H },
      m_mt1: { front: [0, -103], off: H },
      c3: { front: [36, -122], off: H },
      m_ch: { front: [0, -150], off: H },
    },
    faces: [
      { v: ["m_k0", "k0", "k1", "m_k1"] },
      { v: ["m_k1", "k1", "k2", "m_k2"] },
      { v: ["m_k2", "k2", "k3", "m_k3"] },
      { v: ["m_k3", "k3", "k4", "m_k4"] },
      { v: ["m_k4", "k4", "b1", "m_b0"] },
      { v: ["m_b0", "b1", "s1", "m_n0"] },
      { v: ["b1", "b2", "s2", "s1"] },
      { v: ["b2", "b3", "s3", "s2"] },
      { v: ["m_n0", "s1", "s5", "m_n1"] },
      { v: ["s3", "b3", "c1"] },
      { v: ["m_n1", "s5", "s4", "n2"] },
      { v: ["m_n1", "n2", "m_n2"] },
      { v: ["s4", "s3", "h2", "h1"] },
      { v: ["s3", "c1", "h2"] },
      { v: ["h2", "c1", "c2", "h3"] },
      { v: ["s4", "h1", "h4", "n2"] },
      { v: ["n2", "h4", "mt0"] },
      { v: ["h4", "h3", "c2", "mt0"] },
      { v: ["m_n2", "n2", "mt0", "m_mt0"] },
      { v: ["mt0", "c2", "c3", "mt1"] },
      { v: ["m_mt1", "mt1", "c3", "m_ch"] },
    ],
  },
  family: "mask",
  folds: [
    {
      zones: ["main"],
      max: 45,
      why: "the face panel turns from the brow down over the sockets to the chin, following the shell",
    },
  ],
};

/** A white plate on each side of the skull, over the ear (rays from the side: `side: [z, y]`). */
export const helmet_cheek: StatedSpec = {
  name: "helmet_cheek",
  kind: "armour",
  bone: "head",
  stated: {
    frame: HEAD_FRAME,
    host: "helmet_trooper",
    chamfer: 2,
    points: {
      t0: { side: [8, 16], off: 4 },
      t1: { side: [-28, 18], off: 4 },
      t2: { side: [-56, 18], off: 4 },
      c0: { side: [8, -7.6], off: 4 },
      c1: { side: [-28, -5.8], off: 4 },
      c2: { side: [-56, -4.4], off: 4 },
      b0: { side: [6, -30], off: 4 },
      b1: { side: [-28, -30], off: 4 },
      b2: { side: [-50, -27], off: 4 },
    },
    faces: [
      { v: ["t0", "t1", "c1", "c0"] },
      { v: ["t1", "t2", "c2", "c1"] },
      { v: ["c0", "c1", "b1", "b0"] },
      { v: ["c1", "c2", "b2", "b1"] },
    ],
  },
  family: "mask",
  folds: [
    {
      zones: ["main"],
      max: 25,
      why: "the cheek plate follows the shell's rows round the side",
    },
  ],
};
