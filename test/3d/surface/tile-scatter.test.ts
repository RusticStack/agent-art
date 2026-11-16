// Shape scatter on a tile: shapes wrap at the edges, overlap by height, follow the seed, the
// count or density, and the density mask; polygons with rounded corners and outlines.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bakeTileDoc,
  makeField,
  makeGrid,
} from "../../../src/core3d/surface/tile/index.ts";
import { scatterShapes } from "../../../src/core3d/surface/tile/scatter.ts";
import {
  shapeAt,
  stamp,
  type ShapeInstance,
} from "../../../src/core3d/surface/tile/shapes.ts";

const inst = (
  shape: ShapeInstance["shape"],
  L: number,
  W: number,
): ShapeInstance => ({
  shape,
  L,
  W,
  thick: 0.001,
  cup: 0.15,
  curl: 0,
  bend: 0,
  slopeX: 0,
  slopeY: 0,
  seed: 5,
  rag: 0,
});

test("a leaf has a raised midrib, a cup toward its edges and a pointed tip", () => {
  const s = inst("leaf", 0.08, 0.04);
  const t = 0.0002;
  const mid = shapeAt(s, 0, 0, t);
  const side = shapeAt(s, 0, 0.012, t);
  const rib = shapeAt(s, 0, 0.0035, t);
  assert.equal(mid.cov, 1);
  assert.ok(mid.h > rib.h, "midrib above the blade beside it");
  assert.ok(side.h > rib.h, "edges cup up");
  // narrow near the tip, wide at a third
  assert.equal(shapeAt(s, 0.039, 0.006, t).cov, 0);
  assert.equal(shapeAt(s, -0.01, 0.017, t).cov, 1);
});

test("a polygon with rounded corners is cut at the corner, an outline keeps it", () => {
  const sq: [number, number][] = [
    [-0.5, -0.5],
    [0.5, -0.5],
    [0.5, 0.5],
    [-0.5, 0.5],
  ];
  const round = inst({ polygon: sq, round: 0.25 }, 0.1, 0.1);
  const sharp = inst({ outline: sq }, 0.1, 0.1);
  const t = 0.0005;
  assert.equal(shapeAt(round, 0.049, 0.049, t).cov, 0);
  assert.equal(shapeAt(sharp, 0.048, 0.048, t).cov, 1);
  assert.equal(shapeAt(round, 0, 0.048, t).cov, 1);
});

test("shapes wrap: a pebble on the corner shows on all four corners, and the tile has no seam", () => {
  const f = makeField(makeGrid([0.5, 0.5], 128));
  f.height.fill(0);
  const out = scatterShapes(
    f,
    {
      shape: "pebble",
      count: 1,
      size_mm: 60,
      colours: "#808080",
      rest: "ground",
    },
    1,
    null,
  );
  assert.equal(out.placed, 1);
  // a pebble stamped on the very corner of the tile
  const g = makeField(makeGrid([0.5, 0.5], 128));
  const s = inst("pebble", 0.06, 0.06);
  s.thick = 0.02;
  stamp(
    { field: g, wrap: true, cover: new Float32Array(128 * 128), alpha: false },
    s,
    0,
    0,
    0,
    0,
    [0.5, 0.5, 0.5],
    0.5,
    0.0002,
  );
  for (const [x, y] of [
    [1, 1],
    [126, 1],
    [1, 126],
    [126, 126],
  ])
    assert.ok(g.height[y * 128 + x] > 0.015, `corner ${x},${y}`);
  const r = bakeTileDoc({
    size: 0.5,
    resolution: 128,
    layers: [
      { id: "g", kind: "fill", colour: "#404040" },
      {
        id: "p",
        kind: "scatter",
        shape: "pebble",
        count: 60,
        size_mm: [30, 80],
        colours: ["#707070", "#a0a0a0"],
      },
    ],
  });
  assert.ok(
    r.seams.every((x) => x.ok),
    r.lines.join("\n"),
  );
});

test("shapes overlap by height: what lands later rests on what is there", () => {
  const f = makeField(makeGrid([0.3, 0.3], 150));
  const a = scatterShapes(
    f,
    {
      shape: "leaf",
      count: 400,
      size_mm: [40, 60],
      thickness_mm: 1,
      colours: "#806020",
    },
    2,
    null,
  );
  assert.equal(a.placed, 400);
  let max = 0;
  for (const v of f.height) max = Math.max(max, v);
  // many layers of 1 mm leaves pile up well above one leaf (and its cup and midrib)
  assert.ok(max > 0.006, `pile ${max}`);
});

test("same seed, same tile; the count follows density and the mask", () => {
  const doc = (seed: number) => ({
    size: 0.5,
    resolution: 96,
    seed,
    layers: [
      { id: "g", kind: "fill", colour: "#404040" },
      {
        id: "n",
        kind: "scatter",
        shape: "needle",
        density: 400,
        size_mm: [20, 40],
        colours: ["#705030", "#906838"],
      },
    ],
  });
  const a = bakeTileDoc(doc(4)),
    b = bakeTileDoc(doc(4)),
    c = bakeTileDoc(doc(5));
  assert.deepEqual(a.maps.base, b.maps.base);
  assert.notDeepEqual(a.maps.base, c.maps.base);
  assert.match(a.lines.join("\n"), /scatter "n": 100 needle shapes/);
  // a mask from a noise keeps only part of them
  const m = bakeTileDoc({
    ...doc(4),
    layers: [
      doc(4).layers[0],
      {
        ...doc(4).layers[1],
        mask: { noise: { scale_mm: 150, from: 0.45, to: 0.55 } },
      },
    ],
  });
  const line = m.lines.find((l) => l.startsWith('scatter "n"'))!;
  const kept = Number(/^scatter "n": (\d+)/.exec(line)![1]);
  assert.ok(kept > 10 && kept < 90, line);
  assert.match(line, /the mask kept/);
});

test("a shape larger than half the tile is refused with what to change", () => {
  assert.throws(
    () =>
      bakeTileDoc({
        size: 0.2,
        resolution: 64,
        layers: [
          {
            id: "x",
            kind: "scatter",
            shape: "leaf",
            count: 1,
            size_mm: 150,
            colours: "#806020",
          },
        ],
      }),
    /over half the tile .*make the tile larger or the shapes smaller/,
  );
});
