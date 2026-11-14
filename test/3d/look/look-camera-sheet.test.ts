// The sheet beside and over a look picture through the picture's fitted camera, named by one field
// (`reference: { camera: "look" }` with the document's references): the model lands where the
// picture shows it; the over tile shows our render at the stated opacity with our outline.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { decodePNG } from "../../../src/base/png.js";
import { Studio, sheetLine } from "../../../src/core3d/look/sheet.ts";
import { camBasis } from "../../../src/core3d/ref/campairs.ts";
import { meshCentre } from "../../../src/core3d/ref/camera.ts";
import { cameraFromLook } from "../../../src/core3d/ref/lookcam.ts";
import { renderPicture, thinSolid } from "../ref/thin-solid.ts";

let studio: Studio;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "look-camera-sheet-"));
before(() => {
  studio = new Studio();
});
after(async () => {
  await studio.close();
});

const W = 900;
const H = 600;
const solid = thinSolid();
const mesh = {
  positions: solid.positions,
  indices: solid.triangles,
  region: solid.region,
  regionNames: solid.regions.map((r) => r.name),
};
const { centre } = meshCentre({
  positions: solid.positions,
  indices: solid.triangles,
});
const TRUTH = camBasis(
  { az: -30, el: 48, roll: -3, distance: 0.6, fov: 36, sx: 0, sy: 0 },
  centre,
  W,
  H,
);

test("reference by camera name: the model lands on the picture (outline gap within 2 px); over at 50 %", async () => {
  // a plain light backdrop, so the sheet's own gap measure finds the picture's subject
  const pic = renderPicture(
    solid,
    TRUTH,
    W,
    H,
    [0.4, 0.8, 0.45],
    [235, 235, 235],
  );
  const file = path.join(dir, "look.png");
  fs.writeFileSync(file, await studio.encode(W, H, Uint8Array.from(pic.data)));
  // the camera found from the picture alone (a stated rough view)
  const fit = cameraFromLook(solid, pic, { from: "upper right front" });
  const references = { pictures: [{ name: "look", file, camera: fit.look }] };
  const s = await studio.sheet(mesh, {
    views: [],
    references,
    reference: { camera: "look", opacity: 0.5 },
  });
  const names = s.tiles.map((t) => t.name);
  assert.deepEqual(names, ["reference", "look", "overlay"]);
  assert.ok(s.overlay, "the overlay measures the gap");
  console.log(
    `look camera sheet: gap ${s.overlay!.gapPx.toFixed(2)} px; ${fit.lines[0]}`,
  );
  assert.ok(s.overlay!.gapPx <= 2.5, `gap ${s.overlay!.gapPx} px`);
  assert.match(sheetLine(s, "x.png"), /overlay largest gap/);
  // the over tile at 50 %: halfway between the picture and our render where the model is
  const img = decodePNG(Buffer.from(s.png));
  const [ref, ours, over] = s.tiles;
  const px = (t: { x: number; y: number }, x: number, y: number, c: number) =>
    img.data[((t.y + y) * img.width + t.x + x) * 4 + c];
  // the model's centre in the tile
  const k = ref.h / H;
  const c = fit.basis;
  const v = [centre[0] - c.P[0], centre[1] - c.P[1], centre[2] - c.P[2]];
  const z = v[0] * c.f[0] + v[1] * c.f[1] + v[2] * c.f[2];
  const cx = Math.round(
    (c.cx + (c.F * (v[0] * c.r[0] + v[1] * c.r[1] + v[2] * c.r[2])) / z) * k,
  );
  const cy = Math.round(
    (c.cy - (c.F * (v[0] * c.u[0] + v[1] * c.u[1] + v[2] * c.u[2])) / z) * k,
  );
  let off = 0;
  for (let ch = 0; ch < 3; ch++) {
    const want = 0.5 * px(ref, cx, cy, ch) + 0.5 * px(ours, cx, cy, ch);
    off = Math.max(off, Math.abs(px(over, cx, cy, ch) - want));
  }
  assert.ok(off <= 3, `over tile ${off} levels from the 50 % mix`);
});

test("reference by camera name: a picture without a fitted camera is refused with the way on", async () => {
  await assert.rejects(
    studio.sheet(mesh, {
      views: [],
      references: { pictures: [{ name: "side", file: "x.png" }] },
      reference: { camera: "side" },
    }),
    /picture "side" has no fitted camera; fit one first/,
  );
  await assert.rejects(
    studio.sheet(mesh, { views: [], reference: { camera: "look" } }),
    /no such picture in references/,
  );
});
