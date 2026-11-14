// Colour layout inside a body: a panel drawn as picture points projected along a view onto one
// side or both, a band and stripes along the edge two faces share or along a path, a colour to a
// feature kind (pocket walls, not floors), and no edge wear unless asked for.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import type { LayerSpec } from "../../../src/core3d/surface/layers.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import type { References } from "../../../src/core3d/ref/refset.ts";
import { block, BLOCK_STEPS } from "./solids.ts";

const { mesh } = await block();
const kinds = new Map(BLOCK_STEPS.map((s) => [s[0], s[1]]));
const layout = unwrap(mesh, { density: 2000 });
const maps = bake(mesh, layout, { occlusion: false });
const N = maps.size * maps.size;
const RED = [200, 30, 30];
const isRed = (img: Uint8ClampedArray, i: number) =>
  Math.abs(img[i * 4] - RED[0]) < 8 &&
  Math.abs(img[i * 4 + 1] - RED[1]) < 8 &&
  Math.abs(img[i * 4 + 2] - RED[2]) < 8;
const texels = (pick: (name: string, i: number) => boolean) => {
  const out: number[] = [];
  for (let i = 0; i < N; i++)
    if (maps.covered[i] && pick(maps.faceNames[maps.face[i]], i)) out.push(i);
  return out;
};
const run = (layers: LayerSpec[], refs?: References) =>
  compose(mesh, layout, maps, layers, { kinds, refs });

// a top-view picture, 0.5 mm per pixel, the world origin at its centre (pixel 200, 200)
const REFS: References = {
  pictures: [
    {
      name: "top",
      file: "top.png",
      view: "top",
      mirrored: false,
      kind: "photo" as never,
      size_px: [400, 400],
      scale: {
        from: [0, 0],
        to: [100, 0],
        metres: 0.05,
        metres_per_px: 0.0005,
      },
    },
  ],
  outlines: [],
};

test("a panel from picture points along the top view: near side only, or both sides", () => {
  // x from 20 to 40 mm, z from -20 to 20 mm (picture y grows toward +z)
  const points: [number, number][] = [
    [240, 160],
    [280, 160],
    [280, 240],
    [240, 240],
  ];
  const near = run(
    [
      {
        id: "panel",
        kind: "fill",
        colour: "#c81e1e",
        mask: { outline: { points_px: points, picture: "top", view: "top" } },
      },
    ],
    REFS,
  );
  const both = run(
    [
      {
        id: "panel",
        kind: "fill",
        colour: "#c81e1e",
        mask: {
          outline: {
            points_px: points,
            picture: "top",
            view: "top",
            side: "both",
          },
        },
      },
    ],
    REFS,
  );
  const inside = (i: number) => {
    const x = maps.position[i * 3],
      z = maps.position[i * 3 + 2];
    return x > 0.022 && x < 0.038 && z > -0.018 && z < 0.018;
  };
  const top = texels((n, i) => n === "blk:base.top" && inside(i));
  const bottom = texels((n, i) => n === "blk:base.bottom" && inside(i));
  const outside = texels(
    (n, i) => n === "blk:base.top" && maps.position[i * 3] < 0.015,
  );
  assert.ok(top.length > 100 && bottom.length > 100);
  assert.ok(
    top.every((i) => isRed(near.baseColor, i)),
    "top inside the panel",
  );
  assert.ok(
    outside.every((i) => !isRed(near.baseColor, i)),
    "top outside it",
  );
  assert.ok(
    bottom.every((i) => !isRed(near.baseColor, i)),
    "near side only",
  );
  assert.ok(
    bottom.every((i) => isRed(both.baseColor, i)),
    "both sides",
  );
});

test("a band along the edge two faces share, stripes along a path, and the band's width and offset in metres", () => {
  // the top face's border with its chamfers: a 3 mm band from 1 mm in
  const f = run([
    {
      id: "band",
      kind: "fill",
      on: { face: "blk:base.top" },
      colour: "#c81e1e",
      mask: {
        band: {
          between: [
            { face: "blk:base.top" },
            { name: "fin:chamfer.*|blk:base.*" },
          ],
          width: 0.003,
          offset: 0.001,
        },
      },
    },
  ]);
  // top face edge: x = +-30 mm minus the 1.5 mm chamfer; distance in from the long edge at x
  const inBand = texels((n, i) => {
    if (n !== "blk:base.top") return false;
    const d = 0.0285 - Math.abs(maps.position[i * 3]);
    const along = Math.abs(maps.position[i * 3 + 2]);
    return d > 0.0013 && d < 0.0037 && along < 0.04;
  });
  const between = texels((n, i) => {
    if (n !== "blk:base.top") return false;
    const d = 0.0285 - Math.abs(maps.position[i * 3]);
    return d > 0.0055 && d < 0.009 && Math.abs(maps.position[i * 3 + 2]) < 0.04;
  });
  assert.ok(inBand.length > 50 && between.length > 50);
  assert.ok(
    inBand.every((i) => isRed(f.baseColor, i)),
    "inside the band",
  );
  assert.ok(
    between.every((i) => !isRed(f.baseColor, i)),
    "past the band",
  );
  // three stripes 2 mm wide, 6 mm apart, from a path across the top
  const s = run([
    {
      id: "stripes",
      kind: "fill",
      on: { face: "blk:base.top" },
      colour: "#c81e1e",
      mask: {
        band: {
          path: [
            [-0.03, 0.05, -0.05],
            [0.03, 0.05, -0.05],
          ],
          width: 0.002,
          count: 3,
          pitch: 0.006,
        },
      },
    },
  ]);
  const at = (z0: number, z1: number) =>
    texels((n, i) => {
      const z = maps.position[i * 3 + 2] + 0.05;
      return (
        n === "blk:base.top" &&
        z > z0 &&
        z < z1 &&
        Math.abs(maps.position[i * 3]) < 0.02
      );
    });
  for (const k of [0, 1, 2]) {
    const on = at(k * 0.006 + 0.0003, k * 0.006 + 0.0017).filter(
      (i) => maps.position[i * 3 + 2] + 0.05 > 0.0001,
    );
    if (!on.length) continue;
    assert.ok(
      on.every((i) => isRed(s.baseColor, i)),
      `stripe ${k}`,
    );
  }
  const gaps = at(0.0025, 0.0055);
  assert.ok(
    gaps.length > 20 && gaps.every((i) => !isRed(s.baseColor, i)),
    "gap",
  );
});

test("a colour to a feature kind: pocket walls, not their floors; no edge wear unless asked", () => {
  const f = run([
    {
      id: "walls",
      kind: "fill",
      on: { kind: "pocket", role: "wall" },
      colour: "#c81e1e",
    },
  ]);
  const walls = texels((n) => /^pk2?:wall/.test(n));
  const floors = texels((n) => /^pk2?:floor/.test(n));
  assert.ok(walls.length > 50 && floors.length > 50);
  assert.ok(walls.every((i) => isRed(f.baseColor, i)));
  assert.ok(floors.every((i) => !isRed(f.baseColor, i)));
  // nothing stated: one colour everywhere, convex edges included
  const plain = run([]);
  const ref = [
    plain.baseColor[walls[0] * 4],
    plain.baseColor[walls[0] * 4 + 1],
  ];
  for (let i = 0; i < N; i++)
    if (maps.covered[i] && maps.curvature[i] > 0.5)
      assert.deepEqual(
        [plain.baseColor[i * 4], plain.baseColor[i * 4 + 1]],
        ref,
      );
});
