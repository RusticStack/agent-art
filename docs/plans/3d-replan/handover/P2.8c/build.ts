// P2.8c proof: the machine gun, third run: form. The P2.16 build carried on: depth per body, the
// housing split into upper shroud, spine and receiver with across shapes, the barrel group and
// drum as turned profiles, a front frame of real section, the magazine frame with its body.
// The tracing state is private: its path is the first argument.
//
// Run: node docs/plans/3d-replan/handover/P2.8c/build.ts <tracing doc .asset.json> <out> [finish]
// Writes <out>/weapon.json and <out>/recipe.json; prints refused or reduced steps and the union.
// Env: ONLY=a,b (subset, chains kept), NOFEAT=1, FACES=<step>, VERBOSE=1, NOJOIN=1, NOSHAPE=1.
import fs from "node:fs";
import path from "node:path";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import {
  addOps,
  createDoc,
  Rebuilder,
} from "../../../../../src/core3d/doc/index.ts";
import type { JsonObject, Stage } from "../../../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../../../src/core3d/hard/evaluator.ts";
import { featureReply } from "../../../../../src/core3d/hard/features.ts";
import {
  finishDetails,
  finishLine,
  finishReport,
} from "../../../../../src/core3d/hard/finish.ts";
import { formLine } from "../../../../../src/core3d/hard/forms.ts";
import { faceList, refLines } from "../../../../../src/core3d/hard/refs.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { meshToJSON } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { partMesh } from "../../../../../src/core3d/place/index.ts";

const [docPath, out = "evidence/P2.8c/run", flag] = process.argv.slice(2);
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
const feat = (id: string, kind: string, host: string, params: unknown) => {
  add(id, kind, "features", [part(host)], params);
  head.set(host, id);
};
const ALL: string[] = [];
const FEAT = !process.env.NOFEAT;
const JOIN = !process.env.NOJOIN;
const SHAPE = !process.env.NOSHAPE;
const join = (to: string, gap?: number) =>
  JOIN ? { join: gap ? { to, gap } : to } : {};

// ---------- step 1: depth per body (m across the weapon) ----------
// Read from the second view (round limbs where measure found them, near sides elsewhere) and the
// right picture's top faces; the table with its sources is kept with the private notes.
const W: Record<string, number> = {
  shroud_up: 0.08,
  spine: 0.05,
  receiver_f: 0.088,
  receiver_r: 0.088,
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
const sh = (foot: number, full: number, lo: number, hi: number, top: number) =>
  SHAPE
    ? {
        shape: [
          [foot, "bottom"],
          [full, lo],
          [full, -hi],
          [top, "top"],
        ],
      }
    : { chamfer: 0.004 };

// ---------- bodies from traced outlines ----------
const BODIES: [string, unknown, object?][] = [
  // the lower shroud: a wide bevel along its top edge, a small one under it
  ["lower_rail", sh(0.072, 0.08, 0.004, 0.014, 0.05)],
  ["under_rail", { chamfer: 0.004 }, join("lower_rail")],
  [
    "stock_body",
    sh(0.05, 0.062, 0.008, 0.01, 0.05),
    { holes: [{ ref: "opening" }] },
  ],
  ["trigger_block", { chamfer: 0.004 }],
  ["mag_well", sh(0.08, 0.092, 0.008, 0.008, 0.084)],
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
// the upper shroud over the barrel group: top 18 mm under the spine, bevelled shoulders
prof(
  "shroud_up",
  [
    [176, 324],
    [722, 324],
    [722, 348],
    [556, 350],
    [556, 372],
    [176, 372],
  ],
  W.shroud_up!,
  sh(0.07, 0.08, 0.005, 0.017, 0.05),
);
// the raised spine along the top: the stepped top line of the housing
prof(
  "spine",
  [
    [292, 328],
    [300, 305],
    [944, 299],
    [985, 318],
    [985, 334],
  ],
  W.spine!,
  { chamfer: 0.005 },
);
// the receiver over the drum and the chamber, and its rear part over the stock body
prof(
  "receiver_f",
  [
    [715, 304],
    [944, 299],
    [1023, 333],
    [1023, 393],
    [927, 396],
    [858, 454],
    [715, 450],
  ],
  W.receiver_f!,
  sh(0.08, 0.088, 0.006, 0.012, 0.064),
);
prof(
  "receiver_r",
  [
    [1018, 332],
    [1223, 331],
    [1221, 386],
    [1018, 393],
  ],
  W.receiver_r!,
  sh(0.08, 0.088, 0.006, 0.012, 0.064),
);
// the front frame: a C of real section (8 to 10 mm thick, 26 mm across), its arms into the shrouds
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
  join("shroud_up"),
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
  sh(0.06, 0.072, 0.012, 0.012, 0.06),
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

// ---------- the barrel group and the drum: turned profiles, (picture x, radius px) per station ----------
const turned = (id: string, y: number, rows: [number, number][]) => {
  const st = (x: number, rp: number, k: number) => ({
    at: P(x, y),
    name: `t${k}`,
    section: { circle: { center: P(x, y), radius: S(rp, x, y) } },
  });
  // stations in increasing z: the left picture's x runs to -z
  const sorted = [...rows].sort((a, b) => b[0] - a[0]);
  add(id, "body", "form", [], {
    along: "z",
    stations: sorted.map(([x, r], k) => st(x, r, k)),
  });
  ALL.push(id);
};
turned("muzzle", 400, [
  [150, 15],
  [158, 19],
  [182, 19],
]);
turned("barrel", 400, [
  [180, 18],
  [286, 18],
  [289, 21],
  [404, 21],
  [407, 18],
  [438, 18],
  [440, 27],
  [455, 27],
  [457, 23],
  [468, 23],
  [471, 32],
  [527, 32],
  [530, 24],
  [553, 24],
  [556, 28],
  [590, 28],
]);
// the drum: chamfered front and rear rims round a wide middle
turned("drum", 406, [
  [566, 50],
  [582, 62],
  [688, 62],
  [702, 52],
]);
turned("drum_ring", 404, [
  [700, 44],
  [722, 44],
]);
// the chamber: a ringed sleeve, the striped collar, a coil, the rear cone
turned("chamber", 402, [
  [720, 30],
  [758, 30],
  [761, 40],
  [828, 40],
  [831, 30],
  [866, 30],
  [869, 36],
  [900, 30],
]);

for (const [k, [x0, x1, top]] of (
  [
    [283, 318, 388],
    [323, 377, 390],
    [366, 400, 385],
  ] as const
).entries())
  prof(
    `clip_${k + 1}`,
    [
      [x0, 408],
      [x0, top + 4],
      [x0 + 6, top],
      [x1, top],
      [x1, 408],
    ],
    0.034,
    { chamfer: 0.0015 },
  );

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
// the handle's arm: a broad flat link, hinged at both ends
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
{
  const pts: XY[] = [];
  for (const a of [-40, -10, 20, 50, 80, 110, 125])
    pts.push([
      1047 + 90 * Math.cos((a * Math.PI) / 180),
      497 + 90 * Math.sin((a * Math.PI) / 180),
    ]);
  for (const s of [1, -1])
    bar(
      s > 0 ? "c_band" : "c_band_r",
      pts,
      s * (half("stock_body") + 0.004),
      rect(0.016, 0.009),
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
if (FEAT) {
  feat("lining_step", "boss", "stock_body", {
    face: "stock_body:side_left",
    outline: { ref: "opening", offset: 0.016, ring: true, inner: 0.0002 },
    height: 0.003,
    across: { round: 0.001 },
    off_face: true,
  });
  feat("lining_lip", "boss", "stock_body", {
    face: "lining_step:top.left",
    outline: { ref: "opening", offset: 0.008, ring: true, inner: 0.0002 },
    height: 0.007,
  });
  // the chamber window through the receiver
  feat("chamber_win", "opening", "receiver_f", {
    face: "left",
    outline: { rect: [S(170, 800, 405, "face"), S(70, 800, 405, "face")] },
    at: at(800, 405),
    depth: "through",
    off_face: true,
  });
  feat("rail_tris", "pattern", "lower_rail", {
    on: "lower_rail:side_left",
    feature: {
      kind: "opening",
      outline: {
        loop: {
          start: [-0.016, -0.008],
          segments: [{ to: [0.016, -0.008] }, { to: [0, 0.009] }],
          close: true,
        },
      },
      depth: "through",
    },
    row: { first: "tri_1", last: "tri_3", count: 3, view: "left" },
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
  // the magazine: the frame's side recess, the magazine body standing in it, the front window
  feat("mag_win", "pocket", "mag_well", {
    face: "left",
    outline: {
      rounded: [S(180, 715, 601, "face"), S(97, 715, 601, "face"), 0.004],
    },
    at: at(715, 601),
    depth: 0.009,
  });
  feat("mag_body", "boss", "mag_well", {
    face: "mag_win:floor.left",
    outline: {
      rounded: [S(116, 742, 598, "face"), S(86, 742, 598, "face"), 0.003],
    },
    at: at(742, 598),
    height: 0.005,
  });
  feat("mag_grip", "opening", "mag_well", {
    face: "left",
    outline: {
      rounded: [S(145, 728, 674, "face"), S(26, 728, 674, "face"), 0.004],
    },
    at: at(728, 674),
    depth: "through",
  });
  feat("latch_groove", "pocket", "latch", {
    face: "left",
    outline: { rect: [0.06, 0.003] },
    at: at(640, 497),
    depth: 0.002,
  });
  feat("strut_slot", "opening", "strut_web", {
    face: "left",
    outline: { rounded: [S(70, 1300, 370, "face"), 0.01, 0.004] },
    at: at(1300, 370),
    depth: "through",
  });
  feat("pad_panel", "pocket", "butt_pad", {
    face: "left",
    outline: {
      rounded: [S(62, 1452, 505, "face"), S(165, 1452, 505, "face"), 0.006],
    },
    at: at(1452, 505),
    depth: 0.003,
  });
  feat("bb_slot", "pocket", "butt_block", {
    face: "left",
    outline: { slot: [S(45, 1395, 346, "face"), 0.007] },
    at: at(1395, 346),
    depth: 0.003,
  });
  // the upper shroud: its slot row and panel line on the upright side
  feat("hs_fslots", "pattern", "shroud_up", {
    on: "shroud_up:side_left",
    feature: {
      kind: "pocket",
      outline: { slot: [0.013, 0.004] },
      depth: 0.002,
      turn: 60,
    },
    row: {
      first: P(405, 352, "face"),
      last: P(455, 352, "face"),
      count: 3,
    },
  });
  feat("hs_line", "panel_line", "shroud_up", {
    on: ["shroud_up:side_left"],
    points: [
      P(230, 352, half("shroud_up")),
      P(470, 352, half("shroud_up")),
      P(490, 362, half("shroud_up")),
      P(552, 362, half("shroud_up")),
    ],
    width: 0.0012,
    depth: 0.0008,
  });
  feat("hs_rslots", "pattern", "receiver_r", {
    on: "receiver_r:side_left",
    feature: {
      kind: "pocket",
      outline: { slot: [0.017, 0.0035] },
      depth: 0.0015,
    },
    row: {
      first: P(1035, 368, "face"),
      last: P(1143, 368, "face"),
      count: 4,
    },
  });
  feat("warn_plate", "boss", "receiver_f", {
    face: "left",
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
  });
  for (const [k, [host, x, y, d]] of (
    [
      ["receiver_f", 912, 324, 8],
      ["receiver_r", 1160, 354, 8],
      ["receiver_r", 1060, 354, 8],
      ["latch", 610, 507, 11],
      ["latch", 672, 507, 11],
      ["stock_body", 1131, 427, 13],
      ["stock_body", 1003, 591, 13],
      ["mag_well", 620, 536, 7],
      ["mag_well", 780, 537, 7],
    ] as const
  ).entries())
    feat(`fast_${k}`, "boss", host, {
      face: "left",
      outline: { circle: S(d, x, y, "face") },
      at: at(x, y),
      height: 0.0018,
      slope: 15,
      allow_overlap: true,
    });
  feat("grip_dots", "texture_cut", "stock_body", {
    face: "stock_body:side_left",
    outline: { rounded: [0.04, 0.07, 0.003] },
    at: at(935, 560),
    turn: -12,
    cell: "stipple",
    pitch: 0.0045,
    depth: 0.0008,
  });
  feat("drum_rings", "groove_rings", "drum", {
    on: "drum:t1-t2.round",
    count: 2,
    depth: 0.0015,
    profile: "square",
    width: 0.004,
  });
  feat("chamber_rings", "groove_rings", "chamber", {
    on: "chamber:t6-t7.round",
    count: 4,
    depth: 0.0012,
    profile: "v",
    width: 0.003,
  });
  feat("coil_rings", "groove_rings", "chamber", {
    on: "chamber:t2-t3.round",
    count: 5,
    depth: 0.0015,
    profile: "v",
    width: 0.003,
  });
  // the sleeve's side window over the three clips
  feat("sleeve_win", "pocket", "barrel", {
    face: "barrel:t12-t13.round",
    outline: {
      rounded: [S(100, 346, 398, "face"), S(16, 346, 398, "face"), 0.003],
    },
    at: at(346, 398),
    depth: 0.006,
    off_face: true,
  });
  // the barrel's front sleeve: flutes along it
  feat("barrel_flutes", "groove_rings", "barrel", {
    on: "barrel:t14-t15.round",
    count: 3,
    depth: 0.001,
    profile: "square",
    width: 0.003,
  });
  feat("strut_ribs_r", "pattern", "strut_top", {
    preset: "ribs",
    on: "strut_top:side_right",
    along: "front",
    count: 9,
    width: 0.004,
    height: 0.0015,
    margin: 0.008,
  });
  feat("rail_teeth", "pattern", "top_rail", {
    on: "top",
    feature: { kind: "boss", outline: { rect: [0.014, 0.007] }, height: 0.003 },
    row: { first: P(400, 294, "face"), last: P(970, 294, "face"), count: 22 },
  });
}
const inputs = ALL.map(part);
add("gun", "union", "features", inputs, {});
if (flag === "finish")
  add("fin", "finish", "finish", ["gun"], {
    clamp: true,
    rules: [{ chamfer: 0.0008, edges: "outer" }],
  });

if (process.env.ONLY) {
  const keep = new Set(process.env.ONLY.split(","));
  const byId = new Map(steps.map((s) => [s.id, s]));
  const kept = (i: string): string | null => {
    let c: string | undefined = i;
    while (c && !keep.has(c)) c = byId.get(c)?.inputs[0];
    return c ?? null;
  };
  steps.splice(0, steps.length, ...steps.filter((s) => keep.has(s.id)));
  for (const s of steps)
    s.inputs = [...new Set(s.inputs.map(kept).filter((i): i is string => !!i))];
}
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "recipe.json"), JSON.stringify(steps, null, 1));
const cad = await loadCad();
const d0 = createDoc({
  name: "machine_gun",
  solids: [{ name: "w", kind: "exact" }],
}).doc;
const doc = addOps(
  d0,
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
const rb = new Rebuilder<HardValue>(buildEvaluator(cad, { refs: tdoc }));
const t = performance.now();
const r = await rb.rebuild(doc);
console.log(
  `statements ${steps.length}, ran ${r.ran.length}, ${Math.round(performance.now() - t)} ms, ok ${r.ok}`,
);
if (r.error) console.log(`error at ${r.error.id}: ${r.error.message}`);
console.log(
  `process peak rss ${(process.resourceUsage().maxRSS / 2 ** 20).toFixed(2)} GB, build instance ${(cad.memoryBytes() / 2 ** 30).toFixed(2)} GB`,
);
for (const s of steps) {
  const v = r.results.get(s.id);
  if (!(v instanceof Part) || s.kind === "finish") continue;
  const extra = [...refLines(v), featureReply(v) ?? ""].filter(Boolean);
  if (
    process.env.VERBOSE ||
    s.kind === "union" ||
    extra.some((l) =>
      /refus|skip|used|reduced|warning|off|join|split|pieces|edge on|shape/.test(
        l,
      ),
    )
  )
    console.log(
      `${formLine(s.id, v)}${extra.length ? `\n  ${extra.join("\n  ").slice(0, 900)}` : ""}`,
    );
}
if (process.env.FACES) {
  const v = r.results.get(process.env.FACES);
  if (v instanceof Part)
    for (const l of faceList(cad, v)) console.log(`  ${l}`);
}
const last = r.results.get(steps[steps.length - 1]!.id);
if (!(last instanceof Part)) process.exit(1);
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
