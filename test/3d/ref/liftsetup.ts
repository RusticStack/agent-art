// The generated craft rendered and marked, with its camera solved from mirrored pairs: the start
// of the lift tests.
import assert from "node:assert/strict";
import fs from "node:fs";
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
export const B = camBasis(TRUTH, meshCentre(C.mesh).centre, W, H);
export const PAIRS: [string, V3][] = [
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

export async function setup(dir: string): Promise<string> {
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
