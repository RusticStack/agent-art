// Sprays: a crown of separate small pieces on twigs (no closed mass): the budget is kept and the
// reply says how many sprays were left out, how much of the outline is open from below.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCraft } from "../../../src/core3d/soft/craft.ts";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { createDoc } from "../../../src/core3d/doc/index.ts";
import { refsOf } from "../../../src/core3d/ref/refset.ts";
import { openShare } from "../../../src/core3d/soft/foliage.ts";

const kernel = await MeshKernel.load();
const refs = refsOf(createDoc({ name: "t" }).doc);
const tree = (clump: object, triangles: number) =>
  buildCraft(
    "t",
    {
      bodies: [
        {
          name: "wood",
          kind: "branches",
          spec: {
            branches: [
              {
                name: "trunk",
                path: [
                  [0, 0, 0],
                  [0, 8, 0],
                ],
                radius: [0.3, 0.15],
              },
              ...[0, 1, 2, 3, 4].map((i) => ({
                name: `l${i}`,
                from: "trunk",
                path: [
                  [0, 3 + i, 0],
                  [Math.cos(i * 2.4) * 3, 3.6 + i, Math.sin(i * 2.4) * 3],
                ],
                radius: [0.08, 0.04],
              })),
            ],
            resolution: 0.03,
            facets: { triangles: 600 },
          },
        },
        {
          name: "leaves",
          kind: "foliage",
          spec: { on: "wood", clump, seed: 2, facets: { triangles } },
        },
      ],
      compare: "none",
      walls: false,
    } as never,
    { refs, kernel },
  );

test("sprays are separate open pieces within the budget, with the open share said", () => {
  const r = tree(
    { shape: "spray", size: 1.2, leaves: 6, forks: 2, roll: 2 },
    3000,
  );
  const leaves = r.report.join("\n");
  assert.match(leaves, /sprays on 5 limbs/);
  assert.match(
    leaves,
    /seen from straight below \d+ % of the crown's outline is open/,
  );
  const m = r.mesh;
  const names = m.regions.map((g: any) => g.name);
  assert.ok(names.some((n: string) => n.includes("sheet.spray")));
  assert.ok(names.some((n: string) => n.includes("sheet.tip")));
  let n = 0;
  for (let t = 0; t < m.region.length; t++)
    if (m.regions[m.region[t]].name.startsWith("leaves:")) n++;
  assert.ok(n <= 3000 && n > 1500, `${n} triangles`);
  // a tight budget leaves sprays out evenly and says so
  const small = tree({ shape: "spray", size: 1.2, leaves: 6, forks: 2 }, 400);
  assert.match(
    small.report.join("\n"),
    /more left out evenly to keep the budget of 400 triangles/,
  );
});

test("the open share: a full square is closed, two apart squares leave the gap between open", () => {
  const sq = (x: number) => [x, 0, 0, x + 1, 0, 0, x + 1, 0, 1, x, 0, 1];
  const P = [...sq(0)];
  const T = [0, 1, 2, 0, 2, 3];
  assert.ok(openShare(P, T, [0, 1, 0], 0.1) < 0.02);
  const P2 = [...sq(0), ...sq(2)];
  const T2 = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7];
  const o = openShare(P2, T2, [0, 1, 0], 0.1);
  assert.ok(o > 0.25 && o < 0.4, `${o}`);
});
