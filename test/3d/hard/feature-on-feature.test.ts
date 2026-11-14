// A feature on a feature, each in one build: a boss on a boss, a pocket in a boss, a boss on a
// pocket's floor, a ring band on a ring band; the face named by the feature under it or by
// direction. A refusal never reaches the agent as the library's "leaves nothing".
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject, Stage } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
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
const body: S = [
  "b",
  "profile",
  "form",
  {
    outline: {
      start: [-0.1, 0],
      segments: [{ to: [0.1, 0] }, { to: [0.1, 0.08] }, { to: [-0.1, 0.08] }],
      close: true,
    },
    width: 0.04,
  },
  [],
];
const at = (z: number, y: number) => [
  { rel: "offset_from", point: [0.02, y, z], by: [0, 0] },
];
const vol = (r: Awaited<ReturnType<typeof run>>, id: string) =>
  (r.results.get(id) as Part).measure().volume;

test("a boss on a boss: by the lower boss's top face, and by direction", async () => {
  for (const face of ["s1:top.left", "left"]) {
    const r = await run([
      body,
      [
        "s1",
        "boss",
        "features",
        {
          face: "b:side_left",
          outline: { rect: [0.06, 0.04] },
          at: at(0, 0.04),
          height: 0.004,
        },
        ["b"],
      ],
      [
        "s2",
        "boss",
        "features",
        {
          face,
          outline: { rect: [0.03, 0.02] },
          at: [{ rel: "offset_from", point: [0.024, 0.04, 0], by: [0, 0] }],
          height: 0.006,
        },
        ["s1"],
      ],
    ]);
    assert.ok(r.ok, `${face}: ${r.error?.message}`);
    const gain = vol(r, "s2") - vol(r, "s1");
    // the boss and its mirrored twin on the right
    assert.ok(
      Math.abs(gain - 2 * 0.03 * 0.02 * 0.006) < 4e-7,
      `${face}: gain ${gain}`,
    );
  }
});

test("a pocket in a boss and a boss on a pocket's floor", async () => {
  const r = await run([
    body,
    [
      "s1",
      "boss",
      "features",
      {
        face: "b:side_left",
        outline: { rect: [0.06, 0.04] },
        at: at(0, 0.04),
        height: 0.006,
      },
      ["b"],
    ],
    [
      "p",
      "pocket",
      "features",
      {
        face: "s1:top.left",
        outline: { rect: [0.03, 0.02] },
        at: [{ rel: "offset_from", point: [0.026, 0.04, 0], by: [0, 0] }],
        depth: 0.003,
      },
      ["s1"],
    ],
    [
      "k",
      "boss",
      "features",
      {
        face: "p:floor.left",
        outline: { circle: 0.008 },
        at: [{ rel: "offset_from", point: [0.023, 0.04, 0], by: [0, 0] }],
        height: 0.002,
      },
      ["p"],
    ],
  ]);
  assert.ok(r.ok, r.error?.message ?? "");
  assert.ok(vol(r, "p") < vol(r, "s1"));
  assert.ok(vol(r, "k") > vol(r, "p"));
});

test("a ring band on a ring band (a stepped lining) in one build", async () => {
  const body2: S = [
    "g",
    "profile",
    "form",
    {
      outline: {
        start: [-0.1, 0],
        segments: [{ to: [0.1, 0] }, { to: [0.1, 0.1] }, { to: [-0.1, 0.1] }],
        close: true,
      },
      width: 0.04,
      holes: [{ circle: { center: [0, 0.05], radius: 0.02 } }],
    },
    [],
  ];
  const ring = (r1: number) => ({
    start: [-r1, 0.05],
    segments: [
      { to: [r1, 0.05], through: [0, 0.05 + r1] },
      { to: [-r1, 0.05], through: [0, 0.05 - r1] },
    ],
    close: true,
  });
  const r = await run([
    body2,
    [
      "step",
      "boss",
      "features",
      {
        face: "g:side_left",
        outline: { loop: ring(0.036) },
        ring: true,
        holes: [{ loop: ring(0.0202) }],
        at: [{ rel: "offset_from", point: [0.02, 0.05, 0], by: [0, 0] }],
        height: 0.003,
      },
      ["g"],
    ],
    [
      "lip",
      "boss",
      "features",
      {
        face: "left",
        outline: { loop: ring(0.028) },
        ring: true,
        holes: [{ loop: ring(0.0202) }],
        at: [{ rel: "offset_from", point: [0.023, 0.05, 0], by: [0, 0] }],
        height: 0.007,
      },
      ["step"],
    ],
  ]);
  assert.ok(r.ok, r.error?.message ?? "");
  assert.ok(vol(r, "lip") > vol(r, "step"));
  // the lip named on the side it covers, kept to that side: explained, not "leaves nothing"
  const r2 = await run([
    body2,
    [
      "step",
      "boss",
      "features",
      {
        face: "g:side_left",
        outline: { loop: ring(0.036) },
        ring: true,
        holes: [{ loop: ring(0.0202) }],
        at: [{ rel: "offset_from", point: [0.02, 0.05, 0], by: [0, 0] }],
        height: 0.003,
      },
      ["g"],
    ],
    [
      "lip",
      "boss",
      "features",
      {
        face: "g:side_left",
        outline: { loop: ring(0.028) },
        ring: true,
        holes: [{ loop: ring(0.0202) }],
        at: [{ rel: "offset_from", point: [0.02, 0.05, 0], by: [0, 0] }],
        height: 0.007,
        off_face: true,
        allow_overlap: true,
      },
      ["step"],
    ],
  ]);
  assert.equal(r2.error?.id, "lip");
  assert.doesNotMatch(r2.error!.message, /leaves nothing/);
  assert.match(r2.error!.message, /name face "step:top\.left"/);
});

test("a boss whose outline misses the face it names: which outline, which face, how far, the move", async () => {
  const r = await run([
    body,
    [
      "s1",
      "boss",
      "features",
      {
        face: "b:side_left",
        outline: { rect: [0.06, 0.04] },
        at: at(0, 0.04),
        height: 0.004,
      },
      ["b"],
    ],
    [
      "s2",
      "boss",
      "features",
      {
        face: "s1:top.left",
        outline: { rect: [0.02, 0.02] },
        at: [{ rel: "offset_from", point: [0.024, 0.04, 0.07], by: [0, 0] }],
        height: 0.004,
        allow_overlap: true,
      },
      ["s1"],
    ],
  ]);
  assert.equal(r.error?.id, "s2");
  assert.doesNotMatch(r.error!.message, /leaves nothing/);
  assert.match(r.error!.message, /s1:top\.left/);
  assert.match(r.error!.message, /move/);
});
