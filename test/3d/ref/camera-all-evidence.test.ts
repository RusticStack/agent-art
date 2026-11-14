// The camera from one picture with all its evidence: scene lines of a tiled floor, mirrored pairs,
// centre points, stated edges and bounds. A generated craft of boxes stands over a generated floor;
// marks are projections of the known model with uniform noise (hiding is not modelled).
import { test } from "node:test";
import assert from "node:assert/strict";
import { meshCentre, type CamParams } from "../../../src/core3d/ref/camera.ts";
import { camBasis } from "../../../src/core3d/ref/campairs.ts";
import { sceneClosed, type SceneGroup } from "../../../src/core3d/ref/scene.ts";
import {
  projectB,
  solveSymmetry,
  type Px,
} from "../../../src/core3d/ref/symmetry.ts";
import { craft, floorLines, noise } from "./craft.ts";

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
const LENGTH = 6.4;
const FLOOR_Y = -0.8;

const PAIRS: [string, V3][] = [
  ["hull_top_front", [0.6, 0.25, 2]],
  ["hull_top_rear", [0.6, 0.25, -3]],
  ["canopy_top_front", [0.3, 0.6, 1.6]],
  ["canopy_top_rear", [0.3, 0.6, 0.4]],
  ["pod_top_front", [1.9, 0.15, 0.6]],
  ["pod_bottom_front", [1.9, -0.35, 0.6]],
  ["nose_top_front", [0.35, 0.1, 3.4]],
  ["pod_top_rear", [1.9, 0.15, -2.4]],
];
const CENTRE: [string, V3][] = [
  ["nose_mid", [0, 0.1, 3.4]],
  ["canopy_mid", [0, 0.6, 1.6]],
  ["tail_mid", [0, 0.75, -3]],
];

function marks(n: number, px: number, seed: number) {
  const rnd = noise(seed * 7 + 1);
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

function floorScene(px: number, seed: number): SceneGroup[] {
  const f = floorLines(B, W, H, {
    y: FLOOR_Y,
    yawDeg: 25,
    tile: 1,
    half: 9,
    px,
    seed: seed * 13 + 5,
  });
  return [
    { name: "tiles_a", is: "ground.a", lines: f.a },
    { name: "tiles_b", is: "ground.b", lines: f.b },
  ];
}

const ang = (a: V3, b: V3) =>
  (Math.acos(
    Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])),
  ) *
    180) /
  Math.PI;

/** View, fov, distance and worst lifted point against the truth, in the solver's gauge (origin at the marks' mean in y and z). */
function score(S: ReturnType<typeof solveSymmetry>, used: V3[]) {
  const mean = [0, 1, 2].map(
    (k) => used.reduce((s, p) => s + p[k], 0) / used.length,
  );
  const trueDist = Math.hypot(
    ...([0, 1, 2].map((k) => B.P[k] - mean[k]) as V3),
  );
  const sm = [0, 1, 2].map(
    (k) => S.points.reduce((s, p) => s + p.at[k], 0) / S.points.length,
  );
  const dist = Math.hypot(
    ...([0, 1, 2].map((k) => S.basis.P[k] - sm[k]) as V3),
  );
  let worst = 0;
  S.points.forEach((p, i) => {
    const t = used[i];
    worst = Math.max(
      worst,
      Math.hypot(
        p.at[0] - t[0],
        p.at[1] - (t[1] - mean[1]),
        p.at[2] - (t[2] - mean[2]),
      ),
    );
  });
  return {
    view: ang(S.basis.f, B.f),
    fov: S.fov,
    distRatio: dist / trueDist,
    worst,
    msg: `view ${ang(S.basis.f, B.f).toFixed(2)} deg (az ${S.az.toFixed(1)} el ${S.el.toFixed(1)} roll ${S.roll.toFixed(1)}), fov ${S.fov.toFixed(2)}, distance ${dist.toFixed(2)} vs ${trueDist.toFixed(2)} m, worst point ${worst.toFixed(3)} m, rms ${S.rmsPx.toFixed(2)} px, ${S.ms} ms, inconsistent [${S.inconsistent}], outliers [${S.outliers}] KINDS ${JSON.stringify(S.kinds.map((k) => [k.kind, k.rms, k.worst?.value]))}`,
  };
}

// ---- 1. the collapse and the bound

test("few noisy pairs, a swapped twin and a slanted along edge: the solve keeps a stated fov range and does not collapse", () => {
  const M = marks(5, 3, 1);
  // one swapped twin: the pod's front right mark taken from its rear
  M.pairs[4] = { ...M.pairs[4], right: projectB(B, [-1.9, 0.15, -2.4])! };
  const S = solveSymmetry({
    width: W,
    height: H,
    ...M,
    // the canopy's rear to the hull's front: not parallel to z (it drops 0.35 m and moves 0.3 m out)
    along: [{ from: "canopy_top_rear", to: "hull_top_front", axis: "z" }],
    length: { from: "hull_top_rear", to: "hull_top_front", m: 5 },
    fov: [8, 25],
    shift: false,
  });
  assert.ok(S.fov >= 8 - 1e-6 && S.fov <= 25 + 1e-6, `fov ${S.fov}`);
  assert.ok(
    S.fovRange[0] >= 8 - 1e-6 && S.fovRange[1] <= 25 + 1e-6,
    `${S.fovRange}`,
  );
  for (const p of S.points) {
    const z =
      (p.at[0] - S.basis.P[0]) * S.basis.f[0] +
      (p.at[1] - S.basis.P[1]) * S.basis.f[1] +
      (p.at[2] - S.basis.P[2]) * S.basis.f[2];
    assert.ok(z > 0, `${p.name} behind the camera`);
  }
  const xs = S.points.map((p) => p.at);
  const span = Math.max(
    ...[0, 1, 2].map(
      (k) =>
        Math.max(...xs.map((p) => p[k])) - Math.min(...xs.map((p) => p[k])),
    ),
  );
  assert.ok(
    span > 0.05 * S.distance,
    `points within ${span} m at ${S.distance} m: collapsed`,
  );
});

for (const fov of [undefined, [8, 25] as [number, number]])
  test(`no scene lines, few pairs, fov ${fov ? fov.join(" to ") : "not stated"}: the reply names the free field of view and answers at the middle`, () => {
    const M = marks(4, 1, 2);
    const S = solveSymmetry({
      width: W,
      height: H,
      ...M,
      length: { from: "hull_top_rear", to: "hull_top_front", m: 5 },
      ...(fov ? { fov } : {}),
      shift: false,
    });
    const [lo, hi] = fov ?? [5, 90];
    assert.equal(S.fovFixed, false, `fov ${S.fov}`);
    assert.match(
      String(S.fovNote),
      /field of view not fixed by these marks: state scene lines/,
    );
    assert.deepEqual(S.fovBounds, [lo, hi]);
    // the middle: the focal length halfway in log between the bounds' focal lengths
    const t = (d: number) => Math.tan((d * Math.PI) / 360);
    const mid = (2 * Math.atan(Math.sqrt(t(lo) * t(hi))) * 180) / Math.PI;
    assert.ok(Math.abs(S.fov - mid) < 0.05, `fov ${S.fov} vs middle ${mid}`);
    assert.ok(S.fovRange[0] >= lo - 1e-6 && S.fovRange[1] <= hi + 1e-6);
    assert.equal(
      S.freedoms.find((f) => f.name === "field of view")?.fixed,
      false,
    );
    for (const p of S.points) {
      const z =
        (p.at[0] - S.basis.P[0]) * S.basis.f[0] +
        (p.at[1] - S.basis.P[1]) * S.basis.f[1] +
        (p.at[2] - S.basis.P[2]) * S.basis.f[2];
      assert.ok(z > 0, `${p.name} behind the camera`);
    }
    // the turn about x is not fixed either: the long axis is taken as level
    assert.ok(S.assumed.some((a) => /long axis/.test(a)));
  });

test("an along edge that is not parallel is named and does not bend the answer with scene lines", () => {
  const M = marks(7, 1, 3);
  const S = solveSymmetry({
    width: W,
    height: H,
    ...M,
    centre: M.centre,
    scene: floorScene(1, 3),
    rightAngles: [["ground.a", "ground.b"]],
    standsOn: true,
    // canopy front to nose tip drops 0.5 m over 1.8 m: not along z
    along: [
      { from: "hull_top_rear", to: "hull_top_front", axis: "z" },
      { from: "canopy_top_front", to: "nose_top_front", axis: "z" },
    ].map((a) => ({ ...a, axis: a.axis as "z" })),
    length: { from: "hull_top_rear", to: "hull_top_front", m: 5 },
    shift: false,
  });
  const used = [...PAIRS.slice(0, 7), ...CENTRE].map((p) => p[1]);
  const r = score(S, used);
  console.log(r.msg);
  assert.ok(
    S.outliers.some((o) => /along canopy_top_front-nose_top_front/.test(o)),
    r.msg,
  );
  assert.ok(r.view < 1.5 && Math.abs(r.fov - 40) < 2, r.msg);
});

// ---- 2. scene lines

for (const px of [1, 3])
  for (const seed of [1, 2, 3, 4])
    test(`scene lines alone, ${px} px noise (seed ${seed}): fov within 2 deg, horizon within 1 deg`, () => {
      const groups = floorScene(px, seed);
      const R = sceneClosed(groups, [["ground.a", "ground.b"]], W, H);
      assert.ok(R.fov !== null && R.up && R.horizon, JSON.stringify(R.notes));
      const trueUp: V3 = [B.r[1], B.u[1], B.f[1]];
      const upOff = ang(R.up!, trueUp);
      // the horizon's tilt in the picture against the truth
      const trueTilt = (Math.atan2(trueUp[0], trueUp[1]) * 180) / Math.PI;
      const msg = `fov ${R.fov!.toFixed(2)}, up ${upOff.toFixed(2)} deg off, tilt ${R.horizon!.tiltDeg.toFixed(2)} vs ${trueTilt.toFixed(2)}, lines ${groups[0].lines.length} + ${groups[1].lines.length}, spread ${R.groups.map((g) => g.vp.spreadPx.toFixed(2)).join(", ")} px`;
      console.log(msg);
      assert.ok(Math.abs(R.fov! - 40) < 2, msg);
      assert.ok(upOff < 1, msg);
      assert.ok(Math.abs(R.horizon!.tiltDeg - trueTilt) < 1, msg);
      assert.equal(
        R.groups[0].vp.off.length + R.groups[1].vp.off.length,
        0,
        msg,
      );
    });

test("scene lines: a line of another direction in a group is named", () => {
  const groups = floorScene(1, 1);
  const wrong = groups[1].lines[2];
  groups[0].lines.push({ name: "stray", p: wrong.p, q: wrong.q });
  const R = sceneClosed(groups, [["ground.a", "ground.b"]], W, H);
  assert.deepEqual(R.groups[0].vp.off, ["stray"]);
});

// ---- 3 and 6. one solve with all evidence

for (const px of [1, 3])
  for (const seed of [1, 2, 3, 4])
    test(`scene lines, 6 mirrored pairs and 3 centre points, ${px} px noise (seed ${seed})`, () => {
      const M = marks(6, px, seed);
      const S = solveSymmetry({
        width: W,
        height: H,
        ...M,
        scene: floorScene(px, seed),
        rightAngles: [["ground.a", "ground.b"]],
        standsOn: true,
        length: { from: "hull_top_rear", to: "hull_top_front", m: 5 },
        shift: false,
      });
      const used = [...PAIRS.slice(0, 6), ...CENTRE].map((p) => p[1]);
      const r = score(S, used);
      console.log(r.msg);
      assert.ok(r.view < 1.5, r.msg);
      assert.ok(Math.abs(r.fov - 40) < 2, r.msg);
      assert.ok(Math.abs(r.distRatio - 1) < 0.05, r.msg);
      assert.ok(r.worst < 0.02 * LENGTH, r.msg);
      assert.equal(S.fovFixed, true, r.msg);
      assert.ok(
        S.fovRange[0] <= 40 && 40 <= S.fovRange[1],
        `${S.fovRange} ${r.msg}`,
      );
      const fr = Object.fromEntries(S.freedoms.map((f) => [f.name, f]));
      assert.ok(
        fr["field of view"].fixed && /scene/.test(fr["field of view"].by),
        JSON.stringify(fr),
      );
      assert.ok(fr["turn about x"].fixed, JSON.stringify(fr));
      assert.ok(S.floor && S.floor.tiltDeg < 1e-6, JSON.stringify(S.floor));
      assert.deepEqual(S.inconsistent, [], r.msg);
      const kinds = S.kinds.map((k) => k.kind);
      assert.deepEqual(kinds, ["pairs", "centre", "scene"]);
    });

for (const seed of [1, 2, 3, 4])
  test(`the same with one swapped twin and one wrong pair: both named, the answer holds (seed ${seed})`, () => {
    const M = marks(8, 1, seed);
    // swapped twin: the pod's front right mark taken from its rear; wrong pair: a right mark 14 px off
    M.pairs[4] = { ...M.pairs[4], right: M.pairs[7].right };
    M.pairs[2] = {
      ...M.pairs[2],
      right: [M.pairs[2].right[0] + 11, M.pairs[2].right[1] - 9],
    };
    const S = solveSymmetry({
      width: W,
      height: H,
      ...M,
      scene: floorScene(1, seed),
      rightAngles: [["ground.a", "ground.b"]],
      standsOn: true,
      length: { from: "hull_top_rear", to: "hull_top_front", m: 5 },
      shift: false,
    });
    const used = [...PAIRS.slice(0, 8), ...CENTRE].map((p) => p[1]);
    const good = S.points.map((_, i) => i).filter((i) => i !== 4 && i !== 2);
    const r = score(S, used);
    // the bad points are lifted wrong by nature and move the gauge's origin (the mean of all
    // points): compare the good points about their own mean, truth and answer alike
    const gm = (pts: V3[]) =>
      [0, 1, 2].map((k) => pts.reduce((s, p) => s + p[k], 0) / pts.length);
    const tm = gm(good.map((i) => used[i]));
    const sm = gm(good.map((i) => S.points[i].at));
    let worst = 0;
    for (const i of good) {
      const t = used[i];
      const p = S.points[i].at;
      worst = Math.max(
        worst,
        Math.hypot(
          p[0] - t[0],
          p[1] - sm[1] - (t[1] - tm[1]),
          p[2] - sm[2] - (t[2] - tm[2]),
        ),
      );
    }
    console.log(r.msg, `worst good point ${worst.toFixed(3)} m`);
    assert.ok(worst < 0.02 * LENGTH, `worst good point ${worst.toFixed(3)} m`);
    assert.ok(S.inconsistent.includes("pod_top_front"), r.msg);
    assert.ok(S.inconsistent.includes("canopy_top_front"), r.msg);
    assert.ok(
      S.outliers.some((o) => /^pairs pod_top_front/.test(o)),
      r.msg,
    );
    assert.ok(r.view < 1.5, r.msg);
    assert.ok(Math.abs(r.fov - 40) < 2, r.msg);
    assert.ok(Math.abs(r.distRatio - 1) < 0.05, r.msg);
  });

test("floor points instead of stands_on: the craft's tilt on the floor is measured", () => {
  const M = marks(6, 1, 2);
  // the pod's bottom front touches a floor at its own height
  const groups = floorLines(B, W, H, {
    y: -0.35,
    yawDeg: 25,
    tile: 1,
    half: 9,
    px: 1,
    seed: 9,
  });
  const S = solveSymmetry({
    width: W,
    height: H,
    ...M,
    scene: [
      { name: "tiles_a", is: "ground.a", lines: groups.a },
      { name: "tiles_b", is: "ground.b", lines: groups.b },
    ],
    rightAngles: [["tiles_a", "tiles_b"]],
    onGround: ["pod_bottom_front"],
    along: [{ from: "hull_top_rear", to: "hull_top_front", axis: "z" }],
    length: { from: "hull_top_rear", to: "hull_top_front", m: 5 },
    shift: false,
  });
  const used = [...PAIRS.slice(0, 6), ...CENTRE].map((p) => p[1]);
  const r = score(S, used);
  console.log(r.msg, JSON.stringify(S.floor), JSON.stringify(S.kinds));
  assert.ok(S.floor && S.floor.tiltDeg < 1.5, JSON.stringify(S.floor));
  assert.ok(r.view < 1.5 && Math.abs(r.fov - 40) < 2, r.msg);
});

// ---- 4. twin ambiguity

test("twin test: both assignments of a flagged pair are tried and the one that agrees is kept", () => {
  const M = marks(8, 1, 1);
  const right4 = M.pairs[4].right;
  // marked the wrong way round: the pod's front and rear right marks exchanged
  M.pairs[4] = { ...M.pairs[4], right: M.pairs[7].right };
  M.pairs[7] = { ...M.pairs[7], right: right4 };
  const S = solveSymmetry({
    width: W,
    height: H,
    ...M,
    scene: floorScene(1, 1),
    rightAngles: [["ground.a", "ground.b"]],
    standsOn: true,
    length: { from: "hull_top_rear", to: "hull_top_front", m: 5 },
    shift: false,
    twinTests: [["pod_top_front", "pod_top_rear"]],
  });
  console.log(S.twins);
  assert.match(S.twins[0], /swapped fits better/);
  assert.deepEqual(S.inconsistent, []);
});

// ---- trace ops: scene, camera with the floor, the marks picture

test("trace ops: scene lines, then the camera from pairs standing on the floor, with the marks picture", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const { encodePng } = await import("../../../src/core3d/backends/picture.ts");
  const { run } = await import("../../../src/core3d/ref/trace.ts");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aa-scene-"));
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
  const M = marks(8, 1, 1);
  const groups = floorScene(1, 1);
  const r1 = (p: Px) => p.map((v) => Math.round(v * 10) / 10);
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
      op: "scene",
      parallel: groups.map((g) => ({
        name: g.name,
        is: g.is,
        lines: g.lines.map((l) => [r1(l.p), r1(l.q)]),
      })),
      right_angle: [["ground.a", "ground.b"]],
      show: true,
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.ok(Math.abs(Number(r.fov_deg) - 40) < 2, JSON.stringify(r));
    assert.match(String(r.horizon), /tilt/);
    assert.ok(fs.existsSync(String(r.marks_picture)));
    // a group with one line is refused with the shape of the call
    const bad = await run(state, {
      op: "scene",
      parallel: [
        {
          name: "w",
          is: "up",
          lines: [
            [
              [1, 1],
              [1, 90],
            ],
          ],
        },
      ],
    });
    assert.equal(bad.ok, false);
    assert.match(String(bad.next), /"op":"scene"/);
    r = await run(state, {
      op: "camera",
      mirror: M.pairs.map((p) => ({
        name: p.name,
        left: `${p.name}_l`,
        right: `${p.name}_r`,
      })),
      centre: M.centre.map((c) => c.name),
      stands_on: "ground",
      length: { from: "hull_top_rear", to: "hull_top_front", m: 5 },
      show: true,
      only: "hull",
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.note, undefined, String(r.note));
    assert.ok(
      Math.abs((r.angles_deg as { fov: number }).fov - 40) < 2,
      JSON.stringify(r.angles_deg),
    );
    const fr = (r.freedoms as string[]).join("; ");
    assert.match(fr, /field of view: fixed by scene/);
    assert.match(fr, /turn about x: fixed by scene/);
    assert.match(String(r.floor), /0 deg from its y axis/);
    assert.ok(
      (r.evidence as string[]).some((e) => /^scene: 3\d, rms/.test(e)),
      JSON.stringify(r.evidence),
    );
    assert.ok(fs.existsSync(String(r.marks_picture)));
    // the marks pictures for the handover (no private content) when asked for
    const ev = process.env.AGENT_ART_EVIDENCE;
    if (ev) {
      fs.mkdirSync(ev, { recursive: true });
      fs.copyFileSync(
        String(r.marks_picture),
        path.join(ev, "scene-camera-marks.png"),
      );
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
