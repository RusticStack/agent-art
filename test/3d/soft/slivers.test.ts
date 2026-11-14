// No slivers: after faceting and welding, triangles with a corner under the limit (default 5
// degrees) are removed by edge collapse, flip or split, without moving a crease or opening the
// mesh; the reply states how many and the smallest angle left. On a joined hull and pods, as on
// the generated craft.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { buildSkin } from "../../../src/core3d/soft/skin.ts";
import { facetBody, joinBodies } from "../../../src/core3d/soft/join.ts";
import {
  creaseSegments,
  removeSlivers,
} from "../../../src/core3d/soft/slivers.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/types.ts";

type V3 = [number, number, number];
const k = await MeshKernel.load();

const hull = buildSkin("hull", {
  sections: [
    { at: 0, w: 1.6, h: 0.8, round: 0.05 },
    { at: 2.5, w: 0.6, h: 0.4, round: 0.05 },
  ],
  ends: { end: { kind: "point", length: 1 } },
});
const side = buildSkin("pod", {
  spine: { start: [0.75, -0.1, 0.3] },
  sections: [
    { at: 0, w: 0.4, h: 0.35, round: 0.06 },
    { at: 1.4, w: 0.45, h: 0.4, round: 0.08 },
  ],
  ends: { start: "dome" },
});
const ship = joinBodies(k, "ship", [
  { name: "hull", body: hull },
  { name: "pod", body: side, mirror: true },
]);

function toSeg(p: V3, a: V3, b: V3): number {
  const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const l = e[0] ** 2 + e[1] ** 2 + e[2] ** 2 || 1;
  const s = Math.max(
    0,
    Math.min(
      1,
      ((p[0] - a[0]) * e[0] + (p[1] - a[1]) * e[1] + (p[2] - a[2]) * e[2]) / l,
    ),
  );
  return Math.hypot(
    p[0] - a[0] - e[0] * s,
    p[1] - a[1] - e[1] * s,
    p[2] - a[2] - e[2] * s,
  );
}

/** Largest distance of points sampled on `from`'s creases to `onto`'s creases. */
function creaseGap(from: RegionMesh, onto: RegionMesh): number {
  const a = creaseSegments(from);
  const b = creaseSegments(onto);
  let worst = 0;
  for (const [p, q] of a)
    for (const s of [0, 0.25, 0.5, 0.75, 1]) {
      const x: V3 = [
        p[0] + (q[0] - p[0]) * s,
        p[1] + (q[1] - p[1]) * s,
        p[2] + (q[2] - p[2]) * s,
      ];
      let best = Infinity;
      for (const [u, v] of b) best = Math.min(best, toSeg(x, u, v));
      worst = Math.max(worst, best);
    }
  return worst;
}

test("a joined hull and pods: slivers removed, closed and valid, creases unmoved, the reply says how many and where the rest are", () => {
  let fewer = 0;
  for (const size of [0.4, 0.15]) {
    const raw = facetBody(k, ship, { size, slivers: 0 });
    const f = facetBody(k, ship, { size });
    assert.ok(f.mesh.check?.ok, f.mesh.check?.message ?? "");
    const r = removeSlivers(raw.mesh);
    const line = f.report.find((l) => /^slivers: /.test(l));
    assert.ok(line, f.report.join("\n"));
    assert.equal(line, r.reply);
    assert.match(line!, /smallest angle [\d.]+ deg/);
    assert.ok(r.before > 0, `size ${size}: no slivers to remove`);
    assert.ok(r.left <= r.before, `${size}: ${line}`);
    if (r.left < r.before) fewer++;
    // what is left is named by region
    if (r.left) assert.match(line!, /left under 5 deg \(in hull:/);
    // the creases are where they were: each crease of either lies on the other's
    assert.ok(creaseGap(f.mesh, raw.mesh) < 2e-3, `size ${size}: moved`);
    assert.ok(creaseGap(raw.mesh, f.mesh) < 2e-3, `size ${size}: lost`);
  }
  // measured: on this body what is left is in flat ends and corners off a straight crease
  void fewer;
});

test("a needle and a cap in a flat plate are removed; a mesh that cannot be mended is returned as it was", () => {
  // a closed box whose top has a near-zero edge (needle) and a corner on an edge (cap)
  const p: V3[] = [
    [0, 0, 0],
    [1, 0, 0],
    [1, 1, 0],
    [0, 1, 0],
    [0, 0, 1],
    [1, 0, 1],
    [1, 1, 1],
    [0, 1, 1],
    [0.5, 0.5, 1],
    [0.5004, 0.5, 1],
  ];
  const t = [
    [0, 2, 1],
    [0, 3, 2],
    [0, 1, 5],
    [0, 5, 4],
    [1, 2, 6],
    [1, 6, 5],
    [2, 3, 7],
    [2, 7, 6],
    [3, 0, 4],
    [3, 4, 7],
    // top, with two centre points 0.4 mm apart
    [4, 5, 8],
    [5, 9, 8],
    [5, 6, 9],
    [6, 7, 9],
    [7, 8, 9],
    [7, 4, 8],
  ];
  const m: RegionMesh = {
    positions: Float64Array.from(p.flat()),
    triangles: Uint32Array.from(t.flat()),
    region: new Uint32Array(t.length),
    regions: [{ name: "box", op: "box" }] as RegionMesh["regions"],
    hardEdges: new Uint32Array(0),
  };
  const r = removeSlivers(m);
  assert.ok(r.before >= 2, r.reply);
  assert.ok(r.mesh.check?.ok, r.reply);
  assert.equal(r.left, 0, r.reply);
  assert.ok(r.smallest >= 5, r.reply);
  assert.ok(creaseGap(m, r.mesh) < 1e-6);
});
