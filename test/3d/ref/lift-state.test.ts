// The lifted state keeps its statements: every lift is made again through the current camera
// after a re-solve, drop removes by name or prefix, the same statements give the same result in
// any order; planes take lifted point names and drop one bad point; "same" on two axes is exact or
// refused. On the generated craft's render.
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
// the truth's frame as the solver states it: origin at the nose mark's y and z
const toSolver = (X: V3): V3 => [X[0], X[1] - 0.1, X[2] - 3.4];

async function setup(dir: string, shifted = false): Promise<string> {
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
    data[i * 3] = v;
    data[i * 3 + 1] = v;
    data[i * 3 + 2] = v + 10;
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
  pts.pod_bottom_rear_l = projectB(B, [1.9, -0.35, -2.4])!;
  pts.wing_a = projectB(B, [0.6, 0.02, -2])!;
  pts.wing_b = projectB(B, [1.3, 0.02, -2])!;
  pts.wing_c = projectB(B, [1.3, 0.02, -0.4])!;
  pts.wing_d = projectB(B, [0.6, 0.02, -0.4])!;
  pts.wing_e = projectB(B, [1.0, 0.02, -1.2])!;
  // a bad mark: 40 px off the wing plate
  pts.wing_bad = [pts.wing_e[0], pts.wing_e[1] - 40];
  if (shifted) {
    // a wrong mark that moves the first camera
    const p = pts.tail_top_rear_l;
    pts.tail_top_rear_l = [p[0] + 25, p[1] - 15];
  }
  const r = await run(state, { op: "points", points: pts });
  assert.equal(r.ok, true, JSON.stringify(r));
  return state;
}

const cameraCall = {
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
};

const liftA = {
  op: "lift",
  hidden: [
    {
      point: "pod_bottom_rear_l",
      name: "pod_bottom_rear",
      same: { y: "pod_bottom_front" },
    },
  ],
};
const liftB = {
  op: "lift",
  planes: { wing: { point: "pod_top_front", normal: [0, 1, 0] } },
  on_plane: [{ point: "wing_e", plane: "wing", name: "wing_mid" }],
};

const lifted = (state: string) =>
  JSON.parse(
    fs.readFileSync(state.replace(/\.json$/, "-lifted.json"), "utf8"),
  ) as {
    points: Record<string, V3>;
    lines: Record<string, V3[]>;
  };
const d3 = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

test("after a camera re-solve every lifted point is made again from its marks and statements; drop by name or prefix", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aa-liftstate-"));
  try {
    const state = await setup(dir, true);
    let r = await run(state, cameraCall);
    assert.equal(r.ok, true, JSON.stringify(r));
    r = await run(state, liftA);
    assert.equal(r.ok, true, JSON.stringify(r));
    const first = lifted(state).points.pod_bottom_rear;
    // the mark is fixed and the camera solved again: the hidden point follows
    const p = projectB(B, [0.45, 0.75, -3])!;
    await run(state, { op: "points", points: { tail_top_rear_l: p } });
    r = await run(state, cameraCall);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.match(
      JSON.stringify(r.relifted),
      /1 kept lift statements made again/,
    );
    const again = lifted(state).points.pod_bottom_rear;
    const truth = toSolver([1.9, -0.35, -2.4]);
    assert.ok(d3(again, truth) < d3(first, truth), `${again} vs ${first}`);
    assert.ok(d3(again, truth) < 0.05, `${d3(again, truth)} m off`);
    // the same as a fresh state that saw only the second camera
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), "aa-liftstate-"));
    try {
      const s2 = await setup(dir2, false);
      await run(s2, cameraCall);
      await run(s2, liftA);
      assert.ok(d3(lifted(s2).points.pod_bottom_rear, again) < 1e-6);
    } finally {
      fs.rmSync(dir2, { recursive: true, force: true });
    }
    // drop by prefix: the point and its statement go, a later lift does not bring it back
    r = await run(state, { op: "drop", names: ["pod_bottom_r"] });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(r.dropped, ["pod_bottom_rear"]);
    r = await run(state, liftB);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(lifted(state).points.pod_bottom_rear, undefined);
    r = await run(state, { op: "lift", drop: ["nothing_like_this"] });
    assert.equal(r.ok, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the same statements give the same result in any order of calls; a plane takes a lifted point's name", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aa-liftstate-"));
  try {
    const sa = await setup(path.join(dir), false);
    await run(sa, cameraCall);
    await run(sa, liftA);
    await run(sa, liftB);
    const dirB = fs.mkdtempSync(path.join(os.tmpdir(), "aa-liftstate-"));
    try {
      const sb = await setup(dirB, false);
      await run(sb, cameraCall);
      await run(sb, liftB);
      await run(sb, liftA);
      assert.deepEqual(lifted(sa), lifted(sb));
    } finally {
      fs.rmSync(dirB, { recursive: true, force: true });
    }
    // the plane through pod_top_front with an up normal: the wing mark lies at its height
    const L = lifted(sa);
    assert.ok(
      Math.abs(L.points.wing_mid[1] - L.points.pod_top_front[1]) < 1e-3,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a plane through five points with one bad: that point is dropped and named; with four it is refused", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aa-liftstate-"));
  try {
    const state = await setup(dir, false);
    await run(state, cameraCall);
    // the wing corners on a stated plane first (their own plane is what is tested)
    let r = await run(state, {
      op: "lift",
      planes: { flat: { point: [0, -0.08, 0], normal: [0, 1, 0] } },
      on_plane: ["wing_a", "wing_b", "wing_c", "wing_d"].map((p) => ({
        point: p,
        plane: "flat",
      })),
      hidden: [
        { point: "wing_bad", plane: { point: [0, 0.4, 0], normal: [0, 1, 0] } },
      ],
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    r = await run(state, {
      op: "lift",
      planes: {
        wing: { through: ["wing_a", "wing_b", "wing_c", "wing_d", "wing_bad"] },
      },
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.match(
      JSON.stringify(r.planes),
      /wing_bad dropped: 0\.48 m off the plane of the others/,
    );
    r = await run(state, {
      op: "lift",
      planes: {
        wing4: { through: ["wing_a", "wing_b", "wing_c", "wing_bad"] },
      },
    });
    assert.equal(r.ok, false);
    assert.match(String(r.error), /not on one plane/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("same on two axes is exact when the mark agrees, and refused with the reason when not", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aa-liftstate-"));
  try {
    const state = await setup(dir, false);
    await run(state, cameraCall);
    let r = await run(state, {
      op: "lift",
      hidden: [
        {
          point: "pod_bottom_rear_l",
          name: "pod_bottom_rear",
          same: { y: "pod_bottom_front", z: "pod_top_rear" },
        },
      ],
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    const L = lifted(state).points;
    assert.ok(Math.abs(L.pod_bottom_rear[1] - L.pod_bottom_front[1]) < 1e-3);
    assert.ok(Math.abs(L.pod_bottom_rear[2] - L.pod_top_rear[2]) < 1e-3);
    assert.match(JSON.stringify(r.assumed), /exact, [\d.]+ px from the mark/);
    r = await run(state, {
      op: "lift",
      hidden: [
        {
          point: "pod_bottom_rear_l",
          name: "pod_bad",
          same: { y: "pod_bottom_front", z: "hull_top_front" },
        },
      ],
    });
    assert.equal(r.ok, false);
    assert.match(
      String(r.error),
      /the two same rules disagree with the mark: .* px from the mark \(tolerance 3 px\)/,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
