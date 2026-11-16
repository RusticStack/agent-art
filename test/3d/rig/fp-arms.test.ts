// First-person arms in view space: the two arms cut from the body as free roots, a weapon with its
// moving parts on their own nodes, hands on grip frames, forearms out through the frame's bottom.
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
} from "../../../src/core3d/rig/index.ts";
import {
  FP_COMPOSITIONS,
  fpCompose,
  fpForward,
  fpFrame,
  fpRest,
  fpRig,
  placeGun,
  setRoot,
  toFrame,
} from "../../../src/core3d/rig/fparms.ts";
import type { FpGun } from "../../../src/core3d/rig/fparms.ts";
import { dist, norm, rApply } from "../../../src/core3d/rig/math.ts";
import type { V3 } from "../../../src/core3d/rig/math.ts";
import { INFLUENCES } from "../../../src/core3d/rig/weights.ts";

export function testCarbine(): FpGun {
  const gAxis = norm([0, 1, 0.32]);
  const grip: V3 = [0, -0.09, 0];
  return {
    name: "test carbine",
    body: joinMeshes([
      boxMesh([0, 0, 0.05], [0.05, 0.072, 0.3]),
      cylinderMesh([0, -0.002, 0.31], [0, 0, 1], 0.027, 0.22, 12),
      cylinderMesh([0, 0, 0.5], [0, 0, 1], 0.009, 0.18, 10),
      boxMesh([0, -0.012, -0.255], [0.042, 0.1, 0.13]),
      pistolGripMesh(grip, gAxis, [0, 0, 1], {
        width: 0.03,
        depth: 0.045,
        height: 0.11,
      }),
      boxMesh([0, -0.047, 0.042], [0.006, 0.02, 0.007]),
      boxMesh([0, 0.056, -0.03], [0.024, 0.012, 0.02]),
    ]),
    magazine: boxMesh([0, -0.11, 0.105], [0.026, 0.13, 0.068]),
    bolt: boxMesh([0, 0.048, -0.088], [0.034, 0.01, 0.016]),
    frames: {
      grip: { at: grip, axis: gAxis, front: [0, 0, 1] },
      trigger: [0, -0.05, 0.046],
      fore: { at: [0, -0.002, 0.24], axis: [0, 0, 1] },
      sight: { rear: [0, 0.084, -0.03], front: [0, 0.084, 0.4] },
      magazine: { at: [0, -0.04, 0.1], out: norm([0, -1, 0.2]) },
      bolt: { at: [0, 0.048, -0.088], pull: [0, 0, -0.07] },
      muzzle: [0, 0, 0.6],
    },
  };
}

const f = loadBase("female");
const r = baseRig(f);
const person = {
  mesh: { positions: f.positions, triangles: f.triangles },
  sk: r.skeleton,
  w: r.weights,
  correctives: r.correctives,
};
const eye = landmarkAt(f, "right_eye") as V3;
const rig = fpRig(person, { gun: testCarbine(), eye });

test("the arms rig: two cut arms as free roots, the weapon's three nodes, weights and correctives", () => {
  for (const n of [
    "upper_arm.L",
    "upper_arm.R",
    "weapon",
    "weapon_magazine",
    "weapon_bolt",
  ])
    assert.equal(
      rig.sk.bones[rig.sk.byName.get(n)!].parent,
      -1,
      `${n} is a root`,
    );
  for (const n of ["forearm.L", "hand.R", "index_3.R", "thumb_2.L"])
    assert.ok(rig.sk.byName.has(n), n);
  assert.match(rig.reply, /2 cuts closed/);
  assert.ok(
    rig.correctives.length >= 20,
    `${rig.correctives.length} correctives`,
  );
  // every vertex fully weighted; weapon parts rigid on their node
  const nv = rig.mesh.positions.length / 3;
  for (let v = 0; v < nv; v++) {
    let s = 0;
    for (let k = 0; k < INFLUENCES; k++)
      if (rig.w.joints[v * INFLUENCES + k] >= 0)
        s += rig.w.shares[v * INFLUENCES + k];
    assert.ok(Math.abs(s - 1) < 1e-6, `vertex ${v} weights sum ${s}`);
  }
  const mag = rig.parts.find((p) => p.name === "weapon_magazine")!;
  assert.equal(rig.w.joints[mag.v0 * INFLUENCES], rig.roots.magazine);
});

test("a root goes where it is stated; the weapon's anchor lands at its offset in view", () => {
  const pose = fpRest(rig);
  const g = placeGun(rig.gun, { anchor: "sight", offset: [0.05, 0.02, 0.25] });
  setRoot(rig, pose, rig.roots.weapon, g.q, g.t);
  setRoot(
    rig,
    pose,
    rig.roots.arm.R,
    rig.sk.bones[rig.roots.arm.R].rest.q,
    [-0.2, -0.25, -0.1],
  );
  const P = fpForward(rig, pose);
  assert.ok(dist(P.world[rig.roots.arm.R].t, [-0.2, -0.25, -0.1]) < 1e-9);
  const sight = rApply(P.world[rig.roots.weapon], rig.gun.frames.sight!.rear);
  // right 0.05 is -X in view space; down is -Y
  assert.ok(dist(sight, [-0.05, -0.02, 0.25]) < 1e-9, `sight at ${sight}`);
  const fr = toFrame(rig.camera, sight)!;
  assert.ok(fr[0] > 0 && fr[1] < 0, "right of and below the frame's centre");
});

test("ready: palms on their grip frames, the support forearm out of the bottom, the cut out of frame", () => {
  const c = fpCompose(rig, FP_COMPOSITIONS.long.ready!, { name: "ready" });
  const fr = fpFrame(rig, c.pose, c);
  for (const a of c.arms)
    assert.ok(a.mm < 3, `${a.role} palm ${a.mm.toFixed(1)} mm`);
  assert.equal(fr.edges.L, "bottom");
  assert.ok(fr.cutMargin > 5, `cut ${fr.cutMargin.toFixed(1)} degrees outside`);
  assert.ok(fr.crossings <= 2, `${fr.crossings} crossings`);
  assert.ok(
    fr.cover.weapon > 0.03 && fr.cover.arms > 0.002,
    JSON.stringify(fr.cover),
  );
  assert.ok(
    fr.sight![0] > 0 && fr.sight![1] < 0,
    "the rear sight low and right of centre",
  );
  assert.ok(c.ms < 10000, `${c.ms.toFixed(0)} ms`);
});
