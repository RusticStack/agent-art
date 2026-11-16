// Fern fronds with broad-based leaflets from a crown (stock and curled young fronds), and foliage
// as distinct pads along limbs with twigs into them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCraft } from "../../../src/core3d/soft/craft.ts";
import { buildSheets } from "../../../src/core3d/soft/sheet.ts";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { createDoc } from "../../../src/core3d/doc/index.ts";
import { refsOf } from "../../../src/core3d/ref/refset.ts";

const kernel = await MeshKernel.load();
const refs = refsOf(createDoc({ name: "t" }).doc);

const frond = {
  length: 1,
  width: 0.02,
  droop: 80,
  stations: 4,
  leaflets: {
    count: 8,
    length: [
      [0, 0.08],
      [0.35, 0.2],
      [1, 0.04],
    ] as [number, number][],
    width: 0.5,
    angle: 60,
    fold: 20,
    shape: [
      [0, 1],
      [0.5, 0.7],
      [1, 0],
    ] as [number, number][],
    base: "broad" as const,
    alternate: true,
  },
};

test("broad leaflets sit on the rib along their base, not at a point", () => {
  const one = buildSheets("f", { ...frond });
  const point = buildSheets("f", {
    ...frond,
    leaflets: { ...frond.leaflets, base: "point" as const },
  });
  // a broad leaflet has 5 triangles (base edge on the rib, folded middle row, tip)
  assert.match(one.report[0], /leaflets 80 = 16 x 5/);
  assert.match(point.report[0], /leaflets 96 = 16 x 6/);
  assert.ok(one.mesh.check?.ok);
});

test("a crown: a stock and curled young fronds; the fronds leave from the top of the stock", () => {
  const r = buildSheets("fern", {
    ...frond,
    array: { count: 6, seed: 3, tilt: [20, 40] },
    crown: { height: 0.12, radius: 0.08, fiddleheads: 2 },
  });
  assert.match(
    r.report[0],
    /crown \d+ \(stock 0\.12 m, 2 curled young fronds\)/,
  );
  assert.ok(r.mesh.regions.some((g) => g.name === "fern:sheet.crown"));
  const T = r.mesh.triangles.length / 3;
  assert.ok(T <= 900, `${T} triangles`);
  // nothing of the fronds starts under the stock's top: the lowest frond vertex is near ground
  let ymin = Infinity;
  for (let i = 1; i < r.mesh.positions.length; i += 3)
    ymin = Math.min(ymin, r.mesh.positions[i]);
  assert.ok(ymin < 0, "the stock reaches a little under the ground");
});

test("a strongly drooping frond with few stations: every leaflet sits on the rib as laid", () => {
  const r = buildSheets("f", {
    ...frond,
    length: 1.75,
    droop: 85,
    stations: 5,
    array: { count: 1, seed: 7, tilt: [12, 12], length: [1, 1], droop: [0, 0] },
  });
  const m = r.mesh;
  const P = m.positions;
  const rib = m.regions.findIndex((g) => g.name === "f:sheet.blade");
  const edges: [number, number][] = [];
  const parent = new Map<number, number>();
  const find = (v: number): number => {
    while (parent.get(v) !== v) v = parent.get(v)!;
    return v;
  };
  for (let t = 0; t < m.triangles.length / 3; t++) {
    const [a, b, c] = [0, 1, 2].map((k) => m.triangles[t * 3 + k]);
    if (m.region[t] === rib) edges.push([a, b], [b, c], [c, a]);
    else {
      for (const v of [a, b, c]) if (!parent.has(v)) parent.set(v, v);
      parent.set(find(b), find(a));
      parent.set(find(c), find(a));
    }
  }
  const segDist = (p: number, [a, b]: [number, number]) => {
    const d = [0, 1, 2].map((k) => P[b * 3 + k] - P[a * 3 + k]);
    const w = [0, 1, 2].map((k) => P[p * 3 + k] - P[a * 3 + k]);
    const dd = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
    const h =
      dd > 0
        ? Math.max(
            0,
            Math.min(1, (w[0] * d[0] + w[1] * d[1] + w[2] * d[2]) / dd),
          )
        : 0;
    return Math.hypot(w[0] - d[0] * h, w[1] - d[1] * h, w[2] - d[2] * h);
  };
  // each leaflet (a connected piece) has a vertex on the rib
  const near = new Map<number, number>();
  for (const v of parent.keys()) {
    const g = find(v);
    let d = Infinity;
    for (const e of edges) d = Math.min(d, segDist(v, e));
    near.set(g, Math.min(near.get(g) ?? Infinity, d));
  }
  assert.equal(near.size, 16);
  const worst = Math.max(...near.values());
  assert.ok(
    worst < 0.015,
    `a leaflet stands ${worst.toFixed(3)} m off the rib`,
  );
});

test("pads: distinct domed pads along each limb, flat underneath, twigs into them", () => {
  const r = buildCraft(
    "t",
    {
      bodies: [
        {
          name: "crown",
          kind: "branches",
          spec: {
            branches: [
              {
                name: "stem",
                path: [
                  [0, 0, 0],
                  [0, 2, 0],
                ],
                radius: [0.25, 0.18],
                start: "cut",
              },
              {
                name: "l1",
                from: "stem",
                path: [
                  [0, 1.6, 0],
                  [2.5, 2.4, 0],
                ],
                radius: [0.1, 0.05],
                end: "taper",
              },
            ],
          },
        },
        {
          name: "leaves",
          kind: "foliage",
          spec: {
            on: "crown",
            clump: { shape: "pad", size: 0.5, overlap: 0.3 },
            twigs: { radius: 0.03 },
            seed: 4,
          },
        },
      ],
      compare: "none",
      walls: false,
    } as never,
    { refs, kernel },
  );
  const head = r.report.join("\n");
  assert.match(
    head,
    /foliage leaves: \d+ pads on 1 limbs of crown \(about 0\.5 m, dome 0\.36 of it, flat underneath, overlapping 30 %/,
  );
  assert.match(head, /plus \d+ in \d+ twigs/);
  assert.match(head, /ends: stem start cut flat/);
  const names = r.mesh.regions.map((g) => g.name).join(",");
  assert.match(names, /leaves:twigs/);
});

test("pads sit round the limb, larger near its base and smaller toward its tip", () => {
  const r = buildCraft(
    "t",
    {
      bodies: [
        {
          name: "crown",
          kind: "branches",
          spec: {
            branches: [
              {
                name: "stem",
                path: [
                  [0, 0, 0],
                  [0, 2, 0],
                ],
                radius: [0.3, 0.2],
                start: "cut",
              },
              {
                name: "l1",
                from: "stem",
                path: [
                  [0, 1.8, 0],
                  [3, 2.4, 0],
                  [6, 2.8, 0],
                ],
                radius: [0.14, 0.1, 0.05],
                end: "taper",
              },
            ],
          },
        },
        {
          name: "leaves",
          kind: "foliage",
          spec: { on: "crown", clump: { shape: "pad", size: 0.6 }, seed: 3 },
        },
      ],
      compare: "none",
      walls: false,
    } as never,
    { refs, kernel },
  );
  assert.match(
    r.report.join("\n"),
    /round the limb, 0\.72 m pads near its base down to 0\.33 m at its tip/,
  );
  const leaves = new Set(
    r.mesh.regions.map((g, i) => (g.name.startsWith("leaves:l1") ? i : -1)),
  );
  const P = r.mesh.positions;
  const used = new Set<number>();
  for (let t = 0; t < r.mesh.triangles.length / 3; t++)
    if (leaves.has(r.mesh.region[t]))
      for (let k = 0; k < 3; k++) used.add(r.mesh.triangles[t * 3 + k]);
  let left = 0,
    right = 0,
    nearBase = 0,
    nearTip = 0;
  for (const v of used) {
    const x = P[v * 3],
      z = P[v * 3 + 2];
    if (z > 0.25) left++;
    if (z < -0.25) right++;
    if (x < 3) nearBase = Math.max(nearBase, Math.abs(z));
    if (x > 5) nearTip = Math.max(nearTip, Math.abs(z));
  }
  assert.ok(
    left > 10 && right > 10,
    `pads on both sides of the limb (${left} / ${right} vertices)`,
  );
  assert.ok(
    nearBase > nearTip,
    `wider near the base (${nearBase.toFixed(2)} m) than at the tip (${nearTip.toFixed(2)} m)`,
  );
});
