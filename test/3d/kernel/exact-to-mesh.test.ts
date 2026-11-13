// Case A continued: mesh the exact part into the mesh library, one region per named face,
// then one further boolean there.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { loadMesh } from "../../../src/core3d/backends/mesh.ts";
import {
  NamedSolid,
  isClosed,
} from "../../../src/core3d/kernel/named-solid.ts";
import { buildCaseA } from "./cases.ts";

const cad = await loadCad();
const lib = await loadMesh();

test("case A meshed: every triangle has a region, regions equal the named faces, closed", (t) => {
  const { part } = buildCaseA(cad);
  part.chamfer({
    id: "rim",
    edges: { between: ["body:cap.end", "body:side.*"] },
    distance: 0.0008,
  });
  const t0 = performance.now();
  const solid = NamedSolid.fromExact(lib, part, 0.0001);
  const view = solid.regions();
  const ms = performance.now() - t0;
  assert.equal(solid.status, "NoError");
  assert.ok(isClosed(view.triangles), "closed by our own edge check");
  assert.equal(view.regionOfTriangle.filter((r) => r < 0).length, 0);
  assert.deepEqual([...view.names].sort(), [...part.names()].sort());
  t.diagnostic(
    `meshed: ${ms.toFixed(0)} ms, ${view.triangles.length / 3} triangles, ${view.names.length} regions = ${part.faces.length} faces`,
  );
});

test("case A meshed then cut by a box in the mesh library: old names survive, new faces named", (t) => {
  const { part } = buildCaseA(cad);
  const solid = NamedSolid.fromExact(lib, part, 0.0001);
  const before = new Set(solid.regions().names);
  // a box through the rear end (x > 0.29, y > 0.01, all z): removes the step and the rear of the top
  const t0 = performance.now();
  solid.subtract(
    NamedSolid.box(lib, "endcut", [0.29, 0.01, -0.01], [0.4, 0.1, 0.05]),
  );
  const view = solid.regions();
  const ms = performance.now() - t0;
  assert.equal(solid.status, "NoError");
  assert.ok(isClosed(view.triangles));
  assert.equal(view.regionOfTriangle.filter((r) => r < 0).length, 0);
  const newNames = view.names.filter((n) => !before.has(n));
  assert.deepEqual(newNames.sort(), ["endcut:side.-x", "endcut:side.-y"]);
  for (const n of view.names)
    if (!n.startsWith("endcut:")) assert.ok(before.has(n));
  // faces wholly inside the box are gone, the rest are kept
  assert.ok(
    !view.names.includes("body:side.2"),
    "the step face y = 0.02, x = 0.30..0.34 lies inside the box",
  );
  assert.ok(view.names.includes("body:side.0"));
  t.diagnostic(
    `box cut in mesh: ${ms.toFixed(1)} ms, ${view.triangles.length / 3} triangles, ${view.names.length} regions (${newNames.length} new)`,
  );
});
