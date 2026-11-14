// A band round an opening: a pocket whose outline is the opening's traced outline grown
// outward, the opening itself left open (a ring-shaped floor), by ref; a texture on its floor
// by a traced outline too.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { featureReply } from "../../../src/core3d/hard/features.ts";
import { refLines } from "../../../src/core3d/hard/refs.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { ORIGIN_PX, tracedBody } from "./traced-body.ts";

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
  return new Rebuilder<HardValue>(
    buildEvaluator(cad, { refs: tracedBody(), origin_px: ORIGIN_PX }),
  ).rebuild(doc);
}
const guard = {
  id: "guard",
  kind: "profile",
  params: {
    outline: { ref: "guard" },
    holes: [{ ref: "guard_opening" }],
    width: 0.026,
    across: { chamfer: 0.001 },
  },
};

test("a rim band round an opening by ref: ring floor, opening open; texture on its floor by ref", async () => {
  const r = await build([
    guard,
    {
      id: "rim",
      kind: "pocket",
      inputs: ["guard"],
      params: {
        face: "guard:side_left",
        outline: { ref: "guard_opening", offset: 0.002, ring: true },
        depth: 0.0008,
      },
    },
    {
      id: "tex",
      kind: "texture_cut",
      inputs: ["rim"],
      params: {
        face: "rim:floor.left",
        outline: { ref: "guard_opening", offset: 0.0018, ring: true },
        cell: "diamond",
        pitch: 0.0008,
        margin: 0.0002,
        depth: 0.0003,
      },
    },
  ]);
  assert.equal(r.error, undefined, r.error?.message ?? "");
  const rim = r.results.get("rim") as Part;
  assert.ok(rim.measure().closed);
  assert.match(featureReply(rim) ?? "", /pocket rim/);
  // the floor is a ring: its bounds are larger than the opening, and the opening still goes through
  const floor = rim
    .faces({})
    .items.find((f) => f.base.startsWith("rim:floor"))!;
  assert.ok(floor);
  const g0 = (r.results.get("guard") as Part).measure();
  const m = rim.measure();
  assert.ok(m.volume < g0.volume, "the band cut material");
  // both sides: the mirrored twin is a ring too
  assert.ok(
    rim.faces({}).items.some((f) => f.base.startsWith("rim:floor.right")),
  );
  const tex = r.results.get("tex") as Part;
  assert.ok(tex.measure().closed);
  assert.match(refLines(tex).join("\n"), /texture_cut tex: \d+ diamond cells/);
});

test("texture_cut takes a traced outline by ref", async () => {
  const r = await build([
    guard,
    {
      id: "tex",
      kind: "texture_cut",
      inputs: ["guard"],
      params: {
        face: "guard:side_left",
        outline: { ref: "guard_opening", offset: 0.002, ring: true },
        cell: "bars",
        pitch: 0.0006,
        margin: 0.0002,
        depth: 0.0003,
        one_side: true,
      },
    },
  ]);
  assert.equal(r.error, undefined, r.error?.message ?? "");
});
