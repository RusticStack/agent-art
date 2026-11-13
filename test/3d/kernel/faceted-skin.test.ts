// Case C: a smooth closed body from a distance field, reduced to a facet budget, then a hard box cut.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadMesh } from "../../../src/core3d/backends/mesh.ts";
import { isClosed } from "../../../src/core3d/kernel/named-solid.ts";
import { caseC, cutIsPlanar } from "./cases.ts";

const lib = await loadMesh();

test("case C: faceted skin with a hard cut: closed, two regions, every triangle in one, cut faces planar", (t) => {
  const t0 = performance.now();
  const { skin, facets, cutMin, cutMax } = caseC(lib);
  const view = skin.regions();
  const ms = performance.now() - t0;
  assert.ok(facets >= 500 && facets <= 620, `facets ${facets}`);
  assert.equal(skin.status, "NoError");
  assert.ok(isClosed(view.triangles));
  assert.equal(view.regionOfTriangle.filter((r) => r < 0).length, 0);
  assert.deepEqual([...view.names].sort(), ["hull:skin", "intake:cut"]);
  assert.ok(cutIsPlanar(view, "intake:", cutMin, cutMax));
  const cutTris = [...view.regionOfTriangle].filter((r) =>
    view.names[r].startsWith("intake:"),
  ).length;
  t.diagnostic(
    `case C: ${ms.toFixed(0)} ms, ${facets} facets before the cut, ${view.triangles.length / 3} after (${cutTris} on the cut), regions ${view.names.join(", ")}`,
  );
});
