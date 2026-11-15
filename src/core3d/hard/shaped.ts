// Shaped pieces: a profile body whose section is pillowed instead of flat sides with a bevel.
//   profile { outline, width, swell?, across: { pillow: { edge, reach, steps?, curve? } } }
// - width (or the swell's width at u): the full thickness in the middle of the piece.
// - edge: the thickness at the outline, metres (less than the width); with a swell it scales
//   with the width there, so a thinner part keeps the same share of shaping.
// - reach: how far in from the outline the thickness falls, metres; a number or stations
//   [{ at: <u metres>, reach }] blended smoothly along u (the edge radius varying along the
//   outline). Where the outline is too narrow for it, it is reduced there and the reply says
//   where.
// - steps: flat facets across the fall (default 3); curve: "round" (a quarter ellipse, default:
//   it leaves the outline's wall upright and meets the middle level) or "line" (straight).
// The piece is one closed solid of flat faces: the wall round the outline, `steps` bands of
// facets on each side, and the middle (one face where the thickness holds, facets where a swell
// changes it). Faces: the wall keeps the outline's side names (<id>:<k> as traced), the middle
// is side_left / side_right as on a flat profile (features and patterns take it), the bands
// are <id>:pillow_left / pillow_right.

import type { Cad, Vec3 } from "../backends/cad.ts";
import { KernelError, fmt } from "../kernel/exact/errors.ts";
import { Part } from "../kernel/exact/part.ts";
import { resolveSection, samples } from "../kernel/exact/section.ts";
import type { LoopSpec, PlaneName, V2 } from "../kernel/exact/section.ts";
import { directionWord } from "../place/frame.ts";
import { addRefLine, planeAxes } from "./refs.ts";

export interface PillowSpec {
  edge: number;
  reach: number | { at: number; reach: number }[];
  steps?: number;
  curve?: "round" | "line";
}

export const isPillow = (a: unknown): a is { pillow: PillowSpec } =>
  !!a && typeof a === "object" && "pillow" in (a as object);

function bad(id: string, cause: string, retry: string): never {
  throw new KernelError("profile.spec", `profile "${id}": ${cause}`, "", retry);
}

const sub = (a: V2, b: V2): V2 => [a[0] - b[0], a[1] - b[1]];
const len = (a: V2) => Math.hypot(a[0], a[1]);
const cross2 = (a: V2, b: V2) => a[0] * b[1] - a[1] * b[0];
const dot2 = (a: V2, b: V2) => a[0] * b[0] + a[1] * b[1];

/** The outline as a counter-clockwise polyline with each edge's side name; arcs in pieces of at most `deg` degrees. */
export function outlinePolyline(
  outline: LoopSpec,
  deg = 12,
): { pts: V2[]; names: string[] } {
  const r = resolveSection({ ...outline, plane: "front" } as never);
  const pts: V2[] = [];
  const names: string[] = [];
  for (const p of r.loops[0]!) {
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
      names.push(p.name);
    }
  }
  let area = 0;
  for (let i = 0; i < pts.length; i++)
    area += cross2(pts[i]!, pts[(i + 1) % pts.length]!);
  if (area < 0) {
    // reverse: edge i ran from i to i+1; reversed edges keep their names
    const P = pts.slice().reverse();
    const N = names.slice().reverse();
    // after reversal edge j runs from P[j] to P[j+1], which was edge (n-2-j) mod n
    const n = pts.length;
    const N2 = P.map((_, j) => N[(j + 1) % n]!);
    return { pts: P, names: N2 };
  }
  return { pts, names };
}

/** Splits edges longer than `max` (only those that run inside [lo, hi] of u when given). */
function subdivide(
  pts: V2[],
  names: string[],
  max: number,
  lo = -Infinity,
  hi = Infinity,
): { pts: V2[]; names: string[] } {
  const P: V2[] = [];
  const N: string[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    P.push(a);
    N.push(names[i]!);
    const inRange = Math.max(a[0], b[0]) > lo && Math.min(a[0], b[0]) < hi;
    const k = inRange ? Math.ceil(len(sub(b, a)) / max) : 1;
    for (let j = 1; j < k; j++) {
      P.push([a[0] + ((b[0] - a[0]) * j) / k, a[1] + ((b[1] - a[1]) * j) / k]);
      N.push(names[i]!);
    }
  }
  return { pts: P, names: N };
}

function segHit(p: V2, p2: V2, q: V2, q2: V2): boolean {
  const r = sub(p2, p);
  const s = sub(q2, q);
  const den = cross2(r, s);
  if (Math.abs(den) < 1e-18) return false;
  const t = cross2(sub(q, p), s) / den;
  const u = cross2(sub(q, p), r) / den;
  return t > 1e-9 && t < 1 - 1e-9 && u > 1e-9 && u < 1 - 1e-9;
}

/** The edges of a polyline that cross another edge (none: it is simple). */
function crossings(poly: V2[]): number[] {
  const n = poly.length;
  const out = new Set<number>();
  for (let i = 0; i < n; i++)
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segHit(poly[i]!, poly[(i + 1) % n]!, poly[j]!, poly[(j + 1) % n]!)) {
        out.add(i);
        out.add(j);
      }
    }
  return [...out];
}

/** Distance along the ray from p in direction d to the first edge that is not i's neighbour. */
function rayDepth(pts: V2[], i: number, d: V2): number {
  const n = pts.length;
  const p = pts[i]!;
  let best = Infinity;
  for (let j = 0; j < n; j++) {
    if (j === i || (j + 1) % n === i) continue;
    const a = pts[j]!;
    const b = pts[(j + 1) % n]!;
    const s = sub(b, a);
    const den = cross2(d, s);
    if (Math.abs(den) < 1e-15) continue;
    const t = cross2(sub(a, p), s) / den;
    const u = cross2(sub(a, p), d) / den;
    if (t > 1e-9 && u >= -1e-9 && u <= 1 + 1e-9) best = Math.min(best, t);
  }
  return best;
}

/** Inward miter vectors (unit inset per unit reach) of a counter-clockwise polyline. */
function miters(pts: V2[]): V2[] {
  const n = pts.length;
  return pts.map((p, i) => {
    const a = pts[(i - 1 + n) % n]!;
    const b = pts[(i + 1) % n]!;
    const e0 = sub(p, a);
    const e1 = sub(b, p);
    const n0: V2 = [-e0[1] / len(e0), e0[0] / len(e0)];
    const n1: V2 = [-e1[1] / len(e1), e1[0] / len(e1)];
    let m: V2 = [n0[0] + n1[0], n0[1] + n1[1]];
    const l = len(m);
    if (l < 1e-9) m = n0;
    else m = [m[0] / l, m[1] / l];
    const c = Math.max(dot2(m, n0), 0.4);
    return [m[0] / c, m[1] / c] as V2;
  });
}

/**
 * The reach at each outline point: as asked, then held under 0.4 of the depth of the body
 * along its inset direction, kept from changing faster than 0.6 m per metre along the
 * outline, and lowered until every inset edge keeps its direction and the inset loop does not
 * cross itself.
 */
export function fitReach(
  pts: V2[],
  asked: number[],
): {
  reach: number[];
  mit: V2[];
  reduced: { at: V2; from: number; to: number }[];
} {
  const n = pts.length;
  const mit = miters(pts);
  const r = asked.slice();
  for (let i = 0; i < n; i++) {
    const m = mit[i]!;
    const ml = len(m);
    const depth = rayDepth(pts, i, [m[0] / ml, m[1] / ml]);
    r[i] = Math.min(r[i]!, (0.4 * depth) / ml);
  }
  const s: number[] = [0];
  for (let i = 1; i < n; i++)
    s.push(s[i - 1]! + len(sub(pts[i]!, pts[i - 1]!)));
  const smooth = () => {
    for (let pass = 0; pass < 2; pass++) {
      for (let k = 1; k < 2 * n; k++) {
        const i = k % n;
        const j = (k - 1) % n;
        const d = len(sub(pts[i]!, pts[j]!));
        r[i] = Math.min(r[i]!, r[j]! + 0.6 * d);
      }
      for (let k = 2 * n - 2; k >= 0; k--) {
        const i = k % n;
        const j = (k + 1) % n;
        const d = len(sub(pts[i]!, pts[j]!));
        r[i] = Math.min(r[i]!, r[j]! + 0.6 * d);
      }
    }
  };
  smooth();
  const inset = () =>
    pts.map(
      (p, i) => [p[0] + mit[i]![0] * r[i]!, p[1] + mit[i]![1] * r[i]!] as V2,
    );
  for (let it = 0; it < 60; it++) {
    const q = inset();
    let ok = true;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const e = sub(pts[j]!, pts[i]!);
      const f = sub(q[j]!, q[i]!);
      if (dot2(e, f) < 0.15 * dot2(e, e)) {
        r[i] = r[i]! * 0.75;
        r[j] = r[j]! * 0.75;
        ok = false;
      }
    }
    if (ok) {
      // lower the reach only round the edges that cross
      const x = crossings(q);
      if (!x.length) break;
      for (const i of x)
        for (let d = -2; d <= 3; d++) {
          const k = (i + d + n) % n;
          r[k] = r[k]! * 0.8;
        }
    }
    smooth();
  }
  const reduced: { at: V2; from: number; to: number }[] = [];
  for (let i = 0; i < n; i++)
    if (r[i]! < asked[i]! * 0.98)
      reduced.push({ at: pts[i]!, from: asked[i]!, to: r[i]! });
  return { reach: r, mit, reduced };
}

/** Triangles of a simple counter-clockwise polygon, the ear with the shortest new edge first. */
export function triangulate(poly: V2[]): [number, number, number][] {
  const idx = poly.map((_, i) => i);
  const out: [number, number, number][] = [];
  const inTri = (p: V2, a: V2, b: V2, c: V2) =>
    cross2(sub(b, a), sub(p, a)) > 1e-14 &&
    cross2(sub(c, b), sub(p, b)) > 1e-14 &&
    cross2(sub(a, c), sub(p, c)) > 1e-14;
  // a point on the new edge would leave a triangle of three points in a line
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
        if (inTri(poly[q]!, a, b, c) || onSeg(poly[q]!, a, c)) ear = false;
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

/** How far four points stray from one plane (metres). */
function planeGap(p: Vec3[]): number {
  const [a, b, c, d] = p as [Vec3, Vec3, Vec3, Vec3];
  const u: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const v: Vec3 = [d[0] - b[0], d[1] - b[1], d[2] - b[2]];
  const nn: Vec3 = [
    u[1] * v[2] - u[2] * v[1],
    u[2] * v[0] - u[0] * v[2],
    u[0] * v[1] - u[1] * v[0],
  ];
  const l = Math.hypot(...nn);
  if (l < 1e-18) return 0;
  return Math.max(
    ...p.map((q) =>
      Math.abs(
        ((q[0] - a[0]) * nn[0] +
          (q[1] - a[1]) * nn[1] +
          (q[2] - a[2]) * nn[2]) /
          l,
      ),
    ),
  );
}

export interface PillowShape {
  /** The middle thickness at u (the width, or the swell's width there). */
  widthAt: (u: number) => number;
  /** u range over which the thickness changes (edges there are split finely). */
  changes: [number, number] | null;
}

/** Builds the pillowed profile body. */
export function buildPillow(
  cad: Cad,
  id: string,
  spec: {
    outline: LoopSpec;
    plane?: PlaneName;
    width: number;
    centre?: number;
    holes?: unknown[];
    views?: unknown[];
  },
  pillow: PillowSpec,
  shape: PillowShape,
): Part {
  const W = spec.width;
  const fix =
    "give across: { pillow: { edge: 0.018, reach: 0.008, steps: 3 } } (edge: the thickness at the outline, reach: how far in it falls)";
  if (!(
    pillow &&
    typeof pillow.edge === "number" &&
    pillow.edge > 0 &&
    pillow.edge < W
  ))
    bad(
      id,
      `pillow edge ${JSON.stringify(pillow?.edge)} m is not between 0 and the width ${fmt(W)} m.`,
      fix,
    );
  const steps = pillow.steps ?? 3;
  if (!(Number.isInteger(steps) && steps >= 1 && steps <= 8))
    bad(
      id,
      `pillow steps ${JSON.stringify(steps)} is not a whole number from 1 to 8.`,
      fix,
    );
  const curve = pillow.curve ?? "round";
  if (curve !== "round" && curve !== "line")
    bad(id, `pillow curve "${curve}" is not "round" or "line".`, fix);
  const reachSt = Array.isArray(pillow.reach)
    ? [...pillow.reach].sort((a, b) => a.at - b.at)
    : null;
  if (
    reachSt
      ? !reachSt.length ||
        reachSt.some((s) => !(s.reach > 0) || typeof s.at !== "number")
      : !(typeof pillow.reach === "number" && pillow.reach > 0)
  )
    bad(
      id,
      `pillow reach ${JSON.stringify(pillow.reach)} is not a size above 0 or stations [{ at, reach }].`,
      fix,
    );
  if (spec.holes?.length || spec.views?.length)
    bad(
      id,
      "a pillowed profile takes no holes or views.",
      "cut the opening with an opening feature after it, or leave across: { pillow } out",
    );
  const reachAt = (u: number): number => {
    if (!reachSt) return pillow.reach as number;
    if (u <= reachSt[0]!.at) return reachSt[0]!.reach;
    const last = reachSt[reachSt.length - 1]!;
    if (u >= last.at) return last.reach;
    let i = 0;
    while (reachSt[i + 1]!.at <= u) i++;
    const a = reachSt[i]!;
    const b = reachSt[i + 1]!;
    const t = (u - a.at) / (b.at - a.at);
    const s = t * t * (3 - 2 * t);
    return a.reach + (b.reach - a.reach) * s;
  };
  let { pts, names } = outlinePolyline(spec.outline);
  // fine points where the thickness or the reach changes, so the faces follow the change
  const rlo = reachSt ? reachSt[0]!.at : Infinity;
  const rhi = reachSt ? reachSt[reachSt.length - 1]!.at : -Infinity;
  const lo = Math.min(shape.changes?.[0] ?? Infinity, rlo);
  const hi = Math.max(shape.changes?.[1] ?? -Infinity, rhi);
  if (lo < hi) ({ pts, names } = subdivide(pts, names, 0.004, lo, hi));
  // long straight runs in a few pieces as well, so the reach can ease where the body narrows
  ({ pts, names } = subdivide(pts, names, 0.012));
  const asked = pts.map((p) => reachAt(p[0]));
  const fit = fitReach(pts, asked);
  const n = pts.length;
  const ax = planeAxes(spec.plane ?? "left");
  const c0 = spec.centre ?? 0;
  const word = (v: Vec3) => directionWord(v);
  const plusName = `side_${word(ax.n)}`;
  const minusName = `side_${word([-ax.n[0], -ax.n[1], -ax.n[2]])}`;
  // ring k: inset fraction and height fraction (0 at the outline's edge level, 1 the middle)
  const ring = (k: number): [number, number] => {
    const t = k / steps;
    if (curve === "line") return [t, t];
    const th = (t * Math.PI) / 2;
    return [1 - Math.cos(th), Math.sin(th)];
  };
  const edgeShare = pillow.edge / W;
  const points: Vec3[] = [];
  const P = (u: number, v: number, nn: number): number => {
    points.push([
      ax.u[0] * u + ax.v[0] * v + ax.n[0] * (c0 + nn),
      ax.u[1] * u + ax.v[1] * v + ax.n[1] * (c0 + nn),
      ax.u[2] * u + ax.v[2] * v + ax.n[2] * (c0 + nn),
    ]);
    return points.length - 1;
  };
  // idx[side][k][i]
  const idx: number[][][] = [[], []];
  const ring2: V2[][] = [];
  for (let k = 0; k <= steps; k++) {
    const [fi] = ring(k);
    ring2.push(
      pts.map((p, i) => [
        p[0] + fit.mit[i]![0] * fit.reach[i]! * fi,
        p[1] + fit.mit[i]![1] * fit.reach[i]! * fi,
      ]),
    );
  }
  const halfAt = (k: number, i: number) => {
    const q = ring2[k]![i]!;
    const H = shape.widthAt(q[0]);
    const E = edgeShare * H;
    const [, fh] = ring(k);
    return (E + (H - E) * fh) / 2;
  };
  for (const [s, sign] of [
    [0, 1],
    [1, -1],
  ] as const)
    for (let k = 0; k <= steps; k++)
      idx[s]!.push(ring2[k]!.map((q, i) => P(q[0], q[1], sign * halfAt(k, i))));
  const faces: number[][] = [];
  const area = (t: number[]) => {
    const [a, b, c] = t.map((i) => points[i]!) as [Vec3, Vec3, Vec3];
    const u: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    return Math.hypot(
      u[1] * v[2] - u[2] * v[1],
      u[2] * v[0] - u[0] * v[2],
      u[0] * v[1] - u[1] * v[0],
    );
  };
  const same = (i: number, j: number) => {
    const a = points[i]!;
    const b = points[j]!;
    return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 1e-9;
  };
  /** A face with repeated points dropped; nothing when no area is left. */
  const push = (q: number[]) => {
    const r = q.filter((x, k) => !same(x, q[(k + 1) % q.length]!));
    if (r.length < 3) return;
    if (r.length === 3 && area(r) < 1e-13) return;
    faces.push(r);
  };
  const quad = (q: number[]) => {
    const g = planeGap(q.map((i) => points[i]!));
    if (g < 1e-8) push(q);
    else {
      // split along the diagonal that leaves the larger smaller triangle
      const [a, b, c, d] = q as [number, number, number, number];
      const m1 = Math.min(area([a, b, c]), area([a, c, d]));
      const m2 = Math.min(area([b, c, d]), area([b, d, a]));
      if (m1 >= m2) {
        push([a, b, c]);
        push([a, c, d]);
      } else {
        push([b, c, d]);
        push([b, d, a]);
      }
    }
  };
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    quad([idx[0]![0]![i]!, idx[1]![0]![i]!, idx[1]![0]![j]!, idx[0]![0]![j]!]);
    for (let s = 0; s < 2; s++)
      for (let k = 0; k < steps; k++)
        quad([
          idx[s]![k]![i]!,
          idx[s]![k]![j]!,
          idx[s]![k + 1]![j]!,
          idx[s]![k + 1]![i]!,
        ]);
  }
  // the middle: one face where its points lie in a plane, else triangles
  const mid = ring2[steps]!;
  for (let s = 0; s < 2; s++) {
    const top = idx[s]![steps]!;
    const flat =
      Math.max(
        ...top
          .map((i) => points[i]!)
          .map((p) =>
            Math.abs(
              p[0] * ax.n[0] +
                p[1] * ax.n[1] +
                p[2] * ax.n[2] -
                points[top[0]!]![0] * ax.n[0] -
                points[top[0]!]![1] * ax.n[1] -
                points[top[0]!]![2] * ax.n[2],
            ),
          ),
      ) < 1e-9;
    if (flat) faces.push(top.slice());
    else
      for (const [a, b, c] of triangulate(mid))
        faces.push([top[a]!, top[b]!, top[c]!]);
  }
  // naming: the wall by the outline side it stands on, the middle and the bands by height
  const hS = (u: number) => shape.widthAt(u) / 2;
  const [, fhPrev] = ring(steps - 1);
  const nearestSide = (u: number, v: number): string => {
    let best = 0;
    let bd = Infinity;
    for (let i = 0; i < n; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % n]!;
      const e = sub(b, a);
      const t = Math.max(0, Math.min(1, dot2(sub([u, v], a), e) / dot2(e, e)));
      const d = len(sub([u, v], [a[0] + e[0] * t, a[1] + e[1] * t]));
      if (d < bd) {
        bd = d;
        best = i;
      }
    }
    return names[best]!;
  };
  const dot3 = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const part = Part.polyhedron(cad, {
    id,
    points,
    faces,
    merge: true,
    name: (f) => {
      const a = dot3(f.normal, ax.n);
      const u = dot3(f.centre, ax.u);
      const v = dot3(f.centre, ax.v);
      if (Math.abs(a) < 0.02) return nearestSide(u, v);
      const h = Math.abs(dot3(f.centre, ax.n) - c0);
      const H = hS(u);
      const E = edgeShare * H;
      const gap = ((H - E) / 2) * (1 - fhPrev);
      const side = a > 0 ? "plus" : "minus";
      if (h > H - 0.3 * gap) return side === "plus" ? plusName : minusName;
      return `pillow_${side === "plus" ? word(ax.n) : word([-ax.n[0], -ax.n[1], -ax.n[2]])}`;
    },
  });
  // reply: the shape in numbers
  const Hs = pts.map((p) => shape.widthAt(p[0]));
  const Hmax = Math.max(...Hs);
  const Hmin = Math.min(...Hs);
  const rmax = Math.max(...fit.reach);
  const rmin = Math.min(...fit.reach);
  const nf = part.faces({}).items.length;
  const nb = part
    .faces({})
    .items.filter((f) => f.base.includes(":pillow_")).length;
  let line = `pillow: thickness ${fmt(Hmax)} m${Hmin < Hmax - 1e-6 ? ` to ${fmt(Hmin)} m` : ""} in the middle, ${fmt(edgeShare * Hmax)} m${Hmin < Hmax - 1e-6 ? ` to ${fmt(edgeShare * Hmin)} m` : ""} at the outline; falls over ${fmt(rmax)} m${rmin < rmax - 1e-6 ? ` (least ${fmt(rmin)} m)` : ""} in ${steps} ${curve} step(s); ${nf} faces, ${nb} of them pillow facets; one closed solid`;
  if (fit.reduced.length) {
    const w = fit.reduced.reduce((a, b) =>
      b.to / b.from < a.to / a.from ? b : a,
    );
    line += `. Reach reduced at ${fit.reduced.length} of ${n} outline points where the body is narrow; least ${fmt(w.to)} m of ${fmt(w.from)} m at (${fmt(w.at[0])}, ${fmt(w.at[1])}) m in the ${spec.plane ?? "left"} plane`;
  }
  addRefLine(part, line);
  return part;
}

export interface RidgeSpec {
  /** The outline sides the ridges stand along, by name, in order (a traced side number or a segment name). */
  side: string | string[];
  count: number;
  /** Across the ridge along the outline, metres. */
  width: number;
  /** How far it stands out of the body, metres. */
  height: number;
  /** How far each ridge runs into the flat sides from the outline: one length, [first, last] (blended), or one per ridge. */
  length: number | number[];
  /** Metres left free at each end of the stretch (default half a pitch). */
  margin?: number;
}

/**
 * Ridges that wrap round a stretch of a profile's outline: each a bar `width` wide that stands
 * `height` out of the body all round its section there (over the outline's side and on along
 * both flat sides), running `length` in from the outline and ending in a round tip. Made as the
 * body grown by `height` (the same statement, outline offset out and width wider) cut to a
 * stadium across the outline at each ridge's place, and joined to the body. Faces:
 * <id>:ridge_top (the outer faces, following the body's own section), <id>:ridge_side (the walls
 * and the round tip).
 */
export function addRidges(
  cad: Cad,
  id: string,
  spec: {
    outline: LoopSpec;
    plane?: PlaneName;
    width: number;
    centre?: number;
    swell?: unknown;
    across?: unknown;
  },
  r: RidgeSpec,
  build: (s: never) => Part,
): Part {
  const fix =
    'give ridges: { side: "front", count: 10, width: 0.004, height: 0.003, length: [0.012, 0.006] }';
  if (!r || typeof r !== "object") bad(id, "ridges must be an object.", fix);
  const sides = Array.isArray(r.side) ? r.side.map(String) : [String(r.side)];
  if (!(Number.isInteger(r.count) && r.count >= 1))
    bad(
      id,
      `ridges count ${JSON.stringify(r.count)} is not a whole number above 0.`,
      fix,
    );
  if (!(r.width > 0 && r.height > 0))
    bad(id, "ridges need width and height above 0.", fix);
  const lens = Array.isArray(r.length) ? r.length : [r.length];
  if (!lens.length || lens.some((x) => !(typeof x === "number" && x > 0)))
    bad(
      id,
      `ridges length ${JSON.stringify(r.length)} is not a size above 0, [first, last] or one per ridge.`,
      fix,
    );
  if (lens.length > 2 && lens.length !== r.count)
    bad(
      id,
      `ridges length has ${lens.length} values for ${r.count} ridges.`,
      "give one length, [first, last], or one per ridge",
    );
  const lengthOf = (k: number) =>
    lens.length === 1
      ? lens[0]!
      : lens.length === 2
        ? lens[0]! + ((lens[1]! - lens[0]!) * k) / Math.max(1, r.count - 1)
        : lens[k]!;
  const { pts, names } = outlinePolyline(spec.outline, 6);
  const n = pts.length;
  // the stretch: the outline's edges with the stated names, in order round the outline
  const on = pts.map((_, i) => sides.includes(names[i]!));
  if (!on.some(Boolean))
    bad(
      id,
      `no outline side is named ${sides.map((s) => `"${s}"`).join(", ")}.`,
      `name sides of the outline: ${[...new Set(names)].slice(0, 16).join(", ")}`,
    );
  let start = on.findIndex((x, i) => x && !on[(i - 1 + n) % n]);
  if (start < 0) start = 0;
  const chain: number[] = [];
  for (let k = 0; k < n && on[(start + k) % n]; k++)
    chain.push((start + k) % n);
  const segLen = chain.map((i) => len(sub(pts[(i + 1) % n]!, pts[i]!)));
  const total = segLen.reduce((a, b) => a + b, 0);
  const pitch = total / r.count;
  const margin = r.margin ?? pitch / 2;
  const span = total - 2 * margin;
  if (span < 0 || (r.count > 1 && span / (r.count - 1) <= r.width * 1.05))
    bad(
      id,
      `${r.count} ridges ${fmt(r.width)} m wide do not fit the ${fmt(total)} m stretch of side ${sides.join(", ")} (margin ${fmt(margin)} m).`,
      `give count at most ${Math.max(1, Math.floor((total - 2 * margin) / (r.width * 1.1)) + 1)}, or a smaller width`,
    );
  const at = (s: number): { q: V2; t: V2 } => {
    let acc = 0;
    for (let k = 0; k < chain.length; k++) {
      const i = chain[k]!;
      if (s <= acc + segLen[k]! || k === chain.length - 1) {
        const a = pts[i]!;
        const b = pts[(i + 1) % n]!;
        const f = Math.min(1, Math.max(0, (s - acc) / segLen[k]!));
        const e = sub(b, a);
        const l = len(e);
        return {
          q: [a[0] + e[0] * f, a[1] + e[1] * f],
          t: [e[0] / l, e[1] / l],
        };
      }
      acc += segLen[k]!;
    }
    return { q: pts[0]!, t: [1, 0] };
  };
  const h = r.height;
  const grownSpec = growSpec(spec, h);
  const body = build(spec as never);
  let grown: Part;
  try {
    grown = build(grownSpec as never);
  } catch (e) {
    body.dispose();
    throw e;
  }
  grown.rename((f) => (f.op === id ? `${id}:ridge_top` : null), {
    merge: true,
  });
  const plane = spec.plane ?? "left";
  const D = spec.width / 2 + 2 * h + 0.01;
  const v0 = body.measure().volume;
  const made: number[] = [];
  try {
    for (let k = 0; k < r.count; k++) {
      const s = r.count === 1 ? total / 2 : margin + (span * k) / (r.count - 1);
      const { q, t } = at(s);
      const m: V2 = [-t[1], t[0]]; // inward of a counter-clockwise outline
      const L = Math.max(lengthOf(k), r.width / 2 + 1e-4);
      const o = 2 * h + 0.002;
      const w2 = r.width / 2;
      const P = (a: number, c: number): V2 => [
        q[0] + m[0] * a + t[0] * c,
        q[1] + m[1] * a + t[1] * c,
      ];
      const loop = {
        start: P(-o, w2),
        segments: [
          { to: P(L - w2, w2) },
          { to: P(L - w2, -w2), through: P(L, 0) },
          { to: P(-o, -w2) },
        ],
        close: true,
      };
      const slab = Part.extrude(cad, {
        id,
        section: { ...loop, plane, at: spec.centre ?? 0 } as never,
        distance: [D, D],
      });
      slab.rename((f) => (f.op === id ? `${id}:ridge_side` : null), {
        merge: true,
      });
      const g = grown.copy();
      try {
        slab.intersect(g);
      } catch (e) {
        slab.dispose();
        throw e;
      }
      const before = body.measure().volume;
      body.join(slab);
      made.push(body.measure().volume - before);
    }
  } catch (e) {
    grown.dispose();
    body.dispose();
    throw e;
  }
  grown.dispose();
  const m = body.measure();
  if (!m.closed || m.solids !== 1)
    throw new KernelError(
      "profile.ridges",
      `profile "${id}": the ridges did not make one closed solid (${m.solids} solids).`,
      "",
      "give a smaller height or fewer ridges",
    );
  const L0 = Math.min(...made.map((_, k) => lengthOf(k)));
  const L1 = Math.max(...made.map((_, k) => lengthOf(k)));
  const faces = body
    .faces({})
    .items.filter((f) => /:ridge_(top|side)/.test(f.base)).length;
  addRefLine(
    body,
    `ridges: ${made.filter((v) => v > 1e-12).length} of ${r.count} ridge(s) ${fmt(r.width)} m wide, ${fmt(h)} m high, ${fmt(pitch)} m pitch along ${fmt(total)} m of side ${sides.join(", ")}, ${fmt(L0)}${L1 > L0 + 1e-9 ? ` to ${fmt(L1)}` : ""} m into the sides with round tips; ${faces} ridge faces; volume +${fmt((m.volume - v0) * 1e6)} cm3`,
  );
  return body;
}

/** The same statement grown by `h`: outline out by h, every width (and pillow edge) 2h wider. */
function growSpec<
  T extends {
    outline: LoopSpec;
    width: number;
    swell?: unknown;
    across?: unknown;
  },
>(spec: T, h: number): T {
  const sw = spec.swell as
    | { at: number; width: number }[]
    | { stations: { at: number; width: number }[] }
    | undefined;
  const wider = (l: { at: number; width: number }[]) =>
    l.map((s) => ({ ...s, width: s.width + 2 * h }));
  const across = isPillow(spec.across)
    ? {
        pillow: {
          ...spec.across.pillow,
          edge: spec.across.pillow.edge + 2 * h,
        },
      }
    : spec.across;
  return {
    ...spec,
    outline: { ...spec.outline, offset: (spec.outline.offset ?? 0) + h },
    width: spec.width + 2 * h,
    ...(sw
      ? {
          swell: Array.isArray(sw)
            ? wider(sw)
            : { ...sw, stations: wider(sw.stations) },
        }
      : {}),
    across,
  };
}
