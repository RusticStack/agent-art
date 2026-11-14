// P2.11 probe: the face names of the generated detail body, grouped by operation, to see how
// fine detail (texture, knurl, teeth, rings) can be told from the rest. Run from the repo root.
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import { Rebuilder } from "../../../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../../../src/core3d/hard/evaluator.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import { detailDoc } from "../../../../../test/3d/hard/detail-body.ts";

const cad = await loadCad();
const r = await new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(
  detailDoc(),
);
const p = r.results.get("all") as Part;
const by = new Map<string, Set<string>>();
for (const n of p.names()) {
  const op = n.split(":")[0];
  by.set(
    op,
    (by.get(op) ?? new Set()).add(n.split(":")[1].replace(/#\d+$/, "")),
  );
}
for (const [op, s] of by) console.log(op, s.size, [...s].slice(0, 6).join(" "));
console.log("edges", p.edges({}).items.length);
