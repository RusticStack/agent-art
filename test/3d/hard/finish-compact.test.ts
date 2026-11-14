// A long finish keeps every object each library call made in the part's scope (millions on a
// large build), so the library instance only grows. Part.compact copies the part into a new
// scope with only its shape, faces and current measures: names, marks and measures carry over,
// the old scope's objects are freed, and finishing goes on as before on the compacted part.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { finishReport, runFinish } from "../../../src/core3d/hard/finish.ts";
import type { Part } from "../../../src/core3d/kernel/exact/part.ts";

const cad = await loadCad();

async function block(): Promise<Part> {
  const d0 = createDoc({
    name: "c",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  const doc = addOps(d0, [
    {
      id: "block",
      kind: "profile",
      solid: "w",
      stage: "form",
      params: {
        outline: {
          start: [0, 0],
          segments: [
            { to: [0.06, 0] },
            { to: [0.06, 0.03] },
            { to: [0, 0.03] },
          ],
          close: true,
        },
        plane: "left",
        width: 0.03,
      } as unknown as JsonObject,
      inputs: [],
      names: [],
    },
    {
      id: "hole",
      kind: "pocket",
      solid: "w",
      stage: "features",
      params: {
        face: "block:side_left",
        outline: { rect: [0.02, 0.01] },
        depth: 0.004,
      } as unknown as JsonObject,
      inputs: ["block"],
      names: [],
    },
  ] as never).doc;
  const r = await new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(doc);
  assert.equal(r.error, undefined, r.error?.message ?? "");
  return r.results.get("hole") as Part;
}

test("compact keeps names, marks and measures and frees the old scope", async () => {
  const p = (await block()).copy();
  p.fine.set("hole", "texture");
  // many library calls on the part: the scope fills
  for (let i = 0; i < 5; i++) p.limits(p.edges({}).items.map((e) => e.name));
  const names = p.names().slice().sort();
  const edges = p
    .edges({})
    .items.map((e) => `${e.name} ${e.length.toFixed(6)}`)
    .sort();
  const before = p.scope.size;
  const q = p.compact();
  p.dispose();
  assert.ok(q.scope.size < before, `${q.scope.size} of ${before}`);
  assert.deepEqual(q.names().slice().sort(), names);
  assert.deepEqual(
    q
      .edges({})
      .items.map((e) => `${e.name} ${e.length.toFixed(6)}`)
      .sort(),
    edges,
  );
  assert.equal(q.fine.get("hole"), "texture");
  assert.ok(q.measure().closed);
  // finishing goes on on the compacted part
  const f = runFinish(cad, "fin", q, {
    rules: [{ chamfer: 0.001, edges: "outer" }],
    clamp: true,
  });
  const r = finishReport(f)!;
  assert.ok(r.closed && r.done.length > 0, JSON.stringify(r.refused));
  f.dispose();
  q.dispose();
});
