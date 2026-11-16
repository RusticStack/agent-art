// Weight edit by statement: set and scale a bone's share in a place, smooth, mirror one side onto
// the other, prune, lock; each reply says how many vertices changed.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  autoWeights,
  buildSkeleton,
  checkWeights,
  editWeights,
  shareOf,
} from "../../../src/core3d/rig/index.ts";
import { makeMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import { tube } from "./rigshapes.ts";

/** A tube from x -0.6 to 0.6 with a region per half, and a left and right bone. */
function bar() {
  const t = tube(1.2, 0.05, 41, 12);
  const P = Float64Array.from(t.positions);
  for (let i = 0; i < P.length; i += 3) P[i] -= 0.6;
  const T = t.triangles.length / 3;
  const region: number[] = [];
  for (let k = 0; k < T; k++) {
    let x = 0;
    for (let c = 0; c < 3; c++) x += P[3 * t.triangles[3 * k + c]] / 3;
    region.push(x > 0 ? 0 : 1);
  }
  const mesh = makeMesh({
    positions: P,
    triangles: t.triangles,
    region,
    regionNames: ["bar:left", "bar:right"],
  });
  const sk = buildSkeleton({
    mirror: "left",
    bones: [
      { name: "mid", head: [0, -0.01, 0], tail: [0, 0.01, 0] },
      { name: "arm.L", parent: "mid", head: [0.05, 0, 0], tail: [0.6, 0, 0] },
    ],
  }).skeleton;
  return { mesh, sk, w: autoWeights(mesh, sk).weights };
}

test("weight edit: set, scale, smooth, prune, lock; replies count the vertices changed", () => {
  const { mesh, sk, w } = bar();
  const nv = mesh.positions.length / 3;
  const L = sk.byName.get("arm.L")!,
    M = sk.byName.get("mid")!;
  const r = editWeights(mesh, sk, w, [
    {
      op: "set",
      bone: "mid",
      share: 0.5,
      where: { sphere: { centre: [0.3, 0, 0], radius: 0.06 } },
    },
    { op: "lock", bones: ["mid"] },
    { op: "smooth", where: { region: "left" }, passes: 2 },
    { op: "unlock" },
    {
      op: "scale",
      bone: "arm.L",
      factor: 0.5,
      where: {
        near: { bone: "arm.L", within: 0.06 },
        box: [
          [0.02, -1, -1],
          [0.12, 1, 1],
        ],
      },
    },
    { op: "prune", below: 0.2 },
  ]);
  assert.deepEqual(checkWeights(r.weights, nv, sk.bones.length), []);
  assert.match(
    r.lines[0],
    /^set mid to 0\.5 in sphere \[0\.3,0,0\] r 0\.06 m: \d+ of \d+ vertices changed$/,
  );
  assert.match(r.lines[1], /^lock mid: locked now mid$/);
  assert.match(
    r.lines[2],
    /^smooth 2 passes at 0\.5 in region left: \d+ vertices changed$/,
  );
  assert.match(
    r.lines[4],
    /^scale arm\.L by 0\.5 in box \[\[0\.02,-1,-1\],\[0\.12,1,1\]\], within 0\.06 m of arm\.L: [1-9]\d* of \d+ vertices changed$/,
  );
  assert.match(r.lines[5], /^prune shares under 0\.2: \d+ vertices changed$/);
  // the locked mid share survived the smoothing inside the sphere
  for (let v = 0; v < nv; v++) {
    const x = mesh.positions[3 * v];
    if (Math.abs(x - 0.3) < 0.01)
      assert.ok(
        Math.abs(shareOf(r.weights, v, M) - 0.5) < 1e-9,
        `mid at x ${x}: ${shareOf(r.weights, v, M)}`,
      );
  }
  void L;
  assert.throws(
    () =>
      editWeights(mesh, sk, w, [
        { op: "set", bone: "mid", share: 1, where: { region: "nope" } },
      ]),
    /region nope matches nothing \(regions: bar:left, bar:right\)/,
  );
  assert.throws(
    () =>
      editWeights(mesh, sk, w, [
        { op: "lock", bones: ["mid"] },
        { op: "set", bone: "mid", share: 1, where: {} },
      ]),
    /mid is locked; unlock it first/,
  );
  assert.throws(
    () =>
      editWeights(mesh, sk, w, [
        {
          op: "set",
          bone: "mid",
          share: 1,
          where: {
            box: [
              [5, 5, 5],
              [6, 6, 6],
            ],
          },
        },
      ]),
    /holds no vertex/,
  );
});

test("weight edit: mirror copies the left side onto the right with bone names swapped", () => {
  const { mesh, sk, w } = bar();
  const nv = mesh.positions.length / 3;
  const L = sk.byName.get("arm.L")!,
    R = sk.byName.get("arm.R")!;
  // spoil the right side, then mirror
  const spoilt = editWeights(mesh, sk, w, [
    { op: "set", bone: "mid", share: 0.9, where: { side: "right" } },
  ]).weights;
  const r = editWeights(mesh, sk, spoilt, [{ op: "mirror", from: "left" }]);
  assert.match(
    r.lines[0],
    /^mirror left to right: \d+ of \d+ vertices changed$/,
  );
  let worst = 0;
  for (let v = 0; v < nv; v++) {
    const x = mesh.positions[3 * v];
    if (x < -0.01) {
      // find the vertex at the mirrored place on the left
      for (let u = 0; u < nv; u++)
        if (
          Math.abs(mesh.positions[3 * u] + x) < 1e-9 &&
          Math.abs(mesh.positions[3 * u + 1] - mesh.positions[3 * v + 1]) <
            1e-9 &&
          Math.abs(mesh.positions[3 * u + 2] - mesh.positions[3 * v + 2]) < 1e-9
        )
          worst = Math.max(
            worst,
            Math.abs(shareOf(r.weights, v, R) - shareOf(w, u, L)),
          );
    }
  }
  assert.ok(worst < 1e-6, `mirror differs by ${worst}`);
});
