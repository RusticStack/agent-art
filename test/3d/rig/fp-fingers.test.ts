// The first-person hands' fingers: every joint inside its stated range after a compose, free
// fingers curled, never a backward bend; and the cut arms skin exactly like the full body at the
// same joint angles (no weight or corrective lost in the cut).
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadBase } from "../../../src/core3d/human/base.ts";
import { baseRig } from "../../../src/core3d/human/rig.ts";
import { landmarkAt } from "../../../src/core3d/soft/fixed/mesh.ts";
import { testCarbine } from "./fp-gun.ts";
import {
  FP_COMPOSITIONS,
  fpCompose,
  fpRest,
  fpRig,
  fpSkin,
} from "../../../src/core3d/rig/fparms.ts";
import {
  FINGER_RANGES,
  RELAXED,
  clampFingers,
  fingerIssues,
} from "../../../src/core3d/rig/fpfingers.ts";
import { handShape } from "../../../src/core3d/rig/thumb.ts";
import { forward } from "../../../src/core3d/rig/pose.ts";
import {
  correctiveWeights,
  skinLinear,
  withCorrectives,
} from "../../../src/core3d/rig/corrective.ts";

const f = loadBase("female");
const r = baseRig(f);
const person = {
  mesh: { positions: f.positions, triangles: f.triangles },
  sk: r.skeleton,
  w: r.weights,
  correctives: r.correctives,
};
const eye = landmarkAt(f, "right_eye") as [number, number, number];
const rig = fpRig(person, { gun: testCarbine(), eye });

test("the stated ranges: no finger joint bends backward; spread past the base joint is a few degrees", () => {
  for (const j of FINGER_RANGES.finger)
    assert.ok(j.x[0] >= 0, "no backward bend");
  for (const j of FINGER_RANGES.finger.slice(1))
    assert.ok(j.z[1] <= 3 && j.z[0] >= -3);
  assert.ok(FINGER_RANGES.finger[0].z[1] <= 10);
});

test("clamp: a backward bend and a wide spread are brought into range; a free finger curls", () => {
  const pose = fpRest(rig);
  const hs = handShape(rig.sides.R, "R");
  const [a, b, c] = hs.fingers[1];
  pose.angles[a] = { x: -20, y: 0, z: 25 };
  pose.angles[b] = { x: 60, y: 0, z: 0 };
  pose.angles[c] = { x: -10, y: 0, z: 0 };
  assert.ok(fingerIssues(rig, pose).length >= 3);
  clampFingers(rig, pose, { free: { L: [0, 1, 2, 3], R: [0, 2, 3] } });
  assert.deepEqual(
    fingerIssues(rig, pose, { free: { L: [0, 1, 2, 3], R: [0, 2, 3] } }),
    [],
  );
  assert.ok(pose.angles[a].x >= 0 && pose.angles[a].z <= 10);
  assert.ok(
    pose.angles[c].x >= 20,
    `end joint follows the middle: ${pose.angles[c].x}`,
  );
  const little = hs.fingers[3];
  little.forEach((bn, k) =>
    assert.ok(pose.angles[bn].x >= RELAXED[k], "relaxed curl"),
  );
});

test("ready and aim down sights: every finger joint of both hands inside its range", () => {
  for (const name of ["ready", "ads"] as const) {
    const c = fpCompose(rig, FP_COMPOSITIONS.long[name]!, { name });
    const issues = fingerIssues(rig, c.pose);
    assert.deepEqual(
      issues.map((i) => `${i.bone} ${i.axis} ${i.value.toFixed(1)}`),
      [],
      name,
    );
  }
});

test("the cut arms skin like the full body at the same joint angles (fingers, hand, forearm)", () => {
  const pose = fpRest(rig);
  const body = r.skeleton;
  const angles = body.bones.map(() => ({ x: 0, y: 0, z: 0 }));
  let k = 0;
  for (const S of ["L", "R"] as const) {
    const hs = handShape(rig.sides[S], S);
    const set = (bn: number, a: { x: number; y: number; z: number }) => {
      pose.angles[bn] = a;
      angles[body.byName.get(rig.sk.bones[bn].name)!] = a;
    };
    hs.fingers
      .flat()
      .forEach((bn, i) =>
        set(bn, { x: 20 + ((i * 17 + k) % 60), y: 0, z: (i % 3) - 1 }),
      );
    hs.thumb.forEach((bn, i) => set(bn, { x: 10 + i * 15, y: 5, z: -5 }));
    set(hs.hand, { x: 25, y: 20, z: 8 });
    set(rig.sk.byName.get(`forearm.${S}`)!, { x: 70, y: 0, z: 0 });
    k += 7;
  }
  const bp = {
    name: "same",
    angles,
    root: [0, 0, 0] as [number, number, number],
  };
  const B = skinLinear(
    withCorrectives(
      f.positions,
      r.correctives,
      correctiveWeights(body, bp, r.correctives),
    ),
    r.weights,
    forward(body, bp),
  );
  const A = fpSkin(rig, pose);
  let worst = 0,
    n = 0;
  for (let i = 0; i < rig.armsV; i++) {
    const v = rig.from[i];
    if (v < 0) continue;
    // hand and finger vertices, and the forearm (everything below the elbow)
    const d = Math.hypot(
      A[3 * i] + eye[0] - B[3 * v],
      A[3 * i + 1] + eye[1] - B[3 * v + 1],
      A[3 * i + 2] + eye[2] - B[3 * v + 2],
    );
    worst = Math.max(worst, d);
    n++;
  }
  assert.ok(n > 300, `${n} vertices compared`);
  assert.ok(worst < 1e-4, `worst ${(worst * 1000).toFixed(3)} mm`);
});
