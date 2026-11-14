// A turned body in one statement: stations along an axis, segments round or faceted, chamfered
// and stepped ends, a bore; face names stated in the reply; stations and sizes from a picture.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject, Stage } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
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
const run = (steps: S[], refs?: unknown) =>
  new Rebuilder<HardValue>(
    buildEvaluator(cad, refs ? { refs: refs as never } : {}),
  ).rebuild(docOf(steps));

/** Largest distance from the z axis of mesh points with z in [z0, z1]. */
function reach(p: Part, z0: number, z1: number): number {
  const P = p.mesh(0.00005, 0.1).positions;
  let r = 0;
  for (let i = 0; i < P.length; i += 3)
    if (P[i + 2]! > z0 && P[i + 2]! < z1)
      r = Math.max(r, Math.hypot(P[i]!, P[i + 1]!));
  return r;
}

const barrel = {
  axis: [
    [0, 0, 0],
    [0, 0, 0.2],
  ],
  stations: [
    { at: 0, d: 0.02 },
    { at: 0.08, d: 0.02 },
    { at: 0.08, d: 0.03 },
    { at: 0.12, d: 0.03 },
    { at: 0.12, d: 0.024 },
    { at: 0.2, r: 0.012 },
  ],
  segments: [
    { ends: { chamfer_a: 0.002 } },
    { facets: 6, ends: { chamfer: 0.0015 } },
    { ends: { step_b: [0.002, 0.01] }, bore: { d: 0.012 } },
  ],
};

test("a barrel with a hexagonal collar, chamfers, a stepped end and a bore in one statement", async () => {
  const r = await run([["b", "turned", "form", barrel, []]]);
  assert.ok(r.ok, r.error?.message ?? "");
  const p = r.results.get("b") as Part;
  const m = p.measure();
  assert.ok(m.closed && m.solids === 1, JSON.stringify(m));
  const names = new Set(p.names().map((n) => n.replace(/#\d+$/, "")));
  for (const n of [
    "b:seg0.round",
    "b:seg0.chamfer_a",
    "b:seg0.end_a",
    "b:seg1.flat0",
    "b:seg1.flat5",
    "b:seg1.end_a",
    "b:seg1.chamfer_b.0",
    "b:seg2.round",
    "b:seg2.step_b",
    "b:seg2.bore",
  ])
    assert.ok(names.has(n), `${n} missing in ${[...names].join(", ")}`);
  // the hex collar: 30 mm across flats, 34.6 across corners
  const hex = reach(p, 0.0814, 0.1186);
  assert.ok(Math.abs(hex - 0.015 / Math.cos(Math.PI / 6)) < 3e-4, `hex ${hex}`);
  assert.ok(Math.abs(reach(p, 0.0019, 0.0795) - 0.01) < 2e-4);
  assert.ok(Math.abs(reach(p, 0.1901, 0.2005) - 0.01) < 2e-4, "stepped end");
  const text = refLines(p).join(" ");
  assert.match(text, /3 segment\(s\)/);
  assert.match(text, /angle 0 points \+Y, 90 points -X/);
  assert.match(text, /b:seg1\.flat0\.\.flat5/);
  assert.match(
    text,
    /6 flats 30\.0 mm across flats \(34\.6 mm across corners\)/,
  );
});

test("rings go round a turned segment by its stated name", async () => {
  const r = await run([
    ["b", "turned", "form", barrel, []],
    [
      "g",
      "groove_rings",
      "features",
      { on: "b:seg0.round", count: 3, depth: 0.0005 },
      ["b"],
    ],
  ]);
  assert.ok(r.ok, r.error?.message ?? "");
  assert.ok((r.results.get("g") as Part).measure().closed);
});

test("axis, stations and diameter from a flat picture: a span across the body is its diameter", async () => {
  const refs = {
    references: {
      pictures: [
        {
          name: "F",
          file: "F.png",
          view: "left",
          mirrored: false,
          kind: "photo",
          size_px: [1000, 600],
          scale: {
            from: [0, 0],
            to: [1000, 0],
            metres: 1,
            metres_per_px: 0.001,
          },
        },
      ],
      outlines: [],
    },
  };
  const pt = (x: number, y: number) => ({
    point: [x, y],
    view: "F",
    on: "centre",
  });
  const span = (x: number, y0: number, y1: number) => ({
    span: [
      [x, y0],
      [x, y1],
    ],
    view: "F",
    on: "centre",
  });
  const r = await run(
    [
      [
        "t",
        "turned",
        "form",
        {
          axis: [pt(200, 300), pt(600, 300)],
          stations: [
            { at: pt(200, 290), d: span(250, 280, 320) },
            { at: pt(400, 300), d: span(350, 280, 320) },
            { at: pt(400, 300), d: span(450, 270, 330) },
            { at: pt(600, 310), d: span(550, 270, 330) },
          ],
          segments: [null, { facets: 8 }],
        },
        [],
      ],
    ],
    refs,
  );
  assert.ok(r.ok, r.error?.message ?? "");
  const text = refLines(r.results.get("t") as Part).join(" ");
  assert.match(text, /\(0\.4 m\)/);
  assert.match(text, /seg0 0\.\.0\.2 m round d 40\.0 mm/);
  assert.match(text, /seg1 0\.2\.\.0\.4 m 8 flats 60\.0 mm across flats/);
});

test("refusals say what to give", async () => {
  const r = await run([
    [
      "b",
      "turned",
      "form",
      {
        axis: [
          [0, 0, 0],
          [0, 0, 0.1],
        ],
        stations: [
          { at: 0, d: 0.02 },
          { at: 0.01, d: 0.02 },
        ],
        segments: [{ ends: { chamfer: 0.006 } }],
      },
      [],
    ],
  ]);
  assert.ok(!r.ok);
  assert.match(
    r.error!.message,
    /seg0: its ends .* take 0\.012 m of its 0\.01 m/,
  );
  const r2 = await run([
    [
      "b",
      "turned",
      "form",
      {
        axis: [
          [0, 0, 0],
          [0, 0, 0.1],
        ],
        stations: [
          { at: 0, d: 0.02 },
          { at: 0.1, d: 0.02 },
        ],
        bore: { d: 0.02 },
      },
      [],
    ],
  ]);
  assert.ok(!r2.ok);
  assert.match(
    r2.error!.message,
    /leaves no wall.*give a bore radius under 0\.0095 m/,
  );
});
