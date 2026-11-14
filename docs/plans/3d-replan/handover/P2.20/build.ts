// P2.20: the P2.8e machine gun with its work-rounds for the P2.20 points taken out: the round
// group's stations read on the near surface (stations: { on: "near", view }), the collar window
// centred on its panel, a few statements built by the builder's own only (ONLY=a,b) and upto
// (UPTO=id), the disk cache (DISK=<dir>) for times across processes.
// One HardBuilder build that lists every refusal; MODE=check for check mode (no cut, no join),
// MODE=both for check mode and the build. The tracing state is private: its path is the first
// argument. Run: node docs/plans/3d-replan/handover/P2.20/build.ts <tracing doc> <out> [finish]

import fs from "node:fs";
import path from "node:path";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../../../src/core3d/doc/index.ts";
import type { JsonObject, Stage } from "../../../../../src/core3d/doc/index.ts";
import {
  HardBuilder,
  buildReply,
} from "../../../../../src/core3d/hard/build.ts";
import {
  finishDetails,
  finishLine,
  finishReport,
} from "../../../../../src/core3d/hard/finish.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { meshToJSON } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { partMesh } from "../../../../../src/core3d/place/index.ts";

const [docPath, out = "evidence/P2.20/run", flag] = process.argv.slice(2);
if (!docPath) {
  console.log("usage: build.ts <tracing doc> <out> [finish]");
  process.exit(2);
}
const tdoc = JSON.parse(fs.readFileSync(docPath, "utf8"));
const pic = tdoc.references.pictures.find(
  (p: { perspective?: unknown }) => p.perspective,
);
const traced = new Set<string>(
  tdoc.references.outlines.map((o: { name: string }) => o.name),
);
const has = (n: string) => {
  if (!traced.has(n)) console.log(`skip: no traced outline "${n}"`);
  return traced.has(n);
};
type XY = [number, number];
/** Where the round group's stations are read: "near" (P2.20) or "centre" (the P2.8e reading). */
const STATIONS_ON = process.env.STATIONS ?? "near";
/** A picture point of the left picture on a plane X metres towards the viewer, or on a face. */
const P = (x: number, y: number, on: unknown = "centre") => ({
  point: [x, y] as XY,
  view: "L",
  on: typeof on === "number" ? { offset: on } : on,
});
/** A picture length (px, level at the point) on the same plane, as a span. */
const S = (n: number, x: number, y: number, on: unknown = "centre") => ({
  span: [
    [x - n / 2, y],
    [x + n / 2, y],
  ] as XY[],
  view: "L",
  on: typeof on === "number" ? { offset: on } : on,
});
/** An upright picture length (px) centred on (x, y). */
const V = (n: number, x: number, y: number, on: unknown = "centre") => ({
  span: [
    [x, y - n / 2],
    [x, y + n / 2],
  ] as XY[],
  view: "L",
  on: typeof on === "number" ? { offset: on } : on,
});
const at = (x: number, y: number) => P(x, y, "face");
const loopPx = (pts: XY[], X: number) => ({
  start: P(pts[0]![0], pts[0]![1], X),
  segments: pts.slice(1).map(([x, y]) => ({ to: P(x, y, X) })),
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
const add = (
  id: string,
  kind: string,
  stage: Stage,
  inputs: string[],
  params: unknown,
) => steps.push({ id, kind, stage, inputs, params });
const head = new Map<string, string>();
const part = (n: string) => head.get(n) ?? n;
const SKIP = new Set((process.env.SKIP ?? "").split(",").filter(Boolean));
const feat = (id: string, kind: string, host: string, params: unknown) => {
  if (SKIP.has(id)) return;
  add(id, kind, "features", [part(host)], params);
  head.set(host, id);
};
const ALL: string[] = [];
const FEAT = !process.env.NOFEAT;

// ---------- depth per body (m across the weapon), as P2.8c read them ----------
const W: Record<string, number> = {
  housing: 0.088,
  lower_rail: 0.08,
  under_rail: 0.046,
  stock_body: 0.062,
  trigger_block: 0.044,
  mag_well: 0.092,
  latch: 0.074,
  button_block: 0.066,
  butt_block: 0.066,
  handle: 0.026,
  butt_pad: 0.072,
  front_frame: 0.026,
};
const half = (b: string) => W[b]! / 2;
const ON: Record<string, string> = {
  opening: "stock_body",
  tri_1: "lower_rail",
  tri_2: "lower_rail",
  tri_3: "lower_rail",
};
for (const o of tdoc.references.outlines as { name: string }[]) {
  const body = ON[o.name] ?? o.name;
  if (W[body] !== undefined)
    pic.perspective.on.outlines[o.name] = { offset: half(body) };
}
/** An across shape: foot width, full width from `lo` over the bottom to `hi` under the top, top width. */
const sh = (
  foot: number,
  full: number,
  lo: number,
  hi: number,
  top: number,
) => [
  [foot, "bottom"],
  [full, lo],
  [full, -hi],
  [top, "top"],
];

// ---------- bodies from traced outlines ----------
const BODIES: [string, unknown, object?][] = [
  ["lower_rail", { shape: sh(0.072, 0.08, 0.004, 0.014, 0.05) }],
  ["under_rail", { chamfer: 0.004 }, { join: "lower_rail" }],
  ["stock_body", { shape: sh(0.05, 0.062, 0.008, 0.01, 0.05) }],
  ["trigger_block", { chamfer: 0.004 }],
  ["latch", { chamfer: 0.004 }],
  ["button_block", { chamfer: 0.003 }],
  ["butt_block", { chamfer: 0.005 }],
  ["handle", { round: 0.004 }],
];
for (const [id, across, extra] of BODIES) {
  if (!has(id)) continue;
  add(id, "profile", "form", [], {
    outline: { ref: id },
    width: W[id],
    across,
    ...(extra ?? {}),
  });
  ALL.push(id);
}

// ---------- bodies stated from picture points ----------
const prof = (
  id: string,
  pts: XY[],
  width: number,
  across: unknown,
  extra: object = {},
) => {
  add(id, "profile", "form", [], {
    outline: loopPx(pts, width / 2),
    width,
    across,
    ...extra,
  });
  ALL.push(id);
};
// the housing as ONE body: the low front of the upper shroud, the raised top, the receiver over
// the collar and the chamber, the rear receiver sloping down to its top; the across shape follows
// the local top (each step keeps its bevel) and widens from the shroud's to the receiver's
prof(
  "housing",
  [
    [176, 372],
    [176, 328],
    [184, 320],
    [268, 320],
    [286, 303],
    [890, 298],
    [984, 300],
    [1062, 331],
    [1223, 331],
    [1221, 386],
    [1020, 392],
    [927, 397],
    [858, 454],
    [700, 450],
    [705, 346],
    [560, 346],
    [553, 372],
  ],
  W.housing!,
  {
    stations: [
      { at: P(176, 340), shape: sh(0.07, 0.08, 0.005, 0.017, 0.05) },
      { at: P(700, 340), shape: sh(0.08, 0.088, 0.006, 0.012, 0.064) },
    ],
    blend: "step",
    follow: "top",
  },
);
// P2.8e: the magazine frame as a stepped shell from picture points: the left post stands upright
// and steps in at its lower corner, the bottom-right corner is bevelled (the traced outline was a
// slanted quad)
prof(
  "mag_well",
  [
    [582, 515],
    [845, 520],
    [848, 650],
    [805, 708],
    [637, 698],
    [603, 642],
    [593, 620],
  ],
  W.mag_well!,
  { shape: sh(0.08, 0.092, 0.008, 0.008, 0.084) },
);
// the front frame: a C of real section (8 to 10 mm thick, 26 mm across), its arms into the housing
prof(
  "front_frame",
  [
    [190, 343],
    [142, 343],
    [128, 352],
    [122, 462],
    [130, 476],
    [190, 478],
    [190, 467],
    [142, 465],
    [134, 456],
    [139, 358],
    [146, 353],
    [190, 353],
  ],
  W.front_frame!,
  { chamfer: 0.002 },
  { join: "housing" },
);
prof(
  "strut_top",
  [
    [1190, 338],
    [1368, 338],
    [1368, 351],
    [1190, 351],
  ],
  0.03,
  { chamfer: 0.002 },
);
prof(
  "strut_low",
  [
    [1215, 388],
    [1368, 388],
    [1368, 401],
    [1215, 401],
  ],
  0.03,
  { chamfer: 0.002 },
);
prof(
  "strut_web",
  [
    [1215, 350],
    [1368, 350],
    [1368, 389],
    [1215, 389],
  ],
  0.012,
  { chamfer: 0.001 },
);
// the butt pad: rounded back, stepped front behind the block; a shaped section
prof(
  "butt_pad",
  [
    [1435, 330],
    [1482, 333],
    [1500, 342],
    [1509, 362],
    [1512, 560],
    [1505, 592],
    [1488, 606],
    [1405, 611],
    [1398, 598],
    [1400, 408],
    [1435, 405],
  ],
  W.butt_pad!,
  { shape: sh(0.06, 0.072, 0.012, 0.012, 0.06) },
);
prof(
  "pad_slider",
  [
    [1378, 405],
    [1400, 405],
    [1400, 592],
    [1386, 592],
    [1378, 570],
  ],
  0.05,
  { chamfer: 0.003 },
);
// the trigger: a hooked blade in the guard pocket of the trigger block
prof(
  "trigger",
  [
    [836, 468],
    [850, 468],
    [856, 486],
    [854, 502],
    [846, 506],
    [846, 494],
    [840, 482],
  ],
  0.009,
  { chamfer: 0.001 },
);

// ---------- the round group: ONE turned statement, front to rear (picture x, radius px) ----------
// The axis runs from the muzzle's front (148, 399) to the rear cone (903, 404).
const AX = (x: number) => 399 + ((x - 148) * 5) / (903 - 148);
type Sec = [number, number, number, number, unknown];
const SECS: Sec[] = [
  [148, 182, 17, 19, { ends: { chamfer_a: 0.003 } }], // seg0 muzzle piece
  [182, 405, 26, 26, { bore: { d: 0.036, core: 0.015 } }], // seg1 sleeve round the slim barrel
  [405, 460, 33, 33, { ends: { chamfer_a: 0.004 } }], // seg2 stepped dark section
  [460, 523, 30, 30, null], // seg3 its rear step
  [523, 563, 21, 21, null], // seg4 ringed neck
  [
    563,
    685,
    61,
    61,
    { facets: 12, ends: { chamfer_a: 0.007, chamfer_b: 0.004 } },
  ], // seg5 collar
  [685, 708, 57, 57, { ends: { chamfer_b: 0.003 } }], // seg6 dark rim
  [708, 718, 45, 45, null], // seg7 disc
  [718, 760, 29, 29, null], // seg8 knurled ring
  [760, 843, 36, 36, { ends: { chamfer: 0.002 } }], // seg9 chamber drum
  [843, 873, 27, 27, null], // seg10 knurled ring
  [873, 903, 27, 18, null], // seg11 rear cone
];
{
  // P2.20: the section edges the picture shows lie on the near surface: each station is its
  // picture point there (P2.8e read them on the axis plane: every edge 20 to 25 px forward)
  const list: unknown[] = [];
  for (const [x0, x1, r0, r1] of SECS) {
    list.push({ at: [x0, AX(x0)], d: V(2 * r0, x0, AX(x0)) });
    list.push({ at: [x1, AX(x1)], d: V(2 * r1, x1, AX(x1)) });
  }
  add("rg", "turned", "form", [], {
    axis: [P(148, AX(148)), P(903, AX(903))],
    stations: { on: STATIONS_ON, view: "L", list },
    segments: SECS.map((s) => s[4]),
  });
  ALL.push("rg");
}
// the lugs on the slim barrel, seen in the sleeve's windows
for (const [k, [x0, x1, top]] of (
  [
    [283, 318, 388],
    [323, 360, 390],
    [364, 400, 385],
  ] as const
).entries())
  prof(
    `lug_${k + 1}`,
    [
      [x0, 408],
      [x0, top + 6],
      [x0 + 8, top + 2],
      [x1 - 12, top + 2],
      [x1 - 5, top - 3],
      [x1, top - 3],
      [x1, 408],
    ],
    0.04,
    { chamfer: 0.0015 },
  );
// the latch group's hinge barrels over the magazine, along the weapon, one on each side
for (const [id, o] of [
  ["hinge_barrel", 0.03],
  ["hinge_barrel_r", -0.03],
] as const) {
  add(id, "turned", "form", [], {
    axis: [P(596, 489, o), P(690, 489, o)],
    stations: [
      { at: P(596, 489, o), d: V(24, 596, 489, o) },
      { at: P(690, 489, o), d: V(24, 690, 489, o) },
    ],
    segments: [{ ends: { chamfer: 0.0015 } }],
  });
  ALL.push(id);
}

// ---------- bars: path points from the picture ----------
const bar = (
  id: string,
  pts: XY[],
  X: number,
  section: unknown,
  radius = 0.006,
  extra: object = {},
) => {
  add(id, "bar", "form", [], {
    section,
    path: { points: pts.map(([x, y]) => P(x, y, X)), radius },
    ...extra,
  });
  ALL.push(id);
};
const rect = (w: number, h: number) => ({ rect: [w, h] });
bar(
  "handle_arm",
  [
    [530, 232],
    [558, 306],
  ],
  0,
  rect(0.024, 0.012),
  0.004,
);
const hinge = (id: string, x: number, y: number, r: number, len: number) => {
  add(id, "body", "form", [], {
    along: "x",
    stations: [-len / 2, len / 2].map((o, k) => ({
      at: P(x, y, o),
      name: `h${k}`,
      section: { circle: { center: P(x, y, o), radius: S(r, x, y) } },
    })),
  });
  ALL.push(id);
};
hinge("arm_hinge", 557, 306, 9, 0.04);
hinge("arm_top", 530, 232, 8, 0.034);
hinge("lever_pivot", 1008, 616, 8, 0.03);
{
  const pts: XY[] = [];
  for (const a of [-50, -20, 10, 40, 70, 100])
    pts.push([
      1048 + 92 * Math.cos((a * Math.PI) / 180),
      500 + 92 * Math.sin((a * Math.PI) / 180),
    ]);
  for (const s of [1, -1])
    bar(
      s > 0 ? "c_band" : "c_band_r",
      pts,
      s * (half("stock_body") + 0.004),
      rect(0.012, 0.022),
      0.03,
    );
}
for (const s of [1, -1])
  bar(
    s > 0 ? "guard_band" : "guard_band_r",
    [
      [1178, 505],
      [1170, 545],
      [1145, 578],
      [1100, 598],
      [1040, 608],
      [960, 626],
    ],
    s * (half("stock_body") + 0.003),
    rect(0.006, 0.006),
    0.02,
  );
bar(
  "foot_lever",
  [
    [905, 622],
    [1000, 617],
    [1120, 606],
  ],
  0,
  rect(0.022, 0.009),
  0.02,
);
prof(
  "top_rail",
  [
    [385, 294],
    [985, 294],
    [985, 306],
    [385, 306],
  ],
  0.02,
  { chamfer: 0.0015 },
);

// ---------- features: places and sizes from picture points on the face they stand on ----------
type Box = [number, number, number, number]; // centre x, y, width, height (px)
const pocket = (
  id: string,
  host: string,
  [x, y, w, h]: Box,
  depth: number | "through",
  extra: object = {},
) =>
  feat(id, depth === "through" ? "opening" : "pocket", host, {
    face: "left",
    outline: { rounded: [S(w, x, y, "face"), V(h, x, y, "face"), 0.0015] },
    at: at(x, y),
    depth,
    fit: true,
    ...extra,
  });
const plate = (
  id: string,
  host: string,
  [x, y, w, h]: Box,
  height: number,
  extra: object = {},
) =>
  feat(id, "boss", host, {
    face: "left",
    outline: { rounded: [S(w, x, y, "face"), V(h, x, y, "face"), 0.0015] },
    at: at(x, y),
    height,
    fit: true,
    allow_overlap: true,
    ...extra,
  });
const slot = (
  id: string,
  host: string,
  [x, y, w, h]: Box,
  turn: number,
  depth = 0.0015,
) =>
  feat(id, "pocket", host, {
    face: "left",
    outline: { slot: [S(w, x, y, "face"), V(h, x, y, "face")] },
    at: at(x, y),
    depth,
    turn,
    fit: true,
  });
const bolt = (id: string, host: string, x: number, y: number, d: number) =>
  feat(id, "boss", host, {
    face: "left",
    outline: { circle: S(d, x, y, "face") },
    at: at(x, y),
    height: 0.0018,
    slope: 15,
    allow_overlap: true,
    fit: true,
  });

if (FEAT) {
  const faceLoop = (pts: XY[]) => ({
    loop: {
      start: at(pts[0]![0], pts[0]![1]),
      segments: pts.slice(1).map(([x, y]) => ({ to: at(x, y) })),
      close: true,
    },
  });
  const loopFeat = (
    id: string,
    kind: string,
    host: string,
    pts: XY[],
    extra: object,
  ) => feat(id, kind, host, { face: "left", outline: faceLoop(pts), ...extra });
  // --- step 1: the round group's features ---
  feat("sleeve_win", "windows", "rg", {
    on: "rg:seg1.round",
    count: 2,
    angle: 90,
    width: 0.016,
    length: 0.17,
  });
  feat("muzzle_slots", "windows", "rg", {
    on: "rg:seg0.round",
    count: 6,
    width: 0.004,
    length: 0.012,
    depth: 0.003,
  });
  feat("step_lug", "boss", "rg", {
    face: "rg:seg3.round",
    // P2.20: its length read level with the axis: on the face at (488, 372) the ray grazes the
    // near surface (now where the picture shows it) and 38 px read as 103 mm
    outline: { rect: [S(38, 488, AX(488)), 0.008] },
    height: 0.003,
    // P2.20: 0.352 m: the reply asked for 5.88 mm back (0.346 m or more); the picture's 488 px
    // is 0.44 of the section's 460 to 523 px, and the section (0.329 to 0.383 m) now stands
    // where the picture shows it
    at: { angle: 0, station: 0.352 },
    symmetry: "none",
  });
  feat("neck_rings", "groove_rings", "rg", {
    on: "rg:seg4.round",
    count: 3,
    depth: 0.0015,
    profile: "v",
    width: 0.003,
  });
  // the collar: a raised panel on each of its 12 flats, the cartridge window on the side flats
  // P2.18: one statement round the 12 flats (P2.8d: 12 statements, the axes per flat by hand)
  feat("collar_panel", "pattern", "rg", {
    on: "rg:seg5",
    feature: {
      kind: "boss",
      outline: { rounded: [0.074, 0.017, 0.002] },
      height: 0.0012,
    },
    layout: { type: "flats" },
  });
  feat("collar_win", "pocket", "rg", {
    face: "collar_panel.3:top",
    outline: { rounded: [0.034, 0.012, 0.002] },
    // P2.20: centred on its panel (the panel now stands where the picture shows it)
    depth: 0.006,
  });
  feat("knurl_a", "flutes", "rg", {
    on: "rg:seg8.round",
    count: 24,
    width: 0.0022,
    depth: 0.0008,
    ends: "square",
  });
  feat("knurl_b", "flutes", "rg", {
    on: "rg:seg10.round",
    count: 20,
    width: 0.0022,
    depth: 0.0008,
    ends: "square",
  });
  feat("drum_rings", "groove_rings", "rg", {
    on: "rg:seg9.round",
    count: 2,
    depth: 0.001,
    profile: "square",
    width: 0.003,
  });

  // --- step 2: the rear opening: a rounded square recess, the thick lining, the opening through ---
  // P2.8e: the opening's true outline from the picture: a flat top and a round bottom (a U), the
  // thick lining round it with the same flat top, in a larger recess; arcs by picture points
  loopFeat(
    "ring_recess",
    "pocket",
    "stock_body",
    [
      [962, 410],
      [1138, 410],
      [1140, 520],
      [1080, 590],
      [1010, 592],
      [992, 560],
      [965, 500],
    ],
    { depth: 0.004, fit: true },
  );
  feat("lining", "boss", "stock_body", {
    face: "ring_recess:floor.left",
    outline: {
      loop: {
        start: at(975, 421),
        segments: [
          { to: at(1112, 421) },
          { to: at(1050, 570), through: at(1128, 505) },
          { to: at(975, 421), through: at(966, 505) },
        ],
        close: true,
      },
    },
    height: 0.008,
    across: { round: 0.003 },
    fit: { max_mm: 5 },
  });
  feat("ring_hole", "opening", "stock_body", {
    face: "lining:top.left",
    outline: {
      loop: {
        start: at(995, 442),
        segments: [
          { to: at(1102, 442) },
          { to: at(1050, 548), through: at(1110, 510) },
          { to: at(995, 442), through: at(988, 510) },
        ],
        close: true,
      },
    },
    depth: "through",
    allow_overlap: true,
  });
  // P2.8e: the grip's contour: a raised panel from picture points (its front edge along the stock's,
  // its rear edge curving round the opening), the dimples on its top
  loopFeat(
    "grip_panel",
    "boss",
    "stock_body",
    [
      [888, 466],
      [937, 466],
      [956, 500],
      [978, 555],
      [986, 595],
      [980, 610],
      [936, 614],
      [918, 590],
      [900, 520],
    ],
    { height: 0.004, slope: 25, fit: true },
  );
  // the trigger guard pocket and the grip's dimples
  pocket("guard_pocket", "trigger_block", [830, 482, 52, 32], "through");
  for (const [k, [x, y]] of (
    [
      [910, 525],
      [925, 558],
      [938, 593],
    ] as const
  ).entries())
    feat(`grip_dots_${k}`, "texture_cut", "stock_body", {
      face: "grip_panel:top.left",
      outline: { rounded: [0.026, 0.018, 0.003] },
      at: at(x, y),
      turn: -12,
      cell: "stipple",
      pitch: 0.0045,
      depth: 0.0008,
    });

  // --- step 3: the housing: plates, slots, vents, panel lines and fasteners from picture points ---
  feat("chamber_win", "opening", "housing", {
    face: "left",
    outline: { rect: [S(176, 806, 402, "face"), V(78, 806, 402, "face")] },
    at: at(806, 402),
    depth: "through",
    off_face: true,
  });
  plate("top_plate", "housing", [333, 311, 120, 14], 0.0015);
  slot("top_slot_1", "housing", [410, 316, 14, 5], 60);
  slot("top_slot_2", "housing", [437, 316, 14, 5], 60);
  slot("front_vent", "housing", [520, 345, 16, 6], 60);
  plate("rear_plate", "housing", [1125, 355, 116, 12], 0.0015);
  // P2.8e: the housing's inner panels as recesses on the pieced side (one face): the rear
  // receiver's dark lower band with its slot row and the small window at its front, the front
  // shroud's lower panel under the stepped line, the receiver panel over the chamber
  loopFeat(
    "rear_band",
    "pocket",
    "housing",
    [
      [919, 363],
      [1180, 363],
      [1180, 385],
      [919, 385],
    ],
    { depth: 0.0025, fit: true },
  );
  for (const [k, [x, w]] of (
    [
      [1051, 28],
      [1093, 30],
      [1131, 24],
      [1166, 22],
    ] as const
  ).entries())
    feat(`rear_slot_${k}`, "pocket", "housing", {
      face: "rear_band:floor.left",
      outline: { slot: [S(w, x, 378, "face"), V(4, x, 378, "face")] },
      at: at(x, 378),
      depth: 0.0015,
      fit: true,
    });
  feat("band_win", "pocket", "housing", {
    face: "rear_band:floor.left",
    outline: {
      rounded: [S(26, 936, 375, "face"), V(7, 936, 375, "face"), 0.001],
    },
    at: at(936, 375),
    depth: 0.003,
    fit: true,
  });
  loopFeat(
    "front_panel",
    "pocket",
    "housing",
    [
      [238, 349],
      [485, 349],
      [500, 359],
      [550, 359],
      [550, 368],
      [238, 368],
    ],
    { depth: 0.002, fit: true },
  );
  loopFeat(
    "rx_panel",
    "pocket",
    "housing",
    [
      [712, 321],
      [897, 320],
      [897, 345],
      [712, 346],
    ],
    { depth: 0.0015, fit: true },
  );
  // panel lines as narrow grooves (a panel_line on this body's side pieces is refused: "not flat")
  const groove = (id: string, x0: number, y0: number, x1: number, y1: number) =>
    slot(
      id,
      "housing",
      [(x0 + x1) / 2, (y0 + y1) / 2, Math.hypot(x1 - x0, y1 - y0), 2],
      (-Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI,
      0.0008,
    );
  // P2.8e: the five grooves are now the edges of the recessed panels; one line is left
  groove("line_4", 712, 349, 912, 349);
  plate("end_plate", "housing", [1205, 367, 18, 34], 0.003);
  feat("warn_plate", "boss", "housing", {
    face: "rx_panel:floor.left",
    outline: {
      loop: {
        start: [-0.022, -0.008],
        segments: [
          { to: [0.022, -0.008] },
          { to: [0.01, 0.008] },
          { to: [-0.01, 0.008] },
        ],
        close: true,
      },
    },
    at: at(745, 331),
    height: 0.0015,
    slope: 20,
    fit: true,
  });
  for (const [k, [x, y]] of (
    [
      [333, 313],
      [458, 313],
      [905, 310],
      [948, 352],
      [1160, 352],
    ] as const
  ).entries())
    bolt(`hb_${k}`, "housing", x, y, 9);
  // the lower shroud: three triangle windows (up, down, up), two slots
  for (const [k, pts] of (
    [
      [
        [448, 488],
        [470, 463],
        [491, 489],
      ],
      [
        [486, 467],
        [526, 468],
        [505, 491],
      ],
      [
        [525, 490],
        [548, 465],
        [571, 491],
      ],
    ] as XY[][]
  ).entries()) {
    const cx = (pts[0]![0] + pts[1]![0] + pts[2]![0]) / 3;
    const cy = (pts[0]![1] + pts[1]![1] + pts[2]![1]) / 3;
    const sx = 0.00082; // m per px near the lower shroud's side, for the outline's own metres
    feat(`tri_${k}`, "opening", "lower_rail", {
      face: "left",
      outline: {
        loop: {
          start: [(pts[0]![0] - cx) * sx, (cy - pts[0]![1]) * sx],
          segments: pts
            .slice(1)
            .map(([x, y]) => ({ to: [(x - cx) * sx, (cy - y) * sx] })),
          close: true,
        },
      },
      at: at(cx, cy),
      depth: "through",
      fit: true,
    });
  }
  slot("ls_slot_1", "lower_rail", [287, 453, 36, 6], 0);
  slot("ls_slot_2", "lower_rail", [396, 453, 30, 6], 0);

  // --- step 4: the magazine: framed side panel, label plate, ribbed grip cut, corner cut, latch ---
  // P2.8e: the magazine as a stepped shell: two windows in the frame (the inner body seen in
  // them), the inner body's raised strip in the front window, the label on the rear window's
  // floor, the grip cut with four finger humps on its floor, the lower front corner cut
  loopFeat(
    "mag_win_a",
    "pocket",
    "mag_well",
    [
      [622, 551],
      [672, 551],
      [688, 628],
      [632, 628],
      [622, 605],
    ],
    { depth: 0.008, fit: true },
  );
  loopFeat(
    "mag_win_b",
    "pocket",
    "mag_well",
    [
      [713, 552],
      [806, 553],
      [806, 640],
      [698, 640],
      [698, 572],
    ],
    { depth: 0.008, fit: true },
  );
  feat("mag_ridge", "boss", "mag_well", {
    face: "mag_win_a:floor.left",
    outline: { rect: [S(16, 660, 590, "face"), V(66, 660, 590, "face")] },
    at: at(660, 590),
    height: 0.003,
    fit: true,
  });
  feat("mag_label", "boss", "mag_well", {
    face: "mag_win_b:floor.left",
    outline: {
      rounded: [S(46, 745, 624, "face"), V(18, 745, 624, "face"), 0.001],
    },
    at: at(745, 624),
    height: 0.0008,
    fit: true,
  });
  loopFeat(
    "mag_grip",
    "pocket",
    "mag_well",
    [
      [650, 652],
      [815, 652],
      [805, 690],
      [660, 690],
    ],
    { depth: 0.02, fit: true },
  );
  for (let k = 0; k < 4; k++) {
    const x = 682 + k * 35;
    feat(`mag_rib_${k}`, "boss", "mag_well", {
      face: "mag_grip:floor.left",
      outline: {
        rounded: [S(28, x, 676, "face"), V(14, x, 676, "face"), 0.005],
      },
      at: at(x, 676),
      height: 0.012,
      fit: { max_mm: 4 },
    });
  }
  loopFeat(
    "mag_corner",
    "pocket",
    "mag_well",
    [
      [594, 619],
      [617, 616],
      [620, 640],
      [604, 642],
    ],
    { depth: 0.008, fit: true, allow_overlap: true },
  );
  slot("mag_slot_1", "mag_well", [603, 568, 12, 5], 75);
  slot("mag_slot_2", "mag_well", [610, 598, 12, 5], 75);
  slot("mag_slot_3", "mag_well", [790, 570, 14, 4], 0);
  slot("mag_slot_4", "mag_well", [814, 630, 12, 4], 0);
  bolt("mag_bolt_1", "mag_well", 712, 531, 12);
  bolt("mag_bolt_2", "mag_well", 773, 532, 12);
  bolt("mag_bolt_3", "mag_well", 710, 694, 8);
  bolt("mag_bolt_4", "mag_well", 783, 697, 8);
  bolt("latch_knob_1", "latch", 610, 507, 15);
  bolt("latch_knob_2", "latch", 666, 507, 15);
  feat("button_ribs", "pattern", "button_block", {
    on: "left",
    feature: {
      kind: "pocket",
      outline: { rect: [0.0025, 0.018] },
      depth: 0.0015,
    },
    row: { first: P(737, 494, "face"), last: P(762, 494, "face"), count: 5 },
  });

  // --- step 5: butt, strut, stock block ---
  pocket("pad_panel", "butt_pad", [1452, 505, 62, 165], 0.003);
  slot("pad_slot_1", "butt_pad", [1446, 372, 18, 5], -55);
  slot("pad_slot_2", "butt_pad", [1452, 402, 18, 5], -55);
  slot("pad_slot_3", "butt_pad", [1446, 598, 16, 5], 55);
  plate("block_plate", "butt_block", [1400, 382, 56, 40], 0.0015);
  feat("bb_slot", "pocket", "butt_block", {
    face: "left",
    outline: { slot: [S(45, 1395, 346, "face"), 0.007] },
    at: at(1395, 346),
    depth: 0.003,
    fit: true,
  });
  pocket("strut_win_1", "strut_web", [1262, 372, 48, 12], "through");
  pocket("strut_win_2", "strut_web", [1325, 372, 40, 12], "through");
  feat("strut_ribs_r", "pattern", "strut_top", {
    preset: "ribs",
    on: "strut_top:side_right",
    along: "front",
    count: 9,
    width: 0.004,
    height: 0.0015,
    margin: 0.008,
  });

  // --- step 6: the rest of the ledger ---
  plate("upright", "stock_body", [1205, 490, 16, 180], 0.003);
  feat("vents", "pattern", "stock_body", {
    on: "left",
    feature: {
      kind: "pocket",
      outline: { rect: [0.005, 0.003] },
      depth: 0.0015,
    },
    row: { first: P(1230, 496, "face"), last: P(1230, 532, "face"), count: 5 },
  });
  plate("front_tab", "lower_rail", [330, 482, 60, 10], 0.002);
  for (const [k, [x, y, d]] of (
    [
      [1131, 428, 16],
      [1012, 585, 16],
    ] as const
  ).entries())
    bolt(`sb_${k}`, "stock_body", x, y, d);
  feat("rail_teeth", "pattern", "top_rail", {
    on: "top",
    feature: { kind: "boss", outline: { rect: [0.014, 0.007] }, height: 0.003 },
    row: { first: P(400, 294, "face"), last: P(970, 294, "face"), count: 22 },
  });
  for (let k = 0; k < 7; k++) {
    const x = 590 + k * 23;
    const up = k % 2 === 0;
    feat(`ht_${k}`, "opening", "handle", {
      face: "left",
      outline: {
        loop: {
          start: [-0.0105, up ? -0.006 : 0.006],
          segments: [
            { to: [0.0105, up ? -0.006 : 0.006] },
            { to: [0, up ? 0.006 : -0.006] },
          ],
          close: true,
        },
      },
      at: at(x, 226),
      depth: "through",
    });
  }
}
const inputs = ALL.map(part);
add("gun", "union", "features", inputs, {});
if (flag === "finish")
  add("fin", "finish", "finish", ["gun"], {
    clamp: true,
    rules: [{ chamfer: 0.0008, edges: "outer" }],
  });

// a few statements and what they need, by the builder (P2.8e cut the list down here by hand)
const partial = {
  ...(process.env.ONLY ? { only: process.env.ONLY.split(",") } : {}),
  ...(process.env.UPTO ? { upto: process.env.UPTO } : {}),
};
let numbers = 0;
const countNums = (v: unknown): void => {
  if (typeof v === "number") numbers++;
  else if (Array.isArray(v)) v.forEach(countNums);
  else if (v && typeof v === "object") Object.values(v).forEach(countNums);
};
for (const s of steps) countNums(s.params);
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "recipe.json"), JSON.stringify(steps, null, 1));
const cad = await loadCad();
const toDoc = (list: Step[]) =>
  addOps(
    createDoc({
      name: "machine_gun",
      solids: [{ name: "w", kind: "exact" }],
    }).doc,
    list.map((s) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: s.stage,
      params: s.params as JsonObject,
      inputs: s.inputs,
      names: [],
    })),
  ).doc;
const doc = toDoc(steps);
const gb = (b: number) => `${(b / 2 ** 30).toFixed(2)} GB`;
const peak = () => gb(process.resourceUsage().maxRSS * 1024);
const b = new HardBuilder(cad, {
  refs: tdoc,
  ...(process.env.DISK ? { disk: process.env.DISK } : {}),
});
const MODE = process.env.MODE ?? "build";
if (MODE === "check" || MODE === "both") {
  const t = performance.now();
  const c = await b.build(doc, { ...partial, check: true });
  console.log(`== check mode: ${Math.round(performance.now() - t)} ms`);
  for (const l of buildReply(c)) console.log(l.slice(0, 900));
  console.log(
    `process peak rss ${peak()}, build instance ${gb(cad.memoryBytes())}`,
  );
}
if (MODE === "build" || MODE === "both") {
  const t = performance.now();
  const r = await b.build(doc, partial);
  console.log(
    `== build: statements ${r.ran.length} ran of ${steps.length}, numbers ${numbers}, ${Math.round(performance.now() - t)} ms`,
  );
  for (const l of buildReply(r)) console.log(l.slice(0, 900));
  console.log(
    `process peak rss ${peak()}, build instance ${gb(cad.memoryBytes())}`,
  );
  const slow = [...r.ran].sort((x, y) => y.ms - x.ms).slice(0, 12);
  console.log(
    `slowest: ${slow.map((x) => `${x.id} ${(x.ms / 1000).toFixed(1)} s`).join(", ")}`,
  );
  const last = r.results.get(r.last!);
  if (last instanceof Part) {
    const rep = finishReport(last);
    if (rep) {
      console.log(finishLine(rep));
      for (const l of finishDetails(rep)) console.log(`  ${l}`);
    }
    const mesh = partMesh(cad, last, 0.0002);
    fs.writeFileSync(
      path.join(out, "weapon.json"),
      JSON.stringify(meshToJSON(mesh)),
    );
    console.log(`-> ${path.join(out, "weapon.json")}`);
  }
}
