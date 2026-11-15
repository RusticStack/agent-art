// Rounded edges on a rails body (soft/rails.ts): a fold at a rail replaced by a few facets across a
// band whose width may change along the body (`round` on a rail, or on the whole body), an end's
// rim and a mouth's lip rounded over, and where two bodies share rails a fillet (a hollow, or a
// rounded lip) across both and a rounded run-out where the shorter body's edge ends against the
// longer body's side. Every round is made by rails added beside the fold: where the width is 0 the
// added rails run together with it again, so the rest of the body keeps its cells. The points of a
// round lie on a quadratic curve from the band's two edges with the old corner as its control
// point, so the panels touch both neighbouring sides (no step) and the old corner is cut by at
// most half the curve's sagitta.
// Axes: metres, Y up, the body faces +Z, its left is +X.
import type { Vec3 } from "../kernel/mesh/types.ts";

/** A width along the body: one value, or [{ z, width }] blended in between (held past the ends). */
export type WidthAlong = number | { z: number; width: number }[];

/** `round` on a rail: `{ width, facets }`, or the width along the body as a list. */
export type RailRound =
  | { width: WidthAlong; facets?: number }
  | { z: number; width: number; facets?: number }[];

/** `round` on a whole rails body: every rail (or the named ones) with one width. */
export interface BodyRound {
  rails?: "all" | string[];
  width: WidthAlong;
  facets?: number;
}

/** `round` on an end: its rim (end face to body sides), and optionally a mouth's lip. */
export interface EndRound {
  width: number;
  facets?: number;
  /** Width of the round at a mouth's lip (between the rim and the recess wall), metres. */
  mouth?: number;
}

/** `fillet` on a share: the shared rails replaced by a hollow (or a rounded lip) across both. */
export interface ShareFillet {
  width: WidthAlong;
  facets?: number;
  /** hollow: the surface dips into the corner; bulge: a rounded lip standing out (default: the
   * corner's own: a hollow in a re-entrant corner, a rounded edge on a convex one). */
  shape?: "hollow" | "bulge";
  /** Against the corner's own shape: how far the curve's control point lies past the chord, as a
   * fraction of the corner's depth (default 0.5). */
  rise?: number;
  /** The fillet runs out to nothing over this length inside each end of the stretch (metres). */
  runout?: number;
  /** Only these of the two shared rails (host names; default both). */
  rails?: string[];
}

/** `runout` on a share: the host's shared edge carried on along the sharer's side and rounded off. */
export interface ShareRunout {
  length: number;
  facets?: number;
  /** Which end of the stretch (default front). */
  at?: "front" | "rear" | "both";
  /**
   * How the carried edge ends: on a short stretch of the sharer's side this wide (metres; default a
   * quarter of the shared face's width there), so the cells round it stay quads; `"point"`: one
   * point (the faces meet in a fan there, as before).
   */
  end?: "point" | number;
}

export const r3 = (v: number) => Math.round(v * 1000) / 1000;
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => {
  const l = len(a);
  return l > 1e-15 ? mul(a, 1 / l) : [0, 0, 0];
};
const mx = (p: Vec3): Vec3 => [-p[0], p[1], p[2]];
const near = (a: Vec3, b: Vec3) => len(sub(a, b)) < 1e-9;

/** The point at t on the quadratic curve from a to b with control c. */
export const quad = (a: Vec3, c: Vec3, b: Vec3, t: number): Vec3 =>
  [0, 1, 2].map(
    (k) => (1 - t) ** 2 * a[k] + 2 * t * (1 - t) * c[k] + t * t * b[k],
  ) as Vec3;

/**
 * `n` facets round a corner `c` from `ta` (on the side toward a) to `tb`, both the same distance
 * from `c`: a polygon whose `n + 1` folds (at ta, between the facets, at tb) all turn the same
 * angle, so every facet reads as one clean panel and its two ends meet the sides tangentially.
 * Returns `n + 1` points from ta to tb.
 */
export function arcPoints(ta: Vec3, c: Vec3, tb: Vec3, n: number): Vec3[] {
  const e1 = unit(sub(c, ta));
  const v = unit(sub(tb, c));
  const vp = sub(v, mul(e1, dot(v, e1)));
  if (len(vp) < 1e-12) {
    // straight on: no corner to round
    const out: Vec3[] = [];
    for (let k = 0; k <= n; k++) out.push(add(ta, mul(sub(tb, ta), k / n)));
    return out;
  }
  const e2 = unit(vp);
  const phi = Math.atan2(dot(v, e2), dot(v, e1));
  const a = phi / (n + 1);
  const dirs: Vec3[] = [];
  for (let k = 1; k <= n; k++)
    dirs.push(add(mul(e1, Math.cos(k * a)), mul(e2, Math.sin(k * a))));
  const S = dirs.reduce((s, d) => add(s, d), [0, 0, 0] as Vec3);
  const L = len(sub(tb, ta)) / Math.max(1e-12, len(S));
  const out: Vec3[] = [ta];
  let p = ta;
  for (const d of dirs) {
    p = add(p, mul(d, L));
    out.push(p);
  }
  out[n] = [...tb] as Vec3;
  return out;
}

/** The point of a facet polygon at k (a half k: the middle of that facet). */
export const pointAt = (pts: Vec3[], k: number): Vec3 =>
  Number.isInteger(k)
    ? pts[k]
    : mul(add(pts[Math.floor(k)], pts[Math.ceil(k)]), 0.5);

/** A width along the body at z (a list blended between its points, held past its ends). */
export function widthAt(w: WidthAlong, z: number): number {
  if (typeof w === "number") return Math.max(0, w);
  const t = [...w].sort((a, b) => a.z - b.z);
  if (!t.length) return 0;
  if (z <= t[0].z) return Math.max(0, t[0].width);
  if (z >= t[t.length - 1].z) return Math.max(0, t[t.length - 1].width);
  let k = 0;
  while (k + 1 < t.length && t[k + 1].z < z) k++;
  const a = t[k];
  const b = t[k + 1];
  return Math.max(
    0,
    a.width + ((z - a.z) / (b.z - a.z || 1)) * (b.width - a.width),
  );
}

/** A rail's `round` as a width along the body and a facet count (1 to 4, default 2). */
export function railRoundOf(r: RailRound): {
  width: WidthAlong;
  facets: number;
} {
  if (Array.isArray(r))
    return {
      width: r.map((p) => ({ z: p.z, width: p.width })),
      facets: clampFacets(r.find((p) => p.facets !== undefined)?.facets),
    };
  return { width: r.width, facets: clampFacets(r.facets) };
}

export const clampFacets = (n: number | undefined) =>
  Math.max(1, Math.min(4, Math.round(n ?? 2)));

/** The setback along each side for a band whose chord is `width` across a corner of angle `theta`. */
const setback = (width: number, theta: number) =>
  width / (2 * Math.max(0.05, Math.sin(theta / 2)));

export interface RoundInput {
  names: string[];
  P: Vec3[][];
  zs: number[];
  mirror: boolean;
  /** Per rail index: its round. */
  rounds: Map<number, { width: WidthAlong; facets: number }>;
  /** Stations (index) where a rail may not be rounded (it is shared there), per rail index. */
  locked?: (rail: number, s: number) => string | null;
}

export interface RoundResult {
  /** Per original rail, the rails that now stand for it (in section order), and their rings. */
  names: string[];
  /** For each new rail, the index of the original rail it came from. */
  from: number[];
  P: Vec3[][];
  words: string[];
  /** Per rounded rail: the most the old corner was cut in (metres) and where. */
  cut: { rail: string; most: number; z: number }[];
}

/**
 * Round the folds at the stated rails. Each rounded rail becomes `facets + 1` rails (on a mirrored
 * body's centre line: the half of them on its side, with the original on x 0); the original name
 * stays on the middle one, the others are `<name>_r<k>`. All points are computed from the corners
 * before any round, so two neighbouring rounds share their side (each takes at most 0.45 of it).
 */
export function roundRails(op: string, inp: RoundInput): RoundResult {
  const { names, P, zs, mirror, rounds } = inp;
  const R = names.length;
  const words: string[] = [];
  const cut: RoundResult["cut"] = [];
  // per rounded rail: its new rails' names and their points per station
  const repl = new Map<number, { names: string[]; q: Vec3[][] }>();
  const together: string[] = [];
  const clamped: string[] = [];
  const lockedWords = new Set<string>();
  for (const [i, rd] of rounds) {
    const n = rd.facets;
    const centre = mirror && (i === 0 || i === R - 1);
    // the points of the arc kept for this rail: all, or the half on this side of the centre line
    const ks: number[] = [];
    if (!centre) for (let k = 0; k <= n; k++) ks.push(k);
    else if (i === 0) {
      if (n % 2) ks.push(n / 2);
      for (let k = Math.ceil(n / 2); k <= n; k++) ks.push(k);
    } else {
      for (let k = 0; k <= Math.floor(n / 2); k++) ks.push(k);
      if (n % 2) ks.push(n / 2);
    }
    const mid = centre ? (i === 0 ? 0 : ks.length - 1) : Math.ceil(n / 2);
    const nm = ks.map((_, j) => (j === mid ? names[i] : `${names[i]}_r${j}`));
    const q: Vec3[][] = ks.map(() => []);
    let most = { d: 0, z: zs[0] };
    zs.forEach((z, s) => {
      const ring = P[s];
      const C = ring[i];
      const keep = () => ks.forEach((_, j) => q[j].push([...C] as Vec3));
      const lk = inp.locked?.(i, s);
      if (lk) {
        lockedWords.add(lk);
        return keep();
      }
      const w = widthAt(rd.width, z);
      if (w <= 1e-9) return keep();
      // the neighbours on each side (a rail running together with this one: no round there)
      const prevI = (): Vec3 | null => {
        if (mirror && i === 0) return null;
        const j = mirror ? i - 1 : (i - 1 + R) % R;
        return ring[j];
      };
      const nextI = (): Vec3 | null => {
        if (mirror && i === R - 1) return null;
        const j = mirror ? i + 1 : (i + 1) % R;
        return ring[j];
      };
      let A = prevI();
      let B = nextI();
      if (mirror && i === 0 && B) A = mx(B);
      if (mirror && i === R - 1 && A) B = mx(A);
      if (!A || !B) return keep();
      if (near(A, C) || near(B, C)) {
        together.push(`${names[i]} at z ${r3(z)}`);
        return keep();
      }
      const u = unit(sub(A, C));
      const v = unit(sub(B, C));
      const theta = Math.acos(Math.max(-1, Math.min(1, dot(u, v))));
      if (theta > (178 * Math.PI) / 180) return keep();
      let d = setback(w, theta);
      const room = 0.45 * Math.min(len(sub(A, C)), len(sub(B, C)));
      if (d > room) {
        clamped.push(`${names[i]} at z ${r3(z)} (${r3(room)} m a side)`);
        d = room;
      }
      const ta = add(C, mul(u, d));
      const tb = add(C, mul(v, d));
      const pts = arcPoints(ta, C, tb, n);
      ks.forEach((k, j) => {
        const p = [...pointAt(pts, k)] as Vec3;
        if (centre && Math.abs(k - n / 2) < 1e-9) p[0] = 0;
        q[j].push(p);
      });
      const sag = len(sub(C, pointAt(pts, n / 2)));
      if (sag > most.d) most = { d: sag, z };
    });
    // a rail with no fold anywhere along it (a flat centre line) keeps its one rail
    if (most.d <= 1e-9) continue;
    repl.set(i, { names: nm, q });
    cut.push({ rail: names[i], most: most.d, z: most.z });
  }
  const outNames: string[] = [];
  const from: number[] = [];
  const cols: Vec3[][] = []; // per new rail, its points per station
  for (let i = 0; i < R; i++) {
    const r = repl.get(i);
    if (!r) {
      outNames.push(names[i]);
      from.push(i);
      cols.push(P.map((ring) => ring[i]));
      continue;
    }
    r.names.forEach((nm, j) => {
      outNames.push(nm);
      from.push(i);
      cols.push(r.q[j]);
    });
  }
  const outP = zs.map((_, s) => cols.map((c) => c[s]));
  for (const c of cut) {
    const rd = rounds.get(names.indexOf(c.rail))!;
    words.push(
      `round ${c.rail}: ${rd.facets} facet${rd.facets === 1 ? "" : "s"} across ${typeof rd.width === "number" ? `${r3(rd.width)} m` : `a width from ${rd.width.map((p) => `${r3(p.width)} m at z ${r3(p.z)}`).join(" to ")}`}; the old corner cut in by at most ${r3(c.most)} m (z ${r3(c.z)}), so no outline moves more than that`,
    );
  }
  if (together.length)
    words.push(
      `round: not rounded where a rail runs together with its neighbour: ${together.slice(0, 6).join(", ")}${together.length > 6 ? `, and ${together.length - 6} more` : ""}`,
    );
  if (clamped.length)
    words.push(
      `warning: round narrower than stated (at most 0.45 of a neighbouring side): ${clamped.slice(0, 6).join(", ")}${clamped.length > 6 ? `, and ${clamped.length - 6} more` : ""}; add a rail or narrow the width there`,
    );
  for (const l of lockedWords) words.push(l);
  void op;
  return { names: outNames, from, P: outP, words, cut };
}

/** The setback of an end round along the body and in the end plane for a band `width` wide. */
export const endSetback = (width: number) => setback(width, Math.PI / 2);

/**
 * The points of a fillet across a shared rail at one station: from `hq` (on the host's side) to
 * `wq` (on the sharer's), `facets + 1` points; the corner `p` is the control point for the
 * corner's own shape, or the control lies past the chord for the other shape.
 */
export function filletPoints(
  hq: Vec3,
  p: Vec3,
  wq: Vec3,
  facets: number,
  flip: boolean,
  rise: number,
): Vec3[] {
  if (!flip) return arcPoints(hq, p, wq, facets);
  const m = mul(add(hq, wq), 0.5);
  const c = add(m, mul(sub(m, p), rise));
  const out: Vec3[] = [];
  for (let k = 0; k <= facets; k++) out.push(quad(hq, c, wq, k / facets));
  return out;
}

/** The z of each run-out station past the stretch's end (`dir` +1 front, -1 rear). */
export function runoutStations(
  end: number,
  dir: 1 | -1,
  ro: ShareRunout,
): number[] {
  const n = clampFacets(ro.facets);
  const out: number[] = [];
  // to the micrometre, so a station stated at the same z is the same station
  for (let k = 1; k <= n; k++)
    out.push(Math.round((end + (dir * ro.length * k) / n) * 1e6) / 1e6);
  return out;
}

/**
 * The host's two shared rails at a run-out station: the shared face at the stretch's end (`top`,
 * `bot`) carried along z, narrowed by a round profile (sqrt(1 - t^2)) to one point at the run-out's
 * end, its middle moving onto the sharer's own side there (`onSide`).
 */
export function runoutPair(
  top: Vec3,
  bot: Vec3,
  onSide: Vec3,
  z: number,
  t: number,
): [Vec3, Vec3] {
  const m = mul(add(top, bot), 0.5);
  const c: Vec3 = [
    m[0] + t * (onSide[0] - m[0]),
    m[1] + t * (onSide[1] - m[1]),
    z,
  ];
  const f = Math.sqrt(Math.max(0, 1 - t * t));
  const a: Vec3 = [c[0] + f * (top[0] - m[0]), c[1] + f * (top[1] - m[1]), z];
  const b: Vec3 = [c[0] + f * (bot[0] - m[0]), c[1] + f * (bot[1] - m[1]), z];
  return [a, b];
}

/** The point of segment a-b nearest to p in the section plane (x, y). */
export function nearestOnSegment(a: Vec3, b: Vec3, p: Vec3): Vec3 {
  const d = [b[0] - a[0], b[1] - a[1]];
  const l2 = d[0] * d[0] + d[1] * d[1];
  const t =
    l2 > 1e-18
      ? Math.max(
          0,
          Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2),
        )
      : 0;
  return [a[0] + t * d[0], a[1] + t * d[1], p[2]];
}

/** Signed area of a loop in the section plane (x, y). */
export function loopArea(loop: Vec3[]): number {
  let a = 0;
  for (let i = 0; i < loop.length; i++) {
    const p = loop[i];
    const q = loop[(i + 1) % loop.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}
