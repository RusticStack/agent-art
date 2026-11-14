// Patterns placed the way a picture gives them: a row by its first and last copy (points in a
// view's plane, or traced outlines) and a count; ribs on a face whose centre lies in a cut-out go
// on the largest free run and say so; a feature takes a body's outline form too.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject, Stage } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { outlinePrims } from "../../../src/core3d/hard/features-outline.ts";
import { layoutCopies } from "../../../src/core3d/hard/patterns-layout.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";

const cad = await loadCad();
type S = [string, string, Stage, unknown, string[]];
const RECV = {
  blocks: [
    {
      name: "base",
      outline: { rect: [0.12, 0.03], centre: [0, 0.015] },
      plane: "left",
      depth: 0.03,
    },
  ],
};
function docOf(steps: S[]) {
  const d = createDoc({
    name: "t",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  return addOps(
    d,
    steps.map(([id, kind, stage, params, inputs]) => ({
      id,
      kind,
      solid: "w",
      stage,
      params: params as JsonObject,
      inputs,
      names: [],
    })),
  ).doc;
}
const pocket = {
  kind: "pocket",
  outline: { rect: [0.006, 0.01] },
  depth: 0.002,
};

test("a row of pockets by its first and last point in the left view and a count: one statement", async () => {
  const rb = new Rebuilder<HardValue>(buildEvaluator(cad));
  const r = await rb.rebuild(
    docOf([
      ["recv", "stack", "form", RECV, []],
      [
        "row",
        "pattern",
        "features",
        {
          on: "recv:base.end",
          feature: pocket,
          row: {
            first: [-0.04, 0.015],
            last: [0.04, 0.015],
            count: 5,
            view: "left",
          },
        },
        ["recv"],
      ],
    ]),
  );
  assert.ok(r.ok, r.error?.message ?? "");
  const p = r.results.get("row") as Part;
  const floors = p.names().filter((n) => /^row\.\d:floor/.test(n));
  assert.equal(
    new Set(floors.map((n) => n.split(":")[0])).size,
    5,
    floors.join(" "),
  );
  assert.ok(p.measure().closed);
});

test("ribs across a face whose centre lies in a cut-out: placed on the largest free run, and said", () => {
  // a face 0.12 x 0.03 with a window 0.02 x 0.01 in the middle
  const on = (q: [number, number]) =>
    Math.abs(q[0]) <= 0.06 &&
    Math.abs(q[1]) <= 0.015 &&
    !(Math.abs(q[0]) < 0.01 && Math.abs(q[1]) < 0.005);
  const notes: string[] = [];
  const copies = layoutCopies(
    { type: "across", count: 4, along: "across" } as never,
    {
      on,
      edge: () => [],
      centre: [0, 0],
      extent: { u: [-0.06, 0.06], v: [-0.015, 0.015] },
      notes,
    },
    { u: 0.002, v: 0.01 },
  );
  assert.equal(copies.length, 4);
  assert.ok(
    copies.every((c) => on(c.at as [number, number])),
    JSON.stringify(copies),
  );
  assert.match(
    notes[0] ?? "",
    /lies off the face \(in a cut-out\); the row is on the largest free run/,
  );
});

test("a feature takes the outline form of a body ({ start, segments }) as { loop }", () => {
  const loop = {
    start: [-0.01, -0.005] as [number, number],
    segments: [
      { to: [0.01, -0.005] as [number, number] },
      { to: [0.01, 0.005] as [number, number] },
      { to: [-0.01, 0.005] as [number, number] },
    ],
    close: true,
  };
  const a = outlinePrims(loop as never);
  const b = outlinePrims({ loop } as never);
  assert.deepEqual(a, b);
});
