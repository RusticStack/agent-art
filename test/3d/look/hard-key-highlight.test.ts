// Highlights under the hard key: the generated block's 1.5 mm chamfer between its top and its +x
// side, seen so that its normal is the half vector between key and camera, shows a bright streak
// at least 60 levels over the flat top next to it on a glossy paint (roughness 0.3); on a matte
// paint (0.85) the streak is weak. The page's shading is GGX (three.js MeshStandardMaterial); the
// model `keyHighlight` gives the same lobe within 20 levels.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { Studio } from "../../../src/core3d/look/sheet.ts";
import { keyHighlight } from "../../../src/core3d/surface/hardkey.ts";
import { greyBlock, tileLum } from "./greyblock.ts";

const studio = new Studio();
after(() => studio.close());
const GREY = "#7a7c80";
// key 60 degrees over the mat toward +x; camera 30 degrees over it on the +x side: the half
// vector is the chamfer's normal (0.707, 0.707, 0)
const KEY: [number, number, number] = [0.5, Math.sqrt(3) / 2, 0];

async function streak(roughness: number) {
  const tm = await greyBlock(GREY, roughness);
  const s = await studio.sheet(tm, {
    mode: "textured",
    views: [{ az: 90, el: 30 }],
    tile: 700,
    edges: false,
    look: { preset: "hard_key", dir: KEY, contact: 0, ground: "#202830" },
  });
  const t = tileLum(s);
  // columns over the middle third (clear of the end pocket): per column the brightest pixel
  // (the chamfer), the top face 8 to 14 px above it
  const bevel: number[] = [],
    top: number[] = [];
  for (let x = Math.round(t.w * 0.4); x < t.w * 0.6; x++) {
    let bi = -1,
      bv = -1;
    for (let y = 0; y < t.h; y++)
      if (t.lum[y * t.w + x] > bv) {
        bv = t.lum[y * t.w + x];
        bi = y;
      }
    bevel.push(bv);
    const above: number[] = [];
    for (let y = bi - 14; y <= bi - 8; y++) above.push(t.lum[y * t.w + x]);
    above.sort((a, b) => a - b);
    top.push(above[above.length >> 1]);
  }
  const med = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1];
  return { bevel: med(bevel), top: med(top), png: s.png };
}

test("hard key highlight: a glossy chamfer facing the half vector at least 60 levels over its flat neighbour; the model's lobe agrees", async () => {
  const gloss = await streak(0.3);
  const matte = await streak(0.85);
  const m3 = keyHighlight(GREY, 0.3, KEY, [0.707, 0.707, 0], [0.866, 0.5, 0], {
    preset: "hard_key",
    dir: KEY,
  });
  const m85 = keyHighlight(
    GREY,
    0.85,
    KEY,
    [0.707, 0.707, 0],
    [0.866, 0.5, 0],
    {
      preset: "hard_key",
      dir: KEY,
    },
  );
  console.log(
    `gloss 0.3: chamfer ${gloss.bevel.toFixed(0)}, top ${gloss.top.toFixed(0)} (model ${m3.toFixed(0)}); matte 0.85: chamfer ${matte.bevel.toFixed(0)}, top ${matte.top.toFixed(0)} (model ${m85.toFixed(0)})`,
  );
  assert.ok(
    gloss.bevel - gloss.top >= 60,
    `gloss: chamfer ${gloss.bevel} against top ${gloss.top}`,
  );
  assert.ok(
    matte.bevel - matte.top < gloss.bevel - gloss.top - 30,
    "matte paint gives a weaker streak",
  );
  assert.ok(
    Math.abs(m3 - gloss.bevel) <= 20,
    `model ${m3} against ${gloss.bevel}`,
  );
  assert.ok(
    Math.abs(m85 - matte.bevel) <= 20,
    `model ${m85} against ${matte.bevel}`,
  );
});
