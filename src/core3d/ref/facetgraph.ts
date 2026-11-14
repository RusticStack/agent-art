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

/** The numbers a graph showed last: corner places by number, edges and faces by corner places. */
export type GraphNumbers = { corners: Px[]; edges: [Px, Px][]; faces: Px[][] };

export const numbersOf = (g: FacetGraph): GraphNumbers => ({
  corners: g.corners.map((c) => c.at),
  edges: g.edges.map((e) => [g.corners[e.a - 1].at, g.corners[e.b - 1].at]),
  faces: g.faces.map((f) => f.map((n) => g.corners[n - 1].at)),
});

/**
 * Keeps the numbers of the last picture where the thing still exists: a corner within `tol` px of
 * a numbered one keeps its number (when that is still in range), an edge or face whose corners all
 * kept their places keeps its number; the numbers left free are filled by the rest in their order.
 */
export function stableNumbers(
  g: FacetGraph,
  prev: GraphNumbers,
  tol: number,
): FacetGraph {
  const nC = g.corners.length;
  // corners: nearest pairs first
  const pairs: [number, number, number][] = [];
  g.corners.forEach((c, i) =>
    prev.corners.forEach((p, j) => {
      const d = D(c.at, p);
      if (d <= tol && j < nC) pairs.push([d, i, j]);
    }),
  );
  pairs.sort((a, b) => a[0] - b[0]);
  const newOf = new Map<number, number>();
  const taken = new Set<number>();
  for (const [, i, j] of pairs)
    if (!newOf.has(i) && !taken.has(j)) {
      newOf.set(i, j + 1);
      taken.add(j);
    }
  let free = 1;
  g.corners.forEach((_, i) => {
    if (newOf.has(i)) return;
    while (taken.has(free - 1)) free++;
    newOf.set(i, free);
    taken.add(free - 1);
  });
  const num = (n: number) => newOf.get(n - 1)!;
  const corners: GraphCorner[] = g.corners
    .map((c, i) => ({ ...c, n: newOf.get(i)! }))
    .sort((a, b) => a.n - b.n);
  const near = (p: Px, q: Px) => D(p, q) <= tol;
  const order = <T>(items: T[], key: (t: T) => Px[], old: Px[][]): T[] => {
    const slot: (T | null)[] = new Array(items.length).fill(null);
    const rest: T[] = [];
    for (const it of items) {
      const k = key(it);
      const j = old.findIndex(
        (o, jj) =>
          jj < items.length &&
          !slot[jj] &&
          o.length === k.length &&
          o.every((p) => k.some((q) => near(p, q))),
      );
      if (j >= 0) slot[j] = it;
      else rest.push(it);
    }
    return slot.map((s) => s ?? rest.shift()!);
  };
  const at = (n: number) => corners[n - 1].at;
  const edges = order(
    g.edges.map((e) => ({ ...e, a: num(e.a), b: num(e.b) })),
    (e) => [at(e.a), at(e.b)],
    prev.edges,
  );
  const faces = order(
    g.faces.map((f) => f.map(num)),
    (f) => f.map(at),
    prev.faces,
  );
  return {
    ...g,
    corners,
    edges,
    faces,
    dangling: g.dangling.map(num).sort((a, b) => a - b),
  };
}

/** What changed between two numbered graphs, in words (numbers as the second shows them). */
export function graphChanges(
  g0: FacetGraph,
  g: FacetGraph,
  tol: number,
): string[] {
  const out: string[] = [];
  const near = (p: Px, q: Px) => D(p, q) <= tol;
  const gone = g0.corners.filter(
    (c) => !g.corners.some((d) => near(c.at, d.at)),
  );
  const added = g.corners.filter(
    (d) => !g0.corners.some((c) => near(c.at, d.at)),
  );
  const moved = g.corners
    .map((d) => ({ d, c: g0.corners.find((c) => near(c.at, d.at)) }))
    .filter((x) => x.c && x.c.n !== x.d.n);
  if (gone.length)
    out.push(`corners gone: ${gone.map((c) => `c${c.n}`).join(", ")}`);
  if (added.length)
    out.push(
      `new corners: ${added.map((c) => `c${c.n} [${c.at.map(Math.round).join(", ")}]`).join(", ")}`,
    );
  if (moved.length)
    out.push(
      `renumbered: ${moved.map((x) => `c${x.c!.n} -> c${x.d.n}`).join(", ")}`,
    );
  const ekey = (G: FacetGraph, e: GraphEdge) => [
    G.corners[e.a - 1].at,
    G.corners[e.b - 1].at,
  ];
  const same = (a: Px[], b: Px[]) =>
    a.length === b.length && a.every((p) => b.some((q) => near(p, q)));
  const eg = g0.edges.filter(
    (e) => !g.edges.some((f) => same(ekey(g0, e), ekey(g, f))),
  );
  const ea = g.edges
    .map((e, k) => ({ e, k }))
    .filter(({ e }) => !g0.edges.some((f) => same(ekey(g, e), ekey(g0, f))));
  if (eg.length)
    out.push(
      `edges gone: ${eg.map((e) => `c${e.a}-c${e.b}`).join(", ")} (old numbers)`,
    );
  if (ea.length)
    out.push(
      `new edges: ${ea.map(({ e, k }) => `e${k + 1} c${e.a}-c${e.b}`).join(", ")}`,
    );
  const fk = (G: FacetGraph, f: number[]) => f.map((n) => G.corners[n - 1].at);
  const fg = g0.faces.filter(
    (f) => !g.faces.some((h) => same(fk(g0, f), fk(g, h))),
  );
  const fa = g.faces
    .map((f, k) => ({ f, k }))
    .filter(({ f }) => !g0.faces.some((h) => same(fk(g, f), fk(g0, h))));
  if (fg.length)
    out.push(
      `faces gone: ${fg.length} (${fg.map((f) => f.map((n) => `c${n}`).join(" ")).join("; ")}, old numbers)`,
    );
  if (fa.length)
    out.push(
      `new faces: ${fa.map(({ f, k }) => `f${k + 1} (${f.map((n) => `c${n}`).join(" ")})`).join("; ")}`,
    );
  if (!out.length) out.push("no corner, edge or face changed");
  return out;
}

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
