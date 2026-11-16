// A body from an outline seen from one side, with shaped depth so it is not a flat prism:
//   profile { outline, plane?, width, centre?, across?, swell?, views? }
// - outline: the side outline (a loop in its plane, or a traced ref), extruded `width` across
//   its plane, centred `centre` metres along the plane's normal (default 0: on the symmetry
//   plane for a side view).
// - across: the cross-section: "flat" | { chamfer: m } | { round: m } (on every edge of both
//   flat sides) | { taper: [width at the top, width at the bottom] } | { section: loop } (in the
//   plane square to the outline's u: x across, y up).
// - swell: [{ at, width, centre? }]: the width (and the middle's offset) along the outline's u
//   by stations; two stations at one place make a step; { stations, blend, axis: "v" } runs
//   them up the side view.
// - across { pillow }: a shaped piece (thickest in the middle, falling to the outline in flat
//   steps) and ridges { side, count, ... } wrapped round a stretch of the outline: shaped.ts.
// - views: more outlines from other views ({ outline, plane } or refs); the body is cut to
//   each one's extrusion through (a form from two or three views).
// Faces: <id>:side_<k> (outline side k, as the tracing overlay numbers it), <id>:side_<word>
// for the two flat sides (side_left on +X, ...), chamfer_<k>_<word> or round_<k>_<word> on
// the across edges, taper.<n>, section.<n>, swell.<n>, view<i>.<n>.

import type { Cad, Vec3 } from "../backends/cad.ts";
import type { EvalArgs, EvalOutput } from "../doc/rebuild.ts";
import { KernelError, fmt } from "../kernel/exact/errors.ts";
import { Part } from "../kernel/exact/part.ts";
import { PLANES } from "../kernel/exact/section.ts";
import type {
  CircleSpec,
  LoopSpec,
  PlaneName,
  V2,
} from "../kernel/exact/section.ts";
import { directionWord } from "../place/frame.ts";
import { addRefLine, planeAxes } from "./refs.ts";
import { alongTool, isAcrossAlong } from "./across-along.ts";
import type { AcrossAlong } from "./across-along.ts";
import { addRidges, buildPillow, isPillow } from "./shaped.ts";
import type { PillowSpec, RidgeSpec } from "./shaped.ts";
import { buildBordered } from "./border.ts";
import type { AxisDir, BorderSpec, SwellAlong } from "./border.ts";
import { toWork } from "./border.ts";
import { addDetails, isFaceRidges, loopBorder } from "./details.ts";
import type {
  BandSpec,
  FaceRidgeSpec,
  LoopShape,
  PanelSpec,
} from "./details.ts";

export interface ProfileSpec {
  outline: LoopSpec;
  plane?: PlaneName;
  width: number;
  centre?: number;
  across?:
    | "flat"
    | { chamfer: number }
    | { round: number }
    | { taper: [number, number] }
    | { shape: ShapeRow[] }
    | AcrossAlong
    | { pillow: PillowSpec }
    | { section: LoopSpec };
  /**
   * Width by stations along the outline's u; a station's `across` is the across chamfer or round
   * size there (edges between stations take the blended size at their middle). The object form
   * carries its own blend.
   */
  swell?:
    | SwellStation[]
    | { stations: SwellStation[]; blend?: SwellBlend; axis?: SwellAxis };
  /** How the width runs between swell stations: "smooth" (default), "linear" or "step". */
  blend?: SwellBlend;
  views?: { outline: LoopSpec; plane: PlaneName }[];
  /** Openings through the body: loops in the outline's plane (or traced refs). */
  holes?: (LoopSpec | CircleSpec)[];
  /**
   * Ridges: lying on a flat side along a stretch of the outline (`on`, `along`: details.ts), or
   * wrapped round a stretch of the outline from one flat side to the other (`side`, `shaped.ts`).
   */
  ridges?: RidgeSpec | FaceRidgeSpec;
  /** Flat sides falling to the outline in a shaped border (`border.ts`). */
  border?: BorderSpec;
  /** The piece stands this far off the face behind it (with a border: the drop stays under it). */
  proud?: number;
  /** A loop: an inner outline with the same section on its edges as on the outer ones. */
  loop?: LoopShape;
  /** Panels following a stretch of the outline at an offset (`details.ts`). */
  panel?: PanelSpec | PanelSpec[];
  /** Bands following a stretch of the outline (`details.ts`). */
  band?: BandSpec | BandSpec[];
}

/**
 * One row of an across shape seen from the front: the full width (m) at a height: metres above
 * the outline's bottom (0 or more), below its top (negative), or "top" / "bottom". Rows run from
 * the bottom up; two rows at one height make a step.
 */
export type ShapeRow = [number, number | "top" | "bottom"];

/**
 * The across shape as a section loop (x across about `c0`, y up), symmetric, reaching just past
 * the outline's bottom and top; which segments are the full-width uprights (by role suffix and
 * side), and a word per other shaped face.
 */
export function shapeLoop(
  id: string,
  rows: unknown,
  c0: number,
  bot: number,
  top: number,
): {
  loop: LoopSpec;
  outer: Map<string, number>;
  words: string[];
  wmax: number;
} {
  const H = top - bot;
  const fix =
    'give across: { shape: [[0.084, "bottom"], [0.084, -0.012], [0.06, "top"]] } (full width at a height: metres above the bottom, negative below the top)';
  if (!Array.isArray(rows) || rows.length < 1)
    bad(id, "across shape needs rows [width, at].", fix);
  const ys = (rows as unknown[]).map((r, k) => {
    const [w, at] = (Array.isArray(r) ? r : []) as [unknown, unknown];
    const y =
      at === "top"
        ? top
        : at === "bottom"
          ? bot
          : typeof at === "number" && Number.isFinite(at)
            ? at >= 0
              ? bot + at
              : top + at
            : NaN;
    if (!(typeof w === "number" && w > 0) || !Number.isFinite(y))
      bad(id, `across shape row ${k} is ${JSON.stringify(r)}.`, fix);
    if (y < bot - 1e-9 || y > top + 1e-9)
      bad(
        id,
        `across shape row ${k} lies at ${fmt(y - bot)} m above the bottom, outside the outline's height ${fmt(H)} m.`,
        `give at between 0 and ${fmt(H)} (or -${fmt(H)} to 0 from the top)`,
      );
    return { w: w as number, y: y as number, k };
  });
  // bottom up; rows at one height keep their order (a step)
  ys.sort((a, b) => a.y - b.y || a.k - b.k);
  const pts = [
    { w: ys[0]!.w, y: bot - 1e-4 },
    ...ys,
    { w: ys[ys.length - 1]!.w, y: top + 1e-4 },
  ];
  const right: V2[] = [];
  for (const q of pts) {
    const p: V2 = [c0 + q.w / 2, q.y];
    const l = right[right.length - 1];
    const l2 = right[right.length - 2];
    if (l && Math.hypot(l[0] - p[0], l[1] - p[1]) <= 1e-7) continue;
    // one upright, not two in a row
    if (
      l &&
      l2 &&
      Math.abs(l[0] - p[0]) < 1e-9 &&
      Math.abs(l2[0] - p[0]) < 1e-9
    )
      right[right.length - 1] = p;
    else right.push(p);
  }
  const left: V2[] = right.map(([x, y]) => [2 * c0 - x, y] as V2).reverse();
  const all: V2[] = [left[left.length - 1]!, ...right, ...left];
  // drop the repeat of the start at the end (the loop closes itself)
  all.pop();
  const wmax = Math.max(...ys.map((q) => q.w));
  const outer = new Map<string, number>();
  const words: string[] = [];
  const segs = all.slice(1).map((to) => ({ to }));
  const n = segs.length;
  for (let k = 0; k <= n; k++) {
    const a = all[k]!;
    const z = all[(k + 1) % all.length]!;
    const role = k === n ? "close" : String(k);
    const dx = z[0] - a[0];
    const dy = z[1] - a[1];
    const side = (a[0] + z[0]) / 2 - c0;
    if (Math.abs(dx) < 1e-7 && Math.abs(Math.abs(side) - wmax / 2) < 1e-7) {
      outer.set(role, Math.sign(side));
      continue;
    }
    if (
      Math.abs(dy) < 1e-7 &&
      (Math.abs(a[1] - bot + 1e-4) < 1e-9 || Math.abs(a[1] - top - 1e-4) < 1e-9)
    )
      continue;
    const kind =
      Math.abs(dy) < 1e-7 ? "ledge" : Math.abs(dx) < 1e-7 ? "upright" : "slope";
    words.push(`shape.${role} ${kind} on the ${side > 0 ? "+" : "-"} side`);
  }
  return {
    loop: { start: all[0]!, segments: segs, close: true },
    outer,
    words,
    wmax,
  };
}

export type SwellBlend = "smooth" | "linear" | "step";
/**
 * The side view's axis the stations run along: "u" its horizontal (default), "v" its vertical, or
 * a stated direction: { angle } degrees from u toward v (counted from `from`, default the origin)
 * or { from, to } two points (stations count from `from`).
 */
export type SwellAxis =
  "u" | "v" | { angle: number; from?: V2 } | { from: V2; to: V2 };
export interface SwellStation {
  at: number;
  width: number;
  /** Across chamfer or round size at this station, metres (default the across size). */
  across?: number;
  /**
   * The middle's offset along the plane's normal at this station, metres from the profile's
   * centre (default 0): the body leans or steps to one side.
   */
  centre?: number;
}

/** Stations split where two share a place (a hard step): one list per run between steps. */
export function stationGroups<T extends { at: number }>(
  st: T[],
  steps: number[],
): T[][] {
  if (!steps.length) return [st];
  const out: T[][] = [[]];
  for (let i = 0; i < st.length; i++) {
    if (i > 0 && Math.abs(st[i]!.at - st[i - 1]!.at) < 1e-9) out.push([]);
    out[out.length - 1]!.push(st[i]!);
  }
  return out;
}

/**
 * A value along the stations with hard steps: the run of stations in force at x (the run after a
 * step from the step on), blended inside the run as `blendAt` does. Without steps it is `blendAt`.
 */
export function stepBlendAt(
  st: { at: number; v: number }[],
  x: number,
  blend: SwellBlend,
  steps: number[],
): number {
  if (!steps.length) return blendAt(st, x, blend);
  const g = stationGroups(st, steps);
  let k = 0;
  while (k < steps.length && x >= steps[k]! - 1e-12) k++;
  return blendAt(g[k]!, x, blend);
}

/**
 * A value along u through stations: "smooth" is a monotone cubic (tangent continuous, never
 * past the stations' values), "linear" straight between stations, "step" the station's value
 * up to the next station. Constant before the first and after the last station.
 */
/** Fritsch-Carlson slopes at the stations; zero at the ends so the value runs on flat past them. */
function smoothSlopes(st: { at: number; v: number }[]): number[] {
  const n = st.length;
  const d = st.slice(1).map((s, k) => (s.v - st[k].v) / (s.at - st[k].at));
  return st.map((_, k) => {
    if (k === 0 || k === n - 1) return 0;
    const d0 = d[k - 1];
    const d1 = d[k];
    if (d0 * d1 <= 0) return 0;
    const h0 = st[k].at - st[k - 1].at;
    const h1 = st[k + 1].at - st[k].at;
    const w1 = 2 * h1 + h0;
    const w2 = h1 + 2 * h0;
    return (w1 + w2) / (w1 / d0 + w2 / d1);
  });
}

/**
 * The smooth blend of `blendAt` from `lo` to `hi` as one exact cubic B-spline (u, value): flat
 * before the first and after the last station, one Hermite span between stations, joined with
 * matching tangents (knots of multiplicity 3 at the stations).
 */
export function smoothCurve(
  st: { at: number; v: number }[],
  lo: number,
  hi: number,
): { poles: V2[]; knots: number[]; mults: number[] } {
  const m = smoothSlopes(st);
  const pts: { at: number; v: number; m: number }[] = st.map((s, k) => ({
    ...s,
    m: m[k],
  }));
  if (lo < st[0].at - 1e-9) pts.unshift({ at: lo, v: st[0].v, m: 0 });
  if (hi > st[st.length - 1].at + 1e-9)
    pts.push({ at: hi, v: st[st.length - 1].v, m: 0 });
  const poles: V2[] = [[pts[0].at, pts[0].v]];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const h = (b.at - a.at) / 3;
    poles.push(
      [a.at + h, a.v + a.m * h],
      [b.at - h, b.v - b.m * h],
      [b.at, b.v],
    );
  }
  return {
    poles,
    knots: pts.map((p) => p.at),
    mults: pts.map((_, i) => (i === 0 || i === pts.length - 1 ? 4 : 3)),
  };
}

/** One piece of a swelled side: a line (two poles) or a cubic B-spline. */
export interface SidePiece {
  poles: V2[];
  knots?: number[];
  mults?: number[];
}

/**
 * The smooth blend from `lo` to `hi` in pieces: a straight line wherever the value holds (before
 * the first station, after the last, between stations of the same value) and one exact cubic
 * B-spline over each run where it changes. The pieces meet with matching tangents (the blend's
 * slope is zero where a held run starts or ends). A held run is a plane in the body, so a
 * neighbour's flat side at the same width meets a plane, not a curved face lying on it, and the
 * across rounds there are rounds between planes.
 */
export function smoothPieces(
  st: { at: number; v: number }[],
  lo: number,
  hi: number,
): SidePiece[] {
  const pts = [...st];
  if (lo < st[0].at - 1e-9) pts.unshift({ at: lo, v: st[0].v });
  if (hi > st[st.length - 1].at + 1e-9)
    pts.push({ at: hi, v: st[st.length - 1].v });
  const flat = (i: number) => Math.abs(pts[i + 1].v - pts[i].v) < 1e-12;
  const out: SidePiece[] = [];
  let i = 0;
  while (i + 1 < pts.length) {
    let j = i;
    if (flat(i)) {
      while (j + 1 < pts.length && flat(j)) j++;
      out.push({
        poles: [
          [pts[i].at, pts[i].v],
          [pts[j].at, pts[j].v],
        ],
      });
    } else {
      while (j + 1 < pts.length && !flat(j)) j++;
      // the run's own stations: its end slopes are zero, as in the whole blend (a held
      // neighbour or the end of the blend)
      out.push(smoothCurve(pts.slice(i, j + 1), pts[i].at, pts[j].at));
    }
    i = j;
  }
  return out;
}

export function blendAt(
  st: { at: number; v: number }[],
  u: number,
  blend: SwellBlend,
): number {
  const n = st.length;
  if (u <= st[0].at) return st[0].v;
  if (u >= st[n - 1].at) return st[n - 1].v;
  let i = 0;
  while (i + 1 < n && st[i + 1].at <= u) i++;
  const a = st[i];
  const b = st[i + 1];
  if (blend === "step") return a.v;
  const h = b.at - a.at;
  const t = (u - a.at) / h;
  if (blend === "linear") return a.v + (b.v - a.v) * t;
  const m = smoothSlopes(st);
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    (2 * t3 - 3 * t2 + 1) * a.v +
    (t3 - 2 * t2 + t) * h * m[i] +
    (-2 * t3 + 3 * t2) * b.v +
    (t3 - t2) * h * m[i + 1]
  );
}

/** Points along a loop, about every `step` metres, with the segment each lies on and its direction. */
function samples(
  loop: LoopSpec | CircleSpec,
  step: number,
): { p: V2; seg: number; dir: V2 }[] {
  const out: { p: V2; seg: number; dir: V2 }[] = [];
  if ("circle" in loop) {
    const { center, radius } = loop.circle;
    const n = Math.max(16, Math.ceil((2 * Math.PI * radius) / step));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 2 * Math.PI;
      out.push({
        p: [center[0] + radius * Math.cos(a), center[1] + radius * Math.sin(a)],
        seg: i,
        dir: [-Math.sin(a), Math.cos(a)],
      });
    }
    return out;
  }
  let a = loop.start;
  const segs = [...loop.segments];
  const last = segs[segs.length - 1];
  if (
    last &&
    Math.hypot(last.to[0] - loop.start[0], last.to[1] - loop.start[1]) > 1e-9
  )
    segs.push({ to: loop.start });
  segs.forEach((s, k) => {
    const pts: V2[] = [];
    if ("through" in s) {
      // three-point arc: sample by angle about its centre
      const m = s.through;
      const ax = a[0],
        ay = a[1],
        bx = m[0],
        by = m[1],
        cx = s.to[0],
        cy = s.to[1];
      const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
      if (Math.abs(d) < 1e-15) pts.push(a, s.to);
      else {
        const ux =
          ((ax * ax + ay * ay) * (by - cy) +
            (bx * bx + by * by) * (cy - ay) +
            (cx * cx + cy * cy) * (ay - by)) /
          d;
        const uy =
          ((ax * ax + ay * ay) * (cx - bx) +
            (bx * bx + by * by) * (ax - cx) +
            (cx * cx + cy * cy) * (bx - ax)) /
          d;
        const r = Math.hypot(ax - ux, ay - uy);
        const t0 = Math.atan2(ay - uy, ax - ux);
        const tm = Math.atan2(by - uy, bx - ux);
        const t1 = Math.atan2(cy - uy, cx - ux);
        const norm = (t: number) =>
          ((t % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        let sweep = norm(t1 - t0);
        if (norm(tm - t0) > sweep) sweep -= 2 * Math.PI;
        const n = Math.max(2, Math.ceil((Math.abs(sweep) * r) / step));
        for (let i = 0; i <= n; i++) {
          const t = t0 + (sweep * i) / n;
          pts.push([ux + r * Math.cos(t), uy + r * Math.sin(t)]);
        }
      }
    } else {
      const len = Math.hypot(s.to[0] - a[0], s.to[1] - a[1]);
      const n = Math.max(1, Math.ceil(len / step));
      for (let i = 0; i <= n; i++)
        pts.push([
          a[0] + ((s.to[0] - a[0]) * i) / n,
          a[1] + ((s.to[1] - a[1]) * i) / n,
        ]);
    }
    for (let i = 0; i + 1 < pts.length; i++) {
      const p = pts[i]!;
      const q = pts[i + 1]!;
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      out.push({
        p: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2],
        seg: k,
        dir: [(q[0] - p[0]) / l, (q[1] - p[1]) / l],
      });
    }
    a = s.to;
  });
  return out;
}

/**
 * The narrowest bar of the section: the least distance between two sides that face each
 * other (directions more than 150 degrees apart): an outline side and an opening's side, two
 * openings, or two sides of the outline that are not neighbours (a thin strut).
 */
export function narrowestBar(
  outline: LoopSpec,
  holes: (LoopSpec | CircleSpec)[],
): { width: number; at: V2 } | null {
  const loops = [outline, ...holes].map((l, i) => ({
    i,
    s: samples(l, 0.0005),
  }));
  const nSeg = outline.segments.length + 1;
  let best: { width: number; at: V2 } | null = null;
  for (const A of loops)
    for (const B of loops) {
      if (B.i < A.i) continue;
      for (const a of A.s)
        for (const b of B.s) {
          if (A.i === B.i) {
            if (a.seg === b.seg || A.i > 0) continue;
            const gap = Math.abs(a.seg - b.seg);
            if (gap <= 1 || gap >= nSeg - 1) continue;
          }
          // sides of one loop that face each other run opposite ways; an opening may be
          // drawn either way round, so across loops only the line matters
          const c = a.dir[0] * b.dir[0] + a.dir[1] * b.dir[1];
          if (A.i === B.i ? c > -0.866 : Math.abs(c) < 0.866) continue;
          const d = Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1]);
          if (!best || d < best.width)
            best = {
              width: d,
              at: [(a.p[0] + b.p[0]) / 2, (a.p[1] + b.p[1]) / 2],
            };
        }
    }
  return best;
}

const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const neg = (a: Vec3): Vec3 => [-a[0], -a[1], -a[2]];
const mul = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];

function bad(id: string, cause: string, retry: string): never {
  throw new KernelError("profile.spec", `profile "${id}": ${cause}`, "", retry);
}

function bounds(loop: LoopSpec): { min: V2; max: V2 } {
  const pts: V2[] = [loop.start];
  for (const s of loop.segments) {
    pts.push(s.to);
    if ("through" in s) pts.push(s.through);
  }
  return {
    min: [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1]))],
    max: [Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))],
  };
}

type Seg = { a: V2; to: V2; through?: V2; name?: string };

function radius3(a: V2, m: V2, b: V2): number {
  const ab = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const am = Math.hypot(m[0] - a[0], m[1] - a[1]);
  const mb = Math.hypot(b[0] - m[0], b[1] - m[1]);
  const area2 = Math.abs(
    (m[0] - a[0]) * (b[1] - a[1]) - (m[1] - a[1]) * (b[0] - a[0]),
  );
  return area2 < 1e-15 ? Infinity : (ab * am * mb) / (2 * area2);
}

function meet(p: V2, q: V2, r: V2, s: V2): V2 | null {
  const d1: V2 = [q[0] - p[0], q[1] - p[1]];
  const d2: V2 = [s[0] - r[0], s[1] - r[1]];
  const den = d1[0] * d2[1] - d1[1] * d2[0];
  if (Math.abs(den) < 1e-12) return null;
  const t = ((r[0] - p[0]) * d2[1] - (r[1] - p[1]) * d2[0]) / den;
  return [p[0] + d1[0] * t, p[1] + d1[1] * t];
}

/**
 * Corner arcs smaller than an across size, between two straight sides, made sharp corners:
 * the across chamfer or round cannot pass inside such an arc. Returns the loop and the count.
 */
function sharpenSmallArcs(
  loop: LoopSpec,
  size: number,
): { loop: LoopSpec; n: number } {
  const segs: Seg[] = [];
  let a = loop.start;
  for (const s of loop.segments) {
    segs.push({
      a,
      to: s.to,
      through: "through" in s ? s.through : undefined,
      name: s.name,
    });
    a = s.to;
  }
  if (Math.hypot(a[0] - loop.start[0], a[1] - loop.start[1]) > 1e-9)
    segs.push({ a, to: loop.start });
  let n = 0;
  for (let i = 0; i < segs.length && segs.length > 3;) {
    const s = segs[i]!;
    const prev = segs[(i - 1 + segs.length) % segs.length]!;
    const next = segs[(i + 1) % segs.length]!;
    if (
      s.through &&
      !prev.through &&
      !next.through &&
      radius3(s.a, s.through, s.to) < size
    ) {
      const x = meet(prev.a, prev.to, next.a, next.to);
      if (x) {
        prev.to = x;
        next.a = x;
        segs.splice(i, 1);
        n++;
        continue;
      }
    }
    i++;
  }
  if (!n) return { loop, n };
  return {
    loop: {
      start: segs[0]!.a,
      segments: segs.map((s) => ({
        to: s.to,
        ...(s.through ? { through: s.through } : {}),
        ...(s.name ? { name: s.name } : {}),
      })) as LoopSpec["segments"],
      close: true,
    },
    n,
  };
}

/** A tool through everything: `loop` in a frame (x along xDir, y along yWant), extruded both ways. */
function throughTool(
  cad: Cad,
  id: string,
  loop: LoopSpec,
  origin: Vec3,
  xDir: Vec3,
  yWant: Vec3,
  reach: number,
  role: string,
): Part {
  // the frame's y is normal x xDir: choose the normal so it runs along yWant
  let normal = cross(xDir, yWant);
  if (dot(cross(normal, xDir), yWant) < 0) normal = neg(normal);
  const t = Part.extrude(cad, {
    id,
    section: { ...loop, frame: { origin, normal, xDir } },
    distance: [reach, reach],
  });
  t.rename(
    (f) =>
      f.op === id
        ? `${id}:${role}.${f.role.replace(/^side\./, "").replace(/^cap\./, "")}`
        : null,
    { merge: true },
  );
  return t;
}

export interface Swell {
  blend: SwellBlend;
  widths: { at: number; v: number }[];
  /** Across sizes by station, when any station states one. */
  sizes: { at: number; v: number }[] | null;
  /** Middle offsets by station, when any station states one. */
  centres: { at: number; v: number }[] | null;
  /** The side view's axis the stations run along ("d": a stated direction, in `dir`). */
  axis: "u" | "v" | "d";
  /** The stated direction and the point its stations count from (axis "d"). */
  dir: AxisDir | null;
  /** Places where two stations meet: the width (and centre) steps there. */
  steps: number[];
}

/** The width and middle offset of a swell at a place along its axis. */
export function swellFace(sw: Swell, x: number): { w: number; c: number } {
  return {
    w: stepBlendAt(sw.widths, x, sw.blend, sw.steps),
    c: sw.centres ? stepBlendAt(sw.centres, x, sw.blend, sw.steps) : 0,
  };
}

/** The width and middle offset at a point of the side view (u, v), for a swell or none. */
export function faceAtOf(
  sw: Swell | null,
  width: number,
): (p: V2) => { w: number; c: number } {
  return (p) => (sw ? swellFace(sw, swellX(sw, p)) : { w: width, c: 0 });
}

/** A side view point's place along the swell's axis. */
export function swellX(sw: Swell, p: V2): number {
  if (sw.axis === "d") return toWork(sw.dir!, p)[0];
  return sw.axis === "v" ? p[1] : p[0];
}

/** The axis as the border body takes it. */
export function swellAlong(sw: Swell): SwellAlong {
  return sw.axis === "d" ? sw.dir! : sw.axis;
}

/** True when a swell uses anything past the first forms (steps, centres, the vertical axis). */
export const swellIsShaped = (sw: Swell | null): boolean =>
  !!sw && (sw.steps.length > 0 || !!sw.centres || sw.axis !== "u");

export function swellOf(
  id: string,
  spec: ProfileSpec,
  asked: number,
): Swell | null {
  const s = spec.swell;
  if (!s) return null;
  const list = Array.isArray(s) ? s : s.stations;
  const blend =
    (Array.isArray(s) ? undefined : s.blend) ?? spec.blend ?? "smooth";
  const axis0 = (Array.isArray(s) ? undefined : s.axis) ?? "u";
  const dir = swellDir(id, axis0);
  const axis: "u" | "v" | "d" = dir ? "d" : (axis0 as "u" | "v");
  if (!Array.isArray(list) || !list.length) return null;
  if (!["smooth", "linear", "step"].includes(blend))
    bad(
      id,
      `blend "${blend}" is not a blend.`,
      'use "smooth", "linear" or "step"',
    );
  if (!dir && axis0 !== "u" && axis0 !== "v")
    bad(
      id,
      `swell axis ${JSON.stringify(axis0)} is not "u", "v" or a direction.`,
      'give axis: "u" (stations along the side view\'s horizontal), "v" (along its vertical), { angle: 35 } (degrees from u toward v) or { from: [u, v], to: [u, v] }',
    );
  // stable: two stations at one place keep the order they are listed in (the first is before
  // the step)
  const st = [...list].sort((x, y) => x.at - y.at);
  if (st.some((x) => !(x.width > 0)))
    bad(
      id,
      "every swell station needs a width above 0.",
      "give swell: [{ at: 0.02, width: 0.03 }, ...]",
    );
  if (st.some((x) => x.centre !== undefined && !Number.isFinite(x.centre)))
    bad(
      id,
      "a swell station's centre is not a number.",
      "give centre in metres along the plane's normal, for example 0.002",
    );
  const steps: number[] = [];
  for (let i = 1; i < st.length; i++) {
    const gap = st[i].at - st[i - 1].at;
    if (Math.abs(gap) < 1e-9) {
      if (i > 1 && Math.abs(st[i].at - st[i - 2].at) < 1e-9)
        bad(
          id,
          `three swell stations sit at ${fmt(st[i].at)} m.`,
          "give two stations at one place for a step (the one before it, the one after it)",
        );
      if (i === 1 || i === st.length - 1)
        bad(
          id,
          `the step at ${fmt(st[i].at)} m is at the first or last station: nothing lies on one side of it.`,
          "give a station before the step and one after it",
        );
      steps.push(st[i].at);
      continue;
    }
    if (!(gap > 1e-5))
      bad(
        id,
        `two swell stations sit ${fmt(gap)} m apart at ${fmt(st[i].at)} m.`,
        "give each station its own place along the outline, or the same place for a step",
      );
  }
  const any = st.some((x) => x.across !== undefined);
  const anyC = st.some((x) => x.centre !== undefined);
  return {
    blend,
    // the body is never wider than its width: a station past it is held to it (with centres
    // the stations are the body: their widths as given)
    widths: st.map((x) => ({
      at: x.at,
      v: anyC ? x.width : Math.min(x.width, spec.width),
    })),
    sizes: any ? st.map((x) => ({ at: x.at, v: x.across ?? asked })) : null,
    centres: anyC ? st.map((x) => ({ at: x.at, v: x.centre ?? 0 })) : null,
    axis,
    dir,
    steps,
  };
}

/** A stated direction (angle or two points) as a unit direction and its start; null for "u" or "v". */
function swellDir(id: string, a: unknown): AxisDir | null {
  if (!a || typeof a !== "object") return null;
  const o = a as { angle?: unknown; from?: unknown; to?: unknown };
  const pt = (p: unknown): p is V2 =>
    Array.isArray(p) &&
    p.length === 2 &&
    p.every((x) => typeof x === "number" && Number.isFinite(x));
  const fix =
    "give axis: { angle: 35 } (degrees from u toward v), { angle: 35, from: [u, v] } or { from: [u, v], to: [u, v] }";
  if (o.from !== undefined && !pt(o.from))
    bad(
      id,
      `swell axis from ${JSON.stringify(o.from)} is not a point [u, v].`,
      fix,
    );
  const from: V2 = (o.from as V2 | undefined) ?? [0, 0];
  if (o.to !== undefined) {
    if (!pt(o.to))
      bad(
        id,
        `swell axis to ${JSON.stringify(o.to)} is not a point [u, v].`,
        fix,
      );
    const d: V2 = [o.to[0] - from[0], o.to[1] - from[1]];
    const L = Math.hypot(d[0], d[1]);
    if (!(L > 1e-6)) bad(id, "swell axis from and to are the same point.", fix);
    return { d: [d[0] / L, d[1] / L], o: from };
  }
  if (typeof o.angle !== "number" || !Number.isFinite(o.angle))
    bad(id, `swell axis ${JSON.stringify(a)} has no angle and no to.`, fix);
  const t = ((o.angle as number) * Math.PI) / 180;
  return { d: [Math.cos(t), Math.sin(t)], o: from };
}

/**
 * The swell tool: a body through the whole outline whose two sides (along the plane normal)
 * are the width by stations: smooth (planes where the width holds, one exact B-spline face over
 * each run where it changes, tangent continuous), linear (flat panels) or step. Its two sides
 * take the flat sides' names, so the body's side is still `side_left` (in pieces `#k`).
 */
function swellTool(
  cad: Cad,
  id: string,
  sw: Swell,
  ax: { u: Vec3; v: Vec3; n: Vec3 },
  c0: number,
  lo: number,
  hi: number,
  reach: number,
  capEnd: string,
  capStart: string,
): Part {
  const name = (role: string): string =>
    role === "nhi" ? capEnd : role === "nlo" ? capStart : `swell.${role}`;
  if (swellIsShaped(sw))
    return shapedSwellTool(cad, id, sw, ax, c0, lo, hi, reach, name);
  if (sw.blend === "smooth") {
    // each side is exact curves of u run straight along v: a plane where the width holds and
    // one smooth face (the blend as a cubic B-spline) over each run where it changes, joined
    // with matching tangents. A curved face lying on a neighbour's plane (a held width the
    // neighbour shares) breaks the joins, and rounds there come out with tolerances of
    // centimetres, so held runs are planes.
    const half = (s: number) =>
      sw.widths.map((x) => ({ at: x.at, v: c0 + (s * x.v) / 2 }));
    const top = smoothPieces(half(1), lo, hi);
    const bot = smoothPieces(half(-1), lo, hi);
    const flip = (c: SidePiece): SidePiece =>
      c.knots
        ? {
            poles: [...c.poles].reverse(),
            knots: c.knots
              .map((k) => c.knots![0] + c.knots![c.knots!.length - 1] - k)
              .reverse(),
            mults: [...c.mults!].reverse(),
          }
        : { poles: [...c.poles].reverse() };
    const piece = (name: string, c: SidePiece) =>
      c.knots ? { name, ...c, degree: 3 } : { name, poles: c.poles };
    const tp = top[top.length - 1].poles;
    const t0 = top[0].poles[0];
    const bp = bot[bot.length - 1].poles;
    const b0 = bot[0].poles[0];
    const t = Part.curvePrism(cad, {
      id,
      frame: { origin: [0, 0, 0], xDir: ax.u, normal: cross(ax.u, ax.n) },
      loop: [
        ...top.map((c) => piece("nhi", c)),
        { name: "end1", poles: [tp[tp.length - 1], bp[bp.length - 1]] },
        ...[...bot].reverse().map((c) => piece("nlo", flip(c))),
        { name: "end0", poles: [b0, t0] },
      ],
      lift: -reach,
      depth: 2 * reach,
    });
    t.rename(
      (f) =>
        f.op === id
          ? `${id}:${name(f.role.replace(/^side\./, "").replace(/^cap\./, "end_"))}`
          : null,
      { merge: true },
    );
    return t;
  }
  // linear: straight between stations; step: each station's width up to the next station
  const st = sw.widths;
  const step = sw.blend === "step";
  const last = st[st.length - 1].v;
  // each point with the role of the segment that arrives at it
  const pts: { p: V2; role: string }[] = [];
  st.forEach((s, i) => {
    if (step && i > 0 && Math.abs(s.v - st[i - 1].v) > 1e-7) {
      pts.push({ p: [s.at, c0 + st[i - 1].v / 2], role: "nhi" });
      pts.push({ p: [s.at, c0 + s.v / 2], role: `step${i}` });
    } else pts.push({ p: [s.at, c0 + s.v / 2], role: "nhi" });
  });
  pts.push({ p: [hi, c0 + last / 2], role: "nhi" });
  pts.push({ p: [hi, c0 - last / 2], role: "end1" });
  for (let i = st.length - 1; i >= 0; i--) {
    pts.push({ p: [st[i].at, c0 - st[i].v / 2], role: "nlo" });
    if (step && i > 0 && Math.abs(st[i].v - st[i - 1].v) > 1e-7)
      pts.push({ p: [st[i].at, c0 - st[i - 1].v / 2], role: `step${i}b` });
  }
  pts.push({ p: [lo, c0 - st[0].v / 2], role: "nlo" });
  pts.push({ p: [lo, c0 + st[0].v / 2], role: "end0" });
  const loop: LoopSpec = {
    start: pts[pts.length - 1].p,
    segments: pts.map((q, k) => ({ to: q.p, name: `${k}_${q.role}` })),
  };
  const t = throughTool(cad, id, loop, [0, 0, 0], ax.u, ax.n, reach, "swell");
  t.rename(
    (f) => {
      if (f.op !== id) return null;
      const m = /^swell\.\d+_(.+)$/.exec(f.role);
      return m ? `${id}:${name(m[1])}` : null;
    },
    { merge: true },
  );
  return t;
}

/**
 * The swell tool with hard steps, middle offsets or stations along the side view's vertical: each
 * side is the run of stations between steps (smooth: planes where the value holds and one exact
 * B-spline over each run where it changes; linear: straight; step: held to the next station),
 * joined at a step by a face square to the axis (`swell.step<k>` on the + side, `swell.step<k>b`
 * on the - side). The sides keep the flat sides' names.
 */
function shapedSwellTool(
  cad: Cad,
  id: string,
  sw: Swell,
  ax: { u: Vec3; v: Vec3; n: Vec3 },
  c0: number,
  lo: number,
  hi: number,
  reach: number,
  name: (role: string) => string,
): Part {
  const d2: V2 =
    sw.axis === "d" ? sw.dir!.d : sw.axis === "v" ? [0, 1] : [1, 0];
  const A: Vec3 =
    sw.axis === "d"
      ? [
          ax.u[0] * d2[0] + ax.v[0] * d2[1],
          ax.u[1] * d2[0] + ax.v[1] * d2[1],
          ax.u[2] * d2[0] + ax.v[2] * d2[1],
        ]
      : sw.axis === "v"
        ? ax.v
        : ax.u;
  // stations count from the stated point
  const O: Vec3 =
    sw.axis === "d"
      ? [
          ax.u[0] * sw.dir!.o[0] + ax.v[0] * sw.dir!.o[1],
          ax.u[1] * sw.dir!.o[0] + ax.v[1] * sw.dir!.o[1],
          ax.u[2] * sw.dir!.o[0] + ax.v[2] * sw.dir!.o[1],
        ]
      : [0, 0, 0];
  const cen = sw.centres ?? sw.widths.map((x) => ({ at: x.at, v: 0 }));
  const wg = stationGroups(sw.widths, sw.steps);
  const cg = stationGroups(cen, sw.steps);
  // one side's value at each station of a run
  const vals = (g: number, s: 1 | -1) =>
    wg[g]!.map((x, i) => ({
      at: x.at,
      v: c0 + cg[g]![i]!.v + (s * x.v) / 2,
    }));
  const ends = (g: number): [number, number] => [
    g === 0 ? lo : sw.steps[g - 1]!,
    g === wg.length - 1 ? hi : sw.steps[g]!,
  ];
  // the pieces of one side from lo to hi: runs and the step faces between them
  const side = (s: 1 | -1): { role: string; c: SidePiece }[] => {
    const out: { role: string; c: SidePiece }[] = [];
    const role = s > 0 ? "nhi" : "nlo";
    for (let g = 0; g < wg.length; g++) {
      const st = vals(g, s);
      const [a, b] = ends(g);
      if (g > 0) {
        const prev = out[out.length - 1]!.c.poles;
        const p = prev[prev.length - 1]!;
        const q: V2 = [a, st[0]!.v];
        if (Math.abs(p[1] - q[1]) > 1e-9)
          out.push({
            role: `step${g}${s > 0 ? "" : "b"}`,
            c: { poles: [p, q] },
          });
      }
      if (sw.blend === "smooth")
        for (const c of smoothPieces(st, a, b)) out.push({ role, c });
      else {
        // straight between stations (linear) or each held to the next (step)
        const pts: V2[] = [];
        if (a < st[0]!.at - 1e-12) pts.push([a, st[0]!.v]);
        st.forEach((x, i) => {
          if (sw.blend === "step" && i > 0) pts.push([x.at, st[i - 1]!.v]);
          pts.push([x.at, x.v]);
        });
        if (b > st[st.length - 1]!.at + 1e-12)
          pts.push([b, st[st.length - 1]!.v]);
        for (let i = 0; i + 1 < pts.length; i++) {
          const p = pts[i]!;
          const q = pts[i + 1]!;
          if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 1e-12) continue;
          const square = Math.abs(q[0] - p[0]) < 1e-12;
          out.push({
            role: square ? `held${g}_${i}${s > 0 ? "" : "b"}` : role,
            c: { poles: [p, q] },
          });
        }
      }
    }
    return out;
  };
  const flip = (c: SidePiece): SidePiece =>
    c.knots
      ? {
          poles: [...c.poles].reverse(),
          knots: c.knots
            .map((k) => c.knots![0] + c.knots![c.knots!.length - 1] - k)
            .reverse(),
          mults: [...c.mults!].reverse(),
        }
      : { poles: [...c.poles].reverse() };
  const piece = (nm: string, c: SidePiece) =>
    c.knots ? { name: nm, ...c, degree: 3 } : { name: nm, poles: c.poles };
  const top = side(1);
  const bot = side(-1);
  const tp = top[top.length - 1]!.c.poles;
  const t0 = top[0]!.c.poles[0]!;
  const bp = bot[bot.length - 1]!.c.poles;
  const b0 = bot[0]!.c.poles[0]!;
  const t = Part.curvePrism(cad, {
    id,
    frame: { origin: O, xDir: A, normal: cross(A, ax.n) },
    loop: [
      ...top.map((x) => piece(x.role, x.c)),
      { name: "end1", poles: [tp[tp.length - 1]!, bp[bp.length - 1]!] },
      ...[...bot].reverse().map((x) => piece(x.role, flip(x.c))),
      { name: "end0", poles: [b0, t0] },
    ],
    lift: -reach,
    depth: 2 * reach,
  });
  t.rename(
    (f) => {
      if (f.op !== id) return null;
      const r = f.role.replace(/^side\./, "").replace(/^cap\./, "end_");
      // a held step of the step blend is a step face too
      const h = /^held\d+_(\d+)(b?)$/.exec(r);
      return `${id}:${h ? `swell.step_${h[1]}${h[2]}` : name(r)}`;
    },
    { merge: true },
  );
  return t;
}

/** Places of edges, the same place on both sides said once ("(both sides)"); at most 4, then a count. */
function placeList(all: string[]): string {
  const n = new Map<string, number>();
  for (const s of all) n.set(s, (n.get(s) ?? 0) + 1);
  const u = [...n.entries()].map(([s, k]) => (k > 1 ? `${s} (both sides)` : s));
  return `${u.slice(0, 4).join("; ")}${u.length > 4 ? `; and ${u.length - 4} more` : ""}`;
}

export function buildProfile(cad: Cad, id: string, spec: ProfileSpec): Part {
  // details on the body (ridges on a face, panels, bands): the body first, then each detail
  if (
    spec &&
    ((spec.ridges !== undefined && isFaceRidges(spec.ridges)) ||
      spec.panel !== undefined ||
      spec.band !== undefined)
  ) {
    const { panel, band, ...rest } = spec;
    const ridges = isFaceRidges(spec.ridges) ? spec.ridges : undefined;
    if (ridges) delete (rest as ProfileSpec).ridges;
    const body = buildProfile(cad, id, rest);
    const sp = swellOf(id, rest, 0);
    return addDetails(
      cad,
      id,
      rest,
      body,
      { ridges, panel, band },
      (u) => (sp ? blendAt(sp.widths, u, sp.blend) : rest.width),
      faceAtOf(sp, rest.width),
      sp
        ? {
            axis: sp.axis === "v" ? "v" : "u",
            ...(sp.axis === "d" ? { dir: sp.dir! } : {}),
            changes: [sp.widths[0]!.at, sp.widths[sp.widths.length - 1]!.at],
            extraCuts: [
              ...sp.widths.map((x) => x.at),
              ...sp.steps.flatMap((s) => [s - 1e-5, s + 1e-5]),
            ],
            ...(sp.steps.length ? { steps: sp.steps } : {}),
          }
        : null,
    );
  }
  if (spec?.ridges !== undefined) {
    const { ridges, ...rest } = spec;
    return addRidges(cad, id, rest, ridges as RidgeSpec, (s) =>
      buildProfile(cad, id, s),
    );
  }
  // a loop: the inner outline as a hole, the stated section as a border on every edge
  if (spec?.loop !== undefined) {
    const { loop, ...rest } = spec;
    const lb = loopBorder(id, loop, rest.width);
    spec = {
      ...rest,
      holes: [...(rest.holes ?? []), lb.inner],
      ...(lb.border ? { border: lb.border } : { across: lb.across }),
    } as ProfileSpec;
  }
  // a feature's outline form ({ loop: { start, segments } }) is taken as the loop itself
  const wrapped = (spec?.outline as unknown as { loop?: unknown } | undefined)
    ?.loop;
  if (wrapped && typeof wrapped === "object")
    spec = { ...spec, outline: wrapped as ProfileSpec["outline"] };
  if (!spec || !spec.outline || !Array.isArray(spec.outline.segments))
    bad(
      id,
      "no outline.",
      'give outline: { ref: "<traced outline>" } or a loop { start, segments }',
    );
  const w = spec.width;
  if (!(w > 0))
    bad(
      id,
      `width ${w} m is not above 0.`,
      "give width in metres, for example 0.03",
    );
  const plane = spec.plane ?? "left";
  if (!PLANES[plane])
    bad(
      id,
      `plane "${plane}" is not a plane name.`,
      "use left, right, front, back, top or bottom",
    );
  const c0 = spec.centre ?? 0;
  if (isPillow(spec.across) || spec.border !== undefined) {
    const sp = swellOf(id, spec, 0);
    const shaped = swellIsShaped(sp);
    if (shaped && isPillow(spec.across))
      bad(
        id,
        "a pillow takes a swell by widths only (no steps, centres or axis v).",
        "use border: { width, drop } for a stepped or offset swell, or leave the steps out",
      );
    const shape = {
      widthAt: (u: number) =>
        sp
          ? shaped
            ? swellFace(sp, u).w
            : blendAt(sp.widths, u, sp.blend)
          : w,
      changes: sp
        ? ([sp.widths[0]!.at, sp.widths[sp.widths.length - 1]!.at] as [
            number,
            number,
          ])
        : null,
      ...(shaped && sp
        ? {
            centreAt: (x: number) => swellFace(sp, x).c,
            along: swellAlong(sp),
            // every station and both sides of each step are cuts: straight blends exact,
            // a step a ramp of 0.02 mm
            extraCuts: [
              ...sp.widths.map((x) => x.at),
              ...sp.steps.flatMap((s) => [s - 1e-5, s + 1e-5]),
            ],
            steps: sp.steps,
          }
        : sp
          ? // the stations: where a straight blend bends (the strips between need no more cuts)
            { extraCuts: sp.widths.map((x) => x.at) }
          : {}),
    };
    if (spec.border !== undefined) {
      if (spec.across !== undefined && spec.across !== "flat")
        bad(
          id,
          "border and across both shape the flat sides.",
          "give one of them: border: { width, drop } or across",
        );
      if (spec.views?.length)
        bad(
          id,
          "a bordered profile takes no views.",
          "leave border out to cut the body to other views",
        );
      return buildBordered(
        cad,
        id,
        { ...spec, plane, holes: spec.holes as never },
        spec.border,
        shape,
      );
    }
    return buildPillow(
      cad,
      id,
      { ...spec, plane, holes: spec.holes as never },
      (spec.across as { pillow: PillowSpec }).pillow,
      shape,
    );
  }
  const ax = planeAxes(plane);
  const b = bounds(spec.outline);
  const reach =
    2 * Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1], w) + 0.01;
  const ac = spec.across;
  const asked =
    ac && typeof ac === "object"
      ? "chamfer" in ac
        ? ac.chamfer
        : "round" in ac
          ? ac.round
          : 0
      : 0;
  const holes = spec.holes ?? [];
  if (!Array.isArray(holes))
    bad(
      id,
      "holes must be a list of loops.",
      'give holes: [{ ref: "opening" }]',
    );
  // a bar of the section narrower than twice the across size would collapse: the size is
  // reduced to fit it, and the reply says so
  let acSize = asked;
  let barLine = "";
  if (asked > 0) {
    const bar = narrowestBar(spec.outline, holes);
    if (bar && bar.width < 2 * asked) {
      acSize = Math.floor(bar.width * 0.45 * 1e5) / 1e5;
      barLine = `across ${fmt(asked)} m: the narrowest bar is ${fmt(bar.width)} m wide at (${fmt(bar.at[0])}, ${fmt(bar.at[1])}) m in the ${plane} plane; ${fmt(acSize)} m used`;
      if (acSize < 1e-5)
        bad(
          id,
          `a bar of the outline is only ${fmt(bar.width)} m wide at (${fmt(bar.at[0])}, ${fmt(bar.at[1])}) m.`,
          'use across: "flat", or widen that bar in the outline',
        );
    }
  }
  const word = (n: Vec3) => directionWord(n);
  const capEnd = `side_${word(ax.n)}`;
  const capStart = `side_${word(neg(ax.n))}`;
  const sw = swellOf(id, spec, asked);
  // the swell's axis: the side view's horizontal (u, index 0) or vertical (v, index 1)
  // or a stated direction (the outline's corners measured along it)
  const sk = sw?.axis === "v" ? 1 : 0;
  const sAx = sk ? ax.v : ax.u;
  const span: [number, number] =
    sw?.axis === "d"
      ? (() => {
          const xs = [
            [b.min[0], b.min[1]],
            [b.max[0], b.min[1]],
            [b.max[0], b.max[1]],
            [b.min[0], b.max[1]],
          ].map((p) => swellX(sw, p as V2));
          return [Math.min(...xs), Math.max(...xs)];
        })()
      : [b.min[sk], b.max[sk]];
  const lo = sw ? Math.min(span[0], sw.widths[0].at) - 0.001 : 0;
  const hi = sw
    ? Math.max(span[1], sw.widths[sw.widths.length - 1].at) + 0.001
    : 0;
  // a 3D point's place along the swell's axis
  const alongAt = (p: Vec3): number =>
    sw?.axis === "d" ? swellX(sw, [dot(p, ax.u), dot(p, ax.v)]) : dot(p, sAx);
  // with middle offsets the stations are the body: extruded far enough to hold every station
  const reachOut = sw?.centres
    ? Math.max(
        ...sw.widths.map((x, i) => Math.abs(sw.centres![i]!.v) + x.v / 2),
      ) + 0.001
    : 0;
  // the swell is cut before the across finish, so the rounds follow the swelled sides; when the
  // library refuses that, the across goes first and the swell cuts it where the body is narrower
  let swellFirst = true;
  const fresh = (sharp = acSize): Part => {
    const outline =
      sharp > 0 ? sharpenSmallArcs(spec.outline, sharp).loop : spec.outline;
    const hs = holes.map((h) =>
      sharp > 0 && !("circle" in h) ? sharpenSmallArcs(h, sharp).loop : h,
    );
    const q = Part.extrude(cad, {
      id,
      section: {
        ...outline,
        ...(hs.length ? { holes: hs } : {}),
        plane,
        at: c0,
      },
      // a smooth swell cut first gives the sides alone: the body is made a little wider, so
      // no flat side lies on the swell where a station is the full width (that split the side)
      distance: reachOut
        ? [reachOut, reachOut]
        : sw?.blend === "smooth" && swellFirst
          ? [w / 2 + 0.001, w / 2 + 0.001]
          : [w / 2, w / 2],
    });
    q.rename(
      (f) =>
        f.op !== id
          ? null
          : f.role === "cap.end"
            ? `${id}:${capEnd}`
            : f.role === "cap.start"
              ? `${id}:${capStart}`
              : `${id}:${f.role.replace(/^side\./, "")}`,
      { merge: true },
    );
    if (sw && swellFirst) {
      try {
        q.intersect(
          swellTool(cad, id, sw, ax, c0, lo, hi, reach, capEnd, capStart),
        );
      } catch (e) {
        q.dispose();
        throw e;
      }
    }
    return q;
  };
  // the flat sides (swell pieces included) meet the outline's sides at these edges
  const caps = new Set([`${id}:${capEnd}`, `${id}:${capStart}`]);
  const baseOf = (n: string) => n.replace(/#\d+$/, "");
  const acrossEdges = (q: Part) =>
    q
      .edges({ faces: [...caps] })
      .items.filter(
        (e) => e.faces.filter((f) => caps.has(baseOf(f))).length === 1,
      );
  // the across size at an edge: the stations' sizes blended along u, at most 0.45 of the width there
  const floor5 = (v: number) => Math.floor(v * 1e5) / 1e5;
  const sizeAt = (mid: Vec3, top = acSize): number => {
    const u = alongAt(mid);
    let s = top;
    if (sw?.sizes)
      s = Math.min(top, stepBlendAt(sw.sizes, u, sw.blend, sw.steps));
    if (sw) s = Math.min(s, 0.45 * swellFace(sw, u).w);
    return floor5(s);
  };
  let p = fresh();
  // a refused library finish can leave the part's edges changed (seen: a smaller size that
  // works on a fresh body fails after a refusal), so every retry starts from a fresh body
  let tried = false;
  const attempt = (
    kind: "chamfer" | "fillet",
    set: { edge: string; size: number }[] | number,
  ): boolean => {
    if (tried) {
      p.dispose();
      p = fresh(typeof set === "number" ? set : acSize);
    }
    tried = true;
    const list =
      typeof set === "number"
        ? acrossEdges(p)
            .map((e) => ({ edge: e.name, size: sizeAt(e.mid, set) }))
            .filter((e) => e.size >= 1e-5)
        : set;
    return p.finishSet(kind, id, list);
  };
  /** An across edge's place: the outline side it runs along, its points, and where. */
  const placeOf = (e: { faces: string[]; mid: Vec3 }): string => {
    // the outline's sides are "<id>:side_<k>" (traced) or "<id>:<k - 1>" (stated)
    let k = 0;
    for (const f of e.faces) {
      const a = new RegExp(`^${id}:side_(\\d+)`).exec(f);
      const b = new RegExp(`^${id}:(\\d+)(#\\d+)?$`).exec(f);
      if (a) k = Number(a[1]);
      else if (b) k = Number(b[1]) + 1;
    }
    const at = `(${fmt(dot(e.mid, ax.u))}, ${fmt(dot(e.mid, ax.v))}) m`;
    return k
      ? `side_${k} (outline points ${k - 1} to ${k > nSides ? 0 : k}) at ${at}`
      : `edge ${e.faces.join("|")} at ${at}`;
  };
  let tightAt = "";
  const nSides =
    (spec.outline as { segments?: unknown[] }).segments?.length ?? 0;
  /**
   * Group test: the list in halves, each half tried alone, down to single edges; the edges
   * refused alone get the largest of their face limit and a few halvings that the library takes
   * together with the rest at their size. Named in the reply. False when no such set builds.
   */
  const localReduce = (kind: "chamfer" | "fillet", size: number): boolean => {
    p.dispose();
    p = fresh();
    tried = false;
    const items = acrossEdges(p).map((e) => ({
      edge: e.name,
      size: sizeAt(e.mid),
      mid: e.mid,
      faces: e.faces,
      length: e.length,
    }));
    if (items.length < 2) return false;
    const lim = p.limits(items.map((e) => e.edge));
    const allow = new Map(items.map((e, k) => [e.edge, lim[k]!.allows]));
    // greedy with groups: edges join the accepted set a chunk at a time; a chunk the library
    // refuses with the accepted ones is halved down to single edges, and a single refused edge
    // is a tight one (this finds edges that fail only together with their neighbours too)
    let tries = 0;
    const good: typeof items = [];
    const refused: typeof items = [];
    const tryAdd = (chunk: typeof items) => {
      if (!chunk.length) return;
      if (tries > 80) {
        refused.push(...chunk);
        return;
      }
      tries++;
      const list = [...good, ...chunk].map((e) => ({
        edge: e.edge,
        size: e.size,
      }));
      if (attempt(kind, list)) {
        good.push(...chunk);
        return;
      }
      if (chunk.length === 1) {
        refused.push(chunk[0]!);
        return;
      }
      const h = chunk.length >> 1;
      tryAdd(chunk.slice(0, h));
      tryAdd(chunk.slice(h));
    };
    // long edges first: where a short side and a long one cannot both take the size, the short
    // one is the tight corner and gives way
    const order = [...items].sort((a, b) => b.length - a.length);
    for (let k = 0; k < order.length; k += 8) tryAdd(order.slice(k, k + 8));
    const badOf = (_: typeof items) => refused;
    const bad = badOf(items);
    if (bad.length)
      // every refused edge at once, each with the size its faces allow, so one build suffices
      tightAt = `; the library refuses it at ${bad.length} edge(s): ${bad
        .map(
          (e) =>
            `${placeOf(e)} (its faces allow ${fmt(floor5(0.9 * (allow.get(e.edge) ?? 0)))} m)`,
        )
        .join("; ")}`;
    if (!bad.length || bad.length > items.length / 2) return false;
    const badSet = new Set(bad.map((e) => e.edge));
    const sizes: [number, boolean][] = [];
    for (let s = size / 2; s >= 0.0005; s /= 2) sizes.push([s, false]);
    for (let s = size / 2; s >= 0.0005; s /= 2) sizes.push([s, true]);
    for (const [s, capped] of sizes) {
      const set = items.map((e) => ({
        edge: e.edge,
        size: badSet.has(e.edge)
          ? floor5(
              Math.min(s, e.size, capped ? 0.9 * (allow.get(e.edge) ?? s) : s),
            )
          : e.size,
      }));
      if (set.some((e) => !(e.size >= 1e-5))) continue;
      if (attempt(kind, set)) {
        const word = kind === "chamfer" ? "chamfer" : "round";
        addRefLine(
          p,
          `across ${word} ${fmt(size)} m on the other ${items.length - bad.length} edge(s); reduced at the tight corner(s) only: ${placeList(
            bad.map(
              (e) =>
                `${placeOf(e)} ${fmt(set.find((x) => x.edge === e.edge)!.size)} m`,
            ),
          )}`,
        );
        return true;
      }
    }
    return false;
  };
  try {
    const across = spec.across ?? "flat";
    if (across !== "flat" && typeof across === "object") {
      if ("chamfer" in across || "round" in across) {
        const kind = "chamfer" in across ? "chamfer" : "fillet";
        const size = acSize;
        if (!(size > 0 && size < w / 2))
          bad(
            id,
            `across ${kind === "chamfer" ? "chamfer" : "round"} ${fmt(size)} m does not fit a width of ${fmt(w)} m.`,
            `give a size above 0 and below ${fmt(w / 2)} m`,
          );
        let ok = false;
        for (const first of sw ? [true, false] : [true]) {
          if (ok) break;
          if (!first) {
            swellFirst = false;
            tried = true;
          }
          if (tried) {
            p.dispose();
            p = fresh();
            tried = false;
          }
          const items = acrossEdges(p);
          ok = attempt(
            kind,
            items.map((e) => ({ edge: e.name, size: sizeAt(e.mid) })),
          );
          // refused: find the edges the library refuses at this size (halves of the list tried
          // apart) and reduce only those, the rest keep the stated size
          if (!ok) ok = localReduce(kind, size);
          if (!ok) {
            // a short traced side: every edge gets the size its faces allow, up to the asked one
            const lim = p.limits(items.map((e) => e.name));
            const set = items
              .map((e, k) => ({
                edge: e.name,
                size: Math.min(
                  sizeAt(e.mid),
                  Math.floor(lim[k].allows * 0.9 * 1e5) / 1e5,
                ),
              }))
              .filter((s) => s.size >= 1e-5);
            if (set.length === items.length && set.some((s) => s.size < size))
              ok = attempt(kind, set);
            const small = set.filter((s) => s.size < size);
            if (ok && small.length)
              addRefLine(
                p,
                `across ${fmt(size)} m: ${small.length} edge(s) along short sides take the size their faces allow: ${placeList(
                  small.map(
                    (s) =>
                      `${placeOf(items.find((e) => e.name === s.edge)!)} ${fmt(s.size)} m`,
                  ),
                )}`,
              );
          }
          // still refused (a tight corner the size cannot pass): the largest of a few halvings
          // that the library takes, said in the reply
          // with a swell, the other order (across first, the swell cuts after) is tried at the
          // stated size before any size is halved everywhere
          for (let s = size / 2; !ok && !(sw && first) && s >= 0.0005; s /= 2) {
            const t = Math.floor(s * 1e5) / 1e5;
            ok = attempt(kind, t);
            if (ok)
              addRefLine(
                p,
                `across ${kind === "chamfer" ? "chamfer" : "round"} ${fmt(size)} m refused by the library at a tight corner of the outline${tightAt}; ${fmt(t)} m used everywhere`,
              );
          }
        }
        if (ok && sw && !swellFirst) {
          p.intersect(
            swellTool(cad, id, sw, ax, c0, lo, hi, reach, capEnd, capStart),
          );
          addRefLine(
            p,
            `across after the swell refused by the library; the across is made on the full width and the swell cuts it where the body is narrower`,
          );
        }
        if (!ok) {
          const ae = acrossEdges(p);
          const lim = p.limits(ae.map((e) => e.name));
          const small = Math.min(...lim.map((l) => l.allows));
          const fits = Math.floor(small * 0.9 * 1e5) / 1e5;
          // the sides too short for the size: the outline's sides shorter than twice the size
          // (a round needs that much side to turn in and out), else the sides whose faces allow
          // less than the size; their names and lengths are the cause to state
          const sideOf = (faces: string[]): string => {
            for (const f of faces) {
              const a = new RegExp(`^${id}:side_(\\d+)`).exec(f);
              const b = new RegExp(`^${id}:(\\d+)(#\\d+)?$`).exec(f);
              const k = a ? Number(a[1]) : b ? Number(b[1]) + 1 : 0;
              if (k)
                return `side_${k} (outline points ${k - 1} to ${k > nSides ? 0 : k})`;
            }
            return faces.join("|");
          };
          const rows = ae.map((e, k) => ({
            side: sideOf(e.faces),
            length: e.length,
            allows: lim[k]!.allows,
          }));
          const tooShort = rows.filter((r) => r.length < 2 * size);
          const short = (
            tooShort.length ? tooShort : rows.filter((r) => r.allows < size)
          ).sort((x, y) => x.length - y.length);
          const seen = new Set<string>();
          const shortText = short
            .filter((r) => {
              if (seen.has(r.side)) return false;
              seen.add(r.side);
              return true;
            })
            .slice(0, 5)
            .map(
              (r) =>
                `${r.side} is ${(r.length * 1000).toFixed(2)} mm long (its faces allow ${(r.allows * 1000).toFixed(2)} mm)`,
            );
          // advice: a size under every one tried (down to 0.0005 m), else none and why
          bad(
            id,
            `the library refused the across ${kind === "chamfer" ? "chamfer" : "round"} of ${fmt(size)} m and every half of it down to 0.0005 m${tightAt}.${shortText.length ? ` Sides too short for it: ${shortText.join("; ")}${seen.size > 5 ? "; ..." : ""}: merge each into its neighbours (clean: 0.0005 on the ref, or restate the outline without them).` : ""}`,
            Number.isFinite(small) && fits >= 1e-4 && fits < 0.0005
              ? `give at most ${fmt(fits)} m (the shortest side allows that), or use across: "flat"`
              : Number.isFinite(small) && fits < 1e-4
                ? `no useful size fits: a side of the outline allows only ${fmt(small)} m; merge the outline's shortest sides (clean: 0.0005) or use across: "flat"`
                : `no across size fits here: the library refuses it at a tight corner, not for lack of room; use across: "flat", or merge the outline's shortest sides (clean: 0.0005)`,
          );
        }
        const pre = kind === "chamfer" ? "chamfer" : "round";
        p.rename(
          (f) => {
            if (f.op !== id || !f.role.startsWith(`${kind}.`)) return null;
            const parts = f.role
              .slice(kind.length + 1)
              .split("|")
              .map((x) => x.split(":").pop()!.replace(/#\d+$/, ""));
            const side =
              parts.find((x) => /^side_\d+$/.test(x)) ??
              parts.find((x) => x !== capEnd && x !== capStart) ??
              parts[0];
            const flat = parts.find((x) => x === capEnd || x === capStart);
            return flat
              ? `${id}:${pre}_${side.replace(/^side_/, "")}_${flat.replace(/^side_/, "")}`
              : `${id}:${pre}_${side}`;
          },
          { merge: true },
        );
      } else if ("taper" in across) {
        const [wt, wb] = across.taper;
        if (!(wt > 0 && wb > 0))
          bad(
            id,
            "taper widths must be above 0.",
            "give taper: [w_top, w_bottom] in metres",
          );
        const loop: LoopSpec = {
          start: [c0 - wb / 2, b.min[1] - 1e-4],
          segments: [
            { to: [c0 + wb / 2, b.min[1] - 1e-4] },
            { to: [c0 + wt / 2, b.max[1] + 1e-4] },
            { to: [c0 - wt / 2, b.max[1] + 1e-4] },
          ],
          close: true,
        };
        const uc = (b.min[0] + b.max[0]) / 2;
        p.intersect(
          throughTool(cad, id, loop, mul(ax.u, uc), ax.n, ax.v, reach, "taper"),
        );
        // the two slanted sides are still the body's flat sides: same names as without taper
        p.rename(
          (f) =>
            f.op !== id
              ? null
              : f.role === "taper.1"
                ? `${id}:${capEnd}`
                : f.role === "taper.close"
                  ? `${id}:${capStart}`
                  : null,
          { merge: true },
        );
      } else if (isAcrossAlong(across)) {
        // stations placed by a picture point: their place along the body
        const st = across.stations?.map((s) => ({
          ...s,
          at: Array.isArray(s.at) ? dot(s.at as unknown as Vec3, ax.u) : s.at,
        }));
        const t = alongTool(
          cad,
          id,
          st ? { ...across, stations: st } : across,
          spec.outline,
          ax,
          c0,
          { plus: capEnd, minus: capStart },
        );
        p.intersect(t.tool);
        addRefLine(
          p,
          `across shape along the body: ${t.pieces} piece(s)${across.follow ? ` following the local ${across.follow === "both" ? "top and bottom" : "top"}` : ""}${st ? `, ${st.length} station(s) ${(across.blend ?? "step") === "step" ? "stepped" : "blended"} at ${st.map((s) => fmt(s.at)).join(", ")} m` : ""}; shaped faces ${t.words.join(", ")}; widest ${fmt(t.wmax)} m`,
        );
      } else if ("shape" in across) {
        const sh = shapeLoop(id, across.shape, c0, b.min[1], b.max[1]);
        const uc = (b.min[0] + b.max[0]) / 2;
        p.intersect(
          throughTool(
            cad,
            id,
            sh.loop,
            mul(ax.u, uc),
            ax.n,
            ax.v,
            reach,
            "shape",
          ),
        );
        // the full-width uprights are still the body's flat sides; the rest named by the way
        // they face (shape.<k>), listed in the reply
        p.rename(
          (f) => {
            if (f.op !== id || !f.role.startsWith("shape.")) return null;
            const k = f.role.slice(6);
            if (sh.outer.has(k))
              return `${id}:${sh.outer.get(k)! > 0 ? capEnd : capStart}`;
            return null;
          },
          { merge: true },
        );
        addRefLine(
          p,
          `across shape: ${sh.words.length} shaped faces (${sh.words.join(", ")}); widest ${fmt(sh.wmax)} m, the outline's height ${fmt(b.max[1] - b.min[1])} m`,
        );
      } else if ("section" in across) {
        const uc = (b.min[0] + b.max[0]) / 2;
        p.intersect(
          throughTool(
            cad,
            id,
            across.section,
            mul(ax.u, uc),
            ax.n,
            ax.v,
            reach,
            "section",
          ),
        );
      } else
        bad(
          id,
          `across ${JSON.stringify(across)} is not a profile.`,
          'use "flat", { chamfer: m }, { round: m }, { taper: [w_top, w_bottom] }, { shape: [[width, at], ...] } or { section: loop }',
        );
    }
    (spec.views ?? []).forEach((v, i) => {
      const f = PLANES[v.plane];
      if (!f)
        bad(
          id,
          `view ${i}: plane "${v.plane}" is not a plane name.`,
          "use left, right, front, back, top or bottom",
        );
      const vx = planeAxes(v.plane);
      p.intersect(
        throughTool(
          cad,
          id,
          v.outline,
          [0, 0, 0],
          vx.u,
          vx.v,
          reach,
          `view${i}`,
        ),
      );
    });
  } catch (e) {
    p.dispose();
    throw e;
  }
  if (barLine) addRefLine(p, barLine);
  return p;
}

/** The profile kind for a document evaluator. */
export function profileKinds(cad: Cad) {
  return {
    profile: (a: EvalArgs<unknown>): EvalOutput<Part> => {
      const p = buildProfile(cad, a.op.id, a.params as unknown as ProfileSpec);
      return { value: p, names: [...new Set(p.names())] };
    },
  };
}

export const PROFILE_HELP = [
  'profile: a body from a side outline with shaped depth. { outline: { ref: "receiver" }, width: 0.03, across: { chamfer: 0.004 } }. outline: a traced ref (placed where it was traced, plane from its view) or a loop with plane. width across the plane, centre along its normal (default 0). across: "flat", { chamfer: m } or { round: m } on both flat sides, { taper: [w_top, w_bottom] }, { section: loop (x across, y up) }, { pillow: { edge, reach, steps?, curve? } } (a shaped piece: full width in the middle falling to the edge thickness at the outline over reach metres, in flat steps; reach may be stations [{ at, reach }]; faces pillow_left / pillow_right, the middle side_left / side_right). ridges: { side, count, width, height, length: m | [first, last] } wraps bars round that outline side onto both flat sides, round tips (faces ridge_top, ridge_side). swell: [{ at: <u metres or { ref }>, width, across? }] with blend: "smooth" (default: flat where the width holds, one smooth face where it changes), "linear" (flat panels) or "step"; the across of a station is the across size there; the swelled side keeps the name side_left (in pieces #k, one face for features). A station\'s centre: m moves the middle along the plane\'s normal there (an arm that leans to one side). Two stations at one place make a hard step (faces swell.step<k>, swell.step<k>b). swell: { stations, blend?, axis: "v" } runs the stations up the side view (width by height: an upper band wider than the lower side); axis: { angle: 35, from?: [u, v] } or { from: [u, v], to: [u, v] } runs them along a stated direction (a slanted part), at counted in metres from that point. A swell works with border and holes too (a step there is a true step, face swell.step<k>; a 0.02 mm ramp where an opening crosses the step). Zones (panel region) cross steps as one statement. views: [{ ref: "receiver_top" }] cuts it to other views\' outlines.',
  'border: { width, drop, profile?: "chamfer" | "round" | "cove", facets?, side?: "both" | "left", stretches?: [{ from, to, width } | { sides: [..], width }] }: the flat sides fall drop metres to the outline over width metres, as offset rings of the outline (one flat facet per side and ring, mitred corners, rings meeting where the body is narrow); a stretch of width 0 stays upright; faces border_left / border_right, the middle side_left / side_right. proud: m with a border: the piece stands that far off the face behind it, the drop must stay under it. holes take the border on their own edges. loop: { inner: <outline>, section: { round: m } | { chamfer: m } | { cove: m } | { pillow } }: a guard or ring handle, the inner outline a hole with the same section as the outer edges.',
  'ridges: { on: "left" | "both", along: ["front"] | from, to, inset?, count | pitch, width, height, length: m | [first, last], lean?: deg, section?: "round" | "flat", ends?: "round" | "square", band?: { width, height }, cut?: true } lies bars ON the flat side along that outline stretch, each from inset metres in, turned lean degrees toward the stretch\'s end, refused when one runs past the outline (faces ridge_top, ridge_foot, band_top, band_side); with cut: true each is a groove cut into the outline side instead, length deep from the edge, height deep from each side named (through at half the width), its ends slits on the sides (faces groove_wall, groove_floor). panel: { offset, from, to | along, depth | raise, corner?, on? } (or a list): the outline offset in over a stretch, closed by a straight line, pressed in or raised, its floor following the face (panel_floor / panel_top, panel_wall). A zone: panel: { region: <loop or { ref }> | { above: [[u, v], ...] } | { below: [[u, v], ...] }, raise | depth, edge?: "sharp" | { chamfer: [w, d] } | { round: r }, on? } raises or sinks that region of the side view as part of the body (it may reach past the outline: the body clips it); the region\'s outline is where the step leaves the face, the chamfer or round runs inward (faces panel_top or panel_floor, panel_wall, panel_edge). band: { along | from, to, offset?, width, depth | raise, on? } (or a list): a strip following the outline round its corners and fillets (band_floor / band_top, band_wall).',
  "Faces: <id>:side_<k> (traced side k), side_left / side_right (the flat sides), chamfer_<k>_<side> or round_<k>_<side>, taper.<n>, section.<n>, swell.<n>, view<i>.<n>.",
].join("\n");
