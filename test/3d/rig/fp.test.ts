// The first-person view as a statement: the camera at the eye, the object placed in the camera's
// own space, the arms on its grip frames, the arms-only part cut and closed with its cut out of
// the frame.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadBase } from "../../../src/core3d/human/base.ts";
import { baseRig } from "../../../src/core3d/human/rig.ts";
import { landmarkAt } from "../../../src/core3d/soft/fixed/mesh.ts";
import {
  boxMesh,
  cylinderMesh,
  joinMeshes,
  pistolGripMesh,
  solvePose,
} from "../../../src/core3d/rig/index.ts";
import type { HoldSpec } from "../../../src/core3d/rig/hold.ts";
import {
  fpArms,
  fpCamera,
  fpView,
  inFrame,
  placeInView,
} from "../../../src/core3d/rig/fp.ts";
import { add, dot, norm, qRot, sub } from "../../../src/core3d/rig/math.ts";
import type { V3 } from "../../../src/core3d/rig/math.ts";

function carbine(): HoldSpec["object"] {
  const gAxis = norm([0, 1, 0.35]);
  const grip: V3 = [0, -0.125, 0.1];
  return {
    ...joinMeshes([
      boxMesh([0, -0.035, 0.24], [0.05, 0.07, 0.5]),
      boxMesh([0, -0.055, -0.14], [0.04, 0.11, 0.27]),
      pistolGripMesh(grip, gAxis, [0, 0, 1], {
        width: 0.03,
        depth: 0.045,
        height: 0.11,
      }),
      cylinderMesh([0, -0.048, 0.33], [0, 0, 1], 0.027, 0.22, 16),
      boxMesh([0, 0.02, 0.03], [0.012, 0.04, 0.02]),
    ]),
    name: "carbine",
    frames: {
      grip: { at: grip, axis: gAxis, front: [0, 0, 1] },
      trigger: [0, -0.088, 0.158],
      fore: { at: [0, -0.048, 0.32], axis: [0, 0, 1] },
      butt: [0, -0.055, -0.275],
      sight: { rear: [0, 0.047, 0.03], front: [0, 0.047, 0.45] },
    },
  };
}

const f = loadBase("female");
const r = baseRig(f);
const h = {
  mesh: { positions: f.positions, triangles: f.triangles },
  sk: r.skeleton,
  w: r.weights,
  correctives: r.correctives,
};
const eye = landmarkAt(f, "right_eye") as V3;

test("the object's anchor lands where the view statement puts it", () => {
  const rest = solvePose(h.sk, { name: "rest" }).pose;
  const cam = fpCamera(h, rest, eye);
  assert.ok(Math.abs(cam.look[2] - 1) < 1e-6, "the eye looks ahead");
  assert.ok(cam.right[0] < -0.99, "the frame's right is the body's right");
  const o = carbine();
  const pl = placeInView(cam, o, {
    anchor: "grip",
    offset: [0.15, 0.16, 0.32],
    yaw: 10,
  });
  const g = add(qRot(pl.q, o.frames.grip.at), pl.t);
  const d = sub(g, cam.at);
  assert.ok(Math.abs(dot(d, cam.right) - 0.15) < 1e-9);
  assert.ok(Math.abs(dot(d, cam.up) + 0.16) < 1e-9);
  assert.ok(Math.abs(dot(d, cam.look) - 0.32) < 1e-9);
  // turned in: the muzzle lies left of the grip in the frame
  const m = add(qRot(pl.q, o.frames.sight!.front), pl.t);
  assert.ok(inFrame(cam, m)![0] < inFrame(cam, g)![0]);
});

test("the arms-only part is closed, carries its weights and correctives", () => {
  const a = fpArms(h);
  assert.equal(a.part.loops.length, 2, a.reply);
  assert.equal(a.weights.joints.length / 4, a.part.from.length);
  assert.ok(a.correctives.length > 10, a.reply);
  // closed: every edge has a partner running the other way
  const T = a.mesh.triangles;
  const e = new Set<string>();
  for (let t = 0; t < T.length; t += 3)
    for (let k = 0; k < 3; k++) e.add(`${T[t + k]},${T[t + ((k + 1) % 3)]}`);
  for (const x of e) {
    const [p, q] = x.split(",");
    assert.ok(e.has(`${q},${p}`), `open edge ${x}`);
  }
});

test("a long gun at the hip: palms on the grip, the cut and the upper arms out of the 16:9 frame, the grip low right", () => {
  const v = fpView(h, { name: "hip", object: carbine(), eye, preset: "hip" });
  assert.equal(v.frame.ring.inFrame, 0, v.reply);
  assert.equal(v.frame.upperArm, 0, v.reply);
  const [x, y] = v.frame.grip;
  assert.ok(x > 0.15 && x < 1 && y < 0 && y > -1, v.reply);
  assert.ok(v.hold.hands[0].mm < 5, v.reply);
  assert.ok(v.frame.hands.R > 0.5, v.reply);
});
