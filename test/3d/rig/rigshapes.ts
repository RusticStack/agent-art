// Generated shapes for the rig tests: landmarks of a 1.75 m figure in a T pose, a tube built by
// hand (rings along x), and a simple mannequin made with the toolset's blended soft bodies.
import { buildBlend } from "../../../src/core3d/soft/blend.ts";
import type { BlendPrimitive } from "../../../src/core3d/soft/blend.ts";
import type { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import { makeMesh } from "../../../src/core3d/kernel/mesh/types.ts";

type V3 = [number, number, number];

/** Landmarks of a T-pose figure, left side only (the right is mirrored). */
export function landmarksT(): Record<string, V3> {
  return {
    crown: [0, 1.75, 0.0],
    chin: [0, 1.555, 0.07],
    neck: [0, 1.47, 0],
    pelvis: [0, 0.97, 0],
    "shoulder.L": [0.19, 1.43, 0],
    "elbow.L": [0.46, 1.43, 0],
    "wrist.L": [0.71, 1.43, 0],
    "hand_tip.L": [0.89, 1.43, 0],
    "hip.L": [0.09, 0.93, 0],
    "knee.L": [0.1, 0.52, 0.01],
    "ankle.L": [0.1, 0.09, -0.01],
    "toe.L": [0.1, 0.0, 0.17],
  };
}

/** A closed tube along +x from 0 to `length`: `rings` rings of `sides` vertices, capped. */
export function tube(
  length = 0.6,
  radius = 0.05,
  rings = 25,
  sides = 12,
): RegionMesh {
  const pos: number[] = [],
    tri: number[] = [];
  for (let i = 0; i < rings; i++) {
    const x = (length * i) / (rings - 1);
    for (let k = 0; k < sides; k++) {
      const a = (2 * Math.PI * k) / sides;
      pos.push(x, radius * Math.cos(a), radius * Math.sin(a));
    }
  }
  const at = (i: number, k: number) => i * sides + (k % sides);
  for (let i = 0; i + 1 < rings; i++)
    for (let k = 0; k < sides; k++) {
      const a = at(i, k),
        b = at(i, k + 1),
        c = at(i + 1, k + 1),
        d = at(i + 1, k);
      tri.push(a, b, c, a, c, d);
    }
  const c0 = pos.length / 3;
  pos.push(-radius * 0.5, 0, 0);
  const c1 = pos.length / 3;
  pos.push(length + radius * 0.5, 0, 0);
  for (let k = 0; k < sides; k++) {
    tri.push(c0, at(0, k + 1), at(0, k));
    tri.push(c1, at(rings - 1, k), at(rings - 1, k + 1));
  }
  return makeMesh({ positions: pos, triangles: tri });
}

/** Mannequin primitives from the T-pose landmarks: trunk, limbs, mitten hands with a thumb, block feet. */
export function mannequinPrimitives(): BlendPrimitive[] {
  const P: BlendPrimitive[] = [
    {
      kind: "ellipsoid",
      name: "pelvis",
      center: [0, 0.95, 0],
      radii: [0.165, 0.11, 0.115],
    },
    {
      kind: "capsule",
      name: "waist",
      a: [0, 1.0, 0],
      b: [0, 1.2, 0],
      radius: 0.12,
      blend: 0.05,
    },
    {
      kind: "ellipsoid",
      name: "chest",
      center: [0, 1.3, 0.005],
      radii: [0.185, 0.165, 0.115],
      blend: 0.05,
    },
    {
      kind: "capsule",
      name: "neck",
      a: [0, 1.4, 0],
      b: [0, 1.56, 0.005],
      radius: 0.052,
      blend: 0.03,
    },
    {
      kind: "ellipsoid",
      name: "head",
      center: [0, 1.648, 0.012],
      radii: [0.083, 0.108, 0.1],
      blend: 0.025,
    },
  ];
  for (const s of [1, -1]) {
    const side = s > 0 ? "left" : "right";
    P.push(
      {
        kind: "capsule",
        name: `${side}.shoulder`,
        a: [s * 0.08, 1.4, 0],
        b: [s * 0.2, 1.42, 0],
        radius: 0.06,
        blend: 0.04,
      },
      {
        kind: "capsule",
        name: `${side}.upper_arm`,
        a: [s * 0.2, 1.43, 0],
        b: [s * 0.46, 1.43, 0],
        radius: 0.047,
        blend: 0.03,
      },
      {
        kind: "capsule",
        name: `${side}.forearm`,
        a: [s * 0.46, 1.43, 0],
        b: [s * 0.7, 1.43, 0],
        radius: 0.039,
        blend: 0.025,
      },
      {
        kind: "box",
        name: `${side}.mitten`,
        center: [s * 0.8, 1.43, 0.004],
        size: [0.19, 0.032, 0.085],
        rounding: 0.014,
        blend: 0.02,
      },
      {
        kind: "capsule",
        name: `${side}.thumb`,
        a: [s * 0.74, 1.425, 0.04],
        b: [s * 0.8, 1.42, 0.075],
        radius: 0.013,
        blend: 0.012,
      },
      {
        kind: "capsule",
        name: `${side}.thigh`,
        a: [s * 0.095, 0.92, 0],
        b: [s * 0.1, 0.52, 0.01],
        radius: 0.072,
        blend: 0.025,
      },
      {
        kind: "capsule",
        name: `${side}.shin`,
        a: [s * 0.1, 0.52, 0.01],
        b: [s * 0.1, 0.1, -0.01],
        radius: 0.052,
        blend: 0.025,
      },
      {
        kind: "box",
        name: `${side}.foot`,
        center: [s * 0.1, 0.035, 0.05],
        size: [0.085, 0.07, 0.25],
        rounding: 0.025,
        blend: 0.03,
      },
    );
  }
  return P;
}

/** The mannequin as a blended soft body (one closed mesh). */
export function mannequin(k: MeshKernel, detail = 0.02): RegionMesh {
  return buildBlend(k, "man", { primitives: mannequinPrimitives(), detail })
    .mesh;
}
