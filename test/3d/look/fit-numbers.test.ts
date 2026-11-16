// The fit check in numbers: a picture region and a model region, mean colour and lightness
// spread of both, and "ours is N % lighter / darker and M % livelier / flatter".
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Studio } from "../../../src/core3d/look/sheet.ts";
import { materialTile } from "../../../src/core3d/look/material-tile.ts";
import { fitResult, pictureStats } from "../../../src/core3d/look/fit.ts";
import { ball, bevelBox, join } from "./lookshapes.ts";

let studio: Studio;
let dir: string;
let pic: string;
before(async () => {
  studio = new Studio();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "fit-"));
  // a generated picture 200 x 100: left half black, right half white, a red square at (20..40, 20..40)
  const W = 200,
    H = 100;
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const v = x < 100 ? 0 : 255;
      rgba.set([v, v, v, 255], i);
      if (x >= 20 && x < 40 && y >= 20 && y < 40) rgba.set([200, 0, 0, 255], i);
    }
  pic = path.join(dir, "p.png");
  fs.writeFileSync(pic, await studio.encode(W, H, rgba));
});
after(async () => {
  await studio.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("picture side: box and polygon, mean and spread", async () => {
  const red = await pictureStats(pic, { box: [20, 20, 40, 40] });
  assert.equal(red.n, 400);
  assert.deepEqual(red.rgb.map(Math.round), [200, 0, 0]);
  assert.equal(Math.round(red.sd), 0);
  const split = await pictureStats(pic, { box: [90, 50, 110, 60] });
  assert.ok(
    Math.abs(split.mean - 127.5) < 1 && Math.abs(split.sd - 127.5) < 1,
    `${split.mean} ${split.sd}`,
  );
  const tri = await pictureStats(pic, {
    points: [
      [110, 10],
      [190, 10],
      [150, 90],
    ],
  });
  assert.equal(Math.round(tri.mean), 255);
  await assert.rejects(pictureStats(pic, { box: [5, 5, 1, 1] }), /x1 > x0/);
  const r = fitResult("plate", "front", split, {
    ...split,
    mean: split.mean * 1.2,
    sd: split.sd * 0.5,
  });
  assert.equal(r.lighter_pct, 20);
  assert.equal(r.spread_pct, -50);
  assert.match(
    r.text,
    /^fit plate in front: ours is 20 % lighter and 50 % flatter \(spread\) than the picture/,
  );
});

test("sheet fit: the model region's drawn pixels against the picture region, per model tile", async () => {
  const m = join([
    ball("red", [0.06, 0, 0], 0.04),
    bevelBox("plate", [-0.06, 0, 0], [0.08, 0.08, 0.02], 0.004),
  ]);
  const s = await studio.sheet(m, {
    views: ["front", "front_left"],
    tile: 700,
    edges: false,
    assign: [
      {
        region: "red",
        material: { colour: "#c80000", roughness: 0.6, metallic: 0 },
      },
      {
        region: "plate",
        material: { colour: "#808080", roughness: 0.8, metallic: 0 },
      },
    ],
    fit: [
      {
        name: "capsule",
        region: "red",
        picture: { file: pic, box: [20, 20, 40, 40] },
      },
      {
        region: "plate",
        picture: { file: pic, box: [120, 10, 180, 90] },
        view: "front",
      },
    ],
  });
  assert.equal(s.fit?.length, 3);
  const cap = s.fit!.filter((f) => f.name === "capsule");
  assert.deepEqual(
    cap.map((f) => f.view),
    ["front", "front_left"],
  );
  for (const f of cap) {
    assert.ok(f.model.n > 2000, `${f.model.n} px`);
    assert.ok(f.model.rgb[0] > f.model.rgb[1] + 40, "red drawn red");
    assert.ok(f.model.sd > 1, "a lit ball has a spread");
  }
  const pl = s.fit!.find((f) => f.name === "plate")!;
  assert.equal(pl.view, "front");
  assert.ok(
    pl.lighter_pct < -20,
    `the grey plate is darker than white: ${pl.lighter_pct} %`,
  );
  assert.match(pl.text, /^fit plate in front: ours is \d+ % darker/);
  await assert.rejects(
    studio.sheet(m, {
      views: ["front"],
      tile: 700,
      fit: [{ region: "wing", picture: { file: pic, box: [0, 0, 10, 10] } }],
    }),
    /region wing matches no region/,
  );
  await assert.rejects(
    studio.sheet(m, {
      views: ["front"],
      tile: 700,
      fit: [{ region: "red", picture: { box: [0, 0, 10, 10] } }],
    }),
    /needs picture\.file, or a reference/,
  );
});

test("material tile fit: a swatch against a picture region of that material", async () => {
  const s = await materialTile(studio, {
    materials: {
      plate: { colour: "#303438", roughness: 0.4, metallic: 0.3 },
      grip: { from: "rubber" },
    },
    environment: "bench",
    fit: [
      { material: "plate", picture: { file: pic, box: [120, 10, 180, 90] } },
    ],
  });
  assert.equal(s.fit?.length, 1);
  assert.equal(s.fit![0].view, "plate");
  assert.ok(s.fit![0].model.n > 1000);
  assert.match(s.environment ?? "", /^environment bench/);
});
