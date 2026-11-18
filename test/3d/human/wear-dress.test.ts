// dress: an outfit built in layer order, fixed and checked in the test poses, the covered skin
// hidden; then painted and written with the body in one glb sharing one skin, read back and
// compared with the toolset's linear blend.
import { test } from "node:test";
import assert from "node:assert/strict";
import { wearBody } from "../../../src/core3d/human/wear/body.ts";
import { dress } from "../../../src/core3d/human/wear/dress.ts";
import {
  FIT_POSES,
  KNEEL,
  allPoses,
} from "../../../src/core3d/human/wear/fit.ts";
import { PIECES } from "../../../src/core3d/human/wear/pieces.ts";
import { GEAR } from "../../../src/core3d/human/wear/kit.ts";
import { dressedGlb } from "../../../src/core3d/human/wear/paint.ts";

const female = wearBody("female");

test("the test poses: the five, kneel and the rig's rifle hold", () => {
  const all = allPoses(female);
  assert.deepEqual(
    all.map((p) => p.name),
    ["arms up", "elbow 120", "squat", "stride", "hold", "kneel", "rifle hold"],
  );
  assert.ok(
    Object.keys(all[6].pose.bones ?? {}).some((b) => b.startsWith("upper_arm")),
  );
});

const poses = [FIT_POSES[0], KNEEL];
const d = dress(female, [GEAR.belt, PIECES.tshirt, PIECES.trousers], { poses });

test("dress builds in layer order, checks every pose, hides the covered skin", () => {
  assert.deepEqual(
    d.pieces.map((p) => p.name),
    ["tshirt", "trousers", "belt"],
  );
  assert.equal(d.fit.length, 3);
  assert.deepEqual(
    d.totals.map((t) => t.pose),
    ["rest", "arms up", "kneel"],
  );
  assert.equal(d.totals[0].body, 0, d.reply);
  assert.ok(d.mask.count > 300, `${d.mask.count} faces hidden`);
  assert.match(d.reply, /^dressed female in 3 pieces/);
  assert.match(
    d.reply,
    /crossings per pose \(body \/ layers \/ contact\): rest \d+\/\d+\/\d+/,
  );
  assert.throws(
    () => dress(female, [GEAR.belt, GEAR.belt]),
    /two pieces named "belt"/,
  );
});

test("one glb: the body and each piece with its own material, one skin, read back within 1 mm", () => {
  const g = dressedGlb(
    d,
    {
      tshirt: { material: "knit", colour: "#556070" },
      trousers: { material: "canvas", colour: "#6a6450" },
      belt: { material: "leather", colour: "#3e2c1e" },
    },
    { check: ["arms up", "kneel"], skinSize: 256 },
  );
  assert.equal(g.facts.materials.length, 4, g.reply);
  assert.ok(g.facts.rig && g.facts.rig.clips.includes("fit_poses"));
  for (const c of g.check) assert.ok(c.mm < 1, `${c.pose}: ${c.mm} mm`);
  assert.match(g.reply, /read back: arms up [\d.]+ mm, kneel [\d.]+ mm/);
  assert.throws(() => dressedGlb(d, {}), /no paint for "tshirt"/);
});
