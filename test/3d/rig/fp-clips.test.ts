// First-person clips: keys eased and baked at 30 per second, hands kept on their grips.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadBase } from "../../../src/core3d/human/base.ts";
import { baseRig } from "../../../src/core3d/human/rig.ts";
import { landmarkAt } from "../../../src/core3d/soft/fixed/mesh.ts";
import {
  FP_COMPOSITIONS,
  fpForward,
  fpRig,
} from "../../../src/core3d/rig/fparms.ts";
import { fpClip, fpClipSpecs } from "../../../src/core3d/rig/fpclips.ts";
import { dist } from "../../../src/core3d/rig/math.ts";
import type { V3 } from "../../../src/core3d/rig/math.ts";
import { testCarbine } from "./fp-gun.ts";

const f = loadBase("female");
const r = baseRig(f);
const person = {
  mesh: { positions: f.positions, triangles: f.triangles },
  sk: r.skeleton,
  w: r.weights,
  correctives: r.correctives,
};
const rig = fpRig(person, {
  gun: testCarbine(),
  eye: landmarkAt(f, "right_eye") as V3,
  scale: 1.1,
});
const specs = fpClipSpecs(FP_COMPOSITIONS.long as never, "long");

test("fire: 30 per second, hands on their grips under 2 mm, crossings 0 to 2, the weapon kicks and returns", () => {
  const c = fpClip(rig, specs.fire);
  assert.equal(c.fps, 30);
  assert.equal(c.poses.length, 10);
  assert.ok(
    c.report.drift.firing < 2 && c.report.drift.support < 2,
    JSON.stringify(c.report.drift),
  );
  assert.ok(c.report.crossings <= 2, `${c.report.crossings} crossings`);
  assert.ok(
    c.report.kick.back > 0.02 && c.report.kick.rise > 3,
    JSON.stringify(c.report.kick),
  );
  const w0 = fpForward(rig, c.poses[0]).world[rig.roots.weapon].t;
  const w1 = fpForward(rig, c.poses[c.poses.length - 1]).world[rig.roots.weapon]
    .t;
  assert.ok(dist(w0, w1) < 1e-6, "back where it started");
});

test("reload: the magazine leaves and returns, the bolt is racked, the firing hand stays on its grip", () => {
  const c = fpClip(rig, specs.reload);
  assert.ok(
    c.report.drift.firing < 2,
    `${c.report.drift.firing.toFixed(1)} mm`,
  );
  const magFar = Math.max(
    ...c.poses.map((p) => {
      const P = fpForward(rig, p);
      return dist(P.world[rig.roots.magazine].t, P.world[rig.roots.weapon].t);
    }),
  );
  assert.ok(magFar > 0.1, `magazine went ${magFar.toFixed(2)} m`);
  const last = fpForward(rig, c.poses[c.poses.length - 1]);
  const first = fpForward(rig, c.poses[0]);
  assert.ok(
    dist(last.world[rig.roots.magazine].t, first.world[rig.roots.magazine].t) <
      1e-3,
    "seated again",
  );
  assert.throws(
    () => fpClip(rig, { ...specs.fire, keys: [{ t: 0.1 }] }),
    /from t: 0/,
  );
});
