// Edge-collapse reduction that keeps a closed surface closed: two lumps joined by a thin neck
// (where a reduction without the link condition pinches) come down to the target, closed, with
// no edge shared by more than two triangles and no triangle turned over.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { cleanData } from "../../../src/core3d/kernel/mesh/solid.ts";
import { checkMesh } from "../../../src/core3d/kernel/mesh/validity.ts";
import { collapseTo } from "../../../src/core3d/soft/collapse.ts";
import { edgesClosed } from "../../../src/core3d/soft/field-body.ts";

const kernel = await MeshKernel.load();
const lib = kernel.lib;

test("two lumps on a thin neck come down to the target and stay closed and clean", () => {
  const d = cleanData(
    lib.data(
      lib.levelSet(
        (p) => {
          const a = 0.5 - Math.hypot(p[0] + 0.7, p[1], p[2]);
          const b = 0.45 - Math.hypot(p[0] - 0.7, p[1] * 1.3, p[2]);
          const neck = 0.08 - Math.hypot(p[1], p[2]);
          const n = Math.abs(p[0]) < 0.8 ? neck : -1;
          return Math.max(a, b, n);
        },
        [-1.4, -0.7, -0.7],
        [1.4, 0.7, 0.7],
        0.03,
      ),
    ),
  );
  const P = Float64Array.from(d.positions);
  assert.ok(edgesClosed(d.triangles));
  const r = collapseTo(P, d.triangles, 300);
  const n = r.triangles.length / 3;
  assert.ok(n <= 300 && n > 150, `${n} triangles`);
  assert.ok(edgesClosed(r.triangles));
  const c = checkMesh({
    positions: r.positions,
    triangles: r.triangles,
    region: new Uint32Array(n),
    regions: [{ name: "t:body", op: "t" }],
    hardEdges: new Uint32Array(0),
  });
  assert.ok(c.ok, c.message);
});
