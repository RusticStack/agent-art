// Bodies that should meet but stand a few millimetres apart (outlines carried onto different
// planes): the union says which body, the gap and the join; `join: "<other>"` on a body extends it
// over the gap, one statement, no hand weld.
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
const rect = (u0: number, u1: number, v0: number, v1: number) => ({
  start: [u0, v0],
  segments: [{ to: [u1, v0] }, { to: [u1, v1] }, { to: [u0, v1] }],
  close: true,
});
// the housing: 0.3 m long, y 0 to 0.05; the rail under it ends 3 mm short (y -0.05 to -0.003);
// a strap bar ahead of the housing's front (z 0.15) starts 4 mm in front of it
const housing: S = [
  "housing",
  "profile",
  "form",
  { outline: rect(-0.15, 0.15, 0, 0.05), width: 0.06 },
  [],
];
const rail = (extra: object = {}): S => [
  "rail",
  "profile",
  "form",
  { outline: rect(-0.1, 0.1, -0.05, -0.003), width: 0.04, ...extra },
  [],
];
const strap = (extra: object = {}): S => [
  "strap",
  "bar",
  "form",
  {
    section: { rect: [0.02, 0.006] },
    path: {
      points: [
        [0, 0.025, -0.154],
        [0, 0.025, -0.25],
      ],
    },
    ...extra,
  },
  [],
];

test("the union names the body that stands apart, the gap and the join that closes it", async () => {
  const rb = new Rebuilder<HardValue>(buildEvaluator(cad));
  const r = await rb.rebuild(
    docOf([
      housing,
      rail(),
      ["all", "union", "features", { union: "all" }, ["housing", "rail"]],
    ]),
  );
  assert.equal(r.error?.id, "all");
  assert.match(
    r.error!.message,
    /"rail" stands 3\.00 mm from the rest, nearest "housing": give join: "housing" on "rail"/,
  );
});

test("join on a body extends it over the gap: a slab and a bar meet the housing in one statement each", async () => {
  const rb = new Rebuilder<HardValue>(buildEvaluator(cad));
  const r = await rb.rebuild(
    docOf([
      housing,
      rail({ join: "housing" }),
      strap({ join: "housing" }),
      [
        "all",
        "union",
        "features",
        { union: "all" },
        ["housing", "rail", "strap"],
      ],
    ]),
  );
  assert.ok(r.ok, r.error?.message ?? "");
  const all = r.results.get("all") as Part;
  assert.ok(all.measure().closed && all.measure().solids === 1);
  assert.match(
    refLines(r.results.get("rail") as Part).join(" "),
    /join "housing": stood 3\.00 mm from it; extended/,
  );
  assert.match(
    refLines(r.results.get("strap") as Part).join(" "),
    /join "housing": stood 4\.00 mm/,
  );
});

test("join refused with the distance and the gap to give", async () => {
  const rb = new Rebuilder<HardValue>(buildEvaluator(cad));
  const r = await rb.rebuild(
    docOf([housing, rail({ join: { to: "housing", gap: 0.002 } })]),
  );
  assert.equal(r.error?.id, "rail");
  assert.match(
    r.error!.message,
    /stands 3\.00 mm from "housing".*give join: \{ to: "housing", gap: 0\.004 \}/s,
  );
});
