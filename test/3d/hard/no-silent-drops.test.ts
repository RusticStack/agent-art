// Nothing dropped without a line: a finish rule that selects no edge is said in the reply; a
// self-crossing outline names its corners in the outline's own coordinates.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { rebuildHard } from "../../../src/core3d/hard/evaluator.ts";
import { finishLine, finishReport } from "../../../src/core3d/hard/finish.ts";
import { buildProfile } from "../../../src/core3d/hard/profile.ts";
import type { ProfileSpec } from "../../../src/core3d/hard/profile.ts";
import type { Part } from "../../../src/core3d/kernel/exact/part.ts";

const cad = await loadCad();

test("a finish rule that selects no edge is named in the finish line", async () => {
  const steps = [
    {
      id: "b",
      kind: "profile",
      stage: "form",
      inputs: [] as string[],
      params: {
        plane: "left",
        outline: {
          start: [0, 0],
          segments: [{ to: [0.1, 0] }, { to: [0.1, 0.04] }, { to: [0, 0.04] }],
          close: true,
        },
        width: 0.02,
      },
    },
    {
      id: "fin",
      kind: "finish",
      stage: "finish",
      inputs: ["b"],
      params: {
        rules: [
          { chamfer: 0.0005, edges: "outer" },
          {
            fillet: 0.001,
            edges: { and: ["outer", { box: [5, 5, 5, 6, 6, 6] }] },
          },
        ],
      },
    },
  ];
  const d0 = createDoc({
    name: "f",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  const doc = addOps(
    d0,
    steps.map((s) => ({
      ...s,
      solid: "w",
      stage: s.stage as never,
      params: s.params as unknown as JsonObject,
      names: [],
    })),
  ).doc;
  const r = await rebuildHard(cad, doc, {}, undefined, {});
  const p = r.report.results.get("fin") as Part | undefined;
  assert.ok(p, r.lines.join("\n"));
  const rep = finishReport(p!);
  assert.ok(rep);
  const line = finishLine(rep!);
  assert.match(
    line,
    /rule 1 \(edges .*box.*\) selects no edge; nothing done by it/,
  );
  assert.doesNotMatch(line, /rule 0 /);
});

test("a self-crossing outline names the corners in the outline's coordinates", () => {
  const bow = {
    start: [0, 0],
    segments: [{ to: [0.1, 0.04] }, { to: [0.1, 0] }, { to: [0, 0.04] }],
    close: true,
  };
  assert.throws(
    () =>
      buildProfile(cad, "x", {
        outline: bow,
        width: 0.01,
      } as unknown as ProfileSpec),
    (e: Error & { place?: string; retry?: string }) =>
      /crosses itself/.test(e.message) &&
      /runs \(0, 0\) to \(0\.1, 0\.04\) m/.test(e.place ?? "") &&
      /move the corner at \(/.test(e.retry ?? ""),
  );
});
