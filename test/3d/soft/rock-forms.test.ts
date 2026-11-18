// Rock forms cut by flat planes (slab, boulder, shard, split) and a ground skirt carried straight
// down: a wide low dome meets the cut at a steep edge, with no thin slivers at its rim.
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
const body = (spec: object) => ({
  name: "b",
  kind: "branches",
  spec: {
    branches: [
      {
        name: "body",
        path: [
          [-0.4, 0.3, 0],
          [0.4, 0.35, 0.1],
        ],
        radius: [0.45, 0.4],
      },
    ],
    resolution: 0.02,
    facets: { triangles: 400 },
    ...spec,
  },
});
const P = (m: any) => m.positions as ArrayLike<number>;
function extent(m: any) {
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P(m).length; i += 3)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], P(m)[i + k]);
      hi[k] = Math.max(hi[k], P(m)[i + k]);
    }
  return hi.map((h, k) => h - lo[k]);
}
/** The smallest angle of any triangle, degrees. */
function minAngle(m: any) {
  let worst = 180;
  const T = m.triangles;
  for (let f = 0; f < T.length; f += 3)
    for (let k = 0; k < 3; k++) {
      const a = T[f + k],
        b = T[f + ((k + 1) % 3)],
        c = T[f + ((k + 2) % 3)];
      const u = [0, 1, 2].map((j) => P(m)[b * 3 + j] - P(m)[a * 3 + j]);
      const v = [0, 1, 2].map((j) => P(m)[c * 3 + j] - P(m)[a * 3 + j]);
      const d = u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
      const l = Math.hypot(...u) * Math.hypot(...v);
      if (l > 0)
        worst = Math.min(
          worst,
          (Math.acos(Math.max(-1, Math.min(1, d / l))) * 180) / Math.PI,
        );
    }
  return worst;
}

test("rock forms differ: a slab is flat, a shard is tall for its width, a split has a crack, each closed and said", () => {
  const out: Record<string, number[]> = {};
  for (const form of ["boulder", "slab", "shard", "split"]) {
    const r = craft([
      body({ rock: { form, seed: 3 }, ground: { y: 0, depth: 0.1 } }),
    ]);
    assert.ok(r.mesh.check?.ok, `${form}: ${r.mesh.check?.message}`);
    assert.match(
      r.report.join("\n"),
      new RegExp(`rock ${form}: \\d+ flat cut`),
    );
    out[form] = extent(r.mesh);
  }
  const ratio = (e: number[]) => e[1] / Math.max(e[0], e[2]);
  assert.ok(
    ratio(out.slab) < ratio(out.boulder) * 0.8,
    `slab ${out.slab} boulder ${out.boulder}`,
  );
  assert.ok(ratio(out.shard) > ratio(out.slab), `shard ${out.shard}`);
  assert.throws(
    () => craft([body({ rock: { form: "cube" } })]),
    /rock\.form must be one of/,
  );
});

test("a wide low dome with the skirt carried down meets the ground cut without slivers", () => {
  const dome = (skirt?: string) =>
    craft([
      {
        name: "d",
        kind: "branches",
        spec: {
          branches: [
            {
              name: "body",
              path: [
                [-0.1, -0.5, 0],
                [0.1, -0.51, 0.02],
              ],
              radius: [0.75, 0.72],
            },
          ],
          ground: { y: -0.1, depth: 0.05, ...(skirt ? { skirt } : {}) },
          facets: { triangles: 200 },
        },
      },
    ]).mesh;
  const wall = dome("wall");
  assert.ok(wall.check?.ok, wall.check?.message ?? "");
  assert.ok(
    minAngle(wall) > minAngle(dome()),
    `${minAngle(wall)} vs ${minAngle(dome())}`,
  );
  assert.ok(minAngle(wall) > 4, `smallest angle ${minAngle(wall)}`);
});
