// Named mesh solid: a closed mesh in the mesh library where every triangle belongs to a
// named region. Names live in a table keyed by (original solid id, face id); the library
// carries both through booleans, so names survive cuts.

import type { MeshLib, SolidRef, Vec3 } from "../backends/mesh.ts";
import type { ExactPart } from "./exact.ts";
import { nameText } from "./exact.ts";

export interface RegionView {
  /** Region names, index = region number. */
  names: string[];
  /** Per triangle: region number, -1 when its (original, face) pair has no name. */
  regionOfTriangle: Int32Array;
  positions: Float64Array;
  triangles: Uint32Array;
}

const BOX_SIDES = [
  "side.-x",
  "side.+x",
  "side.-y",
  "side.+y",
  "side.-z",
  "side.+z",
];

export class NamedSolid {
  readonly lib: MeshLib;
  solid: SolidRef;
  /** `${originalID}:${faceID}` -> region name */
  readonly table: Map<string, string>;

  private constructor(
    lib: MeshLib,
    solid: SolidRef,
    table: Map<string, string>,
  ) {
    this.lib = lib;
    this.solid = solid;
    this.table = table;
  }

  /** Mesh an exact part into the mesh library, one region per named face. `tolerance` in metres. */
  static fromExact(
    lib: MeshLib,
    part: ExactPart,
    tolerance: number,
    angularTolerance = 0.3,
  ): NamedSolid {
    const m = part.cad.mesh(part.shape, tolerance, angularTolerance);
    const faceID = new Uint32Array(m.faceOfTriangle.length);
    for (let i = 0; i < faceID.length; i++)
      faceID[i] = m.faceOfTriangle[i] < 0 ? 0xffffffff : m.faceOfTriangle[i];
    const solid = lib.solid(m.positions, m.triangles, faceID);
    const id = lib.originalID(solid);
    const table = new Map<string, string>();
    part.faces.forEach((f, i) => {
      if (f.name) table.set(`${id}:${i}`, nameText(f.name));
    });
    return new NamedSolid(lib, solid, table);
  }

  /** A box; its sides are named `<op>:side.<axis>`, or all `<op>:<oneRole>` when given. */
  static box(
    lib: MeshLib,
    op: string,
    min: Vec3,
    max: Vec3,
    oneRole?: string,
  ): NamedSolid {
    const solid = lib.box(min, max);
    const id = lib.originalID(solid);
    return new NamedSolid(
      lib,
      solid,
      new Map(BOX_SIDES.map((s, i) => [`${id}:${i}`, `${op}:${oneRole ?? s}`])),
    );
  }

  /**
   * A faceted skin: a smooth closed body from a distance field (positive inside), sampled on a
   * grid of `edge` metres, reduced to about `facets` triangles. One region `<op>:skin`.
   */
  static skin(
    lib: MeshLib,
    args: {
      op: string;
      inside: (p: Vec3) => number;
      min: Vec3;
      max: Vec3;
      edge: number;
      facets: number;
      maxError?: number;
    },
  ): NamedSolid {
    const fine = lib.data(
      lib.levelSet(args.inside, args.min, args.max, args.edge),
    );
    const reduced = lib.simplify(
      fine.positions,
      fine.triangles,
      args.facets,
      args.maxError ?? 0.05,
    );
    // drop unused vertices so the solid holds only what the facets use
    const map = new Map<number, number>();
    const pos: number[] = [];
    const tris = new Uint32Array(reduced.length);
    for (let i = 0; i < reduced.length; i++) {
      let k = map.get(reduced[i]);
      if (k === undefined) {
        k = pos.length / 3;
        map.set(reduced[i], k);
        pos.push(
          fine.positions[reduced[i] * 3],
          fine.positions[reduced[i] * 3 + 1],
          fine.positions[reduced[i] * 3 + 2],
        );
      }
      tris[i] = k;
    }
    const solid = lib.solid(pos, tris, new Uint32Array(tris.length / 3));
    const id = lib.originalID(solid);
    return new NamedSolid(
      lib,
      solid,
      new Map([[`${id}:0`, `${args.op}:skin`]]),
    );
  }

  /** Remove `tool` from this solid. Old names stay on what is left; the tool's faces keep its names. */
  subtract(tool: NamedSolid): this {
    this.solid = this.lib.subtract(this.solid, tool.solid);
    for (const [k, v] of tool.table) this.table.set(k, v);
    return this;
  }

  get status(): string {
    return this.lib.status(this.solid);
  }

  regions(): RegionView {
    const d = this.lib.data(this.solid);
    const names: string[] = [];
    const numberOf = new Map<string, number>();
    const regionOfTriangle = new Int32Array(d.faceID.length);
    for (let t = 0; t < d.faceID.length; t++) {
      const name = this.table.get(`${d.originalID[t]}:${d.faceID[t]}`);
      if (name === undefined) {
        regionOfTriangle[t] = -1;
        continue;
      }
      let n = numberOf.get(name);
      if (n === undefined) {
        n = names.length;
        names.push(name);
        numberOf.set(name, n);
      }
      regionOfTriangle[t] = n;
    }
    return {
      names,
      regionOfTriangle,
      positions: d.positions,
      triangles: d.triangles,
    };
  }
}

/**
 * Our own closed check, independent of the library: every directed edge appears once and
 * its reverse appears once (each edge shared by exactly two triangles with opposite winding).
 */
export function isClosed(triangles: ArrayLike<number>): boolean {
  const directed = new Map<string, number>();
  for (let t = 0; t < triangles.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = triangles[t + k];
      const b = triangles[t + ((k + 1) % 3)];
      if (a === b) return false;
      const key = `${a}>${b}`;
      directed.set(key, (directed.get(key) ?? 0) + 1);
    }
  }
  for (const [key, count] of directed) {
    if (count !== 1) return false;
    const [a, b] = key.split(">");
    if (directed.get(`${b}>${a}`) !== 1) return false;
  }
  return true;
}
