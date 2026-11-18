// H7 proof stand-ins (development time): a compact rifle-size and a pistol-size weapon as simple
// forms (receiver, barrel, handguard, stock, grip, magazine, sights; the pistol's slide), split in
// the parts the clips move, with their grip frames. Weapon space: +Z toward the muzzle, +Y up, m.
import {
  boxMesh,
  cylinderMesh,
  joinMeshes,
  pistolGripMesh,
} from "../../../../../src/core3d/rig/grip.ts";
import type { TriMesh } from "../../../../../src/core3d/rig/geom.ts";
import type { FpGun } from "../../../../../src/core3d/rig/fparms.ts";
import { DEG, add, norm, qAxis, qRot, sub } from "../../../../../src/core3d/rig/math.ts";
import type { V3 } from "../../../../../src/core3d/rig/math.ts";

/** A box turned about X by `tilt` degrees round its centre. */
function tiltedBox(c: V3, s: V3, tilt: number): TriMesh {
  const m = boxMesh(c, s);
  const q = qAxis([1, 0, 0], tilt * DEG);
  const P = Float64Array.from(m.positions);
  for (let v = 0; v < P.length / 3; v++) {
    const p = add(qRot(q, sub([P[3 * v], P[3 * v + 1], P[3 * v + 2]], c)), c);
    P.set(p, 3 * v);
  }
  return { positions: P, triangles: m.triangles };
}

export function rifleGun(): FpGun {
  const gAxis = norm([0, 1, 0.32]);
  const grip: V3 = [0, -0.09, 0.0];
  const body = joinMeshes([
    boxMesh([0, 0.0, 0.05], [0.05, 0.072, 0.3]), // receiver
    boxMesh([0, 0.043, 0.06], [0.03, 0.014, 0.29]), // top rail
    cylinderMesh([0, -0.002, 0.31], [0, 0, 1], 0.027, 0.22, 12), // handguard
    cylinderMesh([0, 0.0, 0.5], [0, 0, 1], 0.009, 0.18, 10), // barrel
    cylinderMesh([0, 0.0, 0.6], [0, 0, 1], 0.014, 0.05, 10), // muzzle device
    cylinderMesh([0, 0.012, -0.16], [0, 0, 1], 0.016, 0.14, 10), // buffer tube
    boxMesh([0, -0.012, -0.255], [0.042, 0.1, 0.13]), // stock
    boxMesh([0, -0.012, -0.325], [0.046, 0.115, 0.018]), // butt pad
    pistolGripMesh(grip, gAxis, [0, 0, 1], { width: 0.03, depth: 0.045, height: 0.11 }),
    boxMesh([0, -0.052, 0.045], [0.012, 0.008, 0.075]), // trigger guard
    boxMesh([0, -0.047, 0.042], [0.006, 0.02, 0.007]), // trigger
    boxMesh([0, 0.056, -0.03], [0.024, 0.012, 0.02]), // rear sight base
    boxMesh([0.0085, 0.072, -0.03], [0.007, 0.022, 0.012]), // rear sight ears (a notch between)
    boxMesh([-0.0085, 0.072, -0.03], [0.007, 0.022, 0.012]),
    boxMesh([0, 0.06, 0.4], [0.02, 0.022, 0.02]), // front sight base
    boxMesh([0, 0.08, 0.4], [0.005, 0.02, 0.008]), // front sight post
  ]);
  const magazine = tiltedBox([0, -0.11, 0.105], [0.026, 0.13, 0.068], 12);
  const bolt = boxMesh([0.034, 0.012, 0.07], [0.022, 0.012, 0.016]); // side charging handle (support side)
  return {
    name: "rifle stand-in",
    body,
    magazine,
    bolt,
    frames: {
      grip: { at: grip, axis: gAxis, front: [0, 0, 1] },
      trigger: [0, -0.05, 0.046],
      fore: { at: [0, -0.002, 0.24], axis: [0, 0, 1] },
      butt: [0, -0.012, -0.334],
      sight: { rear: [0, 0.084, -0.03], front: [0, 0.084, 0.4] },
      magazine: { at: [0, -0.04, 0.1], out: norm([0, -1, 0.2]) },
      bolt: { at: [0.034, 0.012, 0.07], pull: [0, 0, -0.07] },
      muzzle: [0, 0, 0.625],
    },
  };
}

export function pistolGun(): FpGun {
  const gAxis = norm([0, 1, 0.25]);
  const grip: V3 = [0, -0.062, 0.0];
  const body = joinMeshes([
    boxMesh([0, -0.012, 0.075], [0.026, 0.022, 0.17]), // frame
    pistolGripMesh(grip, gAxis, [0, 0, 1], { width: 0.03, depth: 0.048, height: 0.1 }),
    boxMesh([0, -0.034, 0.045], [0.01, 0.007, 0.05]), // trigger guard
    boxMesh([0, -0.029, 0.04], [0.006, 0.018, 0.007]), // trigger
  ]);
  const magazine = joinMeshes([
    tiltedBox([0, -0.065, -0.006], [0.022, 0.1, 0.034], -14),
    boxMesh([0, -0.118, -0.02], [0.028, 0.012, 0.05]), // base plate
  ]);
  const bolt = joinMeshes([
    boxMesh([0, 0.014, 0.075], [0.028, 0.03, 0.19]), // slide
    boxMesh([0, 0.033, -0.012], [0.02, 0.008, 0.008]), // rear sight
    boxMesh([0, 0.033, 0.16], [0.004, 0.008, 0.006]), // front sight
  ]);
  return {
    name: "pistol stand-in",
    body,
    magazine,
    bolt,
    frames: {
      grip: { at: grip, axis: gAxis, front: [0, 0, 1] },
      trigger: [0, -0.034, 0.043],
      sight: { rear: [0, 0.037, -0.012], front: [0, 0.037, 0.16] },
      magazine: { at: [0, -0.03, -0.006], out: norm([0, -1, -0.25]) },
      bolt: { at: [0, 0.014, -0.02], pull: [0, 0, -0.045] },
      muzzle: [0, 0.014, 0.17],
    },
  };
}
