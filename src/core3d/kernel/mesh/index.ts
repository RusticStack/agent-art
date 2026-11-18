// The mesh kernel: one entry point over the mesh library for every later layer.
// Every operation returns a RegionMesh with its validity report on `check`.

import { loadMesh } from "../../backends/mesh.ts";
import type { BooleanKind, MeshLib } from "../../backends/mesh.ts";
import type { ExactPart } from "../exact.ts";
import type { RegionMesh, Vec3 } from "./types.ts";
import * as solid from "./solid.ts";
import * as field from "./field.ts";
import * as facetMod from "./facet.ts";
import * as query from "./query.ts";
import * as mirror from "./mirror.ts";
import * as make from "./make.ts";
import type { CheckOptions, ValidityReport } from "./validity.ts";
import { checkMesh } from "./validity.ts";

export type * from "./types.ts";
export {
  meshToJSON,
  meshFromJSON,
  lookMesh,
  makeMesh,
  compactRegions,
} from "./types.ts";
export type {
  Fault,
  FaultKind,
  ValidityReport,
  CheckOptions,
} from "./validity.ts";
export type { Primitive, FieldSolidArgs } from "./field.ts";
export type {
  FacetOptions,
  FacetStats,
  FacetMethod,
  QuadricFacetOptions,
  SeededFacetOptions,
} from "./facet.ts";
export type {
  SeededOptions,
  SeededReport,
  SizeSpec,
  AxisSpec,
  FacetSpec,
  TubeNote,
  CapNote,
} from "./seeded.ts";
export { seededFacet } from "./seeded.ts";
export type { Plane } from "./mirror.ts";
export type { Hit, RegionCurvature } from "./query.ts";
export { FrozenMeshError } from "./solid.ts";
export { freeze, moveVertices, transform, vertexOfId } from "./frozen.ts";
export { sideOf, swapSide, mirrorCopy } from "./mirror.ts";
export { bounds, meshVolume, areaByRegion, neighbours } from "./query.ts";
export { box } from "./make.ts";
export { checkMesh };

/** Every method frees the library solids it made before it returns (its result is plain data). */
export class MeshKernel {
  readonly lib: MeshLib;
  constructor(lib: MeshLib) {
    this.lib = lib;
  }
  static async load(
    options: { importer?: (name: string) => Promise<any> } = {},
  ): Promise<MeshKernel> {
    return new MeshKernel(await loadMesh(options));
  }

  fromExact(
    part: ExactPart,
    tolerance: number,
    angularTolerance?: number,
  ): RegionMesh {
    return make.fromExact(part, tolerance, angularTolerance);
  }
  box(op: string, min: Vec3, max: Vec3, role?: string): RegionMesh {
    return make.box(op, min, max, role);
  }
  field(args: field.FieldSolidArgs): RegionMesh {
    using _scope = this.lib.scope();
    return field.fieldSolid(this.lib, args);
  }

  union(a: RegionMesh, b: RegionMesh, op: string): RegionMesh {
    using _scope = this.lib.scope();
    return solid.combine(this.lib, "union", a, b, op);
  }
  difference(a: RegionMesh, b: RegionMesh, op: string): RegionMesh {
    using _scope = this.lib.scope();
    return solid.combine(this.lib, "difference", a, b, op);
  }
  intersection(a: RegionMesh, b: RegionMesh, op: string): RegionMesh {
    using _scope = this.lib.scope();
    return solid.combine(this.lib, "intersection", a, b, op);
  }
  /** Batch: union / intersection of all, or the first minus all the others, in one call. */
  combineMany(
    kind: BooleanKind,
    meshes: RegionMesh[],
    op: string,
    check?: CheckOptions,
  ): RegionMesh {
    using _scope = this.lib.scope();
    return solid.combineMany(this.lib, kind, meshes, op, check);
  }
  hull(meshes: RegionMesh[], op: string): RegionMesh {
    using _scope = this.lib.scope();
    return solid.hull(this.lib, meshes, op);
  }
  split(
    m: RegionMesh,
    normal: Vec3,
    offset: number,
    op: string,
  ): [RegionMesh | null, RegionMesh | null] {
    using _scope = this.lib.scope();
    return solid.splitByPlane(this.lib, m, normal, offset, op);
  }
  pieces(m: RegionMesh): RegionMesh[] {
    using _scope = this.lib.scope();
    return solid.pieces(this.lib, m);
  }

  facet(
    m: RegionMesh,
    opts: facetMod.FacetOptions,
  ): { mesh: RegionMesh; stats: facetMod.FacetStats } {
    using _scope = this.lib.scope();
    return facetMod.facet(this.lib, m, opts);
  }

  mirrorCopy(m: RegionMesh, plane?: mirror.Plane): RegionMesh {
    return mirror.mirrorCopy(m, plane);
  }
  mirrorJoin(m: RegionMesh, op: string, plane?: mirror.Plane): RegionMesh {
    using _scope = this.lib.scope();
    return mirror.mirrorJoin(this.lib, m, op, plane);
  }

  check(m: RegionMesh, opts?: CheckOptions): ValidityReport {
    return checkMesh(m, opts);
  }
  slice(m: RegionMesh, normal: Vec3, offset: number): Vec3[][] {
    using _scope = this.lib.scope();
    return query.sliceAt(this.lib, m, normal, offset);
  }
  outline(
    m: RegionMesh,
    axis: Vec3,
  ): { loops: [number, number][][]; u: Vec3; v: Vec3 } {
    using _scope = this.lib.scope();
    return query.outlineAlong(this.lib, m, axis);
  }
  rayCast(m: RegionMesh, origin: Vec3, end: Vec3): query.Hit[] {
    return query.rayCast(m, origin, end);
  }
  gap(a: RegionMesh, b: RegionMesh, searchLength?: number): number {
    using _scope = this.lib.scope();
    return query.gap(this.lib, a, b, searchLength);
  }
  curvature(m: RegionMesh): query.RegionCurvature[] {
    using _scope = this.lib.scope();
    return query.curvatureByRegion(this.lib, m);
  }
}

// ---------- check policy for large meshes, final check ----------

export { withCheckPolicy } from "./solid.ts";
export type { CheckMode, CheckPolicy } from "./solid.ts";

/**
 * The same kernel with a check policy on every operation (see `CheckMode` in `solid.ts`):
 * `kernelWithCheck(k, { check: "auto" })` skips the self-intersection test on meshes of 50 000
 * triangles and more. Run `finalCheck` once on the result.
 */
export function kernelWithCheck(
  k: MeshKernel,
  policy: solid.CheckPolicy,
): MeshKernel {
  return new Proxy(k, {
    get(target, key, receiver) {
      const v: unknown = Reflect.get(target, key, receiver);
      if (typeof v !== "function" || key === "constructor") return v;
      return (...args: unknown[]) =>
        solid.withCheckPolicy(policy, () =>
          (v as (...a: unknown[]) => unknown).apply(target, args),
        );
    },
  });
}

/** The full check, once, on a finished mesh: attaches the report to `check` and returns it. */
export function finalCheck(m: RegionMesh, opts?: CheckOptions): ValidityReport {
  m.check = checkMesh(m, { ...opts, skipSelfIntersection: false });
  return m.check;
}
