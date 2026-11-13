// Queries and measures on a RegionMesh, all in metres: bounds, volume, area per region,
// slice at a plane, projected outline along an axis, ray cast, smallest gap between two
// solids, curvature per region, the neighbours of a region.

import type { MeshLib } from "../../backends/mesh.ts";
import type { RegionMesh, Vec3 } from "./types.ts";
import { triNormal } from "./types.ts";
import { toSolid } from "./solid.ts";
import { weldMap } from "./validity.ts";

export function bounds(m: RegionMesh): { min: Vec3; max: Vec3; size: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.positions.length; i += 3)
    for (let a = 0; a < 3; a++) {
      min[a] = Math.min(min[a], m.positions[i + a]);
      max[a] = Math.max(max[a], m.positions[i + a]);
    }
  return { min, max, size: [0, 1, 2].map((a) => max[a] - min[a]) as Vec3 };
}

/** Enclosed volume, m³ (positive for outward winding). */
export function meshVolume(m: RegionMesh): number {
  const P = m.positions;
  let v = 0;
  for (let t = 0; t < m.triangles.length; t += 3) {
    const [a, b, c] = [
      m.triangles[t] * 3,
      m.triangles[t + 1] * 3,
      m.triangles[t + 2] * 3,
    ];
    v +=
      P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) -
      P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) +
      P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
  }
  return v / 6;
}

/** Surface area per region name, m². */
export function areaByRegion(m: RegionMesh): Record<string, number> {
  const out: Record<string, number> = {};
  for (let t = 0; t < m.region.length; t++) {
    const name = m.regions[m.region[t]].name;
    out[name] = (out[name] ?? 0) + Math.hypot(...triNormal(m, t)) / 2;
  }
  return out;
}

/** Orthonormal frame with `n` as the third axis; `u` and `v` lie in the plane. */
export function planeFrame(normal: Vec3): { u: Vec3; v: Vec3; n: Vec3 } {
  const l = Math.hypot(...normal);
  const n = normal.map((x) => x / l) as Vec3;
  // v is world up (+Y) projected into the plane, or -Z when looking along Y
  const up: Vec3 = Math.abs(n[1]) > 0.9 ? [0, 0, n[1] > 0 ? -1 : 1] : [0, 1, 0];
  const d = up[0] * n[0] + up[1] * n[1] + up[2] * n[2];
  const vRaw = [up[0] - d * n[0], up[1] - d * n[1], up[2] - d * n[2]];
  const vl = Math.hypot(...vRaw);
  const v = vRaw.map((x) => x / vl) as Vec3;
  const u: Vec3 = [
    v[1] * n[2] - v[2] * n[1],
    v[2] * n[0] - v[0] * n[2],
    v[0] * n[1] - v[1] * n[0],
  ];
  return { u, v, n };
}

function frameMatrix({ u, v, n }: { u: Vec3; v: Vec3; n: Vec3 }): number[] {
  return [
    u[0],
    v[0],
    n[0],
    0,
    u[1],
    v[1],
    n[1],
    0,
    u[2],
    v[2],
    n[2],
    0,
    0,
    0,
    0,
    1,
  ];
}

/** Outline of the cut by the plane dot(normal, p) = offset: closed loops of 3D points, metres. */
export function sliceAt(
  lib: MeshLib,
  m: RegionMesh,
  normal: Vec3,
  offset: number,
): Vec3[][] {
  const f = planeFrame(normal);
  const l = Math.hypot(...normal);
  const s = lib.transform(toSolid(lib, m).solid, frameMatrix(f));
  const d = offset / l;
  return lib
    .slice(s, d)
    .map((loop) =>
      loop.map(
        ([x, y]) =>
          [0, 1, 2].map((a) => x * f.u[a] + y * f.v[a] + d * f.n[a]) as Vec3,
      ),
    );
}

/**
 * Shadow of the mesh seen along `axis` (from the +axis side looking back is the same shape):
 * loops of [u, v] in metres, with the plane axes `u` and `v` (v is up when it can be).
 */
export function outlineAlong(
  lib: MeshLib,
  m: RegionMesh,
  axis: Vec3,
): { loops: [number, number][][]; u: Vec3; v: Vec3 } {
  const f = planeFrame(axis);
  const s = lib.transform(toSolid(lib, m).solid, frameMatrix(f));
  return { loops: lib.project(s), u: f.u, v: f.v };
}

export interface Hit {
  region: string;
  distance: number;
  position: Vec3;
  normal: Vec3;
}

/**
 * Every hit of the segment from `origin` to `end`, nearest first; distance in metres from
 * `origin`, unit outward normal. Our own test per triangle (the library's hit ids are not our
 * regions), so it also works on meshes that are not closed.
 */
export function rayCast(m: RegionMesh, origin: Vec3, end: Vec3): Hit[] {
  const d = [end[0] - origin[0], end[1] - origin[1], end[2] - origin[2]];
  const len = Math.hypot(d[0], d[1], d[2]);
  const P = m.positions;
  const hits: Hit[] = [];
  for (let t = 0; t < m.region.length; t++) {
    const [a, b, c] = [0, 1, 2].map((k) => m.triangles[t * 3 + k] * 3);
    const e1 = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]];
    const e2 = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    const h = [
      d[1] * e2[2] - d[2] * e2[1],
      d[2] * e2[0] - d[0] * e2[2],
      d[0] * e2[1] - d[1] * e2[0],
    ];
    const det = e1[0] * h[0] + e1[1] * h[1] + e1[2] * h[2];
    if (Math.abs(det) < 1e-20) continue;
    const s = [origin[0] - P[a], origin[1] - P[a + 1], origin[2] - P[a + 2]];
    const u = (s[0] * h[0] + s[1] * h[1] + s[2] * h[2]) / det;
    if (u < 0 || u > 1) continue;
    const q = [
      s[1] * e1[2] - s[2] * e1[1],
      s[2] * e1[0] - s[0] * e1[2],
      s[0] * e1[1] - s[1] * e1[0],
    ];
    const v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) / det;
    if (v < 0 || u + v > 1) continue;
    const f = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) / det;
    if (f < 0 || f > 1) continue;
    const n = triNormal(m, t);
    const nl = Math.hypot(...n);
    hits.push({
      region: m.regions[m.region[t]].name,
      distance: f * len,
      position: [
        origin[0] + d[0] * f,
        origin[1] + d[1] * f,
        origin[2] + d[2] * f,
      ],
      normal: n.map((x) => x / nl) as Vec3,
    });
  }
  // a hit on a shared edge is found twice: keep one per distance
  hits.sort((x, y) => x.distance - y.distance);
  return hits.filter(
    (h, i) => i === 0 || h.distance - hits[i - 1].distance > 1e-9,
  );
}

/** Smallest distance between two solids, metres; `searchLength` when they are farther apart. */
export function gap(
  lib: MeshLib,
  a: RegionMesh,
  b: RegionMesh,
  searchLength = 1,
): number {
  return lib.minGap(toSolid(lib, a).solid, toSolid(lib, b).solid, searchLength);
}

export interface RegionCurvature {
  name: string;
  /** Area-weighted mean curvature, 1/m (positive where convex). */
  mean: number;
  /** Area-weighted Gaussian curvature, 1/m². */
  gaussian: number;
  /** Largest absolute mean curvature of a facet in the region, 1/m. */
  peak: number;
}

export function curvatureByRegion(
  lib: MeshLib,
  m: RegionMesh,
): RegionCurvature[] {
  const c = lib.curvature(toSolid(lib, m).solid);
  // the library may reorder triangles: area comes from its order, region from its face id
  const R = m.regions.length;
  const sum = new Float64Array(R);
  const gsum = new Float64Array(R);
  const peak = new Float64Array(R);
  const n = new Float64Array(R);
  for (let t = 0; t < c.mean.length; t++) {
    const r = c.faceID[t];
    if (r >= R) continue;
    sum[r] += c.mean[t];
    gsum[r] += c.gaussian[t];
    peak[r] = Math.max(peak[r], Math.abs(c.mean[t]));
    n[r]++;
  }
  return m.regions.map((reg, r) => ({
    name: reg.name,
    mean: n[r] ? sum[r] / n[r] : 0,
    gaussian: n[r] ? gsum[r] / n[r] : 0,
    peak: peak[r],
  }));
}

/** Regions sharing at least one edge with the named region. */
export function neighbours(m: RegionMesh, name: string): string[] {
  const target = m.regions.findIndex((r) => r.name === name);
  if (target < 0)
    throw new Error(
      `neighbours: no region "${name}". Regions: ${m.regions.map((r) => r.name).join(", ")}.`,
    );
  const weld = weldMap(m);
  const edgeRegions = new Map<string, Set<number>>();
  for (let t = 0; t < m.region.length; t++)
    for (let k = 0; k < 3; k++) {
      const a = weld[m.triangles[t * 3 + k]];
      const b = weld[m.triangles[t * 3 + ((k + 1) % 3)]];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      let s = edgeRegions.get(key);
      if (!s) edgeRegions.set(key, (s = new Set()));
      s.add(m.region[t]);
    }
  const out = new Set<number>();
  for (const s of edgeRegions.values())
    if (s.has(target)) for (const r of s) if (r !== target) out.add(r);
  return [...out].map((r) => m.regions[r].name).sort();
}
