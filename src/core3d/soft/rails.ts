// Kind `rails`: a body whose panel layout is stated, not found by a triangulator. An ordered list
// of named rails runs once round the half section (top centre line to bottom centre line, mirrored
// about x 0), or round a closed ring (`mirror: false`); each rail is a 3D polyline along the length
// from a few points (metres, or read from the views). Stations cross the rails at a few z values
// (stated, or `auto` where the rails bend). At each station each rail has one point. Between two
// neighbouring rails and two neighbouring stations lies one cell: one flat panel (a quad within
// `flat` degrees of planar), else two triangles along the diagonal its strip agrees on. That is the
// whole mesh: no triangulator, no inserted points. Rails that run together make their cells
// triangles or nothing (never a zero-area face). A second rails body may share a rail of an earlier
// one over a stretch (`shares`): its first and last rails are that body's rail and the next one,
// the two open sides there are left out, and both are one closed piece with the same vertices.
// Axes: metres, Y up, the body faces +Z, its left is +X.
import { KernelError } from "../kernel/exact/errors.ts";
import { makeMesh, type RegionMesh, type Vec3 } from "../kernel/mesh/types.ts";
import { checkMesh } from "../kernel/mesh/validity.ts";
import type { References } from "../ref/refset.ts";
import { findOutline, outlineWorld, viewFrame } from "../ref/views.ts";
import { outlineNumbers } from "../compare/outlines.ts";
import { drawLines, regionFilter, type DrawnLine } from "./drawn.ts";
import type { SoftBody } from "./types.ts";
import {
  distinct,
  earClip,
  endOf,
  insetLoop,
  loopPlane,
  roundRings,
  shearRing,
  shiftLoop,
  taperLoop,
  type RailsEnd,
  type RailsEndSpec,
} from "./rails-ends.ts";
import { measureRails, type RailsMeasure } from "./rails-reply.ts";
import { expandSections, type SectionsSpec } from "./rails-sections.ts";

type V2 = [number, number];

/** A rail's point taken from another rail at a z, moved by `dx`, `dy` (metres, default 0). */
export interface RailPointOn {
  on: string;
  z: number;
  dx?: number;
  dy?: number;
}

/**
 * A rail read from the views: x and z from a top-view outline (stored name, or a polyline [x, z]
 * in metres) or a stated `x`; its height from a side-view outline (stored name, or a polyline
 * [z, y]) or a stated `y`.
 */
export interface RailFromViews {
  top?: string | V2[];
  /** Top outline: take the crossing whose x lies in this range (default the outermost). */
  within?: [number, number];
  /** Top outline: the outermost (default) or innermost crossing in that range. */
  crossing?: "outer" | "inner";
  x?: number;
  side?: string | V2[];
  /** Side outline: its top, bottom or middle at each z (default top). */
  edge?: "top" | "bottom" | "middle";
  y?: number;
  /** The stretch along the length to read (default the outline's). */
  from?: number;
  to?: number;
  /** The z values to read it at (default the outlines' corners, simplified to `step`). */
  at?: number[];
  /** Simplification tolerance, metres (default 0.02). */
  step?: number;
  picture?: string;
}

export interface RailSpec {
  name: string;
  /** Points along the length: [x, y, z] metres, or { on: <rail>, z } (that rail's point there). */
  points?: (Vec3 | RailPointOn)[];
  /** Read from the views instead of (or before) `points`. */
  views?: RailFromViews;
  /** Runs together with another rail over a stretch of the length (shares its points there). */
  with?: { rail: string; from: number; to: number }[];
  /** Between its points: straight (default) or a smooth curve sampled at the stations. */
  curve?: "straight" | "smooth";
  /**
   * `sharp` (default): the panels meet at their angle; `soft`: shaded smooth across it in an
   * export (its edges are kept in `rails.soft`, not in the mesh's hard edges).
   */
  fold?: "sharp" | "soft";
}

export interface RailsSpec extends SectionsSpec {
  /**
   * Ordered round the section: the first and last on the centre line when mirrored. With a
   * `section`: only rails that replace a section rail by name (points, views) or add a `with`.
   */
  rails: RailSpec[];
  /** z values, or `{ auto: true, max }`: where the rails bend, at most `max` (default 12). */
  stations?:
    number[] | { auto: true; max?: number; gap?: number; add?: number[] };
  /** true (default): a half section mirrored about x 0; false: a closed ring of rails. */
  mirror?: boolean;
  /** How the ends close (default flat; a ring collapsed to a point or a line needs no cap). */
  ends?: { front?: RailsEndSpec; rear?: RailsEndSpec };
  /** A quad within this many degrees of planar is one panel (default 0.5). */
  flat?: number;
  /**
   * This body's first rail is rail `rail` of body `of` and its last rail that body's next rail
   * (toward its last, or `and`) over z `from` to `to`: same vertices, the two sides between them
   * left out, one closed piece. Its rails there are taken from the other body.
   */
  shares?: { rail: string; of: string; from: number; to: number; and?: string };
  /** Lines drawn on the panels (not built): plan [x, z], seen from the top or bottom. */
  drawn?: {
    name: string;
    line: V2[];
    surface?: "top" | "bottom";
    kind?: DrawnLine["kind"];
    by?: number;
    mirror?: boolean;
  }[];
  /** Stored outlines to measure this body against (its reply's outline gaps). */
  outlines?: string[];
  origin_px?: Record<string, V2>;
}

/** What a rails body keeps for later steps (a canopy's foot row, an export's soft normals). */
export interface RailsInfo {
  names: string[];
  stations: number[];
  mirror: boolean;
  /** The point of a rail at a station z (as built), or null off its stations. */
  at: (rail: string, z: number) => Vec3 | null;
  /** Rail edges of `soft` folds, vertex pairs (an export smooths its normals across them). */
  soft: Uint32Array;
  measure: RailsMeasure;
}

export type RailsBody = SoftBody & { rails: RailsInfo };

const fail = (cause: string, place: string, retry: string) =>
  new KernelError("rails.spec", cause, place, retry);

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** A rail resolved: stated points sorted by z, and how it is read between them. */
interface Rail {
  name: string;
  pts: Vec3[];
  curve: "straight" | "smooth";
  fold: "sharp" | "soft";
  with: { rail: number; from: number; to: number }[];
  words?: string;
}

/** A polyline or closed outline [a, b] crossed by the line a = v: the b values there. */
function crossings(pts: V2[], v: number, closed: boolean): number[] {
  const out: number[] = [];
  const n = pts.length;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const p = pts[i];
    const q = pts[(i + 1) % n];
    if ((p[0] - v) * (q[0] - v) > 0) continue;
    if (Math.abs(q[0] - p[0]) < 1e-12) out.push(p[1], q[1]);
    else out.push(p[1] + ((v - p[0]) / (q[0] - p[0])) * (q[1] - p[1]));
  }
  return out;
}

/** Douglas-Peucker on (z, value) points sorted by z. */
function simplify(pts: V2[], tol: number): V2[] {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const rec = (a: number, b: number) => {
    let best = -1;
    let d = tol;
    for (let i = a + 1; i < b; i++) {
      const t = (pts[i][0] - pts[a][0]) / (pts[b][0] - pts[a][0] || 1e-12);
      const e = Math.abs(pts[a][1] + t * (pts[b][1] - pts[a][1]) - pts[i][1]);
      if (e > d) ((d = e), (best = i));
    }
    if (best > 0) {
      keep[best] = 1;
      rec(a, best);
      rec(best, b);
    }
  };
  rec(0, pts.length - 1);
  return pts.filter((_, i) => keep[i]);
}

/** A rail's points read off the views (see RailFromViews). */
export function railFromViews(
  name: string,
  v: RailFromViews,
  refs: References | undefined,
  origin: RailsSpec["origin_px"],
): { pts: Vec3[]; words: string } {
  const need = (what: string) => {
    if (!refs)
      throw fail(
        `rail ${name}: ${what} names a stored outline, but no reference set was given`,
        `rail ${name}`,
        "give the points in metres instead, or build it in a craft with its references",
      );
    return refs;
  };
  // top view: [z, x] pairs along its outline; side view: [z, y]
  const read = (
    o: string | V2[],
    view: "top" | "side",
  ): { pts: V2[]; closed: boolean; label: string } => {
    if (typeof o !== "string")
      return {
        pts:
          view === "top"
            ? o.map((p) => [p[1], p[0]] as V2)
            : o.map((p) => [p[0], p[1]] as V2),
        closed: false,
        label: `a polyline of ${o.length} points`,
      };
    const R = need(`"${o}"`);
    const ol = findOutline(R, o, v.picture);
    const f = viewFrame(R, ol.picture, { origin_px: origin });
    const want = view === "top" ? ["top", "bottom"] : ["left", "right"];
    if (!want.includes(f.view))
      throw fail(
        `rail ${name}: outline ${o} is in the ${f.view} view; ${view === "top" ? "x comes from a top view outline" : "the height comes from a side (left or right) view outline"}`,
        `rail ${name}`,
        view === "top"
          ? '{ "views": { "top": "top_all", "side": "left_hull" } }'
          : '{ "views": { "x": 0, "side": "left_hull", "edge": "top" } }',
      );
    const w = outlineWorld(ol, f, 2);
    return {
      pts: w.map((p) => [p[2], view === "top" ? p[0] : p[1]] as V2),
      closed: ol.closed !== false,
      label: `outline ${o} (${f.view} view)`,
    };
  };
  const top = v.top !== undefined ? read(v.top, "top") : null;
  const side = v.side !== undefined ? read(v.side, "side") : null;
  if (!top && v.x === undefined)
    throw fail(
      `rail ${name}: views need its x: "top" (a top view outline or [x, z] points) or "x"`,
      `rail ${name}`,
      '{ "views": { "top": "top_all", "within": [0, 1.2], "side": "left_hull", "edge": "top" } }',
    );
  if (!side && v.y === undefined)
    throw fail(
      `rail ${name}: views need its height: "side" (a side view outline or [z, y] points) or "y"`,
      `rail ${name}`,
      '{ "views": { "top": "top_all", "y": -0.1 } }',
    );
  const zsOf = (s: { pts: V2[] }) => s.pts.map((p) => p[0]);
  const all = [...(top ? zsOf(top) : []), ...(side ? zsOf(side) : [])];
  const lo = Math.max(
    v.from ?? -Infinity,
    top ? Math.min(...zsOf(top)) : -Infinity,
    side ? Math.min(...zsOf(side)) : -Infinity,
  );
  const hi = Math.min(
    v.to ?? Infinity,
    top ? Math.max(...zsOf(top)) : Infinity,
    side ? Math.max(...zsOf(side)) : Infinity,
  );
  if (!(hi > lo))
    throw fail(
      `rail ${name}: the outlines have no stretch of the length in common (z ${r3(lo)} to ${r3(hi)})`,
      `rail ${name}`,
      'state "from" and "to" inside both outlines',
    );
  const xAt = (z: number): number | null => {
    if (!top) return v.x!;
    let c = crossings(top.pts, z, top.closed);
    if (v.within)
      c = c.filter((x) => x >= v.within![0] - 1e-9 && x <= v.within![1] + 1e-9);
    else c = c.filter((x) => x >= -1e-9);
    if (!c.length) return null;
    return v.crossing === "inner" ? Math.min(...c) : Math.max(...c);
  };
  const yAt = (z: number): number | null => {
    if (!side) return v.y!;
    const c = crossings(side.pts, z, side.closed);
    if (!c.length) return null;
    const e = v.edge ?? "top";
    return e === "top"
      ? Math.max(...c)
      : e === "bottom"
        ? Math.min(...c)
        : (Math.max(...c) + Math.min(...c)) / 2;
  };
  // where to read it: stated, else the outlines' corners simplified (x and y each)
  // (a closed outline's end is often an upright line: read 2 cm inside it, at most 1 % of it)
  const eps = Math.min(0.02, (hi - lo) * 0.01);
  let zs: number[];
  if (v.at?.length) zs = v.at.filter((z) => z >= lo - 1e-9 && z <= hi + 1e-9);
  else {
    const grid = new Set<number>([lo, hi]);
    for (const z of all) if (z > lo + eps && z < hi - eps) grid.add(z);
    const dense = [...grid].sort((a, b) => a - b);
    const tol = v.step ?? 0.02;
    const xs: V2[] = [];
    const ys: V2[] = [];
    for (const z of dense) {
      const x = xAt(z);
      const y = yAt(z);
      if (x !== null) xs.push([z, x]);
      if (y !== null) ys.push([z, y]);
    }
    const keep = new Set<number>([lo, hi]);
    if (top) for (const p of simplify(xs, tol)) keep.add(p[0]);
    if (side) for (const p of simplify(ys, tol)) keep.add(p[0]);
    zs = [...keep].sort((a, b) => a - b);
  }
  const pts: Vec3[] = [];
  let missed = 0;
  for (const z of zs) {
    // at the stretch's ends a closed outline may touch at one point only: read just inside
    const zz = z <= lo + eps ? lo + eps : z >= hi - eps ? hi - eps : z;
    const x = xAt(zz);
    const y = yAt(zz);
    if (x === null || y === null) {
      missed++;
      continue;
    }
    pts.push([x, y, z]);
  }
  if (pts.length < 2)
    throw fail(
      `rail ${name}: fewer than two points found on the views between z ${r3(lo)} and ${r3(hi)}`,
      `rail ${name}`,
      'narrow "within" to the x range of the edge, or give "from" and "to"',
    );
  return {
    pts,
    words: `rail ${name}: ${pts.length} points read from the views (x: ${top ? `${top.label}${v.within ? ` within x ${v.within[0]} to ${v.within[1]}` : ", outermost"}` : `stated ${v.x}`}; height: ${side ? `${side.label}, its ${v.edge ?? "top"}` : `stated ${v.y}`}), z ${r3(lo)} to ${r3(hi)}${missed ? `; ${missed} places with no crossing skipped` : ""}`,
  };
}

/** The rails of one body resolved: stated points, view points, points on other rails. */
function resolveRails(
  op: string,
  spec: RailsSpec,
  refs: References | undefined,
): { rails: Rail[]; words: string[] } {
  let pre: string[] | undefined;
  if (spec.section || spec.sections?.length) {
    const ex = expandSections(
      op,
      spec,
      (name, v) => railFromViews(name, v, refs, spec.origin_px),
      refs,
    );
    spec = { ...spec, rails: ex.rails };
    pre = ex.words;
  }
  if (!spec.rails?.length || spec.rails.length < 2)
    throw fail(
      `rails ${op}: needs two or more rails round the section`,
      op,
      '{ "rails": [{ "name": "top_centre", "points": [[0, 0.5, -4], [0, 0.5, 4]] }, { "name": "edge", "points": [[1, 0, -4], [1, 0, 4]] }, { "name": "keel", "points": [[0, -0.4, -4], [0, -0.4, 4]] }] }',
    );
  const index = new Map<string, number>();
  spec.rails.forEach((r, i) => {
    if (index.has(r.name))
      throw fail(
        `rails ${op}: two rails named ${r.name}`,
        op,
        "name each rail once",
      );
    index.set(r.name, i);
  });
  const idx = (name: string, by: string) => {
    const i = index.get(name);
    if (i === undefined)
      throw fail(
        `rails ${op}: ${by} names rail "${name}", which is not one of ${[...index.keys()].join(", ")}`,
        `${op}: ${by}`,
        "name a rail of this body",
      );
    return i;
  };
  const words: string[] = [...(pre ?? [])];
  const rails: Rail[] = spec.rails.map((s) => {
    let pts: Vec3[] = [];
    let w: string | undefined;
    if (s.views) {
      const r = railFromViews(s.name, s.views, refs, spec.origin_px);
      pts = r.pts;
      w = r.words;
      words.push(r.words);
    }
    return {
      name: s.name,
      pts,
      curve: s.curve ?? "straight",
      fold: s.fold ?? "sharp",
      with: (s.with ?? []).map((x) => ({
        rail: idx(x.rail, `rail ${s.name} "with"`),
        from: Math.min(x.from, x.to),
        to: Math.max(x.from, x.to),
      })),
      ...(w ? { words: w } : {}),
    };
  });
  // points on other rails: resolved once those rails are known (repeat until settled)
  const pending = spec.rails.map((s) => s.points ?? []);
  const done = new Uint8Array(rails.length);
  for (let pass = 0; pass <= rails.length; pass++) {
    let progressed = false;
    for (let i = 0; i < rails.length; i++) {
      if (done[i]) continue;
      const refsTo = pending[i]
        .filter((p): p is RailPointOn => !Array.isArray(p))
        .map((p) => idx(p.on, `rail ${rails[i].name} point`));
      if (refsTo.some((j) => !done[j] && j !== i)) continue;
      const own: Vec3[] = [...rails[i].pts];
      for (const p of pending[i]) {
        if (Array.isArray(p)) own.push([p[0], p[1], p[2]]);
        else {
          const j = idx(p.on, `rail ${rails[i].name} point`);
          if (j === i)
            throw fail(
              `rail ${rails[i].name}: a point on itself`,
              `rail ${rails[i].name}`,
              "name another rail in { on, z }",
            );
          const q = evalRail(rails, j, p.z);
          own.push([q[0] + (p.dx ?? 0), q[1] + (p.dy ?? 0), q[2]]);
        }
      }
      own.sort((a, b) => a[2] - b[2]);
      for (let k = 1; k < own.length; k++)
        if (own[k][2] - own[k - 1][2] < 1e-9)
          throw fail(
            `rail ${rails[i].name}: two points at z ${r3(own[k][2])}; a rail has one point per z`,
            `rail ${rails[i].name} at z ${r3(own[k][2])}`,
            "a step along the length is two stations close together (1 cm apart), or an end ring",
          );
      rails[i].pts = own;
      if (!own.length && !rails[i].with.length)
        throw fail(
          `rail ${rails[i].name}: no points (give "points", "views", or "with" over the whole length)`,
          `rail ${rails[i].name}`,
          '{ "name": "edge", "points": [[1, 0, -4], [1, 0, 4]] }',
        );
      done[i] = 1;
      progressed = true;
    }
    if (done.every((d) => d)) break;
    if (!progressed)
      throw fail(
        `rails ${op}: rail points refer to each other in a loop (${rails
          .filter((_, i) => !done[i])
          .map((r) => r.name)
          .join(", ")})`,
        op,
        "give one of them its own points in metres",
      );
  }
  return { rails, words };
}

/** A rail's point at z (straight or smooth between its points; its `with` stretches first). */
function evalRail(rails: Rail[], i: number, z: number, depth = 0): Vec3 {
  if (depth > rails.length)
    throw fail(
      `rail ${rails[i].name}: "with" stretches refer to each other in a loop at z ${r3(z)}`,
      `rail ${rails[i].name}`,
      "let only one of the two rails name the other",
    );
  const r = rails[i];
  for (const w of r.with)
    if (z >= w.from - 1e-9 && z <= w.to + 1e-9)
      return evalRail(rails, w.rail, z, depth + 1);
  const p = r.pts;
  if (!p.length) {
    // only "with" stretches: the nearest one's rail
    const w = r.with.reduce((a, b) =>
      Math.min(Math.abs(z - a.from), Math.abs(z - a.to)) <=
      Math.min(Math.abs(z - b.from), Math.abs(z - b.to))
        ? a
        : b,
    );
    return evalRail(
      rails,
      w.rail,
      Math.min(w.to, Math.max(w.from, z)),
      depth + 1,
    );
  }
  // past its ends: its end point carried to that z
  if (z <= p[0][2]) return [p[0][0], p[0][1], z];
  if (z >= p[p.length - 1][2]) {
    const e = p[p.length - 1];
    return [e[0], e[1], z];
  }
  let k = 0;
  while (k + 1 < p.length && p[k + 1][2] < z) k++;
  const a = p[k];
  const b = p[k + 1];
  if (z === b[2]) return [...b] as Vec3;
  const h = b[2] - a[2];
  const t = (z - a[2]) / h;
  if (r.curve === "smooth" && p.length > 2) {
    // a Hermite curve in x(z) and y(z), tangents from the neighbours
    const tan = (j: number, c: 0 | 1) => {
      const lo = p[Math.max(0, j - 1)];
      const hi = p[Math.min(p.length - 1, j + 1)];
      return (hi[c] - lo[c]) / (hi[2] - lo[2] || 1e-12);
    };
    const h00 = 2 * t ** 3 - 3 * t ** 2 + 1;
    const h10 = t ** 3 - 2 * t ** 2 + t;
    const h01 = -2 * t ** 3 + 3 * t ** 2;
    const h11 = t ** 3 - t ** 2;
    const f = (c: 0 | 1) =>
      h00 * a[c] + h10 * h * tan(k, c) + h01 * b[c] + h11 * h * tan(k + 1, c);
    return [f(0), f(1), z];
  }
  return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), z];
}

/** Stations: stated, or where the rails bend (largest turns first, at most `max`). */
function chooseStations(
  op: string,
  spec: RailsSpec,
  rails: Rail[],
): { zs: number[]; words: string[] } {
  const zAll = rails.flatMap((r) => r.pts.map((p) => p[2]));
  const z0 = Math.min(...zAll);
  const z1 = Math.max(...zAll);
  const words: string[] = [];
  const st = spec.stations;
  if (Array.isArray(st)) {
    const zs = [...new Set(st)].sort((a, b) => a - b);
    if (zs.length < 2)
      throw fail(
        `rails ${op}: needs two or more stations`,
        op,
        '"stations": { "auto": true, "max": 10 }',
      );
    return {
      zs,
      words: [`stations: ${zs.length} stated, z ${zs.map(r3).join(", ")}`],
    };
  }
  const max = Math.max(2, st?.max ?? 12);
  const gap = st?.gap ?? 0.02 * (z1 - z0);
  const tol = 0.005;
  // forced: the ends, where a rail starts or stops running with another, stated additions
  const kept = new Set<number>([z0, z1]);
  for (const r of rails)
    for (const w of r.with)
      for (const z of [w.from, w.to]) if (z > z0 && z < z1) kept.add(z);
  for (const z of st?.add ?? []) if (z > z0 && z < z1) kept.add(z);
  // candidates: every stated point's z; each time the one where a rail leaves the line between
  // the stations round it most is added (rails bend most there), until `max` or within `tol`
  const cand = [
    ...new Set(rails.flatMap((r) => r.pts.map((p) => p[2]))),
  ].filter((z) => z > z0 && z < z1);
  const leave = (z: number, set: number[]): { d: number; rail: string } => {
    let lo = -Infinity;
    let hi = Infinity;
    for (const s of set) {
      if (s <= z && s > lo) lo = s;
      if (s >= z && s < hi) hi = s;
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi - lo < 1e-12)
      return { d: 0, rail: "" };
    const t = (z - lo) / (hi - lo);
    let d = 0;
    let rail = "";
    for (let i = 0; i < rails.length; i++) {
      const p = evalRail(rails, i, z);
      const a = evalRail(rails, i, lo);
      const b = evalRail(rails, i, hi);
      const e = Math.hypot(
        p[0] - (a[0] + t * (b[0] - a[0])),
        p[1] - (a[1] + t * (b[1] - a[1])),
      );
      if (e > d) ((d = e), (rail = rails[i].name));
    }
    return { d, rail };
  };
  for (;;) {
    const set = [...kept];
    let best = { z: NaN, d: tol, rail: "" };
    for (const z of cand) {
      if (set.some((k) => Math.abs(k - z) < gap)) continue;
      const l = leave(z, set);
      if (l.d > best.d) best = { z, d: l.d, rail: l.rail };
    }
    if (Number.isNaN(best.z) || kept.size >= max) break;
    kept.add(best.z);
  }
  const zs = [...kept].sort((a, b) => a - b);
  let worst = { z: 0, d: 0, rail: "" };
  for (const z of cand) {
    const l = leave(z, zs);
    if (l.d > worst.d) worst = { z, ...l };
  }
  words.push(
    `stations: ${zs.length} auto (where the rails bend most, at most ${max}): z ${zs.map(r3).join(", ")}`,
  );
  if (worst.d > tol)
    words.push(
      `rails straightened between stations by at most ${r3(worst.d)} m (rail ${worst.rail} at z ${r3(worst.z)}); raise "max" or add the z to "stations": { "add": [${r3(worst.z)}] }`,
    );
  return { zs, words };
}

/** The part of an end a ring of it is (a cell between rings takes the outer ring's part). */
export type EndPart = "rim" | "recess" | "taper" | "round" | "point";

/** One body during the build. */
interface Work {
  op: string;
  spec: RailsSpec;
  rails: Rail[];
  names: string[];
  mirror: boolean;
  zs: number[];
  /** P[s][r]: station rings. */
  P: Vec3[][];
  words: string[];
  share?: { host: number; rail: number; and: number; from: number; to: number };
  /** The rings of the whole body: rear extras, stations, front extras (half rings if mirrored). */
  rings: Vec3[][];
  /** Per ring: a station, or the end part it is (rim, recess, taper, round, point). */
  ringKind: (EndPart | "station")[];
  /** Index in `rings` of the first and last station ring. */
  first: number;
  last: number;
  ends: { front: RailsEnd; rear: RailsEnd };
  endWords: string[];
  caps: { front: "cap" | "none" | "apex"; rear: "cap" | "none" | "apex" };
}

/** Vertex store, welded by position (shared rails and the mirror seam become one vertex). */
class Store {
  pos: number[] = [];
  private map = new Map<string, number>();
  id(p: Vec3): number {
    const k = `${Math.round(p[0] * 1e6)},${Math.round(p[1] * 1e6)},${Math.round(p[2] * 1e6)}`;
    let v = this.map.get(k);
    if (v === undefined) {
      v = this.pos.length / 3;
      this.pos.push(p[0], p[1], p[2]);
      this.map.set(k, v);
    }
    return v;
  }
  p(v: number): Vec3 {
    return [this.pos[v * 3], this.pos[v * 3 + 1], this.pos[v * 3 + 2]];
  }
}

/** One emitted triangle with where it came from. */
export interface RailsTri {
  v: [number, number, number];
  body: number;
  region: string;
  /** A station cell: its strip (rail index i to i+1, wrapping on a ring) and row (ring k to k+1). */
  strip?: number;
  row?: number;
  /** The mirror copy of a half cell. */
  mirrored?: boolean;
  /** The cell had two of its corners together (a rail ran into its neighbour). */
  merged?: boolean;
  /** The cell is one flat panel (its two triangles in one plane within `flat`). */
  flat?: boolean;
  /** Index of the cell (pairs a quad's two triangles). */
  cell?: number;
  drop?: boolean;
}

const vsub = (a: Vec3, b: Vec3): Vec3 => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
];
const vcross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const vlen = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const triArea = (a: Vec3, b: Vec3, c: Vec3) =>
  vlen(vcross(vsub(b, a), vsub(c, a))) / 2;
function triLeast(a: Vec3, b: Vec3, c: Vec3): number {
  const ang = (o: Vec3, p: Vec3, q: Vec3) => {
    const x = vsub(p, o);
    const y = vsub(q, o);
    const l = vlen(x) * vlen(y);
    return l > 0
      ? (Math.acos(
          Math.max(
            -1,
            Math.min(1, (x[0] * y[0] + x[1] * y[1] + x[2] * y[2]) / l),
          ),
        ) *
          180) /
          Math.PI
      : 0;
  };
  return Math.min(ang(a, b, c), ang(b, c, a), ang(c, a, b));
}
const turnDeg = (a: Vec3, b: Vec3, c: Vec3, d: Vec3) => {
  // the angle between the normals of triangles (a, b, c) and (a, c, d)
  const n1 = vcross(vsub(b, a), vsub(c, a));
  const n2 = vcross(vsub(c, a), vsub(d, a));
  const l = vlen(n1) * vlen(n2);
  if (l < 1e-20) return 0;
  return (
    (Math.acos(
      Math.max(
        -1,
        Math.min(1, (n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2]) / l),
      ),
    ) *
      180) /
    Math.PI
  );
};

export interface RailsGroupInput {
  op: string;
  spec: RailsSpec;
}

export interface RailsGroupResult {
  mesh: RegionMesh;
  /** Per body (same order as the input): its reply and what later steps need. */
  bodies: RailsBody[];
  tris: RailsTri[];
  /** Group reply lines (sharing). */
  words: string[];
}

/** The mirror of a point across x 0. */
const mx = (p: Vec3): Vec3 => [-p[0], p[1], p[2]];

/** The whole loop of a ring: a mirrored body's half ring and its mirror back to the start. */
function fullLoop(w: Pick<Work, "mirror">, ring: Vec3[]): Vec3[] {
  if (!w.mirror) return ring;
  const out = [...ring];
  for (let i = ring.length - 2; i >= 1; i--) out.push(mx(ring[i]));
  return out;
}

/** Build several rails bodies as one mesh (bodies sharing rails come after the body they share). */
export function buildRailsGroup(
  items: RailsGroupInput[],
  ctx: { refs?: References; origin_px?: Record<string, V2> } = {},
): RailsGroupResult {
  const works: Work[] = [];
  const groupWords: string[] = [];
  for (const it of items) {
    const spec = {
      ...(ctx.origin_px ? { origin_px: ctx.origin_px } : {}),
      ...it.spec,
    };
    const { rails, words } = resolveRails(it.op, spec, ctx.refs);
    const mirror = spec.mirror !== false;
    if (mirror)
      for (const k of [0, rails.length - 1]) {
        const r = rails[k];
        const off = r.pts.filter((p) => Math.abs(p[0]) > 1e-6);
        if (off.length)
          words.push(
            `warning: rail ${r.name} is ${k === 0 ? "first" : "last"} round a mirrored section, so it lies on the centre line: ${off.length} of its points moved to x 0 (most ${r3(Math.max(...off.map((p) => Math.abs(p[0]))))} m)`,
          );
        r.pts = r.pts.map((p) => [0, p[1], p[2]] as Vec3);
      }
    const st = chooseStations(it.op, spec, rails);
    const ends = {
      front: endOf(spec.ends?.front),
      rear: endOf(spec.ends?.rear),
    };
    works.push({
      op: it.op,
      spec,
      rails,
      names: rails.map((r) => r.name),
      mirror,
      zs: st.zs,
      P: [],
      words: [...words, ...st.words],
      rings: [],
      ringKind: [],
      first: 0,
      last: 0,
      ends,
      endWords: [],
      caps: { front: "cap", rear: "cap" },
    });
  }
  // shares: the stations of both over the stretch, the first and last rails taken from the host
  for (let b = 0; b < works.length; b++) {
    const w = works[b];
    const sh = w.spec.shares;
    if (!sh) continue;
    const host = works.findIndex((x) => x.op === sh.of);
    if (host < 0 || host >= b)
      throw fail(
        `rails ${w.op} shares a rail of "${sh.of}", which is not a rails body built before it`,
        w.op,
        `list the rails body "${sh.of}" before ${w.op}`,
      );
    if (w.mirror)
      throw fail(
        `rails ${w.op}: a body sharing a rail is a closed ring of rails ("mirror": false); it is mirrored with ${sh.of}`,
        w.op,
        '"mirror": false',
      );
    const H = works[host];
    const ri = H.names.indexOf(sh.rail);
    if (ri < 0)
      throw fail(
        `rails ${w.op} shares rail "${sh.rail}", which ${sh.of} does not have (${H.names.join(", ")})`,
        w.op,
        `"shares": { "rail": "${H.names[Math.floor(H.names.length / 2)]}", "of": "${sh.of}", ... }`,
      );
    const ai = sh.and !== undefined ? H.names.indexOf(sh.and) : ri + 1;
    if (ai < 0 || Math.abs(ai - ri) !== 1 || ai >= H.names.length)
      throw fail(
        `rails ${w.op}: its last rail must be ${sh.of}'s rail next to ${sh.rail}${sh.and ? ` (${sh.and} is not)` : ` (there is none after it)`}`,
        w.op,
        `"and": "${H.names[ri - 1] ?? H.names[ri + 1]}"`,
      );
    const from = Math.min(sh.from, sh.to);
    const to = Math.max(sh.from, sh.to);
    const wz0 = w.zs[0];
    const wz1 = w.zs[w.zs.length - 1];
    if (
      from < wz0 - 1e-9 ||
      to > wz1 + 1e-9 ||
      from < H.zs[0] - 1e-9 ||
      to > H.zs[H.zs.length - 1] + 1e-9
    )
      throw fail(
        `rails ${w.op}: the shared stretch z ${r3(from)} to ${r3(to)} runs past ${w.op} (z ${r3(wz0)} to ${r3(wz1)}) or ${sh.of} (z ${r3(H.zs[0])} to ${r3(H.zs[H.zs.length - 1])})`,
        w.op,
        "share a stretch inside both bodies",
      );
    const inS = (z: number) => z >= from - 1e-9 && z <= to + 1e-9;
    const both = new Set<number>([from, to]);
    for (const z of [...H.zs, ...w.zs]) if (inS(z)) both.add(z);
    const addTo = (x: Work) => {
      const before = new Set(x.zs);
      const added = [...both].filter(
        (z) => ![...before].some((q) => Math.abs(q - z) < 1e-9),
      );
      x.zs = [...x.zs.filter((z) => !inS(z) || both.has(z)), ...added].sort(
        (a, c) => a - c,
      );
      // one value per z (the stretch's own numbers win)
      x.zs = x.zs.filter((z, i) => i === 0 || z - x.zs[i - 1] > 1e-9);
      return added.sort((a, c) => a - c);
    };
    const addH = addTo(H);
    const addW = addTo(w);
    w.share = { host, rail: ri, and: ai, from, to };
    groupWords.push(
      `shares: ${w.op}'s first rail is ${sh.of}'s ${sh.rail} and its last ${sh.of}'s ${H.names[ai]} over z ${r3(from)} to ${r3(to)} (the same vertices; ${sh.of}'s side between them and ${w.op}'s closing side are left out there); stations added: ${sh.of} ${addH.length ? `z ${addH.map(r3).join(", ")}` : "none"}, ${w.op} ${addW.length ? `z ${addW.map(r3).join(", ")}` : "none"}`,
    );
  }
  // station rings
  for (const w of works) {
    w.P = w.zs.map((z) => w.rails.map((_, r) => evalRail(w.rails, r, z)));
    if (w.share) {
      const H = works[w.share.host];
      w.zs.forEach((z, s) => {
        if (z < w.share!.from - 1e-9 || z > w.share!.to + 1e-9) return;
        const hs = H.zs.findIndex((q) => Math.abs(q - z) < 1e-9);
        w.P[s][0] = [...H.P[hs][w.share!.rail]] as Vec3;
        w.P[s][w.rails.length - 1] = [...H.P[hs][w.share!.and]] as Vec3;
      });
    }
  }
  // ends: rake the end station ring, then the extra rings beyond it
  for (const w of works) {
    const S = w.zs.length - 1;
    const rear: Vec3[][] = [];
    const front: Vec3[][] = [];
    const rearKinds: EndPart[] = [];
    const frontKinds: EndPart[] = [];
    for (const side of ["rear", "front"] as const) {
      const kinds = side === "front" ? frontKinds : rearKinds;
      const e = w.ends[side];
      const dir = side === "front" ? 1 : -1;
      const out: Vec3 = [0, 0, dir];
      const s = side === "front" ? S : 0;
      const kind = e.kind ?? "flat";
      const extra = side === "front" ? front : rear;
      const half = (loop: Vec3[]) =>
        w.mirror ? loop.slice(0, w.rails.length) : loop;
      if ((kind === "flat" || kind === "round") && (e.rake || e.sweep)) {
        const before = w.P[s];
        const after = shearRing(
          before,
          e.rake ?? 0,
          e.sweep ?? 0,
          dir as 1 | -1,
          w.mirror,
        );
        // the cut must stay beyond the next station in (a negative rake or sweep reaches back)
        if (S >= 1) {
          const nb = w.P[side === "front" ? S - 1 : 1];
          let lam = 1;
          let worst = { k: -1, z: 0 };
          after.forEach((p, k) => {
            const room = dir * (before[k][2] - nb[k][2]);
            const off = dir * (p[2] - before[k][2]);
            if (room + off < 0.01 && off < 0) {
              lam = Math.min(lam, Math.max(0, (room - 0.01) / -off));
              if (worst.k < 0 || dir * (p[2] - worst.z) < 0)
                worst = { k, z: p[2] };
            }
          });
          if (worst.k >= 0) {
            const zn = w.zs[side === "front" ? S - 1 : 1];
            const deg = (a: number | undefined) =>
              r3(
                (Math.atan(lam * Math.tan(((a ?? 0) * Math.PI) / 180)) * 180) /
                  Math.PI,
              );
            throw fail(
              `rails ${w.op}: the ${side} cut (${e.rake ? `rake ${e.rake} deg` : ""}${e.rake && e.sweep ? ", " : ""}${e.sweep ? `sweep ${e.sweep} deg` : ""}) reaches z ${r3(worst.z)} at rail ${w.names[worst.k]}, past the station at z ${r3(zn)}`,
              `${w.op}: ${side} end, rail ${w.names[worst.k]}`,
              `move the station at z ${r3(zn)} to z ${r3(worst.z - dir * 0.05)} or beyond, or cut less: ${e.rake ? `"rake": ${deg(e.rake)}` : ""}${e.rake && e.sweep ? ", " : ""}${e.sweep ? `"sweep": ${deg(e.sweep)}` : ""}`,
            );
          }
        }
        w.P[s] = after;
        if (e.rake)
          w.endWords.push(
            `${side} raked ${e.rake} deg (its top leaning ${e.rake > 0 ? "out" : "in"})`,
          );
        if (e.sweep)
          w.endWords.push(
            `${side} swept ${e.sweep} deg in plan (its ${w.mirror ? "sides" : "side away from the middle"} set ${e.sweep > 0 ? "back" : "forward"})`,
          );
      }
      const ring = w.P[s];
      const loop = fullLoop(w, ring);
      const pl = loopPlane(loop, out);
      const collapsed = distinct(loop).length < 3 || pl.area < 1e-9;
      if (kind === "point") {
        if (collapsed) {
          w.caps[side] = "none";
          w.endWords.push(`${side} a point (the rails meet there)`);
        } else {
          const apex: Vec3 = [w.mirror ? 0 : pl.c[0], pl.c[1], pl.c[2]];
          const L = e.length ?? 0;
          const a: Vec3 = [
            apex[0] + pl.n[0] * L,
            apex[1] + pl.n[1] * L,
            apex[2] + pl.n[2] * L,
          ];
          extra.push(ring.map(() => a));
          kinds.push("point");
          w.caps[side] = "none";
          w.endWords.push(
            `${side} a point ${r3(L)} m out of the end ring's middle`,
          );
        }
        continue;
      }
      if (kind === "taper") {
        const L = e.length ?? 0.3;
        const sc = e.scale ?? 0.6;
        const t = half(taperLoop(loop, sc, L, out));
        if (w.mirror)
          for (const k of [0, w.rails.length - 1]) t[k] = [0, t[k][1], t[k][2]];
        extra.push(t);
        kinds.push("taper");
        w.endWords.push(
          `${side} tapers over ${r3(L)} m to ${r3(sc)} of its size`,
        );
        if (e.then === "point") {
          const p2 = loopPlane(fullLoop(w, t), out);
          const tip = e.tip ?? 0;
          extra.push(
            t.map(
              () =>
                [
                  w.mirror ? 0 : p2.c[0] + p2.n[0] * tip,
                  p2.c[1] + p2.n[1] * tip,
                  p2.c[2] + p2.n[2] * tip,
                ] as Vec3,
            ),
          );
          kinds.push("point");
          w.caps[side] = "none";
          w.endWords.push(
            tip ? `then a point ${r3(tip)} m beyond` : `then a point`,
          );
        } else w.caps[side] = "cap";
        continue;
      }
      if (kind === "round") {
        if (collapsed) {
          w.caps[side] = "none";
          w.endWords.push(`${side} closed where the rails meet (no round)`);
          continue;
        }
        let x0 = Infinity;
        let x1 = -Infinity;
        for (const p of loop)
          ((x0 = Math.min(x0, p[0])), (x1 = Math.max(x1, p[0])));
        const L = e.length ?? 0.5 * (x1 - x0);
        const steps = Math.max(1, Math.round(e.steps ?? 3));
        const flat = Math.max(0, Math.min(0.95, e.flat ?? 0));
        const rings = roundRings(loop, out, {
          length: L,
          steps,
          plan: e.plan ?? 2,
          side: e.side ?? 2,
          flat,
        });
        rings.forEach((r, k) => {
          const h = half(r);
          if (w.mirror)
            for (const q of [0, w.rails.length - 1])
              h[q] = [0, h[q][1], h[q][2]];
          // a point: the last ring is all one point on the centre (x 0 when mirrored)
          if (k === rings.length - 1 && flat === 0) {
            const pc = r[0];
            extra.push(
              h.map(() => [w.mirror ? 0 : pc[0], pc[1], pc[2]] as Vec3),
            );
          } else extra.push(h);
          kinds.push("round");
        });
        w.caps[side] = flat === 0 ? "none" : "cap";
        w.endWords.push(
          `${side} round over ${r3(L)} m in ${steps} steps (profile in plan ${e.plan ?? 2}, in side view ${e.side ?? 2})${flat ? `, ending in a flat at ${r3(flat)} of its size` : ", ending in a point"}`,
        );
        continue;
      }
      if (collapsed) {
        w.caps[side] = "none";
        w.endWords.push(`${side} closed where the rails meet (no cap)`);
        continue;
      }
      if (e.inset && e.inset > 0) {
        const ins = half(insetLoop(loop, e.inset, out));
        if (w.mirror)
          for (const k of [0, w.rails.length - 1])
            ins[k] = [0, ins[k][1], ins[k][2]];
        extra.push(ins);
        kinds.push("rim");
        if (e.recess && e.recess > 0) {
          // (default: along the body on a raked or swept cut, else along its normal, which is z)
          const how = e.recess_dir ?? (e.rake || e.sweep ? "body" : "normal");
          let floor: Vec3[];
          if (how === "normal") floor = shiftLoop(ins, pl.n, -e.recess);
          else if (how === "axis" || S < 1)
            floor = shiftLoop(ins, out, -e.recess);
          else {
            // along the body: each point back along z, and in plan along its own rail's slope
            // from the end station to the next one in (the well keeps the rim's width inside a
            // body flaring or narrowing in plan), at most 45 deg off the axis; its height stays
            // (a hood falling forward or a belly rising forward does not pull it through)
            const nb = w.P[side === "front" ? S - 1 : 1];
            floor = ins.map((p, k) => {
              const a = ring[k];
              const b = nb[k];
              const dz = a[2] - b[2];
              let sx = 0;
              if (Math.abs(dz) > 1e-6)
                sx = Math.max(-1, Math.min(1, (a[0] - b[0]) / dz));
              const back = -dir * e.recess!;
              return [
                w.mirror && Math.abs(p[0]) < 1e-12 ? 0 : p[0] + sx * back,
                p[1],
                p[2] + back,
              ] as Vec3;
            });
          }
          extra.push(floor);
          kinds.push("recess");
          const zIn = w.zs[side === "front" ? S - 1 : 1];
          const reach = floor.reduce(
            (m, p) => (dir * (p[2] - m) < 0 ? p[2] : m),
            floor[0][2],
          );
          w.endWords.push(
            `${side} flat with a ${r3(e.inset)} m rim and a mouth ${r3(e.recess)} m deep inside it (${how === "normal" ? "along the cut's normal" : how === "axis" ? "straight along z" : "along the body"})`,
          );
          if (S >= 1 && dir * (reach - zIn) < 0)
            w.words.push(
              `warning: the ${side} mouth's floor reaches z ${r3(reach)}, past the station at z ${r3(zIn)}; if the body is not valid there, recess at most ${r3(e.recess - Math.abs(reach - zIn) - 0.02)} m or move that station`,
            );
        } else w.endWords.push(`${side} flat with a ${r3(e.inset)} m rim`);
      } else w.endWords.push(`${side} flat`);
      w.caps[side] = "cap";
    }
    w.rings = [...rear.reverse(), ...w.P, ...front];
    w.ringKind = [
      ...rearKinds.reverse(),
      ...w.P.map(() => "station" as const),
      ...frontKinds,
    ];
    w.first = rear.length;
    w.last = rear.length + S;
  }
  // cells and caps
  const store = new Store();
  const tris: RailsTri[] = [];
  let cellNo = 0;
  const flatDeg = (w: Work) => w.spec.flat ?? 0.5;
  works.forEach((w, b) => {
    const R = w.rails.length;
    const strips = w.mirror ? R - 1 : R;
    const own: RailsTri[] = [];
    const rowName = (k: number) =>
      k < w.first ? "rear" : k >= w.last ? "front" : "";
    for (let i = 0; i < strips; i++) {
      const j = (i + 1) % R;
      const region = `${w.op}:${w.names[i]}-${w.names[j]}`;
      // the diagonal the strip agrees on: the shorter one in most of its cells
      const pref: ("ac" | "bd" | null)[] = [];
      for (let k = 0; k + 1 < w.rings.length; k++) {
        const a = w.rings[k][i];
        const bb = w.rings[k][j];
        const c = w.rings[k + 1][j];
        const d = w.rings[k + 1][i];
        const ids = [a, bb, c, d].map((p) => store.id(p));
        if (new Set(ids).size < 4) pref.push(null);
        else pref.push(vlen(vsub(c, a)) <= vlen(vsub(d, bb)) ? "ac" : "bd");
      }
      const ac = pref.filter((p) => p === "ac").length;
      const bd = pref.filter((p) => p === "bd").length;
      const major: "ac" | "bd" = ac >= bd ? "ac" : "bd";
      for (let k = 0; k + 1 < w.rings.length; k++) {
        const pa = w.rings[k][i];
        const pb = w.rings[k][j];
        const pc = w.rings[k + 1][j];
        const pd = w.rings[k + 1][i];
        const ids = [pa, pb, pc, pd].map((p) => store.id(p));
        const rn = rowName(k) || rowName(k + 1);
        const reg = rn ? `${w.op}:${rn}.${w.names[i]}-${w.names[j]}` : region;
        const cell = cellNo++;
        const base = { body: b, region: reg, strip: i, row: k, cell };
        const uniq = new Set(ids).size;
        if (uniq === 4) {
          let dg = major;
          const leastOf = (g: "ac" | "bd") =>
            g === "ac"
              ? Math.min(triLeast(pa, pb, pc), triLeast(pa, pc, pd))
              : Math.min(triLeast(pa, pb, pd), triLeast(pb, pc, pd));
          if (leastOf(dg) < 10 && leastOf(dg === "ac" ? "bd" : "ac") >= 10)
            dg = dg === "ac" ? "bd" : "ac";
          const turn =
            dg === "ac" ? turnDeg(pa, pb, pc, pd) : turnDeg(pb, pc, pd, pa);
          const flat = turn < flatDeg(w);
          if (dg === "ac") {
            own.push({ ...base, v: [ids[0], ids[1], ids[2]], flat });
            own.push({ ...base, v: [ids[0], ids[2], ids[3]], flat });
          } else {
            own.push({ ...base, v: [ids[0], ids[1], ids[3]], flat });
            own.push({ ...base, v: [ids[1], ids[2], ids[3]], flat });
          }
        } else if (uniq === 3) {
          // drop the repeat that follows its twin round the quad (a, b, c, d)
          const cyc: number[] = [];
          for (let q = 0; q < 4; q++) {
            const v = ids[q];
            if (cyc.length && cyc[cyc.length - 1] === v) continue;
            cyc.push(v);
          }
          if (cyc.length === 4 && cyc[0] === cyc[3]) cyc.pop();
          if (cyc.length === 3) {
            const P3 = cyc.map((v) => store.p(v));
            if (triArea(P3[0], P3[1], P3[2]) > 1e-12)
              own.push({
                ...base,
                v: [cyc[0], cyc[1], cyc[2]],
                merged: true,
                flat: true,
              });
            else
              w.words.push(
                `warning: a cell of ${region} with no area left out (row ${k})`,
              );
          } else
            w.words.push(
              `warning: a cell of ${region} has two opposite corners together (row ${k}): left out; rails crossing?`,
            );
        }
      }
    }
    // the mirror copy of the half
    if (w.mirror) {
      const half = [...own];
      for (const t of half) {
        const m = t.v.map((v) => store.id(mx(store.p(v)))) as [
          number,
          number,
          number,
        ];
        own.push({ ...t, v: [m[0], m[2], m[1]], mirrored: true });
      }
    }
    // caps (whole loops): the rear's turned against the loop, the front's with it
    for (const side of ["rear", "front"] as const) {
      if (w.caps[side] !== "cap") continue;
      const ring = w.rings[side === "rear" ? 0 : w.rings.length - 1];
      const loop = fullLoop(w, ring);
      const ids: number[] = [];
      for (const p of loop) {
        const v = store.id(p);
        if (ids[ids.length - 1] !== v) ids.push(v);
      }
      while (ids.length > 1 && ids[0] === ids[ids.length - 1]) ids.pop();
      const pl = loopPlane(loop, [0, 0, side === "front" ? 1 : -1]);
      const order = side === "rear" ? [...ids].reverse() : ids;
      const capTris =
        earClip(order, (v) => store.p(v), pl.n) ??
        earClip(order, (v) => store.p(v), [0, 0, 1]);
      if (!capTris) {
        w.words.push(
          `warning: the ${side} end could not be capped (its ring crosses itself)`,
        );
        continue;
      }
      // keep the loop's turning order: the ear clip returns triangles in the order given
      for (const t of capTris)
        own.push({
          v: [t[0], t[1], t[2]],
          body: b,
          region: `${w.op}:${side}`,
          cell: cellNo++,
        });
    }
    // orientation: outward by the signed volume of the body alone (closed before any share)
    let vol = 0;
    for (const t of own) {
      const [a, bq, c] = t.v.map((v) => store.p(v));
      vol +=
        a[0] * (bq[1] * c[2] - bq[2] * c[1]) -
        a[1] * (bq[0] * c[2] - bq[2] * c[0]) +
        a[2] * (bq[0] * c[1] - bq[1] * c[0]);
    }
    if (vol < 0) for (const t of own) t.v = [t.v[0], t.v[2], t.v[1]];
    tris.push(...own);
  });
  // shares: the host's side between the two rails and the sharer's closing side left out over the
  // stretch; the sharer is mirrored with its host
  works.forEach((w, b) => {
    if (!w.share) return;
    const sh = w.share;
    const H = works[sh.host];
    const hStrip = Math.min(sh.rail, sh.and);
    const inS = (W: Work, k: number) => {
      const s0 = k - W.first;
      if (s0 < 0 || s0 + 1 > W.zs.length - 1) return false;
      return W.zs[s0] >= sh.from - 1e-9 && W.zs[s0 + 1] <= sh.to + 1e-9;
    };
    for (const t of tris) {
      if (
        t.body === sh.host &&
        t.strip === hStrip &&
        t.row !== undefined &&
        inS(H, t.row)
      )
        t.drop = true;
      if (
        t.body === b &&
        t.strip === w.rails.length - 1 &&
        t.row !== undefined &&
        inS(w, t.row)
      )
        t.drop = true;
    }
    if (H.mirror) {
      const mine = tris.filter((t) => t.body === b);
      for (const t of mine) {
        const m = t.v.map((v) => store.id(mx(store.p(v)))) as [
          number,
          number,
          number,
        ];
        tris.push({ ...t, v: [m[0], m[2], m[1]], mirrored: true });
      }
    }
  });
  const kept = tris.filter((t) => !t.drop);
  // regions in order of first use
  const regionNames: string[] = [];
  const regionIx = new Map<string, number>();
  const T: number[] = [];
  const Rg: number[] = [];
  for (const t of kept) {
    let r = regionIx.get(t.region);
    if (r === undefined) {
      r = regionNames.length;
      regionNames.push(t.region);
      regionIx.set(t.region, r);
    }
    T.push(...t.v);
    Rg.push(r);
  }
  // hard edges: every rail edge of a sharp fold and every station edge that is a mesh edge;
  // soft folds' rail edges apart
  const meshEdges = new Set<string>();
  const ek = (a: number, c: number) => (a < c ? `${a},${c}` : `${c},${a}`);
  for (let t = 0; t < T.length; t += 3)
    for (let e = 0; e < 3; e++)
      meshEdges.add(ek(T[t + e], T[t + ((e + 1) % 3)]));
  const hard = new Map<string, [number, number]>();
  const softByBody = works.map(() => new Map<string, [number, number]>());
  works.forEach((w, b) => {
    const copies = (a: Vec3, c: Vec3): [Vec3, Vec3][] =>
      w.mirror || (w.share && works[w.share.host].mirror)
        ? [
            [a, c],
            [mx(a), mx(c)],
          ]
        : [[a, c]];
    const put = (map: Map<string, [number, number]>, a: Vec3, c: Vec3) => {
      for (const [p, q] of copies(a, c)) {
        const va = store.id(p);
        const vc = store.id(q);
        if (va === vc || !meshEdges.has(ek(va, vc))) continue;
        map.set(ek(va, vc), [va, vc]);
      }
    };
    const R = w.rails.length;
    for (let k = 0; k < w.rings.length; k++)
      for (let r = 0; r < R; r++) {
        if (k + 1 < w.rings.length)
          put(
            w.rails[r].fold === "soft" ? softByBody[b] : hard,
            w.rings[k][r],
            w.rings[k + 1][r],
          );
        if (w.mirror ? r + 1 < R : true)
          put(hard, w.rings[k][r], w.rings[k][(r + 1) % R]);
      }
  });
  for (const m of softByBody) for (const k of m.keys()) hard.delete(k);
  const mesh = makeMesh({
    positions: store.pos,
    triangles: T,
    region: Rg,
    regionNames,
    hardEdges: [...hard.values()].flat(),
  });
  mesh.check = checkMesh(mesh);
  // per body: its reply
  const bodies: RailsBody[] = works.map((w, b) => {
    const meas = measureRails({
      op: w.op,
      names: w.rails.map((r) => r.name),
      folds: w.rails.map((r) => r.fold),
      mirror: w.mirror,
      rings: w.rings,
      first: w.first,
      zs: w.zs,
      tris: tris.filter((t) => t.body === b && !t.mirrored),
      kept: (t) => !t.drop,
      pos: (v) => store.p(v),
      id: (p) => store.id(p),
      mesh,
    });
    const nT = kept.filter((t) => t.body === b).length;
    const together = meas.together;
    const valid = mesh.check!.ok;
    const sharers = works
      .filter((x) => x.share && x.share.host === b)
      .map((x) => x.op);
    const report = [
      `rails ${w.op}: ${w.rails.length} rails, ${w.zs.length} stations (z ${r3(w.zs[0])} to ${r3(w.zs[w.zs.length - 1])}), ${meas.cells} cells a side${meas.merged || meas.vanished ? ` (${meas.merged} merged into triangles where rails run together, ${meas.vanished} vanished)` : ""}${meas.dropped ? `, ${meas.dropped} left out where it shares a rail` : ""}, ${nT} triangles${w.mirror ? " (mirrored about x 0)" : w.share ? ` (mirrored with ${works[w.share.host].op})` : ""}; ${
        works.length > 1
          ? `with ${works
              .filter((_, q) => q !== b)
              .map((x) => x.op)
              .join(", ")} one mesh: `
          : ""
      }${valid ? `closed and valid, ${mesh.check!.pieces} piece${mesh.check!.pieces === 1 ? "" : "s"}` : `NOT valid: ${mesh.check!.message}`}`,
      ...meas.lines,
      ...(together.length
        ? [`rails run together: ${together.join("; ")}`]
        : []),
      `ends: ${w.endWords.join("; ")}`,
      ...w.words,
      ...(sharers.length ? [`shared by: ${sharers.join(", ")}`] : []),
    ];
    // outline gaps against stored outlines
    if (w.spec.outlines?.length && ctx.refs) {
      const own = regionFilter(mesh, w.op);
      const ownTris: number[] = [];
      for (let t = 0; t < mesh.triangles.length / 3; t++)
        if (own(t))
          ownTris.push(
            mesh.triangles[t * 3],
            mesh.triangles[t * 3 + 1],
            mesh.triangles[t * 3 + 2],
          );
      const sub = {
        ...mesh,
        triangles: Uint32Array.from(ownTris),
        region: new Uint32Array(ownTris.length / 3),
      };
      try {
        const g = outlineNumbers(
          sub,
          ctx.refs,
          w.spec.outlines.map((o) => ({ outline: o })),
          { origin_px: w.spec.origin_px },
        );
        report.push(
          ...g.gaps.map(
            (x) =>
              `views: ${x.view} ${x.outline}: median ${x.median_m} m, largest ${x.worst_m} m (${x.worst_side}), ${Math.round(x.within * 100)} % within ${x.tolerance} m`,
          ),
        );
      } catch (e) {
        report.push(`views: not measured: ${(e as Error).message}`);
      }
    }
    // the drawn lines on this body's panels
    let drawn: DrawnLine[] | undefined;
    if (w.spec.drawn?.length) {
      drawn = drawLines(
        mesh,
        w.spec.drawn.map((d) => ({
          name: `${w.op}:drawn ${d.name}`,
          kind: d.kind ?? "seam",
          ...(d.by !== undefined ? { by: d.by } : {}),
          surface: d.surface ?? "top",
          plan: d.line,
          mirror:
            d.mirror ?? (w.mirror || !!(w.share && works[w.share.host].mirror)),
        })),
        regionFilter(mesh, w.op),
      );
      const missed = drawn.filter((d) => d.missed > 1e-3);
      report.push(
        `drawn: ${drawn.length} lines laid on the panels (${drawn.reduce((a, d) => a + d.stretches.length, 0)} stretches)${missed.length ? `; off the panels: ${missed.map((d) => `${d.name} ${r3(d.missed)} m`).join(", ")}` : ""}`,
      );
    }
    const soft = Uint32Array.from([...softByBody[b].values()].flat());
    if (soft.length)
      report.push(
        `soft folds: ${w.rails
          .filter((r) => r.fold === "soft")
          .map((r) => r.name)
          .join(
            ", ",
          )}: ${soft.length / 2} edges, kept in rails.soft (vertex pairs, not hard edges) for the export's smooth normals`,
      );
    const at = (rail: string, z: number): Vec3 | null => {
      const r = w.names.indexOf(rail);
      const s = w.zs.findIndex((q) => Math.abs(q - z) < 1e-6);
      if (r < 0 || s < 0) return null;
      return [...w.P[s][r]] as Vec3;
    };
    return {
      mesh,
      lines: w.rails.map((r, i) => ({
        name: `${w.op}:rail.${r.name}`,
        kind: "crease" as const,
        points: w.P.map((ring) => ring[i]),
      })),
      landmarks: [],
      report,
      ...(drawn ? { drawn } : {}),
      rails: {
        names: w.names,
        stations: w.zs,
        mirror: w.mirror,
        at,
        soft,
        measure: meas,
      },
    };
  });
  return { mesh, bodies, tris, words: groupWords };
}

/** One rails body (no shared rails). */
export function buildRails(
  op: string,
  spec: RailsSpec,
  ctx: { refs?: References; origin_px?: Record<string, V2> } = {},
): RailsBody {
  if (spec.shares)
    throw fail(
      `rails ${op} shares a rail of ${spec.shares.of}: build them together`,
      op,
      "buildRailsGroup([{ op: host, spec }, { op, spec }]) or a craft with both bodies",
    );
  return buildRailsGroup([{ op, spec }], ctx).bodies[0];
}
