// Reply texts. A round across an outline that the library refuses at every size names the sides
// too short for it, with their lengths and what their faces allow (a stand-in library refuses
// every round, as the library does where a side shorter than the round leaves it no room). A
// pattern copy's turn is stated: the feature's turn adds to the layout's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { CadError } from "../../../src/core3d/backends/cad.ts";
import type { Cad } from "../../../src/core3d/backends/cad.ts";
import { HardBuilder, buildReply } from "../../../src/core3d/hard/build.ts";
import { applyPattern } from "../../../src/core3d/hard/patterns.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { assemblyDoc, rect } from "./assembly-bodies.ts";

const real = await loadCad();

test("a pattern copy's turn: the reply says it adds to the layout's", async () => {
  const b = new HardBuilder(real);
  const r = await b.build(
    assemblyDoc([
      {
        id: "p",
        kind: "profile",
        params: {
          plane: "left",
          width: 0.03,
          outline: rect(-0.1, 0, 0.1, 0.08),
        },
      },
    ]),
  );
  assert.ok(r.ok, buildReply(r).join("\n"));
  // the pattern's own reply, as the tool gives it
  const body = (r.results.get("p") as Part).copy();
  const lines = applyPattern(real, body, "bars", {
    on: "p:side_left",
    feature: {
      kind: "boss",
      outline: { rect: [0.004, 0.002] },
      height: 0.0006,
      turn: 30,
    },
    layout: { type: "row", from: [-0.03, 0], to: [0.03, 0], count: 3 },
    symmetry: "none",
  } as never).text.split("\n");
  body.dispose();
  assert.ok(
    lines.some((l) =>
      /the feature's turn 30 deg adds to the layout's -?[\d.]+ deg: the first copy stands at -?[\d.]+ deg on the face/.test(
        l,
      ),
    ),
    lines.join("\n"),
  );
  b.dispose();
});
const refusing: Cad = {
  ...real,
  fillet() {
    throw new CadError("Fillet failed.", "BRep_API: command not done");
  },
};

test("a refused across round names the short sides and their lengths", async () => {
  // a 40 x 30 mm plate with a 0.4 mm step on its top
  const outline = {
    start: [0, 0],
    segments: [
      { to: [0.04, 0] },
      { to: [0.04, 0.03] },
      { to: [0.02, 0.03] },
      { to: [0.02, 0.0304] },
      { to: [0, 0.0304] },
    ],
    close: true,
  };
  const b = new HardBuilder(refusing);
  const r = await b.build(
    assemblyDoc([
      {
        id: "plate",
        kind: "profile",
        params: {
          plane: "left",
          width: 0.02,
          outline,
          across: { round: 0.003 },
        },
      },
    ]),
  );
  const x = r.refusals.find((q) => q.id === "plate");
  assert.ok(x, JSON.stringify(r.refusals));
  assert.match(
    x!.cause,
    /Sides too short for it: side_4 \(outline points 3 to 4\) is 0\.40 mm long \(its faces allow [\d.]+ mm\)/,
    x!.cause,
  );
  assert.match(x!.cause, /merge each into its neighbours/);
});
