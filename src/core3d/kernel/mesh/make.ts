// Ways into the mesh kernel: an exact part meshed with one region per named face, and a box.

import type { Vec3 } from "../../backends/mesh.ts";
import type { ExactPart } from "../exact.ts";
import { nameText } from "../exact.ts";
import type { RegionMesh } from "./types.ts";
import { compactRegions, opOfName } from "./types.ts";
import { afterOp } from "./solid.ts";

/**
 * Mesh an exact part (CAD side) with one region per named face. `tolerance` in metres.
 * Edges between faces meeting at over 20 degrees become hard edges.
 */
export function fromExact(
  part: ExactPart,
  tolerance: number,
  angularTolerance = 0.3,
): RegionMesh {
  const c = part.cad.mesh(part.shape, tolerance, angularTolerance);
  const names = part.faces.map((f, i) =>
    f.name ? nameText(f.name) : `exact:face.${i}`,
  );
  const index = new Map<string, number>();
  const regions = names.map((n) => ({ name: n, op: opOfName(n) }));
  const regionOfFace = names.map((n, i) => {
    if (!index.has(n)) index.set(n, i);
    return index.get(n)!;
  });
  const T = c.faceOfTriangle.length;
  const region = new Uint32Array(T);
  for (let t = 0; t < T; t++)
    region[t] = c.faceOfTriangle[t] < 0 ? 0 : regionOfFace[c.faceOfTriangle[t]];
  const m: RegionMesh = {
    positions: c.positions,
    triangles: c.triangles,
    region,
    regions,
    hardEdges: new Uint32Array(0),
  };
  m.hardEdges = creaseEdges(m, 20);
  return afterOp(compactRegions(m));
}

/** A box; its sides are regions `<op>:side.-x` ... `<op>:side.+z`, or all `<op>:<role>`. */
export function box(
  op: string,
  min: Vec3,
  max: Vec3,
  role?: string,
): RegionMesh {
  const p: number[] = [];
  for (let i = 0; i < 8; i++)
    p.push(
      i & 1 ? max[0] : min[0],
      i & 2 ? max[1] : min[1],
      i & 4 ? max[2] : min[2],
    );
  const quads = [
    [0, 4, 6, 2],
    [1, 3, 7, 5],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 2, 3, 1],
    [4, 5, 7, 6],
  ];
  const sides = ["-x", "+x", "-y", "+y", "-z", "+z"];
  const tris: number[] = [];
  const region: number[] = [];
  quads.forEach((q, s) => {
    tris.push(q[0], q[1], q[2], q[0], q[2], q[3]);
    region.push(role ? 0 : s, role ? 0 : s);
  });
  const names = role ? [`${op}:${role}`] : sides.map((s) => `${op}:side.${s}`);
  const hard = [
    0, 1, 2, 3, 4, 5, 6, 7, 0, 2, 1, 3, 4, 6, 5, 7, 0, 4, 1, 5, 2, 6, 3, 7,
  ];
  return afterOp({
    positions: Float64Array.from(p),
    triangles: Uint32Array.from(tris),
    region: Uint32Array.from(region),
    regions: names.map((name) => ({ name, op })),
    hardEdges: Uint32Array.from(hard),
  });
}

/** Edges whose two triangles meet at more than `degrees`. */
export function creaseEdges(m: RegionMesh, degrees: number): Uint32Array {
  const cos = Math.cos((degrees * Math.PI) / 180);
  const P = m.positions;
  const normal = (t: number) => {
    const [a, b, c] = [0, 1, 2].map((k) => m.triangles[t * 3 + k] * 3);
    const u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]];
    const w = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    const n = [
      u[1] * w[2] - u[2] * w[1],
      u[2] * w[0] - u[0] * w[2],
      u[0] * w[1] - u[1] * w[0],
    ];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    return n.map((x) => x / l);
  };
  const first = new Map<string, number>();
  const out: number[] = [];
  for (let t = 0; t < m.triangles.length / 3; t++)
    for (let k = 0; k < 3; k++) {
      const a = m.triangles[t * 3 + k];
      const b = m.triangles[t * 3 + ((k + 1) % 3)];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      const o = first.get(key);
      if (o === undefined) first.set(key, t);
      else {
        const n1 = normal(o);
        const n2 = normal(t);
        if (n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2] < cos)
          out.push(Math.min(a, b), Math.max(a, b));
      }
    }
  return Uint32Array.from(out);
}
