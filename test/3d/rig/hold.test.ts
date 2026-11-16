// A held object as a statement: grip frames on a stand-in, the stance places the object, the arms
// reach their targets with the wrists inside their comfortable range, the hands close to contact.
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
import { solveHold } from "../../../src/core3d/rig/hold.ts";
import type { HoldSpec } from "../../../src/core3d/rig/hold.ts";
import { norm } from "../../../src/core3d/rig/math.ts";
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
    ]),
    name: "carbine",
    frames: {
      grip: { at: grip, axis: gAxis, front: [0, 0, 1] },
      fore: { at: [0, -0.048, 0.32], axis: [0, 0, 1] },
      butt: [0, -0.055, -0.275],
      sight: { rear: [0, 0.012, 0.02], front: [0, 0.012, 0.46] },
    },
  };
}

const f = loadBase("male");
const r = baseRig(f);
const h = {
  mesh: { positions: f.positions, triangles: f.triangles },
  sk: r.skeleton,
  w: r.weights,
  correctives: r.correctives,
};
const eye = landmarkAt(f, "right_eye") as V3;

test("a shouldered hold: eye on the sight line, both palms on their frames, hands closed", () => {
  const s = solveHold(h, {
    name: "aim",
    object: carbine(),
    stance: "shouldered",
    eye,
  });
  const rep = s.report;
  assert.ok(rep.eye! < 1, s.reply);
  assert.ok(rep.butt! < 40, s.reply);
  for (const x of rep.hands) assert.ok(x.mm < 5 && x.degrees < 5, s.reply);
  // the firing hand's fingers and both thumbs touch something
  assert.ok(
    rep.contacts.filter((c) => c.bone.endsWith(".R")).length >= 3,
    s.reply,
  );
  assert.ok(
    rep.contacts.some((c) => c.finger === "thumb" && c.bone.endsWith(".L")),
    s.reply,
  );
  assert.match(s.reply, /angles: upper_arm\.R/);
});

test("a hold statement without the frames its stance needs is refused with the reason", () => {
  const o = carbine();
  assert.throws(
    () =>
      solveHold(h, {
        name: "x",
        object: { ...o, frames: { grip: o.frames.grip } },
        stance: "low_ready",
        eye,
      }),
    /butt and frames\.fore/,
  );
});
