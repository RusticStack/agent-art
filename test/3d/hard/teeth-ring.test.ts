// Teeth across a ring on one round face: kept apart by default (the teeth come in pieces between
// the rings, a gap short of each, and the reply says so); rings: "through" cuts across them as
// before; rings that leave no room are refused with advice.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { refLines } from "../../../src/core3d/hard/refs.ts";
import type { Part } from "../../../src/core3d/kernel/exact/part.ts";

const cad = await loadCad();

const circle = { circle: { center: [0, 0], radius: 0.014 } };
function steps(teeth: JsonObject) {
  return [
    {
      id: "coil",
      kind: "body",
      params: {
        along: "z",
        stations: [
          { at: 0, name: "a", section: circle },
          { at: 0.03, name: "b", section: circle },
        ],
      },
      inputs: [],
    },
    {
      id: "rings",
      kind: "groove_rings",
      inputs: ["coil"],
      params: {
        on: "coil:round",
        count: 2,
        depth: 0.0006,
        profile: "v",
        width: 0.0016,
      },
    },
    {
      id: "gear",
      kind: "teeth",
      inputs: ["rings"],
      params: { on: "coil:round", count: 24, depth: 0.0008, ...teeth },
    },
  ];
}
async function build(teeth: JsonObject) {
  const d0 = createDoc({
    name: "t",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  const doc = addOps(
    d0,
    steps(teeth).map((s) => ({
      ...s,
      solid: "w",
      stage: (s.kind === "body" ? "form" : "features") as never,
      params: s.params as unknown as JsonObject,
      names: [],
    })),
  ).doc;
  return new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(doc);
}

test("teeth over the whole face stop short of both rings, in three pieces", async () => {
  const r = await build({});
  assert.ok(r.ok, r.error?.message ?? "");
  const p = r.results.get("gear") as Part;
  const m = p.measure();
  assert.ok(m.closed);
  assert.equal(m.solids, 1);
  const line = refLines(p).find((l) => l.includes("teeth round")) ?? "";
  assert.match(
    line,
    /kept apart from ring\(s\) "rings\.0", "rings\.1": 3 piece\(s\)/,
  );
  // no tooth face touches a ring face
  for (const e of p.edges({}).items)
    assert.ok(
      !(
        e.faces.some((f) => f.startsWith("gear.")) &&
        e.faces.some((f) => f.startsWith("rings."))
      ),
      `edge between ${e.faces.join(" and ")}`,
    );
  // three pieces of 24 grooves
  const own = new Set(
    p
      .names()
      .filter((n) => /^gear\.\d+:/.test(n))
      .map((n) => n.split(":")[0]),
  );
  assert.equal(own.size, 72);
});

test('rings: "through" cuts the teeth across the rings', async () => {
  const r = await build({ rings: "through" });
  assert.ok(r.ok, r.error?.message ?? "");
  const p = r.results.get("gear") as Part;
  assert.ok(p.measure().closed);
  assert.doesNotMatch(refLines(p).join("\n"), /kept apart/);
  assert.ok(
    p
      .edges({})
      .items.some(
        (e) =>
          e.faces.some((f) => f.startsWith("gear.")) &&
          e.faces.some((f) => f.startsWith("rings.")),
      ),
  );
});

test("teeth between two rings with no room are refused with advice", async () => {
  const r = await build({ length: 0.002, at: -0.005 });
  assert.equal(r.ok, false);
  assert.match(r.error!.message, /leave no room for teeth/);
  assert.match(r.error!.message, /rings: "through"/);
});
