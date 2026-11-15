// The triangles of a mesh whose region names a body, as a mesh of their own (vertices compacted,
// regions kept by name): a body built inside another body's piece (rails bodies joined by shares)
// stays nameable for a weld or a seat.
import { makeMesh, type RegionMesh } from "./types.ts";

/** Whether a region name belongs to body `name`: `<name>:...` (with any `~material`). */
export const regionOfBody = (region: string, name: string): boolean =>
  region === name || region.startsWith(`${name}:`);

/** The triangles of `m` whose region belongs to body `name`; null when there are none. */
export function bodySubmesh(m: RegionMesh, name: string): RegionMesh | null {
  const want = m.regions.map((r) => regionOfBody(r.name, name));
  const map = new Map<number, number>();
  const pos: number[] = [];
  const tri: number[] = [];
  const reg: number[] = [];
  const regNames: string[] = [];
  const regIx = new Map<number, number>();
  for (let t = 0; t < m.region.length; t++) {
    const r = m.region[t];
    if (!want[r]) continue;
    for (let k = 0; k < 3; k++) {
      const v = m.triangles[3 * t + k];
      let w = map.get(v);
      if (w === undefined) {
        w = pos.length / 3;
        map.set(v, w);
        pos.push(
          m.positions[3 * v],
          m.positions[3 * v + 1],
          m.positions[3 * v + 2],
        );
      }
      tri.push(w);
    }
    let q = regIx.get(r);
    if (q === undefined) {
      q = regNames.length;
      regIx.set(r, q);
      regNames.push(m.regions[r].name);
    }
    reg.push(q);
  }
  if (!tri.length) return null;
  return makeMesh({
    positions: pos,
    triangles: tri,
    region: reg,
    regionNames: regNames,
  });
}
