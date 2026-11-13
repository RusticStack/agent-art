// Bodies that touch along an edge or at a point: the library keeps the two sheets apart by
// vertex index but at the same position, which the check (welding by position) reads as an edge
// used twice the same way. The kernel separates such touching vertices by a few micrometres.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MeshKernel,
  box,
  makeMesh,
} from "../../../src/core3d/kernel/mesh/index.ts";

const k = await MeshKernel.load();

test("union of two boxes touching along an edge: no winding or open faults, two pieces", () => {
  const a = box("a", [0, 0, 0], [1, 1, 1]);
  const b = box("b", [1, 1, 0], [2, 2, 1]);
  const u = k.union(a, b, "u");
  const c = u.check!;
  assert.equal(
    c.counts.winding + c.counts.open + c.counts["self-intersection"],
    0,
    c.message,
  );
  // an edge contact holds nothing together: the result is two pieces
  assert.equal(c.pieces, 2);
  const ops = new Set(u.regions.map((r) => r.op));
  assert.deepEqual([...ops].sort(), ["a", "b"]);
});

test("mirror join of a wedge touching the plane along an edge is valid", () => {
  // a prism whose section is the triangle (0,0) (1,1) (1,-1): its edge on X = 0 touches its image
  const P = [0, 0, 0, 1, 1, 0, 1, -1, 0, 0, 0, 1, 1, 1, 1, 1, -1, 1];
  const T = [
    0, 1, 2, 3, 5, 4, 0, 4, 1, 0, 3, 4, 1, 5, 2, 1, 4, 5, 2, 3, 0, 2, 5, 3,
  ];
  const wedge = makeMesh({
    positions: P,
    triangles: T,
    regionNames: ["w:all"],
  });
  assert.ok(k.check(wedge).ok, k.check(wedge).message);
  const m = k.mirrorJoin(wedge, "m");
  assert.ok(m.check?.ok, m.check?.message ?? "");
});

test("separated touching vertices move by micrometres only", () => {
  const a = box("a", [0, 0, 0], [1, 1, 1]);
  const b = box("b", [1, 1, 0], [2, 2, 1]);
  const u = k.union(a, b, "u");
  // every vertex stays within 0.05 mm of a box corner line
  for (let v = 0; v < u.positions.length / 3; v++)
    for (let c = 0; c < 3; c++) {
      const x = u.positions[v * 3 + c];
      const near = Math.min(...[0, 1, 2].map((g) => Math.abs(x - g)));
      assert.ok(near < 5e-5, `vertex ${v} axis ${c} at ${x}`);
    }
});
