// Solids from a distance field: capsules, spheres, ellipsoids, boxes (rounded or sharp),
// blended with a stated smoothness, sampled at a stated resolution, all in metres.
// Each triangle's region is the primitive nearest to it: `<op>:<primitive name>`.

import type { MeshLib } from "../../backends/mesh.ts";
import type { RegionMesh, Vec3 } from "./types.ts";
import { centroid, compactRegions } from "./types.ts";
import { afterOp, cleanData } from "./solid.ts";

export type Primitive =
  | { kind: "sphere"; name: string; center: Vec3; radius: number }
  | { kind: "capsule"; name: string; a: Vec3; b: Vec3; radius: number }
  | { kind: "ellipsoid"; name: string; center: Vec3; radii: Vec3 }
  | {
      kind: "box";
      name: string;
      center: Vec3;
      size: Vec3;
      /** Edge rounding radius (0 = sharp). */
      rounding?: number;
    };

export interface FieldSolidArgs {
  op: string;
  primitives: Primitive[];
  /** Blend width in metres (0 = plain union). */
  smoothness: number;
  /** Grid step in metres. */
  resolution: number;
}

/** Signed distance (negative inside), metres. */
export function primitiveDistance(p: Vec3, s: Primitive): number {
  switch (s.kind) {
    case "sphere":
      return (
        Math.hypot(p[0] - s.center[0], p[1] - s.center[1], p[2] - s.center[2]) -
        s.radius
      );
    case "capsule": {
      const pa = [p[0] - s.a[0], p[1] - s.a[1], p[2] - s.a[2]];
      const ba = [s.b[0] - s.a[0], s.b[1] - s.a[1], s.b[2] - s.a[2]];
      const bb = ba[0] * ba[0] + ba[1] * ba[1] + ba[2] * ba[2];
      const h =
        bb > 0
          ? Math.min(
              1,
              Math.max(0, (pa[0] * ba[0] + pa[1] * ba[1] + pa[2] * ba[2]) / bb),
            )
          : 0;
      return (
        Math.hypot(pa[0] - ba[0] * h, pa[1] - ba[1] * h, pa[2] - ba[2] * h) -
        s.radius
      );
    }
    case "ellipsoid": {
      const q = [0, 1, 2].map((a) => (p[a] - s.center[a]) / s.radii[a]);
      const q2 = [0, 1, 2].map(
        (a) => (p[a] - s.center[a]) / (s.radii[a] * s.radii[a]),
      );
      const k0 = Math.hypot(q[0], q[1], q[2]);
      const k1 = Math.hypot(q2[0], q2[1], q2[2]);
      return k1 > 0 ? (k0 * (k0 - 1)) / k1 : -Math.min(...s.radii);
    }
    case "box": {
      const r = Math.min(s.rounding ?? 0, ...s.size.map((x) => x / 2));
      const q = [0, 1, 2].map(
        (a) => Math.abs(p[a] - s.center[a]) - s.size[a] / 2 + r,
      );
      const out = Math.hypot(
        Math.max(q[0], 0),
        Math.max(q[1], 0),
        Math.max(q[2], 0),
      );
      return out + Math.min(Math.max(q[0], q[1], q[2]), 0) - r;
    }
  }
}

function primitiveBounds(s: Primitive): [Vec3, Vec3] {
  switch (s.kind) {
    case "sphere":
      return [
        s.center.map((c) => c - s.radius) as Vec3,
        s.center.map((c) => c + s.radius) as Vec3,
      ];
    case "capsule":
      return [
        [0, 1, 2].map((a) => Math.min(s.a[a], s.b[a]) - s.radius) as Vec3,
        [0, 1, 2].map((a) => Math.max(s.a[a], s.b[a]) + s.radius) as Vec3,
      ];
    case "ellipsoid":
      return [
        [0, 1, 2].map((a) => s.center[a] - s.radii[a]) as Vec3,
        [0, 1, 2].map((a) => s.center[a] + s.radii[a]) as Vec3,
      ];
    case "box":
      return [
        [0, 1, 2].map((a) => s.center[a] - s.size[a] / 2) as Vec3,
        [0, 1, 2].map((a) => s.center[a] + s.size[a] / 2) as Vec3,
      ];
  }
}

/** Polynomial smooth minimum: blends over a width of `k` metres. */
export function smoothMin(a: number, b: number, k: number): number {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/** The blended field (signed distance, negative inside). */
export function blendedDistance(args: FieldSolidArgs): (p: Vec3) => number {
  return (p) => {
    let d = Infinity;
    for (const s of args.primitives) {
      const e = primitiveDistance(p, s);
      d = d === Infinity ? e : smoothMin(d, e, args.smoothness);
    }
    return d;
  };
}

export function fieldSolid(lib: MeshLib, args: FieldSolidArgs): RegionMesh {
  if (!args.primitives.length)
    throw new Error("field solid: give at least one primitive.");
  if (!(args.resolution > 0))
    throw new Error(
      "field solid: resolution must be above 0 m, for example 0.02.",
    );
  const names = new Set<string>();
  for (const s of args.primitives) {
    if (names.has(s.name))
      throw new Error(
        `field solid: primitive name "${s.name}" is used twice; names must be unique.`,
      );
    names.add(s.name);
  }
  const lo: Vec3 = [Infinity, Infinity, Infinity];
  const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const s of args.primitives) {
    const [a, b] = primitiveBounds(s);
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], a[k]);
      hi[k] = Math.max(hi[k], b[k]);
    }
  }
  const pad = args.smoothness + 2 * args.resolution;
  const min = lo.map((x) => x - pad) as Vec3;
  const max = hi.map((x) => x + pad) as Vec3;
  const dist = blendedDistance(args);
  const d = cleanData(
    lib.data(lib.levelSet((p) => -dist(p), min, max, args.resolution)),
  );
  const T = d.triangles.length / 3;
  const m: RegionMesh = {
    positions: d.positions,
    triangles: d.triangles,
    region: new Uint32Array(T),
    regions: args.primitives.map((s) => ({
      name: `${args.op}:${s.name}`,
      op: args.op,
    })),
    hardEdges: new Uint32Array(0),
  };
  for (let t = 0; t < T; t++) {
    const c = centroid(m, t);
    let best = 0;
    let bd = Infinity;
    args.primitives.forEach((s, i) => {
      const e = primitiveDistance(c, s);
      if (e < bd) {
        bd = e;
        best = i;
      }
    });
    m.region[t] = best;
  }
  return afterOp(compactRegions(m));
}
