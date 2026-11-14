// Detail round a tapered round body (a cone): the face is fitted as a cone (radius linear along
// the axis), and rings, teeth (flutes) and a knurl follow the taper: each groove is as deep at
// the narrow end as at the wide end.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { roundFace } from "../../../src/core3d/hard/round-detail.ts";
import type { Part } from "../../../src/core3d/kernel/exact/part.ts";

const cad = await loadCad();
const c = (r: number) => ({ circle: { center: [0, 0], radius: r } });
const cone = {
  id: "tube",
  kind: "body",
  params: {
    along: "z",
    stations: [
      { at: 0, name: "a", section: c(0.012) },
      { at: 0.04, name: "b", section: c(0.008) },
    ],
  },
  inputs: [] as string[],
};
async function build(detail: { id: string; kind: string; params: JsonObject }) {
  const d0 = createDoc({
    name: "t",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  const doc = addOps(
    d0,
    [cone, { ...detail, inputs: ["tube"] }].map((s) => ({
      ...s,
      solid: "w",
      stage: (s.kind === "body" ? "form" : "features") as never,
      params: s.params as unknown as JsonObject,
      names: [],
    })),
  ).doc;
  return new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(doc);
}

/** Smallest distance from the axis (z) of the part's points within z0..z1: the groove floor. */
function floorRadius(p: Part, z0: number, z1: number): number {
  const m = p.mesh(0.00005, 0.1);
  const P = m.positions;
  let r = Infinity;
  for (let i = 0; i < P.length; i += 3)
    if (P[i + 2]! > z0 && P[i + 2]! < z1)
      r = Math.min(r, Math.hypot(P[i]!, P[i + 1]!));
  return r;
}

test("a cone is fitted with its taper", async () => {
  const r = await build({
    id: "x",
    kind: "groove_rings",
    params: { on: "tube:round", count: 1, depth: 0.0005 },
  });
  assert.ok(r.ok, r.error?.message ?? "");
  const R = roundFace(cad, r.results.get("tube") as Part, "tube:round", "t");
  assert.ok(Math.abs(R.radius - 0.01) < 2e-4, `radius ${R.radius}`);
  assert.ok(Math.abs(Math.abs(R.taper ?? 0) - 0.1) < 0.01, `taper ${R.taper}`);
});

test("teeth (flutes) on a cone: as deep at the narrow end as at the wide end", async () => {
  const r = await build({
    id: "fl",
    kind: "teeth",
    params: { on: "tube:round", count: 8, depth: 0.001 },
  });
  assert.ok(r.ok, r.error?.message ?? "");
  const p = r.results.get("fl") as Part;
  assert.ok(p.measure().closed);
  // face radius 0.0115 at z 0.005 and 0.0085 at z 0.035: floors 1 mm under
  const wide = floorRadius(p, 0.004, 0.006);
  const narrow = floorRadius(p, 0.034, 0.036);
  assert.ok(Math.abs(wide - 0.0105) < 3e-4, `wide floor ${wide}`);
  assert.ok(Math.abs(narrow - 0.0075) < 3e-4, `narrow floor ${narrow}`);
});

test("rings and a knurl on a cone build closed", async () => {
  const rings = await build({
    id: "rg",
    kind: "groove_rings",
    params: {
      on: "tube:round",
      count: 3,
      depth: 0.0006,
      profile: "v",
      width: 0.002,
    },
  });
  assert.ok(rings.ok, rings.error?.message ?? "");
  const p = rings.results.get("rg") as Part;
  assert.ok(p.measure().closed);
  const kn = await build({
    id: "kn",
    kind: "knurl",
    params: { on: "tube:round", pitch: 0.004, depth: 0.0003, length: 0.01 },
  });
  assert.ok(kn.ok, kn.error?.message ?? "");
  assert.ok((kn.results.get("kn") as Part).measure().closed);
});
