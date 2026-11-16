// Mesh rules reach a finish's chamfer and round strips: each strip belongs to the body of the
// edge it replaced, as `<body>/chamfer` or `<body>/round`; a rule matches them by that name or a
// pattern; the reply lists them apart from the bodies.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { HardBuilder, buildReply } from "../../../src/core3d/hard/build.ts";
import type { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { meshDocument } from "../../../src/core3d/place/mesh.ts";

const cad = await loadCad();
const rect = (u0: number, v0: number, u1: number, v1: number) => ({
  start: [u0, v0],
  segments: [{ to: [u1, v0] }, { to: [u1, v1] }, { to: [u0, v1] }],
  close: true,
});
const steps = [
  {
    id: "plate",
    kind: "profile",
    stage: "form",
    params: { outline: rect(0, 0, 0.2, 0.04), plane: "left", width: 0.02 },
  },
  {
    id: "block",
    kind: "profile",
    stage: "form",
    params: {
      outline: rect(0.05, 0.03, 0.12, 0.07),
      plane: "left",
      width: 0.012,
    },
  },
  {
    id: "all",
    kind: "union",
    stage: "features",
    inputs: ["plate", "block"],
    params: {},
  },
  {
    id: "fin",
    kind: "finish",
    stage: "finish",
    inputs: ["all"],
    params: {
      clamp: true,
      rules: [
        { chamfer: 0.001, edges: "outer" },
        { fillet: 0.003, edges: { face: "*:side_left" } },
      ],
    },
  },
];
const doc = addOps(
  createDoc({ name: "fs", solids: [{ name: "w", kind: "exact" }] }).doc,
  steps.map((s) => ({
    id: s.id,
    kind: s.kind,
    solid: "w",
    stage: s.stage as never,
    params: s.params as unknown as JsonObject,
    inputs: (s as { inputs?: string[] }).inputs ?? [],
    names: [],
  })),
).doc;

test("finish strips are their own entries per body, a rule matches them by suffix", async () => {
  const b = new HardBuilder(cad, {});
  const r = await b.build(doc);
  const p = r.results.get("fin") as Part;
  assert.ok(p, buildReply(r).join("\n"));
  const plain = meshDocument(cad, p, doc, { tolerance: 0.0002, angle: 0.3 });
  const names = plain.perBody.map((x) => x.body);
  for (const n of [
    "plate",
    "block",
    "plate/chamfer",
    "block/chamfer",
    "plate/round",
    "block/round",
  ])
    assert.ok(names.includes(n), `${n} in ${names.join(", ")}`);
  assert.match(plain.lines[0]!, /block\/round \d+/);
  // the block's strips are the block's (they were the union's first body's)
  assert.ok(
    plain.perBody.find((x) => x.body === "block/chamfer")!.triangles > 0,
  );
  const coarse = meshDocument(cad, p, doc, {
    tolerance: 0.0002,
    angle: 0.3,
    bodies: [
      { match: "block", tolerance: 0.0001, angle: 0.1 },
      { match: "*/chamfer", tolerance: 0.003, angle: 1.5 },
    ],
  });
  const set = (n: string) => coarse.perBody.find((x) => x.body === n)!;
  assert.equal(set("plate/chamfer").tolerance, 0.003);
  assert.equal(set("block/chamfer").angle, 1.5);
  // a rule on the body leaves its strips to their own rules
  assert.equal(set("block").tolerance, 0.0001);
  assert.equal(set("block/round").tolerance, 0.0002);
  assert.match(coarse.lines[0]!, /plate\/chamfer \d+ \(3 mm, 1\.5 rad\)/);
  b.dispose();
});
