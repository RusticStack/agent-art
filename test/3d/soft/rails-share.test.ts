// Bodies joined along a shared rail, no boolean and no seam: the generated rails hull with two box
// pods (one stated, its mirror made with the hull) sharing its edge and chine rails over the middle
// third. One closed valid piece, no sliver, no duplicate vertex; the shared rail a sharp or soft
// fold as stated; the stations of both over the stretch; a notch where the stretch ends.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRailsGroup } from "../../../src/core3d/soft/rails.ts";
import { buildCraft } from "../../../src/core3d/soft/craft.ts";
import { createDoc } from "../../../src/core3d/doc/index.ts";
import { refsOf } from "../../../src/core3d/ref/refset.ts";
import { faceAngles } from "../../../src/core3d/kernel/mesh/face-angles.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import { hullSpec, podSpec } from "./railshull.ts";

const usedUnique = (m: RegionMesh) => {
  const used = new Set(m.triangles);
  const seen = new Set<string>();
  for (const v of used) {
    const k = `${m.positions[v * 3]},${m.positions[v * 3 + 1]},${m.positions[v * 3 + 2]}`;
    if (seen.has(k)) return false;
    seen.add(k);
  }
  return true;
};
const edgeSet = (pairs: ArrayLike<number>) => {
  const s = new Set<string>();
  for (let i = 0; i < pairs.length; i += 2) {
    const a = pairs[i];
    const b = pairs[i + 1];
    s.add(a < b ? `${a},${b}` : `${b},${a}`);
  }
  return s;
};

test("two pods sharing the hull's edge rail over the middle third: one closed valid piece", () => {
  // the hull's stations every 1 m, the pod's at -3 and 3 and the stretch ends: both get both
  const pod = {
    ...podSpec(-1.5, 1.5),
    stations: [-3, -2.25, -1.5, 0.5, 1.5, 2.25, 3],
  };
  const g = buildRailsGroup([
    { op: "hull", spec: hullSpec() },
    { op: "pod", spec: pod },
  ]);
  const m = g.mesh;
  assert.ok(m.check?.ok, m.check?.message ?? "");
  assert.equal(m.check?.pieces, 1);
  assert.ok(usedUnique(m), "a duplicate vertex");
  // no sliver anywhere
  const fa = faceAngles(m.positions, m.triangles);
  assert.ok(fa.least >= 10, `least ${fa.least} at ${fa.at}`);
  const words = g.words.join("\n");
  assert.match(
    words,
    /shares: pod's first rail is hull's edge and its last hull's chine over z -1.5 to 1.5 .*stations added: hull z -1.5, 0.5, 1.5, pod z -1, 0, 1/,
  );
  // the shared rail is the same vertices in both bodies over the stretch
  const hull = g.bodies[0].rails;
  const p = g.bodies[1].rails;
  for (const z of [-1.5, -1, 0, 0.5, 1, 1.5]) {
    assert.deepEqual(p.at("inner", z), hull.at("edge", z));
    assert.deepEqual(p.at("inner_low", z), hull.at("chine", z));
  }
  // outside the stretch the pod keeps its own rails: a notch between it and the hull
  assert.notDeepEqual(p.at("inner", 3), hull.at("edge", 3));
  assert.match(g.bodies[0].report[0], /hull: 7 rails, 12 stations/);
  assert.match(g.bodies[1].report[0], /left out where it shares a rail/);
  // the shared rail is a sharp fold: its edges are hard
  const hard = edgeSet(m.hardEdges);
  const P = m.positions;
  const find = (q: number[]) => {
    for (let v = 0; v < P.length / 3; v++)
      if (P[v * 3] === q[0] && P[v * 3 + 1] === q[1] && P[v * 3 + 2] === q[2])
        return v;
    return -1;
  };
  const a = find(hull.at("edge", 0)!);
  const b = find(hull.at("edge", 0.5)!);
  assert.ok(hard.has(a < b ? `${a},${b}` : `${b},${a}`));
});

test("the shared rail as a soft fold, and the same through a craft document", () => {
  const h = hullSpec();
  h.rails = h.rails.map((r) =>
    r.name === "edge" ? { ...r, fold: "soft" as const } : r,
  );
  const g = buildRailsGroup([
    { op: "hull", spec: h },
    { op: "pod", spec: podSpec() },
  ]);
  assert.ok(g.mesh.check?.ok, g.mesh.check?.message ?? "");
  const hard = edgeSet(g.mesh.hardEdges);
  const soft = edgeSet(g.bodies[0].rails.soft);
  assert.ok(soft.size > 0);
  for (const e of soft) assert.ok(!hard.has(e));
  // in a craft: the pod is built with the hull, one piece, its reply kept
  const refs = refsOf(createDoc({ name: "rails" }).doc);
  const r = buildCraft(
    "craft",
    {
      bodies: [
        { name: "hull", kind: "rails", spec: hullSpec() as never },
        { name: "pod", kind: "rails", spec: podSpec() as never },
      ],
      compare: "none",
    },
    { refs },
  );
  assert.ok(r.mesh.check?.ok, r.mesh.check?.message ?? "");
  assert.equal(r.mesh.triangles.length, g.mesh.triangles.length);
  const text = r.report.join("\n");
  assert.match(text, /hull: shares: pod's first rail is hull's edge/);
  assert.match(text, /its triangles are in hull's piece/);
});
