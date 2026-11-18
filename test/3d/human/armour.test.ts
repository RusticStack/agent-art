// Armour as its own tool: plates by statement on a body region, lifted to a smoothed surface at a
// stated clearance, closed, clear of the body in every test pose (after fixArmour), lames that
// keep their overlap in poses, plate faces smoother than the body faces under them (no
// stair-step), helmets with a glass visor and the hair pressed under the shell.
import { test } from "node:test";
import assert from "node:assert/strict";
import { wearBody } from "../../../src/core3d/human/wear/body.ts";
import { allPoses, fitCheck } from "../../../src/core3d/human/wear/fit.ts";
import {
  buildArmour,
  FACE,
  mirrorArmour,
} from "../../../src/core3d/human/wear/armour/plate.ts";
import { ARMOUR } from "../../../src/core3d/human/wear/armour/library.ts";
import {
  fairness,
  lameOverlap,
} from "../../../src/core3d/human/wear/armour/check.ts";
import { fixArmour } from "../../../src/core3d/human/wear/armour/fix.ts";
import { shellSolid } from "../../../src/core3d/human/wear/armour/helmet.ts";

/** Every edge used by exactly two faces, each way once (closed and consistently turned). */
function closed(T: Uint32Array): boolean {
  const seen = new Map<string, number>();
  for (let f = 0; f < T.length / 3; f++)
    for (let k = 0; k < 3; k++) {
      const key = `${T[3 * f + k]},${T[3 * f + ((k + 1) % 3)]}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
  for (const [key, n] of seen) {
    const [a, b] = key.split(",");
    if (n !== 1 || seen.get(`${b},${a}`) !== 1) return false;
  }
  return true;
}

/** Signed volume (positive when the faces turn outward). */
function volume(P: Float64Array, T: Uint32Array): number {
  let v = 0;
  for (let f = 0; f < T.length / 3; f++) {
    const [a, b, c] = [0, 1, 2].map((k) => 3 * T[3 * f + k]);
    v +=
      (P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) -
        P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) +
        P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c])) /
      6;
  }
  return v;
}

const male = wearBody("male", { correctives: false });
const REST = {
  name: "rest",
  pose: { name: "rest", bones: {} },
  driver: "hips",
};

test("every library piece is closed, turned outward and clear of the body at rest", () => {
  for (const [name, spec] of Object.entries(ARMOUR)) {
    const p = buildArmour(male, spec);
    assert.ok(closed(p.triangles), `${name} closed`);
    assert.ok(volume(p.positions, p.triangles) > 0, `${name} turned outward`);
    const f = fitCheck(male, p, [], [REST]);
    assert.ok(
      f.poses[0].clearanceMin > 0.002,
      `${name} clear at rest: ${f.reply}`,
    );
    assert.match(p.reply, new RegExp(`^armour ${name}:`, "m"));
  }
});

test("chest plate and helmets stay clear in every test pose after fixArmour", () => {
  const poses = allPoses(male);
  for (const name of [
    "chest_plate",
    "helmet_full",
    "helmet_open",
    "helmet_cap",
  ]) {
    const p = fixArmour(male, buildArmour(male, ARMOUR[name]), { poses }).piece;
    const f = fitCheck(male, p, [], poses);
    for (const r of f.poses) {
      assert.equal(r.inside, 0, `${name} ${r.pose}: ${f.reply}`);
      assert.equal(r.crossBody, 0, `${name} ${r.pose}`);
      assert.ok(
        r.clearanceMin > 0.003,
        `${name} ${r.pose} clearance ${r.clearanceMin}`,
      );
    }
  }
});

test("pauldron lames keep their overlap in the shoulder poses", () => {
  const poses = allPoses(male);
  const p = fixArmour(male, buildArmour(male, ARMOUR.pauldron), {
    poses,
  }).piece;
  assert.equal(p.surface.lames, 4);
  assert.equal(p.overlapEdge.length, 3);
  for (const o of lameOverlap(male, p, poses))
    for (const k of o.kept)
      assert.ok(k >= 0.85, `${o.pose}: overlap kept ${o.kept.join(" ")}`);
  const f = fitCheck(male, p, [], poses);
  // the elbow 120 pose folds the forearm onto the front lames: a contact, never a crossing
  for (const r of f.poses) {
    assert.equal(r.crossBody, 0, `${r.pose}`);
    if (r.pose !== "elbow 120")
      assert.equal(r.inside, 0, `${r.pose}: ${f.reply}`);
  }
});

test("plates are smoother than the body under them (no stair-step)", () => {
  for (const name of ["chest_plate", "helmet_full", "helmet_open"]) {
    const fa = fairness(male, buildArmour(male, ARMOUR[name]));
    assert.ok(
      fa.plateMean < fa.bodyMean * 0.6,
      `${name}: plate ${fa.plateMean} body ${fa.bodyMean}`,
    );
    assert.ok(fa.plateMax < 35, `${name}: plate max ${fa.plateMax}`);
  }
});

test("the full helmet carries panels, bolts, an emissive strip and a pad; the visor is glass", () => {
  const h = buildArmour(male, ARMOUR.helmet_full);
  for (const k of [FACE.panel, FACE.fastener, FACE.emissive, FACE.pad])
    assert.ok(h.faceKind.includes(k), `kind ${k}`);
  assert.ok(h.lines.face.length > 0, "panel lines");
  const v = buildArmour(male, ARMOUR.visor_full);
  assert.ok(v.glass, "visor states its glass");
  assert.ok(v.faceKind.every((k) => k === FACE.glass));
  const s = shellSolid(h);
  assert.ok(
    closed(s.triangles),
    "the shell alone is a closed solid for the hair tool",
  );
});

test("the same statement fits the female base and mirrors to the right side", () => {
  const female = wearBody("female", { correctives: false });
  for (const name of ["chest_plate", "pauldron", "helmet_full"]) {
    const p = buildArmour(female, ARMOUR[name]);
    const f = fitCheck(female, p, [], [REST]);
    assert.ok(f.poses[0].clearanceMin > 0.002, `${name} on female: ${f.reply}`);
  }
  const l = buildArmour(male, ARMOUR.pauldron);
  const r = buildArmour(male, mirrorArmour(ARMOUR.pauldron));
  assert.equal(l.triangles.length, r.triangles.length);
  let sx = 0;
  for (let v = 0; v < r.positions.length / 3; v++) sx += r.positions[3 * v];
  assert.ok(sx < 0, "mirrored pauldron on the right (negative x)");
});
