// T1a use run (not product code): the scrap pan pistol's design in numbers. One source for the
// target sheet (target.ts) and the build (build.ts). Millimetres, world axes: x left (+X the gun's
// left side), y up, z toward the muzzle; the bore on the line x = 0, y = 0; z = 0 at the breech face.
//
// Each part is a primitive the target drawing can project:
//   prism: a side outline [z, y] extruded from x0 to x1;
//   rev: a profile [t, r] turned about an axis through `at` (facets: 6 hex, 8 octagon, 32 round);
//   sweep: a rect [w across, h] or round section along a polyline;
//   loft: ellipse sections along a straight spine.

export type V3 = [number, number, number];
export type Prim =
  | {
      id: string;
      kind: "prism";
      outline: [number, number][];
      x: [number, number];
      colour: string;
    }
  | {
      id: string;
      kind: "rev";
      axis: "x" | "y" | "z";
      at: V3;
      profile: [number, number][];
      facets: number;
      turn?: number;
      colour: string;
    }
  | {
      id: string;
      kind: "sweep";
      path: V3[];
      rect?: [number, number];
      round?: number;
      colour: string;
    }
  | {
      id: string;
      kind: "loft";
      from: V3;
      to: V3;
      stations: [number, number, number][];
      colour: string;
    };

// ---------------------------------------------------------------- colours
export const C = {
  paint: "#4b5b5e", // receiver: blue-grey enamel, chipped
  steel: "#6f6c66", // raw plate offcut
  dark: "#34373a", // blackened steel (barrel, posts, bridge)
  barrel: "#2b2d2f",
  pipe: "#7a6a58", // the perforated exhaust pipe, rust brown over grey
  galv: "#8e918c", // galvanised pipe union
  bright: "#a8a49b", // the hex coupling nut, bare worn steel
  stainless: "#b9bcbe", // hose clamps
  olive: "#55603d", // the pan: an olive film-can tin
  brass: "#b08a48",
  wood: "#7b5332",
  tape: "#1d1d1c",
  cloth: "#7c2e24", // red cloth tape
  copper: "#b46a3c",
  weld: "#3b3530",
  knob: "#20201f",
  zinc: "#9c9a90",
};

// ---------------------------------------------------------------- key sizes (mm)
export const S = {
  // 9 x 19 mm: 29.7 mm long, case 9.9 mm across
  round: { length: 29.7, case: 9.9 },
  // the pan: two tiers of 20 rounds lying radially, bullets inward (a tier's inner ring r 22 holds
  // 20 tips at 6.9 mm pitch; outer ring r 52 holds 20 case heads at 16.3 mm pitch); 40 rounds
  pan: { centreZ: -34, bottom: 20, top: 44, r: 56, rounds: 40, tiers: 2 },
  receiver: { z0: -84, z1: 22, y0: -16, y1: 13, half: 13 },
  barrel: { z0: 18, z1: 128, r: 7, bore: 4.5 },
  shroud: { z0: 34, z1: 100, r: 12, wall: 1.5 },
  brake: { z0: 128, z1: 160, flats: 24 },
  sight: { y: 62, rearZ: -84, frontZ: 98 }, // sight line 62 mm over the bore, 182 mm radius
  grip: { top: [0, -14, -50] as V3, bottom: [0, -112, -78] as V3 }, // raked 16 degrees
};

// ---------------------------------------------------------------- geometry helpers
const deg = Math.PI / 180;
export const gripAt = (t: number): V3 => {
  const a = S.grip.top,
    b = S.grip.bottom;
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
};
/** Grip stations [t along the spine 0..1, half width across x, half depth fore-aft]. */
export const GRIP: [number, number, number][] = [
  [0, 12.5, 15],
  [0.12, 13.5, 16.5],
  [0.35, 14.5, 17.5],
  [0.6, 15, 18],
  [0.85, 14.2, 17.2],
  [0.95, 15.2, 18.4],
  [1, 15.6, 18.8],
];
const gripHalf = (t: number) => {
  for (let k = 1; k < GRIP.length; k++) {
    const [t0, a0, b0] = GRIP[k - 1]!,
      [t1, a1, b1] = GRIP[k]!;
    if (t <= t1) {
      const f = (t - t0) / (t1 - t0);
      return [a0 + (a1 - a0) * f, b0 + (b1 - b0) * f] as [number, number];
    }
  }
  return [GRIP[GRIP.length - 1]![1], GRIP[GRIP.length - 1]![2]] as [
    number,
    number,
  ];
};
/** A point on the grip's back (rear) line at t, pushed out by `out` mm. */
export const gripBack = (t: number, out = 0): V3 => {
  const c = gripAt(t);
  const d = [
    0,
    S.grip.bottom[1] - S.grip.top[1],
    S.grip.bottom[2] - S.grip.top[2],
  ];
  const L = Math.hypot(d[1]!, d[2]!);
  // rear normal in the yz plane: (y, z) direction rotated toward -z
  const n = [0, -d[2]! / L, d[1]! / L]; // (0, 0.27, -0.96): back and a little up
  const b = gripHalf(t)[1] + out;
  return [0, c[1] + n[1]! * b, c[2] + n[2]! * b];
};
export const gripFront = (t: number, out = 0): V3 => {
  const c = gripAt(t);
  const d = [
    0,
    S.grip.bottom[1] - S.grip.top[1],
    S.grip.bottom[2] - S.grip.top[2],
  ];
  const L = Math.hypot(d[1]!, d[2]!);
  const n = [0, d[2]! / L, -d[1]! / L];
  const b = gripHalf(t)[1] + out;
  return [0, c[1] + n[1]! * b, c[2] + n[2]! * b];
};
export const gripSide = (t: number, out = 0): V3 => {
  const c = gripAt(t);
  return [gripHalf(t)[0] + out, c[1], c[2]];
};

/** The pan's turned profile [y, r] about the y axis at z = centreZ. */
export const PAN_PROFILE: [number, number][] = [
  [20, 0],
  [20, 52.5],
  [21.5, 55], // the rolled bottom bead
  [31, 55],
  [31.6, 56.6], // the lid's rolled rim
  [34, 56.6],
  [34.6, 55.4],
  [41.5, 54.6],
  [44, 51.5], // the lid's crowned face
  [44, 25],
  [45.6, 23], // the raised hub ring
  [45.6, 0],
];

// ---------------------------------------------------------------- the parts
const R = S.receiver;
export const PARTS: Prim[] = [
  // receiver: a box of welded plate, its rear lower corner cut off, the front lower corner raked
  {
    id: "receiver",
    kind: "prism",
    outline: [
      [R.z1, R.y1],
      [R.z0, R.y1],
      [R.z0, -9],
      [-78, R.y0],
      [14, R.y0],
      [R.z1, -8],
    ],
    x: [-R.half, R.half],
    colour: C.paint,
  },
  // the plate offcut welded on the left side (raw steel, odd outline)
  {
    id: "patch",
    kind: "prism",
    outline: [
      [-72, 9],
      [-28, 10.5],
      [-22, -11],
      [-64, -13],
    ],
    x: [R.half, R.half + 1.6],
    colour: C.steel,
  },
  // the feed throat under the pan
  {
    id: "throat",
    kind: "prism",
    outline: [
      [-50, 20],
      [-16, 20],
      [-12, 13],
      [-54, 13],
    ],
    x: [-9, 9],
    colour: C.paint,
  },
  // the pan: an olive film-can tin, two tiers, 40 rounds
  {
    id: "pan",
    kind: "rev",
    axis: "y",
    at: [0, 0, S.pan.centreZ],
    profile: PAN_PROFILE,
    facets: 40,
    colour: C.olive,
  },
  // the winding key: brass stem and a folded wing
  {
    id: "key_stem",
    kind: "rev",
    axis: "y",
    at: [0, 0, S.pan.centreZ],
    profile: [
      [45.6, 0],
      [45.6, 5],
      [49, 5],
      [49, 0],
    ],
    facets: 16,
    colour: C.brass,
  },
  {
    id: "key_wing",
    kind: "prism",
    outline: [
      [S.pan.centreZ + 15, 49],
      [S.pan.centreZ - 15, 49],
      [S.pan.centreZ - 15, 51.5],
      [S.pan.centreZ + 15, 51.5],
    ],
    x: [-5, 5],
    colour: C.brass,
  },
  // barrel, its pipe union to the receiver, the perforated shroud with two hose clamps
  {
    id: "barrel",
    kind: "rev",
    axis: "z",
    at: [0, 0, 0],
    profile: [
      [S.barrel.z0, S.barrel.bore],
      [S.barrel.z0, S.barrel.r],
      [S.barrel.z1, S.barrel.r],
      [S.barrel.z1, S.barrel.bore],
    ],
    facets: 24,
    colour: C.barrel,
  },
  {
    id: "union",
    kind: "rev",
    axis: "z",
    at: [0, 0, 0],
    profile: [
      [22, 7],
      [22, 13.5],
      [34, 13.5],
      [34, 7],
    ],
    facets: 8,
    colour: C.galv,
  },
  {
    id: "shroud",
    kind: "rev",
    axis: "z",
    at: [0, 0, 0],
    profile: [
      [S.shroud.z0, S.shroud.r - S.shroud.wall],
      [S.shroud.z0, S.shroud.r],
      [S.shroud.z1, S.shroud.r],
      [S.shroud.z1, S.shroud.r - S.shroud.wall],
    ],
    facets: 28,
    colour: C.pipe,
  },
  ...[44, 88].map((z, k): Prim => ({
    id: `clamp${k}`,
    kind: "rev",
    axis: "z",
    at: [0, 0, 0],
    profile: [
      [z - 4, S.shroud.r],
      [z - 4, S.shroud.r + 0.9],
      [z + 4, S.shroud.r + 0.9],
      [z + 4, S.shroud.r],
    ],
    facets: 28,
    colour: C.stainless,
  })),
  // the clamps' screw housings: on the upper left at 45 degrees
  ...[44, 88].map((z, k): Prim => ({
    id: `clampbox${k}`,
    kind: "prism",
    outline: [
      [z + 5, 11 + 4.5],
      [z - 5, 11 + 4.5],
      [z - 5, 11],
      [z + 5, 11],
    ],
    x: [6, 13],
    colour: C.stainless,
  })),
  // the collar under the front post
  {
    id: "collar",
    kind: "rev",
    axis: "z",
    at: [0, 0, 0],
    profile: [
      [94, S.shroud.r],
      [94, 13.6],
      [102, 13.6],
      [102, S.shroud.r],
    ],
    facets: 28,
    colour: C.dark,
  },
  // the brake: a hex coupling nut with two ports a side, welded on with a bead
  {
    id: "brake",
    kind: "rev",
    axis: "z",
    at: [0, 0, 0],
    profile: [
      [S.brake.z0, 5.5],
      [S.brake.z0, 12.5],
      [S.brake.z0 + 1.5, S.brake.flats / 2 / Math.cos(30 * deg)],
      [S.brake.z1 - 1.5, S.brake.flats / 2 / Math.cos(30 * deg)],
      [S.brake.z1, 12.5],
      [S.brake.z1, 5.5],
    ],
    facets: 6,
    turn: 30,
    colour: C.bright,
  },
  {
    id: "bead",
    kind: "rev",
    axis: "z",
    at: [0, 0, 0],
    profile: [
      [123.5, 7],
      [124.5, 8.4],
      [126.5, 9.2],
      [128.2, 8.6],
      [128.2, 7],
    ],
    facets: 18,
    colour: C.weld,
  },
  // the bridge over the pan: a flat bar on two posts, carrying both sights
  {
    id: "rear_post",
    kind: "sweep",
    path: [
      [0, R.y1 - 1, -86],
      [0, 53, -86],
    ],
    rect: [12, 4],
    colour: C.dark,
  },
  {
    id: "front_post",
    kind: "sweep",
    path: [
      [0, 13, 98],
      [0, 53, 98],
    ],
    rect: [10, 4],
    colour: C.dark,
  },
  {
    id: "bridge",
    kind: "prism",
    outline: [
      [104, 56],
      [-92, 56],
      [-92, 53],
      [104, 53],
    ],
    x: [-8, 8],
    colour: C.dark,
  },
  {
    id: "rear_sight",
    kind: "rev",
    axis: "z",
    at: [0, S.sight.y, 0],
    profile: [
      [S.sight.rearZ - 1, 2],
      [S.sight.rearZ - 1, 6.5],
      [S.sight.rearZ + 1, 6.5],
      [S.sight.rearZ + 1, 2],
    ],
    facets: 20,
    colour: C.zinc,
  },
  {
    id: "front_sight",
    kind: "prism",
    outline: [
      [S.sight.frontZ + 3, 56],
      [S.sight.frontZ - 3, 56],
      [S.sight.frontZ - 1.2, S.sight.y + 1.5],
      [S.sight.frontZ + 1.2, S.sight.y + 1.5],
    ],
    x: [-1.2, 1.2],
    colour: C.dark,
  },
  // the grip: a reused tool handle, raked 16 degrees, with tape and cloth wraps
  {
    id: "grip",
    kind: "loft",
    from: S.grip.top,
    to: S.grip.bottom,
    stations: GRIP,
    colour: C.wood,
  },
  {
    id: "tape",
    kind: "loft",
    from: gripAt(0.3),
    to: gripAt(0.42),
    stations: [
      [0, 15.4, 18.4],
      [1, 15.8, 18.8],
    ],
    colour: C.tape,
  },
  {
    id: "cloth",
    kind: "loft",
    from: gripAt(0.72),
    to: gripAt(0.86),
    stations: [
      [0, 16, 19],
      [1, 15.4, 18.4],
    ],
    colour: C.cloth,
  },
  // the strap down the grip's back, bolted through the wood
  {
    id: "strap",
    kind: "sweep",
    path: [
      [0, R.y0 + 2, -76],
      gripBack(0.08, 1.5),
      gripBack(0.92, 1.5),
      gripBack(1, 0),
    ],
    rect: [14, 3],
    colour: C.steel,
  },
  // the trigger guard: a bent flat bar from the receiver to the grip
  {
    id: "guard",
    kind: "sweep",
    path: [
      [0, R.y0 + 1, 11],
      [0, -42, 9],
      [0, -48, -4],
      [0, -47, -32],
      gripFront(0.36, -1),
    ],
    rect: [10, 4.5],
    colour: C.steel,
  },
  // the trigger: 60 mm from the grip's back at the finger (a full hand's reach)
  {
    id: "trigger",
    kind: "prism",
    outline: [
      [2, R.y0],
      [-5, R.y0],
      [-9, -24],
      [-12, -34],
      [-9, -37],
      [-5, -28],
      [-1, -21],
    ],
    x: [-3, 3],
    colour: C.bright,
  },
  // the rear: a big hex nut welded on as the end cap, the buffer bolt's end through it
  {
    id: "end_nut",
    kind: "rev",
    axis: "z",
    at: [0, -1, 0],
    profile: [
      [-94, 4],
      [-94, 12],
      [-84, 12],
      [-84, 4],
    ],
    facets: 6,
    turn: 30,
    colour: C.zinc,
  },
  {
    id: "end_bolt",
    kind: "rev",
    axis: "z",
    at: [0, -1, 0],
    profile: [
      [-99, 0],
      [-99, 4.5],
      [-94, 5],
      [-94, 0],
    ],
    facets: 16,
    colour: C.bright,
  },
  // the bolt handle on the right side: a bent rod with a black knob
  {
    id: "handle",
    kind: "sweep",
    path: [
      [-10, 4, -30],
      [-22, 4, -30],
      [-26, 4, -36],
    ],
    round: 2.4,
    colour: C.bright,
  },
  {
    id: "knob",
    kind: "rev",
    axis: "x",
    at: [0, 4, -38],
    profile: [
      [-24, 0],
      [-24, 3],
      [-26, 5.5],
      [-31, 5.5],
      [-33, 3],
      [-33, 0],
    ],
    facets: 16,
    colour: C.knob,
  },
  // copper wire wound round the front post where it meets the collar
  {
    id: "wire",
    kind: "sweep",
    path: Array.from({ length: 25 }, (_, i): V3 => {
      const a = (i / 6) * 2 * Math.PI;
      return [Math.cos(a) * 6.8, 17 + i * 0.4, 98 + Math.sin(a) * 3.4];
    }),
    round: 0.6,
    colour: C.copper,
  },
];

/** Small round marks for the drawing: bolt heads, holes, ports (centre, normal, radius, colour). */
export type Mark = { at: V3; n: V3; r: number; colour: string; sides?: number };
export const MARKS: Mark[] = [
  // the patch's odd bolts: hex, socket, slot, carriage
  ...(
    [
      [-66, 5],
      [-32, 6.5],
      [-28, -7],
      [-60, -9],
    ] as [number, number][]
  ).map(([z, y], k) => ({
    at: [R.half + 1.6, y, z] as V3,
    n: [1, 0, 0] as V3,
    r: [3.4, 2.8, 3, 3.6][k]!,
    colour: [C.zinc, C.dark, C.brass, C.zinc][k]!,
    sides: [6, 24, 24, 24][k]!,
  })),
  // the shroud's drilled holes, three rows on the visible side and top
  ...[0, 1, 2].flatMap((row) =>
    [52, 60, 68, 76].map((z) => {
      const a = (20 + row * 50) * deg;
      return {
        at: [Math.cos(a) * 12, Math.sin(a) * 12, z + (row % 2) * 4] as V3,
        n: [Math.cos(a), Math.sin(a), 0] as V3,
        r: 2.4,
        colour: "#121110",
      };
    }),
  ),
  // the brake's ports on the left flat
  ...[138, 150].map((z) => ({
    at: [12, 0, z] as V3,
    n: [1, 0, 0] as V3,
    r: 3.5,
    colour: "#121110",
    sides: 4,
  })),
  // the grip bolts through the wood
  ...[0.3, 0.7].map((t) => ({
    at: gripSide(t + 0.06, 0.6),
    n: [1, 0, 0] as V3,
    r: 3.2,
    colour: C.zinc,
    sides: 6,
  })),
];
