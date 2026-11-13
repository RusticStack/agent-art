// P2.5: where the finish of the P2.6 proof spends its time. Builds the proof document up to
// "gun", then runs the finish step with timers on the part calls it makes.
// Run: node docs/plans/3d-replan/handover/P2.5/finish-profile.ts
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../../../src/core3d/doc/index.ts";
import type { JsonObject, Stage } from "../../../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../../../src/core3d/hard/evaluator.ts";
import { finishDetails, finishLine, finishReport, runFinish } from "../../../../../src/core3d/hard/finish.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { proofOps } from "../P2.6/proof-doc.ts";

const cad = await loadCad();
const all = proofOps();
const fin = all.find((s) => s.id === "fin")!;
const steps = all.filter((s) => s.id !== "fin");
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
let t = performance.now();
const r = await rb.rebuild(doc);
console.log(`before finish: ${Math.round(performance.now() - t)} ms, ok ${r.ok}`);
const gun = r.results.get("gun") as Part;

const stats = new Map<string, { n: number; ms: number }>();
const proto = Part.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
for (const k of ["finishSet", "copy", "limits", "edges", "measure", "names", "dispose", "edgeTable", "faceItems"]) {
  const f = proto[k]!;
  proto[k] = function (this: unknown, ...a: unknown[]) {
    const t0 = performance.now();
    try {
      return f.apply(this, a);
    } finally {
      const s = stats.get(k) ?? { n: 0, ms: 0 };
      s.n++;
      s.ms += performance.now() - t0;
      stats.set(k, s);
    }
  };
}
t = performance.now();
const p = runFinish(cad, "fin", gun, fin.params);
console.log(`finish: ${Math.round(performance.now() - t)} ms`);
for (const [k, s] of [...stats].sort((a, b) => b[1].ms - a[1].ms))
  console.log(`  ${k}: ${s.n} calls, ${Math.round(s.ms)} ms`);
const rep = finishReport(p)!;
console.log(finishLine(rep));
for (const l of finishDetails(rep, 60)) console.log(l);
