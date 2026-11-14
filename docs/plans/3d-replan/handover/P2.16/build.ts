// P2.16 proof: the P2.8b build of the machine gun with its picture-point helper replaced by picture
// points in the statements ({ point: [px, py], view: "L", on }), lengths by spans, the hand welds
// by `join`, and the housing and the stock body given an across shape. Nothing else rebuilt.
// The tracing state is private: its path is the first argument.
//
// Run: node docs/plans/3d-replan/handover/P2.16/build.ts <tracing doc .asset.json> <out> [finish]
// Writes <out>/weapon.json and <out>/recipe.json; prints refused or reduced steps and the union.
// Env: ONLY=a,b (subset, chains kept), NOFEAT=1, FACES=<step>, VERBOSE=1, NOJOIN=1 (no joins:
// see what the union says), NOSHAPE=1 (slabs as before).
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

const [docPath, out = "evidence/P2.16/run", flag] = process.argv.slice(2);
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

// ---------- widths (stated, m); each traced outline is carried onto its body's near side ----------
const W: Record<string, number> = {
  housing: 0.084,
  lower_rail: 0.07,
  under_rail: 0.05,
  stock_body: 0.058,
  trigger_block: 0.04,
  mag_well: 0.086,
  latch: 0.07,
  button_block: 0.062,
  butt_block: 0.062,
  handle: 0.026,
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

// ---------- bodies from traced outlines ----------
// the housing: bevelled upper shoulders and a narrower foot (an across shape, not a slab);
// the stock body: chamfered top and bottom edges by its shape
const BODIES: [string, unknown, object?][] = [
  [
    "housing",
    SHAPE
      ? {
          shape: [
            [0.074, "bottom"],
            [0.084, 0.012],
            // the upper bevel starts 8 mm under the top: the slots, plate and fasteners stand under it
            [0.084, -0.008],
            [0.068, "top"],
          ],
        }
      : { chamfer: 0.006 },
  ],
  ["lower_rail", { chamfer: 0.005 }],
  ["under_rail", { chamfer: 0.003 }, join("lower_rail")],
  [
    "stock_body",
    SHAPE
      ? {
          shape: [
            [0.046, "bottom"],
            [0.058, 0.008],
            [0.058, -0.01],
            [0.048, "top"],
          ],
        }
      : { round: 0.006 },
    { holes: [{ ref: "opening" }] },
  ],
  ["trigger_block", { chamfer: 0.003 }],
  ["mag_well", { chamfer: 0.006 }],
  ["latch", { chamfer: 0.003 }],
  ["button_block", { chamfer: 0.002 }],
  ["butt_block", { chamfer: 0.004 }],
  ["handle", { round: 0.003 }],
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

// ---------- the stock, stated from picture points: strut, block, shaped pad ----------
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
  0.066,
  { round: 0.011 },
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
  0.046,
  { chamfer: 0.002 },
);

// ---------- round bodies along the bore: stations and radii from picture points ----------
const rodZ = (
  id: string,
  x0: number,
  x1: number,
  y: number,
  r: number,
  r1 = r,
) => {
  const st = (x: number, rp: number, name: string) => ({
    at: P(x, y),
    name,
    section: { circle: { center: P(x, y), radius: S(rp, x, y) } },
  });
  // stations in increasing z: the left picture's x runs to -z
  add(id, "body", "form", [], {
    along: "z",
    stations: [st(x1, r1, "a"), st(x0, r, "b")],
  });
  ALL.push(id);
};
rodZ("muzzle", 150, 182, 400, 19, 17);
rodZ("barrel", 178, 455, 400, 17);
rodZ("collar", 452, 530, 400, 27);
rodZ("collar_2", 528, 572, 402, 37);
rodZ("drum", 568, 702, 407, 60);
rodZ("drum_ring", 700, 722, 404, 44);
rodZ("chamber", 720, 900, 402, 37);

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
bar(
  "front_bracket",
  [
    [182, 350],
    [142, 350],
    [134, 470],
    [182, 474],
  ],
  0,
  rect(0.034, 0.007),
  0.008,
  join("housing", 0.035),
);
bar(
  "handle_arm",
  [
    [528, 236],
    [560, 306],
  ],
  0,
  rect(0.014, 0.008),
  0.004,
);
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
    [385, 296],
    [985, 296],
    [985, 308],
    [385, 308],
  ],
  0.018,
  { chamfer: 0.0015 },
);

// ---------- features: places and sizes from picture points on the face they stand on ----------
if (FEAT) {
  // the stepped lining: the step, then the lip on the step's own top, by direction (one build)
  feat("lining_step", "boss", "stock_body", {
    face: "stock_body:side_left",
    outline: { ref: "opening", offset: 0.016, ring: true, inner: 0.0002 },
    height: 0.003,
    across: { round: 0.001 },
    off_face: true,
  });
  feat("lining_lip", "boss", "stock_body", {
    // by direction alone (no place stated) the largest left face is taken: name the step's top
    face: "lining_step:top.left",
    outline: { ref: "opening", offset: 0.008, ring: true, inner: 0.0002 },
    height: 0.007,
  });
  feat("chamber_win", "opening", "housing", {
    face: "left",
    outline: { rect: [S(170, 800, 401, "face"), S(78, 800, 401, "face")] },
    at: at(800, 401),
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
  feat("mag_panel", "pocket", "mag_well", {
    face: "left",
    outline: {
      rounded: [S(95, 745, 600, "face"), S(92, 745, 600, "face"), 0.004],
    },
    at: at(745, 600),
    depth: 0.006,
  });
  feat("mag_front_panel", "pocket", "mag_well", {
    face: "left",
    outline: {
      rounded: [S(40, 648, 600, "face"), S(90, 648, 600, "face"), 0.003],
    },
    at: at(648, 600),
    depth: 0.004,
  });
  feat("mag_grip", "opening", "mag_well", {
    face: "left",
    outline: {
      rounded: [S(150, 715, 672, "face"), S(30, 715, 672, "face"), 0.004],
    },
    at: at(715, 672),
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
  // housing slot rows: ends as picture points on the piece of the side the window left in front
  const side0 = { face: "housing:side_left", part: "front" };
  feat("hs_fslots", "pattern", "housing", {
    on: side0,
    feature: {
      kind: "pocket",
      outline: { slot: [0.013, 0.004] },
      depth: 0.002,
      turn: 60,
    },
    row: {
      first: P(405, 326, "face"),
      last: P(455, 326, "face"),
      count: 3,
    },
  });
  feat("hs_rslots", "pattern", "housing", {
    on: { face: "housing:side_left", near: P(1090, 368, half("housing")) },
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
  feat("hs_line", "panel_line", "housing", {
    on: ["housing:side_left"],
    points: [
      P(195, 345, half("housing")),
      P(450, 345, half("housing")),
      P(470, 330, half("housing")),
      P(560, 330, half("housing")),
    ],
    width: 0.0012,
    depth: 0.0008,
  });
  feat("warn_plate", "boss", "housing", {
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
    at: at(745, 325),
    height: 0.0015,
    slope: 20,
  });
  for (const [k, [host, x, y, d]] of (
    [
      ["housing", 908, 312, 8],
      ["housing", 1160, 348, 8],
      ["housing", 690, 316, 7],
      ["latch", 610, 507, 11],
      ["latch", 672, 507, 11],
      ["stock_body", 1131, 427, 13],
      ["stock_body", 1003, 591, 13],
      ["mag_well", 620, 534, 7],
      ["mag_well", 780, 534, 7],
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
    on: "drum:round",
    count: 2,
    depth: 0.0015,
    profile: "square",
    width: 0.004,
  });
  feat("chamber_rings", "groove_rings", "chamber", {
    on: "chamber:round",
    count: 4,
    depth: 0.0012,
    profile: "v",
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
  // the top rail's teeth: one row by its end points read on the left picture (the top face is
  // seen edge on there: the points fix the place along the rail), instead of the ribs preset
  feat("rail_teeth", "pattern", "top_rail", {
    on: "top",
    feature: { kind: "boss", outline: { rect: [0.014, 0.007] }, height: 0.003 },
    row: { first: P(400, 296, "face"), last: P(970, 296, "face"), count: 22 },
    clip: !!process.env.TEETHCLIP,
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
