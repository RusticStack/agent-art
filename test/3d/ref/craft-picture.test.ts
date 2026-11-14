// The perspective picture as a view to compare in: the generated craft rendered through a known
// camera is the picture; the camera is fitted from the outline and two part masks (a mirrored body
// counts with both copies, a part may be given as several polygons), stored and read back; per
// body the outline through the camera against its mask, in px and in metres at its depth.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { encodePng } from "../../../src/core3d/backends/picture.ts";
import { camBasis } from "../../../src/core3d/ref/campairs.ts";
import { meshCentre } from "../../../src/core3d/ref/camera.ts";
import {
  depthRender,
  meshEdges,
  shadedRender,
} from "../../../src/core3d/ref/depth.ts";
import { craftInPicture } from "../../../src/core3d/ref/craftview.ts";
import { perspectiveGaps } from "../../../src/core3d/compare/outlines.ts";
import { craftParts, wholeCraft } from "../soft/viewcraft.ts";

test("perspective numbers: a body moved up shows as a shift in px and in metres at its depth", () => {
  const W = 40;
  const H = 30;
  const seen = new Int32Array(W * H).fill(-1);
  const mask = new Uint8Array(W * H);
  for (let y = 10; y < 20; y++)
    for (let x = 10; x < 20; x++) {
      seen[(y - 4) * W + x] = 0; // the body drawn 4 px higher
      mask[y * W + x] = 255;
    }
  const iz = new Float64Array(W * H).fill(1 / 10); // 10 m away
  const g = perspectiveGaps(seen, ["pod"], iz, 100, W, H, [
    { body: "pod.m", mask },
  ]).gaps[0];
  assert.equal(g.body, "pod");
  assert.deepEqual(g.shift_px, [0, -4]);
  assert.equal(g.shift_m, 0.4); // 4 px at 10 m with a focal length of 100 px
  assert.ok(Math.abs(g.overlap - 60 / 140) < 1e-9, `overlap ${g.overlap}`);
});

test("craft in the picture: the camera from outline and parts, stored, and per-body numbers", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "craftpic-"));
  const truth = wholeCraft(craftParts({ v3: true }));
  const W = 640;
  const H = 400;
  const centre = meshCentre({
    positions: truth.positions,
    indices: truth.triangles,
  }).centre;
  const cam = camBasis(
    { az: 40, el: 24, roll: 2, distance: 20, fov: 36, sx: 0, sy: 0 },
    centre,
    W,
    H,
  );
  const pic = path.join(dir, "persp.png");
  await encodePng(shadedRender(truth, cam, W, H), pic);
  const E = meshEdges(truth);
  const D = depthRender(E, cam, W, H);
  const maskOf = (want: (b: string) => boolean) => {
    const m = new Uint8Array(W * H);
    for (let i = 0; i < m.length; i++)
      if (D.body[i]! >= 0 && want(E.bodies[D.body[i]!]!)) m[i] = 255;
    return m;
  };
  const store = path.join(dir, "camera.json");
  const spec = {
    picture: pic,
    outline: maskOf(() => true),
    parts: [
      { body: "fin.m", mask: maskOf((x) => x === "fin") },
      { body: "nacelle", mask: maskOf((x) => x === "nacelle") },
    ],
    compare: [
      { body: "pod", mask: maskOf((x) => x === "pod") },
      { body: "nacelle", mask: maskOf((x) => x === "nacelle") },
    ],
    store,
    beside: path.join(dir, "beside.png"),
  };
  const r = await craftInPicture(truth, spec);
  assert.ok(fs.existsSync(store));
  for (const g of r.gaps) {
    assert.ok(g.overlap > 0.85, `${g.body} overlap ${g.overlap}`);
    assert.ok(g.median_px < 3, `${g.body} median ${g.median_px} px`);
    assert.ok(g.median_m < 0.1, `${g.body} median ${g.median_m} m`);
  }
  assert.match(r.lines.join("\n"), /perspective pod: median/);
  // the second call reads the stored camera
  const again = await craftInPicture(truth, { ...spec, outline: undefined });
  assert.match(again.lines[0]!, /stored/);
});
