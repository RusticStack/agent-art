// Mirror: a mirrored copy, and a symmetric join over a plane.
//
// THE SIDE RULE (stated once, used everywhere): a region's side is the last dot-separated part
// of its role when that part is `left` or `right` (`wing:skin.left`). Mirroring swaps it. A
// region without a side that lies wholly on one side of the mirror plane gets one when it is
// mirrored: the positive side of the plane normal is `left` (with the default plane X = 0, +X
// is the asset's left), the other is `right`. A region touching or crossing the plane keeps
// its name on both halves and joins up with its mirror image.

import type { MeshLib } from "../../backends/mesh.ts";
import type { Region, RegionMesh, Vec3 } from "./types.ts";
import { afterOp } from "./solid.ts";
import { combine } from "./solid.ts";
import { checkMesh } from "./validity.ts";

export interface Plane {
  /** Plane normal (need not be unit length). Default [1, 0, 0]. */
  normal?: Vec3;
  /** dot(unit normal, p) = offset, metres. Default 0. */
  offset?: number;
}

const SIDE_EPS = 1e-6;

export function sideOf(name: string): "left" | "right" | null {
  const last = name.slice(name.lastIndexOf(".") + 1);
  return last === "left" || last === "right" ? last : null;
}

export function swapSide(name: string): string {
  const s = sideOf(name);
  if (!s) return name;
  return (
    name.slice(0, name.length - s.length) + (s === "left" ? "right" : "left")
  );
}

const withSide = (name: string, side: "left" | "right") => `${name}.${side}`;

function unit(p?: Plane): { n: Vec3; d: number } {
  const n0 = p?.normal ?? [1, 0, 0];
  const l = Math.hypot(...n0);
  return { n: n0.map((x) => x / l) as Vec3, d: p?.offset ?? 0 };
}

/** Per region: which side of the plane it lies on wholly, or null when it touches or crosses it. */
function regionSides(
  m: RegionMesh,
  n: Vec3,
  d: number,
): ("left" | "right" | null)[] {
  const lo = new Float64Array(m.regions.length).fill(Infinity);
  const hi = new Float64Array(m.regions.length).fill(-Infinity);
  for (let t = 0; t < m.region.length; t++)
    for (let k = 0; k < 3; k++) {
      const v = m.triangles[t * 3 + k];
      const s =
        m.positions[v * 3] * n[0] +
        m.positions[v * 3 + 1] * n[1] +
        m.positions[v * 3 + 2] * n[2] -
        d;
      const r = m.region[t];
      lo[r] = Math.min(lo[r], s);
      hi[r] = Math.max(hi[r], s);
    }
  return m.regions.map((_, r) =>
    lo[r] > SIDE_EPS ? "left" : hi[r] < -SIDE_EPS ? "right" : null,
  );
}

/**
 * Names for the original's regions and the copy's, by the side rule. Returns
 * [original names, mirrored names].
 */
function sidedNames(m: RegionMesh, n: Vec3, d: number): [Region[], Region[]] {
  const sides = regionSides(m, n, d);
  const orig: Region[] = [];
  const copy: Region[] = [];
  m.regions.forEach((r, i) => {
    if (sideOf(r.name)) {
      orig.push({ ...r });
      copy.push({ ...r, name: swapSide(r.name) });
    } else if (sides[i]) {
      const s = sides[i]!;
      orig.push({ ...r, name: withSide(r.name, s) });
      copy.push({
        ...r,
        name: withSide(r.name, s === "left" ? "right" : "left"),
      });
    } else {
      orig.push({ ...r });
      copy.push({ ...r });
    }
  });
  return [orig, copy];
}

function reflect(
  m: RegionMesh,
  n: Vec3,
  d: number,
  regions: Region[],
): RegionMesh {
  const P = new Float64Array(m.positions.length);
  for (let i = 0; i < P.length; i += 3) {
    const s =
      m.positions[i] * n[0] +
      m.positions[i + 1] * n[1] +
      m.positions[i + 2] * n[2] -
      d;
    for (let a = 0; a < 3; a++) P[i + a] = m.positions[i + a] - 2 * s * n[a];
  }
  // reflection turns the winding inside out: swap two corners per triangle
  const tri = new Uint32Array(m.triangles.length);
  for (let t = 0; t < tri.length; t += 3) {
    tri[t] = m.triangles[t];
    tri[t + 1] = m.triangles[t + 2];
    tri[t + 2] = m.triangles[t + 1];
  }
  return {
    positions: P,
    triangles: tri,
    region: Uint32Array.from(m.region),
    regions,
    hardEdges: Uint32Array.from(m.hardEdges),
    ...(m.tone ? { tone: Float32Array.from(m.tone) } : {}),
    // connectivity is unchanged, so a frozen mesh keeps its vertex ids
    ...(m.frozen
      ? {
          frozen: {
            ids: Uint32Array.from(m.frozen.ids),
            nextId: m.frozen.nextId,
          },
        }
      : {}),
  };
}

/** A mirrored copy over the plane (default X = 0), region sides swapped or assigned by the side rule. */
export function mirrorCopy(m: RegionMesh, plane?: Plane): RegionMesh {
  const { n, d } = unit(plane);
  const [, copy] = sidedNames(m, n, d);
  return afterOp(reflect(m, n, d, copy));
}

/**
 * Symmetric join: the mesh and its mirror image as one solid (a union). Regions wholly on one
 * side get `.left` / `.right` by the side rule; regions on the plane merge with their image.
 */
export function mirrorJoin(
  lib: MeshLib,
  m: RegionMesh,
  op: string,
  plane?: Plane,
): RegionMesh {
  const { n, d } = unit(plane);
  const [orig, copy] = sidedNames(m, n, d);
  const a: RegionMesh = { ...m, regions: orig };
  // a part off the plane joins its image as two pieces: allowed
  const pieces = checkMesh(m, { skipSelfIntersection: true }).pieces;
  return combine(lib, "union", a, reflect(m, n, d, copy), op, {
    pieces: pieces * 2,
  });
}
