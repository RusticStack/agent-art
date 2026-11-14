// How far a faceted skin lies from the smooth skin it stands for: points of the smooth skin (top
// and bottom over a grid of the plan's +x half) and the nearest point of the facets to each, in 3D
// (across the skin, not straight up, so a steep round edge is not counted as a large gap). Metres.
import { RayGrid } from "../kernel/mesh/raygrid.ts";
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import { nearestOnMesh } from "./weld.ts";

type V2 = [number, number];

export interface SkinGap {
  /** Largest distance from the smooth skin to the facets, metres. */
  err: number;
  /** Where (plan [x, z]) and on which surface. */
  at: V2;
  surface: "top" | "bottom";
  /** Share of the sampled places within `tol`. */
  within: number;
  /** Places sampled. */
  places: number;
  /** Largest gap per part of the plan, by the caller's names. */
  parts: {
    name: string;
    err: number;
    at: V2;
    surface: "top" | "bottom";
    over: number;
  }[];
}

/** Triangles binned in 3D cells, for the nearest point within a reach. */
class TriBins {
  private readonly cell: number;
  private readonly bins = new Map<string, number[]>();
  private readonly m: RegionMesh;
  constructor(m: RegionMesh, cell: number) {
    this.m = m;
    this.cell = cell;
    const P = m.positions;
    const T = m.triangles;
    for (let t = 0; t < T.length / 3; t++) {
      const lo = [Infinity, Infinity, Infinity];
      const hi = [-Infinity, -Infinity, -Infinity];
      for (let k = 0; k < 3; k++)
        for (let a = 0; a < 3; a++) {
          const v = P[T[t * 3 + k] * 3 + a];
          lo[a] = Math.min(lo[a], v);
          hi[a] = Math.max(hi[a], v);
        }
      for (let i = Math.floor(lo[0] / cell); i <= Math.floor(hi[0] / cell); i++)
        for (
          let j = Math.floor(lo[1] / cell);
          j <= Math.floor(hi[1] / cell);
          j++
        )
          for (
            let k = Math.floor(lo[2] / cell);
            k <= Math.floor(hi[2] / cell);
            k++
          ) {
            const key = `${i},${j},${k}`;
            const l = this.bins.get(key);
            if (l) l.push(t);
            else this.bins.set(key, [t]);
          }
    }
  }
  /** Nearest distance from p to the mesh (exact within one cell's reach, else the whole mesh). */
  near(p: Vec3): number {
    const c = this.cell;
    const tris = new Set<number>();
    const [i0, j0, k0] = p.map((v) => Math.floor(v / c));
    for (let i = i0 - 1; i <= i0 + 1; i++)
      for (let j = j0 - 1; j <= j0 + 1; j++)
        for (let k = k0 - 1; k <= k0 + 1; k++)
          for (const t of this.bins.get(`${i},${j},${k}`) ?? []) tris.add(t);
    if (tris.size) {
      const sub: RegionMesh = {
        ...this.m,
        triangles: Uint32Array.from(
          [...tris].flatMap((t) => [
            this.m.triangles[t * 3],
            this.m.triangles[t * 3 + 1],
            this.m.triangles[t * 3 + 2],
          ]),
        ),
      };
      const d = nearestOnMesh(sub, p).d;
      if (d <= c) return d;
    }
    return nearestOnMesh(this.m, p).d;
  }
}

/**
 * The gap between the smooth skin (`heights`) and the faceted mesh, sampled every `step` metres
 * over the plan's +x half where the mesh covers it. `part` names a plan place's part for the
 * per-part numbers.
 */
export function skinGap(
  mesh: RegionMesh,
  heights: (x: number, z: number) => { top: number; bot: number },
  step: number,
  tol: number,
  part: (q: V2) => string,
): SkinGap {
  const down = new RayGrid(mesh, [0, -1, 0]);
  const bins = new TriBins(mesh, Math.max(0.1, step * 2));
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  let yTop = -Infinity;
  const P = mesh.positions;
  for (let i = 0; i < P.length; i += 3) {
    x1 = Math.max(x1, P[i]);
    z0 = Math.min(z0, P[i + 2]);
    z1 = Math.max(z1, P[i + 2]);
    yTop = Math.max(yTop, P[i + 1]);
  }
  x0 = 0;
  const out: SkinGap = {
    err: 0,
    at: [0, 0],
    surface: "top",
    within: 1,
    places: 0,
    parts: [],
  };
  let ok = 0;
  const parts = new Map<string, SkinGap["parts"][number]>();
  for (let x = x0 + step / 2; x < x1; x += step)
    for (let z = z0 + step / 2; z < z1; z += step) {
      if (down.cross([x, yTop + 1, z]).length < 2) continue;
      const h = heights(x, z);
      if (!(h.top - h.bot > 1e-3)) continue;
      for (const [y, s] of [
        [h.top, "top"],
        [h.bot, "bottom"],
      ] as const) {
        const d = bins.near([x, y, z]);
        out.places++;
        if (d <= tol) ok++;
        const nm = part([x, z]);
        const e = parts.get(nm) ?? {
          name: nm,
          err: 0,
          at: [x, z] as V2,
          surface: s,
          over: 0,
        };
        if (d > tol) e.over++;
        if (d > e.err) ((e.err = d), (e.at = [x, z]), (e.surface = s));
        parts.set(nm, e);
        if (d > out.err) ((out.err = d), (out.at = [x, z]), (out.surface = s));
      }
    }
  out.within = out.places ? ok / out.places : 1;
  out.parts = [...parts.values()];
  return out;
}
