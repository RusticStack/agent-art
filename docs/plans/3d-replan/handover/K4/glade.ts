// K4 use run (not product code): the practice glade pieces and the targets as toolset
// statements. Game frame: metres, +Y up, the shooter at +Z looking toward -Z (so targets show
// their +Z face; painted marks go on both faces); hanging targets have their origin at the rope top.
import { Prop, jit } from "./kit.ts";
import type { V2, V3 } from "./kit.ts";
import type { Piece } from "./village.ts";

const D = Math.PI / 180;
const POTC = 0;
const OCHRE = "#b8702e",
  CHAR = "#26211c",
  RED = "#8e3a24";

/** A painted disc (a fill inside a sphere round a point: both faces of a thin disc). */
const disc = (
  p: Prop,
  slot: string,
  id: string,
  at: V3,
  r: number,
  colour: string,
  zf = 0.04,
) =>
  p.layer(slot, {
    id,
    kind: "fill",
    // the sphere round the centre meets each face (zf off the middle) in a circle of radius r
    mask: { near: { point: at, radius: Math.hypot(r, zf) }, soft: 0.004 },
    colour,
    roughness: 0.8,
  });
/** A painted band across an axis (a fill between two heights). */
export const band = (
  p: Prop,
  slot: string,
  id: string,
  axis: "x" | "y" | "z",
  from: number,
  to: number,
  colour: string,
  on?: string[],
) =>
  p.layer(slot, {
    id,
    kind: "fill",
    ...(on ? { on: { body: on } } : {}),
    mask: { height: { axis, from, to }, soft: 0.006 },
    colour,
    roughness: 0.8,
  });

/**
 * Shards that form the whole: the body intersected with `n` sectors round its vertical axis,
 * each sector's sides broken in a zigzag (the same zigzag on both neighbours, so they close).
 * They get a map set of their own (`<slot>_shards`): stacked on the whole, a shared bake would
 * darken both.
 */
function shards(
  p: Prop,
  whole: string,
  slot: string,
  n: number,
  y: [number, number],
  rMax: number,
  seed: number,
): string[] {
  const ids: string[] = [];
  // one zigzag per sector side, shared by the two sectors it parts
  const sides: V2[][] = [];
  for (let s = 0; s < n; s++) {
    const a = (s / n) * 360 + 20;
    const line: V2[] = [];
    for (let q = 1; q <= 2; q++) {
      const r = (q / 2) * rMax;
      const aa = a + 9 * jit(seed + s * 7 + q) * (q % 2 ? 1 : -1);
      line.push([r * Math.cos(aa * D), -r * Math.sin(aa * D)]);
    }
    sides.push(line);
  }
  for (let s = 0; s < n; s++) {
    const a1 = ((s + 1) / n) * 360 + 20;
    const a0 = (s / n) * 360 + 20;
    const pts: V2[] = [[0, 0], ...sides[s]!];
    for (let q = 1; q < 2; q++) {
      const aa = a0 + ((a1 - a0) * q) / 2;
      pts.push([rMax * Math.cos(aa * D), -rMax * Math.sin(aa * D)]);
    }
    pts.push(...[...sides[(s + 1) % n]!].reverse());
    const cut = `${whole}_cut${s}`;
    p.tool(cut, "profile", {
      outline: {
        start: pts[0],
        segments: pts.slice(1).map((q) => ({ to: q })),
        close: true,
      },
      plane: "top",
      width: y[1] - y[0],
      centre: (y[0] + y[1]) / 2,
      across: "flat",
    });
    const id = `shard_${s + 1}`;
    p.derived(id, "intersect", slot, [whole, cut]);
    p.set.set(id, `${slot}_shards`);
    ids.push(id);
  }
  return ids;
}

// ---------------------------------------------------------------- clay_pot
/** A round fired pot on a stake stub; the six shards together are the same pot. */
export function clayPot(): Piece {
  const p = new Prop("clay_pot");
  const st: [number, number][] = [
    [0, 0.06],
    [0.03, 0.13],
    [0.13, 0.165],
    [0.24, 0.112],
    [0.295, 0.088],
    [0.315, 0.1],
  ];
  // nine flats round: the faceted look, and few triangles for the whole and its six shards
  p.turned("potbody", "clay", [0, 0.085, 0], [0, 0.4, 0], st, 9);
  p.unbody("potbody");
  // the hollow: 8 mm in from the outside, from the floor up through the mouth (a shell of 7 mm
  // was refused: "the wall meets itself or a face is too curved for it")
  p.turned(
    "pothollow",
    "clay",
    [0, 0.115, 0],
    [0, 0.45, 0],
    [
      [0, 0.07],
      [0.1, 0.152],
      [0.21, 0.1],
      [0.265, 0.078],
      [0.34, 0.078],
    ],
    9,
  );
  p.unbody("pothollow");
  p.derived("pot", "cut", "clay", ["potbody", "pothollow"]);
  const sh = shards(p, "pot", "clay", 6, [0.07, 0.42], 0.2, 5);
  p.pole("stake", "pole_wood", [0, -0.1, 0], [0, 0.12, 0], 0.03, 0.022, {
    facets: 6,
  });
  // a dark slip band round the shoulder and soot low on the belly
  for (const s of ["clay"]) {
    band(p, s, "slip", "y", 0.3, 0.345, "#5f2f1c");
    p.layer(s, {
      id: "soot",
      kind: "fill",
      mask: { height: { axis: "y", from: 0.06, to: 0.16 }, soft: 0.04 },
      colour: "#3b2a22",
      opacity: 0.45,
    });
  }
  return {
    prop: p,
    budget: 600,
    opts: {
      meshTol: 0.01,
      meshAng: 1.0,
      nodes: [
        { name: "pot", bodies: ["pot"], pivot: [0, 0.085, 0] },
        ...sh.map((s) => ({
          name: s,
          bodies: [s],
          pivot: [0, 0.085, 0] as V3,
        })),
      ],
    },
    shots: [
      { label: "whole pot (shards stacked in it)", view: { az: 30, el: 20 } },
      { label: "from above", view: { az: 10, el: 60 } },
      { label: "low", view: { az: -60, el: -10 } },
    ],
  };
}

// ---------------------------------------------------------------- gourd
/** A dried bottle gourd hung on a cord; four shards form the same gourd. */
export function gourd(): Piece {
  const p = new Prop("gourd");
  // origin at the cord's top; the gourd's foot 0.4 m below
  const y0 = -0.4;
  p.turned(
    "gourdbody",
    "clay",
    [0, y0, 0],
    [0, y0 + 0.27, 0],
    [
      [0, 0.04],
      [0.03, 0.105],
      [0.09, 0.12],
      [0.15, 0.075],
      [0.19, 0.05],
      [0.24, 0.035],
      [0.27, 0.02],
    ],
    8,
  );
  const sh = shards(
    p,
    "gourdbody",
    "clay",
    4,
    [y0 - 0.01, y0 + 0.28],
    0.15,
    21,
  );
  p.rope(
    "cord",
    [
      [0, 0, 0],
      [0, y0 + 0.25, 0],
    ],
    0.006,
  );
  p.lash("lashNeck", [0, y0 + 0.245, 0], [0, 1, 0], 0.025, 0.03, 6);
  // tan body, dark neck
  band(p, "clay", "neck", "y", y0 + 0.16, y0 + 0.3, "#4a3524");
  p.layer("clay", {
    id: "spots",
    kind: "pattern",
    opacity: 0.35,
    pattern: {
      type: "camo",
      scale_mm: 20,
      colours: ["#a98a52", "#8a6d3c"],
      seed: 4,
    },
    colour: "#c4a468",
  });
  return {
    prop: p,
    budget: 400,
    opts: {
      meshTol: 0.01,
      meshAng: 1.0,
      nodes: [
        { name: "cord", bodies: ["cord", "lashNeck"], pivot: [0, 0, 0] },
        { name: "gourd", bodies: ["gourdbody"], pivot: [0, 0, 0] },
        ...sh.map((s) => ({ name: s, bodies: [s], pivot: [0, 0, 0] as V3 })),
      ],
    },
    shots: [
      { label: "hanging", view: { az: 30, el: 10 } },
      {
        label: "close",
        view: { az: -40, el: 25 },
        box: [
          [-0.13, -0.42, -0.13],
          [0.13, -0.1, 0.13],
        ],
      },
    ],
  };
}

// ---------------------------------------------------------------- woven_round
/** A woven disc 0.6 m on a rope: ochre ring, charcoal centre on both faces; pivot at the rope top. */
export function wovenRound(): Piece {
  const p = new Prop("woven_round");
  const c: V3 = [0, -0.9, 0];
  // the disc: a turned body across z, a cane hoop at the rim
  p.turned(
    "disc",
    "weave",
    [0, c[1], -0.03],
    [0, c[1], 0.03],
    [
      [0, 0.27],
      [0.03, 0.285],
      [0.06, 0.27],
    ],
    20,
  );
  p.turned(
    "hoop",
    "rope",
    [0, c[1], -0.04],
    [0, c[1], 0.04],
    [
      [0, 0.29],
      [0.04, 0.305],
      [0.08, 0.29],
    ],
    20,
    { bore: { r: 0.275 } },
  );
  p.rope(
    "rope",
    [
      [0, 0, 0],
      [0, c[1] + 0.29, 0],
    ],
    0.008,
  );
  p.lash("lashTop", [0, c[1] + 0.3, 0], [0, 0, 1], 0.01, 0.06, 6);
  disc(p, "weave", "ring", c, 0.2, OCHRE, 0.03);
  disc(p, "weave", "ringin", c, 0.135, "#c49a5c", 0.03);
  disc(p, "weave", "centre", c, 0.065, CHAR, 0.03);
  return {
    prop: p,
    budget: 500,
    opts: {
      nodes: [
        { name: "rope", bodies: ["rope"], pivot: [0, 0, 0] },
        {
          name: "round",
          bodies: ["disc", "hoop", "lashTop"],
          pivot: [0, 0, 0],
        },
      ],
    },
    shots: [
      { label: "from the shooter", view: { az: 0, el: 5 } },
      { label: "three-quarter", view: { az: 40, el: 15 } },
      {
        label: "close: weave and ring",
        view: { az: 10, el: 10 },
        box: [
          [-0.15, -1.05, -0.05],
          [0.15, -0.75, 0.05],
        ],
      },
    ],
  };
}

// ---------------------------------------------------------------- wooden_round
/** A log slice 0.45 m on a rope: end grain, bark rim, painted rings; pivot at the rope top. */
export function woodenRound(): Piece {
  const p = new Prop("wooden_round");
  const c: V3 = [0, -0.775, 0];
  p.turned(
    "slice",
    "carved_wood",
    [0, c[1], -0.045],
    [0, c[1], 0.045],
    [
      [0, 0.2],
      [0.09, 0.2],
    ],
    16,
  );
  p.turned(
    "bark",
    "bark",
    [0, c[1], -0.05],
    [0, c[1], 0.05],
    [
      [0, 0.222],
      [0.1, 0.225],
    ],
    16,
    {
      bore: { r: 0.199 },
    },
  );
  p.rope(
    "rope",
    [
      [0, 0, 0],
      [0, c[1] + 0.21, 0],
    ],
    0.008,
  );
  p.peg("pegTop", [0, c[1] + 0.24, 0.0], [0, c[1] + 0.18, 0.0], 0.012);
  disc(p, "carved_wood", "ring1", c, 0.17, RED, 0.045);
  disc(p, "carved_wood", "ring1in", c, 0.13, "#9a7a55", 0.045);
  disc(p, "carved_wood", "ring2", c, 0.085, OCHRE, 0.045);
  disc(p, "carved_wood", "centre", c, 0.04, CHAR, 0.045);
  return {
    prop: p,
    budget: 300,
    opts: {
      nodes: [
        { name: "rope", bodies: ["rope"], pivot: [0, 0, 0] },
        {
          name: "round",
          bodies: ["slice", "bark", "pegTop"],
          pivot: [0, 0, 0],
        },
      ],
    },
    shots: [
      { label: "from the shooter", view: { az: 0, el: 5 } },
      { label: "three-quarter", view: { az: 45, el: 20 } },
      {
        label: "close: bark rim",
        view: { az: 60, el: 10 },
        box: [
          [-0.25, -1.0, -0.06],
          [0.25, -0.55, 0.06],
        ],
      },
    ],
  };
}

// ---------------------------------------------------------------- straw_figure
/** A bound straw figure (torso, head, arms; no face) on a stake; the figure pivots at the stake foot. */
export function strawFigure(): Piece {
  const p = new Prop("straw_figure");
  p.pole("stake", "pole_wood", [0, -0.15, 0], [0, 1.45, 0], 0.035, 0.03, {
    facets: 6,
  });
  // torso: a bundle wider at the chest, bound at waist and neck
  p.turned(
    "torso",
    "straw",
    [0, 0.62, 0],
    [0, 1.42, 0],
    [
      [0, 0.1],
      [0.08, 0.13],
      [0.3, 0.12],
      [0.36, 0.1],
      [0.62, 0.16],
      [0.76, 0.12],
      [0.8, 0.06],
    ],
    8,
  );
  p.turned(
    "head",
    "straw",
    [0, 1.43, 0],
    [0, 1.8, 0],
    [
      [0, 0.05],
      [0.06, 0.1],
      [0.2, 0.11],
      [0.32, 0.07],
      [0.37, 0.02],
    ],
    8,
  );
  p.turned(
    "arms",
    "straw",
    [-0.3, 1.25, 0],
    [0.3, 1.25, 0],
    [
      [0, 0.035],
      [0.04, 0.05],
      [0.3, 0.06],
      [0.56, 0.05],
      [0.6, 0.035],
    ],
    6,
  );
  p.lash("lashWaist", [0, 0.98, 0], [0, 1, 0], 0.1, 0.05);
  p.lash("lashNeck", [0, 1.44, 0], [0, 1, 0], 0.06, 0.05);
  p.lash("lashWristL", [-0.25, 1.25, 0], [1, 0, 0], 0.045, 0.04, 6);
  p.lash("lashWristR", [0.25, 1.25, 0], [1, 0, 0], 0.045, 0.04, 6);
  p.lash("lashFoot", [0, 0.66, 0], [0, 1, 0], 0.11, 0.05);
  return {
    prop: p,
    budget: 800,
    opts: {
      nodes: [
        { name: "stake", bodies: ["stake"], pivot: [0, 0, 0] },
        {
          name: "figure",
          bodies: p.bodies.filter((b) => b !== "stake"),
          pivot: [0, 0, 0],
          axis: [1, 0, 0],
          motion: "turn",
        },
      ],
    },
    shots: [
      { label: "from the shooter", view: { az: 0, el: 5 } },
      { label: "three-quarter", view: { az: 40, el: 15 } },
      { label: "back", view: { az: 180, el: 10 } },
      {
        label: "close: bound neck and arm",
        view: { az: 25, el: 10 },
        box: [
          [-0.32, 1.1, -0.15],
          [0.12, 1.65, 0.15],
        ],
      },
    ],
  };
}

// ---------------------------------------------------------------- swing_log
/** A debarked log on two ropes 7 m long; origin and pivot at the rope tops. */
export function swingLog(): Piece {
  const p = new Prop("swing_log");
  const y = -7;
  p.pole("log", "pole_wood", [-1.2, y, 0], [1.2, y + 0.02, 0], 0.21, 0.19, {
    facets: 9,
    mid: [[0.5, 0.215]],
    ends: { chamfer_a: 0.03 },
  });
  for (const x of [-0.85, 0.85]) {
    const s = x < 0 ? "L" : "R";
    p.rope(
      `rope${s}`,
      [
        [x, 0, 0],
        [x, y + 0.2, 0],
      ],
      0.016,
    );
    p.lash(`lash${s}`, [x, y + 0.005, 0], [1, 0, 0], 0.205, 0.09, 9);
  }
  band(p, "pole_wood", "ringband", "x", -0.18, 0.18, OCHRE, ["log"]);
  band(p, "pole_wood", "ringline", "x", -0.04, 0.04, CHAR, ["log"]);
  return {
    prop: p,
    budget: 800,
    opts: {
      nodes: [
        {
          name: "ropes",
          bodies: ["ropeL", "ropeR"],
          pivot: [0, 0, 0],
          axis: [0, 0, 1],
          motion: "turn",
        },
        {
          name: "log",
          bodies: ["log", "lashL", "lashR"],
          pivot: [0, 0, 0],
          axis: [0, 0, 1],
          motion: "turn",
        },
      ],
    },
    shots: [
      { label: "whole (7 m ropes)", view: { az: 10, el: 5 } },
      {
        label: "log, from the shooter",
        view: { az: 0, el: 10 },
        box: [
          [-1.3, -7.3, -0.3],
          [1.3, -6.5, 0.3],
        ],
      },
      {
        label: "log end and rope wrap",
        view: { az: 50, el: 20 },
        box: [
          [0.6, -7.3, -0.3],
          [1.3, -6.6, 0.3],
        ],
      },
    ],
  };
}

// ---------------------------------------------------------------- carved_post
/** A log post with carved bands and rings (no faces, no symbols), ochre and charcoal rubbed in. */
export function carvedPost(): Piece {
  const p = new Prop("carved_post");
  const st: [number, number][] = [
    [0, 0.2],
    [0.2, 0.21],
    [0.5, 0.2],
    [0.5, 0.17],
    [0.58, 0.17],
    [0.58, 0.215],
    [0.74, 0.215],
    [0.74, 0.17],
    [0.82, 0.17],
    [0.82, 0.2],
    [1.12, 0.195],
    [1.12, 0.165],
    [1.2, 0.165],
    [1.2, 0.205],
    [1.32, 0.205],
    [1.32, 0.165],
    [1.4, 0.165],
    [1.4, 0.19],
    [1.62, 0.18],
    [1.72, 0.12],
    [1.8, 0.05],
  ];
  // stations are heights from the foot, 0.12 m below the soil; the top at 1.8 m
  p.turned(
    "post",
    "carved_wood",
    [0, -0.12, 0],
    [0, 1.8, 0],
    st.map(([a, r]) => [a * (1.92 / 1.8), r]),
    11,
  );
  band(p, "carved_wood", "g1", "y", 0.38, 0.46, OCHRE);
  band(p, "carved_wood", "g2", "y", 0.7, 0.78, CHAR);
  band(p, "carved_wood", "g3", "y", 1.0, 1.08, OCHRE);
  band(p, "carved_wood", "g4", "y", 1.2, 1.28, CHAR);
  band(p, "carved_wood", "top", "y", 1.55, 1.7, RED);
  return {
    prop: p,
    budget: 1200,
    opts: {},
    shots: [
      { label: "from the shooter", view: { az: 0, el: 8 } },
      { label: "three-quarter", view: { az: 50, el: 20 } },
      {
        label: "close: carved bands",
        view: { az: 20, el: 10 },
        box: [
          [-0.25, 0.3, -0.25],
          [0.25, 0.9, 0.25],
        ],
      },
    ],
  };
}

// ---------------------------------------------------------------- notched_pole
/** A peeled distance pole: notches cut and rubbed with charcoal, a strip of hide at the top. */
export function notchedPole(): Piece {
  const p = new Prop("notched_pole");
  // eight notches from 1.05 m up (one per 10 m up to 80 m: the four poles share one file)
  const st: [number, number][] = [
    [0, 0.1],
    [1.1, 0.095],
  ];
  for (let k = 0; k < 8; k++) {
    const a = 1.15 + k * 0.1;
    st.push([a, 0.093], [a + 0.025, 0.07], [a + 0.05, 0.093]);
  }
  st.push([2.0, 0.09], [2.3, 0.085]);
  p.turned("pole", "pole_wood", [0, -0.1, 0], [0, 2.2, 0], st, 5);
  p.slab(
    "hide",
    "hide",
    "front",
    [
      [0.09, 2.08],
      [0.2, 2.06],
      [0.22, 1.74],
      [0.17, 1.76],
      [0.13, 1.7],
      [0.09, 1.98],
    ],
    0.012,
    0,
    { dir: [0, 1, 0] },
  );
  p.lash("lashHide", [0, 2.05, 0], [0, 1, 0], 0.088, 0.06);
  p.layer("pole_wood", {
    id: "charcoal",
    kind: "fill",
    mask: { curvature: [-1, -0.15], soft: 0.1 },
    on: { body: "pole" },
    colour: CHAR,
    opacity: 0.85,
  });
  return {
    prop: p,
    budget: 200,
    opts: {},
    shots: [
      { label: "from the lane", view: { az: 90, el: 5 } },
      { label: "three-quarter", view: { az: 40, el: 15 } },
      {
        label: "close: notches and hide",
        view: { az: 30, el: 10 },
        box: [
          [-0.15, 1.1, -0.15],
          [0.25, 2.2, 0.15],
        ],
      },
    ],
  };
}

// ---------------------------------------------------------------- painted_stone
/** A rounded stone with ochre bands (three: 10, 25, 50 m read by count; one file for four stones). */
export function paintedStone(): Piece {
  const p = new Prop("painted_stone");
  p.raw(
    "stone",
    "body",
    "stone",
    {
      along: "x",
      smooth: true,
      stations: [
        {
          at: -0.3,
          name: "a",
          section: { rect: [0.2, 0.16], centre: [0, 0.07] },
        },
        {
          at: -0.2,
          name: "b",
          section: { rect: [0.36, 0.3], centre: [0, 0.15] },
        },
        {
          at: 0.05,
          name: "c",
          section: { rect: [0.5, 0.44], centre: [0.02, 0.2] },
        },
        {
          at: 0.22,
          name: "d",
          section: { rect: [0.32, 0.26], centre: [0.03, 0.13] },
        },
        {
          at: 0.3,
          name: "e",
          section: { rect: [0.22, 0.14], centre: [0, 0.07] },
        },
      ],
    },
    true,
  );
  for (const [k, x] of [-0.13, 0.0, 0.13].entries())
    band(p, "stone", `b${k}`, "x", x - 0.018, x + 0.018, OCHRE);
  p.layer("stone", {
    id: "mosscap",
    kind: "fill",
    mask: { height: { axis: "y", from: 0.36, to: 0.5 }, soft: 0.04 },
    colour: "#4f6232",
    opacity: 0.35,
  });
  return {
    prop: p,
    budget: 200,
    opts: { meshTol: 0.01, meshAng: 0.7 },
    shots: [
      { label: "from the lane", view: { az: -90, el: 15 } },
      { label: "three-quarter", view: { az: 40, el: 30 } },
      { label: "low", view: { az: 0, el: 5 } },
    ],
  };
}

// ---------------------------------------------------------------- log_rest
/** A split log, adzed flat on top, on two forked stakes; 2.2 m along x. */
export function logRest(): Piece {
  const p = new Prop("log_rest");
  p.pole(
    "logwhole",
    "pole_wood",
    [-1.1, 0.88, 0],
    [1.1, 0.885, 0],
    0.16,
    0.15,
    { facets: 9 },
  );
  p.unbody("logwhole");
  p.tool("adze", "profile", {
    outline: {
      start: [-1.2, 0.98],
      segments: [{ to: [1.2, 0.98] }, { to: [1.2, 1.3] }, { to: [-1.2, 1.3] }],
      close: true,
    },
    plane: "front",
    width: 0.6,
    centre: 0,
    across: "flat",
  });
  p.derived("log", "cut", "pole_wood", ["logwhole", "adze"]);
  p.dir.set("log", [1, 0, 0]);
  p.smooth.add("log");
  for (const x of [-0.8, 0.8]) {
    const s = x < 0 ? "L" : "R";
    p.pole(`stake${s}`, "pole_wood", [x, -0.12, 0], [x, 0.74, 0], 0.05, 0.045, {
      facets: 7,
    });
    p.pole(
      `forkA${s}`,
      "pole_wood",
      [x, 0.7, 0],
      [x, 0.93, -0.24],
      0.035,
      0.028,
      { facets: 6 },
    );
    p.pole(
      `forkB${s}`,
      "pole_wood",
      [x, 0.7, 0],
      [x, 0.93, 0.24],
      0.035,
      0.028,
      { facets: 6 },
    );
    p.lash(`lash${s}`, [x, 0.7, 0], [0, 1, 0], 0.05, 0.07, 6);
  }
  // polished by use: a smoother, lighter middle on the flat top
  p.layer("pole_wood", {
    id: "polish",
    kind: "fill",
    on: { body: "log" },
    mask: { height: { axis: "y", from: 0.95, to: 1.0 } },
    colour: "#a8936c",
    roughness: 0.5,
    opacity: 0.35,
  });
  return {
    prop: p,
    budget: 600,
    opts: {},
    shots: [
      { label: "from the shooter's side", view: { az: 180, el: 25 } },
      { label: "three-quarter", view: { az: 140, el: 30 } },
      { label: "end", view: { az: 90, el: 10 } },
      {
        label: "close: fork and lashing",
        view: { az: 120, el: 15 },
        box: [
          [0.6, 0.55, -0.25],
          [1.0, 1.05, 0.25],
        ],
      },
    ],
  };
}

// ---------------------------------------------------------------- hanging_frame
/** Two A-frames of lashed poles and a cross pole between them, three rope hangers. 4 m wide. */
export function hangingFrame(): Piece {
  const p = new Prop("hanging_frame");
  for (const x of [-1.8, 1.8]) {
    const s = x < 0 ? "L" : "R";
    p.pole(
      `legA${s}`,
      "pole_wood",
      [x, -0.15, -0.8],
      [x, 3.15, 0.08],
      0.065,
      0.05,
      { facets: 7 },
    );
    p.pole(
      `legB${s}`,
      "pole_wood",
      [x, -0.15, 0.8],
      [x, 3.15, -0.08],
      0.065,
      0.05,
      { facets: 7 },
    );
    p.lash(`lashTop${s}`, [x, 2.9, 0], [1, 0, 0], 0.1, 0.14);
    p.pole(
      `tie${s}`,
      "pole_wood",
      [x, 0.9, -0.62],
      [x, 0.9, 0.62],
      0.035,
      0.032,
      { facets: 6 },
    );
  }
  p.pole("cross", "pole_wood", [-2.0, 3.02, 0], [2.0, 3.0, 0], 0.06, 0.055, {
    facets: 7,
    mid: [[0.5, 0.062]],
  });
  for (const x of [-0.9, 0, 0.9])
    p.rope(
      `hanger${x}`.replace(".", "_").replace("-", "m"),
      [
        [x, 2.96, 0],
        [x, 2.2, 0],
      ],
      0.009,
    );
  return {
    prop: p,
    budget: 800,
    opts: {},
    shots: [
      { label: "from the shooter", view: { az: 0, el: 8 } },
      { label: "three-quarter", view: { az: 35, el: 20 } },
      {
        label: "close: lashed apex",
        view: { az: 50, el: 15 },
        box: [
          [1.5, 2.6, -0.35],
          [2.1, 3.3, 0.35],
        ],
      },
    ],
  };
}

export const GLADE: Record<string, () => Piece> = {
  woven_round: wovenRound,
  wooden_round: woodenRound,
  clay_pot: clayPot,
  hanging_frame: hangingFrame,
  log_rest: logRest,
  straw_figure: strawFigure,
  swing_log: swingLog,
  carved_post: carvedPost,
  gourd,
  notched_pole: notchedPole,
  painted_stone: paintedStone,
};
