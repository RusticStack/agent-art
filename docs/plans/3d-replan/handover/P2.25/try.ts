// P2.25 scratch: builds one statement list from a JSON file and renders three views.
//   node docs/plans/3d-replan/handover/P2.25/try.ts <steps.json> <out.png> [views]
import fs from "node:fs";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../../../src/core3d/doc/index.ts";
import { rebuildHard } from "../../../../../src/core3d/hard/evaluator.ts";
import { refLines } from "../../../../../src/core3d/hard/refs.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { meshToJSON } from "../../../../../src/core3d/kernel/mesh/types.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { partMesh } from "../../../../../src/core3d/place/index.ts";

const [file, out, views = "left,front_left,front,back_right"] = process.argv.slice(2);
const steps = JSON.parse(fs.readFileSync(file!, "utf8")) as {
  id: string;
  kind: string;
  inputs?: string[];
  params: unknown;
}[];
const cad = await loadCad();
const d0 = createDoc({ name: "t", solids: [{ name: "w", kind: "exact" }] }).doc;
const doc = addOps(
  d0,
  steps.map((s) => ({
    id: s.id,
    kind: s.kind,
    solid: "w",
    stage: (["profile", "body", "bar"].includes(s.kind) ? "form" : "features") as never,
    params: s.params as JsonObject,
    inputs: s.inputs ?? [],
    names: [],
  })),
).doc;
const t = performance.now();
const r = await rebuildHard(cad, doc, {}, undefined, { check: process.env.CHECK === "1" });
console.log(`${((performance.now() - t) / 1000).toFixed(1)} s`);
console.log(r.lines.join("\n"));
const last = steps[steps.length - 1]!.id;
const p = r.report.results.get(last) as Part | undefined;
for (const s of steps) {
  const q = r.report.results.get(s.id) as Part | undefined;
  if (q) console.log(`${s.id}: ${refLines(q).join(" | ")}`);
}
if (p && out) {
  const m = p.measure();
  console.log(`closed ${m.closed}, solids ${m.solids}, faces ${p.faces({}).items.length}, volume ${m.volume.toExponential(4)} m3`);
  console.log([...new Set(p.faces({}).items.map((f) => f.base))].join(", "));
  const f = out.replace(/\.png$/, ".json");
  fs.writeFileSync(f, JSON.stringify(meshToJSON(partMesh(cad, p))));
  const studio = new Studio();
  const s = await studio.sheet(await studio.readMesh(f), {
    tile: Number(process.env.TILE ?? 700),
    views: views.split(","),
    columns: Number(process.env.COLS ?? 4),
  });
  fs.writeFileSync(out, s.png);
  await studio.close();
}
process.exit(0);
