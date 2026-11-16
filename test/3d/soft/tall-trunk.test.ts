// A tall trunk as one body: a grid fine at the foot and coarse up the column gives one closed
// surface with no ring where the steps change; a skirt drawn in under the ground shows nothing
// past the footprint at ground level.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCraft } from "../../../src/core3d/soft/craft.ts";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { createDoc } from "../../../src/core3d/doc/index.ts";
import { refsOf } from "../../../src/core3d/ref/refset.ts";

const kernel = await MeshKernel.load();
const refs = refsOf(createDoc({ name: "t" }).doc);
const craft = (bodies: object[]) =>
  buildCraft("t", { bodies, compare: "none", walls: false } as never, {
    refs,
    kernel,
  });

const trunk = (extra: object) => ({
  name: "tree",
  kind: "branches",
  spec: {
    branches: [
      {
        name: "trunk",
        path: [
          [0, -0.3, 0],
          [0, 3, 0],
          [0, 12, 0],
          [0, 30, 0],
        ],
        radius: [1.6, 1.2, 1.0, 0.6],
      },
      {
        name: "root1",
        from: "trunk",
        path: [
          [1, 0.8, 0],
          [2.4, 0.2, 0],
          [3.4, -0.4, 0],
        ],
        radius: [0.45, 0.3, 0.18],
        blend: 0.3,
      },
    ],
    resolution: 0.1,
    facets: false,
    ...extra,
  },
});

/** Largest distance from the y axis of the vertices between two heights. */
function reach(m: any, y0: number, y1: number) {
  let r = 0;
  for (let i = 0; i < m.positions.length; i += 3) {
    const y = m.positions[i + 1];
    if (y >= y0 && y < y1)
      r = Math.max(r, Math.hypot(m.positions[i], m.positions[i + 2]));
  }
  return r;
}

test("a grid fine at the foot and coarse up the column: one closed surface, no ring where the steps change", () => {
  const r = craft([
    trunk({
      ground: { y: 0, depth: 0.2 },
      grid: {
        steps: [
          [0, 0.1],
          [5, 0.1],
          [12, 0.5],
          [30, 0.6],
        ],
      },
    }),
  ]);
  const m = r.mesh;
  assert.ok(m.check?.ok, m.check?.message ?? "");
  assert.equal(m.check?.pieces ?? 1, 1);
  const head = r.report.join("\n");
  assert.match(
    head,
    /along y 0\.1 m at 0 m, 0\.1 m at 5 m, 0\.5 m at 12 m, 0\.6 m at 30 m \(one grid, one surface\)/,
  );
  // the column's radius changes smoothly through the change of step (no band, no ring)
  let prev = reach(m, 4, 5);
  for (let y = 5; y < 14; y += 1) {
    const now = reach(m, y, y + 1);
    assert.ok(
      Math.abs(now - prev) < 0.12,
      `radius ${prev} to ${now} at ${y} m`,
    );
    prev = now;
  }
  // coarse up the column: far fewer triangles than the foot's step everywhere would give
  const fine = craft([trunk({ ground: { y: 0, depth: 0.2 } })]).mesh;
  assert.ok(m.triangles.length < fine.triangles.length * 0.6);
});

test("a skirt drawn in under the ground shows nothing past the footprint at ground level", () => {
  const m = craft([trunk({ ground: { y: 0, depth: 0.3, skirt: "in" } })]).mesh;
  assert.ok(m.check?.ok, m.check?.message ?? "");
  const atGround = reach(m, 0, 0.05);
  const below = reach(m, -1, -0.02);
  assert.ok(
    below < atGround,
    `under the ground ${below} m, at it ${atGround} m`,
  );
});
