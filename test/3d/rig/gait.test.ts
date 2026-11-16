// A walk cycle as a clip: root motion of two steps per cycle, the planted feet held (slide in mm
// stated), the end meeting the start.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadBase } from "../../../src/core3d/human/base.ts";
import { baseRig } from "../../../src/core3d/human/rig.ts";
import { gaitClip } from "../../../src/core3d/rig/gait.ts";

test("a walk cycle carries root motion, holds the planted feet and loops", () => {
  const f = loadBase("female");
  const r = baseRig(f);
  const h = {
    mesh: { positions: f.positions, triangles: f.triangles },
    sk: r.skeleton,
    w: r.weights,
    correctives: r.correctives,
  };
  const g = gaitClip(h, {
    name: "walk",
    step: 0.6,
    period: 1.1,
    height: 0.86,
    keys: 8,
  });
  assert.equal(g.clip.times.length, 9);
  assert.ok(Math.abs(g.loop.advance - 1.2) < 1e-6, g.reply);
  assert.ok(g.loop.degrees < 3, g.reply);
  assert.ok(g.slide.L < 30 && g.slide.R < 30, g.reply);
  assert.match(g.reply, /planted feet slide: L [\d.]+ mm/);
});
