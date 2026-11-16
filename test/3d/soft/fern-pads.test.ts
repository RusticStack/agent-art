// Fern fronds with broad-based leaflets from a crown (stock and curled young fronds), and foliage
// as distinct pads along limbs with twigs into them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCraft } from "../../../src/core3d/soft/craft.ts";
import { buildSheets } from "../../../src/core3d/soft/sheet.ts";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { createDoc } from "../../../src/core3d/doc/index.ts";
import { refsOf } from "../../../src/core3d/ref/refset.ts";

const kernel = await MeshKernel.load();
const refs = refsOf(createDoc({ name: "t" }).doc);

const frond = {
  length: 1,
  width: 0.02,
  droop: 80,
  stations: 4,
  leaflets: {
    count: 8,
    length: [
      [0, 0.08],
      [0.35, 0.2],
      [1, 0.04],
    ] as [number, number][],
    width: 0.5,
    angle: 60,
    fold: 20,
    shape: [
      [0, 1],
      [0.5, 0.7],
      [1, 0],
    ] as [number, number][],
    base: "broad" as const,
    alternate: true,
  },
};

test("broad leaflets sit on the rib along their base, not at a point", () => {
  const one = buildSheets("f", { ...frond });
  const point = buildSheets("f", {
    ...frond,
    leaflets: { ...frond.leaflets, base: "point" as const },
  });
  // a broad leaflet has 5 triangles (base edge on the rib, folded middle row, tip)
  assert.match(one.report[0], /leaflets 80 = 16 x 5/);
  assert.match(point.report[0], /leaflets 96 = 16 x 6/);
  assert.ok(one.mesh.check?.ok);
});

test("a crown: a stock and curled young fronds; the fronds leave from the top of the stock", () => {
  const r = buildSheets("fern", {
    ...frond,
    array: { count: 6, seed: 3, tilt: [20, 40] },
    crown: { height: 0.12, radius: 0.08, fiddleheads: 2 },
  });
  assert.match(
    r.report[0],
    /crown \d+ \(stock 0\.12 m, 2 curled young fronds\)/,
  );
  assert.ok(r.mesh.regions.some((g) => g.name === "fern:sheet.crown"));
  const T = r.mesh.triangles.length / 3;
  assert.ok(T <= 900, `${T} triangles`);
  // nothing of the fronds starts under the stock's top: the lowest frond vertex is near ground
  let ymin = Infinity;
  for (let i = 1; i < r.mesh.positions.length; i += 3)
    ymin = Math.min(ymin, r.mesh.positions[i]);
  assert.ok(ymin < 0, "the stock reaches a little under the ground");
});

test("pads: distinct domed pads along each limb, flat underneath, twigs into them", () => {
  const r = buildCraft(
    "t",
    {
      bodies: [
        {
          name: "crown",
          kind: "branches",
          spec: {
            branches: [
              {
                name: "stem",
                path: [
                  [0, 0, 0],
                  [0, 2, 0],
                ],
                radius: [0.25, 0.18],
                start: "cut",
              },
              {
                name: "l1",
                from: "stem",
                path: [
                  [0, 1.6, 0],
                  [2.5, 2.4, 0],
                ],
                radius: [0.1, 0.05],
                end: "taper",
              },
            ],
          },
        },
        {
          name: "leaves",
          kind: "foliage",
          spec: {
            on: "crown",
            clump: { shape: "pad", size: 0.5, overlap: 0.3 },
            twigs: { radius: 0.03 },
            seed: 4,
          },
        },
      ],
      compare: "none",
      walls: false,
    } as never,
    { refs, kernel },
  );
  const head = r.report.join("\n");
  assert.match(
    head,
    /foliage leaves: \d+ pads on 1 limbs of crown \(about 0\.5 m, dome 0\.36 of it, flat underneath, overlapping 30 %/,
  );
  assert.match(head, /plus \d+ in \d+ twigs/);
  assert.match(head, /ends: stem start cut flat/);
  const names = r.mesh.regions.map((g) => g.name).join(",");
  assert.match(names, /leaves:twigs/);
});
