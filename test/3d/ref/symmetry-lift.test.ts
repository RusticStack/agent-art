// Lifting by symmetry: points marked in one perspective picture of a mirror-symmetric craft
// (projections of the known model with 1 px of noise; hiding is not modelled) give the camera and
// the 3D points back.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  apart,
  fitCameraToMask,
  meshCentre,
  type CamParams,
} from "../../../src/core3d/ref/camera.ts";
import { camBasis, groupRender } from "../../../src/core3d/ref/campairs.ts";
import {
  liftLinePair,
  liftOnPlane,
  liftPair,
  projectB,
  solveSymmetry,
  SYMMETRY_PLANE,
  type Px,
} from "../../../src/core3d/ref/symmetry.ts";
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
const LENGTH = 6.4; // the craft from tail to nose tip

// left = +x (the asset's left)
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
const CENTRE: [string, V3][] = [
  ["nose_mid", [0, 0.1, 3.4]],
  ["canopy_mid", [0, 0.6, 1.6]],
  ["tail_mid", [0, 0.75, -3]],
];

/** Deterministic noise in [-1, 1] px. */
function noise(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 2 ** 32) * 2 - 1;
  };
}

function marks(n: number, px: number, seed = 7) {
  const rnd = noise(seed);
  const jit = (p: Px | null): Px => {
    assert.ok(p, "a marked point is behind the camera");
    return [p[0] + px * rnd(), p[1] + px * rnd()];
  };
  return {
    pairs: PAIRS.slice(0, n).map(([name, X]) => ({
      name,
      left: jit(projectB(B, X)),
      right: jit(projectB(B, [-X[0], X[1], X[2]])),
    })),
    centre: CENTRE.map(([name, X]) => ({ name, at: jit(projectB(B, X)) })),
  };
}

const ang = (a: V3, b: V3) =>
  (Math.acos(
    Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])),
  ) *
    180) /
  Math.PI;

test("lift a pair and a centre point through a known camera", () => {
  const X: V3 = [1.9, 0.15, 0.6];
  const a = projectB(B, X)!;
  const b = projectB(B, [-1.9, 0.15, 0.6])!;
  const L = liftPair(B, a, b);
  assert.ok(Math.hypot(L.at[0] - 1.9, L.at[1] - 0.15, L.at[2] - 0.6) < 1e-6);
  assert.ok(L.residualPx < 1e-6);
  // a wrong twin shows as a residual
  const bad = liftPair(B, a, [b[0] + 12, b[1] - 9]);
  assert.ok(bad.residualPx > 3, `wrong twin residual ${bad.residualPx}`);
  const c = liftOnPlane(B, projectB(B, [0, 0.6, 1.6])!, SYMMETRY_PLANE)!;
  assert.ok(Math.hypot(c[0], c[1] - 0.6, c[2] - 1.6) < 1e-6);
});

test("lift a traced line with its twin: the pairs along it are found by the tool", () => {
  // the pod's top outer edge and its twin, traced as polylines with different point spacing
  const left = [0, 0.25, 0.5, 0.75, 1].map((t) =>
    projectB(B, [1.9, 0.15, -2.4 + 3 * t])!,
  );
  const right = [0, 0.4, 1].map((t) =>
    projectB(B, [-1.9, 0.15, -2.4 + 3 * t])!,
  );
  const L = liftLinePair(B, left, right, { step: 8 });
  assert.ok(L.points.length > 10);
  for (const p of L.points) {
    assert.ok(
      Math.abs(p[0] - 1.9) < 1e-3 && Math.abs(p[1] - 0.15) < 1e-3,
      `${p}`,
    );
    assert.ok(p[2] > -2.401 && p[2] < 0.601);
  }
  assert.ok(Math.max(...L.residualPx) < 0.01);
});

for (const n of [6, 10])
  for (const seed of [1, 2, 3, 4])
    test(`camera from ${n} mirrored pairs and 3 centre points with 1 px noise (seed ${seed})`, () => {
      const M = marks(n, 1, seed);
      const S = solveSymmetry({
        width: W,
        height: H,
        ...M,
        along: [
          { from: "hull_top_rear", to: "hull_top_front", axis: "z" },
          { from: "canopy_top_rear", to: "canopy_top_front", axis: "z" },
          { from: "pod_bottom_front", to: "pod_top_front", axis: "y" },
          ...(n >= 10
            ? [
                {
                  from: "tail_top_rear",
                  to: "tail_top_front",
                  axis: "z" as const,
                },
                {
                  from: "pod_top_rear",
                  to: "pod_top_front",
                  axis: "z" as const,
                },
              ]
            : []),
        ],
        length: { from: "hull_top_rear", to: "hull_top_front", m: 5 },
        shift: false,
      });
      // the truth in the solver's gauge: same axes, origin at the mean of the marked points
      const used = [...PAIRS.slice(0, n), ...CENTRE].map((p) => p[1]);
      const mean = [0, 1, 2].map(
        (k) => used.reduce((s, p) => s + p[k], 0) / used.length,
      );
      const viewDeg = ang(S.basis.f, B.f);
      const rollDeg = ang(S.basis.r, B.r);
      const trueDist = Math.hypot(
        ...([0, 1, 2].map((k) => B.P[k] - mean[k]) as V3),
      );
      const solvedMean = [0, 1, 2].map(
        (k) => S.points.reduce((s, p) => s + p.at[k], 0) / S.points.length,
      );
      const solvedDist = Math.hypot(
        ...([0, 1, 2].map((k) => S.basis.P[k] - solvedMean[k]) as V3),
      );
      let worst = 0;
      S.points.forEach((p, i) => {
        const t = used[i];
        const e = Math.hypot(
          p.at[0] - t[0],
          p.at[1] - (t[1] - mean[1]),
          p.at[2] - (t[2] - mean[2]),
        );
        worst = Math.max(worst, e);
      });
      const msg = `view ${viewDeg.toFixed(2)} deg, roll axis ${rollDeg.toFixed(2)} deg, fov ${S.fov.toFixed(2)}, distance ${solvedDist.toFixed(2)} vs ${trueDist.toFixed(2)} m, worst point ${worst.toFixed(3)} m, rms ${S.rmsPx.toFixed(2)} px, ${S.ms} ms, inconsistent ${S.inconsistent}`;
      console.log(msg);
      assert.ok(viewDeg < 1.5, msg);
      assert.ok(rollDeg < 1.5, msg);
      // the truth lies inside the range the reply gives
      assert.ok(S.fovRange[0] <= TRUTH.fov && TRUTH.fov <= S.fovRange[1], msg);
      if (n >= 10) {
        // five edges stated along axes: field of view and distance pinned
        assert.ok(Math.abs(S.fov - TRUTH.fov) < 2, msg);
        assert.ok(Math.abs(solvedDist / trueDist - 1) < 0.05, msg);
      } else {
        // three edges: the field of view is known to a few degrees only (fovRange says how far)
        assert.ok(Math.abs(S.fov - TRUTH.fov) < 4, msg);
        assert.ok(Math.abs(solvedDist / trueDist - 1) < 0.12, msg);
      }
      assert.ok(worst < 0.02 * LENGTH, msg);
      assert.equal(S.fovFixed, true, msg);
      assert.deepEqual(S.inconsistent, [], msg);
    });

test("pairs alone do not fix the field of view, and the reply says so", () => {
  const M = marks(10, 0);
  const S = solveSymmetry({
    width: W,
    height: H,
    ...M,
    length: { from: "hull_top_rear", to: "hull_top_front", m: 5 },
    shift: false,
  });
  assert.equal(S.fovFixed, false, `fov ${S.fov}`);
  assert.ok(S.assumed.some((a) => /long axis/.test(a)));
});

test("a wrong pair is named", () => {
  const M = marks(10, 1);
  // the pod's front twin swapped for its rear twin
  M.pairs[4] = { ...M.pairs[4], right: M.pairs[9].right };
  const S = solveSymmetry({
    width: W,
    height: H,
    ...M,
    along: [
      { from: "hull_top_rear", to: "hull_top_front", axis: "z" },
      { from: "canopy_top_rear", to: "canopy_top_front", axis: "z" },
    ],
    length: { from: "hull_top_rear", to: "hull_top_front", m: 5 },
    shift: false,
  });
  assert.ok(S.inconsistent.includes("pod_top_front"), `${S.inconsistent}`);
});

test("a shifted picture centre comes back when edges along y and z are stated", () => {
  const Bs = camBasis(
    { ...TRUTH, sx: 40, sy: -25 },
    meshCentre(C.mesh).centre,
    W,
    H,
  );
  const S = solveSymmetry({
    width: W,
    height: H,
    pairs: PAIRS.map(([name, X]) => ({
      name,
      left: projectB(Bs, X)!,
      right: projectB(Bs, [-X[0], X[1], X[2]])!,
    })),
    centre: CENTRE.map(([name, X]) => ({ name, at: projectB(Bs, X)! })),
    along: [
      { from: "hull_top_rear", to: "hull_top_front", axis: "z" },
      { from: "pod_bottom_front", to: "pod_top_front", axis: "y" },
    ],
    length: { from: "hull_top_rear", to: "hull_top_front", m: 5 },
  });
  assert.ok(
    Math.abs(S.shift[0] - 40) < 0.5 && Math.abs(S.shift[1] + 25) < 0.5,
    `${S.shift}`,
  );
  assert.ok(Math.abs(S.fov - TRUTH.fov) < 0.1, `${S.fov}`);
  assert.ok(ang(S.basis.f, Bs.f) < 0.05);
});
test("a model's silhouette with mirrored pairs: the camera fit takes the pairs and lifts them", () => {
  const { centre } = meshCentre(C.mesh);
  const { ids } = groupRender(C.mesh, C.part, TRUTH, centre, W, H, 1);
  const a = Uint8Array.from(ids, (v) => (v >= 0 ? 255 : 0));
  const M = marks(10, 1, 1);
  const fit = fitCameraToMask(
    C.mesh,
    { width: W, height: H, a },
    {
      fov: [20, 70],
      mirror: M.pairs,
      finest: 600,
    },
  );
  const off = apart(fit.params, TRUTH);
  assert.ok(off < 2, `camera ${off.toFixed(2)} deg off`);
  assert.equal(fit.mirror?.length, 10);
  for (const [i, q] of fit.mirror!.entries()) {
    const X = PAIRS[i][1];
    const e = Math.hypot(q.at[0] - X[0], q.at[1] - X[1], q.at[2] - X[2]);
    assert.ok(
      e < 0.02 * LENGTH,
      `${q.name} ${e.toFixed(3)} m off, ${q.residualPx.toFixed(1)} px`,
    );
  }
});

test("trace ops: points, camera from mirrored pairs, lift a line pair and a point on a stated plane", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const { encodePng } = await import("../../../src/core3d/backends/picture.ts");
  const { run } = await import("../../../src/core3d/ref/trace.ts");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aa-symlift-"));
  const pic = path.join(dir, "pic.png");
  fs.writeFileSync(
    pic,
    await encodePng({
      width: W,
      height: H,
      channels: 3,
      data: new Uint8Array(W * H * 3).fill(90),
    }),
  );
  const state = path.join(dir, "s.json");
  const M = marks(10, 0);
  try {
    let r = await run(state, { op: "open", picture: pic, view: "perspective" });
    assert.equal(r.ok, true, JSON.stringify(r));
    const pts: Record<string, Px> = {};
    for (const p of M.pairs) {
      pts[`${p.name}_l`] = p.left;
      pts[`${p.name}_r`] = p.right;
    }
    for (const c of M.centre) pts[c.name] = c.at;
    r = await run(state, { op: "points", points: pts });
    assert.equal(r.ok, true, JSON.stringify(r));
    r = await run(state, {
      op: "camera",
      mirror: M.pairs.map((p) => ({
        name: p.name,
        left: `${p.name}_l`,
        right: `${p.name}_r`,
      })),
      centre: M.centre.map((c) => c.name),
      along: [
        { from: "hull_top_rear", to: "hull_top_front", axis: "z" },
        { from: "pod_bottom_front", to: "pod_top_front", axis: "y" },
      ],
      length: { from: "hull_top_rear", to: "hull_top_front", m: 5 },
      shift: false,
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.note, undefined, String(r.note));
    assert.ok(
      Math.abs((r.angles_deg as { fov: number }).fov - 40) < 0.5,
      JSON.stringify(r.angles_deg),
    );
    // the pod's top outer edge as two traced point lists; a wing point on the plane y = 0.02
    const edge = (x: number) =>
      [0, 0.5, 1].map((t) =>
        projectB(B, [x, 0.15, -2.4 + 3 * t])!.map(
          (v) => Math.round(v * 10) / 10,
        ),
      );
    r = await run(state, {
      op: "lift",
      lines: [{ name: "pod_edge", left: edge(1.9), right: edge(-1.9) }],
      on_plane: [
        {
          point: projectB(B, [1.3, 0.02, -1])!,
          name: "wing_tip",
          plane: { point: [0, 0.02 - 0.0, 0], normal: [0, 1, 0] },
        },
      ],
      pairs: [
        {
          left: "tail_top_rear_l",
          right: "tail_top_rear_r",
          name: "tail_again",
        },
      ],
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.inconsistent, undefined, JSON.stringify(r.inconsistent));
    const lifted = JSON.parse(fs.readFileSync(String(r.file), "utf8")) as {
      points: Record<string, V3>;
      lines: Record<string, V3[]>;
    };
    // in the solver's frame (origin at the marks' mean): compare shapes, not places
    const line = lifted.lines.pod_edge;
    assert.ok(line.length > 10);
    const len = Math.hypot(
      ...([0, 1, 2].map((k) => line[line.length - 1][k] - line[0][k]) as V3),
    );
    assert.ok(Math.abs(len - 3) < 0.05, `pod edge ${len} m`);
    assert.ok(Math.abs(line[0][0] - 1.9) < 0.03, `${line[0]}`);
    const a = lifted.points.tail_again;
    const b = lifted.points.tail_top_rear;
    assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 0.01);
    r = await run(state, {
      op: "lift",
      pairs: [{ left: "nope", right: "tail_top_rear_r" }],
    });
    assert.equal(r.ok, false);
    assert.match(String(r.next), /"op":"points"/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
