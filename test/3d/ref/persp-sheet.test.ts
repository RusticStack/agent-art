// The sheet camera of a perspective picture: the look service's matrix and projection put every
// model point where the picture's camera does, for the whole picture and for a crop.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sheetCamera } from "../../../src/core3d/ref/persp-sheet.ts";
import { project, type V3 } from "../../../src/core3d/ref/perspective.ts";
import { parseArgs } from "../../../src/core3d/look/cli.ts";
import { BODIES, CAMERAS, H0, W0 } from "./perspective-scene.ts";

/** A world point through a look camera, as three.js draws it, to pixels of the rect. */
function through(
  c: ReturnType<typeof sheetCamera>,
  X: V3,
  w: number,
  h: number,
): [number, number] {
  const m = c.matrix;
  const d = [X[0] - m[12]!, X[1] - m[13]!, X[2] - m[14]!];
  const cam = [0, 1, 2].map(
    (k) => d[0]! * m[4 * k]! + d[1]! * m[4 * k + 1]! + d[2]! * m[4 * k + 2]!,
  );
  const P = c.projection;
  const clip = [0, 1, 3].map(
    (r) =>
      P[r]! * cam[0]! + P[4 + r]! * cam[1]! + P[8 + r]! * cam[2]! + P[12 + r]!,
  );
  const nx = clip[0]! / clip[2]!;
  const ny = clip[1]! / clip[2]!;
  return [((nx + 1) / 2) * w, ((1 - ny) / 2) * h];
}

test("the sheet camera puts model points where the picture's camera does, whole and cropped", () => {
  const B = CAMERAS.high_front!;
  for (const crop of [
    [0, 0, W0, H0],
    [300, 250, 640, 400],
  ] as [number, number, number, number][]) {
    const c = sheetCamera(B, crop);
    assert.ok(Math.abs(c.aspect - crop[2] / crop[3]) < 1e-12);
    for (const b of BODIES) {
      const X: V3 = [b.hw, b.y[0], b.z[1]];
      const p = project(B, X)!;
      const q = through(c, X, crop[2], crop[3]);
      assert.ok(
        Math.hypot(q[0] + crop[0] - p[0], q[1] + crop[1] - p[1]) < 1e-3,
        `${b.name}: ${q} vs ${p}`,
      );
    }
  }
});

test("the look CLI takes a perspective picture from a tracing document", () => {
  assert.throws(
    () =>
      parseArgs([
        "m.json",
        "o.png",
        "--ref-state",
        "d.json",
        "--ref-mpp",
        "0.001",
      ]),
    /--ref-state takes the picture and its camera from the document/,
  );
});
