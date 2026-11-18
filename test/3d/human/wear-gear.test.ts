// Gear with form: a plate fitted to the body region it covers and bound to one bone, a strap that
// wraps the trunk with a buckle, a case with a flap on its bone; mirrored statements keep sizes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { wearBody } from "../../../src/core3d/human/wear/body.ts";
import { bodyDistance, ROLE } from "../../../src/core3d/human/wear/soft.ts";
import { buildGear } from "../../../src/core3d/human/wear/gear.ts";
import { GEAR } from "../../../src/core3d/human/wear/kit.ts";
import { INFLUENCES } from "../../../src/core3d/rig/weights.ts";
import type { V3 } from "../../../src/core3d/rig/math.ts";

const male = wearBody("male", { correctives: false });
const at = (P: ArrayLike<number>, v: number): V3 => [
  P[3 * v],
  P[3 * v + 1],
  P[3 * v + 2],
];

test("a chest plate: curved to the chest, turned edges, one bone, clear of the body", () => {
  const p = buildGear(male, GEAR.chest_plate);
  assert.equal(p.kind, "rigid");
  assert.equal(p.bone, "upper_chest");
  const b = male.skeleton.byName.get("upper_chest");
  for (let v = 0; v < p.positions.length / 3; v++)
    assert.equal(p.weights.joints[v * INFLUENCES], b);
  assert.match(p.reply, /rim on low \(1 run\)/);
  assert.ok(p.role.includes(ROLE.detail), "rims are geometry");
  // curved: its front is not a flat board (depth over its width varies by centimetres)
  let zmin = Infinity,
    zmax = -Infinity;
  for (let v = 0; v < p.positions.length / 3; v++) {
    const q = at(p.positions, v);
    if (Math.abs(q[1] - 1.25) < 0.03)
      ((zmin = Math.min(zmin, q[2])), (zmax = Math.max(zmax, q[2])));
  }
  assert.ok(
    zmax - zmin > 0.025,
    `depth across the plate ${((zmax - zmin) * 1000).toFixed(0)} mm`,
  );
  assert.ok(p.facts.clearanceMin > 0.005, `clearance ${p.facts.clearanceMin}`);
});

test("a belt wraps the trunk as a closed loop with a buckle, never in the body", () => {
  const p = buildGear(male, GEAR.belt);
  assert.match(p.reply, /a loop of \d+ cm round torso, buckle/);
  for (let v = 0; v < p.positions.length / 3; v++)
    assert.ok(
      bodyDistance(male, at(p.positions, v)).d > 0,
      `vertex ${v} inside`,
    );
  let detail = 0;
  for (const r of p.role) if (r === ROLE.detail) detail++;
  assert.ok(detail > 50, `${detail} buckle faces`);
});

test("a case sits on its bone clear of the body; its mirror keeps its size", () => {
  const p = buildGear(male, GEAR.pouch);
  const q = buildGear(male, GEAR.pouch_r);
  assert.equal(p.bone, "hips");
  assert.match(p.reply, /case 90 x 100 x 45 mm on hips, flap 30 mm/);
  assert.match(q.reply, /case 90 x 100 x 45 mm on hips/);
  assert.ok(p.facts.clearanceMin > 0.002);
  // the mirror stands on the other side
  const cx = (P: Float64Array) => {
    let s = 0;
    for (let v = 0; v < P.length / 3; v++) s += P[3 * v];
    return s / (P.length / 3);
  };
  assert.ok(cx(p.positions) > 0.05 && cx(q.positions) < -0.05);
});

test("a helmet: a shell over the head with a brow rim, bound to the head", () => {
  const p = buildGear(male, GEAR.helmet);
  assert.equal(p.bone, "head");
  assert.match(p.reply, /rim on brow/);
  assert.ok(p.facts.clearanceMin > 0.01, `clearance ${p.facts.clearanceMin}`);
});
