// P2.8b: the machine gun, second run. Every picture point goes through the left side picture's
// own camera (a perspective view stated in the tracing document) onto the plane of the face it
// lies on: the centre plane for round bodies along the bore, a body's near side (half its width)
// for its outline and the features on it. The tracing state is private: its path is the first
// argument.
//
// Run: node docs/plans/3d-replan/handover/P2.8b/build.ts <tracing doc .asset.json> <out> [finish]
// Writes <out>/weapon.json and <out>/recipe.json; prints refused or reduced steps and the union.
// Env: ONLY=a,b (subset, chains kept), W='{"body":width}', NOFEAT=1, FACES=<step>, VERBOSE=1.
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
import { planePoint } from "../../../../../src/core3d/ref/perspective.ts";
import type { V2 } from "../../../../../src/core3d/ref/perspective.ts";

const [docPath, out = "evidence/P2.8b/run", flag] = process.argv.slice(2);
if (!docPath) {
  console.log("usage: build.ts <tracing doc> <out> [finish]");
  process.exit(2);
}
const tdoc = JSON.parse(fs.readFileSync(docPath, "utf8"));
const pic = tdoc.references.pictures.find(
  (p: { perspective?: unknown }) => p.perspective,
);
const B = pic.perspective.basis;
const traced = new Set<string>(
  tdoc.references.outlines.map((o: { name: string }) => o.name),
);
const has = (n: string) => {
  if (!traced.has(n)) console.log(`skip: no traced outline "${n}"`);
  return traced.has(n);
};
type P3 = [number, number, number];
/** A picture pixel on the plane X metres out (towards the viewer): world [X, Y up, Z to the muzzle]. */
const px = (x: number, y: number, X = 0): P3 => {
  const q = planePoint(B, "left", X, [x, y]);
  if (!q) throw new Error(`pixel (${x}, ${y}) does not reach the plane ${X}`);
  return [X, q[1], -q[0]];
};
/** The same pixel in the left plane's own metres (u = -Z, v = Y), as outlines are stated. */
const uv = (x: number, y: number, X = 0): V2 => {
  const p = px(x, y, X);
  return [-p[2], p[1]];
};
/** A picture length (px) at a picture point on plane X, in metres. */
const L = (n: number, x: number, y: number, X = 0) => {
  const a = px(x - n / 2, y, X);
  const b = px(x + n / 2, y, X);
  return Math.hypot(a[1] - b[1], a[2] - b[2]);
};
const at = (x: number, y: number, X = 0) => [
  { rel: "offset_from", point: px(x, y, X), by: [0, 0] },
];
/** A closed loop from picture points on plane X, in the left plane's metres. */
const loopPx = (pts: [number, number][], X = 0) => {
  const q = pts.map(([x, y]) => uv(x, y, X));
  return {
    start: q[0]!,
    segments: q.slice(1).map((to) => ({ to })),
    close: true,
  };
};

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
  ...JSON.parse(process.env.W ?? "{}"),
};
const half = (b: string) => W[b]! / 2;
// the plane of each traced outline (written into the in-memory tracing document)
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
const BODIES: [string, unknown, object?][] = [
  ["housing", { chamfer: 0.006 }],
  ["lower_rail", { chamfer: 0.005 }],
  ["under_rail", { chamfer: 0.003 }],
  ["stock_body", { round: 0.006 }, { holes: [{ ref: "opening" }] }],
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
  pts: [number, number][],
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
// the telescoping strut: an upper and a lower rail, a thin web between them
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
// the shaped butt pad: rounded back, stepped front behind the block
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
// the slider in front of the pad (the strut's lower end)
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

// ---------- round bodies along the bore ----------
/** A round body along Z between picture x0 and x1 at picture y, radius r px (r1 at x1). */
const rodZ = (
  id: string,
  x0: number,
  x1: number,
  y: number,
  r: number,
  r1 = r,
) => {
  const R = (rp: number, x: number) => L(2 * rp, x, y) / 2;
  const a = px(x0, y);
  const b = px(x1, y);
  const c0 = { circle: { center: [0, a[1]], radius: R(r, x0) } };
  const c1 = { circle: { center: [0, b[1]], radius: R(r1, x1) } };
  const lo = a[2] < b[2];
  add(id, "body", "form", [], {
    along: "z",
    stations: [
      { at: Math.min(a[2], b[2]), name: "a", section: lo ? c0 : c1 },
      { at: Math.max(a[2], b[2]), name: "b", section: lo ? c1 : c0 },
    ],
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

// the barrel's three clips: wedges over the barrel, low at the back of each, high at the front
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

// ---------- bars ----------
const bar = (
  id: string,
  pts: [number, number][],
  X: number,
  section: unknown,
  radius = 0.006,
) => {
  add(id, "bar", "form", [], {
    section,
    path: { points: pts.map(([x, y]) => px(x, y, X)), radius },
  });
  ALL.push(id);
};
const round = (r: number) => ({ circle: { center: [0, 0], radius: r } });
const rect = (w: number, h: number) => ({ rect: [w, h] });
// the front bracket: one flat bar ahead of the muzzle, from the housing down to the lower rail
bar(
  "front_bracket",
  [
    [222, 350],
    [142, 350],
    [134, 470],
    [222, 474],
  ],
  0,
  rect(0.034, 0.007),
  0.008,
);
// the handle arm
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
// round the opening: the segmented band (left side only) and the thin guard band outside it
{
  const pts: [number, number][] = [];
  for (const a of [-40, -10, 20, 50, 80, 110, 125])
    pts.push([
      1047 + 90 * Math.cos((a * Math.PI) / 180),
      497 + 90 * Math.sin((a * Math.PI) / 180),
    ]);
  // both sides: the right pictures show the same band behind the opening (mirrored)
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
// the foot lever under the stock body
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
// the top rail: a slim rail along the housing top, teeth cut across it below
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

// ---------- features ----------
if (FEAT) {
  const hs = half("stock_body");
  // the opening's stepped lining: a wide low step, then a high inner lip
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
    allow_overlap: true,
  });
  // the window over the chamber
  feat("chamber_win", "opening", "housing", {
    face: "left",
    outline: {
      rect: [
        L(170, 800, 401, half("housing")),
        L(78, 800, 401, half("housing")),
      ],
    },
    at: at(800, 401, half("housing")),
    depth: "through",
    off_face: true,
  });
  // the lower rail's row of triangular openings: one row by its end points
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
    row: {
      first: "tri_1",
      last: "tri_3",
      count: 3,
      view: "left",
    },
  });
  // the handle's row of triangular openings (alternating), through
  for (let k = 0; k < 7; k++) {
    const x = 590 + k * 23;
    const up = k % 2 === 0;
    const h = L(15, x, 226, half("handle"));
    const w = L(26, x, 226, half("handle"));
    feat(`ht_${k}`, "opening", "handle", {
      face: "left",
      outline: {
        loop: {
          start: [-w / 2, up ? -h / 2 : h / 2],
          segments: [
            { to: [w / 2, up ? -h / 2 : h / 2] },
            { to: [0, up ? h / 2 : -h / 2] },
          ],
          close: true,
        },
      },
      at: at(x, 226, half("handle")),
      depth: "through",
    });
  }
  // the magazine box: inset panel, front panel, bottom grip slot; the frame is what stays
  const hm = half("mag_well");
  feat("mag_panel", "pocket", "mag_well", {
    face: "left",
    outline: {
      rounded: [L(95, 745, 600, hm), L(92, 745, 600, hm), 0.004],
    },
    at: at(745, 600, hm),
    depth: 0.006,
  });
  feat("mag_front_panel", "pocket", "mag_well", {
    face: "left",
    outline: {
      rounded: [L(40, 648, 600, hm), L(90, 648, 600, hm), 0.003],
    },
    at: at(648, 600, hm),
    depth: 0.004,
  });
  feat("mag_grip", "opening", "mag_well", {
    face: "left",
    outline: {
      rounded: [L(150, 715, 672, hm), L(30, 715, 672, hm), 0.004],
    },
    at: at(715, 672, hm),
    depth: "through",
  });
  // the latch: a groove across its top block
  feat("latch_groove", "pocket", "latch", {
    face: "left",
    outline: { rect: [0.06, 0.003] },
    at: at(640, 497, half("latch")),
    depth: 0.002,
  });
  // the strut web's slot
  feat("strut_slot", "opening", "strut_web", {
    face: "left",
    outline: { rounded: [L(70, 1300, 370, 0.006), 0.01, 0.004] },
    at: at(1300, 370, 0.006),
    depth: "through",
  });
  // the pad's recessed side panel
  feat("pad_panel", "pocket", "butt_pad", {
    face: "left",
    outline: {
      rounded: [L(62, 1452, 505, 0.037), L(165, 1452, 505, 0.037), 0.006],
    },
    at: at(1452, 505, 0.037),
    depth: 0.003,
  });
  // the block's slot
  feat("bb_slot", "pocket", "butt_block", {
    face: "left",
    outline: { slot: [L(45, 1395, 346, 0.031), 0.007] },
    at: at(1395, 346, half("butt_block")),
    depth: 0.003,
  });
  // housing: front slot row, rear slot row (rows by end points), panel line, warning plate
  const hh = half("housing");
  feat("hs_fslots", "pattern", "housing", {
    on: "housing:side_left#0",
    feature: {
      kind: "pocket",
      outline: { slot: [0.013, 0.004] },
      depth: 0.002,
      turn: 60,
    },
    row: {
      first: uv(405, 326, hh),
      last: uv(455, 326, hh),
      count: 3,
      view: "left",
    },
  });
  feat("hs_rslots", "pattern", "housing", {
    on: "housing:side_left#0",
    feature: {
      kind: "pocket",
      outline: { slot: [0.017, 0.0035] },
      depth: 0.0015,
    },
    row: {
      first: uv(1035, 368, hh),
      last: uv(1143, 368, hh),
      count: 4,
      view: "left",
    },
  });
  feat("hs_line", "panel_line", "housing", {
    on: ["housing:side_left"],
    points: [
      px(195, 345, hh),
      px(450, 345, hh),
      px(470, 330, hh),
      px(560, 330, hh),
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
    at: at(745, 325, hh),
    height: 0.0015,
    slope: 20,
  });
  // fasteners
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
      outline: { circle: L(d, x, y, half(host)) },
      at: at(x, y, half(host)),
      height: 0.0018,
      slope: 15,
      allow_overlap: true,
    });
  // grip: dimple rows
  feat("grip_dots", "texture_cut", "stock_body", {
    face: "stock_body:side_left",
    outline: { rounded: [0.04, 0.07, 0.003] },
    at: at(935, 560, hs),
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
  // the top rail's teeth: one row of notches across the rail top, by its end points
  // (a row by left-view points onto this top face answers NaN: the teeth as the ribs preset)
  // the right side only: ribs along the strut's upper rail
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
    preset: "ribs",
    on: "top_rail:0",
    along: "front",
    count: 22,
    width: 0.007,
    height: 0.003,
    margin: 0.012,
  });
}

const inputs = ALL.map(part);
add("gun", "union", "features", inputs, { weld: 0.003 });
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
    extra.some((l) => /refus|skip|used|reduced|warning|off/.test(l))
  )
    console.log(
      `${formLine(s.id, v)}${extra.length ? `\n  ${extra.join("\n  ").slice(0, 700)}` : ""}`,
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
