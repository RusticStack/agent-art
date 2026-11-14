// The look's light: the flat studio preset lights top faces lighter than sides and sides lighter
// than undersides, the key and the light from above cast shadows, and the mat under the model is
// darker next to it (the contact shadow). Clay sheets without it stay exactly as they were.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { decodePNG } from "../../../src/base/png.js";
import { Studio } from "../../../src/core3d/look/sheet.ts";
import type { Sheet } from "../../../src/core3d/look/sheet.ts";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import { texturedMesh } from "../../../src/core3d/surface/look.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { block } from "../surface/solids.ts";
import { diffCount, hex } from "./pixels.ts";

const studio = new Studio();
after(() => studio.close());

const img = (s: Sheet) => {
  const d = decodePNG(Buffer.from(s.png));
  return {
    width: d.width,
    height: d.height,
    rgba: d.data as unknown as Uint8Array,
  };
};

/** Model pixels (not the backdrop) of the first tile, as a mask, and their mean brightness. */
function modelOf(s: Sheet) {
  const im = img(s);
  const t = s.tiles[0];
  const [br, bg, bb] = hex(s.backdrop);
  const mask = new Uint8Array(t.w * t.h);
  let sum = 0,
    n = 0;
  for (let y = 0; y < t.h; y++)
    for (let x = 0; x < t.w; x++) {
      const i = ((t.y + y) * im.width + t.x + x) * 4;
      const r = im.rgba[i],
        g = im.rgba[i + 1],
        b = im.rgba[i + 2];
      if (Math.abs(r - br) + Math.abs(g - bg) + Math.abs(b - bb) <= 6) continue;
      mask[y * t.w + x] = 1;
      sum += (r + g + b) / 3;
      n++;
    }
  return { mask, mean: n ? sum / n : 0, n, im, t };
}

test("flat studio: tops lighter than sides, sides lighter than undersides; clay unchanged", async () => {
  const { mesh } = await block();
  const l = unwrap(mesh, { size: 512 });
  const b = bake(mesh, l, { occlusion: false });
  const f = compose(mesh, l, b, [
    { id: "all", kind: "fill", colour: "#8a8c90" },
  ]);
  const tm = texturedMesh(mesh, l, f);
  const clayBefore = await studio.sheet(tm, { views: ["front"], tile: 700 });
  const mean = async (view: string) =>
    modelOf(
      await studio.sheet(tm, {
        mode: "textured",
        views: [view],
        tile: 700,
        edges: false,
        look: { preset: "flat_studio", ground: false },
      }),
    ).mean;
  const top = await mean("top"),
    side = await mean("front"),
    under = await mean("bottom");
  assert.ok(top > side + 15, `top ${top.toFixed(0)} side ${side.toFixed(0)}`);
  assert.ok(
    side > under + 15,
    `side ${side.toFixed(0)} under ${under.toFixed(0)}`,
  );
  // a clay sheet after a look sheet is the same picture as before it
  const clayAfter = await studio.sheet(tm, { views: ["front"], tile: 700 });
  assert.equal(diffCount(img(clayBefore), img(clayAfter)).pixels, 0);
  assert.doesNotMatch(clayAfter.light, /look:/);
});

test("flat studio: a contact shadow on the mat next to the model; the sheet says what is lit", async () => {
  const { mesh } = await block();
  const l = unwrap(mesh, { size: 512 });
  const b = bake(mesh, l, { occlusion: false });
  const f = compose(mesh, l, b, [
    { id: "all", kind: "fill", colour: "#8a8c90" },
  ]);
  const tm = texturedMesh(mesh, l, f);
  const view = {
    name: "above",
    camera: { az: 30, el: 55, distance: 0.45, fov: 30 },
  };
  const bare = modelOf(
    await studio.sheet(tm, {
      mode: "textured",
      views: [view],
      tile: 700,
      edges: false,
      look: { preset: "flat_studio", ground: false },
    }),
  );
  const t0 = performance.now();
  const s = await studio.sheet(tm, {
    mode: "textured",
    views: [view],
    tile: 700,
    edges: false,
    look: "flat_studio",
  });
  const ms = performance.now() - t0;
  assert.match(
    s.light,
    /^light: look: key toward \[-0\.45, 0\.8, 0\.45\] in the model's axes with cast shadows \(soft 2\.5 mm\), light from above 0\.9, the #8d9196 mat under the model along \[0, 1, 0\] on every tile but views from below, contact shadow from parts within 3 mm of it/,
  );
  // the same view without the contact shadow: darker mat pixels round the model, the model itself the same
  const plain = modelOf(
    await studio.sheet(tm, {
      mode: "textured",
      views: [view],
      tile: 700,
      edges: false,
      look: { preset: "flat_studio", contact: 0 },
    }),
  );
  const { im, t } = modelOf(s);
  let darker = 0,
    inModel = 0;
  for (let y = 0; y < t.h; y++)
    for (let x = 0; x < t.w; x++) {
      const i = ((t.y + y) * im.width + t.x + x) * 4;
      const d = plain.im.rgba[i] - im.rgba[i];
      if (bare.mask[y * t.w + x]) {
        if (Math.abs(d) > 2) inModel++;
      } else if (d >= 8) darker++;
    }
  assert.ok(darker > 2000, `darker mat pixels ${darker}`);
  // only the outline's blended pixels (the mat shows through them)
  assert.ok(
    inModel < bare.n * 0.01,
    `model pixels changed ${inModel} of ${bare.n}`,
  );
  assert.ok(ms < 30000, `${ms.toFixed(0)} ms`);
  await assert.rejects(
    studio.sheet(tm, {
      mode: "textured",
      views: [view],
      look: "studio" as never,
    }),
    /look: "studio" is not a look/,
  );
  await assert.rejects(
    studio.sheet(tm, { mode: "textured", views: [view], look: { top: 9 } }),
    /look: top 9 must be a number from 0 to 3/,
  );
});
