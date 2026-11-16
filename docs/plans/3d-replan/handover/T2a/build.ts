// T2a use run (not product code): the scrap pan pistol's second pass, built from design.ts with the
// hard statements (a bent-plate receiver from an across section, turned and revolved bodies, bars,
// a carved grip as one smooth body through arc sections, wound wrap turns, kit fasteners, cuts),
// one union, one finish. First pass: handover/T1a/build.ts.
//
//   node docs/plans/3d-replan/handover/T2a/build.ts <out>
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
import { S, PAN_PROFILE } from "./design.ts";
import type { V3 } from "./design.ts";

const [out = "C:/dev-overflow/claude-tmp/T2a/build/r1"] = process.argv.slice(2);
const env = process.env;
const ROUND = Number(env.ROUND ?? 7); // T1a's round switches; T2a builds on its round 7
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
const rev = (
  id: string,
  at: V3,
  axis: "x" | "y" | "z",
  prof: number[][],
  extra = {},
) =>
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
    ...extra,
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
  // T2a: the ends cut by hand (a slight jog in the rear and front cuts); the bottom drawn below
  // the section so the bend shapes it
  outline: env.RX_OLD
    ? loop(
        [
          [R.z1, R.y1],
          [R.z0, R.y1],
          [R.z0, -9],
          [-78, R.y0],
          [14, R.y0],
          [R.z1, -8],
        ],
        ["top", "rear", "heel", "bottom", "rake", "front"],
      )
    : loop(
        [
          [R.z1, R.y1],
          [R.z0, R.y1],
          [R.z0 - 0.5, 1.5],
          [R.z0, -9],
          [-77, R.y0 - 1.5],
          [15, R.y0 - 1.5],
          [R.z1 + 0.3, -7],
          [R.z1 - 0.3, 3],
        ],
        ["top", "rear", "rear_b", "heel", "bottom", "rake", "front", "front_b"],
      ),
  width: m(2 * R.half + 1.2),
  // T2a: a bent channel: the sides folded round the bottom on a 3 mm bend, the top a flat plate
  // 2.4 mm thick standing 0.6 mm over the sides (T1a: a bordered slab with raised zones)
  ...(env.RX_OLD
    ? { border: { width: 0.0014, drop: 0.0009 } }
    : {
        across: {
          section: (() => {
            const h = R.half,
              o = 0.6,
              tp = R.y1 - 2.4,
              bt = R.y0,
              r = 3;
            const k = r * (1 - Math.SQRT1_2);
            const P = (x: number, y: number) => [m(x), m(y)];
            return {
              start: P(-h - o, R.y1 + 2),
              segments: [
                { to: P(h + o, R.y1 + 2) },
                { to: P(h + o, tp) },
                { to: P(h, tp) },
                { to: P(h, bt + r) },
                { to: P(h - r, bt), through: P(h - k, bt + k) },
                { to: P(-h + r, bt) },
                { to: P(-h, bt + r), through: P(-h + k, bt + k) },
                { to: P(-h, tp) },
                { to: P(-h - o, tp) },
              ],
              close: true,
            };
          })(),
        },
      }),
  ...(ROUND >= 2 && env.RX_OLD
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
// T2a: the top plate welded along both sides under its overhang, a weld line along the bottom
// where the channel was closed, a bead round the end nut and where the throat meets the top
if (env.RX_OLD)
  bead("w_top", [
    [R.half - 0.4, R.y1 - 0.4, R.z0 + 2],
    [R.half - 0.4, R.y1 - 0.4, R.z1 - 2],
  ]);
else {
  for (const [id, s] of [
    ["w_top", 1],
    ["w_topr", -1],
  ] as const)
    bead(
      id,
      [
        [s * (R.half + 0.15), R.y1 - 2.7, R.z0 + 1.5],
        [s * (R.half + 0.15), R.y1 - 2.7, R.z1 - 1.5],
      ],
      0.75,
    );
  bead(
    "w_bot",
    [
      [0, R.y0 - 0.1, -74],
      [0, R.y0 - 0.1, 12],
    ],
    0.8,
  );
  bead(
    "w_throat",
    [
      [9.2, R.y1 + 0.2, -49],
      [9.2, R.y1 + 0.2, -15.5],
    ],
    0.7,
  );
}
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
  // T2a: a finer chord on the pan so its rims do not show facets in the outline
  { mesh: { tolerance: 0.00006, angle: 0.12 } },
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
        // T2a: blind and baked (the plain shroud has none), cage 1.4 mm so rays stay in the wall
        !env.HOLES_GEO,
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
// T2a: the handle as one carved piece (a reused wooden tool handle): sections of a squared oval
// (superellipse) drawn as 12 arcs, one smooth surface through 12 stations: a palm swell behind, a
// flatter finger side in front, a worn flat on the left where the thumb lies, a waist, a flared
// butt with a bevel and a flat end (the end grain). The tape and the rag are wound turns: each turn
// a thin sleeve along its own short spine, tilted like a helix, each next turn standing a little
// prouder so the overlap shows as a step; the tape's tucked tail and the rag's knot and two ends.
G = "grip";
const GA = S.grip.top,
  GB = S.grip.bottom;
const gl = Math.hypot(GB[1] - GA[1], GB[2] - GA[2]);
const gdir: V3 = [0, (GB[1] - GA[1]) / gl, (GB[2] - GA[2]) / gl];
const gFront: V3 = [0, gdir[2], -gdir[1]]; // front and a little down
const gAt = (t: number): V3 => [
  GA[0],
  GA[1] + (GB[1] - GA[1]) * t,
  GA[2] + (GB[2] - GA[2]) * t,
];
/** Grip stations [t, half width right (-X), half width left (+X, the thumb side), front, back] mm. */
const GT: [number, number, number, number, number][] = [
  [0, 12.6, 12.6, 14.2, 15.2],
  [0.06, 13.2, 13.0, 14.8, 16.2],
  [0.16, 14.2, 13.2, 15.0, 17.6],
  [0.3, 14.9, 13.6, 15.2, 19.0],
  [0.42, 15.2, 14.2, 15.4, 19.4],
  [0.56, 15.0, 14.8, 15.2, 18.8],
  [0.7, 14.4, 14.4, 14.8, 17.6],
  [0.8, 14.0, 14.0, 14.6, 17.0],
  [0.9, 15.0, 15.0, 15.8, 18.4],
  [0.962, 16.0, 16.0, 16.8, 19.4],
  [0.988, 15.6, 15.6, 16.4, 19.0],
  [1, 14.8, 14.8, 15.6, 18.2],
];
const gSize = (t: number): [number, number, number, number] => {
  t = Math.min(1, Math.max(0, t));
  for (let k = 1; k < GT.length; k++) {
    const a = GT[k - 1]!,
      b = GT[k]!;
    if (t <= b[0]) {
      const f = (t - a[0]) / (b[0] - a[0]);
      const s = f * f * (3 - 2 * f);
      return a.slice(1).map((v, i) => v + (b[i + 1]! - v) * s) as [
        number,
        number,
        number,
        number,
      ];
    }
  }
  return GT[GT.length - 1]!.slice(1) as [number, number, number, number];
};
/** The thumb flat: the left side squarer (a higher exponent) over the upper half. */
const thumbN = (t: number) =>
  2.4 + 1.4 * Math.max(0, 1 - Math.abs(t - 0.3) / 0.22);
/** A grip section point at angle q (0 = left +X, pi/2 = front), pushed out by `off` mm. */
const gPt = (t: number, q: number, off = 0): [number, number] => {
  const [ar, al, f, b] = gSize(t);
  const c = Math.cos(q),
    s = Math.sin(q);
  const nx = c > 0 ? thumbN(t) : 2.4;
  const ny = s > 0 ? 2.9 : 2.2; // the finger side flatter than the palm side
  const x = Math.sign(c) * Math.abs(c) ** (2 / nx) * ((c > 0 ? al : ar) + off);
  const y = Math.sign(s) * Math.abs(s) ** (2 / ny) * ((s > 0 ? f : b) + off);
  return [x, y];
};
/** A section of 12 arcs through 24 points of the grip at t, `off` mm out. */
const gSec = (t: number, off = 0) => {
  const P = Array.from({ length: 24 }, (_, k) =>
    gPt(t, (k / 24) * 2 * Math.PI, off),
  );
  return {
    start: [m(P[0]![0]), m(P[0]![1])],
    segments: Array.from({ length: 12 }, (_, k) => ({
      to: [m(P[(2 * k + 2) % 24]![0]), m(P[(2 * k + 2) % 24]![1])],
      through: [m(P[2 * k + 1]![0]), m(P[2 * k + 1]![1])],
    })),
    close: true,
  };
};
/** World point (mm) on the grip at t, angle q degrees (0 left, 90 front, 270 back), off mm out. */
const gSurf = (t: number, qDeg: number, off = 0): V3 => {
  const [x, y] = gPt(t, (qDeg * Math.PI) / 180, off);
  const c = gAt(t);
  return [x, c[1] + gFront[1] * y, c[2] + gFront[2] * y];
};
// measured on the built mesh: a section on this spine has its x toward -X and its y toward the
// back (both turned half round from the world sides), so the drawn section is turned to match
// (T1a's eggs were symmetric across, and their larger depth, meant for the palm, lay in front)
const gSecS = (t: number, off = 0) => {
  const s = gSec(t, off);
  const f = (p: number[]) => [-p[0]!, -p[1]!];
  return {
    start: f(s.start),
    segments: s.segments.map((g) => ({ to: f(g.to), through: f(g.through) })),
    close: true,
  };
};
body("grip", "body", {
  along: { spine: [M(GA), M(GB)] },
  smooth: true,
  stations: GT.map(([t], k) => ({
    at: m(t * gl),
    name: `g${k}`,
    section: gSecS(t),
  })),
});
// the ferrule: a steel ring on the top of the handle
body("ferrule", "body", {
  along: { spine: [M(GA), M(gAt(0.075))] },
  stations: [
    { at: 0, name: "a", section: gSecS(0, 0.9) },
    { at: m(0.075 * gl), name: "b", section: gSecS(0.075, 0.9) },
  ],
});
/** One wound turn: a sleeve w mm wide centred at t, `off` mm proud, tilted `tilt` degrees. */
const turn = (id: string, t: number, w: number, off: number, tilt: number) => {
  const a = (tilt * Math.PI) / 180;
  const d: V3 = [
    0,
    gdir[1] * Math.cos(a) + gFront[1] * Math.sin(a),
    gdir[2] * Math.cos(a) + gFront[2] * Math.sin(a),
  ];
  const c = gAt(t);
  const p0: V3 = [0, c[1] - (d[1] * w) / 2, c[2] - (d[2] * w) / 2];
  const p1: V3 = [0, c[1] + (d[1] * w) / 2, c[2] + (d[2] * w) / 2];
  const dt = w / 2 / gl;
  body(id, "body", {
    along: { spine: [M(p0), M(p1)] },
    smooth: true,
    stations: [
      { at: 0, name: "a", section: gSecS(t - dt, off) },
      { at: m(w / 2), name: "m", section: gSecS(t, off + 0.12) },
      { at: m(w), name: "b", section: gSecS(t + dt, off) },
    ],
  });
};
// black tape: four turns, 7.5 mm wide at 6 mm pitch, each 0.22 mm prouder (tape 0.25 mm thick)
const TAPE_T = (k: number) => 0.29 + (k * 6) / gl;
[0, 1, 2, 3].forEach((k) =>
  turn(`tape${k}`, TAPE_T(k), 7.5, 0.35 + 0.22 * k, 4),
);
// the tape's tail: a short strip lying on the left side, its end lifted off the wood
body("tape_tail", "bar", {
  section: { rect: [m(6.5), m(0.4)] },
  path: {
    points: [
      gSurf(TAPE_T(3) + 0.004, 85, 1.3),
      gSurf(TAPE_T(3) + 0.012, 50, 1.3),
      gSurf(TAPE_T(3) + 0.022, 18, 1.35),
      gSurf(TAPE_T(3) + 0.034, -12, 1.6),
      gSurf(TAPE_T(3) + 0.044, -30, 2.8),
    ].map(M),
    radius: 0.003,
  },
});
// the red rag: three turns of thicker cloth the other way round, a knot on the left front, two ends
const RAG_T = (k: number) => 0.705 + (k * 6.5) / gl;
[0, 1, 2].forEach((k) => turn(`rag${k}`, RAG_T(k), 8.5, 0.6 + 0.4 * k, -5));
const KNOT_T = 0.76;
const knotAt = gSurf(KNOT_T, 38, 3.6);
// T2a r3: the knot a flattened bun pressed on the rag (r2: a round ball that read as a pin head)
body("rag_knot", "body", {
  along: {
    spine: [M(gSurf(KNOT_T, 38, 1.2)), M(gSurf(KNOT_T, 38, 5.6))],
  },
  smooth: true,
  stations: [
    { at: 0, name: "a", section: ell(5.2, 3.6, 16) },
    { at: 0.0022, name: "b", section: ell(5.6, 4.1, 16) },
    { at: 0.0044, name: "c", section: ell(3.4, 2.4, 16) },
  ],
});
body("rag_end0", "bar", {
  section: { rect: [m(5.5), m(1.1)] },
  path: {
    points: [
      knotAt,
      gSurf(KNOT_T + 0.08, 52, 3.6),
      gSurf(KNOT_T + 0.18, 66, 3.4),
      gSurf(KNOT_T + 0.23, 70, 5.6),
    ].map(M),
    radius: 0.004,
  },
});
body("rag_end1", "bar", {
  section: { rect: [m(4.5), m(1.1)] },
  path: {
    points: [
      knotAt,
      gSurf(KNOT_T + 0.06, 25, 3.2),
      gSurf(KNOT_T + 0.14, 12, 3.2),
      gSurf(KNOT_T + 0.18, 8, 4.9),
    ].map(M),
    radius: 0.004,
  },
});
// the strap down the grip's back, following the palm swell, bent under the receiver
const back = (t: number, off: number) => gSurf(t, 270, off);
body("strap", "bar", {
  section: { rect: [m(14), m(2.6)] },
  path: {
    points: [
      [0, R.y0 + 1.6, -74] as V3,
      back(0.07, 1.3),
      back(0.25, 1.3),
      back(0.42, 1.3),
      back(0.6, 1.3),
      back(0.8, 1.3),
      back(0.95, 1.3),
      back(0.99, 1.1),
    ].map(M),
    radius: 0.0045,
  },
});
// two dome-head screws through the strap into the wood
for (const [k, t] of [0.18, 0.62].entries())
  turned(`sscrew${k}`, back(t, 2.2), back(t, 4.3), [
    [0, 7.2],
    [0.9, 7.0],
    [1.5, 5.6],
    [2.1, 3.0],
  ]);
// the trigger guard: bent flat bar, its rear end bolted to the grip's front
body("guard", "bar", {
  section: { rect: [m(10), m(4.5)] },
  path: {
    points: [
      M([0, R.y0 + 1, 11]),
      M([0, -42, 9]),
      M([0, -48, -4]),
      M([0, -47, -32]),
      M(gSurf(0.36, 90, -0.6)),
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
// two hex bolts through the wood, seated on washers, nuts and the bolts' ends on the right
for (const [k, t] of [0.2, 0.6].entries()) {
  const c = gAt(t);
  const [ar, al] = gSize(t);
  turned(
    `gwash${k}`,
    [al - 0.6, c[1], c[2]],
    [al + 0.8, c[1], c[2]],
    [
      [0, 13],
      [1.4, 13],
    ],
  );
  turned(
    `gbolt${k}`,
    [al + 0.6, c[1], c[2]],
    [al + 4.4, c[1], c[2]],
    [
      [0, 10],
      [3.8, 10],
    ],
    [{ facets: 6, ends: { chamfer_b: 0.0007 } }],
  );
  turned(
    `gnwash${k}`,
    [-ar + 0.6, c[1], c[2]],
    [-ar - 0.8, c[1], c[2]],
    [
      [0, 12],
      [1.4, 12],
    ],
  );
  turned(
    `gnut${k}`,
    [-ar - 0.6, c[1], c[2]],
    [-ar - 4.6, c[1], c[2]],
    [
      [0, 9.5],
      [4, 9.5],
    ],
    [{ facets: 6, ends: { chamfer_b: 0.0007 } }],
  );
  turned(
    `gstud${k}`,
    [-ar - 4.4, c[1], c[2]],
    [-ar - 6.2, c[1], c[2]],
    [
      [0, 5.5],
      [1.8, 5.2],
    ],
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
