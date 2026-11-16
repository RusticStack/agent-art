// Correctives aimed at the toolset's volume-keeping skin: the exported body (linear blend plus
// correctives, as a file plays it) keeps more thickness at bent joints than the fold-only target,
// and the deep hip bend no longer drives the thigh into the belly.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadBase } from "../../../src/core3d/human/base.ts";
import {
  BENDS,
  DEFAULTS,
  baseRig,
  defaultTarget,
} from "../../../src/core3d/human/rig.ts";
import {
  crossings,
  forward,
  skinWithCorrectives,
  solvePose,
} from "../../../src/core3d/rig/index.ts";
import { thicknessKept } from "../../../src/core3d/rig/measure.ts";

const f = loadBase("female");
const mesh = { positions: f.positions, triangles: f.triangles };
const fold = baseRig(f, { target: "fold" });
const vol = baseRig(f);

function measure(r: typeof vol, name: string) {
  const b = BENDS.find((x) => x.name === name)!;
  const p = solvePose(r.skeleton, b.pose).pose;
  const P = skinWithCorrectives(
    mesh,
    r.skeleton,
    r.weights,
    p,
    r.correctives,
  ).positions;
  return {
    crossings: crossings(P, f.triangles).count,
    thickness: thicknessKept(
      mesh,
      r.skeleton,
      r.weights,
      forward(r.skeleton, p),
      P,
      b.joint,
    ).mean,
  };
}

test("the default corrective target is the volume-keeping skin at shoulders, hips, knees, wrists", () => {
  assert.equal(defaultTarget("upper_leg.L"), "volume");
  assert.equal(defaultTarget("forearm.R"), "fold");
  assert.ok(DEFAULTS.volumeJoints.includes("upper_arm"));
});

test("hip 90 and shoulder forward keep more thickness with volume correctives", () => {
  for (const n of ["hip 90", "shoulder forward", "shoulder across"]) {
    const a = measure(fold, n),
      b = measure(vol, n);
    assert.ok(
      b.thickness >= a.thickness + 0.05,
      `${n}: ${a.thickness.toFixed(3)} -> ${b.thickness.toFixed(3)}`,
    );
    assert.ok(
      b.crossings <= Math.max(3, a.crossings),
      `${n}: ${a.crossings} -> ${b.crossings} crossings`,
    );
  }
});

test("hip 110: the thigh flattens against the belly instead of crossing it", () => {
  const a = measure(fold, "hip 110"),
    b = measure(vol, "hip 110");
  assert.ok(
    b.crossings <= 4 && b.crossings < a.crossings,
    `${a.crossings} -> ${b.crossings}`,
  );
});
