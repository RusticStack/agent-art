// Masks by picture points on a perspective picture, and stripes with their own gap. A panel on
// the generated block's top is projected through a perspective camera to picture pixels; the mask
// drawn by those pixels on the picture (a reference picture's fitted camera, or a guide's) colours
// that panel and nothing else: not the faces turned away, not the parts the model hides. A stripes
// decal takes stripe width and gap separately: thin stripes with wide gaps carry less ink.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import type { LayerSpec } from "../../../src/core3d/surface/layers.ts";
import { projectToPicture } from "../../../src/core3d/surface/guide.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import type { References } from "../../../src/core3d/ref/refset.ts";
import { H0, W0, lookAt } from "../ref/perspective-scene.ts";
import { block } from "./solids.ts";

/** With PROOF set, a reply is printed (the proof run keeps the output). */
const show = (title: string, lines: string[]) => {
  if (process.env.PROOF) console.log([`== ${title}`, ...lines].join("\n"));
};

type V3 = [number, number, number];
const { mesh } = await block();
const layout = unwrap(mesh, { density: 2000 });
const maps = bake(mesh, layout, { occlusion: false });
const N = maps.size * maps.size;
const RED = [200, 30, 30];
const isRed = (img: Uint8ClampedArray, i: number) =>
  Math.abs(img[i * 4]! - RED[0]!) < 8 &&
  Math.abs(img[i * 4 + 1]! - RED[1]!) < 8 &&
  Math.abs(img[i * 4 + 2]! - RED[2]!) < 8;

// the block: x -30 to 30 mm, y 0 to 50, z -60 to 60; a camera high on the left, in front
const B = lookAt([0.16, 0.2, 0.26], [0, 0.025, 0], 0, 45);
const REFS: References = {
  pictures: [
    {
      name: "P",
      file: "P.png",
      view: "perspective" as never,
      mirrored: false,
      kind: "photo" as never,
      size_px: [W0, H0],
      perspective: { stands_for: "left", basis: B } as never,
    },
  ],
  outlines: [],
};
// a panel on the top, clear of the pocket: x -20 to 20 mm, z 30 to 50 mm
const corners: V3[] = [
  [-0.02, 0.05, 0.03],
  [0.02, 0.05, 0.03],
  [0.02, 0.05, 0.05],
  [-0.02, 0.05, 0.05],
];
const points = corners.map((c) => projectToPicture({ basis: B }, c)!);
const panel = (picture: string): LayerSpec => ({
  id: "panel",
  kind: "fill",
  colour: "#c81e1e",
  mask: { outline: { points_px: points, picture, view: "top" } },
});

function check(base: Uint8ClampedArray) {
  const pos = (i: number, k: number) => maps.position[i * 3 + k]!;
  let inside = 0,
    insideRed = 0,
    outsideRed = 0,
    bottomRed = 0;
  for (let i = 0; i < N; i++) {
    if (!maps.covered[i]) continue;
    const name = maps.faceNames[maps.face[i]!]!;
    const x = pos(i, 0),
      z = pos(i, 2);
    const inRect = x > -0.019 && x < 0.019 && z > 0.031 && z < 0.049;
    const outRect = x < -0.022 || x > 0.022 || z < 0.028 || z > 0.052;
    if (name === "blk:base.top" && inRect) {
      inside++;
      if (isRed(base, i)) insideRed++;
    } else if (name === "blk:base.top" && outRect && isRed(base, i))
      outsideRed++;
    // the bottom lies under the panel on the camera's ray, but faces away
    if (name === "blk:base.bottom" && isRed(base, i)) bottomRed++;
  }
  return { inside, insideRed, outsideRed, bottomRed };
}

test("a mask by picture points on a perspective reference picture colours the panel it outlines", () => {
  const f = compose(mesh, layout, maps, [panel("P")], { refs: REFS });
  const c = check(f.baseColor);
  show("a perspective mask on the top panel", [JSON.stringify(c)]);
  assert.ok(c.inside > 100, JSON.stringify(c));
  assert.equal(c.insideRed, c.inside, JSON.stringify(c));
  assert.equal(c.outsideRed, 0, JSON.stringify(c));
  assert.equal(c.bottomRed, 0, JSON.stringify(c));
});

test("a guide's perspective camera serves as well; the parts the model hides are left out", () => {
  const f = compose(mesh, layout, maps, [panel("G")], {
    cameras: { G: { basis: B } },
  });
  const c = check(f.baseColor);
  assert.equal(c.insideRed, c.inside, JSON.stringify(c));
  assert.equal(c.outsideRed, 0, JSON.stringify(c));
  // an outline round the whole block in the picture: the right face (z -60) is hidden behind
  // the body from this camera, the left face (z +60) is seen
  const all: V3[] = [];
  for (const x of [-0.03, 0.03])
    for (const y of [0, 0.05])
      for (const z of [-0.06, 0.06]) all.push([x, y, z]);
  const px = all.map((p) => projectToPicture({ basis: B }, p)!);
  const xs = px.map((p) => p[0]),
    ys = px.map((p) => p[1]);
  const box: [number, number][] = [
    [Math.min(...xs) - 5, Math.min(...ys) - 5],
    [Math.max(...xs) + 5, Math.min(...ys) - 5],
    [Math.max(...xs) + 5, Math.max(...ys) + 5],
    [Math.min(...xs) - 5, Math.max(...ys) + 5],
  ];
  const g = compose(
    mesh,
    layout,
    maps,
    [
      {
        id: "all",
        kind: "fill",
        colour: "#c81e1e",
        mask: { outline: { points_px: box, picture: "G", view: "top" } },
      },
    ],
    { cameras: { G: { basis: B } } },
  );
  let left = 0,
    leftRed = 0,
    rightRed = 0;
  for (let i = 0; i < N; i++) {
    if (!maps.covered[i]) continue;
    const name = maps.faceNames[maps.face[i]!]!;
    if (name === "blk:base.left") {
      left++;
      if (isRed(g.baseColor, i)) leftRed++;
    }
    if (name === "blk:base.right" && isRed(g.baseColor, i)) rightRed++;
  }
  assert.ok(left > 100 && leftRed > left * 0.95, `${leftRed} of ${left}`);
  assert.equal(rightRed, 0);
  // the pocket's floor faces the camera, but its rim hides part of it: that part stays unpainted
  let floor = 0,
    floorRed = 0;
  for (let i = 0; i < N; i++)
    if (
      maps.covered[i] &&
      /^pk:floor/.test(maps.faceNames[maps.face[i]!]!) &&
      Math.hypot(maps.position[i * 3]!, maps.position[i * 3 + 2]!) > 0.008
    ) {
      floor++;
      if (isRed(g.baseColor, i)) floorRed++;
    }
  assert.ok(
    floor > 50 && floorRed > 0 && floorRed < floor,
    `${floorRed} of ${floor}`,
  );
  assert.ok(
    g.notes.some((n) =>
      /texels inside the outline are hidden from picture "G"'s camera/.test(n),
    ),
    g.notes.join("; "),
  );
});

test("stripes take stripe width and gap separately", () => {
  const INK = [230, 40, 30];
  const ink = (base: Uint8ClampedArray) => {
    let n = 0;
    for (let i = 0; i < N; i++)
      if (
        maps.covered[i] &&
        maps.faceNames[maps.face[i]!] === "blk:base.left" &&
        Math.abs(base[i * 4]! - INK[0]!) +
          Math.abs(base[i * 4 + 1]! - INK[1]!) +
          Math.abs(base[i * 4 + 2]! - INK[2]!) <
          60
      )
        n++;
    return n;
  };
  const strip = (stripes: Record<string, number>) =>
    compose(
      mesh,
      layout,
      maps,
      [
        {
          id: "strip",
          kind: "decal",
          colour: "#e6281e",
          decal: {
            face: "blk:base.left",
            stripes,
            size_mm: [50, 6],
            at: {
              edge: "fin:chamfer.blk:base.bottom|blk:base.left",
              from_mm: 0,
            },
          },
        } as LayerSpec,
      ],
      {},
      { colour: "#808080" },
    );
  const half = strip({ stripe_mm: 4 });
  const thin = strip({ stripe_mm: 2, gap_mm: 6 });
  assert.match(thin.decals[0]!.what, /2 mm stripes with 6 mm gaps/);
  const a = ink(half.baseColor);
  const b = ink(thin.baseColor);
  show("stripes", [
    half.decals[0]!.what,
    thin.decals[0]!.what,
    `ink texels: ${a} (4 mm, half ink), ${b} (2 mm stripes, 6 mm gaps)`,
  ]);
  // a quarter of the run is ink against a half: about half as much ink
  assert.ok(a > 200 && b > 0.3 * a && b < 0.7 * a, `${b} against ${a}`);
});
