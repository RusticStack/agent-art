// Garments up close: a boot with its own sole, toe cap and laces over a filled last; trousers
// tucked into a high boot; a hood up and down; gear seated on the cloth and held by the skin;
// paint with rubbed knees, hem stitching and a printed pattern.
import { test } from "node:test";
import assert from "node:assert/strict";
import { wearBody } from "../../../src/core3d/human/wear/body.ts";
import { ROLE, buildSoft } from "../../../src/core3d/human/wear/soft.ts";
import { PIECES } from "../../../src/core3d/human/wear/pieces.ts";
import { GEAR, KIT } from "../../../src/core3d/human/wear/kit.ts";
import { buildGear } from "../../../src/core3d/human/wear/gear.ts";
import { paintPiece } from "../../../src/core3d/human/wear/paint.ts";
import { INFLUENCES } from "../../../src/core3d/rig/weights.ts";
import { landmarkAt } from "../../../src/core3d/soft/fixed/mesh.ts";

const female = wearBody("female", { correctives: false });
const lowest = (P: ArrayLike<number>, from = 0, to = P.length / 3) => {
  let y = Infinity;
  for (let v = from; v < to; v++) y = Math.min(y, P[3 * v + 1]);
  return y;
};

test("a boot carries its own sole under the whole foot, a toe cap and laces", () => {
  const boot = buildSoft(female, KIT.boot);
  assert.match(boot.reply, /sole \d+ mm long, welt 16 mm up/);
  assert.match(boot.reply, /toe_cap 85 x 75 mm/);
  assert.match(boot.reply, /lace_3_1/);
  // the sole is the boot's lowest part, below the shell, and runs heel to toe
  const N = boot.shell!;
  const shellLow = lowest(boot.positions, 0, 2 * N);
  const all = lowest(boot.positions);
  // the sole meets the ground with the shell: its tread is within 2 mm of the lowest point
  let soleLow = Infinity;
  for (let v = 2 * N; v < boot.positions.length / 3; v++)
    soleLow = Math.min(soleLow, boot.positions[3 * v + 1]);
  assert.ok(
    soleLow < Math.min(all, shellLow) + 0.002,
    `sole ${soleLow}, shell ${shellLow}`,
  );
  let zmin = Infinity,
    zmax = -Infinity;
  for (let v = 2 * N; v < boot.positions.length / 3; v++) {
    if (boot.positions[3 * v + 1] > soleLow + 0.004) continue;
    zmin = Math.min(zmin, boot.positions[3 * v + 2]);
    zmax = Math.max(zmax, boot.positions[3 * v + 2]);
  }
  assert.ok(
    zmax - zmin > 0.2,
    `tread ${((zmax - zmin) * 1000).toFixed(0)} mm long`,
  );
  // the toe box is a calm last over the toes (at least 15 mm over the toe tip): no dip between them
  const tip = landmarkAt(female.base, "left_toe_2_tip", female.positions)!;
  let topMin = Infinity;
  for (let v = 0; v < N; v++) {
    const q = [0, 1, 2].map((k) => boot.positions[3 * v + k]);
    if (
      Math.abs(q[2] - (tip[2] - 0.03)) < 0.01 &&
      Math.abs(q[0] - tip[0]) < 0.03 &&
      q[1] > tip[1]
    )
      topMin = Math.min(topMin, q[1]);
  }
  assert.ok(
    topMin > tip[1] + 0.015,
    `toe box top ${topMin} over toe ${tip[1]}`,
  );
});

test("tucked trousers end inside a high boot's shaft and hug the shin", () => {
  const tr = buildSoft(female, PIECES.trousers_tucked);
  const boot = buildSoft(female, KIT.boot_high, [tr]);
  assert.equal(tr.name, "trousers_tucked");
  const top = (() => {
    let y = -Infinity;
    for (let v = 0; v < boot.shell!; v++)
      if (boot.positions[3 * v] > 0) y = Math.max(y, boot.positions[3 * v + 1]);
    return y;
  })();
  let low = Infinity;
  for (let v = 0; v < tr.positions.length / 3; v++)
    if (tr.positions[3 * v] > 0.05)
      low = Math.min(low, tr.positions[3 * v + 1]);
  assert.ok(low < top - 0.05, `trousers end ${low} m, boot top ${top} m`);
  assert.ok(low > lowest(boot.positions) + 0.05, "above the foot");
});

test("a hood up frames the face; down it lies at the neck", () => {
  const up = buildSoft(female, PIECES.hood);
  const down = buildSoft(female, PIECES.hood_down);
  const crown = landmarkAt(female.base, "crown", female.positions)!;
  let topUp = -Infinity,
    topDown = -Infinity;
  for (let v = 0; v < up.positions.length / 3; v++)
    topUp = Math.max(topUp, up.positions[3 * v + 1]);
  for (let v = 0; v < down.positions.length / 3; v++)
    topDown = Math.max(topDown, down.positions[3 * v + 1]);
  assert.ok(topUp > crown[1] + 0.01, "over the crown");
  assert.ok(topDown < crown[1] - 0.1, "below the head");
  assert.match(up.reply, /rim on face \(1 run\)/);
  assert.ok(up.facts.clearanceMin > 0);
  // the hood's back is two panels: the centre seam stands as a ridge (up to 8 mm over the
  // same hood built without it, along the back's middle line only)
  const flat = buildSoft(female, { ...PIECES.hood, ridges: [] });
  let most = 0,
    offCentre = 0;
  for (let v = 0; v < up.shell!; v++) {
    const dy = Math.hypot(
      up.positions[3 * v] - flat.positions[3 * v],
      up.positions[3 * v + 1] - flat.positions[3 * v + 1],
      up.positions[3 * v + 2] - flat.positions[3 * v + 2],
    );
    if (Math.abs(up.positions[3 * v]) < 0.012) most = Math.max(most, dy);
    else if (Math.abs(up.positions[3 * v]) > 0.03)
      offCentre = Math.max(offCentre, dy);
  }
  assert.ok(most > 0.004 && most < 0.012, `ridge ${most}`);
  assert.ok(offCentre < 0.002, `off the seam ${offCentre}`);
});

test("a case is seated on the cloth under it and held by the skin there", () => {
  const male = wearBody("male", { correctives: false });
  const jacket = buildSoft(male, KIT.jacket);
  const rig = buildGear(male, GEAR.chest_rig, [jacket]);
  assert.equal(rig.kind, "soft", "a canvas rig moves with the skin");
  const pouch = buildGear(male, GEAR.mag_pouch_1, [jacket, rig]);
  assert.match(pouch.reply, /held by the skin under its back/);
  // more than one bone shares each vertex (the skin's weights at its back), all the same
  const v0 = Array.from(pouch.weights.joints.slice(0, INFLUENCES));
  assert.ok(v0.filter((j) => j >= 0).length >= 1);
  const last = pouch.positions.length / 3 - 1;
  assert.deepEqual(
    Array.from(
      pouch.weights.joints.slice(last * INFLUENCES, (last + 1) * INFLUENCES),
    ),
    v0,
  );
  // seated: its back no farther than 12 mm off the rig, never inside the body
  assert.ok(
    pouch.facts.clearanceMin > 0,
    `clearance ${pouch.facts.clearanceMin}`,
  );
  let back = Infinity;
  for (let v = 0; v < pouch.positions.length / 3; v++)
    back = Math.min(back, pouch.positions[3 * v + 2]);
  let front = -Infinity;
  for (let v = 0; v < rig.positions.length / 3; v++)
    if (
      Math.abs(rig.positions[3 * v]) < 0.04 &&
      Math.abs(rig.positions[3 * v + 1] - pouch.positions[1]) < 0.06
    )
      front = Math.max(front, rig.positions[3 * v + 2]);
  assert.ok(
    back - front < 0.012,
    `pouch back ${((back - front) * 1000).toFixed(1)} mm off the rig`,
  );
});

test("paint: rubbed knees, hem stitching and a printed pattern change the maps", () => {
  const tr = buildSoft(female, PIECES.trousers);
  const knee = landmarkAt(female.base, "left_knee", female.positions)!;
  const plain = paintPiece(tr, {
    material: "canvas",
    colour: "#6a6450",
    size: 128,
    hemStitch: 0,
  });
  const worn = paintPiece(tr, {
    material: "canvas",
    colour: "#6a6450",
    size: 128,
    scuffs: [{ at: [knee[0], knee[1], knee[2]], radius: 0.07 }],
  });
  const camo = paintPiece(tr, {
    material: "canvas",
    colour: "#b3a586",
    size: 128,
    pattern: { kind: "digital", colours: ["#7a7462", "#39404f"] },
  });
  const mean = (a: Uint8ClampedArray) => {
    let s = 0;
    for (let i = 0; i < a.length; i += 4) s += a[i] + a[i + 1] + a[i + 2];
    return s / (a.length / 4);
  };
  assert.ok(
    mean(worn.input.maps.baseColor) > mean(plain.input.maps.baseColor),
    "lighter where rubbed",
  );
  let diffN = 0;
  for (let i = 0; i < plain.input.maps.normal!.length; i++)
    if (plain.input.maps.normal![i] !== worn.input.maps.normal![i]) diffN++;
  assert.ok(
    diffN > 100,
    `${diffN} normal texels differ (stitching, worn weave)`,
  );
  // the pattern brings the stated colours in: a dark slate share of texels
  let dark = 0;
  for (let i = 0; i < camo.input.maps.baseColor.length; i += 4)
    if (camo.input.maps.baseColor[i + 2] > camo.input.maps.baseColor[i] + 8)
      dark++;
  assert.ok(dark > 200, `${dark} slate texels`);
  assert.ok(tr.role.includes(ROLE.rim));
});
