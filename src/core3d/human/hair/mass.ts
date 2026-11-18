// Hair as a mass: a drape is one continuous sheet of hair with volume. Its root is a line on the
// scalp (or the jaw); from each point on that line a guide curve leaves along the stated flow,
// bends under gravity and slides over the head, the ears and the shoulders (the same curve as a
// clump, flow.ts). Neighbouring guides are joined into one surface and smoothed across, so the
// mass has no gaps; the thickness runs to nothing at its side edges (feathered) and at its end.
// Toward the end the mass may part into a stated number of broad clumps (`ends`): the length is
// cut back at the clump borders and a groove deepens there, so each clump ends in one soft tip.
// The facets run along the flow: one tone per column, a few large planes per clump.
import type { Guide, Ground, ClumpAt, ClumpFlow } from "./flow.ts";
import { guideCurve, LAP } from "./flow.ts";
import { type Piece, sheetShell } from "./parts.ts";
import {
  type V3,
  add,
  sub,
  scl,
  dot,
  cross,
  norm,
  len,
  dist,
  rotate,
  smooth,
  clamp,
} from "./vec.ts";

export interface DrapePart {
  part: "drape";
  /** "scalp" (default) or "jaw" (beards, moustaches). */
  on?: "scalp" | "jaw";
  /**
   * The root line: two or more points, scalp [u, v] (or jaw [azimuth, level or degrees]).
   * Columns are spread evenly along it.
   */
  root: ClumpAt[];
  /** Columns across the mass (default: one per facet along the root, at least 3). */
  columns?: number;
  flow?: ClumpFlow;
  /**
   * A second line, as many points as `root`: each column flows toward its own point on it
   * (a moustache from under the nose toward the mouth corners). Replaces `flow`.
   */
  toward?: ClumpAt[];
  /** Degrees about the surface normal, from the flow (mirrored on the other side). */
  turn?: number;
  /**
   * Length along the flow, metres: one value, [at the root line's start, at its end], or one
   * per root point.
   */
  length: number | number[];
  /** Thickness of the mass in its middle, metres. */
  thick: number;
  gravity?: number;
  stiff?: number;
  /** Rise at the root that fades along the mass (volume), metres. */
  lift?: number;
  /** Lies on the surface its whole length (short hair, beards). */
  cling?: boolean;
  /** Overlap order: each layer rides LAP further out. */
  layer?: number;
  /** Sideways wave, metres; `period` metres along the flow (default 0.1). */
  wave?: number;
  period?: number;
  /** Rows along the flow (default about one per 35 mm, 3 to 10). */
  segments?: number;
  /**
   * Broad clumps the end parts into (0: none, the end thins into what lies under it). Each
   * clump ends in one soft tip; these are the style's clump tips.
   */
  ends?: number;
  /** Share of the length where the clumps begin to part (default 0.6). */
  split?: number;
  /** Share of the length cut back at the clump borders (default 0.3). */
  notch?: number;
  /** Share of the width over which the thickness runs to nothing at both side edges (default 0.3). */
  feather?: number;
  /**
   * Share of the length over which the mass grows out of the skin at its root: the thickness
   * rises from nothing (default 0 on the scalp, where the root lies in the cap; 0.4 on the jaw).
   */
  grow?: number;
  /** Hair bones along the middle column (0 to 4). */
  bones?: number;
  mirror?: boolean;
}

/** A clump tip the build states: where it ends and how long it is past the parting. */
export interface HairTip {
  at: V3;
  length: number;
}

/** Columns-wide cells per closed strip of a drape (the union joins the strips). */
export const STRIP = 2;

/** Shortest tip that counts as a clump tip, metres; a sharp tip shorter than this is a spike. */
export const TIP_MIN = 0.015;

/** Column length shares across the mass: 1 at each clump's middle, 1 - notch at its borders. */
export function drapeLengths(n: number, ends: number, notch: number): number[] {
  return Array.from({ length: n }, (_, j) => {
    if (!ends) return 1;
    const x = n === 1 ? 0.5 : j / (n - 1);
    const f = x * ends - Math.floor(Math.min(x * ends, ends - 1e-9));
    const off = Math.abs(f - 0.5) * 2; // 0 middle, 1 border
    return 1 - notch * off ** 1.6;
  });
}

/** Columns that put a column on every clump middle and border (2 m + 1 per clump row). */
export function drapeColumns(want: number, ends: number): number {
  if (!ends) return Math.max(3, want);
  const per = Math.max(1, Math.round((want - 1) / (2 * ends)));
  return 2 * ends * per + 1;
}

/**
 * The pieces of a drape: one closed sheet with volume. `resolve` turns a root point into
 * numbers (jaw levels to degrees); `off(t, q)` is the height of the inner side over the body at
 * a point (the cap or the beard patch under it).
 */
export function drapePiece(
  g: Ground,
  d: DrapePart,
  resolve: (a: ClumpAt) => [number, number],
  under: (q: V3) => number,
  facet: number,
  seed: number,
  stripBase = 0,
): {
  /** The mass as closed strips one column wide (they overlap at the shared columns; the union joins them). */
  pieces: (Piece & { strip: number[] })[];
  guides: Guide[];
  tips: HairTip[];
} {
  if (!Array.isArray(d.root) || d.root.length < 2)
    throw new Error(
      "drape: give root as two or more points, e.g. root: [[7, 0.95], [7, 0.3]]",
    );
  const pts = d.root.map(resolve);
  // the root line's length (on the surface) sets the column count
  const roots = pts.map((p) => g.root(p as ClumpAt).at);
  let rootLen = 0;
  for (let i = 1; i < roots.length; i++)
    rootLen += dist(roots[i - 1], roots[i]);
  const ends = clamp(Math.round(d.ends ?? 0), 0, 8);
  const C = d.columns ?? drapeColumns(Math.round(rootLen / facet) + 1, ends);
  if (C < 2) throw new Error("drape: at least 2 columns");
  // points along the root polyline, evenly by parameter
  const along: [number, number][] = [];
  const Ls = Array.isArray(d.length) ? d.length : [d.length];
  const perPoint = Ls.length === pts.length;
  const lenAt: number[] = [];
  const towardAt: [number, number][] = [];
  const tw = d.toward?.map(resolve);
  if (tw && tw.length !== pts.length)
    throw new Error(
      `drape: toward needs ${pts.length} points, one per root point`,
    );
  const segLen = pts
    .slice(1)
    .map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]));
  const total = segLen.reduce((s, x) => s + x, 0) || 1;
  for (let j = 0; j < C; j++) {
    let s = (total * j) / (C - 1);
    let k = 0;
    while (k < segLen.length - 1 && s > segLen[k]) s -= segLen[k++];
    const f = segLen[k] ? clamp(s / segLen[k], 0, 1) : 0;
    const x = C === 1 ? 0.5 : j / (C - 1);
    if (tw)
      towardAt.push([
        tw[k][0] + (tw[k + 1][0] - tw[k][0]) * f,
        tw[k][1] + (tw[k + 1][1] - tw[k][1]) * f,
      ]);
    lenAt.push(
      perPoint
        ? Ls[k] + (Ls[k + 1] - Ls[k]) * f
        : Ls[0] + ((Ls[1] ?? Ls[0]) - Ls[0]) * x,
    );
    along.push([
      pts[k][0] + (pts[k + 1][0] - pts[k][0]) * f,
      pts[k][1] + (pts[k + 1][1] - pts[k][1]) * f,
    ]);
  }
  const notch = d.notch ?? 0.3;
  const split = clamp(d.split ?? 0.6, 0.2, 0.95);
  const shares = drapeLengths(C, ends, notch);
  const Lmax = Math.max(...lenAt);
  const S = d.segments ?? clamp(Math.round(Lmax / 0.035), 3, 10);
  const lap = (d.layer ?? 0) * LAP;
  const lift = d.lift ?? 0;
  const thick = d.thick;
  // the inner side rides on what is under it; the end of a mass without clumps dives into it
  const sinkEnd = ends === 0;
  // a mass that grows out of what is under it starts on its surface: the layer step and the
  // lift come in over the growing share
  const g0 = clamp(d.grow ?? (d.on === "jaw" ? 0.4 : 0), 0, 0.9);
  const off = (t: number, q: V3) =>
    under(q) * (sinkEnd ? 0.75 - 0.5 * smooth(0.6, 1, t) : 0.75) +
    (0.0006 + lift * (1 - smooth(0, 0.55, t))) * (g0 ? smooth(0, g0, t) : 1) +
    (d.cling ? 0 : (g.clear?.(q) ?? 0));
  const guides: Guide[] = [];
  for (let j = 0; j < C; j++) {
    const at = along[j] as ClumpAt;
    const r = g.root(at);
    let dir = g.flowAt(
      at,
      tw ? { to: towardAt[j] as [number, number] } : d.flow,
      r.normal,
    );
    if (d.turn) dir = norm(rotate(dir, r.normal, d.turn));
    // every column runs the longest length; each is cut back to its own after the smoothing
    const L = Lmax;
    const start = add(r.at, scl(r.normal, Math.max(0.001, off(0, r.at))));
    guides.push(
      guideCurve(
        g,
        start,
        dir,
        r.normal,
        {
          length: L,
          segments: S,
          gravity: d.gravity ?? 0.5,
          stiff: d.stiff ?? 0.3,
          wave: d.wave,
          period: d.period ?? 0.1,
          cling: d.cling,
        },
        off,
        seed, // one phase for the whole mass: it waves together
      ),
    );
  }
  // smooth across the columns (no zig-zag between neighbours), then out of the body again
  for (let it = 0; it < 2; it++)
    for (let i = 1; i <= S; i++) {
      const row = guides.map((gd) => gd.pts[i]);
      for (let j = 1; j < C - 1; j++) {
        let q = add(scl(row[j], 0.5), scl(add(row[j - 1], row[j + 1]), 0.25));
        const near = g.closest(q);
        const want = off(guides[j].t[i], q);
        if (d.cling || g.onScalp(q) || near.d < want)
          q = add(near.at, scl(near.out, want));
        guides[j].pts[i] = q;
        guides[j].outs[i] = near.out;
      }
    }
  // the clump borders end sooner: each column is cut back to its share of the length (after the
  // smoothing across, which would even the lengths out again)
  for (let j = 0; j < C; j++) {
    const share = (shares[j] * lenAt[j]) / Lmax;
    if (share >= 0.999) continue;
    const gd = guides[j];
    const arc = [0];
    for (let i = 1; i <= S; i++)
      arc.push(arc[i - 1] + dist(gd.pts[i], gd.pts[i - 1]));
    const want = arc[S] * share;
    const pts: V3[] = [gd.pts[0]];
    const outs: V3[] = [gd.outs[0]];
    let k = 1;
    for (let i = 1; i <= S; i++) {
      const x = (want * i) / S;
      while (k < S && arc[k] < x) k++;
      const fr = (x - arc[k - 1]) / (arc[k] - arc[k - 1] || 1);
      pts.push(add(gd.pts[k - 1], scl(sub(gd.pts[k], gd.pts[k - 1]), fr)));
      outs.push(gd.outs[fr < 0.5 ? k - 1 : k]);
    }
    guides[j] = { pts, outs, t: gd.t };
  }
  if (ends) {
    const mids = Array.from({ length: ends }, (_, k) =>
      Math.round(((k + 0.5) / ends) * (C - 1)),
    );
    const orig = guides.map((gd) => gd.pts.slice());
    for (let j = 0; j < C; j++) {
      const x = C === 1 ? 0.5 : j / (C - 1);
      const k = Math.min(ends - 1, Math.floor(x * ends));
      const jc = mids[k];
      if (jc === j) continue;
      // a border column belongs to both clumps: it stays and thins (the groove)
      const f = x * ends - k;
      if (Math.abs(f) < 1e-6 || Math.abs(f - 1) < 1e-6) continue;
      for (let i = 1; i <= S; i++) {
        const w = 0.25 * smooth(split - 0.05, 1, i / S);
        const q = orig[j][i],
          c = orig[jc][i];
        let p = add(q, scl(sub(c, q), w));
        // drawn in, it may not enter the body
        const near = g.closest(p);
        const want = off(i / S, p);
        if (near.d < want) p = add(near.at, scl(near.out, want));
        guides[j].pts[i] = p;
      }
    }
  }
  // nothing the cutting back or the drawing in moved may lie in the body
  for (const gd of guides)
    for (let i = 1; i < gd.pts.length; i++) {
      const near = g.closest(gd.pts[i]);
      if (near.d < 0.0005) gd.pts[i] = add(near.at, scl(near.out, 0.0005));
    }
  // smooth along each column too: a kink where the mass leaves the head would fold its outer side
  for (let it = 0; it < (d.cling ? 0 : 3); it++)
    for (const gd of guides)
      for (let i = 1; i < gd.pts.length - 1; i++) {
        let q = add(
          scl(gd.pts[i], 0.5),
          scl(add(gd.pts[i - 1], gd.pts[i + 1]), 0.25),
        );
        const near = g.closest(q);
        if (near.d < 0.0005) q = add(near.at, scl(near.out, 0.0005));
        gd.pts[i] = q;
      }
  // the sheet's own normal at each grid point, turned to the body's outward side
  const P = (i: number, j: number) => guides[j].pts[i];
  const normal = (i: number, j: number): V3 => {
    const a = P(Math.max(0, i - 1), j),
      b = P(Math.min(S, i + 1), j);
    const c = P(i, Math.max(0, j - 1)),
      e = P(i, Math.min(C - 1, j + 1));
    let n = cross(sub(b, a), sub(e, c));
    if (len(n) < 1e-9) return guides[j].outs[i];
    n = norm(n);
    return dot(n, guides[j].outs[i]) < 0 ? scl(n, -1) : n;
  };
  const fe = clamp(d.feather ?? 0.3, 0.01, 0.5);
  const grow = clamp(d.grow ?? (d.on === "jaw" ? 0.4 : 0), 0, 0.9);
  const outer: V3[] = [];
  const inner: V3[] = [];
  const idx: number[][] = [];
  for (let j = 0; j < C; j++) {
    const x = C === 1 ? 0.5 : j / (C - 1);
    // thickness across: feathered at both side edges; with clumps, highest at each middle
    const edge = smooth(0, fe, x) * smooth(0, fe, 1 - x);
    const f = ends
      ? x * ends - Math.floor(Math.min(x * ends, ends - 1e-9))
      : 0.5;
    const mid = 1 - Math.abs(f - 0.5) * 2; // 1 middle, 0 border
    const col: number[] = [];
    for (let i = 0; i <= S; i++) {
      const t = i / S;
      const root = grow ? smooth(0, grow, t) : 0.55 + 0.45 * smooth(0, 0.25, t);
      // a clump keeps some body to its tip; a mass without clumps thins out into what is under it
      const end = ends ? 1 - 0.85 * smooth(0.6, 1, t) : 1 - smooth(0.5, 1, t);
      const groove = ends
        ? 1 - 0.75 * smooth(split - 0.1, 1, t) * (1 - mid)
        : 1;
      const crest = ends ? 0.85 + 0.15 * mid : 1;
      // a higher layer rides further out: its outer side, not its inner one (no slit under it)
      const h = Math.max(
        0.0005,
        (thick + lap) * root * end * edge * groove * crest,
      );
      const n = normal(i, j);
      // the feathered side edges (and a growing root) sink into what lies under them: no fin
      // stands off, and where it meets the skin the body cut follows a smooth line
      const sinkF = Math.max(
        1 - edge,
        grow ? 1 - root : 0,
        sinkEnd ? 1 - end : 0,
      );
      const c = add(P(i, j), scl(n, -0.004 * sinkF));
      outer.push(add(c, scl(n, h)));
      // the inner side sinks under the cap at the root, so the union joins them
      const sink = 0.0015 + (1 - smooth(0, 0.2, t)) * 0.003;
      let depth = Math.min(sink, Math.max(0.0005, h * 0.6 + 0.001));
      // over the cap (or a patch) the inner side reaches into it: no slit between the layers
      const below = under(c);
      if (below > 0.001)
        depth = Math.max(depth, Math.min(0.004, 0.3 * below + 0.001));
      // where the mass already sinks (edges, a growing root, a diving end) it needs no deep inner side
      depth = Math.max(0.0005, depth * (1 - 0.85 * sinkF));
      inner.push(add(c, scl(n, -depth)));
      col.push(outer.length - 1);
    }
    idx.push(col);
  }
  const tris: [number, number, number][] = [];
  const al: number[] = [];
  const stripOf: number[] = [];
  for (let j = 0; j + 1 < C; j++)
    for (let i = 0; i < S; i++) {
      const a = idx[j][i],
        b = idx[j + 1][i],
        c = idx[j + 1][i + 1],
        e = idx[j][i + 1];
      // one diagonal direction per clump half: planes run along the flow
      if (j % 2 === 0) tris.push([a, b, c], [a, c, e]);
      else tris.push([a, b, e], [b, c, e]);
      const t = (i + 0.5) / S;
      al.push(t, t);
      stripOf.push(j, j);
    }
  // one closed strip per STRIP cells: where the mass folds over itself (columns crossing at an
  // ear or a shoulder) no strip crosses itself, and the union makes one mass of them
  const pieces: (Piece & { strip: number[] })[] = [];
  for (let j = 0; j + 1 < C; j += STRIP) {
    const ts: [number, number, number][] = [];
    const as: number[] = [];
    tris.forEach((t, i) => {
      if (stripOf[i] < j || stripOf[i] >= j + STRIP) return;
      ts.push(t);
      as.push(al[i]);
    });
    const sh = sheetShell(outer, inner, ts, as);
    const strip: number[] = [];
    tris.forEach((_, i) => {
      if (stripOf[i] >= j && stripOf[i] < j + STRIP)
        strip.push(stripBase + stripOf[i], stripBase + stripOf[i]);
    });
    while (strip.length < sh.triangles.length / 3) strip.push(stripBase + j);
    pieces.push({ ...sh, strip });
  }
  // the clump tips: the middle column of each clump; its free length is how far it reaches past
  // the ends of the clump borders beside it
  const tips: HairTip[] = [];
  for (let k = 0; k < ends; k++) {
    const j = Math.round(((k + 0.5) / ends) * (C - 1));
    tips.push({
      at: guides[j].pts[S],
      length: notch * lenAt[j],
    });
  }
  return { pieces, guides, tips };
}
