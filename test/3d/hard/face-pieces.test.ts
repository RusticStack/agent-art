// Faces one can name after a cut splits them: the cut's reply gives each piece's place (centre
// and front / rear / upper / lower), and a later step names a piece by place or by a point.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject, Stage } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { refLines } from "../../../src/core3d/hard/refs.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";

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
// a housing 0.4 m long; a window through it from top to bottom splits its sides in two
const steps: S[] = [
  [
    "housing",
    "profile",
    "form",
    {
      outline: {
        start: [-0.2, 0],
        segments: [{ to: [0.2, 0] }, { to: [0.2, 0.06] }, { to: [-0.2, 0.06] }],
        close: true,
      },
      width: 0.06,
    },
    [],
  ],
  [
    "win",
    "opening",
    "features",
    {
      face: "housing:side_left",
      outline: { rect: [0.04, 0.08] },
      at: [{ rel: "offset_from", point: [0.03, 0.03, 0.05], by: [0, 0] }],
      depth: "through",
      off_face: true,
    },
    ["housing"],
  ],
];
const slots = (on: unknown, z: number): S => [
  "slots",
  "pattern",
  "features",
  {
    on,
    feature: { kind: "pocket", outline: { rect: [0.006, 0.01] }, depth: 0.002 },
    row: {
      first: [-(z - 0.03), 0.03],
      last: [-(z + 0.03), 0.03],
      count: 3,
      view: "left",
    },
  },
  ["win"],
];

test("the cut's reply places each piece; a row names its piece by place", async () => {
  const r = await run([
    ...steps,
    slots({ face: "housing:side_left", part: "rear" }, -0.1),
  ]);
  assert.ok(r.ok, r.error?.message ?? "");
  const cut = refLines(r.results.get("win") as Part).join(" ");
  assert.match(
    cut,
    /split face "housing:side_left" into 2 pieces: #\d front at \(0\.030, 0\.030, 0\.135\) m, #\d rear at/,
  );
  const row = refLines(r.results.get("slots") as Part).join(" ");
  assert.match(
    row,
    /face \{"face":"housing:side_left","part":"rear"\} is "housing:side_left#\d" \(of 2 pieces/,
  );
});

test("a point names the piece it lies on, not the piece whose centre is nearest (an L-shaped piece)", async () => {
  // the rear stands taller: the rear piece is an L whose centre lies high and far back
  const tall: S = [
    "housing",
    "profile",
    "form",
    {
      outline: {
        start: [-0.2, 0],
        segments: [
          { to: [0.2, 0] },
          { to: [0.2, 0.12] },
          { to: [0.1, 0.12] },
          { to: [0.1, 0.06] },
          { to: [-0.2, 0.06] },
        ],
        close: true,
      },
      width: 0.06,
    },
    [],
  ];
  // a point low on the rear piece, just behind the window: nearer the front piece's centre
  const r = await run([
    tall,
    steps[1]!,
    slots({ face: "housing:side_left", near: [0.03, 0.005, 0.025] }, -0.02),
  ]);
  assert.ok(r.ok, r.error?.message ?? "");
  const cut = refLines(r.results.get("win") as Part).join(" ");
  const rear = /#(\d) rear/.exec(cut)?.[1];
  assert.ok(rear, cut);
  const row = refLines(r.results.get("slots") as Part).join(" ");
  assert.match(row, new RegExp(`is "housing:side_left#${rear}"`));
});

test("a piece by the nearest point, and a word that is no place refused with the pieces", async () => {
  const r = await run([
    ...steps,
    slots({ face: "housing:side_left", near: [0.03, 0.03, 0.15] }, 0.13),
  ]);
  assert.ok(r.ok, r.error?.message ?? "");
  const r2 = await run([
    ...steps,
    slots({ face: "housing:side_left", part: "middle" }, 0.13),
  ]);
  assert.match(
    r2.error?.message ?? "",
    /part "middle" is not a place word.*pieces: #\d front/s,
  );
});
