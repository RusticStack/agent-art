// A part a union joins that lies wholly inside the others adds nothing visible: the reply
// warns, with the axis sign that would put it outside when a sign slip is the likely cause.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { refLines } from "../../../src/core3d/hard/refs.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";

const cad = await loadCad();
type S = { id: string; kind: string; inputs?: string[]; params: unknown };
async function build(steps: S[]) {
  const d0 = createDoc({
    name: "f",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  const doc = addOps(
    d0,
    steps.map((s) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: "form" as never,
      params: s.params as JsonObject,
      inputs: s.inputs ?? [],
      names: [],
    })),
  ).doc;
  return new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(doc);
}
const rect = (u0: number, v0: number, u1: number, v1: number) => ({
  start: [u0, v0],
  segments: [{ to: [u1, v0] }, { to: [u1, v1] }, { to: [u0, v1] }],
  close: true,
});
const profile = (id: string, o: unknown, width: number) => ({
  id,
  kind: "profile",
  params: { outline: o, plane: "left", width },
});

test("a part wholly inside the others is warned, with the flip that would put it outside", async () => {
  const r = await build([
    // the shroud: u 0 to 0.2 (Z 0 to -0.2)
    profile("shroud", rect(0, 0, 0.2, 0.05), 0.04),
    // a hinge meant to stand behind the shroud's rear end, drawn the wrong way: inside it
    profile("hinge", rect(0.17, 0.01, 0.195, 0.03), 0.01),
    // a part that does stand out: no warning for it
    profile("cap", rect(-0.02, 0.01, 0.01, 0.04), 0.02),
    {
      id: "gun",
      kind: "union",
      inputs: ["shroud", "hinge", "cap"],
      params: {},
    },
  ]);
  assert.equal(r.error, undefined, r.error?.message ?? "");
  const lines = refLines(r.results.get("gun") as Part).join("\n");
  assert.match(
    lines,
    /warning: "hinge" lies wholly inside the other parts/,
    lines,
  );
  assert.match(lines, /turned end for end along Z/, lines);
  assert.doesNotMatch(lines, /"cap" lies wholly/, lines);
});
