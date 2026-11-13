// Proof A: a made-up tracing state (test/3d/hard/traced-body.ts) built by one document with
// outlines by name, across profiles, features and a pattern by ref, weld and finish.
// Run: node docs/plans/3d-replan/handover/P2.8/proof-a.ts <out folder> [nofinish]
// Writes <out>/body.json (kernel mesh JSON for the look command) and <out>/recipe.json.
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
import {
  ORIGIN_PX,
  tracedBody,
  tracedSteps,
} from "../../../../../test/3d/hard/traced-body.ts";

const [out = "evidence/P2.8/proof-a", flag] = process.argv.slice(2);
const steps = tracedSteps(flag !== "nofinish");
const cad = await loadCad();
const d0 = createDoc({
  name: "tool",
  solids: [{ name: "t", kind: "exact" }],
}).doc;
const doc = addOps(
  d0,
  steps.map((s) => ({
    id: s.id,
    kind: s.kind,
    solid: "t",
    stage: s.stage as Stage,
    params: s.params as unknown as JsonObject,
    inputs: s.inputs,
    names: [],
  })),
).doc;
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "recipe.json"), JSON.stringify(steps, null, 1));
const rb = new Rebuilder<HardValue>(
  buildEvaluator(cad, { refs: tracedBody(), origin_px: ORIGIN_PX }),
);
const t = performance.now();
const r = await rb.rebuild(doc);
console.log(
  `statements ${steps.length}, ran ${r.ran.length}, ${Math.round(performance.now() - t)} ms, ok ${r.ok}`,
);
if (r.error) console.log(`error at ${r.error.id}: ${r.error.message}`);
for (const s of steps) {
  const v = r.results.get(s.id);
  if (!(v instanceof Part)) continue;
  const extra = [...refLines(v), featureReply(v) ?? ""].filter(Boolean);
  console.log(
    `${s.kind === "finish" ? "" : formLine(s.id, v)}${extra.length ? `\n  ${extra.join("\n  ")}` : ""}`,
  );
}
const last = r.results.get(steps[steps.length - 1]!.id);
if (!(last instanceof Part)) process.exit(1);
const rep = finishReport(last);
if (rep) {
  console.log(finishLine(rep));
  for (const l of finishDetails(rep)) console.log(`  ${l}`);
}
const mesh = partMesh(cad, last, 0.0001);
fs.writeFileSync(path.join(out, "body.json"), JSON.stringify(meshToJSON(mesh)));
console.log(`-> ${path.join(out, "body.json")}`);
