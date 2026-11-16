// Deep bends as a file plays them (linear blend + the default correctives): the joint's ring keeps
// its thickness, the groin crease of a 110 degree hip no longer crosses, and the elbow keys hold
// the hand clear of the chest. Both bases.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadBase } from "../../../src/core3d/human/base.ts";
import { DEEP_BENDS, baseRig } from "../../../src/core3d/human/rig.ts";
import {
  crossings,
  forward,
  skinWithCorrectives,
  solvePose,
} from "../../../src/core3d/rig/index.ts";
import { thicknessKept } from "../../../src/core3d/rig/measure.ts";
import { triangleOwners } from "../../../src/core3d/rig/girdle.ts";

const rigs = (["female", "male"] as const).map((sex) => {
  const f = loadBase(sex);
  return { sex, f, r: baseRig(f) };
});

function measure(i: number, name: string) {
  const { f, r } = rigs[i];
  const mesh = { positions: f.positions, triangles: f.triangles };
  const b = DEEP_BENDS.find((x) => x.name === name)!;
  const p = solvePose(r.skeleton, b.pose).pose;
  const P = skinWithCorrectives(
    mesh,
    r.skeleton,
    r.weights,
    p,
    r.correctives,
  ).positions;
  const c = crossings(P, f.triangles);
  const own = triangleOwners(mesh, r.weights);
  const names = c.pairs.map(([a, z]) =>
    [r.skeleton.bones[own[a]].name, r.skeleton.bones[own[z]].name].join("/"),
  );
  return {
    crossings: c.count,
    names,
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

test("hip 90, 110, knee 90, 120, elbow 90: 0 to 2 crossings, the joint's ring keeps its thickness", () => {
  for (let i = 0; i < 2; i++)
    for (const n of ["hip 90", "hip 110", "knee 90", "knee 120", "elbow 90"]) {
      const m = measure(i, n);
      const at = `${rigs[i].sex} ${n}: ${m.crossings} crossings, thickness ${m.thickness.toFixed(3)}`;
      assert.ok(m.crossings <= 2, at);
      assert.ok(m.thickness >= 0.94 && m.thickness <= 1.06, at);
    }
});

test("elbow 120 and 140: the hand lies clear of the chest, neck and head", () => {
  for (let i = 0; i < 2; i++)
    for (const n of ["elbow 120", "elbow 140"]) {
      const m = measure(i, n);
      const trunk = m.names.filter((x) =>
        /(hand|thumb|index|middle|ring|little).*\/(chest|upper_chest|neck|head)|(chest|upper_chest|neck|head)\/(hand|thumb|index|middle|ring|little)/.test(
          x,
        ),
      );
      assert.equal(trunk.length, 0, `${rigs[i].sex} ${n}: ${trunk.join(", ")}`);
    }
  // elbow 120: at most 2 crossings, both bases
  for (let i = 0; i < 2; i++)
    assert.ok(measure(i, "elbow 120").crossings <= 2, rigs[i].sex);
});
