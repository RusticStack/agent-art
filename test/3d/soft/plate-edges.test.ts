// A plate with an edge per side: sides numbered and named (root, tip, leading, trailing), a thin
// leading edge, a square root and a chamfered tip in one call; closed and valid; either winding.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPlate } from "../../../src/core3d/soft/plate.ts";
import type { Vec3 } from "../../../src/core3d/kernel/mesh/types.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/types.ts";

const wing: Vec3[] = [
  [0.5, 0, 0],
  [3, 0, -1],
  [3, 0, -1.8],
  [0.5, 0, -2.5],
];

const extentOf = (m: RegionMesh, name: string, axis: number) => {
  const r = m.regions.findIndex((x) => x.name === name);
  let lo = Infinity;
  let hi = -Infinity;
  for (let t = 0; t < m.region.length; t++) {
    if (m.region[t] !== r) continue;
    for (let q = 0; q < 3; q++) {
      const v = m.positions[m.triangles[t * 3 + q] * 3 + axis];
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
  }
  return hi - lo;
};

test("a wing plate: thin leading edge, square root, chamfered tip in one call, sides named in the reply", () => {
  for (const outline of [wing, [...wing].reverse()]) {
    const b = buildPlate("wing", {
      outline,
      thickness: 0.12,
      edge: [
        { side: "leading", taper: 0.25 },
        { side: "root", square: true },
        { side: "tip", chamfer: 0.03 },
      ],
    });
    assert.ok(b.mesh.check?.ok, b.report.join("\n"));
    const n = b.mesh.regions.map((r) => r.name);
    for (const x of [
      "wing:top",
      "wing:bottom",
      "wing:edge.leading",
      "wing:edge.root",
      "wing:edge.tip",
      "wing:edge.trailing",
      "wing:bevel.top.leading",
      "wing:bevel.top.tip",
    ])
      assert.ok(n.includes(x), `${x} in ${n.join()}`);
    assert.ok(!n.includes("wing:bevel.top.root"));
    // leading rim a fifth of the thickness, root full, tip less the chamfer on both faces
    assert.ok(
      Math.abs(extentOf(b.mesh, "wing:edge.leading", 1) - 0.024) < 1e-3,
    );
    assert.ok(Math.abs(extentOf(b.mesh, "wing:edge.root", 1) - 0.12) < 1e-3);
    assert.ok(Math.abs(extentOf(b.mesh, "wing:edge.tip", 1) - 0.06) < 1e-3);
    assert.match(b.report[1], /leading taper 0.25 m/);
    assert.match(b.report[1], /root nearest the centre plane/);
  }
  // numbered sides as stated: side 1 runs from corner 1 to corner 2 (the leading edge here)
  const c = buildPlate("wing", {
    outline: wing,
    thickness: 0.12,
    edge: [{ side: 1, taper: 0.2 }],
  });
  assert.ok(c.mesh.check?.ok, c.report.join("\n"));
  assert.match(
    c.report[1],
    /^sides: 1 leading taper 0.2 m; 2 tip square; 3 trailing square; 4 root square/,
  );
  assert.throws(
    () =>
      buildPlate("wing", {
        outline: wing,
        thickness: 0.12,
        edge: [{ side: 7, taper: 0.2 }],
      }),
    /no side 7 on this plate .*side: one of 1 \(leading\)/,
  );
});

test("a fin on the centre plane: root lowest, tip highest; the edge list keeps the old forms working", () => {
  const fin = buildPlate("fin", {
    outline: [
      [0, 0.5, -2],
      [0, 0.5, -0.5],
      [0, 1.6, -1.6],
      [0, 1.6, -2.2],
    ],
    thickness: 0.1,
    edge: [
      { side: "leading", taper: 0.15 },
      { side: "trailing", chamfer: 0.02 },
    ],
  });
  assert.ok(fin.mesh.check?.ok, fin.report.join("\n"));
  assert.match(fin.report[1], /root lowest, tip highest/);
  assert.match(fin.report[1], /1 root square/);
  const old = buildPlate("fin", {
    outline: [
      [0, 0.5, -2],
      [0, 0.5, -0.5],
      [0, 1.6, -1.6],
    ],
    thickness: 0.1,
    edge: { taper: 0.1 },
  });
  assert.ok(old.mesh.regions.some((r) => r.name === "fin:bevel.top"));
});
