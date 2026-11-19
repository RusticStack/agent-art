// Studio sheet: backend, framing, identical light, exposure, reference beside the model.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  Studio,
  resolveView,
  DEFAULT_VIEWS,
} from "../../../src/core3d/look/sheet.ts";
import {
  box,
  facetedSphere,
  holedPlate,
  slottedBlock,
  turnY90,
} from "./solids.ts";
import { diffCount, hex, modelPixels, tones } from "./pixels.ts";

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
);
let studio: Studio;
before(async () => {
  studio = new Studio();
});
after(async () => {
  await studio.close();
});

test("backend: a mesh goes in, a PNG comes out", async () => {
  const s = await studio.sheet(box(1, 1, 1), { views: ["front"], tile: 700 });
  assert.deepEqual(
    [...s.png.subarray(0, 8)],
    [137, 80, 78, 71, 13, 10, 26, 10],
  );
  assert.equal(s.tiles.length, 1);
  assert.equal(s.tiles[0].w, 700);
});

test("backend: a missing browser says how to install it", () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "look-nobrowser-"));
  const code = `import { Renderer } from ${JSON.stringify(pathToFileURL(path.join(ROOT, "src/core3d/backends/renderer.ts")).href)};
const r = new Renderer(); try { await r.start(); console.log('started'); } catch (e) { console.log(e.message); } await r.close();`;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", code], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 60000,
    env: {
      ...process.env,
      PLAYWRIGHT_BROWSERS_PATH: empty,
      AGENT_ART_RENDERER: "browser",
    },
  });
  assert.match(run.stdout, /not installed.*agent-art setup 3d/);
});

test("bad input is refused with a reason", async () => {
  await assert.rejects(
    studio.sheet({ positions: [0, 0, 0, 1, 0, 0], indices: [0, 1, 2] }),
    /fewer than 3 vertices|points at vertex/,
  );
  await assert.rejects(
    studio.sheet(box(1, 1, 1), { tile: 300 }),
    /700 px minimum/,
  );
  assert.throws(() => resolveView("sideways"), /unknown view "sideways"/);
  assert.deepEqual(resolveView("30:-10"), {
    name: "az30_el-10",
    az: 30,
    el: -10,
  });
});

test("sheet: 8 labelled tiles of at least 700 px, model fills 70% of each tile", async () => {
  for (const m of [slottedBlock(), facetedSphere(), holedPlate()]) {
    const s = await studio.sheet(m);
    assert.deepEqual(
      s.views.map((v) => v.name),
      DEFAULT_VIEWS,
    );
    const img = await studio.decode(s.png);
    for (const t of s.tiles) {
      assert.ok(t.w >= 700 && t.h >= 700);
      const px = modelPixels(img, t, s.backdrop);
      const cover = Math.max(px.w, px.h) / Math.max(t.w, t.h);
      assert.ok(
        cover >= 0.7,
        `${t.name}: model covers ${(cover * 100).toFixed(1)}%`,
      );
    }
  }
});

test("light: a cube turned 90 degrees gives the same picture; same call twice, same bytes", async () => {
  const opts = { views: ["front_left", "top", "front_left_low"], tile: 700 };
  const cube = box(1, 1, 1);
  const a = await studio.sheet(cube, opts);
  const b = await studio.sheet(turnY90(cube, 1), opts);
  const again = await studio.sheet(cube, opts);
  const d = diffCount(await studio.decode(a.png), await studio.decode(b.png));
  // Rasterisation of a turned (re-ordered) mesh may move edge pixels; the faces must not change.
  console.log(
    `turned cube: ${d.pixels} px differ of ${a.width * a.height}, max delta ${d.maxDelta}`,
  );
  assert.ok(
    d.pixels < 0.002 * a.width * a.height,
    `turned cube differs in ${d.pixels} px (max delta ${d.maxDelta})`,
  );
  assert.deepEqual(Buffer.from(again.png), Buffer.from(a.png));
});

test("exposure: white not clipped, near-black not crushed, backdrop differs from all", async () => {
  const back = hex("#4d6a86");
  const facesOf = async (clay: string) => {
    const s = await studio.sheet(box(1, 1, 1), {
      views: ["front_left", "front_left_low"],
      tile: 700,
      clay,
      edges: false,
    });
    const img = await studio.decode(s.png);
    // tolerance 40 (sum of channel differences): a face this close to the backdrop is not counted
    // a face is a tone held by at least 5% of the model's pixels (edge antialiasing is not)
    return s.tiles.map((t) => {
      const px = modelPixels(img, t, s.backdrop, 40);
      return [...tones(px.lum, px.count * 0.05).keys()];
    });
  };
  const white = await facesOf("#ffffff");
  const grey = await facesOf("#808080");
  const dark = await facesOf("#1a1a1a");
  for (const tiles of [white, grey, dark])
    for (const f of tiles) {
      assert.equal(
        f.length,
        3,
        `three visible faces, each apart from the backdrop, with three tones: ${f}`,
      );
    }
  assert.ok(Math.max(...white.flat()) < 255, `white faces ${white}`);
  // undersides lit by the bounce light from below: not near black (was 9 before the bounce light)
  assert.ok(Math.min(...dark.flat()) >= 16, `dark faces ${dark}`);
  for (const tiles of [white, grey, dark])
    for (const f of tiles)
      for (let i = 1; i < f.length; i++)
        // 6 on the browser; 5 on the cpu renderer (B5: dark clay 18, 23, 37 against 18, 24, 37)
        assert.ok(f[i] - f[i - 1] >= 5, `faces too close: ${f}`);
  console.log(
    `exposure (max channel per face): white ${JSON.stringify(white)} grey ${JSON.stringify(grey)} dark ${JSON.stringify(dark)} backdrop ${back}`,
  );
});

test("reference: crop and model side by side at the same height, the other views below", async () => {
  const W = 400,
    H = 300;
  const rgba = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    rgba[i * 4] = i % W < 200 ? 220 : 30;
    rgba[i * 4 + 1] = 90;
    rgba[i * 4 + 2] = 40;
    rgba[i * 4 + 3] = 255;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "look-ref-"));
  const pic = path.join(dir, "ref.png");
  fs.writeFileSync(pic, await studio.encode(W, H, rgba));
  const s = await studio.sheet(slottedBlock(), {
    reference: { file: pic, crop: [100, 50, 200, 100], view: "front" },
    views: ["front_left", "top"],
  });
  const [ref, model, ...rest] = s.tiles;
  assert.equal(ref.name, "reference");
  assert.equal(model.name, "front");
  assert.equal(ref.h, model.h);
  assert.equal(ref.y, model.y);
  assert.ok(model.x >= ref.x + ref.w);
  assert.ok(rest.every((t) => t.y > ref.y + ref.h));
  const img = await studio.decode(s.png);
  const at = (x: number, y: number) => [
    ...img.rgba.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 3),
  ];
  // crop x 100..300 of a picture that turns from red to dark at x 200: left half red, right half dark
  assert.ok(at(ref.x + ref.w / 4, ref.y + ref.h / 2)[0] > 200);
  assert.ok(at(ref.x + (3 * ref.w) / 4, ref.y + ref.h / 2)[0] < 50);
  const px = modelPixels(img, model, s.backdrop);
  assert.ok(Math.max(px.w / model.w, px.h / model.h) >= 0.7);
});
