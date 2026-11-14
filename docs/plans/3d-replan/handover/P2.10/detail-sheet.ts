// P2.10 proof: build the generated detail body (test/3d/hard/detail-body.ts) and write its
// mesh, so the look CLI can render the sheets. Run from the repo root:
//   node docs/plans/3d-replan/handover/P2.10/detail-sheet.ts evidence/P2.10
import fs from "node:fs";
import path from "node:path";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { Rebuilder } from "../../../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../../../src/core3d/hard/evaluator.ts";
import { featureReply } from "../../../../../src/core3d/hard/features.ts";
import { refLines } from "../../../../../src/core3d/hard/refs.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { meshToJSON } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { partMesh } from "../../../../../src/core3d/place/index.ts";
import {
  DETAIL_STEPS,
  detailDoc,
} from "../../../../../test/3d/hard/detail-body.ts";

const out = process.argv[2] ?? "evidence/P2.10";
fs.mkdirSync(out, { recursive: true });
const cad = await loadCad();
const t = performance.now();
const r = await new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(
  detailDoc(),
);
console.log(`ok ${r.ok}, ${Math.round(performance.now() - t)} ms`);
if (r.error) console.log(`error at ${r.error.id}: ${r.error.message}`);
for (const s of DETAIL_STEPS) {
  const v = r.results.get(s.id);
  if (!(v instanceof Part)) continue;
  const lines = [...refLines(v), featureReply(v) ?? ""].filter(Boolean);
  console.log(
    `${s.id} (${s.kind})${lines.length ? `\n  ${lines.join("\n  ")}` : ""}`,
  );
}
const last = r.results.get("all");
if (!(last instanceof Part)) process.exit(1);
const m = last.measure();
console.log(`all: closed ${m.closed}, solids ${m.solids}`);
const mesh = partMesh(cad, last, 0.0001);
fs.writeFileSync(
  path.join(out, "detail.json"),
  JSON.stringify(meshToJSON(mesh)),
);
console.log(`-> ${path.join(out, "detail.json")}`);
