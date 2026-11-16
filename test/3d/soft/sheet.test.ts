// Sheets and blades: a drooping, twisting blade as one open sheet; a frond with many leaflets
// round a crown within a stated triangle cost; a slab sheet closed; outlines by name or stated.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSheets, shapeAt } from "../../../src/core3d/soft/sheet.ts";

const box = (P: Float64Array) => {
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], P[i + k]);
      hi[k] = Math.max(hi[k], P[i + k]);
    }
  return { lo, hi };
};

test("a blade droops: its tip ends lower than a straight blade's", () => {
  const straight = buildSheets("g", {
    length: 1,
    width: 0.05,
    direction: [1, 1, 0],
  });
  const droop = buildSheets("g", {
    length: 1,
    width: 0.05,
    direction: [1, 1, 0],
    droop: 80,
    twist: 90,
  });
  assert.ok(
    box(droop.mesh.positions).hi[1] < box(straight.mesh.positions).hi[1] - 0.1,
  );
  assert.match(
    droop.report[1],
    /one sheet \(open surface\): the export writes it double-sided/,
  );
  assert.equal(droop.mesh.regions[0].name, "g:sheet.blade");
});

test("a fern: 8 fronds with 12 leaflets a side within 900 triangles, seeded", () => {
  const spec = {
    length: 0.9,
    width: 0.025,
    droop: 50,
    stations: 4,
    leaflets: {
      count: 12,
      length: [
        [0, 0.08],
        [0.35, 0.16],
        [1, 0.03],
      ] as [number, number][],
      width: 0.3,
    },
    array: { count: 8, seed: 5 },
    material: "fern",
  };
  const a = buildSheets("fern", spec);
  const b = buildSheets("fern", spec);
  const T = a.mesh.triangles.length / 3;
  assert.ok(T <= 900, `${T} triangles`);
  assert.ok(T > 700, `${T} triangles`);
  assert.deepEqual(a.mesh.positions, b.mesh.positions);
  assert.match(
    a.report[0],
    /8 fronds, each a rib with 12 leaflets a side; \d+ triangles \(rib \d+, leaflets \d+ = 192 x 4\)/,
  );
  assert.ok(a.mesh.regions.some((r) => r.name === "fern:sheet.leaflet~fern"));
});

test("a slab sheet is closed", () => {
  const s = buildSheets("strap", {
    length: 0.6,
    width: 0.08,
    shape: "strap",
    thickness: 0.01,
    droop: 30,
  });
  assert.ok(s.mesh.check?.ok, s.mesh.check?.message ?? "");
  assert.match(s.report[1], /a slab 0\.01 m thick/);
});

test("outlines: named shapes and stated pairs", () => {
  assert.equal(shapeAt("oval", 0.5), 1);
  assert.equal(
    shapeAt(
      [
        [0, 0],
        [0.5, 1],
        [1, 0],
      ],
      0.25,
    ),
    0.5,
  );
  assert.equal(shapeAt("lance", 1), 0);
});
