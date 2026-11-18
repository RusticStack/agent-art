// The trooper's helmet as a stated model (our own design): one shell of planes on a grid of rows
// and columns traced from the side and three-quarter views, its front planes painted white (the
// forehead plate, the brow band, the nose ridge, the cheek bar, the chin wedge), dark angular
// sockets recessed into them, dark cuts in the white, red lines in the grooves on zone borders, a
// separate dark crown running long behind, a white ear plate and a jaw bracket raised on the shell.
// Corners in millimetres in the head frame: origin between the ear tops, x to the left, y up, z
// forward, scaled by the ear tops' spacing and by chin to crown.
import type { StatedFace, StatedPoint, StatedSpec } from "./stated.ts";

type V3 = [number, number, number];

const HEAD_FRAME: StatedSpec["stated"]["frame"] = {
  origin: [{ landmark: "left_ear_top" }, { landmark: "right_ear_top" }],
  size: {
    x: ["left_ear_top", "right_ear_top", 146],
    y: ["chin", "crown", 229],
  },
};

/**
 * The shell's grid, bottom to top: R rim, M mouth, K under the sockets, S over them, B brow, F
 * forehead, U crown rim. Columns 0 (front midline) to 7 (back midline): nose ridge edge, face
 * corner, cheek side, over the ear, rear side, back corner.
 */
const GRID: Record<string, V3[]> = {
  R: [
    [0, -188, 154],
    [16, -184, 146],
    [54, -162, 108],
    [86, -134, 52],
    [98, -108, -6],
    [92, -90, -60],
    [56, -78, -98],
    [0, -74, -108],
  ],
  M: [
    [0, -112, 172],
    [27, -96, 164],
    [72, -70, 130],
    [103, -72, 56],
    [112, -64, -8],
    [105, -54, -68],
    [63, -44, -114],
    [0, -40, -126],
  ],
  K: [
    [0, -58, 170],
    [24, -64, 165],
    [86, -30, 122],
    [112, -24, 58],
    [115, -20, -10],
    [108, -14, -72],
    [66, -8, -120],
    [0, -4, -133],
  ],
  S: [
    [0, -14, 162],
    [15, -10, 160],
    [92, 45, 112],
    [110, 24, 56],
    [113, 24, -12],
    [106, 26, -74],
    [64, 30, -122],
    [0, 32, -135],
  ],
  B: [
    [0, 22, 162],
    [28, 24, 160],
    [88, 52, 116],
    [103, 46, 54],
    [106, 48, -12],
    [98, 52, -72],
    [60, 56, -120],
    [0, 60, -134],
  ],
  F: [
    [0, 76, 120],
    [30, 77, 115],
    [72, 76, 86],
    [88, 74, 40],
    [91, 74, -16],
    [84, 74, -70],
    [52, 74, -112],
    [0, 76, -126],
  ],
  U: [
    [0, 97, 78],
    [30, 97, 73],
    [58, 96, 50],
    [72, 96, 14],
    [74, 95, -26],
    [66, 94, -68],
    [40, 92, -102],
    [0, 92, -114],
  ],
};
const ROWS = ["R", "M", "K", "S", "B", "F", "U"];
const hn = (r: string, c: number) =>
  c === 0 || c === 7 ? `m_${r}${c}` : `${r}${c}`;
const points: Record<string, StatedPoint> = {};
for (const r of ROWS) GRID[r].forEach((p, c) => (points[hn(r, c)] = p));
// the crown: a low top ring running long behind, and its apex
Object.assign(points, {
  m_T0: [0, 107, 24],
  T2: [34, 107, 6],
  T4: [40, 106, -34],
  T6: [28, 104, -74],
  m_T7: [0, 103, -88],
  m_A: [0, 110, -32],
});

/** Zone and paint of each grid cell (rows R-M up to F-U, columns 0 to 6). */
type Cell = [string, string];
const Wh: Cell = ["mask", "mask"];
const dk = (z: string): Cell => [z, "form"];
const CELLS: Cell[][] = [
  /* R-M */ [
    Wh,
    dk("jaw"),
    dk("jaw"),
    dk("nape"),
    dk("nape"),
    dk("back_lo"),
    dk("back_lo"),
  ],
  /* M-K */ [Wh, Wh, Wh, dk("low"), dk("low"), dk("back_lo"), dk("back_lo")],
  /* K-S */ [
    Wh,
    ["socket", "glass"],
    dk("side"),
    dk("side"),
    dk("ear"),
    dk("back_lo"),
    dk("back_lo"),
  ],
  /* S-B */ [Wh, Wh, Wh, dk("temple"), dk("ear"), dk("back_hi"), dk("back_hi")],
  /* B-F */ [
    Wh,
    Wh,
    dk("temple"),
    dk("temple"),
    dk("top"),
    dk("back_hi"),
    dk("back_hi"),
  ],
  /* F-U */ [Wh, ...Array<Cell>(6).fill(["crown", "plate"])],
];

const faces: StatedFace[] = [];
const lerp = (a: V3, b: V3, t: number): V3 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const r1 = (p: V3): V3 => p.map((x) => Math.round(x * 10) / 10) as V3;
/** A cell's point at (u along the bottom row, v up), bilinear. */
const cellAt = (q: string[], u: number, v: number): V3 => {
  const [a, b, c, d] = q.map((n) => points[n] as V3);
  return r1(lerp(lerp(a, b, u), lerp(d, c, u), v));
};
/**
 * A dark triangle cut into a white cell, ringed by seven white triangles: `ta` near the top-left,
 * `tb` near the right, `tc` near the bottom, at cell coordinates.
 */
function cut(
  q: string[],
  key: string,
  ta: [number, number],
  tb: [number, number],
  tc: [number, number],
) {
  const [a, b, c] = [`${key}a`, `${key}b`, `${key}c`];
  points[a] = cellAt(q, ...ta);
  points[b] = cellAt(q, ...tb);
  points[c] = cellAt(q, ...tc);
  const [c0, c1, c2, c3] = q;
  for (const v of [
    [c0, c1, c],
    [c1, b, c],
    [c1, c2, b],
    [c2, a, b],
    [c2, c3, a],
    [c3, c, a],
    [c3, c0, c],
  ])
    faces.push({ v, zone: "mask", family: "mask" });
  faces.push({ v: [a, b, c], zone: "cut", family: "glass" });
}
for (let i = 0; i + 1 < ROWS.length; i++)
  for (let c = 0; c < 7; c++) {
    const [zone, family] = CELLS[i][c];
    const q = [
      hn(ROWS[i], c),
      hn(ROWS[i], c + 1),
      hn(ROWS[i + 1], c + 1),
      hn(ROWS[i + 1], c),
    ];
    if (i === 2 && c === 1) {
      // the socket: an angular recess, its floor drawn in 28 % and 15 mm toward the head, dark glass
      const P = q.map((n) => points[n] as V3);
      const cen = lerp(lerp(P[0], P[2], 0.5), lerp(P[1], P[3], 0.5), 0.5);
      const inn: V3 = [-cen[0], -20 - cen[1], 10 - cen[2]];
      const l = Math.hypot(...inn);
      const e = q.map((n, k) => {
        const f = lerp(P[k], cen, 0.28);
        points[`e${n}`] = r1([
          f[0] + (inn[0] / l) * 15,
          f[1] + (inn[1] / l) * 15,
          f[2] + (inn[2] / l) * 15,
        ]);
        return `e${n}`;
      });
      for (let k = 0; k < 4; k++)
        faces.push({
          v: [q[k], q[(k + 1) % 4], e[(k + 1) % 4], e[k]],
          zone,
          family,
        });
      faces.push({ v: e, zone, family });
    } else if (i === 4 && c === 1) {
      // the brow cell: a dark triangle cut in the white, point down and inward
      cut(q, "t", [0.2, 0.84], [0.94, 0.68], [0.42, 0.12]);
    } else if (i === 1 && c === 2) {
      // the cheek bar: a dark cut under the socket's outer corner
      cut(q, "k", [0.22, 0.82], [0.86, 0.6], [0.4, 0.16]);
    } else if (i === 1 && c === 1) {
      // and one under the socket's inner corner, beside the nose
      cut(q, "n", [0.2, 0.8], [0.84, 0.7], [0.5, 0.18]);
    } else if (i === 4 && c === 0) {
      // the forehead's centre: a dark diamond on the midline (a half, mirrored)
      points.m_fa = cellAt(q, 0, 0.78);
      points.fb = cellAt(q, 0.62, 0.48);
      points.m_fc = cellAt(q, 0, 0.18);
      faces.push(
        { v: [q[0], q[1], "fb", "m_fc"], zone: "mask", family: "mask" },
        { v: [q[1], q[2], "fb"], zone: "mask", family: "mask" },
        { v: [q[2], q[3], "m_fa", "fb"], zone: "mask", family: "mask" },
        { v: ["m_fa", "m_fc", "fb"], zone: "cut", family: "glass" },
      );
    } else if (i === 5 && c === 0) {
      // the forehead plate ends in a point on the midline under the crown
      faces.push(
        { v: [q[0], q[1], q[3]], zone: "mask", family: "mask" },
        { v: [q[1], q[2], q[3]], zone: "crown", family: "plate" },
      );
    } else faces.push({ v: q, zone, family });
  }
const crown = (v: string[]): StatedFace => ({
  v,
  zone: "crown",
  family: "plate",
});
faces.push(
  crown(["m_U0", "U1", "T2", "m_T0"]),
  crown(["U1", "U2", "T2"]),
  crown(["U2", "U3", "T4", "T2"]),
  crown(["U3", "U4", "T4"]),
  crown(["U4", "U5", "T6", "T4"]),
  crown(["U5", "U6", "T6"]),
  crown(["U6", "m_U7", "m_T7", "T6"]),
  crown(["m_T0", "T2", "m_A"]),
  crown(["T2", "T4", "m_A"]),
  crown(["T4", "T6", "m_A"]),
  crown(["T6", "m_T7", "m_A"]),
);

/** The shell: dark planes, white front planes, red lines in 8 mm grooves on the zone borders. */
export const helmet_trooper: StatedSpec = {
  name: "helmet_trooper",
  kind: "armour",
  bone: "head",
  stated: {
    frame: HEAD_FRAME,
    points,
    faces,
    rim: 9,
    grooves: { width: 8, depth: 3, family: "accent" },
    inside: [0, -20, 10],
    cap: 3,
  },
  regions: ["head", "neck"],
  clear: { mm: 8, by: "scale" },
  facts: "helmet",
  family: "form",
  folds: [
    {
      edges: [["S2", "eS2"]],
      max: 107,
      why: "the socket's wall drops from the raised outer brow corner almost straight in",
    },
    {
      edges: [["K1", "eK1"]],
      max: 85,
      why: "the socket's wall under the inner corner drops in beside the nose",
    },
    {
      zones: ["socket"],
      max: 66,
      why: "the socket's walls fall from its rim to its floor and the floor turns from them",
    },
    {
      zones: ["mask"],
      max: 51,
      why: "the white front planes turn from the nose ridge round to the cheek and the brow",
    },
    {
      zones: ["back_hi"],
      max: 41,
      why: "the upper back of the shell rounds over the skull",
    },
    {
      zones: ["back_lo"],
      max: 40,
      why: "the lower back of the shell turns in toward the neck",
    },
    {
      zones: ["crown"],
      max: 38,
      why: "the crown rounds from its rim over the top",
    },
    {
      zones: ["jaw"],
      max: 20,
      why: "the jaw turns from the chin round to the side",
    },
    {
      zones: ["temple"],
      max: 20,
      why: "the temple turns from the brow to the side",
    },
    {
      zones: ["side"],
      max: 19,
      why: "the side under the socket rounds toward the ear",
    },
    { zones: ["ear"], max: 19, why: "the shell rounds over the ear" },
    { zones: ["cut"], max: 16, why: "a dark cut's halves meet on the midline" },
    { zones: ["low"], max: 15, why: "the cheek's side rounds toward the ear" },
    { zones: ["nape"], max: 16, why: "the nape turns in under the ear" },
  ],
};

/** A white plate over each ear, raised 6 mm, swept back and up. Rays from the side: [z, y]. */
export const helmet_ear: StatedSpec = {
  name: "helmet_ear",
  kind: "armour",
  bone: "head",
  stated: {
    frame: HEAD_FRAME,
    host: "helmet_trooper",
    chamfer: 2.5,
    points: {
      a0: { side: [9, -66], off: 6 },
      a1: { side: [-78, -50], off: 6 },
      a2: { side: [-102, 10], off: 6 },
      a3: { side: [-68, 46], off: 6 },
      a4: { side: [-5, 8], off: 6 },
    },
    faces: [{ v: ["a0", "a1", "a2", "a3", "a4"] }],
  },
  family: "mask",
  folds: [],
};

/** A white strip along each side of the jaw rising to the ear plate, a breather block at its front. */
export const helmet_tooth: StatedSpec = {
  name: "helmet_tooth",
  kind: "armour",
  bone: "head",
  stated: {
    frame: HEAD_FRAME,
    host: "helmet_trooper",
    chamfer: 2,
    points: {
      b0: { side: [100, -150], off: 8 },
      b1: { side: [100, -128], off: 8 },
      b2: { side: [70, -134], off: 8 },
      b3: { side: [72, -118], off: 5 },
      b4: { side: [40, -120], off: 5 },
      b5: { side: [40, -108], off: 5 },
      b6: { side: [2, -102], off: 5 },
      b7: { side: [2, -91], off: 5 },
    },
    faces: [
      { v: ["b0", "b2", "b3", "b1"] },
      { v: ["b2", "b4", "b5", "b3"] },
      { v: ["b4", "b6", "b7", "b5"] },
    ],
  },
  family: "mask",
  folds: [
    {
      zones: ["main"],
      max: 13,
      why: "the jaw bracket steps down from the strip to the breather block",
    },
  ],
};
