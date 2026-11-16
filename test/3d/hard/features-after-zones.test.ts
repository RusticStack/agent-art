// Features named on a flat side keep landing after zones moved parts of it: the zone floor or top
// under the stated place stands for the side. A place that is gone is still refused, naming what
// lies there now. Generated plates only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { rebuildHard } from "../../../src/core3d/hard/evaluator.ts";
import { featureReply } from "../../../src/core3d/hard/features.ts";
import { refLines } from "../../../src/core3d/hard/refs.ts";
import type { Part } from "../../../src/core3d/kernel/exact/part.ts";
import type { LoopSpec } from "../../../src/core3d/kernel/exact/section.ts";

const cad = await loadCad();
const box = (u0: number, v0: number, u1: number, v1: number): LoopSpec =>
  ({
    start: [u0, v0],
    segments: [{ to: [u1, v0] }, { to: [u1, v1] }, { to: [u0, v1] }],
    close: true,
  }) as LoopSpec;

// left plane: u along -z, v along +y, normal +x. A plate 120 x 40 mm, 30 mm thick to u 0.06 and
// 24 mm after (a hard step); a zone below v -0.005 sunk 2 mm with a 1 mm chamfer, on both sides
const PLATE = {
  id: "plate",
  kind: "profile",
  stage: "form",
  params: {
    plane: "left",
    outline: box(0, -0.02, 0.12, 0.02),
    width: 0.03,
    swell: {
      stations: [
        { at: 0, width: 0.03 },
        { at: 0.06, width: 0.03 },
        { at: 0.06, width: 0.024 },
        { at: 0.12, width: 0.024 },
      ],
      blend: "linear",
    },
    panel: {
      region: {
        below: [
          [0, -0.005],
          [0.12, -0.005],
        ],
      },
      depth: 0.002,
      edge: { chamfer: [0.001, 0.001] },
    },
  },
};
const at = (u: number, v: number) => [
  { rel: "offset_from", point: [0.015, v, -u], by: [0, 0] },
];

async function build(id: string, kind: string, params: object) {
  const steps = [
    PLATE,
    { id, kind, stage: "features", inputs: ["plate"], params },
  ];
  const d0 = createDoc({
    name: "t",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  const doc = addOps(
    d0,
    steps.map((s) => ({
      ...s,
      solid: "w",
      stage: s.stage as never,
      params: s.params as unknown as JsonObject,
      inputs: (s as { inputs?: string[] }).inputs ?? [],
      names: [],
    })),
  ).doc;
  const r = await rebuildHard(cad, doc, {}, undefined, {});
  const p = r.report.results.get(id) as Part | undefined;
  return {
    r,
    reply: (p && featureReply(p)) ?? "",
    refused: r.lines.find((l) => l.includes(`refused "${id}"`)),
  };
}

test("a pin named on the side whose centre now lies on a zone floor stands on the floor", async () => {
  const { r, reply, refused } = await build("pin", "boss", {
    face: "plate:side_left",
    outline: { circle: 0.003 },
    at: at(0.03, -0.012),
    height: 0.0008,
  });
  assert.equal(refused, undefined, r.lines.join("\n"));
  assert.match(
    reply,
    /centre lies on "plate:panel_floor#\d+" \(a zone moved/,
    reply,
  );
});

test("a pocket across the zone's edge and a line along the zone floor across the step land", async () => {
  const a = await build("pk", "pocket", {
    face: "plate:side_left",
    outline: { rect: [0.012, 0.01] },
    at: at(0.03, -0.004),
    depth: 0.001,
  });
  assert.equal(a.refused, undefined, a.r.lines.join("\n"));
  const b = await build("seam", "panel_line", {
    on: ["plate:side_left"],
    points: [
      [0.015, -0.015, -0.01],
      [0.015, -0.015, -0.11],
    ],
    width: 0.0006,
    depth: 0.0004,
  });
  assert.equal(b.refused, undefined, b.r.lines.join("\n"));
});

test("a pin reaching onto a zone's chamfer by under 1 mm is moved onto the face", async () => {
  const { r, reply, refused } = await build("pin2", "boss", {
    face: "plate:side_left",
    outline: { circle: 0.003 },
    at: at(0.1, -0.0045),
    height: 0.0008,
  });
  assert.equal(refused, undefined, r.lines.join("\n"));
  assert.match(reply, /moved .* onto its face/, reply);
});

test("a place that is gone is refused, naming what lies there", async () => {
  const { refused } = await build("off", "boss", {
    face: "plate:side_left",
    outline: { circle: 0.003 },
    at: at(0.13, -0.012),
    height: 0.0008,
  });
  assert.ok(refused);
  assert.match(refused!, /over nothing of the part/);
});

test("a fastener stated on the side where a zone sank it seats on the zone floor", async () => {
  const { r, refused } = await build("bolt", "fastener", {
    face: "plate:side_left",
    kind: "socket",
    d: 0.004,
    head_h: 0.0025,
    seat: "flush",
    at: [[0.015, -0.012, -0.03]],
  });
  assert.equal(refused, undefined, r.lines.join("\n"));
  // the seat's middle on the floor 2 mm under the stated side
  assert.match(
    r.lines.join("\n") + JSON.stringify([...r.report.results.keys()]),
    /bolt/,
  );
  const p = r.report.results.get("bolt") as Part;
  assert.ok(p, r.lines.join("\n"));
  assert.ok(
    refLines(p).some((l) => /\(13\.0, -12\.0, -30\.0\)/.test(l)),
    refLines(p).join("\n"),
  );
});
