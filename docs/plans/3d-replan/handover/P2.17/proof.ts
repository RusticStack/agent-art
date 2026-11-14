// P2.17 proof on generated shapes only: a round group (barrel with a fluted sleeve, a hexagonal
// collar, a windowed shroud, a ringed chamber) as one turned statement plus its features, and a
// stepped housing as one body whose across shape follows its local top and bottom; a lower
// shroud whose across shape changes by stations. Prints statement and number counts, times;
// writes the mesh for the look CLI.
// Run: node docs/plans/3d-replan/handover/P2.17/proof.ts <out dir> [finish]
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

const [out, flag] = process.argv.slice(2);
if (!out) {
  console.log("usage: proof.ts <out dir> [finish]");
  process.exit(2);
}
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

// ---- the round group: one turned statement (y 0.07 m, from z -0.05 forward to z -0.71) ----
add("barrel", "turned", "form", [], {
  axis: [
    [0, 0.07, -0.05],
    [0, 0.07, -0.75],
  ],
  stations: [
    { at: 0, d: 0.046 }, // chamber
    { at: 0.07, d: 0.046 },
    { at: 0.07, d: 0.056 }, // shroud
    { at: 0.21, d: 0.056 },
    { at: 0.21, d: 0.062 }, // hexagonal collar
    { at: 0.25, d: 0.062 },
    { at: 0.25, d: 0.03 }, // neck
    { at: 0.28, d: 0.03 },
    { at: 0.28, d: 0.04 }, // fluted sleeve
    { at: 0.46, d: 0.04 },
    { at: 0.46, d: 0.026 }, // front tube
    { at: 0.62, d: 0.026 },
    { at: 0.62, d: 0.036 }, // octagonal muzzle
    { at: 0.66, d: 0.036 },
  ],
  segments: [
    { ends: { chamfer_a: 0.003 } },
    { bore: { d: 0.048, core: 0.03 }, ends: { chamfer: 0.002 } },
    { facets: 6, ends: { chamfer: 0.003 } },
    null,
    { ends: { chamfer: 0.002 } },
    null,
    { facets: 8, ends: { chamfer_b: 0.002, step_a: [0.003, 0.006] } },
  ],
});
add("chamber_rings", "groove_rings", "features", ["barrel"], {
  on: "barrel:seg0.round",
  count: 3,
  depth: 0.0015,
  width: 0.004,
  pitch: 0.012,
});
add("shroud_windows", "windows", "features", ["chamber_rings"], {
  on: "barrel:seg1.round",
  count: 4,
  width: 0.014,
  length: 0.09,
  station: 0.14,
  angle: 45,
  ends: "round",
});
add("sleeve_flutes", "flutes", "features", ["shroud_windows"], {
  on: "barrel:seg4.round",
  count: 8,
  depth: 0.0018,
  width: 0.006,
  length: 0.13,
});
add("tube_boss", "boss", "features", ["sleeve_flutes"], {
  face: "barrel:seg5.round",
  outline: { rect: [0.03, 0.008] },
  height: 0.004,
  at: { angle: 0, station: 0.56 },
  symmetry: "none",
});
add("tube_pocket", "pocket", "features", ["tube_boss"], {
  face: "barrel:seg5.round",
  outline: { slot: [0.05, 0.006] },
  depth: 0.0015,
  at: { angle: 90, station: 0.53 },
});

// ---- the stepped housing: one body, its bevels follow the local top and bottom ----
// left plane: u = -z, v = y. Top 0.14 at the rear, a 16 mm step down to 0.124, a slope to the
// front; the bottom steps up 30 mm in front of the grip
add("housing", "profile", "form", [], {
  outline: {
    start: [-0.32, 0.0],
    segments: [
      { to: [-0.12, 0.0] },
      { to: [-0.12, 0.03] },
      { to: [0.07, 0.03] },
      { to: [0.07, 0.1] },
      { to: [0.0, 0.124] },
      { to: [-0.14, 0.124] },
      { to: [-0.14, 0.14] },
      { to: [-0.32, 0.14] },
    ],
    close: true,
  },
  width: 0.084,
  across: {
    shape: [
      [0.07, "bottom"],
      [0.084, 0.008],
      [0.084, -0.016],
      [0.058, "top"],
    ],
    follow: "both",
  },
});
add("side_panel", "pocket", "features", ["housing"], {
  face: "housing:side_left",
  outline: { rect: [0.12, 0.05] },
  depth: 0.003,
  at: [{ rel: "offset_from", point: [0.042, 0.075, 0.2], by: [0, 0] }],
  corner: 0.004,
});
add("side_bolt", "boss", "features", ["side_panel"], {
  face: "housing:side_left",
  outline: { circle: 0.012 },
  height: 0.003,
  at: [{ rel: "offset_from", point: [0.042, 0.104, 0.09], by: [0, 0] }],
  fit: true,
});

// ---- the lower shroud: its across shape changes by stations along it ----
add("lower", "profile", "form", [], {
  outline: {
    start: [0.07, 0.012],
    segments: [
      { to: [0.42, 0.012] },
      { to: [0.42, 0.04] },
      { to: [0.07, 0.04] },
    ],
    close: true,
  },
  width: 0.072,
  across: {
    stations: [
      {
        at: 0.07,
        shape: [
          [0.06, "bottom"],
          [0.072, 0.008],
          [0.072, "top"],
        ],
      },
      {
        at: 0.25,
        shape: [
          [0.04, "bottom"],
          [0.052, 0.008],
          [0.052, "top"],
        ],
      },
    ],
    blend: "linear",
  },
});

add("weapon", "union", "features", ["side_bolt", "lower", "tube_pocket"], {});
if (flag === "finish")
  add("fin", "finish", "finish", ["weapon"], {
    clamp: true,
    rules: [{ chamfer: 0.0008, edges: "outer" }],
  });

// counts: statements and numbers stated
let numbers = 0;
const countNums = (v: unknown): void => {
  if (typeof v === "number") numbers++;
  else if (Array.isArray(v)) v.forEach(countNums);
  else if (v && typeof v === "object") Object.values(v).forEach(countNums);
};
for (const s of steps) countNums(s.params);
console.log(`statements ${steps.length}, numbers stated ${numbers}`);

fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "recipe.json"), JSON.stringify(steps, null, 1));
const cad = await loadCad();
const d0 = createDoc({
  name: "proof",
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
const rb = new Rebuilder<HardValue>(buildEvaluator(cad));
const t = performance.now();
const r = await rb.rebuild(doc);
console.log(
  `ran ${r.ran.length}, ${Math.round(performance.now() - t)} ms, ok ${r.ok}`,
);
if (r.error) console.log(`error at ${r.error.id}: ${r.error.message}`);
for (const s of steps) {
  const v = r.results.get(s.id);
  if (!(v instanceof Part) || s.kind === "finish") continue;
  const extra = [...refLines(v), featureReply(v) ?? ""].filter(Boolean);
  console.log(
    `${formLine(s.id, v)}${extra.length ? `\n  ${extra.join("\n  ").slice(0, 1400)}` : ""}`,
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
  path.join(out, "proof.json"),
  JSON.stringify(meshToJSON(mesh)),
);
console.log(`-> ${path.join(out, "proof.json")}`);
