// A hand that grips a weapon part by contact: the depth of a weapon made of closed parts, the
// surface search from a point that reads outside, the end joint's upper tie, and the support hand
// on a stated hand guard against the closing it replaces (the old closing misses the pass numbers;
// the grasp meets the wrap rows).
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadBase } from "../../../src/core3d/human/base.ts";
import { baseRig } from "../../../src/core3d/human/rig.ts";
import { landmarkAt } from "../../../src/core3d/soft/fixed/mesh.ts";
import { testCarbine } from "./fp-gun.ts";
import {
  FP_COMPOSITIONS,
  fpCompose,
  fpRig,
} from "../../../src/core3d/rig/fparms.ts";
import type { FpGun } from "../../../src/core3d/rig/fparms.ts";
import {
  boxMesh,
  joinMeshes,
  objectDepth,
} from "../../../src/core3d/rig/grip.ts";
import { surfaceAlong } from "../../../src/core3d/rig/hold.ts";
import {
  clampFingers,
  fingerIssues,
} from "../../../src/core3d/rig/fpfingers.ts";
import { handShape } from "../../../src/core3d/rig/thumb.ts";
import {
  graspMisses,
  graspReport,
  partShape,
  unionDepth,
} from "../../../src/core3d/rig/grasp.ts";
import type { GripPart } from "../../../src/core3d/rig/grasp.ts";
import type { V3 } from "../../../src/core3d/rig/math.ts";

test("union depth: inside a part of a joined weapon reads inside, where the nearest face reads outside", () => {
  // a long block with a short one sunk into its top: the short block's hidden bottom face is the
  // nearest face to points just under it
  const m = joinMeshes([
    boxMesh([0, 0, 0], [0.05, 0.05, 0.3]),
    boxMesh([0, 0.03, 0], [0.02, 0.02, 0.1]),
  ]);
  const p: V3 = [0, 0.017, 0];
  assert.ok(
    objectDepth({
      kind: "mesh",
      positions: m.positions,
      triangles: m.triangles,
    })(p) < 0,
  );
  const d = unionDepth(m);
  assert.ok(d(p) > 0.007, `union depth ${d(p)}`);
  assert.ok(d([0, 0.2, 0]) < 0);
});

test("surface search: from a start point that reads outside, the outer surface is still found", () => {
  // a shell 30 to 40 mm from the origin: the start reads outside
  const depth = (q: V3) => {
    const r = Math.hypot(q[0], q[1]);
    return Math.min(r - 0.03, 0.04 - r);
  };
  const note: string[] = [];
  const r = surfaceAlong(depth, [0, 0, 0], [0, -1, 0], note);
  assert.ok(Math.abs(r - 0.04) < 0.0005, `surface at ${r}`);
  assert.equal(
    surfaceAlong(() => -1, [0, 0, 0], [0, -1, 0], note),
    0,
  );
  assert.equal(note.length, 1);
});

const f = loadBase("female");
const r = baseRig(f);
const person = {
  mesh: { positions: f.positions, triangles: f.triangles },
  sk: r.skeleton,
  w: r.weights,
  correctives: r.correctives,
};
const eye = landmarkAt(f, "right_eye") as V3;

test("end joint tie: a straight finger with a hooked tip is an issue and the clamp removes it", () => {
  const rig = fpRig(person, { gun: testCarbine(), eye });
  const pose = fpCompose(rig, FP_COMPOSITIONS.long.ready!, {
    fingers: false,
  }).pose;
  const ring = handShape(rig.sides.L, "L").fingers[2];
  pose.angles[ring[0]] = { x: 0, y: 0, z: 0 };
  pose.angles[ring[1]] = { x: 0, y: 0, z: 0 };
  pose.angles[ring[2]] = { x: 75, y: 0, z: 0 };
  assert.ok(
    fingerIssues(rig, pose).some(
      (i) => i.axis === "coupling" && i.bone === rig.sk.bones[ring[2]].name,
    ),
  );
  clampFingers(rig, pose);
  assert.ok(pose.angles[ring[2]].x <= 15 + 1e-9);
});

// the test carbine's fore-end (a 54 mm cylinder) stated as a hand guard
const guard: GripPart = {
  name: "handguard",
  frame: { at: [0, -0.002, 0.2], axis: [0, 0, 1], up: [0, 1, 0] },
  span: [0.01, 0.21],
  top: 0.027,
  grip: { contact: [15, 45], spin: [15, 50], thumb: "side" },
};

const persons = {
  female: person,
  male: (() => {
    const m = loadBase("male");
    const mr = baseRig(m);
    return {
      p: {
        mesh: { positions: m.positions, triangles: m.triangles },
        sk: mr.skeleton,
        w: mr.weights,
        correctives: mr.correctives,
      },
      eye: landmarkAt(m, "right_eye") as V3,
    };
  })(),
};

for (const sex of ["female", "male"] as const)
  test(`support hand on the hand guard (${sex}): the old closing misses the wrap numbers, the grasp meets them`, () => {
    const who = sex === "female" ? person : persons.male.p;
    const at = sex === "female" ? eye : persons.male.eye;
    const old = fpRig(who, { gun: testCarbine(), eye: at });
    const g: FpGun = testCarbine();
    g.frames.parts = [guard];
    const rig = fpRig(who, { gun: g, eye: at });
    const ps = partShape(guard, g.body);
    const c0 = fpCompose(old, FP_COMPOSITIONS.long.ready!);
    const n0 = graspReport(old, c0.pose, ps, "L");
    const c1 = fpCompose(rig, FP_COMPOSITIONS.long.ready!);
    const n1 = graspReport(rig, c1.pose, ps, "L");
    // the old closing: anchored inside the part, few phalanges on its surface
    assert.ok(
      n0.skinMm > 2 || n0.touching < 8 || n0.share < 0.6 || n0.tipOverTop > 0,
      n0.reply,
    );
    // the grasp: the step 1 rows
    assert.ok(n1.palmMm >= 0 && n1.palmMm <= 3, n1.reply);
    assert.ok(n1.skinMm <= 2, n1.reply);
    assert.ok(n1.touching >= 8 && n1.share >= 0.6, n1.reply);
    assert.ok(n1.tipOverTop <= 0, n1.reply);
    assert.deepEqual(n1.tieOff, [], n1.reply);
    // graspMisses names what is left (normal, spread and curl rows wait on the arched palm)
    for (const m of graspMisses(n1))
      assert.ok(/normal|spread|curl|fewer|finger in finger/.test(m), m);
  });
