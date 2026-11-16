// The final base topology: its hash is fixed (UVs, morphs and paint build on it), and the forehead
// and the sternum are crossed by mirror-symmetric planes instead of a midline crease.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadBase } from "../../../src/core3d/human/base.ts";
import { landmarkAt } from "../../../src/core3d/soft/fixed/index.ts";

export const FINAL_HASH = "45862f2685f45beb";

test("the base topology is the final one", () => {
  assert.equal(loadBase("female").hash, FINAL_HASH);
  assert.equal(loadBase("male").hash, FINAL_HASH);
});

/** Faces whose normal has no x part (mirror-symmetric) touching the midline between two heights. */
function symmetricAcross(
  sex: "female" | "male",
  y0: number,
  y1: number,
  zMin: number,
): number {
  const f = loadBase(sex);
  const P = f.positions;
  const T = f.triangles;
  let n = 0;
  for (let t = 0; t < T.length; t += 3) {
    const [a, b, c] = [T[t], T[t + 1], T[t + 2]];
    const xs = [P[a * 3], P[b * 3], P[c * 3]];
    if (!(Math.min(...xs) < -1e-4 && Math.max(...xs) > 1e-4)) continue;
    const y = (P[a * 3 + 1] + P[b * 3 + 1] + P[c * 3 + 1]) / 3;
    const z = (P[a * 3 + 2] + P[b * 3 + 2] + P[c * 3 + 2]) / 3;
    if (y < y0 || y > y1 || z < zMin) continue;
    const u = [
      P[b * 3] - P[a * 3],
      P[b * 3 + 1] - P[a * 3 + 1],
      P[b * 3 + 2] - P[a * 3 + 2],
    ];
    const v = [
      P[c * 3] - P[a * 3],
      P[c * 3 + 1] - P[a * 3 + 1],
      P[c * 3 + 2] - P[a * 3 + 2],
    ];
    const nx = u[1] * v[2] - u[2] * v[1];
    const ny = u[2] * v[0] - u[0] * v[2];
    const nz = u[0] * v[1] - u[1] * v[0];
    if (Math.abs(nx) / Math.hypot(nx, ny, nz) < 0.02) n++;
  }
  return n;
}

test("forehead and sternum are crossed by mirror-symmetric planes", () => {
  for (const sex of ["female", "male"] as const) {
    const f = loadBase(sex);
    const nose = landmarkAt(f, "nose_tip");
    const navel = landmarkAt(f, "navel");
    // forehead: from the brows up to the hairline
    assert.ok(
      symmetricAcross(sex, nose[1] + 0.04, nose[1] + 0.13, nose[2] - 0.06) >= 4,
      `${sex} forehead`,
    );
    // sternum and abdomen: from the navel up to the pit of the neck
    assert.ok(
      symmetricAcross(sex, navel[1] + 0.05, navel[1] + 0.33, navel[2] - 0.08) >=
        6,
      `${sex} sternum`,
    );
  }
});
