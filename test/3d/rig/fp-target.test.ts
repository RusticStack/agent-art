// The first-person frame drawn first: target layouts whose own shapes meet their stated shares, a
// measure that finds the weapon's anchors where it was put, crossings counted against rest, and a
// solve that brings the weapon's anchors onto the target.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadBase } from "../../../src/core3d/human/base.ts";
import { baseRig } from "../../../src/core3d/human/rig.ts";
import { landmarkAt } from "../../../src/core3d/soft/fixed/mesh.ts";
import { testCarbine } from "./fp-gun.ts";
import {
  FP_COMPOSITIONS,
  fpCompose,
  fpRest,
  fpRig,
  placeGun,
  setGun,
  toFrame,
} from "../../../src/core3d/rig/fparms.ts";
import {
  FP_TARGETS,
  fpMeasure,
  fpSolveTo,
  fpTargetSvg,
  pxDist,
  targetAnchors,
  targetShares,
  toPx,
} from "../../../src/core3d/rig/fptarget.ts";
import { rApply } from "../../../src/core3d/rig/math.ts";
import type { V3 } from "../../../src/core3d/rig/math.ts";

const f = loadBase("female");
const r = baseRig(f);
const person = {
  mesh: { positions: f.positions, triangles: f.triangles },
  sk: r.skeleton,
  w: r.weights,
  correctives: r.correctives,
};
const eye = landmarkAt(f, "right_eye") as V3;
const rig = fpRig(person, { gun: testCarbine(), eye, scale: 1.1 });

test("every drawn target meets its own stated shares; ready states the brief's numbers", () => {
  for (const t of Object.values(FP_TARGETS)) {
    const s = targetShares(t);
    assert.ok(
      s.weapon >= t.shares.weapon[0] && s.weapon <= t.shares.weapon[1],
      `${t.name} weapon ${s.weapon}`,
    );
    assert.ok(
      s.arms >= t.shares.arms[0] && s.arms <= t.shares.arms[1],
      `${t.name} arms ${s.arms}`,
    );
  }
  const rd = FP_TARGETS.ready;
  assert.deepEqual(rd.shares, { weapon: [0.12, 0.2], arms: [0.08, 0.15] });
  assert.equal(rd.supportWidth, 220);
  assert.equal(rd.cutPx, 60);
  // the rear of the weapon is out of the frame's bottom; the support forearm leaves by the bottom
  assert.ok(rd.weapon[0].from[1] < -1);
  assert.equal(rd.forearms.support!.exit[1], -1);
  assert.deepEqual(FP_TARGETS.pistol_two.shares, {
    weapon: [0.04, 0.08],
    arms: [0.1, 0.16],
  });
  assert.deepEqual(toPx([0, 0]), [640, 360]);
  const svg = fpTargetSvg(rd, { outline: true });
  assert.match(svg, /^<svg/);
  assert.equal(Object.keys(targetAnchors(FP_TARGETS.ads)).length, 7);
});

test("the measure finds the muzzle where the weapon was put; a rest pose adds no crossings", () => {
  const pose = fpRest(rig);
  const pl = placeGun(rig.gun, {
    anchor: "sight",
    offset: [0.08, 0.05, 0.3],
    yaw: 5,
  });
  setGun(rig, pose, pl);
  const m = fpMeasure(rig, pose);
  const want = toFrame(rig.camera, rApply(pl, rig.gun.frames.muzzle!))!;
  assert.ok(pxDist(m.anchors.muzzle, want) < 1e-6);
  assert.ok(Math.abs(m.turn.yaw - 5) < 0.5, `yaw ${m.turn.yaw}`);
  assert.equal(m.crossings, 0);
  assert.ok(m.shares.weapon > 0.01);
});

test("the solve brings the weapon's anchors toward the ready target", () => {
  const start = FP_COMPOSITIONS.long.ready!;
  const before = fpMeasure(
    rig,
    fpCompose(rig, start, { fingers: false }).pose,
    { crossings: false },
  );
  const t = FP_TARGETS.ready;
  const s = fpSolveTo(rig, t, start, { rounds: 80, elbowRounds: 6 });
  const want = targetAnchors(t);
  const d0 = pxDist(before.anchors.muzzle, want.muzzle);
  assert.ok(
    s.residual.muzzle < d0 && s.residual.muzzle < 60,
    `muzzle ${d0.toFixed(0)} -> ${s.residual.muzzle.toFixed(0)} px`,
  );
  assert.ok(
    s.measure.shares.weapon >= 0.1,
    `weapon ${s.measure.shares.weapon}`,
  );
  assert.match(s.reply, /^fp solve "ready": anchors muzzle/);
});
