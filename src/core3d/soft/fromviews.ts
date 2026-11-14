// Kind `from_views`: a skin from the accepted outlines of the reference set. The plan outline (seen
// from above) gives the half width at every station, the profile outline (seen from the side) the
// top and bottom, and the section shape between them comes, in this order, from (a) stated
// sections at stations (a section family or an outline traced in the front or rear view), blended
// between them; (b) the front or rear view's outline as the envelope no section may exceed;
// (c) the default family `chamfer`. Stations are chosen by the tool: the corners of either outline,
// of the bumps and creases, plus a stated maximum spacing. Lines marked in a view become creases
// (a vertex of every section they cross); marked in two views they are space curves the surface
// passes through. A bump (a canopy bubble, a spine fairing) is a raised form from its own plan and
// profile outlines. The result is a plain skin (structure kind "skin"), symmetric about its middle
// plane (x 0, or the plan's own middle for a mass off the centre plane), and its outline is checked
// against the plan, the profile and the envelope in their views.
// Axes: metres, Y up, the body faces +Z, its left is +X.
import {
  facetOpts,
  isSeededLook,
  seededLook,
  type PanelLook,
  type SeededLook,
} from "./fvfacets.ts";
import { KernelError } from "../kernel/exact/errors.ts";
import type { Vec3 } from "../kernel/mesh/types.ts";
import { silhouetteGap, type OutlineGap } from "../compare/outlines.ts";
import type { P2 } from "../compare/project.ts";
import type { References, RefOutline } from "../ref/refset.ts";
import { segsFromPx } from "../ref/refset.ts";
import { fairRefs, fairUsedLine } from "../ref/fairop.ts";
import {
  clampParams,
  describeParams,
  designedHalf,
  halfDistance,
  paramsAt,
  proposeParams,
  type DesignKey,
  type DesignParams,
} from "./designed.ts";
import {
  findOutline,
  outlinePoints,
  viewFrame,
  type ViewFrame,
} from "../ref/views.ts";
import type { EndSpec, SkinSection } from "./skin.ts";
import { loftRows, type LoftEnd, type LoftRow } from "./fvloft.ts";
import { buildAlongSpan, type SpanFamily } from "./fvspan.ts";
import type { SoftBody } from "./types.ts";
import { footBody, footSpec, placeBase, type FootSpec } from "./foot.ts";

type V2 = [number, number];

export type Family =
  | "box"
  | "chamfer"
  | "lens"
  | "diamond"
  | "hex"
  | "spine"
  | "hollow"
  | "designed";
export const FAMILIES: Family[] = [
  "box",
  "chamfer",
  "lens",
  "diamond",
  "hex",
  "spine",
  "hollow",
  "designed",
];

/** An accepted outline by name, or by name and picture. */
export type OutlineRef = string | { ref: string; picture?: string };

/** A line in one view: an accepted outline (open or closed) or picture pixels on a picture. */
export type LineRef =
  | OutlineRef
  | { picture: string; px: V2[] }
  /** A line not seen in this view: another outline's edge moved by `by` metres (up or out when positive). */
  | { offset_from: OutlineRef; by: number };

export interface SectionShape {
  /** A section family (default "chamfer"; along x or y: wing, wedge, lens, slab, diamond). */
  family?: Family | SpanFamily;
  /** Along x or y: leading and trailing edge thickness as fractions of the section's thickness. */
  le?: number;
  te?: number;
  /** Or: an outline traced in the front or rear view, its shape used (its size comes from plan and profile). */
  ref?: string;
  picture?: string;
  /** chamfer: the cut as a fraction of the half width and height (default 0.25). */
  chamfer?: number;
  /** spine: height of the shoulder (the outer top corner) as a fraction of the height (default 0.6). */
  shoulder?: number;
  /** spine: half width of the raised spine as a fraction of the half width (default 0.25). */
  spine?: number;
  /** hollow: how far the flank under the edge curves in, as a fraction of the half width (default 0.2). */
  hollow?: number;
  /** hollow: height of the outer edge as a fraction of the height (default 0.6). */
  edge?: number;
  /**
   * One statement for a section traced in the front view and one in the rear view: the front one
   * holds at the nose end, the rear one at the tail end, blended between (sizes from plan and profile).
   */
  front?: string;
  rear?: string;
  /**
   * family "designed" (designed.ts): flat top half width `top`, flat bottom `belly`, widest point
   * at `shoulder`, flat side `side` high, corner sharpness `n` and `n_bottom`. With `keys`, each
   * key station holds its numbers (stated, or proposed from a traced section `ref`) and the numbers
   * are blended smoothly between them.
   */
  top?: number;
  belly?: number;
  n?: number;
  n_bottom?: number;
  side?: number;
  keys?: DesignKey[];
}

export interface StatedSection extends SectionShape {
  /** Station along z, metres. */
  at: number;
}

export interface CreaseSpec {
  name: string;
  /** The line seen from above (gives x along z). */
  top?: LineRef;
  /** The line seen from the side (gives y along z). */
  side?: LineRef;
  /** The crease fades out where the section's half width is under this, metres (default a tenth of the widest). */
  fade?: number;
  /** The crease runs only between these stations along z, metres. */
  z?: [number, number];
}

export interface BumpSpec {
  name: string;
  /** Its outline seen from above and from the side. */
  plan: OutlineRef;
  profile: OutlineRef;
  /** Width of a soft blend round its foot, metres (default 0: a crease). */
  blend?: number;
  /**
   * "surface" (default): the bump never goes under the body's surface, so its foot is the surface
   * under it (no trench round it); "own": its own shape even where that digs into the body (the
   * reply warns with the groove's depth and place).
   */
  foot?: "surface" | "own";
}

export interface FromViewsSpec {
  /**
   * The axis the stations run along (default "z"). "x": a wing stationed along its span (plan in the
   * top view gives chord and sweep; `thickness` gives thickness and middle line); "y": a fin (plan in
   * the side view). See fvspan.ts.
   */
  along?: "z" | "x" | "y";
  plan: OutlineRef;
  /** The side outline (along z only). */
  profile?: OutlineRef;
  /**
   * Along x or y: a thickness profile traced in the front or rear view (its crossings give thickness
   * and middle line, so the dihedral), or the thickness as a fraction of the chord (a number, or
   * root and tip).
   */
  thickness?: OutlineRef | number | { root?: number; tip?: number };
  /** Along x or y: dihedral (or cant) in degrees, the middle line rising from the root. */
  dihedral?: number;
  /** Along x or y: height of the root's middle line, metres (when no thickness profile gives it). */
  height?: number;
  /** Along y (a fin): x of the root's middle line, metres (the same as `height` for a fin). */
  x?: number;
  /** Along x or y: full thickness at the root and the tip, metres (not a fraction of the chord). */
  thick?: { root: number; tip?: number };
  /**
   * Along y (a fin): the lean away from the middle plane, degrees (positive: the tip further out
   * than the root), or an outline traced in the front or rear view whose middle line gives it.
   */
  cant?: number | OutlineRef;
  /**
   * The body this one stands on (built before it in the craft). Along x or y: the root follows that
   * body's surface (a fin's foot). Along z: the base follows that body's surface under the plan (a
   * nacelle on a wing); the profile then gives only the top, or `height` above the surface.
   */
  on?: string | FootSpec;
  /** Front or rear outline of this body: no section exceeds it. */
  envelope?: OutlineRef;
  /**
   * The height of the section's outer edge (its outermost point) at every station, from a line in
   * the side view (or `{ offset_from, by }`): absolute metres, not scaled with the profile.
   */
  edge?: LineRef;
  /** The section shape where none is stated (default chamfer). */
  section?: SectionShape;
  sections?: StatedSection[];
  /** Largest gap between stations, metres (default 1/12 of the length). */
  spacing?: number;
  /** A turn of an outline over this many degrees is a corner and takes a station (default 30). */
  turn?: number;
  /** "plane": symmetric about x = `plane` (default 0); "own": about the plan's own middle. Default: found. */
  centre?: "plane" | "own";
  plane?: number;
  creases?: CreaseSpec[];
  bumps?: BumpSpec[];
  /** Ends: "auto" (default: a point where the plan narrows to a point), "point" or "flat". */
  ends?: {
    start?: "auto" | "point" | "flat";
    end?: "auto" | "point" | "flat";
    /** The nose end (+z): as `end`, or a stepped end. */
    front?: EndForm;
    /** The tail end (-z): as `start`, or a stepped end. */
    rear?: EndForm;
  };
  /** Outline tolerance for the check, metres (default 1 % of the length). */
  tolerance?: number;
  /** Kept for older calls; the loft runs through the stations (use `spacing`). */
  detail?: number;
  /**
   * Facets of about this size, metres: stations stay edges only at outline corners, crease and
   * bump ends and where the surface bends more than `tol` (default 3 % of the size); flat bands
   * between corners become one face across stations. Without it the body is the plain loft.
   * `{ "method": "panels", "size": 0.6, "tolerance": 0.02 }`: flat faces between straight creases,
   * one or two per panel between two kept corner lines and two kept stations (see fvloft.ts).
   */
  facets?: number | { size: number; tol?: number } | SeededLook | PanelLook;
  /** Picture pixel of the world origin per picture name (default: stored, else the largest outline's centre). */
  origin_px?: Record<string, V2>;
  /**
   * true (default): an outline with a fair version (trace op `fair`) is built from that version,
   * and stations go at its corners and where it bends; false: the traces as they are.
   */
  fair?: boolean;
  /** "even": stations at the even spacing also on fair outlines. */
  stations?: "even";
}

/**
 * One step at an end: the section first runs on `at` metres (default 0), then steps in by `inset`
 * metres all round (or to the outline `to`, traced in the front or rear view), then runs `depth`
 * metres: positive out past the end (a nozzle), negative back into the body (a recessed intake).
 */
export interface EndStep {
  at?: number;
  inset?: number;
  to?: OutlineRef;
  depth: number;
}

/** A stated end: flat, point, steps, or the inner outline traced in the front or rear view (a recess). */
export type EndForm =
  | "auto"
  | "point"
  | "flat"
  | { step: EndStep[] }
  | { outline: OutlineRef; depth?: number };

export interface FromViewsOptions {
  refs: References;
  /** Bodies built before this one (a craft passes them): `on` names one of them. */
  bodies?: Map<string, SoftBody> | Record<string, SoftBody>;
}

export interface FromViewsInfo {
  stations: {
    z: number;
    source: string;
    half: number;
    bottom: number;
    top: number;
  }[];
  centre: number;
  checks: OutlineGap[];
  assumed: string[];
}

const fail = (cause: string, place: string, retry: string) =>
  new KernelError("from_views.spec", cause, place, retry);

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const m2 = (v: number) => `${r3(v)}`;

/** Every outline name a from_views spec refers to (for the reply's fair outline line). */
export function specOutlineNames(spec: FromViewsSpec): string[] {
  const out: string[] = [];
  const add = (r: unknown) => {
    if (typeof r === "string") out.push(r);
    else if (r && typeof r === "object") {
      const o = r as { ref?: unknown; offset_from?: unknown };
      if (typeof o.ref === "string") out.push(o.ref);
      if (o.offset_from) add(o.offset_from);
    }
  };
  add(spec.plan);
  add(spec.profile);
  add(spec.envelope);
  add(spec.edge);
  if (typeof spec.thickness !== "number") add(spec.thickness);
  if (typeof spec.cant !== "number") add(spec.cant);
  for (const s of [spec.section, ...(spec.sections ?? [])])
    if (s) {
      add(s.ref);
      add(s.front);
      add(s.rear);
    }
  for (const b of spec.bumps ?? []) {
    add(b.plan);
    add(b.profile);
  }
  for (const c of spec.creases ?? []) {
    add(c.top);
    add(c.side);
  }
  return out;
}

// ---------- outlines in world terms ----------

export type Resolved = { o: RefOutline; f: ViewFrame };

export function resolve(
  refs: References,
  r: OutlineRef,
  origin: FromViewsSpec["origin_px"],
  op: string,
  role: string,
  views: string[],
): Resolved {
  const name = typeof r === "string" ? r : r.ref;
  const picture = typeof r === "string" ? undefined : r.picture;
  let o: RefOutline;
  let f: ViewFrame;
  try {
    o = findOutline(refs, name, picture);
    f = viewFrame(refs, o.picture, { origin_px: origin });
  } catch (e) {
    throw new KernelError(
      "from_views.ref",
      `${role}: ${(e as Error).message.replace(/ Fix: .*$/, "")}`,
      op,
      (e as { retry?: string }).retry ?? "",
    );
  }
  if (!views.includes(f.view))
    throw fail(
      `${role} "${name}" is on a ${f.view} view; it must be traced on ${views.join(" or ")}`,
      op,
      `give ${role}: "<outline traced on the ${views[0]} view>"`,
    );
  return { o, f };
}

/** Closed polygon of an outline as (a, b) pairs of two world axes. */
export function poly2(r: Resolved, a: 0 | 1 | 2, b: 0 | 1 | 2, step = 1): V2[] {
  return outlinePoints(r.o, step).map((p) => {
    const w = r.f.toWorld(p);
    return [w[a], w[b]];
  });
}

/** Values of the first coordinate where the closed polygon crosses second = t. */
export function crossings(pl: V2[], t: number, closed = true): number[] {
  const out: number[] = [];
  const n = pl.length;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = pl[i];
    const b = pl[(i + 1) % n];
    if ((a[1] - t) * (b[1] - t) <= 0 && a[1] !== b[1]) {
      const f = (t - a[1]) / (b[1] - a[1]);
      out.push(a[0] + f * (b[0] - a[0]));
    }
  }
  return out.sort((x, y) => x - y);
}

export const extent = (pl: V2[], i: 0 | 1): V2 => [
  Math.min(...pl.map((p) => p[i])),
  Math.max(...pl.map((p) => p[i])),
];

/** z of the corners of an outline: segment ends where the direction turns more than `deg`. */
export function cornerZ(r: Resolved, zAxis: 0 | 1 | 2, deg: number): number[] {
  const segs = segsFromPx(r.o.segments_px);
  const n = segs.length;
  const out: number[] = [];
  const dirAt = (s: (typeof segs)[number], end: boolean): V2 => {
    if (s.kind === "line") return [s.to[0] - s.from[0], s.to[1] - s.from[1]];
    const c = (s as { center: V2 }).center;
    const p = end ? s.to : s.from;
    const sw = (s as { sweep: number }).sweep;
    const rx = p[0] - c[0];
    const ry = p[1] - c[1];
    return sw > 0 ? [-ry, rx] : [ry, -rx];
  };
  for (let i = 0; i < n; i++) {
    const a = segs[i];
    const b = segs[(i + 1) % n];
    if (!r.o.closed && i === n - 1) break;
    const d1 = dirAt(a, true);
    const d2 = dirAt(b, false);
    let t = Math.atan2(d2[1], d2[0]) - Math.atan2(d1[1], d1[0]);
    while (t > Math.PI) t -= 2 * Math.PI;
    while (t < -Math.PI) t += 2 * Math.PI;
    if (Math.abs((t * 180) / Math.PI) >= deg)
      out.push(r.f.toWorld([a.to[0], a.to[1]])[zAxis]);
  }
  return out;
}

// ---------- normalised half sections ----------

/** Half a section from the top on the centre line, over the +u side, to the bottom on the centre line: u, v in 0..1. */
type Half = { pts: V2[]; names: string[] };

/** The designed family's numbers stated on a section (the rest default). */
export function designParamsOf(
  s: SectionShape | DesignKey,
): Partial<DesignParams> {
  const out: Partial<DesignParams> = {};
  for (const k of [
    "shoulder",
    "top",
    "belly",
    "n",
    "n_bottom",
    "side",
  ] as const) {
    const v = (s as Record<string, unknown>)[k];
    if (typeof v === "number") out[k] = v;
  }
  return out;
}

export function familyHalf(s: SectionShape): Half {
  const fam = s.family ?? "chamfer";
  if (fam === "designed") return designedHalf(designParamsOf(s));
  switch (fam) {
    case "box":
      return {
        pts: [
          [0, 1],
          [1, 1],
          [1, 0],
          [0, 0],
        ],
        names: ["top", "upper", "lower", "keel"],
      };
    case "chamfer": {
      const c = Math.min(0.49, Math.max(0.02, s.chamfer ?? 0.25));
      return {
        pts: [
          [0, 1],
          [1 - c, 1],
          [1, 1 - c],
          [1, c],
          [1 - c, 0],
          [0, 0],
        ],
        names: ["top", "deck", "upper", "lower", "floor", "keel"],
      };
    }
    case "lens":
      return {
        pts: [
          [0, 1],
          [0.6, 0.86],
          [1, 0.5],
          [0.6, 0.14],
          [0, 0],
        ],
        names: ["top", "upper", "edge", "lower", "keel"],
      };
    case "diamond":
      return {
        pts: [
          [0, 1],
          [1, 0.5],
          [0, 0],
        ],
        names: ["top", "edge", "keel"],
      };
    case "hex":
      return {
        pts: [
          [0, 1],
          [0.5, 1],
          [1, 0.5],
          [0.5, 0],
          [0, 0],
        ],
        names: ["top", "upper", "edge", "lower", "keel"],
      };
    case "hollow": {
      // deck, outer edge, a flank that curves in under it (concave), chine, floor
      const e = Math.min(0.9, Math.max(0.3, s.edge ?? 0.6));
      const h = Math.min(0.6, Math.max(0.02, s.hollow ?? 0.2));
      return {
        pts: [
          [0, 1],
          [0.55, 1],
          [1, e],
          [1 - h, e * 0.62],
          [1 - 0.6 * h, e * 0.3],
          [0.45, 0],
          [0, 0],
        ],
        names: ["top", "deck", "edge", "hollow", "chine", "floor", "keel"],
      };
    }
    case "spine": {
      const sh = Math.min(0.95, Math.max(0.1, s.shoulder ?? 0.6));
      const w = Math.min(0.8, Math.max(0.03, s.spine ?? 0.25));
      const deck = sh + 0.15 * (1 - sh);
      return {
        pts: [
          [0, 1],
          [w, 1],
          [Math.min(0.95, w + 0.08), deck],
          [1, sh],
          [1, 0.35 * sh],
          [0.4, 0],
          [0, 0],
        ],
        names: [
          "top",
          "spine",
          "spine_foot",
          "shoulder",
          "chine",
          "floor",
          "keel",
        ],
      };
    }
    default:
      throw fail(
        `section family "${fam}" is not one of ${FAMILIES.join(", ")}`,
        "section",
        `{ "family": "chamfer" }`,
      );
  }
}

function dpKeep(p: V2[], tol: number): boolean[] {
  const keep = p.map(() => false);
  keep[0] = true;
  keep[p.length - 1] = true;
  const rec = (i: number, j: number) => {
    if (j <= i + 1) return;
    const [ax, ay] = p[i];
    const [bx, by] = p[j];
    const L = Math.hypot(bx - ax, by - ay) || 1e-12;
    let best = -1;
    let bi = -1;
    for (let k = i + 1; k < j; k++) {
      const d =
        Math.abs((bx - ax) * (ay - p[k][1]) - (ax - p[k][0]) * (by - ay)) / L;
      if (d > best) ((best = d), (bi = k));
    }
    if (best > tol) {
      keep[bi] = true;
      rec(i, bi);
      rec(bi, j);
    }
  };
  rec(0, p.length - 1);
  return keep;
}

/** The +u half of a traced section outline (picture px in a front or rear frame), normalised. */
function outlineHalf(r: Resolved): Half {
  const pts = outlinePoints(r.o, 1).map((p) => {
    const w = r.f.toWorld(p);
    return [w[0], w[1]] as V2; // world x, y (back views come out with x already as world x)
  });
  const [x0, x1] = extent(pts, 0);
  const [y0, y1] = extent(pts, 1);
  const cx = (x0 + x1) / 2;
  const hw = (x1 - x0) / 2 || 1;
  const h = y1 - y0 || 1;
  const nz = pts.map(([x, y]): V2 => [(x - cx) / hw, (y - y0) / h]);
  // the longest run on the +u side, its ends on the centre line
  const n = nz.length;
  let start = nz.findIndex((p) => p[0] <= 0);
  if (start < 0) start = 0;
  let best: V2[] = [];
  let run: V2[] = [];
  for (let k = 1; k <= n; k++) {
    const p = nz[(start + k) % n];
    const q = nz[(start + k - 1) % n];
    if (p[0] > 0) {
      if (!run.length && q[0] <= 0) {
        const f = q[0] / (q[0] - p[0]);
        run.push([0, q[1] + f * (p[1] - q[1])]);
      }
      run.push(p);
    } else if (run.length) {
      const f = q[0] / (q[0] - p[0]);
      run.push([0, q[1] + f * (p[1] - q[1])]);
      if (run.length > best.length) best = run;
      run = [];
    }
  }
  if (run.length > best.length) best = run;
  if (best.length < 3)
    throw fail(
      `section outline "${r.o.name}" has no side right of its middle`,
      r.o.name,
      "trace the whole section in the front or rear view",
    );
  if (best[0][1] < best[best.length - 1][1]) best.reverse();
  const keep = dpKeep(best, 0.02);
  const half = best.filter((_, i) => keep[i]);
  half[0] = [0, half[0][1]];
  half[half.length - 1] = [0, half[half.length - 1][1]];
  // stretch so the run spans v 0..1 on the centre line (its own top and bottom)
  const vt = half[0][1];
  const vb = half[half.length - 1][1];
  const vs = Math.max(...half.map((p) => p[1]));
  const vm = Math.min(...half.map((p) => p[1]));
  const top = Math.max(vt, vs);
  const bot = Math.min(vb, vm);
  const pts2 = half.map(([u, v]): V2 => [
    Math.min(1, Math.max(0, u)),
    (v - bot) / (top - bot || 1),
  ]);
  return {
    pts: pts2,
    names: pts2.map((_, i) =>
      i === 0 ? "top" : i === pts2.length - 1 ? "keel" : `s${i}`,
    ),
  };
}

function arcParams(h: Half): number[] {
  const L = [0];
  for (let i = 1; i < h.pts.length; i++)
    L.push(
      L[i - 1] +
        Math.hypot(
          h.pts[i][0] - h.pts[i - 1][0],
          h.pts[i][1] - h.pts[i - 1][1],
        ),
    );
  const T = L[L.length - 1] || 1;
  return L.map((l) => l / T);
}

function atParam(h: Half, ts: number[], t: number): V2 {
  for (let i = 1; i < ts.length; i++)
    if (t <= ts[i] + 1e-12) {
      const f = (t - ts[i - 1]) / (ts[i] - ts[i - 1] || 1);
      const a = h.pts[i - 1];
      const b = h.pts[i];
      return [a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1])];
    }
  return h.pts[h.pts.length - 1];
}

/** A half path at n equal arc steps, named top, s1 .. s(n-1), keel. */
export function resampleHalf(h: Half, n: number): Half {
  const ts = arcParams(h);
  const pts: V2[] = [];
  for (let k = 0; k <= n; k++) pts.push(atParam(h, ts, k / n));
  pts[0] = [0, pts[0][1]];
  pts[n] = [0, pts[n][1]];
  return {
    pts,
    names: pts.map((_, k) => (k === 0 ? "top" : k === n ? "keel" : `s${k}`)),
  };
}

/**
 * Two traced halves on one point set: both sampled at the union of their corners' arc fractions
 * (fractions closer than `merge` taken as one), named top, c1 .. keel, the same in both.
 */
export function commonHalves(a: Half, b: Half, merge = 0.03): [Half, Half] {
  const ta = arcParams(a);
  const tb = arcParams(b);
  const all = [...ta, ...tb].sort((x, y) => x - y);
  const ts: number[] = [];
  for (const t of all) {
    const last = ts[ts.length - 1];
    if (last === undefined || t - last > merge) ts.push(t);
    // two corners within the merge distance: one point at their middle (the ends stay 0 and 1)
    else if (last > 0 && t < 1) ts[ts.length - 1] = (last + t) / 2;
  }
  ts[0] = 0;
  if (ts[ts.length - 1] < 1 - merge) ts.push(1);
  else ts[ts.length - 1] = 1;
  const names = ts.map((_, k) =>
    k === 0 ? "top" : k === ts.length - 1 ? "keel" : `c${k}`,
  );
  const at = (h: Half, hts: number[]): Half => {
    const pts = ts.map((t) => atParam(h, hts, t));
    pts[0] = [0, pts[0][1]];
    pts[pts.length - 1] = [0, pts[pts.length - 1][1]];
    return { pts, names: [...names] };
  };
  return [at(a, ta), at(b, tb)];
}

/** Two halves blended: both sampled at the union of their corners' arc fractions. */
export function blendHalf(a: Half, b: Half, t: number): Half {
  if (t <= 0) return a;
  if (t >= 1) return b;
  // two halves on one point set (the same names in the same order): point to point. Sampling
  // both at the union of their arc fractions would put two points where each had one, at
  // fractions that differ by less than a step, and the rows at the two ends would have half as
  // many points as the rows between, which folds the skin there
  if (
    a.names.length === b.names.length &&
    a.names.every((n, i) => n === b.names[i])
  )
    return {
      pts: a.pts.map((p, i): V2 => [
        p[0] + t * (b.pts[i][0] - p[0]),
        p[1] + t * (b.pts[i][1] - p[1]),
      ]),
      names: [...a.names],
    };
  const ta = arcParams(a);
  const tb = arcParams(b);
  const all: { t: number; name: string }[] = [];
  ta.forEach((x, i) => all.push({ t: x, name: a.names[i] }));
  tb.forEach((x, i) => all.push({ t: x, name: b.names[i] }));
  all.sort((p, q) => p.t - q.t);
  const merged: { t: number; name: string }[] = [];
  for (const p of all)
    if (!merged.length || p.t - merged[merged.length - 1].t > 1e-4)
      merged.push(p);
  const pts = merged.map((m): V2 => {
    const p = atParam(a, ta, m.t);
    const q = atParam(b, tb, m.t);
    return [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])];
  });
  const names: string[] = [];
  merged.forEach((m) => {
    let nm = m.name;
    while (names.includes(nm)) nm = `${nm}_`;
    names.push(nm);
  });
  return { pts, names };
}

// ---------- lines and bumps ----------

type Line = { name: string; z: V2; at: (z: number) => number | null };

/** A line in its view as a function of z: x (top view) or y (side view). */
function lineOf(
  refs: References,
  r: LineRef,
  origin: FromViewsSpec["origin_px"],
  op: string,
  role: string,
  axis: 0 | 1,
  views: string[],
): Line {
  let pts: V2[];
  let f: ViewFrame;
  let name: string;
  if (typeof r === "object" && "offset_from" in r) {
    const base = lineOf(refs, r.offset_from, origin, op, role, axis, views);
    const by = Number(r.by);
    if (!Number.isFinite(by))
      throw fail(
        `${role}: offset_from needs "by", metres (negative: down or in)`,
        op,
        `{ "offset_from": "<outline>", "by": -0.1 }`,
      );
    return {
      name: `${base.name} ${by >= 0 ? "+" : ""}${by} m`,
      z: base.z,
      at: (z) => {
        const v = base.at(z);
        if (v === null) return null;
        return axis === 0 ? v + Math.sign(v || 1) * by : v + by;
      },
    };
  }
  if (typeof r === "object" && "px" in r) {
    try {
      f = viewFrame(refs, r.picture, { origin_px: origin });
    } catch (e) {
      throw new KernelError(
        "from_views.ref",
        `${role}: ${(e as Error).message.replace(/ Fix: .*$/, "")}`,
        op,
        (e as { retry?: string }).retry ?? "",
      );
    }
    pts = r.px;
    name = `${r.picture} marks`;
  } else {
    const rs = resolve(refs, r, origin, op, role, views);
    f = rs.f;
    pts = outlinePoints(rs.o, 1);
    name = rs.o.name;
  }
  if (!views.includes(f.view))
    throw fail(
      `${role} is on a ${f.view} view; it must be on ${views.join(" or ")}`,
      op,
      `mark it on the ${views[0]} view`,
    );
  // dense polyline as (value, z)
  const w: V2[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = f.toWorld(pts[i]);
    w.push([a[axis === 0 ? 0 : 1], a[2]]);
  }
  const z = extent(w, 1);
  return {
    name,
    z,
    at: (zz) => {
      const xs = crossings(w, zz, false);
      if (!xs.length) return null;
      // several crossings (a closed outline): the outermost from the middle for x, the highest for y
      return axis === 0
        ? xs.reduce((p, q) => (Math.abs(q) > Math.abs(p) ? q : p))
        : Math.max(...xs);
    },
  };
}

// ---------- the body ----------

/** Absolute half section: u >= 0 from the middle plane, v = y; names per point; sharp per point. */
type AbsHalf = { pts: V2[]; names: string[]; sharp: boolean[] };

/** v of the surface on the upper side at u (scan from the top centre). */
function upperAt(h: AbsHalf, u: number): { v: number; i: number } | null {
  for (let i = 1; i < h.pts.length; i++) {
    const a = h.pts[i - 1];
    const b = h.pts[i];
    if ((a[0] - u) * (b[0] - u) <= 0 && a[0] !== b[0]) {
      const f = (u - a[0]) / (b[0] - a[0]);
      return { v: a[1] + f * (b[1] - a[1]), i };
    }
    if (b[0] < a[0] - 1e-9) break; // past the widest point going back in
  }
  return null;
}

/** Insert a point at path position (before index i). */
function insertAt(
  h: AbsHalf,
  i: number,
  p: V2,
  name: string,
  sharp: boolean,
): void {
  h.pts.splice(i, 0, p);
  h.names.splice(i, 0, name);
  h.sharp.splice(i, 0, sharp);
}

/**
 * A point put in off the path (a crease read from two views) can make the path cross itself or
 * turn back next to it, which folds the skin: its plain neighbours (not top, keel, a crease or a
 * bump) go until the path is simple there.
 */
function untangle(h: AbsHalf, i: number): void {
  const cross = (a: V2, b: V2, c: V2, d: V2) => {
    const o = (p: V2, q: V2, r: V2) =>
      (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
  };
  const plain = (k: number) =>
    k > 0 && k < h.pts.length - 1 && !/^(crease|bump)\./.test(h.names[k]);
  for (let guard = 0; guard < 6; guard++) {
    const k = h.names.indexOf(h.names[i]);
    if (k < 0) return;
    let bad = -1;
    // the two segments at the point against every other segment
    for (const [s0, s1] of [
      [k - 1, k],
      [k, k + 1],
    ]) {
      if (s0 < 0 || s1 >= h.pts.length) continue;
      for (let j = 1; j < h.pts.length; j++) {
        if (j - 1 === s0 || j === s0 || j - 1 === s1 || j === s1) continue;
        if (cross(h.pts[s0], h.pts[s1], h.pts[j - 1], h.pts[j])) {
          // drop the plain end of the crossed segment nearest the point
          const cand = [j - 1, j].filter(plain);
          if (cand.length)
            bad = cand.reduce((x, y) =>
              Math.hypot(h.pts[x][0] - h.pts[k][0], h.pts[x][1] - h.pts[k][1]) <
              Math.hypot(h.pts[y][0] - h.pts[k][0], h.pts[y][1] - h.pts[k][1])
                ? x
                : y,
            );
          break;
        }
      }
      if (bad >= 0) break;
    }
    // a turn back of over 160 degrees at the point: its nearer plain neighbour goes
    if (bad < 0 && k > 0 && k < h.pts.length - 1) {
      const a = h.pts[k - 1];
      const b = h.pts[k];
      const c = h.pts[k + 1];
      const u = [a[0] - b[0], a[1] - b[1]];
      const w = [c[0] - b[0], c[1] - b[1]];
      const cos =
        (u[0] * w[0] + u[1] * w[1]) /
        ((Math.hypot(u[0], u[1]) || 1) * (Math.hypot(w[0], w[1]) || 1));
      if (cos > Math.cos((20 * Math.PI) / 180)) {
        const cand = [k - 1, k + 1].filter(plain);
        if (cand.length)
          bad = cand.reduce((x, y) =>
            Math.hypot(h.pts[x][0] - b[0], h.pts[x][1] - b[1]) <
            Math.hypot(h.pts[y][0] - b[0], h.pts[y][1] - b[1])
              ? x
              : y,
          );
      }
    }
    if (bad < 0) return;
    const name = h.names[i];
    h.pts.splice(bad, 1);
    h.names.splice(bad, 1);
    h.sharp.splice(bad, 1);
    i = h.names.indexOf(name);
  }
}

/** The point of the path nearest to p: segment index (insert before i). */
function nearestSeg(h: AbsHalf, p: V2): number {
  let best = Infinity;
  let bi = 1;
  for (let i = 1; i < h.pts.length; i++) {
    const a = h.pts[i - 1];
    const b = h.pts[i];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const L = dx * dx + dy * dy || 1e-12;
    const t = Math.max(
      0,
      Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L),
    );
    const d = Math.hypot(a[0] + t * dx - p[0], a[1] + t * dy - p[1]);
    if (d < best) ((best = d), (bi = i));
  }
  return bi;
}

/** Build a `from_views` body (see the module comment). */
export function buildFromViews(
  op: string,
  spec: FromViewsSpec,
  opts: FromViewsOptions,
): SoftBody & { views?: FromViewsInfo } {
  const rawRefs = opts.refs;
  if (!rawRefs || !rawRefs.pictures?.length)
    throw new KernelError(
      "from_views.refs",
      "from_views needs the reference set, and none was given",
      op,
      "give the evaluator the tracing document: softKinds(kernel, { refs: <document or reference set> })",
    );
  // the fair outlines stand for their traces unless "fair": false (fairop.ts)
  const fairUse = spec.fair === false ? null : fairRefs(rawRefs);
  const refs = fairUse ? fairUse.refs : rawRefs;
  if (spec.along && spec.along !== "z") {
    if (spec.along !== "x" && spec.along !== "y")
      throw fail(
        `along "${spec.along}" is not one of z, x, y`,
        op,
        '{ "along": "x", "plan": "top_wing", "thickness": "front_wing" }',
      );
    if (!spec.plan)
      throw fail(
        `from_views along ${spec.along} needs plan (the outline that gives the chord: ${spec.along === "x" ? "top" : "side"} view)`,
        op,
        `{ "along": "${spec.along}", "plan": "<outline>", "thickness": "<front view outline>" }`,
      );
    return buildAlongSpan(op, spec, refs, opts.bodies);
  }
  if (!spec.plan || !spec.profile)
    throw fail(
      "from_views needs plan (outline seen from above) and profile (outline seen from the side)",
      op,
      '{ "plan": "top_hull", "profile": "side_hull" }',
    );
  const origin = spec.origin_px;
  const plan = resolve(refs, spec.plan, origin, op, "plan", ["top", "bottom"]);
  const prof = resolve(refs, spec.profile, origin, op, "profile", [
    "left",
    "right",
  ]);
  const env = spec.envelope
    ? resolve(refs, spec.envelope, origin, op, "envelope", ["front", "back"])
    : null;
  const assumed: string[] = [];
  for (const r of [plan, prof, ...(env ? [env] : [])])
    if (r.f.originFrom !== "stated")
      assumed.push(
        `world origin on ${r.f.picture} at px [${r.f.origin.map((v) => Math.round(v)).join(", ")}] (${r.f.originFrom})`,
      );
  const P = poly2(plan, 0, 2); // (x, z)
  const S = poly2(prof, 1, 2); // (y, z)
  const pz = extent(P, 1);
  const sz = extent(S, 1);
  const z0 = Math.max(pz[0], sz[0]);
  const z1 = Math.min(pz[1], sz[1]);
  const length = z1 - z0;
  if (!(length > 0))
    throw fail(
      `plan (z ${m2(pz[0])} to ${m2(pz[1])} m) and profile (z ${m2(sz[0])} to ${m2(sz[1])} m) do not overlap along z`,
      op,
      "check both pictures' world origin (op view, origin) and scale",
    );
  const lenDiff = Math.max(Math.abs(pz[0] - sz[0]), Math.abs(pz[1] - sz[1]));
  if (lenDiff > 0.02 * Math.max(pz[1] - pz[0], sz[1] - sz[0]))
    assumed.push(
      `plan and profile ends differ by up to ${m2(lenDiff)} m along z: the body runs where both overlap, z ${m2(z0)} to ${m2(z1)}`,
    );
  // a small body's tolerance never falls under two picture pixels of its own views
  const pxFloor = 2 * Math.max(plan.f.mpp, prof.f.mpp);
  const tol = Math.max(spec.tolerance ?? 0.01 * length, pxFloor);
  if (spec.tolerance === undefined && pxFloor > 0.01 * length)
    assumed.push(
      `tolerance ${m2(tol)} m: two picture pixels (1 % of this ${m2(length)} m body would be under the pictures' resolution)`,
    );
  const spacing = spec.spacing ?? length / 12;
  const turn = spec.turn ?? 30;

  // middle plane
  const [px0, px1] = extent(P, 0);
  const planMid = (px0 + px1) / 2;
  const centreMode =
    spec.centre ??
    (Math.abs(planMid - (spec.plane ?? 0)) < 0.1 * (px1 - px0)
      ? "plane"
      : "own");
  const c = centreMode === "plane" ? (spec.plane ?? 0) : planMid;
  const warnings: string[] = [];
  if (
    !spec.centre &&
    centreMode === "own" &&
    Math.abs(planMid - (spec.plane ?? 0)) < 0.5 * (px1 - px0)
  )
    warnings.push(
      `warning: the plan's middle is ${m2(planMid)} m off x ${m2(spec.plane ?? 0)}, within half its width: the tool made it symmetric about its own middle (centre "own"); if this body sits on the centre plane, give centre: "plane" (or trace the plan without parts on one side)`,
    );
  assumed.push(
    centreMode === "plane"
      ? `symmetric about x ${m2(c)} (plan middle ${m2(planMid)} m)`
      : `a mass off the centre plane: symmetric about its own middle x ${m2(c)}`,
  );

  // creases and bumps, resolved
  const creases = (spec.creases ?? []).map((cr) => {
    if (!cr.top && !cr.side)
      throw fail(
        `crease "${cr.name}" needs a line in the top view, the side view or both`,
        op,
        `{ "name": "${cr.name}", "top": "<open outline seen from above>" }`,
      );
    return {
      name: cr.name,
      fade: cr.fade,
      zr: cr.z,
      top: cr.top
        ? lineOf(refs, cr.top, origin, op, `crease ${cr.name} top`, 0, [
            "top",
            "bottom",
          ])
        : null,
      side: cr.side
        ? lineOf(refs, cr.side, origin, op, `crease ${cr.name} side`, 1, [
            "left",
            "right",
          ])
        : null,
    };
  });
  const edgeLine = spec.edge
    ? lineOf(refs, spec.edge, origin, op, "edge", 1, ["left", "right"])
    : null;
  let edgeHits = 0;
  const bumps = (spec.bumps ?? []).map((b) => {
    const bp = resolve(refs, b.plan, origin, op, `bump ${b.name} plan`, [
      "top",
      "bottom",
    ]);
    const bs = resolve(refs, b.profile, origin, op, `bump ${b.name} profile`, [
      "left",
      "right",
    ]);
    const BP = poly2(bp, 0, 2);
    const BS = poly2(bs, 1, 2);
    const zb = extent(BP, 1);
    return { spec: b, BP, BS, z: zb, rp: bp, rs: bs };
  });

  // stations: corners of the outlines, ends of lines and bumps, spacing
  const zs: number[] = [];
  const endGap = Math.min(spacing * 0.25, 0.015 * length);
  const pointyAt = (which: "start" | "end"): boolean => {
    const form = endForm(spec, which);
    if (typeof form === "object") return false;
    const want = form;
    if (want !== "auto") return want === "point";
    let maxHalf = 0;
    for (let k = 1; k < 40; k++) {
      const xs = crossings(P, z0 + (length * k) / 40);
      if (xs.length >= 2)
        maxHalf = Math.max(maxHalf, (xs[xs.length - 1] - xs[0]) / 2);
    }
    const xs = crossings(
      P,
      which === "start" ? z0 + 0.002 * length : z1 - 0.002 * length,
    );
    const tip = xs.length >= 2 ? (xs[xs.length - 1] - xs[0]) / 2 : 0;
    return tip < 0.2 * maxHalf;
  };
  const pointy = { start: pointyAt("start"), end: pointyAt("end") };
  const lo = pointy.start ? z0 + endGap : z0 + 0.001 * length;
  const hi = pointy.end ? z1 - endGap : z1 - 0.001 * length;
  // stations that stay edges when faceted: bump and crease ends, stated sections
  const keepZ: number[] = [lo, hi];
  const pushZ = (z: number, keep = true) => {
    if (z > lo && z < hi) {
      zs.push(z);
      if (keep) keepZ.push(z);
    }
  };
  // an outline corner stays an edge when the surface bends there (a traced outline has many small turns)
  for (const z of cornerZ(plan, 2, turn)) pushZ(z, false);
  for (const z of cornerZ(prof, 2, turn)) pushZ(z, false);
  for (const b of bumps) {
    for (const z of cornerZ(b.rp, 2, turn)) pushZ(z, false);
    pushZ(b.z[0] + 0.01 * length);
    pushZ(b.z[1] - 0.01 * length);
    pushZ(b.z[0] - 0.005 * length);
    pushZ(b.z[1] + 0.005 * length);
  }
  for (const cr of creases)
    for (const l of [cr.top, cr.side])
      if (l) {
        pushZ(l.z[0] + 0.005 * length);
        pushZ(l.z[1] - 0.005 * length);
      }
  for (const s of spec.sections ?? []) pushZ(s.at);
  zs.push(lo, hi);
  zs.sort((a, b) => a - b);
  const merged: number[] = [];
  const minGap = Math.max(0.004 * length, spacing * 0.25);
  for (const z of zs)
    if (!merged.length || z - merged[merged.length - 1] > minGap)
      merged.push(z);
    else if (z === hi) merged[merged.length - 1] = hi;
  // steps: a side of the plan or profile across z (a nozzle narrower than the shell behind it):
  // two stations at the same z, the outline just before and just after, joined by a flat face
  const stepEps = Math.max(
    1e-4,
    0.002 * length,
    3 * Math.max(plan.f.mpp, prof.f.mpp),
  );
  const steps: number[] = [];
  for (const [r, pl, ax] of [
    [plan, P, 0],
    [prof, S, 1],
  ] as const) {
    let widest = 0;
    for (let k = 1; k < 40; k++) {
      const xs = crossings(pl, z0 + (length * k) / 40);
      if (xs.length >= 2) widest = Math.max(widest, xs[xs.length - 1] - xs[0]);
    }
    for (const sg of segsFromPx(r.o.segments_px)) {
      if (sg.kind !== "line") continue;
      const a = r.f.toWorld([sg.from[0], sg.from[1]]);
      const b = r.f.toWorld([sg.to[0], sg.to[1]]);
      const dz = Math.abs(b[2] - a[2]);
      const dw = Math.abs(b[ax] - a[ax]);
      const zm = (a[2] + b[2]) / 2;
      if (
        dz > Math.max(0.004 * length, 3 * r.f.mpp, 0.06 * dw) ||
        dw < Math.max(2 * stepEps, 0.08 * widest) ||
        zm < z0 + 3 * stepEps ||
        zm > z1 - 3 * stepEps ||
        steps.some((s) => Math.abs(s - zm) < 3 * stepEps)
      )
        continue;
      const p = crossings(pl, zm - stepEps);
      const q = crossings(pl, zm + stepEps);
      if (p.length < 2 || q.length < 2) continue;
      const d =
        Math.abs(p[0] - q[0]) + Math.abs(p[p.length - 1] - q[q.length - 1]);
      if (d > 0.5 * dw) steps.push(zm);
    }
  }
  steps.sort((a, b) => a - b);
  const fixedZ = [
    ...merged.filter((z) => !steps.some((s) => Math.abs(s - z) < 3 * stepEps)),
    ...steps,
  ].sort((a, b) => a - b);
  const stationsZ: number[] = [];
  /** The z where a station reads the outlines (a step's two stations read just before and after it). */
  const probeZ: number[] = [];
  // on fair outlines, stations go where the outlines bend, not at an even count: between two fixed
  // stations one more goes where the half width, top or bottom leaves the straight line between
  // them by more than half the tolerance (a straight run is one panel)
  const fairPlan = !!fairUse?.used.some(
    (u) => u.name === plan.o.name || u.name === prof.o.name,
  );
  const bend =
    fairPlan && spec.spacing === undefined && spec.stations !== "even";
  const valsAt = (z: number): number[] | null => {
    const xs = crossings(P, z);
    const ys = crossings(S, z);
    if (xs.length < 2 || ys.length < 2) return null;
    return [(xs[xs.length - 1] - xs[0]) / 2, ys[0], ys[ys.length - 1]];
  };
  const bendTol = Math.min(0.5 * tol, 0.5 * pxFloor);
  const fillBend = (a: number, b: number, depth: number, out: number[]) => {
    if (b - a < 2 * minGap || depth > 12) return;
    const va = valsAt(a + 1e-6);
    const vb = valsAt(b - 1e-6);
    if (!va || !vb) return;
    let worst = 0;
    let at = (a + b) / 2;
    for (let k = 1; k < 8; k++) {
      const z = a + ((b - a) * k) / 8;
      const v = valsAt(z);
      if (!v) continue;
      const t = k / 8;
      const d = Math.max(
        ...v.map((x, j) => Math.abs(x - (va[j] + t * (vb[j] - va[j])))),
      );
      if (d > worst) {
        worst = d;
        at = z;
      }
    }
    if (worst <= bendTol && b - a <= length / 3) return;
    at = Math.min(b - minGap, Math.max(a + minGap, at));
    fillBend(a, at, depth + 1, out);
    out.push(at);
    fillBend(at, b, depth + 1, out);
  };
  for (let i = 0; i < fixedZ.length; i++) {
    if (i > 0) {
      const gap = fixedZ[i] - fixedZ[i - 1];
      if (bend) {
        const mid: number[] = [];
        fillBend(fixedZ[i - 1], fixedZ[i], 0, mid);
        for (const z of mid) {
          stationsZ.push(z);
          probeZ.push(z);
        }
      } else {
        const n = Math.ceil(gap / spacing - 1e-9);
        for (let k = 1; k < n; k++) {
          stationsZ.push(fixedZ[i - 1] + (gap * k) / n);
          probeZ.push(stationsZ[stationsZ.length - 1]);
        }
      }
    }
    if (steps.includes(fixedZ[i])) {
      stationsZ.push(fixedZ[i], fixedZ[i]);
      probeZ.push(fixedZ[i] - stepEps, fixedZ[i] + stepEps);
      keepZ.push(fixedZ[i]);
    } else {
      stationsZ.push(fixedZ[i]);
      probeZ.push(fixedZ[i]);
    }
  }

  // stated sections, sorted
  const stated = (spec.sections ?? [])
    .map((s, i) => {
      if (!Number.isFinite(s.at))
        throw fail(
          `section ${i + 1} needs "at": its station along z in metres`,
          op,
          '{ "at": 2.5, "family": "spine" }',
        );
      const half = s.ref
        ? outlineHalf(
            resolve(
              refs,
              { ref: s.ref, picture: s.picture },
              origin,
              op,
              `section ${i + 1}`,
              ["front", "back"],
            ),
          )
        : familyHalf(s);
      const label = s.ref ? `ref ${s.ref}` : describeFamily(s);
      return { at: s.at, half, label };
    })
    .sort((a, b) => a.at - b.at);
  // front and rear traced sections in one statement: at the nose and tail stations. Both halves
  // go on one set of points, the corners of both at their arc fractions (sharp corners stay
  // corner lines), so the blend between nose and tail joins point to point
  const fr = (["rear", "front"] as const)
    .filter((key) => spec.section?.[key])
    .map((key) => ({
      key,
      at: key === "rear" ? stationsZ[0] : stationsZ[stationsZ.length - 1],
      ref: spec.section![key] as string,
      half: outlineHalf(
        resolve(
          refs,
          spec.section![key] as string,
          origin,
          op,
          `section ${key}`,
          ["front", "back"],
        ),
      ),
    }));
  const common = fr.length === 2 ? commonHalves(fr[0].half, fr[1].half) : null;
  fr.forEach((s, i) => {
    stated.push({
      at: s.at,
      half: common ? common[i] : s.half,
      label: `ref ${s.ref} (${s.key})`,
    });
    stated.sort((a, b) => a.at - b.at);
  });
  const defHalf = spec.section?.ref
    ? outlineHalf(
        resolve(
          refs,
          { ref: spec.section.ref, picture: spec.section.picture },
          origin,
          op,
          "section",
          ["front", "back"],
        ),
      )
    : familyHalf(spec.section ?? {});
  const defLabel = spec.section
    ? spec.section.ref
      ? `ref ${spec.section.ref}`
      : describeFamily(spec.section)
    : "chamfer (default)";
  // designed sections with key stations: numbers stated or proposed from a traced section,
  // blended smoothly between the keys
  const designWords: string[] = [];
  const designKeys: { z: number; p: DesignParams }[] = [];
  if (spec.section?.keys?.length) {
    const zLo = stationsZ[0];
    const zHi = stationsZ[stationsZ.length - 1];
    for (const [i, k] of spec.section.keys.entries()) {
      const z = k.at === "front" ? zHi : k.at === "rear" ? zLo : Number(k.at);
      if (!Number.isFinite(z))
        throw fail(
          `section key ${i + 1} needs "at": metres along z, "front" or "rear"`,
          op,
          '{ "family": "designed", "keys": [{ "at": "front", "ref": "front_pod" }, { "at": "rear", "ref": "back_pod" }] }',
        );
      const held = designParamsOf(k);
      let p = clampParams(held);
      if (k.ref) {
        const r = resolve(
          refs,
          { ref: k.ref, picture: k.picture },
          origin,
          op,
          `section key ${i + 1}`,
          ["front", "back"],
        );
        const traced = outlineHalf(r);
        const xs = crossings(P, z);
        const ys = crossings(S, z);
        const hw = xs.length >= 2 ? (xs[xs.length - 1] - xs[0]) / 2 : 1;
        const H = ys.length >= 2 ? ys[ys.length - 1] - ys[0] : 1;
        const pr = proposeParams(traced.pts, held, hw / (H || 1));
        p = pr.params;
        designWords.push(
          `section key ${i + 1} at z ${m2(z)}: proposed from ${k.ref}: ${describeParams(p)}; matches ${k.ref} with median ${m2(pr.median * H)} m, largest ${m2(pr.max * H)} m (at this station's size ${m2(2 * hw)} x ${m2(H)} m)`,
        );
      } else
        designWords.push(
          `section key ${i + 1} at z ${m2(z)}: ${describeParams(p)}`,
        );
      designKeys.push({ z, p });
    }
    designKeys.sort((a, b) => a.z - b.z);
  }
  void halfDistance;
  const shapeAt = (z: number): { half: Half; label: string } => {
    if (designKeys.length) {
      const p = paramsAt(designKeys, z);
      return {
        half: designedHalf(p),
        label: `designed (${designKeys.length} key${designKeys.length > 1 ? "s" : ""})`,
      };
    }
    if (!stated.length) return { half: defHalf, label: defLabel };
    if (z <= stated[0].at)
      return { half: stated[0].half, label: stated[0].label };
    const last = stated[stated.length - 1];
    if (z >= last.at) return { half: last.half, label: last.label };
    for (let i = 1; i < stated.length; i++)
      if (z <= stated[i].at) {
        const a = stated[i - 1];
        const b = stated[i];
        const t = (z - a.at) / (b.at - a.at || 1);
        if (t < 1e-3) return { half: a.half, label: a.label };
        if (t > 1 - 1e-3) return { half: b.half, label: b.label };
        return {
          half: blendHalf(a.half, b.half, t),
          label: `${Math.round((1 - t) * 100)} % ${a.label} + ${Math.round(t * 100)} % ${b.label}`,
        };
      }
    return { half: last.half, label: last.label };
  };

  // envelope polygon in its picture
  const envPoly: P2[] | null = env ? outlinePoints(env.o, 1) : null;
  const inEnv = (p: Vec3): boolean => {
    if (!env || !envPoly) return true;
    const q = env.f.projector.px(p);
    let inside = false;
    for (let i = 0, j = envPoly.length - 1; i < envPoly.length; j = i++) {
      const a = envPoly[i];
      const b = envPoly[j];
      if (
        a[1] > q[1] !== b[1] > q[1] &&
        q[0] < ((b[0] - a[0]) * (q[1] - a[1])) / (b[1] - a[1]) + a[0]
      )
        inside = !inside;
    }
    return inside;
  };

  const info: FromViewsInfo = { stations: [], centre: c, checks: [], assumed };
  /** Per bump: points of its own shape that lie under the body's surface (a groove round it). */
  const grooves = new Map<string, { n: number; depth: number; at: Vec3 }>();
  /** Where each crease sits round the section, per station (two creases that swap places cross). */
  const creaseOrder: {
    z: number;
    name: string;
    at: number;
    outer?: boolean;
    p?: V2;
  }[] = [];
  const creaseOnEdge = new Set<string>();
  const binds: { z: number; by: number }[] = [];
  const creaseHits = new Map<string, number>();
  const creaseFaded = new Map<string, number>();
  let widestHalf = 0;
  for (let k = 1; k < 60; k++) {
    const xs = crossings(P, z0 + (length * k) / 60);
    if (xs.length >= 2)
      widestHalf = Math.max(widestHalf, (xs[xs.length - 1] - xs[0]) / 2);
  }
  const sections: SkinSection[] = [];
  const zStart = stationsZ[0];
  // bump coverage per station; a station next to a covered one carries the bump's points flat on
  // the surface, so neighbouring sections have the same corners (no folds where a bump starts)
  const bumpAt = (b: (typeof bumps)[number], z: number) => {
    const bx = crossings(b.BP, z);
    const by = crossings(b.BS, z);
    if (bx.length < 2 || by.length < 2) return null;
    return {
      bc: (bx[0] + bx[bx.length - 1]) / 2 - c,
      bw: (bx[bx.length - 1] - bx[0]) / 2,
      yt: by[by.length - 1],
    };
  };
  const cover = bumps.map((b) => stationsZ.map((z) => bumpAt(b, z)));
  const rows: {
    z: number;
    h: AbsHalf;
    half: number;
    bottom: number;
    top: number;
    label: string;
  }[] = [];
  for (const [si, z] of stationsZ.entries()) {
    const xs = crossings(P, probeZ[si]);
    const ys = crossings(S, probeZ[si]);
    if (xs.length < 2 || ys.length < 2) continue;
    const half =
      centreMode === "plane"
        ? (Math.abs(xs[0] - c) + Math.abs(xs[xs.length - 1] - c)) / 2
        : (xs[xs.length - 1] - xs[0]) / 2;
    const bottom = ys[0];
    const top = ys[ys.length - 1];
    if (!(half > 1e-4) || !(top - bottom > 1e-4)) continue;
    const { half: nh, label } = shapeAt(z);
    const H = top - bottom;
    const h: AbsHalf = {
      pts: nh.pts.map(([u, v]): V2 => [u * half, bottom + v * H]),
      names: [...nh.names],
      sharp: nh.pts.map(() => true),
    };
    // bumps: raise the top where the bump's plan covers this station
    const beforeBumps: AbsHalf = {
      pts: h.pts.map((p) => [p[0], p[1]] as V2),
      names: [...h.names],
      sharp: [...h.sharp],
    };
    for (const [bi, b] of bumps.entries()) {
      const cv = cover[bi];
      const own = cv[si];
      const next = own ?? cv[si - 1] ?? cv[si + 1] ?? null;
      if (!next) continue;
      const flat = !own;
      let bc = next.bc;
      const bw = next.bw;
      const yt = next.yt;
      if (Math.abs(bc) < 0.25 * bw) bc = 0;
      else if (Math.abs(bc) < bw && !flat)
        throw fail(
          `bump "${b.spec.name}" at z ${m2(z)} has its middle ${m2(Math.abs(bc))} m off the body's middle plane x ${m2(c)}, more than a quarter of its half width (${m2(bw)} m) but less than all of it: mirrored about the middle plane it would split into two humps with a groove`,
          op,
          `give centre: "plane" when the body sits on the centre plane, or trace the bump's plan centred on the body`,
        );
      bc = Math.abs(bc);
      const blend = Math.max(0, b.spec.blend ?? 0);
      const foot = Math.min(half * 0.98, bc + bw + blend);
      const footV = upperAt(h, foot);
      if (!footV) continue;
      const midV = upperAt(h, Math.min(half * 0.98, bc));
      if (!midV || (!flat && yt <= midV.v + 1e-4)) continue;
      const surf = (u: number, y: number) =>
        flat ? (upperAt(h, Math.min(half * 0.98, u))?.v ?? y) : y;
      const inner = Math.max(0, bc - bw - blend);
      // drop the upper path points inside the bump's reach, then add the bump's points
      const keepAfter = h.pts.findIndex((p, i) => i > 0 && p[0] > foot + 1e-9);
      const tail =
        keepAfter < 0
          ? []
          : h.pts.slice(keepAfter).map((p, k) => ({
              p,
              n: h.names[keepAfter + k],
              s: h.sharp[keepAfter + k],
            }));
      const head: { p: V2; n: string; s: boolean }[] = [];
      const base = footV.v;
      const prof = (t: number) => Math.sqrt(Math.max(0, 1 - t * t)); // t: 0 middle, 1 foot of the bubble
      const fr = [0, 0.45, 0.75, 0.93, 1];
      const nm = `bump.${b.spec.name}`;
      if (bc === 0) {
        for (const t of fr) {
          const u = t * bw;
          const y = base + (yt - base) * prof(t);
          head.push({
            p: [u, t === 0 && flat ? h.pts[0][1] : surf(u, y)],
            n:
              t === 0
                ? "top"
                : t === 1
                  ? `${nm}.base`
                  : `${nm}.${Math.round(t * 100)}`,
            s: true,
          });
        }
      } else {
        if (inner > 0) {
          const iv = upperAt(h, inner);
          head.push({ p: [0, h.pts[0][1]], n: "top", s: true });
          if (iv) head.push({ p: [inner, iv.v], n: `${nm}.inner`, s: true });
        } else head.push({ p: [0, midV.v], n: "top", s: true });
        for (const t of [-0.75, 0, 0.75]) {
          const u = bc + t * bw;
          if (u <= inner + 1e-6) continue;
          head.push({
            p: [u, surf(u, base + (yt - base) * prof(Math.abs(t)))],
            n: `${nm}.${t < 0 ? "in" : t > 0 ? "out" : "crown"}`,
            s: true,
          });
        }
        head.push({
          p: [Math.min(foot - 1e-4, bc + bw), base],
          n: `${nm}.base`,
          s: true,
        });
      }
      if (blend > 0)
        head.push({ p: [foot, footV.v], n: `${nm}.blend`, s: false });
      if (flat) {
        // keep the surface's own corners: the bump's points go in where they fall
        for (const q of head) {
          if (q.n === "top") continue;
          const at = upperAt(h, q.p[0]);
          if (at) insertAt(h, at.i, [q.p[0], at.v], q.n, q.s);
        }
        continue;
      }
      // the bump's foot on the body's surface: no point of it under the surface it stands on
      for (const q of head) {
        if (q.n === "top" && q.p[0] === 0 && bc !== 0) continue;
        const ov = upperAt(beforeBumps, Math.min(half * 0.98, q.p[0]))?.v;
        if (ov === undefined || q.p[1] >= ov - 1e-4) continue;
        const g = grooves.get(b.spec.name) ?? {
          n: 0,
          depth: 0,
          at: [0, 0, 0] as Vec3,
        };
        g.n++;
        if (ov - q.p[1] > g.depth) {
          g.depth = ov - q.p[1];
          g.at = [r3(c + q.p[0]), r3(q.p[1]), r3(z)];
        }
        grooves.set(b.spec.name, g);
        if ((b.spec.foot ?? "surface") === "surface") q.p = [q.p[0], ov];
      }
      const all = [...head, ...tail];
      h.pts = all.map((a) => a.p);
      h.names = all.map((a) => a.n);
      h.sharp = all.map((a) => a.s);
    }
    // creases (a crease fades out where the section is small: near a point end)
    for (const cr of creases) {
      const fadeAt = cr.fade ?? 0.1 * widestHalf;
      if (half < fadeAt) {
        creaseFaded.set(cr.name, (creaseFaded.get(cr.name) ?? 0) + 1);
        continue;
      }
      if (cr.zr && (z < cr.zr[0] || z > cr.zr[1])) continue;
      const xv = cr.top?.at(z) ?? null;
      const yv = cr.side?.at(z) ?? null;
      if (xv === null && yv === null) continue;
      if ((cr.top && xv === null) || (cr.side && yv === null)) continue;
      const nm = `crease.${cr.name}`;
      if (xv !== null && Math.abs(xv - c) >= 0.985 * half) {
        // on the plan's edge: the crease is the section's outer point (moved to the side line's
        // height when there is one), not a second point beside it (that would be a wall)
        const k = setOuter(h, yv);
        if (k > 0)
          creaseOrder.push({
            z,
            name: cr.name,
            at: k,
            outer: true,
            p: [h.pts[k][0], h.pts[k][1]],
          });
        creaseHits.set(cr.name, (creaseHits.get(cr.name) ?? 0) + 1);
        creaseOnEdge.add(cr.name);
        continue;
      }
      if (xv !== null && yv !== null) {
        const p: V2 = [Math.min(half, Math.abs(xv - c)), yv];
        const i = nearestSeg(h, p);
        insertAt(h, i, p, nm, true);
        untangle(h, i);
      } else if (xv !== null) {
        const u = Math.min(half * 0.995, Math.abs(xv - c));
        const at = upperAt(h, u);
        if (!at) continue;
        insertAt(h, at.i, [u, at.v], nm, true);
      } else if (yv !== null) {
        // the outermost crossing of the path with v = y
        let bi = -1;
        let bu = -Infinity;
        for (let i = 1; i < h.pts.length; i++) {
          const a = h.pts[i - 1];
          const b = h.pts[i];
          if ((a[1] - yv) * (b[1] - yv) <= 0 && a[1] !== b[1]) {
            const f = (yv - a[1]) / (b[1] - a[1]);
            const u = a[0] + f * (b[0] - a[0]);
            if (u > bu) ((bu = u), (bi = i));
          }
        }
        if (bi < 0) continue;
        insertAt(h, bi, [bu, yv], nm, true);
      }
      creaseHits.set(cr.name, (creaseHits.get(cr.name) ?? 0) + 1);
      creaseOrder.push({ z, name: cr.name, at: -1 });
    }
    // where each crease sits round the section, once all are in
    for (const o of creaseOrder)
      if (o.z === z && !o.outer) o.at = h.names.indexOf(`crease.${o.name}`);
    // the outer edge's height from a side line (absolute, not scaled with the profile)
    if (edgeLine) {
      const y = edgeLine.at(z);
      if (y !== null) {
        setOuter(h, y);
        edgeHits++;
      }
    }
    // remove near-duplicate neighbours
    for (let i = h.pts.length - 1; i > 0; i--)
      if (
        Math.hypot(
          h.pts[i][0] - h.pts[i - 1][0],
          h.pts[i][1] - h.pts[i - 1][1],
        ) < 1e-4
      ) {
        const drop =
          h.names[i].startsWith("crease.") || h.names[i].startsWith("bump.")
            ? i - 1
            : i;
        if (drop === 0 || drop === h.pts.length - 1) continue;
        h.pts.splice(drop, 1);
        h.names.splice(drop, 1);
        h.sharp.splice(drop, 1);
      }
    // envelope: pull points in toward the middle plane until inside
    let bound = 0;
    if (env)
      for (let i = 1; i < h.pts.length - 1; i++) {
        const [u, v] = h.pts[i];
        const world = (uu: number): Vec3 => [c + uu, v, z];
        if (inEnv(world(u))) continue;
        let a = 0;
        let b = u;
        if (!inEnv(world(0))) continue; // the envelope does not reach this height
        for (let k = 0; k < 24; k++) {
          const mid = (a + b) / 2;
          if (inEnv(world(mid))) a = mid;
          else b = mid;
        }
        bound = Math.max(bound, u - a);
        h.pts[i] = [a, v];
      }
    if (bound > 1e-4) binds.push({ z, by: bound });
    rows.push({ z, h, half, bottom, top, label });
  }
  // two creases that swap places round the section between stations cross each other: refused
  // with the stations where they swap and a z range that keeps them apart
  for (let a = 0; a < creases.length; a++)
    for (let b = a + 1; b < creases.length; b++) {
      const A = creases[a].name;
      const B = creases[b].name;
      let prev: { z: number; s: number } | null = null;
      for (const z of [...new Set(creaseOrder.map((o) => o.z))].sort(
        (p, q) => p - q,
      )) {
        const pa = creaseOrder.find((o) => o.z === z && o.name === A);
        const pb = creaseOrder.find((o) => o.z === z && o.name === B);
        if (!pa || !pb || pa.at < 0 || pb.at < 0) continue;
        const sg = Math.sign(pa.at - pb.at);
        if (prev && sg !== 0 && prev.s !== 0 && sg !== prev.s) {
          // keep the shorter crease on the side of the crossing where it is longer
          const za = creaseOrder.filter((o) => o.name === A).map((o) => o.z);
          const zb = creaseOrder.filter((o) => o.name === B).map((o) => o.z);
          const short =
            Math.max(...za) - Math.min(...za) <=
            Math.max(...zb) - Math.min(...zb)
              ? A
              : B;
          const zz = short === A ? za : zb;
          const lo = Math.min(...zz);
          const hi = Math.max(...zz);
          const range: [number, number] =
            prev.z - lo >= hi - z ? [r3(lo), r3(prev.z)] : [r3(z), r3(hi)];
          throw fail(
            `creases ${A} and ${B} cross between z ${m2(prev.z)} and ${m2(z)}: their points swap places round the section there, so the skin would cross itself`,
            `${op}:crease.${short}`,
            `keep ${short} on one side of the crossing: { "name": "${short}", ..., "z": [${range.join(", ")}] }, or trace its line so it stays ${prev.s > 0 ? "after" : "before"} ${short === A ? B : A}`,
          );
        }
        if (sg !== 0) prev = { z, s: sg };
      }
    }
  // every station gets the same named corners in the same order (a corner missing at a station
  // goes in on its path at the fraction it has at the nearest station that has it), so neighbouring
  // sections join corner to corner and never fold where a bump, crease or blend starts
  const fracs = (h: AbsHalf): number[] => {
    const L = [0];
    for (let i = 1; i < h.pts.length; i++)
      L.push(
        L[i - 1] +
          Math.hypot(
            h.pts[i][0] - h.pts[i - 1][0],
            h.pts[i][1] - h.pts[i - 1][1],
          ),
      );
    const T = L[L.length - 1] || 1;
    return L.map((l) => l / T);
  };
  // a plain corner that lies before a crease or bump point at one station and after it at another
  // would cross it between them (the skin folds): it goes at every station
  {
    const plainName = (nm: string) =>
      nm !== "top" && nm !== "keel" && !/^(crease|bump)\./.test(nm);
    const side = new Map<string, number>();
    const swap = new Set<string>();
    for (const r of rows) {
      const idx = new Map(r.h.names.map((nm, i) => [nm, i]));
      for (const [x, ix] of idx) {
        if (plainName(x)) continue;
        for (const [y, iy] of idx) {
          if (!plainName(y)) continue;
          const key = `${x}|${y}`;
          const s = Math.sign(iy - ix);
          const was = side.get(key);
          if (was === undefined) side.set(key, s);
          else if (was !== s) swap.add(y);
        }
      }
    }
    if (swap.size)
      for (const r of rows) {
        const keep = r.h.names.map((nm) => !swap.has(nm));
        if (keep.every(Boolean)) continue;
        r.h = {
          pts: r.h.pts.filter((_, i) => keep[i]),
          names: r.h.names.filter((_, i) => keep[i]),
          sharp: r.h.sharp.filter((_, i) => keep[i]),
        };
      }
  }
  // one order of names for all stations: the station with the most corners first, the others' extra
  // names placed by their mean fraction along the path
  const mean = new Map<string, { sum: number; n: number }>();
  for (const r of rows) {
    const fr = fracs(r.h);
    r.h.names.forEach((nm, i) => {
      const a = mean.get(nm) ?? { sum: 0, n: 0 };
      a.sum += fr[i];
      a.n++;
      mean.set(nm, a);
    });
  }
  const meanOf = (nm: string) => {
    const a = mean.get(nm) as { sum: number; n: number };
    return a.sum / a.n;
  };
  const order: string[] = [
    ...rows.reduce((a, r) => (r.h.names.length > a.h.names.length ? r : a)).h
      .names,
  ];
  for (const nm of mean.keys()) {
    if (order.includes(nm)) continue;
    const f = meanOf(nm);
    let k = order.findIndex((o, i) => i > 0 && meanOf(o) > f);
    if (k < 0) k = order.length - 1;
    order.splice(k, 0, nm);
  }
  for (const r of rows) {
    const at = new Map<string, number>();
    r.h.names.forEach((nm, i) => at.set(nm, i));
    const pts: (V2 | null)[] = order.map((nm) =>
      at.has(nm) ? r.h.pts[at.get(nm) as number] : null,
    );
    const sharp = order.map((nm) =>
      at.has(nm) ? r.h.sharp[at.get(nm) as number] : false,
    );
    // missing corners: on their present neighbour before them in the order (the loft welds them,
    // so a band that is not there has no faces, no slivers)
    for (let i = 0; i < pts.length; i++) {
      if (pts[i]) continue;
      let a = i - 1;
      while (a >= 0 && !pts[a]) a--;
      const A = (a >= 0 ? pts[a] : pts.find((p) => p)) as V2;
      pts[i] = [A[0], A[1]];
    }
    r.h = { pts: pts as V2[], names: [...order], sharp };
  }
  for (const { z, h, half, bottom, top, label } of rows) {
    // the section about its own middle (the spine runs through the middle of every section)
    const mid = (bottom + top) / 2;
    const pts: { at: V2; name: string; smooth?: boolean }[] = [];
    const n = h.pts.length;
    const used = new Set<string>();
    const uniq = (s: string) => {
      let t = s;
      while (used.has(t)) t = `${t}_`;
      used.add(t);
      return t;
    };
    for (let i = 0; i < n; i++) {
      const [u, v] = h.pts[i];
      const side = i === 0 || i === n - 1 ? "" : "_l";
      pts.push({
        at: [r3(i === 0 || i === n - 1 ? 0 : u), r3(v - mid)],
        name: uniq(`${h.names[i]}${side}`),
        ...(h.sharp[i] ? {} : { smooth: true }),
      });
    }
    for (let i = n - 2; i >= 1; i--) {
      const [u, v] = h.pts[i];
      pts.push({
        at: [r3(-u), r3(v - mid)],
        name: uniq(`${h.names[i]}_r`),
        ...(h.sharp[i] ? {} : { smooth: true }),
      });
    }
    sections.push({
      at: r3(z - zStart),
      points: pts,
      offset: [r3(c), r3(mid)],
    });
    info.stations.push({
      z: r3(z),
      source: label,
      half: r3(half),
      bottom: r3(bottom),
      top: r3(top),
    });
  }
  if (sections.length < 2)
    throw fail(
      `only ${sections.length} station(s) have both a plan width and a profile height`,
      op,
      "check that plan and profile are this body's outlines and overlap along z",
    );
  // ends
  const endKind = (which: "start" | "end"): EndSpec => {
    const z = which === "start" ? z0 : z1;
    const st =
      which === "start"
        ? info.stations[0]
        : info.stations[info.stations.length - 1];
    const len = Math.abs(z - st.z);
    if (!pointy[which] || len < 1e-4) return "flat";
    // the tip's height: the profile at the very end
    const ys = crossings(
      S,
      which === "start" ? z0 + 2e-3 * length : z1 - 2e-3 * length,
    );
    const yTip = ys.length
      ? (ys[0] + ys[ys.length - 1]) / 2
      : (st.bottom + st.top) / 2;
    return { kind: "point", length: r3(len), apex: [r3(c), r3(yTip)] };
  };
  const zEnd = info.stations[info.stations.length - 1].z;
  const ends = { start: endKind("start"), end: endKind("end") };
  // the rows join by name (point j to point j), so a corner keeps its place round the section
  const lrows: LoftRow[] = rows.map((r) => ({
    z: r.z,
    c,
    pts: r.h.pts.map((p, i, a) =>
      i === 0 || i === a.length - 1 ? ([0, p[1]] as V2) : p,
    ),
    names: r.h.names,
    sharp: r.h.sharp,
  }));
  const endWords: string[] = [];
  let lkeep = rows.map((r) =>
    keepZ.some(
      (z) =>
        Math.abs(z - r.z) <=
        Math.min(...rows.map((q) => Math.abs(z - q.z))) + 1e-9,
    ),
  );
  for (const which of ["start", "end"] as const) {
    const form = endForm(spec, which);
    if (typeof form !== "object") continue;
    const added = endSteps(lrows, which, form, (r) =>
      outlineRing(refs, r, origin, op, c),
    );
    endWords.push(added.words);
    lkeep =
      which === "start"
        ? [...added.rows.map(() => true), ...lkeep]
        : [...lkeep, ...added.rows.map(() => true)];
    if (which === "start") lrows.unshift(...added.rows);
    else lrows.push(...added.rows);
  }
  const body = loftRows(
    op,
    lrows,
    ends as { start: LoftEnd; end: LoftEnd },
    spec.facets && !isSeededLook(spec.facets)
      ? {
          facet: facetOpts(spec.facets),
          // the row nearest each kept z (stations closer than the gap were merged)
          keep: lkeep,
        }
      : {},
  );
  // a crease on the plan's edge is the outer point: its line runs through those points
  for (const nm of creaseOnEdge) {
    const pts = creaseOrder
      .filter((o) => o.name === nm && o.outer && o.p)
      .sort((a, b) => a.z - b.z);
    if (pts.length < 2) continue;
    for (const [sfx, sg] of [
      ["_l", 1],
      ["_r", -1],
    ] as const)
      body.lines.push({
        name: `${op}:crease.${nm}${sfx}`,
        kind: "crease",
        points: pts.map((o) => [c + sg * o.p![0], o.p![1], o.z] as Vec3),
      });
  }
  // standing on another body: the base follows its top surface
  const baseWords: string[] = [];
  if (spec.on) {
    const fs = footSpec(spec.on);
    const placed = placeBase(
      body.mesh,
      footBody(op, fs, opts.bodies),
      fs.body,
      info.stations,
      c,
      fs,
    );
    baseWords.push(...placed.words);
  }
  // the seeded look: irregular flat facets between kept lines (after the base is placed)
  const lookWords: string[] = [];
  let plainMesh: SoftBody["mesh"] | null = null;
  if (isSeededLook(spec.facets)) {
    const l = seededLook(op, body, spec.facets);
    lookWords.push(...l.words);
    if (l.ok) {
      plainMesh = body.mesh;
      body.mesh = l.body.mesh;
    }
  } else if (spec.facets)
    // a faceted from_views body keeps its faces when faceted again
    body.structure = {
      kind: "facets",
      op,
      spec: { corners: {}, edges: [], view: "front" } as never,
    };
  // the check: the result's outline against plan, profile and envelope
  const checks: OutlineGap[] = [];
  const traceWords: string[] = [];
  for (const r of [plan, prof, ...(env ? [env] : [])]) {
    if (r === env && env.f.elevation) {
      // an elevated view sees the top surface too: its numbers are still drawn through its frame
    }
    // a bump's outlines in the same view belong to this silhouette
    const also = bumps.flatMap((b) =>
      [b.rp, b.rs]
        .filter((x) => x.f.picture === r.f.picture)
        .map((x) => outlinePoints(x.o, 1)),
    );
    const gapOf = (mesh: SoftBody["mesh"]) =>
      silhouetteGap(mesh, r.f, outlinePoints(r.o, 1), {
        tolerance: tol,
        outline: also.length ? `${r.o.name} + bumps` : r.o.name,
        ...(also.length ? { also } : {}),
      });
    const g = gapOf(body.mesh);
    checks.push(g);
    // built on a fair line: also the distance to the trace it was drawn over
    const rawO = fairUse?.used.some(
      (u) => u.name === r.o.name && u.picture === r.o.picture,
    )
      ? rawRefs.outlines.find(
          (o) => o.name === r.o.name && o.picture === r.o.picture,
        )
      : undefined;
    if (rawO) {
      const t = silhouetteGap(body.mesh, r.f, outlinePoints(rawO, 1), {
        tolerance: tol,
        outline: rawO.name,
        ...(also.length ? { also } : {}),
      });
      traceWords.push(
        `${t.view} ${rawO.name} as traced: largest ${t.worst_m} m at [${t.worst_at.join(", ")}], median ${t.median_m} m`,
      );
    }
    if (plainMesh) {
      const b = gapOf(plainMesh);
      lookWords.push(
        `facets: ${g.view} ${g.outline} median ${b.median_m} -> ${g.median_m} m, ${Math.round(b.within * 100)} -> ${Math.round(g.within * 100)} % within ${g.tolerance} m (lofted -> faceted)`,
      );
    }
  }
  info.checks = checks;
  const valid = body.mesh.check?.ok ?? false;
  const fmtCheck = (g: OutlineGap) =>
    `${g.view} ${g.outline}: median ${g.median_m} m, worst ${g.worst_m} m at [${g.worst_at.join(", ")}], ${Math.round(g.within * 100)} % within ${g.tolerance} m`;
  const groups: string[] = [];
  let prev = "";
  let from = 0;
  info.stations.forEach((s, i) => {
    if (s.source !== prev) {
      if (prev)
        groups.push(`z ${m2(from)}..${m2(info.stations[i - 1].z)} ${prev}`);
      prev = s.source;
      from = s.z;
    }
  });
  if (prev)
    groups.push(
      `z ${m2(from)}..${m2(info.stations[info.stations.length - 1].z)} ${prev}`,
    );
  const report: string[] = [
    `from_views ${op}: ${info.stations.length} stations z ${m2(info.stations[0].z)} to ${m2(zEnd)} m (${bend ? `fair outline corners and where the outlines bend more than ${m2(bendTol)} m` : `outline corners, spacing at most ${m2(spacing)} m`}), ${valid ? "closed and valid" : `NOT valid: ${body.mesh.check?.message ?? ""}`}`,
    ...checks.map(fmtCheck),
    ...(fairUse
      ? [
          fairUsedLine(
            fairUse.used,
            specOutlineNames(spec),
            (pic) =>
              rawRefs.pictures.find((p) => p.name === pic)?.scale
                ?.metres_per_px,
          ),
        ].filter((x): x is string => !!x)
      : []),
    ...traceWords,
    ...(valid
      ? []
      : [
          faultCause(
            body,
            creases.map((c) => c.name),
            bumps.map((b) => b.spec.name),
            info.stations,
            widestHalf,
            spacing,
          ),
        ]),
    ...warnings,
    `sections: ${groups.join("; ")}`,
    ...designWords,
    ...baseWords,
    ...lookWords,
  ];
  const offTol = checks.filter((g) => g.median_m > tol);
  if (offTol.length)
    report.push(
      `off the outline (median over ${m2(tol)} m): ${offTol.map((g) => g.outline).join(", ")}; check the outlines are this body's, or add stations (spacing) and sections`,
    );
  if (env)
    report.push(
      binds.length
        ? `envelope ${env.o.name} binds at ${binds.length} station(s): most ${m2(Math.max(...binds.map((b) => b.by)))} m in at z ${m2(binds.reduce((a, b) => (b.by > a.by ? b : a)).z)}`
        : `envelope ${env.o.name}: no section exceeds it`,
    );
  if (edgeLine)
    report.push(
      `edge: the outer point's height from ${edgeLine.name} at ${edgeHits} of ${info.stations.length} stations (absolute, not scaled with the profile)`,
    );
  for (const cr of creases)
    report.push(
      `crease ${cr.name}: ${creaseOnEdge.has(cr.name) ? `on the plan's edge at ${creaseOrder.filter((o) => o.name === cr.name && o.outer).length} station(s) (it is the section's outer point there, no wall)${creaseOrder.some((o) => o.name === cr.name && !o.outer) ? `, inside the plan at ${creaseOrder.filter((o) => o.name === cr.name && !o.outer).length}: if the skin is not valid, split it into two creases by z where it leaves the edge` : ""}, ` : ""}on ${creaseHits.get(cr.name) ?? 0} stations (${cr.top && cr.side ? "space curve from top and side" : cr.top ? "top view line carried down onto the skin" : "side view line carried across onto the skin"})${creaseFaded.get(cr.name) ? `; faded out at ${creaseFaded.get(cr.name)} station(s) where the section's half width is under ${m2(cr.fade ?? 0.1 * widestHalf)} m` : ""}`,
    );
  for (const b of bumps) {
    const g = grooves.get(b.spec.name);
    const own = b.spec.foot === "own";
    report.push(
      `bump ${b.spec.name}: z ${m2(b.z[0])} to ${m2(b.z[1])} m, ${b.spec.blend ? `blend ${b.spec.blend} m` : "creased foot"}${g && !own ? `; foot on the body's surface: ${g.n} point(s) of its own shape lay under the surface (at most ${m2(g.depth)} m, at [${g.at.join(", ")}]) and were raised onto it` : ""}`,
    );
    if (g && own)
      report.push(
        `warning: bump ${b.spec.name} leaves a groove round itself: ${g.n} point(s) under the body's surface, deepest ${m2(g.depth)} m at [${g.at.join(", ")}]; foot: "surface" (the default) raises them onto the surface`,
      );
  }
  report.push(
    `ends: ${typeof ends.start === "string" ? ends.start : "point"} at the tail, ${typeof ends.end === "string" ? ends.end : "point"} at the nose${endWords.length ? `; ${endWords.join("; ")}` : ""}${steps.length ? `; steps in the outlines kept as corners at z ${steps.map(r3).join(", ")} m` : ""}`,
    `assumed: ${assumed.join("; ")}`,
    `${body.mesh.regions.length} regions (left.<corner>, right.<corner>: the band from each corner to the next; nose, tail), chines on the section corners (${body.lines.filter((l) => l.kind === "chine").length}), ${body.mesh.triangles.length / 3} triangles`,
    ...body.report.slice(1),
  );
  body.report = report;
  return Object.assign(body, { views: info });
}

function describeFamily(s: SectionShape): string {
  const f = s.family ?? "chamfer";
  if (f === "hollow")
    return `hollow (flank in ${s.hollow ?? 0.2}, edge ${s.edge ?? 0.6})`;
  if (f === "spine")
    return `spine (shoulder ${s.shoulder ?? 0.6}, spine ${s.spine ?? 0.25})`;
  if (f === "chamfer" && s.chamfer !== undefined) return `chamfer ${s.chamfer}`;
  return f;
}

/** The stated form of an end ("start" is the rear, "end" the front). */
function endForm(spec: FromViewsSpec, which: "start" | "end"): EndForm {
  return (
    (which === "end"
      ? (spec.ends?.front ?? spec.ends?.end)
      : (spec.ends?.rear ?? spec.ends?.start)) ?? "auto"
  );
}

/** An outline traced in the front or rear view as a ring function: the outline's point toward (u, v) from its middle. */
function outlineRing(
  refs: References,
  r: OutlineRef,
  origin: FromViewsSpec["origin_px"],
  op: string,
  c: number,
): (u: number, v: number, vm: number) => V2 {
  const res = resolve(refs, r, origin, op, "end outline", ["front", "back"]);
  const pts = outlinePoints(res.o, 1).map((p) => {
    const w = res.f.toWorld(p);
    return [w[0] - c, w[1]] as V2;
  });
  const [y0, y1] = extent(pts, 1);
  const om = (y0 + y1) / 2;
  const inside = (y: number): boolean => {
    let c = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const a = pts[i];
      const b = pts[j];
      if (
        a[1] > y !== b[1] > y &&
        0 < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]
      )
        c = !c;
    }
    return c;
  };
  return (u, v, vm) => {
    // ray from the end section's middle (or the outline's own, when that lies outside it) toward
    // the section point's direction (+u side): the points keep their order round the ring
    const oy = inside(vm) ? vm : om;
    const d: V2 = [u, v - oy];
    const L = Math.hypot(d[0], d[1]) || 1;
    const dir: V2 = [d[0] / L, d[1] / L];
    let best = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      // solve o + t dir = a + s (b - a)
      const ex = b[0] - a[0];
      const ey = b[1] - a[1];
      const den = dir[0] * -ey - dir[1] * -ex;
      if (Math.abs(den) < 1e-12) continue;
      const rx = a[0] - 0;
      const ry = a[1] - oy;
      const t = (rx * -ey - ry * -ex) / den;
      const s = (dir[0] * ry - dir[1] * rx) / den;
      if (t > 0 && s >= 0 && s <= 1) best = Math.max(best, t);
    }
    return [Math.max(0, dir[0] * best), oy + dir[1] * best];
  };
}

/** Rows that make a stated end's steps, in loft order (see EndStep). */
function endSteps(
  rows: LoftRow[],
  which: "start" | "end",
  form: Exclude<EndForm, string>,
  ringOf: (r: OutlineRef) => (u: number, v: number, vm: number) => V2,
): { rows: LoftRow[]; words: string } {
  const end = which === "start" ? rows[0] : rows[rows.length - 1];
  const out = which === "start" ? -1 : 1;
  const steps: EndStep[] =
    "step" in form
      ? form.step
      : [{ to: form.outline, depth: form.depth ?? Number.NaN }];
  let cur = end;
  const made: LoftRow[] = [];
  const words: string[] = [];
  for (const st of steps) {
    if (st.at && st.at > 0) {
      cur = { ...cur, z: cur.z + out * st.at };
      made.push(cur);
    }
    const ys = cur.pts.map((p) => p[1]);
    const vm = (Math.min(...ys) + Math.max(...ys)) / 2;
    const hh = (Math.max(...ys) - Math.min(...ys)) / 2;
    let pts: V2[];
    let clamped = 0;
    if (st.to) {
      const ring = ringOf(st.to);
      // the directions from the middle never turn back round the ring (an end section that is not
      // star shaped about its middle would give a ring that crosses itself)
      let lastA = 0;
      const dirs = cur.pts.map(([u, v]) => {
        const a = Math.max(lastA, Math.atan2(u, v - vm));
        lastA = a;
        return [Math.sin(a), vm + Math.cos(a)] as V2;
      });
      // the traced outline stays inside the end section (in every direction from its middle)
      pts = cur.pts.map(([u, v], i) => {
        const q = ring(dirs[i][0], dirs[i][1], vm);
        const rc = Math.hypot(u, v - vm);
        const ri = Math.hypot(q[0], q[1] - vm);
        if (ri > 0.85 * rc && ri > 0) {
          clamped++;
          const k = (0.85 * rc) / ri;
          return [q[0] * k, vm + (q[1] - vm) * k] as V2;
        }
        return q;
      });
    } else {
      const inset = Math.max(0, st.inset ?? 0);
      const k = hh > 0 ? Math.max(0.02, (hh - inset) / hh) : 1;
      pts = cur.pts.map(([u, v]) => [
        Math.max(0, u - inset),
        vm + (v - vm) * k,
      ]);
    }
    pts[0] = [0, pts[0][1]];
    pts[pts.length - 1] = [0, pts[pts.length - 1][1]];
    const inner: LoftRow = { ...cur, pts };
    made.push(inner);
    let depth = st.depth;
    if (!Number.isFinite(depth)) {
      // a recess with no stated depth: half the inner section's height
      const iy = pts.map((p) => p[1]);
      depth = -0.5 * (Math.max(...iy) - Math.min(...iy));
    }
    if (Math.abs(depth) > 1e-6) {
      cur = { ...inner, z: inner.z + out * depth };
      made.push(cur);
    } else cur = inner;
    words.push(
      `${st.to ? `to ${typeof st.to === "string" ? st.to : st.to.ref}${clamped ? ` (${clamped} of ${pts.length} points held inside the end section: the outline reaches past it there)` : ""}` : `inset ${r3(st.inset ?? 0)} m`}, ${depth >= 0 ? `out ${r3(depth)} m` : `recessed ${r3(-depth)} m`}${st.at ? ` after ${r3(st.at)} m` : ""}`,
    );
  }
  if (which === "start") made.reverse();
  return {
    rows: made,
    words: `${which === "start" ? "rear" : "front"} end: ${steps.length} step(s): ${words.join("; ")}`,
  };
}

/** The crease, bump or end nearest a validity fault: what most likely caused it, and what to try. */
/**
 * Set the section's outer point (largest u; of two at the same u, the one nearer y) to height y
 * (or keep its height when y is null); points beside it at the same u stay on their side of it.
 * Returns its index.
 */
function setOuter(h: AbsHalf, y: number | null): number {
  let umax = -Infinity;
  for (let i = 1; i < h.pts.length - 1; i++) umax = Math.max(umax, h.pts[i][0]);
  const tol = 1e-6 + 1e-3 * umax;
  let k = -1;
  for (let i = 1; i < h.pts.length - 1; i++)
    if (h.pts[i][0] >= umax - tol)
      if (
        k < 0 ||
        (y !== null && Math.abs(h.pts[i][1] - y) < Math.abs(h.pts[k][1] - y))
      )
        k = i;
  if (k < 0 || y === null) return k;
  h.pts[k] = [h.pts[k][0], y];
  const gap = 1e-3;
  for (let i = k - 1; i >= 1 && h.pts[i][0] >= umax - tol; i--)
    if (h.pts[i][1] < h.pts[i + 1][1] + gap)
      h.pts[i] = [h.pts[i][0], h.pts[i + 1][1] + gap];
  for (let i = k + 1; i < h.pts.length - 1 && h.pts[i][0] >= umax - tol; i++)
    if (h.pts[i][1] > h.pts[i - 1][1] - gap)
      h.pts[i] = [h.pts[i][0], h.pts[i - 1][1] - gap];
  // the points next to it further in: a point on the upper side below the moved one (or on the
  // lower side above it) would turn the path back and fold the skin; it goes onto the moved point
  // (the loft welds the two, so that band has no faces there)
  const yk = h.pts[k][1];
  for (let i = k - 1; i >= 1; i--) {
    if (h.pts[i][1] >= yk + gap) break;
    h.pts[i] = [h.pts[k][0], yk];
  }
  for (let i = k + 1; i < h.pts.length - 1; i++) {
    if (h.pts[i][1] <= yk - gap) break;
    h.pts[i] = [h.pts[k][0], yk];
  }
  return k;
}

function faultCause(
  body: SoftBody,
  creases: string[],
  bumps: string[],
  stations: { z: number; half: number }[] = [],
  widest = 0,
  spacing = 0.5,
): string {
  const f = body.mesh.check?.faults?.[0] as { at?: number[] } | undefined;
  if (!f?.at) return "cause: not found (no fault position)";
  const at = f.at;
  let best = { name: "", d: Infinity };
  for (const l of body.lines) {
    const short = l.name.replace(/^[^:]*:/, "");
    const isCrease = creases.some((c) => short.startsWith(`crease.${c}`));
    const isBump = bumps.some((b) => short.includes(`bump.${b}`));
    if (!isCrease && !isBump) continue;
    for (const p of l.points) {
      const d = Math.hypot(p[0] - at[0], p[1] - at[1], p[2] - at[2]);
      if (d < best.d) best = { name: short, d };
    }
  }
  if (!best.name)
    return `cause: the fault at [${at.map((v) => r3(v)).join(", ")}] is not near a crease or bump: check the outlines there`;
  const kind = best.name.startsWith("crease.") ? "crease" : "bump";
  // fade helps only where the section is narrow; where it is wide, the crease's own line is the fault
  const st = stations.length
    ? stations.reduce((p, q) =>
        Math.abs(q.z - at[2]) < Math.abs(p.z - at[2]) ? q : p,
      )
    : null;
  const narrow = st !== null && widest > 0 && st.half < 0.25 * widest;
  const cname = best.name.replace(/^crease\./, "").replace(/_[lr]$/, "");
  const line = body.lines.find((l) => l.name.endsWith(best.name));
  const zs = line ? line.points.map((p) => p[2]) : [at[2]];
  const lo = Math.min(...zs);
  const hi = Math.max(...zs);
  const cut: [number, number] =
    at[2] - lo >= hi - at[2]
      ? [r3(lo), r3(at[2] - spacing)]
      : [r3(at[2] + spacing), r3(hi)];
  const fix =
    kind !== "crease"
      ? "trace the bump inside the body's own outline"
      : narrow
        ? `the section is narrow there (half width ${r3(st!.half)} m of ${r3(widest)} m): give the crease fade over ${r3(st!.half)} m, or start its line further from the end`
        : `the section is wide there (half width ${st ? r3(st.half) : "?"} m), so fade does not apply: stop the crease before the fault with { "name": "${cname}", ..., "z": [${cut.join(", ")}] }, or trace its line inside the plan's outline there`;
  return `cause: most likely ${kind} ${best.name} (${r3(best.d)} m from the fault at [${at.map((v) => r3(v)).join(", ")}]); ${fix}`;
}
