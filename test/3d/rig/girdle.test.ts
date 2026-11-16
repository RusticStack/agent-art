// The shoulder girdle and the trunk: a clavicle follows its raised arm by the stated share and the
// arm keeps its world direction, a spine bend is shared over the spine bones, a body turn is about
// world axes, and a stated pose solved on the base skeleton carries the coupling.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadBase } from "../../../src/core3d/human/base.ts";
import { baseRig } from "../../../src/core3d/human/rig.ts";
import { forward, solvePose } from "../../../src/core3d/rig/index.ts";
import {
  GIRDLE,
  SPINE_SHARES,
  armDirection,
  bodyTurn,
  coupleGirdle,
  spineTotal,
  spreadSpine,
} from "../../../src/core3d/rig/girdle.ts";
import { qRot } from "../../../src/core3d/rig/math.ts";

const r = baseRig(loadBase("female"));
const sk = r.skeleton;
const idx = (n: string) => sk.byName.get(n)!;

test("a raised arm lifts its clavicle by the stated share and keeps its direction", () => {
  const p = solvePose(sk, {
    name: "up",
    bones: {
      "upper_arm.L": { x: 0, y: 0, z: 100 },
      "shoulder.L": { x: 0, y: 0, z: 0 },
    },
  }).pose;
  const before = armDirection(sk, p, "L");
  const dirOf = () => {
    const P = forward(sk, p);
    return qRot(P.world[idx("upper_arm.L")].q, [0, 1, 0]);
  };
  const d0 = dirOf();
  const out = coupleGirdle(sk, p, ["L"]);
  const d1 = dirOf();
  assert.ok(out.L.lift > 10, `lift ${out.L.lift}`);
  // the share of the raise beyond rest, within the clavicle's limits
  const rest = armDirection(sk, solvePose(sk, { name: "rest" }).pose, "L");
  const want = GIRDLE.lift.share * (before.raise - rest.raise);
  assert.ok(Math.abs(out.L.lift - want) < 1.5, `${out.L.lift} vs ${want}`);
  const dot = d0[0] * d1[0] + d0[1] * d1[1] + d0[2] * d1[2];
  assert.ok(dot > 0.9999, `arm direction moved: ${dot}`);
});

test("the base skeleton couples a free clavicle when a pose is solved, not a stated one", () => {
  const free = solvePose(sk, {
    name: "up",
    bones: { "upper_arm.L": { x: 0, y: 0, z: 100 } },
  }).pose;
  assert.ok(free.angles[idx("shoulder.L")].x > 10);
  const held = solvePose(sk, {
    name: "up",
    bones: {
      "upper_arm.L": { x: 0, y: 0, z: 100 },
      "shoulder.L": { x: 0, y: 0, z: 0 },
    },
  }).pose;
  assert.equal(held.angles[idx("shoulder.L")].x, 0);
});

test("a trunk bend is shared over the spine bones and a body turn is about the vertical", () => {
  const p = solvePose(sk, { name: "rest" }).pose;
  spreadSpine(sk, p, { x: 30, y: 12 });
  const t = spineTotal(sk, p);
  assert.ok(
    Math.abs(t.x - 30) < 0.01 && Math.abs(t.y - 12) < 0.01,
    JSON.stringify(t),
  );
  assert.ok(Math.abs(p.angles[idx("spine")].x - 30 * SPINE_SHARES[0]) < 0.01);
  const q = solvePose(sk, { name: "rest" }).pose;
  bodyTurn(sk, q, { yaw: 90 });
  const P = forward(sk, q);
  const head = P.world[idx("head")].t;
  const hips = P.world[idx("hips")].t;
  // turned about the vertical: the head still stands over the hips
  assert.ok(Math.hypot(head[0] - hips[0], head[2] - hips[2]) < 0.06);
});
