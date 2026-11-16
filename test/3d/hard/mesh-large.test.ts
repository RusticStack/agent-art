// A large mesh through meshBodies at the default stack size: a rounded turned body meshed finely
// by a rule (over 300,000 triangles) beside a plate at the build's setting. The seam closing once
// spread the whole triangle list into one call and overflowed the stack.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { rebuildHard } from "../../../src/core3d/hard/evaluator.ts";
import { bodyOfOps, meshBodies } from "../../../src/core3d/hard/mesh-bodies.ts";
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
        start: [-0.1, -0.1],
        segments: [
          { to: [0.1, -0.1] },
          { to: [0.1, 0.1] },
          { to: [-0.1, 0.1] },
        ],
        close: true,
      },
      width: 0.01,
    },
  },
  {
    id: "bulb",
    kind: "turned",
    stage: "form",
    inputs: [],
    params: {
      axis: [
        [0, 0, -0.04],
        [0, 0, 0.06],
      ],
      stations: [
        { at: 0, d: 0.02 },
        { at: 0.03, d: 0.05 },
        { at: 0.06, d: 0.03 },
        { at: 0.1, d: 0.045 },
      ],
    },
  },
  {
    id: "all",
    kind: "union",
    stage: "features",
    inputs: ["plate", "bulb"],
    params: { union: "all" },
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

test("over 300,000 triangles by a rule mesh at the default stack size, closed", async () => {
  const p = await built();
  const r = meshBodies(
    cad,
    p,
    {
      tolerance: 0.001,
      angle: 0.8,
      bodies: [{ match: "bulb", tolerance: 0.000001, angle: 0.005 }],
    },
    bodyOfOps(steps),
  );
  const T = r.mesh.triangles.length / 3;
  assert.ok(T > 300000, `${T} triangles`);
  assert.match(r.lines[0]!, /per body: bulb \d+ \(0\.001 mm, 0\.005 rad\)/);
  // the seams between the fine body and the plate are closed
  const n = new Map<number, number>();
  const tri = r.mesh.triangles;
  const V = r.mesh.positions.length / 3;
  for (let t = 0; t < tri.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = tri[t + k]!;
      const b = tri[t + ((k + 1) % 3)]!;
      const key = a < b ? a * V + b : b * V + a;
      n.set(key, (n.get(key) ?? 0) + 1);
    }
  let open = 0;
  for (const c of n.values()) if (c === 1) open++;
  assert.equal(open, 0);
});
