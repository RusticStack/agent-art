// Features on curved and faceted faces of a turned body: flutes along the axis, windows through
// a bored sleeve, bosses and pockets placed by angle and station or by a point; a cut that
// would split the body is refused with the depth that would not; the size check reads the round
// face's length and girth.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject, Stage } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { featureReply } from "../../../src/core3d/hard/features.ts";
import { refLines } from "../../../src/core3d/hard/refs.ts";
import type { Part } from "../../../src/core3d/kernel/exact/part.ts";

const cad = await loadCad();
type S = [string, string, Stage, unknown, string[]];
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
const run = (steps: S[]) =>
  new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(docOf(steps));

// a barrel along +Z: seg0 solid 24 mm, seg1 a sleeve 36 mm bored 28 mm, seg2 a hex collar
const barrel: S = [
  "b",
  "turned",
  "form",
  {
    axis: [
      [0, 0, 0],
      [0, 0, 0.3],
    ],
    stations: [
      { at: 0, d: 0.024 },
      { at: 0.1, d: 0.024 },
      { at: 0.1, d: 0.036 },
      { at: 0.22, d: 0.036 },
      { at: 0.22, d: 0.04 },
      { at: 0.26, d: 0.04 },
    ],
    segments: [null, { bore: { d: 0.028, core: 0.024 } }, { facets: 6 }],
  },
  [],
];

/** Points of the part's mesh within a box. */
function pointsIn(p: Part, lo: number[], hi: number[]): number {
  const P = p.mesh(0.00005, 0.1).positions;
  let n = 0;
  for (let i = 0; i < P.length; i += 3)
    if ([0, 1, 2].every((k) => P[i + k]! >= lo[k]! && P[i + k]! <= hi[k]!)) n++;
  return n;
}

test("six round-ended flutes along a round segment", async () => {
  const r = await run([
    barrel,
    [
      "fl",
      "flutes",
      "features",
      {
        on: "b:seg0.round",
        count: 6,
        depth: 0.0015,
        width: 0.004,
        length: 0.06,
      },
      ["b"],
    ],
  ]);
  assert.ok(r.ok, r.error?.message ?? "");
  const p = r.results.get("fl") as Part;
  const m = p.measure();
  assert.ok(m.closed && m.solids === 1);
  const names = new Set(p.names().map((n) => n.replace(/#\d+$/, "")));
  assert.ok(
    names.has("fl.0:floor") && names.has("fl.5:end"),
    [...names].join(","),
  );
  // the first flute is on top (angle 0, +Y): its floor 1.5 mm under the face there
  assert.ok(
    pointsIn(p, [-0.0021, 0.0104, 0.02], [0.0021, 0.0106, 0.08]) > 0,
    "floor at 10.5 mm",
  );
  assert.match(
    refLines(p).join(" "),
    /6 flutes on "b:seg0\.round" \(radius 12\.0 mm\)/,
  );
});

test("three windows through the bored sleeve, placed by station", async () => {
  const r = await run([
    barrel,
    [
      "w",
      "windows",
      "features",
      {
        on: "b:seg1.round",
        count: 3,
        width: 0.012,
        length: 0.04,
        station: 0.16,
        angle: 90,
      },
      ["b"],
    ],
  ]);
  assert.ok(r.ok, r.error?.message ?? "");
  const p = r.results.get("w") as Part;
  const m = p.measure();
  assert.ok(m.closed && m.solids === 1, JSON.stringify(m));
  // angle 90 points -X: no wall left there at the window's middle
  assert.equal(pointsIn(p, [-0.0185, -0.004, 0.15], [-0.013, 0.004, 0.17]), 0);
  const t = refLines(p).join(" ");
  assert.match(
    t,
    /3 windows on "b:seg1\.round" \(radius 18\.0 mm, wall 4\.0 mm\)/,
  );
  assert.match(t, /through the wall/);
  assert.match(t, /90 points -X/);
});

test("a cut that would split the body is refused with the depth and width that would not", async () => {
  const tube: S = [
    "b",
    "turned",
    "form",
    {
      axis: [
        [0, 0, 0],
        [0, 0, 0.1],
      ],
      stations: [
        { at: 0, d: 0.036 },
        { at: 0.1, d: 0.036 },
      ],
      bore: { d: 0.028 },
    },
    [],
  ];
  const r = await run([
    tube,
    [
      "w",
      "windows",
      "features",
      { on: "b:seg0.round", count: 4, width: 0.03, length: 0.1 },
      ["b"],
    ],
  ]);
  assert.ok(!r.ok);
  const msg = r.error!.message;
  assert.match(
    msg,
    /would split "b"( into \d solids)?: 4 windows 30\.0 mm wide leave no bridge/,
  );
  assert.match(
    msg,
    /give depth at most 0\.0032 m .*or width at most 0\.01979 m/,
  );
});

test("a boss by angle and station and a long pocket on a round face", async () => {
  const r = await run([
    barrel,
    [
      "bs",
      "boss",
      "features",
      {
        face: "b:seg0.round",
        outline: { circle: 0.006 },
        height: 0.003,
        at: { angle: 90, station: 0.03 },
        symmetry: "none",
      },
      ["b"],
    ],
    [
      "pk",
      "pocket",
      "features",
      {
        face: "b:seg0.round",
        outline: { rect: [0.07, 0.006] },
        depth: 0.002,
        at: [{ rel: "offset_from", point: [0, 0.012, 0.06] }],
        symmetry: "none",
      },
      ["bs"],
    ],
  ]);
  assert.ok(r.ok, r.error?.message ?? "");
  const bs = r.results.get("bs") as Part;
  // the boss stands out of -X at z 0.03: 12 + 3 mm from the axis
  assert.ok(
    pointsIn(bs, [-0.0152, -0.004, 0.026], [-0.0148, 0.004, 0.034]) > 0,
  );
  const reply = featureReply(bs) ?? "";
  assert.match(
    reply,
    /on round face "b:seg0\.round" \(radius 12\.0 mm, 100\.0 mm long, 75\.4 mm round\) at angle 90/,
  );
  const pk = r.results.get("pk") as Part;
  assert.ok(pk.measure().closed);
  // a 70 mm pocket along the 100 mm face: its floor 2 mm under the top
  assert.ok(pointsIn(pk, [-0.0031, 0.0099, 0.02], [0.0031, 0.0101, 0.1]) > 0);
});

test("a station past the round face is refused with the range", async () => {
  const r = await run([
    barrel,
    [
      "bs",
      "boss",
      "features",
      {
        face: "b:seg0.round",
        outline: { circle: 0.006 },
        height: 0.003,
        at: { angle: 0, station: 0.15 },
      },
      ["b"],
    ],
  ]);
  assert.ok(!r.ok);
  assert.match(
    r.error!.message,
    /past the end of round face "b:seg0\.round".*give station between 0\.000 and 0\.100 m/,
  );
});
