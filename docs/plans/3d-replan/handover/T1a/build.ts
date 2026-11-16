// T1a use run (not product code): the scrap pan pistol built from design.ts with the hard
// statements (profile with border and zones, turned and revolved bodies, bars, bodies on a spine,
// kit fasteners, windows, groove rings, knurl, cuts), one union, one finish.
//
//   node docs/plans/3d-replan/handover/T1a/build.ts <out>
//
// Writes <out>/high/{weapon,recipe}.json and, unless NOPLAIN, <out>/plain/{weapon,recipe}.json (the
// shallow detail statements dropped with plainDoc, for the bake). Env: PART=front,pan,rx,top,grip
// (only those groups), ROUND (round switches), DISK (build store), NOFIN, FIN (chamfer m),
// MESH_TOL, MESH_ANG, FACELIST=<step id>, REPLIES=a,b, DRY (recipe only).
import fs from "node:fs";
import path from "node:path";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../../../src/core3d/doc/index.ts";
import type {
  AssetDoc,
  JsonObject,
  Stage,
} from "../../../../../src/core3d/doc/index.ts";
import {
  HardBuilder,
  buildReply,
} from "../../../../../src/core3d/hard/build.ts";
import { featureReply } from "../../../../../src/core3d/hard/features.ts";
import {
  finishLine,
  finishReport,
} from "../../../../../src/core3d/hard/finish.ts";
import { faceList } from "../../../../../src/core3d/hard/refs.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { meshToJSON } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { meshDocument } from "../../../../../src/core3d/place/index.ts";
import { plainDoc } from "../../../../../src/core3d/surface/detail-doc.ts";
import {
  GRIP,
  S,
  gripAt,
  gripBack,
  gripFront,
  gripSide,
  PAN_PROFILE,
} from "./design.ts";
import type { V3 } from "./design.ts";

const [out = "C:/dev-overflow/claude-tmp/T1a/build/r1"] = process.argv.slice(2);
const env = process.env;
const ROUND = Number(env.ROUND ?? 1);
const ONLY = env.PART ? new Set(env.PART.split(",")) : null;
const m = (v: number) => v / 1000;
const M = (p: V3): [number, number, number] => [m(p[0]), m(p[1]), m(p[2])];
/** Left-plane outline point from design [z, y] mm: u = -z, v = y, metres. */
const uv = ([z, y]: [number, number]) => [m(-z), m(y)];
const loop = (pts: [number, number][], names: string[] = []) => ({
  start: uv(pts[0]!),
  segments: pts
    .slice(1)
    .map((p, k) => ({ to: uv(p), ...(names[k] ? { name: names[k] } : {}) })),
  close: true,
});
const mmLoop = (pts: number[][]) => ({
  start: [m(pts[0]![0]!), m(pts[0]![1]!)],
  segments: pts.slice(1).map((p) => ({ to: [m(p[0]!), m(p[1]!)] })),
  close: true,
});

type Step = {
  id: string;
  kind: string;
  stage: Stage;
  inputs: string[];
  params: unknown;
  group: string;
};
const steps: Step[] = [];
const ALL: string[] = [];
const DETAIL: string[] = []; // shallow detail: dropped in the plain build, baked into the maps
let G = "rx";
const add = (
  id: string,
  kind: string,
  stage: Stage,
  inputs: string[],
  params: unknown,
) => steps.push({ id, kind, stage, inputs, params, group: G });
const head = new Map<string, string>();
const part = (n: string) => head.get(n) ?? n;
const body = (id: string, kind: string, params: unknown) => {
  add(id, kind, "form", [], params);
  ALL.push(id);
};
const feat = (
  id: string,
  kind: string,
  host: string,
  params: unknown,
  detail = false,
) => {
  add(id, kind, "features", [part(host)], params);
  head.set(host, id);
  if (detail) DETAIL.push(id);
};
/** A revolved body: profile [t along axis, r] mm about an axis through `at` (mm). */
const rev = (id: string, at: V3, axis: "x" | "y" | "z", prof: number[][]) =>
  body(id, "revolve", {
    section: {
      ...mmLoop(prof),
      frame: {
        origin: M(at),
        xDir: axis === "x" ? [1, 0, 0] : axis === "y" ? [0, 1, 0] : [0, 0, 1],
        normal: axis === "z" ? [1, 0, 0] : [0, 0, 1],
      },
    },
    axis: "x",
  });
/** A turned body along an axis between two points (mm), stations [at mm, d mm]. */
const turned = (
  id: string,
  a: V3,
  b: V3,
  st: number[][],
  segs: unknown[] = [],
  extra = {},
) =>
  body(id, "turned", {
    axis: [M(a), M(b)],
    stations: st.map(([at, d]) => ({ at: m(at!), d: m(d!) })),
    ...(segs.length ? { segments: segs } : {}),
    ...extra,
  });
/** An ellipse as a closed polygon of n sides (mm half sizes), for sections. */
const ell = (a: number, b: number, n = 14) => ({
  start: [m(a), 0],
  segments: Array.from({ length: n - 1 }, (_, k) => {
    const q = ((k + 1) / n) * 2 * Math.PI;
    return { to: [m(Math.cos(q) * a), m(Math.sin(q) * b)] };
  }),
  close: true,
});

const R = S.receiver;
// ================================================================ rx: receiver group
G = "rx";
// the receiver: welded plate box, plate edges chamfered by a border, the lower run set back
body("receiver", "profile", {
  plane: "left",
  outline: loop(
    [
      [R.z1, R.y1],
      [R.z0, R.y1],
      [R.z0, -9],
      [-78, R.y0],
      [14, R.y0],
      [R.z1, -8],
    ],
    ["top", "rear", "heel", "bottom", "rake", "front"],
  ),
  width: m(2 * R.half),
  border: { width: 0.0014, drop: 0.0009 },
  // round 2: the welded plates read as plates: the top plate stands 0.8 mm proud of the sides, the
  // bottom plate 0.6 mm, each with a small chamfer (round 1: one plain slab)
  ...(ROUND >= 2
    ? {
        panel: [
          {
            region: {
              above: [
                [-0.04, 0.008],
                [0.11, 0.008],
              ],
            },
            raise: 0.0008,
            edge: { chamfer: [0.0006, 0.0005] },
          },
          {
            region: {
              below: [
                [-0.04, -0.0115],
                [0.11, -0.0115],
              ],
            },
            raise: 0.0006,
            edge: { chamfer: [0.0005, 0.0004] },
          },
        ],
      }
    : {}),
});
// the right side: ejection port and charging slot
feat("eject", "pocket", "receiver", {
  face: "right",
  outline: { rect: [m(20), m(9)] },
  at: [{ rel: "offset_from", point: M([-R.half, 5, -3]), by: [0, 0] }],
  depth: 0.006,
  symmetry: "none",
});
feat("cslot", "pocket", "receiver", {
  face: "right",
  outline: { slot: [m(50), m(5)] },
  at: [{ rel: "offset_from", point: M([-R.half, -4, -48]), by: [0, 0] }],
  depth: 0.004,
  symmetry: "none",
});
// the plate offcut welded on the left, raw steel, four odd bolts
body("patch", "profile", {
  plane: "left",
  outline: loop([
    [-72, 9],
    [-28, 10.5],
    [-22, -11],
    [-64, -13],
  ]),
  width: m(1.6),
  centre: m(R.half + 0.8),
  border: { width: 0.0008, drop: 0.0004 },
});
const patchBolts: [string, number, number, number, string][] = [
  ["hex", -61, 3, 0.0045, "boss"],
  ["socket", -36, 5, 0.004, "boss"],
  ["slot", -31, -5, 0.0045, "boss"],
  ["plug", -55, -7.5, 0.0045, "boss"],
];
patchBolts.forEach(([kind, z, y, d, seat], k) =>
  add(`pb${k}`, "fastener", "features", [k ? `pb${k - 1}` : "patch"], {
    face: "patch:side_left",
    kind,
    d,
    head_h: 0.0024,
    seat,
    at: [M([R.half + 1.6, y, z])],
  }),
);
head.set("patch", "pb3");
// welds: beads along the patch's top and front edges, along the receiver's top left seam
const bead = (id: string, pts: V3[], r = 0.9) => {
  if (ROUND >= 2) DETAIL.push(id);
  return body(id, "bar", {
    section: { circle: { center: [0, 0], radius: m(r) } },
    path: { points: pts.map(M), ...(pts.length > 2 ? { radius: 0.003 } : {}) },
    mesh: { tolerance: 0.0003, angle: 0.7 },
  });
};
bead("w_patch", [
  [R.half + 0.3, 9.3, -70],
  [R.half + 0.3, 10.7, -29],
  [R.half + 0.3, -10, -22.5],
]);
bead("w_top", [
  [R.half - 0.4, R.y1 - 0.4, R.z0 + 2],
  [R.half - 0.4, R.y1 - 0.4, R.z1 - 2],
]);
// the feed throat under the pan
body("throat", "profile", {
  plane: "left",
  outline: loop([
    [-50, 20.5],
    [-16, 20.5],
    [-12, 12],
    [-54, 12],
  ]),
  width: m(18),
  across: { chamfer: 0.001 },
});
// the pan latch: a small lever on the throat's left
body("latch", "profile", {
  plane: "left",
  outline: loop([
    [-22, 19],
    [-34, 19],
    [-36, 15],
    [-22, 16],
  ]),
  width: m(2),
  centre: m(9 + 1),
  across: { chamfer: 0.0004 },
});
// the rear: a big hex nut welded on as the end cap, the buffer bolt's head through it
turned(
  "end_nut",
  [0, -1, -84.5],
  [0, -1, -94],
  [
    [0, 20.8],
    [9.5, 20.8],
  ],
  [{ facets: 6, ends: { chamfer: 0.0012 } }],
);
turned(
  "end_bolt",
  [0, -1, -93.5],
  [0, -1, -99],
  [
    [0, 9],
    [5.5, 9],
  ],
  [{ facets: 6, ends: { chamfer_b: 0.0008 } }],
);
// the bolt handle: a bent rod out of the charging slot, a black knob, knurled
body("handle", "bar", {
  section: { circle: { center: [0, 0], radius: m(2.4) } },
  path: {
    points: [M([-8, -4, -30]), M([-22, -4, -30]), M([-25, -4, -37])],
    radius: 0.004,
  },
  mesh: { tolerance: 0.0003, angle: 0.5 },
});
rev("knob", [-24.5, -4, -38.5], "x", [
  [0, 0],
  [0, -3],
  [-2, -5.5],
  [-8, -5.5],
  [-10, -3.5],
  [-10, 0],
]);
// the rear post (half the bridge's legs) welded to the receiver top
body("rear_post", "bar", {
  section: { rect: [m(12), m(4)] },
  path: { points: [M([0, R.y1 - 1, -86]), M([0, 54, -86])] },
});
bead("w_rpost", [
  [6.4, R.y1 + 0.3, -88.5],
  [6.4, R.y1 + 0.3, -83.5],
]);

// ================================================================ pan group
G = "pan";
rev(
  "pan",
  [0, 0, S.pan.centreZ],
  "y",
  PAN_PROFILE.map(([y, r]) => [y, -r]),
);
// stamped radial ribs on the lid
for (let k = 0; k < 8; k++) {
  const a = (k / 8) * 2 * Math.PI + Math.PI / 8;
  if (ROUND >= 2) DETAIL.push(`rib${k}`);
  body(`rib${k}`, "bar", {
    section: { circle: { center: [0, 0], radius: m(1.5) } },
    path: {
      points: [
        M([Math.cos(a) * 27, 43.6, S.pan.centreZ + Math.sin(a) * 27]),
        M([Math.cos(a) * 49, 43.6, S.pan.centreZ + Math.sin(a) * 49]),
      ],
    },
  });
}
// the winding key: brass stem, a folded wing
rev("key_stem", [0, 45, S.pan.centreZ], "y", [
  [0, 0],
  [0, -5],
  [4.5, -5],
  [4.5, 0],
]);
body("key_wing", "body", {
  along: "y",
  stations: [0.049, 0.0515].map((at, k) => ({
    at,
    name: `w${k}`,
    section: {
      start: [m(-5), m(-S.pan.centreZ - 10)],
      segments: [
        { to: [m(-5), m(-S.pan.centreZ + 10)] },
        {
          to: [m(5), m(-S.pan.centreZ + 10)],
          through: [0, m(-S.pan.centreZ + 15)],
        },
        { to: [m(5), m(-S.pan.centreZ - 10)] },
        {
          to: [m(-5), m(-S.pan.centreZ - 10)],
          through: [0, m(-S.pan.centreZ - 15)],
        },
      ],
      close: true,
    },
  })),
});

// ================================================================ front group
G = "front";
turned(
  "barrel",
  [0, 0, S.barrel.z0],
  [0, 0, S.barrel.z1],
  [
    [0, 14],
    [S.barrel.z1 - S.barrel.z0, 14],
  ],
  [],
  { bore: { d: m(9) } },
);
// the pipe union: octagonal, its two halves stepped
turned(
  "union",
  [0, 0, 22],
  [0, 0, 34],
  [
    [0, 25],
    [5, 25],
    [5, 22],
    [7, 22],
    [7, 25],
    [12, 25],
  ],
  [
    { facets: 8, ends: { chamfer_a: 0.001 } },
    null,
    { facets: 8, ends: { chamfer_b: 0.001 } },
  ],
);
// round 3: the union welded to the receiver's front plate, a burnt bead round it
if (ROUND >= 3)
  rev("w_union", [0, 0, 0], "z", [
    [21.2, -11.5],
    [21.6, -13.4],
    [22.6, -14.3],
    [23.8, -13.6],
    [24.2, -11.5],
  ]);
// the shroud: perforated exhaust pipe, bored
turned(
  "shroud",
  [0, 0, S.shroud.z0],
  [0, 0, S.shroud.z1],
  [
    [0, 24],
    [S.shroud.z1 - S.shroud.z0, 24],
  ],
  [],
  { bore: { d: m(21) }, mesh: { tolerance: 0.0003, angle: 0.5 } },
);
// round 5: round drilled holes, each a pocket on the round face through the wall (rounds 1 to 4:
// `windows`, which cut square openings: the shroud read as a cage of square bars)
[52, 62, 72, 82].forEach((z, k) => {
  if (ROUND < 5)
    feat(`holes${k}`, "windows", "shroud", {
      on: "shroud:seg0.round",
      count: 6,
      width: m(5),
      length: m(5),
      station: m(z - S.shroud.z0),
      angle: (k % 2) * 30,
      ends: "round",
    });
  else
    for (let j = 0; j < 6; j++)
      feat(
        `hole${k}_${j}`,
        "pocket",
        "shroud",
        {
          face: "shroud:seg0.round",
          outline: { circle: m(5) },
          at: { angle: j * 60 + (k % 2) * 30, station: m(z - S.shroud.z0) },
          depth: ROUND >= 6 ? m(1.2) : "through",
          symmetry: "none",
        },
        // round 6: blind and baked (round 5: through holes cut both walls and split the unwrap
        // into 41561 charts at 1.1 texels per mm); round 7: blind but kept as geometry (round 6:
        // the bake through a 1.5 mm wall met the bore and drew streaks, no holes)
        ROUND === 6,
      );
});
// two hose clamps: band, screw housing on top, the worm screw across
for (const [k, z] of [44, 88].entries()) {
  turned(
    `clamp${k}`,
    [0, 0, z - 4],
    [0, 0, z + 4],
    [
      [0, 25.8],
      [8, 25.8],
    ],
  );
  body(`cbox${k}`, "profile", {
    plane: "left",
    outline: loop([
      [z + 5, 16.5],
      [z - 5, 16.5],
      [z - 5, 11.5],
      [z + 5, 11.5],
    ]),
    width: m(8),
    across: { round: 0.0012 },
  });
  turned(
    `cscrew${k}`,
    [4, 14.6, z],
    [7.5, 14.6, z],
    [
      [0, 5],
      [3.5, 5],
    ],
    [{ facets: 6 }],
  );
}
// the collar under the front post, a pinch bolt on its left
turned(
  "collar",
  [0, 0, 94],
  [0, 0, 102],
  [
    [0, 27.2],
    [8, 27.2],
  ],
  [{ ends: { chamfer: 0.0006 } }],
);
turned(
  "collar_bolt",
  [13, 4, 98],
  [17.5, 4, 98],
  [
    [0, 7],
    [4.5, 7],
  ],
  [{ facets: 6, ends: { chamfer_b: 0.0006 } }],
);
// the brake: a hex coupling nut, bored, two ports a side, welded on with a bead
turned(
  "brake",
  [0, 0, S.brake.z0],
  [0, 0, S.brake.z1],
  [
    [0, S.brake.flats],
    [S.brake.z1 - S.brake.z0, S.brake.flats],
  ],
  [{ facets: 6, turn: 30, ends: { chamfer: 0.0015 } }],
  { bore: { d: m(11) } },
);
for (const [k, z] of [138, 150].entries()) {
  add(`portp${k}`, "profile", "form", [], {
    plane: "left",
    outline: loop([
      [z + 3.5, 4],
      [z - 3.5, 4],
      [z - 3.5, -4],
      [z + 3.5, -4],
    ]),
    width: 0.04,
    across: "flat",
  });
  add(`port${k}`, "cut", "features", [part("brake"), `portp${k}`], {});
  head.set("brake", `port${k}`);
}
rev("bead", [0, 0, 0], "z", [
  [123.5, -7],
  [124.5, -8.4],
  [126.5, -9.2],
  [128.4, -8.6],
  [128.4, -7],
]);
// the front post on the collar, copper wire wound where they meet
body("front_post", "bar", {
  section: { rect: [m(10), m(4)] },
  path: { points: [M([0, 13, 98]), M([0, 54, 98])] },
});
body("wire", "bar", {
  section: { circle: { center: [0, 0], radius: m(0.6) } },
  path: {
    points: Array.from({ length: 19 }, (_, i): [number, number, number] => {
      const a = (i / 6) * 2 * Math.PI;
      return M([Math.cos(a) * 5.8, 17 + i * 0.55, 98 + Math.sin(a) * 2.8]);
    }),
    radius: 0.0015,
  },
  mesh: { tolerance: 0.0004, angle: 0.9 },
});

// ================================================================ top group: the bridge and sights
G = "top";
body("bridge", "profile", {
  plane: "left",
  outline: loop([
    [104, 56.5],
    [-92, 56.5],
    [-92, 53],
    [104, 53],
  ]),
  width: m(16),
  across: { chamfer: 0.0007 },
});
rev("rear_sight", [0, S.sight.y, 0], "z", [
  [S.sight.rearZ - 1, -2],
  [S.sight.rearZ - 1, -6.5],
  [S.sight.rearZ + 1, -6.5],
  [S.sight.rearZ + 1, -2],
]);
body("front_sight", "profile", {
  plane: "left",
  outline: loop([
    [S.sight.frontZ + 3.5, 56],
    [S.sight.frontZ - 3.5, 56],
    [S.sight.frontZ - 1.2, S.sight.y + 1.5],
    [S.sight.frontZ + 1.2, S.sight.y + 1.5],
  ]),
  width: m(2.4),
});

// ================================================================ grip group
G = "grip";
const spine = { spine: [M(S.grip.top), M(S.grip.bottom)] };
const gl = Math.hypot(
  S.grip.bottom[1] - S.grip.top[1],
  S.grip.bottom[2] - S.grip.top[2],
);
/** An egg section: half width a across, half depths toward each side of the spine's plane. */
const egg = (a: number, bp: number, bn: number, n = 16) => ({
  start: [m(a), 0],
  segments: Array.from({ length: n - 1 }, (_, k) => {
    const q = ((k + 1) / n) * 2 * Math.PI;
    const s = Math.sin(q);
    return { to: [m(Math.cos(q) * a), m(s * (s > 0 ? bp : bn))] };
  }),
  close: true,
});
// round 2: the handle shaped as a whole tool handle: a ferrule at the top, a finger flat in front,
// a palm swell behind, a flared and rounded butt (round 1: one ellipse scaled along the spine)
const GS = env.GRIP_FLIP ? -1 : 1;
const gst: [number, number, number, number][] = [
  [0, 12, 14, 15],
  [0.1, 13, 15, 16.5],
  [0.3, 14, 15.2, 17.8],
  [0.45, 14.5, 16.4, 18.6],
  [0.65, 14.8, 16, 18.2],
  [0.85, 14, 15.3, 17.4],
  [0.93, 15, 16.6, 18.2],
  [0.985, 15.4, 17, 18.6],
  [1, 13.8, 15.4, 17],
];
body("grip", "body", {
  along: spine,
  stations: gst.map(([t, a, bf, bb], k) => ({
    at: m(t * gl),
    name: `g${k}`,
    section: GS > 0 ? egg(a, bf, bb) : egg(a, bb, bf),
  })),
});
body("ferrule", "body", {
  along: spine,
  stations: [
    {
      at: 0,
      name: "a",
      section: GS > 0 ? egg(13.2, 15.2, 16.2) : egg(13.2, 16.2, 15.2),
    },
    {
      at: m(0.075 * gl),
      name: "b",
      section: GS > 0 ? egg(13.9, 15.9, 17.2) : egg(13.9, 17.2, 15.9),
    },
  ],
});
const wrap = (
  id: string,
  t0: number,
  t1: number,
  a0: number,
  f0: number,
  b0: number,
  a1: number,
  f1: number,
  b1: number,
) =>
  body(id, "body", {
    along: spine,
    stations: [
      {
        at: m(t0 * gl),
        name: "a",
        section: GS > 0 ? egg(a0, f0, b0) : egg(a0, b0, f0),
      },
      {
        at: m(t1 * gl),
        name: "b",
        section: GS > 0 ? egg(a1, f1, b1) : egg(a1, b1, f1),
      },
    ],
  });
wrap("tape", 0.3, 0.42, 15.0, 16.2, 18.8, 15.4, 17.2, 19.4);
wrap("cloth", 0.72, 0.86, 15.8, 17.0, 19.2, 15.0, 16.3, 18.4); // the strap down the grip's back
body("strap", "bar", {
  section: { rect: [m(14), m(3)] },
  path: {
    points: [
      M([0, R.y0 + 2, -76]),
      M(gripBack(0.08, 1.4)),
      M(gripBack(0.92, 1.4)),
      M(gripBack(1, 0.2)),
    ],
    radius: 0.004,
  },
});
// the trigger guard: bent flat bar
body("guard", "bar", {
  section: { rect: [m(10), m(4.5)] },
  path: {
    points: [
      M([0, R.y0 + 1, 11]),
      M([0, -42, 9]),
      M([0, -48, -4]),
      M([0, -47, -32]),
      M(gripFront(0.36, -1)),
    ],
    radius: 0.005,
  },
});
body("trigger", "profile", {
  plane: "left",
  outline: loop([
    [2, R.y0 + 0.5],
    [-5, R.y0 + 0.5],
    [-9, -24],
    [-12, -34],
    [-9, -37],
    [-5, -28],
    [-1, -21],
  ]),
  width: m(6),
  across: { round: 0.0015 },
});
// two hex bolts through the wood, each side
for (const [k, t] of [0.36, 0.76].entries()) {
  const c = gripAt(t);
  const half = gripSide(t).at(0)!;
  turned(
    `gbolt${k}`,
    [half - 1.5, c[1], c[2]],
    [half + 2.4, c[1], c[2]],
    [
      [0, 11],
      [3.9, 11],
    ],
    [{ facets: 6, ends: { chamfer_b: 0.0007 } }],
  );
  turned(
    `gnut${k}`,
    [-half + 1.5, c[1], c[2]],
    [-half - 2.4, c[1], c[2]],
    [
      [0, 10],
      [3.9, 10],
    ],
    [{ facets: 6, ends: { chamfer_b: 0.0007 } }],
  );
}

// ================================================================ the union, the finish
const keepStep = (s: Step) => !ONLY || ONLY.has(s.group);
const kept = steps.filter(keepStep);
const keptIds = new Set(kept.map((s) => s.id));
const inputs = ALL.filter((id) => keptIds.has(id)).map(part);
const all: Step[] = [...kept];
all.push({
  id: "gun",
  kind: "union",
  stage: "features",
  inputs,
  params: { weld: 0.0008 },
  group: "",
});
if (!env.NOFIN)
  all.push({
    id: "fin",
    kind: "finish",
    stage: "finish",
    inputs: ["gun"],
    params: {
      clamp: true,
      rules: [{ chamfer: Number(env.FIN ?? 0.0005), edges: "outer" }],
    },
    group: "",
  });

const docOf = (): AssetDoc =>
  addOps(
    createDoc({ name: "pistol", solids: [{ name: "w", kind: "exact" }] }).doc,
    all.map((s) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: s.stage,
      params: s.params as JsonObject,
      inputs: s.inputs,
      names: [],
    })),
  ).doc;
const doc = docOf();
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(
  path.join(out, "detail.json"),
  JSON.stringify(DETAIL.filter((id) => all.some((s) => s.id === id))),
);
const writeRecipe = (d: AssetDoc, dir: string) => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "recipe.json"),
    JSON.stringify(
      d.ops.map((o) => ({
        id: o.id,
        kind: o.kind,
        stage: o.stage,
        inputs: o.inputs,
        params: o.params,
      })),
      null,
      1,
    ),
  );
};
if (env.DRY) {
  writeRecipe(doc, path.join(out, "high"));
  console.log(`dry: ${all.length} statements, detail ${DETAIL.join(",")}`);
  process.exit(0);
}
const cad = await loadCad();
const b = new HardBuilder(cad, { ...(env.DISK ? { disk: env.DISK } : {}) });
const T0 = performance.now();
const run = async (d: AssetDoc, dir: string) => {
  writeRecipe(d, dir);
  const t = performance.now();
  const r = await b.build(d, {});
  console.log(
    `== ${path.basename(dir)}: ${r.ran.length} ran of ${d.ops.length}, ${Math.round(performance.now() - t)} ms`,
  );
  for (const l of buildReply(r)) console.log(l.slice(0, 1500));
  for (const id of (env.REPLIES ?? "").split(",").filter(Boolean)) {
    const v = r.results.get(id);
    console.log(
      `reply ${id}: ${v instanceof Part ? (featureReply(v) ?? "(none)") : "(no part)"}`.slice(
        0,
        1500,
      ),
    );
  }
  if (env.FACELIST) {
    const v = r.results.get(env.FACELIST);
    if (v instanceof Part)
      for (const l of faceList(cad, v)) console.log(`  ${l}`);
  }
  const last = r.results.get(r.last!);
  if (last instanceof Part) {
    const rep = finishReport(last);
    if (rep) console.log(finishLine(rep));
    const md = meshDocument(cad, last, d, {
      tolerance: Number(env.MESH_TOL ?? 0.0002),
      angle: Number(env.MESH_ANG ?? 0.35),
    });
    for (const l of md.lines) console.log(l.slice(0, 1500));
    fs.writeFileSync(
      path.join(dir, "weapon.json"),
      JSON.stringify(meshToJSON(md.mesh)),
    );
    console.log(
      `-> ${dir} (model "${r.last}", ${md.mesh.triangles.length / 3} triangles)`,
    );
  }
};
await run(doc, path.join(out, "high"));
if (!env.NOPLAIN && DETAIL.length) {
  const p = plainDoc(
    doc,
    DETAIL.filter((id) => keptIds.has(id)),
  );
  console.log(p.text);
  await run(p.doc, path.join(out, "plain"));
}
console.log(`build total ${((performance.now() - T0) / 1000).toFixed(1)} s`);
process.exit(0);
