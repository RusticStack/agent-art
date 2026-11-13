// Proof helper (not product code): time the silhouette camera fit on the trial hull (P0.14 route E,
// written by handover/P1.7/hull-mesh.ts) against its own render from a known camera above.
//   node hull-timing.ts <hull.json> [extra fit options as JSON, or @file.json]
import fs from "node:fs";
import {
  apart,
  fitCameraToMask,
  meshCentre,
  silhouette,
  type CamParams,
  type FitMesh,
} from "../../../../../src/core3d/ref/camera.ts";

const [file, extra] = process.argv.slice(2);
const j = JSON.parse(fs.readFileSync(file, "utf8"));
const M: FitMesh = {
  positions: Float64Array.from(j.positions),
  indices: Uint32Array.from(j.indices),
};
const W = 1200;
const H = 842;
const truth: CamParams = {
  az: 57,
  el: 38,
  roll: -3,
  distance: 9,
  fov: 50,
  sx: -40,
  sy: 25,
};
const { centre } = meshCentre(M);
const a = silhouette(M, centre, truth, W, H, 1, W, H).map((v) => (v ? 255 : 0));
const f = fitCameraToMask(
  M,
  { width: W, height: H, a },
  {
    fov: [15, 90],
    ...(extra
      ? JSON.parse(
          extra.startsWith("@")
            ? fs.readFileSync(extra.slice(1), "utf8")
            : extra,
        )
      : {}),
  },
);
console.log(
  JSON.stringify({
    triangles: M.indices.length / 3,
    ms: f.ms,
    evals: f.evals,
    dirOffDeg: apart(f.params, truth).toFixed(2),
    fov: f.params.fov.toFixed(2),
    meanPx: f.meanPx.toFixed(2),
    iou: f.iou.toFixed(4),
    el: f.params.el.toFixed(1),
    second: f.second && {
      az: f.second.params.az.toFixed(1),
      el: f.second.params.el.toFixed(1),
      meanPx: f.second.meanPx.toFixed(2),
    },
    stages: f.stages,
    mirrorFromBelow: f.mirrorFromBelow,
  }),
);
