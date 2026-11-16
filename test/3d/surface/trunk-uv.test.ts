// Trunk UVs: v is the height in metres, u the length along each level cut's outline, so a radial
// fin takes the bark at its true size; the reply gives a stretch figure per region.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCraft } from "../../../src/core3d/soft/craft.ts";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { createDoc } from "../../../src/core3d/doc/index.ts";
import { refsOf } from "../../../src/core3d/ref/refset.ts";
import { trunkUVs, stretchOf } from "../../../src/core3d/surface/trunk-uv.ts";
import { tilingUVs } from "../../../src/core3d/backends/tiling.ts";

const kernel = await MeshKernel.load();
const refs = refsOf(createDoc({ name: "t" }).doc);
const m = buildCraft(
  "t",
  {
    bodies: [
      {
        name: "tree",
        kind: "branches",
        spec: {
          branches: [
            {
              name: "trunk",
              path: [
                [0, -0.3, 0],
                [0, 4, 0],
                [0, 10, 0],
              ],
              radius: [1.2, 0.9, 0.6],
            },
            ...[0, 1, 2].map((i) => ({
              name: `root${i + 1}`,
              from: "trunk",
              path: [
                [Math.cos(i * 2.1) * 0.9, 0.8, Math.sin(i * 2.1) * 0.9],
                [Math.cos(i * 2.1) * 2.5, -0.3, Math.sin(i * 2.1) * 2.5],
              ],
              radius: [0.3, 0.15],
              flange: { top: 3, thickness: 0.3, reach: 2, sweep: 2 },
            })),
          ],
          ground: { y: 0, depth: 0.2 },
          resolution: 0.06,
          facets: { triangles: 3000 },
        },
      },
    ],
    compare: "none",
    walls: false,
  } as never,
  { refs, kernel },
).mesh;

test("trunk UVs: flanges keep near true metres where a cylinder projection squeezes them", () => {
  const r = trunkUVs(m, { metres: 1, seamDeg: 30 });
  assert.match(r.words, /tiling UVs in metres \(trunk\)/);
  assert.match(r.words, /stretch by region/);
  const own = stretchOf(m, r.uv, 1);
  const cyl = stretchOf(
    m,
    tilingUVs(m, {
      metres: 1,
      lines: [
        {
          path: [
            [0, -0.3, 0],
            [0, 10, 0],
          ],
          radius: [1.2, 0.6],
        },
      ],
    }).uv,
    1,
  );
  const fl = (st: typeof own) => st.filter((x) => /flange/.test(x.name));
  assert.ok(fl(own).length > 0);
  for (const f of fl(own)) {
    const c = fl(cyl).find((x) => x.name === f.name)!;
    assert.ok(f.over < c.over, `${f.name}: ${f.over} vs cylinder ${c.over}`);
    assert.ok(f.scale > 0.8 && f.scale < 1.25, `${f.name} scale ${f.scale}`);
  }
});
test("trunk UVs as charts: fins flat in their radial planes, the trunk round its axis, near true metres", () => {
  const r = trunkUVs(m, {
    metres: 1,
    charts: {
      axis: {
        path: [
          [0, -0.3, 0],
          [0, 4, 0],
          [0, 10, 0],
        ],
        radius: [1.2, 0.9, 0.6],
      },
      fins: (n) => /flange/.test(n),
    },
  });
  assert.match(r.words, /charts/);
  const st = stretchOf(m, r.uv, 1);
  for (const f of st.filter((x) => /flange/.test(x.name)))
    assert.ok(
      f.over < 0.35 && f.scale > 0.85 && f.scale < 1.2,
      `${f.name}: ${JSON.stringify(f)}`,
    );
});
