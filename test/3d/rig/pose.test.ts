// Posing: forward angles with limits, two-bone reach with an elbow direction, look-at, finger
// curl, twist helpers; skinning linear or dual quaternion with the volume-keeping correction;
// clips of plain keyframes.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  autoWeights,
  buildClip,
  buildSkeleton,
  humanoidSkeleton,
  posedEnds,
  sampleClip,
  skinPositions,
  solvePose,
} from "../../../src/core3d/rig/index.ts";
import { qRot } from "../../../src/core3d/rig/math.ts";
import type { V3 } from "../../../src/core3d/rig/math.ts";
import { landmarksT, tube } from "./rigshapes.ts";

const dist = (a: V3, b: V3) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const human = () => buildSkeleton(humanoidSkeleton(landmarksT())).skeleton;

test("pose: reach puts the hand on the target with the elbow where stated; out of reach is said", () => {
  const sk = human();
  const target: V3 = [0.25, 1.25, 0.35];
  const r = solvePose(sk, {
    name: "aim",
    reach: [{ bone: "hand.L", target, pole: [0, -1, 0] }],
  });
  const hand = r.posed.world[sk.byName.get("hand.L")!].t;
  assert.ok(
    dist(hand, target) < 0.002,
    `hand ${hand} is ${dist(hand, target)} m off`,
  );
  const elbow = r.posed.world[sk.byName.get("forearm.L")!].t;
  const shoulder = r.posed.world[sk.byName.get("upper_arm.L")!].t;
  assert.ok(
    elbow[1] < shoulder[1] - 0.05,
    `the elbow points down: ${elbow[1]} under ${shoulder[1]}`,
  );
  assert.match(r.reply, /reach hand\.L: [01]\.\d mm from the target$/m);
  const far = solvePose(sk, {
    name: "far",
    reach: [{ bone: "hand.L", target: [1.5, 1.4, 0] }],
  });
  assert.match(
    far.reply,
    /reach hand\.L: \d+\.\d mm from the target \(out of reach or held by a limit\)/,
  );
  // straight ahead at shoulder height: the same turn has a second set of angles far outside the
  // limits; the solve takes the set inside them
  const ahead = solvePose(sk, {
    name: "ahead",
    reach: [
      { bone: "hand.L", target: [0.12, 1.42, 0.48], pole: [0.3, -1, -0.2] },
    ],
  });
  assert.equal(ahead.held.length, 0, ahead.reply);
  assert.ok(
    dist(ahead.posed.world[sk.byName.get("hand.L")!].t, [0.12, 1.42, 0.48]) <
      0.002,
    ahead.reply,
  );
  // a foot target: the knee bends backward (its limit keeps it from bending forward)
  const step = solvePose(sk, {
    name: "step",
    reach: [{ bone: "foot.L", target: [0.1, 0.3, 0.2], pole: [0, 0, 1] }],
  });
  const knee = step.posed.world[sk.byName.get("lower_leg.L")!].t;
  assert.ok(knee[2] > 0.1, `the knee comes forward: ${knee}`);
  assert.ok(
    dist(step.posed.world[sk.byName.get("foot.L")!].t, [0.1, 0.3, 0.2]) < 0.003,
  );
});

test("pose: look-at turns neck and head; curl bends the fingers; a twist helper takes half the hand's twist", () => {
  const sk = human();
  const at: V3 = [0.6, 1.9, 1.0];
  const r = solvePose(sk, { name: "look", look: { at } });
  const h = sk.byName.get("head")!;
  const w = r.posed.world[h];
  const centre = posedEnds(sk, r.posed, h);
  const mid: V3 = [
    (centre.head[0] + centre.tail[0]) / 2,
    (centre.head[1] + centre.tail[1]) / 2,
    (centre.head[2] + centre.tail[2]) / 2,
  ];
  const front = qRot(w.q, [0, 0, 1]);
  const want = [at[0] - mid[0], at[1] - mid[1], at[2] - mid[2]];
  const l = Math.hypot(...want);
  const ang =
    (Math.acos(
      front[0] * (want[0] / l) +
        front[1] * (want[1] / l) +
        front[2] * (want[2] / l),
    ) *
      180) /
    Math.PI;
  assert.ok(ang < 3, `head front ${ang.toFixed(2)} degrees off`);
  assert.ok(
    r.pose.angles[sk.byName.get("neck")!].y !== 0 && r.pose.angles[h].y !== 0,
    "both turn",
  );
  const c = solvePose(sk, { name: "fist", curl: { "hand.L": 1 } });
  assert.equal(c.pose.angles[sk.byName.get("fingers_2.L")!].x, 100);
  assert.equal(c.pose.angles[sk.byName.get("thumb_1.L")!].x, 56);
  assert.throws(
    () => solvePose(sk, { name: "bad", curl: { "foot.L": 1 } }),
    /curl: key "foot\.L" must be hand\.L/,
  );
  // twist: the hand turns 60 about the forearm, the twist bone carries 30 of it
  const t = solvePose(sk, { name: "turn", bones: { "hand.L": { y: 60 } } });
  const rest = solvePose(sk, { name: "rest" });
  const turned = (n: string) => {
    // how far the bone's z axis turned from its rest (the twist about the arm's line)
    const i = sk.byName.get(n)!;
    const za = qRot(rest.posed.world[i].q, [0, 0, 1]),
      zb = qRot(t.posed.world[i].q, [0, 0, 1]);
    return (
      (Math.acos(
        Math.max(
          -1,
          Math.min(1, za[0] * zb[0] + za[1] * zb[1] + za[2] * zb[2]),
        ),
      ) *
        180) /
      Math.PI
    );
  };
  assert.ok(
    Math.abs(turned("forearm_twist.L") - 30) < 0.5,
    `twist bone ${turned("forearm_twist.L")}`,
  );
  assert.ok(Math.abs(turned("hand.L") - 60) < 0.5, `hand ${turned("hand.L")}`);
  assert.ok(turned("forearm.L") < 1e-6);
});

test("skinning: dual quaternions keep more of the joint than linear blend; the correction keeps the radius", () => {
  const m = tube(0.6, 0.05, 31, 16);
  const sk = buildSkeleton({
    bones: [
      { name: "upper", head: [0, 0, 0], tail: [0.3, 0, 0], bend: [0, 0, 1] },
      {
        name: "lower",
        parent: "upper",
        head: [0.3, 0, 0],
        tail: [0.6, 0, 0],
        bend: [0, 0, 1],
        limits: { x: [0, 150] },
      },
    ],
  }).skeleton;
  const w = autoWeights(m, sk).weights;
  const bend = solvePose(sk, { name: "bend", bones: { lower: { x: 120 } } });
  const lbs = skinPositions(m, sk, w, bend.posed);
  const dqs = skinPositions(m, sk, w, bend.posed, {
    method: "dual_quaternion",
  });
  const fix = skinPositions(m, sk, w, bend.posed, {
    method: "dual_quaternion",
    keepVolume: 1,
  });
  assert.ok(lbs.radiusKept < 0.8, `linear keeps ${lbs.radiusKept}`);
  assert.ok(
    dqs.radiusKept > lbs.radiusKept + 0.05,
    `dual quaternion keeps ${dqs.radiusKept}`,
  );
  assert.ok(
    fix.radiusKept > 0.95 && fix.radiusKept > dqs.radiusKept,
    `with the correction ${fix.radiusKept}`,
  );
  assert.ok(fix.corrected > 0);
  // the rest pose skins to the rest positions with either method
  const rest = solvePose(sk, { name: "rest" });
  const back = skinPositions(m, sk, w, rest.posed, {
    method: "dual_quaternion",
  });
  let worst = 0;
  for (let i = 0; i < back.positions.length; i++)
    worst = Math.max(worst, Math.abs(back.positions[i] - m.positions[i]));
  assert.ok(worst < 1e-9);
});

test("clips: poses as keys, sampled along the shorter arc; refusals name the key", () => {
  const sk = human();
  const poses = {
    up: {
      name: "up",
      bones: { "upper_arm.L": { z: 60 }, "forearm.L": { x: 40 } },
    },
  };
  const { clip, reply } = buildClip(
    sk,
    {
      name: "raise",
      keys: [
        { t: 0, pose: "rest" },
        { t: 1, pose: "up" },
      ],
    },
    poses,
  );
  assert.match(reply, /clip "raise": 2 keys over 1\.00 s, linear/);
  const mid = sampleClip(sk, clip, 0.5);
  const ua = mid.angles[sk.byName.get("upper_arm.L")!];
  assert.ok(Math.abs(ua.z - 30) < 1e-6, `halfway ${ua.z}`);
  assert.throws(
    () =>
      buildClip(
        sk,
        {
          name: "x",
          keys: [
            { t: 0, pose: "rest" },
            { t: 1, pose: "nope" },
          ],
        },
        poses,
      ),
    /pose "nope" is not stated \(poses: up\)/,
  );
  assert.throws(
    () =>
      buildClip(
        sk,
        {
          name: "x",
          keys: [
            { t: 1, pose: "rest" },
            { t: 0.5, pose: "up" },
          ],
        },
        poses,
      ),
    /key times must rise/,
  );
});
