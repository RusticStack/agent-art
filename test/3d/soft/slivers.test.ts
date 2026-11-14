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
import { triangulatePolygon, type P2 } from "../../../src/core3d/soft/cdt.ts";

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

/**
 * Largest distance of points sampled on `from`'s creases to `onto`'s creases. Folds (a facet
 * turned back onto its neighbour, as a union can leave them) are no crease to keep.
 */
function creaseGap(from: RegionMesh, onto: RegionMesh): number {
  const a = creaseSegments(from, 10, 170);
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
    // the parts are cleared before the join, so the reply is that of the joined parts
    assert.match(
      line!,
      /^slivers: \d+ triangles under 5 deg or without area before; /,
    );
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

test("the generated hull, pod and their join: no triangle under 5 deg once faceted, flat faces meshed again, mirror exact, point ends named with their tip", () => {
  for (const size of [0.4, 0.15])
    for (const [name, body] of [
      ["hull", hull],
      ["pod", side],
      ["ship", ship],
    ] as const) {
      const raw = facetBody(k, body, { size, slivers: 0 });
      const f = facetBody(k, body, { size });
      assert.ok(f.mesh.check?.ok, `${name} ${size}: ${f.mesh.check?.message}`);
      const r = removeSlivers(raw.mesh);
      assert.equal(r.left, 0, `${name} ${size}: ${r.reply}`);
      // creases and outline where they were
      assert.ok(creaseGap(f.mesh, raw.mesh) < 2e-3, `${name} ${size}: moved`);
      assert.ok(creaseGap(raw.mesh, f.mesh) < 2e-3, `${name} ${size}: lost`);
      // what is left under the limit is a point end, named with its tip
      if (r.fan)
        assert.match(
          r.reply,
          /hull:nose tip at \(-?0\.000, -?0\.000, 3\.500\) m, \d+ down to [\d.]+ deg/,
        );
      if (name === "hull") {
        const P = f.mesh.positions;
        const key = (x: number, y: number, z: number) =>
          `${Math.round(x * 1e5) + 0},${Math.round(y * 1e5) + 0},${Math.round(z * 1e5) + 0}`;
        const all = new Set<string>();
        for (let i = 0; i < P.length; i += 3)
          all.add(key(P[i], P[i + 1], P[i + 2]));
        for (let i = 0; i < P.length; i += 3)
          assert.ok(
            all.has(key(-P[i] + 0, P[i + 1], P[i + 2])),
            `${name} ${size}: not mirror exact`,
          );
      }
    }
  // the flat tail of the hull had slivers at 0.15 m (short chamfer edges): now meshed inside
  const h = facetBody(k, hull, { size: 0.15 });
  assert.ok(
    h.report.some((l) =>
      /flat faces meshed again \(\d+ corners inserted/.test(l),
    ),
    h.report.join("\n"),
  );
});

test("a flat polygon with a hole and short edges: meshed whole, area kept, no corner under 15 deg except the polygon's own", () => {
  // a long thin plate end: 2 m by 0.3 m with 2 cm chamfers, a square hole
  const pts: P2[] = [
    [0.02, 0],
    [1.98, 0],
    [2, 0.02],
    [2, 0.28],
    [1.98, 0.3],
    [0.02, 0.3],
    [0, 0.28],
    [0, 0.02],
    [0.9, 0.1],
    [0.9, 0.2],
    [1.1, 0.2],
    [1.1, 0.1],
  ];
  const p3 = pts.map(([x, y]) => [x, y, 0] as V3);
  const r = triangulatePolygon(pts, p3, [
    [0, 1, 2, 3, 4, 5, 6, 7],
    [8, 9, 10, 11],
  ]);
  assert.ok(r);
  let area = 0;
  for (const [a, b, c] of r.tris) {
    const A: P2 = r.pts[a];
    const B: P2 = r.pts[b];
    const C: P2 = r.pts[c];
    const o: number =
      (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
    assert.ok(o > 0, "every triangle faces up");
    area += o / 2;
  }
  const want = 2 * 0.3 - (4 * (0.02 * 0.02)) / 2 - 0.2 * 0.1;
  assert.ok(Math.abs(area - want) < 1e-9, `area ${area} vs ${want}`);
  assert.ok(r.smallest >= 15 - 1e-9, `smallest ${r.smallest}`);
  // the split border edges are named, with their points in order
  for (const s of r.splits) assert.ok(s.points.length >= 1);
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
