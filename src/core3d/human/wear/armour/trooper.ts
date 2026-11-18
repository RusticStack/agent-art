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

/** Cuirass front: the chest from the lower ribs to the collar, open at the armpits, on the upper chest. */
export const cuirass: FormSpec = {
  name: "cuirass",
  kind: "armour",
  bone: "upper_chest",
  axis: { from: { bone: "chest", t: 0 }, to: { bone: "upper_chest", t: 1 } },
  front: "front",
  regions: TRUNK,
  open: true,
  stations: [
    { at: 0, ring: front([0.03, 0.03, 0.024, 0.016]) },
    { at: 0.3, ring: front([0.04, 0.04, 0.032, 0.016]) },
    { at: 0.6, ring: front([0.042, 0.042, 0.03, 0.014]) },
    { at: 0.85, ring: front([0.03, 0.03, 0.02, 0.012]) },
    { at: 0.95, ring: front([0.01, 0.01, 0.01, 0.008]) },
  ],
  ends: { from: "return", to: "return" },
  foldMax: 70,
};

/** Cuirass back: the upper back from the lower ribs to the collar, open at the armpits. */
export const cuirass_back: FormSpec = {
  name: "cuirass_back",
  kind: "armour",
  bone: "upper_chest",
  axis: { from: { bone: "chest", t: 0 }, to: { bone: "upper_chest", t: 1 } },
  front: "front",
  regions: TRUNK,
  open: true,
  stations: [
    { at: 0, ring: back([0.024, 0.022, 0.018]) },
    { at: 0.3, ring: back([0.026, 0.024, 0.018]) },
    { at: 0.6, ring: back([0.028, 0.026, 0.018]) },
    { at: 0.85, ring: back([0.026, 0.024, 0.016]) },
    { at: 1, ring: back([0.014, 0.012, 0.012]) },
  ],
  ends: { from: "return", to: "return" },
  foldMax: 70,
};

/** Six chest plates: four on the front cut by a centre and a cross seam, two at the flanks. */
export const chest_plates: FormPlateSpec = {
  name: "chest_plates",
  kind: "armour",
  on: "cuirass",
  outline: [
    [-44, 0.1],
    [44, 0.1],
    [44, 0.82],
    [28, 0.95],
    [-28, 0.95],
    [-44, 0.82],
  ],
  thickness: 0.018,
  edge: { chamfer: 0.006 },
  wall: "closed",
  seams: {
    lines: [
      [
        [0, 0],
        [0, 1],
      ],
      [
        [-90, 0.46],
        [90, 0.5],
      ],
    ],
    gap: 0.006,
  },
  levels: [
    {
      outline: [
        [6, 0.63],
        [36, 0.64],
        [38, 0.8],
        [8, 0.82],
      ],
      height: 0.009,
    },
    {
      outline: [
        [-8, 0.82],
        [-38, 0.8],
        [-36, 0.64],
        [-6, 0.63],
      ],
      height: 0.009,
    },
  ],
};

export const side_plates: FormPlateSpec = {
  name: "side_plates",
  kind: "armour",
  on: "cuirass",
  outline: [
    [48, 0.06],
    [65, 0.06],
    [65, 0.44],
    [50, 0.5],
  ],
  thickness: 0.014,
  edge: { chamfer: 0.005 },
  wall: "closed",
};
export const side_plates_r: FormPlateSpec = {
  ...side_plates,
  name: "side_plates_r",
  outline: side_plates.outline.map(([a, b]) => [-a, b] as [number, number]),
};

/** Back plate with a raised spine band. */
export const back_plate_form: FormPlateSpec = {
  name: "back_plate",
  kind: "armour",
  on: "cuirass_back",
  outline: [
    [136, 0.08],
    [224, 0.08],
    [228, 0.88],
    [205, 0.96],
    [155, 0.96],
    [132, 0.88],
  ],
  thickness: 0.016,
  edge: { chamfer: 0.005 },
  wall: "closed",
  levels: [
    {
      outline: [
        [172, 0.1],
        [188, 0.1],
        [188, 0.9],
        [172, 0.9],
      ],
      height: 0.009,
    },
  ],
};

/** Back unit: a deep box standing on the back plate (flush: a plate on the cuirass at its height). */
export const back_unit: FormPlateSpec = {
  name: "back_unit",
  kind: "armour",
  on: "cuirass_back",
  base: 0.016,
  outline: [
    [150, 0.14],
    [210, 0.14],
    [214, 0.8],
    [198, 0.9],
    [162, 0.9],
    [146, 0.8],
  ],
  thickness: 0.1,
  edge: { chamfer: 0.022 },
  levels: [
    {
      outline: [
        [160, 0.24],
        [200, 0.24],
        [200, 0.74],
        [160, 0.74],
      ],
      height: 0.01,
    },
  ],
};

const HA = [-150, -120, -90, -60, -30, 0, 30, 60, 90, 120, 150, 180];
/** A symmetric helmet ring from values at 0, 30, 60, 90, 120, 150, 180 degrees. */
const ringH = (v: (number | { r: number })[]): FormNode[] =>
  HA.map(
    (a) =>
      [a, v[[0, 30, 60, 90, 120, 150, 180].indexOf(Math.abs(a))]] as FormNode,
  );

/** The trooper's helmet: a long faceted skull with a chin point, brow over eye sockets. */
export const helmet_trooper: HelmetSpec = {
  name: "helmet_trooper",
  kind: "armour",
  helmet: {
    levels: [
      // chin point and closed neck rim
      {
        y: { landmark: "chin", dy: -0.035 },
        ring: ringH([
          { r: 0.128 },
          { r: 0.112 },
          { r: 0.088 },
          0.016,
          0.014,
          0.014,
          0.014,
        ]),
      },
      // jaw
      {
        y: { landmark: "mouth" },
        ring: ringH([0.028, 0.028, 0.024, 0.022, 0.024, 0.028, 0.032]),
      },
      // cheek, the widest
      {
        y: { landmark: "nose_tip" },
        ring: ringH([0.026, 0.034, 0.03, 0.026, 0.028, 0.034, 0.038]),
      },
      // eye line: the sockets sit back
      {
        y: { landmark: "left_eye" },
        ring: ringH([0.024, 0.013, 0.028, 0.026, 0.03, 0.036, 0.042]),
      },
      // brow, overhanging the sockets
      {
        y: { landmark: "left_eye", dy: 0.03 },
        ring: ringH([0.046, 0.044, 0.032, 0.026, 0.03, 0.036, 0.042]),
      },
      // forehead and the back of the skull
      {
        y: { landmark: "crown", dy: -0.045 },
        ring: ringH([0.036, 0.034, 0.03, 0.027, 0.03, 0.036, 0.04]),
      },
      // upper dome
      {
        y: { landmark: "crown", dy: -0.008 },
        ring: ringH([0.03, 0.03, 0.028, 0.027, 0.028, 0.03, 0.032]),
      },
      // shoulder of the dome
      {
        y: { landmark: "crown", dy: 0.014 },
        ring: ringH([
          { r: 0.074 },
          { r: 0.07 },
          { r: 0.064 },
          { r: 0.06 },
          { r: 0.064 },
          { r: 0.072 },
          { r: 0.078 },
        ]),
      },
      // crown facet
      {
        y: { landmark: "crown", dy: 0.028 },
        ring: ringH([
          { r: 0.036 },
          { r: 0.034 },
          { r: 0.03 },
          { r: 0.028 },
          { r: 0.03 },
          { r: 0.034 },
          { r: 0.038 },
        ]),
      },
    ],
    ends: { from: "return", to: "cap" },
  },
  foldMax: 70,
};

/** Crest band from the brow over the crown and down the back. */
export const helmet_crest: FormPlateSpec = {
  name: "helmet_crest",
  kind: "armour",
  on: "helmet_trooper",
  outline: [
    [-12, 0.62],
    [12, 0.62],
    [16, 0.99],
    [-16, 0.99],
  ],
  thickness: 0.009,
  edge: { chamfer: 0.004 },
};
export const helmet_crest_back: FormPlateSpec = {
  ...helmet_crest,
  name: "helmet_crest_back",
  base: 0.005,
  outline: [
    [164, 0.95],
    [196, 0.95],
    [190, 0.3],
    [170, 0.3],
  ],
};

/** Face mask: cheeks and jaw round the eye openings, with two breather stubs. */
export const helmet_mask: FormPlateSpec = {
  name: "helmet_mask",
  kind: "armour",
  on: "helmet_trooper",
  family: "mask",
  base: 0.003,
  outline: [
    [-78, 0.06],
    [-30, 0.02],
    [30, 0.02],
    [78, 0.06],
    [82, 0.58],
    [56, 0.6],
    [48, 0.44],
    [16, 0.4],
    [0, 0.47],
    [-16, 0.4],
    [-48, 0.44],
    [-56, 0.6],
    [-82, 0.58],
  ],
  thickness: 0.009,
  edge: { chamfer: 0.004 },
  bosses: [
    { at: [22, 0.15], across: 0.026, height: 0.016, sides: 8 },
    { at: [-22, 0.15], across: 0.026, height: 0.016, sides: 8 },
  ],
};

/** Eye glass in the sockets. */
export const helmet_eyes: FormPlateSpec = {
  name: "helmet_eyes",
  kind: "armour",
  on: "helmet_trooper",
  outline: [
    [-46, 0.45],
    [46, 0.45],
    [46, 0.58],
    [-46, 0.58],
  ],
  seams: {
    lines: [
      [
        [0, 0],
        [0, 1],
      ],
    ],
    gap: 0.012,
  },
  thickness: 0.006,
  base: 0.004,
  glass: { tint: "#1a2028", transmission: 0.3 },
};

/** Ear and cheek plate on each side. */
export const helmet_ear: FormPlateSpec = {
  name: "helmet_ear",
  kind: "armour",
  on: "helmet_trooper",
  outline: [
    [84, 0.28],
    [120, 0.3],
    [120, 0.64],
    [86, 0.62],
  ],
  thickness: 0.012,
  edge: { chamfer: 0.004 },
};
export const helmet_ear_r: FormPlateSpec = {
  ...helmet_ear,
  name: "helmet_ear_r",
  outline: [
    [-86, 0.62],
    [-120, 0.64],
    [-120, 0.3],
    [-84, 0.28],
  ],
};

/** The trooper's upper body as a stack (over the under-suit). */
export const TROOPER: StackEntry[] = [
  { spec: cuirass },
  { spec: chest_plates, over: ["cuirass"] },
  { spec: side_plates, over: ["cuirass"] },
  { spec: side_plates_r, over: ["cuirass"] },
  { spec: cuirass_back },
  { spec: back_plate_form, over: ["cuirass_back"] },
  { spec: back_unit, over: ["cuirass_back", "back_plate"] },
  { spec: helmet_trooper },
  { spec: helmet_crest, over: ["helmet_trooper"] },
  { spec: helmet_crest_back, over: ["helmet_trooper"] },
  { spec: helmet_mask, over: ["helmet_trooper"] },
  { spec: helmet_eyes, over: ["helmet_trooper"] },
  { spec: helmet_ear, over: ["helmet_trooper"] },
  { spec: helmet_ear_r, over: ["helmet_trooper"] },
];
