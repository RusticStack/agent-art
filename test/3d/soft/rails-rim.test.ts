// A thin flush rim round a mouth: one ring of faces in the end face's plane, in its own material,
// with no step (it replaces a proud lip), on a six-sided mouth with a raked and swept face.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildRails, type RailsSpec } from "../../../src/core3d/soft/rails.ts";
import type { Vec3 } from "../../../src/core3d/kernel/mesh/types.ts";
import { loopPlane } from "../../../src/core3d/soft/rails-ends.ts";

const HEX: [string, number, number][] = [
  ["in_top", 0.3, 0.3],
  ["out_top", 0.9, 0.3],
  ["out_up", 1.15, 0.05],
  ["out_low", 1.15, -0.35],
  ["out_bot", 0.95, -0.5],
  ["in_bot", 0.2, -0.5],
  ["in_low", 0.05, -0.3],
  ["in_up", 0.05, 0.05],
];
const pod = (front: object): RailsSpec => ({
  mirror: false,
  rails: HEX.map(([name, x, y]) => ({
    name,
    points: [-1, 0, 1, 1.6].map((z) => [x, y, z] as Vec3),
  })),
  stations: [-1, 0, 1, 1.6],
  material: "silver",
  materials: { brass: "brass" as never },
  ends: {
    front: {
      kind: "flat",
      rake: 45,
      sweep: 8,
      inset: 0.05,
      recess: 0.3,
      ...front,
    } as never,
  },
});

test("a flush rim on a raked six-sided mouth: one ring of faces in the face's plane, its own material, no step; valid", () => {
  const b = buildRails(
    "pod",
    pod({
      rim: { width: 0.02, flush: true, material: "brass" },
      lip: { proud: 0.03, sides: ["top"] },
    }),
  );
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  const rep = b.report.join("\n");
  assert.match(
    rep,
    /front mouth framed by a flush rim 0.02 m wide, level with the face, in brass \(paint part "flush"\)/,
  );
  assert.match(rep, /front lip left out: the flush rim is level with the face/);
  // the rim's triangles: one ring (two a side of the eight-sided loop), all in brass
  const P = b.mesh.positions;
  const brass: number[] = [];
  b.mesh.region.forEach((r, t) => {
    if (b.mesh.regions[r].name.endsWith("~brass")) brass.push(t);
  });
  assert.equal(brass.length, 2 * HEX.length);
  // every rim point lies in the end face's plane (no step)
  const pts: Vec3[] = [];
  for (const t of brass)
    for (let k = 0; k < 3; k++) {
      const v = b.mesh.triangles[3 * t + k];
      pts.push([P[3 * v], P[3 * v + 1], P[3 * v + 2]]);
    }
  const end = HEX.map(([n]) => b.rails.at(n, 1.6)!);
  const pl = loopPlane(end, [0, 0, 1]);
  for (const p of pts) {
    const d =
      (p[0] - pl.c[0]) * pl.n[0] +
      (p[1] - pl.c[1]) * pl.n[1] +
      (p[2] - pl.c[2]) * pl.n[2];
    assert.ok(Math.abs(d) < 1e-9, `off the face by ${d}`);
  }
});

test("a rim wider than the face round the mouth, or a rim with no inset, is refused with the fix", () => {
  assert.throws(
    () => buildRails("pod", pod({ rim: { width: 0.06, flush: true } })),
    /the front rim is 0.06 m wide, but the face round the mouth is only 0.05 m/,
  );
  assert.throws(
    () =>
      buildRails(
        "pod",
        pod({ inset: undefined, recess: undefined, rim: { width: 0.02 } }),
      ),
    /has a rim but no inset/,
  );
});
