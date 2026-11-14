// Regions by name through the perspective camera: a body by name and a box in metres are drawn on
// the beside sheet (on the picture and on the model), and the form measure's rows come for the
// same names in the same call.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { decode, encodePng } from "../../../src/core3d/backends/picture.ts";
import { camBasis } from "../../../src/core3d/ref/campairs.ts";
import { shadedRender } from "../../../src/core3d/ref/depth.ts";
import { craftInPicture } from "../../../src/core3d/ref/craftview.ts";
import { podPair } from "../compare/formshapes.ts";

test("regions by body name and by box are drawn through the camera and measured by the same names", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "persp-regions-"));
  const { refs, box, pic } = podPair(dir);
  const W = 480;
  const H = 320;
  const cam = camBasis(
    { az: 35, el: 20, roll: 0, distance: 12, fov: 35, sx: 0, sy: 0 },
    [3, 0, 0],
    W,
    H,
  );
  const picture = path.join(dir, "persp.png");
  await encodePng(shadedRender(pic, cam, W, H), picture);
  const store = path.join(dir, "camera.json");
  fs.writeFileSync(
    store,
    JSON.stringify({ basis: cam, fov: 35, lines: ["known camera"] }),
  );
  const beside = path.join(dir, "beside.png");
  const regions = [
    { name: "whole", body: "pod" },
    {
      name: "nose",
      span: [2.4, 3.6] as [number, number],
      length: [1, 2] as [number, number],
    },
  ];
  const r = await craftInPicture(box, {
    picture,
    store,
    beside,
    regions,
    form: { refs },
  });
  const text = r.lines.join("\n");
  assert.match(text, /region whole: drawn \(\d+ triangles/);
  assert.match(text, /region nose: drawn \(\d+ triangles/);
  assert.match(
    text,
    /form measure \(per region: picture \/ model\):\nwhole \(x 2\.4 to 3\.6/,
  );
  assert.match(text, /\nnose \(x 2\.4 to 3\.6, z 1 to 2 m/);
  assert.match(text, /\nworst: (whole|nose), /);
  // the first region's colour on both tiles
  const img = await decode(beside);
  assert.equal(img.width, 2 * W);
  let left = 0;
  let right = 0;
  for (let y = 0; y < img.height; y++)
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * img.channels;
      const [R, G, B] = [img.data[i], img.data[i + 1], img.data[i + 2]];
      if (R > 230 && G > 190 && G < 235 && B < 120) x < W ? left++ : right++;
    }
  assert.ok(
    left > 50 && right > 50,
    `region pixels left ${left}, right ${right}`,
  );
});
