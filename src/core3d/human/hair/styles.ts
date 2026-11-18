// The starter library: hair styles and beards as statements (build.ts). Every value is in metres
// or scalp / jaw coordinates, so each style fits both bases and every morphed person. A style is
// a starting point: copy it and change a value.
//
// Head hair is a feathered cap (thin to nothing at the hairline, wedge tips past it, blended
// with scalp paint) under clumps along guide curves (flow.ts): the outer layer from the parting
// or the front, layers below it, ends that part into tips. Budgets are stated per style.
import type { CapPart, HairPart, HairStatement } from "./build.ts";

/** A feathered cap: thicknesses by zone, the edge thinning over `feather`, light lumps. */
const cap = (o: Partial<CapPart> & { top: number }): CapPart => ({
  part: "cap",
  feather: 0.12,
  lumps: 0.05,
  ...o,
});

/** Front and temple wedge tips (mirrored), stated once. */
const FRONT_TIPS = [
  { u: [0, 36] as [number, number], count: 2, length: 0.006 },
  { u: [50, 78] as [number, number], count: 1, length: 0.008 },
];
const NAPE_TIPS = { u: [140, 179] as [number, number], count: 2, length: 0.01 };

/** Paint under a feathered cap: full inside the line, running out just past it. */
const UNDER = { cover: 0.88, feather: [0.86, 1.12] as [number, number] };

const B = [600, 2500] as [number, number];

/**
 * Loose hair from a centre parting as one mass: a drape from each side of the parting that falls
 * over the temple, the ear and the shoulder, over a drape across the back of the head; each
 * parts into a few broad clumps toward the end.
 */
const looseMass = (
  length: number,
  extra: {
    wave?: number;
    gravity?: number;
    ends?: number;
    notch?: number;
  } = {},
): HairPart[] => [
  cap({
    top: 0.012,
    front: 0.011,
    side: 0.011,
    back: 0.013,
    nape: 0.008,
    feather: 0.16,
    parting: { u: 0, from: 0.1, to: 1, width: 7 },
  }),
  {
    part: "drape",
    root: [
      [6, 0.97],
      [6, 0.22],
    ],
    flow: "side",
    turn: -10,
    length: [length * 0.92, length],
    thick: 0.016,
    gravity: extra.gravity ?? 0.4,
    stiff: 0.25,
    layer: 2,
    ends: extra.ends ?? 3,
    notch: extra.notch ?? 0.4,
    split: 0.7,
    feather: 0.2,
    ...(extra.wave ? { wave: extra.wave } : {}),
  },
  {
    part: "drape",
    root: [
      [95, 0.3],
      [180, 0.26],
      [265, 0.3],
    ],
    flow: "out",
    length: length * 0.95,
    thick: 0.016,
    gravity: (extra.gravity ?? 0.4) + 0.05,
    stiff: 0.2,
    layer: 1,
    ends: extra.ends ?? 3,
    notch: extra.notch ?? 0.4,
    split: 0.7,
    feather: 0.15,
    mirror: false,
    ...(extra.wave ? { wave: extra.wave * 0.8 } : {}),
  },
];

/**
 * Loose hair from a centre parting as clumps on chains (physics in a game engine): the feathered
 * cap with the parting; three clumps a side from the parting over the temple and the ear to the
 * shoulder (outer layer, a chain each); four across the back (a chain each); five under them
 * that follow the two nearest chains (inner layer). Neighbours overlap about a third at the root.
 */
const looseLofts = (
  length: number,
  extra: { gravity?: number; wave?: number; bones?: number } = {},
): HairPart[] => {
  const g = extra.gravity ?? 0.4;
  const w = extra.wave ? { wave: extra.wave } : {};
  const bones = extra.bones ?? 4;
  return [
    looseMass(length)[0],
    // the outer side: three clumps a side from the parting over the temple and the ear
    {
      part: "lofts",
      from: [9, 0.93],
      to: [13, 0.42],
      count: 3,
      flow: "side",
      turn: -10,
      length: [length * 0.85, length],
      width: 0.07,
      thick: 0.021,
      gravity: g,
      stiff: 0.25,
      layer: 2,
      bones,
      ...w,
    },
    // under it, two a side that follow (fill the gaps between the outer clumps)
    {
      part: "lofts",
      from: [32, 0.72],
      to: [40, 0.42],
      count: 2,
      flow: "side",
      turn: -5,
      length: length * 0.92,
      width: 0.07,
      thick: 0.018,
      gravity: g,
      stiff: 0.25,
      layer: 1,
      chains: false,
      bones: 2,
    },
    // four across the back, a chain each
    {
      part: "lofts",
      from: [125, 0.45],
      to: [235, 0.45],
      count: 4,
      flow: "down",
      length: length * 0.95,
      width: 0.095,
      thick: 0.022,
      gravity: g + 0.05,
      stiff: 0.2,
      layer: 1,
      bones,
      mirror: false,
      ...(extra.wave ? { wave: extra.wave * 0.8 } : {}),
    },
    // under them, five that follow
    {
      part: "lofts",
      from: [118, 0.36],
      to: [242, 0.36],
      count: 5,
      flow: "down",
      length: length * 0.9,
      width: 0.1,
      thick: 0.018,
      gravity: g + 0.05,
      stiff: 0.2,
      layer: 0,
      chains: false,
      bones: 2,
      mirror: false,
    },
  ];
};

/** Clumps from the front and sides that lie on the head and meet at a point at the back. */
const gathered = (to: [number, number], layer = 1) => [
  {
    part: "clumps" as const,
    from: [8, 0.82] as [number, number],
    to: [45, 0.8] as [number, number],
    count: 3,
    flow: { to },
    length: 0.2,
    width: 0.055,
    thick: 0.009,
    gravity: 0.05,
    stiff: 0.7,
    cling: true,
    layer,
    taper: 0.5,
    segments: 6,
  },
  {
    part: "clumps" as const,
    from: [65, 0.92] as [number, number],
    to: [140, 0.9] as [number, number],
    count: 3,
    flow: { to },
    length: 0.13,
    width: 0.05,
    thick: 0.008,
    gravity: 0.05,
    stiff: 0.7,
    cling: true,
    layer: layer - 1,
    taper: 0.5,
    segments: 4,
  },
];

export const HAIR_STYLES: Record<string, HairStatement> = {
  // short crop: rows of short clumps radiating from the crown, lying on the head
  crop: {
    name: "crop",
    paint: UNDER,
    budget: B,
    parts: [
      cap({
        top: 0.009,
        front: 0.008,
        side: 0.005,
        back: 0.007,
        nape: 0.003,
        tips: [...FRONT_TIPS, NAPE_TIPS],
      }),
      {
        part: "clumps",
        from: [10, 0.25],
        to: [170, 0.25],
        count: 4,
        flow: "out",
        length: 0.07,
        width: 0.045,
        thick: 0.007,
        gravity: 0,
        stiff: 0.6,
        cling: true,
        layer: 1,
        tips: 2,
        segments: 3,
      },
      {
        part: "clumps",
        from: [20, 0.6],
        to: [160, 0.6],
        count: 4,
        flow: "out",
        length: 0.06,
        width: 0.042,
        thick: 0.006,
        gravity: 0.1,
        stiff: 0.6,
        cling: true,
        layer: 0,
        tips: 2,
        segments: 3,
      },
    ],
  },
  // short hair swept back as one mass: a drape from the front line flows back over the top and
  // thins into the cap at the crown; the sides sweep back over the ears' tops; the back falls to
  // the nape; the cap thins to nothing at the edge (no teeth), blended with scalp paint
  swept_back: {
    name: "swept_back",
    hairline: { temples: 0.016 },
    paint: { cover: 0.85, feather: [0.84, 1.16] },
    budget: B,
    tips: 0,
    parts: [
      cap({
        top: 0.011,
        front: 0.008,
        side: 0.005,
        back: 0.008,
        nape: 0.003,
        blend: [0.25, 0.9],
        feather: 0.3,
        lumps: 0.04,
      }),
      {
        part: "drape",
        root: [
          [-42, 0.84],
          [0, 0.9],
          [42, 0.84],
        ],
        flow: "back",
        length: [0.17, 0.2, 0.17],
        thick: 0.013,
        gravity: 0.03,
        stiff: 0.6,
        lift: 0.005,
        grow: 0.3,
        cling: true,
        layer: 2,
        feather: 0.25,
        mirror: false,
      },
      {
        part: "drape",
        root: [
          [58, 0.95],
          [58, 0.55],
        ],
        flow: "back",
        turn: 8,
        length: 0.12,
        thick: 0.008,
        gravity: 0.1,
        stiff: 0.5,
        cling: true,
        layer: 1,
        feather: 0.3,
      },
      {
        part: "drape",
        root: [
          [120, 0.18],
          [180, 0.15],
          [240, 0.18],
        ],
        flow: "out",
        length: 0.13,
        thick: 0.009,
        gravity: 0.2,
        stiff: 0.4,
        cling: true,
        layer: 0,
        feather: 0.2,
        mirror: false,
      },
    ],
  },
  // long hair gathered at the nape into a tail with a tie and three bones
  low_tail: {
    name: "low_tail",
    paint: UNDER,
    budget: B,
    parts: [
      cap({
        top: 0.011,
        front: 0.009,
        side: 0.008,
        back: 0.01,
        nape: 0.006,
        tips: FRONT_TIPS,
      }),
      ...gathered([180, 0.86], 2),
      {
        part: "clump",
        at: [180, 0.84],
        flow: "down",
        length: 0.24,
        width: 0.05,
        thick: 0.034,
        gravity: 0.9,
        stiff: 0.2,
        layer: 2,
        ridges: 2,
        tips: 3,
        split: 0.7,
        taper: 0.75,
        tie: 0.08,
        bones: 3,
      },
    ],
  },
  // a tail high on the crown: the hair drawn up from all round, the tail falling down the back
  high_tail: {
    name: "high_tail",
    paint: UNDER,
    budget: B,
    parts: [
      cap({
        top: 0.011,
        front: 0.009,
        side: 0.008,
        back: 0.009,
        nape: 0.005,
        tips: [...FRONT_TIPS, NAPE_TIPS],
      }),
      ...gathered([180, 0.28], 2),
      {
        part: "clumps",
        from: [120, 0.95],
        to: [175, 0.92],
        count: 2,
        flow: { to: [180, 0.3] },
        length: 0.12,
        width: 0.05,
        thick: 0.008,
        gravity: 0,
        stiff: 0.8,
        cling: true,
        layer: 1,
        taper: 0.5,
        segments: 4,
      },
      {
        part: "clump",
        at: [180, 0.26],
        flow: "back",
        lift: 0.015,
        length: 0.28,
        width: 0.05,
        thick: 0.032,
        gravity: 0.8,
        stiff: 0.35,
        layer: 3,
        ridges: 2,
        tips: 3,
        split: 0.7,
        taper: 0.75,
        tie: 0.06,
        bones: 3,
      },
    ],
  },
  // the side parting: a valley at u 35; the long side sweeps across the top, the short side
  // falls to the left ear, the back falls to the nape
  side_part: {
    name: "side_part",
    paint: { ...UNDER, parting: { u: 35, from: 0.2, to: 1, width: 5 } },
    budget: B,
    parts: [
      cap({
        top: 0.012,
        front: 0.01,
        side: 0.008,
        back: 0.01,
        nape: 0.005,
        parting: { u: 35, from: 0.2, to: 1, width: 7 },
        tips: [...FRONT_TIPS, NAPE_TIPS],
      }),
      {
        part: "clumps",
        from: [29, 0.95],
        to: [29, 0.3],
        count: 4,
        flow: { to: [-95, 0.95] },
        length: 0.17,
        width: 0.055,
        thick: 0.013,
        gravity: 0.1,
        stiff: 0.5,
        cling: true,
        lift: 0.006,
        layer: 2,
        tips: 2,
        ridges: 2,
        mirror: false,
        segments: 6,
      },
      {
        part: "clumps",
        from: [41, 0.95],
        to: [41, 0.35],
        count: 3,
        flow: { to: [100, 0.95] },
        length: 0.1,
        width: 0.05,
        thick: 0.01,
        gravity: 0.2,
        stiff: 0.5,
        cling: true,
        layer: 1,
        tips: 2,
        mirror: false,
        segments: 4,
      },
      {
        part: "clumps",
        from: [-150, 0.25],
        to: [150, 0.25],
        count: 4,
        flow: "out",
        length: 0.1,
        width: 0.055,
        thick: 0.009,
        gravity: 0.2,
        stiff: 0.4,
        cling: true,
        layer: 0,
        tips: 2,
        mirror: false,
        segments: 4,
      },
    ],
  },
  // a bun: the hair drawn back to a coiled mass at the back of the crown
  bun: {
    name: "bun",
    paint: UNDER,
    budget: B,
    parts: [
      cap({
        top: 0.01,
        front: 0.009,
        side: 0.008,
        back: 0.01,
        nape: 0.006,
        tips: [...FRONT_TIPS, NAPE_TIPS],
      }),
      ...gathered([180, 0.5], 2),
      {
        part: "clumps",
        from: [130, 0.95],
        to: [175, 0.92],
        count: 2,
        flow: { to: [180, 0.55] },
        length: 0.09,
        width: 0.05,
        thick: 0.008,
        gravity: 0,
        stiff: 0.8,
        cling: true,
        layer: 1,
        taper: 0.5,
        segments: 3,
      },
      {
        part: "mass",
        at: [180, 0.5],
        size: [0.075, 0.055, 0.065],
        out: 0.026,
        flow: "back",
        jitter: 0.06,
        segs: 7,
      },
      {
        part: "clump",
        at: [165, 0.42],
        flow: { to: [-160, 0.6] },
        length: 0.09,
        width: 0.03,
        thick: 0.02,
        gravity: 0,
        stiff: 0.6,
        layer: 4,
        lift: 0.03,
        tips: 1,
        segments: 5,
        mirror: false,
      },
    ],
  },
  // shoulder-length, loose, parted in the middle: clumps leave the parting (the outer layer), slide
  // over the skull and the ears, rest on the shoulders and part into tips of different lengths;
  // under them a layer from the back of the head fills the mass
  shoulder_loose: {
    name: "shoulder_loose",
    paint: {
      cover: 0.9,
      feather: [0.88, 1.08],
      parting: { u: 0, from: 0.1, to: 1, width: 5 },
    },
    // long hair on chains: 10 chains of 4 bones, 1,400 to 2,200 triangles
    budget: [1400, 2200],
    tips: 20,
    parts: looseLofts(0.3),
  },
  long_straight: {
    name: "long_straight",
    paint: {
      cover: 0.9,
      feather: [0.88, 1.08],
      parting: { u: 0, from: 0.1, to: 1, width: 5 },
    },
    // long hair: the reduction cannot reach 2,500 without self-crossings; stated higher
    budget: [600, 9000],
    parts: looseMass(0.4, { gravity: 0.45 }),
  },
  long_wavy: {
    name: "long_wavy",
    paint: {
      cover: 0.9,
      feather: [0.88, 1.08],
      parting: { u: 0, from: 0.1, to: 1, width: 5 },
    },
    // long hair: the reduction cannot reach 2,500 without self-crossings; stated higher
    budget: [600, 9000],
    parts: looseMass(0.38, { gravity: 0.45, wave: 0.009 }),
  },
  // short tight curls: faceted lumps over a thick cap
  curls_short: {
    name: "curls_short",
    paint: UNDER,
    budget: B,
    parts: [
      cap({
        top: 0.012,
        front: 0.01,
        side: 0.008,
        back: 0.01,
        nape: 0.004,
        lumps: 0.2,
        feather: 0.1,
      }),
      { part: "curls", size: 0.028, v: [0, 0.9] },
    ],
  },
  // coils with volume: a thick cap with large faceted lumps
  coils: {
    name: "coils",
    colour: { colour: "black", ramp: 0.06 },
    paint: UNDER,
    budget: B,
    parts: [
      cap({
        top: 0.034,
        front: 0.026,
        side: 0.028,
        back: 0.032,
        nape: 0.012,
        lumps: 0.25,
        blend: [0.4, 1],
        feather: 0.14,
      }),
      { part: "curls", size: 0.034, v: [0, 0.95] },
    ],
  },
  // two plaits of three strands, hanging down the back, the hair gathered to them
  braids: {
    name: "braids",
    paint: UNDER,
    budget: B,
    parts: [
      cap({
        top: 0.009,
        front: 0.008,
        side: 0.007,
        back: 0.009,
        nape: 0.005,
        parting: { u: 0, from: 0.05, to: 1, width: 5 },
        tips: FRONT_TIPS,
      }),
      ...gathered([150, 0.9], 1),
      {
        part: "plait",
        at: [150, 0.88],
        flow: "down",
        length: 0.26,
        width: 0.04,
        lobes: 6,
        gravity: 0.9,
        bones: 3,
      },
    ],
  },
  // shaved sides (paint) and a top mass of clumps swept back
  shaved_sides: {
    name: "shaved_sides",
    paint: { cover: 0.55, feather: [0.9, 1.06] },
    budget: B,
    parts: [
      cap({
        top: 0.016,
        front: 0.018,
        side: 0.012,
        back: 0.012,
        nape: 0.008,
        reach: 0.62,
        feather: 0.1,
        blend: [0.2, 0.6],
      }),
      {
        part: "clumps",
        from: [3, 0.62],
        to: [30, 0.55],
        count: 3,
        flow: "back",
        length: 0.16,
        width: 0.05,
        thick: 0.016,
        gravity: 0,
        stiff: 0.7,
        lift: 0.01,
        cling: true,
        layer: 1,
        tips: 2,
        ridges: 2,
        segments: 6,
      },
    ],
  },
  // a fringe: the top falls forward over the forehead, ending above the brows
  fringe: {
    name: "fringe",
    paint: UNDER,
    budget: B,
    parts: [
      cap({
        top: 0.012,
        front: 0.011,
        side: 0.01,
        back: 0.011,
        nape: 0.006,
        tips: [NAPE_TIPS],
      }),
      {
        part: "clumps",
        from: [3, 0.35],
        to: [40, 0.4],
        count: 4,
        flow: "forward",
        length: 0.12,
        width: 0.045,
        thick: 0.01,
        gravity: 0.2,
        stiff: 0.5,
        cling: true,
        layer: 2,
        tips: 2,
        segments: 5,
      },
      {
        part: "clumps",
        from: [60, 0.4],
        to: [165, 0.35],
        count: 4,
        flow: "out",
        length: 0.1,
        width: 0.055,
        thick: 0.01,
        gravity: 0.3,
        stiff: 0.4,
        cling: true,
        layer: 1,
        tips: 2,
        segments: 4,
      },
    ],
  },
  // a buzz: paint plus a thin feathered shell
  buzz: {
    name: "buzz",
    paint: { cover: 0.8, feather: [0.9, 1.06] },
    facet: 0.03,
    budget: B,
    parts: [
      cap({
        top: 0.003,
        front: 0.0028,
        side: 0.0025,
        back: 0.003,
        nape: 0.002,
        lumps: 0,
        feather: 0.08,
        tips: [...FRONT_TIPS, NAPE_TIPS].map((t) => ({
          ...t,
          length: t.length * 0.6,
        })),
      }),
    ],
  },
  // a fade: the sides and back run out in paint; a short top
  fade: {
    name: "fade",
    paint: { cover: 0.75, feather: [0.9, 1.06], fade: [0.55, 1] },
    budget: B,
    parts: [
      cap({
        top: 0.012,
        front: 0.011,
        side: 0.0025,
        back: 0.003,
        nape: 0.002,
        blend: [0.3, 0.7],
        tips: FRONT_TIPS,
      }),
      {
        part: "clumps",
        from: [5, 0.85],
        to: [40, 0.6],
        count: 3,
        flow: "back",
        length: 0.1,
        width: 0.05,
        thick: 0.008,
        gravity: 0,
        stiff: 0.6,
        cling: true,
        layer: 1,
        tips: 2,
        segments: 4,
      },
    ],
  },
  // a high receding line (an M), swept back with a low quiff, short sides: the HUD portrait in
  // the first-person target
  swept_receding: {
    name: "swept_receding",
    hairline: { front: 0.09, temples: 0.045 },
    colour: { colour: 0.82, ramp: 0.08 },
    paint: { cover: 0.8, feather: [0.86, 1.12] },
    budget: B,
    parts: [
      cap({
        top: 0.014,
        front: 0.016,
        side: 0.003,
        back: 0.007,
        nape: 0.003,
        blend: [0.3, 0.8],
        feather: 0.14,
        tips: [NAPE_TIPS],
      }),
      {
        part: "clumps",
        from: [4, 0.92],
        to: [30, 0.85],
        count: 3,
        flow: "back",
        length: 0.16,
        width: 0.05,
        thick: 0.014,
        gravity: 0,
        stiff: 0.7,
        lift: 0.01,
        cling: true,
        layer: 2,
        tips: 2,
        ridges: 2,
        segments: 6,
      },
      {
        part: "clumps",
        from: [45, 0.8],
        to: [80, 0.85],
        count: 2,
        flow: "back",
        length: 0.1,
        width: 0.04,
        thick: 0.006,
        gravity: 0.1,
        stiff: 0.5,
        cling: true,
        layer: 1,
        tips: 2,
        segments: 4,
      },
    ],
  },
  // a short grey crop with a receding line: the clerk in the target
  grey_receding: {
    name: "grey_receding",
    hairline: { front: 0.1, temples: 0.035 },
    colour: { colour: "grey", grey: 0.4 },
    paint: { cover: 0.75, feather: [0.88, 1.1] },
    budget: B,
    parts: [
      cap({
        top: 0.007,
        front: 0.006,
        side: 0.006,
        back: 0.007,
        nape: 0.004,
        tips: [NAPE_TIPS],
      }),
      {
        part: "clumps",
        from: [10, 0.3],
        to: [170, 0.3],
        count: 4,
        flow: "out",
        length: 0.06,
        width: 0.045,
        thick: 0.005,
        gravity: 0,
        stiff: 0.6,
        cling: true,
        layer: 1,
        tips: 2,
        segments: 3,
      },
    ],
  },
};

/** The moustache wings: from under the nose, swept out and down to the mouth corners. */
const wings = (
  thick: number,
  to: [number, "lip" | "mouth" | "chin"] = [26, "lip"],
) => ({
  part: "clump" as const,
  on: "jaw" as const,
  at: [7, "nose"] as [number, "nose"],
  flow: { to },
  length: 0.032,
  width: 0.017,
  thick,
  stiff: 0.6,
  taper: 0.6,
  cling: true,
  gravity: 0.2,
  segments: 4,
});

/**
 * A moustache grown as a mass: a drape from under the nose over the upper lip, short in the
 * middle (the lip stays clear) and longer at the corners, thin to nothing at its ends.
 */
const MOUSTACHE = (thick: number, corner = 0.02): HairPart => ({
  part: "drape",
  on: "jaw",
  root: [
    [-14, "nose"],
    [0, "nose"],
    [14, "nose"],
  ],
  toward: [
    [-19, "chin"],
    [0, "mouth"],
    [19, "chin"],
  ],
  length: [corner, 0.006, corner],
  grow: 0.5,
  thick,
  gravity: 0.2,
  stiff: 0.6,
  cling: true,
  layer: 0,
  feather: 0.3,
  mirror: false,
});

/**
 * Beards on the jaw coordinate, from stubble (paint and a skin-thin shell) to a full beard
 * (growing thickness, feathered cheek and neck lines, clumps pointing down and forward).
 * Paint each with paintBeard(f, skin, beard, beard.statement.paint).
 */
export const BEARDS: Record<string, HairStatement> = {
  stubble: {
    name: "stubble",
    kind: "beard",
    paint: { cover: 0.5 },
    budget: [100, 2500],
    parts: [
      {
        part: "patch",
        a: [-80, 80],
        top: ["lip", "cheek"],
        bottom: "under",
        thick: 0.0008,
        mouth: 22,
        feather: 0.3,
      },
    ],
  },
  short_beard: {
    name: "short_beard",
    kind: "beard",
    paint: { cover: 0.65 },
    budget: [300, 2500],
    parts: [
      {
        part: "patch",
        a: [-80, 80],
        top: ["lip", "cheek"],
        bottom: "under",
        thick: 0.004,
        front: 0.006,
        mouth: 22,
        feather: 0.4,
      },
      wings(0.004),
    ],
  },
  // a full beard grown as one mass: a patch that thins to nothing at the cheek line, the neck and
  // the ends (painted stubble past it), a drape along the jaw that hangs under the chin and parts
  // into three broad clumps, a moustache drape over the upper lip with the mouth left clear
  full_beard: {
    name: "full_beard",
    kind: "beard",
    paint: { cover: 0.75 },
    budget: [400, 2500],
    tips: 1,
    parts: [
      {
        part: "patch",
        a: [-82, 82],
        top: ["lip", "cheek"],
        bottom: "under",
        thick: 0.007,
        front: 0.009,
        mouth: 22,
        feather: 0.3,
      },
      {
        part: "drape",
        on: "jaw",
        root: [
          [-55, "lip"],
          [0, "lip"],
          [55, "lip"],
        ],
        flow: "down",
        length: [0.03, 0.055, 0.03],
        thick: 0.012,
        gravity: 0.4,
        stiff: 0.3,
        grow: 0.5,
        layer: 1,
        ends: 1,
        notch: 0.35,
        feather: 0.3,
        mirror: false,
      },
      MOUSTACHE(0.009, 0.034),
    ],
  },
  // a moustache on its own: two wings, the lip visible
  moustache: {
    name: "moustache",
    kind: "beard",
    paint: { cover: 0.4 },
    budget: [100, 2500],
    parts: [
      {
        part: "patch",
        a: [-30, 30],
        top: "nose",
        bottom: "mouth",
        thick: 0.0008,
        feather: 0.4,
      },
      wings(0.007),
    ],
  },
  // a handlebar: the wings run past the mouth corners and turn up
  handlebar: {
    name: "handlebar",
    kind: "beard",
    paint: { cover: 0.4 },
    budget: [100, 2500],
    parts: [
      {
        part: "patch",
        a: [-30, 30],
        top: "nose",
        bottom: "mouth",
        thick: 0.0008,
        feather: 0.4,
      },
      {
        ...wings(0.007, [40, "mouth"]),
        length: 0.05,
        curl: -22,
        cling: false,
        gravity: 0,
        tips: 1,
      },
    ],
  },
  // a goatee in one piece: the moustache wings joined to a chin beard round the mouth
  goatee: {
    name: "goatee",
    kind: "beard",
    paint: { cover: 0.6 },
    budget: [200, 2500],
    parts: [
      {
        part: "patch",
        a: [-26, 26],
        top: "nose",
        bottom: "under",
        thick: 0.006,
        front: 0.011,
        mouth: 20,
        feather: 0.35,
      },
      wings(0.006, [24, "mouth"]),
      {
        part: "clumps",
        on: "jaw",
        from: [4, "chin"],
        to: [16, "chin"],
        count: 2,
        flow: [0, -1, 0.5],
        length: 0.025,
        width: 0.028,
        thick: 0.009,
        gravity: 0.3,
        stiff: 0.5,
        tips: 1,
        taper: 0.5,
        layer: 1,
        segments: 3,
      },
    ],
  },
};
