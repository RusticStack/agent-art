// A generated weapon-like solid of thirteen box bodies (each centred on the mid-plane x = 0, of
// its own width) seen from a tilted perspective camera standing for the left view, and the
// picture readings an agent would make on its render (whole pixels, a pixel of noise).
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import type { Basis } from "../../../src/core3d/ref/campairs.ts";
import {
  project,
  type V2,
  type V3,
} from "../../../src/core3d/ref/perspective.ts";

export type BoxBody = {
  name: string;
  z: [number, number];
  y: [number, number];
  /** Half width (x), metres: the near side lies at x = +hw. */
  hw: number;
};

// world origin: the receiver's rear top corner on the mid-plane
const DZ = 0.25;
const DY = -0.05;
const raw: BoxBody[] = [
  { name: "receiver", z: [-0.25, 0.2], y: [-0.04, 0.05], hw: 0.03 },
  { name: "barrel", z: [0.2, 0.55], y: [-0.005, 0.025], hw: 0.012 },
  { name: "shroud", z: [0.2, 0.38], y: [-0.02, 0.04], hw: 0.022 },
  { name: "stock", z: [-0.55, -0.25], y: [-0.06, 0.04], hw: 0.025 },
  { name: "butt", z: [-0.6, -0.55], y: [-0.1, 0.06], hw: 0.035 },
  { name: "grip", z: [-0.18, -0.1], y: [-0.18, -0.04], hw: 0.018 },
  { name: "magazine", z: [-0.05, 0.05], y: [-0.22, -0.04], hw: 0.02 },
  { name: "handle", z: [-0.15, 0.1], y: [0.05, 0.08], hw: 0.012 },
  { name: "rail", z: [-0.2, 0.15], y: [0.08, 0.095], hw: 0.01 },
  { name: "foregrip", z: [0.25, 0.35], y: [-0.1, -0.02], hw: 0.016 },
  { name: "guard", z: [-0.22, -0.08], y: [-0.06, -0.04], hw: 0.014 },
  { name: "muzzle", z: [0.55, 0.62], y: [-0.012, 0.032], hw: 0.02 },
  { name: "sight", z: [0.3, 0.34], y: [0.04, 0.07], hw: 0.006 },
];
export const BODIES: BoxBody[] = raw.map((b) => ({
  ...b,
  z: [b.z[0] + DZ, b.z[1] + DZ],
  y: [b.y[0] + DY, b.y[1] + DY],
}));

export function boxesMesh(bodies: BoxBody[] = BODIES): RegionMesh {
  const pos: number[] = [];
  const tri: number[] = [];
  const reg: number[] = [];
  bodies.forEach((b, k) => {
    const o = pos.length / 3;
    for (const x of [-b.hw, b.hw])
      for (const y of b.y) for (const z of b.z) pos.push(x, y, z);
    // corners: index = 4 * xi + 2 * yi + zi
    const quads = [
      [0, 1, 3, 2],
      [4, 6, 7, 5],
      [0, 4, 5, 1],
      [2, 3, 7, 6],
      [0, 2, 6, 4],
      [1, 5, 7, 3],
    ];
    for (const q of quads) {
      tri.push(
        o + q[0]!,
        o + q[1]!,
        o + q[2]!,
        o + q[0]!,
        o + q[2]!,
        o + q[3]!,
      );
      reg.push(k, k);
    }
  });
  return {
    positions: Float64Array.from(pos),
    triangles: Uint32Array.from(tri),
    region: Uint32Array.from(reg),
    regions: bodies.map((b) => ({
      name: `${b.name}:box`,
    })) as RegionMesh["regions"],
    hardEdges: new Uint32Array(0),
  };
}

export const W0 = 1600;
export const H0 = 1000;

/** A camera at `P` looking at `T`, turned `roll` degrees, `fov` degrees high. */
export function lookAt(
  P: V3,
  T: V3,
  roll: number,
  fov: number,
  W = W0,
  H = H0,
): Basis {
  const d: V3 = [T[0] - P[0], T[1] - P[1], T[2] - P[2]];
  const l = Math.hypot(...d);
  const f: V3 = [d[0] / l, d[1] / l, d[2] / l];
  let r: V3 = [-f[2], 0, f[0]];
  const rl = Math.hypot(...r);
  r = [r[0] / rl, r[1] / rl, r[2] / rl];
  let u: V3 = [
    r[1] * f[2] - r[2] * f[1],
    r[2] * f[0] - r[0] * f[2],
    r[0] * f[1] - r[1] * f[0],
  ];
  const a = (roll * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const r2: V3 = [
    r[0] * c + u[0] * s,
    r[1] * c + u[1] * s,
    r[2] * c + u[2] * s,
  ];
  u = [u[0] * c - r[0] * s, u[1] * c - r[1] * s, u[2] * c - r[2] * s];
  r = r2;
  return {
    P,
    r,
    u,
    f,
    F: H / 2 / Math.tan((fov * Math.PI) / 360),
    cx: W / 2,
    cy: H / 2,
  };
}

/** The tilted cameras of the proof (left view: the camera stands on +x). */
export const CAMERAS: Record<string, Basis> = {
  high_front: lookAt([0.85, 0.2, 0.55], [0, -0.08, 0.2], 5, 55),
  low_rear: lookAt([0.95, -0.25, -0.1], [0, -0.06, 0.25], -7, 45),
};

/** A reading of a model point on the picture: whole pixels, with up to a pixel of noise. */
export function reader(B: Basis, seed = 7): (X: V3) => V2 {
  let s = seed;
  const rnd = () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return (s / 2147483648) * 2 - 1;
  };
  return (X) => {
    const p = project(B, X)!;
    return [Math.round(p[0] + rnd()), Math.round(p[1] + rnd())];
  };
}

/** The near side's corners of a body (x = +hw), in outline order. */
export const nearCorners = (b: BoxBody): V3[] => [
  [b.hw, b.y[1], b.z[1]],
  [b.hw, b.y[1], b.z[0]],
  [b.hw, b.y[0], b.z[0]],
  [b.hw, b.y[0], b.z[1]],
];

/** The left view's plane coordinates of a world point: u = -z, v = y. */
export const leftUV = (X: V3): V2 => [-X[2], X[1]];
