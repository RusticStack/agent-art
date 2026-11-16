// A profile body whose flat sides fall to the outline in a shaped border: the border is offset
// rings of the outline (wavefront.ts), each ring a flat facet per outline edge, the middle one
// flat face (or one per piece where the body is narrow, or flat strips where a swell changes
// the thickness).
//   profile { outline, width, holes?, border: { width, drop, facets?, profile?, side?, stretches? }, proud? }
// - width (border): how far in from the outline the border reaches, metres; stretches give
//   other widths over named outline sides ({ sides: [..] } or { from, to } in the outline's
//   order); 0 leaves that stretch upright to the face.
// - drop: how far the face falls from the middle to the outline's edge, metres.
// - profile: "chamfer" (straight, default 1 facet), "round" (convex quarter, default 3 facets),
//   "cove" (concave quarter, default 3 facets).
// - side: "both" (default) or one flat side by its word ("left"); the other side stays flat.
// - proud: the piece stands this far off the face behind it: the border's drop must stay under it.
// Holes get the border on their own edges too (a loop: a guard, a ring handle).
// Faces: the wall keeps the outline's side names, holes "hole<k>.<name>", the middle
// side_<word>, the border facets border_<word> (pillow_<word> for across: { pillow }).

import type { Cad, Vec3 } from "../backends/cad.ts";
import { KernelError, fmt } from "../kernel/exact/errors.ts";
import { Part } from "../kernel/exact/part.ts";
import { resolveSection, samples } from "../kernel/exact/section.ts";
import type {
  CircleSpec,
  LoopSpec,
  PlaneName,
  V2,
} from "../kernel/exact/section.ts";
import { directionWord } from "../place/frame.ts";
import { addRefLine, planeAxes } from "./refs.ts";
import { SweepError, loopArea, sweep } from "./wavefront.ts";
import type { SweepLoop } from "./wavefront.ts";

export type BorderProfile = "chamfer" | "round" | "cove";

export interface BorderStretch {
  sides?: string[];
  from?: string;
  to?: string;
  width: number;
}

export interface BorderSpec {
  width: number;
  drop: number;
  facets?: number;
  profile?: BorderProfile;
  side?: string;
  stretches?: BorderStretch[];
}

const sub = (a: V2, b: V2): V2 => [a[0] - b[0], a[1] - b[1]];
const len = (a: V2) => Math.hypot(a[0], a[1]);
const cross2 = (a: V2, b: V2) => a[0] * b[1] - a[1] * b[0];
const dot2 = (a: V2, b: V2) => a[0] * b[0] + a[1] * b[1];

function bad(id: string, cause: string, retry: string): never {
  throw new KernelError(
    "profile.border",
    `profile "${id}": ${cause}`,
    "",
    retry,
  );
}

/** A digit name ("3", "hole0.3") as the profile names it ("side_3", "hole0.side_3"). */
const sideName = (n: string) =>
  n.replace(
    /^((?:hole\d+\.)?)(\d+)$/,
    (_, p: string, k: string) => `${p}side_${k}`,
  );

export interface PolyLoop {
  pts: V2[];
  names: string[];
}

/**
 * The outline and holes as polylines (arcs in pieces of at most `deg` degrees): the outer loop
 * counter-clockwise, holes clockwise, each edge with its side name; and the side names in the
 * outline's own order.
 */
export function sectionPolylines(
  outline: LoopSpec,
  holes: (LoopSpec | CircleSpec)[] = [],
  deg = 12,
): { loops: PolyLoop[]; order: string[] } {
  const r = resolveSection({ ...outline, holes, plane: "front" } as never);
  const order: string[] = [];
  const loops = r.loops.map((loop, k) => {
    const pts: V2[] = [];
    const names: string[] = [];
    for (const p of loop) {
      if (k === 0 && !order.includes(sideName(p.name)))
        order.push(sideName(p.name));
      let n = 1;
      if (p.kind === "arc") {
        const a0 = Math.atan2(p.a[1] - p.c[1], p.a[0] - p.c[0]);
        const a1 = Math.atan2(p.b[1] - p.c[1], p.b[0] - p.c[0]);
        let sw = Math.abs(a1 - a0);
        if (sw > Math.PI) sw = 2 * Math.PI - sw;
        n = Math.max(2, Math.ceil((sw * 180) / Math.PI / deg));
      } else if (p.kind === "circle") n = Math.ceil(360 / deg);
      const s = samples(p, n);
      for (const q of s.slice(0, -1)) {
        pts.push(q);
        names.push(sideName(p.name));
      }
    }
    const ccw = loopArea(pts) > 0;
    // outer counter-clockwise, holes clockwise
    if (ccw !== (k === 0)) {
      const n = pts.length;
      const P = pts.slice().reverse();
      const N = names.slice().reverse();
      return { pts: P, names: P.map((_, j) => N[(j + 1) % n]!) };
    }
    return { pts, names };
  });
  return { loops, order };
}

/** Ring k of `steps`: [inset fraction, height fraction] (0 at the outline's edge, 1 the middle). */
export function ringAt(
  profile: BorderProfile,
  steps: number,
  k: number,
): [number, number] {
  const t = k / steps;
  if (profile === "chamfer") return [t, t];
  const th = (t * Math.PI) / 2;
  if (profile === "round") return [1 - Math.cos(th), Math.sin(th)];
  return [Math.sin(th), 1 - Math.cos(th)];
}

/**
 * Splits a simple polygon by the line x = c into the pieces on each side. Points may carry more
 * values after x and y (a facet's ring fraction): a new point takes them in proportion.
 */
export function splitByLine<P extends number[]>(poly: P[], c: number): P[][] {
  const eps = 1e-12;
  const side = (p: P) => (p[0]! > c + eps ? 1 : p[0]! < c - eps ? -1 : 0);
  const n = poly.length;
  if (poly.every((p) => side(p) >= 0) || poly.every((p) => side(p) <= 0))
    return [poly];
  const nb = (i: number, d: number) => {
    for (let k = 1; k < n; k++) {
      const s = side(poly[(i + d * k + n * k) % n]!);
      if (s) return s;
    }
    return 0;
  };
  const A: { p: P; x: boolean }[] = [];
  for (let i = 0; i < n; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % n]!;
    const s = side(p);
    A.push({ p, x: s === 0 && nb(i, -1) * nb(i, 1) < 0 });
    const sq = side(q);
    if (s * sq < 0) {
      const t = (c - p[0]!) / (q[0]! - p[0]!);
      A.push({
        p: p.map((x, k) => (k === 0 ? c : x + (q[k]! - x) * t)) as P,
        x: true,
      });
    }
  }
  const xs = A.map((_, i) => i).filter((i) => A[i]!.x);
  xs.sort((a, b) => A[a]!.p[1]! - A[b]!.p[1]!);
  const partner = new Map<number, number>();
  for (let k = 0; k + 1 < xs.length; k += 2) {
    partner.set(xs[k]!, xs[k + 1]!);
    partner.set(xs[k + 1]!, xs[k]!);
  }
  const m = A.length;
  const seen = new Array<boolean>(m).fill(false);
  const out: P[][] = [];
  for (let s = 0; s < m; s++) {
    if (seen[s] || A[s]!.x) continue;
    const piece: P[] = [];
    let k = s;
    for (let guard = 0; guard < 4 * m; guard++) {
      piece.push(A[k]!.p);
      seen[k] = true;
      if (A[k]!.x && partner.has(k)) {
        const j = partner.get(k)!;
        piece.push(A[j]!.p);
        k = (j + 1) % m;
      } else k = (k + 1) % m;
      if (k === s) break;
    }
    if (Math.abs(loopArea(piece as unknown as V2[])) > 1e-14) out.push(piece);
  }
  return out;
}

/** Triangles of a simple counter-clockwise polygon, the ear with the shortest new edge first. */
export function triangulate(poly: V2[]): [number, number, number][] {
  const idx = poly.map((_, i) => i);
  const out: [number, number, number][] = [];
  const same = (p: V2, q: V2) =>
    Math.abs(p[0] - q[0]) < 1e-13 && Math.abs(p[1] - q[1]) < 1e-13;
  const inTri = (p: V2, a: V2, b: V2, c: V2) =>
    cross2(sub(b, a), sub(p, a)) > 1e-14 &&
    cross2(sub(c, b), sub(p, b)) > 1e-14 &&
    cross2(sub(a, c), sub(p, c)) > 1e-14;
  const onSeg = (p: V2, a: V2, c: V2) => {
    const e = sub(c, a);
    const l2 = dot2(e, e);
    const t = dot2(sub(p, a), e) / l2;
    return (
      t > -1e-9 && t < 1 + 1e-9 && Math.abs(cross2(e, sub(p, a))) <= 1e-9 * l2
    );
  };
  while (idx.length > 3) {
    let best = -1;
    let bestL = Infinity;
    const m = idx.length;
    for (let k = 0; k < m; k++) {
      const a = poly[idx[(k - 1 + m) % m]!]!;
      const b = poly[idx[k]!]!;
      const c = poly[idx[(k + 1) % m]!]!;
      if (cross2(sub(b, a), sub(c, b)) <= 1e-16) continue;
      let ear = true;
      for (let t = 0; t < m && ear; t++) {
        const q = idx[t]!;
        if (
          q === idx[(k - 1 + m) % m] ||
          q === idx[k] ||
          q === idx[(k + 1) % m]
        )
          continue;
        const p = poly[q]!;
        // a bridge's twin point lies on the ear's corner: not inside it
        if (same(p, a) || same(p, b) || same(p, c)) continue;
        if (inTri(p, a, b, c) || onSeg(p, a, c)) ear = false;
      }
      if (!ear) continue;
      const L = len(sub(c, a));
      if (L < bestL) {
        bestL = L;
        best = k;
      }
    }
    if (best < 0) best = 0;
    out.push([idx[(best - 1 + m) % m]!, idx[best]!, idx[(best + 1) % m]!]);
    idx.splice(best, 1);
  }
  out.push([idx[0]!, idx[1]!, idx[2]!]);
  return out;
}

function segCross(p: V2, p2: V2, q: V2, q2: V2): boolean {
  const r = sub(p2, p);
  const s = sub(q2, q);
  const den = cross2(r, s);
  if (Math.abs(den) < 1e-18) return false;
  const t = cross2(sub(q, p), s) / den;
  const u = cross2(sub(q, p), r) / den;
  return t > 1e-9 && t < 1 - 1e-9 && u > 1e-9 && u < 1 - 1e-9;
}

/** One polygon from an outer loop and clockwise holes, each hole joined by a twin bridge edge. */
export function bridged(outer: V2[], holes: V2[][]): V2[] {
  let poly = outer.slice();
  const all = [outer, ...holes];
  for (const h of holes) {
    let best: [number, number] | null = null;
    let bl = Infinity;
    for (let i = 0; i < h.length; i++)
      for (let j = 0; j < poly.length; j++) {
        const a = h[i]!;
        const b = poly[j]!;
        const l = len(sub(a, b));
        if (l >= bl) continue;
        let ok = true;
        for (const lp of [...all, poly])
          for (let k = 0; k < lp.length && ok; k++)
            if (segCross(a, b, lp[k]!, lp[(k + 1) % lp.length]!)) ok = false;
        if (ok) {
          bl = l;
          best = [i, j];
        }
      }
    if (!best)
      throw new SweepError("a hole could not be joined to its outline");
    const [i, j] = best;
    const hr = [...h.slice(i), ...h.slice(0, i), h[i]!];
    poly = [...poly.slice(0, j + 1), ...hr, poly[j]!, ...poly.slice(j + 1)];
  }
  return poly;
}

export function pointIn(poly: V2[], p: V2): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (
      a[1] > p[1] !== b[1] > p[1] &&
      p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]
    )
      c = !c;
  }
  return c;
}

export interface BorderBuild {
  outline: LoopSpec;
  holes?: (LoopSpec | CircleSpec)[];
  plane: PlaneName;
  width: number;
  centre: number;
  /** Middle thickness at u. */
  widthAt: (u: number) => number;
  /** u range where the thickness changes, or null. */
  changes: [number, number] | null;
  /** Border width of an outline edge (its side name, the u of its middle). */
  weight: (name: string, u: number) => number;
  drop: number;
  /** The drop scales with the thickness where a swell changes it. */
  scaleDrop: boolean;
  profile: BorderProfile;
  facets: number;
  sides: { plus: boolean; minus: boolean };
  /** Name word for the facets: "border" or "pillow". */
  word: string;
  /** The middle's offset along the normal at x (a swell with centres). */
  centreAt?: (x: number) => number;
  /**
   * The axis the thickness changes along: the outline plane's u (default), v, or a stated
   * direction from a point (the work's x is metres along it from that point).
   */
  along?: SwellAlong;
  /** More places (along the axis) where the thickness may bend: stations, both sides of a step. */
  extraCuts?: number[];
  /** Rings as [inset fraction, height fraction] pairs from the edge (0, 0) to the middle (1, 1). */
  rings?: [number, number][];
  /** Face names by kind instead of the side, middle and facet names. */
  faceName?: (kind: "wall" | "plus" | "minus" | "facet") => string;
  /** Facets split at every cut into flat pieces (a swell with hard steps); else bent there. */
  splitFacets?: boolean;
  /**
   * Only the outline between two places along the axis (a run between hard steps): the edges
   * on those lines stand upright (no border) and take the names given.
   */
  clip?: ClipRun;
}

export interface ClipRun {
  lo: number;
  hi: number;
  loName: string;
  hiName: string;
}

type WorkLoop = { pts: V2[]; names: string[]; w: number[] };

/** A direction in the side view (unit) and the point its distances count from. */
export interface AxisDir {
  d: V2;
  o: V2;
}
export type SwellAlong = "u" | "v" | AxisDir;

/** The direction of an axis: null for u (the work is the side view itself). */
export function axisDir(a: SwellAlong | undefined): AxisDir | null {
  if (a === undefined || a === "u") return null;
  if (a === "v") return { d: [0, 1], o: [0, 0] };
  return a;
}
/** Side view point to work point (x along the axis from its point, y a quarter turn on). */
export const toWork = (a: AxisDir, p: V2): V2 => [
  (p[0] - a.o[0]) * a.d[0] + (p[1] - a.o[1]) * a.d[1],
  (p[0] - a.o[0]) * -a.d[1] + (p[1] - a.o[1]) * a.d[0],
];
/** Work point back to the side view. */
export const fromWork = (a: AxisDir, x: number, y: number): V2 => [
  a.o[0] + x * a.d[0] + y * -a.d[1],
  a.o[1] + x * a.d[1] + y * a.d[0],
];

/** The loops cut to lo <= x <= hi: one outer piece, holes inside kept; the cut edges upright, named. */
function clipLoops(work: WorkLoop[], c: ClipRun): WorkLoop[] {
  const outer = work[0]!;
  let pieces: V2[][] = [outer.pts];
  for (const x of [c.lo, c.hi])
    if (Number.isFinite(x)) pieces = pieces.flatMap((p) => splitByLine(p, x));
  const mid = (p: V2[]) => p.reduce((s, q) => s + q[0], 0) / p.length;
  pieces = pieces.filter((p) => {
    const m = mid(p);
    return m > c.lo && m < c.hi;
  });
  if (pieces.length !== 1)
    throw new SweepError(
      `the outline crosses a step line in ${pieces.length} pieces`,
    );
  const pts = pieces[0]!;
  const on = (p: V2, x: number) => Math.abs(p[0] - x) < 1e-9;
  const names: string[] = [];
  const w: number[] = [];
  const n0 = outer.pts.length;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const q = pts[(i + 1) % pts.length]!;
    if (on(a, c.lo) && on(q, c.lo)) {
      names.push(c.loName);
      w.push(0);
      continue;
    }
    if (on(a, c.hi) && on(q, c.hi)) {
      names.push(c.hiName);
      w.push(0);
      continue;
    }
    // the drawn edge this piece lies on
    const m: V2 = [(a[0] + q[0]) / 2, (a[1] + q[1]) / 2];
    let best = 0;
    let bd = Infinity;
    for (let j = 0; j < n0; j++) {
      const s = outer.pts[j]!;
      const e = sub(outer.pts[(j + 1) % n0]!, s);
      const t = Math.max(0, Math.min(1, dot2(sub(m, s), e) / dot2(e, e)));
      const d = len(sub(m, [s[0] + e[0] * t, s[1] + e[1] * t]));
      if (d < bd) {
        bd = d;
        best = j;
      }
    }
    names.push(outer.names[best]!);
    w.push(outer.w[best]!);
  }
  const out: WorkLoop[] = [{ pts, names, w }];
  for (const h of work.slice(1)) {
    const xs = h.pts.map((p) => p[0]);
    if (Math.min(...xs) >= c.lo && Math.max(...xs) <= c.hi) out.push(h);
    else if (Math.max(...xs) > c.lo && Math.min(...xs) < c.hi)
      throw new SweepError("an opening crosses a step line");
  }
  return out;
}

export interface BorderInfo {
  faces: number;
  facetFaces: number;
  middle: { plus: number; minus: number };
  middleArea: number;
  area: number;
  events: number;
  plusName: string;
  minusName: string;
  facetNames: string[];
  wmin: number;
  wmax: number;
}

/** Builds the bordered body as one closed solid of flat faces. */
export function buildBorderBody(
  cad: Cad,
  id: string,
  b: BorderBuild,
): { part: Part; info: BorderInfo } {
  // Rings that meet exactly at the middle (a loop whose section is half its depth) leave a
  // middle of no width; the sweep then runs a hair past the meeting so they merge into a ridge,
  // or stops a hair short of it.
  let first: unknown;
  for (const sc of [1, 1.002, 0.998]) {
    try {
      return borderBodyAt(cad, id, b, sc);
    } catch (e) {
      first ??= e;
    }
  }
  throw first;
}

/** How far a swell's flat strips may stand off its thickness curve, metres (0.05 mm). */
export const SWELL_CHORD = 0.00005;

/**
 * Where a bordered swell's thickness is cut into flat strips: both ends of the change, every
 * stated place (stations, both sides of a step), and between those as few cuts as keep each
 * straight strip within SWELL_CHORD of the faces (the middle's offset plus or minus half the
 * thickness). A straight blend needs no cut between its stations, so its faces stay whole and
 * mesh as few large triangles (cuts every 4 mm split every edge and face into strips).
 */
export function swellCuts(
  changes: [number, number],
  extra: number[],
  widthAt: (u: number) => number,
  centreAt?: (u: number) => number,
): number[] {
  const [lo, hi] = changes;
  const all = [lo, hi, ...extra].sort((p, q) => p - q);
  const fixed = all.filter((c, i) => i === 0 || c - all[i - 1]! > 2e-6);
  const out: number[] = [fixed[0]!];
  for (let s = 0; s + 1 < fixed.length; s++) {
    const a = fixed[s]!;
    const b = fixed[s + 1]!;
    if (a >= lo - 1e-12 && b <= hi + 1e-12) {
      // the faces' places at fine samples; a strip from sample i to j is kept while every sample
      // between lies within the chord of the straight line
      const n = Math.max(8, Math.ceil((b - a) / 0.00025));
      const us = Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
      const hw = us.map((u) => widthAt(u) / 2);
      const cs = us.map((u) => (centreAt ? centreAt(u) : 0));
      const fits = (i: number, j: number) => {
        for (let k = i + 1; k < j; k++) {
          const t = (us[k]! - us[i]!) / (us[j]! - us[i]!);
          const dh = Math.abs(hw[i]! + (hw[j]! - hw[i]!) * t - hw[k]!);
          const dc = Math.abs(cs[i]! + (cs[j]! - cs[i]!) * t - cs[k]!);
          if (dh + dc > SWELL_CHORD) return false;
        }
        return true;
      };
      let i = 0;
      while (i < n) {
        let j = i + 1;
        while (j < n && fits(i, j + 1)) j++;
        if (j < n) out.push(us[j]!);
        i = j;
      }
    }
    out.push(b);
  }
  return out;
}

function borderBodyAt(
  cad: Cad,
  id: string,
  b: BorderBuild,
  sc: number,
): { part: Part; info: BorderInfo } {
  const { loops: drawn } = sectionPolylines(b.outline, b.holes ?? []);
  // thickness along v: the work is done turned a quarter (x = v, y = -u), which keeps the
  // loops' turning; points go back through `P`
  const rot = axisDir(b.along);
  const loops = rot
    ? drawn.map((l) => ({
        pts: l.pts.map((p) => toWork(rot, p)),
        names: l.names,
      }))
    : drawn;
  // weights from the drawn edges (before any split), so a split edge keeps one width
  let work = loops.map((l) => ({
    pts: l.pts,
    names: l.names,
    w: l.pts.map((p, i) => {
      const q = l.pts[(i + 1) % l.pts.length]!;
      const w = b.weight(l.names[i]!, (p[0] + q[0]) / 2);
      return w;
    }),
  }));
  if (b.clip) work = clipLoops(work, b.clip);
  // a swell: the thickness as straight pieces between cuts across u, and every edge split at
  // the cuts, so each strip of the middle is one flat face
  let cuts: number[] = [];
  if (b.changes && b.changes[1] > b.changes[0])
    cuts = swellCuts(b.changes, b.extraCuts ?? [], b.widthAt, b.centreAt);
  else if (b.extraCuts?.length) cuts = [...b.extraCuts].sort((p, q) => p - q);
  if (cuts.length) {
    for (const l of work) {
      const P: V2[] = [];
      const N: string[] = [];
      const Wt: number[] = [];
      const n = l.pts.length;
      for (let i = 0; i < n; i++) {
        const a = l.pts[i]!;
        const q = l.pts[(i + 1) % n]!;
        P.push(a);
        N.push(l.names[i]!);
        Wt.push(l.w[i]!);
        const lo2 = Math.min(a[0], q[0]);
        const hi2 = Math.max(a[0], q[0]);
        const cs = cuts.filter((c) => c > lo2 + 1e-9 && c < hi2 - 1e-9);
        if (a[0] > q[0]) cs.reverse();
        for (const c of cs) {
          const t = (c - a[0]) / (q[0] - a[0]);
          P.push([c, a[1] + (q[1] - a[1]) * t]);
          N.push(l.names[i]!);
          Wt.push(l.w[i]!);
        }
      }
      l.pts = P;
      l.names = N;
      l.w = Wt;
    }
  }
  const Hs = cuts.map((c) => b.widthAt(c));
  const Hpl = (u: number): number => {
    if (!cuts.length) return b.widthAt(u);
    if (u <= cuts[0]!) return Hs[0]!;
    if (u >= cuts[cuts.length - 1]!) return Hs[Hs.length - 1]!;
    let i = 0;
    while (cuts[i + 1]! < u) i++;
    const t = (u - cuts[i]!) / (cuts[i + 1]! - cuts[i]!);
    return Hs[i]! + (Hs[i + 1]! - Hs[i]!) * t;
  };
  // the middle's offset, straight between the same cuts
  const Cs = b.centreAt ? cuts.map((c) => b.centreAt!(c)) : null;
  const Cpl = (u: number): number => {
    if (!b.centreAt) return 0;
    if (!cuts.length) return b.centreAt(u);
    if (u <= cuts[0]!) return Cs![0]!;
    if (u >= cuts[cuts.length - 1]!) return Cs![Cs!.length - 1]!;
    let i = 0;
    while (cuts[i + 1]! < u) i++;
    const t = (u - cuts[i]!) / (cuts[i + 1]! - cuts[i]!);
    return Cs![i]! + (Cs![i + 1]! - Cs![i]!) * t;
  };
  const steps = b.rings ? b.rings.length - 1 : b.facets;
  const rings = b.rings
    ? b.rings
    : Array.from({ length: steps + 1 }, (_, k) => ringAt(b.profile, steps, k));
  const g = (tau: number): number => {
    if (tau >= 1) return 1;
    for (let k = 1; k <= steps; k++) {
      const [f0, h0] = rings[k - 1]!;
      const [f1, h1] = rings[k]!;
      if (tau <= f1 + 1e-15)
        return h0 + ((h1 - h0) * (tau - f0)) / Math.max(f1 - f0, 1e-15);
    }
    return 1;
  };
  const D = (u: number) => (b.scaleDrop ? (b.drop * Hpl(u)) / b.width : b.drop);
  const half = (s: 1 | -1, tau: number, u: number) => {
    const bordered = s > 0 ? b.sides.plus : b.sides.minus;
    return Hpl(u) / 2 - (bordered ? D(u) * (1 - g(tau)) : 0);
  };
  // the sweep
  let base = 0;
  const srcName: string[] = [];
  const sl: SweepLoop[] = work.map((l) => {
    const s: SweepLoop = {
      pts: l.pts,
      w: l.w,
      src: l.pts.map((_, i) => base + i),
    };
    for (const nm of l.names) srcName.push(nm);
    base += l.pts.length;
    return s;
  });
  let sw;
  try {
    sw = sweep(
      sl,
      rings.slice(1).map((r) => r[0] * sc),
    );
  } catch (e) {
    if (e instanceof SweepError)
      bad(
        id,
        `the border's rings could not be made: ${e.message}.`,
        "check that the outline does not cross itself; give a narrower border width",
      );
    throw e;
  }
  const ax = planeAxes(b.plane);
  const c0 = b.centre;
  const points: Vec3[] = [];
  const index = new Map<string, number>();
  const P = (x: number, y: number, n0: number): number => {
    // turned work goes back to the plane's u and v; a centre offset follows the cut strips
    const [u, v] = rot ? fromWork(rot, x, y) : [x, y];
    const nn = b.centreAt ? n0 + Cpl(x) : n0;
    const p: Vec3 = [
      ax.u[0] * u + ax.v[0] * v + ax.n[0] * (c0 + nn),
      ax.u[1] * u + ax.v[1] * v + ax.n[1] * (c0 + nn),
      ax.u[2] * u + ax.v[2] * v + ax.n[2] * (c0 + nn),
    ];
    const key = p.map((x) => Math.round(x * 1e10)).join(",");
    const got = index.get(key);
    if (got !== undefined) return got;
    points.push(p);
    index.set(key, points.length - 1);
    return points.length - 1;
  };
  const polys: number[][] = [];
  // walls
  for (const l of work) {
    const n = l.pts.length;
    for (let i = 0; i < n; i++) {
      const a = l.pts[i]!;
      const q = l.pts[(i + 1) % n]!;
      polys.push([
        P(a[0], a[1], -half(-1, 0, a[0])),
        P(q[0], q[1], -half(-1, 0, q[0])),
        P(q[0], q[1], half(1, 0, q[0])),
        P(a[0], a[1], half(1, 0, a[0])),
      ]);
    }
  }
  // caps: the middle (or the whole outline on a side without a border)
  const group = (ls: V2[][]) => {
    const outers = ls.filter((l) => loopArea(l) > 0);
    const holes = ls.filter((l) => loopArea(l) < 0);
    return outers.map((o) => ({
      outer: o,
      holes: holes.filter((h) => pointIn(o, h[0]!)),
    }));
  };
  const capPieces = (ls: V2[][]): V2[][] => {
    const out: V2[][] = [];
    for (const { outer, holes } of group(ls)) {
      if (cuts.length) {
        // with openings: the middle in triangles first (bridged), each split at the cuts
        let pieces = [outer];
        if (holes.length) {
          const poly = bridged(outer, holes);
          pieces = triangulate(poly).map(([i, j, k]) => [
            poly[i]!,
            poly[j]!,
            poly[k]!,
          ]);
        }
        for (const c of cuts) pieces = pieces.flatMap((p) => splitByLine(p, c));
        out.push(...pieces);
      } else if (holes.length) {
        const poly = bridged(outer, holes);
        for (const [i, j, k] of triangulate(poly))
          out.push([poly[i]!, poly[j]!, poly[k]!]);
      } else out.push(outer);
    }
    return out;
  };
  // a facet edge that crosses a cut is bent there (the thickness has a corner at each cut)
  const atCuts = (
    pts: [number, number, number][],
  ): [number, number, number][] => {
    if (!cuts.length) return pts;
    const out: [number, number, number][] = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]!;
      const q = pts[(i + 1) % pts.length]!;
      out.push(p);
      const lo = Math.min(p[0], q[0]);
      const hi = Math.max(p[0], q[0]);
      const cs = cuts.filter((c) => c > lo + 1e-12 && c < hi - 1e-12);
      if (p[0] > q[0]) cs.reverse();
      for (const c of cs) {
        const t = (c - p[0]) / (q[0] - p[0]);
        out.push([c, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t]);
      }
    }
    return out;
  };
  const middle = { plus: 0, minus: 0 };
  let middleArea = 0;
  for (const s of [1, -1] as const) {
    const bordered = s > 0 ? b.sides.plus : b.sides.minus;
    const ls = bordered ? sw.top : work.map((l) => l.pts);
    const caps = capPieces(ls);
    const pieces = group(ls).length;
    if (s > 0) middle.plus = pieces;
    else middle.minus = pieces;
    if (s > 0)
      middleArea = group(sw.top).reduce(
        (a, g2) =>
          a +
          loopArea(g2.outer) +
          g2.holes.reduce((x, h) => x + loopArea(h), 0),
        0,
      );
    for (const c of caps) {
      const q = c.map((p) => P(p[0], p[1], s * half(s, 1, p[0])));
      polys.push(s > 0 ? q : q.reverse());
    }
    if (!bordered) continue;
    for (const f of sw.facets) {
      // split at the cuts: each piece lies between two cuts, where the height is linear in u and
      // in the ring fraction, so it is flat (bending one face across a step made faces whose
      // projection folded over itself)
      const pieces = b.splitFacets
        ? cuts.reduce((ps, c) => ps.flatMap((p) => splitByLine(p, c)), [
            f.pts,
          ] as [number, number, number][][])
        : [atCuts(f.pts)];
      for (const piece of pieces) {
        const q = piece.map((p) => P(p[0], p[1], s * half(s, p[2] / sc, p[0])));
        polys.push(s > 0 ? q : q.reverse());
      }
    }
  }
  const faces = closeFaces(points, polys);
  const word = (v: Vec3) => directionWord(v);
  const plusName = `side_${word(ax.n)}`;
  const minusName = `side_${word([-ax.n[0], -ax.n[1], -ax.n[2]])}`;
  const facetPlus = `${b.word}_${word(ax.n)}`;
  const facetMinus = `${b.word}_${word([-ax.n[0], -ax.n[1], -ax.n[2]])}`;
  const allPts = work.flatMap((l) => l.pts);
  const allNames = work.flatMap((l) => l.names);
  const nearestSide = (u: number, v: number): string => {
    let best = 0;
    let bd = Infinity;
    let k = 0;
    for (const l of work) {
      const n = l.pts.length;
      for (let i = 0; i < n; i++, k++) {
        const a = l.pts[i]!;
        const q = l.pts[(i + 1) % n]!;
        const e = sub(q, a);
        const t = Math.max(
          0,
          Math.min(1, dot2(sub([u, v], a), e) / dot2(e, e)),
        );
        const d = len(sub([u, v], [a[0] + e[0] * t, a[1] + e[1] * t]));
        if (d < bd) {
          bd = d;
          best = k;
        }
      }
    }
    return allNames[best]!;
  };
  void allPts;
  const dot3 = (a: Vec3, c: Vec3) => a[0] * c[0] + a[1] * c[1] + a[2] * c[2];
  let part: Part;
  try {
    part = Part.polyhedron(cad, {
      id,
      points,
      faces,
      merge: true,
      name: (f) => {
        const a = dot3(f.normal, ax.n);
        const u0 = dot3(f.centre, ax.u);
        const v0 = dot3(f.centre, ax.v);
        // in the work's own coordinates (turned when the thickness runs along v)
        const [u, v] = rot ? toWork(rot, [u0, v0]) : [u0, v0];
        const fn = b.faceName;
        if (Math.abs(a) < 0.02) return fn ? fn("wall") : nearestSide(u, v);
        const s = a > 0 ? 1 : -1;
        const h = s * (dot3(f.centre, ax.n) - c0 - Cpl(u));
        if (h >= half(s, 1, u) - 1e-7)
          return fn
            ? fn(s > 0 ? "plus" : "minus")
            : s > 0
              ? plusName
              : minusName;
        return fn ? fn("facet") : s > 0 ? facetPlus : facetMinus;
      },
    });
  } catch (e) {
    bad(
      id,
      `the bordered body did not close: ${(e as Error).message}.`,
      "give a narrower border width or fewer facets; check that the outline does not cross itself",
    );
  }
  const items = part.faces({}).items;
  const ws = work.flatMap((l) => l.w);
  return {
    part,
    info: {
      faces: items.length,
      facetFaces: items.filter((f) => f.base.includes(`:${b.word}_`)).length,
      middle,
      middleArea,
      area: work.reduce((a, l) => a + loopArea(l.pts), 0),
      events: sw.events,
      plusName: `${id}:${plusName}`,
      minusName: `${id}:${minusName}`,
      facetNames: [
        ...(b.sides.plus ? [`${id}:${facetPlus}`] : []),
        ...(b.sides.minus ? [`${id}:${facetMinus}`] : []),
      ],
      wmin: Math.min(...ws),
      wmax: Math.max(...ws),
    },
  };
}

/**
 * Faces that close: every point that lies on another face's edge is put into that edge (no
 * T-junction), and faces whose points do not lie in one plane are split into triangles.
 */
export function closeFaces(points: Vec3[], polys: number[][]): number[][] {
  // a grid of points for the edge search
  const cell = 0.002;
  const grid = new Map<string, number[]>();
  const key = (x: number, y: number, z: number) =>
    `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
  points.forEach((p, i) => {
    const k = key(p[0], p[1], p[2]);
    const l = grid.get(k);
    if (l) l.push(i);
    else grid.set(k, [i]);
  });
  const onEdge = (a: number, c: number): number[] => {
    const A = points[a]!;
    const C = points[c]!;
    const lo = [0, 1, 2].map((k) => Math.min(A[k]!, C[k]!) - 1e-9);
    const hi = [0, 1, 2].map((k) => Math.max(A[k]!, C[k]!) + 1e-9);
    const e = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
    const l2 = e[0]! * e[0]! + e[1]! * e[1]! + e[2]! * e[2]!;
    if (l2 < 1e-24) return [];
    const found: [number, number][] = [];
    for (let x = Math.floor(lo[0]! / cell); x <= Math.floor(hi[0]! / cell); x++)
      for (
        let y = Math.floor(lo[1]! / cell);
        y <= Math.floor(hi[1]! / cell);
        y++
      )
        for (
          let z = Math.floor(lo[2]! / cell);
          z <= Math.floor(hi[2]! / cell);
          z++
        )
          for (const i of grid.get(`${x},${y},${z}`) ?? []) {
            if (i === a || i === c) continue;
            const P = points[i]!;
            const d = [P[0] - A[0], P[1] - A[1], P[2] - A[2]];
            const t = (d[0]! * e[0]! + d[1]! * e[1]! + d[2]! * e[2]!) / l2;
            if (t <= 1e-9 || t >= 1 - 1e-9) continue;
            const q = [d[0]! - e[0]! * t, d[1]! - e[1]! * t, d[2]! - e[2]! * t];
            if (Math.hypot(q[0]!, q[1]!, q[2]!) < 1e-9) found.push([t, i]);
          }
    return found.sort((p, q) => p[0] - q[0]).map((f) => f[1]);
  };
  const out: number[][] = [];
  for (const f0 of polys) {
    const f: number[] = [];
    for (let i = 0; i < f0.length; i++) {
      const a = f0[i]!;
      const c = f0[(i + 1) % f0.length]!;
      if (a === c) continue;
      f.push(a, ...onEdge(a, c));
    }
    const g = f.filter((x, i) => x !== f[(i + 1) % f.length]);
    if (g.length < 3) continue;
    const pts = g.map((i) => points[i]!);
    // Newell normal and the flatness
    const nn = [0, 0, 0];
    pts.forEach((a, i) => {
      const c = pts[(i + 1) % pts.length]!;
      nn[0] += (a[1] - c[1]) * (a[2] + c[2]);
      nn[1] += (a[2] - c[2]) * (a[0] + c[0]);
      nn[2] += (a[0] - c[0]) * (a[1] + c[1]);
    });
    const nl = Math.hypot(nn[0]!, nn[1]!, nn[2]!);
    if (nl < 1e-18) continue;
    const N = nn.map((x) => x / nl) as Vec3;
    const d0 = N[0] * pts[0]![0] + N[1] * pts[0]![1] + N[2] * pts[0]![2];
    const gap = Math.max(
      ...pts.map((p) => Math.abs(N[0] * p[0] + N[1] * p[1] + N[2] * p[2] - d0)),
    );
    if (gap < 1e-9) {
      out.push(g);
      continue;
    }
    // project on the plane across the largest normal component and cut into triangles
    const k = [0, 1, 2].reduce((m, i) =>
      Math.abs(N[i]!) > Math.abs(N[m]!) ? i : m,
    );
    const [i0, i1] = k === 0 ? [1, 2] : k === 1 ? [2, 0] : [0, 1];
    let p2: V2[] = pts.map((p) => [p[i0]!, p[i1]!]);
    let order = g;
    if (loopArea(p2) < 0) {
      p2 = p2.slice().reverse();
      order = g.slice().reverse();
    }
    const flip = order !== g;
    for (const [a, c, d] of triangulate(p2)) {
      const t = [order[a]!, order[c]!, order[d]!];
      out.push(flip ? t.reverse() : t);
    }
  }
  return out;
}

/** Reads a border statement; refusals name the value and the call that works. */
export function readBorder(
  id: string,
  spec: BorderSpec,
  width: number,
  order: string[],
  plusWord: string,
  minusWord: string,
): {
  profile: BorderProfile;
  facets: number;
  sides: { plus: boolean; minus: boolean };
  weight: (name: string) => number;
  stretchLine: string;
} {
  const fix =
    'give border: { width: 0.006, drop: 0.003, profile: "chamfer" } (width: how far in it reaches, drop: how far it falls)';
  if (!spec || typeof spec !== "object")
    bad(id, "border must be an object.", fix);
  if (!(typeof spec.width === "number" && spec.width >= 0))
    bad(
      id,
      `border width ${JSON.stringify(spec.width)} is not a size of 0 or more.`,
      fix,
    );
  if (!(
    typeof spec.drop === "number" &&
    spec.drop > 0 &&
    spec.drop < width / 2
  ))
    bad(
      id,
      `border drop ${JSON.stringify(spec.drop)} m is not between 0 and half the width (${fmt(width / 2)} m).`,
      fix,
    );
  const profile = spec.profile ?? "chamfer";
  if (!["chamfer", "round", "cove"].includes(profile))
    bad(id, `border profile "${profile}" is not chamfer, round or cove.`, fix);
  const facets = spec.facets ?? (profile === "chamfer" ? 1 : 3);
  if (!(Number.isInteger(facets) && facets >= 1 && facets <= 8))
    bad(
      id,
      `border facets ${JSON.stringify(facets)} is not a whole number from 1 to 8.`,
      fix,
    );
  const sideW = spec.side ?? "both";
  if (![`both`, plusWord, minusWord].includes(sideW))
    bad(
      id,
      `border side "${sideW}" is not "both", "${plusWord}" or "${minusWord}".`,
      `give side: "${plusWord}" for the border on that side only`,
    );
  const sides = {
    plus: sideW === "both" || sideW === plusWord,
    minus: sideW === "both" || sideW === minusWord,
  };
  const map = new Map<string, number>();
  const parts: string[] = [];
  for (const st of spec.stretches ?? []) {
    if (!(typeof st.width === "number" && st.width >= 0))
      bad(
        id,
        `a border stretch has width ${JSON.stringify(st.width)}.`,
        "give each stretch a width of 0 or more",
      );
    let names: string[] = [];
    if (st.sides) names = st.sides.map(String);
    else if (st.from !== undefined && st.to !== undefined) {
      const i = order.indexOf(String(st.from));
      const j = order.indexOf(String(st.to));
      if (i < 0 || j < 0)
        bad(
          id,
          `border stretch from "${st.from}" to "${st.to}": no outline side has that name.`,
          `name sides of the outline: ${order.slice(0, 16).join(", ")}`,
        );
      for (let k = i; ; k = (k + 1) % order.length) {
        names.push(order[k]!);
        if (k === j) break;
      }
    } else
      bad(
        id,
        "a border stretch needs sides: [..] or from and to.",
        'give { from: "front", to: "low", width: 0.008 }',
      );
    for (const n of names) {
      if (!order.includes(n))
        bad(
          id,
          `border stretch side "${n}" is not an outline side.`,
          `name sides of the outline: ${order.slice(0, 16).join(", ")}`,
        );
      map.set(n, st.width);
    }
    parts.push(
      `${fmt(st.width)} m over ${names.length > 3 ? `${names[0]} to ${names[names.length - 1]}` : names.join(", ")}`,
    );
  }
  return {
    profile,
    facets,
    sides,
    weight: (n) => map.get(n) ?? spec.width,
    stretchLine: parts.length ? `; ${parts.join("; ")}` : "",
  };
}

/** The bordered profile: reads the statement, builds it and says what it made. */
export function buildBordered(
  cad: Cad,
  id: string,
  spec: {
    outline: LoopSpec;
    holes?: (LoopSpec | CircleSpec)[];
    plane: PlaneName;
    width: number;
    centre?: number;
    proud?: number;
  },
  border: BorderSpec,
  shape: {
    widthAt: (u: number) => number;
    changes: [number, number] | null;
    centreAt?: (x: number) => number;
    along?: SwellAlong;
    extraCuts?: number[];
    /** Hard steps of the swell (metres along its axis): ramps here, said in the reply. */
    steps?: number[];
  },
): Part {
  const ax = planeAxes(spec.plane);
  const plusWord = directionWord(ax.n);
  const minusWord = directionWord([-ax.n[0], -ax.n[1], -ax.n[2]]);
  const { order } = sectionPolylines(spec.outline, spec.holes ?? []);
  const r = readBorder(id, border, spec.width, order, plusWord, minusWord);
  if (spec.proud !== undefined) {
    if (!(
      typeof spec.proud === "number" &&
      spec.proud > 0 &&
      spec.proud <= spec.width / 2
    ))
      bad(
        id,
        `proud ${JSON.stringify(spec.proud)} m is not between 0 and half the width.`,
        "give proud: 0.004",
      );
    if (border.drop >= spec.proud)
      bad(
        id,
        `the border falls ${fmt(border.drop)} m but the piece stands only ${fmt(spec.proud)} m proud: its edge would sink under the face behind.`,
        `give drop: ${fmt(Math.floor(spec.proud * 0.7 * 1e5) / 1e5)} or less, or proud: ${fmt(border.drop * 1.5)}`,
      );
  }
  const common = {
    outline: spec.outline,
    holes: spec.holes,
    plane: spec.plane,
    width: spec.width,
    centre: spec.centre ?? 0,
    ...(shape.along ? { along: shape.along } : {}),
    weight: (n: string) => r.weight(n),
    drop: border.drop,
    scaleDrop: false,
    profile: r.profile,
    facets: r.facets,
    sides: r.sides,
    word: "border",
  };
  // hard steps: a body per run between steps, each held to its run's width and its end at a
  // step upright, joined: a true step (the face swell.step<k>). When that cannot be made (an
  // opening across a step, an outline that crosses a step line more than twice), each step is
  // a ramp 0.02 mm long, as before
  let stepped: Part | null = null;
  let stepWhy = "";
  if (shape.steps?.length) {
    try {
      stepped = steppedBorder(cad, id, common, shape);
    } catch (e) {
      stepWhy = (e as Error).message.split(". Where")[0]!.slice(0, 160);
    }
  }
  const { part, info } = buildBorderBody(cad, id, {
    ...common,
    widthAt: shape.widthAt,
    changes: shape.changes,
    ...(shape.centreAt ? { centreAt: shape.centreAt } : {}),
    ...(shape.extraCuts ? { extraCuts: shape.extraCuts } : {}),
  });
  const side =
    r.sides.plus && r.sides.minus
      ? "both sides"
      : `the ${r.sides.plus ? plusWord : minusWord} side`;
  let line = `border: ${fmt(info.wmax)} m wide${info.wmin < info.wmax - 1e-9 ? ` (least ${fmt(info.wmin)} m)` : ""} ${r.profile} in ${r.facets} facet(s), falling ${fmt(border.drop)} m, on ${side}${r.stretchLine}; faces ${info.facetNames.join(", ")}; the middle ${info.plusName} is ${info.middle.plus} face(s)`;
  line += middleLine(info);
  if (spec.proud !== undefined)
    line += `. Stands ${fmt(spec.proud)} m proud: the face behind at ${fmt(spec.width / 2 - spec.proud)} m from the centre, the wall ${fmt(spec.proud - border.drop)} m above it`;
  if (stepped) {
    const m = stepped.measure();
    line += `. Each hard step of the swell (at ${shape.steps!.map((s) => fmt(s)).join(", ")} m along ${alongWord(shape.along)}) is a true step, the border round each run; faces ${id}:swell.step<k>; ${m.faces} faces, one closed solid`;
    part.dispose();
    addRefLine(stepped, line);
    return stepped;
  }
  if (shape.steps?.length)
    line += `. NOTE: inside a border each hard step of the swell (at ${shape.steps.map((s) => fmt(s)).join(", ")} m along ${alongWord(shape.along)}) is a ramp 0.02 mm long, not a true step (the border follows it${stepWhy ? `; a true step was not made: ${stepWhy}` : ""}); leave border out for a true step`;
  line += `; ${info.faces} faces, one closed solid`;
  addRefLine(part, line);
  return part;
}

/** A bordered body with hard steps: one body per run between steps (each held to its own run), joined. */
function steppedBorder(
  cad: Cad,
  id: string,
  common: Omit<BorderBuild, "widthAt" | "changes">,
  shape: {
    widthAt: (u: number) => number;
    changes: [number, number] | null;
    centreAt?: (x: number) => number;
    extraCuts?: number[];
    steps?: number[];
  },
): Part {
  const steps = [...shape.steps!].sort((a, b) => a - b);
  const bounds = [-Infinity, ...steps, Infinity];
  let acc: Part | null = null;
  try {
    for (let k = 0; k + 1 < bounds.length; k++) {
      const lo = bounds[k]!;
      const hi = bounds[k + 1]!;
      // inside the run: the values just inside its ends hold at the ends themselves
      const at = (x: number) =>
        Math.min(
          Number.isFinite(hi) ? hi - 2e-5 : x,
          Math.max(Number.isFinite(lo) ? lo + 2e-5 : x, x),
        );
      const cuts = (shape.extraCuts ?? []).filter(
        (x) => x > lo + 3e-5 && x < hi - 3e-5,
      );
      const ch = shape.changes
        ? ([Math.max(shape.changes[0], lo), Math.min(shape.changes[1], hi)] as [
            number,
            number,
          ])
        : null;
      const piece = buildBorderBody(cad, id, {
        ...common,
        widthAt: (x) => shape.widthAt(at(x)),
        changes: ch && ch[1] > ch[0] ? ch : null,
        ...(shape.centreAt
          ? { centreAt: (x: number) => shape.centreAt!(at(x)) }
          : {}),
        ...(cuts.length ? { extraCuts: cuts } : {}),
        clip: {
          lo,
          hi,
          loName: `swell.step${k}`,
          hiName: `swell.step${k + 1}`,
        },
      }).part;
      if (!acc) acc = piece;
      else acc.join(piece);
    }
  } catch (e) {
    acc?.dispose();
    throw e;
  }
  const m = acc!.measure();
  if (!m.closed || m.solids !== 1) {
    acc!.dispose();
    throw new SweepError(`the runs joined into ${m.solids} solid(s)`);
  }
  return acc!;
}

/** "u", "v" or the stated direction in words. */
export function alongWord(a: SwellAlong | undefined): string {
  if (a === undefined || typeof a === "string") return a ?? "u";
  const deg = (Math.atan2(a.d[1], a.d[0]) * 180) / Math.PI;
  return `the direction ${fmt(Math.round(deg * 100) / 100)} deg from u, from (${fmt(a.o[0])}, ${fmt(a.o[1])}) m`;
}

export function middleLine(info: BorderInfo): string {
  const share = info.area > 0 ? info.middleArea / info.area : 0;
  if (info.middle.plus === 0)
    return " (none: the rings meet everywhere, the body is narrower than twice the border)";
  return ` (${Math.round(share * 100)} % of the outline's area${share < 0.999 && info.middle.plus > 1 ? "; rings meet where the body is narrow" : ""})`;
}
