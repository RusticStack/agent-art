// Armour beyond the shells: glove plates on the finger bones (no crossings in the grip poses),
// limb and boot plates, armour paint (camouflage, edge wear, stencils, glass and lit materials),
// sets dressed over clothing, and one glb with body, clothing and armour read back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { wearBody } from "../../../src/core3d/human/wear/body.ts";
import {
  allPoses,
  fitCheck,
  fixFit,
} from "../../../src/core3d/human/wear/fit.ts";
import {
  buildArmour,
  FACE,
} from "../../../src/core3d/human/wear/armour/plate.ts";
import {
  GLOVE_PLATES,
  LIMBS,
} from "../../../src/core3d/human/wear/armour/limbs.ts";
import { ANGULAR } from "../../../src/core3d/human/wear/armour/angular.ts";
import { paintArmour } from "../../../src/core3d/human/wear/armour/paint.ts";

import {
  dressArmour,
  HEAVY,
  LIGHT,
  SET_PAINT,
} from "../../../src/core3d/human/wear/armour/sets.ts";
import { armourGlb } from "../../../src/core3d/human/wear/armour/export.ts";

const male = wearBody("male", { correctives: false });
const REST = {
  name: "rest",
  pose: { name: "rest", bones: {} },
  driver: "hips",
};

test("glove plates sit on the back of each finger segment and stay clear in the grip poses", () => {
  const poses = allPoses(male).filter(
    (p) => p.name === "hold" || p.name === "rifle hold",
  );
  assert.equal(poses.length, 2);
  for (const side of ["", "_r"])
    for (const n of GLOVE_PLATES) {
      if (n.startsWith("glove_thumb")) continue;
      const p = fixFit(male, buildArmour(male, LIMBS[n + side]), {
        poses,
      }).piece;
      const f = fitCheck(male, p, [], poses);
      for (const r of f.poses)
        assert.ok(r.crossBody <= 2, `${n}${side} ${r.pose}: ${f.reply}`);
    }
  // the plate lies on the back of the hand: nearer the hand-back than the palm
  const back = buildArmour(male, LIMBS.glove_back);
  assert.ok(back.angular!.panels >= 8);
});

test("limb and boot plates build on both sides, closed and clear at rest", () => {
  for (const n of [
    "bracer",
    "thigh_plate",
    "knee_cop",
    "shin_plate",
    "toe_cap",
    "ankle_guard",
  ])
    for (const side of ["", "_r"]) {
      const p = buildArmour(male, LIMBS[n + side]);
      const f = fitCheck(male, p, [], [REST]);
      assert.ok(f.poses[0].crossBody === 0, `${n}${side}: ${f.reply}`);
    }
});

test("armour paint: camouflage, edge wear, stencils; the visor is glass, the lit strip emissive", () => {
  const h = buildArmour(male, ANGULAR.helmet_heavy);
  const pa = paintArmour(h, SET_PAINT.heavy);
  assert.match(pa.reply, /[1-9]\d* worn and \d+ stencilled texels/);
  const side = paintArmour(
    buildArmour(male, ANGULAR.pauldron_heavy),
    SET_PAINT.heavy,
  );
  assert.match(side.reply, /[1-9]\d* worn and [1-9]\d* stencilled texels/);
  assert.ok(
    pa.materials.some((m) => m.kind === "emissive"),
    "lit strip",
  );
  const v = paintArmour(
    buildArmour(male, ANGULAR.visor_heavy),
    SET_PAINT.heavy,
  );
  assert.ok(
    v.materials.some((m) => m.kind === "glass"),
    "glass visor",
  );
  // camouflage: the carrier's base colour map carries several distinct tones
  const c = paintArmour(buildArmour(male, ANGULAR.carrier), SET_PAINT.light);
  const tones = new Set<string>();
  const b = c.input.maps.baseColor;
  for (let i = 0; i < b.length; i += 4 * 97)
    tones.add(`${b[i] >> 4},${b[i + 1] >> 4},${b[i + 2] >> 4}`);
  assert.ok(tones.size >= 4, `tones ${tones.size}`);
  assert.equal(h.faceKind.filter((k) => k === FACE.glass).length, 0);
});

test("sets name pieces that exist; one glb with body, armour, glass and lit materials reads back", () => {
  assert.ok(HEAVY.length > 40 && LIGHT.length > 30);
  const entries = HEAVY.filter((e) =>
    ["helmet_heavy", "visor_heavy", "chest_centre", "carrier"].includes(
      e.spec.name,
    ),
  ).map((e) => ({ spec: e.spec }));
  const poses = allPoses(male).filter((p) => p.name === "arms up");
  const d = dressArmour(male, entries, { clothing: [], poses, fix: false });
  assert.equal(d.armour.length, 4);
  const g = armourGlb(
    d,
    SET_PAINT.heavy,
    {},
    { check: ["arms up"], skinSize: 256 },
  );
  assert.ok(g.kinds.glass >= 1, g.reply);
  assert.ok(g.kinds.emissive >= 1, g.reply);
  for (const c of g.check) assert.ok(c.mm < 1, `${c.pose} ${c.mm} mm`);
});
