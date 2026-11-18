// The grip search with less work gives the same bits: posing only the bones that move, skinning
// only the hand's vertices. Each check runs the reference path (FP_REFERENCE.full: the whole
// skeleton posed and the whole mesh skinned, as before) and the short path on seeded random
// hands (arm scale, finger angles) and parts (hand guards of random section, span, contact and
// thumb), and compares the outputs bit for bit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadBase } from "../../../src/core3d/human/base.ts";
import { baseRig } from "../../../src/core3d/human/rig.ts";
import { landmarkAt } from "../../../src/core3d/soft/fixed/mesh.ts";
import { testCarbine } from "./fp-gun.ts";
import {
  FP_COMPOSITIONS,
  FP_REFERENCE,
  clonePose,
  fpBase,
  fpCompose,
  fpForward,
  fpForwardMoved,
  fpRig,
  fpSkin,
  fpSkinAt,
  placeGun,
} from "../../../src/core3d/rig/fparms.ts";
import type { FpPose, FpRig } from "../../../src/core3d/rig/fparms.ts";
import {
  graspFingers,
  graspPlace,
  partShape,
} from "../../../src/core3d/rig/grasp.ts";
import type { GripPart } from "../../../src/core3d/rig/grasp.ts";
import { handShape } from "../../../src/core3d/rig/thumb.ts";
import type { V3 } from "../../../src/core3d/rig/math.ts";

const rnd = (seed: number) => {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
};
const between = (r: () => number, a: number, b: number) => a + (b - a) * r();

const f = loadBase("female");
const fr = baseRig(f);
const person = {
  mesh: { positions: f.positions, triangles: f.triangles },
  sk: fr.skeleton,
  w: fr.weights,
  correctives: fr.correctives,
};
const eye = landmarkAt(f, "right_eye") as V3;

/** Bits of every number in a value (JSON keeps a double's exact value). */
const bits = (v: unknown) =>
  JSON.stringify(v, (_k, x) =>
    x instanceof Float64Array || x instanceof Float32Array ? Array.from(x) : x,
  );

function withReference<T>(full: boolean, run: () => T): T {
  const was = FP_REFERENCE.full;
  FP_REFERENCE.full = full;
  try {
    return run();
  } finally {
    FP_REFERENCE.full = was;
  }
}

const rigs = new Map<number, FpRig>();
const rigOf = (scale: number) => {
  if (!rigs.has(scale))
    rigs.set(scale, fpRig(person, { gun: testCarbine(), eye, scale }));
  return rigs.get(scale)!;
};
const starts = new Map<FpRig, FpPose>();
const startOf = (rig: FpRig) => {
  if (!starts.has(rig))
    starts.set(
      rig,
      fpCompose(rig, FP_COMPOSITIONS.long.ready!, { fingers: false }).pose,
    );
  return starts.get(rig)!;
};

/** A hand guard of random size and grip about the test carbine's fore-end. */
function randomGuard(r: () => number): GripPart {
  const lo = between(r, 0, 0.06);
  return {
    name: "handguard",
    frame: {
      at: [between(r, -0.004, 0.004), between(r, -0.006, 0.002), 0.2],
      axis: [0, 0, 1],
      up: [0, 1, 0],
    },
    span: [lo, lo + between(r, 0.1, 0.2)],
    top: between(r, 0.02, 0.034),
    grip: {
      contact: [between(r, 0, 25), between(r, 35, 60)],
      spin: [between(r, 0, 20), between(r, 30, 55)],
      thumb: r() < 0.5 ? "side" : "opposed",
      ...(r() < 0.3 ? { fingers: [1, 2, 3] } : {}),
      ...(r() < 0.3 ? { index: "forward" as const } : {}),
    },
  };
}

test("posing only the moved bones gives the same frames as posing the whole skeleton", () => {
  const rig = rigOf(1);
  const r = rnd(7);
  const hs = handShape(rig.sides.L, "L");
  const hsR = handShape(rig.sides.R, "R");
  const sets = [
    hs.thumb,
    ...hs.fingers,
    ...hsR.fingers,
    [rig.sk.bones.findIndex((b) => b.name.startsWith("hand"))],
  ];
  for (let k = 0; k < 40; k++) {
    const pose = clonePose(startOf(rig));
    for (const a of pose.angles) {
      a.x += between(r, -10, 10);
      a.y += between(r, -5, 5);
    }
    const base = fpBase(rig, pose);
    const moved = sets[k % sets.length];
    for (const b of moved)
      pose.angles[b] = {
        x: between(r, -20, 90),
        y: between(r, -20, 20),
        z: between(r, -20, 20),
      };
    const full = fpForward(rig, pose).world;
    const part = fpForwardMoved(rig, pose, base, moved).world;
    assert.equal(bits(part), bits(full));
  }
});

test("skinning the listed vertices gives the same bits as skinning the whole mesh", () => {
  const rig = rigOf(1);
  const r = rnd(11);
  const nv = rig.mesh.positions.length / 3;
  for (let k = 0; k < 6; k++) {
    const pose = clonePose(startOf(rig));
    for (const a of pose.angles) a.x += between(r, -25, 25);
    const verts = Array.from({ length: 400 }, () => Math.floor(r() * nv));
    const all = fpSkin(rig, pose);
    const some = fpSkinAt(rig, pose, verts);
    for (const v of verts)
      for (let a = 0; a < 3; a++)
        assert.ok(Object.is(some[3 * v + a], all[3 * v + a]), `vertex ${v}`);
  }
});

test("the finger and thumb search on random hands and guards: short path and reference path agree bit for bit", () => {
  for (let seed = 1; seed <= 6; seed++) {
    const r = rnd(seed * 101);
    const rig = rigOf([1, 1.1][seed % 2]);
    const guard = randomGuard(r);
    const g = testCarbine();
    const ps = partShape(guard, g.body);
    const place = placeGun(rig.gun, FP_COMPOSITIONS.long.ready!.place, "R");
    const run = () => {
      const pose = clonePose(startOf(rig));
      const out = graspFingers(rig, pose, place, ps, "L");
      return bits({ out, pose });
    };
    assert.equal(
      withReference(false, run),
      withReference(true, run),
      `seed ${seed}`,
    );
  }
});

test("the seat on random guards (arm solve and skin check): short path and reference path agree bit for bit", () => {
  for (let seed = 1; seed <= 3; seed++) {
    const r = rnd(seed * 977);
    const rig = rigOf(1);
    const guard = randomGuard(r);
    const ps = partShape(guard, testCarbine().body);
    const c = FP_COMPOSITIONS.long.ready!;
    const place = placeGun(rig.gun, c.place, "R");
    const t = c.support ?? c.firing;
    const aim = { elbow: t.elbow as V3, shoulder: t.shoulder as V3 };
    const run = () => {
      const pose = clonePose(startOf(rig));
      const out = graspPlace(rig, pose, place, ps, "L", aim as never, {
        search: false,
      });
      const fingers = graspFingers(rig, pose, place, ps, "L");
      return bits({ out, fingers, pose });
    };
    assert.equal(
      withReference(false, run),
      withReference(true, run),
      `seed ${seed}`,
    );
  }
});
