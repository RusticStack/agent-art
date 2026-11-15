// The assembled hard-surface evaluator: one document with a form, a pattern, a feature, a
// placement, a union and a finish evaluates in one call; a step after the finish that removes
// finish faces is refused with the move; framed openings repeat in a pattern; a step cannot.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject, Stage } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { finishReport } from "../../../src/core3d/hard/finish.ts";
import { applyPattern } from "../../../src/core3d/hard/patterns.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { isPlaced } from "../../../src/core3d/place/evaluator.ts";

const cad = await loadCad();

type S = [string, string, Stage, unknown, string[]];
const STACK = {
  blocks: [
    {
      name: "base",
      outline: { rect: [0.12, 0.03], centre: [0, 0.015] },
      plane: "left",
      depth: 0.03,
    },
    {
      name: "top",
      outline: { rect: [0.08, 0.01], centre: [0, 0.035] },
      plane: "left",
      depth: 0.02,
    },
  ],
};
const BOX = (y0: number, y1: number) => ({
  blocks: [
    {
      name: "g",
      outline: { rect: [0.03, y1 - y0], centre: [0, (y0 + y1) / 2] },
      plane: "left",
      depth: 0.02,
    },
  ],
});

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

const ALL: S[] = [
  ["recv", "stack", "form", STACK, []],
  ["grip", "stack", "form", BOX(-0.05, 0.001), []],
  [
    "rail",
    "pattern",
    "features",
    { on: "recv:top.top", preset: "rail", count: 4, pitch: 0.012 },
    ["recv"],
  ],
  [
    "pk",
    "pocket",
    "features",
    {
      face: "recv:base.end",
      outline: { rect: [0.03, 0.016] },
      depth: 0.003,
      symmetry: "none",
    },
    ["rail"],
  ],
  [
    "seat",
    "place",
    "features",
    {
      name: "seat",
      size: [0.01, 0.004, 0.01],
      one_side: true,
      relations: [
        { rel: "proud_of", face: "pk:floor" },
        { rel: "centred_on", face: "pk:floor" },
      ],
    },
    ["pk"],
  ],
  ["all", "union", "features", { union: "all" }, ["pk", "grip"]],
  [
    "fin",
    "finish",
    "finish",
    {
      clamp: true,
      rules: [{ chamfer: 0.0004, edges: "outer", except: { face: "rail*" } }],
    },
    ["all"],
  ],
];

test("one document with forms, pattern, feature, place, union and finish evaluates in one call", async () => {
  const ev = buildEvaluator(cad);
  for (const k of [
    "stack",
    "body",
    "pocket",
    "framed",
    "pattern",
    "band",
    "place",
    "finish",
    "extrude",
    "union",
  ])
    assert.ok(k in ev.kinds, k);
  const rb = new Rebuilder<HardValue>(ev);
  const r = await rb.rebuild(docOf(ALL));
  assert.ok(r.ok, r.error?.message ?? "");
  assert.deepEqual(r.ran, ["recv", "grip", "rail", "pk", "seat", "all", "fin"]);
  const seat = r.results.get("seat");
  assert.ok(isPlaced(seat) && seat.result.parts.length === 1);
  const p = r.results.get("fin") as Part;
  const m = p.measure();
  assert.ok(m.closed && m.solids === 1);
  assert.equal(p.unnamedCount, 0);
  const rep = finishReport(p)!;
  assert.ok(rep.done.length > 10, `${rep.done.length} done`);
  assert.ok(!rep.done.some((d) => d.edge.includes("rail")), "rail excepted");
  for (const n of ["recv:base.top", "rail.0:top", "pk:floor", "grip:g.bottom"])
    assert.ok(
      p.names().some((x) => x.startsWith(n)),
      n,
    );
});

test("cable and glass through the document: registered, built, named; finish after them keeps the names", async () => {
  const ev = buildEvaluator(cad);
  assert.ok("cable" in ev.kinds && "glass" in ev.kinds);
  const rb = new Rebuilder<HardValue>(ev);
  const r = await rb.rebuild(
    docOf([
      ["recv", "stack", "form", STACK, []],
      [
        "win",
        "framed",
        "features",
        {
          face: "recv:base.end",
          outline: { rounded: [0.03, 0.016, 0.003] },
          symmetry: "none",
          rim: { width: 0.002, height: 0.0015 },
        },
        ["recv"],
      ],
      [
        "gl",
        "glass",
        "features",
        { opening: "win", thickness: 0.0015, gasket: true },
        ["win"],
      ],
      [
        "hose",
        "cable",
        "form",
        {
          from: { face: "recv:top.top" },
          to: { point: [0, -0.06, 0.1], normal: [0, 0, 1] },
          radius: 0.002,
          via: [[0, 0.06, 0.08]],
          collar: true,
        },
        ["recv"],
      ],
      [
        "fin",
        "finish",
        "finish",
        {
          clamp: true,
          rules: [{ chamfer: 0.0003, edges: { face: "win:rim" } }],
        },
        ["gl"],
      ],
    ]),
  );
  assert.ok(r.ok, r.error?.message ?? "");
  const hose = r.results.get("hose") as Part;
  const hm = hose.measure();
  assert.ok(hm.closed && hm.solids === 1);
  const names = new Set(hose.names().map((n) => n.replace(/#\d+$/, "")));
  for (const n of [
    "hose:skin",
    "hose:end_a",
    "hose:end_b",
    "hose:collar_a",
    "hose:collar_b",
  ])
    assert.ok(names.has(n), n);
  const fin = r.results.get("fin") as Part;
  assert.ok(fin.measure().closed && fin.measure().solids === 1);
  for (const n of ["gl:pane", "gl:gasket", "win:rim"])
    assert.ok(
      fin.names().some((x) => x.startsWith(n)),
      n,
    );
});

test("a step after the finish that removes finish faces is refused with the move", async () => {
  const steps: S[] = [
    ["recv", "stack", "form", STACK, []],
    [
      "fin",
      "finish",
      "finish",
      { rules: [{ chamfer: 0.0005, edges: "recv:base.end" }] },
      ["recv"],
    ],
    [
      "t",
      "extrude",
      "finish",
      {
        section: {
          plane: "left",
          at: 0.02,
          start: [-0.07, -0.01],
          segments: [
            { to: [0.07, -0.01] },
            { to: [0.07, 0.04] },
            { to: [-0.07, 0.04] },
          ],
          close: true,
        },
        distance: -0.01,
      },
      [],
    ],
    ["cut", "cut", "finish", {}, ["fin", "t"]],
  ];
  const r = await new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(
    docOf(steps),
  );
  assert.equal(r.ok, false);
  assert.equal(r.error?.id, "cut");
  assert.match(r.error!.message, /removes \d+ finish faces of "fin"/);
  assert.match(r.error!.message, /moveOp\(doc, "fin", \{ after: "cut" \}\)/);
});

test("pattern: framed openings repeat (rim joined, bore cut); step is refused with the reason", () => {
  const p = Part.extrude(cad, {
    id: "b",
    section: {
      plane: "top",
      start: [-0.05, -0.02],
      segments: [
        { to: [0.05, -0.02] },
        { to: [0.05, 0.02] },
        { to: [-0.05, 0.02] },
      ],
      close: true,
    },
    distance: 0.01,
  });
  const top = p.names().find((n) => n === "b:cap.end")!;
  const v0 = p.measure().volume;
  const res = applyPattern(cad, p, "ports", {
    on: top,
    feature: {
      kind: "framed",
      outline: { circle: 0.008 },
      depth: 0.004,
      rim: { width: 0.0015, height: 0.001, slope_out: 30 },
    },
    layout: { type: "row", from: [-0.03, 0], to: [0.03, 0], count: 3 },
    symmetry: "none",
  } as never);
  assert.equal(res.copies.length, 3);
  const m = p.measure();
  assert.ok(m.closed && m.solids === 1);
  for (const i of [0, 1, 2]) {
    assert.ok(p.names().includes(`ports.${i}:rim`), `ports.${i}:rim`);
    assert.ok(p.names().includes(`ports.${i}:floor`), `ports.${i}:floor`);
  }
  assert.ok(m.volume < v0, "bores remove more than the rims add");
  assert.throws(
    () =>
      applyPattern(cad, p, "st", {
        on: top,
        feature: { kind: "step", depth: 0.002 },
        layout: { type: "points", points: [[0, 0]] },
      } as never),
    /cannot be repeated.*runs the whole length of one edge/,
  );
  assert.throws(
    () =>
      applyPattern(cad, p, "wp", {
        on: top,
        feature: {
          kind: "pocket",
          outline: { circle: 0.004 },
          depth: 0.001,
          wrap: true,
        },
        layout: { type: "points", points: [[0, 0.012]] },
      } as never),
    /wrap is taken on plate only/,
  );
  p.dispose();
});
