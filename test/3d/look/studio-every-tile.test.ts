// The flat studio on every tile: one studio colour behind the model in all eight views, the mat's
// shadows where the mat is seen, nothing of the mat in views from below, the top view's shadow the
// size of the model's own outline (not a large blot), the mat under a stated direction, and the
// value-step check of top, sides and under in the reply.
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
import { hex } from "./pixels.ts";

const studio = new Studio();
after(() => studio.close());

const pixels = (s: Sheet) => {
  const d = decodePNG(Buffer.from(s.png));
  return { w: d.width, data: d.data as unknown as Uint8Array };
};

async function model() {
  const { mesh } = await block();
  const l = unwrap(mesh, { size: 512 });
  const b = bake(mesh, l, { occlusion: false });
  const f = compose(mesh, l, b, [
    { id: "all", kind: "fill", colour: "#b0503c" },
  ]);
  return texturedMesh(mesh, l, f);
}

/** Per tile: pixels that differ between two sheets of the same views. */
function differ(a: Sheet, b: Sheet, name: string) {
  const t = a.tiles.find((x) => x.name === name)!;
  const A = pixels(a),
    B = pixels(b);
  let n = 0;
  for (let y = 0; y < t.h; y++)
    for (let x = 0; x < t.w; x++) {
      const i = ((t.y + y) * A.w + t.x + x) * 4;
      if (
        Math.abs(A.data[i] - B.data[i]) +
          Math.abs(A.data[i + 1] - B.data[i + 1]) +
          Math.abs(A.data[i + 2] - B.data[i + 2]) >
        12
      )
        n++;
    }
  return n;
}

/** Pixels of a tile unlike the backdrop. */
function notBackdrop(s: Sheet, name: string) {
  const t = s.tiles.find((x) => x.name === name)!;
  const P = pixels(s);
  const [r, g, b] = hex(s.backdrop);
  let n = 0;
  for (let y = 0; y < t.h; y++)
    for (let x = 0; x < t.w; x++) {
      const i = ((t.y + y) * P.w + t.x + x) * 4;
      if (
        Math.abs(P.data[i] - r) +
          Math.abs(P.data[i + 1] - g) +
          Math.abs(P.data[i + 2] - b) >
        12
      )
        n++;
    }
  return n;
}

test("flat studio: one studio colour on all eight tiles; the mat's shadows where seen, none from below", async () => {
  const tm = await model();
  const opts = { mode: "textured" as const, tile: 700, edges: false };
  const withMat = await studio.sheet(tm, { ...opts, look: "flat_studio" });
  const noMat = await studio.sheet(tm, {
    ...opts,
    look: { preset: "flat_studio", ground: false, backdrop: "#8d9196" },
  });
  assert.equal(withMat.tiles.length, 8);
  assert.notEqual(withMat.backdrop, "#4d6a86");
  const P = pixels(withMat);
  const [br, bg, bb] = hex(withMat.backdrop);
  // the corner of every tile is the studio colour
  for (const t of withMat.tiles) {
    const i = ((t.y + 2) * P.w + t.x + 2) * 4;
    assert.ok(
      Math.abs(P.data[i] - br) +
        Math.abs(P.data[i + 1] - bg) +
        Math.abs(P.data[i + 2] - bb) <=
        6,
      `tile ${t.name} corner is not the studio colour`,
    );
  }
  // seen from above, the mat carries shadows; from below, nothing of it
  assert.ok(differ(withMat, noMat, "top") > 500, "no shadow in the top view");
  assert.ok(
    differ(withMat, noMat, "front_left") > 500,
    "no shadow seen from above",
  );
  assert.equal(
    differ(withMat, noMat, "front_left_low"),
    0,
    "the mat shows from below",
  );
  // the top view's shadow is the model's own outline offset: about the model's size, not a blot
  const shadow = differ(withMat, noMat, "top");
  const body = notBackdrop(noMat, "top");
  assert.ok(shadow < body * 0.9, `top shadow ${shadow} px, model ${body} px`);
  assert.match(withMat.light, /soft 2.5 mm/);
});

test("flat studio: the mat under a stated direction, and the value steps of a colour in the reply", async () => {
  const tm = await model();
  const opts = {
    mode: "textured" as const,
    tile: 700,
    edges: false,
    views: ["front"],
  };
  const plain = await studio.sheet(tm, {
    ...opts,
    look: { preset: "flat_studio", ground: false, backdrop: "#8d9196" },
  });
  // seen from the front the default mat is edge-on; a mat behind the model (up toward the camera) shows the shadow
  const flat = await studio.sheet(tm, { ...opts, look: "flat_studio" });
  const behind = await studio.sheet(tm, {
    ...opts,
    look: { preset: "flat_studio", up: [0, 0, 1] },
  });
  assert.ok(differ(flat, plain, "front") < 200, "edge-on mat shows");
  assert.ok(
    differ(behind, flat, "front") > 500,
    "the mat behind shows no shadow",
  );
  const s = await studio.sheet(tm, {
    ...opts,
    look: { preset: "flat_studio", check: ["#808080", "#2a2c30"], step: 8 },
  });
  assert.ok(s.values, "no value check");
  const m = s.values!.match(
    /#808080 top (\d+), lit side (\d+), far side (\d+), under (\d+)/,
  )!;
  const [top, lit, far, under] = m.slice(1).map(Number);
  assert.ok(top > lit && lit > far && far > under, s.values!);
  assert.match(s.values!, /every step holds|steps UNDER 8/);
});
