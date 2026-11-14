// A facet body's corners and edges proposed from the picture's own lines (fixed numbers of the
// state's line store) inside a part's region. Line ends that stop short of another line are run on
// to it when the gap is under `join_px`; ends within `join_px` of each other become one corner; an
// end on another line's middle splits that line (a T-junction). Every corner gets a lift rule
// proposed: a pair with its twin when a corner of the far side lies on its twin line and lifts
// plausibly; else on the plane of a face whose other corners are lifted; else "needs a rule".
import type { Basis } from "./campairs.ts";
import type { V3 } from "./camera.ts";
import {
  liftOnPlane,
  liftPair,
  planeFit,
  type Plane,
  type Px,
} from "./symmetry.ts";
import { twinLine } from "./suggest.ts";
import type { StoredLine } from "./linestore.ts";
import { graphFaces } from "../soft/facets.ts";

export type LiftRule =
  | { kind: "pair"; twin: Px; twinCorner: number; at: V3; residual_px: number }
  | { kind: "plane"; face: number; through: number[]; at: V3; seq: number }
  | { kind: "needs"; why: string };

export type GraphCorner = {
  n: number;
  at: Px;
  lines: number[];
  rule?: LiftRule;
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
    pts[a].members.push(...pts[b].members);
    pts[a].at = [
      (pts[a].at[0] + pts[b].at[0]) / 2,
      (pts[a].at[1] + pts[b].at[1]) / 2,
    ];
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

/**
 * Lift rules for the corners of a graph: pairs with a twin among `far` (the store's corners) on
 * the twin line within `within` px and with a residual under `maxRes` px, lifting to the left
 * (x > 0) inside the box of the other pair lifts; then on the plane of a face with 3 or more
 * lifted corners, again until nothing changes; the rest need a rule.
 */
export function proposeLifts(
  g: FacetGraph,
  B: Basis,
  far: { n: number; at: Px }[],
  o: { within?: number; maxRes?: number; twins?: Record<number, Px> } = {},
): string[] {
  const within = o.within ?? 3;
  const maxRes = o.maxRes ?? 1.5;
  const lines: string[] = [];
  const cand = new Map<number, Extract<LiftRule, { kind: "pair" }>[]>();
  for (const c of g.corners) {
    const stated = o.twins?.[c.n];
    const { dir } = twinLine(B, c.at);
    const cands = stated
      ? [{ n: 0, at: stated }]
      : far.filter((f) => {
          const dx = f.at[0] - c.at[0];
          const dy = f.at[1] - c.at[1];
          return (
            Math.abs(dx * dir[1] - dy * dir[0]) <= within &&
            Math.abs(dx * dir[0] + dy * dir[1]) > 4
          );
        });
    const ok: Extract<LiftRule, { kind: "pair" }>[] = [];
    let why = cands.length ? "" : "no corner on its twin line";
    for (const f of cands) {
      const x = liftPair(B, c.at, f.at);
      if (x.behind) continue;
      if (x.at[0] <= 0.02) {
        why ||= `its twin line's corners lift onto the centre or the far side`;
        continue;
      }
      if (!stated && x.residualPx > maxRes) {
        why ||= `the twins on its line leave over ${maxRes} px`;
        continue;
      }
      ok.push({
        kind: "pair",
        twin: f.at,
        twinCorner: f.n,
        at: x.at,
        residual_px: Math.round(x.residualPx * 100) / 100,
      });
    }
    cand.set(c.n, ok);
    c.rule = ok.length ? ok[0] : { kind: "needs", why: why || "no twin found" };
  }
  // a wrong twin on the line still lifts with a small residual, but to another depth (x): the
  // part's depth is the middle of the corners with one candidate only; each corner takes the
  // candidate nearest it, and none farther than the part's own spread
  const sure = g.corners.filter(
    (c) => cand.get(c.n)?.length === 1 && !o.twins?.[c.n],
  );
  const base =
    sure.length >= 3 ? sure : g.corners.filter((c) => cand.get(c.n)?.length);
  if (base.length >= 3) {
    const xs = base.map((c) => cand.get(c.n)![0].at[0]).sort((a, b) => a - b);
    const medX = xs[Math.floor(xs.length / 2)];
    const q1 = xs[Math.floor(xs.length / 4)];
    const q3 = xs[Math.floor((3 * xs.length) / 4)];
    // loose: only lifts far outside the part are left out here; the faces choose among the rest
    const reach = Math.max(1, 3 * (q3 - q1), 1.5 * (xs[xs.length - 1] - xs[0]));
    for (const c of g.corners) {
      const ok = cand.get(c.n) ?? [];
      if (!ok.length || o.twins?.[c.n]) continue;
      const fit = ok
        .filter((r) => Math.abs(r.at[0] - medX) <= reach)
        .sort(
          (a, b) =>
            Math.abs(a.at[0] - medX) - Math.abs(b.at[0] - medX) ||
            a.residual_px - b.residual_px,
        );
      cand.set(c.n, fit);
      if (fit.length) c.rule = fit[0];
      else {
        const nearest = ok.reduce((m, r) =>
          Math.abs(r.at[0] - medX) < Math.abs(m.at[0] - medX) ? r : m,
        );
        lines.push(
          `c${c.n}: ${ok.length} corner${ok.length > 1 ? "s" : ""} on its twin line, all lift outside the part (nearest at x ${nearest.at[0].toFixed(2)} m; the part's corners lie at x ${medX.toFixed(2)} +- ${reach.toFixed(2)} m): needs a rule`,
        );
        c.rule = {
          kind: "needs",
          why: "every twin candidate lifts outside the part",
        };
      }
    }
  }
  // Every corner on a twin line lifts with a small residual, each to another depth: the residual
  // cannot tell them apart. A face is flat: per face (largest first) the plane that the most of its
  // corners can reach with one of their candidates is found (all triples of candidates tried, or a
  // fixed sample of them), and each corner takes its candidate on it. A corner chosen by an earlier
  // face keeps its choice.
  const fixed = new Set<number>(
    g.corners.filter((c) => o.twins?.[c.n]).map((c) => c.n),
  );
  const spanOf = (pts: V3[]) =>
    Math.max(
      ...[0, 1, 2].map(
        (k) =>
          Math.max(...pts.map((p) => p[k])) - Math.min(...pts.map((p) => p[k])),
      ),
    );
  const first = g.corners.flatMap((c) =>
    (cand.get(c.n) ?? []).slice(0, 1).map((r) => r.at),
  );
  const tolPlane = Math.max(0.01, 0.012 * (first.length ? spanOf(first) : 1));
  let rng = 12345;
  const rnd = () => {
    rng = (rng * 1664525 + 1013904223) >>> 0;
    return rng / 2 ** 32;
  };
  const faceOrder = g.faces
    .map((_, i) => i)
    .sort((a, b) => g.faces[b].length - g.faces[a].length);
  const failed: number[] = [];
  for (const fi of faceOrder) {
    const f = g.faces[fi].filter(
      (n) => (cand.get(n) ?? []).length || fixed.has(n),
    );
    if (f.length < 4) continue;
    const optsR = (n: number): { at: V3; twin: Px }[] => {
      const r = g.corners[n - 1].rule;
      return fixed.has(n) && r?.kind === "pair" ? [r] : (cand.get(n) ?? []);
    };
    const opts = (n: number) => optsR(n).map((r) => r.at);
    const area = (q: Px[]) =>
      q.reduce((s, p, i) => {
        const nx = q[(i + 1) % q.length];
        return s + p[0] * nx[1] - nx[0] * p[1];
      }, 0) / 2;
    let best: { plane: Plane; inl: number; err: number } | null = null;
    const tryPlane = (A: V3, Bp: V3, C: V3) => {
      const u: V3 = [Bp[0] - A[0], Bp[1] - A[1], Bp[2] - A[2]];
      const v: V3 = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
      const nrm: V3 = [
        u[1] * v[2] - u[2] * v[1],
        u[2] * v[0] - u[0] * v[2],
        u[0] * v[1] - u[1] * v[0],
      ];
      const l = Math.hypot(...nrm);
      if (l < 1e-9) return;
      const N: V3 = [nrm[0] / l, nrm[1] / l, nrm[2] / l];
      let inl = 0;
      let err = 0;
      const own: Px[] = [];
      const tw: Px[] = [];
      for (const n of f) {
        let bd = Infinity;
        let bt: Px | null = null;
        for (const r of optsR(n)) {
          const d = Math.abs(
            (r.at[0] - A[0]) * N[0] +
              (r.at[1] - A[1]) * N[1] +
              (r.at[2] - A[2]) * N[2],
          );
          if (d < bd) {
            bd = d;
            bt = r.twin;
          }
        }
        if (bd <= tolPlane && bt) {
          inl++;
          err += bd;
          own.push(g.corners[n - 1].at);
          tw.push(bt);
        }
      }
      // a face and its mirror, both seen from the front, wind opposite ways in the picture: twins
      // taken in the face's own winding belong to another reading of the mirror (a face's corners
      // matched to its twin face turned round), not to this one
      if (own.length >= 3) {
        const a1 = area(own);
        const a2 = area(tw);
        if (
          Math.abs(a1) > 1 &&
          Math.abs(a2) > 1 &&
          Math.sign(a1) === Math.sign(a2)
        )
          return;
      }
      if (!best || inl > best.inl || (inl === best.inl && err < best.err))
        best = { plane: { point: A, normal: N }, inl, err };
    };
    const combos = f.reduce((s, n) => s * Math.max(1, opts(n).length), 1);
    if (f.length <= 8 && combos <= 4000) {
      for (let i = 0; i < f.length; i++)
        for (let j = i + 1; j < f.length; j++)
          for (let k = j + 1; k < f.length; k++)
            for (const A of opts(f[i]))
              for (const Bp of opts(f[j]))
                for (const C of opts(f[k])) tryPlane(A, Bp, C);
    } else
      for (let t = 0; t < 3000; t++) {
        const pick = () => {
          const n = f[Math.floor(rnd() * f.length)];
          const o2 = opts(n);
          return o2[Math.floor(rnd() * o2.length)];
        };
        tryPlane(pick(), pick(), pick());
      }
    const B2 = best as { plane: Plane; inl: number; err: number } | null;
    if (!B2 || B2.inl < 4) {
      failed.push(fi);
      continue;
    }
    for (const n of f) {
      if (fixed.has(n)) continue;
      const list = cand.get(n) ?? [];
      const d = (r: { at: V3 }) =>
        Math.abs(
          (r.at[0] - B2.plane.point[0]) * B2.plane.normal[0] +
            (r.at[1] - B2.plane.point[1]) * B2.plane.normal[1] +
            (r.at[2] - B2.plane.point[2]) * B2.plane.normal[2],
        );
      const on = list
        .filter((r) => d(r) <= tolPlane)
        .sort((a, b) => d(a) - d(b));
      if (!on.length) continue;
      g.corners[n - 1].rule = on[0];
      cand.set(n, [on[0], ...list.filter((r) => r !== on[0])]);
      fixed.add(n);
    }
  }
  // a corner on a face of 4 or more whose twin candidates reach no plane of its faces: its twin is
  // hidden (the candidates are other corners that happen to lie on its twin line)
  for (const c of g.corners) {
    if (fixed.has(c.n) || c.rule?.kind !== "pair") continue;
    if (!g.faces.some((f) => f.length >= 4 && f.includes(c.n))) continue;
    const k = (cand.get(c.n) ?? []).length;
    lines.push(
      `c${c.n}: ${k} corner${k > 1 ? "s" : ""} on its twin line, none on a plane with its face (its twin is hidden): lifted on a face's plane if it can be`,
    );
    c.rule = {
      kind: "needs",
      why: "its twin candidates fit no face; its twin is hidden",
    };
    cand.set(c.n, []);
  }
  void failed;
  // one far corner is the twin of one corner only: of the corners that share a twin, the one whose
  // lift lies nearest the plane of its face's other lifted corners keeps it; the others take
  // their next candidate, or need a rule
  const planeGap = (c: GraphCorner, at: V3): number => {
    let best = Infinity;
    for (const f of g.faces) {
      if (!f.includes(c.n)) continue;
      const others = f
        .filter((n) => n !== c.n)
        .map((n) => g.corners[n - 1].rule)
        .filter(
          (r): r is Extract<LiftRule, { kind: "pair" }> => r?.kind === "pair",
        );
      if (others.length < 3) continue;
      const pl = planeFit(others.map((r) => r.at));
      const d = Math.abs(
        (at[0] - pl.point[0]) * pl.normal[0] +
          (at[1] - pl.point[1]) * pl.normal[1] +
          (at[2] - pl.point[2]) * pl.normal[2],
      );
      best = Math.min(best, d);
    }
    return best;
  };
  for (let round = 0; round < 8; round++) {
    const byTwin = new Map<string, GraphCorner[]>();
    for (const c of g.corners)
      if (c.rule?.kind === "pair") {
        const k = c.rule.twin.join(",");
        byTwin.set(k, [...(byTwin.get(k) ?? []), c]);
      }
    const clash = [...byTwin.values()].filter((v) => v.length > 1);
    if (!clash.length) break;
    for (const group of clash) {
      const score = group.map((c) => {
        const r = c.rule as Extract<LiftRule, { kind: "pair" }>;
        return { c, gap: planeGap(c, r.at), res: r.residual_px };
      });
      score.sort((a, b) => a.gap - b.gap || a.res - b.res);
      for (const s of score.slice(1)) {
        const k = (s.c.rule as Extract<LiftRule, { kind: "pair" }>).twin.join(
          ",",
        );
        const rest = (cand.get(s.c.n) ?? []).filter(
          (r) => r.twin.join(",") !== k,
        );
        cand.set(s.c.n, rest);
        s.c.rule = rest[0] ?? {
          kind: "needs",
          why: `its twin is the twin of c${score[0].c.n}, which fits its face better`,
        };
        if (!rest.length)
          lines.push(
            `c${s.c.n}: shares its only twin with c${score[0].c.n}, which lies nearer its face's plane: needs a rule (or the face's plane)`,
          );
      }
    }
  }
  // faces with 3 or more lifted corners carry the rest
  let seq = 0;
  for (let again = true; again;) {
    again = false;
    g.faces.forEach((f, fi) => {
      const lifted = f.filter((n) => {
        const r = g.corners[n - 1].rule;
        return r && r.kind !== "needs";
      });
      if (lifted.length < 3 || lifted.length === f.length) return;
      const pts = lifted.map((n) => (g.corners[n - 1].rule as { at: V3 }).at);
      const pl = planeFit(pts);
      const plane: Plane = { point: pl.point, normal: pl.normal };
      for (const n of f) {
        const c = g.corners[n - 1];
        if (c.rule && c.rule.kind !== "needs") continue;
        const X = liftOnPlane(B, c.at, plane);
        if (!X) continue;
        c.rule = {
          kind: "plane",
          face: fi + 1,
          through: lifted,
          at: X,
          seq: seq++,
        };
        again = true;
      }
    });
  }
  return lines;
}

export function ruleText(c: GraphCorner): string {
  const r = c.rule;
  const at = (v: V3) => `[${v.map((x) => x.toFixed(2)).join(", ")}] m`;
  if (!r) return `c${c.n}: no rule`;
  if (r.kind === "pair")
    return `c${c.n} [${c.at.join(", ")}]: pair with ${r.twinCorner ? `store corner ${r.twinCorner}` : "the stated twin"} [${r.twin.map((x) => Math.round(x)).join(", ")}], ${r.residual_px} px, lifts to ${at(r.at)}`;
  if (r.kind === "plane")
    return `c${c.n} [${c.at.join(", ")}]: on the plane of face ${r.face} (through c${r.through.join(", c")}), lifts to ${at(r.at)}`;
  return `c${c.n} [${c.at.join(", ")}]: needs a rule (${r.why})`;
}
