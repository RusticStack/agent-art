// The frame vocabulary: axes, views, planes, sides, the face frame rule, rotations, one-line placements.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  basisXYZ,
  describeDirection,
  eulerXYZ,
  faceFrame,
  FRAME_HELP,
  placementLine,
  VIEW_ANGLES,
} from "../../../src/core3d/place/frame.ts";
import type { Vec3 } from "../../../src/core3d/place/frame.ts";

const near = (a: number[], b: number[], tol = 1e-9) =>
  a.forEach((x, i) => assert.ok(Math.abs(x - b[i]!) < tol, `${a} vs ${b}`));

test("help text names the convention, views, planes, sides and the face frame rule", () => {
  for (const word of [
    "Y up",
    "faces +Z",
    "left side is +X",
    "front_left 45:30",
    "_low",
    "X = 0",
    ".left",
    "across = up x normal",
    "order XYZ",
  ])
    assert.ok(FRAME_HELP.includes(word), word);
  assert.deepEqual(VIEW_ANGLES.left, [90, 0]);
  assert.deepEqual(VIEW_ANGLES.back_right_low, [-135, -30]);
});

test("face frame: front, top, a slant and a side; right-handed with the normal", () => {
  const front = faceFrame([0, 0, 1]);
  near(front.across, [1, 0, 0]);
  near(front.up, [0, 1, 0]);
  const top = faceFrame([0, 1, 0]);
  near(top.across, [1, 0, 0]);
  near(top.up, [0, 0, -1]);
  const left = faceFrame([1, 0, 0]);
  near(left.across, [0, 0, -1]);
  near(left.up, [0, 1, 0]);
  const s = Math.SQRT1_2;
  const slant = faceFrame([0, s, s]);
  near(slant.across, [1, 0, 0]);
  near(slant.up, [0, s, -s]);
  for (const f of [front, top, left, slant]) {
    const c: Vec3 = [
      f.across[1] * f.up[2] - f.across[2] * f.up[1],
      f.across[2] * f.up[0] - f.across[0] * f.up[2],
      f.across[0] * f.up[1] - f.across[1] * f.up[0],
    ];
    near(c, f.normal);
  }
});

test("rotation: degrees XYZ round trip through a basis", () => {
  for (const r of [
    [0, 0, 0],
    [30, 0, 0],
    [0, -45, 0],
    [10, 20, 30],
    [-80, 60, 170],
  ] as Vec3[]) {
    const [x, y, z] = basisXYZ(r);
    near(eulerXYZ(x, y, z), r, 1e-6);
  }
  // the top-face frame as a part's axes: across X, up -Z, normal +Y is a turn of -90 about X
  const t = faceFrame([0, 1, 0]);
  near(eulerXYZ(t.across, t.up, t.normal), [-90, 0, 0], 1e-6);
});

test("a placement is one line with metres, the facing direction and its word", () => {
  const line = placementLine({
    name: "grip.left",
    centre: [0.02, 0.01, 0.1],
    size: [0.04, 0.02, 0.01],
    facing: [0, 1, 0],
    rotation: [-90, 0, 0],
  });
  assert.equal(
    line,
    "grip.left: centre (0.020, 0.010, 0.100) m, 0.040 w x 0.020 h x 0.010 d m, faces +Y (up), turned -90.0/0.0/0.0 deg",
  );
  assert.equal(describeDirection([0, 0, -2]), "-Z (back)");
  assert.match(describeDirection([0, 1, 1]), /mostly (up|front)/);
});
