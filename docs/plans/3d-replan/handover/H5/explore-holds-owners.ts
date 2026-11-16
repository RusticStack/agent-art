// H5 development: crossings named by the bone pairs that own the triangles.
import { crossings } from "../../../../../src/core3d/rig/index.ts";
import { triangleOwners } from "../../../../../src/core3d/rig/girdle.ts";
import type { HandBody } from "../../../../../src/core3d/rig/grip.ts";

export function owners(h: HandBody, P: ArrayLike<number>): string {
  const own = triangleOwners(h.mesh, h.w);
  const n = new Map<string, number>();
  for (const [x, y] of crossings(P, h.mesh.triangles).pairs) {
    const k = [h.sk.bones[own[x]].name, h.sk.bones[own[y]].name].sort().join("/");
    n.set(k, (n.get(k) ?? 0) + 1);
  }
  return [...n].map(([k, v]) => `${k} ${v}`).join(", ") || "none";
}
