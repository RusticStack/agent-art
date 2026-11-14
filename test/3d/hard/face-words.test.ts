// A name that is no face: beside the names spelled most alike, the refusal lists the largest face
// each way, so a wrong name for the top of a rail is answered with the top's own name.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject, Stage } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";

const cad = await loadCad();
type S = [string, string, Stage, unknown, string[]];
function run(steps: S[]) {
  const d = createDoc({
    name: "t",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  const doc = addOps(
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
  return new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(doc);
}
const rail: S = [
  "rail",
  "profile",
  "form",
  {
    outline: {
      start: [-0.2, 0],
      segments: [{ to: [0.2, 0] }, { to: [0.2, 0.012] }, { to: [-0.2, 0.012] }],
      close: true,
    },
    width: 0.018,
  },
  [],
];
const teeth = (on: string): S => [
  "teeth",
  "pattern",
  "features",
  {
    on,
    feature: { kind: "boss", outline: { rect: [0.012, 0.006] }, height: 0.003 },
    row: { first: [-0.15, 0.012], last: [0.15, 0.012], count: 5, view: "left" },
  },
  ["rail"],
];

test("a wrong face name: the refusal names the top face by the way it faces", async () => {
  const r = await run([rail, teeth("rail:side_2")]);
  assert.equal(r.ok, false);
  const m = r.error?.message ?? "";
  assert.match(m, /no face is named "rail:side_2"/);
  const top = /top: (rail:[\w.#]+)/.exec(m)?.[1];
  assert.ok(top, m);
  // the name it gives builds
  const r2 = await run([rail, teeth(top!)]);
  assert.ok(r2.ok, r2.error?.message ?? "");
});
