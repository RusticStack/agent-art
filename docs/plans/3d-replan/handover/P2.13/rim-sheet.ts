// P2.13 item 4: a rim band round an opening by ref, textured on its floor by ref (public
// geometry: the traced test body). Run: node docs/plans/3d-replan/handover/P2.13/rim-sheet.ts
// <out dir>, then the look CLI on <out>/rim.json. Prints the reply lines.
import fs from "node:fs";
import path from "node:path";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import {
  addOps,
  createDoc,
  Rebuilder,
} from "../../../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../../../src/core3d/hard/evaluator.ts";
import { featureReply } from "../../../../../src/core3d/hard/features.ts";
import { refLines } from "../../../../../src/core3d/hard/refs.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { meshToJSON } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { partMesh } from "../../../../../src/core3d/place/index.ts";
import { ORIGIN_PX, tracedBody } from "../../../../../test/3d/hard/traced-body.ts";

const [out = "evidence/P2.13/rim"] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const cad = await loadCad();
const steps = [
  {
    id: "guard",
    kind: "profile",
    stage: "form",
    params: {
      outline: { ref: "guard" },
      holes: [{ ref: "guard_opening" }],
      width: 0.026,
      across: { chamfer: 0.001 },
    },
  },
  {
    id: "rim",
    kind: "pocket",
    stage: "features",
    inputs: ["guard"],
    params: {
      face: "guard:side_left",
      outline: { ref: "guard_opening", offset: 0.002, ring: true },
      depth: 0.0008,
    },
  },
  {
    id: "tex",
    kind: "texture_cut",
    stage: "features",
    inputs: ["rim"],
    params: {
      face: "rim:floor.left",
      outline: { ref: "guard_opening", offset: 0.0018, ring: true },
      cell: "diamond",
      pitch: 0.0008,
      margin: 0.0002,
      depth: 0.0003,
    },
  },
];
const d0 = createDoc({
  name: "rim",
  solids: [{ name: "w", kind: "exact" }],
}).doc;
const doc = addOps(
  d0,
  steps.map((s) => ({
    id: s.id,
    kind: s.kind,
    solid: "w",
    stage: s.stage as never,
    params: s.params as JsonObject,
    inputs: s.inputs ?? [],
    names: [],
  })),
).doc;
const r = await new Rebuilder<HardValue>(
  buildEvaluator(cad, { refs: tracedBody(), origin_px: ORIGIN_PX }),
).rebuild(doc);
if (r.error) throw new Error(r.error.message);
const p = r.results.get("tex") as Part;
console.log(featureReply(r.results.get("rim") as Part));
for (const l of refLines(p)) console.log(l);
fs.writeFileSync(
  path.join(out, "rim.json"),
  JSON.stringify(meshToJSON(partMesh(cad, p, 0.0001))),
);
console.log(`-> ${path.join(out, "rim.json")}`);
