// Mesh kernel: queries and measures, mirror with the side rule, stable ids on a frozen mesh.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MeshKernel,
  FrozenMeshError,
  areaByRegion,
  bounds,
  box,
  freeze,
  meshFromJSON,
  meshToJSON,
  meshVolume,
  moveVertices,
  neighbours,
  sideOf,
  swapSide,
  transform,
  vertexOfId,
} from "../../../src/core3d/kernel/mesh/index.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/index.ts";

const k = await MeshKernel.load();
const names = (m: RegionMesh) => m.regions.map((r) => r.name).sort();

test("bounds, volume, area per region", () => {
  const b = box("b", [0, 0, 0], [2, 1, 0.5]);
  assert.deepEqual(bounds(b).size, [2, 1, 0.5]);
  assert.ok(Math.abs(meshVolume(b) - 1) < 1e-12);
  const a = areaByRegion(b);
  assert.ok(
    Math.abs(a["b:side.+z"] - 2) < 1e-12 &&
      Math.abs(a["b:side.-x"] - 0.5) < 1e-12,
  );
});

test("slice at a plane gives the outline in metres; projected outline along an axis", () => {
  const b = box("b", [0, 0, 0], [2, 1, 0.5]);
  const loops = k.slice(b, [0, 0, 1], 0.25);
  assert.equal(loops.length, 1);
  assert.ok(loops[0].every((p) => Math.abs(p[2] - 0.25) < 1e-6));
  const xs = loops[0].map((p) => p[0]);
  assert.ok(
    Math.abs(Math.min(...xs)) < 1e-6 && Math.abs(Math.max(...xs) - 2) < 1e-6,
  );
  const tilted = k.slice(b, [1, 0, 0], 1.5);
  assert.ok(tilted[0].every((p) => Math.abs(p[0] - 1.5) < 1e-6));
  const o = k.outline(b, [0, 0, 1]);
  assert.equal(o.loops.length, 1);
  assert.deepEqual(o.v, [0, 1, 0]);
});

test("ray cast names the region hit; gap between two solids; neighbours of a region", () => {
  const b = box("b", [0, 0, 0], [1, 1, 1]);
  const hits = k.rayCast(b, [0.5, 0.5, 3], [0.5, 0.5, -3]);
  assert.equal(hits.length, 2);
  assert.equal(hits[0].region, "b:side.+z");
  assert.ok(Math.abs(hits[0].position[2] - 1) < 1e-6);
  const g = k.gap(b, box("c", [1.25, 0, 0], [2, 1, 1]), 1);
  assert.ok(Math.abs(g - 0.25) < 1e-5, `gap ${g}`);
  assert.deepEqual(neighbours(b, "b:side.+z"), [
    "b:side.+x",
    "b:side.+y",
    "b:side.-x",
    "b:side.-y",
  ]);
});

test("curvature per region: a sphere of 0.5 m has mean 2 /m and Gaussian 4 /m²", () => {
  const s = k.field({
    op: "ball",
    primitives: [{ kind: "sphere", name: "s", center: [0, 0, 0], radius: 0.5 }],
    smoothness: 0,
    resolution: 0.03,
  });
  const c = k.curvature(s)[0];
  assert.ok(
    Math.abs(c.mean - 2) < 0.2 && Math.abs(c.gaussian - 4) < 0.4,
    `mean ${c.mean}`,
  ); // 1/r = 2 per metre
});

test("the side rule: swap, assign by plane side, keep names that cross the plane", () => {
  assert.equal(sideOf("wing:skin.left"), "left");
  assert.equal(sideOf("wing:skin"), null);
  assert.equal(swapSide("wing:skin.left"), "wing:skin.right");
  const pod = box("pod", [0.5, 0, 0], [1, 1, 1]); // wholly on +X: left
  const copy = k.mirrorCopy(pod);
  assert.ok(names(copy).every((n) => n.endsWith(".right")));
  assert.ok(copy.check?.ok, String(copy.check?.message));
  assert.ok(bounds(copy).max[0] <= -0.5 + 1e-9);
  const joined = k.mirrorJoin(pod, "sym");
  assert.ok(joined.check?.ok, String(joined.check?.message));
  assert.equal(joined.check?.pieces, 2);
  assert.ok(
    names(joined).includes("pod:side.+x.left") &&
      names(joined).includes("pod:side.+x.right"),
  );
  // a body crossing the plane keeps its names and becomes one symmetric piece
  const body = k.mirrorJoin(box("body", [-0.2, 0, 0], [0.6, 1, 1]), "sym2");
  assert.equal(body.check?.pieces, 1);
  assert.ok(names(body).includes("body:side.+y")); // crosses the plane: name kept
  assert.ok(
    names(body).includes("body:side.+x.left") &&
      names(body).includes("body:side.+x.right"),
  );
  assert.ok(Math.abs(bounds(body).min[0] + 0.6) < 1e-6);
});

test("frozen: ids survive save, load, moves, transforms and a mirrored copy; connectivity changes are refused", () => {
  const f = freeze(box("b", [0, 0, 0], [1, 1, 1]));
  const loaded = meshFromJSON(JSON.parse(JSON.stringify(meshToJSON(f))));
  assert.deepEqual([...loaded.frozen!.ids], [...f.frozen!.ids]);
  const moved = moveVertices(loaded, (_v, id, p) =>
    id === 7 ? [p[0] + 0.1, p[1], p[2]] : p,
  );
  assert.equal(moved.positions[vertexOfId(moved, 7) * 3], 1.1);
  assert.deepEqual([...moved.frozen!.ids], [...f.frozen!.ids]);
  const flipped = transform(moved, [-1, 0, 0, 0, 1, 0, 0, 0, 1]);
  assert.ok(flipped.check?.ok, String(flipped.check?.message));
  assert.deepEqual([...flipped.frozen!.ids], [...f.frozen!.ids]);
  assert.deepEqual([...k.mirrorCopy(f).frozen!.ids], [...f.frozen!.ids]);
  assert.throws(
    () => k.union(f, box("c", [2, 0, 0], [3, 1, 1]), "u"),
    FrozenMeshError,
  );
  assert.throws(
    () => k.facet(f, { budget: 4 }),
    /frozen .* would change its connectivity/,
  );
  assert.throws(() => k.split(f, [1, 0, 0], 0.5, "s"), FrozenMeshError);
  assert.throws(() => freeze(f), /already frozen/);
});
