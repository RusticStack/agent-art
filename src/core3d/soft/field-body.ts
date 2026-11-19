// A field body: a signed distance (negative inside) sampled on a grid, closed into a surface by the
// mesh library, its triangles named by the part nearest to them, then faceted to a stated facet
// size (the faceted look: flat facets of irregular triangles). Shared by `branches` and
// `foliage` (soft/branches.ts, soft/foliage.ts).
// Axes: metres, Y up.
import type { MeshKernel } from "../kernel/mesh/index.ts";
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import { cleanData } from "../kernel/mesh/solid.ts";
import { checkMesh } from "../kernel/mesh/validity.ts";
import { collapseTo } from "./collapse.ts";

export interface FieldPart {
  /** Region name (`<op>:<part>`, with `~<material>` when it has one). */
  name: string;
}

export interface FieldBodyIn {
  op: string;
  /** Signed distance at a point, metres, negative inside. */
  dist: (p: Vec3) => number;
  /** Index into `parts` of the part nearest to a point (names its triangle). */
  partAt: (p: Vec3) => number;
  parts: FieldPart[];
  lo: Vec3;
  hi: Vec3;
  /** Grid step, metres. */
  resolution: number;
  /** Mean facet size, metres (square root of twice a triangle's area), or a triangle count. */
  facets: { size?: number; triangles?: number } | false;
  /**
   * Keep the budget: each closed piece is reduced on its own to its share of the budget (by
   * surface), and the smallest pieces are left out (and counted) when the rest cannot fit. The
   * budget is never raised. Default false: the budget rises until the whole surface stays closed.
   */
  strict?: boolean;
  /**
   * The grid's step along y as it changes with height: `[[y, step], ...]` (metres, heights
   * rising), straight between the stops and held beyond them; x and z keep `resolution`. One
   * grid, one closed surface: a tall body can be fine at its foot and coarse up its column.
   */
  yStep?: [number, number][];
}

/** Height to grid index and back for a grid whose step along y changes with height. */
export function yWarp(stops: [number, number][], y0: number, y1: number) {
  const stepAt = (y: number) => {
    if (y <= stops[0][0]) return stops[0][1];
    for (let i = 1; i < stops.length; i++)
      if (y <= stops[i][0]) {
        const t = (y - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0]);
        return stops[i - 1][1] + (stops[i][1] - stops[i - 1][1]) * t;
      }
    return stops[stops.length - 1][1];
  };
  // index u(y) = integral of 1 / step, tabled finely (a hundredth of the smallest step)
  const fine = Math.min(...stops.map((s) => s[1])) / 100;
  const n = Math.max(2, Math.ceil((y1 - y0) / fine) + 1);
  const Y = new Float64Array(n),
    U = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    Y[i] = y0 + ((y1 - y0) * i) / (n - 1);
    if (i)
      U[i] =
        U[i - 1] +
        (Y[i] - Y[i - 1]) * 0.5 * (1 / stepAt(Y[i]) + 1 / stepAt(Y[i - 1]));
  }
  const look = (A: Float64Array, B: Float64Array, v: number) => {
    if (v <= A[0]) return B[0] + (v - A[0]) * ((B[1] - B[0]) / (A[1] - A[0]));
    if (v >= A[n - 1])
      return (
        B[n - 1] +
        (v - A[n - 1]) * ((B[n - 1] - B[n - 2]) / (A[n - 1] - A[n - 2]))
      );
    let lo = 0,
      hi = n - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (A[m] <= v) lo = m;
      else hi = m;
    }
    const t = (v - A[lo]) / (A[hi] - A[lo]);
    return B[lo] + (B[hi] - B[lo]) * t;
  };
  return {
    toU: (y: number) => look(Y, U, y),
    toY: (u: number) => look(U, Y, u),
    /** Grid layers between the two heights. */
    layers: U[n - 1],
  };
}

export interface FieldBodyOut {
  mesh: RegionMesh;
  dense: number;
  /** Triangles of small loose pieces left out (under 2 % of the largest piece). */
  crumbs: number;
  /** Words when the facet budget had to rise to keep the surface closed. */
  raised: string;
  /** Words when a fold of the surface was untangled (empty when none). */
  untangled: string;
  triangles: number;
  pieces: number;
  ms: number;
}

export function areaOf(m: RegionMesh): number {
  const P = m.positions,
    T = m.triangles;
  let a = 0;
  for (let t = 0; t < T.length; t += 3) {
    const i = T[t] * 3,
      j = T[t + 1] * 3,
      k = T[t + 2] * 3;
    const ux = P[j] - P[i],
      uy = P[j + 1] - P[i + 1],
      uz = P[j + 2] - P[i + 2];
    const vx = P[k] - P[i],
      vy = P[k + 1] - P[i + 1],
      vz = P[k + 2] - P[i + 2];
    a +=
      0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
  }
  return a;
}

/** Samples, closes, names and facets a field body. */
export function fieldBody(kernel: MeshKernel, f: FieldBodyIn): FieldBodyOut {
  const t0 = performance.now();
  const lib = kernel.lib;
  // the level-set solids are freed on return (the body is plain data)
  using _scope = lib.scope();
  const sample = (res: number) => {
    const pad = 2 * res;
    const lo = f.lo.map((x) => x - pad) as Vec3;
    const hi = f.hi.map((x) => x + pad) as Vec3;
    if (f.yStep?.length) {
      // a grid in index space: x and z in steps of res, y in steps that change with height
      const k = res / f.resolution;
      const sc = f.yStep.map(([y, s]) => [y, s * k] as [number, number]);
      const pad2 = 2 * Math.max(...sc.map((s) => s[1]));
      const w = yWarp(sc, lo[1] - pad2, hi[1] + pad2);
      const d = cleanData(
        lib.data(
          lib.levelSet(
            (q) => {
              const v = f.dist([q[0] * res, w.toY(q[1]), q[2] * res]);
              return Number.isFinite(v) ? -v : -10;
            },
            [lo[0] / res, w.toU(lo[1]), lo[2] / res],
            [hi[0] / res, w.toU(hi[1]), hi[2] / res],
            1,
          ),
        ),
      );
      const P = Float64Array.from(d.positions);
      for (let i = 0; i < P.length; i += 3) {
        P[i] *= res;
        P[i + 1] = w.toY(P[i + 1]);
        P[i + 2] *= res;
      }
      return { ...d, positions: P };
    }
    return cleanData(
      lib.data(
        lib.levelSet(
          (p) => {
            // far from every part (no part's box holds the point): plainly outside
            const v = f.dist(p);
            return Number.isFinite(v) ? -v : -10;
          },
          lo,
          hi,
          res,
        ),
      ),
    );
  };
  let d = sample(f.resolution);
  if (f.strict && f.facets !== false)
    return strictBody(kernel, f, d, sample, t0);
  // crumbs: pieces under 2 % of the largest (grid noise where a thin wall meets the ground cut)
  let tris = d.triangles;
  const kept = dropCrumbs(tris, d.positions.length / 3, 0.02);
  const crumbs = kept.dropped;
  tris = kept.triangles;
  const dense = tris.length / 3;
  // compacted to the vertices still used
  const use = new Int32Array(d.positions.length / 3).fill(-1);
  const pos: number[] = [];
  let out: Uint32Array = new Uint32Array(tris.length);
  for (let i = 0; i < tris.length; i++) {
    const v = tris[i];
    if (use[v] < 0) {
      use[v] = pos.length / 3;
      pos.push(
        d.positions[v * 3],
        d.positions[v * 3 + 1],
        d.positions[v * 3 + 2],
      );
    }
    out[i] = use[v];
  }
  let P: Float64Array = Float64Array.from(pos);
  let raised = "";
  // the grid's own surface can fold over in a few places: untangled before faceting
  const un = untangle(P, out);
  let untangled = un.crossed
    ? `the grid's surface crossed itself at ${un.crossed / 2} pair(s) of triangles: ${un.left ? `${un.left / 2} pair(s) left after smoothing ${un.moved} vertices` : `untangled by smoothing ${un.moved} vertices`}`
    : "";
  // faceting: the library's quadric reduction to the stated facet size (the kernel's region-aware
  // faceting leaves a field surface this dense unreduced), then compacted again
  if (f.facets !== false && dense > 0) {
    const one: RegionMesh = {
      positions: P,
      triangles: out,
      region: new Uint32Array(dense),
      regions: [],
      hardEdges: new Uint32Array(0),
    };
    const size = f.facets.size ?? 0.25;
    const budget = Math.max(
      12,
      Math.round(f.facets.triangles ?? (2 * areaOf(one)) / (size * size)),
    );
    // a collapse can fold a thin wall (fin) onto itself; then the budget doubles until the
    // reduced surface is closed again (in small steps), else the dense surface stays
    let fallback: { P: Float64Array; T: Uint32Array; b: number } | null = null;
    let accepted = false;
    const clean = (PP: Float64Array, TT: Uint32Array) => {
      if (!edgesClosed(TT)) return false;
      const c = checkMesh({
        positions: PP,
        triangles: TT,
        region: new Uint32Array(TT.length / 3),
        regions: [{ name: `${f.op}:body`, op: f.op }],
        hardEdges: new Uint32Array(0),
      });
      return !!c && (c.ok || /separate piece/.test(c.message ?? ""));
    };
    // the reduction's own folds depend on the collapse order: small steps up first, then doubling
    const steps = [
      1, 1.06, 1.13, 1.21, 1.3, 1.45, 1.65, 2, 2.5, 3.2, 4, 6, 8, 16,
    ];
    for (
      let n = 0;
      n < steps.length && Math.round(budget * steps[n]) < dense;
      n++
    ) {
      const b = Math.round(budget * steps[n]);
      if (n >= 1 && n <= 6) {
        // the library's reduction folded: our own collapse (closed by construction) is tried at
        // this budget before the library's is
        const c = collapseTo(P, out, b);
        let ok = edgesClosed(c.triangles) && clean(c.positions, c.triangles);
        if (!ok && edgesClosed(c.triangles)) {
          const u2 = untangle(c.positions, c.triangles, 8);
          ok = !!u2.crossed && !u2.left && clean(c.positions, c.triangles);
        }
        if (ok) {
          P = c.positions;
          out = c.triangles;
          if (n > 1)
            raised = `facet budget raised ${steps[n]} times (${budget} to ${b}) to keep it closed`;
          fallback = null;
          accepted = true;
          break;
        }
      }
      const red0 = kernel.lib.simplify(P, out, b, 0.012);
      const use2 = new Int32Array(P.length / 3).fill(-1);
      const pos2: number[] = [];
      for (let i = 0; i < red0.length; i++) {
        const v = red0[i];
        if (use2[v] < 0) {
          use2[v] = pos2.length / 3;
          pos2.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]);
        }
        red0[i] = use2[v];
      }
      const P2 = Float64Array.from(pos2);
      // a collapse on a rough (displaced) surface can leave a zero-volume pair of facing twin
      // triangles; both go, the surface round them stays closed
      let red: Uint32Array = dropTwins(red0);
      if (!edgesClosed(red)) red = red0;
      if (!edgesClosed(red)) continue;
      let ok = clean(P2, red);
      if (!ok) {
        // a collapse that leaves a small fold: untangled in place before the budget doubles
        const u2 = untangle(P2, red, 4);
        if (u2.crossed && !u2.left) {
          ok = clean(P2, red);
          if (ok)
            untangled = [
              untangled,
              `faceting folded ${u2.crossed / 2} pair(s) of triangles: untangled by smoothing ${u2.moved} vertices`,
            ]
              .filter(Boolean)
              .join("; ");
        }
      }
      if (ok) {
        P = P2;
        out = red;
        if (n > 0)
          raised = `facet budget raised ${steps[n]} times (${budget} to ${b}) to keep it closed`;
        fallback = null;
        accepted = true;
        break;
      }
      fallback ??= { P: P2, T: red, b };
    }
    if (!accepted && budget < dense) {
      // no clean reduction: when the grid's own surface already crosses itself, the first
      // edge-closed reduction serves as well; else the grid's surface stays
      if (fallback && !clean(P, out)) {
        raised = `the grid's surface crosses itself (a wall or root folds into another): reduced to ${fallback.T.length / 3} anyway`;
        P = fallback.P;
        out = fallback.T;
      } else
        raised = `no clean reduction up to ${budget * 16} triangles: left at the grid's ${dense}`;
    }
  }
  const T = out.length / 3;
  const region = new Uint32Array(T);
  for (let t = 0; t < T; t++) {
    const c: Vec3 = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      const v = out[t * 3 + k] * 3;
      c[0] += P[v] / 3;
      c[1] += P[v + 1] / 3;
      c[2] += P[v + 2] / 3;
    }
    region[t] = f.partAt(c);
  }
  // only the parts that own triangles, in their stated order
  const used = [...new Set(region)].sort((a, b) => a - b);
  const remap = new Map(used.map((r, i) => [r, i]));
  for (let t = 0; t < T; t++) region[t] = remap.get(region[t])!;
  const mesh: RegionMesh = {
    positions: P,
    triangles: out,
    region,
    regions: used.map((r) => ({
      name: f.parts[r].name,
      op: f.op,
    })),
    hardEdges: new Uint32Array(0),
  };
  mesh.check = checkMesh(mesh);
  return {
    mesh,
    dense,
    crumbs,
    raised,
    untangled,
    triangles: mesh.triangles.length / 3,
    pieces: mesh.check?.pieces ?? 1,
    ms: performance.now() - t0,
  };
}

/** The grid's triangles without crumbs, compacted to the vertices they use. */
function compact(d: { positions: ArrayLike<number>; triangles: Uint32Array }) {
  const kept = dropCrumbs(d.triangles, d.positions.length / 3, 0.02);
  const tris = kept.triangles;
  const use = new Int32Array(d.positions.length / 3).fill(-1);
  const pos: number[] = [];
  const out = new Uint32Array(tris.length);
  for (let i = 0; i < tris.length; i++) {
    const v = tris[i];
    if (use[v] < 0) {
      use[v] = pos.length / 3;
      pos.push(
        d.positions[v * 3],
        d.positions[v * 3 + 1],
        d.positions[v * 3 + 2],
      );
    }
    out[i] = use[v];
  }
  return { P: Float64Array.from(pos), T: out, crumbs: kept.dropped };
}

/**
 * The strict path: the budget kept. The grid's surface is sampled again on coarser grids (a
 * closed surface at any step) until every piece reduces cleanly to its share; the smallest
 * pieces are left out when the shares do not fit, and the reply says so.
 */
function strictBody(
  kernel: MeshKernel,
  f: FieldBodyIn,
  d0: { positions: ArrayLike<number>; triangles: Uint32Array },
  sample: (res: number) => {
    positions: ArrayLike<number>;
    triangles: Uint32Array;
  },
  t0: number,
): FieldBodyOut {
  const facets = f.facets as { size?: number; triangles?: number };
  const first = compact(d0);
  const dense = first.T.length / 3;
  const size = facets.size ?? 0.25;
  const budget = Math.max(
    12,
    Math.round(
      facets.triangles ??
        (2 *
          areaOf({
            positions: first.P,
            triangles: first.T,
            region: new Uint32Array(dense),
            regions: [],
            hardEdges: new Uint32Array(0),
          })) /
          (size * size),
    ),
  );
  let best: {
    P: Float64Array;
    T: Uint32Array;
    words: string;
    failed: number;
    lost: number;
    untangled: string;
    crumbs: number;
  } | null = null;
  for (const k of [12, 6, 3, 1.8, 1.2, 0.8, 0.55]) {
    const res = f.resolution * Math.sqrt(Math.max(1, dense / (k * budget)));
    const g = res === f.resolution ? first : compact(sample(res));
    if (!g.T.length) continue;
    const un = untangle(g.P, g.T);
    const r = facetByPiece(kernel, g.P, g.T, budget);
    const grid =
      res > f.resolution * 1.001
        ? `grid ${Math.round(res * 1000) / 1000} m for the budget (from ${Math.round(f.resolution * 1000) / 1000} m); `
        : "";
    const cand = {
      P: r.P,
      T: r.T,
      words: grid + r.words,
      failed: r.failed,
      lost: r.lost,
      untangled: un.crossed
        ? `the grid's surface crossed itself at ${un.crossed / 2} pair(s) of triangles: ${un.left ? `${un.left / 2} pair(s) left after smoothing ${un.moved} vertices` : `untangled by smoothing ${un.moved} vertices`}`
        : "",
      crumbs: g.crumbs,
    };
    // within the budget first, then the least surface left out; a grid that keeps the budget and
    // loses under 3 % of the surface ends the search
    const score = (c: { lost: number; T: Uint32Array }) =>
      c.lost + (c.T.length / 3 > budget ? 2 : 0);
    if (!best || score(cand) < score(best) - 1e-9) best = cand;
    if (score(cand) < 0.03) break;
  }
  // pieces the coarser grid broke off a thin limb (under 2 % of the largest) are left out, stated
  const off = dropCrumbs(best!.T, best!.P.length / 3, 0.02);
  if (off.dropped)
    best!.words += `; ${off.dropped} triangles in small pieces broken off thin parts by the grid left out`;
  const P = best!.P,
    out = off.dropped ? off.triangles : best!.T;
  const T = out.length / 3;
  const region = new Uint32Array(T);
  for (let t = 0; t < T; t++) {
    const c: Vec3 = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      const v = out[t * 3 + k] * 3;
      c[0] += P[v] / 3;
      c[1] += P[v + 1] / 3;
      c[2] += P[v + 2] / 3;
    }
    region[t] = f.partAt(c);
  }
  const used = [...new Set(region)].sort((a, b) => a - b);
  const remap = new Map(used.map((r, i) => [r, i]));
  for (let t = 0; t < T; t++) region[t] = remap.get(region[t])!;
  const mesh: RegionMesh = {
    positions: P,
    triangles: out,
    region,
    regions: used.map((r) => ({ name: f.parts[r].name, op: f.op })),
    hardEdges: new Uint32Array(0),
  };
  mesh.check = checkMesh(mesh);
  return {
    mesh,
    dense,
    crumbs: first.crumbs,
    raised: best!.words,
    untangled: best!.untangled,
    triangles: T,
    pieces: mesh.check?.pieces ?? 1,
    ms: performance.now() - t0,
  };
}

/** Smallest triangle count a closed piece is reduced to. */
const PIECE_MIN = 20;

/**
 * Faceting that keeps a triangle budget: the surface split into its closed pieces, each reduced
 * on its own to its share of the budget (by surface area, at least PIECE_MIN); when the shares do
 * not fit, the smallest pieces are left out. A piece whose reduction does not stay closed and
 * clean is tried with a looser error, then with up to a quarter over its share; what that overspends is
 * taken back by leaving out more of the smallest pieces. The words state the budget, the count
 * and what was left out.
 */
export function facetByPiece(
  kernel: MeshKernel,
  P: Float64Array,
  T: Uint32Array,
  budget: number,
): {
  P: Float64Array;
  T: Uint32Array;
  words: string;
  dropped: number;
  failed: number;
  /** Share of the surface left out, 0 to 1. */
  lost: number;
} {
  const V = P.length / 3;
  const parent = new Int32Array(V).map((_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  for (let t = 0; t < T.length; t += 3) {
    const a = find(T[t]);
    for (let k = 1; k < 3; k++) {
      const b = find(T[t + k]);
      if (a !== b) parent[b] = a;
    }
  }
  const byRoot = new Map<number, number[]>();
  for (let t = 0; t < T.length / 3; t++) {
    const r = find(T[t * 3]);
    let l = byRoot.get(r);
    if (!l) byRoot.set(r, (l = []));
    l.push(t);
  }
  const triArea = (t: number) => {
    const i = T[t * 3] * 3,
      j = T[t * 3 + 1] * 3,
      k = T[t * 3 + 2] * 3;
    const ux = P[j] - P[i],
      uy = P[j + 1] - P[i + 1],
      uz = P[j + 2] - P[i + 2];
    const vx = P[k] - P[i],
      vy = P[k + 1] - P[i + 1],
      vz = P[k + 2] - P[i + 2];
    return (
      0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx)
    );
  };
  const pieces = [...byRoot.values()]
    .map((tris) => ({ tris, area: tris.reduce((s, t) => s + triArea(t), 0) }))
    .sort((a, b) => b.area - a.area);
  const totalArea = pieces.reduce((s, p) => s + p.area, 0);
  // shares by area; the smallest pieces go while the shares do not fit
  let keep = pieces.length;
  const shareOf = (n: number) => {
    const A = pieces.slice(0, n).reduce((s, p) => s + p.area, 0);
    return pieces
      .slice(0, n)
      .map((p) =>
        Math.min(
          p.tris.length,
          Math.max(PIECE_MIN, Math.floor((budget * p.area) / A)),
        ),
      );
  };
  let shares = shareOf(keep);
  while (keep > 1 && shares.reduce((s, x) => s + x, 0) > budget) {
    keep--;
    shares = shareOf(keep);
  }
  const outP: number[] = [];
  const outT: number[] = [];
  const made: { P: number[]; T: number[]; area: number }[] = [];
  let over = 0,
    failed = 0;
  for (let i = 0; i < keep; i++) {
    // the piece as its own compact mesh
    const map = new Map<number, number>();
    const pp: number[] = [];
    const tt = new Uint32Array(pieces[i].tris.length * 3);
    pieces[i].tris.forEach((t, n) => {
      for (let k = 0; k < 3; k++) {
        const v = T[t * 3 + k];
        let m = map.get(v);
        if (m === undefined) {
          m = pp.length / 3;
          map.set(v, m);
          pp.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]);
        }
        tt[n * 3 + k] = m;
      }
    });
    const P0 = Float64Array.from(pp);
    let best: { P: Float64Array; T: Uint32Array } | null = null;
    if (tt.length / 3 <= shares[i]) best = { P: P0, T: tt };
    // the library's reduction first (quick); then our own collapse that keeps the surface closed
    const tries: [number, number][] = [];
    for (const grow of [1, 1.12, 1.25])
      for (const err of [0.03, 0.12, -1, 0.4]) tries.push([grow, err]);
    for (const [grow, err] of tries) {
      if (best) break;
      const target = Math.round(shares[i] * grow);
      if (target >= tt.length / 3) {
        best = { P: P0, T: tt };
        break;
      }
      let P2: Float64Array, red: Uint32Array;
      if (err < 0) {
        const c = collapseTo(P0, tt, target);
        P2 = c.positions;
        red = c.triangles;
      } else {
        const red0 = kernel.lib.simplify(P0, tt, target, err);
        if (red0.length / 3 > target * 1.08) continue;
        const use = new Int32Array(P0.length / 3).fill(-1);
        const p2: number[] = [];
        for (let k = 0; k < red0.length; k++) {
          const v = red0[k];
          if (use[v] < 0) {
            use[v] = p2.length / 3;
            p2.push(P0[v * 3], P0[v * 3 + 1], P0[v * 3 + 2]);
          }
          red0[k] = use[v];
        }
        red = dropTwins(red0);
        if (!edgesClosed(red)) red = red0;
        P2 = Float64Array.from(p2);
      }
      if (red.length / 3 > target * 1.08) continue;
      if (red.length < 12 || !edgesClosed(red)) continue;
      const R = red;
      const ok = () => {
        const c = checkMesh({
          positions: P2,
          triangles: R,
          region: new Uint32Array(R.length / 3),
          regions: [{ name: "piece", op: "piece" }],
          hardEdges: new Uint32Array(0),
        });
        return !!c && (c.ok || /separate piece/.test(c.message ?? ""));
      };
      if (ok()) best = { P: P2, T: R };
      else {
        const u = untangle(P2, R, 4);
        if (u.crossed && !u.left && ok()) best = { P: P2, T: R };
      }
    }
    if (!best) {
      // no clean reduction at twice the share: the piece is left out (counted below)
      failed++;
      made.push({ P: [], T: [], area: pieces[i].area });
      continue;
    }
    over += Math.max(0, best.T.length / 3 - shares[i]);
    made.push({ P: [...best.P], T: [...best.T], area: pieces[i].area });
  }
  // overspend taken back from the smallest pieces kept
  let total = made.reduce((s, m) => s + m.T.length / 3, 0);
  for (let i = made.length - 1; i > 0 && total > budget; i--) {
    total -= made[i].T.length / 3;
    made[i] = { P: [], T: [], area: made[i].area };
  }
  let droppedN = pieces.length - keep,
    droppedA = pieces.slice(keep).reduce((s, p) => s + p.area, 0);
  for (const m of made) {
    if (!m.T.length) {
      droppedN++;
      droppedA += m.area;
      continue;
    }
    const v0 = outP.length / 3;
    outP.push(...m.P);
    for (const x of m.T) outT.push(x + v0);
  }
  const n = outT.length / 3;
  const words = `budget ${budget} triangles kept: ${n} in ${pieces.length - droppedN} closed piece(s)${
    droppedN
      ? `; left out the ${droppedN} smallest piece(s) (${((100 * droppedA) / Math.max(1e-9, totalArea)).toFixed(1)} % of the surface) to stay within it`
      : ""
  }${over ? `; ${over} triangles over the shares of pieces that needed them, taken from the smallest` : ""}`;
  return {
    P: Float64Array.from(outP),
    T: Uint32Array.from(outT),
    words,
    dropped: droppedN,
    failed,
    lost: droppedA / Math.max(1e-9, totalArea),
  };
}

/** The triangles that cross another (every one, not only the first few of the check's list). */
function crossing(P: Float64Array, T: Uint32Array): number[] {
  const c = checkMesh(
    {
      positions: P,
      triangles: T,
      region: new Uint32Array(T.length / 3),
      regions: [{ name: "body", op: "body" }],
      hardEdges: new Uint32Array(0),
    },
    { listLimit: 1e7 },
  );
  const out: number[] = [];
  for (const f of c.faults)
    if (f.kind === "self-intersection") out.push(...f.triangles);
  return out;
}

/**
 * Untangles a surface that crosses itself in small folds (the library's grid moves points that lie
 * near the surface onto it, and where a thin wall, a sharp cut or a steep groove meets that, a
 * fold can cross a neighbour): the corners of each crossing triangle and their neighbours are
 * moved toward the mean of their neighbours, a ring wider each round, until nothing crosses.
 * Positions change; the triangles do not. Returns the vertices moved, or -1 when it could not.
 */
export function untangle(
  P: Float64Array,
  T: Uint32Array,
  rounds = 6,
): { moved: number; crossed: number; left: number } {
  let bad = crossing(P, T);
  const crossed = bad.length;
  if (!bad.length) return { moved: 0, crossed: 0, left: 0 };
  const V = P.length / 3;
  const nb: number[][] = Array.from({ length: V }, () => []);
  for (let t = 0; t < T.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = T[t + k],
        b = T[t + ((k + 1) % 3)];
      nb[a].push(b);
      nb[b].push(a);
    }
  const movedSet = new Set<number>();
  for (let r = 0; r < rounds && bad.length; r++) {
    let ring = new Set<number>();
    for (const t of bad) for (let k = 0; k < 3; k++) ring.add(T[t * 3 + k]);
    for (let g = 0; g <= r; g++) {
      const next = new Set(ring);
      for (const v of ring) for (const w of nb[v]) next.add(w);
      ring = next;
    }
    for (let pass = 0; pass < 4; pass++)
      for (const v of ring) {
        const n = nb[v];
        if (!n.length) continue;
        const m = [0, 0, 0];
        for (const w of n) for (let k = 0; k < 3; k++) m[k] += P[w * 3 + k];
        for (let k = 0; k < 3; k++)
          P[v * 3 + k] += 0.6 * (m[k] / n.length - P[v * 3 + k]);
        movedSet.add(v);
      }
    bad = crossing(P, T);
  }
  return { moved: movedSet.size, crossed, left: bad.length };
}

/** Without the triangles whose three corners another triangle also has (both copies go). */
function dropTwins(T: Uint32Array): Uint32Array {
  const key = (t: number) =>
    [T[t], T[t + 1], T[t + 2]].sort((a, b) => a - b).join();
  const n = new Map<string, number>();
  for (let t = 0; t < T.length; t += 3) n.set(key(t), (n.get(key(t)) ?? 0) + 1);
  const keep: number[] = [];
  for (let t = 0; t < T.length; t += 3)
    if (n.get(key(t)) === 1) keep.push(T[t], T[t + 1], T[t + 2]);
  return Uint32Array.from(keep);
}

/** Every edge used exactly twice, once each way (closed and consistently wound; pieces allowed). */
export function edgesClosed(T: Uint32Array): boolean {
  const seen = new Map<number, number>();
  let V = 0;
  for (let i = 0; i < T.length; i++) V = Math.max(V, T[i] + 1);
  for (let t = 0; t < T.length; t += 3) {
    if (T[t] === T[t + 1] || T[t + 1] === T[t + 2] || T[t] === T[t + 2])
      return false;
    for (let k = 0; k < 3; k++) {
      const a = T[t + k],
        b = T[t + ((k + 1) % 3)];
      const key = a * V + b;
      if (seen.has(key)) return false;
      seen.set(key, 1);
    }
  }
  for (const key of seen.keys()) {
    const a = Math.floor(key / V),
      b = key % V;
    if (!seen.has(b * V + a)) return false;
  }
  return true;
}

/** Triangles of the pieces (joined by shared vertices) with at least `share` of the largest's. */
function dropCrumbs(
  T: Uint32Array,
  V: number,
  share: number,
): { triangles: Uint32Array; dropped: number } {
  const parent = new Int32Array(V).map((_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  for (let t = 0; t < T.length; t += 3) {
    const a = find(T[t]);
    for (let k = 1; k < 3; k++) {
      const b = find(T[t + k]);
      if (a !== b) parent[b] = a;
    }
  }
  const count = new Map<number, number>();
  for (let t = 0; t < T.length; t += 3) {
    const r = find(T[t]);
    count.set(r, (count.get(r) ?? 0) + 1);
  }
  const most = Math.max(0, ...count.values());
  const keep: number[] = [];
  let dropped = 0;
  for (let t = 0; t < T.length; t += 3) {
    if ((count.get(find(T[t])) ?? 0) >= most * share)
      keep.push(T[t], T[t + 1], T[t + 2]);
    else dropped++;
  }
  return { triangles: Uint32Array.from(keep), dropped };
}

/** Polynomial smooth minimum over a width of `k` metres (a blended union). */
export function smin(a: number, b: number, k: number): number {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/** A bin grid over boxes: the boxes that can touch a point. */
export class BoxBins {
  private cell: number;
  private lo: Vec3;
  private n: [number, number, number];
  private bins: number[][];
  constructor(boxes: { lo: Vec3; hi: Vec3 }[], cell: number) {
    const lo: Vec3 = [Infinity, Infinity, Infinity];
    const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const b of boxes)
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], b.lo[k]);
        hi[k] = Math.max(hi[k], b.hi[k]);
      }
    this.cell = cell;
    this.lo = lo;
    this.n = [0, 1, 2].map((k) =>
      Math.max(1, Math.ceil((hi[k] - lo[k]) / cell)),
    ) as [number, number, number];
    this.bins = Array.from(
      { length: this.n[0] * this.n[1] * this.n[2] },
      () => [],
    );
    boxes.forEach((b, i) => {
      const a = [0, 1, 2].map((k) => this.idx(b.lo[k], k));
      const z = [0, 1, 2].map((k) => this.idx(b.hi[k], k));
      for (let x = a[0]; x <= z[0]; x++)
        for (let y = a[1]; y <= z[1]; y++)
          for (let w = a[2]; w <= z[2]; w++)
            this.bins[(x * this.n[1] + y) * this.n[2] + w].push(i);
    });
  }
  private idx(v: number, k: number): number {
    return Math.min(
      this.n[k] - 1,
      Math.max(0, Math.floor((v - this.lo[k]) / this.cell)),
    );
  }
  /** Boxes whose bin holds the point (empty outside every box's bins). */
  at(p: Vec3): number[] {
    for (let k = 0; k < 3; k++)
      if (p[k] < this.lo[k] || p[k] > this.lo[k] + this.n[k] * this.cell)
        return [];
    return this.bins[
      (this.idx(p[0], 0) * this.n[1] + this.idx(p[1], 1)) * this.n[2] +
        this.idx(p[2], 2)
    ];
  }
}
