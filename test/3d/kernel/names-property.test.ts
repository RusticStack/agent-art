// Property: over explicit seeds (cut positions vary), names are never lost and the result is always closed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { loadMesh } from "../../../src/core3d/backends/mesh.ts";
import type { Vec3 } from "../../../src/core3d/backends/mesh.ts";
import {
  NamedSolid,
  isClosed,
} from "../../../src/core3d/kernel/named-solid.ts";
import { buildCaseA, caseC, cutIsPlanar, rng } from "./cases.ts";

const cad = await loadCad();
const lib = await loadMesh();
const SEEDS = [11, 23, 37, 41, 59];

for (const seed of SEEDS) {
  test(`case A, seed ${seed}: no face loses its name through cuts, chamfer and meshing; closed`, () => {
    const { part } = buildCaseA(cad, seed);
    assert.equal(part.unnamedCount, 0);
    const reply = part.chamfer({
      id: "rim",
      edges: { between: ["body:cap.end", "body:side.*"] },
      distance: 0.0008,
    });
    assert.equal(reply.ok, true);
    assert.equal(part.unnamedCount, 0);
    assert.ok(cad.isValid(part.shape));
    const solid = NamedSolid.fromExact(lib, part, 0.0001);
    const view = solid.regions();
    assert.equal(solid.status, "NoError");
    assert.ok(isClosed(view.triangles));
    assert.equal(view.regionOfTriangle.filter((r) => r < 0).length, 0);
    assert.equal(view.names.length, part.faces.length);
  });

  test(`case C, seed ${seed}: faceted skin with a moved cut stays closed with two named regions`, () => {
    const r = rng(seed);
    const x = -3 + r() * 1.5;
    const min: Vec3 = [x, -0.3 + r() * 0.2, 0.4 + r() * 0.2];
    const max: Vec3 = [x + 0.6 + r() * 0.4, min[1] + 0.5, min[2] + 0.7];
    const { skin } = caseC(lib, seed, min, max);
    const view = skin.regions();
    assert.equal(skin.status, "NoError");
    assert.ok(isClosed(view.triangles));
    assert.equal(view.regionOfTriangle.filter((k) => k < 0).length, 0);
    assert.deepEqual([...view.names].sort(), ["hull:skin", "intake:cut"]);
    assert.ok(cutIsPlanar(view, "intake:", min, max));
  });
}
