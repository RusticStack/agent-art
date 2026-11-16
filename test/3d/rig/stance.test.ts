// Whole-body poses on the ground: a squat stands on flat feet with the centre of mass inside the
// support, a kneel rests the knee on the ground, and the reply states balance and thickness.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadBase } from "../../../src/core3d/human/base.ts";
import { baseRig } from "../../../src/core3d/human/rig.ts";
import {
  centreOfMass,
  insideOutline,
  solveBody,
} from "../../../src/core3d/rig/stance.ts";

const f = loadBase("male");
const r = baseRig(f);
const h = {
  mesh: { positions: f.positions, triangles: f.triangles },
  sk: r.skeleton,
  w: r.weights,
  correctives: r.correctives,
};

test("the outline and centre of mass helpers", () => {
  const sq: [number, number][] = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
    [0.5, 0.5],
  ];
  assert.ok(Math.abs(insideOutline(sq, [0.5, 0.5]) - 0.5) < 1e-9);
  assert.ok(insideOutline(sq, [2, 0.5]) < 0);
  const c = centreOfMass(f.positions, f.triangles);
  assert.ok(c[1] > 0.8 && c[1] < 1.2, `centre of mass ${c}`);
});

test("a squat stands on flat feet, balanced, with few crossings", () => {
  const b = solveBody(h, {
    name: "squat",
    trunk: { x: 25 },
    pelvis: { height: 0.5 },
    feet: { L: { turn: 15 }, R: { turn: -15 } },
  });
  for (const ft of b.feet) {
    assert.ok(Math.abs(ft.mm) < 1, b.reply);
    assert.ok(ft.tilt < 2, b.reply);
  }
  assert.ok(b.support > 0, b.reply);
  // 6 on the male base (thigh into belly at a 0.5 m squat): pinned so a change shows
  assert.ok(b.crossings <= 6, b.reply);
  assert.match(b.reply, /thickness kept: lower_leg/);
});

test("a kneel rests the knee on the ground and plants the other foot", () => {
  const b = solveBody(h, {
    name: "kneel",
    bones: {
      "upper_leg.R": { x: -5, y: 0, z: 0 },
      "lower_leg.R": { x: 100, y: 0, z: 0 },
      "foot.R": { x: -30, y: 0, z: 0 },
    },
    feet: { L: { at: [0.11, 0.28] } },
    rest: [{ bone: "lower_leg.R" }, { bone: "toes.R" }],
  });
  for (const x of b.rests) assert.ok(Math.abs(x.mm) < 3, b.reply);
  assert.ok(Math.abs(b.feet[0].mm) < 4, b.reply);
  assert.ok(b.pelvis.height < 0.6, b.reply);
});
