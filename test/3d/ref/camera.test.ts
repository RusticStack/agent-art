// Camera of a perspective picture fitted to the silhouette: generated cases with known cameras.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import {
  allowedDir,
  apart,
  fitCameraToMask,
  lookCamera,
  meshCentre,
  projectPoint,
  silhouette,
  type CamParams,
  type FitMesh,
} from "../../../src/core3d/ref/camera.ts";

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { encodePng } from "../../../src/core3d/backends/picture.ts";
import { standIn } from "../../../src/core3d/backends/segment.ts";
import {
  WINDOW_HINT_OVERLAP,
  closePictureModels,
  run,
  usePictureModels,
} from "../../../src/core3d/ref/trace.ts";

type V3 = [number, number, number];

/** Boxes as one triangle list (min, max corners in metres). */
function boxes(list: [V3, V3][]): FitMesh {
  const pos: number[] = [];
  const idx: number[] = [];
  for (const [a, b] of list) {
    const o = pos.length / 3;
    for (let i = 0; i < 8; i++)
      pos.push(i & 1 ? b[0] : a[0], i & 2 ? b[1] : a[1], i & 4 ? b[2] : a[2]);
    const q = [
      [0, 2, 3, 1],
      [4, 5, 7, 6],
      [0, 1, 5, 4],
      [2, 6, 7, 3],
      [0, 4, 6, 2],
      [1, 3, 7, 5],
    ];
    for (const [p, r, s, t] of q)
      idx.push(o + p, o + r, o + s, o + p, o + s, o + t);
  }
  return { positions: Float64Array.from(pos), indices: Uint32Array.from(idx) };
}

// an asymmetric body: a long hull, a tall fin off to one side, a wing on one side only
const ASYM = boxes([
  [
    [-0.3, -0.2, -2],
    [0.3, 0.2, 2],
  ],
  [
    [0.15, 0.2, -1.8],
    [0.25, 1.1, -1.0],
  ],
  [
    [0.3, -0.05, -0.8],
    [1.6, 0.05, 0.6],
  ],
  [
    [-0.2, -0.6, 1.2],
    [0.2, -0.2, 1.8],
  ],
]);

// symmetric about x = 0
const SYM = boxes([
  [
    [-0.3, -0.2, -2],
    [0.3, 0.2, 2],
  ],
  [
    [-1.4, -0.05, -0.8],
    [1.4, 0.05, 0.6],
  ],
  [
    [-0.08, 0.2, -1.8],
    [0.08, 1.0, -1.0],
  ],
]);

function target(mesh: FitMesh, c: CamParams, W: number, H: number) {
  const { centre } = meshCentre(mesh);
  const m = silhouette(mesh, centre, c, W, H, 1, W, H);
  return { width: W, height: H, a: m.map((v) => (v ? 255 : 0)) };
}

test("camera from silhouette: an asymmetric body seen from a known perspective camera is recovered from nothing", () => {
  const W = 640;
  const H = 400;
  const truth: CamParams = {
    az: 38,
    el: 24,
    roll: 4,
    distance: 6.5,
    fov: 42,
    sx: 30,
    sy: -18,
  };
  const fit = fitCameraToMask(ASYM, target(ASYM, truth, W, H), {
    fov: [15, 80],
  });
  const p = fit.params;
  const dir = apart(p, truth);
  assert.ok(
    dir < 2,
    `direction off by ${dir.toFixed(2)} deg (${JSON.stringify(p)})`,
  );
  assert.ok(
    Math.abs(p.fov - truth.fov) < 3,
    `fov ${p.fov.toFixed(2)} against ${truth.fov}`,
  );
  assert.ok(fit.meanPx < 1.5, `border distance ${fit.meanPx.toFixed(2)} px`);
  assert.ok(fit.iou > 0.97, `overlap ${fit.iou.toFixed(3)}`);
  if (fit.second) assert.ok(fit.second.meanPx > fit.meanPx);
});

test("camera from silhouette: a second asymmetric case from below and wide", () => {
  const W = 600;
  const H = 450;
  const truth: CamParams = {
    az: -125,
    el: -18,
    roll: -6,
    distance: 4.2,
    fov: 64,
    sx: -12,
    sy: 20,
  };
  const fit = fitCameraToMask(ASYM, target(ASYM, truth, W, H), {
    fov: [15, 90],
  });
  const p = fit.params;
  assert.ok(
    apart(p, truth) < 2,
    `direction off by ${apart(p, truth).toFixed(2)} deg`,
  );
  assert.ok(
    Math.abs(p.fov - truth.fov) < 3,
    `fov ${p.fov.toFixed(2)} against ${truth.fov}`,
  );
  assert.ok(fit.meanPx < 1.5, `border distance ${fit.meanPx.toFixed(2)} px`);
});

// A body symmetric about x = 0 seen from direction d gives (exactly without perspective) the same
// silhouette as from d reflected in the plane and turned round: (dx, -dy, -dz). Here az 50, el 20
// and az 130, el -20.
test("camera from silhouette: a symmetric body reports the mirror answer as about as good", () => {
  const W = 560;
  const H = 400;
  const truth: CamParams = {
    az: 50,
    el: 20,
    roll: 0,
    distance: 26,
    fov: 12,
    sx: 0,
    sy: 0,
  };
  // weak perspective, where the mirror answer is nearly exact
  const fit = fitCameraToMask(SYM, target(SYM, truth, W, H), {
    fov: [5, 60],
  });
  assert.ok(fit.meanPx < 1.5, `border distance ${fit.meanPx.toFixed(2)} px`);
  assert.ok(fit.second, "a second direction is reported");
  const s = fit.second;
  const mirror: CamParams = { ...truth, az: 130, el: -20 };
  const hits = [fit.params, s.params].map((p) =>
    Math.min(apart(p, truth), apart(p, mirror)),
  );
  assert.ok(
    hits.every((h) => h < 3),
    `answers ${JSON.stringify(hits)} ${JSON.stringify([fit.params, s.params, fit.meanPx, s.meanPx])}`,
  );
  assert.ok(
    apart(fit.params, s.params) > 60,
    "the two answers are the mirror pair",
  );
  // the reply calls two answers "about as good" when the second is within 2 px (or twice the best)
  assert.ok(
    s.meanPx < 2,
    `scores ${fit.meanPx.toFixed(2)} and ${s.meanPx.toFixed(2)} px`,
  );
});

// The truth is seen from below, so it fits slightly better than its mirror from above (weak
// perspective makes them nearly equal). Nothing stated: the view from above comes first, and the
// fit says the other exists. side or from picks the side.
test("camera from silhouette: the mirror pair puts the view from above first; side and from choose", () => {
  const W = 560;
  const H = 400;
  const truth: CamParams = {
    az: 130,
    el: -20,
    roll: 0,
    distance: 26,
    fov: 12,
    sx: 0,
    sy: 0,
  };
  const mirror: CamParams = { ...truth, az: 50, el: 20 };
  const T = target(SYM, truth, W, H);
  const plain = fitCameraToMask(SYM, T, { fov: [5, 60] });
  assert.ok(plain.second, "the other answer is reported");
  assert.ok(
    plain.second.meanPx <= plain.meanPx + 1e-9,
    "the mirror from below scores at least as well",
  );
  assert.equal(plain.mirrorFromBelow, true);
  assert.ok(
    plain.params.el > 0,
    `first answer el ${plain.params.el.toFixed(1)}`,
  );
  assert.ok(
    apart(plain.params, mirror) < 3,
    `first ${apart(plain.params, mirror).toFixed(2)} deg from the mirror`,
  );
  assert.ok(apart(plain.second.params, truth) < 3);

  const below = fitCameraToMask(SYM, T, { fov: [5, 60], side: "below" });
  assert.ok(
    apart(below.params, truth) < 3,
    `side below: ${apart(below.params, truth).toFixed(2)} deg off`,
  );
  assert.equal(below.mirrorFromBelow, undefined);
  for (const s of below.second ? [below.second.params] : [])
    assert.ok(s.el <= 0);

  const above = fitCameraToMask(SYM, T, { fov: [5, 60], side: "above" });
  assert.ok(apart(above.params, mirror) < 3);
  assert.ok(above.params.el >= 0);

  // from a rough direction below: the search keeps within 60 degrees of it
  const from = fitCameraToMask(SYM, T, {
    fov: [5, 60],
    from: { az: 110, el: -35 },
  });
  assert.ok(
    apart(from.params, truth) < 3,
    `from: ${apart(from.params, truth).toFixed(2)} deg off`,
  );
  for (const p of [from.params, ...(from.second ? [from.second.params] : [])])
    assert.ok(apart(p, { ...p, az: 110, el: -35 }) <= 60 + 1e-6);
});

test("camera from silhouette: allowedDir keeps a direction on the stated side and inside the cone", () => {
  assert.deepEqual(allowedDir(30, -10, { side: "above" }), { az: 30, el: 0 });
  const d = allowedDir(-120, -40, { from: { az: 60, el: 30 }, within: 45 });
  const c = { az: d.az, el: d.el, roll: 0, distance: 1, fov: 1, sx: 0, sy: 0 };
  assert.ok(Math.abs(apart(c, { ...c, az: 60, el: 30 }) - 45) < 1e-6);
});

test("op camera: a model of only part of the subject, fitted to the whole mask, is offered a window; side is passed on", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aa-camera-"));
  const W = 320;
  const H = 220;
  const truth: CamParams = {
    az: 40,
    el: 25,
    roll: 0,
    distance: 7,
    fov: 40,
    sx: 0,
    sy: 0,
  };
  const whole = target(ASYM, truth, W, H);
  const rgb = new Uint8Array(W * H * 3);
  for (let i = 0; i < W * H; i++)
    rgb.fill(whole.a[i] ? 200 : 30, 3 * i, 3 * i + 3);
  const pic = path.join(dir, "pic.png");
  fs.writeFileSync(
    pic,
    await encodePng({ width: W, height: H, channels: 3, data: rgb }),
  );
  // the model: the front third of the hull only
  const part = boxes([
    [
      [-0.3, -0.2, 0.6],
      [0.3, 0.2, 2],
    ],
  ]);
  const meshFile = path.join(dir, "part.json");
  fs.writeFileSync(
    meshFile,
    JSON.stringify({
      positions: Array.from(part.positions),
      indices: Array.from(part.indices),
    }),
  );
  usePictureModels(standIn({ cut: () => whole.a }));
  const state = path.join(dir, "s.json");
  try {
    let r = await run(state, { op: "open", picture: pic, view: "left" });
    assert.equal(r.ok, true, JSON.stringify(r));
    r = await run(state, { op: "cutout", name: "body" });
    assert.equal(r.ok, true, JSON.stringify(r));
    r = await run(state, {
      op: "camera",
      mesh: meshFile,
      mask: "body",
      side: "above",
      fov: [20, 70],
    });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.ok(Number(r.overlap) < WINDOW_HINT_OVERLAP, `overlap ${r.overlap}`);
    assert.equal(
      Object.keys(r)[1],
      "note",
      "the note is the first line after ok",
    );
    assert.match(String(r.note), /"window":\[\[x,y\]/);
    assert.match(String(r.searched), /side above/);
    assert.ok((r.angles_deg as { el: number }).el >= 0);
    r = await run(state, {
      op: "camera",
      mesh: meshFile,
      mask: "body",
      side: "sideways",
    });
    assert.equal(r.ok, false);
    assert.match(String(r.next), /"side":"above"/);
  } finally {
    await closePictureModels();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("camera from silhouette: the look-service camera form projects like the fit (three.js camera)", () => {
  const W = 800;
  const H = 500;
  const c: CamParams = {
    az: 30,
    el: 15,
    roll: 7,
    distance: 5,
    fov: 38,
    sx: 25,
    sy: -14,
  };
  const L = lookCamera(c, ASYM, W, H);
  assert.ok(L.matrix && L.projection);
  const cam = new THREE.PerspectiveCamera(L.fov, W / H, 0.01, 100);
  cam.matrixAutoUpdate = false;
  cam.matrix.fromArray(L.matrix as number[]);
  cam.matrixWorld.copy(cam.matrix);
  cam.matrixWorldInverse.copy(cam.matrix).invert();
  cam.projectionMatrix.fromArray(L.projection as number[]);
  const { centre } = meshCentre(ASYM);
  for (const p of [
    [0.3, 0.2, 2],
    [1.6, 0.05, 0.6],
    [0.25, 1.1, -1.8],
    [-0.2, -0.6, 1.8],
  ] as V3[]) {
    const v = new THREE.Vector3(...p).project(cam);
    const px = [((v.x + 1) / 2) * W, ((1 - v.y) / 2) * H];
    const q = projectPoint(c, centre, W, H, p) as [number, number];
    assert.ok(
      Math.hypot(px[0] - q[0], px[1] - q[1]) < 0.01,
      `${p}: three ${px.map((x) => x.toFixed(2))} against ${q.map((x) => x.toFixed(2))}`,
    );
  }
  // without roll and shift: position, target and fov only, as a look view takes them
  const plain = lookCamera({ ...c, roll: 0, sx: 0, sy: 0 }, ASYM, W, H);
  assert.equal(plain.matrix, undefined);
  const cam2 = new THREE.PerspectiveCamera(plain.fov, W / H, 0.01, 100);
  cam2.position.set(...plain.position);
  cam2.up.set(0, 1, 0);
  cam2.lookAt(new THREE.Vector3(...plain.target));
  cam2.updateMatrixWorld(true);
  const v = new THREE.Vector3(1.6, 0.05, 0.6).project(cam2);
  const q = projectPoint(
    { ...c, roll: 0, sx: 0, sy: 0 },
    centre,
    W,
    H,
    [1.6, 0.05, 0.6],
  ) as [number, number];
  assert.ok(
    Math.hypot(((v.x + 1) / 2) * W - q[0], ((1 - v.y) / 2) * H - q[1]) < 0.01,
  );
});
