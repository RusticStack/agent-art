// Soft wearables: a shell fitted to body regions, cut along stated openings, closed (outer, inner
// and a rim), clear of the body at rest, and the same statement fits both bases and a morphed
// person; a hang carries cloth below an opening; weights come from the body at the anchors.
import { test } from "node:test";
import assert from "node:assert/strict";
import { wearBody } from "../../../src/core3d/human/wear/body.ts";
import { buildSoft, ROLE } from "../../../src/core3d/human/wear/soft.ts";
import type { SoftSpec } from "../../../src/core3d/human/wear/soft.ts";
import { PIECES, mirrored } from "../../../src/core3d/human/wear/pieces.ts";
import { crossPairs } from "../../../src/core3d/human/wear/cross.ts";
import { INFLUENCES } from "../../../src/core3d/rig/weights.ts";

/** Every edge used by exactly two faces, each way once (closed and consistently turned). */
function closed(T: Uint32Array): boolean {
  const seen = new Map<string, number>();
  for (let f = 0; f < T.length / 3; f++)
    for (let k = 0; k < 3; k++) {
      const a = T[3 * f + k],
        b = T[3 * f + ((k + 1) % 3)];
      const key = `${a},${b}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
  for (const [key, n] of seen) {
    const [a, b] = key.split(",");
    if (n !== 1 || seen.get(`${b},${a}`) !== 1) return false;
  }
  return true;
}

const female = wearBody("female", { correctives: false });

test("a shirt: closed, clear of the body at rest, openings cut where stated", () => {
  const p = buildSoft(female, PIECES.tshirt);
  assert.ok(closed(p.triangles), "outer, inner and rims close the piece");
  assert.ok(
    p.facts.clearanceMin > 0.001,
    `rest clearance ${p.facts.clearanceMin}`,
  );
  assert.equal(
    crossPairs(p.positions, p.triangles, female.positions, female.triangles)
      .count,
    0,
  );
  // the hem is a stated plane: nothing below it, rims along it
  let low = Infinity;
  for (let v = 0; v < p.positions.length / 3; v++)
    low = Math.min(low, p.positions[3 * v + 1]);
  assert.ok(low > 0.9 && low < 0.96, `lowest point ${low}`);
  assert.ok(p.role.includes(ROLE.rim) && p.role.includes(ROLE.band));
  assert.match(p.reply, /closed; rest clearance min \d/);
});

test("one statement fits the male base and a morphed person", () => {
  const male = wearBody("male", { correctives: false });
  const heavy = wearBody("female", {
    correctives: false,
    morphs: { build_heavy: 1, hips_wide: 1 },
  });
  for (const b of [male, heavy]) {
    const p = buildSoft(b, PIECES.trousers);
    assert.ok(closed(p.triangles));
    assert.ok(
      p.facts.clearanceMin > 0.001,
      `${b.sex} clearance ${p.facts.clearanceMin}`,
    );
  }
});

test("a hang falls below its opening to the stated hem, clear of the body", () => {
  const p = buildSoft(female, PIECES.cloak_hood_up);
  assert.ok(closed(p.triangles));
  let low = Infinity;
  for (let v = 0; v < p.positions.length / 3; v++)
    low = Math.min(low, p.positions[3 * v + 1]);
  // hem at the knee landmark plus 0.06 m
  assert.ok(Math.abs(low - 0.524) < 0.04, `hem at ${low}`);
  assert.match(p.reply, /hang from fall: 1 run\(s\)/);
  assert.equal(
    crossPairs(p.positions, p.triangles, female.positions, female.triangles)
      .count,
    0,
  );
});

test("weights come from the body at each anchor; a hang takes no arm bone", () => {
  const p = buildSoft(female, PIECES.cloak_hood_up);
  const names = female.skeleton.bones.map((b) => b.name);
  let low = -1,
    ly = Infinity;
  for (let v = 0; v < p.positions.length / 3; v++)
    if (p.positions[3 * v + 1] < ly) ((ly = p.positions[3 * v + 1]), (low = v));
  for (let k = 0; k < INFLUENCES; k++) {
    const j = p.weights.joints[low * INFLUENCES + k];
    if (j >= 0) assert.doesNotMatch(names[j], /arm|hand|shoulder/);
  }
  let sum = 0;
  for (let k = 0; k < INFLUENCES; k++)
    sum += p.weights.shares[low * INFLUENCES + k];
  assert.ok(Math.abs(sum - 1) < 1e-9);
});

test("refusals name what works", () => {
  const bad = { ...PIECES.tshirt, regions: ["sleeve"] } as SoftSpec;
  assert.throws(() => buildSoft(female, bad), /no body region "sleeve"/);
  assert.throws(
    () => buildSoft(female, { ...PIECES.tshirt, thickness: 0 }),
    /thickness must be above 0 m/,
  );
  const m = mirrored({
    within: ["left_arm"],
    at: { bone: "upper_arm.L" },
    out: [1, 0, 0],
  });
  assert.deepEqual(m, {
    within: ["right_arm"],
    at: { bone: "upper_arm.R" },
    out: [-1, 0, 0],
  });
});
