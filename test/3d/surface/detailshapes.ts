// The slab of the detail tests: a 20 x 20 mm top as a height field with cut grooves along z (the
// detailed build), and the flat top as one quad (the plain build).
import { makeMesh } from "../../../src/core3d/kernel/mesh/types.ts";
import type { RegionMesh } from "../../../src/core3d/kernel/mesh/types.ts";

export const W = 0.02; // slab 20 x 20 mm, top at y = 0
export type Groove = { op: string; x: number; width: number; depth: number };

/** The slab's top as a height field (one row of grid cells per 0.125 mm) with grooves along z. */
export function slab(grooves: Groove[], step = 0.000125): RegionMesh {
  const n = Math.round(W / step);
  const pos: number[] = [];
  const depthAt = (x: number) => {
    for (const g of grooves)
      if (Math.abs(x - g.x) < g.width / 2 + 1e-9) return g;
    return null;
  };
  for (let j = 0; j <= n; j++)
    for (let i = 0; i <= n; i++) {
      const x = -W / 2 + i * step,
        z = -W / 2 + j * step;
      const g = depthAt(x);
      pos.push(x, g ? -g.depth : 0, z);
    }
  const names: string[] = ["slab:top"];
  const nameOf = (s: string) => {
    let k = names.indexOf(s);
    if (k < 0) ((k = names.length), names.push(s));
    return k;
  };
  const tri: number[] = [];
  const reg: number[] = [];
  const v = (i: number, j: number) => j * (n + 1) + i;
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const a = v(i, j),
        b = v(i + 1, j),
        c = v(i + 1, j + 1),
        d = v(i, j + 1);
      const ga = depthAt(-W / 2 + i * step),
        gb = depthAt(-W / 2 + (i + 1) * step);
      const r =
        ga && gb
          ? nameOf(`${ga.op}:groove_floor`)
          : ga || gb
            ? nameOf(`${(ga ?? gb)!.op}:groove_wall`)
            : 0;
      // counter-clockwise seen from +y
      tri.push(a, d, c, a, c, b);
      reg.push(r, r);
    }
  return makeMesh({
    positions: pos,
    triangles: tri,
    region: reg,
    regionNames: names,
  });
}

export const flat = () =>
  makeMesh({
    positions: [
      -W / 2,
      0,
      -W / 2,
      W / 2,
      0,
      -W / 2,
      W / 2,
      0,
      W / 2,
      -W / 2,
      0,
      W / 2,
    ],
    triangles: [0, 3, 2, 0, 2, 1],
    regionNames: ["slab:top"],
  });
