// Skeleton as a statement: bones with head, tail, roll or bend, parents, mirror pairs, limits,
// sockets; the humanoid set placed from landmarks; free skeletons (a tail, a strap).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildSkeleton,
  humanoidSkeleton,
} from "../../../src/core3d/rig/index.ts";
import { forward, posedEnds, solvePose } from "../../../src/core3d/rig/pose.ts";
import { qRot } from "../../../src/core3d/rig/math.ts";
import type { V3 } from "../../../src/core3d/rig/math.ts";
import { landmarksT } from "./rigshapes.ts";

const near = (a: V3, b: V3, tol = 1e-6) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < tol;

test("skeleton: frames run head to tail, x bends toward the stated bend, replies give counts", () => {
  const { skeleton: sk, reply } = buildSkeleton({
    bones: [
      { name: "root", head: [0, 0.5, 0], tail: [0, 0.5, -0.1] },
      {
        name: "tail_1",
        parent: "root",
        head: [0, 0.5, -0.1],
        tail: [0, 0.48, -0.3],
        bend: [0, 1, 0],
      },
      {
        name: "tail_2",
        parent: "tail_1",
        head: [0, 0.48, -0.3],
        tail: [0, 0.45, -0.5],
        bend: [0, 1, 0],
        limits: { x: [-40, 60] },
      },
    ],
  });
  assert.match(
    reply,
    /^skeleton: 3 bones \(3 deform\), root root; 0 mirror pairs; limits on 1 bones; 0 sockets/,
  );
  for (const b of sk.bones) {
    const y = qRot(b.rest.q, [0, 1, 0]);
    const along = [
      b.tail[0] - b.head[0],
      b.tail[1] - b.head[1],
      b.tail[2] - b.head[2],
    ].map((v) => v / b.length) as V3;
    assert.ok(near(y, along, 1e-9), `${b.name} Y runs head to tail`);
  }
  // a positive x on tail_1 lifts the tip (bend +Y)
  const r = solvePose(sk, { name: "lift", bones: { tail_1: { x: 30 } } });
  const tip = posedEnds(sk, r.posed, 2).tail;
  assert.ok(tip[1] > 0.6, `tip rose to ${tip[1]}`);
  // limits are held and reported
  const h = solvePose(sk, { name: "over", bones: { tail_2: { x: 90 } } });
  assert.match(h.reply, /tail_2 x 90 held at 60 \(limit -40\.\.60\)/);
  assert.equal(h.pose.angles[2].x, 60);
});

test("skeleton: refusals name the bone and a call that works", () => {
  assert.throws(
    () =>
      buildSkeleton({
        bones: [{ name: "a", head: [0, 0, 0], tail: [0, 0, 0] }],
      }),
    /bone "a" has head and tail 0\.00 mm apart/,
  );
  assert.throws(
    () =>
      buildSkeleton({
        bones: [{ name: "a", head: [0, 0, 0], tail: [0, 1, 0], parent: "b" }],
      }),
    /parent "b" is not a bone/,
  );
  assert.throws(
    () =>
      buildSkeleton({
        bones: [
          {
            name: "a",
            head: [0, 0, 0],
            tail: [0, 1, 0],
            limits: { w: [0, 1] } as never,
          },
        ],
      }),
    /limit axis "w" is unknown/,
  );
  assert.throws(
    () =>
      buildSkeleton({
        bones: [
          { name: "a", head: [0, 0, 0], tail: [0, 1, 0], parent: "b" },
          { name: "b", head: [0, 1, 0], tail: [0, 2, 0], parent: "a" },
        ],
      }),
    /parents form a loop/,
  );
});

test("skeleton: mirror left makes right partners; a mirrored pose is the mirror image", () => {
  const { skeleton: sk, reply } = buildSkeleton({
    mirror: "left",
    bones: [
      { name: "body", head: [0, 1, 0], tail: [0, 1.4, 0] },
      {
        name: "arm.L",
        parent: "body",
        head: [0.2, 1.3, 0],
        tail: [0.5, 1.3, 0],
        bend: [0, 0, 1],
        limits: { z: [-10, 90] },
      },
      {
        name: "hand.L",
        parent: "arm.L",
        head: [0.5, 1.3, 0],
        tail: [0.65, 1.3, 0.02],
        bend: [0, -1, 0],
      },
    ],
  });
  assert.match(
    reply,
    /5 bones .* 2 mirror pairs \(2 right bones made from the left\)/,
  );
  const R = sk.byName.get("arm.R")!;
  assert.deepEqual(sk.bones[R].limits.z, [-90, 10]);
  const r = solvePose(sk, {
    name: "wave",
    bones: { "arm.L": { x: 20, y: 15, z: 40 }, "hand.L": { x: 30, z: -10 } },
    mirror: "left_to_right",
  });
  for (const n of ["arm", "hand"]) {
    const l = posedEnds(sk, r.posed, sk.byName.get(`${n}.L`)!).tail;
    const rr = posedEnds(sk, r.posed, sk.byName.get(`${n}.R`)!).tail;
    assert.ok(
      near([-l[0], l[1], l[2]], rr, 1e-9),
      `${n}: right tail ${rr} mirrors left ${l}`,
    );
  }
});

test("humanoid: the landmarks place the joints; a moved landmark moves its joint", () => {
  const lm = landmarksT();
  const { skeleton: sk, reply } = buildSkeleton(humanoidSkeleton(lm));
  assert.match(
    reply,
    /^skeleton: 36 bones \(36 deform\), root hips; 15 mirror pairs; limits on 35 bones; 6 sockets/,
  );
  const at = (n: string) => sk.bones[sk.byName.get(n)!];
  assert.deepEqual(at("upper_arm.L").head, lm["shoulder.L"]);
  assert.deepEqual(at("forearm.L").head, lm["elbow.L"]);
  assert.deepEqual(at("hand.L").head, lm["wrist.L"]);
  assert.deepEqual(at("lower_leg.R").head, [-0.1, 0.52, 0.01]);
  assert.deepEqual(at("head").tail, lm.crown);
  // T pose: the arm is abducted 90 degrees, so it can rise 90 more and fall 100
  assert.deepEqual(at("upper_arm.L").limits.z, [-100, 90]);
  // A pose from moved landmarks: the elbow follows, and the limit is measured from the new rest
  const a = {
    ...lm,
    "elbow.L": [0.38, 1.24, 0] as V3,
    "wrist.L": [0.55, 1.07, 0] as V3,
    "hand_tip.L": [0.68, 0.94, 0] as V3,
  };
  const sa = buildSkeleton(humanoidSkeleton(a)).skeleton;
  assert.deepEqual(sa.bones[sa.byName.get("forearm.L")!].head, [0.38, 1.24, 0]);
  assert.deepEqual(
    sa.bones[sa.byName.get("upper_arm.L")!].limits.z,
    [-55, 135],
  );
  // every x is a flexion: elbow forward, knee backward
  const r = solvePose(sk, {
    name: "flex",
    bones: { "forearm.L": { x: 90 }, "lower_leg.L": { x: 90 } },
  });
  assert.ok(
    posedEnds(sk, r.posed, sk.byName.get("hand.L")!).head[2] > 0.2,
    "the hand comes forward",
  );
  assert.ok(
    posedEnds(sk, r.posed, sk.byName.get("foot.L")!).head[2] < -0.3,
    "the foot goes back",
  );
  // the rest pose is the stated bones
  const rest = forward(sk, {
    name: "rest",
    angles: sk.bones.map(() => ({ x: 0, y: 0, z: 0 })),
    root: [0, 0, 0],
  });
  assert.ok(near(rest.world[sk.byName.get("hand.L")!].t, lm["wrist.L"]));
});

test("humanoid: missing landmarks are named with an example", () => {
  const lm = landmarksT();
  delete (lm as Record<string, unknown>)["knee.L"];
  delete (lm as Record<string, unknown>).chin;
  assert.throws(
    () => humanoidSkeleton(lm),
    /landmarks missing: chin, knee\.L; e\.g\. \{ crown/,
  );
});
