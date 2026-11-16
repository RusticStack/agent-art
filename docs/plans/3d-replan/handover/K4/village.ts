// K4 use run (not product code): the tree village pieces as toolset statements. Game frame:
// metres, +Y up, front -Z; each piece's origin as the kit list's joining rules state it.
import { Prop, jit, lerp } from "./kit.ts";
import type { MakeOptions, Shot, V2, V3 } from "./kit.ts";
import { band } from "./glade.ts";

export interface Piece {
  prop: Prop;
  opts: Omit<MakeOptions, "out">;
  shots: Shot[];
  /** The list's triangle budget. */
  budget: number;
}

const D = Math.PI / 180;
const polar = (r: number, deg: number, y: number): V3 => [
  r * Math.cos(deg * D),
  y,
  r * Math.sin(deg * D),
];
/** A point of the top plane's outline (x = +X, y = -Z) from a world x, z. */
const T = (x: number, z: number): V2 => [x, -z];
const dark = "#3a3024";

/** Peg heads and nail-free wooden pins drawn as dabs on a slot's texture. */
const pegDabs = (p: Prop, slot: string, pts: V3[], r = 0.018) =>
  pts.forEach((at, k) =>
    p.layer(slot, {
      id: `peg${k}`,
      kind: "paint",
      at: { point: at },
      radius: r,
      hardness: 0.7,
      colour: dark,
      roughness: 0.85,
    }),
  );

// ---------------------------------------------------------------- trunk_deck
/**
 * 45 degrees of a deck ring: inner edge at radius 1, outer at 4.5 (3.2 m deep along z as the
 * list's size), planks as straight split boards across two radial log joists, the joist ends
 * standing out under the outer edge, a rim log lashed across the joist ends.
 */
export function trunkDeck(R0 = 1.0, R1 = 4.5): Piece {
  const p = new Prop("trunk_deck");
  const TH = 0.06;
  // planks: chord boards between radii, 0.025 gaps, each a little uneven
  const n = 12;
  const pitch = (R1 - R0) / n;
  for (let k = 0; k < n; k++) {
    const ra = R0 + k * pitch + 0.012,
      rb = R0 + (k + 1) * pitch - 0.012;
    const w = (s: number) => 0.012 * jit(k * 7 + s);
    const a0 = 0.6 + 0.4 * jit(k * 3),
      a1 = 44.4 + 0.4 * jit(k * 5);
    const c = (r: number, deg: number) => polar(r, deg, 0);
    const P = [
      c(ra + w(1), a0),
      c(rb + w(2), a0),
      c(rb + w(3), (a0 + a1) / 2),
      c(rb + w(4), a1),
      c(ra + w(5), a1),
      c(ra + w(6), (a0 + a1) / 2),
    ];
    const thick = TH + 0.006 * jit(k * 11);
    p.slab(
      `plank${k}`,
      "planks",
      "top",
      P.map((q) => T(q[0], q[2])),
      thick,
      -thick / 2 + 0.004 * jit(k * 13),
      { chamfer: 0.008, dir: [-Math.sin(22.5 * D), 0, Math.cos(22.5 * D)] },
    );
  }
  // joists: round logs, radial, under the boards, their ends past the outer edge
  const JR = 0.09;
  const joists = [7, 38];
  joists.forEach((deg, i) => {
    p.pole(
      `joist${i}`,
      "pole_wood",
      polar(R0 - 0.08, deg, -TH - JR + 0.01),
      polar(R1 + 0.28, deg, -TH - JR + 0.01),
      JR,
      JR * 0.9,
      { facets: 7 },
    );
  });
  // a rim log across the joist ends, under the outer edge, lashed at each joist
  const rimR = R1 + 0.12;
  const ry = -TH - 2 * JR - 0.03;
  p.pole(
    "rim",
    "pole_wood",
    polar(rimR, 1, ry),
    polar(rimR, 44, ry),
    0.07,
    0.065,
    { facets: 7 },
  );
  // each lashing wraps the rim where a joist rests on it (the rim's own axis)
  const ra = polar(rimR, 1, ry),
    rb = polar(rimR, 44, ry);
  joists.forEach((deg, i) => {
    const t = (deg - 1) / 43;
    p.lash(
      `lash${i}`,
      lerp(ra, rb, t),
      [rb[0] - ra[0], 0, rb[2] - ra[2]],
      0.068,
      0.24,
    );
  });
  // wooden pins where each board crosses a joist
  const pins: V3[] = [];
  for (let k = 0; k < n; k++)
    for (const deg of joists)
      pins.push(polar(R0 + (k + 0.5) * pitch, deg, 0.002));
  pegDabs(p, "planks", pins);
  // moss in the gaps and on the shaded rim (a soft green dusting low on every body)
  p.layer("planks", {
    id: "gapmoss",
    kind: "fill",
    mask: { curvature: [-1, -0.2], soft: 0.15 },
    colour: "#55623a",
    opacity: 0.7,
  });
  const box = (a: V3, b: V3): [V3, V3] => [a, b];
  return {
    prop: p,
    budget: 1200,
    opts: {
      nodes: [
        {
          name: "deck",
          bodies: p.bodies.filter((b) => b.startsWith("plank")),
          pivot: [0, 0, 0],
        },
        {
          name: "joists",
          bodies: p.bodies.filter((b) => !b.startsWith("plank")),
          pivot: [0, 0, 0],
        },
      ],
    },
    shots: [
      { label: "from above, outer side", view: { az: 60, el: 35 } },
      { label: "from below", view: { az: 30, el: -25 } },
      { label: "from the trunk side", view: { az: 210, el: 25 } },
      {
        label: "close: joist ends and rim",
        view: { az: 20, el: 10 },
        box: box([3.6, -0.5, 0.2], [4.9, 0.1, 1.2]),
      },
      {
        label: "close: boards and pins",
        view: { az: 40, el: 55 },
        box: box([2.0, -0.1, 0.8], [3.2, 0.05, 2.0]),
      },
      {
        label: "close: lashing from below",
        view: { az: 5, el: -30 },
        box: box([4.2, -0.5, 0.2], [4.8, -0.1, 0.9]),
      },
    ],
  };
}

// ---------------------------------------------------------------- deck_brace
/**
 * A brace pole from a notch cleat on the bark (origin) up and out (+Z) to the outer joist,
 * 2.8 m up and 2.5 m out; lashed at the top, pinned at the foot.
 */
export function deckBrace(): Piece {
  const p = new Prop("deck_brace");
  const foot: V3 = [0, 0.05, 0.12],
    top: V3 = [0, 2.85, 2.5];
  p.pole("brace", "pole_wood", foot, top, 0.085, 0.07, {
    facets: 7,
    mid: [[0.45, 0.08]],
  });
  // the cleat on the bark: a split block the foot sits in, pinned into the trunk
  p.slab(
    "cleat",
    "planks",
    "left",
    // left plane: x is -Z, so the block stands out of the bark toward +Z
    [
      [0, -0.16],
      [-0.2, -0.16],
      [-0.2, 0.0],
      [-0.06, 0.12],
      [0, 0.12],
    ],
    0.24,
    0,
    { chamfer: 0.012, dir: [0, 1, 0] },
  );
  p.peg("pegA", [-0.06, 0.02, -0.08], [-0.06, 0.02, 0.24], 0.022);
  p.peg("pegB", [0.06, 0.02, -0.08], [0.06, 0.02, 0.24], 0.022);
  // lashings: one at the top under the joist, one binding the foot to the cleat
  const d: V3 = [0, 2.8, 2.38];
  p.lash("lashTop", lerp(foot, top, 0.93), d, 0.072, 0.12);
  p.lash("lashFoot", lerp(foot, top, 0.07), d, 0.084, 0.1);
  return {
    prop: p,
    budget: 300,
    opts: {},
    shots: [
      { label: "side", view: { az: 90, el: 5 } },
      { label: "three-quarter", view: { az: 50, el: 20 } },
      { label: "from the deck edge", view: { az: 170, el: 10 } },
      {
        label: "close: foot and cleat",
        view: { az: 60, el: 15 },
        box: [
          [-0.2, -0.2, -0.1],
          [0.2, 0.4, 0.5],
        ],
      },
      {
        label: "close: top lashing",
        view: { az: 70, el: 10 },
        box: [
          [-0.15, 2.4, 2.0],
          [0.15, 2.95, 2.6],
        ],
      },
    ],
  };
}

// ---------------------------------------------------------------- railing
/** Two crooked rails lashed to two posts, 2 m along x, origin at the bottom centre. */
export function railing(): Piece {
  const p = new Prop("railing");
  const posts: [number, number][] = [
    [-0.85, 0.02],
    [0.85, -0.015],
  ];
  posts.forEach(([x, lean], i) =>
    p.pole(
      `post${i}`,
      "pole_wood",
      [x, -0.08, 0],
      [x + lean, 1.12, 0.01],
      0.05,
      0.042,
      {
        facets: 7,
        mid: [[0.55, 0.047]],
      },
    ),
  );
  const rails: [number, number, number, number][] = [
    // y at -x end, y at +x end, z offset, radius
    [1.0, 1.04, -0.045, 0.04],
    [0.52, 0.5, -0.04, 0.035],
  ];
  rails.forEach(([y0, y1, z, r], i) =>
    p.pole(
      `rail${i}`,
      "pole_wood",
      [-1.0, y0, z],
      [1.0, y1, z + 0.01],
      r,
      r * 0.85,
      {
        facets: 7,
        mid: [
          [0.3, r * 0.92],
          [0.7, r * 1.04],
        ],
      },
    ),
  );
  posts.forEach(([x], i) =>
    rails.forEach(([y0, y1, z], j) => {
      const y = y0 + ((y1 - y0) * (x + 1)) / 2;
      p.lash(`lash${i}${j}`, [x, y, z * 0.5], [0.7, 0, 0.7], 0.05, 0.11, 6);
    }),
  );
  return {
    prop: p,
    budget: 300,
    opts: {},
    shots: [
      { label: "front (outside)", view: { az: 180, el: 8 } },
      { label: "three-quarter", view: { az: 140, el: 25 } },
      { label: "from the deck", view: { az: -20, el: 20 } },
      {
        label: "close: lashed crossing",
        view: { az: 150, el: 15 },
        box: [
          [0.65, 0.8, -0.2],
          [1.05, 1.2, 0.15],
        ],
      },
    ],
  };
}

// ---------------------------------------------------------------- bridge_segment
/**
 * One metre of rope bridge chained along -Z: origin at the middle of the start plank's top;
 * two boards lying on two foot ropes, hand ropes at x +-0.65, 1.0 m up, a hanger each side.
 */
export function bridgeSegment(): Piece {
  const p = new Prop("bridge_segment");
  const boards = [0, -0.5];
  boards.forEach((z, k) => {
    const w = 0.15,
      h = (s: number) => 0.01 * jit(k * 9 + s);
    p.slab(
      `plank${k}`,
      "planks",
      "top",
      [
        T(-0.62, z - w + h(1)),
        T(0.62, z - w + h(2)),
        T(0.64, z + w + h(3)),
        T(-0.6, z + w + h(4)),
      ],
      0.05,
      -0.025,
      { chamfer: 0.007, dir: [1, 0, 0] },
    );
  });
  for (const x of [-0.56, 0.56]) {
    const s = x < 0 ? "L" : "R";
    p.rope(
      `foot${s}`,
      [
        [x, -0.065, 0.02],
        [x, -0.065, -1.02],
      ],
      0.016,
    );
    p.rope(
      `hand${s}`,
      [
        [x * 1.16, 1.0, 0.02],
        [x * 1.16, 1.0, -1.02],
      ],
      0.018,
    );
    p.rope(
      `hang${s}`,
      [
        [x * 1.16, 0.985, -0.25],
        [x, -0.05, -0.25],
      ],
      0.01,
    );
  }
  // board ends bound to the foot ropes: a band of rope colour across each board end, worn darker
  boards.forEach((z, k) =>
    [-0.56, 0.56].forEach((x, j) =>
      p.layer("planks", {
        id: `bind${k}${j}`,
        kind: "fill",
        mask: { height: { axis: "x", from: x - 0.025, to: x + 0.025 } },
        on: { body: `plank${k}` },
        colour: "#9a845e",
        roughness: 0.9,
        opacity: 0.85,
      }),
    ),
  );
  return {
    prop: p,
    budget: 300,
    opts: {
      nodes: [
        {
          name: "planks",
          bodies: p.bodies.filter((b) => b.startsWith("plank")),
          pivot: [0, 0, 0],
        },
        {
          name: "ropes",
          bodies: p.bodies.filter((b) => !b.startsWith("plank")),
          pivot: [0, 0, 0],
        },
      ],
    },
    shots: [
      { label: "along the bridge", view: { az: 180, el: 20 } },
      { label: "three-quarter", view: { az: 130, el: 30 } },
      { label: "side", view: { az: 90, el: 5 } },
      {
        label: "close: board on the foot rope",
        view: { az: 120, el: 20 },
        box: [
          [0.35, -0.15, -0.65],
          [0.75, 0.15, -0.3],
        ],
      },
    ],
  };
}

// ---------------------------------------------------------------- bridge_anchor
/** Two posts at the deck edge with rope wraps where the hand and foot ropes tie on; a sill log. */
export function bridgeAnchor(): Piece {
  const p = new Prop("bridge_anchor");
  for (const x of [-0.68, 0.68]) {
    const s = x < 0 ? "L" : "R";
    p.pole(
      `post${s}`,
      "pole_wood",
      [x, -0.1, 0],
      [x * 1.02, 1.48, 0.0],
      0.085,
      0.07,
      {
        facets: 7,
        ends: { chamfer_b: 0.02 },
      },
    );
    p.lash(`lashHand${s}`, [x * 1.01, 1.0, 0], [0, 1, 0], 0.075, 0.16, 6);
    p.lash(`lashFoot${s}`, [x, 0.12, 0], [0, 1, 0], 0.083, 0.12, 6);
  }
  p.pole(
    "sill",
    "pole_wood",
    [-0.8, 0.07, 0.1],
    [0.8, 0.07, 0.1],
    0.07,
    0.065,
    { facets: 7 },
  );
  return {
    prop: p,
    budget: 300,
    opts: {},
    shots: [
      { label: "from the bridge", view: { az: 180, el: 12 } },
      { label: "three-quarter", view: { az: 140, el: 25 } },
      { label: "from the deck", view: { az: 20, el: 20 } },
      {
        label: "close: hand-rope wrap",
        view: { az: 150, el: 15 },
        box: [
          [0.5, 0.8, -0.2],
          [0.9, 1.5, 0.2],
        ],
      },
    ],
  };
}

// ---------------------------------------------------------------- stair_step
/** A split plank on two pegs driven into the bark; origin at the inner end, pointing +X. */
export function stairStep(): Piece {
  const p = new Prop("stair_step");
  p.slab(
    "plank",
    "planks",
    "top",
    [T(0.02, -0.2), T(1.15, -0.21), T(1.2, -0.05), T(1.16, 0.2), T(0.02, 0.19)],
    0.055,
    -0.0275,
    { dir: [1, 0, 0] },
  );
  for (const z of [-0.11, 0.11])
    p.pole(
      `peg${z < 0 ? "A" : "B"}`,
      "pole_wood",
      [-0.12, -0.085, z],
      [0.62, -0.085, z],
      0.03,
      0.026,
      {
        facets: 5,
      },
    );
  return {
    prop: p,
    budget: 80,
    opts: {},
    shots: [
      { label: "three-quarter", view: { az: 140, el: 25 } },
      { label: "from below", view: { az: 120, el: -30 } },
      { label: "end", view: { az: 90, el: 10 } },
    ],
  };
}

// ---------------------------------------------------------------- ladder
/** Two poles, rungs every 0.33 m (stacks evenly), lashings drawn on the poles. */
export function ladder(): Piece {
  const p = new Prop("ladder");
  for (const x of [-0.25, 0.25])
    p.pole(
      `pole${x < 0 ? "L" : "R"}`,
      "pole_wood",
      [x, 0, 0],
      [x, 1, 0],
      0.038,
      0.036,
      { facets: 5 },
    );
  const ys = [0.17, 0.5, 0.83];
  ys.forEach((y, k) =>
    p.pole(
      `rung${k}`,
      "pole_wood",
      [-0.3, y, 0.035],
      [0.3, y + 0.01 * jit(k), 0.035],
      0.024,
      0.022,
      {
        facets: 5,
      },
    ),
  );
  ys.forEach((y, k) =>
    [-0.25, 0.25].forEach((x, j) =>
      p.layer("pole_wood", {
        id: `wrap${k}${j}`,
        kind: "fill",
        mask: { near: { point: [x, y, 0.02], radius: 0.05 } },
        colour: "#8a7655",
        roughness: 0.9,
      }),
    ),
  );
  return {
    prop: p,
    budget: 120,
    opts: {},
    shots: [
      { label: "front", view: { az: 180, el: 5 } },
      { label: "three-quarter", view: { az: 140, el: 20 } },
      {
        label: "close: rung crossing",
        view: { az: 160, el: 15 },
        box: [
          [0.1, 0.35, -0.1],
          [0.35, 0.65, 0.1],
        ],
      },
    ],
  };
}

// ---------------------------------------------------------------- shared: a thatch cone roof
/** A thatched cone (eaves ring at `y`, radius `r`, apex `h` higher), its underside raftered. */
function roof(
  p: Prop,
  y: number,
  r: number,
  h: number,
  posts: number[],
  ring: number,
) {
  // the thatch: a thick faceted cone with a dipped eave edge, bound at the peak
  p.turned(
    "thatch",
    "thatch",
    [0, y - 0.12, 0],
    [0, y + h, 0],
    [
      [0, r - 0.05],
      [0.12, r],
      [0.3, r * 0.82],
      [h * 0.7, r * 0.3],
      [h + 0.12, 0.06],
    ],
    14,
  );
  p.turned(
    "peak",
    "rope",
    [0, y + h - 0.05, 0],
    [0, y + h + 0.35, 0],
    [
      [0, 0.11],
      [0.2, 0.09],
      [0.4, 0.02],
    ],
    7,
  );
  // rafters under the thatch, from the ring beam to the middle
  posts.forEach((deg, i) => {
    const a = polar(ring, deg, y - 0.02);
    const b = polar(0.15, deg, y + h * 0.55);
    p.pole(
      `rafter${i}`,
      "pole_wood",
      polar(r * 0.92, deg, y - 0.14),
      b,
      0.045,
      0.035,
      { facets: 6 },
    );
    void a;
  });
}

// ---------------------------------------------------------------- open_hut
/**
 * A round open hut, 4 m across: six posts, a ring beam, waist-high woven screens on the two sides,
 * a thatched cone roof; open to the front (-Z) and back. Origin at the floor centre.
 */
export function openHut(): Piece {
  const p = new Prop("open_hut");
  const R = 1.75,
    H = 2.05;
  const posts = [0, 60, 120, 180, 240, 300].map((d) => d + 30);
  posts.forEach((deg, i) => {
    const lean = 0.02 * jit(i);
    p.pole(
      `post${i}`,
      "pole_wood",
      polar(R, deg, -0.05),
      polar(R + lean, deg, H + 0.05),
      0.075,
      0.065,
      {
        facets: 7,
        mid: [[0.5, 0.072]],
      },
    );
  });
  // the ring beam: six poles post to post, lashed at each post
  posts.forEach((deg, i) => {
    const d2 = posts[(i + 1) % 6]!;
    const a = polar(R + 0.05, deg - 4, H - 0.08),
      b = polar(R + 0.05, d2 + 4, H - 0.08);
    p.pole(`beam${i}`, "pole_wood", a, b, 0.06, 0.055, { facets: 7 });
    p.lash(`lashB${i}`, polar(R, deg, H - 0.08), [0, 1, 0], 0.075, 0.16);
  });
  roof(p, H + 0.02, 2.0, 1.15, posts, R);
  // woven screens on the two sides (+X and -X): panels between the side posts, a rail on top
  const sides: [number, number][] = [
    [330, 30],
    [150, 210],
  ];
  sides.forEach(([d0, d1], i) => {
    const a = polar(R, d0, 0),
      b = polar(R, d1, 0);
    const ux = b[0] - a[0],
      uz = b[2] - a[2];
    const L = Math.hypot(ux, uz);
    // the frame's y is normal x xDir: this normal makes it +Y
    const n: V3 = [-uz / L, 0, ux / L];
    p.plate(
      `screen${i}`,
      "weave",
      [a[0], 0, a[2]],
      [ux, 0, uz],
      n,
      [
        [0.06, 0.08],
        [L - 0.06, 0.08],
        [L - 0.06, 0.98],
        [L / 2, 1.02],
        [0.06, 0.98],
      ],
      [0.02, 0.02],
    );
    p.pole(
      `screenrail${i}`,
      "pole_wood",
      [a[0], 1.02, a[2]],
      [b[0], 1.02, b[2]],
      0.035,
      0.032,
      { facets: 6 },
    );
  });
  // the floor is the deck's; a threshold log across the open front
  p.pole(
    "sill",
    "pole_wood",
    polar(R, 240, 0.05),
    polar(R, 300, 0.05),
    0.05,
    0.05,
    { facets: 6 },
  );
  return {
    prop: p,
    budget: 3000,
    opts: {
      // 2048 maps take the file to 13 MB; 1024 keeps it under 3 MB
      top: 1024,
      nodes: [
        {
          name: "posts",
          bodies: p.bodies.filter((b) => /^(post|beam|lashB|sill)/.test(b)),
          pivot: [0, 0, 0],
        },
        {
          name: "screens",
          bodies: p.bodies.filter((b) => /^screen/.test(b)),
          pivot: [0, 0, 0],
        },
        {
          name: "roof",
          bodies: p.bodies.filter((b) => /^(thatch|peak|rafter)/.test(b)),
          pivot: [0, 0, 0],
        },
      ],
    },
    shots: [
      { label: "from the front (open side)", view: { az: 180, el: 12 } },
      { label: "three-quarter", view: { az: 135, el: 25 } },
      { label: "side (screen)", view: { az: 90, el: 10 } },
      { label: "from below, inside", view: { az: 200, el: -20 } },
      {
        label: "close: post, ring beam, lashing",
        view: { az: 160, el: 15 },
        box: [
          [0.3, 1.5, -2.0],
          [1.6, 2.4, -1.0],
        ],
      },
      {
        label: "close: screen and rail",
        view: { az: 100, el: 15 },
        box: [
          [1.2, 0, -0.9],
          [2.0, 1.2, 0.9],
        ],
      },
    ],
  };
}

// ---------------------------------------------------------------- ramp_walkway
/** Two metres of walkway: cleated planks across two stringer poles; origin at the low end centre, rising along -Z. */
export function rampWalkway(): Piece {
  const p = new Prop("ramp_walkway");
  for (const x of [-0.52, 0.52])
    p.pole(
      `stringer${x < 0 ? "L" : "R"}`,
      "pole_wood",
      [x, -0.15, 0.05],
      [x, -0.15, -2.05],
      0.08,
      0.075,
      { facets: 7 },
    );
  const n = 7;
  for (let k = 0; k < n; k++) {
    const z0 = -k * (2 / n) - 0.01,
      z1 = z0 - 2 / n + 0.02;
    const h = (s: number) => 0.012 * jit(k * 5 + s);
    p.slab(
      `plank${k}`,
      "planks",
      "top",
      [
        T(-0.7 + h(1), z0),
        T(0.7 + h(2), z0 + h(3)),
        T(0.69 + h(4), z1),
        T(-0.69, z1 + h(5)),
      ],
      0.05,
      -0.05,
      { dir: [1, 0, 0] },
    );
  }
  // cleats: thin battens across, every other plank
  for (let k = 0; k < 4; k++) {
    const z = -0.14 - k * 0.57;
    p.pole(
      `cleat${k}`,
      "pole_wood",
      [-0.6, 0.015, z],
      [0.6, 0.015, z],
      0.022,
      0.02,
      { facets: 5 },
    );
  }
  return {
    prop: p,
    budget: 300,
    opts: {},
    shots: [
      { label: "along (from the low end)", view: { az: 180, el: 25 } },
      { label: "three-quarter", view: { az: 130, el: 30 } },
      { label: "from below", view: { az: 120, el: -25 } },
    ],
  };
}

// ---------------------------------------------------------------- perch
/**
 * A lookout perch: a small deck cantilevered from the trunk (+Z side) on two braces, a rail on
 * three sides, four posts and a thatch hat roof. Origin at the floor centre, open toward -Z.
 */
export function perch(): Piece {
  const p = new Prop("perch");
  const n = 9;
  for (let k = 0; k < n; k++) {
    const x0 = -1.55 + k * (3.1 / n) + 0.012,
      x1 = x0 + 3.1 / n - 0.024;
    const h = (s: number) => 0.012 * jit(k * 3 + s);
    p.slab(
      `plank${k}`,
      "planks",
      "top",
      [
        T(x0 + h(1), -1.6),
        T(x1 + h(2), -1.6),
        T(x1 + h(3), 1.6),
        T(x0 + h(4), 1.6),
      ],
      0.055,
      -0.0275,
      { dir: [0, 0, 1], chamfer: 0.006 },
    );
  }
  for (const z of [-1.35, 0, 1.35])
    p.pole(
      `joist${z}`.replace(".", "_").replace("-", "m"),
      "pole_wood",
      [-1.75, -0.13, z],
      [1.75, -0.13, z],
      0.075,
      0.07,
      {
        facets: 7,
      },
    );
  // two braces from under the outer joist back to the trunk (+Z), 2.4 m down
  for (const x of [-1.1, 1.1]) {
    const s = x < 0 ? "L" : "R";
    p.pole(
      `brace${s}`,
      "pole_wood",
      [x * 0.6, -2.5, 2.0],
      [x, -0.2, -1.3],
      0.08,
      0.07,
      { facets: 7 },
    );
    p.lash(`lashBrace${s}`, [x, -0.17, -1.3], [0, 0.6, 1], 0.08, 0.13);
  }
  // posts and rail on three sides (left, right, front); the trunk side stays open to the ladder
  const corners: [number, number][] = [
    [-1.6, -1.45],
    [1.6, -1.45],
    [1.6, 1.45],
    [-1.6, 1.45],
  ];
  corners.forEach(([x, z], i) =>
    p.pole(`post${i}`, "pole_wood", [x, -0.05, z], [x, 2.15, z], 0.06, 0.05, {
      facets: 7,
    }),
  );
  const rail = (id: string, a: V3, b: V3) =>
    p.pole(id, "pole_wood", a, b, 0.04, 0.036, { facets: 6 });
  rail("railF", [-1.65, 1.0, -1.45], [1.65, 1.02, -1.45]);
  rail("railL", [-1.6, 1.0, -1.5], [-1.6, 1.0, 1.5]);
  rail("railR", [1.6, 1.02, -1.5], [1.6, 1.0, 1.5]);
  for (const [i, [x, z]] of corners.slice(0, 2).entries())
    p.lash(`lashRail${i}`, [x, 1.0, z], [0, 1, 0], 0.06, 0.1, 6);
  // the hat roof
  p.turned(
    "thatch",
    "thatch",
    [0, 2.0, 0],
    [0, 3.0, 0],
    [
      [0, 2.35],
      [0.12, 2.45],
      [0.25, 2.1],
      [0.75, 0.5],
      [1.0, 0.05],
    ],
    12,
  );
  return {
    prop: p,
    budget: 2000,
    opts: {
      nodes: [
        {
          name: "deck",
          bodies: p.bodies.filter((b) => b !== "thatch"),
          pivot: [0, 0, 0],
        },
        { name: "roof", bodies: ["thatch"], pivot: [0, 2.0, 0] },
      ],
    },
    shots: [
      { label: "from the front", view: { az: 180, el: 10 } },
      { label: "three-quarter", view: { az: 140, el: 20 } },
      { label: "side: braces to the trunk", view: { az: 90, el: 0 } },
      { label: "from below", view: { az: 160, el: -30 } },
    ],
  };
}

// ---------------------------------------------------------------- lantern
/** A hanging lantern: wood frame, hide panels on two sides, a glowing core; origin at the hang point. */
export function lantern(): Piece {
  const p = new Prop("lantern");
  const top = -0.1,
    bot = -0.43;
  p.slab(
    "cap",
    "pole_wood",
    "top",
    [T(-0.11, -0.11), T(0.11, -0.11), T(0.11, 0.11), T(-0.11, 0.11)],
    0.025,
    top,
    { dir: [1, 0, 0] },
  );
  p.slab(
    "base",
    "pole_wood",
    "top",
    [T(-0.11, -0.11), T(0.11, -0.11), T(0.11, 0.11), T(-0.11, 0.11)],
    0.025,
    bot,
    { dir: [1, 0, 0] },
  );
  for (const [i, [x, z]] of [
    [-0.095, -0.095],
    [0.095, -0.095],
    [0.095, 0.095],
    [-0.095, 0.095],
  ].entries())
    p.pole(
      `stick${i}`,
      "pole_wood",
      [x, bot - 0.02, z],
      [x, top + 0.02, z],
      0.013,
      0.012,
      { facets: 5 },
    );
  for (const x of [-0.098, 0.098])
    p.slab(
      `hide${x < 0 ? "L" : "R"}`,
      "hide",
      "left",
      [
        [0.085, bot + 0.02],
        [-0.085, bot + 0.02],
        [-0.085, top - 0.02],
        [0.085, top - 0.02],
      ],
      0.006,
      x,
    );
  p.turned(
    "glow",
    "glow",
    [0, bot + 0.02, 0],
    [0, bot + 0.2, 0],
    [
      [0, 0.045],
      [0.07, 0.06],
      [0.18, 0.02],
    ],
    7,
  );
  p.rope(
    "loop",
    [
      [0, 0, 0],
      [0, top + 0.015, 0],
    ],
    0.007,
  );
  return {
    prop: p,
    budget: 200,
    opts: {
      nodes: [
        {
          name: "frame",
          bodies: p.bodies.filter((b) => b !== "glow"),
          pivot: [0, 0, 0],
        },
        { name: "glow", bodies: ["glow"], pivot: [0, bot + 0.1, 0] },
      ],
    },
    shots: [
      { label: "front (open side)", view: { az: 0, el: 10 } },
      { label: "three-quarter", view: { az: 45, el: 20 } },
      { label: "side (hide)", view: { az: 90, el: 5 } },
    ],
  };
}

// ---------------------------------------------------------------- cargo_net
/** A rope net 2.5 x 3 m with 0.3 m squares hanging from a top pole at the deck edge; origin at the top middle. */
export function cargoNet(): Piece {
  const p = new Prop("cargo_net");
  p.pole("bar", "pole_wood", [-1.3, 0, 0], [1.3, 0, 0], 0.05, 0.048, {
    facets: 6,
  });
  const cols = 6,
    rows = 7;
  const sag = (x: number) => 0.06 * (1 - (x / 1.2) ** 2);
  for (let c = 0; c < cols; c++) {
    const x = -1.0 + c * 0.4;
    p.rope(
      `v${c}`,
      [
        [x, -0.04, 0.03],
        [x, -3.0, 0.03 + 0.08 * Math.sin(c)],
      ],
      0.013,
      { tol: 0.01 },
    );
  }
  for (let r = 0; r < rows; r++) {
    const y = -0.4 - r * 0.42;
    p.rope(
      `h${r}`,
      [
        [-1.08, y, 0.045],
        [0, y - sag(0), 0.05],
        [1.08, y, 0.045],
      ],
      0.012,
      { tol: 0.01 },
    );
  }
  return {
    prop: p,
    budget: 600,
    opts: {},
    shots: [
      { label: "front", view: { az: 180, el: 5 } },
      { label: "three-quarter", view: { az: 140, el: 20 } },
      {
        label: "close: knots",
        view: { az: 170, el: 10 },
        box: [
          [-0.5, -1.4, -0.1],
          [0.3, -0.6, 0.15],
        ],
      },
    ],
  };
}

// ---------------------------------------------------------------- pulley_lift
/**
 * A pulley lift: an upright and a boom of timber with a brace, a wooden wheel at the boom tip,
 * a plank cage on four ropes under it and a counterweight log. Origin at the arm's foot.
 */
export function pulleyLift(): Piece {
  const p = new Prop("pulley_lift");
  const tip: V3 = [0, 2.75, -1.4];
  p.pole("upright", "pole_wood", [0, -0.1, 0.3], [0, 2.95, 0.3], 0.1, 0.085, {
    facets: 8,
  });
  p.pole("boom", "pole_wood", [0, 2.75, 0.55], [0, 2.75, -1.55], 0.08, 0.07, {
    facets: 8,
  });
  p.pole("strut", "pole_wood", [0, 1.6, 0.3], [0, 2.7, -0.8], 0.06, 0.055, {
    facets: 7,
  });
  p.lash("lashBoom", [0, 2.75, 0.3], [0, 0, 1], 0.08, 0.16);
  p.lash("lashStrut", [0, 2.72, -0.8], [0, 0, 1], 0.07, 0.12, 6);
  // the wheel: a turned disc with a grooved rim on an axle across x
  p.turned(
    "wheel",
    "carved_wood",
    [-0.06, tip[1] - 0.25, tip[2]],
    [0.06, tip[1] - 0.25, tip[2]],
    [
      [0, 0.22],
      [0.035, 0.22],
      [0.06, 0.19],
      [0.085, 0.22],
      [0.12, 0.22],
    ],
    12,
  );
  p.pole(
    "axle",
    "pole_wood",
    [-0.14, tip[1] - 0.25, tip[2]],
    [0.14, tip[1] - 0.25, tip[2]],
    0.025,
    0.025,
    { facets: 6 },
  );
  p.pole(
    "hanger",
    "pole_wood",
    [0, tip[1] - 0.25, tip[2]],
    [0, tip[1], tip[2]],
    0.03,
    0.03,
    { facets: 6 },
  );
  // the cage: a plank floor 1 m square at y 0 (it travels down), four corner ropes to a ring
  const cz = tip[2];
  for (let k = 0; k < 4; k++) {
    const x0 = -0.5 + k * 0.25 + 0.01;
    p.slab(
      `cfloor${k}`,
      "planks",
      "top",
      [
        T(x0, cz - 0.5),
        T(x0 + 0.23, cz - 0.5),
        T(x0 + 0.23, cz + 0.5),
        T(x0, cz + 0.5),
      ],
      0.05,
      -0.025,
      {
        dir: [0, 0, 1],
      },
    );
  }
  for (const [i, [x, z]] of [
    [-0.47, -0.47],
    [0.47, -0.47],
    [0.47, 0.47],
    [-0.47, 0.47],
  ].entries()) {
    p.pole(
      `cpost${i}`,
      "pole_wood",
      [x, -0.06, cz + z],
      [x, 1.0, cz + z],
      0.03,
      0.028,
      { facets: 6 },
    );
    p.rope(
      `cline${i}`,
      [
        [x, 1.0, cz + z],
        [0, 1.65, cz],
      ],
      0.01,
    );
  }
  p.pole(
    "crail",
    "pole_wood",
    [-0.5, 0.95, cz - 0.47],
    [0.5, 0.95, cz - 0.47],
    0.025,
    0.025,
    { facets: 6 },
  );
  p.pole(
    "crail2",
    "pole_wood",
    [-0.5, 0.95, cz + 0.47],
    [0.5, 0.95, cz + 0.47],
    0.025,
    0.025,
    { facets: 6 },
  );
  p.rope(
    "lift",
    [
      [0.0, 1.65, cz],
      [0.0, tip[1] - 0.47, cz - 0.0],
    ],
    0.014,
  );
  // the counterweight: a short log bound in rope on the far side of the wheel
  p.pole(
    "weight",
    "bark",
    [-0.18, 1.3, cz + 0.22],
    [0.18, 1.3, cz + 0.22],
    0.13,
    0.12,
    { facets: 8 },
  );
  p.lash("lashWeight", [0, 1.3, cz + 0.22], [1, 0, 0], 0.13, 0.08);
  p.rope(
    "wline",
    [
      [0, 1.42, cz + 0.22],
      [0, tip[1] - 0.25, cz + 0.22],
    ],
    0.013,
  );
  return {
    prop: p,
    budget: 2000,
    opts: {
      nodes: [
        {
          name: "arm",
          bodies: [
            "upright",
            "boom",
            "strut",
            "lashBoom",
            "lashStrut",
            "hanger",
            "axle",
          ],
          pivot: [0, 0, 0],
        },
        {
          name: "wheel",
          bodies: ["wheel"],
          pivot: [0, tip[1] - 0.25, tip[2]],
          axis: [1, 0, 0],
          motion: "turn",
        },
        {
          name: "cage",
          bodies: p.bodies.filter((b) =>
            /^(cfloor|cpost|cline|crail|lift)/.test(b),
          ),
          pivot: [0, 0, cz],
          axis: [0, 1, 0],
          motion: "slide",
        },
        {
          name: "counterweight",
          bodies: ["weight", "lashWeight", "wline"],
          pivot: [0, 1.3, cz + 0.22],
          axis: [0, 1, 0],
          motion: "slide",
        },
      ],
    },
    shots: [
      { label: "side", view: { az: 90, el: 5 } },
      { label: "three-quarter", view: { az: 135, el: 20 } },
      {
        label: "close: wheel and boom",
        view: { az: 70, el: 10 },
        box: [
          [-0.3, 2.2, -1.75],
          [0.3, 3.0, -1.0],
        ],
      },
      {
        label: "close: cage",
        view: { az: 150, el: 25 },
        box: [
          [-0.6, -0.1, -2.0],
          [0.6, 1.1, -0.8],
        ],
      },
    ],
  };
}

// ---------------------------------------------------------------- drying_rack
/** Lashed pole rack: two A-legs, two cross poles, hanging herb bundles and hide strips. */
export function dryingRack(): Piece {
  const p = new Prop("drying_rack");
  for (const x of [-1.1, 1.1]) {
    const s = x < 0 ? "L" : "R";
    p.pole(
      `legA${s}`,
      "pole_wood",
      [x, -0.08, -0.38],
      [x, 1.78, 0.05],
      0.04,
      0.032,
      { facets: 6 },
    );
    p.pole(
      `legB${s}`,
      "pole_wood",
      [x, -0.08, 0.38],
      [x, 1.78, -0.05],
      0.04,
      0.032,
      { facets: 6 },
    );
    p.lash(`lash${s}`, [x, 1.62, 0], [1, 0, 0], 0.06, 0.08, 6);
  }
  p.pole(
    "crossTop",
    "pole_wood",
    [-1.2, 1.66, 0],
    [1.2, 1.66, 0],
    0.035,
    0.032,
    { facets: 6 },
  );
  p.pole(
    "crossLow",
    "pole_wood",
    [-1.2, 0.95, -0.18],
    [1.2, 0.95, -0.18],
    0.03,
    0.028,
    { facets: 6 },
  );
  // herb bundles hanging from the top pole: tied stems, a cone of dried leaves
  for (let k = 0; k < 5; k++) {
    const x = -0.8 + k * 0.4 + 0.04 * jit(k);
    const len = 0.32 + 0.06 * jit(k + 3);
    p.turned(
      `herb${k}`,
      "herbs",
      [x, 1.62, 0],
      [x, 1.62 - len, 0],
      [
        [0, 0.02],
        [0.06, 0.03],
        [len, 0.07 + 0.02 * jit(k)],
      ],
      6,
    );
  }
  // hide strips over the low pole
  for (let k = 0; k < 3; k++) {
    const x = -0.6 + k * 0.6;
    p.slab(
      `strip${k}`,
      "hide",
      "front",
      [
        [x - 0.09, 0.97],
        [x + 0.09, 0.97],
        [x + 0.1, 0.45 + 0.05 * jit(k)],
        [x - 0.08, 0.5],
      ],
      0.008,
      -0.18,
    );
  }
  return {
    prop: p,
    budget: 600,
    opts: {},
    shots: [
      { label: "front", view: { az: 180, el: 8 } },
      { label: "three-quarter", view: { az: 140, el: 20 } },
      {
        label: "close: bundles",
        view: { az: 160, el: 10 },
        box: [
          [-0.6, 1.1, -0.3],
          [0.3, 1.75, 0.2],
        ],
      },
    ],
  };
}

// ---------------------------------------------------------------- log_drum
/** A hollow log drum with a slot on a stand, and a smaller hide drum beside it. */
export function logDrum(): Piece {
  const p = new Prop("log_drum");
  p.turned(
    "logbody",
    "carved_wood",
    [-0.42, 0.42, 0],
    [0.42, 0.42, 0],
    [
      [0, 0.2],
      [0.06, 0.22],
      [0.78, 0.22],
      [0.84, 0.2],
    ],
    11,
    { bore: { r: 0.15 } },
  );
  p.unbody("logbody");
  p.tool("slot", "profile", {
    outline: {
      start: [-0.3, -0.03],
      segments: [
        { to: [0.3, -0.03] },
        { to: [0.3, 0.03] },
        { to: [-0.3, 0.03] },
      ],
      close: true,
    },
    plane: "top",
    width: 0.2,
    centre: 0.6,
    across: "flat",
  });
  p.derived("log", "cut", "carved_wood", ["logbody", "slot"]);
  p.dir.set("log", [1, 0, 0]);
  p.smooth.add("log");
  for (const x of [-0.3, 0.3]) {
    const s = x < 0 ? "L" : "R";
    p.pole(
      `standA${s}`,
      "pole_wood",
      [x, -0.05, -0.22],
      [x, 0.3, 0.12],
      0.035,
      0.03,
      { facets: 6 },
    );
    p.pole(
      `standB${s}`,
      "pole_wood",
      [x, -0.05, 0.22],
      [x, 0.3, -0.12],
      0.035,
      0.03,
      { facets: 6 },
    );
  }
  band(p, "carved_wood", "ringA", "x", -0.36, -0.32, "#b8702e");
  band(p, "carved_wood", "ringB", "x", 0.32, 0.36, "#b8702e");
  // the hide drum: a short wooden shell, a hide skin on top, lashed
  p.turned(
    "shell",
    "carved_wood",
    [0.42, 0, 0.2],
    [0.42, 0.5, 0.2],
    [
      [0, 0.12],
      [0.25, 0.15],
      [0.5, 0.15],
    ],
    10,
  );
  p.turned(
    "skin",
    "hide",
    [0.42, 0.495, 0.2],
    [0.42, 0.52, 0.2],
    [
      [0, 0.158],
      [0.025, 0.15],
    ],
    10,
  );
  p.lash("lashSkin", [0.42, 0.45, 0.2], [0, 1, 0], 0.15, 0.06, 10);
  return {
    prop: p,
    budget: 800,
    opts: {},
    shots: [
      { label: "front", view: { az: 0, el: 15 } },
      { label: "three-quarter", view: { az: 40, el: 30 } },
      { label: "from above", view: { az: 10, el: 65 } },
    ],
  };
}

// ---------------------------------------------------------------- basket
/** Three woven baskets as nodes (small, middle, large with a lid), side by side, each its own pivot. */
export function basket(): Piece {
  const p = new Prop("basket");
  const sizes: [string, number, number, number][] = [
    ["s", -0.45, 0.13, 0.2],
    ["m", 0, 0.19, 0.32],
    ["l", 0.55, 0.26, 0.42],
  ];
  for (const [k, x, r, h] of sizes) {
    p.turned(
      `wall_${k}`,
      "weave",
      [x, 0, 0],
      [x, h, 0],
      [
        [0, r * 0.8],
        [h * 0.4, r],
        [h, r * 1.02],
      ],
      9,
      { bore: { r: r * 0.8 - 0.012 } },
    );
    p.turned(
      `floor_${k}`,
      "weave",
      [x, 0, 0],
      [x, 0.02, 0],
      [
        [0, r * 0.8],
        [0.02, r * 0.8],
      ],
      9,
    );
    p.turned(
      `rim_${k}`,
      "rope",
      [x, h - 0.02, 0],
      [x, h + 0.02, 0],
      [
        [0, r * 1.06],
        [0.04, r * 1.06],
      ],
      9,
      { bore: { r: r * 0.96 } },
    );
  }
  p.turned(
    "lid_l",
    "weave",
    [0.55, 0.43, 0],
    [0.55, 0.53, 0],
    [
      [0, 0.28],
      [0.04, 0.26],
      [0.1, 0.05],
    ],
    9,
  );
  return {
    prop: p,
    budget: 300,
    opts: {
      nodes: sizes.map(([k, x]) => ({
        name: `basket_${k}`,
        bodies: p.bodies.filter((b) => b.endsWith(`_${k}`)),
        pivot: [x, 0, 0] as V3,
      })),
    },
    shots: [
      { label: "three sizes", view: { az: 20, el: 20 } },
      { label: "from above", view: { az: 0, el: 60 } },
      {
        label: "close: weave and rim",
        view: { az: 30, el: 15 },
        box: [
          [-0.25, 0, -0.25],
          [0.25, 0.4, 0.25],
        ],
      },
    ],
  };
}

export const VILLAGE: Record<string, () => Piece> = {
  open_hut: openHut,
  ramp_walkway: rampWalkway,
  perch,
  lantern,
  cargo_net: cargoNet,
  pulley_lift: pulleyLift,
  drying_rack: dryingRack,
  log_drum: logDrum,
  basket,
  trunk_deck: trunkDeck,
  deck_brace: deckBrace,
  railing,
  bridge_segment: bridgeSegment,
  bridge_anchor: bridgeAnchor,
  stair_step: stairStep,
  ladder,
};
