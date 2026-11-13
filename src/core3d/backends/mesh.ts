// Interface to the mesh solid library (manifold-3d) and the simplifier (meshoptimizer).
// This is the only file that imports either library.
//
// Units: the libraries are unitless; we hand them metres as they are (scale 1).
// manifold-3d works with tolerances relative to the part size, so metres are safe.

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
  const ref = (m: unknown): SolidRef => m as SolidRef;
  const raw = (s: SolidRef): any => s as any;

  const lib: MeshLib = {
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
      if (status !== "NoError")
        throw new Error(`The mesh is not a closed solid (${status}).`);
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
  };
  return lib;
}
