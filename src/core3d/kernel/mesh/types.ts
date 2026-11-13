// The mesh type of the toolset. Every mesh in the 3D layers is a RegionMesh: positions in
// metres, triangles, a region per triangle (its name and the operation that made it), hard
// edges, an optional tone per facet and, once frozen, a stable id per vertex.
// Conversions to and from the mesh library's own form live in `solid.ts` and the backend.

import type { Vec3 } from "../../backends/mesh.ts";
import type { ValidityReport } from "./validity.ts";

export type { Vec3 };

/** A named region. `name` is `<op>:<role>`; `op` is the id of the operation that made it. */
export interface Region {
  name: string;
  op: string;
}

export interface Frozen {
  /** Per vertex: its stable id. Ids are never reused within one mesh. */
  ids: Uint32Array;
  nextId: number;
}

export interface RegionMesh {
  /** x, y, z per vertex, metres. */
  positions: Float64Array;
  /** Three vertex indices per triangle, counter-clockwise seen from outside. */
  triangles: Uint32Array;
  /** Per triangle: index into `regions`. */
  region: Uint32Array;
  regions: Region[];
  /** Pairs of vertex indices: edges kept sharp (never smoothed, never collapsed by faceting). */
  hardEdges: Uint32Array;
  /** Optional tone per facet, 0..1 (faceting sets it). */
  tone?: Float32Array;
  /** Set by `freeze`; then connectivity never changes. */
  frozen?: Frozen;
  /** The validity report of the operation that made this mesh. */
  check?: ValidityReport;
}

export const triCount = (m: RegionMesh): number => m.triangles.length / 3;
export const vertCount = (m: RegionMesh): number => m.positions.length / 3;

/** The operation id of a region name `<op>:<role>`. */
export const opOfName = (name: string): string => {
  const i = name.indexOf(":");
  return i < 0 ? name : name.slice(0, i);
};

/** Builds a mesh from plain arrays. `regionNames[r]` names region r; its op is the name's prefix. */
export function makeMesh(args: {
  positions: ArrayLike<number>;
  triangles: ArrayLike<number>;
  region?: ArrayLike<number>;
  regionNames?: string[];
  hardEdges?: ArrayLike<number>;
}): RegionMesh {
  const names = args.regionNames ?? ["mesh:all"];
  const t = args.triangles.length / 3;
  return {
    positions: Float64Array.from(args.positions),
    triangles: Uint32Array.from(args.triangles),
    region: args.region
      ? Uint32Array.from(args.region)
      : new Uint32Array(t).fill(0),
    regions: names.map((name) => ({ name, op: opOfName(name) })),
    hardEdges: Uint32Array.from(args.hardEdges ?? []),
  };
}

export function point(m: RegionMesh, v: number): Vec3 {
  return [m.positions[v * 3], m.positions[v * 3 + 1], m.positions[v * 3 + 2]];
}

export function centroid(m: RegionMesh, t: number): Vec3 {
  const c: Vec3 = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const v = m.triangles[t * 3 + k];
    for (let a = 0; a < 3; a++) c[a] += m.positions[v * 3 + a] / 3;
  }
  return c;
}

/** Unnormalised normal (length = twice the area). */
export function triNormal(m: RegionMesh, t: number): Vec3 {
  const [a, b, c] = [0, 1, 2].map((k) => point(m, m.triangles[t * 3 + k]));
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  return [
    u[1] * w[2] - u[2] * w[1],
    u[2] * w[0] - u[0] * w[2],
    u[0] * w[1] - u[1] * w[0],
  ];
}

export const round3 = (v: Vec3): Vec3 =>
  v.map((x) => Math.round(x * 1000) / 1000) as Vec3;

/** Drops unused regions and renumbers (order of first use). */
export function compactRegions(m: RegionMesh): RegionMesh {
  const byName = new Map<string, number>();
  const regions: Region[] = [];
  const region = new Uint32Array(m.region.length);
  for (let t = 0; t < m.region.length; t++) {
    const r = m.regions[m.region[t]];
    let n = byName.get(r.name);
    if (n === undefined) {
      n = regions.length;
      byName.set(r.name, n);
      regions.push(r);
    }
    region[t] = n;
  }
  return { ...m, region, regions };
}

/** Saved form (plain JSON). */
export interface MeshJSON {
  positions: number[];
  triangles: number[];
  region: number[];
  regions: Region[];
  hardEdges: number[];
  tone?: number[];
  frozen?: { ids: number[]; nextId: number };
}

export function meshToJSON(m: RegionMesh): MeshJSON {
  return {
    positions: Array.from(m.positions),
    triangles: Array.from(m.triangles),
    region: Array.from(m.region),
    regions: m.regions.map((r) => ({ ...r })),
    hardEdges: Array.from(m.hardEdges),
    ...(m.tone ? { tone: Array.from(m.tone) } : {}),
    ...(m.frozen
      ? { frozen: { ids: Array.from(m.frozen.ids), nextId: m.frozen.nextId } }
      : {}),
  };
}

export function meshFromJSON(j: MeshJSON): RegionMesh {
  return {
    positions: Float64Array.from(j.positions),
    triangles: Uint32Array.from(j.triangles),
    region: Uint32Array.from(j.region),
    regions: j.regions.map((r) => ({ ...r })),
    hardEdges: Uint32Array.from(j.hardEdges),
    ...(j.tone ? { tone: Float32Array.from(j.tone) } : {}),
    ...(j.frozen
      ? {
          frozen: {
            ids: Uint32Array.from(j.frozen.ids),
            nextId: j.frozen.nextId,
          },
        }
      : {}),
  };
}

/** Colour per region (golden-ratio hues) or per facet tone, for the look service. */
export function lookMesh(
  m: RegionMesh,
  by: "region" | "tone" = "region",
): { positions: Float32Array; indices: Uint32Array; faceColors: Float32Array } {
  const colours = m.regions.map((_, i) => hsl((i * 0.61803398875) % 1));
  const fc = new Float32Array(m.region.length * 3);
  for (let t = 0; t < m.region.length; t++) {
    const c = colours[m.region[t]];
    const k = by === "tone" && m.tone ? 0.55 + 0.45 * m.tone[t] : 1;
    for (let a = 0; a < 3; a++) fc[t * 3 + a] = c[a] * k;
  }
  return {
    positions: Float32Array.from(m.positions),
    indices: Uint32Array.from(m.triangles),
    faceColors: fc,
  };
}

function hsl(h: number): Vec3 {
  const s = 0.6;
  const l = 0.6;
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0), f(8), f(4)];
}
