// The trooper's torso as stated models (our own design): one closed cuirass with a dark keel
// between two pectoral plates, their lower edge overhanging a stepped-in under row, straps over the
// trapezius and a stepped gorget rising inside the helmet's rim; a raised back unit; bolt caps; a
// closed faceted pauldron dome on each arm with a ridge along it; three belly lames tucked under
// the cuirass's edge; a belt with canisters at the hips.
// The trunk pieces are stated in millimetres on the male base in the trunk frame (origin between
// the shoulder landmarks, x to the left, y up, z forward, scaled by shoulder width and by neck to
// navel) and fitted as ratios of the body's width and depth at each height, so the female takes
// the same design. The pauldrons are stated in the upper arm's frame: [along, front, up] mm.
import type { StatedFace, StatedPoint, StatedSpec } from "./stated.ts";

type V3 = [number, number, number];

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
const r1 = (p: V3): V3 => p.map((x) => Math.round(x * 10) / 10) as V3;

// ------------------------------------------------------------------ cuirass
// Columns: 0 front midline, 1 sternum edge, 2 pectoral, 3 front corner, 4 side, 5 back corner,
// 6 blade, 7 back midline.
const CUIRASS: Record<string, StatedPoint> = {
  // E: the under edge (lower ribs), stepped in under the pectoral edge
  m_E0: [0, -284, 148],
  E1: [26, -282, 149],
  E2: [110, -272, 143],
  E3: [165, -264, 111],
  E4: [182, -260, 18],
  E5: [163, -262, -94],
  E6: [84, -266, -127],
  m_E7: [0, -266, -123],
  // P: the pectoral edge, the overhang (the keel dips in the middle), and its line round the back
  m_P0: [0, -256, 170],
  P1: [24, -246, 176],
  P2: [112, -220, 174],
  P3: [166, -206, 118],
  P4: [196, -206, 20],
  P5: [160, -216, -86],
  P6: [84, -218, -124],
  m_P7: [0, -220, -118],
  // N: the pectoral peak; A4 the bottom of the armhole
  m_N0: [0, -150, 166],
  N1: [36, -148, 174],
  N2: [120, -132, 167],
  N3: [170, -134, 112],
  A4: [198, -186, 20],
  N5: [166, -138, -98],
  N6: [86, -146, -130],
  m_N7: [0, -150, -116],
  // U: the upper chest
  m_U0: [0, -62, 134],
  U1: [60, -56, 140],
  U2: [116, -50, 126],
  U3: [146, -48, 92],
  U5: [142, -48, -100],
  U6: [84, -54, -128],
  m_U7: [0, -58, -114],
  // C: the collar ring; X the strap's outer top over the shoulder
  m_C0: [0, 20, 124],
  C1: [70, 28, 98],
  C2: [104, 50, 14],
  C3: [76, 50, -80],
  m_C4: [0, 50, -96],
  X: [144, 32, 12],
  // G, H, J: the gorget, a stepped collar rising inside the helmet's rim
  m_G0: [0, 36, 124],
  G1: [68, 46, 96],
  G2: [100, 70, 14],
  G3: [72, 80, -76],
  m_G4: [0, 82, -92],
  m_H0: [0, 40, 114],
  H1: [62, 50, 88],
  H2: [90, 74, 14],
  H3: [64, 84, -68],
  m_H4: [0, 86, -82],
  m_J0: [0, 52, 111],
  J1: [60, 62, 85],
  J2: [88, 96, 14],
  J3: [62, 110, -64],
  m_J4: [0, 112, -78],
};
const ring5 = (p: string) => [`m_${p}0`, `${p}1`, `${p}2`, `${p}3`, `m_${p}4`];
const collarBand = (a: string, b: string, zone: string): StatedFace[] =>
  [0, 1, 2, 3].map((i) => ({
    v: [ring5(a)[i], ring5(a)[i + 1], ring5(b)[i + 1], ring5(b)[i]],
    zone,
    family: "form",
  }));
const pl = (v: string[], zone: string, family = "plate"): StatedFace => ({
  v,
  zone,
  family,
});

export const cuirass: StatedSpec = {
  name: "cuirass",
  kind: "armour",
  bone: "upper_chest",
  stated: {
    frame: TRUNK_FRAME,
    fit: "ratio",
    // the gorget stands round the neck on its foot (the G row): its upper rows take their share
    // from the neck's section at the foot, so a neck whose front swells above the foot (the
    // female's) does not tip the gorget's top forward over its middle band
    seat: Object.fromEntries(
      ["m_?0", "?1", "?2", "?3", "m_?4"].flatMap((c) =>
        ["H", "J"].map((r) => [c.replace("?", r), c.replace("?", "G")]),
      ),
    ),
    points: CUIRASS,
    faces: [
      pl(["m_E0", "E1", "P1", "m_P0"], "under", "form"),
      pl(["E1", "E2", "P2", "P1"], "under", "form"),
      pl(["E2", "E3", "P3", "P2"], "under", "form"),
      pl(["E3", "E4", "P4", "P3"], "under", "form"),
      pl(["E4", "E5", "P5", "P4"], "under", "form"),
      pl(["E5", "E6", "P6", "P5"], "under", "form"),
      pl(["E6", "m_E7", "m_P7", "P6"], "under", "form"),
      pl(["m_P0", "P1", "N1", "m_N0"], "keel", "form"),
      pl(["m_N0", "N1", "U1", "m_U0"], "keel", "form"),
      pl(["P1", "P2", "N2", "N1"], "pec"),
      pl(["P2", "P3", "N3", "N2"], "pec"),
      pl(["N1", "N2", "U2", "U1"], "pec"),
      pl(["N2", "N3", "U3", "U2"], "pec"),
      pl(["P3", "P4", "A4", "N3"], "flank"),
      pl(["P4", "P5", "N5", "A4"], "flank"),
      // three quads that cannot lie in one plane are stated as two planes across their shorter
      // diagonal: the collar front, the strap behind the shoulder and the collar back
      pl(["m_U0", "U1", "m_C0"], "collar", "form"),
      pl(["U1", "C1", "m_C0"], "collar", "form"),
      pl(["U1", "U2", "C1"], "strap"),
      pl(["U2", "U3", "X", "C2"], "strap"),
      pl(["U2", "C2", "C1"], "strap"),
      pl(["P5", "P6", "N6", "N5"], "back"),
      pl(["P6", "m_P7", "m_N7", "N6"], "back"),
      pl(["N5", "N6", "U6", "U5"], "back"),
      pl(["N6", "m_N7", "m_U7", "U6"], "back"),
      pl(["U5", "U6", "C3"], "strap"),
      pl(["U5", "C3", "C2"], "strap"),
      pl(["U5", "C2", "X"], "strap"),
      pl(["U6", "m_U7", "C3"], "collar_back", "form"),
      pl(["m_U7", "m_C4", "C3"], "collar_back", "form"),
      ...collarBand("C", "G", "gorget_foot"),
      ...collarBand("G", "H", "gorget_foot"),
      ...collarBand("H", "J", "gorget"),
    ],
    rim: 7,
    grooves: { width: 6, depth: 4 },
    inside: [0, -150, 10],
    cap: 3,
  },
  regions: TRUNK,
  clear: { mm: 12, by: "push", regions: [...TRUNK, "jaw", "chin"], most: 50 },
  family: "plate",
  folds: [
    {
      zones: ["strap"],
      max: 83,
      why: "the strap breaks over the top of the shoulder from the chest to the back",
    },
    {
      zones: ["gorget_foot"],
      max: 65,
      why: "the gorget's foot steps up from the collar ring",
    },
    {
      zones: ["gorget"],
      max: 64,
      why: "the gorget's top steps in under the helmet's rim",
    },
    {
      zones: ["under"],
      max: 58,
      why: "the under row turns in from the pectoral overhang to the edge at the sides",
    },
    {
      zones: ["pec"],
      max: 46,
      why: "the pectoral plates turn from the keel round to the front corner",
    },
    {
      zones: ["flank"],
      max: 33,
      why: "the flank turns from the front under the arm to the back",
    },
    {
      zones: ["back"],
      max: 30,
      why: "the back rounds over the shoulder blades",
    },
    {
      zones: ["keel"],
      max: 31,
      why: "the keel dips between the pectoral plates",
    },
    {
      zones: ["collar"],
      max: 33,
      why: "the collar ring turns from the chest to the neck, creased across its corner",
    },
    {
      zones: ["collar_back"],
      max: 29,
      why: "the collar back is creased across its corner and meets its mirror on the spine",
    },
  ],
};

/** The back unit: a block standing 45 to 75 mm off the back of the cuirass. Rays from behind. */
export const back_unit: StatedSpec = {
  name: "back_unit",
  kind: "armour",
  bone: "upper_chest",
  stated: {
    frame: TRUNK_FRAME,
    host: "cuirass",
    chamfer: 8,
    points: {
      m_k0: { back: [0, 12], off: 44 },
      k1: { back: [66, 2], off: 44 },
      k2: { back: [96, -50], off: 62 },
      k3: { back: [92, -150], off: 66 },
      k4: { back: [70, -214], off: 50 },
      m_k5: { back: [0, -224], off: 50 },
      m_k6: { back: [0, -60], off: 70 },
      m_k7: { back: [0, -150], off: 74 },
      k8: { back: [46, -60], off: 70 },
      k9: { back: [46, -150], off: 74 },
    },
    faces: [
      { v: ["m_k0", "k1", "k8", "m_k6"] },
      { v: ["k1", "k2", "k8"] },
      { v: ["k2", "k3", "k9", "k8"] },
      { v: ["m_k6", "k8", "k9", "m_k7"] },
      { v: ["k3", "k4", "k9"] },
      { v: ["k9", "k4", "m_k5", "m_k7"] },
    ],
  },
  family: "form",
  folds: [
    {
      zones: ["main"],
      max: 53,
      why: "the back unit's block turns its top and sides back to the cuirass, steeper where the back is flatter",
    },
  ],
};

/** A bolt cap or canister: an octagon raised on a host, rays from the front at `at` ([x, y] mm). */
export function bolt(
  name: string,
  host: string,
  bone: string,
  at: [number, number],
  r: number,
  off: number,
  side: "left" | "right",
): StatedSpec {
  const points: Record<string, StatedPoint> = {};
  const v: string[] = [];
  for (let k = 0; k < 8; k++) {
    const a = ((k + 0.5) * Math.PI) / 4;
    points[`o${k}`] = {
      front: [
        Math.round((at[0] + r * Math.cos(a)) * 10) / 10,
        Math.round((at[1] + r * Math.sin(a)) * 10) / 10,
      ],
      off,
    };
    v.push(`o${k}`);
  }
  return {
    name,
    kind: "armour",
    bone,
    stated: {
      frame: TRUNK_FRAME,
      host,
      chamfer: 3,
      points,
      faces: [{ v }],
      side,
    },
    family: "fittings",
    folds: [],
  };
}

// ------------------------------------------------------------------ pauldron (upper arm frame)
/**
 * A closed faceted dome over the shoulder and deltoid: nodes at azimuth t round the arm's up axis
 * (0 down the arm, 90 front, 180 toward the neck) and elevation e, at
 * [s0 + A cos e cos t, B cos e sin t, h0 + H sin e]. The cap rises to a ridge along the arm; the
 * middle ring and the rim arch over the arm at its outer end and hang lowest front and back.
 */
const PAULDRON = {
  s0: 70,
  h0: 20,
  A: 112,
  B: 112,
  H: 100,
  az: [0, 47, 94, 138, 180, 222, 266, 313],
  cap: [74, 64, 58, 63, 72, 63, 58, 64],
  mid: [48, 36, 18, 30, 40, 30, 18, 36],
  rim: [34, 8, -22, 4, 20, 4, -22, 8],
};
export function pauldron(side: "left" | "right"): StatedSpec {
  const { s0, h0, A, B, H } = PAULDRON;
  const node = (e: number, t: number): V3 => {
    const ce = Math.cos((e * Math.PI) / 180),
      se = Math.sin((e * Math.PI) / 180),
      ct = Math.cos((t * Math.PI) / 180),
      stt = Math.sin((t * Math.PI) / 180);
    return r1([s0 + A * ce * ct, B * ce * stt, h0 + H * se]);
  };
  const points: Record<string, StatedPoint> = {};
  for (let k = 0; k < 8; k++) {
    points[`d0${k}`] = node(PAULDRON.cap[k], PAULDRON.az[k]);
    points[`d1${k}`] = node(PAULDRON.mid[k], PAULDRON.az[k]);
    points[`d2${k}`] = node(PAULDRON.rim[k], PAULDRON.az[k]);
  }
  const faces: StatedFace[] = [
    // the cap: two planes meeting on a ridge along the arm
    { v: ["d00", "d01", "d02", "d03", "d04"], zone: "dome" },
    { v: ["d04", "d05", "d06", "d07", "d00"], zone: "dome" },
  ];
  for (let k = 0; k < 8; k++)
    faces.push({
      v: [`d0${k}`, `d0${(k + 1) % 8}`, `d1${(k + 1) % 8}`, `d1${k}`],
      zone: "dome",
    });
  // the skirt hangs unevenly (lowest front and back), so its front and back quads cannot lie in one
  // plane: those are stated as two planes across their shorter diagonal; the two quads at the neck
  // end stay whole, close enough to flat, so they keep their plane over the cuirass's strap
  const dist = (a: string, b: string) => {
    const [p, q] = [points[a] as V3, points[b] as V3];
    return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  };
  for (let k = 0; k < 8; k++) {
    const [a, b, c, d] = [
      `d1${k}`,
      `d1${(k + 1) % 8}`,
      `d2${(k + 1) % 8}`,
      `d2${k}`,
    ];
    const family = k === 0 ? "accent" : "plate";
    if (k === 3 || k === 4) {
      faces.push({ v: [a, b, c, d], zone: "skirt", family });
      continue;
    }
    const tris =
      dist(a, c) <= dist(b, d)
        ? [
            [a, b, c],
            [a, c, d],
          ]
        : [
            [a, b, d],
            [b, c, d],
          ];
    for (const v of tris) faces.push({ v, zone: "skirt", family });
  }
  const sd = side === "left" ? "left" : "right";
  return {
    name: side === "left" ? "pauldron" : "pauldron_r",
    kind: "armour",
    bone: side === "left" ? "upper_arm.L" : "upper_arm.R",
    stated: {
      frame: { bone: "upper_arm.L" },
      side,
      points,
      faces,
      rim: 8,
      grooves: { width: 6, depth: 3, family: "accent" },
      inside: [s0, 0, h0 - 30],
      cap: 3,
    },
    regions: [
      `${sd}_shoulder`,
      `${sd}_upper_arm`,
      "upper_back",
      "chest",
      "neck",
    ],
    clear: { mm: 12, by: "push", of: ["cuirass"], most: 80 },
    family: "plate",
    folds: [
      {
        zones: ["skirt"],
        max: 48,
        why: "the skirt turns down round the arm, hanging lowest front and back",
      },
      {
        zones: ["dome"],
        max: 39,
        why: "the dome rounds from its ridge down to the skirt",
      },
    ],
  };
}

// ------------------------------------------------------------------ belly lames and belt
/** A ring round the waist at height y on the male base, `out` mm off the body. */
function waistRing(y: number, out: number, square: boolean): V3[] {
  const t = Math.max(0, Math.min(1, (-250 - y) / 250));
  const hw =
    150 - 8 * Math.sin(Math.PI * t) + (t > 0.8 ? (t - 0.8) * 60 : 0) + out;
  const zf = 123 - 4 * t + out,
    zb =
      -(
        86 -
        14 * Math.sin(Math.PI * Math.min(1, t * 1.2)) +
        (t > 0.7 ? (t - 0.7) * 50 : 0)
      ) - out;
  // corners cut so the lames tuck inside the cuirass's corners
  const c = square ? [15, 34, -2, 18, 28] : [20, 40, 0, 22, 32];
  return (
    [
      [0, y, zf],
      [78, y, zf - 4],
      [hw - c[0], y, zf - c[1]],
      [hw - c[2], y, 16],
      [hw - c[3], y, zb + c[4]],
      [72, y, zb],
      [0, y, zb + 4],
    ] as V3[]
  ).map(r1);
}
const wn = (p: string) => [
  `m_${p}0`,
  `${p}1`,
  `${p}2`,
  `${p}3`,
  `${p}4`,
  `${p}5`,
  `m_${p}6`,
];
/**
 * Three bands, rows [name, height, out]: the first runs straight down under the cuirass's edge
 * (la to lm) and then flares (lm to lb), so it leaves the cuirass below its edge.
 */
const LAME_ROWS: [string, number, number][] = [
  ["la", -246, 12],
  ["lm", -262, 12],
  ["lb", -310, 20],
  ["lc", -298, 13],
  ["ld", -356, 22],
  ["le", -348, 13],
  ["lf", -414, 19],
];
function ringFaces(
  pairs: [string, string, string][],
  points: Record<string, StatedPoint>,
  rows: [string, number, number][],
  square: boolean,
) {
  for (const [n, y, out] of rows)
    waistRing(y, out, square).forEach((p, i) => (points[wn(n)[i]] = p));
  const faces: StatedFace[] = [];
  for (const [a, b, z] of pairs)
    for (let i = 0; i < 6; i++)
      faces.push({
        v: [wn(a)[i], wn(a)[i + 1], wn(b)[i + 1], wn(b)[i]],
        zone: z,
      });
  return faces;
}
const lamePoints: Record<string, StatedPoint> = {};
const lameFaces = ringFaces(
  [
    ["la", "lm", "l1"],
    ["lm", "lb", "l1"],
    ["lc", "ld", "l2"],
    ["le", "lf", "l3"],
  ],
  lamePoints,
  LAME_ROWS,
  false,
);
export const lames: StatedSpec = {
  name: "lames",
  kind: "armour",
  bone: "spine",
  stated: {
    frame: TRUNK_FRAME,
    fit: "ratio",
    points: lamePoints,
    faces: lameFaces,
    rim: 2,
    inside: [0, -330, 15],
    cap: 3,
  },
  regions: [
    "belly",
    "lower_back",
    "chest",
    "upper_back",
    "left_breast",
    "right_breast",
  ],
  clear: { mm: 10, by: "push", most: 30 },
  // the first lame tucks inside the cuirass where it lies under it, past its 7 mm rim
  nest: [{ in: "cuirass", mm: 9, corners: [...wn("la"), ...wn("lm")] }],
  family: "form",
  folds: [
    {
      zones: ["l1"],
      max: 53,
      why: "the first lame turns round the waist and flares under the cuirass's edge",
    },
    { zones: ["l2"], max: 50, why: "the second lame turns round the waist" },
    {
      zones: ["l3"],
      max: 50,
      why: "the third lame turns round the waist toward the hips",
    },
  ],
};

const BELT_ROWS: [string, number, number][] = [
  ["wa", -398, 34],
  ["wb", -416, 38],
  ["wc", -470, 38],
  ["wd", -488, 30],
];
const beltPoints: Record<string, StatedPoint> = {};
const beltFaces = ringFaces(
  [
    ["wa", "wb", "belt"],
    ["wb", "wc", "belt"],
    ["wc", "wd", "belt"],
  ],
  beltPoints,
  BELT_ROWS,
  true,
);
export const belt: StatedSpec = {
  name: "belt",
  kind: "armour",
  bone: "hips",
  stated: {
    frame: TRUNK_FRAME,
    fit: "ratio",
    points: beltPoints,
    faces: beltFaces,
    rim: 7,
    inside: [0, -445, 10],
    cap: 3,
  },
  regions: [
    "belly",
    "lower_back",
    "pelvis",
    "left_hip",
    "right_hip",
    "left_buttock",
    "right_buttock",
  ],
  clear: { mm: 10, by: "push", most: 40 },
  family: "fittings",
  folds: [
    {
      zones: ["belt"],
      max: 68,
      why: "the belt turns round the hips at its corners",
    },
  ],
};
