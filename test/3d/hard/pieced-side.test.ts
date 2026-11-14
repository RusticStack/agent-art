// Features on a swelled or pieced side: the size and containment checks use the whole named
// side, and a feature spanning its pieces is cut through all of them (a band across the join).
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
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
      stage: (s.kind === "profile" ? "form" : "features") as never,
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
// a stock frame: an opening, the strut below it; the width steps up toward the rear (pieces)
const frame = {
  id: "frame",
  kind: "profile",
  params: {
    outline: rect(0, 0, 0.2, 0.06),
    holes: [rect(0.02, 0.015, 0.15, 0.05)],
    plane: "left",
    width: 0.022,
    across: { round: 0.002 },
    blend: "linear",
    swell: [
      { at: 0.05, width: 0.022 },
      { at: 0.09, width: 0.025 },
      { at: 0.12, width: 0.022 },
      { at: 0.17, width: 0.026 },
    ],
  },
};

test("a band along the strut spanning the side's pieces is cut through all of them", async () => {
  const r0 = await build([frame]);
  assert.equal(r0.error, undefined, r0.error?.message ?? "");
  const pieces = (r0.results.get("frame") as Part)
    .faces({})
    .items.filter((f) => f.base === "frame:side_left");
  assert.ok(pieces.length >= 2, `pieces ${pieces.length}`);
  const r = await build([
    frame,
    {
      id: "band",
      kind: "pocket",
      inputs: ["frame"],
      params: {
        face: "frame:side_left",
        outline: { rect: [0.15, 0.006] },
        depth: 0.0008,
        at: [{ rel: "offset_from", point: [0.011, 0.0075, -0.1], by: [0, 0] }],
      },
    },
  ]);
  assert.equal(r.error, undefined, r.error?.message ?? "");
  const p = r.results.get("band") as Part;
  assert.ok(p.measure().closed);
  const floors = p
    .faces({})
    .items.filter((f) => f.base.startsWith("band:floor"));
  assert.ok(floors.length >= 1);
  // the band's floor runs the whole 0.15 m (across the pieces)
  const b = p.bounds(floors[0]!.name);
  const len = Math.max(
    ...floors.map((f) => {
      const q = p.bounds(f.name);
      return q.max[2] - q.min[2];
    }),
  );
  assert.ok(len > 0.14 || b.max[2] - b.min[2] > 0.14, `floor length ${len}`);
});

test("bare side_left on a pieced side is taken as the whole side", async () => {
  const r = await build([
    frame,
    {
      id: "dot",
      kind: "boss",
      inputs: ["frame"],
      params: {
        face: "side_left",
        outline: { rect: [0.12, 0.005] },
        height: 0.0006,
        at: [{ rel: "offset_from", point: [0.011, 0.0075, -0.1], by: [0, 0] }],
      },
    },
  ]);
  assert.equal(r.error, undefined, r.error?.message ?? "");
});
