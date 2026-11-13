// Proof B: the phase 2 gate document again, now with outlines by name, across profiles,
// features by ref, weld and finish. The tracing state is private and stays outside the
// repository: its document path is the first argument, the world origin's picture pixel the
// second ("x,y").
//
// Run: node docs/plans/3d-replan/handover/P2.8/build-b.ts <tracing doc .asset.json> <x,y> <out> [nofinish]
// Writes <out>/weapon.json (kernel mesh JSON) and <out>/recipe.json; prints one line per step.
//
// Typed numbers: widths across (as P2.7 read them off the second view), across sizes, rim,
// depths, fastener size, the barrel (not traced), and three details P2.7 read off a crop as
// picture pixels (the notch recesses and the slotted window), kept as picture points here.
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
import { refLines } from "../../../../../src/core3d/hard/refs.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { meshToJSON } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { partMesh } from "../../../../../src/core3d/place/index.ts";

const [docPath, originArg, out = "evidence/P2.8/b", flag] =
  process.argv.slice(2);
if (!docPath || !originArg) {
  console.log("usage: build-b.ts <tracing doc> <x,y> <out> [nofinish]");
  process.exit(2);
}
const origin = originArg.split(",").map(Number) as [number, number];
const tdoc = JSON.parse(fs.readFileSync(docPath, "utf8"));
const mpp: number = tdoc.references.pictures[0].scale.metres_per_px;
/** A picture point (read off a crop) in the left plane, as a world point on X = 0. */
const px = (x: number, y: number): [number, number, number] => [
  0,
  -(y - origin[1]) * mpp,
  -(x - origin[0]) * mpp,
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

// bodies: [name, width, across]
const BODIES: [string, number, unknown][] = [
  ["receiver", 0.03, { chamfer: 0.0015 }],
  ["housing", 0.04, { chamfer: 0.003 }],
  ["shroud", 0.034, { chamfer: 0.004 }],
  ["cheek", 0.032, { round: 0.003 }],
  ["muzzle", 0.026, { chamfer: 0.003 }],
  ["front_plate", 0.036, { chamfer: 0.002 }],
  ["fore_tube", 0.03, { round: 0.008 }],
  ["lower", 0.03, { chamfer: 0.003 }],
  ["trigger_housing", 0.026, { chamfer: 0.001 }],
  ["foregrip", 0.028, { round: 0.006 }],
  ["frame", 0.024, { round: 0.005 }],
  ["pad_bracket", 0.03, "flat"],
  ["butt_pad", 0.036, { round: 0.006 }],
  ["notch_block", 0.03, { chamfer: 0.0005 }],
  ["top_strip", 0.012, { chamfer: 0.002 }],
  ["front_block", 0.03, "flat"],
  ["fg_bracket_front", 0.032, "flat"],
  ["fg_bracket_rear", 0.03, "flat"],
  ["strut_link_1", 0.026, "flat"],
  ["strut_link_2", 0.026, "flat"],
  ["coil", 0.0336, { round: 0.0165 }],
];
for (const [name, width, across] of BODIES)
  add(name, "profile", "form", [], {
    outline: { ref: name },
    width,
    across,
  });
// round parts seen through the windows: the window outline shrunk, rounded across
for (const [id, win, d] of [
  ["mag", "mag_window", 0.019],
  ["tube", "chamber_window", 0.022],
  ["cyl", "cheek_window", 0.015],
] as const)
  add(id, "profile", "form", [], {
    outline: { ref: win, offset: -0.002 },
    width: d,
    across: { round: d / 2 - 0.0005 },
  });
// the barrel between the muzzle block and the receiver (not traced)
{
  const [, y, z0] = px(235, 260);
  const [, , z1] = px(140, 260);
  const circle = { circle: { center: [0, y], radius: 0.009 } };
  add("barrel", "body", "form", [], {
    along: "z",
    stations: [
      { at: Math.min(z0, z1), name: "a", section: circle },
      { at: Math.max(z0, z1), name: "b", section: circle },
    ],
  });
}

// features on the parts, all placed by their traced outlines
add("fg_hole", "framed", "features", [part("foregrip")], {
  outline: { ref: "foregrip_hole" },
  rim: { width: 0.003, height: 0.0012, depth: 0.0008, slope_out: 10 },
  depth: "through",
});
head.set("foregrip", "fg_hole");
add("guard", "framed", "features", [part("trigger_housing")], {
  outline: { ref: "guard_opening" },
  rim: { width: 0.0025, height: 0.0015, depth: 0.001 },
  depth: "through",
});
head.set("trigger_housing", "guard");
// the frame outline is traced with its opening, so the stock opening needs no cut
for (const [id, win, host, depth] of [
  ["mag_well", "mag_window", "receiver", 0.007],
  ["chamber", "chamber_window", "receiver", 0.008],
  ["cheek_win", "cheek_window", "cheek", 0.008],
] as const) {
  add(id, "pocket", "features", [part(host)], {
    outline: { ref: win, offset: -0.0025 },
    depth,
  });
  head.set(host, id);
}
// fastener 3 sits next to the guard rim: a smaller head. Fastener 4 lies over the frame's
// opening as traced (no face there), so it is left out
for (const [id, f, host, d] of [
  ["f1", "fastener_1", "foregrip", 0.0045],
  ["f2", "fastener_2", "foregrip", 0.0045],
  ["f3", "fastener_3", "trigger_housing", 0.003],
] as const) {
  add(id, "boss", "features", [part(host)], {
    outline: { circle: d },
    at: { ref: f },
    height: 0.0012,
    slope: 15,
    allow_overlap: true,
  });
  add(`${id}s`, "pocket", "features", [id], {
    face: `${id}:top.left`,
    outline: { polygon: 6, size: d * 0.66 },
    depth: 0.0008,
    one_side: true,
  });
  head.set(host, `${id}s`);
}
for (const [id, x0, x1] of [
  ["n1", 931, 969],
  ["n2", 1001, 1041],
] as const) {
  add(id, "pocket", "features", [part("notch_block")], {
    face: "left",
    outline: { rect: [(x1 - x0) * mpp, 38 * mpp] },
    depth: 0.003,
    at: [{ rel: "offset_from", point: px((x0 + x1) / 2, 209), by: [0, 0] }],
  });
  head.set("notch_block", id);
}
add("hs_win", "pocket", "features", [part("housing")], {
  face: "left",
  outline: { rounded: [150 * mpp, 52 * mpp, 0.004] },
  depth: 0.004,
  at: [{ rel: "offset_from", point: px(551, 158), by: [0, 0] }],
});
add("hs_ribs", "pattern", "features", ["hs_win"], {
  on: "hs_win:floor.left",
  feature: {
    kind: "boss",
    outline: { slot: [0.014, 0.0025] },
    height: 0.0025,
    turn: 90,
  },
  layout: { type: "row", from: [-0.018, 0], to: [0.018, 0], count: 4 },
  one_side: true,
});
head.set("housing", "hs_ribs");
add("fg_ribs", "pattern", "features", [part("foregrip")], {
  on: { toward: [0, -0.5, 1] },
  preset: "ribs",
  count: 11,
});
head.set("foregrip", "fg_ribs");
add("fuse_box", "stack", "form", [], {
  blocks: [
    { name: "fuse_box", outline: { ref: "fuse_box" }, depth: 0.008, at: 0.016 },
  ],
});

const all = [
  ...BODIES.map(([n]) => n),
  "mag",
  "tube",
  "cyl",
  "barrel",
  "fuse_box",
].map(part);
add("gun", "union", "features", all, { weld: 0.0008 });
if (flag !== "nofinish")
  add("fin", "finish", "finish", ["gun"], {
    clamp: true,
    rules: [{ chamfer: 0.0006, edges: "outer" }],
  });

fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "recipe.json"), JSON.stringify(steps, null, 1));
const cad = await loadCad();
const d0 = createDoc({
  name: "weapon",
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
  buildEvaluator(cad, { refs: tdoc, origin_px: origin }),
);
const t = performance.now();
const r = await rb.rebuild(doc);
console.log(
  `statements ${steps.length}, ran ${r.ran.length}, ${Math.round(performance.now() - t)} ms, ok ${r.ok}`,
);
if (r.error) console.log(`error at ${r.error.id}: ${r.error.message}`);
for (const s of steps) {
  const v = r.results.get(s.id);
  if (!(v instanceof Part) || s.kind === "finish") continue;
  const extra = [...refLines(v), featureReply(v) ?? ""].filter(Boolean);
  console.log(
    `${formLine(s.id, v)}${extra.length ? `\n  ${extra.join("\n  ")}` : ""}`,
  );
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
