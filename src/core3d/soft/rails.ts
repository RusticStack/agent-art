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
  fanCap,
  endOf,
  insetLoop,
  insetSidesLoop,
  lipLoop,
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
import {
  paintCuts,
  painter,
  withMaterial,
  type PaintPlace,
  type RailsPaint,
} from "./rails-paint.ts";
import type { MaterialSpec } from "../surface/materials.ts";
import {
  applyForms,
  crossingWords,
  FormError,
  formStations,
  sectionCrossings,
  withFormStations,
  type FormInfo,
  type RailsForm,
} from "./rails-forms.ts";
import { faceAngles } from "../kernel/mesh/face-angles.ts";
import {
  arcPoints,
  clampFacets,
  endSetback,
  filletPoints,
  loopArea,
  nearestOnSegment,
  railRoundOf,
  roundRails,
  runoutPair,
  runoutStations,
  widthAt,
  type BodyRound,
  type RailRound,
  type ShareFillet,
  type ShareRunout,
  type WidthAlong,
} from "./rails-round.ts";
import {
  type EndLobe,
  lobeMouthTris,
  lobeSplits,
  lobeTarget,
  lobeValleys,
} from "./rails-lobes.ts";
import { endFaceTris } from "./rails-endface.ts";
import {
  creaseProfile,
  frameProfile,
  LineError,
  railReliefs,
  surfaceLines,
  type RailRelief,
  type RailsCrease,
  type RailsFrame,
  type RailsGroove,
} from "./rails-lines.ts";
import {
  lipBump,
  lipStations,
  LIP_ROOM,
  lipFacets,
  lipNames,
  lipPoints,
  lipSize,
  sideNormal,
  type ShareLip,
} from "./rails-lip.ts";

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
  /** With a section: a rail of its own added after the named section rail. */
  after?: string;
  /** Between its points: straight (default) or a smooth curve sampled at the stations. */
  curve?: "straight" | "smooth";
  /**
   * `sharp` (default): the panels meet at their angle; `soft`: shaded smooth across it in an
   * export (its edges are kept in `rails.soft`, not in the mesh's hard edges); `crisp`: a crease
   * that shows, a ridge of two narrow facets turning 20 deg at the rail (`creases` states its
   * angle and width).
   */
  fold?: "sharp" | "soft" | "crisp";
  /**
   * The fold at this rail rounded: `{ width, facets }` (metres across the band, 1 to 4 panels), or
   * along the body `[{ z, width }, ...]` (0 = crisp there, blended between).
   */
  round?: RailRound;
}

export interface RailsSpec extends SectionsSpec {
  /** Every rail's fold (or the named ones) rounded with one width (a rail's own `round` wins). */
  round?: BodyRound;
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
   * How a bent cell is split in two: `strip` (default: along the diagonal most of its strip agrees
   * on), `fold` (each along the diagonal that folds least), or `{ flow: <rail> }` (along the
   * diagonal nearest that rail's run between the two rings). The reply counts the cells folding
   * more than `angle` degrees (default 8) across their diagonal.
   */
  split?: "strip" | "fold" | { flow: string };
  /** The diagonal fold the reply counts (degrees, default 8). */
  split_angle?: number;
  /**
   * This body's first rail is rail `rail` of body `of` and its last rail that body's next rail
   * (toward its last, or `and`) over z `from` to `to`: same vertices, the two sides between them
   * left out, one closed piece. Its rails there are taken from the other body.
   */
  shares?: RailsShare | RailsShare[];
  /** Lines drawn on the panels (not built): plan [x, z], seen from the top or bottom. */
  drawn?: {
    name: string;
    line: V2[];
    surface?: "top" | "bottom";
    kind?: DrawnLine["kind"];
    by?: number;
    mirror?: boolean;
  }[];
  /** The material of the whole body (a name from `materials` or a preset). */
  material?: string;
  /** Bands of cells between two rails, or parts of an end, in another material (later ones win). */
  paint?: RailsPaint[];
  /** Materials by name: a preset name, or { colour, roughness, metallic, from? }. */
  materials?: Record<string, MaterialSpec>;
  /**
   * Forms made by added rails on a band of this body: a sunk `channel`, a raised `step`, a
   * `bulge` (soft/rails-forms.ts).
   */
  forms?: RailsForm[];
  /** Stored outlines to measure this body against (its reply's outline gaps). */
  outlines?: string[];
  origin_px?: Record<string, V2>;
  /** Engraved lines (panel lines, hatch outlines, ports): grooves of 2 or 3 facets (rails-lines.ts). */
  grooves?: RailsGroove[];
  /** Creases that show: a ridge or valley along a rail or a line, turning `angle` deg. */
  creases?: RailsCrease[];
  /** Raised frames along a rail or a line (a canopy's arch). */
  frames?: RailsFrame[];
}

/**
 * One shared stretch: this body's two neighbouring rails `own` (default its first and last, for
 * the first share) are body `of`'s rail `rail` and its neighbour `and` (default the next) over z
 * `from` to `to`. `blend`: metres; one more rail on each body beside each shared rail, so the two
 * flow into each other over that width.
 */
export interface RailsShare {
  rail: string;
  of: string;
  from: number;
  to: number;
  and?: string;
  own?: [string, string];
  blend?: number;
  /** A hollow (or a rounded lip) across both bodies in place of each shared rail (rails-round.ts). */
  fillet?: ShareFillet;
  /** The host's shared edge carried on along this body's side past the stretch's end, rounded off. */
  runout?: ShareRunout;
  /** A rounded lip over a recess where the bodies meet, at the stretch's ends (rails-lip.ts). */
  lip?: ShareLip;
}

/** A body's shares as a list. */
export const sharesOf = (s: { shares?: RailsShare | RailsShare[] }) =>
  s.shares ? (Array.isArray(s.shares) ? s.shares : [s.shares]) : [];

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
  /** Its materials by name, as stated (the triangles carry theirs in their region names). */
  materials: Record<string, MaterialSpec>;
}

export type RailsBody = SoftBody & { rails: RailsInfo };

const fail = (cause: string, place: string, retry: string) =>
  new KernelError("rails.spec", cause, place, retry);

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r1 = (v: number) => Math.round(v * 10) / 10;

/** A rail resolved: stated points sorted by z, and how it is read between them. */
interface Rail {
  name: string;
  pts: Vec3[];
  curve: "straight" | "smooth";
  fold: "sharp" | "soft";
  /** Stated `crisp`: a crease is made at it (railReliefs). */
  crisp?: boolean;
  with: { rail: number; from: number; to: number }[];
  words?: string;
  round?: RailRound;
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
): { rails: Rail[]; words: string[]; stations?: number[] } {
  let pre: string[] | undefined;
  let derived: number[] | undefined;
  if (spec.section || spec.sections?.length) {
    const ex = expandSections(
      op,
      spec,
      (name, v) => railFromViews(name, v, refs, spec.origin_px),
      refs,
    );
    spec = { ...spec, rails: ex.rails };
    pre = ex.words;
    derived = ex.stations;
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
    if (
      s.fold !== undefined &&
      s.fold !== "sharp" &&
      s.fold !== "soft" &&
      s.fold !== "crisp"
    )
      throw fail(
        `rails ${op}: rail ${s.name} has fold "${String(s.fold)}", not one of sharp, soft, crisp`,
        `${op}: rail ${s.name}`,
        `"fold": "crisp" (a crease that shows), "sharp" (default) or "soft" (shaded smooth in an export)`,
      );
    return {
      name: s.name,
      pts,
      curve: s.curve ?? "straight",
      fold: s.fold === "soft" ? ("soft" as const) : ("sharp" as const),
      ...(s.fold === "crisp" ? { crisp: true } : {}),
      with: (s.with ?? []).map((x) => ({
        rail: idx(x.rail, `rail ${s.name} "with"`),
        from: Math.min(x.from, x.to),
        to: Math.max(x.from, x.to),
      })),
      ...(w ? { words: w } : {}),
      ...(s.round ? { round: s.round } : {}),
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
  return { rails, words, ...(derived ? { stations: derived } : {}) };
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
export type EndPart =
  "rim" | "recess" | "taper" | "round" | "point" | "lip" | "flush";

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
  shares: {
    host: number;
    hostRail: string;
    hostAnd: string;
    ownA: string;
    ownB: string;
    from: number;
    to: number;
    blend: number;
    /** The stretch as stated (from..to above includes the run-outs). */
    core: [number, number];
    fillet?: ShareFillet;
    /** The run-out stations past each end (front: increasing z, rear: decreasing). */
    runout?: { front: number[]; rear: number[] };
    runoutSpec?: ShareRunout;
    lip?: ShareLip;
    /** Rails a lip added between the shared pair (host's, this body's): left out with it. */
    lipRails?: { host: string[]; own: string[] };
  }[];
  /** The rails as stated (before blends, fillets, rounds and forms added theirs). */
  stated?: string[];
  /** A ring mirrored with this mirrored body (it shares with it, or with one that does). */
  mirroredWith?: string;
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
  /** The forms applied (their added rails and true points). */
  forms?: FormInfo[];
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

/** Insert rails into a body after (`after` true) or before rail `at`, in the given order. */
function insertRails(
  W: Work,
  at: number,
  after: boolean,
  list: { name: string; q: Vec3[] }[],
) {
  const R = W.names.length;
  // before the first rail of a ring means after its last
  const pos = after ? at + 1 : at === 0 && !W.mirror ? R : at;
  list.forEach((r, k) => {
    W.rails.splice(pos + k, 0, {
      name: r.name,
      pts: [],
      curve: "straight",
      fold: "sharp",
      with: [],
    });
    W.names.splice(pos + k, 0, r.name);
    W.P.forEach((ring, s) => ring.splice(pos + k, 0, r.q[s]));
  });
}

/**
 * A fillet across a share: at each station of the stretch the shared rail is replaced by
 * `facets + 1` points from `width` out on the host's side to `width` out on the sharer's (the band's
 * chord is `width`), on a quadratic curve with the corner as its control point (the corner's own
 * shape) or with the control past the chord (the other shape); the host takes the points on its
 * side as new rails, the shared rail moves to the middle point, the sharer takes the rest. Over
 * `runout` metres inside each end of the stretch the width runs down to 0; outside the stretch the
 * new rails run together with the shared one.
 */
function applyFillet(
  w: Work,
  H: Work,
  sh: Work["shares"][number],
  pairs: [string, string][],
  groupWords: string[],
) {
  const fl = sh.fillet!;
  const n = clampFacets(fl.facets);
  const m = Math.ceil(n / 2);
  const [c0, c1] = sh.core;
  const ru = Math.max(0, fl.runout ?? 0);
  const ramp = (z: number) => {
    if (z < c0 - 1e-9 || z > c1 + 1e-9) return 0;
    if (ru <= 0) return 1;
    return Math.max(0, Math.min(1, (z - c0) / ru, (c1 - z) / ru));
  };
  const rise = fl.rise ?? 0.5;
  for (const [hr, or] of pairs) {
    if (fl.rails && !fl.rails.includes(hr)) continue;
    const other = (W: Work, r: string, o: string): number | null => {
      const R = W.names.length;
      const i = W.names.indexOf(r);
      const j = W.names.indexOf(o);
      const cand = [i - 1, i + 1]
        .map((k) => (W.mirror ? k : (k + R) % R))
        .filter((k) => k >= 0 && k < R && k !== j);
      return cand.length ? cand[0] : null;
    };
    const hn = other(H, hr, hr === sh.hostRail ? sh.hostAnd : sh.hostRail);
    const wn = other(w, or, or === sh.ownA ? sh.ownB : sh.ownA);
    if (hn === null || wn === null) {
      w.words.push(
        `warning: no fillet at ${H.op}'s ${hr}: it has no side away from the shared stretch`,
      );
      continue;
    }
    const hi = H.names.indexOf(hr);
    const wi = w.names.indexOf(or);
    const RH = H.names.length;
    const RW = w.names.length;
    const hNext = hn === hi + 1 || (!H.mirror && hi === RH - 1 && hn === 0);
    const wNext = wn === wi + 1 || (!w.mirror && wi === RW - 1 && wn === 0);
    // per station of each body: the fillet's points (or the shared rail's own point)
    const hostQ: Vec3[][] = Array.from({ length: m }, () => []);
    const shareQ: Vec3[][] = Array.from({ length: n - m }, () => []);
    const mids = new Map<number, Vec3>();
    const shareAt = new Map<number, Vec3[]>();
    const shapes = new Set<string>();
    let widest = 0;
    let clamped = 0;
    H.zs.forEach((z, s) => {
      const P0 = H.P[s][hi];
      const ws = w.zs.findIndex((q) => Math.abs(q - z) < 1e-9);
      const wd = widthAt(fl.width, z) * ramp(z);
      if (ws < 0 || wd <= 1e-9) {
        for (const l of hostQ) l.push([...P0] as Vec3);
        return;
      }
      const h = H.P[s][hn];
      const sp = w.P[ws][wn];
      const u = vsub(h, P0);
      const v = vsub(sp, P0);
      const lu = vlen(u);
      const lv = vlen(v);
      if (lu < 1e-9 || lv < 1e-9) {
        for (const l of hostQ) l.push([...P0] as Vec3);
        return;
      }
      const cosT =
        (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / Math.max(1e-18, lu * lv);
      const theta = Math.acos(Math.max(-1, Math.min(1, cosT)));
      let d = wd / (2 * Math.max(0.05, Math.sin(theta / 2)));
      const room = 0.45 * Math.min(lu, lv);
      if (d > room) ((d = room), clamped++);
      const hq: Vec3 = [
        P0[0] + (u[0] / lu) * d,
        P0[1] + (u[1] / lu) * d,
        P0[2] + (u[2] / lu) * d,
      ];
      const wq: Vec3 = [
        P0[0] + (v[0] / lv) * d,
        P0[1] + (v[1] / lv) * d,
        P0[2] + (v[2] / lv) * d,
      ];
      // the corner's own shape: convex (a rounded edge) or re-entrant (a hollow)
      const area = loopArea(fullLoop(H, H.P[s]));
      const turn =
        (P0[0] - h[0]) * (sp[1] - P0[1]) - (P0[1] - h[1]) * (sp[0] - P0[0]);
      const convex = turn * (hNext ? -1 : 1) * area > 0;
      const natural = convex ? "bulge" : "hollow";
      const shape = fl.shape ?? natural;
      shapes.add(
        `${shape}${shape === natural ? "" : ` (against the corner's own ${natural})`}`,
      );
      const pts = filletPoints(hq, P0, wq, n, shape !== natural, rise);
      for (let k = 0; k < m; k++) hostQ[k].push(pts[k]);
      mids.set(s, pts[m]);
      if (wd > widest) widest = wd;
      // the sharer's points at its station
      shareAt.set(ws, pts.slice(m + 1));
    });
    w.zs.forEach((_, ws) => {
      const own = shareAt.get(ws);
      for (let k = 0; k < n - m; k++)
        shareQ[k].push(own ? own[k] : ([...w.P[ws][wi]] as Vec3));
    });
    // the shared rail moves to the middle point on both
    for (const [s, p] of mids) {
      H.P[s][hi] = p;
      const ws = w.zs.findIndex((q) => Math.abs(q - H.zs[s]) < 1e-9);
      w.P[ws][wi] = [...p] as Vec3;
    }
    // host rails from its neighbour toward the shared rail: points 0..m-1
    const hostList = hostQ.map((q, k) => ({
      name: `fillet_${hr}_${k + 1}`,
      q,
    }));
    insertRails(H, hi, hNext, hNext ? [...hostList].reverse() : hostList);
    // sharer rails from the shared rail toward its neighbour: points m+1..n
    const wi2 = w.names.indexOf(or);
    const shareList = shareQ.map((q, k) => ({
      name: `fillet_${or}_${k + 1}`,
      q,
    }));
    insertRails(w, wi2, wNext, wNext ? shareList : [...shareList].reverse());
    groupWords.push(
      `fillet: ${H.op}'s ${hr} with ${w.op}'s ${or}: a ${[...shapes].join(" / ") || "fillet"} ${typeof fl.width === "number" ? `${r3(fl.width)} m` : `up to ${r3(widest)} m`} wide in ${n} facet${n === 1 ? "" : "s"} over z ${r3(c0)} to ${r3(c1)}${ru > 0 ? `, running out to nothing over ${r3(ru)} m at each end` : ""}; rails added: ${[...hostList.map((r) => r.name), ...shareList.map((r) => r.name)].join(", ")}${clamped ? `; narrower than stated at ${clamped} station${clamped === 1 ? "" : "s"} (at most 0.45 of a neighbouring side)` : ""}`,
    );
  }
}

/** The centre of a ring (its points' mean), a point inside a convex-ish section. */
const ringMid = (ring: Vec3[]): Vec3 => {
  const c: Vec3 = [0, 0, 0];
  for (const p of ring) for (let k = 0; k < 3; k++) c[k] += p[k] / ring.length;
  return c;
};

/** Insert `list` (ordered from rail `u` toward rail `l`) between two neighbouring rails. */
function insertBetween(
  W: Work,
  u: string,
  l: string,
  list: { name: string; q: Vec3[] }[],
) {
  const R = W.names.length;
  const iu = W.names.indexOf(u);
  const il = W.names.indexOf(l);
  const next = (i: number) => (W.mirror ? i + 1 : (i + 1) % R);
  if (next(iu) === il) insertRails(W, iu, true, list);
  else insertRails(W, il, true, [...list].reverse());
}

/**
 * A lip across a share (rails-lip.ts): rails added between the two shared rails on both bodies,
 * the same points over the shared stretch (hidden there with the shared face, shaped at the
 * stretch's ends), and past each end along the sharer's own side, shrinking over `length`.
 */
function applyLip(
  w: Work,
  H: Work,
  sh: Work["shares"][number],
  groupWords: string[],
) {
  const lip = sh.lip!;
  const nf = lipFacets(lip.facets);
  const len = Math.max(1e-6, lip.length ?? 0.4);
  const at = lip.at ?? "both";
  const frontOn = at !== "rear";
  const rearOn = at !== "front";
  const oA = w.names.indexOf(sh.ownA);
  const oB = w.names.indexOf(sh.ownB);
  // the upper of the two shared rails over the stretch carries the lip's top
  let dy = 0;
  w.zs.forEach((z, s) => {
    if (z >= sh.core[0] - 1e-9 && z <= sh.core[1] + 1e-9)
      dy += w.P[s][oA][1] - w.P[s][oB][1];
  });
  const upperA = dy >= 0;
  const [uOwn, lOwn] = upperA ? [sh.ownA, sh.ownB] : [sh.ownB, sh.ownA];
  const [uHost, lHost] = upperA
    ? [sh.hostRail, sh.hostAnd]
    : [sh.hostAnd, sh.hostRail];
  let clamped = 0;
  let most = { o: 0, r: 0, d: 0 };
  const profile = (U: Vec3, L: Vec3, inside: Vec3, z: number, s: number) => {
    const side = Math.hypot(U[0] - L[0], U[1] - L[1]);
    const sz = lipSize(lip, z, side);
    if (s > 0.5) {
      if (sz.clamped) clamped++;
      if (sz.r > most.r) most = sz;
    }
    return lipPoints(U, L, sideNormal(U, L, inside), sz, nf, s);
  };
  const inS = (z: number) => z >= sh.from - 1e-9 && z <= sh.to + 1e-9;
  // in the shared stretch the lip lies in the shared face (the other body stands there); past an
  // end it stands out of the sharer's side, at full size a quarter of `length` on, then shrinks
  const scaleAt = (z: number) => {
    if (inS(z)) return 0;
    if (frontOn && z > sh.to) return lipBump((z - sh.to) / len);
    if (rearOn && z < sh.from) return lipBump((sh.from - z) / len);
    return 0;
  };
  const iu = w.names.indexOf(uOwn);
  const il = w.names.indexOf(lOwn);
  const own = w.zs.map((z, s) =>
    profile(w.P[s][iu], w.P[s][il], ringMid(w.P[s]), z, scaleAt(z)),
  );
  const hu = H.names.indexOf(uHost);
  const hl = H.names.indexOf(lHost);
  const host = H.zs.map((z, s) => {
    const ws = w.zs.findIndex((q) => Math.abs(q - z) < 1e-9);
    if (inS(z) && ws >= 0) return own[ws].map((p) => [...p] as Vec3);
    return profile(H.P[s][hu], H.P[s][hl], ringMid(H.P[s]), z, 0);
  });
  const mk = (prefix: string, Q: Vec3[][]) =>
    lipNames(prefix, nf).map((name, k) => ({ name, q: Q.map((r) => r[k]) }));
  const hList = mk(`lip_${uHost}`, host);
  const wList = mk(`lip_${uOwn}`, own);
  insertBetween(H, uHost, lHost, hList);
  insertBetween(w, uOwn, lOwn, wList);
  // the nose's own rails fold soft (one rounded edge); the recess's corners stay sharp
  for (const W of [H, w])
    for (const r of W.rails)
      for (const L of [hList, wList])
        if (L.slice(0, nf - 1).some((x) => x.name === r.name)) r.fold = "soft";
  sh.lipRails = {
    host: hList.map((x) => x.name),
    own: wList.map((x) => x.name),
  };
  if (lip.material) {
    // the recess: from the point under the nose to where it comes back to the side
    const a = wList[nf - 1].name;
    const b = wList[nf + 2].name;
    const [p, q] = w.names.indexOf(a) < w.names.indexOf(b) ? [a, b] : [b, a];
    w.spec = {
      ...w.spec,
      paint: [
        ...(w.spec.paint ?? []),
        ...(frontOn
          ? [
              {
                material: lip.material,
                from: p,
                to: q,
                z: [sh.to, sh.to + len] as [number, number],
              },
            ]
          : []),
        ...(rearOn
          ? [
              {
                material: lip.material,
                from: p,
                to: q,
                z: [sh.from - len, sh.from] as [number, number],
              },
            ]
          : []),
      ],
    };
  }
  const ends = [
    rearOn ? `z ${r3(sh.from)}` : "",
    frontOn ? `z ${r3(sh.to)}` : "",
  ]
    .filter(Boolean)
    .join(" and ");
  groupWords.push(
    `lip: ${H.op}'s ${uHost} and ${w.op}'s ${uOwn} end at ${ends} in a lip standing ${r3(most.o)} m out of ${w.op}'s side, its nose ${r3(most.r)} m in radius in ${nf} facet${nf === 1 ? "" : "s"}, over a recess ${r3(most.d)} m deep; past ${at === "both" ? "each end" : "the end"} it runs on along ${w.op}'s side, shrinking into it over ${r3(len)} m (quads, no point); rails added: ${hList.length} on each body (${hList[0].name}.., ${wList[0].name}..)${clamped ? `; narrower than stated at ${clamped} station${clamped === 1 ? "" : "s"} (the whole lip takes at most ${LIP_ROOM} of the side)` : ""}${lip.material ? `; the recess in ${lip.material}` : ""}`,
  );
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
    const res = resolveRails(it.op, spec, ctx.refs);
    const { rails, words } = res;
    if (res.stations) spec.stations = res.stations;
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
    if (spec.forms?.length) {
      const fz = withFormStations(st.zs, spec.forms);
      st.zs = fz.zs;
      if (fz.added.length)
        st.words.push(
          `stations added for the forms: z ${fz.added.map(r3).join(", ")}`,
        );
    }
    const ends = {
      front: endOf(spec.ends?.front),
      rear: endOf(spec.ends?.rear),
    };
    works.push({
      op: it.op,
      spec,
      rails,
      names: rails.map((r) => r.name),
      stated: rails.map((r) => r.name),
      mirror,
      zs: st.zs,
      P: [],
      words: [...words, ...st.words],
      rings: [],
      ringKind: [],
      shares: [],
      first: 0,
      last: 0,
      ends,
      endWords: [],
      caps: { front: "cap", rear: "cap" },
    });
  }
  // shares: the stations of both over the stretch, two neighbouring rails taken from the host
  for (let b = 0; b < works.length; b++) {
    const w = works[b];
    const list = sharesOf(w.spec);
    if (!list.length) continue;
    if (w.mirror)
      throw fail(
        `rails ${w.op}: a body sharing a rail is a closed ring of rails ("mirror": false); it is mirrored with ${list[0].of}`,
        w.op,
        '"mirror": false',
      );
    list.forEach((sh, n) => {
      const host = works.findIndex((x) => x.op === sh.of);
      if (host < 0 || host >= b)
        throw fail(
          `rails ${w.op} shares a rail of "${sh.of}", which is not a rails body built before it`,
          w.op,
          `list the rails body "${sh.of}" before ${w.op}`,
        );
      const H = works[host];
      const RH = H.names.length;
      const ri = H.names.indexOf(sh.rail);
      if (ri < 0)
        throw fail(
          `rails ${w.op} shares rail "${sh.rail}", which ${sh.of} does not have (${H.names.join(", ")})`,
          w.op,
          `"shares": { "rail": "${H.names[Math.floor(RH / 2)]}", "of": "${sh.of}", ... }`,
        );
      const next = (i: number, j: number, R: number, ring: boolean) =>
        Math.abs(i - j) === 1 ||
        (ring &&
          R > 2 &&
          ((i === 0 && j === R - 1) || (j === 0 && i === R - 1)));
      const ai = sh.and !== undefined ? H.names.indexOf(sh.and) : ri + 1;
      if (ai < 0 || ai >= RH || !next(ri, ai, RH, !H.mirror))
        throw fail(
          `rails ${w.op}: the second shared rail must be ${sh.of}'s rail next to ${sh.rail}${sh.and ? ` (${sh.and} is not)` : ` (there is none after it)`}`,
          w.op,
          `"and": "${H.names[ri - 1] ?? H.names[ri + 1]}"`,
        );
      // this body's own two rails that become the host's: first and last unless stated
      const R = w.names.length;
      const own = sh.own ?? (n === 0 ? [w.names[0], w.names[R - 1]] : null);
      if (!own)
        throw fail(
          `rails ${w.op}: its share of ${sh.of} (the ${n + 1}${n === 1 ? "nd" : n === 2 ? "rd" : "th"}) needs "own": the two neighbouring rails of ${w.op} that become ${sh.of}'s ${sh.rail} and ${H.names[ai]}`,
          w.op,
          `"own": ["${w.names[Math.floor(R / 2)]}", "${w.names[Math.floor(R / 2) + 1]}"]`,
        );
      const oa = w.names.indexOf(own[0]);
      const ob = w.names.indexOf(own[1]);
      if (oa < 0 || ob < 0 || !next(oa, ob, R, true))
        throw fail(
          `rails ${w.op}: "own" must name two neighbouring rails of ${w.op} (${w.names.join(", ")}); ${own.join(" and ")} are not`,
          w.op,
          `"own": ["${w.names[0]}", "${w.names[1]}"]`,
        );
      const core: [number, number] = [
        Math.min(sh.from, sh.to),
        Math.max(sh.from, sh.to),
      ];
      // a run-out carries the stretch on past its end; its stations are added to both bodies
      const ro = sh.runout;
      const roAt = ro ? (ro.at ?? "front") : null;
      if (ro && !(ro.length > 0))
        throw fail(
          `rails ${w.op}: its share's run-out needs a length over 0 (metres)`,
          `${w.op}: shares ${sh.rail}`,
          '"runout": { "length": 0.4, "facets": 3 }',
        );
      const roFront =
        ro && (roAt === "front" || roAt === "both")
          ? runoutStations(core[1], 1, ro)
          : [];
      const roRear =
        ro && (roAt === "rear" || roAt === "both")
          ? runoutStations(core[0], -1, ro)
          : [];
      const from = roRear.length ? roRear[roRear.length - 1] : core[0];
      const to = roFront.length ? roFront[roFront.length - 1] : core[1];
      if (sh.fillet && sh.blend)
        throw fail(
          `rails ${w.op}: its share states both "blend" and "fillet"; a fillet is the blend with its width, facets and shape stated`,
          `${w.op}: shares ${sh.rail}`,
          `"fillet": { "width": ${r3(sh.blend)}, "facets": 2 }`,
        );
      const flRun = sh.fillet?.runout ?? 0;
      const flStations =
        sh.fillet && flRun > 0 && core[1] - core[0] > 2 * flRun + 1e-6
          ? [core[0] + flRun, core[1] - flRun].map(
              (z) => Math.round(z * 1e6) / 1e6,
            )
          : [];
      const wz0 = w.zs[0];
      const wz1 = w.zs[w.zs.length - 1];
      if (
        from < wz0 - 1e-9 ||
        to > wz1 + 1e-9 ||
        from < H.zs[0] - 1e-9 ||
        to > H.zs[H.zs.length - 1] + 1e-9
      )
        throw fail(
          `rails ${w.op}: the shared stretch z ${r3(from)} to ${r3(to)}${ro ? ` (with its run-out of ${r3(ro.length)} m)` : ""} runs past ${w.op} (z ${r3(wz0)} to ${r3(wz1)}) or ${sh.of} (z ${r3(H.zs[0])} to ${r3(H.zs[H.zs.length - 1])})`,
          w.op,
          ro
            ? `a shorter run-out, or the run-out at the end where ${w.op} goes on past ${sh.of}'s edge ("at": "rear")`
            : "share a stretch inside both bodies",
        );
      const inS = (z: number) => z >= from - 1e-9 && z <= to + 1e-9;
      const both = new Set<number>([from, to, ...core, ...flStations]);
      for (const z of [...roFront, ...roRear]) both.add(z);
      // stations of either body inside a run-out are left out (the run-out's own stand there)
      const inRo = (z: number) =>
        (roFront.length && z > core[1] + 1e-9 && z <= to + 1e-9) ||
        (roRear.length && z < core[0] - 1e-9 && z >= from - 1e-9);
      for (const z of [...H.zs, ...w.zs]) if (inS(z) && !inRo(z)) both.add(z);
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
      // a lip: the sharer's stations past each end where the lip stands and shrinks
      if (sh.lip) {
        const at = sh.lip.at ?? "both";
        const len = Math.max(1e-6, sh.lip.length ?? 0.4);
        const more = [
          ...(at !== "rear" ? lipStations(to, 1, len) : []),
          ...(at !== "front" ? lipStations(from, -1, len) : []),
        ].filter(
          (z) =>
            z > wz0 + 1e-9 &&
            z < wz1 - 1e-9 &&
            !w.zs.some((q) => Math.abs(q - z) < 0.02 * len),
        );
        w.zs = [...w.zs, ...more].sort((a, c) => a - c);
        addW.push(...more);
        // "host_station": true: a station on the host just past each lip end, so its side goes
        // from the lip's profile back to flat in one short row (one long row is twisted into a fan
        // of thin facets); off by default, as the added row can show as a line on a bent host
        if (sh.lip.host_station === true) {
          const hz0 = H.zs[0];
          const hz1 = H.zs[H.zs.length - 1];
          const hMore = [
            ...(at !== "rear" ? [to + 0.1 * len] : []),
            ...(at !== "front" ? [from - 0.1 * len] : []),
          ]
            .map((z) => Math.round(z * 1e6) / 1e6)
            .filter(
              (z) =>
                z > hz0 + 1e-9 &&
                z < hz1 - 1e-9 &&
                !H.zs.some((q) => Math.abs(q - z) < 0.02 * len),
            );
          if (hMore.length) {
            H.zs = [...H.zs, ...hMore].sort((a, c) => a - c);
            addH.push(...hMore);
          }
        }
      }
      const blend = sh.blend && sh.blend > 0 ? sh.blend : 0;
      w.shares.push({
        host,
        hostRail: sh.rail,
        hostAnd: H.names[ai],
        ownA: own[0],
        ownB: own[1],
        from,
        to,
        blend,
        core,
        ...(sh.fillet ? { fillet: sh.fillet } : {}),
        ...(roFront.length || roRear.length
          ? { runout: { front: roFront, rear: roRear }, runoutSpec: ro! }
          : {}),
        ...(sh.lip ? { lip: sh.lip } : {}),
      });
      if (sh.lip && sh.blend)
        throw fail(
          `rails ${w.op}: its share states both "blend" and "lip"; a lip shapes the shared edge itself`,
          `${w.op}: shares ${sh.rail}`,
          `"lip": { "overhang": 0.1, "radius": 0.06, "recess": 0.1 }, with a "fillet" for the round beside it`,
        );
      groupWords.push(
        `shares: ${sh.own ? `${w.op}'s ${own[0]} is ${sh.of}'s ${sh.rail} and its ${own[1]}` : `${w.op}'s first rail is ${sh.of}'s ${sh.rail} and its last`} ${sh.of}'s ${H.names[ai]} over z ${r3(from)} to ${r3(to)} (the same vertices; ${sh.of}'s side between them and ${w.op}'s ${sh.own ? "side between its two" : "closing side"} are left out there)${blend ? `, blended over ${r3(blend)} m on both bodies` : ""}; stations added: ${sh.of} ${addH.length ? `z ${addH.map(r3).join(", ")}` : "none"}, ${w.op} ${addW.length ? `z ${addW.map(r3).join(", ")}` : "none"}`,
      );
    });
  }
  // which ring bodies are mirrored with a mirrored body they share with (through any chain)
  for (let pass = 0; pass < works.length; pass++)
    for (const w of works)
      for (const sh of w.shares) {
        const H = works[sh.host];
        const hm = H.mirror ? H.op : H.mirroredWith;
        if (hm && !w.mirroredWith) w.mirroredWith = hm;
        if (w.mirroredWith && !H.mirror && !H.mirroredWith)
          H.mirroredWith = w.mirroredWith;
      }
  // lobes on an end: stations added in the blend so its rows are about 0.6 of the smallest lobe's
  // radius long (one long row between two far stations made long thin spikes on the side walls
  // where the ring is pulled onto the lobes); "lobe_rows": 1 keeps the stations as stated
  for (const w of works)
    for (const side of ["rear", "front"] as const) {
      const e = endOf(w.spec.ends?.[side]);
      if (!e.lobes?.length || (e.kind ?? "flat") !== "flat") continue;
      const blend = Math.max(1e-6, e.lobe_blend ?? 0.4);
      const minR = Math.min(...e.lobes.map((l) => l.radius));
      const rows = Math.max(
        1,
        Math.min(
          24,
          Math.round(
            e.lobe_rows ?? Math.ceil(blend / (0.6 * Math.max(1e-3, minR))),
          ),
        ),
      );
      if (rows <= 1) continue;
      const zEnd = side === "front" ? w.zs[w.zs.length - 1] : w.zs[0];
      const dir = side === "front" ? -1 : 1;
      const more: number[] = [];
      // never inside a shared stretch (both bodies keep the same stations there)
      const stretches = works.flatMap((x) =>
        x.shares
          .filter((sh) => x === w || works[sh.host] === w)
          .map((sh) => [sh.from, sh.to] as const),
      );
      for (let k = 1; k < rows; k++) {
        const z = zEnd + (dir * blend * k) / rows;
        if (
          z > w.zs[0] + 1e-9 &&
          z < w.zs[w.zs.length - 1] - 1e-9 &&
          !stretches.some(([a, c]) => z >= a - 1e-9 && z <= c + 1e-9) &&
          !w.zs.some((q) => Math.abs(q - z) < (0.25 * blend) / rows)
        )
          more.push(z);
      }
      if (!more.length) continue;
      w.zs = [...w.zs, ...more].sort((a, c) => a - c);
      w.endWords.push(
        `${side} lobe blend in ${rows} rows: stations added at z ${more
          .sort((a, c) => a - c)
          .map(r3)
          .join(", ")} ("lobe_rows": 1 keeps the stations as stated)`,
      );
    }
  // station rings; a sharer's two rails taken from its host, then the blends
  for (const w of works)
    w.P = w.zs.map((z) => w.rails.map((_, r) => evalRail(w.rails, r, z)));
  for (const w of works)
    for (const sh of w.shares) {
      const H = works[sh.host];
      const inS = (z: number) => z >= sh.from - 1e-9 && z <= sh.to + 1e-9;
      const pairs: [string, string][] = [
        [sh.hostRail, sh.ownA],
        [sh.hostAnd, sh.ownB],
      ];
      // a run-out: past the stretch's end the host's two shared rails carry the shared face on
      // along z, narrowing on a round profile to one point on the sharer's own side
      if (sh.runout) {
        const hA = H.names.indexOf(sh.hostRail);
        const hB = H.names.indexOf(sh.hostAnd);
        const oA = w.names.indexOf(sh.ownA);
        const oB = w.names.indexOf(sh.ownB);
        for (const [list, endZ] of [
          [sh.runout.front, sh.core[1]],
          [sh.runout.rear, sh.core[0]],
        ] as [number[], number][]) {
          if (!list.length) continue;
          const he = H.zs.findIndex((q) => Math.abs(q - endZ) < 1e-9);
          const lastZ = list[list.length - 1];
          const we = w.zs.findIndex((q) => Math.abs(q - lastZ) < 1e-9);
          const top = H.P[he][hA];
          const bot = H.P[he][hB];
          const m: Vec3 = [
            (top[0] + bot[0]) / 2,
            (top[1] + bot[1]) / 2,
            (top[2] + bot[2]) / 2,
          ];
          const onSide = nearestOnSegment(w.P[we][oA], w.P[we][oB], m);
          const L = Math.abs(lastZ - endZ);
          const side = endZ === sh.core[1] ? "front" : "rear";
          const lipHere =
            sh.lip &&
            (sh.lip.at ?? "both") !== (side === "front" ? "rear" : "front");
          const endW = sh.runoutSpec?.end;
          // the end: one point (as before), or a short stretch of the sharer's side (the lip's
          // width when a lip ends there), so the faces round it stay quads
          let ends: [Vec3, Vec3] | null = null;
          let endText = `narrowing on a round profile to one point at [${onSide.slice(0, 2).map(r3).join(", ")}, ${r3(lastZ)}]`;
          if (endW !== "point" || lipHere) {
            const sA = w.P[we][oA];
            const sB = w.P[we][oB];
            const sl = Math.hypot(sA[0] - sB[0], sA[1] - sB[1]) || 1;
            let ex: Vec3 = [(sA[0] - sB[0]) / sl, (sA[1] - sB[1]) / sl, 0];
            if (ex[0] * (top[0] - bot[0]) + ex[1] * (top[1] - bot[1]) < 0)
              ex = [-ex[0], -ex[1], 0];
            const at = (p: Vec3, k: number): Vec3 => [
              p[0] + ex[0] * k,
              p[1] + ex[1] * k,
              lastZ,
            ];
            if (lipHere) {
              const r = lipSize(sh.lip!, lastZ, sl).r;
              const span = Math.min(sl, (4 * r) / LIP_ROOM);
              ends =
                top[1] >= bot[1]
                  ? [at(sA, 0), at(sA, -span)]
                  : [at(sB, span), at(sB, 0)];
              endText = `ending on the lip's ${r3(span)} m of ${w.op}'s side at z ${r3(lastZ)}`;
            } else {
              const e = Math.min(
                0.9 * sl,
                typeof endW === "number"
                  ? Math.max(0, endW)
                  : 0.25 * Math.hypot(top[0] - bot[0], top[1] - bot[1]),
              );
              ends = [at(onSide, e / 2), at(onSide, -e / 2)];
              endText = `narrowing on a round profile to ${r3(e)} m of ${w.op}'s side at [${onSide.slice(0, 2).map(r3).join(", ")}, ${r3(lastZ)}] (its faces end in quads; "end": "point" for one point)`;
            }
          }
          // how far the run-out moved the host's edge off where the host states it
          let moved = { d: 0, z: 0, first: NaN, ok: endZ };
          for (const z of list) {
            const hs = H.zs.findIndex((q) => Math.abs(q - z) < 1e-9);
            const t = Math.abs(z - endZ) / L;
            let a: Vec3;
            let c: Vec3;
            if (ends) {
              const f = Math.sqrt(Math.max(0, 1 - t * t));
              const mix = (e: Vec3, p: Vec3): Vec3 => [
                e[0] + f * (p[0] - e[0]),
                e[1] + f * (p[1] - e[1]),
                z,
              ];
              a = mix(ends[0], top);
              c = mix(ends[1], bot);
            } else [a, c] = runoutPair(top, bot, onSide, z, t);
            let here = 0;
            for (const [own, now] of [
              [H.P[hs][hA], a],
              [H.P[hs][hB], c],
            ] as [Vec3, Vec3][]) {
              const d = Math.hypot(own[0] - now[0], own[1] - now[1]);
              here = Math.max(here, d);
              if (d > moved.d) moved = { ...moved, d, z };
            }
            if (here > 0.1 && Number.isNaN(moved.first)) moved.first = z;
            if (here <= 0.1 && Number.isNaN(moved.first)) moved.ok = z;
            H.P[hs][hA] = a;
            H.P[hs][hB] = c;
          }
          groupWords.push(
            `run-out: ${H.op}'s ${sh.hostRail} and ${sh.hostAnd} carried on ${r3(L)} m past z ${r3(endZ)} along ${w.op}'s side in ${list.length} stations (z ${list.map(r3).join(", ")}), ${endText}`,
          );
          if (moved.d > 0.1)
            groupWords.push(
              `warning: the run-out moves ${H.op}'s edge up to ${r3(moved.d)} m off where ${H.op} states it (z ${r3(moved.z)}): its edge now runs along ${w.op}'s side where ${H.op}'s own plan does not reach; ${moved.ok !== endZ ? `a run-out of ${r3(Math.abs(moved.ok - endZ))} m keeps it within 0.1 m` : "no run-out keeps it within 0.1 m here (its first station already moves it more)"}, or state ${H.op}'s edge out to ${w.op} there`,
            );
        }
      }
      w.zs.forEach((z, s) => {
        if (!inS(z)) return;
        const hs = H.zs.findIndex((q) => Math.abs(q - z) < 1e-9);
        for (const [hr, or] of pairs)
          w.P[s][w.names.indexOf(or)] = [
            ...H.P[hs][H.names.indexOf(hr)],
          ] as Vec3;
      });
      if (sh.fillet) applyFillet(w, H, sh, pairs, groupWords);
      if (sh.lip) applyLip(w, H, sh, groupWords);
      if (!sh.blend) continue;
      // a blend: on each body one more rail beside each shared rail, `blend` metres along its
      // neighbouring side (at most 0.45 of that side), and the shared rail moved to the middle of
      // the round between them (a quadratic curve's middle), over the stretch; outside it the new
      // rail runs together with the shared one
      for (const [hr, or] of pairs) {
        const away = (W: Work, r: string, other: string): number | null => {
          const R = W.names.length;
          const i = W.names.indexOf(r);
          const j = W.names.indexOf(other);
          const ring = !W.mirror;
          const cand = [i - 1, i + 1]
            .map((k) => (ring ? (k + R) % R : k))
            .filter((k) => k >= 0 && k < R && k !== j);
          return cand.length ? cand[0] : null;
        };
        const hn = away(H, hr, hr === sh.hostRail ? sh.hostAnd : sh.hostRail);
        const wn = away(w, or, or === sh.ownA ? sh.ownB : sh.ownA);
        if (hn === null || wn === null) {
          w.words.push(
            `warning: no blend at ${H.op}'s ${hr}: it has no side away from the shared stretch`,
          );
          continue;
        }
        const step = (p: Vec3, q: Vec3) => {
          const d = vsub(q, p);
          const l = vlen(d);
          const k = l > 1e-12 ? Math.min(sh.blend, 0.45 * l) / l : 0;
          return [p[0] + d[0] * k, p[1] + d[1] * k, p[2] + d[2] * k] as Vec3;
        };
        const hi = H.names.indexOf(hr);
        const wi = w.names.indexOf(or);
        const hq = H.zs.map((z, s) =>
          inS(z) ? step(H.P[s][hi], H.P[s][hn]) : H.P[s][hi],
        );
        const wq = w.zs.map((z, s) =>
          inS(z) ? step(w.P[s][wi], w.P[s][wn]) : w.P[s][wi],
        );
        H.zs.forEach((z, s) => {
          if (!inS(z)) return;
          const ws = w.zs.findIndex((q) => Math.abs(q - z) < 1e-9);
          const p = H.P[s][hi];
          const m: Vec3 = [0, 1, 2].map(
            (c) => 0.25 * hq[s][c] + 0.5 * p[c] + 0.25 * wq[ws][c],
          ) as Vec3;
          H.P[s][hi] = m;
          w.P[ws][wi] = [...m] as Vec3;
        });
        // the new rails go between the shared rail and its neighbour away from the stretch
        const insert = (W: Work, at: number, nb: number, q: Vec3[]) => {
          const R = W.names.length;
          const pos = nb === at + 1 ? at + 1 : nb === at - 1 ? at : R;
          const name = `blend_${W.names[at]}_${W === H ? w.op : H.op}`;
          W.rails.splice(pos, 0, {
            name,
            pts: [],
            curve: "straight",
            fold: "soft",
            with: [],
          });
          W.names.splice(pos, 0, name);
          W.P.forEach((ring, s) => ring.splice(pos, 0, q[s]));
          return name;
        };
        const nh = insert(H, hi, hn, hq);
        const nw = insert(w, wi, wn, wq);
        groupWords.push(
          `blend: ${H.op}'s ${hr} with ${w.op}'s ${or}: rails ${nh} and ${nw} added ${r3(sh.blend)} m out on each side over z ${r3(sh.from)} to ${r3(sh.to)}; the shared rail moved into the round between them`,
        );
      }
    }
  // rounds: a fold replaced by a few facets across a band (a rail's own, or the body's for all)
  works.forEach((w) => {
    const rounds = new Map<number, { width: WidthAlong; facets: number }>();
    const stated = w.stated ?? w.names;
    // a shared rail is not rounded (the share's fillet rounds that join)
    const shared = new Map<string, string>();
    for (const x of works)
      for (const sh of x.shares) {
        if (x === w)
          for (const r of [sh.ownA, sh.ownB]) shared.set(r, works[sh.host].op);
        if (works[sh.host] === w)
          for (const r of [sh.hostRail, sh.hostAnd]) shared.set(r, x.op);
      }
    const refuseShared = (nm: string) => {
      if (shared.has(nm))
        throw fail(
          `rails ${w.op}: rail ${nm} is shared with ${shared.get(nm)}, so it is not rounded by "round"`,
          `${w.op}: rail ${nm}`,
          `round that join with the share's fillet: "shares": { ..., "fillet": { "width": 0.2, "facets": 3 } }`,
        );
    };
    const br = w.spec.round;
    if (br) {
      const all = br.rails === undefined || br.rails === "all";
      const list = all ? stated.filter((nm) => !shared.has(nm)) : br.rails!;
      if (all && list.length < stated.length)
        w.words.push(
          `round: all rails but the shared ones (${stated.filter((nm) => shared.has(nm)).join(", ")}; a share's "fillet" rounds those)`,
        );
      for (const nm of list) {
        if (!all) refuseShared(nm);
        const i = w.names.indexOf(nm);
        if (i < 0)
          throw fail(
            `rails ${w.op}: "round" names rail "${nm}", which is not one of ${stated.join(", ")}`,
            `${w.op}: round`,
            '"round": { "rails": "all", "width": 0.08, "facets": 2 }',
          );
        rounds.set(i, { width: br.width, facets: clampFacets(br.facets) });
      }
    }
    w.rails.forEach((r, i) => {
      if (!r.round) return;
      refuseShared(r.name);
      rounds.set(i, railRoundOf(r.round));
    });
    if (!rounds.size) return;
    const r = roundRails(w.op, {
      names: w.names,
      P: w.P,
      zs: w.zs,
      mirror: w.mirror,
      rounds,
    });
    const old = w.rails;
    w.rails = r.names.map((nm, k) => ({
      ...old[r.from[k]],
      name: nm,
      with: [],
    }));
    w.names = r.names;
    w.P = r.P;
    w.words.push(...r.words);
  });
  // forms: rails added on a band (channel, step, bulge); then every body's section order
  for (const w of works) {
    if (!w.spec.forms?.length) continue;
    // a band named by two rails that a round has parted (only that round's own rails lie
    // between them): the band is between the round's rail nearer the other one and that rail
    const family = (nm: string, of: string) =>
      nm === of || nm.startsWith(`${of}_r`);
    const near = (a: string, b: string): [string, string] => {
      const ia = w.names.indexOf(a);
      const ib = w.names.indexOf(b);
      if (ia < 0 || ib < 0 || Math.abs(ia - ib) <= 1) return [a, b];
      const lo = Math.min(ia, ib);
      const hi = Math.max(ia, ib);
      const mid = w.names.slice(lo + 1, hi);
      const A = w.names[lo];
      const B = w.names[hi];
      if (!mid.every((n) => family(n, A) || family(n, B))) return [a, b];
      const nA = [A, ...mid].filter((n) => family(n, A)).pop()!;
      const nB = [...mid, B].find((n) => family(n, B))!;
      return ia < ib ? [nA, nB] : [nB, nA];
    };
    const forms = w.spec.forms.map((f) => {
      if (f.between) {
        const nb = near(f.between[0], f.between[1]);
        return nb[0] === f.between[0] && nb[1] === f.between[1]
          ? f
          : { ...f, between: nb };
      }
      if (f.rail && f.toward) {
        const nb = near(f.rail, f.toward);
        return nb[0] === f.rail && nb[1] === f.toward
          ? f
          : { ...f, rail: nb[0], toward: nb[1] };
      }
      return f;
    });
    try {
      const r = applyForms(
        w.op,
        { names: w.names, P: w.P, zs: w.zs, mirror: w.mirror },
        forms,
        (pos, name, q, fold) => {
          if (w.names.includes(name))
            throw new FormError(
              `rails ${w.op}: a form adds rail ${name}, which the body has already`,
              `${w.op}: form ${name}`,
              'give the form its own "name"',
            );
          w.rails.splice(pos, 0, {
            name,
            pts: [],
            curve: "straight",
            fold,
            with: [],
          });
          w.names.splice(pos, 0, name);
          w.P.forEach((ring, s) => ring.splice(pos, 0, q[s]));
        },
      );
      w.forms = r.infos;
      w.words.push(...r.infos.map((f) => f.words));
      if (r.paint.length)
        w.spec = { ...w.spec, paint: [...(w.spec.paint ?? []), ...r.paint] };
    } catch (e) {
      if (e instanceof FormError) throw fail(e.message, e.place, e.retry);
      throw e;
    }
  }
  // reliefs on rails: creases (and crisp folds) and frames, made of rails added beside the rail
  for (const w of works) {
    const list: RailRelief[] = [];
    for (const r of w.rails)
      if (r.crisp)
        list.push({
          kind: "crease",
          rail: r.name,
          name: r.name,
          profile: creaseProfile({}),
          angle: 20,
        });
    (w.spec.creases ?? []).forEach((c, k) => {
      if (c.rail)
        list.push({
          kind: "crease",
          rail: c.rail,
          name: c.name ?? `crease${k + 1}`,
          profile: creaseProfile(c),
          angle: c.angle ?? 20,
          ...(c.valley ? { valley: true } : {}),
          ...(c.from !== undefined ? { from: c.from } : {}),
          ...(c.to !== undefined ? { to: c.to } : {}),
        });
      else if (!c.line)
        throw fail(
          `rails ${w.op}: crease ${k + 1} names no "rail" and no "line"`,
          `${w.op}: creases ${k + 1}`,
          `{ "rail": "${w.names[Math.floor(w.names.length / 2)]}", "angle": 20, "width": 0.03 }`,
        );
    });
    (w.spec.frames ?? []).forEach((f, k) => {
      if (f.rail)
        list.push({
          kind: "frame",
          rail: f.rail,
          name: f.name ?? `frame${k + 1}`,
          profile: frameProfile(f),
          ...(f.from !== undefined ? { from: f.from } : {}),
          ...(f.to !== undefined ? { to: f.to } : {}),
        });
      else if (!f.line)
        throw fail(
          `rails ${w.op}: frame ${k + 1} names no "rail" and no "line"`,
          `${w.op}: frames ${k + 1}`,
          `{ "rail": "${w.names[Math.floor(w.names.length / 2)]}", "width": 0.04, "height": 0.02 }`,
        );
    });
    if (!list.length) continue;
    for (const rr of list)
      for (const x of works)
        for (const sh of x.shares) {
          const names =
            x === w
              ? [sh.ownA, sh.ownB]
              : works[sh.host] === w
                ? [sh.hostRail, sh.hostAnd]
                : [];
          if (names.includes(rr.rail))
            throw fail(
              `rails ${w.op}: rail ${rr.rail} is shared with ${x === w ? works[sh.host].op : x.op}, so it takes no ${rr.kind}`,
              `${w.op}: ${rr.kind} on ${rr.rail}`,
              `state the ${rr.kind} on a rail of its own, or along a "line"`,
            );
        }
    try {
      w.words.push(
        ...railReliefs(
          w.op,
          { names: w.names, P: w.P, zs: w.zs, mirror: w.mirror },
          list,
          (pos, name, q) => {
            if (w.names.includes(name))
              throw new LineError(
                `rails ${w.op}: a relief adds rail ${name}, which the body has already`,
                `${w.op}: ${name}`,
                "give the crease or frame its own rail, or leave one out",
              );
            w.rails.splice(pos, 0, {
              name,
              pts: [],
              curve: "straight",
              fold: "sharp",
              with: [],
            });
            w.names.splice(pos, 0, name);
            w.P.forEach((ring, s) => ring.splice(pos, 0, q[s]));
          },
        ),
      );
    } catch (e) {
      if (e instanceof LineError) throw fail(e.message, e.place, e.retry);
      throw e;
    }
  }
  // a shared rail inside a filleted or run-out stretch: its body's side beyond it is left out, so
  // the body's own section may turn back there (the two bodies' surface does not)
  const skipOf = (w: Work) => {
    const list: { rail: string; from: number; to: number }[] = [];
    for (const x of works)
      for (const sh of x.shares) {
        if (!sh.fillet && !sh.runout) continue;
        if (x === w)
          for (const r of [sh.ownA, sh.ownB])
            list.push({ rail: r, from: sh.from, to: sh.to });
        if (works[sh.host] === w)
          for (const r of [sh.hostRail, sh.hostAnd])
            list.push({ rail: r, from: sh.from, to: sh.to });
      }
    if (!list.length) return undefined;
    // the shared rail itself, or a rail lying on it there (a fillet's rails run together with it)
    return (k: number, s: number) =>
      list.some((l) => {
        if (w.zs[s] < l.from - 1e-9 || w.zs[s] > l.to + 1e-9) return false;
        if (l.rail === w.names[k]) return true;
        const i = w.names.indexOf(l.rail);
        return i >= 0 && vlen(vsub(w.P[s][i], w.P[s][k])) < 1e-9;
      });
  };
  for (const w of works) {
    const cr = sectionCrossings(w.names, w.P, w.zs, w.mirror, skipOf(w));
    if (cr.length) {
      const c = crossingWords(w.op, cr);
      throw fail(c.cause, c.place, c.retry);
    }
  }
  // ends: rake the end station ring, then the extra rings beyond it
  for (const w of works) {
    const S = w.zs.length - 1;
    // lobes: rails added where the ring is too coarse for a lobe's round, then the last stations
    // blended into the lobed ring (before any rake, which leans the result)
    const sharedHere = new Set<string>();
    for (const x of works)
      for (const sh of x.shares) {
        if (x === w)
          [sh.ownA, sh.ownB, ...(sh.lipRails?.own ?? [])].forEach((r) =>
            sharedHere.add(r),
          );
        if (works[sh.host] === w)
          [sh.hostRail, sh.hostAnd, ...(sh.lipRails?.host ?? [])].forEach((r) =>
            sharedHere.add(r),
          );
      }
    for (const side of ["rear", "front"] as const) {
      const e = w.ends[side];
      if (!e.lobes?.length) continue;
      if ((e.kind ?? "flat") !== "flat")
        throw fail(
          `rails ${w.op}: the ${side} end has lobes but is "${e.kind}"; lobes are made on a flat end (upright or raked)`,
          `${w.op}: ${side} end`,
          `"${side}": { "kind": "flat", "lobes": [...] }`,
        );
      e.lobes.forEach((l, k) => {
        if (
          !(l.radius > 0) ||
          !Array.isArray(l.centre) ||
          l.centre.length !== 2
        )
          throw fail(
            `rails ${w.op}: ${side} lobe ${k + 1} needs "centre": [x, y] and a "radius" over 0 (metres)`,
            `${w.op}: ${side} end, lobe ${k + 1}`,
            '"lobes": [{ "centre": [0.4, -0.3], "radius": 0.35 }]',
          );
      });
      if (e.lobes.some((l) => (l.depth ?? 0) > 0) && e.inset)
        throw fail(
          `rails ${w.op}: the ${side} end has both an inset (one mouth) and lobes with mouths of their own`,
          `${w.op}: ${side} end`,
          'state one: lobes with "depth" (a mouth per lobe), or "inset" and "recess" without the lobes\' depth',
        );
      const s = side === "front" ? S : 0;
      const splits = lobeSplits(w.P[s], !w.mirror, e.lobes).filter(
        (sp) =>
          !(
            sharedHere.has(w.names[sp.at]) &&
            sharedHere.has(w.names[(sp.at + 1) % w.names.length])
          ),
      );
      let added = 0;
      for (const sp of [...splits].sort((a, b) => b.at - a.at)) {
        const i = sp.at;
        const j = (i + 1) % w.names.length;
        const list = Array.from({ length: sp.parts - 1 }, (_, k) => ({
          name: `${w.names[i]}_lobe${k + 1}`,
          q: w.P.map((ring) => {
            const t = (k + 1) / sp.parts;
            const a = ring[i];
            const b = ring[j];
            return [
              a[0] + t * (b[0] - a[0]),
              a[1] + t * (b[1] - a[1]),
              a[2] + t * (b[2] - a[2]),
            ] as Vec3;
          }),
        }));
        insertRails(w, i, true, list);
        for (const r of w.rails)
          if (list.some((x) => x.name === r.name)) r.fold = "soft";
        added += list.length;
      }
      const blend = Math.max(1e-6, e.lobe_blend ?? 0.4);
      const zEnd = w.zs[s];
      const blended: number[] = [];
      let moved = 0;
      // each valley taken by the end ring's point that lands nearest it (at every blended station)
      const snap = new Map<number, [number, number]>();
      const endMap = w.P[s].map((p) => lobeTarget([p[0], p[1]], e.lobes!));
      for (const x of lobeValleys(e.lobes)) {
        let best = -1;
        endMap.forEach((m, r) => {
          if (m.w <= 0 || snap.has(r)) return;
          const centre = w.mirror && (r === 0 || r === endMap.length - 1);
          if (centre) return;
          const d = Math.hypot(m.q[0] - x[0], m.q[1] - x[1]);
          if (
            best < 0 ||
            d < Math.hypot(endMap[best].q[0] - x[0], endMap[best].q[1] - x[1])
          )
            best = r;
        });
        const minR = Math.min(...e.lobes.map((l) => l.radius));
        if (
          best >= 0 &&
          Math.hypot(endMap[best].q[0] - x[0], endMap[best].q[1] - x[1]) <
            0.35 * minR
        )
          snap.set(best, x);
      }
      w.P.forEach((ring, st) => {
        const dist = Math.abs(zEnd - w.zs[st]);
        if (dist >= blend - 1e-9) return;
        const t = 1 - dist / blend;
        const k = t * t * (3 - 2 * t);
        ring.forEach((p, r) => {
          const m = snap.has(r)
            ? { q: snap.get(r)!, w: endMap[r].w }
            : lobeTarget([p[0], p[1]], e.lobes!);
          if (m.w <= 0) return;
          const f = k * m.w;
          const centre = w.mirror && (r === 0 || r === ring.length - 1);
          const q: Vec3 = [
            centre ? 0 : p[0] + f * (m.q[0] - p[0]),
            p[1] + f * (m.q[1] - p[1]),
            p[2],
          ];
          if (st === s)
            moved = Math.max(moved, Math.hypot(q[0] - p[0], q[1] - p[1]));
          ring[r] = q;
        });
        blended.push(w.zs[st]);
      });
      w.endWords.push(
        `${side} wraps ${e.lobes.length} lobe${e.lobes.length === 1 ? "" : "s"} (${e.lobes.map((l) => `[${l.centre.map(r3).join(", ")}] r ${r3(l.radius)}`).join("; ")}): the end ring moved onto their outline (at most ${r3(moved)} m)${e.lobes.length > 1 ? ", a valley where two meet" : ""}; stations blended into it over ${r3(blend)} m: z ${blended.map(r3).join(", ")}${added ? `; ${added} rails added on its sides to hold the rounds` : ""}`,
      );
    }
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
      let loop = fullLoop(w, ring);
      const pl = loopPlane(loop, out);
      const centreFix = (h: Vec3[]) => {
        if (w.mirror)
          for (const k of [0, w.rails.length - 1]) h[k] = [0, h[k][1], h[k][2]];
        return h;
      };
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
      // the rim rounded over: the end station ring set back along the body, rings out to the face
      // inset in its plane, on a quadratic curve with the old rim as its control point
      let eaten = 0;
      if (e.round && e.round.width > 0 && S >= 1) {
        const n = clampFacets(e.round.facets);
        const nbLoop = fullLoop(w, w.P[side === "front" ? S - 1 : 1]);
        const c: Vec3 = [0, 0, 0];
        for (const p of loop)
          for (let k = 0; k < 3; k++) c[k] += p[k] / loop.length;
        let room = Infinity;
        loop.forEach((p, k) => {
          room = Math.min(
            room,
            0.45 * vlen(vsub(nbLoop[k], p)),
            0.45 * Math.hypot(p[0] - c[0], p[1] - c[1]),
          );
        });
        const want = endSetback(e.round.width);
        const d = Math.max(0, Math.min(want, room));
        if (d > 1e-6) {
          const inward = loop.map((p, k) => {
            const v = vsub(nbLoop[k], p);
            const l = vlen(v);
            return l > 1e-12
              ? ([
                  p[0] + (v[0] / l) * d,
                  p[1] + (v[1] / l) * d,
                  p[2] + (v[2] / l) * d,
                ] as Vec3)
              : ([...p] as Vec3);
          });
          const ins = insetLoop(loop, d, out);
          const arcs = loop.map((p, j) => arcPoints(inward[j], p, ins[j], n));
          const rings: Vec3[][] = [];
          for (let k = 0; k <= n; k++) rings.push(arcs.map((a) => a[k]));
          w.P[s] = centreFix(half(rings[0]));
          for (let k = 1; k <= n; k++) {
            extra.push(centreFix(half(rings[k])));
            kinds.push("round");
          }
          loop = fullLoop(w, extra[extra.length - 1]);
          eaten = d;
          w.endWords.push(
            `${side} rim rounded over ${r3(d)} m along the body and across the face in ${n} facet${n === 1 ? "" : "s"}${d < want - 1e-6 ? ` (narrower than the stated width ${r3(e.round.width)} m needs: at most 0.45 of the way to the next station or to the ring's middle)` : ""}${e.inset ? `; the inset is measured from the rim as it was, so each of its sides is ${r3(d)} m less on the face (at least half its stated width)` : ""}`,
          );
        }
      }
      const insetOn =
        typeof e.inset === "number"
          ? e.inset > 0
          : !!e.inset && Object.values(e.inset).some((v) => (v ?? 0) > 0);
      const insetText =
        typeof e.inset === "number"
          ? `a ${r3(e.inset)} m rim`
          : `a rim of ${Object.entries(e.inset ?? {})
              .map(([k, v]) => `${k} ${r3(v ?? 0)}`)
              .join(", ")} m`;
      if (e.lip && !insetOn)
        throw fail(
          `rails ${w.op}: the ${side} end has a lip but no inset (the lip is the rim's edge standing proud)`,
          `${w.op}: ${side} end`,
          `"inset": { "top": 0.2, "bottom": 0.05, "sides": 0.1 }, "lip": { "proud": ${r3(e.lip.proud)} }`,
        );
      const flush = e.rim && e.rim.width > 0 ? e.rim : null;
      if (flush && !insetOn)
        throw fail(
          `rails ${w.op}: the ${side} end has a rim but no inset (the rim is a band of the face round the mouth)`,
          `${w.op}: ${side} end`,
          `"inset": 0.08, "recess": 0.2, "rim": { "width": ${r3(flush.width)}, "flush": true }`,
        );
      if (insetOn && flush && e.lip?.proud)
        w.endWords.push(
          `${side} lip left out: the flush rim is level with the face (state one)`,
        );
      if (insetOn) {
        if (e.lip && e.lip.proud && !flush) {
          const lp = half(
            lipLoop(loop, e.lip.sides ?? ["top"], e.lip.proud, out),
          );
          if (w.mirror)
            for (const k of [0, w.rails.length - 1])
              lp[k] = [0, lp[k][1], lp[k][2]];
          extra.push(lp);
          kinds.push("lip");
          w.endWords.push(
            `${side} lip ${r3(e.lip.proud)} m proud on its ${(e.lip.sides ?? ["top"]).join(", ")}`,
          );
        }
        // a rounded-over rim: the round has taken its setback off the rim, so the mouth stays
        // where the stated inset puts it from the end ring as built without the round (but each
        // side keeps at least half its stated width, so the mouth's wall keeps its thickness)
        const less = (v: number | undefined) =>
          v === undefined ? undefined : Math.max(0.5 * v, v - eaten);
        // the mouth's edge `minus` metres farther out (a flush rim's outer edge)
        const insetOf = (minus: number) =>
          half(
            typeof e.inset === "number"
              ? insetLoop(loop, Math.max(0, less(e.inset)! - minus), out)
              : insetSidesLoop(
                  loop,
                  Object.fromEntries(
                    Object.entries(e.inset!).map(([k, v]) => [
                      k,
                      v === undefined ? v : Math.max(0, less(v)! - minus),
                    ]),
                  ) as Exclude<typeof e.inset, number | undefined>,
                  out,
                ),
          );
        if (flush) {
          const sides =
            typeof e.inset === "number"
              ? [less(e.inset)!]
              : Object.values(e.inset!).map((v) => less(v)!);
          const thin = Math.min(...sides.filter((v) => v !== undefined));
          if (!(thin > flush.width + 1e-6))
            throw fail(
              `rails ${w.op}: the ${side} rim is ${r3(flush.width)} m wide, but the face round the mouth is only ${r3(thin)} m on its narrowest side`,
              `${w.op}: ${side} end`,
              `"rim": { "width": ${r3(Math.max(0.005, 0.5 * thin))}, "flush": true }, or a wider "inset"`,
            );
          const ro = insetOf(flush.width);
          if (w.mirror)
            for (const k of [0, w.rails.length - 1])
              ro[k] = [0, ro[k][1], ro[k][2]];
          extra.push(ro);
          kinds.push("rim");
          if (flush.material)
            w.spec = {
              ...w.spec,
              paint: [
                ...(w.spec.paint ?? []),
                { material: flush.material, end: side, part: "flush" },
              ],
            };
          w.endWords.push(
            `${side} mouth framed by a flush rim ${r3(flush.width)} m wide, level with the face${flush.material ? `, in ${flush.material}` : ""} (paint part "flush")`,
          );
        }
        const ins = insetOf(0);
        if (w.mirror)
          for (const k of [0, w.rails.length - 1])
            ins[k] = [0, ins[k][1], ins[k][2]];
        extra.push(ins);
        kinds.push(flush ? "flush" : "rim");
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
          // the mouth's lip rounded: the rim's inner edge replaced by rings from the rim's face
          // into the recess wall (per point at most 0.45 of the rim's width and of the wall)
          const mouth = e.round?.mouth ?? 0;
          if (mouth > 0) {
            const n = clampFacets(e.round!.facets);
            const I = extra[extra.length - 1];
            const rimOuter =
              extra.length >= 2 ? extra[extra.length - 2] : w.P[s];
            const toward = (p: Vec3, q: Vec3, mm: number): Vec3 => {
              const v = vsub(q, p);
              const l = vlen(v);
              const t = l > 1e-12 ? Math.min(mm, 0.45 * l) / l : 0;
              return [p[0] + v[0] * t, p[1] + v[1] * t, p[2] + v[2] * t];
            };
            // and at most 0.45 of the way to the mouth's next distinct point either side, so a
            // short side of the mouth (a corner the inset has pinched) is not rounded through
            const near = I.map((p, k) => {
              let m = Infinity;
              for (const st of [-1, 1]) {
                for (let g = 1; g < I.length; g++) {
                  let q = k + st * g;
                  if (w.mirror) {
                    if (q < 0 || q >= I.length) break;
                  } else q = (q + I.length) % I.length;
                  const l = vlen(vsub(I[q], p));
                  if (l > 1e-9) {
                    m = Math.min(m, l);
                    break;
                  }
                }
              }
              return Math.min(mouth, 0.45 * m);
            });
            const a = I.map((p, k) => toward(p, rimOuter[k], near[k]));
            const bq = I.map((p, k) => toward(p, floor[k], near[k]));
            extra[extra.length - 1] = centreFix(a);
            const arcs = I.map((p, j) => arcPoints(a[j], p, bq[j], n));
            for (let k = 1; k <= n; k++) {
              extra.push(centreFix(arcs.map((q) => q[k])));
              kinds.push("recess");
            }
            w.endWords.push(
              `${side} mouth's lip rounded over ${r3(mouth)} m in ${n} facet${n === 1 ? "" : "s"}`,
            );
          }
          extra.push(floor);
          kinds.push("recess");
          const zIn = w.zs[side === "front" ? S - 1 : 1];
          const reach = floor.reduce(
            (m, p) => (dir * (p[2] - m) < 0 ? p[2] : m),
            floor[0][2],
          );
          w.endWords.push(
            `${side} flat with ${insetText} and a mouth ${r3(e.recess)} m deep inside it (${how === "normal" ? "along the cut's normal" : how === "axis" ? "straight along z" : "along the body"})`,
          );
          // a form's station inside the mouth (its fade or end): refused, with where to end it
          const zEnd = w.zs[s];
          (w.spec.forms ?? []).forEach((f, fi) => {
            const inMouth = formStations([f]).filter(
              (z) => dir * (z - reach) > 1e-9 && dir * (zEnd - z) > 1e-9,
            );
            if (!inMouth.length) return;
            const label = f.name ?? `${f.kind}${fi + 1}`;
            const fade = Math.max(0, f.fade ?? 0.3);
            const zi = inMouth.reduce((a, b) => (dir * (b - a) < 0 ? b : a));
            const clear = reach - dir * 0.05;
            const key = dir > 0 ? "to" : "from";
            const fix = clear - dir * fade;
            throw fail(
              `rails ${w.op}: form ${label} has a station at z ${r3(zi)}, inside the ${side} mouth (its floor reaches z ${r3(reach)}, the end is at z ${r3(zEnd)})`,
              `${w.op}: form ${label}, ${side} end`,
              `end the form with its fade clear of the mouth: "${key}": ${r3(fix)} (its fade of ${r3(fade)} m then ends at z ${r3(clear)}), or recess less: "recess": ${r3(Math.max(0, e.recess! - Math.abs(zi - reach) - 0.05))}`,
            );
          });
          if (S >= 1 && dir * (reach - zIn) < 0)
            w.words.push(
              `warning: the ${side} mouth's floor reaches z ${r3(reach)}, past the station at z ${r3(zIn)}; if the body is not valid there, recess at most ${r3(e.recess - Math.abs(reach - zIn) - 0.02)} m or move that station`,
            );
        } else w.endWords.push(`${side} flat with ${insetText}`);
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
  // what a cell row is, for the paint: a station row, or an end's ring (its outer ring's part)
  const placeOfW = (w: Work, i: number, k: number): PaintPlace =>
    k < w.first
      ? { strip: i, zs: null, end: "rear" as const, part: w.ringKind[k] }
      : k >= w.last
        ? {
            strip: i,
            zs: null,
            end: "front" as const,
            part: w.ringKind[k + 1],
          }
        : {
            strip: i,
            zs: [w.zs[k - w.first], w.zs[k - w.first + 1]] as [number, number],
          };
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
    const paint = painter(
      w.op,
      w.names,
      !w.mirror,
      w.spec.material,
      w.spec.paint,
      { mirror: w.mirror || !!w.mirroredWith },
    );
    const placeOf = (i: number, k: number) => placeOfW(w, i, k);
    // how a bent cell is split; the diagonal folds over `split_angle` counted for the reply
    const spl = w.spec.split ?? "strip";
    const split = typeof spl === "string" ? spl : "flow";
    const flowRail = typeof spl === "object" ? w.names.indexOf(spl.flow) : -1;
    if (typeof spl === "object" && flowRail < 0)
      throw fail(
        `rails ${w.op}: "split" follows rail "${spl.flow}", which is not one of ${w.names.join(", ")}`,
        `${w.op}: split`,
        `"split": { "flow": "${w.names[Math.floor(R / 2)]}" } or "split": "fold"`,
      );
    const splitAngle = w.spec.split_angle ?? 8;
    const diag = { n: 0, most: 0, at: [0, 0, 0] as Vec3 };
    let centred = 0;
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
        const reg = withMaterial(
          rn ? `${w.op}:${rn}.${w.names[i]}-${w.names[j]}` : region,
          paint({
            ...placeOf(i, k),
            c: [0, 1, 2].map(
              (q) => (pa[q] + pb[q] + pc[q] + pd[q]) / 4,
            ) as Vec3,
          }),
        );
        const cell = cellNo++;
        const base = { body: b, region: reg, strip: i, row: k, cell };
        const uniq = new Set(ids).size;
        if (uniq === 4) {
          let dg = major;
          const leastOf = (g: "ac" | "bd") =>
            g === "ac"
              ? Math.min(triLeast(pa, pb, pc), triLeast(pa, pc, pd))
              : Math.min(triLeast(pa, pb, pd), triLeast(pb, pc, pd));
          const foldOf = (g: "ac" | "bd") =>
            g === "ac" ? turnDeg(pa, pb, pc, pd) : turnDeg(pb, pc, pd, pa);
          if (split === "fold") {
            // the diagonal that folds least (a tie within 0.5 deg keeps the strip's)
            const other = dg === "ac" ? "bd" : "ac";
            if (foldOf(other) < foldOf(dg) - 0.5) dg = other;
          } else if (flowRail >= 0) {
            // the diagonal nearest the flow rail's run between the two rings
            const f = vsub(w.rings[k + 1][flowRail], w.rings[k][flowRail]);
            const cosTo = (u: Vec3) =>
              Math.abs(f[0] * u[0] + f[1] * u[1] + f[2] * u[2]) /
              Math.max(1e-18, vlen(f) * vlen(u));
            dg = cosTo(vsub(pc, pa)) >= cosTo(vsub(pd, pb)) ? "ac" : "bd";
          } else if (
            leastOf(dg) < 10 &&
            leastOf(dg === "ac" ? "bd" : "ac") >= 10
          )
            dg = dg === "ac" ? "bd" : "ac";
          let turn = foldOf(dg);
          // still folding over the angle: four triangles round the cell's middle, so the fold is
          // shared out over four edges (each about half)
          const stationRow = k >= w.first && k + 1 <= w.last;
          if (split === "fold" && turn > splitAngle && stationRow) {
            const m = [0, 1, 2].map(
              (q) => (pa[q] + pb[q] + pc[q] + pd[q]) / 4,
            ) as Vec3;
            const mid = store.id(m);
            const quad = [pa, pb, pc, pd];
            let most = 0;
            for (let q = 0; q < 4; q++)
              most = Math.max(
                most,
                turnDeg(m, quad[q], quad[(q + 1) % 4], quad[(q + 2) % 4]),
              );
            turn = most;
            for (let q = 0; q < 4; q++)
              own.push({
                ...base,
                v: [ids[q], ids[(q + 1) % 4], mid],
                flat: false,
              });
            centred++;
            if (turn > splitAngle) {
              diag.n++;
              if (turn > diag.most)
                ((diag.most = turn), (diag.at = [...m] as Vec3));
            }
            continue;
          }
          if (turn > splitAngle && stationRow) {
            diag.n++;
            if (turn > diag.most) {
              diag.most = turn;
              diag.at = [0, 1, 2].map(
                (q) => (pa[q] + pb[q] + pc[q] + pd[q]) / 4,
              ) as Vec3;
            }
          }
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
    w.words.push(
      `split: ${split === "fold" ? `each bent cell along the diagonal that folds least${centred ? `, ${centred} cell${centred === 1 ? "" : "s"} folding more than ${r1(splitAngle)} deg that way made of four triangles round their middle (each fold about half)` : ""}` : split === "flow" ? `each bent cell along the diagonal nearest rail ${(spl as { flow: string }).flow}'s run` : "each bent cell along the diagonal its strip agrees on"}; ${diag.n} cell${diag.n === 1 ? "" : "s"} between stations fold more than ${r1(splitAngle)} deg across ${diag.n === 1 ? "its" : "their"} diagonal${diag.n ? ` (most ${r1(diag.most)} deg at [${diag.at.map(r3).join(", ")}])${split === "strip" ? `; "split": "fold" splits each along the diagonal that folds least` : "; more stations or rails there make the cells flatter"}` : ""}`,
    );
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
        earClip(order, (v) => store.p(v), [0, 0, 1]) ??
        fanCap(
          order,
          (v) => store.p(v),
          pl.n,
          (p) => store.id(p),
        );
      if (!capTris) {
        w.words.push(
          `warning: the ${side} end could not be capped (its ring crosses itself)`,
        );
        continue;
      }
      // lobes with mouths of their own: the face with a round hole per lobe, a wall and a floor
      const mouths = (w.ends[side].lobes ?? []).filter(
        (l) => (l.depth ?? 0) > 0,
      );
      // a disc and slats cut into the face
      const { disc, slats } = w.ends[side];
      if (disc || slats) {
        if (mouths.length)
          throw fail(
            `the ${side} end states lobes with mouths and a ${disc ? "disc" : "slats"}`,
            `rails ${w.op}`,
            `state one: lobes with "depth", or "disc" / "slats" on the face`,
          );
        const ef = ((...a: Parameters<typeof endFaceTris>) => {
          try {
            return endFaceTris(...a);
          } catch (e) {
            const m = (e as Error).message;
            const at = m.indexOf(" Fix: ");
            throw fail(
              at < 0 ? m : m.slice(0, at),
              `rails ${w.op}: ends.${side}`,
              at < 0 ? "a smaller disc or fewer slats" : m.slice(at + 6),
            );
          }
        })(
          `${w.op} ${side}`,
          ids.map((v) => store.p(v)),
          ids,
          capTris,
          pl,
          disc,
          slats,
          (part, mat) =>
            withMaterial(
              `${w.op}:${side}${part === "cap" ? "" : `.${part}`}`,
              mat ?? paint({ strip: -1, zs: null, end: side, part }),
            ),
          (p) => store.id(p),
          (v) => store.p(v),
        );
        for (const t of ef.tris)
          own.push({ v: t.v, body: b, region: t.region, cell: cellNo++ });
        w.words.push(...ef.words);
        continue;
      }
      if (mouths.length) {
        const tri = lobeMouthTris(
          ids.map((v) => store.p(v)),
          ids,
          capTris,
          mouths,
          pl,
          (p) => store.id(p),
          (v) => store.p(v),
        );
        if (tri) {
          const reg = (part: "cap" | "lobe") =>
            withMaterial(
              `${w.op}:${side}${part === "lobe" ? ".lobe" : ""}`,
              paint({ strip: -1, zs: null, end: side, part }),
            );
          for (const t of tri.face)
            own.push({ v: t, body: b, region: reg("cap"), cell: cellNo++ });
          for (const t of tri.mouth)
            own.push({ v: t, body: b, region: reg("lobe"), cell: cellNo++ });
          w.words.push(
            `${side} lobe mouths: ${mouths.length} round hole${mouths.length === 1 ? "" : "s"} in the end face, ${mouths.map((l) => `${r3(l.radius - (l.inset ?? 0.15 * l.radius))} m across the rim's radius, ${r3(l.depth!)} m deep`).join("; ")} (paint part "lobe")`,
          );
          continue;
        }
        // two mouths that run into each other, else a mouth that reaches the end ring
        const mr = (l: EndLobe) => l.radius - (l.inset ?? 0.15 * l.radius);
        let meet = "";
        for (let a = 0; a < mouths.length && !meet; a++)
          for (let c = a + 1; c < mouths.length && !meet; c++) {
            const d = Math.hypot(
              mouths[a].centre[0] - mouths[c].centre[0],
              mouths[a].centre[1] - mouths[c].centre[1],
            );
            if (d < mr(mouths[a]) + mr(mouths[c]))
              meet = `mouths ${a + 1} and ${c + 1} overlap by ${r3(mr(mouths[a]) + mr(mouths[c]) - d)} m (their centres ${r3(d)} m apart, radii ${r3(mr(mouths[a]))} and ${r3(mr(mouths[c]))} m): a larger "inset" on them parts them, or leave "depth" out for one shared face`;
          }
        w.words.push(
          `warning: the ${side} lobes' mouths could not be cut into the end face (${meet || 'a hole touches the end ring: a larger "inset" on the lobe moves the hole in'}); the face is closed instead`,
        );
      }
      // keep the loop's turning order: the ear clip returns triangles in the order given
      for (const t of capTris)
        own.push({
          v: [t[0], t[1], t[2]],
          body: b,
          region: withMaterial(
            `${w.op}:${side}`,
            paint({ strip: -1, zs: null, end: side, part: "cap" }),
          ),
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
  // shares: the host's side between the two rails and the sharer's side between its two left out
  // over the stretch; a ring sharing with a mirrored body is mirrored with it
  // the strips between the two shared rails (one, or a lip's between them)
  const stripsOf = (W: Work, a: string, c: string, more: string[] = []) => {
    const set = new Set([a, c, ...more]);
    const R = W.names.length;
    const out = new Set<number>();
    for (let k = 0; k < (W.mirror ? R - 1 : R); k++)
      if (set.has(W.names[k]) && set.has(W.names[(k + 1) % R])) out.add(k);
    return out;
  };
  works.forEach((w, b) => {
    for (const sh of w.shares) {
      const H = works[sh.host];
      const hStrips = stripsOf(H, sh.hostRail, sh.hostAnd, sh.lipRails?.host);
      const wStrips = stripsOf(w, sh.ownA, sh.ownB, sh.lipRails?.own);
      const inS = (W: Work, k: number) => {
        const s0 = k - W.first;
        if (s0 < 0 || s0 + 1 > W.zs.length - 1) return false;
        return W.zs[s0] >= sh.from - 1e-9 && W.zs[s0 + 1] <= sh.to + 1e-9;
      };
      for (const t of tris) {
        if (
          t.body === sh.host &&
          t.strip !== undefined &&
          hStrips.has(t.strip) &&
          t.row !== undefined &&
          inS(H, t.row)
        )
          t.drop = true;
        if (
          t.body === b &&
          t.strip !== undefined &&
          wStrips.has(t.strip) &&
          t.row !== undefined &&
          inS(w, t.row)
        )
          t.drop = true;
      }
    }
  });
  works.forEach((w, b) => {
    if (w.mirror || !w.mirroredWith) return;
    const mine = tris.filter((t) => t.body === b);
    for (const t of mine) {
      const m = t.v.map((v) => store.id(mx(store.p(v)))) as [
        number,
        number,
        number,
      ];
      tris.push({ ...t, v: [m[0], m[2], m[1]], mirrored: true });
    }
  });
  let kept = tris.filter((t) => !t.drop);
  // lines: paint edges cut exactly, grooves, creases and frames along lines, body by body
  const disp = new Map<number, Vec3>();
  const lineEdges: [number, number][] = [];
  const lineSplits = new Map<string, number[]>();
  works.forEach((w, b) => {
    const paints = w.spec.paint ?? [];
    const needs =
      paints.some((p) => paintCuts(p, w.zs)) ||
      !!w.spec.grooves?.length ||
      !!w.spec.creases?.some((c) => c.line) ||
      !!w.spec.frames?.some((f) => f.line);
    if (!needs) return;
    const mirror = w.mirror || !!w.mirroredWith;
    const R = w.names.length;
    try {
      const r = surfaceLines({
        op: w.op,
        body: b,
        mirror,
        tris: kept,
        at: (v) => store.p(v),
        add: (p) => store.id(p),
        stations: w.zs,
        paints,
        stripsOf: (p) => {
          if (!p.from || !p.to) return null;
          const a = w.names.indexOf(p.from);
          const c = w.names.indexOf(p.to);
          const set = new Set<number>();
          if (a <= c) for (let i = a; i < c; i++) set.add(i);
          else if (!w.mirror)
            for (let i = a; i !== c; i = (i + 1) % R) set.add(i);
          else for (let i = c; i < a; i++) set.add(i);
          return set;
        },
        place: (t) =>
          t.strip === undefined || t.row === undefined
            ? null
            : placeOfW(w, t.strip, t.row),
        paint: (resolved) =>
          painter(w.op, w.names, !w.mirror, w.spec.material, paints, {
            mirror,
            resolved,
          }),
        grooves: w.spec.grooves ?? [],
        creases: w.spec.creases ?? [],
        frames: w.spec.frames ?? [],
      });
      kept = r.tris;
      for (const [v, d] of r.disp) {
        const o = disp.get(v) ?? [0, 0, 0];
        disp.set(v, [o[0] + d[0], o[1] + d[1], o[2] + d[2]]);
      }
      lineEdges.push(...r.edges);
      for (const [k, v] of r.splits) lineSplits.set(k, v);
      w.words.push(...r.words);
    } catch (e) {
      if (e instanceof LineError) throw fail(e.message, e.place, e.retry);
      throw e;
    }
  });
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
  // an edge as built, or the pieces a line cut it into
  const edgePieces = (a: number, c: number, depth = 0): [number, number][] => {
    if (meshEdges.has(ek(a, c))) return [[a, c]];
    const chain = lineSplits.get(ek(a, c));
    if (!chain || depth > 8) return [];
    const out: [number, number][] = [];
    for (let k = 0; k + 1 < chain.length; k++)
      out.push(...edgePieces(chain[k], chain[k + 1], depth + 1));
    return out;
  };
  const hard = new Map<string, [number, number]>();
  for (const [a, c] of lineEdges)
    if (meshEdges.has(ek(a, c))) hard.set(ek(a, c), [a, c]);
  const softByBody = works.map(() => new Map<string, [number, number]>());
  works.forEach((w, b) => {
    const copies = (a: Vec3, c: Vec3): [Vec3, Vec3][] =>
      w.mirror || !!w.mirroredWith
        ? [
            [a, c],
            [mx(a), mx(c)],
          ]
        : [[a, c]];
    const put = (map: Map<string, [number, number]>, a: Vec3, c: Vec3) => {
      for (const [p, q] of copies(a, c)) {
        const va = store.id(p);
        const vc = store.id(q);
        if (va === vc) continue;
        for (const [x, y] of edgePieces(va, vc)) map.set(ek(x, y), [x, y]);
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
  const finalPos = disp.size ? [...store.pos] : store.pos;
  for (const [v, d] of disp)
    for (let q = 0; q < 3; q++) finalPos[v * 3 + q] += d[q];
  const mesh = makeMesh({
    positions: finalPos,
    triangles: T,
    region: Rg,
    regionNames,
    hardEdges: [...hard.values()].flat(),
  });
  mesh.check = checkMesh(mesh);
  // a mouth's rings (rim, flush rim, recess, lip) where rails run in one line (a lip's rails past
  // its run-on, close beside the side's own) give recess walls and floors with edges lying exactly
  // in the plane of faces they do not touch; the mesh test of such an edge is ill-posed and finds
  // false crossings. Only then (the mesh as built not valid): those rings' points moved 1
  // micrometre (a fixed amount per point, the same on both mirror sides) and the mesh tested again.
  const mouthKinds = new Set(["rim", "flush", "recess", "lip"]);
  if (
    !mesh.check.ok &&
    /self-intersection/.test(mesh.check.message ?? "") &&
    works.some((w) => w.ringKind.some((k) => mouthKinds.has(k)))
  ) {
    const moved = new Set<number>();
    for (const w of works)
      w.ringKind.forEach((k, r) => {
        if (!mouthKinds.has(k)) return;
        for (const p of w.rings[r])
          for (const q of w.mirror || w.mirroredWith ? [p, mx(p)] : [p])
            moved.add(store.id(q));
      });
    const pos = Float64Array.from(mesh.positions);
    const h = (a: number, b: number, c: number, s: number) =>
      1e-6 *
      (((((Math.round(a * 1e6) * 73856093) ^
        (Math.round(b * 1e6) * 19349663) ^
        (Math.round(c * 1e6) * 83492791) ^
        s) >>>
        0) %
        2001) /
        1000 -
        1);
    for (const v of moved) {
      const [x, y, z] = [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
      const ax = Math.abs(x);
      pos[v * 3] += ax < 1e-9 ? 0 : Math.sign(x) * h(ax, y, z, 1);
      pos[v * 3 + 1] += h(ax, y, z, 2);
      pos[v * 3 + 2] += h(ax, y, z, 3);
    }
    const again = { ...mesh, positions: pos };
    const c2 = checkMesh(again);
    if (c2.ok) {
      mesh.positions = pos;
      const before = mesh.check.message;
      mesh.check = c2;
      const w0 = works.find((w) => w.ringKind.some((k) => mouthKinds.has(k)))!;
      w0.words.push(
        `mouth rings moved 1 micrometre: the mesh as built was found not valid (${before}), a false crossing of an edge lying in the plane of a face where rails run in one line (a lip's rails past its run-on beside the mouth); ${moved.size} points moved, now valid`,
      );
    }
  }
  // the fold across each shared rail over its stretch (angle between the two faces' normals):
  // a wall where two bodies meet shows as a large angle, a blend as two smaller ones
  const edgeTris = new Map<string, number[]>();
  for (let t = 0; t < T.length; t += 3)
    for (let e = 0; e < 3; e++) {
      const k = ek(T[t + e], T[t + ((e + 1) % 3)]);
      const l = edgeTris.get(k);
      if (l) l.push(t / 3);
      else edgeTris.set(k, [t / 3]);
    }
  const normalOf = (t: number): Vec3 => {
    const [a, b, c] = [0, 1, 2].map((k) => store.p(T[t * 3 + k]));
    return vcross(vsub(b, a), vsub(c, a));
  };
  const shareFolds = works.map((w) =>
    w.shares.flatMap((sh) => {
      const H = works[sh.host];
      return [sh.hostRail, sh.hostAnd].map((hr) => {
        const i = H.names.indexOf(hr);
        const angs: number[] = [];
        for (let s = 0; s + 1 < H.zs.length; s++) {
          if (H.zs[s] < sh.from - 1e-9 || H.zs[s + 1] > sh.to + 1e-9) continue;
          const l = edgeTris.get(
            ek(store.id(H.P[s][i]), store.id(H.P[s + 1][i])),
          );
          if (!l || l.length !== 2) continue;
          const n1 = normalOf(l[0]);
          const n2 = normalOf(l[1]);
          const d = vlen(n1) * vlen(n2);
          if (d < 1e-20) continue;
          angs.push(
            (Math.acos(
              Math.max(
                -1,
                Math.min(
                  1,
                  (n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2]) / d,
                ),
              ),
            ) *
              180) /
              Math.PI,
          );
        }
        angs.sort((a, b) => a - b);
        return angs.length
          ? `${H.op}'s ${hr} ${r1(angs[0])} / ${r1(angs[Math.floor(angs.length / 2)])} / ${r1(angs[angs.length - 1])} deg`
          : `${H.op}'s ${hr} not measured`;
      });
    }),
  );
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
      .filter((x) => x.shares.some((q) => q.host === b))
      .map((x) => x.op);
    const report = [
      `rails ${w.op}: ${w.rails.length} rails, ${w.zs.length} stations (z ${r3(w.zs[0])} to ${r3(w.zs[w.zs.length - 1])}), ${meas.cells} cells a side${meas.merged || meas.vanished ? ` (${meas.merged} merged into triangles where rails run together, ${meas.vanished} vanished)` : ""}${meas.dropped ? `, ${meas.dropped} left out where it shares a rail` : ""}, ${nT} triangles${w.mirror ? " (mirrored about x 0)" : w.mirroredWith ? ` (mirrored with ${w.mirroredWith})` : ""}; ${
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
      ...(shareFolds[b].length
        ? [
            `folds across the shared rails (between the two bodies' faces, least / median / most): ${shareFolds[b].join("; ")}`,
          ]
        : []),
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
          mirror: d.mirror ?? (w.mirror || !!w.mirroredWith),
        })),
        regionFilter(mesh, w.op),
      );
      const missed = drawn.filter((d) => d.missed > 1e-3);
      report.push(
        `drawn: ${drawn.length} lines laid on the panels (${drawn.reduce((a, d) => a + d.stretches.length, 0)} stretches)${missed.length ? `; off the panels: ${missed.map((d) => `${d.name} ${r3(d.missed)} m`).join(", ")}` : ""}`,
      );
    }
    if (w.spec.material || w.spec.paint?.length) {
      const own = new Map<string, number>();
      for (const t of kept)
        if (t.body === b) {
          const k = t.region.includes("~")
            ? t.region.slice(t.region.lastIndexOf("~") + 1)
            : "none";
          own.set(k, (own.get(k) ?? 0) + 1);
        }
      report.push(
        `materials: ${[...own.entries()].map(([k, n]) => `${k} ${n} triangles`).join(", ")} (carried in the region names as ~<material>)`,
      );
    }
    // per form: its cells' triangles and their least flat-face angle (true points apart)
    for (const f of w.forms ?? []) {
      const set = new Set(f.rails);
      const R = w.names.length;
      const pts = new Set(f.points.map((p) => store.id(p)));
      const mine = kept.filter(
        (t) =>
          t.body === b &&
          !t.mirrored &&
          t.strip !== undefined &&
          (set.has(w.names[t.strip]) || set.has(w.names[(t.strip + 1) % R])),
      );
      const away = mine.filter((t) => !t.v.some((v) => pts.has(v)));
      const fa = away.length
        ? faceAngles(
            store.pos,
            away.flatMap((t) => t.v),
          )
        : null;
      report.push(
        `form ${f.label}: ${mine.length} triangles a side (${mine.length - away.length} at its ${f.points.length} true point${f.points.length === 1 ? "" : "s"}, where its rails meet)${fa ? `; least flat face away from them ${r1(fa.least)} deg, ${fa.under10} faces under 10 deg` : ""}`,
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
        materials: w.spec.materials ?? {},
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
  if (sharesOf(spec).length)
    throw fail(
      `rails ${op} shares a rail of ${sharesOf(spec)[0].of}: build them together`,
      op,
      "buildRailsGroup([{ op: host, spec }, { op, spec }]) or a craft with both bodies",
    );
  return buildRailsGroup([{ op, spec }], ctx).bodies[0];
}
