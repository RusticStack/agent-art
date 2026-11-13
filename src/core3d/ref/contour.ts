// Contours near a rough outline, and following one of them.
//
// Each stretch between two rough points is a "side": a straight line, extended a little past
// both points. Across a side, at every pixel along it, edge strength is read along the side's
// normal (a profile). Edges show as peaks in the profile. Peaks are linked along the side by
// continuity of offset only, never by strength, so a contour keeps its identity where a
// neighbouring contour is stronger. Pieces on consecutive sides are joined where they meet in the
// picture (within 2 px), which handles corners whatever the rough point's error. Each chain of
// pieces is a candidate contour for the whole outline. Following a chosen candidate is a dynamic
// program inside a narrow band around it, side by side, so it cannot jump to a neighbour a few
// pixels away.
import { gradAt, type Gradient } from "./edges.ts";
import { liveWire } from "./livewire.ts";

export type Pt = [number, number];

export type Side = {
  /** Sample positions on the side's line, one pixel apart, from -ext0 to length + ext1. */
  pts: Pt[];
  /** Distance along the side of each sample (0 at the side's first rough point). */
  t: number[];
  length: number;
  normal: Pt;
  /** Profile values, row per sample, `m` offsets from -radius to radius in steps of `step`. */
  prof: Float32Array;
  m: number;
};

export type Ribbon = {
  G: Gradient;
  closed: boolean;
  rough: Pt[];
  sides: Side[];
  radius: number;
  step: number;
  ext: number;
};

export type Candidate = {
  /** Offset along the side's normal per sample, per side (null where the contour was not seen on that side). */
  offsets: (Float32Array | null)[];
  /** The contour as one path in picture pixels. */
  pts: Pt[];
  /** Share of the outline's length where the contour was seen (0..1). */
  coverage: number;
  /** Mean edge strength where seen (grey levels per px). */
  strength: number;
  /** Median offset from the rough outline (px; positive is left of the direction of travel on screen, open or closed). */
  median: number;
  /** Per side, per sample: 1 where the edge was seen, 0 where the contour is only a straight bridge. */
  seen: (Uint8Array | null)[];
  /** Per point of `pts`: 1 where seen, 0 where bridged. */
  ptsSeen: Uint8Array;
  /** Where the candidate comes from: the picture's edges, or a mask given from outside. */
  source: "edge" | "mask";
};

export type Followed = {
  pts: Pt[];
  closed: boolean;
  /** Per point: 1 where the followed edge was seen, 0 on a bridge. */
  seen: Uint8Array;
  /** Per point: the side it belongs to (-1 on a corner join). */
  side: Int16Array;
  /** Places where the follow changes from one edge to another within a side (offset step over 1 px). */
  steps: { at: Pt; side: number; by: number }[];
};

function median(a: ArrayLike<number>): number {
  const s = Array.from(a).sort((x, y) => x - y);
  return s.length ? s[s.length >> 1] : 0;
}

/** Build the sides of a rough outline and read the edge profile across each. */
export function buildRibbon(
  G: Gradient,
  rough: Pt[],
  closed: boolean,
  radius = 8,
  step = 0.25,
): Ribbon {
  if (rough.length < 2) throw new Error("need at least 2 points");
  // One rule, open or closed: the normal points left of the direction of travel on screen.
  const sgn = 1;
  const ext = Math.ceil(radius + 2);
  const m = Math.round((2 * radius) / step) + 1;
  const nseg = closed ? rough.length : rough.length - 1;
  const sides: Side[] = [];
  for (let s = 0; s < nseg; s++) {
    const a = rough[s];
    const b = rough[(s + 1) % rough.length];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 1e-6)
      throw new Error(`points ${s} and ${(s + 1) % rough.length} are the same`);
    const tx = (b[0] - a[0]) / L;
    const ty = (b[1] - a[1]) / L;
    const normal: Pt = [sgn * ty, -sgn * tx];
    const e0 = !closed && s === 0 ? 0 : Math.min(ext, L);
    const e1 = !closed && s === nseg - 1 ? 0 : Math.min(ext, L);
    const k0 = -Math.round(e0);
    const k1 = Math.round(L + e1);
    const pts: Pt[] = [];
    const t: number[] = [];
    for (let k = k0; k <= k1; k++) {
      const tt = Math.min(k, L + e1);
      t.push(tt);
      pts.push([a[0] + tx * tt, a[1] + ty * tt]);
    }
    const prof = new Float32Array(pts.length * m);
    for (let i = 0; i < pts.length; i++)
      for (let k = 0; k < m; k++) {
        const d = -radius + k * step;
        const [gx, gy] = gradAt(
          G,
          pts[i][0] + normal[0] * d,
          pts[i][1] + normal[1] * d,
        );
        prof[i * m + k] = Math.abs(gx * normal[0] + gy * normal[1]);
      }
    sides.push({ pts, t, length: L, normal, prof, m });
  }
  return { G, closed, rough, sides, radius, step, ext };
}

function profAt(R: Ribbon, S: Side, i: number, d: number): number {
  const k = (d + R.radius) / R.step;
  if (k <= 0 || k >= S.m - 1) return 0;
  const k0 = Math.floor(k);
  const f = k - k0;
  return S.prof[i * S.m + k0] * (1 - f) + S.prof[i * S.m + k0 + 1] * f;
}

/**
 * Sub-pixel edge position near offset d: centroid of the profile above half its height within
 * +-1 px, taken twice. A step edge gives a flat-topped peak after interpolation; this finds its middle.
 */
function centroid(R: Ribbon, S: Side, i: number, d: number): number {
  const d1 = centroidOnce(R, S, i, d);
  return centroidOnce(R, S, i, Math.abs(d1 - d) < 0.75 ? d1 : d);
}

function centroidOnce(R: Ribbon, S: Side, i: number, d: number): number {
  const st = 0.25;
  const vals: number[] = [];
  for (let q = -4; q <= 4; q++) vals.push(profAt(R, S, i, d + q * st));
  const base = Math.min(...vals);
  const top = Math.max(...vals);
  const cut = base + 0.5 * (top - base);
  let sw = 0;
  let sd = 0;
  for (let q = -4; q <= 4; q++) {
    const w = vals[q + 4] - cut;
    if (w > 0) {
      sw += w;
      sd += w * q * st;
    }
  }
  return sw > 0 ? d + sd / sw : d;
}

type Track = { side: number; idx: number[]; d: number[]; v: number[] };

function at(S: Side, i: number, d: number): Pt {
  return [S.pts[i][0] + S.normal[0] * d, S.pts[i][1] + S.normal[1] * d];
}

function sideTracks(R: Ribbon, s: number, thr: number): Track[] {
  const S = R.sides[s];
  const n = S.pts.length;
  const { m, prof } = S;
  const peaks: { d: number; v: number }[][] = [];
  for (let i = 0; i < n; i++) {
    const row: { d: number; v: number }[] = [];
    for (let k = 1; k < m - 1; k++) {
      const v = prof[i * m + k];
      if (v < thr) continue;
      let ok = true;
      for (let q = -2; q <= 2 && ok; q++) {
        if (q === 0 || k + q < 0 || k + q >= m) continue;
        const u = prof[i * m + k + q];
        if (u > v || (u === v && q < 0)) ok = false;
      }
      if (ok) row.push({ d: centroid(R, S, i, -R.radius + k * R.step), v });
    }
    peaks.push(row);
  }
  const maxStep = 1.0;
  const gap = 6;
  const tracks: Track[] = [];
  let active: Track[] = [];
  for (let i = 0; i < n; i++) {
    const row = peaks[i];
    const pairs: { t: Track; p: number; cost: number }[] = [];
    for (const t of active) {
      const lim = maxStep * (i - t.idx[t.idx.length - 1]);
      for (let p = 0; p < row.length; p++) {
        const c = Math.abs(row[p].d - t.d[t.d.length - 1]);
        if (c <= lim) pairs.push({ t, p, cost: c });
      }
    }
    pairs.sort((a, b) => a.cost - b.cost);
    const usedT = new Set<Track>();
    const usedP = new Set<number>();
    for (const q of pairs) {
      if (usedT.has(q.t) || usedP.has(q.p)) continue;
      usedT.add(q.t);
      usedP.add(q.p);
      q.t.idx.push(i);
      q.t.d.push(row[q.p].d);
      q.t.v.push(row[q.p].v);
    }
    for (let p = 0; p < row.length; p++)
      if (!usedP.has(p)) {
        const t: Track = { side: s, idx: [i], d: [row[p].d], v: [row[p].v] };
        tracks.push(t);
        active.push(t);
      }
    active = active.filter((t) => i - t.idx[t.idx.length - 1] < gap);
  }
  // Join pieces of the same contour along the side across longer gaps.
  let list = tracks
    .filter((t) => t.idx.length >= 5)
    .sort((a, b) => a.idx[0] - b.idx[0]);
  for (;;) {
    let best: { a: Track; b: Track; cost: number } | null = null;
    for (const a of list)
      for (const b of list) {
        if (a === b) continue;
        const g = b.idx[0] - a.idx[a.idx.length - 1];
        if (g <= 0 || g > 30) continue;
        const cost = Math.abs(median(b.d.slice(0, 4)) - median(a.d.slice(-4)));
        if (cost <= 1 + 0.05 * g && (!best || cost < best.cost))
          best = { a, b, cost };
      }
    if (!best) break;
    const { a, b } = best;
    a.idx.push(...b.idx);
    a.d.push(...b.d);
    a.v.push(...b.v);
    list = list.filter((t) => t !== b);
  }
  // Keep pieces that run along a fair part of the side (or 12 px on a long side).
  const core = Math.max(1, S.length);
  return list.filter(
    (t) => t.idx.length >= Math.min(12, 0.35 * core) && t.idx.length >= 4,
  );
}

/** Index range of a side's own stretch, kept clear of the corners by 2 px (corners are joined by a live-wire). */
function coreRange(R: Ribbon, s: number): [number, number] {
  const S = R.sides[s];
  const open0 = !R.closed && s === 0;
  const open1 = !R.closed && s === R.sides.length - 1;
  const lo = open0 ? 0 : Math.min(2, S.length / 2);
  const hi = open1 ? S.length : Math.max(S.length - 2, S.length / 2);
  let i0 = S.t.findIndex((t) => t >= lo - 1e-9);
  let i1 = S.t.length - 1;
  while (i1 > 0 && S.t[i1] > hi + 1e-9) i1--;
  if (i0 < 0) i0 = 0;
  if (i1 < i0) i1 = i0;
  return [i0, i1];
}

/** Live-wire cost of joining the end of piece a to the start of piece b around their corner. */
function junction(R: Ribbon, a: Track, b: Track): number {
  const SA = R.sides[a.side];
  const SB = R.sides[b.side];
  const [, ea] = coreRange(R, a.side);
  const [sb] = coreRange(R, b.side);
  const reach = R.ext + 10;
  let pa = -1;
  for (let p = 0; p < a.idx.length; p++)
    if (a.idx[p] <= ea && SA.t[a.idx[p]] >= SA.length - reach) pa = p;
  let qb = -1;
  for (let q = b.idx.length - 1; q >= 0; q--)
    if (b.idx[q] >= sb && SB.t[b.idx[q]] <= reach) qb = q;
  if (pa < 0 || qb < 0) return Infinity;
  const A = at(SA, a.idx[pa], a.d[pa]);
  const B = at(SB, b.idx[qb], b.d[qb]);
  if (Math.hypot(A[0] - B[0], A[1] - B[1]) > 2 * reach) return Infinity;
  const v = Math.min(
    a.v.reduce((s, x) => s + x, 0) / a.v.length,
    b.v.reduce((s, x) => s + x, 0) / b.v.length,
  );
  const w = liveWire(R.G, A, B, v);
  return w.gapCost + 0.1 * w.meanCost;
}

function fillOffsets(n: number, idx: number[], d: number[]): Float32Array {
  const o = new Float32Array(n);
  let p = 0;
  for (let i = 0; i < n; i++) {
    while (p < idx.length - 1 && idx[p + 1] <= i) p++;
    if (i <= idx[0]) o[i] = d[0];
    else if (i >= idx[idx.length - 1]) o[i] = d[d.length - 1];
    else {
      const f = (i - idx[p]) / (idx[p + 1] - idx[p]);
      o[i] = d[p] + (d[p + 1] - d[p]) * f;
    }
  }
  return o;
}

/** Offsets on side S of the straight line from point A to point B (for a side the contour was not seen on). */
function bridgeOffsets(S: Side, A: Pt, B: Pt): Float32Array {
  const o = new Float32Array(S.pts.length);
  for (let i = 0; i < S.pts.length; i++) {
    const f = S.pts.length > 1 ? i / (S.pts.length - 1) : 0;
    const q: Pt = [A[0] + (B[0] - A[0]) * f, A[1] + (B[1] - A[1]) * f];
    o[i] =
      (q[0] - S.pts[i][0]) * S.normal[0] + (q[1] - S.pts[i][1]) * S.normal[1];
  }
  return o;
}

/**
 * Join per-side point lists into one path: each side's own stretch, and between sides a live-wire
 * path along the edge of the given strength (so a corner, sharp or round, follows the picture).
 */
export function joinSides(
  R: Ribbon,
  per: Pt[][],
  strength: number | number[],
  seen?: (Uint8Array | null)[],
): { pts: Pt[]; seen: Uint8Array; side: Int16Array } {
  const str = (s: number) =>
    typeof strength === "number" ? strength : strength[s];
  const u = usedSides(R);
  const nu = u.length;
  const range = u.map((s) => coreRange(R, s));
  const wires: Pt[][] = u.map(() => []);
  const wireOk: boolean[] = u.map(() => true);
  // Sharp corners: where the two sides' paths, run on past their rough points, cross each other,
  // cut both there. Otherwise join the two stretches with a live-wire.
  for (let k = 0; k < (R.closed ? nu : nu - 1); k++) {
    const s = u[k];
    const n = u[(k + 1) % nu];
    const SA = R.sides[s];
    const SB = R.sides[n];
    const A = per[s];
    const B = per[n];
    let best = Infinity;
    let ia = -1;
    let jb = -1;
    for (let i = 0; i < A.length; i++) {
      if (SA.t[i] < SA.length - R.ext - 4) continue;
      for (let j = 0; j < B.length; j++) {
        if (SB.t[j] > R.ext + 4) break;
        const d = Math.hypot(A[i][0] - B[j][0], A[i][1] - B[j][1]);
        if (d < best) {
          best = d;
          ia = i;
          jb = j;
        }
      }
    }
    // Only a corner where both paths run straight on to the crossing (a round corner bends away
    // from both straight runs and is left to the live-wire).
    const straight = (
      P: Pt[],
      a: number,
      b: number,
      c: number,
      d: number,
    ): boolean => {
      // line through P[a..b], every point of P[c..d] within 0.7 px of it
      if (b - a < 3) return false;
      let mx = 0;
      let my = 0;
      for (let i = a; i <= b; i++) {
        mx += P[i][0];
        my += P[i][1];
      }
      mx /= b - a + 1;
      my /= b - a + 1;
      const dx = P[b][0] - P[a][0];
      const dy = P[b][1] - P[a][1];
      const l = Math.hypot(dx, dy) || 1;
      for (let i = Math.min(c, d); i <= Math.max(c, d); i++)
        if (Math.abs(((P[i][0] - mx) * dy - (P[i][1] - my) * dx) / l) > 0.7)
          return false;
      return true;
    };
    const ea = range[k][1];
    const sb = range[(k + 1) % nu][0];
    const okA =
      ia >= 0 && straight(A, Math.max(range[k][0], ea - 15), ea, ea, ia);
    const okB =
      jb >= 0 &&
      straight(B, sb, Math.min(range[(k + 1) % nu][1], sb + 15), jb, sb);
    if (
      best <= 0.8 &&
      okA &&
      okB &&
      ia >= range[k][0] &&
      jb <= range[(k + 1) % nu][1]
    ) {
      range[k][1] = ia;
      range[(k + 1) % nu][0] = jb + 1;
    } else {
      const w = liveWire(
        R.G,
        A[range[k][1]],
        B[range[(k + 1) % nu][0]],
        Math.min(str(s), str(n)),
      );
      wires[k] = w.pts.slice(1, -1);
      wireOk[k] = w.gapCost <= 0.75;
    }
  }
  const out: Pt[] = [];
  const flags: number[] = [];
  const sideOf: number[] = [];
  const seenAt = (s: number, i: number) => (seen?.[s] ? seen[s][i] : 1);
  for (let k = 0; k < nu; k++) {
    const s = u[k];
    for (let i = range[k][0]; i <= range[k][1]; i++) {
      out.push(per[s][i]);
      flags.push(seenAt(s, i));
      sideOf.push(s);
    }
    const n = u[(k + 1) % nu];
    const ok =
      wireOk[k] &&
      seenAt(s, range[k][1]) === 1 &&
      seenAt(n, range[(k + 1) % nu][0]) === 1
        ? 1
        : 0;
    for (const p of wires[k]) {
      out.push(p);
      flags.push(ok);
      sideOf.push(-1);
    }
  }
  return {
    pts: out,
    seen: Uint8Array.from(flags),
    side: Int16Array.from(sideOf),
  };
}

/**
 * Sides that carry a contour piece. A side shorter than 12 px is only a corner hint: the corner
 * is crossed by the live-wire from the side before to the side after.
 */
export function usedSides(R: Ribbon): number[] {
  const ns = R.sides.length;
  const all = R.sides.map((_, s) => s);
  const u = all.filter(
    (s) => R.sides[s].length >= 12 || (!R.closed && (s === 0 || s === ns - 1)),
  );
  return u.length >= (R.closed ? 2 : 1) ? u : all;
}

/** Find the contours that run along the rough outline, ordered from the left of travel to the right. */
export function candidates(R: Ribbon, max = 8): Candidate[] {
  const maxes: number[] = [];
  for (const S of R.sides)
    for (let i = 0; i < S.pts.length; i++) {
      let b = 0;
      for (let k = 0; k < S.m; k++) b = Math.max(b, S.prof[i * S.m + k]);
      maxes.push(b);
    }
  const thr = Math.max(2, 0.15 * median(maxes));
  const used = usedSides(R);
  const per = R.sides.map((_, s) =>
    used.includes(s) ? sideTracks(R, s, thr) : [],
  );
  // Link pieces across each corner, closest pairs first, one to one.
  const next = new Map<Track, Track>();
  const prev = new Map<Track, Track>();
  // Link pieces across each corner: closest pairs first, one to one. A second, looser pass joins
  // Link pieces across each corner. Nested contours keep their order across a corner, so the
  // matching is order-preserving (pieces sorted by offset next to the corner): most links first,
  // then the lowest live-wire cost. A link needs a wire that stays on an edge (cost <= 0.75).
  const nu = R.closed ? used.length : used.length - 1;
  const offNear = (t: Track, fromEnd: boolean): number => {
    const S = R.sides[t.side];
    const [i0, i1] = coreRange(R, t.side);
    const ds: number[] = [];
    for (let p = 0; p < t.idx.length; p++) {
      const i = t.idx[p];
      if (i < i0 || i > i1) continue;
      const tt = S.t[i];
      if (fromEnd ? tt >= S.length - 20 : tt <= 20) ds.push(t.d[p]);
    }
    return ds.length ? median(ds) : median(t.d);
  };
  for (let k = 0; k < nu; k++) {
    const A = per[used[k]]
      .slice()
      .sort((x, y) => offNear(x, true) - offNear(y, true));
    const B = per[used[(k + 1) % used.length]]
      .slice()
      .sort((x, y) => offNear(x, false) - offNear(y, false));
    const D = A.map((a) =>
      B.map((b) => (a === b ? Infinity : junction(R, a, b))),
    );
    const na = A.length;
    const nb = B.length;
    const sc: number[][] = Array.from({ length: na + 1 }, () =>
      new Array<number>(nb + 1).fill(0),
    );
    for (let i = na - 1; i >= 0; i--)
      for (let j = nb - 1; j >= 0; j--) {
        let v = Math.max(sc[i + 1][j], sc[i][j + 1]);
        if (D[i][j] <= 0.75) v = Math.max(v, sc[i + 1][j + 1] + 10 - D[i][j]);
        sc[i][j] = v;
      }
    let i = 0;
    let j = 0;
    while (i < na && j < nb) {
      if (D[i][j] <= 0.75 && sc[i][j] === sc[i + 1][j + 1] + 10 - D[i][j]) {
        if (!next.has(A[i]) && !prev.has(B[j])) {
          next.set(A[i], B[j]);
          prev.set(B[j], A[i]);
        }
        i++;
        j++;
      } else if (sc[i][j] === sc[i + 1][j]) i++;
      else j++;
    }
  }
  // Chains of pieces.
  const seen = new Set<Track>();
  const chains: Track[][] = [];
  const all = per.flat();
  for (const t0 of all) {
    if (seen.has(t0)) continue;
    let head = t0;
    while (prev.has(head) && prev.get(head) !== t0)
      head = prev.get(head) as Track;
    const chain: Track[] = [];
    let t: Track | undefined = head;
    while (t && !seen.has(t)) {
      seen.add(t);
      chain.push(t);
      t = next.get(t);
    }
    chains.push(chain);
  }
  const total = used.reduce((s, k) => s + R.sides[k].length, 0);
  const out: Candidate[] = [];
  for (const chain of chains) {
    const bySide = new Map<number, Track>();
    for (const t of chain) bySide.set(t.side, t);
    let seenLen = 0;
    for (const t of chain) {
      const S = R.sides[t.side];
      seenLen += Math.min(S.length, t.idx.length);
    }
    const coverage = Math.min(1, seenLen / total);
    if (coverage < 0.5) continue;
    const offsets: (Float32Array | null)[] = R.sides.map((S, s) => {
      const t = bySide.get(s);
      return t ? fillOffsets(S.pts.length, t.idx, t.d) : null;
    });
    const seen: (Uint8Array | null)[] = R.sides.map((S, s) => {
      const t = bySide.get(s);
      const m = new Uint8Array(S.pts.length);
      if (!t) return m;
      // seen where a peak was found within 2 samples; longer gaps inside a piece are bridges
      for (const i of t.idx)
        for (let q = -2; q <= 2; q++)
          if (i + q >= 0 && i + q < m.length) m[i + q] = 1;
      return m;
    });
    fillMissing(R, offsets);
    const v = chain.flatMap((t) => t.v);
    const strength = v.reduce((a, b) => a + b, 0) / v.length;
    const j = joinSides(
      R,
      offsets.map((o, s) =>
        R.sides[s].pts.map((_, i) => at(R.sides[s], i, (o as Float32Array)[i])),
      ),
      strength,
      seen,
    );
    out.push({
      offsets,
      pts: j.pts,
      ptsSeen: j.seen,
      seen,
      coverage,
      strength,
      median: median(chain.flatMap((t) => t.d)),
      source: "edge",
    });
  }
  // Drop near duplicates (keep more coverage), keep those nearest the rough outline, order left to right.
  out.sort((a, b) => b.coverage - a.coverage);
  const keep: Candidate[] = [];
  for (const c of out) {
    if (keep.some((k) => pathDistance(c.pts, k.pts) < 1.2)) continue;
    keep.push(c);
  }
  keep.sort((a, b) => Math.abs(a.median) - Math.abs(b.median));
  return orderCandidates(keep.slice(0, max));
}

/** The one numbering rule: left of the direction of travel first, then to the right. */
export function orderCandidates(cs: Candidate[]): Candidate[] {
  return cs.sort((a, b) => b.median - a.median);
}

/** True when the rough points of a closed outline run clockwise on screen (y down). */
export function clockwise(rough: Pt[]): boolean {
  let area = 0;
  for (let i = 0; i < rough.length; i++) {
    const a = rough[i];
    const b = rough[(i + 1) % rough.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area > 0;
}

/** Sides where a contour was not seen get a straight bridge between its neighbours. */
function fillMissing(R: Ribbon, offsets: (Float32Array | null)[]): void {
  const ns = offsets.length;
  const known = (s: number) => offsets[((s % ns) + ns) % ns];
  for (let s = 0; s < ns; s++) {
    if (offsets[s]) continue;
    const S = R.sides[s];
    let A: Pt | null = null;
    let B: Pt | null = null;
    const endIdx = (P: Side) => {
      let e = P.t.length - 1;
      while (e > 0 && P.t[e] > P.length) e--;
      return e;
    };
    for (let k = 1; k < ns && !A; k++) {
      if (!R.closed && s - k < 0) break;
      const o = known(s - k);
      if (o) {
        const P = R.sides[(((s - k) % ns) + ns) % ns];
        const e = endIdx(P);
        A = at(P, e, o[e]);
      }
    }
    for (let k = 1; k < ns && !B; k++) {
      if (!R.closed && s + k >= ns) break;
      const o = known(s + k);
      if (o) {
        const P = R.sides[(s + k) % ns];
        const b0 = Math.max(
          0,
          P.t.findIndex((t) => t >= 0),
        );
        B = at(P, b0, o[b0]);
      }
    }
    if (!A && !B) offsets[s] = new Float32Array(S.pts.length);
    else offsets[s] = bridgeOffsets(S, A ?? (B as Pt), B ?? (A as Pt));
  }
}

/** Median distance from points of a to the nearest point of b (px). */
export function pathDistance(a: Pt[], b: Pt[]): number {
  const ds: number[] = [];
  for (let i = 0; i < a.length; i += 2) {
    let m = Infinity;
    for (const q of b)
      m = Math.min(m, (q[0] - a[i][0]) ** 2 + (q[1] - a[i][1]) ** 2);
    ds.push(Math.sqrt(m));
  }
  return median(ds);
}

/**
 * Follow a candidate: best edge within +-band px of it on every side, smooth in offset.
 * Give one candidate per side (an array as long as `R.sides`) to follow different contours on
 * different stretches; corners between them are joined by the live-wire. A candidate from a mask
 * carries its own ribbon (`maskRibbon`), whose profile is used on its sides.
 */
export function follow(
  R: Ribbon,
  choice: Candidate | Candidate[],
  band = 1.5,
  maskRibbon?: Ribbon,
): Followed {
  const used = usedSides(R);
  const pick = (s: number): Candidate =>
    Array.isArray(choice) ? choice[s] : choice;
  const steps: Followed["steps"] = [];
  const per: Pt[][] = R.sides.map((S0, s) => {
    if (!used.includes(s)) return [];
    const c = pick(s);
    const RR = c.source === "mask" && maskRibbon ? maskRibbon : R;
    const S = RR.sides[s] ?? S0;
    const off = c.offsets[s] as Float32Array;
    const n = S.pts.length;
    const st = 0.25;
    const NS = Math.round((2 * band) / st) + 1;
    const scale = c.strength || 1;
    const lam = 1.0;
    const cost = new Float32Array(n * NS);
    const from = new Int16Array(n * NS);
    const dOf = (i: number, k: number) => off[i] - band + k * st;
    for (let k = 0; k < NS; k++) cost[k] = -profAt(RR, S, 0, dOf(0, k)) / scale;
    for (let i = 1; i < n; i++)
      for (let k = 0; k < NS; k++) {
        const d = dOf(i, k);
        let best = Infinity;
        let arg = 0;
        for (let q = 0; q < NS; q++) {
          const v = cost[(i - 1) * NS + q] + lam * Math.abs(d - dOf(i - 1, q));
          if (v < best) {
            best = v;
            arg = q;
          }
        }
        cost[i * NS + k] = best - profAt(RR, S, i, d) / scale;
        from[i * NS + k] = arg;
      }
    let k = 0;
    for (let q = 1; q < NS; q++)
      if (cost[(n - 1) * NS + q] < cost[(n - 1) * NS + k]) k = q;
    const pts: Pt[] = new Array(n);
    const ds: number[] = new Array(n);
    for (let i = n - 1; i >= 0; i--) {
      ds[i] = centroid(RR, S, i, dOf(i, k)) - off[i];
      pts[i] = at(S, i, off[i] + ds[i]);
      if (i > 0) k = from[i * NS + k];
    }
    // An abrupt step (the offset's slope changes by over 1 px in one sample) away from the
    // side's ends is the follow changing edge; a smooth curve changes its slope gradually.
    const dd = (i: number) => off[i] + ds[i];
    for (let i = 2; i < n; i++)
      if (
        Math.abs(dd(i) - 2 * dd(i - 1) + dd(i - 2)) > 1.5 &&
        Math.abs(dd(i) - dd(i - 1)) > 2 &&
        S.t[i] >= 4 &&
        S.t[i] <= S.length - 4 &&
        (steps.length === 0 ||
          steps[steps.length - 1].side !== s ||
          Math.hypot(
            steps[steps.length - 1].at[0] - pts[i][0],
            steps[steps.length - 1].at[1] - pts[i][1],
          ) > 4)
      )
        steps.push({ at: pts[i], side: s, by: Math.abs(dd(i) - dd(i - 1)) });
    return pts;
  });
  const strengths = R.sides.map((_, s) => pick(s).strength || 1);
  const allMask = R.sides.every((_, s) => pick(s).source === "mask");
  const j = joinSides(
    allMask && maskRibbon ? maskRibbon : R,
    per,
    strengths,
    R.sides.map((_, s) => pick(s).seen[s]),
  );
  return { pts: j.pts, closed: R.closed, seen: j.seen, side: j.side, steps };
}

/** Points of a candidate in picture pixels. */
export function candidatePoints(_R: Ribbon, c: Candidate): Pt[] {
  return c.pts;
}

/** Index of the candidate closest to an earlier followed path (median distance). */
export function nearestCandidate(
  _R: Ribbon,
  cs: Candidate[],
  prev: Pt[],
): { index: number; distance: number } {
  let best = -1;
  let bd = Infinity;
  cs.forEach((c, ci) => {
    const md = pathDistance(c.pts, prev);
    if (md < bd) {
      bd = md;
      best = ci;
    }
  });
  return { index: best, distance: bd };
}
