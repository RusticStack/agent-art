// Hair bound to the body: weights on the head (long hair shares neck and upper chest, a tail gets
// its own bones), morphs followed, the covering interface, and the person written as one glb.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadBase } from "../../../src/core3d/human/base.ts";
import { baseRig } from "../../../src/core3d/human/rig.ts";
import { paintSkin } from "../../../src/core3d/human/skin.ts";
import {
  solvePose,
  forward,
  skinPositions,
} from "../../../src/core3d/rig/pose.ts";
import { loadMesh } from "../../../src/core3d/backends/mesh.ts";
import {
  buildHair,
  hairRig,
  hairMorphs,
  hairShell,
  coverHair,
  personGlb,
  standInCap,
  HAIR_STYLES,
} from "../../../src/core3d/human/hair/index.ts";

const female = loadBase("female");

test("weights: the cap on the head, the tail on its own chain, every vertex sums to 1", async () => {
  const lib = await loadMesh();
  const h = await buildHair(HAIR_STYLES.low_tail, female, { lib });
  const rig = baseRig(female, { correctives: false });
  const r = hairRig([h], rig.skeleton);
  assert.equal(r.bones.length, 3);
  assert.equal(r.bones[0].parent, "head");
  assert.equal(r.skeleton.bones.length, rig.skeleton.bones.length + 3);
  const nv = h.positions.length / 3;
  let onChain = 0;
  for (let v = 0; v < nv; v++) {
    let s = 0;
    for (let k = 0; k < 4; k++) {
      s += r.weights.shares[v * 4 + k];
      if (
        r.weights.joints[v * 4 + k] >= rig.skeleton.bones.length &&
        r.weights.shares[v * 4 + k] > 0
      )
        onChain++;
    }
    assert.ok(Math.abs(s - 1) < 1e-9, `vertex ${v} sums to ${s}`);
  }
  assert.ok(onChain > 10, "the tail follows its bones");
  assert.match(r.lines[0], /on the head bone/);

  // head turned 40 degrees: the hair turns with it (the crown point moves sideways)
  const pose = solvePose(r.skeleton, {
    name: "turn",
    bones: { head: { y: 40 } },
  });
  const posed = forward(r.skeleton, pose.pose);
  const moved = skinPositions(
    { positions: h.positions, triangles: h.triangles } as never,
    r.skeleton,
    r.weights,
    posed,
  ).positions;
  let dx = 0;
  for (let i = 0; i < moved.length; i += 3)
    dx = Math.max(dx, Math.abs(moved[i] - h.positions[i]));
  assert.ok(dx > 0.02, `hair moved ${dx}`);
});

test("morph offsets follow the face under the hair", async () => {
  const lib = await loadMesh();
  const h = await buildHair(HAIR_STYLES.crop, female, { lib });
  const nv = female.positions.length / 3;
  const up = new Float64Array(nv * 3);
  for (let v = 0; v < nv; v++) up[v * 3 + 1] = 0.01;
  const [m] = hairMorphs(h, female, [{ name: "lift", offsets: up }]);
  for (let i = 1; i < m.offsets.length; i += 3)
    assert.ok(Math.abs(m.offsets[i] - 0.01) < 1e-9);
});

test("the covering interface: shell, pressed under a cap, cut by a plane", async () => {
  const lib = await loadMesh();
  const h = await buildHair(HAIR_STYLES.swept_back, female, { lib });
  const shell = hairShell(h, female);
  assert.ok(
    shell.covers.length > 5,
    `covers ${shell.covers.length} body vertices`,
  );
  assert.ok(
    shell.outer.length > 0 && shell.outer.length < h.triangles.length / 3,
  );
  assert.ok(shell.reach > 0.08 && shell.reach < 0.2);
  // a stand-in cap 8 mm over the crown, its brim 30 mm above the eyes
  const cap = standInCap(h, lib, { over: 0.008, brim: 0.03 });
  const under = await coverHair(h, { solid: cap }, { lib });
  assert.ok(under.facts.closed, under.reply);
  assert.match(under.reply, /pressed down/);
  const cut = await coverHair(
    h,
    { plane: { at: [0, h.frame.centre[1], 0], normal: [0, 1, 0] } },
    { lib },
  );
  assert.ok(
    cut.facts.closed && cut.facts.volume_cm3 < h.facts.volume_cm3,
    cut.reply,
  );
  let top = -Infinity;
  for (let i = 1; i < cut.positions.length; i += 3)
    top = Math.max(top, cut.positions[i]);
  assert.ok(top <= h.frame.centre[1] + 1e-6);
});

test("the person as one skinned glb with the hair's bones and morphs", async () => {
  const lib = await loadMesh();
  const h = await buildHair(HAIR_STYLES.low_tail, female, { lib });
  const skin = paintSkin(
    female,
    { size: 256, uv: female.carried.uv! },
    { tone: 0.4 },
  );
  const rig = baseRig(female, { correctives: false });
  const g = personGlb(female, skin, [h], {
    rig: { skeleton: rig.skeleton, weights: rig.weights },
  });
  assert.ok(g.glb.byteLength > 10000);
  assert.match(g.reply, /hair: low_tail/);
  assert.match(g.reply, /hair_0_\d+_1/);
  assert.equal(g.atlas.size, 256 + 64);
});
