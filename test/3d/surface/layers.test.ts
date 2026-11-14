// The layer stack: fills by body, region and face; a stamp on a named face; an edge mask from
// curvature; an outline mask from a traced reference outline seen from above (and a loop);
// paint round a landmark; a layer naming a face that is gone is lost with its reason; flatten to
// base colour, metallic-roughness and emissive maps.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose, stackLine } from "../../../src/core3d/surface/layers.ts";
import type { LayerSpec } from "../../../src/core3d/surface/layers.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import type { References } from "../../../src/core3d/ref/refset.ts";
import { block } from "./solids.ts";

const { mesh } = await block();
const layout = unwrap(mesh, { density: 2000 });
const maps = bake(mesh, layout, { occlusion: { rays: 8 } });
const N = maps.size * maps.size;

const texelsOf = (face: string) => {
  const f = maps.faceNames.indexOf(face);
  assert.ok(f >= 0, face);
  const out: number[] = [];
  for (let i = 0; i < N; i++)
    if (maps.covered[i] && maps.face[i] === f) out.push(i);
  return out;
};
const rgb = (img: Uint8ClampedArray, i: number) => [
  img[i * 4],
  img[i * 4 + 1],
  img[i * 4 + 2],
];
const share = (ids: number[], pred: (i: number) => boolean) =>
  ids.filter(pred).length / ids.length;

// a reference set: one top-view picture, 0.5 mm per pixel, the world origin at its centre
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
  outlines: [
    {
      name: "panel",
      picture: "top",
      closed: true,
      made_by: "agent",
      simplify_px: 0,
      // x from -10 to 10 mm, z from 15 to 25 mm behind the centre (picture y grows toward +z)
      segments_px: [
        [180, 230, 220, 230],
        [220, 230, 220, 250],
        [220, 250, 180, 250],
        [180, 250, 180, 230],
      ],
      bounds_px: [180, 230, 40, 20],
    },
  ],
};

test("fills by body, region and face; stamp on a face; edge mask; outline mask by ref; lost layer named", (t) => {
  const layers: LayerSpec[] = [
    {
      id: "body",
      kind: "fill",
      on: { body: "blk" },
      colour: "#c03030",
      roughness: 0.4,
    },
    { id: "pocket", kind: "fill", on: { region: "pk" }, colour: "#30c030" },
    {
      id: "boss",
      kind: "fill",
      on: { body: "bs" },
      colour: "#3030c0",
      metallic: 1,
    },
    { id: "edges", kind: "mask", by: [{ curvature: [0.35, 1] }] },
    { id: "wear", kind: "fill", mask: { use: "edges" }, colour: "#f0f0f0" },
    {
      id: "badge",
      kind: "stamp",
      face: "blk:base.left",
      shape: "disc",
      size: 0.02,
      colour: "#ffd000",
      emissive: "#ff8000",
    },
    {
      id: "panel",
      kind: "fill",
      mask: { outline: { ref: "panel", view: "top" } },
      colour: "#202020",
    },
    {
      id: "gone",
      kind: "fill",
      on: { face: "blk:base.nothere" },
      colour: "#ffffff",
    },
  ];
  const f = compose(mesh, layout, maps, layers, {
    refs: REFS,
    origin_px: [200, 200],
  });
  const line = stackLine(f);
  t.diagnostic(line);
  assert.deepEqual(f.applied, [
    "body",
    "pocket",
    "boss",
    "edges",
    "wear",
    "badge",
    "panel",
  ]);
  assert.equal(f.lost.length, 1);
  assert.match(
    f.lost[0].why,
    /face "blk:base.nothere" in layer "gone" is gone \(near by spelling: blk:base\./,
  );
  assert.match(line, /^layers: 7 applied, 1 lost \| LOST 1: gone/);

  // the middle of the top face is the body colour, the pocket floor green, the boss top blue
  const top = texelsOf("blk:base.top");
  const inMiddle = (i: number) => Math.abs(maps.curvature[i]) < 0.01;
  assert.ok(
    share(
      top.filter(inMiddle),
      (i) => rgb(f.baseColor, i).join() === "192,48,48",
    ) > 0.6,
  );
  assert.ok(
    share(
      texelsOf("pk:floor").filter(inMiddle),
      (i) => rgb(f.baseColor, i).join() === "48,192,48",
    ) > 0.9,
  );
  const bossTop = texelsOf("bs:top").filter(inMiddle);
  assert.ok(
    share(bossTop, (i) => rgb(f.baseColor, i).join() === "48,48,192") > 0.9,
  );
  assert.ok(
    share(bossTop, (i) => f.metallicRoughness[i * 4 + 2] === 255) > 0.9,
    "boss metallic",
  );
  assert.ok(
    share(top.filter(inMiddle), (i) => f.metallicRoughness[i * 4 + 1] === 102) >
      0.6,
    "roughness 0.4",
  );
  // the outer chamfers are worn white
  const cham = texelsOf("fin:chamfer.blk:base.right|blk:base.top");
  assert.ok(
    share(cham, (i) => rgb(f.baseColor, i)[0] > 220) > 0.8,
    "edge wear on the chamfer",
  );

  // the stamp: a 20 mm disc on the left face, area pi r^2 at 2000 texels/m, emissive inside
  const left = texelsOf("blk:base.left");
  const disc = left.filter((i) => rgb(f.baseColor, i).join() === "255,208,0");
  const want = Math.PI * 0.01 ** 2 * 2000 ** 2;
  assert.ok(
    Math.abs(disc.length - want) / want < 0.15,
    `disc ${disc.length} texels, about ${want.toFixed(0)}`,
  );
  assert.ok(
    disc.every(
      (i) => f.emissive[i * 4] === 255 && f.emissive[i * 4 + 1] === 128,
    ),
  );
  assert.equal(
    texelsOf("blk:base.right").filter(
      (i) => rgb(f.baseColor, i).join() === "255,208,0",
    ).length,
    0,
    "only on its face",
  );

  // the outline: dark inside x -10..10 mm, z 15..25 mm on the top face; not on the bottom
  const inPanel = (i: number) =>
    Math.abs(maps.position[i * 3]) < 0.0095 &&
    maps.position[i * 3 + 2] > 0.0155 &&
    maps.position[i * 3 + 2] < 0.0245;
  const panelTop = top.filter(inPanel);
  assert.ok(panelTop.length > 500);
  assert.ok(
    share(panelTop, (i) => rgb(f.baseColor, i).join() === "32,32,32") > 0.98,
  );
  const bottom = texelsOf("blk:base.bottom").filter(inPanel);
  assert.ok(
    bottom.length > 500 &&
      share(bottom, (i) => rgb(f.baseColor, i).join() === "32,32,32") === 0,
    "seen from the top only",
  );
});

test("paint round a landmark, height and occlusion masks, a loop outline, a picture stamp that is missing", () => {
  const f = compose(
    mesh,
    layout,
    maps,
    [
      {
        id: "dab",
        kind: "paint",
        at: { landmark: "corner" },
        radius: 0.01,
        hardness: 0.8,
        colour: "#00ffff",
      },
      {
        id: "low",
        kind: "fill",
        mask: { height: { axis: "y", from: 0, to: 0.01 } },
        colour: "#804000",
      },
      {
        id: "dust",
        kind: "fill",
        mask: { occlusion: [0, 0.6] },
        colour: "#555555",
        opacity: 0.5,
      },
      {
        id: "loop",
        kind: "fill",
        mask: {
          outline: {
            loop: [
              [-0.02, -0.02],
              [0.02, -0.02],
              [0.02, 0.02],
              [-0.02, 0.02],
            ],
            view: "front",
          },
        },
        roughness: 0.1,
      },
      {
        id: "pic",
        kind: "stamp",
        face: "blk:base.left",
        picture: "nope/missing.png",
        size: 0.01,
      },
    ],
    { landmarks: [{ name: "corner", at: [0.03, 0.05, 0.06] }] },
  );
  assert.deepEqual(f.applied, ["dab", "low", "dust", "loop"]);
  assert.match(
    f.lost[0].why,
    /picture "nope\/missing.png" in layer "pic" is not there/,
  );
  // the dab: near the corner cyan, far away not
  let near = 0,
    far = 0;
  for (let i = 0; i < N; i++) {
    if (!maps.covered[i]) continue;
    const d = Math.hypot(
      maps.position[i * 3] - 0.03,
      maps.position[i * 3 + 1] - 0.05,
      maps.position[i * 3 + 2] - 0.06,
    );
    const cyan = f.baseColor[i * 4] === 0 && f.baseColor[i * 4 + 2] === 255;
    if (d < 0.007 && cyan) near++;
    if (d > 0.011 && cyan) far++;
  }
  assert.ok(near > 100 && far === 0, `${near} near, ${far} far`);
  // below 10 mm brown on the sides
  const side = texelsOf("blk:base.right").filter(
    (i) => maps.position[i * 3 + 1] < 0.009,
  );
  assert.ok(
    share(side, (i) => rgb(f.baseColor, i).join() === "128,64,0") > 0.9,
  );
  // the loop seen from the front: roughness 0.1 on the front-facing end, inside the square
  const front: number[] = [],
    back: number[] = [];
  for (let i = 0; i < N; i++) {
    if (
      !maps.covered[i] ||
      Math.abs(maps.position[i * 3]) > 0.019 ||
      maps.position[i * 3 + 1] > 0.019
    )
      continue;
    if (maps.normal[i * 3 + 2] > 0.99) front.push(i);
    if (maps.normal[i * 3 + 2] < -0.99) back.push(i);
  }
  assert.ok(front.length > 300 && back.length > 300);
  assert.ok(
    share(front, (i) => f.metallicRoughness[i * 4 + 1] === 26) > 0.95,
    "front end smooth",
  );
  assert.equal(
    share(back, (i) => f.metallicRoughness[i * 4 + 1] === 26),
    0,
    "back end untouched",
  );
});
