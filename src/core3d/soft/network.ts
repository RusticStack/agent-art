// The panel network's last pass: a flat face under the least angle is taken out by merging its
// short edge (one point goes into its neighbour, the lines through it follow) or, where a point
// stands nearly on the far edge (a cap), by turning that edge and carrying the line on that edge
// through the point. A change is kept only when the plan stays valid, every line keeps its order,
// the panels stay within the gap allowed and the least angle round it rises. A face that cannot be
// cleared is reported with the lines through its corners. Plan points are (x, z); the skin is
// lifted top and bottom by `lift`. Axes: metres, Y up, the craft faces +Z, its left is +X.
import type { V2 } from "./planform-field.ts";

type V3 = [number, number, number];
const DEG = 180 / Math.PI;
const ek = (u: number, v: number) => (u < v ? `${u},${v}` : `${v},${u}`);
const orient = (a: V2, b: V2, c: V2) =>
  (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const dist = (a: V2, b: V2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const segDist = (q: V2, a: V2, b: V2) => {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const L = dx * dx + dz * dz;
  const t =
    L > 0
      ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dz) / L))
      : 0;
  return Math.hypot(a[0] + t * dx - q[0], a[1] + t * dz - q[1]);
};

/** A line of the network as point ids: a closed loop (the plan's edge) or an open chain. */
export interface NetChain {
  ids: number[];
  closed?: boolean;
  /** Its name in the reply. */
  name: string;
  /** A generated line (station, row, column): it may bend by more than `tol` where a point merges. */
  free?: boolean;
  /** A stated panel line another body sits on (a canopy's foot): never bent or turned. */
  stay?: boolean;
  /** The plan's edge: a point leaves it only into a neighbour on it, within `tol` of the edge. */
  loop?: boolean;
}

export interface ThinLeft {
  deg: number;
  at: V2;
  lines: string[];
}

export interface ClearResult {
  /** Points merged into a neighbour. */
  merged: number;
  /** Edges turned where a point stood nearly on the far edge. */
  turned: number;
  /** Ribs cut across long narrow cells (two points each). */
  ribs: number;
  /** Ids of the points the ribs added (appended to the plan's points). */
  added: number[];
  /** Faces under the limit that could not be cleared, thinnest first. */
  left: ThinLeft[];
  /** Least face angle after the pass, degrees. */
  least: number;
  /** Ids of the points taken out. */
  gone: number[];
}

/** The least corner angle of each triangle's flat face (top and bottom skin), and where. */
export function faceLeast(
  _pts: V2[],
  tris: [number, number, number][],
  lift: (i: number) => [V3, V3],
  only?: Set<number>,
  flatDeg = 0.5,
): { deg: number; v: number }[] {
  const out = tris.map(() => ({ deg: 180, v: -1 }));
  const cos = Math.cos(flatDeg / DEG);
  for (let s = 0; s < 2; s++) {
    const P = (i: number) => lift(i)[s];
    const N: V3[] = [];
    const corner: number[][] = [];
    tris.forEach((t) => {
      const p = t.map(P);
      const u = [0, 1, 2].map((k) => p[1][k] - p[0][k]);
      const w = [0, 1, 2].map((k) => p[2][k] - p[0][k]);
      const n: V3 = [
        u[1] * w[2] - u[2] * w[1],
        u[2] * w[0] - u[0] * w[2],
        u[0] * w[1] - u[1] * w[0],
      ];
      const l = Math.hypot(...n) || 1;
      N.push([n[0] / l, n[1] / l, n[2] / l]);
      corner.push(
        [0, 1, 2].map((k) => {
          const o = p[k];
          const a = p[(k + 1) % 3].map((x, j) => x - o[j]);
          const b = p[(k + 2) % 3].map((x, j) => x - o[j]);
          const L = Math.hypot(...a) * Math.hypot(...b);
          return L > 0
            ? Math.acos(
                Math.max(
                  -1,
                  Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / L),
                ),
              ) * DEG
            : 0;
        }),
      );
    });
    const parent = tris.map((_, i) => i);
    const root = (i: number): number =>
      parent[i] === i ? i : (parent[i] = root(parent[i]));
    const edge = new Map<string, number>();
    tris.forEach((t, ti) => {
      for (let e = 0; e < 3; e++) {
        const k = ek(t[e], t[(e + 1) % 3]);
        const o = edge.get(k);
        if (o === undefined) edge.set(k, ti);
        else if (
          N[o][0] * N[ti][0] + N[o][1] * N[ti][1] + N[o][2] * N[ti][2] >=
          cos
        )
          parent[root(ti)] = root(o);
      }
    });
    const sum = new Map<string, number>();
    tris.forEach((t, ti) => {
      const r = root(ti);
      for (let k = 0; k < 3; k++) {
        const key = `${r},${t[k]}`;
        sum.set(key, (sum.get(key) ?? 0) + corner[ti][k]);
      }
    });
    tris.forEach((t, ti) => {
      if (only && !only.has(ti)) return;
      const r = root(ti);
      for (const v of t) {
        const a = sum.get(`${r},${v}`)!;
        if (a < out[ti].deg) out[ti] = { deg: a, v };
      }
    });
  }
  return out;
}

/**
 * Takes thin flat faces out of a plan triangulation (see the file's head). `tris` and `chains`
 * are changed in place. `pinned` points never go (true corners of the plan, the centre line's
 * ends); `gap(t)` is a triangle's largest gap to the smooth skin, metres; a change may not raise
 * the gap of the panels round it over `gapMax` (unless they were over it before).
 */
export function clearThin(
  pts: V2[],
  tris: [number, number, number][],
  chains: NetChain[],
  lift: (i: number) => [V3, V3],
  opts: {
    limit: number;
    tol: number;
    gapMax: number;
    gap: (t: number[]) => number;
    pinned: (i: number) => boolean;
    rounds?: number;
  },
): ClearResult {
  let merged = 0;
  let turned = 0;
  let ribs = 0;
  const added: number[] = [];
  const gone: number[] = [];
  const stuck = new Set<string>();
  const tk = (t: number[]) => [...t].sort((a, b) => a - b).join(",");
  const plan = (t: number[]) => orient(pts[t[0]], pts[t[1]], pts[t[2]]);
  const sgn = Math.sign(tris.length ? plan(tris[0]) : 1) || 1;
  const chainEdges = (): Map<string, number> => {
    const m = new Map<string, number>();
    chains.forEach((c, ci) => {
      const n = c.ids.length;
      for (let i = 0; i < (c.closed ? n : n - 1); i++)
        m.set(ek(c.ids[i], c.ids[(i + 1) % n]), ci);
    });
    return m;
  };
  // the least face angle of the triangles round a set of points
  const ringOf = (ts: [number, number, number][], vs: number[]) => {
    const near = new Set<number>();
    const V = new Set(vs);
    ts.forEach((t, i) => {
      if (t.some((v) => V.has(v))) near.add(i);
    });
    // and their neighbours (a flat face reaches one triangle further)
    const vs2 = new Set<number>();
    for (const i of near) for (const v of ts[i]) vs2.add(v);
    const ring = new Set<number>();
    ts.forEach((t, i) => {
      if (t.filter((v) => vs2.has(v)).length >= 2) ring.add(i);
    });
    return { near, ring };
  };
  const underOn = (ts: [number, number, number][], ring: Set<number>) => {
    const sub = [...ring].map((i) => ts[i]);
    const fl = faceLeast(pts, sub, lift);
    // one entry per face corner (a flat quad's two triangles share it)
    const seen = new Set<string>();
    const out: number[] = [];
    for (const f of fl) {
      if (f.deg >= opts.limit) continue;
      const k = `${f.v},${f.deg.toFixed(4)}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(f.deg);
    }
    return out.sort((a, b) => a - b);
  };
  const cmp = (B: number[], A: number[]) => {
    for (let i = 0; i < Math.max(A.length, B.length); i++) {
      const a = A[i] ?? opts.limit;
      const b = B[i] ?? opts.limit;
      if (b > a + 1e-3) return 1;
      if (b < a - 1e-3) return -1;
    }
    return 0;
  };
  const rounds = opts.rounds ?? 600;
  let least = 180;
  for (let it = 0; it < rounds; it++) {
    const fl = faceLeast(pts, tris, lift);
    let wi = -1;
    least = 180;
    fl.forEach((f, i) => {
      if (f.deg < least) least = f.deg;
      if (f.deg >= opts.limit || stuck.has(tk(tris[i]))) return;
      if (wi < 0 || f.deg < fl[wi].deg) wi = i;
    });
    if (wi < 0) break;
    const worst = fl[wi].deg;
    const ce = chainEdges();
    const inChain = new Map<number, number[]>();
    chains.forEach((c, ci) =>
      c.ids.forEach((v) => {
        const l = inChain.get(v) ?? [];
        if (!l.includes(ci)) l.push(ci);
        inChain.set(v, l);
      }),
    );
    // the triangles of the worst face's corner: the thin triangle and its flat neighbours there
    const corner = fl[wi].v;
    const cand: (() => {
      tris: [number, number, number][];
      chains: NetChain[];
      kind: "merge" | "turn" | "rib";
      gone?: number;
      add?: V2[];
      vs: number[];
    } | null)[] = [];
    const T0 = tris[wi];
    const faceTris = [wi];
    tris.forEach((t, i) => {
      if (i !== wi && t.includes(corner) && fl[i].deg === worst)
        faceTris.push(i);
    });
    const edgesOf = new Set<string>();
    for (const ti of faceTris) {
      const t = tris[ti];
      for (let e = 0; e < 3; e++) edgesOf.add(ek(t[e], t[(e + 1) % 3]));
    }
    // merging: u goes into v along a short edge of the face
    const merge = (u: number, v: number) => () => {
      if (opts.pinned(u)) return null;
      const cu = inChain.get(u) ?? [];
      const newChains = chains.map((c) => ({ ...c, ids: c.ids.slice() }));
      for (const ci of cu) {
        const c = newChains[ci];
        const n = c.ids.length;
        const k = c.ids.indexOf(u);
        const prev = c.ids[(k - 1 + n) % n];
        const next = c.ids[(k + 1) % n];
        const adj =
          (c.closed || k > 0 ? prev === v : false) ||
          (c.closed || k < n - 1 ? next === v : false);
        if (c.loop) {
          // along the plan's edge only, and the edge stays within the tolerance
          if (!adj) return null;
          const o = prev === v ? next : prev;
          if (segDist(pts[u], pts[o], pts[v]) > opts.tol * 0.1) return null;
        }
        if (adj) c.ids.splice(k, 1);
        else {
          if (c.ids.includes(v)) return null;
          c.ids[k] = v;
          // the line moves by the step: it must not fold back (its turn at v under 120 degrees)
          const a = c.ids[k - 1];
          const b = c.ids[k + 1];
          if (a !== undefined && b !== undefined) {
            const d1: V2 = [pts[v][0] - pts[a][0], pts[v][1] - pts[a][1]];
            const d2: V2 = [pts[b][0] - pts[v][0], pts[b][1] - pts[v][1]];
            const cz =
              (d1[0] * d2[0] + d1[1] * d2[1]) /
              (Math.hypot(...d1) * Math.hypot(...d2) || 1);
            if (cz < -0.5) return null;
          }
        }
        if (c.ids.length < (c.closed ? 3 : 2)) return null;
        // the line moves by no more than the tolerance where u stood (a line without a height
        // feature, a canopy's foot, would otherwise be bent freely)
        if (!c.loop && !c.free) {
          const m = c.ids.length;
          const j = adj ? Math.min(k, m - 1) : k;
          const nb = [c.ids[j - 1], c.ids[j], c.ids[j + 1]].filter(
            (x) => x !== undefined,
          );
          let d = Infinity;
          for (let q = 0; q + 1 < nb.length; q++)
            d = Math.min(d, segDist(pts[u], pts[nb[q]], pts[nb[q + 1]]));
          if (nb.length < 2) d = dist(pts[u], pts[v]);
          if (d > opts.tol) return null;
        }
      }
      // a loop point never moves off the loop into the inside
      if (cu.some((ci) => chains[ci].loop)) {
        /* handled above */
      }
      // the link condition: u and v share exactly the corners of the triangles on their edge
      const nu = new Set<number>();
      const nv = new Set<number>();
      const opp: number[] = [];
      for (const t of tris) {
        if (t.includes(u)) for (const x of t) if (x !== u) nu.add(x);
        if (t.includes(v)) for (const x of t) if (x !== v) nv.add(x);
        if (t.includes(u) && t.includes(v))
          opp.push(t.find((x) => x !== u && x !== v)!);
      }
      for (const x of nu)
        if (x !== v && nv.has(x) && !opp.includes(x)) return null;
      const out: [number, number, number][] = [];
      for (const t of tris) {
        if (t.includes(u) && t.includes(v)) continue;
        if (!t.includes(u)) {
          out.push(t);
          continue;
        }
        const n = t.map((x) => (x === u ? v : x)) as [number, number, number];
        const o = plan(n);
        if (Math.sign(o) !== sgn || Math.abs(o) < 1e-9) return null;
        out.push(n);
      }
      return {
        tris: out,
        chains: newChains,
        kind: "merge" as const,
        gone: u,
        vs: [v],
      };
    };
    // turning: the edge opposite a point standing nearly on it; a line on that edge goes through it
    const turn = (u: number, v: number, w: number) => () => {
      const ti = tris.findIndex(
        (t) => t.includes(u) && t.includes(v) && !t.includes(w),
      );
      if (ti < 0) return null;
      const x = tris[ti].find((y) => y !== u && y !== v)!;
      const own = tris.findIndex(
        (t) => t.includes(u) && t.includes(v) && t.includes(w),
      );
      if (own < 0) return null;
      // u, x, v, w must be a convex quad
      const a1: [number, number, number] = [u, x, w];
      const a2: [number, number, number] = [x, v, w];
      const fix = (t: [number, number, number]) =>
        Math.sign(plan(t)) === sgn ? t : ([t[0], t[2], t[1]] as typeof t);
      const n1 = fix(a1);
      const n2 = fix(a2);
      if (
        Math.abs(plan(n1)) < 1e-9 ||
        Math.abs(plan(n2)) < 1e-9 ||
        segDist(pts[w], pts[u], pts[x]) < 1e-9
      )
        return null;
      // the two new triangles must cover the old two (w and x on opposite sides of u-v, u and v
      // on opposite sides of w-x)
      if (
        orient(pts[u], pts[v], pts[w]) * orient(pts[u], pts[v], pts[x]) >= 0 ||
        orient(pts[w], pts[x], pts[u]) * orient(pts[w], pts[x], pts[v]) >= 0
      )
        return null;
      const newChains = chains.map((c) => ({ ...c, ids: c.ids.slice() }));
      const ci = ce.get(ek(u, v));
      if (ci !== undefined) {
        const c = newChains[ci];
        if (c.loop || c.stay || c.ids.includes(w)) return null;
        // a stated line goes through the point only when it stands within the tolerance of it
        if (!c.free && segDist(pts[w], pts[u], pts[v]) > opts.tol) return null;
        const n = c.ids.length;
        const k = c.ids.indexOf(u);
        const after = c.ids[(k + 1) % n] === v;
        c.ids.splice(after ? k + 1 : k, 0, w);
      }
      // the new edge w-x must not be a line's edge already broken elsewhere
      const out = tris.map((t) => t);
      out[own] = n1;
      out[ti] = n2;
      return {
        tris: out,
        chains: newChains,
        kind: "turn" as const,
        vs: [u, v, w, x],
      };
    };
    // a rib: a long narrow cell (two lines a short way apart) is cut in two across its length, a
    // point at the middle of each long side and the diagonal turned to join them
    const splitEdge = (
      ts: [number, number, number][],
      chs: NetChain[],
      u: number,
      v: number,
      m: number,
    ) => {
      const out: [number, number, number][] = [];
      for (const t of ts) {
        if (!(t.includes(u) && t.includes(v))) {
          out.push(t);
          continue;
        }
        out.push(t.map((x) => (x === v ? m : x)) as [number, number, number]);
        out.push(t.map((x) => (x === u ? m : x)) as [number, number, number]);
      }
      const nc = chs.map((c) => {
        const n = c.ids.length;
        for (let i = 0; i < (c.closed ? n : n - 1); i++) {
          const a = c.ids[i];
          const b = c.ids[(i + 1) % n];
          if ((a === u && b === v) || (a === v && b === u)) {
            const ids = c.ids.slice();
            ids.splice(i + 1, 0, m);
            return { ...c, ids };
          }
        }
        return c;
      });
      return { ts: out, chs: nc };
    };
    const flipEdge = (ts: [number, number, number][], u: number, v: number) => {
      const two = ts
        .map((_, i) => i)
        .filter((i) => ts[i].includes(u) && ts[i].includes(v));
      if (two.length !== 2) return null;
      const w = ts[two[0]].find((y) => y !== u && y !== v)!;
      const x = ts[two[1]].find((y) => y !== u && y !== v)!;
      if (
        orient(pts[u], pts[v], pts[w]) * orient(pts[u], pts[v], pts[x]) >= 0 ||
        orient(pts[w], pts[x], pts[u]) * orient(pts[w], pts[x], pts[v]) >= 0
      )
        return null;
      const fix = (t: [number, number, number]) =>
        Math.sign(plan(t)) === sgn ? t : ([t[0], t[2], t[1]] as typeof t);
      const out = ts.slice();
      out[two[0]] = fix([u, x, w]);
      out[two[1]] = fix([x, v, w]);
      return out;
    };
    const ribOn = (
      ts: [number, number, number][],
      chs: NetChain[],
      a: number,
      b: number,
      c: number,
    ) => {
      // the needle a, b, c: a-b short; b-c a line's edge, a-c the cell's diagonal to d
      const onLine = (u: number, v: number, stay = false) =>
        chs.some((ch) => {
          if (stay && !ch.stay) return false;
          const n = ch.ids.length;
          for (let i = 0; i < (ch.closed ? n : n - 1); i++) {
            const p = ch.ids[i];
            const q = ch.ids[(i + 1) % n];
            if ((p === u && q === v) || (p === v && q === u)) return true;
          }
          return false;
        });
      if (!onLine(b, c) || onLine(a, c)) return null;
      const other = ts.find(
        (t) => t.includes(a) && t.includes(c) && !t.includes(b),
      );
      if (!other) return null;
      const d = other.find((y) => y !== a && y !== c)!;
      if (d === b) return null;
      // (a line another body sits on is not split: its new point would leave the chord)
      if (onLine(b, c, true) || onLine(a, d, true)) return null;
      const mid = (p: number, q: number): V2 => [
        (pts[p][0] + pts[q][0]) / 2,
        (pts[p][1] + pts[q][1]) / 2,
      ];
      const m2 = pts.length;
      const m1 = m2 + 1;
      pts.push(mid(b, c), mid(a, d));
      let s = splitEdge(ts, chs, b, c, m2);
      s = splitEdge(s.ts, s.chs, a, d, m1);
      const f = flipEdge(s.ts, a, c);
      if (!f) return null;
      return { ts: f, chs: s.chs, vs: [a, b, c, d, m1, m2], ms: [m1, m2] };
    };
    // a rib carried on across the narrow cells beside it (rows a few centimetres apart): where its
    // end point leaves a thin face in the next cell, that cell takes a rib too
    const rib = (a: number, b: number, c: number) => () => {
      const base = pts.length;
      const first = ribOn(tris, chains, a, b, c);
      if (!first) return null;
      let st = first;
      const vs = [...first.vs];
      let fresh = first.ms;
      // the cascade keeps its best step (measured round every point it touched)
      const keyOf = (s: typeof st) =>
        underOn(s.ts, ringOf(s.ts, [a, b, c, ...vs]).ring);
      let bestSt = st;
      let bestKey = keyOf(st);
      let bestLen = pts.length;
      for (let step = 0; step < 8 && fresh.length; step++) {
        const F = new Set(fresh);
        const idx = st.ts
          .map((_, i) => i)
          .filter((i) => st.ts[i].some((v) => F.has(v)));
        const fl2 = faceLeast(pts, st.ts, lift, new Set(idx));
        const thin = idx
          .filter((i) => fl2[i].deg < opts.limit)
          .sort((x, y) => fl2[x].deg - fl2[y].deg);
        fresh = [];
        for (const i of thin) {
          const t = st.ts[i];
          const es = [0, 1, 2]
            .map((k) => ({
              a: t[k],
              b: t[(k + 1) % 3],
              c: t[(k + 2) % 3],
              l: dist(pts[t[k]], pts[t[(k + 1) % 3]]),
            }))
            .sort((x, y) => x.l - y.l);
          const S = es[0];
          const nx =
            ribOn(st.ts, st.chs, S.a, S.b, S.c) ??
            ribOn(st.ts, st.chs, S.b, S.a, S.c);
          if (!nx) continue;
          st = nx;
          vs.push(...nx.vs);
          fresh = nx.ms;
          const k = keyOf(st);
          if (cmp(k, bestKey) > 0) {
            bestSt = st;
            bestKey = k;
            bestLen = pts.length;
          }
          break;
        }
      }
      pts.length = bestLen;
      return {
        tris: bestSt.ts,
        chains: bestSt.chs,
        kind: "rib" as const,
        vs: vs.filter((v) => v < bestLen),
        add: pts.slice(base),
      };
    };
    for (const ti of faceTris) {
      const t = tris[ti];
      const P = t.map((i) => pts[i]);
      const es = [0, 1, 2]
        .map((k) => ({
          a: t[k],
          b: t[(k + 1) % 3],
          c: t[(k + 2) % 3],
          l: dist(P[k], P[(k + 1) % 3]),
        }))
        .sort((x, y) => x.l - y.l);
      // the shortest edge's ends, each into the other; then the next edge
      for (const e of es.slice(0, 2)) {
        cand.push(merge(e.a, e.b));
        cand.push(merge(e.b, e.a));
      }
      // the longest edge turned (a cap: its far corner stands nearly on it)
      const L = es[2];
      cand.push(turn(L.a, L.b, L.c));
      // a free edge of it turned
      for (const e of es)
        if (ce.get(ek(e.a, e.b)) === undefined) cand.push(turn(e.a, e.b, e.c));
      // a rib across a long narrow cell (a needle on its short edge)
      const S = es[0];
      cand.push(rib(S.a, S.b, S.c));
      cand.push(rib(S.b, S.a, S.c));
      void T0;
    }
    // the corner's points into any neighbour
    for (const v of tris[wi]) {
      for (const t of tris)
        if (t.includes(v))
          for (const x of t)
            if (x !== v && !edgesOf.has(ek(v, x))) cand.push(merge(v, x));
    }
    let best: {
      tris: [number, number, number][];
      chains: NetChain[];
      kind: "merge" | "turn" | "rib";
      gone?: number;
      add?: V2[];
      key: number[];
      extra: number;
    } | null = null;
    const vsOld = tris[wi].slice();
    const base = pts.length;
    for (const mk of cand) {
      const r = mk();
      if (!r) {
        pts.length = base;
        continue;
      }
      const touched = [...new Set([...vsOld, ...r.vs])];
      const before = ringOf(tris, [
        ...touched,
        ...(r.gone !== undefined ? [r.gone] : []),
      ]);
      const after = ringOf(r.tris, touched);
      // the faces under the limit round it, thinnest first: better when, compared in that order,
      // the first that differs is wider (a face taken out counts as the limit)
      const A = underOn(tris, before.ring);
      const B = underOn(r.tris, after.ring);
      let ok = cmp(B, A) > 0;
      // the gap: the new panels round it stay within gapMax (or no worse than before)
      let g1 = 0;
      if (ok) {
        let g0 = 0;
        // (the thin faces themselves do not count: their gap is what the pass takes out)
        for (const i of before.near)
          if (fl[i].deg >= opts.limit) g0 = Math.max(g0, opts.gap(tris[i]));
        for (const i of after.near) g1 = Math.max(g1, opts.gap(r.tris[i]));
        ok = g1 <= opts.gapMax + 1e-9 || g1 <= g0 + 1e-9;
      }
      pts.length = base;
      if (!ok) continue;
      // the best of them by the same order; then fewer points added, then the smaller gap
      const key = [...B];
      const extra = (r.add?.length ?? 0) + g1;
      if (
        !best ||
        cmp(key, best.key) > 0 ||
        (cmp(key, best.key) === 0 && extra < best.extra)
      )
        best = { ...r, key, extra };
    }
    if (!best) {
      stuck.add(tk(tris[wi]));
      continue;
    }
    if (best.add) {
      for (const q of best.add) {
        pts.push(q);
        added.push(pts.length - 1);
      }
      ribs++;
    }
    tris.length = 0;
    tris.push(...best.tris);
    chains.length = 0;
    chains.push(...best.chains);
    if (best.kind === "merge") {
      merged++;
      gone.push(best.gone!);
    } else if (best.kind === "turn") turned++;
  }
  // what is left under the limit, named by the lines through its corners
  const fl = faceLeast(pts, tris, lift);
  const names = new Map<number, Set<string>>();
  for (const c of chains)
    for (const v of c.ids) {
      const s = names.get(v) ?? new Set<string>();
      s.add(c.name);
      names.set(v, s);
    }
  const left: ThinLeft[] = [];
  const seen = new Set<string>();
  least = 180;
  fl.forEach((f, i) => {
    least = Math.min(least, f.deg);
    if (f.deg >= opts.limit) return;
    const t = tris[i];
    const count = new Map<string, number>();
    for (const v of t)
      for (const n of names.get(v) ?? []) count.set(n, (count.get(n) ?? 0) + 1);
    const lines = [...count.entries()]
      .sort((x, y) => y[1] - x[1])
      .map(([n]) => n)
      .slice(0, 2);
    const at: V2 = [
      (pts[t[0]][0] + pts[t[1]][0] + pts[t[2]][0]) / 3,
      (pts[t[0]][1] + pts[t[1]][1] + pts[t[2]][1]) / 3,
    ];
    const key = `${f.v},${lines.join("|")}`;
    if (seen.has(key)) return;
    seen.add(key);
    left.push({ deg: f.deg, at, lines });
  });
  left.sort((a, b) => a.deg - b.deg);
  return { merged, turned, ribs, added, left, least, gone };
}
