// Corners picked by number: proposals from the picture's edges (suggest.ts) and from the turns of
// a traced or mask outline keep their numbers from one crop to the next (a corner found again
// within a few pixels takes its old number, a new one the next free number), and a shape is
// stated by those numbers, mixed with typed points where none is proposed.
import type { CornerCand, EdgeCand } from "./suggest.ts";
import type { Px } from "./symmetry.ts";

export type CornerStore = { corners: CornerCand[]; edges: EdgeCand[] };
/** What the trace state keeps (the last proposals, any source). */
export type Stored = {
  corners: { n: number; at: Px }[];
  edges: { n: number; a: Px; b: Px }[];
};

/**
 * Numbers of `found` made to agree with `prev`: a corner within `px` of a stored one takes its
 * number, the rest take numbers after the highest stored one; edges are renumbered the same way.
 * `found` is changed in place; the reply is the store with both (stored corners not seen again
 * keep their numbers).
 */
export function keepNumbers(
  prev: Stored | undefined,
  found: CornerStore,
  px = 3,
): { store: Stored; kept: number; added: number } {
  const old = prev?.corners ?? [];
  let next = old.reduce((m, c) => Math.max(m, c.n), -1) + 1;
  const map = new Map<number, number>();
  const used = new Set<number>();
  let kept = 0;
  for (const c of found.corners) {
    let best: Stored["corners"][number] | null = null;
    let bd = px;
    for (const o of old) {
      if (used.has(o.n)) continue;
      const d = Math.hypot(o.at[0] - c.at[0], o.at[1] - c.at[1]);
      if (d <= bd) {
        bd = d;
        best = o;
      }
    }
    const n = best ? best.n : next++;
    if (best) {
      used.add(best.n);
      kept++;
    }
    map.set(c.n, n);
    c.n = n;
  }
  let nextEdge = (prev?.edges ?? []).reduce((m, e) => Math.max(m, e.n), -1) + 1;
  for (const e of found.edges) {
    e.from = map.get(e.from) ?? e.from;
    e.to = map.get(e.to) ?? e.to;
    e.n = nextEdge++;
  }
  return {
    store: {
      corners: [...old.filter((o) => !used.has(o.n)), ...found.corners],
      edges: [...(prev?.edges ?? []), ...found.edges],
    },
    kept,
    added: found.corners.length - kept,
  };
}

/**
 * Turning points of a closed outline (a mask border or a traced one): vertices where the direction
 * turns by more than `minTurn` degrees, measured over neighbours `span` px away so pixel stairs do
 * not count.
 */
export function outlineTurns(
  pts: Px[],
  opts: {
    minTurn?: number;
    span?: number;
    rect?: [number, number, number, number];
  } = {},
): Px[] {
  const minTurn = opts.minTurn ?? 25;
  const span = opts.span ?? 6;
  const n = pts.length;
  if (n < 3) return [];
  // walk along the outline by arc length to the points `span` before and after
  const len: number[] = [0];
  for (let i = 1; i <= n; i++)
    len.push(
      len[i - 1] +
        Math.hypot(
          pts[i % n][0] - pts[i - 1][0],
          pts[i % n][1] - pts[i - 1][1],
        ),
    );
  const total = len[n];
  const at = (s: number): Px => {
    s = ((s % total) + total) % total;
    let i = 0;
    while (i < n - 1 && len[i + 1] < s) i++;
    const f = (s - len[i]) / Math.max(1e-9, len[i + 1] - len[i]);
    const a = pts[i];
    const b = pts[(i + 1) % n];
    return [a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1])];
  };
  const turn: number[] = pts.map((p, i) => {
    const a = at(len[i] - span);
    const b = at(len[i] + span);
    const u = [p[0] - a[0], p[1] - a[1]];
    const v = [b[0] - p[0], b[1] - p[1]];
    const c =
      (u[0] * v[0] + u[1] * v[1]) /
      (Math.hypot(u[0], u[1]) * Math.hypot(v[0], v[1]) || 1);
    return (Math.acos(Math.max(-1, Math.min(1, c))) * 180) / Math.PI;
  });
  const out: Px[] = [];
  for (let i = 0; i < n; i++) {
    if (turn[i] < minTurn) continue;
    // the sharpest within the span only
    let isMax = true;
    for (let j = 0; j < n && isMax; j++)
      if (j !== i && turn[j] > turn[i]) {
        const d = Math.hypot(pts[j][0] - pts[i][0], pts[j][1] - pts[i][1]);
        if (d < span) isMax = false;
      }
    if (
      !isMax ||
      out.some((q) => Math.hypot(q[0] - pts[i][0], q[1] - pts[i][1]) < span)
    )
      continue;
    const r = opts.rect;
    if (
      r &&
      (pts[i][0] < r[0] ||
        pts[i][1] < r[1] ||
        pts[i][0] > r[0] + r[2] ||
        pts[i][1] > r[1] + r[3])
    )
      continue;
    out.push([
      Math.round(pts[i][0] * 10) / 10,
      Math.round(pts[i][1] * 10) / 10,
    ]);
  }
  return out;
}

/** Outline turns added to found corners where no corner is within `px` (numbered after them). */
export function addTurns(found: CornerStore, turns: Px[], px = 3): number {
  let next = found.corners.reduce((m, c) => Math.max(m, c.n), -1) + 1;
  let added = 0;
  for (const t of turns)
    if (
      !found.corners.some(
        (c) => Math.hypot(c.at[0] - t[0], c.at[1] - t[1]) <= px,
      )
    ) {
      found.corners.push({ n: next++, at: t, strength: 0 });
      added++;
    }
  return added;
}

/** A shape's points from corner numbers and typed points: `[12, 15, [410, 220], 16]`. */
export function pointsByNumber(
  list: unknown[],
  store: Stored | undefined,
): { points: unknown[]; numbered: number } {
  let numbered = 0;
  const points = list.map((v, i) => {
    if (typeof v !== "number") return v;
    const c = store?.corners.find((q) => q.n === v);
    if (!c)
      throw new Error(
        `corners[${i}]: no proposed corner ${v}${store?.corners.length ? ` (proposed: ${store.corners.length} corners, numbers ${Math.min(...store.corners.map((q) => q.n))} to ${Math.max(...store.corners.map((q) => q.n))})` : ' (none proposed yet: {"op":"suggest","rect":[x,y,w,h]} first)'}`,
      );
    numbered++;
    return [...c.at];
  });
  return { points, numbered };
}
