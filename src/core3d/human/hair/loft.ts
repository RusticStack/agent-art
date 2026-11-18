// Hair clumps for physics: a loft is one clump as its own closed piece, a six-corner lens swept
// along a guide curve (flow.ts), with a ring at every joint and every bone middle of its own short
// chain of hair bones. Its first 20 mm lie inside the cap (the head carries them); the chain starts
// where it leaves the cap. Rings never shear: every corner of a ring shares the same bones
// (ring-rigid weights), so the section keeps its shape however the chain swings. Nothing is united
// with the cap or the body; pieces overlap. The tip closes on a short chisel edge, never a point.
import type { ClumpAt, ClumpFlow, Ground } from "./flow.ts";
import { guideCurve } from "./flow.ts";
import { outward, type Piece } from "./parts.ts";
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
  DEG,
} from "./vec.ts";

/** A row of lofts (clumps on chains) from `from` to `to` on the scalp; mirrored unless on the midline. */
export interface LoftsPart {
  part: "lofts";
  from: [number, number];
  to: [number, number];
  count: number;
  flow?: ClumpFlow;
  /** Degrees about the surface normal from the flow (mirrored on the other side). */
  turn?: number;
  /** Free length past the cap, metres: one value or [at from, at to]. */
  length: number | [number, number];
  /** Width of each clump, metres (45 to 80 mm for long hair). */
  width: number;
  /** Thickness, metres (default 0.3 of the width, at least 6 mm). */
  thick?: number;
  gravity?: number;
  stiff?: number;
  /** Overlap order: each layer rides LOFT_LAYER further out. */
  layer?: number;
  /**
   * true (default): each clump hangs on its own chain of hair bones; false: the clumps follow
   * the two nearest chained clumps (an inner layer).
   */
  chains?: boolean;
  /** Bones per chain (default one per 60 mm of free length, 2 to 6). */
  bones?: number;
  /** Sideways wave, metres. */
  wave?: number;
  mirror?: boolean;
}

/** One loft resolved from a row. */
export interface Loft {
  at: [number, number];
  flow?: ClumpFlow;
  turn: number;
  length: number;
  width: number;
  thick: number;
  gravity: number;
  stiff: number;
  layer: number;
  chained: boolean;
  bones: number;
  wave?: number;
}

/** Room between layers, metres. */
export const LOFT_LAYER = 0.004;
/** Length of a loft inside the cap before its chain starts, metres. */
export const LOFT_ROOT = 0.02;
/** Corners of the lens section (across, out), unit half sizes. */
const LENS: [number, number][] = [
  [-1, 0],
  [-0.5, -1],
  [0.5, -1],
  [1, 0],
  [0.5, 1],
  [-0.5, 1],
];
/** Largest twist of the section from ring to ring, degrees. */
export const LOFT_TWIST = 15;

/** The lofts of a row, evenly spaced from `from` to `to`. */
export function loftsOf(p: LoftsPart): Loft[] {
  const n = Math.max(1, Math.round(p.count));
  const Ls = Array.isArray(p.length) ? p.length : [p.length, p.length];
  return Array.from({ length: n }, (_, i) => {
    const x = n === 1 ? 0.5 : i / (n - 1);
    const length = Ls[0] + (Ls[1] - Ls[0]) * x;
    const thick = Math.max(0.006, p.thick ?? p.width * 0.3);
    return {
      at: [
        p.from[0] + (p.to[0] - p.from[0]) * x,
        p.from[1] + (p.to[1] - p.from[1]) * x,
      ] as [number, number],
      flow: p.flow,
      turn: p.turn ?? 0,
      length,
      width: p.width,
      thick,
      gravity: p.gravity ?? 0.5,
      stiff: p.stiff ?? 0.3,
      layer: p.layer ?? 0,
      chained: p.chains !== false,
      bones: p.bones ?? clamp(Math.round(length / 0.06), 2, 6),
      ...(p.wave ? { wave: p.wave } : {}),
    };
  });
}

/** Width and thickness of a loft's section at share s of its free length (s < 0: in the cap). */
export function loftSection(
  c: Loft,
  s: number,
  capT: number,
): { w: number; h: number } {
  if (s < 0)
    return {
      w: c.width * 0.8,
      h: Math.min(c.thick * 0.6, capT * 0.6 + 0.0005),
    };
  const k = s <= 0.55 ? 1 - 0.1 * (s / 0.55) : 0.9 - 0.55 * ((s - 0.55) / 0.45);
  const w = Math.max(0.012, c.width * k);
  // the tip: a chisel (the thickness runs down to a short edge)
  const h = Math.max(
    0.0015,
    c.thick * (w / c.width) * (1 - 0.8 * smooth(0.8, 1, s)),
  );
  return { w, h };
}

export interface LoftResult {
  piece: Piece;
  /** Ring centres: [0] inside the cap, [1] where the chain starts, then joint, middle, joint ... */
  rings: V3[];
  /** Per ring: position in bone units along the chain (-1 inside the cap, 0 the chain start). */
  ringX: number[];
  /** Per vertex: its ring's position in bone units. */
  vertX: number[];
  /** The chain's joints (start, then the tail of each bone). */
  joints: V3[];
  /** Half thickness at each joint after the start (collision radius), metres. */
  radius: number[];
}

/**
 * One loft as a closed piece on the scalp ground. `capT(q)` is the cap's thickness under a point.
 */
export function loftPiece(
  g: Ground,
  c: Loft,
  capT: (q: V3) => number,
  seed: number,
): LoftResult {
  const n = c.bones;
  const total = c.length + LOFT_ROOT;
  const r = g.root(c.at as ClumpAt);
  let dir = g.flowAt(c.at as ClumpAt, c.flow, r.normal);
  if (c.turn) dir = norm(rotate(dir, r.normal, c.turn));
  // the centre line: half way up the cap at the root, rising over LOFT_ROOT to ride on it
  const off = (t: number, q: V3) => {
    const a = t * total;
    const s = (a - LOFT_ROOT) / c.length;
    const h = loftSection(c, Math.max(0, s), capT(q)).h;
    const under = capT(q);
    const rise = smooth(0, LOFT_ROOT * 1.5, a);
    return (
      under * 0.45 +
      rise * (under * 0.55 + h * 0.5 + 0.0015 + c.layer * LOFT_LAYER) +
      (g.clear?.(q) ?? 0) * rise
    );
  };
  const S = Math.max(8, 4 * n + 4);
  const start = add(r.at, scl(r.normal, off(0, r.at)));
  const gd = guideCurve(
    g,
    start,
    dir,
    r.normal,
    {
      length: total,
      segments: S,
      gravity: c.gravity,
      stiff: c.stiff,
      wave: c.wave,
    },
    off,
    seed,
  );
  // resample by arc length: the root ring, then 2n + 1 rings over the free length
  const arc = [0];
  for (let i = 1; i < gd.pts.length; i++)
    arc.push(arc[i - 1] + dist(gd.pts[i], gd.pts[i - 1]));
  const A = arc[arc.length - 1];
  const at = (a: number): { p: V3; o: V3 } => {
    const x = clamp(a, 0, A);
    let i = 1;
    while (i < arc.length - 1 && arc[i] < x) i++;
    const f = (x - arc[i - 1]) / (arc[i] - arc[i - 1] || 1);
    return {
      p: add(gd.pts[i - 1], scl(sub(gd.pts[i], gd.pts[i - 1]), f)),
      o: norm(add(scl(gd.outs[i - 1], 1 - f), scl(gd.outs[i], f))),
    };
  };
  const free = A - LOFT_ROOT * (A / total);
  const a0 = A - free;
  const ringA = [
    0,
    ...Array.from({ length: 2 * n + 1 }, (_, i) => a0 + (free * i) / (2 * n)),
  ];
  const ringX = [-1, ...Array.from({ length: 2 * n + 1 }, (_, i) => i / 2)];
  const rings = ringA.map((a) => at(a).p);
  const outs = ringA.map((a) => at(a).o);
  const R = rings.length;
  const shrink = new Array<number>(R).fill(1);
  const sections = rings.map((q, i) =>
    loftSection(c, ringX[i] < 0 ? -1 : ringX[i] / n, capT(q)),
  );
  let P: number[] = [];
  // no self-crossing by construction: each ring lies wholly ahead of the one before it and
  // behind the one after it; where a tight bend breaks that, the centre line is smoothed there
  // and, failing that, the section narrows
  for (let pass = 0; pass < 24; pass++) {
    const { corners, T, N } = ringCorners(rings, outs, sections, shrink);
    // nothing in the body: a ring with a corner (or a point half way to the next ring, where a
    // straight face spans a rounded shoulder) nearer the skin than 1 mm moves out whole
    let moved = false;
    corners.forEach((ring, i) => {
      let need = 0;
      let dir: V3 = [0, 0, 0];
      // the corners, the middles of the ring's edges, and points toward the rings beside it
      const probe = [...ring];
      ring.forEach((q, k) =>
        probe.push(scl(add(q, ring[(k + 1) % ring.length]), 0.5)),
      );
      for (const j of [i - 1, i + 1])
        if (j >= 0 && j < R)
          ring.forEach((q, k) => {
            const o = corners[j][k];
            const o2 = corners[j][(k + 1) % ring.length];
            probe.push(scl(add(q, o), 0.5));
            probe.push(add(scl(q, 0.75), scl(o, 0.25)));
            probe.push(
              scl(add(add(q, ring[(k + 1) % ring.length]), add(o, o2)), 0.25),
            );
          });
      for (const q of probe) {
        const near = g.closest(q);
        if (near.d < 0.003) {
          need = Math.max(need, 0.003 - near.d);
          dir = add(dir, near.out);
        }
      }
      // out along the ring's own normal (the side facing away from the body)
      if (need > 1e-5 && len(dir) > 1e-9) {
        const nd = dot(N[i], norm(dir)) > 0.2 ? N[i] : norm(dir);
        rings[i] = add(rings[i], scl(nd, need + 0.0003));
        moved = true;
      }
    });
    if (moved && pass < 20) continue;
    const bad = new Set<number>();
    for (let i = 0; i + 1 < R; i++) {
      for (let k = 0; k < LENS.length; k++) {
        if (dot(sub(corners[i + 1][k], rings[i]), T[i]) <= 0.003) bad.add(i);
        if (dot(sub(corners[i][k], rings[i + 1]), T[i + 1]) >= -0.003)
          bad.add(i);
      }
    }
    P = corners.flat().flat();
    if (!bad.size) break;
    for (const i of bad)
      for (const j of [i, i + 1]) {
        if (j < 2 || j >= R - 1) {
          shrink[j] *= 0.85;
          continue;
        }
        if (pass < 4) {
          let q = add(
            scl(rings[j], 0.5),
            scl(add(rings[j - 1], rings[j + 1]), 0.25),
          );
          const near = g.closest(q);
          if (near.d < sections[j].h / 2 + 0.001)
            q = add(near.at, scl(near.out, sections[j].h / 2 + 0.001));
          rings[j] = q;
        } else shrink[j] *= 0.85;
      }
  }
  const vertX: number[] = [];
  const radius: number[] = [];
  for (let i = 0; i < R; i++) {
    for (let k = 0; k < LENS.length; k++) vertX.push(ringX[i]);
    if (ringX[i] > 0 && Number.isInteger(ringX[i]))
      radius.push((sections[i].h * shrink[i]) / 2 + 0.001);
  }
  const K = LENS.length;
  const tris: number[] = [];
  const along: number[] = [];
  for (let i = 0; i + 1 < R; i++) {
    const t = Math.max(0, (ringX[i] + ringX[i + 1]) / 2 / n);
    for (let k = 0; k < K; k++) {
      const a = i * K + k,
        b = i * K + ((k + 1) % K),
        c2 = (i + 1) * K + ((k + 1) % K),
        d = (i + 1) * K + k;
      // the diagonal that leaves the flatter pair (a twisted quad never folds onto itself)
      const V = (x: number): V3 => [P[x * 3], P[x * 3 + 1], P[x * 3 + 2]];
      const nrm = (x: number, y: number, z: number) =>
        norm(cross(sub(V(y), V(x)), sub(V(z), V(x))));
      const s1 = dot(nrm(a, b, c2), nrm(a, c2, d));
      const s2 = dot(nrm(a, b, d), nrm(b, c2, d));
      if (s1 >= s2) tris.push(a, b, c2, a, c2, d);
      else tris.push(a, b, d, b, c2, d);
      along.push(t, t);
    }
  }
  // the ends: the root lies in the cap; the tip closes on its chisel edge
  for (const [i, t] of [
    [0, 0],
    [R - 1, 1],
  ] as const) {
    const o = i * K;
    const flip = i === 0;
    for (const [a, b, c2] of [
      [0, 1, 5],
      [1, 2, 5],
      [2, 4, 5],
      [2, 3, 4],
    ]) {
      if (flip) tris.push(o + a, o + c2, o + b);
      else tris.push(o + a, o + b, o + c2);
      along.push(t);
    }
  }
  const piece = outward({ positions: P, triangles: tris, along });
  return {
    piece,
    rings,
    ringX,
    vertX,
    joints: rings.filter((_, i) => ringX[i] >= 0 && Number.isInteger(ringX[i])),
    radius,
  };
}

/**
 * The lens corners of every ring: the tangent, then the out direction turned from the last ring
 * by at most LOFT_TWIST degrees (no twist round the curve).
 */
function ringCorners(
  rings: V3[],
  outs: V3[],
  sections: { w: number; h: number }[],
  shrink: number[],
): { corners: V3[][]; T: V3[]; N: V3[] } {
  const R = rings.length;
  const T: V3[] = rings.map((_, i) =>
    norm(sub(rings[Math.min(R - 1, i + 1)], rings[Math.max(0, i - 1)])),
  );
  const N: V3[] = [];
  for (let i = 0; i < R; i++) {
    let want = sub(outs[i], scl(T[i], dot(outs[i], T[i])));
    if (len(want) < 1e-6) want = N[i - 1] ?? [0, 1, 0];
    want = norm(want);
    if (i > 0) {
      let prev = sub(N[i - 1], scl(T[i], dot(N[i - 1], T[i])));
      prev = len(prev) < 1e-6 ? want : norm(prev);
      const ang = Math.acos(clamp(dot(prev, want), -1, 1));
      const lim = LOFT_TWIST * DEG;
      if (ang > lim) {
        const ax = norm(cross(prev, want));
        want = len(ax) > 1e-9 ? norm(rotate(prev, ax, lim / DEG)) : prev;
      }
    }
    N.push(want);
  }
  const corners = rings.map((q, i) => {
    const B = norm(cross(T[i], N[i]));
    const w = sections[i].w * shrink[i],
      h = sections[i].h * shrink[i];
    return LENS.map(([x, y]) =>
      add(q, add(scl(B, (x * w) / 2), scl(N[i], (y * h) / 2))),
    );
  });
  return { corners, T, N };
}

/**
 * Ring-rigid shares in bone units: at x (0 the chain start, n the tip) the ring's bones and their
 * shares; bone -1 is the head. A joint ring is half each neighbour, a middle ring all its bone.
 */
export function ringShares(x: number, n: number): [number, number][] {
  if (x < 0) return [[-1, 1]];
  const xx = Math.min(x, n);
  const k = Math.min(n - 1, Math.floor(xx));
  const t = xx - k; // 0 at the joint, 0.5 the middle, 1 the next joint
  if (k === n - 1 && t >= 0.5) return [[k, 1]];
  if (t < 0.5) {
    const own = 0.5 + t;
    return [
      [k, own],
      [k - 1, 1 - own],
    ].filter(([, w]) => w > 1e-9) as [number, number][];
  }
  const own = 1.5 - t;
  return [
    [k, own],
    [k + 1, 1 - own],
  ].filter(([, w]) => w > 1e-9) as [number, number][];
}
