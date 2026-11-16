// H4 proof stand-ins (development time): a rifle-like and a pistol-like object as closed meshes
// with stated grip frames, in object space (+Z bore toward the muzzle, +Y up, metres).
import {
  boxMesh,
  cylinderMesh,
  joinMeshes,
  pistolGripMesh,
} from "../../../../../src/core3d/rig/grip.ts";
import type { HoldSpec } from "../../../../../src/core3d/rig/hold.ts";
import { norm } from "../../../../../src/core3d/rig/math.ts";
import type { V3 } from "../../../../../src/core3d/rig/math.ts";

export function rifleStandIn(): HoldSpec["object"] {
  const gAxis = norm([0, 1, 0.35]);
  const grip: V3 = [0, -0.125, 0.1];
  // a compact carbine: 0.27 m stock, fore-end 0.5 m ahead of the butt
  const m = joinMeshes([
    boxMesh([0, -0.035, 0.24], [0.05, 0.07, 0.5]),
    boxMesh([0, -0.055, -0.14], [0.04, 0.11, 0.27]),
    pistolGripMesh(grip, gAxis, [0, 0, 1], {
      width: 0.03,
      depth: 0.045,
      height: 0.11,
    }),
    cylinderMesh([0, -0.048, 0.33], [0, 0, 1], 0.027, 0.22, 16),
    boxMesh([0, -0.084, 0.165], [0.008, 0.026, 0.012]),
  ]);
  return {
    ...m,
    name: "rifle stand-in",
    frames: {
      grip: { at: grip, axis: gAxis, front: [0, 0, 1] },
      // the trigger blade's front face
      trigger: [0, -0.088, 0.158],
      fore: { at: [0, -0.048, 0.32], axis: [0, 0, 1] },
      butt: [0, -0.055, -0.275],
      sight: { rear: [0, 0.012, 0.02], front: [0, 0.012, 0.46] },
    },
  };
}

export function pistolStandIn(): HoldSpec["object"] {
  const gAxis = norm([0, 1, 0.22]);
  const grip: V3 = [0, -0.08, 0.03];
  const m = joinMeshes([
    boxMesh([0, -0.016, 0.09], [0.03, 0.032, 0.19]),
    pistolGripMesh(grip, gAxis, [0, 0, 1], {
      width: 0.03,
      depth: 0.045,
      height: 0.1,
    }),
    boxMesh([0, -0.045, 0.072], [0.008, 0.024, 0.01]),
  ]);
  return {
    ...m,
    name: "pistol stand-in",
    frames: {
      grip: { at: grip, axis: gAxis, front: [0, 0, 1] },
      // the trigger blade's front face
      trigger: [0, -0.048, 0.067],
      sight: { rear: [0, 0.003, 0.01], front: [0, 0.003, 0.17] },
    },
  };
}
