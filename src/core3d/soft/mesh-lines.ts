// Lines on any body of a craft (soft/craft.ts `lines`): frames, grooves and creases along lines
// stated in a view, cut into a finished body's mesh the same way as on a rails body
// (rails-lines.ts): the line and its contours become mesh edges, the band between them is lifted
// (a frame), sunk (a groove) or folded (a crease), in its own region.
// Axes: metres, Y up, nose +Z, left +X.
import { makeMesh, type RegionMesh, type Vec3 } from "../kernel/mesh/types.ts";
import { checkMesh } from "../kernel/mesh/validity.ts";
import {
  surfaceLines,
  type LinesTri,
  type RailsCrease,
  type RailsFrame,
  type RailsGroove,
} from "./rails-lines.ts";

export interface BodyLines {
  frames?: RailsFrame[];
  grooves?: RailsGroove[];
  creases?: RailsCrease[];
  /**
   * The lines used as stated and mirrored across x 0 (default: when the body reaches both sides
   * of the centre line).
   */
  mirror?: boolean;
}

/** The body's mesh with its lines cut in; throws a LineError when a line misses its faces. */
export function meshLines(
  op: string,
  mesh: RegionMesh,
  lines: BodyLines,
): { mesh: RegionMesh; words: string[] } {
  const pos: number[] = Array.from(mesh.positions);
  const key = (p: Vec3) => p.map((q) => Math.round(q * 1e6)).join(",");
  const ids = new Map<string, number>();
  for (let v = 0; v < pos.length / 3; v++) {
    const k = key([pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]]);
    if (!ids.has(k)) ids.set(k, v);
  }
  const at = (v: number): Vec3 => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
  const add = (p: Vec3) => {
    const k = key(p);
    const got = ids.get(k);
    if (got !== undefined) return got;
    const v = pos.length / 3;
    pos.push(p[0], p[1], p[2]);
    ids.set(k, v);
    return v;
  };
  const T = mesh.triangles;
  const tris: LinesTri[] = [];
  for (let t = 0; t < T.length / 3; t++)
    tris.push({
      v: [T[t * 3], T[t * 3 + 1], T[t * 3 + 2]],
      body: 0,
      region: mesh.regions[mesh.region[t]].name,
    });
  let minX = Infinity;
  let maxX = -Infinity;
  for (let v = 0; v < pos.length / 3; v++) {
    minX = Math.min(minX, pos[v * 3]);
    maxX = Math.max(maxX, pos[v * 3]);
  }
  const mirror = lines.mirror ?? (minX < -1e-6 && maxX > 1e-6);
  const r = surfaceLines({
    op,
    body: 0,
    mirror,
    tris,
    at,
    add,
    stations: [],
    paints: [],
    stripsOf: () => null,
    place: () => null,
    paint: () => () => null,
    grooves: lines.grooves ?? [],
    creases: lines.creases ?? [],
    frames: lines.frames ?? [],
  });
  for (const [v, d] of r.disp)
    for (let q = 0; q < 3; q++) pos[v * 3 + q] += d[q];
  const names: string[] = [];
  const ix = new Map<string, number>();
  const tri: number[] = [];
  const reg: number[] = [];
  for (const t of r.tris) {
    let i = ix.get(t.region);
    if (i === undefined) {
      i = names.length;
      names.push(t.region);
      ix.set(t.region, i);
    }
    tri.push(...t.v);
    reg.push(i);
  }
  // hard edges: the body's own (split ones through their pieces) and the lines'
  const edges = new Set<string>();
  const ek = (a: number, c: number) => (a < c ? `${a},${c}` : `${c},${a}`);
  for (let t = 0; t < tri.length; t += 3)
    for (let e = 0; e < 3; e++)
      edges.add(ek(tri[t + e], tri[t + ((e + 1) % 3)]));
  const pieces = (a: number, c: number, depth = 0): [number, number][] => {
    if (edges.has(ek(a, c))) return [[a, c]];
    const chain = r.splits.get(ek(a, c));
    if (!chain || depth > 8) return [];
    const out: [number, number][] = [];
    for (let k = 0; k + 1 < chain.length; k++)
      out.push(...pieces(chain[k], chain[k + 1], depth + 1));
    return out;
  };
  const hard = new Map<string, [number, number]>();
  const H = mesh.hardEdges ?? [];
  for (let i = 0; i + 1 < H.length; i += 2)
    for (const [a, c] of pieces(H[i], H[i + 1])) hard.set(ek(a, c), [a, c]);
  for (const [a, c] of r.edges)
    if (edges.has(ek(a, c))) hard.set(ek(a, c), [a, c]);
  const out = makeMesh({
    positions: pos,
    triangles: tri,
    region: reg,
    regionNames: names,
    hardEdges: [...hard.values()].flat(),
  });
  out.check = checkMesh(out);
  return {
    mesh: out,
    words: [
      `lines on ${op}${mirror ? " (each also mirrored across x 0)" : ""}: ${r.words.join("; ")}; ${out.triangles.length / 3} triangles, ${out.check.ok ? "valid" : `not valid (${out.check.message})`}`,
    ],
  };
}
