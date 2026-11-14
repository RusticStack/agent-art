// Raised bands: a canopy hump on a hull framed by five bands (front and rear sill, a ridge, a
// front and a rear cross) leaves four panes named as glazing; closed and valid; band edges kept
// as hard edges; faceting again lays the bands on the faceted body as stated; a rail on a plate.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { addBands } from "../../../src/core3d/soft/band.ts";
import { buildPlate } from "../../../src/core3d/soft/plate.ts";
import { facetBody } from "../../../src/core3d/soft/join.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import { canopyShip, frameBands, sillHalves } from "./detail-cases.ts";

const k = await MeshKernel.load();

const names = (m: RegionMesh) => m.regions.map((r) => r.name);
const trisOf = (m: RegionMesh, name: string) => {
  const r = m.regions.findIndex((x) => x.name === name);
  let n = 0;
  for (let t = 0; t < m.region.length; t++) if (m.region[t] === r) n++;
  return n;
};

test("a canopy framed by five bands: closed and valid, four glazing panes, band regions and edges named", () => {
  const ship = canopyShip(k);
  const bands = frameBands(k, ship, sillHalves(ship, "ship:seam.hull.canopy"));
  assert.equal(bands.length, 5);
  const framed = addBands(k, ship, "frame", { bands, glazing: true });
  assert.ok(framed.mesh.check?.ok, framed.report.join("\n"));
  const n = names(framed.mesh);
  for (const b of [
    "sill_front",
    "sill_rear",
    "front_cross",
    "rear_cross",
    "ridge",
  ]) {
    assert.ok(n.includes(`frame:${b}.top`), `${b}.top in ${n.join()}`);
    assert.ok(n.includes(`frame:${b}.bevel`), `${b}.bevel`);
    assert.ok(framed.lines.some((l) => l.name === `frame:chine.${b}.left`));
  }
  const panes = n.filter((r) => /^frame:glazing\.\d$/.test(r));
  assert.deepEqual(panes.sort(), [
    "frame:glazing.1",
    "frame:glazing.2",
    "frame:glazing.3",
    "frame:glazing.4",
  ]);
  for (const p of panes) assert.ok(trisOf(framed.mesh, p) > 0);
  // the hull and the canopy keep their regions outside the frame
  assert.ok(n.some((r) => r.startsWith("hull:")));
  assert.match(framed.report.join("\n"), /4 panes closed in by the bands/);
  assert.ok(framed.mesh.hardEdges.length > 0);
  // faceting again keeps the bands as stated, laid on the faceted body
  const again = facetBody(k, framed, { size: 0.25 });
  assert.ok(again.mesh.check?.ok, again.report.join("\n"));
  assert.equal(
    names(again.mesh).filter((r) => /^frame:glazing\.\d$/.test(r)).length,
    4,
  );
  assert.match(again.report[0], /laid on again as stated/);
});

test("a rail on a plate is a band; a band of one point is refused by name", () => {
  const plate = buildPlate("wing", {
    outline: [
      [0.5, 0, 0],
      [3, 0, -1],
      [3, 0, -1.8],
      [0.5, 0, -2.5],
    ],
    thickness: 0.12,
  });
  const r = addBands(k, plate, "rail", {
    bands: [
      {
        name: "rail",
        points: [
          [0.8, 0.1, -1.2],
          [2.6, 0.1, -1.4],
        ],
        width: 0.05,
        height: 0.04,
      },
    ],
  });
  assert.ok(r.mesh.check?.ok, r.report.join("\n"));
  assert.ok(names(r.mesh).includes("rail:rail.top"));
  assert.match(r.report[1], /rail band 1\.8\d* m on the surface/);
  assert.throws(
    () =>
      addBands(k, plate, "rail", {
        bands: [{ name: "x", points: [[1, 0, -1]], width: 0.05, height: 0.04 }],
      }),
    /band x needs 2 or more points/,
  );
});
