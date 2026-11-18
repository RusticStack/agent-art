// Cloth that reads as cloth: the shell hangs from what holds it (a fall bridges the hollow under
// the bust), settles onto the body without crossing it, carries construction details as real
// geometry (edge strips, patches) and seam lines, and builds the same way twice.
import { test } from "node:test";
import assert from "node:assert/strict";
import { wearBody } from "../../../src/core3d/human/wear/body.ts";
import {
  buildSoft,
  bodyDistance,
  ROLE,
} from "../../../src/core3d/human/wear/soft.ts";
import type { SoftSpec } from "../../../src/core3d/human/wear/soft.ts";
import { PIECES } from "../../../src/core3d/human/wear/pieces.ts";
import { pointOf } from "../../../src/core3d/human/wear/body.ts";
import { crossPairs } from "../../../src/core3d/human/wear/cross.ts";
import type { V3 } from "../../../src/core3d/rig/math.ts";

const female = wearBody("female", { correctives: false });

/** Distance from a body point straight out (+Z) to the piece's outer side, metres. */
function standOff(p: ReturnType<typeof buildSoft>, at: V3): number {
  let best = Infinity;
  for (let f = 0; f < p.role.length; f++) {
    if (p.role[f] !== ROLE.outer) continue;
    for (let k = 0; k < 3; k++) {
      const v = p.triangles[3 * f + k];
      const x = p.positions[3 * v],
        y = p.positions[3 * v + 1],
        z = p.positions[3 * v + 2];
      if (Math.abs(x - at[0]) < 0.03 && Math.abs(y - at[1]) < 0.03 && z > at[2])
        best = Math.min(best, z - at[2]);
    }
  }
  return best;
}

test("a fall bridges the hollow under the bust; without it the shirt follows the body", () => {
  const under = pointOf(female, {
    landmark: "left_nipple",
    offset: [0, -0.09, 0],
  });
  // the body's front surface there
  let front = -Infinity;
  for (let v = 0; v < female.positions.length / 3; v++)
    if (
      Math.abs(female.positions[3 * v] - under[0]) < 0.025 &&
      Math.abs(female.positions[3 * v + 1] - under[1]) < 0.025
    )
      front = Math.max(front, female.positions[3 * v + 2]);
  const at: V3 = [under[0], under[1], front];
  const hung = buildSoft(female, PIECES.tshirt);
  const clinging = buildSoft(female, {
    ...PIECES.tshirt,
    fall: [],
    drape: false,
  } as SoftSpec);
  const a = standOff(hung, at),
    b = standOff(clinging, at);
  assert.ok(
    a > b + 0.008,
    `under the bust: hung ${a * 1000} mm, clinging ${b * 1000} mm`,
  );
});

test("the settle step: stated in the reply with its cost, clear of the body at rest", () => {
  const p = buildSoft(female, PIECES.tshirt);
  assert.match(p.reply, /settled 40 iterations: mean move [\d.]+ mm.* \d+ ms/);
  assert.equal(
    crossPairs(p.positions, p.triangles, female.positions, female.triangles)
      .count,
    0,
  );
  assert.ok(p.facts.clearanceMin > 0.001, `clearance ${p.facts.clearanceMin}`);
});

test("construction details are geometry: collar and cuffs as strips, pockets and loops as patches", () => {
  const shirt = buildSoft(female, PIECES.longsleeve);
  assert.match(shirt.reply, /collar on collar \(1 run\)/);
  assert.match(shirt.reply, /band on cuff \(1 run\); band on cuff_r \(1 run\)/);
  const trousers = buildSoft(female, PIECES.trousers);
  assert.doesNotMatch(trousers.reply, /NO EDGE FOUND/);
  assert.match(trousers.reply, /belt_loop_0 12 x 50 mm/);
  assert.match(trousers.reply, /back_pocket_r 130 x 140 mm/);
  let detail = 0;
  for (const r of trousers.role) if (r === ROLE.detail) detail++;
  assert.ok(detail > 300, `${detail} detail faces`);
  // details follow a cloth vertex; the shell's own vertices follow none
  const N = trousers.shell!;
  assert.equal(trousers.follow![0], -1);
  assert.ok(trousers.follow![2 * N] >= 0 && trousers.follow![2 * N] < N);
  // a detail stands off the cloth, never inside the body
  for (let v = 2 * N; v < trousers.positions.length / 3; v++) {
    const q: V3 = [
      trousers.positions[3 * v],
      trousers.positions[3 * v + 1],
      trousers.positions[3 * v + 2],
    ];
    assert.ok(
      bodyDistance(female, q).d > 0,
      `detail vertex ${v} inside the body`,
    );
  }
  // seams: segments where the stated planes cross the cloth
  const side = trousers.seams!.find((s) => s.name === "side")!;
  assert.ok(side.face.length > 40 && side.seg.length === side.face.length * 6);
});

test("a cloak widens toward the hem in folds; a hood has a peak", () => {
  const p = buildSoft(female, PIECES.cloak_hood_up);
  const ys = [] as number[];
  for (let v = 0; v < p.positions.length / 3; v++)
    ys.push(p.positions[3 * v + 1]);
  const width = (y0: number, y1: number) => {
    let lo = Infinity,
      hi = -Infinity;
    for (let v = 0; v < ys.length; v++)
      if (ys[v] > y0 && ys[v] < y1) {
        lo = Math.min(lo, p.positions[3 * v]);
        hi = Math.max(hi, p.positions[3 * v]);
      }
    return hi - lo;
  };
  const hem = Math.min(...ys);
  assert.ok(
    width(hem, hem + 0.06) > 1.15 * width(1.1, 1.2),
    "hem wider than the back at the chest",
  );
  const crown = pointOf(female, { landmark: "crown" });
  const top = Math.max(...ys) - crown[1];
  assert.ok(
    top > 0.05,
    `the hood's peak stands ${top * 1000} mm over the crown`,
  );
});

test("the same statement builds the same piece", () => {
  const a = buildSoft(female, PIECES.trousers);
  const b = buildSoft(female, PIECES.trousers);
  assert.deepEqual(a.positions, b.positions);
});
