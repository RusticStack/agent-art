// Recesses, slots and through openings: on a plate, on a flat hull face and across a crease of a
// faceted flank; floor and walls are named regions; the body stays closed and valid and loses
// the volume of the cut.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MeshKernel,
  meshVolume,
} from "../../../src/core3d/kernel/mesh/index.ts";
import { cutRecesses } from "../../../src/core3d/soft/recess.ts";
import { buildPlate } from "../../../src/core3d/soft/plate.ts";
import { facetBody } from "../../../src/core3d/soft/join.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import { hullBody } from "./detail-cases.ts";

const k = await MeshKernel.load();
const names = (m: RegionMesh) => m.regions.map((r) => r.name);

const plate = () =>
  buildPlate("wing", {
    outline: [
      [0.5, 0, 0],
      [3, 0, -1],
      [3, 0, -1.8],
      [0.5, 0, -2.5],
    ],
    thickness: 0.12,
  });

test("a slot in a plate and a through opening: floor and walls named, volume taken out", () => {
  const p = plate();
  const r = cutRecesses(k, p, "cut", {
    recesses: [
      {
        name: "slot",
        slot: {
          from: [1, 0.06, -1.6],
          to: [2.4, 0.06, -1.6],
          width: 0.1,
          round: true,
        },
        depth: 0.04,
      },
      {
        name: "hole",
        points: [
          [1, 0.06, -0.6],
          [1.4, 0.06, -0.7],
          [1.4, 0.06, -1],
          [1, 0.06, -1],
        ],
        depth: "through",
        wall: 10,
      },
    ],
  });
  assert.ok(r.mesh.check?.ok, r.report.join("\n"));
  const n = names(r.mesh);
  for (const x of ["cut:slot.wall", "cut:slot.floor", "cut:hole.wall"])
    assert.ok(n.includes(x), `${x} in ${n.join()}`);
  assert.ok(!n.includes("cut:hole.floor"));
  const lost = meshVolume(p.mesh) - meshVolume(r.mesh);
  // slot about 1.4 x 0.1 x 0.04 plus round ends; hole 0.4 x ~0.35 through 0.12 (walls lean)
  assert.ok(lost > 0.005 + 0.012 && lost < 0.0075 + 0.02, `lost ${lost}`);
  assert.match(r.report[0], /closed and valid, 2 cut into wing/);
  assert.match(r.report.join("\n"), /hole: opening through the body/);
});

test("a recess on a flat hull face with a flat floor, and one across a crease of a faceted flank", () => {
  const hull = facetBody(k, hullBody(), { size: 0.25 });
  const r = cutRecesses(k, hull, "cut", {
    recesses: [
      {
        name: "deck",
        points: [
          [-0.15, 0.5, 0.8],
          [0.15, 0.5, 0.8],
          [0.15, 0.5, 1.4],
          [-0.15, 0.5, 1.4],
        ],
        depth: 0.08,
        wall: 15,
      },
      {
        name: "flank",
        points: [
          [0.82, 0.1, 2],
          [0.82, 0.1, 2.6],
          [0.62, 0.48, 2.6],
          [0.62, 0.48, 2],
        ],
        depth: 0.06,
      },
    ],
  });
  assert.ok(r.mesh.check?.ok, r.report.join("\n"));
  const n = names(r.mesh);
  for (const x of [
    "cut:deck.wall",
    "cut:deck.floor",
    "cut:flank.wall",
    "cut:flank.floor",
  ])
    assert.ok(n.includes(x), `${x} in ${n.join()}`);
  // the flank's rim crosses the faceted round (two creases) on both ends
  assert.match(
    r.report.join("\n"),
    /flank: recess 60 mm deep .* 4 creases crossed/,
  );
  // the deck floor is flat at 0.42 m
  const fr = n.indexOf("cut:deck.floor");
  const T = r.mesh.triangles;
  for (let t = 0; t < r.mesh.region.length; t++) {
    if (r.mesh.region[t] !== fr) continue;
    for (let q = 0; q < 3; q++)
      assert.ok(Math.abs(r.mesh.positions[T[t * 3 + q] * 3 + 1] - 0.42) < 1e-3);
  }
});

test("a floor that follows the surface, and faceting again cuts the same", () => {
  const hull = facetBody(k, hullBody(), { size: 0.25 });
  const r = cutRecesses(k, hull, "cut", {
    recesses: [
      {
        name: "panel",
        points: [
          [0.82, -0.3, 0.5],
          [0.82, -0.3, 1.5],
          [0.6, 0.48, 1.5],
          [0.6, 0.48, 0.5],
        ],
        depth: 0.03,
        floor: "follow",
      },
    ],
  });
  assert.ok(r.mesh.check?.ok, r.report.join("\n"));
  assert.match(r.report[1], /floor follows it/);
  const again = facetBody(k, r, { size: 0.25 });
  assert.ok(again.mesh.check?.ok, again.report.join("\n"));
  assert.ok(names(again.mesh).includes("cut:panel.floor"));
  assert.throws(
    () =>
      cutRecesses(k, hull, "cut", {
        recesses: [{ name: "x", points: [[0, 0.5, 1]], depth: 0.1 }],
      }),
    /closed line of 3 or more points/,
  );
});

test("a recess cut into a body not yet faceted: faceting facets the body first, then cuts again", () => {
  const r = cutRecesses(k, hullBody(), "cut", {
    recesses: [
      {
        name: "deck",
        points: [
          [-0.15, 0.5, 0.8],
          [0.15, 0.5, 0.8],
          [0.15, 0.5, 1.4],
          [-0.15, 0.5, 1.4],
        ],
        depth: 0.08,
      },
    ],
  });
  assert.ok(r.mesh.check?.ok, r.report.join("\n"));
  const f = facetBody(k, r, { size: 0.25 });
  assert.ok(f.mesh.check?.ok, f.report.join("\n"));
  assert.ok(names(f.mesh).includes("cut:deck.floor"));
  assert.ok(f.mesh.triangles.length < r.mesh.triangles.length);
});
