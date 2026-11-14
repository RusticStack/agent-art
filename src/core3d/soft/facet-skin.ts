// Structured faceting of a skin: the facets come from the skin's own structure, not from its
// triangles. A skin has stations along a spine and a section outline at each. Every section
// becomes a polygon with the same corners in the same places: straight runs stay straight,
// a curved run (a round, an ellipse quarter) becomes the polygon of its tangent lines at equal
// steps of turning. The stated size decides how many steps: a round much smaller than the size
// is one corner (a hard chine), a small one a single chamfer, a larger one 2, 3, ... flat steps.
// Between neighbouring stations the facets are the quads between corresponding corners (split
// into two triangles; a long narrow strip is cut across into a few more so no angle drops under
// the limit, its corners on the same straight lines). Smooth or bent spans get stations by the
// size; ruled spans on a straight spine need none. A point end is one fan of long triangles, a
// dome one to three rings and a small cap, a flat end one polygon facet.
// Chines are the lines of kept corners (every polygon corner), straight between stations.
import type { Vec3 } from "../kernel/mesh/types.ts";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import { afterOp } from "../kernel/mesh/solid.ts";
import { facetTone } from "../kernel/mesh/facet.ts";
import { closestOnTri, rng } from "../kernel/mesh/seeded-util.ts";
import {
  add,
  cross,
  dist,
  dot,
  len,
  metres,
  mul,
  signedVolume,
  sub,
} from "./geom.ts";
import type { V2 } from "./geom.ts";
import { keyedOutline, matchKeys } from "./outline.ts";
import type { KeyedOutline } from "./outline.ts";
import {
  endOf,
  monotone,
  sectionPositions,
  sideOfNormal,
  spineOf,
} from "./skin.ts";
import type { Frame, SkinSpec } from "./skin.ts";
import type { Landmark, NamedLine } from "./types.ts";

/** Override of the corner decision. */
export interface CornerRule {
  /** With keep: decide the corners on this section (index from 0, or its name) ... */
  section?: number | string;
  /** ... so that its polygon has this many corners; the same choice holds on every section. */
  keep?: number;
  /** A named round: a rect corner (top_left, bottom_left, bottom_right, top_right) or a span `a-b`. */
  round?: string;
  /** corner: one hard corner; chamfer: one flat facet; a number: that many flat steps. */
  as?: "corner" | "chamfer" | number;
}

/** Override of the station count of one span between two stated sections. */
export interface StationRule {
  /** Span index from 0 (between section i and i + 1), or `a-b` by section names. */
  span: number | string;
  /** Stations inside the span (0: straight from section to section). */
  count: number;
}

export interface StructuredOptions {
  /** Facet size, metres. */
  size: number;
  corners?: CornerRule[];
  stations?: StationRule[];
  /** 0 (default) .. 1: seeded shift of inner stations and of corner counts. */
  unevenness?: number;
  seed?: number;
  /** Angle the reply measures against, degrees (default 12). */
  minAngle?: number;
  light?: Vec3;
}

export interface StructuredReport {
  method: "structured";
  /** Corners per section polygon. */
  corners: number;
  /** Stations inside each span between stated sections. */
  stations: number[];
  /** What the size decided per curved run: name, flat steps (0 = one corner). */
  rounds: { name: string; steps: number }[];
  ends: string[];
  facets: number;
  triangles: number;
  smallestAngle: number;
  /** Smallest angle outside the fan of a pointed end. */
  smallestAngleOutsideFan: number;
  /** Smallest angle over the sides (between stations), without the ends. */
  smallestAngleSides: number;
  /** Smallest angle in the fan of a pointed end (null: no pointed end). */
  fanAngle: number | null;
  underMinAngle: number;
  volume: number;
  ms: number;
  summary: string;
}

const RECT_ROUNDS = ["top_left", "bottom_left", "bottom_right", "top_right"];
const DEG = Math.PI / 180;

const wrapPi = (a: number) => {
  let x = a;
  while (x > Math.PI) x -= 2 * Math.PI;
  while (x < -Math.PI) x += 2 * Math.PI;
  return x;
};

/** One run of an outline from a key to the next key, with its turning. */
interface SpanGeo {
  pts: V2[];
  ang: number[];
  /** Signed cumulative turning at each vertex (0 at the start, T at the end). */
  cum: number[];
  /** Absolute cumulative turning at each vertex. */
  cumAbs: number[];
  T: number;
  Tabs: number;
  mono: boolean;
  L: number;
  /** Length of the curved part (first to last turning vertex). */
  Lc: number;
}

function runOf(o: KeyedOutline, k: number): V2[] {
  const a = o.keys[k].i;
  const b = k + 1 < o.keys.length ? o.keys[k + 1].i : o.pts.length;
  const out: V2[] = [];
  for (let i = a; i <= b; i++) out.push(o.pts[i % o.pts.length]);
  return out;
}

function spanGeo(o: KeyedOutline, k: number): SpanGeo {
  const raw = runOf(o, k);
  const pts: V2[] = [raw[0]];
  for (let i = 1; i < raw.length; i++) {
    const q = pts[pts.length - 1];
    if (Math.hypot(raw[i][0] - q[0], raw[i][1] - q[1]) > 1e-10)
      pts.push(raw[i]);
  }
  if (pts.length < 2) pts.push([raw[0][0] + 1e-9, raw[0][1]]);
  const m = pts.length - 1;
  const ang: number[] = [];
  const segL: number[] = [];
  for (let i = 0; i < m; i++) {
    ang.push(Math.atan2(pts[i + 1][1] - pts[i][1], pts[i + 1][0] - pts[i][0]));
    segL.push(Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]));
  }
  const cum = [0];
  const cumAbs = [0];
  let pos = 0;
  let neg = 0;
  let first = -1;
  let last = -1;
  for (let i = 1; i < m; i++) {
    const d = wrapPi(ang[i] - ang[i - 1]);
    if (d > 1e-6) pos += d;
    if (d < -1e-6) neg -= d;
    if (Math.abs(d) > 0.2 * DEG) {
      if (first < 0) first = i;
      last = i;
    }
    cum.push(cum[i - 1] + d);
    cumAbs.push(cumAbs[i - 1] + Math.abs(d));
  }
  cum.push(cum[cum.length - 1]);
  cumAbs.push(cumAbs[cumAbs.length - 1]);
  let L = 0;
  for (const l of segL) L += l;
  let Lc = 0;
  if (first >= 0) for (let i = first; i < last; i++) Lc += segL[i];
  const T = cum[m];
  const Tabs = cumAbs[m];
  const mono = Math.min(pos, neg) < 0.02 * Math.max(pos, neg, 1e-9) + 0.5 * DEG;
  return { pts, ang, cum, cumAbs, T, Tabs, mono, L, Lc };
}

/** Turning of the outline at key k (between the run before and the run after), radians. */
function keyTurn(spans: SpanGeo[], k: number): number {
  const before = spans[(k - 1 + spans.length) % spans.length];
  const after = spans[k];
  const turn = Math.abs(
    wrapPi(after.ang[0] - before.ang[before.ang.length - 1]),
  );
  // a dense curve turns a little at every point: only a turn well above its neighbours' is a corner
  const nb = Math.max(
    after.cum.length > 2 ? Math.abs(after.cum[1]) : 0,
    before.cum.length > 2
      ? Math.abs(
          before.cum[before.cum.length - 2] - before.cum[before.cum.length - 3],
        )
      : 0,
  );
  return turn > 3 * nb ? turn : 0;
}

/** Point of a run where the (absolute) cumulative turning first reaches t. */
function pointAtTurn(
  g: SpanGeo,
  t: number,
  abs: boolean,
): { p: V2; i: number } {
  const c = abs ? g.cumAbs : g.cum;
  const goal = Math.abs(t);
  for (let i = 0; i < c.length; i++)
    if (Math.abs(c[i]) >= goal - 1e-12) return { p: g.pts[i], i };
  return { p: g.pts[g.pts.length - 1], i: g.pts.length - 1 };
}

/** Point at a fraction of the arc length of a run. */
function pointAtFraction(g: SpanGeo, f: number): V2 {
  let goal = f * g.L;
  for (let i = 0; i + 1 < g.pts.length; i++) {
    const a = g.pts[i];
    const b = g.pts[i + 1];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (goal <= l || i + 2 === g.pts.length) {
      const t = l > 0 ? Math.min(1, goal / l) : 0;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    goal -= l;
  }
  return g.pts[g.pts.length - 1];
}

/** The c + 1 polygon corners of a run with c inner tangent lines. */
function runCorners(g: SpanGeo, c: number): V2[] {
  const n = c + 1;
  const out: V2[] = [];
  if (g.Tabs < 0.05 * DEG) {
    for (let j = 0; j < n; j++) out.push(pointAtFraction(g, (j + 0.5) / n));
    return out;
  }
  if (!g.mono) {
    for (let j = 0; j < n; j++)
      out.push(pointAtTurn(g, ((j + 0.5) / n) * g.Tabs, true).p);
    return out;
  }
  const line = (t: number): { p: V2; d: V2 } => {
    const a = g.ang[0] + t;
    return { p: pointAtTurn(g, t, false).p, d: [Math.cos(a), Math.sin(a)] };
  };
  for (let j = 0; j < n; j++) {
    const t0 = (g.T * j) / n;
    const t1 = (g.T * (j + 1)) / n;
    const A = line(t0);
    const B = line(t1);
    const den = A.d[0] * B.d[1] - A.d[1] * B.d[0];
    const mid = pointAtTurn(g, (t0 + t1) / 2, false).p;
    let x: V2 = mid;
    if (Math.abs(den) > Math.sin(0.5 * DEG)) {
      const w: V2 = [B.p[0] - A.p[0], B.p[1] - A.p[1]];
      const s = (w[0] * B.d[1] - w[1] * B.d[0]) / den;
      const q: V2 = [A.p[0] + A.d[0] * s, A.p[1] + A.d[1] * s];
      const ab = Math.hypot(B.p[0] - A.p[0], B.p[1] - A.p[1]);
      const off =
        Math.hypot(q[0] - A.p[0], q[1] - A.p[1]) +
        Math.hypot(q[0] - B.p[0], q[1] - B.p[1]);
      if (off <= 3 * ab + 1e-9) x = q;
    }
    out.push(x);
  }
  return out;
}

/** Inner tangent lines a run wants at a size (-1: the run is straight). */
function wish(g: SpanGeo, size: number, bias: number): number {
  const Tdeg = (g.mono ? Math.abs(g.T) : g.Tabs) / DEG;
  if (Tdeg < 1) return -1;
  const curved = g.L > 0 ? g.Lc / g.L : 0;
  const maxStep = curved > 0.75 ? 50 : 95;
  const cmin = Math.max(0, Math.ceil(Tdeg / maxStep) - 1);
  const steps = ((curved > 0.75 ? g.L : g.Lc) / size) * bias;
  if (steps < 0.35) return cmin;
  return Math.min(48, Math.max(1, cmin, Math.round(steps)));
}

/** Seeded number in [-1, 1] from a text key (the same for a run and its mirror image). */
function hashUnit(seed: number, key: string): number {
  let h = 2166136261 ^ seed;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return rng(h >>> 0)() * 2 - 1;
}

const mirrorKey = (s: string) => s.replace(/right/g, "left");

interface Triangulated {
  tris: [number, number, number][];
  min: number;
}

/** Smallest angle of a 2D triangle, degrees. */
function minAngle2(a: V2, b: V2, c: V2): number {
  const ang = (p: V2, q: V2, r: V2) => {
    const u: V2 = [q[0] - p[0], q[1] - p[1]];
    const w: V2 = [r[0] - p[0], r[1] - p[1]];
    const lu = Math.hypot(u[0], u[1]);
    const lw = Math.hypot(w[0], w[1]);
    if (lu === 0 || lw === 0) return 0;
    return (
      Math.acos(
        Math.max(-1, Math.min(1, (u[0] * w[0] + u[1] * w[1]) / (lu * lw))),
      ) / DEG
    );
  };
  return Math.min(ang(a, b, c), ang(b, c, a), ang(c, a, b));
}

/** Triangulation of a simple polygon that keeps the smallest angle largest (dynamic programming). */
export function bestPolygon(poly: V2[]): Triangulated {
  const n = poly.length;
  if (n === 3)
    return { tris: [[0, 1, 2]], min: minAngle2(poly[0], poly[1], poly[2]) };
  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    area += a[0] * b[1] - b[0] * a[1];
  }
  const sgn = Math.sign(area) || 1;
  const crossSeg = (a: V2, b: V2, c: V2, d: V2) => {
    const o = (p: V2, q: V2, r: V2) =>
      (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    return o(a, b, c) * o(a, b, d) < -1e-20 && o(c, d, a) * o(c, d, b) < -1e-20;
  };
  const inside = (p: V2) => {
    let c = false;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const a = poly[i];
      const b = poly[j];
      if (
        a[1] > p[1] !== b[1] > p[1] &&
        p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]
      )
        c = !c;
    }
    return c;
  };
  const ok: boolean[][] = Array.from({ length: n }, () =>
    new Array(n).fill(false),
  );
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) {
        ok[i][j] = true;
        continue;
      }
      let good = inside([
        (poly[i][0] + poly[j][0]) / 2,
        (poly[i][1] + poly[j][1]) / 2,
      ]);
      for (let e = 0; good && e < n; e++) {
        const f = (e + 1) % n;
        if (e === i || e === j || f === i || f === j) continue;
        if (crossSeg(poly[i], poly[j], poly[e], poly[f])) good = false;
      }
      ok[i][j] = good;
    }
  const best: number[][] = Array.from({ length: n }, () =>
    new Array(n).fill(-1),
  );
  const pick: number[][] = Array.from({ length: n }, () =>
    new Array(n).fill(-1),
  );
  for (let gap = 2; gap < n; gap++)
    for (let i = 0; i + gap < n; i++) {
      const j = i + gap;
      if (!ok[i][j]) continue;
      for (let k = i + 1; k < j; k++) {
        if (!ok[i][k] || !ok[k][j]) continue;
        const left = k === i + 1 ? 180 : best[i][k];
        const right = j === k + 1 ? 180 : best[k][j];
        if (left < 0 || right < 0) continue;
        const a = poly[i];
        const b = poly[k];
        const c = poly[j];
        const turn =
          (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        if (turn * sgn <= 0) continue;
        const v = Math.min(left, right, minAngle2(a, b, c));
        if (v > best[i][j]) {
          best[i][j] = v;
          pick[i][j] = k;
        }
      }
    }
  const tris: [number, number, number][] = [];
  const walk = (i: number, j: number) => {
    if (j - i < 2) return;
    const k = pick[i][j];
    if (k < 0) return;
    tris.push([i, k, j]);
    walk(i, k);
    walk(k, j);
  };
  walk(0, n - 1);
  return { tris, min: tris.length === n - 2 ? best[0][n - 1] : -1 };
}

/** Structured faceting of a skin spec. */
export function facetSkinSpec(
  op: string,
  spec: SkinSpec,
  opts: StructuredOptions,
): { mesh: RegionMesh; lines: NamedLine[]; report: StructuredReport } {
  const t0 = Date.now();
  const size = opts.size;
  if (!(size > 0)) throw new Error("structured faceting needs size above 0 m");
  const uneven = Math.max(0, Math.min(1, opts.unevenness ?? 0));
  const seed = opts.seed ?? 1;
  const minA = opts.minAngle ?? 12;
  const secs = spec.sections;
  const spine = spineOf(spec, op);
  const S = sectionPositions(spec, spine.length, op);
  const ruled = (spec.between ?? "ruled") === "ruled";
  const bent = !!spec.spine && "points" in spec.spine;
  let outlines: KeyedOutline[] = secs.map((s, i) =>
    keyedOutline(s, `${op}, section ${s.name ?? i + 1}`),
  );
  outlines = matchKeys(outlines);
  const K = outlines[0].keys.length;
  const geos = outlines.map((o) => o.keys.map((_, k) => spanGeo(o, k)));
  // run names: key to key, plus the rect corner name for a quadrant run
  const keyName = (k: number) =>
    (outlines.find((o) => o.keys[k].sharp) ?? outlines[0]).keys[k].name;
  const runName = (k: number) => {
    const a = outlines[0].keys[k];
    const b = outlines[0].keys[(k + 1) % K];
    if (a.kind === "axis" && b.kind === "axis") return RECT_ROUNDS[a.quad];
    return `${keyName(k)}-${keyName((k + 1) % K)}`;
  };
  // sharp keys: sharp in any section, or the outline turns there
  const sharpKey = outlines[0].keys.map(
    (_, k) =>
      outlines.some((o) => o.keys[k].sharp) ||
      geos.some((g) => keyTurn(g, k) > 2 * DEG),
  );
  const bias = (k: number) =>
    uneven > 0 ? 1 + 0.5 * uneven * hashUnit(seed, mirrorKey(runName(k))) : 1;
  const decide = (sz: number): number[] =>
    outlines[0].keys.map((_, k) => {
      let c = -1;
      for (const g of geos) c = Math.max(c, wish(g[k], sz, bias(k)));
      return c;
    });
  let lines0 = decide(size);
  const countOf = (c: number[]) =>
    c.reduce((a, x) => a + (x < 0 ? 0 : x + 1), 0) +
    sharpKey.filter(Boolean).length;
  const secIndex = (s: number | string | undefined) =>
    typeof s === "number" ? s : secs.findIndex((x) => x.name === s);
  for (const r of opts.corners ?? []) {
    if (r.keep !== undefined) {
      const si = secIndex(r.section ?? 0);
      if (si < 0 || si >= secs.length)
        throw new Error(`corners: no section ${r.section} in ${op}`);
      const only = (sz: number) =>
        outlines[0].keys.map((_, k) => wish(geos[si][k], sz, bias(k)));
      let lo = size / 64;
      let hi = size * 64;
      for (let it = 0; it < 40; it++) {
        const mid = Math.sqrt(lo * hi);
        if (countOf(only(mid)) > r.keep) lo = mid;
        else hi = mid;
      }
      const all = decide(hi);
      lines0 = only(hi).map((c, k) => (c >= 0 ? c : all[k] >= 0 ? 0 : -1));
    }
  }
  for (const r of opts.corners ?? []) {
    if (!r.round) continue;
    const want =
      r.as === "corner" ? 0 : r.as === "chamfer" ? 1 : Number(r.as ?? 1);
    let hit = false;
    for (let k = 0; k < K; k++)
      if (runName(k) === r.round) {
        lines0[k] = Math.max(0, Math.round(want));
        hit = true;
      }
    if (!hit)
      throw new Error(
        `corners: no round ${r.round} in ${op}; rounds are ${[...new Set(outlines[0].keys.map((_, k) => runName(k)))].join(", ")}`,
      );
  }
  // section polygons in their own plane, twist and offset applied
  const polys: V2[][] = outlines.map((_, i) => {
    const tw = ((secs[i].twist ?? 0) * Math.PI) / 180;
    const off = secs[i].offset ?? [0, 0];
    const c = Math.cos(tw);
    const sn = Math.sin(tw);
    const out: V2[] = [];
    for (let k = 0; k < K; k++) {
      if (sharpKey[k]) out.push(geos[i][k].pts[0]);
      if (lines0[k] >= 0) out.push(...runCorners(geos[i][k], lines0[k]));
    }
    return out.map(([u, v]): V2 => [
      u * c - v * sn + off[0],
      u * sn + v * c + off[1],
    ]);
  });
  const R = polys[0].length;
  // corner names: sharp keys keep theirs, run corners are <run>.<n>
  const cornerName: string[] = [];
  for (let k = 0; k < K; k++) {
    if (sharpKey[k]) cornerName.push(keyName(k));
    if (lines0[k] >= 0)
      for (let j = 0; j <= lines0[k]; j++)
        cornerName.push(
          lines0[k] === 0 ? runName(k) : `${runName(k)}.${j + 1}`,
        );
  }
  // interpolation of every corner along the spine
  const interp: ((s: number) => V2)[] = [];
  for (let j = 0; j < R; j++) {
    if (ruled)
      interp.push((s) => {
        let i = 0;
        while (i < S.length - 2 && s > S[i + 1]) i++;
        const t = (s - S[i]) / (S[i + 1] - S[i]);
        const a = polys[i][j];
        const b = polys[i + 1][j];
        return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      });
    else {
      const fu = monotone(
        S,
        polys.map((p) => p[j][0]),
      );
      const fv = monotone(
        S,
        polys.map((p) => p[j][1]),
      );
      interp.push((s) => [fu(s), fv(s)]);
    }
  }
  const place = (f: Frame, q: V2): Vec3 =>
    add(f.o, add(mul(f.u, q[0]), mul(f.v, q[1])));
  const ringAt = (s: number): Vec3[] => {
    const f = spine.at(s);
    const si = S.findIndex((x) => Math.abs(x - s) < 1e-12);
    return Array.from({ length: R }, (_, j) =>
      place(f, si >= 0 ? polys[si][j] : interp[j](s)),
    );
  };
  // stations per span
  const stations: number[] = [];
  const rowS: number[] = [];
  const rowSpan: number[] = [];
  for (let i = 0; i + 1 < S.length; i++) {
    const L = S[i + 1] - S[i];
    let n = 1;
    const rule = (opts.stations ?? []).find(
      (r) =>
        r.span === i ||
        r.span === `${secs[i].name ?? ""}-${secs[i + 1].name ?? ""}`,
    );
    if (rule) n = Math.max(0, Math.round(rule.count)) + 1;
    else if (!ruled || bent) {
      const tol = 0.05 * size;
      const nmax = Math.max(1, Math.ceil((1.5 * L) / size));
      const dev = (m: number) => {
        let worst = 0;
        for (let q = 0; q < m; q++) {
          const sa = S[i] + (L * q) / m;
          const sb = S[i] + (L * (q + 1)) / m;
          const A = ringAt(sa);
          const B = ringAt(sb);
          for (const fr of [0.25, 0.5, 0.75]) {
            const M = ringAt(sa + (sb - sa) * fr);
            for (let j = 0; j < R; j++)
              worst = Math.max(
                worst,
                dist(M[j], add(A[j], mul(sub(B[j], A[j]), fr))),
              );
          }
        }
        return worst;
      };
      while (n < nmax && dev(n) > tol) n++;
    }
    stations.push(n - 1);
    const r0 = rng((seed * 7919 + i * 104729) >>> 0);
    for (let q = 0; q < n; q++) {
      let f = q / n;
      if (q > 0 && uneven > 0) f += ((r0() * 2 - 1) * 0.3 * uneven) / n;
      rowS.push(S[i] + L * f);
      rowSpan.push(i);
    }
  }
  rowS.push(S[S.length - 1]);
  rowSpan.push(S.length - 2);
  // mesh assembly
  const pos: number[] = [];
  const tris: number[] = [];
  const triRegion: string[] = [];
  const fanTri = new Set<number>();
  const hard: [number, number][] = [];
  const addV = (p: Vec3) => {
    pos.push(p[0], p[1], p[2]);
    return pos.length / 3 - 1;
  };
  const P = (v: number): Vec3 => [pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]];
  const triMin = (a: number, b: number, c: number) => {
    const A = P(a);
    const B = P(b);
    const C = P(c);
    const ang = (p: Vec3, q: Vec3, r: Vec3) => {
      const u = sub(q, p);
      const w = sub(r, p);
      const l = len(u) * len(w);
      return l > 0
        ? Math.acos(Math.max(-1, Math.min(1, dot(u, w) / l))) / DEG
        : 0;
    };
    return Math.min(ang(A, B, C), ang(B, C, A), ang(C, A, B));
  };
  const spanName = (i: number) =>
    secs[i].name && secs[i + 1].name
      ? `${secs[i].name}-${secs[i + 1].name}`
      : `span${i + 1}`;
  const sides = Array.from({ length: S.length - 1 }, (_, i) =>
    Array.from({ length: R }, (_, j) => {
      const a = polys[i];
      const b = polys[i + 1];
      const j2 = (j + 1) % R;
      const du = a[j2][0] - a[j][0] + b[j2][0] - b[j][0];
      const dv = a[j2][1] - a[j][1] + b[j2][1] - b[j][1];
      return sideOfNormal(-dv, du);
    }),
  );
  /** Quads between two rings, cut across when narrow strips need it; returns the column edges. */
  const strip = (A: number[], B: number[], region: (j: number) => string) => {
    // rows across: the count whose worst strip keeps the largest smallest angle (narrow strips
    // want short rows, wide strips long ones)
    const dims: [number, number][] = [];
    for (let j = 0; j < R; j++) {
      const j2 = (j + 1) % R;
      const Ls = Math.max(dist(P(A[j]), P(B[j])), dist(P(A[j2]), P(B[j2])));
      const ws = Math.min(dist(P(A[j]), P(A[j2])), dist(P(B[j]), P(B[j2])));
      const wl = Math.max(dist(P(A[j]), P(A[j2])), dist(P(B[j]), P(B[j2])));
      if (ws > 1e-9) dims.push([Ls, (ws + wl) / 2]);
    }
    let n = 1;
    let bestA = -1;
    for (let c = 1; c <= 40; c++) {
      let worst = 90;
      for (const [Ls, w] of dims) {
        const l = Ls / c;
        worst = Math.min(worst, Math.atan(Math.min(l, w) / Math.max(l, w)));
      }
      if (worst > bestA + 1e-9) {
        bestA = worst;
        n = c;
      }
    }
    const rows: number[][] = [A];
    for (let q = 1; q < n; q++)
      rows.push(
        A.map((a, j) => addV(add(P(a), mul(sub(P(B[j]), P(a)), q / n)))),
      );
    rows.push(B);
    for (let q = 0; q < n; q++) {
      const r0 = rows[q];
      const r1 = rows[q + 1];
      for (let j = 0; j < R; j++) {
        const j2 = (j + 1) % R;
        const a = r0[j];
        const b = r0[j2];
        const c = r1[j2];
        const d = r1[j];
        const m1 = Math.min(triMin(a, b, c), triMin(a, c, d));
        const m2 = Math.min(triMin(a, b, d), triMin(b, c, d));
        let first = m1 > m2;
        if (Math.abs(m1 - m2) < 1e-6) {
          const ax = Math.abs(P(a)[0]) + Math.abs(P(c)[0]);
          const bx = Math.abs(P(b)[0]) + Math.abs(P(d)[0]);
          first = ax >= bx;
        }
        if (first) tris.push(a, b, c, a, c, d);
        else tris.push(a, b, d, b, c, d);
        triRegion.push(region(j), region(j));
        hard.push([a, d]);
      }
    }
  };
  // section and station rows
  const body: number[][] = rowS.map((s) => ringAt(s).map(addV));
  // ends: extra rows (domes), apexes and caps
  const endSpecs = [endOf(spec.ends?.start), endOf(spec.ends?.end)];
  const endText: string[] = [];
  let fanMin: number | null = null;
  const columns: number[][] = Array.from({ length: R }, (_, j) =>
    body.map((r) => r[j]),
  );
  const endRows: { rows: number[][]; tip?: number }[] = [];
  endSpecs.forEach((e, which) => {
    const isEnd = which === 1;
    const secI = isEnd ? S.length - 1 : 0;
    const s0 = S[secI];
    const poly = polys[secI];
    const o = outlines[secI];
    const tw = ((secs[secI].twist ?? 0) * Math.PI) / 180;
    const off = secs[secI].offset ?? [0, 0];
    const dense = o.pts.map(([u, v]): V2 => [
      u * Math.cos(tw) - v * Math.sin(tw) + off[0],
      u * Math.sin(tw) + v * Math.cos(tw) + off[1],
    ]);
    const c2: V2 = [
      (Math.min(...dense.map((q) => q[0])) +
        Math.max(...dense.map((q) => q[0]))) /
        2,
      (Math.min(...dense.map((q) => q[1])) +
        Math.max(...dense.map((q) => q[1]))) /
        2,
    ];
    const ext = Math.max(
      secs[secI].w ?? 0,
      secs[secI].h ?? 0,
      ...dense.map((q) => 2 * Math.hypot(q[0] - c2[0], q[1] - c2[1])),
    );
    const dir = isEnd ? 1 : -1;
    const name = isEnd ? "nose" : "tail";
    const rows: number[][] = [];
    let tip: number | undefined;
    if (e.kind === "dome") {
      const L = e.length ?? ext / 2;
      const arc = (Math.PI / 2) * ((L + ext / 2) / 2);
      const steps = arc / size;
      const angs = steps < 1.2 ? [50] : steps < 3.5 ? [35, 62] : [28, 50, 70];
      for (const a of angs) {
        const phi = a * DEG;
        const g = Math.cos(phi);
        const f = spine.at(s0 + dir * L * Math.sin(phi));
        rows.push(
          poly.map((q) =>
            addV(
              place(f, [
                c2[0] + (q[0] - c2[0]) * g,
                c2[1] + (q[1] - c2[1]) * g,
              ]),
            ),
          ),
        );
      }
      tip = addV(place(spine.at(s0 + dir * L), c2));
      endText.push(
        `${name} dome: ${angs.length} ring${angs.length > 1 ? "s" : ""} and a cap`,
      );
    } else if (e.kind === "point") {
      const L = e.length ?? ext / 2;
      tip = addV(place(spine.at(s0 + dir * L), e.apex ?? c2));
      endText.push(`${name} point: one fan of ${R} triangles`);
    } else endText.push(`${name} flat: one polygon facet`);
    endRows.push({ rows, tip });
    void e;
  });
  // strips along the body
  for (let r = 0; r + 1 < body.length; r++) {
    const i = rowSpan[r];
    strip(body[r], body[r + 1], (j) => `${op}:${spanName(i)}.${sides[i][j]}`);
  }
  endSpecs.forEach((e, which) => {
    const isEnd = which === 1;
    const name = isEnd ? "nose" : "tail";
    const region = `${op}:${name}`;
    const ring = isEnd ? body[body.length - 1] : body[0];
    const { rows, tip } = endRows[which];
    const startTri = tris.length;
    let prev = ring;
    for (const row of rows) {
      strip(prev, row, () => region);
      prev = row;
    }
    const secI = isEnd ? S.length - 1 : 0;
    if (e.kind === "point" && tip !== undefined) {
      for (let j = 0; j < R; j++) {
        tris.push(prev[j], prev[(j + 1) % R], tip);
        triRegion.push(region);
        fanTri.add(tris.length / 3 - 1);
        hard.push([prev[j], tip]);
        const m = triMin(prev[j], prev[(j + 1) % R], tip);
        fanMin = fanMin === null ? m : Math.min(fanMin, m);
      }
    } else {
      // a cap: the better of a fan to the tip (domes) or the flat polygon
      const poly2 = polys[secI];
      const flat = bestPolygon(poly2);
      let fan = -1;
      if (tip !== undefined)
        for (let j = 0; j < R; j++) {
          const m = triMin(prev[j], prev[(j + 1) % R], tip);
          fan = fan < 0 ? m : Math.min(fan, m);
        }
      // a centre point (one facet still) when its fan beats the polygon's own triangles
      const centre = mul(
        prev.map(P).reduce((x, y) => add(x, y), [0, 0, 0] as Vec3),
        1 / R,
      );
      let mid = 180;
      for (let j = 0; j < R; j++) {
        const A = P(prev[j]);
        const B = P(prev[(j + 1) % R]);
        const u = sub(B, A);
        const w = sub(centre, A);
        const a1 =
          Math.acos(
            Math.max(-1, Math.min(1, dot(u, w) / (len(u) * len(w) || 1))),
          ) / DEG;
        const u2 = sub(A, B);
        const w2 = sub(centre, B);
        const a2 =
          Math.acos(
            Math.max(-1, Math.min(1, dot(u2, w2) / (len(u2) * len(w2) || 1))),
          ) / DEG;
        mid = Math.min(mid, a1, a2, 180 - a1 - a2);
      }
      if (tip === undefined && mid > flat.min + 1) flat.min = -1;
      if (tip !== undefined && (fan >= flat.min || flat.min < 0)) {
        for (let j = 0; j < R; j++) {
          tris.push(prev[j], prev[(j + 1) % R], tip);
          triRegion.push(region);
        }
      } else if (flat.min >= 0) {
        for (const [a, b, c] of flat.tris) {
          tris.push(prev[a], prev[b], prev[c]);
          triRegion.push(region);
        }
      } else {
        // not a simple polygon in its plane: fan to the centre
        const c = addV(
          mul(
            prev.map(P).reduce((x, y) => add(x, y), [0, 0, 0] as Vec3),
            1 / R,
          ),
        );
        for (let j = 0; j < R; j++) {
          tris.push(prev[j], prev[(j + 1) % R], c);
          triRegion.push(region);
        }
      }
      if (e.kind === "flat")
        for (let j = 0; j < R; j++) hard.push([prev[j], prev[(j + 1) % R]]);
    }
    // the tail is wound the other way along the spine
    if (!isEnd)
      for (let t = startTri; t < tris.length; t += 3) {
        const x = tris[t + 1];
        tris[t + 1] = tris[t + 2];
        tris[t + 2] = x;
      }
    // chines run on over the end rows to a tip
    for (let j = 0; j < R; j++) {
      const ext = [
        ...rows.map((row) => row[j]),
        ...(e.kind === "point" && tip !== undefined ? [tip] : []),
      ];
      if (isEnd) columns[j].push(...ext);
      else columns[j].unshift(...ext.reverse());
    }
  });
  // the strips of the tail were wound for the head direction: fix the whole winding by volume
  const mesh: RegionMesh = (() => {
    const names = [...new Set(triRegion)];
    const index = new Map(names.map((n, i) => [n, i]));
    return {
      positions: Float64Array.from(pos),
      triangles: Uint32Array.from(tris),
      region: Uint32Array.from(triRegion.map((n) => index.get(n) as number)),
      regions: names.map((name) => ({ name, op })),
      hardEdges: Uint32Array.from(
        hard.flatMap(([a, b]) => [Math.min(a, b), Math.max(a, b)]),
      ),
    };
  })();
  orientOutward(mesh);
  if (signedVolume(mesh.positions, mesh.triangles) < 0)
    for (let t = 0; t < mesh.triangles.length; t += 3) {
      const x = mesh.triangles[t + 1];
      mesh.triangles[t + 1] = mesh.triangles[t + 2];
      mesh.triangles[t + 2] = x;
    }
  afterOp(mesh);
  mesh.tone = facetTone(mesh, opts.light);
  // lines: every corner column is a chine; flat ends give rims
  const lines: NamedLine[] = columns.map((col, j) => ({
    name: `${op}:chine.${cornerName[j]}`,
    kind: "chine",
    points: col.map(P),
  }));
  endSpecs.forEach((e, which) => {
    if (e.kind !== "flat") return;
    const ring = which === 1 ? body[body.length - 1] : body[0];
    lines.push({
      name: `${op}:rim.${which === 1 ? "nose" : "tail"}`,
      kind: "rim",
      points: [...ring, ring[0]].map(P),
    });
  });
  // numbers
  let smallest = 180;
  let outside = 180;
  let under = 0;
  let sideMin = 180;
  const endRegion = new Set([`${op}:nose`, `${op}:tail`]);
  for (let t = 0; t < mesh.triangles.length / 3; t++) {
    const m = triMin(
      mesh.triangles[t * 3],
      mesh.triangles[t * 3 + 1],
      mesh.triangles[t * 3 + 2],
    );
    smallest = Math.min(smallest, m);
    if (!endRegion.has(mesh.regions[mesh.region[t]].name))
      sideMin = Math.min(sideMin, m);
    if (!fanTri.has(t)) {
      outside = Math.min(outside, m);
      if (m < minA) under++;
    }
  }
  const facets = countFacets(mesh);
  const rounds: { name: string; steps: number }[] = [];
  for (let k = 0; k < K; k++)
    if (lines0[k] >= 0 && geos.some((g) => g[k].Lc > 0))
      rounds.push({ name: runName(k), steps: lines0[k] });
  const curvedRun = (name: string) => {
    const k = outlines[0].keys.findIndex((_, i) => runName(i) === name);
    return k >= 0 && geos.every((g) => g[k].L > 0 && g[k].Lc / g[k].L > 0.75);
  };
  const kinds = new Set(
    rounds.map((r) =>
      curvedRun(r.name)
        ? `curves as ${R}-sided polygons`
        : r.steps === 0
          ? "rounds as hard corners"
          : r.steps === 1
            ? "rounds as one chamfer"
            : `rounds in ${r.steps} flat steps`,
    ),
  );
  const flatOnly = rounds.length === 0;
  const totalStations = stations.reduce((a, b) => a + b, 0);
  const vol = signedVolume(mesh.positions, mesh.triangles);
  const summary = `${op}: sections ${R} corners${kinds.size ? ` (${[...kinds].join(", ")})` : ""}, ${totalStations} station${totalStations === 1 ? "" : "s"} between ${secs.length} sections; ${endText.join("; ")}.${flatOnly && ruled && !bent ? " Every section is straight-sided: the size changes nothing here." : ""}`;
  const report: StructuredReport = {
    method: "structured",
    corners: R,
    stations,
    rounds,
    ends: endText,
    facets,
    triangles: mesh.triangles.length / 3,
    smallestAngle: smallest,
    smallestAngleOutsideFan: outside,
    smallestAngleSides: sideMin,
    fanAngle: fanMin,
    underMinAngle: under,
    volume: vol,
    ms: Date.now() - t0,
    summary,
  };
  return { mesh, lines, report };
}

/** Makes every triangle wound the same way as its neighbours (flood over shared edges). */
function orientOutward(m: RegionMesh): void {
  const T = m.triangles;
  const n = T.length / 3;
  const edge = new Map<string, number[]>();
  for (let t = 0; t < n; t++)
    for (let k = 0; k < 3; k++) {
      const a = T[t * 3 + k];
      const b = T[t * 3 + ((k + 1) % 3)];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      (edge.get(key) ?? edge.set(key, []).get(key)!).push(t);
    }
  const done = new Uint8Array(n);
  const dirOf = (t: number, a: number, b: number) => {
    for (let k = 0; k < 3; k++)
      if (T[t * 3 + k] === a && T[t * 3 + ((k + 1) % 3)] === b) return 1;
    return -1;
  };
  for (let s = 0; s < n; s++) {
    if (done[s]) continue;
    done[s] = 1;
    const stack = [s];
    while (stack.length) {
      const t = stack.pop() as number;
      for (let k = 0; k < 3; k++) {
        const a = T[t * 3 + k];
        const b = T[t * 3 + ((k + 1) % 3)];
        const key = a < b ? `${a},${b}` : `${b},${a}`;
        for (const u of edge.get(key) ?? []) {
          if (u === t || done[u]) continue;
          // a consistent neighbour runs the shared edge the other way
          if (dirOf(u, a, b) === 1) {
            const x = T[u * 3 + 1];
            T[u * 3 + 1] = T[u * 3 + 2];
            T[u * 3 + 2] = x;
          }
          done[u] = 1;
          stack.push(u);
        }
      }
    }
  }
}

/** Facets: neighbouring triangles within 0.5 degrees of one plane count as one. */
export function countFacets(m: RegionMesh): number {
  const T = m.triangles;
  const P = m.positions;
  const n = T.length / 3;
  const N: Vec3[] = [];
  for (let t = 0; t < n; t++) {
    const a: Vec3 = [P[T[t * 3] * 3], P[T[t * 3] * 3 + 1], P[T[t * 3] * 3 + 2]];
    const b: Vec3 = [
      P[T[t * 3 + 1] * 3],
      P[T[t * 3 + 1] * 3 + 1],
      P[T[t * 3 + 1] * 3 + 2],
    ];
    const c: Vec3 = [
      P[T[t * 3 + 2] * 3],
      P[T[t * 3 + 2] * 3 + 1],
      P[T[t * 3 + 2] * 3 + 2],
    ];
    const x = cross(sub(b, a), sub(c, a));
    const l = len(x) || 1;
    N.push([x[0] / l, x[1] / l, x[2] / l]);
  }
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const edge = new Map<string, number>();
  const lim = Math.cos(0.5 * DEG);
  for (let t = 0; t < n; t++)
    for (let k = 0; k < 3; k++) {
      const a = T[t * 3 + k];
      const b = T[t * 3 + ((k + 1) % 3)];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      const o = edge.get(key);
      if (o === undefined) edge.set(key, t);
      else if (dot(N[o], N[t]) >= lim) parent[find(o)] = find(t);
    }
  let c = 0;
  for (let t = 0; t < n; t++) if (find(t) === t) c++;
  return c;
}

/** Landmarks moved onto the nearest point of a faceted mesh. */
export function landmarksOnto(m: RegionMesh, list: Landmark[]): Landmark[] {
  const P = m.positions;
  const T = m.triangles;
  return list.map((l) => {
    let best = l.at;
    let bd = Infinity;
    for (let t = 0; t < T.length; t += 3) {
      const q = closestOnTri(
        l.at,
        [P[T[t] * 3], P[T[t] * 3 + 1], P[T[t] * 3 + 2]],
        [P[T[t + 1] * 3], P[T[t + 1] * 3 + 1], P[T[t + 1] * 3 + 2]],
        [P[T[t + 2] * 3], P[T[t + 2] * 3 + 1], P[T[t + 2] * 3 + 2]],
      );
      const d = dist(q, l.at);
      if (d < bd) {
        bd = d;
        best = q;
      }
    }
    return { ...l, at: best };
  });
}

export const describeSize = (r: StructuredReport, size: number): string =>
  `${r.summary} Size ${metres(size)}: ${r.facets} facets, ${r.triangles} triangles, smallest angle ${r.smallestAngleOutsideFan.toFixed(1)} deg${r.fanAngle !== null ? ` (pointed-end fan ${r.fanAngle.toFixed(1)} deg, long triangles by design)` : ""}.`;
