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

/**
 * A bound of a paint along one axis: a number (a plane), or a line of [t, value] points: for `z`
 * the z at each x (seen from above), for `x` the x at each z (seen from above), for `y` the y at
 * each z (seen from the side). Past its ends a line keeps its end value.
 */
export type PaintBound = number | [number, number][];

/** A line in a view's plane: top/bottom [x, z], left/right [z, y], front/back [x, y], metres. */
export interface ViewLine {
  view: "top" | "bottom" | "left" | "right" | "front" | "back";
  points: [number, number][];
}

/** One paint statement; later ones win where they overlap. */
export interface RailsPaint {
  material: string;
  /** A band: the cells from rail `from` round to rail `to` (in the order of the rails). */
  from?: string;
  to?: string;
  /**
   * Only between these two z, metres: numbers, or lines [[x, z], ...] seen from above. The cells
   * are cut on the bound, so the edge is exact (`"edge": "cells"`: whole cells only, as before).
   */
  z?: [PaintBound, PaintBound];
  /** Only between these two x: numbers, or lines [[z, x], ...] seen from above (|x| when mirrored). */
  x?: [PaintBound, PaintBound];
  /** Only between these two heights: numbers, or lines [[z, y], ...] seen from the side. */
  y?: [PaintBound, PaintBound];
  /**
   * Only inside a closed line on the surface: [[x, z], ...] seen from above, { view, points } in
   * another view, or points [x, y, z] in metres carried onto the body (the faces turned to it).
   */
  inside?: [number, number][] | [number, number, number][] | ViewLine;
  /** `exact` (default): cells cut on the bounds; `cells`: whole cells within them only (as before). */
  edge?: "exact" | "cells";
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
    | "disc"
    | "disc_rim"
    | "slats"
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
  /** The middle of the cell or triangle, metres (bounds and lines are tested there). */
  c?: [number, number, number];
  /** Its outward normal (for a line inside a view: the faces turned to that view). */
  n?: [number, number, number];
}

type V3 = [number, number, number];
/** A view's plane: the two coordinates seen (a across, b up), the axis looked along and its sign. */
export const VIEWS = {
  top: { a: 0, b: 2, axis: 1, sign: 1 },
  bottom: { a: 0, b: 2, axis: 1, sign: -1 },
  left: { a: 2, b: 1, axis: 0, sign: 1 },
  right: { a: 2, b: 1, axis: 0, sign: -1 },
  front: { a: 0, b: 1, axis: 2, sign: 1 },
  back: { a: 0, b: 1, axis: 2, sign: -1 },
} as const;
export type ViewName = keyof typeof VIEWS;

/** A line's value at t (points [t, value], sorted by t; past its ends its end value). */
export function valueAt(line: [number, number][], t: number): number {
  const s = [...line].sort((p, q) => p[0] - q[0]);
  if (t <= s[0][0]) return s[0][1];
  const n = s.length - 1;
  if (t >= s[n][0]) return s[n][1];
  for (let i = 1; i <= n; i++)
    if (t <= s[i][0]) {
      const [t0, v0] = s[i - 1];
      const [t1, v1] = s[i];
      return t1 - t0 < 1e-12 ? v1 : v0 + ((v1 - v0) * (t - t0)) / (t1 - t0);
    }
  return s[n][1];
}

/** A place and normal of a mirrored body taken to its +x side. */
export const toPlusX = (c: V3, n?: V3): { c: V3; n?: V3 } =>
  c[0] >= 0
    ? { c, n }
    : { c: [-c[0], c[1], c[2]], n: n ? [-n[0], n[1], n[2]] : undefined };

/** Whether a place (on a body's +x side when mirrored) lies inside a view line, facing it. */
export function insideView(
  L: ViewLine,
  c: V3,
  n: V3 | undefined,
  mirror: boolean,
): boolean {
  const view = mirror && L.view === "right" ? "left" : L.view;
  const V = VIEWS[view];
  const pl = mirror ? toPlusX(c, n) : { c, n };
  if (pl.n && pl.n[V.axis] * V.sign <= 0) return false;
  const p: [number, number] = [pl.c[V.a], pl.c[V.b]];
  let inside = false;
  const loop = L.points;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const a = loop[i];
    const b = loop[j];
    if (
      a[1] > p[1] !== b[1] > p[1] &&
      p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]
    )
      inside = !inside;
  }
  return inside;
}

/** Whether a paint has bounds or lines that cut cells (its edge is made exact). */
export function paintCuts(p: RailsPaint, stations: number[]): boolean {
  if (p.end || p.edge === "cells") return false;
  if (p.inside || p.x || p.y) return true;
  if (!p.z) return false;
  return p.z.some(
    (b) =>
      typeof b !== "number" ||
      (b > stations[0] + 1e-9 &&
        b < stations[stations.length - 1] - 1e-9 &&
        !stations.some((s) => Math.abs(s - b) < 1e-6)),
  );
}

/** A function from a cell to its material, for one body (checked against its rails). */
export function painter(
  op: string,
  names: string[],
  ring: boolean,
  body: string | undefined,
  paints: RailsPaint[] | undefined,
  opts: {
    /** A half section mirrored about x 0: x bounds and lines read |x|. */
    mirror?: boolean;
    /** Lines stated as points in metres, as resolved to a view (unresolved: not painted yet). */
    resolved?: Map<RailsPaint, ViewLine>;
  } = {},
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
    for (const k of ["z", "x", "y"] as const) {
      const bd = p[k];
      if (
        bd !== undefined &&
        (!Array.isArray(bd) ||
          bd.length !== 2 ||
          bd.some(
            (q) =>
              typeof q !== "number" &&
              !(
                Array.isArray(q) &&
                q.length >= 1 &&
                q.every((r) => Array.isArray(r) && r.length === 2)
              ),
          ))
      )
        throw fail(
          `rails ${op}: paint ${n + 1}'s "${k}" is not two bounds (each a number, or a line [[${k === "z" ? "x, z" : k === "x" ? "z, x" : "z, y"}], ...])`,
          `${op}: paint ${n + 1}`,
          `"${k}": [-1.2, [[0, 0.4], [0.3, 0.2]]]`,
        );
    }
    if (p.inside && !p.from && !p.to) return { p, strips: "all" as const };
    if (!p.from || !p.to)
      throw fail(
        `rails ${op}: paint ${n + 1} needs "from" and "to" (two rails), or "end" and "part"${p.inside ? "" : ', or "inside" (a closed line)'}`,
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
  const mirror = !!opts.mirror;
  // one bound: is v on the inner side of it (lower bound: v >= it), read at t
  const pass = (
    b: PaintBound,
    lower: boolean,
    v: number,
    t: number,
    cell: [number, number] | null,
  ): boolean => {
    if (typeof b === "number") {
      if (cell) {
        // a station bound: the whole cell is on one side
        if (lower ? cell[0] >= b - 1e-9 : cell[1] <= b + 1e-9) return true;
        if (lower ? cell[1] <= b + 1e-9 : cell[0] >= b - 1e-9) return false;
      }
      return lower ? v >= b - 1e-9 : v <= b + 1e-9;
    }
    const at = valueAt(b, t);
    return lower ? v >= at - 1e-9 : v <= at + 1e-9;
  };
  // a pair of bounds in either order: numbers sorted; a line and a number, or two lines, as stated
  const between = (
    pair: [PaintBound, PaintBound],
    v: number,
    t: number,
    cell: [number, number] | null,
  ) => {
    let [lo, hi] = pair;
    if (typeof lo === "number" && typeof hi === "number" && lo > hi)
      [lo, hi] = [hi, lo];
    else if (typeof lo !== "number" || typeof hi !== "number") {
      // which is lower: compared at t
      const l = typeof lo === "number" ? lo : valueAt(lo, t);
      const h = typeof hi === "number" ? hi : valueAt(hi, t);
      if (l > h) [lo, hi] = [hi, lo];
    }
    return pass(lo, true, v, t, cell) && pass(hi, false, v, t, cell);
  };
  return (c) => {
    let m: string | null = body ?? null;
    for (const { p, strips } of bands) {
      if (strips) {
        if (c.strip < 0 || (strips !== "all" && !strips.has(c.strip))) continue;
        const cells = p.edge === "cells";
        if (p.z) {
          if (!c.zs) continue;
          if (cells || !c.c) {
            const nums = p.z.filter((q): q is number => typeof q === "number");
            if (nums.length === 2) {
              const lo = Math.min(nums[0], nums[1]) - 1e-9;
              const hi = Math.max(nums[0], nums[1]) + 1e-9;
              if (c.zs[0] < lo || c.zs[1] > hi) continue;
            } else if (!c.c) continue;
          }
          if (c.c && !cells) {
            const x = mirror ? Math.abs(c.c[0]) : c.c[0];
            if (!between(p.z, c.c[2], x, c.zs)) continue;
          }
        }
        if (p.x || p.y || p.inside) {
          if (!c.c) continue;
          const x = mirror ? Math.abs(c.c[0]) : c.c[0];
          if (p.x && !between(p.x, x, c.c[2], null)) continue;
          if (p.y && !between(p.y, c.c[1], c.c[2], null)) continue;
          if (p.inside) {
            const L: ViewLine | undefined = Array.isArray(p.inside)
              ? p.inside.length && (p.inside[0] as number[]).length === 3
                ? opts.resolved?.get(p)
                : { view: "top", points: p.inside as [number, number][] }
              : p.inside;
            if (!L || !insideView(L, c.c, c.n, mirror)) continue;
          }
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
