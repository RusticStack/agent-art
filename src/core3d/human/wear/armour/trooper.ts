// The heavy trooper, built as forms (our own design): an under-suit, a cuirass in two forms
// (front and back, open at the armpits) with six chest plates (four on the front, a side plate
// each side), a back plate and a back unit on the back, and a helmet form (crest, face mask with breather stubs, glass eye sockets, ear
// plates). Upper body only for now; arms and legs follow as forms of their own.
import type { FormNode, FormPlateSpec, FormSpec } from "./form.ts";
import { helmet_ear, helmet_tooth, helmet_trooper } from "./trooper-helmet.ts";
import {
  back_unit,
  belt,
  bolt,
  cuirass as statedCuirass,
  lames,
  pauldron,
} from "./trooper-torso.ts";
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
export const spine_plates: FormPlateSpec = {
  name: "spine_plates",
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
 * The trooper's upper body as a stack over the under-suit: the stated helmet (shell with its white
 * front planes, ear plates, jaw brackets) and the stated torso (cuirass with gorget, back unit,
 * bolt caps, pauldrons in the arms' frames, belly lames tucked under the cuirass, belt and
 * canisters). The forms above stay as examples of the form route.
 */
export const TROOPER: StackEntry[] = [
  { spec: helmet_trooper },
  { spec: helmet_ear, over: ["helmet_trooper"] },
  { spec: helmet_tooth, over: ["helmet_trooper"] },
  { spec: statedCuirass },
  { spec: back_unit, over: ["cuirass"] },
  ...(["left", "right"] as const).map((s) => ({
    spec: bolt(
      s === "left" ? "bolt" : "bolt_r",
      "cuirass",
      "upper_chest",
      [100, -100],
      22,
      11,
      s,
    ),
    over: ["cuirass"],
  })),
  ...(["left", "right"] as const).map((s) => ({
    spec: pauldron(s),
    over: ["cuirass"],
  })),
  { spec: lames, over: ["cuirass"] },
  { spec: belt, over: ["lames"] },
  ...(["left", "right"] as const).flatMap((s) =>
    (
      [
        ["can_a", 52],
        ["can_b", 112],
      ] as const
    ).map(([n, x]) => ({
      spec: bolt(
        s === "left" ? n : `${n}_r`,
        "belt",
        "hips",
        [x, -445],
        25,
        24,
        s,
      ),
      over: ["belt"],
    })),
  ),
];
