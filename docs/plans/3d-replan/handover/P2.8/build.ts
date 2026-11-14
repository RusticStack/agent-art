// P2.8: the machine gun (second phase-2 asset), built with the tools as they are. The tracing
// state is private and stays outside the repository: its document path is the first argument.
//
// Run: node docs/plans/3d-replan/handover/P2.8/build.ts <tracing doc .asset.json> <out> [finish]
// Writes <out>/weapon.json (kernel mesh JSON) and <out>/recipe.json; prints one line per step
// that was refused or reduced, and the union.
// Picture points ("px") are the left side view's pixels, turned into metres with the tracing
// state's scale and the world origin at pixel ORIGIN (the bore axis at the drum's rear face).
// Env: ONLY=a,b (subset, chains kept), W='{"body":width}' (JSON), NOFEAT=1 (bodies only).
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

const [docPath, out = "evidence/P2.8/run", flag] = process.argv.slice(2);
if (!docPath) {
  console.log("usage: build.ts <tracing doc> <out> [finish]");
  process.exit(2);
}
const ORIGIN: [number, number] = [700, 402];
const tdoc = JSON.parse(fs.readFileSync(docPath, "utf8"));
const mpp: number = tdoc.references.pictures[0].scale.metres_per_px;
const traced = new Set<string>(
  tdoc.references.outlines.map((o: { name: string }) => o.name),
);
const has = (n: string) => {
  if (!traced.has(n)) console.log(`skip: no traced outline "${n}"`);
  return traced.has(n);
};
/** Picture pixel to world: [X, Y, Z] with X across (given), Y up, Z toward the muzzle. */
const px = (x: number, y: number, X = 0): [number, number, number] => [
  X,
  -(y - ORIGIN[1]) * mpp,
  -(x - ORIGIN[0]) * mpp,
];
const Y = (y: number) => -(y - ORIGIN[1]) * mpp;
const Z = (x: number) => -(x - ORIGIN[0]) * mpp;
const L = (p: number) => p * mpp;
const at = (x: number, y: number) => [
  { rel: "offset_from", point: px(x, y), by: [0, 0] },
];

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
/** A feature step on a part; the part's head moves to it. */
const feat = (id: string, kind: string, host: string, params: unknown) => {
  add(id, kind, "features", [part(host)], params);
  head.set(host, id);
};
const ALL: string[] = [];
const FEAT = !process.env.NOFEAT;

// ---------- bodies from traced outlines (width and cross-section stated) ----------
// [id, outline ref, width m, across, extra]
const BODIES: [string, string, number, unknown, object?][] = [
  ["housing", "housing", 0.084, { chamfer: 0.006 }],
  ["lower_rail", "lower_rail", 0.07, { chamfer: 0.005 }],
  ["under_rail", "under_rail", 0.05, { chamfer: 0.003 }],
  [
    "stock_body",
    "stock_body",
    0.058,
    { round: 0.006 },
    { holes: [{ ref: "opening" }] },
  ],
  ["trigger_block", "trigger_block", 0.04, { chamfer: 0.003 }],
  ["mag_well", "mag_well", 0.086, { chamfer: 0.005 }],
  ["latch", "latch", 0.07, { chamfer: 0.003 }],
  ["button_block", "button_block", 0.062, { chamfer: 0.002 }],
  ["stock_rails", "stock_rails", 0.04, { chamfer: 0.002 }],
  ["butt_block", "butt_block", 0.062, { chamfer: 0.003 }],
  ["butt_pad", "butt_pad", 0.082, { round: 0.01 }],
  ["handle", "handle", 0.026, { round: 0.003 }],
];
const WO = JSON.parse(process.env.W ?? "{}");
for (const b of BODIES) if (WO[b[0]] !== undefined) b[2] = WO[b[0]];
for (const [id, ref, width, across, extra] of BODIES) {
  if (!has(ref)) continue;
  add(id, "profile", "form", [], {
    outline: { ref },
    width,
    across,
    ...(extra ?? {}),
  });
  ALL.push(id);
}

// ---------- round bodies along the bore (true round, with their rings) ----------
/** A round body along Z between two picture x, at picture y, radius r (r1 at x1). */
const rodZ = (
  id: string,
  x0: number,
  x1: number,
  y: number,
  r: number,
  r1 = r,
  X = 0,
) => {
  const c0 = { circle: { center: [X, Y(y)], radius: r } };
  const c1 = { circle: { center: [X, Y(y)], radius: r1 } };
  const lo = Z(x0) < Z(x1);
  add(id, "body", "form", [], {
    along: "z",
    stations: [
      { at: Math.min(Z(x0), Z(x1)), name: "a", section: lo ? c0 : c1 },
      { at: Math.max(Z(x0), Z(x1)), name: "b", section: lo ? c1 : c0 },
    ],
  });
  ALL.push(id);
};
rodZ("muzzle", 140, 182, 400, 0.0155);
rodZ("barrel", 178, 455, 400, 0.0135);
rodZ("collar", 452, 530, 400, 0.022);
rodZ("collar_2", 528, 572, 402, 0.03);
rodZ("drum", 568, 702, 407, 0.0495);
rodZ("drum_ring", 700, 722, 404, 0.036);
rodZ("chamber", 720, 900, 402, 0.0305);
// the three clips on the barrel, seen in the gap: short blocks over the barrel's top
for (const [k, x] of [300, 345, 390].entries())
  rodZ(`clip_${k + 1}`, x, x + 32, 398, 0.019);

// ---------- bars: the muzzle guard loop, the handle arm, the foot lever ----------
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
const rect = (w: number, h: number) => ({
  rect: [w, h],
});
// the guard loop in front of the muzzle: one bent bar on each side
for (const [k, X] of [0.03, -0.03].entries())
  bar(
    `guard_loop_${k}`,
    [
      [182, 348],
      [140, 348],
      [133, 470],
      [176, 474],
    ],
    X,
    round(0.0055),
    0.01,
  );
// the handle arm: from the handle's front end down into the housing top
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
// the C-shaped band round the opening: on the left side only (the right side has none)
{
  const pts: [number, number][] = [];
  for (const a of [-45, -15, 15, 45, 75, 105])
    pts.push([
      1058 + 98 * Math.cos((a * Math.PI) / 180),
      500 + 98 * Math.sin((a * Math.PI) / 180),
    ]);
  bar("c_band", pts, 0.031, round(0.0045), 0.03);
}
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

// ---------- features ----------
if (FEAT) {
  // the stock body's round through-opening: a raised ring round it, both sides
  feat("ring", "boss", "stock_body", {
    face: "stock_body:side_left",
    outline: { ref: "opening", offset: 0.012, ring: true, inner: 0.0002 },
    height: 0.004,
    across: { round: 0.0015 },
    off_face: true,
  });
  // the window over the chamber: through the housing, so the round chamber shows from both sides
  feat("chamber_win", "opening", "housing", {
    face: "left",
    outline: { rect: [L(170), L(78)] },
    at: at(800, 401),
    depth: "through",
    off_face: true,
  });
  // the lower rail's three triangular openings, through
  for (const n of ["tri_1", "tri_2", "tri_3"])
    if (has(n))
      feat(n, "opening", "lower_rail", {
        outline: { ref: n, offset: -0.0022 },
        depth: "through",
      });
  // the handle's row of triangular openings (alternating), through
  for (let k = 0; k < 7; k++) {
    const x = 590 + k * 23;
    const up = k % 2 === 0;
    const h = L(15);
    const w = L(26);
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
      at: at(x, 226),
      depth: "through",
    });
  }
  // magazine well: the inset side panel and the bottom handle opening
  feat("mag_panel", "pocket", "mag_well", {
    face: "left",
    outline: { rect: [L(175), L(100)] },
    at: at(730, 598),
    depth: 0.005,
  });
  feat("mag_grip", "opening", "mag_well", {
    face: "left",
    outline: { rect: [L(140), L(28)] },
    at: at(727, 672),
    depth: "through",
  });
  // stock rails: the long through-slot between the two rails
  feat("rail_slot", "opening", "stock_rails", {
    face: "left",
    outline: { rect: [L(118), L(30)] },
    at: at(1290, 370),
    depth: "through",
  });
  // housing: the front slot row, the rear slot row, the panel line, the warning plate
  // a row placed by picture points: a pattern's layout is in face coordinates (refused off the
  // face when given picture metres), so one pocket per copy
  for (let k = 0; k < 3; k++)
    feat(`hs_fslot_${k}`, "pocket", "housing", {
      face: "left",
      outline: { slot: [L(16), L(5)] },
      at: at(405 + 25 * k, 326),
      turn: 60,
      depth: 0.002,
    });
  for (let k = 0; k < 4; k++)
    feat(`hs_rslot_${k}`, "pocket", "housing", {
      face: "left",
      outline: { slot: [L(30), L(4)] },
      at: at(1035 + 36 * k, 374),
      depth: 0.0015,
    });
  feat("hs_line", "panel_line", "housing", {
    on: ["housing:side_left"],
    points: [
      px(195, 345, 0.042),
      px(450, 345, 0.042),
      px(470, 330, 0.042),
      px(560, 330, 0.042),
    ],
    width: 0.0012,
    depth: 0.0008,
  });
  feat("warn_plate", "boss", "housing", {
    face: "left",
    outline: {
      loop: {
        start: [-L(30), -L(12)],
        segments: [
          { to: [L(30), -L(12)] },
          { to: [L(14), L(12)] },
          { to: [-L(14), L(12)] },
        ],
        close: true,
      },
    },
    at: at(745, 327),
    height: 0.0015,
    slope: 20,
  });
  // fasteners: housing, latch, stock body
  for (const [k, [host, x, y, d]] of (
    [
      ["housing", 908, 312, 10],
      ["housing", 1160, 348, 10],
      ["housing", 690, 316, 9],
      ["latch", 610, 507, 14],
      ["latch", 672, 507, 14],
      ["stock_body", 1125, 432, 16],
      ["stock_body", 1010, 585, 16],
      ["mag_well", 620, 534, 9],
      ["mag_well", 780, 534, 9],
    ] as const
  ).entries())
    feat(`fast_${k}`, "boss", host, {
      face: "left",
      outline: { circle: L(d) },
      at: at(x, y),
      height: 0.0018,
      slope: 15,
      allow_overlap: true,
    });
  // grip: dimple rows
  feat("grip_dots", "texture_cut", "stock_body", {
    face: "stock_body:side_left",
    outline: { rounded: [L(55), L(90), 0.003] },
    at: at(935, 560),
    turn: -12,
    cell: "stipple",
    pitch: 0.0045,
    depth: 0.0008,
  });
  // drum and chamber rings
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
  // butt block slot, pad ribs at the back
  feat("bb_slot", "pocket", "butt_block", {
    face: "left",
    outline: { slot: [L(40), L(8)] },
    at: at(1395, 348),
    depth: 0.002,
  });
  // ---------- the right side, stated on the right side (one side only) ----------
  // the top rail's teeth read on the right picture: a row of raised teeth along the housing top
  feat("top_teeth", "pattern", "housing", {
    preset: "ribs",
    on: "housing:side_2",
    along: "front",
    count: 28,
    width: 0.005,
    height: 0.002,
    margin: 0.02,
  });
  // the stock rail's ribs (right side only)
  feat("rail_ribs_r", "pattern", "stock_rails", {
    preset: "ribs",
    on: "stock_rails:side_1",
    along: "front",
    count: 10,
    width: 0.003,
    height: 0.0012,
    margin: 0.006,
  });
}

const inputs = ALL.map(part);
add("gun", "union", "features", inputs, { weld: 0.0008 });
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
const rb = new Rebuilder<HardValue>(
  buildEvaluator(cad, { refs: tdoc, origin_px: ORIGIN }),
);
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
    extra.some((l) => /refus|skip|used|reduced|warning/.test(l))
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
