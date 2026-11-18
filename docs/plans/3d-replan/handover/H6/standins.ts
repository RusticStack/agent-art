// H6 stand-ins (development time): the H4 rifle-size and pistol-size objects with raised sights
// (an aiming view needs sights above the bore) and, on the rifle, a magazine and a charging handle;
// the reload's points are stated beside the frames.
import { boxMesh, joinMeshes } from "../../../../../src/core3d/rig/grip.ts";
import type { HoldSpec } from "../../../../../src/core3d/rig/hold.ts";
import type { V3 } from "../../../../../src/core3d/rig/math.ts";
import { pistolStandIn, rifleStandIn } from "../H4/standins.ts";

export interface StandIn {
  object: HoldSpec["object"];
  /** Reload points (object space): the magazine's base, where it goes out to, the bolt handle. */
  points: { mag: V3; magOut: V3; bolt: V3 };
}

export function rifle(): StandIn {
  const r = rifleStandIn();
  const m = joinMeshes([
    r,
    boxMesh([0, 0.02, 0.03], [0.012, 0.04, 0.02]), // rear sight post
    boxMesh([0, 0.025, 0.45], [0.006, 0.05, 0.012]), // front sight post
    boxMesh([0, -0.13, 0.22], [0.026, 0.12, 0.05]), // magazine
    boxMesh([0.035, 0.0, 0.12], [0.02, 0.012, 0.025]), // charging handle (left side)
  ]);
  return {
    object: {
      ...m,
      name: "rifle stand-in",
      frames: {
        ...r.frames,
        sight: { rear: [0, 0.047, 0.03], front: [0, 0.047, 0.45] },
      },
    },
    points: {
      mag: [0, -0.19, 0.22],
      magOut: [0.02, -0.38, 0.18],
      bolt: [0.05, 0.0, 0.12],
    },
  };
}

export function pistol(): StandIn {
  const p = pistolStandIn();
  const m = joinMeshes([
    p,
    boxMesh([0, 0.008, 0.012], [0.012, 0.008, 0.008]),
    boxMesh([0, 0.008, 0.175], [0.004, 0.008, 0.006]),
  ]);
  return {
    object: {
      ...m,
      name: "pistol stand-in",
      frames: {
        ...p.frames,
        sight: { rear: [0, 0.012, 0.012], front: [0, 0.012, 0.175] },
      },
    },
    // the magazine drops from the grip's base; the slide is pulled at its rear
    points: {
      mag: [0, -0.13, 0.015],
      magOut: [0, -0.3, 0.0],
      bolt: [0, -0.005, 0.0],
    },
  };
}
