// The large made-up traced body (test/3d/hard/traced-large.ts) built with its finish, timed,
// and written as kernel mesh JSON for the look command.
// Run: node docs/plans/3d-replan/handover/P2.9/proof-large.ts <out folder>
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
import {
  finishDetails,
  finishLine,
  finishReport,
  runFinish,
} from "../../../../../src/core3d/hard/finish.ts";
import type { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { meshToJSON } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { partMesh } from "../../../../../src/core3d/place/index.ts";
import {
  LARGE_ORIGIN_PX,
  largeBody,
  largeSteps,
} from "../../../../../test/3d/hard/traced-large.ts";

const out = process.argv[2] ?? "evidence/P2.9/large";
fs.mkdirSync(out, { recursive: true });
const all = largeSteps(true);
const fin = all.at(-1)!;
const cad = await loadCad();
const d0 = createDoc({ name: "t", solids: [{ name: "t", kind: "exact" }] }).doc;
const doc = addOps(
  d0,
  all.slice(0, -1).map((s) => ({
    id: s.id,
    kind: s.kind,
    solid: "t",
    stage: s.stage as Stage,
    params: s.params as unknown as JsonObject,
    inputs: s.inputs,
    names: [],
  })),
).doc;
const t0 = performance.now();
const r = await new Rebuilder<HardValue>(
  buildEvaluator(cad, { refs: largeBody(), origin_px: LARGE_ORIGIN_PX }),
).rebuild(doc);
const t1 = performance.now();
const p = runFinish(cad, "fin", r.results.get(fin.inputs[0]!) as Part, fin.params);
const t2 = performance.now();
const rep = finishReport(p)!;
console.log(
  `${all.length} statements; build ${((t1 - t0) / 1000).toFixed(1)} s, finish ${((t2 - t1) / 1000).toFixed(1)} s`,
);
console.log(finishLine(rep));
for (const l of finishDetails(rep)) console.log(`  ${l}`);
fs.writeFileSync(
  path.join(out, "body.json"),
  JSON.stringify(meshToJSON(partMesh(cad, p, 0.0001))),
);
