// P2.33e use run (not product code): the compact weapon's front block built alone, from P2.33c's
// build.ts (itself P2.31's build reduced to one part). The part: the front plate with its two bolt
// rings and the capsule in its pocket, the notched block under it, the muzzle with its castellations
// and its rail, the slanted toothed ring, the drum with the slotted collar, the bent tubes, the
// red-brown capsule in its long pocket on the lower band. Context (plain, cut off behind side x 430):
// the top housing, the receiver, the lower band, the fluted tube. ROUND picks the round's statements
// (each round's change is commented where it is stated). One process builds the detailed document
// and, with PLAIN, the plain one (`plainDoc`) for the detail bake.
//
//   node docs/plans/3d-replan/handover/P2.33e/build.ts <tracing doc> <out>
//
// Writes <out>/high/{weapon,recipe}.json and, with PLAIN=<ids>, <out>/plain/{weapon,recipe}.json.
// The tracing state is private (its path is the first argument). Picture points ("px") are the
// side view's pixels, turned into metres with the tracing state's scale, origin at (778, 260).
// Env: ROUND, PLAIN, DISK (build store), FACELIST=<step id>, REPLIES=a,b, FD (JSON overrides).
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
import { partMesh } from "../../../../../src/core3d/place/index.ts";
import { plainDoc } from "../../../../../src/core3d/surface/detail-doc.ts";

const [docPath, out = "evidence/P2.33e/run"] = process.argv.slice(2);
if (!docPath) {
  console.log("usage: build.ts <tracing doc> <out>");
  process.exit(2);
}
const env = process.env;
const ROUND = Number(env.ROUND ?? 1);
const F = JSON.parse(env.FD ?? "{}");
const ORIGIN: [number, number] = [778, 260];
const tdoc = JSON.parse(fs.readFileSync(docPath, "utf8"));
const mpp: number = tdoc.references.pictures[0].scale.metres_per_px;
/** Picture pixel to world: [X, Y, Z] with X across (+X the near side), Y up, Z toward the muzzle. */
const px = (x: number, y: number, X = 0): [number, number, number] => [
  X,
  -(y - ORIGIN[1]) * mpp,
  -(x - ORIGIN[0]) * mpp,
];
const Y = (y: number) => -(y - ORIGIN[1]) * mpp;
const Z = (x: number) => -(x - ORIGIN[0]) * mpp;
/** Position along a left-view outline's u (u runs toward the butt). */
const U = (x: number) => (x - ORIGIN[0]) * mpp;
const L = (p: number) => p * mpp;
const at = (x: number, y: number) => [
  { rel: "offset_from", point: px(x, y), by: [0, 0] },
];
/** A closed loop in the left plane from side-picture points; arcs: segment index -> through point. */
const pxLoop = (
  pts: [number, number][],
  arcs: Record<number, [number, number]> = {},
) => ({
  start: [U(pts[0]![0]), Y(pts[0]![1])],
  segments: pts.slice(1).map((p, k) => ({
    to: [U(p[0]), Y(p[1])],
    ...(arcs[k + 1]
      ? { through: [U(arcs[k + 1]![0]), Y(arcs[k + 1]![1])] }
      : {}),
  })),
  close: true,
});
/** A loop of [a, b] points in millimetres to a section loop in metres (arcs: index -> through). */
const mmLoop = (pts: number[][], arcs: Record<number, number[]> = {}) => ({
  start: [pts[0]![0]! / 1000, pts[0]![1]! / 1000],
  segments: pts.slice(1).map((p, k) => ({
    to: [p[0]! / 1000, p[1]! / 1000],
    ...(arcs[k + 1]
      ? { through: [arcs[k + 1]![0]! / 1000, arcs[k + 1]![1]! / 1000] }
      : {}),
  })),
  close: true,
});

type Step = {
  id: string;
  kind: string;
  stage: Stage;
  inputs: string[];
  params: unknown;
};
const steps: Step[] = [];
const ALL: string[] = [];
const add = (
  id: string,
  kind: string,
  stage: Stage,
  inputs: string[],
  params: unknown,
) => steps.push({ id, kind, stage, inputs, params });
const head = new Map<string, string>();
const part = (n: string) => head.get(n) ?? n;
/** A body step; it joins the union. */
const body = (id: string, kind: string, params: unknown) => {
  add(id, kind, "form", [], params);
  ALL.push(id);
};
/** A feature step on a body; the body's head moves to it. */
const feat = (id: string, kind: string, host: string, params: unknown) => {
  add(id, kind, "features", [part(host)], params);
  head.set(host, id);
};
/** A round body along Z through side-picture stations [x, radius m], centred at picture y, X. */
const rodAt = (
  id: string,
  st: [number, number][],
  y: number,
  X = 0,
  join = true,
) => {
  add(id, "body", "form", [], {
    along: "z",
    stations: st
      .map(([x, r]) => ({
        at: Z(x),
        section: { circle: { center: [X, Y(y)], radius: r } },
      }))
      .sort((a, b) => a.at - b.at)
      .map((s, k) => ({ ...s, name: `s${k}` })),
  });
  if (join) ALL.push(id);
};
/** A turned body: profile [height along axis, radius] in mm, from `at` along `axis`. */
const turned = (
  id: string,
  at0: [number, number, number],
  axis: "x" | "y" | "z",
  prof: number[][],
  arcs: Record<number, number[]> = {},
) => {
  add(id, "revolve", "form", [], {
    section: {
      ...mmLoop(prof, arcs),
      frame: {
        origin: at0,
        xDir: axis === "x" ? [1, 0, 0] : axis === "y" ? [0, 1, 0] : [0, 0, 1],
        normal: axis === "z" ? [1, 0, 0] : [0, 0, 1],
      },
    },
    axis: "x",
  });
  ALL.push(id);
};
/** A context body cut off behind side x `x1` (kept from the muzzle to x1). */
const keep = (id: string, x1: number) => {
  add(`${id}_box`, "profile", "form", [], {
    outline: pxLoop([
      [-40, -60],
      [x1, -60],
      [x1, 420],
      [-40, 420],
    ]),
    plane: "left",
    width: 0.09,
    across: "flat",
  });
  add(`${id}_k`, "intersect", "features", [part(id), `${id}_box`], {});
  head.set(id, `${id}_k`);
};

// ---------------------------------------------------------------- context (plain)
const CX = F.cx ?? 430;
// the top housing as P2.33c round 6 states its section (upright side, ledge, bevel), no features
{
  const hw = 0.023,
    hl = 0.0215,
    ht = 0.0105;
  const section = {
    start: [-hw, Y(240)],
    segments: [
      { to: [hw, Y(240)] },
      { to: [hw, Y(103)] },
      { to: [hl, Y(98)] },
      { to: [ht, Y(34)] },
      { to: [ht, Y(-5)] },
      { to: [-ht, Y(-5)] },
      { to: [-ht, Y(34)] },
      { to: [-hl, Y(98)] },
      { to: [-hw, Y(103)] },
    ],
    close: true,
  };
  body("housing", "profile", {
    outline: { ref: "housing2" },
    width: 2 * hw,
    across: { section },
  });
  keep("housing", CX);
}
body("receiver", "profile", {
  outline: { ref: "receiver" },
  width: 0.026,
  across: { chamfer: 0.0015 },
});
feat("chamber", "pocket", "receiver", {
  outline: { ref: "chamber_window", offset: -0.0025 },
  depth: 0.008,
});
keep("receiver", CX);
body("lower", "profile", {
  outline: { ref: "lower" },
  width: 0.0284,
  across: { chamfer: 0.0015 },
});
// the fluted tube in the chamber window (context)
rodAt(
  "tube",
  [
    [276, 0.0088],
    [428, 0.0088],
  ],
  258,
);
// round 3: the tube's flutes (the pictures' chrome barrel reads as long bright bars)
if (ROUND >= 3)
  feat("tube_flutes", "teeth", "tube", {
    on: "tube:round",
    count: 10,
    depth: 0.0008,
    profile: "trapezoid",
  });

// ---------------------------------------------------------------- the front block
const WP = F.wp ?? 0.026; // front plate width
const WB = F.wb ?? 0.022; // notched block width
const WM = F.wm ?? 0.024; // muzzle width
// the front plate: its traced side outline
body("front_plate", "profile", {
  outline: { ref: "front_plate" },
  width: WP,
  across: { chamfer: 0.0015 },
});
// the bolt rings: a raised ring (rounded outer edge, counterbore inside) round a socket head,
// turned about X (true round); profile [height out of the face, radius] in mm
const ringProf = (R: number, H: number): number[][] => [
  [0, 0],
  [0, R],
  [H - 0.5, R],
  [H, R - 0.5],
  [H, R - 1.3],
  [H - 0.7, R - 1.7],
  [H - 0.7, 2.75],
  [H - 0.3, 2.75],
  [H - 0.15, 2.55],
  [H - 0.15, 0],
];
const rings: [string, number, number, number][] = F.rings ?? [
  ["fp_ring_1", 96.2, 109.5, 4.7],
  ["fp_ring_2", 176.9, 134.1, 5.0],
];
for (const [id, x, y, R] of rings) {
  const X0 = WP / 2 - 0.0002;
  const H = F.ringH ?? 2.2;
  turned(id, px(x, y, X0), "x", ringProf(R, H));
  // the hex socket in the head: shallow detail, cut by a hex prism stated in place (a pocket on a
  // turned body's face lands mirrored across X = 0, P2.33b tool stop 1), left out of the plain build
  const r = 0.0014;
  const top = X0 + (H - 0.15) / 1000;
  const dep = 0.0009;
  add(`${id}_hexp`, "extrude", "form", [], {
    section: {
      start: [r, 0],
      segments: [1, 2, 3, 4, 5].map((i) => ({
        to: [r * Math.cos((i * Math.PI) / 3), r * Math.sin((i * Math.PI) / 3)],
      })),
      close: true,
      frame: {
        origin: px(x, y, top - dep),
        xDir: [0, 0, 1],
        normal: [1, 0, 0],
      },
    },
    distance: dep + 0.0005,
  });
  add(`${id}_hex`, "cut", "features", [part(id), `${id}_hexp`], {});
  head.set(id, `${id}_hex`);
}
// the capsule in its pocket between the rings: a rounded slot pocket, a turned pill in it standing
// proud (bright in both obliques)
feat("fp_pocket", "pocket", "front_plate", {
  face: "left",
  outline: { slot: [L(27), L(14)] },
  at: at(138, 112),
  depth: 0.0012,
});
{
  const r = F.capR ?? 1.7;
  const h = F.capL ?? 4.2; // half length, mm
  turned(
    "fp_cap",
    px(138, 112, WP / 2 - 0.0012 + r / 1000 - (F.capSink ?? 0.4) / 1000),
    "z",
    [
      [-h, 0],
      [-h + r, r],
      [h - r, r],
      [h, 0],
    ],
    {
      1: [-h + r - r * Math.SQRT1_2, r * Math.SQRT1_2],
      3: [h - r + r * Math.SQRT1_2, r * Math.SQRT1_2],
    },
  );
}
// the notched block under the plate: its traced outline, a slot pocket on its side
body("front_block", "profile", {
  outline: { ref: "front_block" },
  width: WB,
  across: { chamfer: 0.001 },
});
// round 3: the notch: the upper front corner cut back (the upper part's front at side x 70, the
// lower lobe's at x 50; both obliques see the step on the block's top); the lower lobe a raised
// rounded pad (darker in the side picture, its own shading)
if (ROUND >= 3) {
  add("fb_notchp", "profile", "form", [], {
    outline: pxLoop(
      F.notch ?? [
        [40, 138],
        [70, 138],
        [70, 164],
        [40, 164],
      ],
    ),
    plane: "left",
    width: 0.04,
    across: "flat",
  });
  add("fb_notch", "cut", "features", [part("front_block"), "fb_notchp"], {});
  head.set("front_block", "fb_notch");
  feat("fb_lobe", "boss", "front_block", {
    face: "left",
    outline: { rounded: [L(46), L(38), L(7)] },
    // round 4: moved as the refusal advised (round 3: 2.1 mm onto the block's front chamfer)
    at: ROUND >= 4 ? at(83, 184.5) : at(77, 187),
    // round 6: lower and softer (round 5 read as a bright framed square)
    height: ROUND >= 6 ? 0.0006 : 0.001,
    slope: ROUND >= 6 ? 40 : 15,
    allow_overlap: true,
  });
}
feat("fb_slot", "pocket", "front_block", {
  face: "left",
  outline: { slot: [L(30), L(7)] },
  at: at(90, 153.5),
  depth: 0.0015,
});
// the muzzle: its traced outline, the two castellations through the side, the rail along its foot
body("muzzle", "profile", {
  outline: { ref: "muzzle" },
  width: WM,
  across: { chamfer: 0.0015 },
});
// round 4: the side panel the windows are cut through (the side picture draws its bright border,
// the rear end stepped down and chamfered); a loop outline is placed by `at` at its centre
if (ROUND >= 4)
  feat("mz_panel", "boss", "muzzle", {
    face: "left",
    // round 5: its top at y 223, so the taller window lies on it whole (round 4: refused, the
    // window reached over the panel's top edge onto the side)
    outline: pxLoop([
      [27, ROUND >= 5 ? 223 : 229],
      [125, ROUND >= 5 ? 223 : 229],
      [125, 256],
      [133, 268],
      [27, 268],
    ]),
    at: at(80, ROUND >= 5 ? 245.5 : 248.5),
    height: F.panelH ?? 0.0012,
    slope: 30,
  });
for (const [k, n] of ["mz_open_1", "mz_open_2"].entries())
  feat(`mz${k + 1}`, "opening", "muzzle", {
    outline: { ref: n },
    depth: "through",
    // round 4: through the panel (refused "overlaps feature mz_panel" without it)
    ...(ROUND >= 4 ? { allow_overlap: true } : {}),
  });
// round 2: the castellations are notches open at the top (the second oblique looks into them from
// above): the muzzle's inside cut from the top down to the windows' foot, a wall left each side
if (ROUND >= 2)
  for (const [k, x0, x1] of [
    [1, 35, 64],
    [2, 74, 93],
  ] as const) {
    add(`mz_notchp${k}`, "profile", "form", [], {
      outline: pxLoop([
        [x0, 200],
        [x1, 200],
        [x1, 247],
        [x0, 247],
      ]),
      plane: "left",
      width: WM - 2 * (F.mzWall ?? 0.0018),
      across: "flat",
    });
    add(
      `mz_notch${k}`,
      "cut",
      "features",
      [part("muzzle"), `mz_notchp${k}`],
      {},
    );
    head.set("muzzle", `mz_notch${k}`);
  }
// round 2: the rail taller and wider (a bright ledge in both obliques), a round lip under the muzzle
feat("mz_rail", "boss", "muzzle", {
  face: ROUND >= 4 ? "mz_panel:top.left" : "left",
  ...(ROUND >= 4 ? { allow_overlap: true } : {}),
  // round 4: on the panel, as long as the panel's face allows
  outline: {
    slot:
      ROUND >= 4 ? [L(91), L(7)] : ROUND >= 2 ? [L(100), L(7)] : [L(98), L(5)],
  },
  at: at(76, 260),
  height: ROUND >= 2 ? 0.0022 : 0.0015,
  slope: 20,
});
if (ROUND >= 2)
  rodAt(
    "mz_lip",
    // round 6: the lip as thick as the side picture's rounded bar under the muzzle (y 275 to 290)
    ROUND >= 6
      ? [
          [30, 0.0024],
          [34, 0.0032],
          [138, 0.0032],
          [142, 0.0024],
        ]
      : [
          [32, 0.0026],
          [140, 0.0026],
        ],
    ROUND >= 6 ? 283.5 : 283,
    WM / 2 - 0.004,
  );
// round 6: the hex lugs at the windows' foot (bright half hexagons in the side picture)
if (ROUND >= 6)
  for (const [k, x] of [51, 81].entries())
    feat(`mz_lug${k}`, "boss", "muzzle", {
      face: "mz_panel:top.left",
      // sized and raised off the rail as the refusal advised (it touched the rail's wall)
      // and again (it reached into the window above): the face between window and rail is 3 mm
      outline: { polygon: 6, size: L(8) },
      at: at(x, 251.5),
      height: 0.0012,
      slope: 20,
      allow_overlap: true,
    });
// the barrel from the muzzle to the ring, the drum behind the ring
rodAt(
  "barrel",
  [
    [140, 0.009],
    [170, 0.009],
  ],
  252,
);
rodAt(
  "drum",
  [
    [192, 0.0142],
    [278, 0.0142],
  ],
  255,
);
// the slanted toothed ring (the kit's ring of real teeth on an axis along the weapon)
add("coil_ring", "toothed_ring", "form", [], {
  d: F.ringD ?? 0.0336,
  width: F.ringW ?? 0.0095,
  // round 3: fewer, deeper, more slanted teeth (round 2 read finer than the pictures' bold teeth)
  teeth: F.teeth ?? (ROUND >= 3 ? 32 : 38),
  tooth_h: F.toothH ?? (ROUND >= 3 ? 0.0024 : 0.0018),
  slant: F.slant ?? (ROUND >= 3 ? 22 : 15),
  section: "round",
  bore: 0.017,
  axis: [px(179.5, 253), px(170, 253)],
});
ALL.push("coil_ring");
// the slotted collar: a band round the drum, a chrome clip with three slots on its side
// round 2: the band only at the collar's front edge; a dark saddle frame on the drum's near side
// (the obliques see a raised rounded frame round a window), the chrome clip in its window
rodAt(
  "collar",
  ROUND >= 2
    ? [
        [242, 0.0152],
        [251, 0.0152],
      ]
    : [
        [242, 0.0152],
        [278, 0.0152],
      ],
  255,
);
if (ROUND >= 2) {
  body("saddle", "profile", {
    outline: pxLoop(
      F.saddle ?? [
        [249, 221],
        [281, 221],
        [283, 226],
        [283, 270],
        [279, 276],
        [249, 276],
      ],
    ),
    plane: "left",
    width: 0.007,
    centre: 0.0142 + 0.0005,
    across: { round: 0.0015 },
  });
  feat("saddle_win", "pocket", "saddle", {
    face: "saddle:side_left",
    outline: { rect: [L(22), L(41)] },
    at: at(265, 248),
    depth: 0.0025,
    symmetry: "none",
  });
}
body("clip", "profile", {
  outline: pxLoop([
    [255, 229],
    [274, 229],
    [274, 266],
    [255, 266],
  ]),
  plane: "left",
  width: 0.003,
  centre: ROUND >= 2 ? 0.0142 + 0.0024 : 0.0152 - 0.0008,
  across: { chamfer: 0.0004 },
});
for (const [k, y] of [236, 247.5, 259].entries())
  feat(`clip_sl${k}`, "pocket", "clip", {
    face: "clip:side_left",
    outline: { rect: [L(13), L(6)] },
    at: at(264.5, y),
    depth: 0.0012,
    symmetry: "none",
  });
// the bent tubes: from the muzzle's rear block up, bent rearward under the housing (near side)
{
  // round 2: thicker tubes (round 1 read as wires)
  const Xt = F.tubeX ?? WB / 2 + (ROUND >= 2 ? 0.0013 : 0.0011);
  if (ROUND >= 2) F.tubeR ??= 0.00115;
  const tubes: [number, number, number][] = F.tubes ?? [
    [115, 170, 0.0085],
    [123, 178, 0.0059],
    [131, 186, 0.0033],
    [139, 194, 0.0015],
  ];
  tubes.forEach(([xv, yh, rb], k) => {
    body(`pipe_${k + 1}`, "bar", {
      section: { circle: { center: [0, 0], radius: F.tubeR ?? 0.00095 } },
      path: {
        points: [px(xv, 222, Xt), px(xv, yh, Xt), px(262, yh, Xt)],
        radius: rb,
      },
    });
  });
}
// the red-brown capsule in its long pocket on the lower band
feat("rod_slot", "pocket", "lower", {
  face: "left",
  outline: { slot: [L(245), L(31)] },
  at: at(260, 325),
  depth: 0.003,
});
{
  // round 2: the capsule fills its pocket (round 1: a thin rod in a wide pocket)
  const r = F.rodR ?? (ROUND >= 2 ? 0.0046 : 0.0036);
  const Xr = ROUND >= 2 ? 0.0142 - 0.0018 : 0.0142 - 0.0006;
  if (ROUND >= 5) {
    // round 5: a capsule with round ends (the side picture's ends are half circles; round 4 cut
    // them flat), turned about Z
    const rm = r * 1000;
    const h = L(376 - 153) * 500 + rm; // half length, mm
    turned(
      "rod",
      px((153 + 376) / 2, 325, Xr),
      "z",
      [
        [-h, 0],
        [-h + rm, rm],
        [h - rm, rm],
        [h, 0],
      ],
      {
        1: [-h + rm - rm * Math.SQRT1_2, rm * Math.SQRT1_2],
        3: [h - rm + rm * Math.SQRT1_2, rm * Math.SQRT1_2],
      },
    );
  } else
    rodAt(
      "rod",
      [
        [153, r],
        [376, r],
      ],
      325,
      Xr,
    );
}
keep("lower", CX);

const inputs = ALL.map(part);
add("gun", "union", "features", inputs, { weld: 0.0008 });
if (!env.NOFIN)
  add("fin", "finish", "finish", ["gun"], {
    clamp: true,
    rules: [{ chamfer: Number(env.FIN ?? 0.0006), edges: "outer" }],
  });

const cad = await loadCad();
const docOf = (): AssetDoc =>
  addOps(
    createDoc({ name: "weapon", solids: [{ name: "w", kind: "exact" }] }).doc,
    steps.map((s) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: s.stage,
      params: s.params as JsonObject,
      inputs: s.inputs,
      names: [],
    })),
  ).doc;
const b = new HardBuilder(cad, {
  refs: tdoc,
  origin_px: ORIGIN,
  ...(env.DISK ? { disk: env.DISK } : {}),
});
const T0 = performance.now();
const run = async (doc: AssetDoc, dir: string) => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "recipe.json"),
    JSON.stringify(
      doc.ops.map((o) => ({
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
  const t = performance.now();
  const r = await b.build(doc, {});
  console.log(
    `== ${path.basename(dir)}: ${r.ran.length} ran of ${doc.ops.length}, ${Math.round(performance.now() - t)} ms`,
  );
  for (const l of buildReply(r)) console.log(l.slice(0, 1200));
  for (const id of (env.REPLIES ?? "").split(",").filter(Boolean)) {
    const v = r.results.get(id);
    console.log(
      `reply ${id}: ${v instanceof Part ? (featureReply(v) ?? "(none)") : "(no part)"}`.slice(
        0,
        1200,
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
    const mesh = partMesh(cad, last, Number(env.MESH_TOL ?? 0.0002));
    fs.writeFileSync(
      path.join(dir, "weapon.json"),
      JSON.stringify(meshToJSON(mesh)),
    );
    console.log(
      `-> ${dir} (model "${r.last}", ${mesh.triangles.length / 3} triangles)`,
    );
  }
};
const doc = docOf();
await run(doc, path.join(out, "high"));
if (env.PLAIN) {
  const p = plainDoc(doc, env.PLAIN.split(","));
  console.log(p.text);
  await run(p.doc, path.join(out, "plain"));
}
console.log(`build total ${((performance.now() - T0) / 1000).toFixed(1)} s`);
process.exit(0);
