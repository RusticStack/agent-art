// The look service draws a surface: the block with its top filled red is red from above in the
// textured mode, and grey clay in the clay mode of the same mesh; the UV sheet names its bodies.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { decodePNG } from "../../../src/base/png.js";
import { Studio } from "../../../src/core3d/look/sheet.ts";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import { texturedMesh } from "../../../src/core3d/surface/look.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { block } from "./solids.ts";

const studio = new Studio();
after(() => studio.close());

test("textured sheet shows the layer colours; clay of the same mesh stays grey", async () => {
  const { mesh } = await block();
  const l = unwrap(mesh, { size: 512 });
  const b = bake(mesh, l, { occlusion: false });
  const f = compose(mesh, l, b, [
    {
      id: "top",
      kind: "fill",
      on: { face: "blk:base.top" },
      colour: "#e01010",
      roughness: 0.9,
    },
  ]);
  const tm = texturedMesh(mesh, l, f);
  const count = (png: Uint8Array) => {
    const img = decodePNG(Buffer.from(png));
    let red = 0;
    for (let i = 0; i < img.width * img.height; i++) {
      const [r, g, bb] = [
        img.data[i * 4],
        img.data[i * 4 + 1],
        img.data[i * 4 + 2],
      ];
      if (r > 120 && r > 2.5 * g && r > 2.5 * bb) red++;
    }
    return red;
  };
  const tex = await studio.sheet(tm, {
    mode: "textured",
    views: ["top"],
    tile: 700,
  });
  const clay = await studio.sheet(tm, { views: ["top"], tile: 700 });
  assert.ok(count(tex.png) > 50000, `red pixels ${count(tex.png)}`);
  assert.equal(count(clay.png), 0);
  await assert.rejects(
    studio.sheet(
      { ...tm, texture: { ...tm.texture!, uv: [0, 0] } },
      { mode: "textured", views: ["top"] },
    ),
    /texture uv needs 6 values per triangle/,
  );
});
