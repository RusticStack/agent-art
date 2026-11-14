// A canopy seated as a bubble on the planform body, and the planform body joined with it in a
// craft (the smooth build's join).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { buildCanopy, topOf } from "../../../src/core3d/soft/canopy.ts";
import { buildCraft } from "../../../src/core3d/soft/craft.ts";
import { buildPlanform } from "../../../src/core3d/soft/planform.ts";
import { planformReferences, planformSpec } from "./planformcraft.ts";

const set = planformReferences(
  fs.mkdtempSync(path.join(os.tmpdir(), "canopy-")),
);

export const CANOPY = {
  on: "body",
  outline: [
    [-0.28, 4.2],
    [0.28, 4.2],
    [0.3, 2.2],
    [-0.3, 2.2],
  ] as [number, number][],
  height: 0.22,
};

test("a canopy stands its stated height over the body and closes onto it at its outline", () => {
  const body = buildPlanform("body", planformSpec() as never, {
    refs: set.refs,
  });
  const base = (x: number, z: number) => body.planform.heights(x, z).top;
  const c = buildCanopy("canopy", CANOPY, base);
  assert.ok(c.mesh.check?.ok, c.report[0]);
  assert.match(c.report[0], /canopy canopy: a bubble 0\.22 m high/);
  const mid = /stands ([\d.]+) m above the body/.exec(c.report[1])!;
  assert.ok(Math.abs(Number(mid[1]) - 0.22) < 0.01, c.report[1]);
  // on its outline it meets the body's top
  for (const z of [2.6, 3.2, 3.8]) {
    const x = 0.28 + (0.02 * (4.2 - z)) / 2;
    const t = c.canopy.heights(x, z).top;
    assert.ok(
      Math.abs(t - base(x, z)) < 0.005,
      `edge at z ${z}: ${t} vs ${base(x, z)}`,
    );
  }
  // the ray-cast top of a mesh agrees with the field
  assert.ok(Math.abs(topOf(body.mesh, 0.1, 3)! - base(0.1, 3)) < 0.01);
});

test("a craft: the planform body and its canopy join into one valid piece", async () => {
  const k = await MeshKernel.load();
  const r = buildCraft(
    "craft",
    {
      bodies: [
        { name: "body", kind: "planform", spec: planformSpec() },
        { name: "canopy", kind: "canopy", spec: CANOPY },
      ],
      join: true,
    } as never,
    { refs: set.refs, kernel: k },
  );
  for (const b of r.craft.bodies) assert.ok(b.ok, `${b.name}: ${b.message}`);
  assert.ok(r.mesh.check?.ok, r.report.slice(0, 4).join(" / "));
});
