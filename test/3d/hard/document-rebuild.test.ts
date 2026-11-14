// The document's hard-surface rebuild goes through the builder: every refusal listed with the
// model of what built, the old stop at the first refusal when asked, check mode as a document
// call, and the builder's cache reused across calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { rebuildHard } from "../../../src/core3d/hard/evaluator.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";

const cad = await loadCad();
const rect = (u0: number, v0: number, u1: number, v1: number) => ({
  start: [u0, v0],
  segments: [{ to: [u1, v0] }, { to: [u1, v1] }, { to: [u0, v1] }],
  close: true,
});
const at = (x: number, y: number, z: number) => [
  { rel: "offset_from", point: [x, y, z], by: [0, 0] },
];
const pocket = (id: string, input: string, z: number) => ({
  id,
  kind: "pocket",
  solid: "w",
  stage: "features" as never,
  inputs: [input],
  names: [],
  params: {
    face: "a:side_left",
    outline: { rect: [0.02, 0.01] },
    depth: 0.002,
    at: at(0.02, 0.03, z),
  } as JsonObject,
});
// a slab with three pockets: the first and the third miss their face by 0.3 m
const doc = addOps(
  createDoc({ name: "d", solids: [{ name: "w", kind: "exact" }] }).doc,
  [
    {
      id: "a",
      kind: "profile",
      solid: "w",
      stage: "form" as never,
      inputs: [],
      names: [],
      params: { outline: rect(0, 0, 0.2, 0.06), plane: "left", width: 0.04 },
    },
    pocket("p1", "a", -0.5),
    pocket("p2", "p1", -0.1),
    pocket("p3", "p2", -0.6),
  ],
).doc;

test("the document rebuild lists every refusal and gives the model of what built", async () => {
  const out = await rebuildHard(cad, doc);
  const refused = out.build.refusals.filter((x) => x.class === "refused");
  assert.deepEqual(
    refused.map((x) => x.id),
    ["p1", "p3"],
  );
  // the old report shape: its error is the first refusal; the model is the slab with p2
  assert.equal(out.report.error?.id, "p1");
  const m = out.build.results.get(out.build.last!) as Part;
  assert.ok(m.names().some((n) => n.startsWith("p2:")));
  assert.match(out.lines[0]!, /^build: 4 statement\(s\), 2 built; 2 refused/);
  // the same builder again: nothing runs
  const again = await rebuildHard(cad, doc, {}, undefined, {
    builder: out.builder,
  });
  assert.equal(again.build.ran.length, 0);
  out.builder.dispose();
});

test("stop at the first refusal when asked; check mode as a document call", async () => {
  const first = await rebuildHard(cad, doc, {}, undefined, {
    stopAtFirst: true,
  });
  const cls = first.build.refusals.map((x) => `${x.id} ${x.class}`);
  assert.deepEqual(cls, ["p1 refused", "p2 skipped", "p3 skipped"]);
  assert.deepEqual(
    first.build.ran.map((x) => x.id),
    ["a", "p1"],
  );
  first.builder.dispose();
  const c = await rebuildHard(cad, doc, {}, undefined, { check: true });
  assert.ok(c.build.check);
  assert.deepEqual(
    c.build.refusals.filter((x) => x.class === "refused").map((x) => x.id),
    ["p1", "p3"],
  );
  assert.match(c.lines[0]!, /^check: /);
  c.builder.dispose();
});
