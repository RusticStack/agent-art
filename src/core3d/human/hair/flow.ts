// Hair as clumps along guide curves. A clump has a root patch on the scalp (or the jaw), a guide
// curve that leaves the root along the stated flow, bends under a stated gravity against a
// stated stiffness, lies on the head while it is inside the hairline and slides over the skull,
// the ears and the shoulders without entering them (the body's closest point pushes it out), and
// a cross-section that changes along its length: wide and flat at the root, lens-shaped in the
// middle, tapering to one tip or parting into several tips of different lengths. The section has
// a stated number of ridges across its top; its corners run root to tip, so the large planes lie
// along the flow. Clumps lie in layers (`layer`): a higher layer rides further out, so clumps
// from the parting shingle over the ones below like roof tiles.
import type { ScalpFrame, JawFrame, JawLevel } from "./frame.ts";
import { type Piece, outward } from "./parts.ts";
import {
  type V3,
  add,
  sub,
  scl,
  dot,
  cross,
  norm,
  len,
  rotate,
  along,
  hash01,
  smooth,
  clamp,
  DEG,
} from "./vec.ts";

/** A scalp coordinate [u, v] or, on the jaw, [azimuth, elevation level or degrees]. */
export type ClumpAt = [number, number] | [number, JawLevel];

export type ClumpFlow =
  | "out"
  | "crown"
  | "back"
  | "down"
  | "forward"
  | "side"
  | "up"
  | { to: [number, number | JawLevel] }
  | V3;

export interface ClumpPart {
  part: "clump";
  /** Root: scalp [u, v]; with `on: "jaw"`, [azimuth, elevation level or degrees]. */
  at: ClumpAt;
  /** "scalp" (default) or "jaw" (beards, moustaches). */
  on?: "scalp" | "jaw";
  /** Direction at the root (on the surface's tangent plane). */
  flow?: ClumpFlow;
  /** Degrees about the surface normal, from the flow (left side; mirrored on the right). */
  turn?: number;
  /** Length along the guide curve, metres. */
  length: number;
  /** Full width at the root, metres. */
  width: number;
  /** Thickness at the middle (the lens), metres. */
  thick: number;
  /** Pull down per step, 0 (none: follows the head) to 1 (falls at once). Default 0.6. */
  gravity?: number;
  /** How strongly the curve keeps its root direction, 0 to 1. Default 0.3. */
  stiff?: number;
  /** Rise at the root that fades along the clump (volume, a quiff), metres. Default 0. */
  lift?: number;
  /**
   * Lies on the surface its whole length (short hair, beards), instead of only inside the
   * hairline. Default false.
   */
  cling?: boolean;
  /** Overlap order: each layer rides `lap` further out (default 0). */
  layer?: number;
  /** Ridges across the top (1 to 3, default 2): the planes that run root to tip. */
  ridges?: 1 | 2 | 3;
  /** Tips at the end (1 to 3, default 1); several part at `split` with different lengths. */
  tips?: 1 | 2 | 3;
  /** Share of the length where the tips part (default 0.62). */
  split?: number;
  /** Length spread between tips, share of the tip length (default 0.35). */
  spread?: number;
  /** Width kept at the split (or the tip), share of the root width (default 0.7). */
  taper?: number;
  /** Degrees per step about the width axis (curls the clump under; negative out). */
  curl?: number;
  /** Sideways wave: amplitude in metres; `period` in metres along the curve (default 0.08). */
  wave?: number;
  period?: number;
  /** Steps along the curve (default about one per 28 mm, 3 to 12). */
  segments?: number;
  /** A band round the clump at this share of its length (a tail's tie). */
  tie?: number;
  /** Hair bones along it (0 to 4): a hanging clump follows its own chain. */
  bones?: number;
  mirror?: boolean;
}

export interface ClumpsPart extends Omit<ClumpPart, "part" | "at"> {
  part: "clumps";
  /** A row of `count` clumps between two roots (scalp coordinates, or jaw with `on: "jaw"`). */
  from: ClumpAt;
  to: ClumpAt;
  count: number;
  /** Seeded spread of length, width and turn, share (default 0.15). */
  jitter?: number;
}

/** Out-step of one layer, metres. */
export const LAP = 0.002;

/** How a clump meets the surface it grows from. */
export interface Ground {
  /** Root point on the surface, its outward normal and (u, v) where it applies. */
  root(at: ClumpAt): { at: V3; normal: V3 };
  /** Tangent flow direction at a root. */
  flowAt(at: ClumpAt, flow: ClumpFlow | undefined, normal: V3): V3;
  /** Thickness under the clump at a point (the cap), metres; 0 off the scalp. */
  under(q: V3): number;
  /** True while the point lies inside the hairline (the clump lies on the head there). */
  onScalp(q: V3): boolean;
  /** Closest body point (signed distance, outward). */
  closest(p: V3): { at: V3; d: number; out: V3 };
  /** Extra room a mass keeps at a point, metres (over the ears, so hair covers them cleanly). */
  clear?(q: V3): number;
}

/** Room a hanging mass keeps over each ear, metres, fading out over EAR_REACH from its middle. */
export const EAR_ROOM = 0.018;
export const EAR_REACH = 0.05;

/** A clump's centre line with the outward direction and the tangent at each point. */
export interface Guide {
  pts: V3[];
  outs: V3[];
  /** Arc length share at each point (0 root, 1 tip). */
  t: number[];
}

/** Profile of the section along the clump: half width and thickness at share t. */
export function clumpProfile(
  c: ClumpPart,
  t: number,
): { w: number; h: number } {
  const taper = c.taper ?? 0.7;
  const tips = c.tips ?? 1;
  const split = tips > 1 ? (c.split ?? 0.62) : 1;
  const W = c.width / 2;
  // wide at the root, a slight belly, narrowing toward the split (or the tip)
  let w = W * (1 + 0.1 * Math.sin(Math.PI * clamp(t / split, 0, 1)));
  w *= 1 - (1 - taper) * smooth(0, 1, t / split);
  if (tips === 1) w *= 1 - 0.75 * smooth(0.55, 1, t);
  // flat at the root, the lens in the middle, thin at the tip
  const h =
    c.thick * (0.4 + 0.6 * smooth(0, 0.3, t)) * (1 - 0.65 * smooth(0.55, 1, t));
  return { w, h };
}

/**
 * The guide curve of a clump: from `start` along `dir`, bent by gravity against stiffness, kept on
 * the head (at `off(t)` over the body and the cap) while inside the hairline, pushed out of the
 * body everywhere (ears and shoulders included).
 */
export function guideCurve(
  g: Ground,
  start: V3,
  dir0: V3,
  out0: V3,
  c: {
    length: number;
    segments: number;
    gravity: number;
    stiff: number;
    curl?: number;
    wave?: number;
    period?: number;
    t0?: number;
    t1?: number;
    cling?: boolean;
  },
  off: (t: number, q: V3) => number,
  seed = 0,
): Guide {
  const S = c.segments;
  const t0 = c.t0 ?? 0,
    t1 = c.t1 ?? 1;
  const step = c.length / S;
  const down: V3 = [0, -1, 0];
  let p = start;
  let dir = norm(dir0);
  const root = dir;
  const pts: V3[] = [p];
  const outs: V3[] = [out0];
  const ts: number[] = [t0];
  let side = norm(cross(dir, out0));
  for (let i = 1; i <= S; i++) {
    const t = t0 + ((t1 - t0) * i) / S;
    if (c.curl) dir = norm(rotate(dir, norm(cross(dir, outs[i - 1])), c.curl));
    // gravity pulls the direction down (per 30 mm of length); stiffness holds the root
    // direction, fading along the clump
    dir = norm(add(dir, scl(down, c.gravity * 0.7 * (step / 0.03))));
    const hold = c.stiff * 0.5 * (1 - t) * (1 - t);
    dir = norm(add(scl(dir, 1 - hold), scl(root, hold)));
    // lying on a surface that faces up (the skull, a shoulder) the clump slides along it
    const was = g.closest(p);
    if (was.d < off(t, p) + 0.006 && was.out[1] > 0.2) {
      const o = dot(dir, was.out);
      if (o > 0) dir = norm(sub(dir, scl(was.out, o)));
    }
    let q = add(p, scl(dir, step));
    if (c.wave) {
      const per = c.period ?? 0.08;
      const ph = hash01(seed, 41) * Math.PI * 2;
      const s0 = Math.sin(
        ph + ((t - (t1 - t0) / S) * c.length * 2 * Math.PI) / per,
      );
      const s1 = Math.sin(ph + (t * c.length * 2 * Math.PI) / per);
      q = add(q, scl(side, c.wave * (s1 - s0)));
    }
    const near = g.closest(q);
    const want = off(t, q);
    // inside the hairline the clump lies on the head; elsewhere it only may not enter the body
    if (c.cling || g.onScalp(q) || near.d < want)
      q = add(near.at, scl(near.out, want));
    const moved = sub(q, p);
    if (len(moved) > 1e-7) dir = norm(moved);
    side = norm(cross(dir, near.out));
    pts.push(q);
    outs.push(near.out);
    ts.push(t);
    p = q;
  }
  // smooth the bends (a kink folds the tube), then keep it out of the body again
  for (let it = 0; it < 2; it++)
    for (let i = 1; i < pts.length - 1; i++) {
      let q = add(scl(pts[i], 0.5), scl(add(pts[i - 1], pts[i + 1]), 0.25));
      const near = g.closest(q);
      const want = off(ts[i], q);
      if (c.cling || g.onScalp(q) || near.d < want)
        q = add(near.at, scl(near.out, want));
      pts[i] = q;
      outs[i] = near.out;
    }
  return { pts, outs, t: ts };
}

/** Section points across (x in -1..1) and up (y): edges, the ridges on top, a lens below. */
export function ridgeSection(
  ridges: number,
  belly: number,
): [number, number][] {
  const r = clamp(Math.round(ridges), 1, 3);
  const top: [number, number][] = [];
  const n = 2 * r - 1;
  for (let k = 0; k < n; k++) {
    const x = -1 + (2 * (k + 1)) / (n + 1);
    top.push([x, k % 2 === 0 ? 1 : 0.68]);
  }
  const bottom: [number, number][] =
    r === 1
      ? [[0, -belly]]
      : [
          [0.45, -belly],
          [-0.45, -belly],
        ];
  return [[-1, 0], ...top, [1, 0], ...bottom];
}

/**
 * A closed tube along a guide with the ridged section; `prof(t)` gives half width and thickness.
 * Each strip between two section corners keeps one strip id from root to tip (the facet tone),
 * so the planes read along the flow. Closed by a fan at the root and a point (or a fan) at the end.
 */
export function ridgeTube(
  gd: Guide,
  prof: (t: number) => { w: number; h: number },
  ridges: number,
  tipPoint: boolean,
  stripBase: number,
  shift?: (t: number) => number,
): Piece & { strip: number[] } {
  const sec = ridgeSection(ridges, 0.4);
  const k = sec.length;
  const P: number[] = [];
  const T: number[] = [];
  const al: number[] = [];
  const strip: number[] = [];
  const push = (v: V3) => (P.push(v[0], v[1], v[2]), P.length / 3 - 1);
  const n = gd.pts.length;
  const last = tipPoint ? n - 1 : n;
  const rings: number[][] = [];
  let prevB: V3 | null = null;
  for (let i = 0; i < last; i++) {
    const tan = norm(
      sub(gd.pts[Math.min(n - 1, i + 1)], gd.pts[Math.max(0, i - 1)]),
    );
    let b = cross(tan, gd.outs[i]);
    if (len(b) < 1e-6) b = cross(tan, [0, 0, 1]);
    b = norm(b);
    // carried from the ring before (no sudden twist where the surface under it turns)
    if (prevB) {
      const tb = sub(prevB, scl(tan, dot(prevB, tan)));
      if (len(tb) > 1e-6) {
        if (dot(b, tb) < 0) b = scl(b, -1);
        b = norm(add(scl(norm(tb), 0.65), scl(b, 0.35)));
      }
    }
    prevB = b;
    const nn = norm(cross(b, tan));
    const { w, h } = prof(gd.t[i]);
    const belly = 0.25 + 0.15 * smooth(0, 0.3, gd.t[i]);
    const c = shift ? add(gd.pts[i], scl(nn, shift(gd.t[i]))) : gd.pts[i];
    rings.push(
      sec.map(([x, y]) =>
        push(
          add(
            c,
            add(scl(b, x * w), scl(nn, (y < 0 ? (y / 0.4) * belly : y) * h)),
          ),
        ),
      ),
    );
  }
  for (let i = 0; i + 1 < rings.length; i++)
    for (let j = 0; j < k; j++) {
      const a = rings[i][j],
        b = rings[i][(j + 1) % k],
        c = rings[i + 1][(j + 1) % k],
        d = rings[i + 1][j];
      // one diagonal direction along the whole strip: the planes stay long
      T.push(a, b, c, a, c, d);
      const t = (gd.t[i] + gd.t[i + 1]) / 2;
      al.push(t, t);
      strip.push(stripBase + j, stripBase + j);
    }
  const r0 = rings[0];
  const c0 = push(
    scl(
      r0.reduce((s, v) => add(s, [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]), [
        0, 0, 0,
      ] as V3),
      1 / k,
    ),
  );
  for (let j = 0; j < k; j++) {
    T.push(c0, r0[(j + 1) % k], r0[j]);
    al.push(gd.t[0]);
    strip.push(stripBase + j);
  }
  const lr = rings[rings.length - 1];
  const tip = tipPoint
    ? gd.pts[n - 1]
    : scl(
        lr.reduce((s, v) => add(s, [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]), [
          0, 0, 0,
        ] as V3),
        1 / k,
      );
  const ct = push(tip);
  for (let j = 0; j < k; j++) {
    T.push(ct, lr[j], lr[(j + 1) % k]);
    al.push(gd.t[n - 1]);
    strip.push(stripBase + j);
  }
  const piece = outward({ positions: P, triangles: T, along: al });
  return { ...piece, strip };
}

/**
 * The pieces of one clump: the main tube and, with `tips` over 1, the tips that part from it at
 * `split`, each a tube of its own length following the same gravity and collision.
 */
export function clumpPieces(
  g: Ground,
  c: ClumpPart,
  seed: number,
  stripBase: number,
): { pieces: (Piece & { strip: number[] })[]; guide: Guide } {
  const r = g.root(c.at);
  let dir = g.flowAt(c.at, c.flow, r.normal);
  if (c.turn) dir = norm(rotate(dir, r.normal, c.turn));
  const segs = c.segments ?? clamp(Math.round(c.length / 0.04) + 1, 3, 9);
  const tips = clamp(Math.round(c.tips ?? 1), 1, 3);
  const split = tips > 1 ? clamp(c.split ?? 0.62, 0.2, 0.9) : 1;
  const lap = (c.layer ?? 0) * LAP;
  const lift = c.lift ?? 0;
  const prof = (t: number) => clumpProfile(c, t);
  // the centre line rides on the cap and the layers below, half the clump's thickness out
  const off = (t: number, q: V3) =>
    g.under(q) * (t < 0.08 ? 0.5 : 1) +
    lap +
    prof(t).h * 0.22 +
    0.0008 +
    lift * (1 - smooth(0, 0.55, t));
  const opts = {
    length: c.length,
    segments: segs,
    gravity: c.gravity ?? 0.6,
    stiff: c.stiff ?? 0.3,
    curl: c.curl,
    wave: c.wave,
    period: c.period,
    cling: c.cling,
  };
  // the root sits sunk into the cap; the curve starts there
  const start = add(r.at, scl(r.normal, Math.max(0.0015, off(0, r.at) * 0.6)));
  if (tips === 1) {
    const gd = guideCurve(g, start, dir, r.normal, opts, off, seed);
    return {
      pieces: [ridgeTube(gd, prof, c.ridges ?? 2, true, stripBase)],
      guide: gd,
    };
  }
  // the main body up to just past the split
  const mainSegs = Math.max(2, Math.round(segs * split));
  const gd = guideCurve(
    g,
    start,
    dir,
    r.normal,
    { ...opts, length: c.length * split, segments: mainSegs, t1: split },
    off,
    seed,
  );
  const ridges = c.ridges ?? 2;
  const out: (Piece & { strip: number[] })[] = [
    ridgeTube(gd, prof, ridges, false, stripBase),
  ];
  // the tips: spread across the width at the split, each its own length and a small turn
  const n = gd.pts.length;
  const e = gd.pts[n - 1];
  const tan = norm(sub(e, gd.pts[n - 2]));
  const b = norm(cross(tan, gd.outs[n - 1]));
  const { w, h } = prof(split);
  const spread = c.spread ?? 0.35;
  const rest = c.length * (1 - split);
  for (let k = 0; k < tips; k++) {
    const x = tips === 1 ? 0 : -0.55 + (1.1 * k) / (tips - 1);
    const lenK = rest * (1 + spread * (hash01(seed, k, 61) * 2 - 1)) + w * 0.4;
    const s0 = add(add(e, scl(b, x * w)), scl(tan, -w * 0.5));
    const d0 = norm(rotate(tan, gd.outs[n - 1], x * 14));
    const tw = (w * 2) / tips + w * 0.35;
    const th = h * (1 - 0.15 * Math.abs(x));
    const sub1 = guideCurve(
      g,
      s0,
      d0,
      gd.outs[n - 1],
      {
        ...opts,
        length: lenK + w * 0.5,
        segments: clamp(Math.round(rest / 0.035), 2, 4),
        t0: split - 0.04,
        t1: 1,
        stiff: Math.min(0.9, (c.stiff ?? 0.3) + 0.2),
      },
      (t, q) => off(t, q) - h * 0.1,
      seed + 7 * k,
    );
    const tprof = (t: number) => {
      const s = clamp((t - (split - 0.04)) / (1 - split + 0.04), 0, 1);
      return {
        w: (tw / 2) * (1 - 0.85 * smooth(0, 1, s)),
        h: th * (1 - 0.7 * s),
      };
    };
    out.push(ridgeTube(sub1, tprof, 1, true, stripBase + 10 + k * 4));
  }
  return { pieces: out, guide: gd };
}

export interface PlaitPart {
  part: "plait";
  /** Root on the scalp [u, v]. */
  at: [number, number];
  flow?: ClumpFlow;
  turn?: number;
  length: number;
  /** Full width of the plait, metres. */
  width: number;
  /** Strands (2 or 3, default 3) that wind round each other in one piece. */
  strands?: 2 | 3;
  /** Lobes along it: crossings per strand (default one per width). */
  lobes?: number;
  gravity?: number;
  stiff?: number;
  /** End tuft length past the tie, metres (default 0.04; 0 none). */
  tuft?: number;
  bones?: number;
  mirror?: boolean;
}

/**
 * A plait: two or three strands winding round one guide curve with a phase each, so each lobe
 * of one strand lies over the next; each strand is a lens-section tube that narrows to the tie,
 * and a tuft leaves the tie. The strands overlap, so the union makes one piece.
 */
export function plaitPieces(
  g: Ground,
  p: PlaitPart,
  seed: number,
): { pieces: (Piece & { strip: number[] })[]; guide: Guide; tieAt: number } {
  const r = g.root(p.at);
  let dir = g.flowAt(p.at, p.flow ?? "down", r.normal);
  if (p.turn) dir = norm(rotate(dir, r.normal, p.turn));
  const k = p.strands ?? 3;
  const lobes = p.lobes ?? Math.max(3, Math.round(p.length / p.width));
  const W = p.width / 2;
  const segs = clamp(lobes * 4, 8, 40);
  const off = (t: number, q: V3) => g.under(q) + W * 0.75 * (1 - 0.3 * t);
  const start = add(r.at, scl(r.normal, off(0, r.at) * 0.6));
  const gd = guideCurve(
    g,
    start,
    dir,
    r.normal,
    {
      length: p.length,
      segments: segs,
      gravity: p.gravity ?? 0.9,
      stiff: p.stiff ?? 0.2,
    },
    off,
    seed,
  );
  const out: (Piece & { strip: number[] })[] = [];
  const n = gd.pts.length;
  for (let s = 0; s < k; s++) {
    const pts: V3[] = [];
    for (let i = 0; i < n; i++) {
      const tan = norm(
        sub(gd.pts[Math.min(n - 1, i + 1)], gd.pts[Math.max(0, i - 1)]),
      );
      const b = norm(cross(tan, gd.outs[i]));
      const nn = norm(cross(b, tan));
      const th = (2 * Math.PI * lobes * gd.t[i]) / 1 + (2 * Math.PI * s) / k;
      const narrow = 1 - 0.35 * gd.t[i];
      // across: the strand swings side to side; out: over at one crossing, under at the next
      const x = Math.sin(th) * W * 0.55 * narrow;
      const y = Math.sin(2 * th) * W * 0.22 * narrow;
      pts.push(add(gd.pts[i], add(scl(b, x), scl(nn, y))));
    }
    const sg: Guide = { pts, outs: gd.outs, t: gd.t };
    const prof = (t: number) => ({
      w: W * 0.5 * (1 - 0.35 * t),
      h: W * 0.62 * (1 - 0.35 * t),
    });
    out.push(ridgeTube(sg, prof, 1, false, s * 8));
  }
  // the tuft past the tie
  const tuft = p.tuft ?? 0.04;
  if (tuft > 0) {
    const e = gd.pts[n - 1];
    const d = norm(sub(e, gd.pts[n - 2]));
    const tg = guideCurve(
      g,
      add(e, scl(d, -W * 0.3)),
      d,
      gd.outs[n - 1],
      {
        length: tuft,
        segments: 3,
        gravity: p.gravity ?? 0.9,
        stiff: 0.6,
        t0: 0.9,
        t1: 1,
      },
      (_t, q) => off(1, q) * 0.9,
      seed + 3,
    );
    out.push(
      ridgeTube(
        tg,
        (t) => ({
          w: W * 0.55 * (1 - 0.7 * smooth(0.9, 1, t)) + W * 0.1,
          h: W * 0.4,
        }),
        2,
        true,
        40,
      ),
    );
  }
  return { pieces: out, guide: gd, tieAt: 1 };
}

/** The clumps of a row, each its own clump (seeded jitter of length, width and turn). */
export function clumpsOf(p: ClumpsPart, seed: number): ClumpPart[] {
  const out: ClumpPart[] = [];
  const j = p.jitter ?? 0.15;
  for (let i = 0; i < p.count; i++) {
    const s = p.count === 1 ? 0.5 : i / (p.count - 1);
    const r1 = hash01(seed, i, 21) * 2 - 1,
      r2 = hash01(seed, i, 22) * 2 - 1,
      r3 = hash01(seed, i, 23) * 2 - 1;
    const { from, to, count, jitter, ...rest } = p;
    void count;
    void jitter;
    const lerpAt = (a: number | string, b: number | string) =>
      typeof a === "number" && typeof b === "number" ? a + (b - a) * s : a;
    out.push({
      ...rest,
      part: "clump",
      at: [
        (from[0] as number) + ((to[0] as number) - (from[0] as number)) * s,
        lerpAt(from[1], to[1]),
      ] as ClumpAt,
      length: p.length * (1 + j * r1),
      width: p.width * (1 + j * 0.5 * r2),
      turn: (p.turn ?? 0) + j * 25 * r3,
      mirror: false,
    });
  }
  return out;
}

/** The ground of the scalp: roots and flows on the scalp frame, the cap under the clumps. */
export function scalpGround(
  fr: ScalpFrame,
  capT: (u: number, v: number) => number,
): Ground {
  return {
    root(at) {
      const h = fr.point(at[0], at[1] as number);
      return { at: h.at, normal: h.normal };
    },
    flowAt(at, flow, n) {
      return tangentFlow(fr, flow, at[0], at[1] as number, n);
    },
    under(q) {
      const [u, v] = fr.uvOf(q);
      return capT(u, v);
    },
    onScalp(q) {
      return fr.uvOf(q)[1] <= 0.98;
    },
    closest: fr.closest,
    clear(q) {
      const e = fr.marks.earTop;
      let r = 0;
      for (const sx of [1, -1]) {
        const c: V3 = [e[0] * sx, e[1] - 0.022, e[2]];
        r = Math.max(
          r,
          EAR_ROOM * (1 - smooth(0.015, EAR_REACH, len(sub(q, c)))),
        );
      }
      return r;
    },
  };
}

/** The ground of the jaw: roots on the jaw frame; nothing lies under a beard clump but the patch. */
export function jawGround(
  jf: JawFrame,
  fr: ScalpFrame,
  under: (q: V3) => number,
): Ground {
  return {
    root(at) {
      const h = jf.point(at[0], jf.level(at[1]));
      return { at: h.at, normal: h.normal };
    },
    flowAt(at, flow, n) {
      const f = flow ?? "down";
      let d: V3;
      if (Array.isArray(f)) d = f as V3;
      else if (typeof f === "object") {
        const q = jf.point(f.to[0], jf.level(f.to[1])).at;
        d = sub(q, jf.point(at[0], jf.level(at[1])).at);
      } else if (f === "forward") d = [0, 0, 1];
      else if (f === "up") d = [0, 1, 0];
      else if (f === "side") d = [Math.sign(at[0]) || 1, 0, 0];
      else if (f === "back") d = [0, 0, -1];
      else d = [0, -1, 0];
      let t = along(norm(d), n);
      if (len(t) < 1e-6) t = along([0, -1, 0], n);
      return norm(t);
    },
    under,
    onScalp() {
      return false;
    },
    closest: fr.closest,
  };
}

/** Tangent direction of a stated flow at a scalp point. */
export function tangentFlow(
  fr: ScalpFrame,
  flow: ClumpFlow | undefined,
  u: number,
  v: number,
  n: V3,
): V3 {
  const f = flow ?? "out";
  let d: V3;
  if (Array.isArray(f)) d = f as V3;
  else if (typeof f === "object") {
    const q = fr.point(f.to[0], f.to[1] as number).at;
    d = sub(q, fr.point(u, v).at);
  } else if (f === "out" || f === "crown") {
    const a = fr.point(u, Math.max(0, v - 0.04)).at,
      b = fr.point(u, v + 0.04).at;
    d = sub(b, a);
    if (len(d) < 1e-6) d = [Math.sin(u * DEG), 0, Math.cos(u * DEG)];
    if (f === "crown") d = scl(d, -1);
  } else if (f === "back") d = [0, 0, -1];
  else if (f === "down") d = [0, -1, 0];
  else if (f === "forward") d = [0, 0, 1];
  else if (f === "up") d = [0, 1, 0];
  else d = [Math.sign(Math.sin(u * DEG)) || 1, 0, 0];
  let t = along(norm(d), n);
  if (len(t) < 1e-6) t = along([0, -1, 0], n);
  return norm(t);
}
