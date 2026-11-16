// Saved form of a frozen mesh (plain JSON), for the document's `frozen` section.
import type { JsonObject } from "../../doc/types.ts";
import { connectivityHash, fail, type FixedMesh } from "./mesh.ts";

export const FIXED_FORMAT = "agent-art.fixed-mesh";

export function fixedToJSON(f: FixedMesh): JsonObject {
  const arr = (a: ArrayLike<number>) => Array.from(a);
  return {
    format: FIXED_FORMAT,
    hash: f.hash,
    positions: arr(f.positions),
    triangles: arr(f.triangles),
    faceGroup: arr(f.faceGroup),
    groups: [...f.groups],
    hardEdges: arr(f.hardEdges),
    regions: f.regions.map((r) => ({
      name: r.name,
      vertices: arr(r.vertices),
      how: r.how as JsonObject,
    })),
    landmarks: f.landmarks.map((l) => ({
      name: l.name,
      face: l.face,
      bary: [...l.bary],
      how: l.how as JsonObject,
    })),
    mirror: arr(f.mirror),
    morphs: f.morphs.map((mo) => ({
      name: mo.name,
      vertices: arr(mo.vertices),
      offsets: arr(mo.offsets),
      largest: mo.largest,
    })),
    carried: {
      ...(f.carried.uv ? { uv: arr(f.carried.uv) } : {}),
      perVertex: Object.fromEntries(
        Object.entries(f.carried.perVertex).map(([k, a]) => [
          k,
          { stride: a.stride, data: arr(a.data) },
        ]),
      ),
    },
  };
}

type J = Record<string, any>;

export function fixedFromJSON(j: JsonObject): FixedMesh {
  const o = j as J;
  if (o.format !== FIXED_FORMAT)
    throw fail(
      "fixed.load",
      `not a frozen mesh (format ${String(o.format)})`,
      "frozen section",
      "freeze a body and store it with freezeIntoDoc",
    );
  const triangles = Uint32Array.from(o.triangles as number[]);
  const positions = Float64Array.from(o.positions as number[]);
  const hash = connectivityHash(positions.length / 3, triangles);
  if (hash !== o.hash)
    throw fail(
      "fixed.load",
      `the stored connectivity hash ${String(o.hash)} does not match its faces (${hash})`,
      "frozen section",
      "the section was edited by hand; freeze again",
    );
  return {
    hash,
    positions,
    triangles,
    faceGroup: Uint32Array.from(o.faceGroup as number[]),
    groups: [...(o.groups as string[])],
    hardEdges: Uint32Array.from(o.hardEdges as number[]),
    regions: (o.regions as J[]).map((r) => ({
      name: r.name,
      vertices: Uint32Array.from(r.vertices as number[]),
      how: r.how,
    })),
    landmarks: (o.landmarks as J[]).map((l) => ({
      name: l.name,
      face: l.face,
      bary: [l.bary[0], l.bary[1], l.bary[2]],
      how: l.how,
    })),
    mirror: Int32Array.from(o.mirror as number[]),
    morphs: (o.morphs as J[]).map((mo) => ({
      name: mo.name,
      vertices: Uint32Array.from(mo.vertices as number[]),
      offsets: Float32Array.from(mo.offsets as number[]),
      largest: mo.largest,
    })),
    carried: {
      ...(o.carried?.uv
        ? { uv: Float32Array.from(o.carried.uv as number[]) }
        : {}),
      perVertex: Object.fromEntries(
        Object.entries((o.carried?.perVertex ?? {}) as J).map(([k, a]) => [
          k,
          { stride: a.stride, data: Float32Array.from(a.data as number[]) },
        ]),
      ),
    },
  };
}
