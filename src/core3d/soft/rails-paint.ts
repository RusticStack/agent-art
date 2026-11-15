// Colour and material on a rails body (soft/rails.ts): the whole body, a band of its cells between
// two named rails (optionally from one z to another), or a part of an end (rim, recess, cap, the
// rings of a round or a taper). A painted triangle carries its material in its region name: the
// role gets `~<material>` (`pod:top-out_side~cowl`), so the material goes wherever the region goes
// (a join, a mirror copy, the facets of a look); a region without `~` has no material stated.
// `materials` names them: a preset of the surface layer (`bare_metal`, `glass`, ...) or numbers.
// Axes: metres, Y up, the body faces +Z, its left is +X.
import { parseColor } from "../../base/color.js";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import { KernelError } from "../kernel/exact/errors.ts";
import { materialOf, type MaterialSpec } from "../surface/materials.ts";

/** One paint statement; later ones win where they overlap. */
export interface RailsPaint {
  material: string;
  /** A band: the cells from rail `from` round to rail `to` (in the order of the rails). */
  from?: string;
  to?: string;
  /** Band: only the cells between these two z (stations), metres. */
  z?: [number, number];
  /** A part of an end: `rim`, `recess`, `cap`, `round`, `taper`, `point` or `all` of it. */
  end?: "front" | "rear";
  part?:
    | "rim"
    | "recess"
    | "cap"
    | "round"
    | "taper"
    | "point"
    | "lip"
    | "lobe"
    | "flush"
    | "all";
}

/** The material a region name carries, or null. */
export const materialOfRegion = (name: string): string | null => {
  const i = name.lastIndexOf("~");
  return i < 0 ? null : name.slice(i + 1);
};

/** The region name with a material on it (one material per region; a later one replaces). */
export const withMaterial = (region: string, mat: string | null): string => {
  if (!mat) return region;
  const i = region.lastIndexOf("~");
  return `${i < 0 ? region : region.slice(0, i)}~${mat}`;
};

const fail = (cause: string, place: string, retry: string) =>
  new KernelError("rails.spec", cause, place, retry);

/** What a cell or cap of a body is, for the paint statements. */
export interface PaintPlace {
  /** Strip index (rail i to the next), or -1 for a cap. */
  strip: number;
  /** z of the station row's two stations (null off the stations: an end's rings or its cap). */
  zs: [number, number] | null;
  /** End and part (rings of an end, or its cap). */
  end?: "front" | "rear";
  part?: string;
}

/** A function from a cell to its material, for one body (checked against its rails). */
export function painter(
  op: string,
  names: string[],
  ring: boolean,
  body: string | undefined,
  paints: RailsPaint[] | undefined,
): (p: PaintPlace) => string | null {
  const R = names.length;
  const bands = (paints ?? []).map((p, n) => {
    if (!p.material)
      throw fail(
        `rails ${op}: paint ${n + 1} names no material`,
        `${op}: paint ${n + 1}`,
        '{ "material": "cowl", "from": "r_cowl", "to": "r_low" }',
      );
    if (p.end) {
      if (p.from || p.to)
        throw fail(
          `rails ${op}: paint ${n + 1} states both an end and a band`,
          `${op}: paint ${n + 1}`,
          'state one: { "end": "front", "part": "recess" } or { "from": "a", "to": "b" }',
        );
      return { p, strips: null as Set<number> | null };
    }
    if (!p.from || !p.to)
      throw fail(
        `rails ${op}: paint ${n + 1} needs "from" and "to" (two rails), or "end" and "part"`,
        `${op}: paint ${n + 1}`,
        `{ "material": "${p.material}", "from": "${names[0]}", "to": "${names[Math.min(2, R - 1)]}" }`,
      );
    const a = names.indexOf(p.from);
    const b = names.indexOf(p.to);
    if (a < 0 || b < 0)
      throw fail(
        `rails ${op}: paint ${n + 1} names rail "${a < 0 ? p.from : p.to}", which is not one of ${names.join(", ")}`,
        `${op}: paint ${n + 1}`,
        "name two rails of this body",
      );
    const strips = new Set<number>();
    if (a <= b) for (let i = a; i < b; i++) strips.add(i);
    else if (ring) for (let i = a; i !== b; i = (i + 1) % R) strips.add(i);
    else for (let i = b; i < a; i++) strips.add(i);
    return { p, strips };
  });
  return (c) => {
    let m: string | null = body ?? null;
    for (const { p, strips } of bands) {
      if (strips) {
        if (c.strip < 0 || !strips.has(c.strip)) continue;
        if (p.z) {
          if (!c.zs) continue;
          const lo = Math.min(p.z[0], p.z[1]) - 1e-9;
          const hi = Math.max(p.z[0], p.z[1]) + 1e-9;
          if (c.zs[0] < lo || c.zs[1] > hi) continue;
        }
        m = p.material;
      } else if (
        c.end === p.end &&
        (p.part === "all" || !p.part || p.part === c.part)
      )
        m = p.material;
    }
    return m;
  };
}

/**
 * The material on most of the area of these triangles (all of the mesh by default), or null when
 * none carries one. The rule for a weld piece and for a triangle the join left without material.
 */
export function mainMaterial(
  m: RegionMesh,
  keep?: (t: number) => boolean,
): string | null {
  const area = new Map<string, number>();
  const P = m.positions;
  for (let t = 0; t < m.region.length; t++) {
    if (keep && !keep(t)) continue;
    const mat = materialOfRegion(m.regions[m.region[t]].name);
    if (!mat) continue;
    const [a, b, c] = [0, 1, 2].map((k) => 3 * m.triangles[3 * t + k]);
    const u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]];
    const v = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    const s = Math.hypot(
      u[1] * v[2] - u[2] * v[1],
      u[2] * v[0] - u[0] * v[2],
      u[0] * v[1] - u[1] * v[0],
    );
    area.set(mat, (area.get(mat) ?? 0) + s);
  }
  let best: string | null = null;
  let most = -1;
  for (const [k, a] of area) if (a > most) ((most = a), (best = k));
  return best;
}

/** Triangles per material (regions without one counted as "none"). */
export function materialCounts(
  m: RegionMesh,
  op?: string,
): Map<string, number> {
  const out = new Map<string, number>();
  for (let t = 0; t < m.region.length; t++) {
    const r = m.regions[m.region[t]];
    if (op && r.op !== op) continue;
    const k = materialOfRegion(r.name) ?? "none";
    out.set(k, (out.get(k) ?? 0) + 1);
  }
  return out;
}

/**
 * For a look: a colour per triangle from its material (named in `defs`, or a preset), `fallback`
 * where none is stated, and the regions whose material is glass.
 */
export function materialLook(
  m: RegionMesh,
  defs: Record<string, MaterialSpec> = {},
  fallback: [number, number, number] = [0.72, 0.72, 0.72],
): { faceColors: Float32Array; regionMaterials: Record<string, string> } {
  const colour = new Map<string, [number, number, number] | null>();
  const glass = new Set<string>();
  const of = (mat: string): [number, number, number] | null => {
    if (colour.has(mat)) return colour.get(mat)!;
    let c: [number, number, number] | null = null;
    try {
      const md = materialOf(defs[mat] ?? mat, defs);
      if (md.glass) glass.add(mat);
      // glass is drawn in its tint when it states one (the colour seen through it)
      const col = md.glass?.tint ?? md.colour;
      if (Array.isArray(col)) c = [col[0], col[1], col[2]];
      else {
        const p = parseColor(col) as number[];
        c = [p[0] / 255, p[1] / 255, p[2] / 255];
      }
    } catch {
      c = null;
    }
    colour.set(mat, c);
    return c;
  };
  const fc = new Float32Array(m.region.length * 3);
  const regionMaterials: Record<string, string> = {};
  for (let t = 0; t < m.region.length; t++) {
    const name = m.regions[m.region[t]].name;
    const mat = materialOfRegion(name);
    const c = (mat && of(mat)) || fallback;
    if (mat && glass.has(mat)) regionMaterials[name] = "glass";
    fc.set(c, t * 3);
  }
  return { faceColors: fc, regionMaterials };
}
