// P2.6 proof: one document evaluated with the assembled evaluator (buildEvaluator): a
// receiver-like block with a stepped top (stack), a rail by pattern, a pocket with a framed
// opening, a plate placed by relation, a tapered grip with grooves by pattern joined to it
// (union), and a finish statement with exceptions. Writes <out>/proof.json for the look sheet.
// Run: node docs/plans/3d-replan/handover/P2.6/proof.ts <out> [--names]
import fs from "node:fs";
import path from "node:path";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../../../src/core3d/doc/index.ts";
import type { JsonObject, Stage } from "../../../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../../../src/core3d/hard/evaluator.ts";
import { finishLine, finishReport } from "../../../../../src/core3d/hard/finish.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { partMesh } from "../../../../../src/core3d/place/index.ts";
import { proofOps } from "./proof-doc.ts";

const out = process.argv[2] ?? "evidence/P2.6";
const upTo = process.argv[3];
fs.mkdirSync(out, { recursive: true });
const cad = await loadCad();

const steps = proofOps().filter((_, i, all) =>
  upTo ? i <= all.findIndex((s) => s.id === upTo) : true,
);
const d0 = createDoc({ name: "proof", solids: [{ name: "w", kind: "exact" }] }).doc;
const doc = addOps(
  d0,
  steps.map((s) => ({
    id: s.id,
    kind: s.kind,
    solid: "w",
    stage: s.stage as Stage,
    params: s.params as JsonObject,
    inputs: s.inputs,
    names: [],
  })),
).doc;
const rb = new Rebuilder<HardValue>(buildEvaluator(cad));
const t = performance.now();
const r = await rb.rebuild(doc);
const ms = performance.now() - t;
console.log(`statements ${steps.length}, ran ${r.ran.length}, ${Math.round(ms)} ms, ok ${r.ok}`);
if (r.error) console.log(`error at ${r.error.id}: ${r.error.message}`);
const last = [...r.results.entries()].filter(([, v]) => v instanceof Part).at(-1);
if (!last) process.exit(1);
const [id, p] = last as [string, Part];
const m = p.measure();
console.log(
  `${id}: ${m.bounds.size.map((v) => v.toFixed(4)).join(" x ")} m, ${m.closed ? "closed" : "NOT closed"}, ${m.solids} solid, ${m.faces} faces, ${p.unnamedCount} unnamed`,
);
const rep = finishReport(p);
if (rep) console.log(finishLine(rep));
if (upTo) console.log([...new Set(p.names().map((n) => n.replace(/#\d+$/, "")))].join(" "));
const COLORS: [RegExp, [number, number, number]][] = [
  [/^fin:/, [0.95, 0.85, 0.2]],
  [/:floor/, [0.25, 0.45, 0.95]],
  [/:(wall|rim\.in)/, [0.9, 0.3, 0.25]],
  [/:(top|rim)/, [0.3, 0.8, 0.35]],
  [/:(plate|panel)\./, [0.2, 0.85, 0.9]],
];
const mesh = partMesh(cad, p, 0.0001);
const col: number[] = [];
for (let k = 0; k < mesh.triangles.length / 3; k++) {
  const n = mesh.regions[mesh.region[k]!]!.name;
  col.push(...(COLORS.find(([re]) => re.test(n))?.[1] ?? [0.7, 0.7, 0.7]));
}
fs.writeFileSync(
  path.join(out, "proof.json"),
  JSON.stringify({
    positions: [...mesh.positions],
    indices: [...mesh.triangles],
    faceColors: col,
    region: [...mesh.region],
    regionNames: mesh.regions.map((x) => x.name),
    hardEdges: [...mesh.hardEdges],
  }),
);
console.log(`-> ${path.join(out, "proof.json")}: ${mesh.triangles.length / 3} triangles`);
