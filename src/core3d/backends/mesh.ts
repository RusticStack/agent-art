// Interface to the mesh solid library (manifold-3d) and the simplifier (meshoptimizer).
// This is the only file that imports either library.
//
// Units: the libraries are unitless; we hand them metres as they are (scale 1).
// manifold-3d works with tolerances relative to the part size, so metres are safe.

import { ScopeStack, type Scope } from "./scope.ts";

export type Vec3 = [number, number, number];

/** An opaque handle on a closed mesh solid. */
export interface SolidRef {
  readonly __meshSolid: true;
}

export interface MeshData {
  positions: Float64Array;
  triangles: Uint32Array;
  /** Per triangle: the face id given when the solid was made (kept through booleans). */
  faceID: Uint32Array;
  /** Per triangle: the id of the original solid it came from. */
  originalID: Int32Array;
}

export interface MeshLib {
  /**
   * Opens a dispose scope: every solid made while it is the innermost open scope is deleted when
   * it closes (`using scope = lib.scope()`); `scope.keep(s)` hands one to the enclosing scope.
   * Solids made with no scope open are not tracked (the caller owns them).
   */
  scope(): Scope;
  /** A closed solid from triangles; every triangle carries a face id. Throws when not closed. */
  solid(
    positions: ArrayLike<number>,
    triangles: ArrayLike<number>,
    faceID: ArrayLike<number>,
  ): SolidRef;
  /** Axis-aligned box, its six sides have face ids 0..5 (-x, +x, -y, +y, -z, +z). */
  box(min: Vec3, max: Vec3): SolidRef;
  /** A closed solid where `inside(p) > 0`, sampled on a grid of `edge` metres. Face id 0. */
  levelSet(
    inside: (p: Vec3) => number,
    min: Vec3,
    max: Vec3,
    edge: number,
  ): SolidRef;
  subtract(a: SolidRef, b: SolidRef): SolidRef;
  originalID(s: SolidRef): number;
  /** 'NoError' when the solid is a valid closed manifold. */
  status(s: SolidRef): string;
  genus(s: SolidRef): number;
  volume(s: SolidRef): number;
  data(s: SolidRef): MeshData;
  /** Reduce to about `targetTriangles` triangles; returns new triangle indices over the same positions. */
  simplify(
    positions: Float64Array,
    triangles: Uint32Array,
    targetTriangles: number,
    maxError: number,
  ): Uint32Array;
  /**
   * Quadric reduction with locked vertices (lock[v] = 1 never moves or goes); with
   * `lockBorder` the open border of `triangles` is locked too. Vertices at the same position
   * on two open borders are a seam: both sides collapse together, so rewelding stays closed.
   * `maxError` is relative to the mesh size.
   * Returns new triangle indices over the same positions, and the error reached.
   */
  simplifyLocked(
    positions: Float64Array,
    triangles: Uint32Array,
    targetTriangles: number,
    maxError: number,
    lock: Uint8Array,
    flags: { lockBorder?: boolean; regularize?: boolean },
  ): { triangles: Uint32Array; error: number };
  boolean(a: SolidRef, b: SolidRef, kind: BooleanKind): SolidRef;
  /** First minus all the others, union or intersection of all, in one call. */
  batch(kind: BooleanKind, solids: SolidRef[]): SolidRef;
  /** Convex hull of all points of the solids. Face ids are not kept. */
  hull(solids: SolidRef[]): SolidRef;
  /** Split by the plane dot(normal, p) = offset: [positive side, negative side]. */
  splitByPlane(s: SolidRef, normal: Vec3, offset: number): [SolidRef, SolidRef];
  /** Column-major 4x4 affine transform (16 numbers, last row 0 0 0 1). */
  transform(s: SolidRef, m: number[]): SolidRef;
  /** Outline of the cut at z = height: polygons of [x, y]. */
  slice(s: SolidRef, height: number): [number, number][][];
  /** Shadow on the XY plane looking along Z: polygons of [x, y]. */
  project(s: SolidRef): [number, number][][];
  rayCast(s: SolidRef, origin: Vec3, end: Vec3): RayHit[];
  /** Smallest distance between two solids, up to `searchLength`; `searchLength` when farther. */
  minGap(a: SolidRef, b: SolidRef, searchLength: number): number;
  /** Mean ((k1 + k2) / 2) and Gaussian curvature per triangle (average of its corners), with origin per triangle. */
  curvature(s: SolidRef): {
    mean: Float64Array;
    gaussian: Float64Array;
    faceID: Uint32Array;
    originalID: Int32Array;
  };
  /** Separate connected pieces. */
  decompose(s: SolidRef): SolidRef[];
  isEmpty(s: SolidRef): boolean;
}

export type BooleanKind = "union" | "difference" | "intersection";

export interface RayHit {
  faceID: number;
  distance: number;
  position: Vec3;
  normal: Vec3;
}

type Importer = (name: string) => Promise<any>;
// Each library is named literally so the zone import rules can read it.
const defaultImporter: Importer = (name) => {
  if (name === "manifold-3d") return import("manifold-3d");
  if (name === "meshoptimizer") return import("meshoptimizer");
  return Promise.reject(new Error(`mesh backend: unknown library "${name}"`));
};
let loaded: Promise<MeshLib> | null = null;

export function loadMesh(
  options: { importer?: Importer } = {},
): Promise<MeshLib> {
  if (options.importer) return open(options.importer);
  loaded ??= open(defaultImporter);
  return loaded;
}

async function open(importer: Importer): Promise<MeshLib> {
  let wasm: any;
  let simplifier: any;
  try {
    const M = await importer("manifold-3d");
    wasm = await M.default();
    wasm.setup();
    const opt = await importer("meshoptimizer");
    simplifier = opt.MeshoptSimplifier;
    await simplifier.ready;
  } catch (e) {
    throw new Error(
      "The mesh library is missing (manifold-3d and meshoptimizer). " +
        "Install the 3D profile with `agent-art setup 3d`, then retry. Cause: " +
        String((e as Error)?.message ?? e).slice(0, 160),
    );
  }
  return makeLib(wasm, simplifier);
}

function makeLib(wasm: any, simplifier: any): MeshLib {
  const { Manifold, Mesh } = wasm;
  // manifold-3d frees a Manifold only through delete() (exactly once; a second call throws)
  const scopes = new ScopeStack((m) => m.delete());
  const ref = (m: unknown): SolidRef => scopes.adopt(m) as SolidRef;
  const raw = (s: SolidRef): any => s as any;

  const lib: MeshLib = {
    scope: () => scopes.open(),
    solid(positions, triangles, faceID) {
      const mesh = new Mesh({
        numProp: 3,
        vertProperties: Float32Array.from(positions),
        triVerts: Uint32Array.from(triangles),
        faceID: Uint32Array.from(faceID),
      });
      // no asOriginal(): it would renumber face ids. A mesh made this way already gets a fresh original id.
      const m = new Manifold(mesh);
      const status = m.status();
      if (status !== "NoError") {
        m.delete();
        throw new Error(`The mesh is not a closed solid (${status}).`);
      }
      return ref(m);
    },
    box(min, max) {
      const p: number[] = [];
      for (let i = 0; i < 8; i++)
        p.push(
          i & 1 ? max[0] : min[0],
          i & 2 ? max[1] : min[1],
          i & 4 ? max[2] : min[2],
        );
      // quads, outward winding, one per side: -x +x -y +y -z +z
      const quads = [
        [0, 4, 6, 2],
        [1, 3, 7, 5],
        [0, 1, 5, 4],
        [2, 6, 7, 3],
        [0, 2, 3, 1],
        [4, 5, 7, 6],
      ];
      const tris: number[] = [];
      const ids: number[] = [];
      quads.forEach((q, side) => {
        tris.push(q[0], q[1], q[2], q[0], q[2], q[3]);
        ids.push(side, side);
      });
      return lib.solid(p, tris, ids);
    },
    levelSet(inside, min, max, edge) {
      const m = Manifold.levelSet(
        (p: any) => inside(Array.isArray(p) ? (p as Vec3) : [p[0], p[1], p[2]]),
        { min, max },
        edge,
      );
      // give every triangle face id 0 and a fresh original id
      const d = m.getMesh();
      m.delete();
      const pos = new Float64Array(d.numVert * 3);
      for (let i = 0; i < d.numVert; i++)
        for (let k = 0; k < 3; k++)
          pos[i * 3 + k] = d.vertProperties[i * d.numProp + k];
      return lib.solid(pos, d.triVerts, new Uint32Array(d.triVerts.length / 3));
    },
    subtract: (a, b) => ref(raw(a).subtract(raw(b))),
    originalID: (s) => {
      const own = raw(s).originalID();
      if (own >= 0) return own;
      const runs = raw(s).getMesh().runOriginalID;
      return runs.length === 1 ? runs[0] : -1;
    },
    status: (s) => raw(s).status(),
    genus: (s) => raw(s).genus(),
    volume: (s) => raw(s).volume(),
    data(s) {
      const d = raw(s).getMesh();
      const positions = new Float64Array(d.numVert * 3);
      for (let i = 0; i < d.numVert; i++)
        for (let k = 0; k < 3; k++)
          positions[i * 3 + k] = d.vertProperties[i * d.numProp + k];
      const triCount = d.triVerts.length / 3;
      const originalID = new Int32Array(triCount);
      for (let r = 0; r < d.runOriginalID.length; r++) {
        for (let t = d.runIndex[r] / 3; t < d.runIndex[r + 1] / 3; t++)
          originalID[t] = d.runOriginalID[r];
      }
      return {
        positions,
        triangles: Uint32Array.from(d.triVerts),
        faceID: Uint32Array.from(d.faceID),
        originalID,
      };
    },
    simplify(positions, triangles, targetTriangles, maxError) {
      const [idx] = simplifier.simplify(
        triangles,
        Float32Array.from(positions),
        3,
        targetTriangles * 3,
        maxError,
        [],
      );
      return Uint32Array.from(idx);
    },
    simplifyLocked(positions, triangles, target, maxError, lock, opt) {
      const n = positions.length / 3;
      const flags: string[] = [];
      if (opt.lockBorder) flags.push("LockBorder");
      if (opt.regularize) flags.push("Regularize");
      const [idx, error] = simplifier.simplifyWithAttributes(
        Uint32Array.from(triangles),
        Float32Array.from(positions),
        3,
        new Float32Array(n),
        1,
        [0],
        lock,
        Math.min(target, triangles.length / 3) * 3,
        maxError,
        flags,
      );
      return { triangles: Uint32Array.from(idx), error };
    },
    boolean(a, b, kind) {
      const fn =
        kind === "union"
          ? Manifold.union
          : kind === "difference"
            ? Manifold.difference
            : Manifold.intersection;
      return ref(fn(raw(a), raw(b)));
    },
    batch(kind, solids) {
      const list = solids.map(raw);
      if (kind === "union") return ref(Manifold.union(list));
      if (kind === "intersection") return ref(Manifold.intersection(list));
      return ref(Manifold.difference(list));
    },
    hull: (solids) => ref(Manifold.hull(solids.map(raw))),
    splitByPlane(s, normal, offset) {
      const [a, b] = raw(s).splitByPlane(normal, offset);
      return [ref(a), ref(b)];
    },
    transform: (s, m) => ref(raw(s).transform(m)),
    slice: (s, h) => polys(raw(s).slice(h)),
    project: (s) => polys(raw(s).project()),
    rayCast(s, origin, end) {
      return raw(s)
        .rayCast(origin, end)
        .map((h: any) => ({
          faceID: h.faceID,
          distance: h.distance,
          position: [h.position[0], h.position[1], h.position[2]] as Vec3,
          normal: [h.normal[0], h.normal[1], h.normal[2]] as Vec3,
        }));
    },
    minGap: (a, b, len) => raw(a).minGap(raw(b), len),
    curvature(s) {
      const c = raw(s).calculateCurvature(0, 1);
      const d = c.getMesh();
      c.delete();
      const tri = d.triVerts.length / 3;
      const mean = new Float64Array(tri);
      const gaussian = new Float64Array(tri);
      for (let t = 0; t < tri; t++) {
        for (let k = 0; k < 3; k++) {
          const v = d.triVerts[t * 3 + k];
          gaussian[t] += d.vertProperties[v * d.numProp + 3] / 3;
          mean[t] += d.vertProperties[v * d.numProp + 4] / 6; // library gives k1 + k2
        }
      }
      const originalID = new Int32Array(tri);
      for (let r = 0; r < d.runOriginalID.length; r++)
        for (let t = d.runIndex[r] / 3; t < d.runIndex[r + 1] / 3; t++)
          originalID[t] = d.runOriginalID[r];
      return { mean, gaussian, faceID: Uint32Array.from(d.faceID), originalID };
    },
    decompose: (s) => raw(s).decompose().map(ref),
    isEmpty: (s) => raw(s).isEmpty(),
  };
  function polys(cs: any): [number, number][][] {
    const list = cs.toPolygons();
    cs.delete();
    return list.map((poly: any) =>
      Array.from(poly, (p: any) => [p[0], p[1]] as [number, number]),
    );
  }
  return lib;
}

const BITS = new Float64Array(1);
const BITS32 = new Uint32Array(BITS.buffer);

/** Mixes one coordinate's bits into a hash; 0 and -0 alike, every NaN alike. */
function mixBits(h: number, v: number): number {
  BITS[0] = v === 0 ? 0 : v !== v ? NaN : v;
  h = Math.imul(h ^ BITS32[0]!, 0x9e3779b1);
  h = Math.imul(h ^ BITS32[1]!, 0x85ebca77);
  return h ^ (h >>> 15);
}

const hash3 = (x: number, y: number, z: number) =>
  mixBits(mixBits(mixBits(0x811c9dc5, x), y), z);

const same = (a: number, b: number) => a === b || (a !== a && b !== b);

/**
 * Welds points that are exactly equal, in first-seen order: what a `Map` keyed by
 * `${x}|${y}|${z}` gives (0 and -0 are one point, every NaN is one value, the coordinates kept
 * are the first seen), with an open-addressing table on the coordinates' bits instead of strings.
 */
export class PointWeld {
  private xyz: Float64Array;
  private table: Int32Array;
  private mask: number;
  /** Points held. */
  size = 0;

  constructor(expected = 256) {
    let cap = 16;
    while (cap < expected * 2) cap *= 2;
    this.table = new Int32Array(cap).fill(-1);
    this.mask = cap - 1;
    this.xyz = new Float64Array(Math.max(16, expected) * 3);
  }

  /** The index of the point; a new point gets the next index. */
  add(x: number, y: number, z: number): number {
    const t = this.table;
    const p = this.xyz;
    for (let s = hash3(x, y, z) & this.mask; ; s = (s + 1) & this.mask) {
      const i = t[s]!;
      if (i < 0) {
        const n = this.size++;
        if (n * 3 + 3 > p.length) {
          const g = new Float64Array(p.length * 2);
          g.set(p);
          this.xyz = g;
        }
        this.xyz[n * 3] = x;
        this.xyz[n * 3 + 1] = y;
        this.xyz[n * 3 + 2] = z;
        t[s] = n;
        if (this.size * 2 > t.length) this.grow();
        return n;
      }
      if (
        same(p[i * 3]!, x) &&
        same(p[i * 3 + 1]!, y) &&
        same(p[i * 3 + 2]!, z)
      )
        return i;
    }
  }

  private grow(): void {
    const cap = this.table.length * 2;
    const t = new Int32Array(cap).fill(-1);
    const mask = cap - 1;
    const p = this.xyz;
    for (let i = 0; i < this.size; i++) {
      let s = hash3(p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!) & mask;
      while (t[s]! >= 0) s = (s + 1) & mask;
      t[s] = i;
    }
    this.table = t;
    this.mask = mask;
  }

  /** The points' coordinates as first seen, x, y, z per point. */
  coords(): Float64Array {
    return this.xyz.slice(0, this.size * 3);
  }
}
