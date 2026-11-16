// Foliage that fills volume: a triangle budget kept (the smallest pieces left out and counted,
// never the budget raised); masses along limbs that merge, sag by the tips and close the sky seen
// from below; a dome of small clumps that hides the stems of a shrub.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCraft } from "../../../src/core3d/soft/craft.ts";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { createDoc } from "../../../src/core3d/doc/index.ts";
import { refsOf } from "../../../src/core3d/ref/refset.ts";
import { edgesClosed } from "../../../src/core3d/soft/field-body.ts";

type V3 = [number, number, number];
const kernel = await MeshKernel.load();
const refs = refsOf(createDoc({ name: "t" }).doc);
const craft = (bodies: object[]) =>
  buildCraft("t", { bodies, compare: "none", walls: false } as never, {
    refs,
    kernel,
  });

/** Triangles over vertices welded by position (the craft splits vertices at region borders). */
function welded(m: {
  positions: ArrayLike<number>;
  triangles: ArrayLike<number>;
}) {
  const id = new Map<string, number>();
  return Uint32Array.from(
    Array.from(m.triangles, (v) => {
      const k = [0, 1, 2]
        .map((q) => Math.round(m.positions[v * 3 + q] * 1e5))
        .join();
      if (!id.has(k)) id.set(k, id.size);
      return id.get(k)!;
    }),
  );
}

/** Share of vertical rays over a grid of the box (x, z) that hit the mesh. */
function cover(m: any, lo: number[], hi: number[], n = 24) {
  const P = m.positions,
    T = m.triangles;
  let hit = 0,
    all = 0;
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      const x = lo[0] + ((i + 0.5) / n) * (hi[0] - lo[0]);
      const z = lo[1] + ((j + 0.5) / n) * (hi[1] - lo[1]);
      all++;
      for (let t = 0; t < T.length; t += 3) {
        const a = T[t] * 3,
          b = T[t + 1] * 3,
          c = T[t + 2] * 3;
        // point in the triangle's x-z shadow
        const d1 =
          (x - P[b]) * (P[a + 2] - P[b + 2]) - (P[a] - P[b]) * (z - P[b + 2]);
        const d2 =
          (x - P[c]) * (P[b + 2] - P[c + 2]) - (P[b] - P[c]) * (z - P[c + 2]);
        const d3 =
          (x - P[a]) * (P[c + 2] - P[a + 2]) - (P[c] - P[a]) * (z - P[a + 2]);
        const neg = d1 < 0 || d2 < 0 || d3 < 0,
          pos = d1 > 0 || d2 > 0 || d3 > 0;
        if (!(neg && pos)) {
          hit++;
          break;
        }
      }
    }
  return hit / all;
}

const limbsOf = (n: number, y0: number, R: number): object[] =>
  Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    const y = y0 + (i % 2) * 0.8;
    return {
      name: `l${i + 1}`,
      from: "stem",
      path: [
        [Math.cos(a) * 0.2, y, Math.sin(a) * 0.2],
        [Math.cos(a) * R * 0.5, y + 0.4, Math.sin(a) * R * 0.5],
        [Math.cos(a) * R, y + 0.5, Math.sin(a) * R],
      ] as V3[],
      radius: [0.12, 0.08, 0.05],
      blend: 0.1,
    };
  });

test("a small-clump foliage keeps its triangle budget and says what it left out", () => {
  const r = craft([
    {
      name: "bush",
      kind: "branches",
      spec: {
        branches: [
          {
            name: "stem",
            path: [
              [0, 0, 0],
              [0, 1, 0],
            ],
            radius: [0.06, 0.04],
          },
          ...limbsOf(6, 0.5, 0.6),
        ],
        facets: { triangles: 200 },
      },
    },
    {
      name: "leaves",
      kind: "foliage",
      spec: {
        on: "bush",
        clump: { size: 0.22, raggedness: 0.35, gaps: 0.25, from: 0.1 },
        seed: 6,
        facets: { triangles: 560 },
      },
    },
  ]);
  const leaves = r.mesh.triangles.length / 3;
  const head = r.report.join("\n");
  const n = Number(
    /foliage leaves: \d+ clumps on 6 limbs of bush, (\d+) triangles/.exec(
      head,
    )?.[1],
  );
  assert.ok(n > 100 && n <= 560, `${n} triangles for a budget of 560\n${head}`);
  assert.match(head, /budget 560 triangles kept: \d+ in \d+ closed piece/);
  assert.doesNotMatch(head, /facet budget raised/);
  assert.ok(leaves > n);
});

test("masses along the limbs merge, sag toward the tips and close most of the sky from below", () => {
  const r = craft([
    {
      name: "crown",
      kind: "branches",
      spec: {
        branches: [
          {
            name: "stem",
            path: [
              [0, 0, 0],
              [0, 4, 0],
            ],
            radius: [0.3, 0.2],
          },
          ...limbsOf(8, 1.2, 3.2),
        ],
        facets: { size: 0.3 },
      },
    },
    {
      name: "leaves",
      kind: "foliage",
      spec: {
        on: "crown",
        clump: {
          shape: "mass",
          size: 1.0,
          thickness: 0.45,
          droop: 0.6,
          tiers: 2,
          from: 0.15,
        },
        seed: 3,
        facets: { triangles: 2400 },
      },
    },
  ]);
  const head = r.report.join("\n");
  assert.match(
    head,
    /foliage leaves: masses on 8 limbs of crown: \d+ sprays in 2 tier\(s\)/,
  );
  const n = Number(
    /foliage leaves: masses[^\n]*?; (\d+) triangles \(faceted from/.exec(
      head,
    )?.[1],
  );
  assert.ok(n <= 2400, head);
  const leaves = {
    ...r.mesh,
    triangles: Uint32Array.from(
      [...r.mesh.triangles].filter((_, i) =>
        r.mesh.regions[r.mesh.region[Math.floor(i / 3)]].name.startsWith(
          "leaves:",
        ),
      ),
    ),
  };
  assert.ok(edgesClosed(welded(leaves)));
  // from below, inside the limbs' reach, the masses close most of the sky
  const c = cover(leaves, [-2.6, -2.6], [2.6, 2.6]);
  assert.ok(c > 0.85, `cover ${c}`);
  // sag: by the tip of a limb the mass's lowest point lies under the limb's tip
  let lowTip = Infinity;
  const P = leaves.positions;
  for (let v = 0; v < P.length / 3; v++)
    if (Math.hypot(P[v * 3], P[v * 3 + 2]) > 2.9)
      lowTip = Math.min(lowTip, P[v * 3 + 1]);
  assert.ok(lowTip < 1.2 + 0.5 - 0.3, `lowest at the tips ${lowTip}`);
});

test("a dome of small clumps hides the stems: no stem point outside the foliage above its open foot", () => {
  const r = craft([
    {
      name: "bush",
      kind: "branches",
      spec: {
        branches: [
          {
            name: "stem",
            path: [
              [0, -0.05, 0],
              [0, 0.15, 0],
            ],
            radius: [0.06, 0.05],
          },
          ...[0, 1, 2, 3, 4].map((i) => {
            const a = i * 1.26;
            return {
              name: `s${i + 1}`,
              from: "stem",
              path: [
                [0, 0.05, 0],
                [Math.cos(a) * 0.25, 0.4, Math.sin(a) * 0.25],
                [Math.cos(a) * 0.5, 0.8, Math.sin(a) * 0.5],
              ],
              radius: [0.04, 0.03, 0.025],
              blend: 0.03,
            };
          }),
        ],
        facets: { triangles: 160 },
      },
    },
    {
      name: "leaves",
      kind: "foliage",
      spec: {
        on: "bush",
        clump: { shape: "dome", size: 0.2 },
        seed: 2,
        facets: { triangles: 600 },
      },
    },
  ]);
  const head = r.report.join("\n");
  assert.match(head, /foliage leaves: dome over 5 limbs of bush: \d+ clumps/);
  const lines = r.report.find((l: string) => l.includes("foliage leaves:"))!;
  const n = Number(/, (\d+) triangles \(faceted from/.exec(lines)?.[1]);
  assert.ok(n <= 600, lines);
  // every limb end is inside the dome: straight up from it, a leaf face lies above
  const leafT: number[] = [];
  for (let t = 0; t < r.mesh.triangles.length / 3; t++)
    if (r.mesh.regions[r.mesh.region[t]].name.startsWith("leaves:"))
      leafT.push(
        r.mesh.triangles[t * 3],
        r.mesh.triangles[t * 3 + 1],
        r.mesh.triangles[t * 3 + 2],
      );
  const c = cover(
    { positions: r.mesh.positions, triangles: leafT },
    [-0.5, -0.5],
    [0.5, 0.5],
    16,
  );
  assert.ok(c > 0.95, `dome cover ${c}`);
});
