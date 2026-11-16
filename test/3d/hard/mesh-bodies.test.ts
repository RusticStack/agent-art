// Mesh settings per body: a rule on one body changes its triangles only, the joined mesh stays
// closed where bodies of different settings meet, the reply lists triangles per body and names a
// pattern that matches no body.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { rebuildHard } from "../../../src/core3d/hard/evaluator.ts";
import {
  bodyOfOps,
  meshBodies,
  patternTest,
} from "../../../src/core3d/hard/mesh-bodies.ts";
import type { Part } from "../../../src/core3d/kernel/exact/part.ts";

const cad = await loadCad();

const steps = [
  {
    id: "plate",
    kind: "profile",
    stage: "form",
    inputs: [],
    params: {
      plane: "left",
      outline: {
        start: [0, 0],
        segments: [{ to: [0.1, 0] }, { to: [0.1, 0.04] }, { to: [0, 0.04] }],
        close: true,
      },
      width: 0.01,
    },
  },
  {
    id: "gear_disc",
    kind: "profile",
    stage: "form",
    inputs: [],
    params: {
      plane: "left",
      outline: {
        start: [0.03, 0.02],
        segments: [
          { to: [0.07, 0.02], through: [0.05, 0.04] },
          { to: [0.03, 0.02], through: [0.05, 0.0] },
        ],
        close: true,
      },
      width: 0.02,
    },
  },
  {
    id: "all",
    kind: "union",
    stage: "features",
    inputs: ["plate", "gear_disc"],
    params: {},
  },
];

async function built(): Promise<Part> {
  const d0 = createDoc({
    name: "m",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  const doc = addOps(
    d0,
    steps.map((s) => ({
      ...s,
      solid: "w",
      stage: s.stage as never,
      params: s.params as unknown as JsonObject,
      names: [],
    })),
  ).doc;
  const r = await rebuildHard(cad, doc, {}, undefined, {});
  const p = r.report.results.get("all") as Part | undefined;
  assert.ok(p, r.lines.join("\n"));
  return p!;
}

/** Edges used by one triangle only (gaps in the mesh). */
function openEdges(tri: ArrayLike<number>): number {
  const n = new Map<string, number>();
  for (let t = 0; t < tri.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = tri[t + k]!;
      const b = tri[t + ((k + 1) % 3)]!;
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      n.set(key, (n.get(key) ?? 0) + 1);
    }
  return [...n.values()].filter((c) => c === 1).length;
}

test("patternTest: names and patterns with *", () => {
  assert.ok(patternTest("gear*")("gear_disc"));
  assert.ok(!patternTest("gear*")("plate"));
  assert.ok(patternTest("plate")("plate"));
  assert.ok(!patternTest("plat")("plate"));
});

test("a rule per body: the gear finer, the plate as the build, the mesh closed, triangles per body", async () => {
  const p = await built();
  const bodyOf = bodyOfOps(steps);
  const coarse = meshBodies(cad, p, { tolerance: 0.001, angle: 0.8 }, bodyOf);
  const fine = meshBodies(
    cad,
    p,
    {
      tolerance: 0.001,
      angle: 0.8,
      bodies: [{ match: "gear*", tolerance: 0.0001, angle: 0.1 }],
    },
    bodyOf,
  );
  const tri = (m: typeof coarse, b: string) =>
    m.perBody.find((x) => x.body === b)!.triangles;
  assert.ok(
    tri(fine, "gear_disc") > 2 * tri(coarse, "gear_disc"),
    `${tri(fine, "gear_disc")} vs ${tri(coarse, "gear_disc")}`,
  );
  assert.equal(openEdges(fine.mesh.triangles), 0);
  assert.equal(openEdges(coarse.mesh.triangles), 0);
  assert.match(fine.lines[0]!, /per body: gear_disc \d+ \(0\.1 mm, 0\.1 rad\)/);
  assert.match(fine.lines[0]!, /plate \d+/);
  // a coarser rule than the build keeps that body coarse
  const rough = meshBodies(
    cad,
    p,
    {
      tolerance: 0.0001,
      angle: 0.1,
      bodies: [{ match: "gear_disc", tolerance: 0.001, angle: 0.8 }],
    },
    bodyOf,
  );
  assert.ok(tri(rough, "gear_disc") < tri(fine, "gear_disc"));
  assert.equal(openEdges(rough.mesh.triangles), 0);
});

test("a rule that matches no body is said, with the nearest bodies", async () => {
  const p = await built();
  const r = meshBodies(
    cad,
    p,
    {
      tolerance: 0.001,
      angle: 0.5,
      bodies: [{ match: "gaer*", angle: 0.1 }],
    },
    bodyOfOps(steps),
  );
  assert.ok(
    r.lines.some((l) =>
      /mesh rule 0 "gaer\*" matches no body: .*nearest bodies .*gear_disc/.test(
        l,
      ),
    ),
    r.lines.join("\n"),
  );
});
