// Shading that shows material: metal reflects the studio's own environment (and goes dark without
// it), a key light fixed in world axes from a stated direction, the baked occlusion at a stated
// strength, glass drawn see-through in the textured mode, and the model beside a picture through
// that picture's camera.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodePNG, encodePNG } from "../../../src/base/png.js";
import { Studio } from "../../../src/core3d/look/sheet.ts";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { lookCameraOf } from "../../../src/core3d/surface/guide.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import type { LayerSpec } from "../../../src/core3d/surface/layers.ts";
import type { Assignment } from "../../../src/core3d/surface/materials.ts";
import { texturedMesh } from "../../../src/core3d/surface/look.ts";
import type { TexturedOptions } from "../../../src/core3d/surface/look.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { block, round } from "./solids.ts";
import { lookAt, truthPicture } from "./truthpic.ts";

const studio = new Studio();
after(() => studio.close());
const BACK = [0x4d, 0x6a, 0x86];
const BAND = [0x1c, 0x21, 0x27];

/** Mean brightness of the model's pixels (those not the backdrop) and how many there are. */
function modelPixels(png: Uint8Array) {
  const img = decodePNG(Buffer.from(png));
  let n = 0,
    sum = 0,
    sum2 = 0;
  for (let i = 0; i < img.width * img.height; i++) {
    const r = img.data[i * 4],
      g = img.data[i * 4 + 1],
      b = img.data[i * 4 + 2];
    if (
      Math.abs(r - BACK[0]) + Math.abs(g - BACK[1]) + Math.abs(b - BACK[2]) <
      12
    )
      continue;
    // the label band and its text
    if (
      Math.abs(r - BAND[0]) + Math.abs(g - BAND[1]) + Math.abs(b - BAND[2]) <
      10
    )
      continue;
    if (r > 225 && g > 230 && b > 235) continue;
    const l = (r + g + b) / 3;
    n++;
    sum += l;
    sum2 += l * l;
  }
  const mean = sum / Math.max(1, n);
  return {
    n,
    mean,
    spread: Math.sqrt(Math.max(0, sum2 / Math.max(1, n) - mean * mean)),
  };
}

async function draw(
  which: "round" | "block",
  assign: Assignment[],
  layers: LayerSpec[],
  opts: TexturedOptions,
  sheet: Parameters<Studio["sheet"]>[1],
  rays: number | false = false,
) {
  const { mesh } = which === "round" ? await round() : await block();
  const l = unwrap(mesh, { size: 512 });
  const b = bake(mesh, l, { occlusion: rays === false ? false : { rays } });
  const f = compose(mesh, l, b, layers, {}, {}, { assign });
  return studio.sheet(texturedMesh(mesh, l, f, opts), {
    mode: "textured",
    tile: 700,
    edges: false,
    ...sheet,
  });
}

test("metal reflects the studio environment; without it, it goes dark", async () => {
  const metal: Assignment[] = [{ body: "rod", material: "bare_metal" }];
  const env = modelPixels(
    (await draw("round", metal, [], {}, { views: ["front_left"] })).png,
  );
  const none = modelPixels(
    (
      await draw(
        "round",
        metal,
        [],
        { environment: false },
        { views: ["front_left"] },
      )
    ).png,
  );
  assert.ok(
    env.mean > none.mean * 1.4,
    `with ${env.mean.toFixed(1)}, without ${none.mean.toFixed(1)}`,
  );
  // reflections vary across the curve: bands of light and dark
  assert.ok(env.spread > 25, `spread ${env.spread.toFixed(1)}`);
});

test("the key light fixed in world axes from a stated direction", async () => {
  const paint: Assignment[] = [{ body: "blk", material: "polymer_matte" }];
  const over = modelPixels(
    (
      await draw(
        "block",
        paint,
        [],
        {},
        { views: ["top"], light: { key: [0, 1, 0], space: "world" } },
      )
    ).png,
  );
  const under = modelPixels(
    (
      await draw(
        "block",
        paint,
        [],
        {},
        { views: ["top"], light: { key: [0, -1, 0], space: "world" } },
      )
    ).png,
  );
  assert.ok(
    over.mean > under.mean + 8,
    `from above ${over.mean.toFixed(1)}, from below ${under.mean.toFixed(1)}`,
  );
});

test("the baked occlusion at a stated strength darkens the indirect light", async () => {
  const paint: Assignment[] = [{ body: "blk", material: "painted_metal" }];
  const v = { views: ["front_left" as const] };
  const off = modelPixels(
    (await draw("block", paint, [], { occlusion: 0 }, v, 16)).png,
  );
  const on = modelPixels(
    (await draw("block", paint, [], { occlusion: 1 }, v, 16)).png,
  );
  assert.ok(
    on.mean < off.mean - 0.3,
    `occlusion 1: ${on.mean.toFixed(2)}, 0: ${off.mean.toFixed(2)}`,
  );
  await assert.rejects(
    draw("block", paint, [], { occlusion: 2 }, v),
    /occlusion strength 2 must be 0 to 1/,
  );
});

test("glass is see-through in the textured mode", async () => {
  const solid: Assignment[] = [{ body: "blk", material: "polymer_matte" }];
  const glass: Assignment[] = [
    ...solid,
    { region: "pk", material: "glass" },
    { region: "bs", material: "glass" },
  ];
  const a = (await draw("block", solid, [], {}, { views: ["top"] })).png;
  const b = (await draw("block", glass, [], {}, { views: ["top"] })).png;
  assert.notDeepEqual(Buffer.from(a), Buffer.from(b));
});

test("the model beside a picture, through that picture's camera, textured", async () => {
  const { mesh } = await block();
  const W = 480,
    H = 360;
  const cam = lookAt([0.2, 0.14, 0.08], [0, 0.02, 0], 520, W, H);
  const pic = truthPicture(
    mesh,
    { colour: { blk: [70, 92, 140], fin: [70, 92, 140] } },
    cam,
    W,
    H,
    [0.3, 1, 0.45],
  );
  const dir = mkdtempSync(join(tmpdir(), "beside-"));
  try {
    const file = join(dir, "pic.png");
    writeFileSync(file, encodePNG(W, H, pic.data));
    const c = lookCameraOf(cam, W, H, 0.25);
    const s = await draw(
      "block",
      [{ body: "blk", material: "painted_metal" }],
      [],
      { occlusion: 0.6 },
      {
        views: [],
        reference: {
          file,
          view: {
            camera: {
              fov: c.fov,
              matrix: c.matrix,
              projection: c.projection,
              aspect: c.aspect,
            },
            name: "picture",
          },
          overlay: false,
        },
        light: { key: [0.3, 1, 0.45], space: "world" },
      },
    );
    assert.ok(s.width > 0 && s.tiles.length >= 2, `${s.tiles.length} tiles`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
