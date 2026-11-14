// Edge refinement: no edge longer than asked, the surface and the volume unchanged, regions kept.
import { test } from "node:test";
import assert from "node:assert/strict";
import { refineEdges } from "../../../src/core3d/kernel/mesh/refine.ts";
import { makeMesh } from "../../../src/core3d/kernel/mesh/types.ts";

function box(): ReturnType<typeof makeMesh> {
  const p = [
    [0, 0, 0],
    [2, 0, 0],
    [2, 1, 0],
    [0, 1, 0],
    [0, 0, 3],
    [2, 0, 3],
    [2, 1, 3],
    [0, 1, 3],
  ];
  const q = [
    [0, 3, 2, 1],
    [4, 5, 6, 7],
    [0, 1, 5, 4],
    [2, 3, 7, 6],
    [1, 2, 6, 5],
    [0, 4, 7, 3],
  ];
  const tri: number[] = [];
  const reg: number[] = [];
  q.forEach(([a, b, c, d], i) => {
    tri.push(a, b, c, a, c, d);
    reg.push(i, i);
  });
  return makeMesh({
    positions: p.flat(),
    triangles: tri,
    region: reg,
    regionNames: q.map((_, i) => `box:f${i}`),
  });
}

function volume(P: ArrayLike<number>, T: ArrayLike<number>): number {
  let v = 0;
  for (let t = 0; t < T.length; t += 3) {
    const [a, b, c] = [T[t] * 3, T[t + 1] * 3, T[t + 2] * 3];
    v +=
      (P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) -
        P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) +
        P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c])) /
      6;
  }
  return v;
}

test("refineEdges: every edge under the length, closed and valid, same volume and regions", () => {
  const m = box();
  const r = refineEdges(m, 0.4);
  assert.ok(r.mesh.check?.ok, r.mesh.check?.message ?? "");
  assert.ok(r.report.longest <= 0.4 + 1e-9, `${r.report.longest}`);
  assert.ok(Math.abs(volume(r.mesh.positions, r.mesh.triangles) - 6) < 1e-9);
  assert.equal(r.mesh.regions.length, 6);
  // every new vertex lies on the box's surface
  const P = r.mesh.positions;
  for (let i = 0; i < P.length; i += 3) {
    const onFace =
      [0, 2].includes(P[i]) ||
      [0, 1].includes(P[i + 1]) ||
      [0, 3].includes(P[i + 2]);
    assert.ok(onFace, `${P[i]}, ${P[i + 1]}, ${P[i + 2]}`);
  }
});
