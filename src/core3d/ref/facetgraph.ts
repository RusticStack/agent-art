// A facet body's corners and edges proposed from the picture's own lines (fixed numbers of the
// state's line store) inside a part's region. Line ends that stop short of another line are run on
// to it when the gap is under `join_px`; ends within `join_px` of each other become one corner; an
// end on another line's middle splits that line (a T-junction). The graph is lifted as a whole by
// facetlift.ts.
import type { Px } from "./symmetry.ts";
import type { StoredLine } from "./linestore.ts";
import { graphFaces } from "../soft/facets.ts";

export type GraphCorner = {
  n: number;
  at: Px;
  lines: number[];
};
export type GraphEdge = { a: number; b: number; line: number | null };

export type FacetGraph = {
  corners: GraphCorner[];
  edges: GraphEdge[];
  /** Corner numbers with one edge. */
  dangling: number[];
  /** Faces of the graph as seen (corner numbers, picture order). */
  faces: number[][];
  notes: string[];
};

export type GraphEdits = {
  /** Corners (by position) dropped with their edges. */
  dropCorners?: Px[];
  /** Pairs of positions made one corner. */
  join?: [Px, Px][];
  /** Extra edges between positions. */
  add?: [Px, Px][];
};

const D = (p: Px, q: Px) => Math.hypot(p[0] - q[0], p[1] - q[1]);

/** Corners and edges from straight lines. */
export function graphOfLines(
  lines: StoredLine[],
  joinPx = 6,
  edits: GraphEdits = {},
): FacetGraph {
  const notes: string[] = [];
  const ends: Px[][] = lines.map((l) => [[...l.a] as Px, [...l.b] as Px]);
  // run each end on to the nearest line it stops short of (or overshoots) by at most joinPx
  lines.forEach((L, i) => {
    for (const k of [0, 1]) {
      const e = ends[i][k];
      const d1: Px = [L.b[0] - L.a[0], L.b[1] - L.a[1]];
      let best: Px | null = null;
      let bd = joinPx;
      lines.forEach((M, j) => {
        if (j === i) return;
        const d2: Px = [M.b[0] - M.a[0], M.b[1] - M.a[1]];
        const den = d1[0] * d2[1] - d1[1] * d2[0];
        if (Math.abs(den) / (L.length * M.length) < Math.sin(Math.PI / 12))
          return;
        const t = ((M.a[0] - L.a[0]) * d2[1] - (M.a[1] - L.a[1]) * d2[0]) / den;
        const u = ((M.a[0] - L.a[0]) * d1[1] - (M.a[1] - L.a[1]) * d1[0]) / den;
        const X: Px = [L.a[0] + d1[0] * t, L.a[1] + d1[1] * t];
        const um = u * M.length;
        if (um < -joinPx || um > M.length + joinPx) return;
        const d = D(X, e);
        if (d <= bd) {
          bd = d;
          best = X;
        }
      });
      if (best) ends[i][k] = best;
    }
  });
  // ends close together are one corner
  const pts: { at: Px; members: [number, number][] }[] = [];
  lines.forEach((_, i) =>
    [0, 1].forEach((k) => {
      const e = ends[i][k];
      const c = pts.find((p) => D(p.at, e) <= joinPx * 0.75);
      if (c) {
        c.members.push([i, k]);
        const m = c.members.length;
        c.at = [(c.at[0] * (m - 1) + e[0]) / m, (c.at[1] * (m - 1) + e[1]) / m];
      } else pts.push({ at: [...e] as Px, members: [[i, k]] });
    }),
  );
  // stated joins: two corners made one
  for (const [p, q] of edits.join ?? []) {
    const a = pts.findIndex((c) => D(c.at, p) < 1);
    const b = pts.findIndex((c) => D(c.at, q) < 1);
    if (a < 0 || b < 0 || a === b) continue;
    // the junction of more lines keeps its place (a line's loose end moves to it); else the middle
    const ma = pts[a].members.length;
    const mb = pts[b].members.length;
    pts[a].at =
      ma > mb
        ? pts[a].at
        : mb > ma
          ? pts[b].at
          : [
              (pts[a].at[0] + pts[b].at[0]) / 2,
              (pts[a].at[1] + pts[b].at[1]) / 2,
            ];
    pts[a].members.push(...pts[b].members);
    pts.splice(b, 1);
  }
  // corners on a line's middle split it (T-junctions)
  const onLine: number[][] = lines.map(() => []);
  pts.forEach((c, ci) => {
    lines.forEach((L, j) => {
      if (c.members.some(([i]) => i === j)) return;
      const [a, b] = ends[j];
      const len = D(a, b);
      if (len < 1e-9) return;
      const t =
        ((c.at[0] - a[0]) * (b[0] - a[0]) + (c.at[1] - a[1]) * (b[1] - a[1])) /
        (len * len);
      if (t * len < joinPx || (1 - t) * len < joinPx) return;
      const f: Px = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      if (D(f, c.at) <= joinPx * 0.75) {
        onLine[j].push(ci);
        void L;
      }
    });
  });
  // numbering: top to bottom in rows of 20 px, then left to right
  const order = pts
    .map((p, i) => ({ p, i }))
    .sort(
      (x, y) =>
        Math.floor(x.p.at[1] / 20) - Math.floor(y.p.at[1] / 20) ||
        x.p.at[0] - y.p.at[0],
    );
  const num = new Map<number, number>();
  order.forEach((o, k) => num.set(o.i, k + 1));
  let corners: GraphCorner[] = order.map((o, k) => ({
    n: k + 1,
    at: [Math.round(o.p.at[0] * 10) / 10, Math.round(o.p.at[1] * 10) / 10],
    lines: [],
  }));
  const edges: GraphEdge[] = [];
  const have = new Set<string>();
  const addEdge = (a: number, b: number, line: number | null) => {
    if (a === b) return;
    const k = a < b ? `${a},${b}` : `${b},${a}`;
    if (have.has(k)) return;
    have.add(k);
    edges.push({ a, b, line });
  };
  lines.forEach((L, j) => {
    const own = pts
      .map((p, i) => ({ p, i }))
      .filter(
        (x) => x.p.members.some(([i]) => i === j) || onLine[j].includes(x.i),
      );
    const [a, b] = ends[j];
    const t = (p: Px) =>
      (p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1]);
    own.sort((x, y) => t(x.p.at) - t(y.p.at));
    for (let k = 0; k + 1 < own.length; k++) {
      const ca = num.get(own[k].i)!;
      const cb = num.get(own[k + 1].i)!;
      addEdge(ca, cb, L.n);
    }
    for (const o of own) {
      const c = corners[num.get(o.i)! - 1];
      if (!c.lines.includes(L.n)) c.lines.push(L.n);
    }
  });
  for (const [p, q] of edits.add ?? []) {
    const a = corners.find((c) => D(c.at, p) < 1);
    const b = corners.find((c) => D(c.at, q) < 1);
    if (a && b) addEdge(a.n, b.n, null);
  }
  // dropped corners and their edges
  const drop = new Set(
    corners
      .filter((c) => (edits.dropCorners ?? []).some((p) => D(p, c.at) < 1))
      .map((c) => c.n),
  );
  let E = edges.filter((e) => !drop.has(e.a) && !drop.has(e.b));
  if (drop.size) {
    const keep = corners.filter((c) => !drop.has(c.n));
    const re = new Map(keep.map((c, i) => [c.n, i + 1]));
    corners = keep.map((c, i) => ({ ...c, n: i + 1 }));
    E = E.map((e) => ({ ...e, a: re.get(e.a)!, b: re.get(e.b)! }));
  }
  const deg = new Map<number, number>();
  for (const e of E) {
    deg.set(e.a, (deg.get(e.a) ?? 0) + 1);
    deg.set(e.b, (deg.get(e.b) ?? 0) + 1);
  }
  const dangling = corners
    .filter((c) => (deg.get(c.n) ?? 0) === 1)
    .map((c) => c.n);
  const used = corners.filter((c) => (deg.get(c.n) ?? 0) > 0);
  if (used.length < corners.length)
    notes.push(`${corners.length - used.length} corners with no edge left out`);
  // faces as seen: smallest loops (picture y runs down: flipped for the counter-clockwise rule)
  const q = corners.map((c) => [c.at[0], -c.at[1]] as [number, number]);
  const g = graphFaces(
    [[0, 0], ...q],
    E.map((e) => [e.a, e.b] as [number, number]),
  );
  return { corners, edges: E, dangling, faces: g.faces, notes };
}
