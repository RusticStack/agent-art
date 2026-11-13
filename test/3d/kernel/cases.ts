// Shared test cases for the kernel proof: an exact part with 40 cuts, and a faceted skin.
// Positions can be jittered from an explicit seed.

import type {
  Cad,
  Frame,
  Outline,
  Vec3,
} from "../../../src/core3d/backends/cad.ts";
import { ExactPart } from "../../../src/core3d/kernel/exact.ts";
import type { Naming } from "../../../src/core3d/kernel/exact.ts";
import type { MeshLib, Vec3 as V3 } from "../../../src/core3d/backends/mesh.ts";
import { NamedSolid } from "../../../src/core3d/kernel/named-solid.ts";
import type { RegionView } from "../../../src/core3d/kernel/named-solid.ts";

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rect = (
  cx: number,
  cy: number,
  w: number,
  h: number,
  inset?: number,
): Outline => ({
  start: [cx - w / 2, cy - h / 2],
  segments: [
    { to: [cx + w / 2, cy - h / 2] },
    { to: [cx + w / 2, cy + h / 2] },
    { to: [cx - w / 2, cy + h / 2] },
    { to: [cx - w / 2, cy - h / 2] },
  ],
  ...(inset ? { inset } : {}),
});

const XY = (z: number, down = false): Frame => ({
  origin: [0, 0, z],
  xDir: [1, 0, 0],
  normal: [0, 0, down ? -1 : 1],
});

/** Side profile of a receiver-like body (metres), lines and one arc, drawn in XY. */
export const PROFILE: Outline = {
  start: [0, 0],
  segments: [
    { to: [0.3, 0] },
    { to: [0.3, 0.02] },
    { to: [0.34, 0.02] },
    { to: [0.34, 0.05] },
    { to: [0.26, 0.06] },
    { to: [0.1, 0.06] },
    { to: [0.08, 0.075] },
    { to: [0.02, 0.075], through: [0.05, 0.082] },
    { to: [0, 0.05] },
    { to: [0, 0] },
  ],
};
export const DEPTH = 0.04;

/** The recessed panel on the -Z face: floor 1.5 mm deep. */
export const PANEL = {
  cx: 0.17,
  cy: 0.045,
  w: 0.12,
  h: 0.016,
  inset: 0.002,
  depth: 0.0015,
};

export interface CaseA {
  part: ExactPart;
  cuts: number;
}

/** Case A body and 40 cuts. `seed` jitters every cut by up to +-1 mm (0 = no jitter). */
export function buildCaseA(
  cad: Cad,
  seed = 0,
  naming: Naming = "history",
): CaseA {
  const r = rng(seed);
  const j = () => (seed ? (r() - 0.5) * 0.002 : 0);
  const part = ExactPart.extrude(cad, {
    id: "body",
    outline: PROFILE,
    frame: XY(0),
    depth: DEPTH,
    naming,
  });
  let cuts = 0;
  // 12 through slots along Z
  for (let i = 0; i < 12; i++) {
    part.cut({
      id: `slot${i}`,
      outline: rect(0.05 + i * 0.018 + j(), 0.03 + j(), 0.012, 0.006),
      frame: XY(-0.01),
      depth: 0.06,
    });
    cuts++;
  }
  // 16 blind round holes from the +Z face, 2 mm deep (frame looks down: local y is -Y)
  for (let i = 0; i < 16; i++) {
    part.cut({
      id: `hole${i}`,
      outline: {
        circle: {
          center: [0.03 + i * 0.017 + j(), -(0.012 + j())],
          radius: 0.002,
        },
      },
      frame: XY(DEPTH + 0.001, true),
      depth: 0.003,
    });
    cuts++;
  }
  // 11 vents into the top face (y = 0.06), 5 mm deep; frame in the XZ plane looking down -Y
  for (let i = 0; i < 11; i++) {
    const frame: Frame = {
      origin: [0, 0.065, 0],
      xDir: [1, 0, 0],
      normal: [0, -1, 0],
    };
    // local y = normal x xDir = (0,-1,0)x(1,0,0) = (0,0,1): local y is +Z
    part.cut({
      id: `vent${i}`,
      outline: rect(0.11 + i * 0.012 + j(), 0.02 + j(), 0.008, 0.02),
      frame,
      depth: 0.01,
    });
    cuts++;
  }
  // 1 recessed panel from an inset outline on the -Z face
  part.cut({
    id: "panel",
    outline: rect(
      PANEL.cx + j(),
      PANEL.cy + j() / 2,
      PANEL.w,
      PANEL.h,
      PANEL.inset,
    ),
    frame: XY(-0.001),
    depth: 0.001 + PANEL.depth,
  });
  cuts++;
  return { part, cuts };
}

/** Blended capsules, positive inside (metres). */
export function blendedCapsules(seed = 0): (p: Vec3) => number {
  const r = rng(seed);
  const j = () => (seed ? (r() - 0.5) * 0.1 : 0);
  const smin = (a: number, b: number, k: number) => {
    const h = Math.max(k - Math.abs(a - b), 0) / k;
    return Math.min(a, b) - h * h * k * 0.25;
  };
  const capsule = (p: Vec3, a: Vec3, b: Vec3, rad: number) => {
    const pa = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
    const ba = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const h = Math.min(
      1,
      Math.max(
        0,
        (pa[0] * ba[0] + pa[1] * ba[1] + pa[2] * ba[2]) /
          (ba[0] * ba[0] + ba[1] * ba[1] + ba[2] * ba[2]),
      ),
    );
    return (
      Math.hypot(pa[0] - ba[0] * h, pa[1] - ba[1] * h, pa[2] - ba[2] * h) - rad
    );
  };
  return (p) => {
    let d = capsule(p, [-3, 0, 0], [3, 0, 0.2 + j()], 0.9);
    d = smin(d, capsule(p, [0, -3.2, -0.1], [0, 3.2, -0.1 + j()], 0.35), 0.8);
    d = smin(d, capsule(p, [1.2 + j(), 0, 0.6], [2.0, 0, 0.7], 0.55), 0.6);
    return -d;
  };
}

/** Case C: faceted skin from blended capsules (about 600 facets) with a hard box cut. */
export function caseC(
  lib: MeshLib,
  seed = 0,
  cutMin: V3 = [-3, -0.25, 0.5],
  cutMax: V3 = [-2.2, 0.25, 1.2],
) {
  const skin = NamedSolid.skin(lib, {
    op: "hull",
    inside: blendedCapsules(seed),
    min: [-4.5, -4, -1.6],
    max: [4.5, 4, 1.8],
    edge: 0.12,
    facets: 600,
  });
  const facets = skin.regions().triangles.length / 3;
  skin.subtract(NamedSolid.box(lib, "intake", cutMin, cutMax, "cut"));
  return { skin, facets, cutMin, cutMax };
}

/** True when every triangle of the region lies in one of the box's six planes. */
export function cutIsPlanar(
  view: RegionView,
  prefix: string,
  min: V3,
  max: V3,
): boolean {
  for (let t = 0; t < view.regionOfTriangle.length; t++) {
    if (!view.names[view.regionOfTriangle[t]]?.startsWith(prefix)) continue;
    const v = [0, 1, 2].map((k) => view.triangles[t * 3 + k]);
    const onPlane = [0, 1, 2].some((axis) =>
      [min[axis], max[axis]].some((c) =>
        v.every((i) => Math.abs(view.positions[i * 3 + axis] - c) < 1e-5),
      ),
    );
    if (!onPlane) return false;
  }
  return true;
}
