// Advice that is true: an outline that does not fit says what it reaches (a round, nothing past
// the border), by how much, and offers a move or a scale; a part placed in a recess on purpose
// is accepted when it stands on the recess floor.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { featureReply } from "../../../src/core3d/hard/features.ts";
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
const block = {
  id: "b",
  kind: "profile",
  params: {
    outline: {
      start: [0, 0],
      segments: [{ to: [0.1, 0] }, { to: [0.1, 0.04] }, { to: [0, 0.04] }],
      close: true,
    },
    plane: "left",
    width: 0.03,
    across: { round: 0.004 },
  },
};

test("an outline reaching the body's round names it, the overshoot, and a move that fits", async () => {
  const r = await build([
    block,
    {
      id: "p",
      kind: "pocket",
      inputs: ["b"],
      params: {
        face: "b:side_left",
        outline: { rect: [0.03, 0.01] },
        depth: 0.001,
        // centre 4 mm under the top edge: the top 1 mm of the outline lies on the round
        at: [{ rel: "offset_from", point: [0.015, 0.035, -0.05], by: [0, 0] }],
      },
    },
  ]);
  assert.ok(r.error);
  const m = r.error!.message;
  assert.match(
    m,
    /reaches face "b:round[^"]*" \(a round or chamfer of the body\)/,
    m,
  );
  assert.match(m, /[\d.]+ mm past the face/, m);
  assert.match(m, /move its centre [\d.]+ mm toward \S+ \([a-z]+\), to \(/, m);
  // the advised move builds
  const to = /to \(([-\d.]+), ([-\d.]+), ([-\d.]+)\) m/.exec(m)!;
  const r2 = await build([
    block,
    {
      id: "p",
      kind: "pocket",
      inputs: ["b"],
      params: {
        face: "b:side_left",
        outline: { rect: [0.03, 0.01] },
        depth: 0.001,
        at: [
          {
            rel: "offset_from",
            point: [Number(to[1]), Number(to[2]), Number(to[3])],
            by: [0, 0],
          },
        ],
      },
    },
  ]);
  assert.equal(r2.error, undefined, r2.error?.message ?? "");
});

test("a small part in a recess, touching its wall, stands on the floor without allow_overlap", async () => {
  const r = await build([
    block,
    {
      id: "rec",
      kind: "pocket",
      inputs: ["b"],
      params: {
        face: "b:side_left",
        outline: { rect: [0.03, 0.012] },
        depth: 0.002,
      },
    },
    {
      id: "tab",
      kind: "boss",
      inputs: ["rec"],
      params: {
        face: "rec:floor.left",
        outline: { rect: [0.012, 0.006] },
        height: 0.0015,
        // its end lies on the recess's end wall
        at: [{ rel: "offset_from", point: [0.013, 0.02, -0.041], by: [0, 0] }],
      },
    },
  ]);
  assert.equal(r.error, undefined, r.error?.message ?? "");
  assert.match(
    featureReply(r.results.get("tab") as Part) ?? "",
    /stands on the floor of recess "rec"/,
  );
});

test("off_face: true lets a cut run past the face's border, and the reply says where", async () => {
  const r = await build([
    block,
    {
      id: "p",
      kind: "pocket",
      inputs: ["b"],
      params: {
        face: "b:side_left",
        outline: { rect: [0.03, 0.01] },
        depth: 0.001,
        at: [{ rel: "offset_from", point: [0.015, 0.035, -0.05], by: [0, 0] }],
        off_face: true,
      },
    },
  ]);
  assert.equal(r.error, undefined, r.error?.message ?? "");
  assert.match(
    featureReply(r.results.get("p") as Part) ?? "",
    /outline points lie past the face: cut through its edge there \(off_face\)/,
  );
});
