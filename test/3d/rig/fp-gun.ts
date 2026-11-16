// The test carbine for the first-person tests: simple forms with grip frames (weapon space: +Z to the muzzle, +Y up, m).
import {
  boxMesh,
  cylinderMesh,
  joinMeshes,
  pistolGripMesh,
} from "../../../src/core3d/rig/index.ts";
import type { FpGun } from "../../../src/core3d/rig/fparms.ts";
import { norm } from "../../../src/core3d/rig/math.ts";
import type { V3 } from "../../../src/core3d/rig/math.ts";

export function testCarbine(): FpGun {
  const gAxis = norm([0, 1, 0.32]);
  const grip: V3 = [0, -0.09, 0];
  return {
    name: "test carbine",
    body: joinMeshes([
      boxMesh([0, 0, 0.05], [0.05, 0.072, 0.3]),
      cylinderMesh([0, -0.002, 0.31], [0, 0, 1], 0.027, 0.22, 12),
      cylinderMesh([0, 0, 0.5], [0, 0, 1], 0.009, 0.18, 10),
      boxMesh([0, -0.012, -0.255], [0.042, 0.1, 0.13]),
      pistolGripMesh(grip, gAxis, [0, 0, 1], {
        width: 0.03,
        depth: 0.045,
        height: 0.11,
      }),
      boxMesh([0, -0.047, 0.042], [0.006, 0.02, 0.007]),
      boxMesh([0, 0.056, -0.03], [0.024, 0.012, 0.02]),
    ]),
    magazine: boxMesh([0, -0.11, 0.105], [0.026, 0.13, 0.068]),
    bolt: boxMesh([0, 0.048, -0.088], [0.034, 0.01, 0.016]),
    frames: {
      grip: { at: grip, axis: gAxis, front: [0, 0, 1] },
      trigger: [0, -0.05, 0.046],
      fore: { at: [0, -0.002, 0.24], axis: [0, 0, 1] },
      sight: { rear: [0, 0.084, -0.03], front: [0, 0.084, 0.4] },
      magazine: { at: [0, -0.04, 0.1], out: norm([0, -1, 0.2]) },
      bolt: { at: [0, 0.048, -0.088], pull: [0, 0, -0.07] },
      muzzle: [0, 0, 0.6],
    },
  };
}
