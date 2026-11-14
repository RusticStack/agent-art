// Lifts that warn: every lifted point has a stated movement per pixel of mark; a grazing plane, a
// point stated on the centre that is not on it, and a plane fitted through points close together
// are each named in the reply with the numbers. Good lifts are not named. On the generated craft.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { meshCentre, type CamParams } from "../../../src/core3d/ref/camera.ts";
import { camBasis, groupRender } from "../../../src/core3d/ref/campairs.ts";
import { projectB, type Px } from "../../../src/core3d/ref/symmetry.ts";
import { encodePng } from "../../../src/core3d/backends/picture.ts";
import { run } from "../../../src/core3d/ref/trace.ts";
import { craft } from "./craft.ts";

type V3 = [number, number, number];
const W = 1200;
const H = 700;
const TRUTH: CamParams = {
  az: 50,
  el: 30,
  roll: 3,
  distance: 11,
  fov: 40,
  sx: 0,
  sy: 0,
};
const C = craft();
const B = camBasis(TRUTH, meshCentre(C.mesh).centre, W, H);
const PAIRS: [string, V3][] = [
  ["hull_top_front", [0.6, 0.25, 2]],
  ["hull_top_rear", [0.6, 0.25, -3]],
  ["canopy_top_front", [0.3, 0.6, 1.6]],
  ["canopy_top_rear", [0.3, 0.6, 0.4]],
  ["pod_top_front", [1.9, 0.15, 0.6]],
  ["pod_bottom_front", [1.9, -0.35, 0.6]],
  ["nose_top_front", [0.35, 0.1, 3.4]],
  ["tail_top_rear", [0.45, 0.75, -3]],
  ["tail_top_front", [0.45, 0.75, -2]],
  ["pod_top_rear", [1.9, 0.15, -2.4]],
];

async function setup(dir: string): Promise<string> {
  const { ids } = groupRender(
    C.mesh,
    C.part,
    TRUTH,
    meshCentre(C.mesh).centre,
    W,
    H,
    1,
  );
  const data = new Uint8Array(W * H * 3);
  for (let i = 0; i < W * H; i++) {
    const v = ids[i] < 0 ? 40 : 110 + ((ids[i] * 37) % 120);
    data.fill(v, i * 3, i * 3 + 3);
  }
  const pic = path.join(dir, "craft.png");
  fs.writeFileSync(
    pic,
    await encodePng({ width: W, height: H, channels: 3, data }),
  );
  const state = path.join(dir, "s.json");
  await run(state, { op: "open", picture: pic, view: "perspective" });
  const pts: Record<string, Px> = {};
  for (const [n, X] of PAIRS) {
    pts[`${n}_l`] = projectB(B, X)!;
    pts[`${n}_r`] = projectB(B, [-X[0], X[1], X[2]])!;
  }
  pts.nose_mid = projectB(B, [0, 0.1, 3.4])!;
  pts.canopy_mid = projectB(B, [0, 0.6, 1.6])!;
  pts.tail_mid = projectB(B, [0, 0.75, -3])!;
  pts.wing_a = projectB(B, [0.6, 0.02, -2])!;
  pts.wing_e = projectB(B, [1.0, 0.02, -1.2])!;
  // a point on the pod's outer side, far off the centre
  pts.pod_side = projectB(B, [1.9, -0.1, -1.0])!;
  const r = await run(state, { op: "points", points: pts });
  assert.equal(r.ok, true, JSON.stringify(r));
  const c = await run(state, {
    op: "camera",
    mirror: PAIRS.map(([n]) => ({ name: n, left: `${n}_l`, right: `${n}_r` })),
    centre: ["nose_mid", "canopy_mid", "tail_mid"],
    along: [
      { from: "hull_top_rear", to: "hull_top_front", axis: "z" },
      { from: "pod_bottom_front", to: "pod_top_front", axis: "y" },
    ],
    length: { from: "hull_top_rear", to: "hull_top_front", m: 5 },
    origin: "nose_mid",
    shift: false,
  });
  assert.equal(c.ok, true, JSON.stringify(c));
  return state;
}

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
