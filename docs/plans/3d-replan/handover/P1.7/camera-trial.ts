// Proof helper (not product code): time and check the silhouette camera fit on one generated case.
//   node camera-trial.ts
import {
  apart,
  fitCameraToMask,
  meshCentre,
  silhouette,
  type CamParams,
  type FitMesh,
} from "../../../../../src/core3d/ref/camera.ts";

type V3 = [number, number, number];
function boxes(list: [V3, V3][]): FitMesh {
  const pos: number[] = [];
  const idx: number[] = [];
  for (const [a, b] of list) {
    const o = pos.length / 3;
    for (let i = 0; i < 8; i++)
      pos.push(i & 1 ? b[0] : a[0], i & 2 ? b[1] : a[1], i & 4 ? b[2] : a[2]);
    for (const [p, r, s, t] of [
      [0, 2, 3, 1],
      [4, 5, 7, 6],
      [0, 1, 5, 4],
      [2, 6, 7, 3],
      [0, 4, 6, 2],
      [1, 3, 7, 5],
    ])
      idx.push(o + p, o + r, o + s, o + p, o + s, o + t);
  }
  return { positions: Float64Array.from(pos), indices: Uint32Array.from(idx) };
}
const M = boxes([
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
    [0.2, -0.6 + 0.4, 1.8],
  ],
]);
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
const { centre } = meshCentre(M);
const a = silhouette(M, centre, truth, W, H, 1, W, H).map((v) => (v ? 255 : 0));
const f = fitCameraToMask(M, { width: W, height: H, a }, { fov: [15, 80] });
console.log(
  JSON.stringify({
    ms: f.ms,
    evals: f.evals,
    dirOff: apart(f.params, truth).toFixed(2),
    fov: f.params.fov.toFixed(2),
    mean: f.meanPx.toFixed(2),
    iou: f.iou.toFixed(3),
    p: f.params,
    second: f.second && {
      az: f.second.params.az,
      el: f.second.params.el,
      mean: f.second.meanPx,
    },
  }),
);
