// The camera of a perspective picture of a soft craft in one call: from point pairs, or from the
// craft's outline plus part masks. The picture is the generated craft rendered through a known
// camera; both routes find that camera again and write the sheet.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { encodePng } from "../../../src/core3d/backends/picture.ts";
import { camBasis } from "../../../src/core3d/ref/campairs.ts";
import { meshCentre } from "../../../src/core3d/ref/camera.ts";
import { craftCamera } from "../../../src/core3d/ref/craftcam.ts";
import {
  depthRender,
  meshEdges,
  projectBasis,
  shadedRender,
} from "../../../src/core3d/ref/depth.ts";
import { craftParts, wholeCraft } from "../soft/viewcraft.ts";

const W = 640;
const H = 400;
const mesh = wholeCraft(craftParts({ v3: true }));
const centre = meshCentre({
  positions: mesh.positions,
  indices: mesh.triangles,
}).centre;
const truth = camBasis(
  { az: 38, el: 22, roll: 2, distance: 21, fov: 36, sx: 0, sy: 0 },
  centre,
  W,
  H,
);
const deg = (a: number[], b: number[]) =>
  (Math.acos(
    Math.min(1, Math.abs(a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!)),
  ) *
    180) /
  Math.PI;

async function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aa-craftcam-"));
  const pic = path.join(dir, "persp.png");
  await encodePng(shadedRender(mesh, truth, W, H), pic);
  const E = meshEdges(mesh);
  const D = depthRender(E, truth, W, H);
  const maskOf = (want: (b: string) => boolean) => {
    const m = new Uint8Array(W * H);
    for (let i = 0; i < m.length; i++)
      if (D.body[i]! >= 0 && want(E.bodies[D.body[i]!]!)) m[i] = 255;
    return m;
  };
  return { dir, pic, maskOf };
}

test("craft camera from the outline and three part masks finds the picture's camera", async () => {
  const { dir, pic, maskOf } = await setup();
  try {
    const sheet = path.join(dir, "sheet.png");
    const r = await craftCamera(mesh, pic, {
      outline: maskOf(() => true),
      parts: ["canopy", "fin", "nacelle"].map((b) => ({
        body: b,
        mask: maskOf((x) => x === b),
      })),
      sheet,
    });
    assert.equal(r.route, "outline and parts");
    const off = deg(r.basis.f, truth.f);
    assert.ok(
      off < 2,
      `view ${off.toFixed(2)} deg from the true one\n${r.lines.join("\n")}`,
    );
    assert.ok(r.overlap! > 0.95, r.lines.join("\n"));
    for (const p of r.parts) assert.ok(p.overlap > 0.8, r.lines.join("\n"));
    assert.ok(fs.statSync(sheet).size > 1000);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("craft camera from point pairs, measured against the same masks; refusal names both routes", async () => {
  const { dir, pic, maskOf } = await setup();
  try {
    const P = mesh.positions;
    const n = P.length / 3;
    const pairs = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => {
      const i = Math.floor(((k + 0.5) * n) / 8);
      const X: [number, number, number] = [
        P[3 * i]!,
        P[3 * i + 1]!,
        P[3 * i + 2]!,
      ];
      return { name: `p${k}`, model: X, picture: projectBasis(truth, X)! };
    });
    const r = await craftCamera(mesh, pic, {
      pairs,
      outline: maskOf(() => true),
      parts: [{ body: "fin", mask: maskOf((x) => x === "fin") }],
      sheet: path.join(dir, "pairs.png"),
    });
    assert.equal(r.route, "pairs");
    assert.ok(r.rmsPx! < 0.5, r.lines.join("\n"));
    assert.ok(deg(r.basis.f, truth.f) < 0.5);
    assert.ok(r.overlap! > 0.97, r.lines.join("\n"));
    await assert.rejects(
      craftCamera(mesh, pic, { outline: maskOf(() => true) }),
      /2 or 3 part masks/,
    );
    await assert.rejects(craftCamera(mesh, pic, {}), /"pairs".*"outline"/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
