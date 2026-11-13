// Shading normals from an exact solid: per triangle corner, the surface normal of the solid's own
// face at that corner. Curved faces then shade smoothly (no dents from the library's faceting);
// across a face border each side keeps its own face's normal, so feature edges stay sharp.
import type { RegionMesh } from "../kernel/mesh/types.ts";

type V3 = [number, number, number];

/** What this needs of an exact part: the surface normal of a named face near a point. */
export type NormalSource = {
  onFace(name: string, point: V3, dir: V3): { normal: V3 } | null;
};

/**
 * Corner normals (9 numbers per triangle) for a region mesh of `part` (one region per named
 * face, as `partMesh` makes it). A corner whose face gives no normal keeps the flat one.
 */
export function exactNormals(part: NormalSource, m: RegionMesh): Float32Array {
  const P = m.positions;
  const T = m.triangles.length / 3;
  const out = new Float32Array(T * 9);
  const cache = new Map<string, V3>();
  for (let t = 0; t < T; t++) {
    const ids = [
      m.triangles[3 * t],
      m.triangles[3 * t + 1],
      m.triangles[3 * t + 2],
    ];
    const v = ids.map((i) => [P[3 * i], P[3 * i + 1], P[3 * i + 2]] as V3);
    const e1: V3 = [v[1][0] - v[0][0], v[1][1] - v[0][1], v[1][2] - v[0][2]];
    const e2: V3 = [v[2][0] - v[0][0], v[2][1] - v[0][1], v[2][2] - v[0][2]];
    const n: V3 = [
      e1[1] * e2[2] - e1[2] * e2[1],
      e1[2] * e2[0] - e1[0] * e2[2],
      e1[0] * e2[1] - e1[1] * e2[0],
    ];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    const flat: V3 = [n[0] / l, n[1] / l, n[2] / l];
    const region = m.region[t];
    const name = m.regions[region]?.name;
    for (let k = 0; k < 3; k++) {
      let nn = flat;
      if (name) {
        const key = `${ids[k]}/${region}`;
        let c = cache.get(key);
        if (!c) {
          const on = part.onFace(name, v[k], flat);
          c = on ? on.normal : flat;
          // the face's normal points out of the solid; keep it on the triangle's side
          if (c[0] * flat[0] + c[1] * flat[1] + c[2] * flat[2] < 0)
            c = [-c[0], -c[1], -c[2]];
          cache.set(key, c);
        }
        nn = c;
      }
      out.set(nn, t * 9 + k * 3);
    }
  }
  return out;
}
