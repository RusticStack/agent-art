// Lifts that warn: every lifted point has a stated movement per pixel of mark; a grazing plane, a
// point stated on the centre that is not on it, and a plane fitted through points close together
// are each named in the reply with the numbers. Good lifts are not named. On the generated craft.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { run } from "../../../src/core3d/ref/trace.ts";
import { B, setup } from "./liftsetup.ts";

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const unit = (a: V3): V3 => {
  const l = Math.hypot(...a);
  return [a[0] / l, a[1] / l, a[2] / l];
};
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

test("a grazing plane and an off-centre point stated on the centre are named with metres per pixel; good lifts are not", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aa-liftwarn-"));
  try {
    const state = await setup(dir);
    // good: the wing mark on a level plane through a lifted pod point, the canopy on the centre
    let r = await run(state, {
      op: "lift",
      planes: { level: { point: "pod_top_front", normal: [0, 1, 0] } },
      on_plane: [
        { point: "wing_e", plane: "level", name: "wing_mid" },
        { point: "canopy_mid", name: "canopy_centre" },
      ],
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.warnings, undefined, JSON.stringify(r.warnings));
    // a plane through the wing point that the view ray meets at 2 degrees
    const X: V3 = [1.0, 0.02 - 0.1, -1.2 - 3.4]; // solver frame: origin at the nose mark
    const ray = unit(sub([1.0, 0.02, -1.2], B.P));
    const n0 = unit(cross(ray, [0, 1, 0]));
    const k = (2 * Math.PI) / 180;
    const n: V3 = [
      n0[0] * Math.cos(k) + ray[0] * Math.sin(k),
      n0[1] * Math.cos(k) + ray[1] * Math.sin(k),
      n0[2] * Math.cos(k) + ray[2] * Math.sin(k),
    ];
    r = await run(state, {
      op: "lift",
      planes: { graze: { point: X, normal: n } },
      on_plane: [
        { point: "wing_a", plane: "graze", name: "plate_root" },
        { point: "pod_side", name: "pod_centre" },
      ],
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    const w = (r.warnings ?? []) as string[];
    const root = w.find((x) => x.startsWith("plate_root:"));
    assert.ok(root, JSON.stringify(w));
    const ang = Number(
      /meets the view ray at ([\d.]+) degrees/.exec(root!)?.[1],
    );
    assert.ok(ang < 5, root);
    const perPx = Number(/1 px = ([\d.]+) m/.exec(root!)?.[1]);
    assert.ok(perPx > 0.1, root);
    assert.match(root!, /State a plane the view ray crosses more steeply/);
    const pod = w.find((x) => x.startsWith("pod_centre:"));
    assert.ok(pod, JSON.stringify(w));
    assert.match(
      pod!,
      /m (ahead of|behind|above|below|outboard of) all pair points/,
    );
    assert.match(pod!, /If it is not on the centre/);
    assert.ok(
      !w.some((x) => /^(wing_mid|canopy_centre):/.test(x)),
      JSON.stringify(w),
    );
    assert.match(String(r.warn_limits), /limits: 1 px over [\d.]+ m/);
    // a stated limit changes what is named
    r = await run(state, {
      op: "lift",
      warn: { m_per_px: 100, grow: 100, grazing_deg: 1 },
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.warnings, undefined, JSON.stringify(r.warnings));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a plane fitted through points close together is named with its span and how far the points lifted on it reach", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aa-liftwarn-"));
  try {
    const state = await setup(dir);
    const r = await run(state, {
      op: "lift",
      planes: {
        front: {
          through: ["nose_top_front", "hull_top_front", "canopy_top_front"],
        },
      },
      on_plane: [{ point: "wing_a", plane: "front", name: "wing_root" }],
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    const w = (r.warnings ?? []) as string[];
    const p = w.find((x) => x.startsWith("plane front:"));
    assert.ok(p, JSON.stringify(w));
    assert.match(p!, /fitted through 3 points that span [\d.]+ by [\d.]+ m/);
    assert.match(p!, /wing_root lies [\d.]+ m from them/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
