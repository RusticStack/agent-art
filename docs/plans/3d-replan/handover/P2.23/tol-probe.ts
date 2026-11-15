// P2.23 probe: the largest vertex and edge tolerance of every statement's part up a chain, and
// of the part after the finish (as the builder runs it on a union's part), to find the step that
// leaves a vertex with a tolerance of centimetres.
//   node docs/plans/3d-replan/handover/P2.23/tol-probe.ts <recipe.json> <tracing state> <part id> [finish id]
import fs from "node:fs";
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../../../src/core3d/doc/index.ts";
import { HardBuilder } from "../../../../../src/core3d/hard/build.ts";
import { runFinish } from "../../../../../src/core3d/hard/finish.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";

const [recipe, tracing, pid, fid = "fin"] = process.argv.slice(2);
const steps = JSON.parse(fs.readFileSync(recipe!, "utf8")) as {
  id: string;
  kind: string;
  stage: string;
  inputs: string[];
  params: unknown;
}[];
const cad = await loadCad();
const doc = addOps(
  createDoc({ name: "probe", solids: [{ name: "w", kind: "exact" }] }).doc,
  steps.map((s) => ({
    id: s.id,
    kind: s.kind,
    solid: "w",
    stage: s.stage as never,
    params: s.params as JsonObject,
    inputs: s.inputs,
    names: [],
  })),
).doc;
const b = new HardBuilder(cad, {
  refs: JSON.parse(fs.readFileSync(tracing!, "utf8")),
  origin_px: [778, 260],
});
const r = await b.build(doc, { only: [pid!] });
for (const x of r.refusals)
  console.log(`${x.class} ${x.id}: ${x.cause.slice(0, 160)}`);
const by = new Map(steps.map((s) => [s.id, s]));
const chain: string[] = [];
for (let id: string | undefined = pid; id; id = by.get(id)?.inputs[0])
  chain.unshift(id);
const show = (title: string, p: Part) => {
  const t = cad.tolerance(p.shape);
  console.log(
    `${title}: vertex ${(t.vertex * 1000).toFixed(4)} mm at (${t.at.map((v) => v.toFixed(4)).join(", ")}), edge ${(t.edge * 1000).toFixed(4)} mm, ${p.measure().faces} faces`,
  );
};
for (const id of chain) {
  const v = r.results.get(id);
  if (v instanceof Part) show(`${id} (${by.get(id)!.kind})`, v);
  else console.log(`${id}: no part`);
}
const f = by.get(fid!);
const head = r.results.get(pid!);
// every finish call that took a result whose largest vertex tolerance is over 0.1 mm: its edges
const orig = Part.prototype.finishSet;
Part.prototype.finishSet = function (this: Part, kind, id, set, opts) {
  const before = cad.tolerance(this.shape).vertex;
  const items = new Map(this.edges({}).items.map((e) => [e.name, e]));
  const ok = orig.call(this, kind, id, set, opts);
  const after = cad.tolerance(this.shape);
  if (ok && after.vertex > Math.max(1e-4, before * 2)) {
    // the set's edges with an end within 0.5 mm of the loose vertex
    const d = (p: number[]) => Math.hypot(...p.map((v, k) => v - after.at[k]!));
    for (const s of set) {
      const e = items.get(s.edge);
      if (e && Math.min(d(e.start), d(e.end)) < 5e-4)
        console.log(
          `    near it: ${s.edge} (${e.kind}${e.radius ? ` r ${(e.radius * 1000).toFixed(3)} mm` : ""}, ${(e.length * 1000).toFixed(3)} mm) from (${e.start.map((v) => v.toFixed(5)).join(", ")}) to (${e.end.map((v) => v.toFixed(5)).join(", ")}), size ${(s.size * 1000).toFixed(3)} mm`,
        );
    }
    // the faces at the loose vertex, and the edges ending there, in the result
    const srcs = (
      this as unknown as {
        sources(): { face: never; name: { op: string; role: string } }[];
      }
    ).sources();
    const fs0 = srcs.filter(
      (x) => cad.distanceToPoint(x.face, after.at) < 1e-5,
    );
    console.log(
      `    faces at it: ${fs0.map((x) => `${x.name.op}:${x.name.role} (${cad.faceInfo(x.face).surface}, ${(cad.faceInfo(x.face).area * 1e6).toFixed(3)} mm2)`).join(", ")}`,
    );
    for (const e of this.edges({}).items) {
      const de = Math.min(d(e.start), d(e.end));
      if (de < 1e-5)
        console.log(
          `    edge at it: ${e.name} (${e.kind}, ${(e.length * 1000).toFixed(3)} mm) from (${e.start.map((v) => v.toFixed(5)).join(", ")}) to (${e.end.map((v) => v.toFixed(5)).join(", ")})`,
        );
    }
    console.log(
      `  ${kind} of ${set.length} edge(s) left a vertex of ${(after.vertex * 1000).toFixed(3)} mm at (${after.at.map((v) => v.toFixed(4)).join(", ")}) (before ${(before * 1000).toFixed(4)} mm): ${set
        .slice(0, 8)
        .map((s) => `${s.edge} ${(s.size * 1000).toFixed(3)} mm`)
        .join("; ")}${set.length > 8 ? " ..." : ""}`,
    );
  }
  return ok;
};
if (f && head instanceof Part) {
  const p = runFinish(cad, fid!, head, f.params as never);
  show(`${pid} finished alone`, p);
}
