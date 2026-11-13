// Camera of a perspective picture fitted to the silhouette: generated cases with known cameras.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import {
  apart,
  fitCameraToMask,
  lookCamera,
  meshCentre,
  projectPoint,
  silhouette,
  type CamParams,
  type FitMesh,
} from "../../../src/core3d/ref/camera.ts";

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
