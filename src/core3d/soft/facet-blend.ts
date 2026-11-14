// Seeded faceting of blends and other soft meshes: rounds narrower than the facet size.
// A round whose band (where the surface turns) is narrower than the stated size would be cut by
// seeds into a saw-tooth. Such bands are found from the form: at every vertex the normals within
// 0.3 of the size are compared; where they turn more than 50 degrees in one direction only (a
// fold, not a dome), the vertex is in a narrow band. The middle of each band (where the normal is
// halfway between the two sides) is traced as a line and handed to the seeded method as a kept
// line, so the round becomes one hard edge. Lines shorter than the size are dropped.
import type { SeededOptions } from "../kernel/mesh/seeded.ts";
import type { Vec3 } from "../kernel/mesh/types.ts";
import {
  dist,
  dot,
  metres,
  PointGrid,
  pointOf,
  vertexNormals,
} from "./geom.ts";
import type { FacetBodyOptions } from "./join.ts";
import type { SoftBody } from "./types.ts";

interface Fold {
  e: Vec3;
  mid: number;
}

/** Largest eigenvector of a symmetric 3x3 matrix (power iteration) and the two largest eigenvalues. */
function principal(M: number[]): { e: Vec3; l1: number; l2: number } {
  let v: Vec3 = [0.57735, 0.57735, 0.57735];
  const mul = (x: Vec3): Vec3 => [
    M[0] * x[0] + M[1] * x[1] + M[2] * x[2],
    M[3] * x[0] + M[4] * x[1] + M[5] * x[2],
    M[6] * x[0] + M[7] * x[1] + M[8] * x[2],
  ];
  for (let i = 0; i < 40; i++) {
    const w = mul(v);
    const l = Math.hypot(w[0], w[1], w[2]) || 1;
    v = [w[0] / l, w[1] / l, w[2] / l];
  }
  const l1 = dot(v, mul(v));
  const tr = M[0] + M[4] + M[8];
  return { e: v, l1, l2: Math.max(0, tr - l1) };
}

export function blendLines(
  body: SoftBody,
  opts: FacetBodyOptions,
): { options?: Partial<SeededOptions>; report?: string[] } {
  if (typeof opts.size !== "number") return {};
  const size = opts.size;
  const m = body.mesh;
  const P = m.positions;
  const V = P.length / 3;
  if (V < 50) return {};
  const N = vertexNormals(m);
  const n = (v: number): Vec3 => [N[v * 3], N[v * 3 + 1], N[v * 3 + 2]];
  const rho = 0.3 * size;
  const grid = new PointGrid(P, rho);
  const folds: (Fold | null)[] = new Array(V).fill(null);
  let count = 0;
  for (let v = 0; v < V; v++) {
    const near = grid.within(pointOf(P, v), rho);
    if (near.length < 4) continue;
    const mean: Vec3 = [0, 0, 0];
    for (const u of near)
      for (let k = 0; k < 3; k++) mean[k] += N[u * 3 + k] / near.length;
    const M = new Array(9).fill(0);
    for (const u of near) {
      const d = [
        N[u * 3] - mean[0],
        N[u * 3 + 1] - mean[1],
        N[u * 3 + 2] - mean[2],
      ];
      for (let a = 0; a < 3; a++)
        for (let b = 0; b < 3; b++) M[a * 3 + b] += d[a] * d[b];
    }
    const { e, l1, l2 } = principal(M);
    if (!(l1 > 0) || l2 > 0.3 * l1) continue;
    let lo = Infinity;
    let hi = -Infinity;
    for (const u of near) {
      const x = dot(n(u), e);
      lo = Math.min(lo, x);
      hi = Math.max(hi, x);
    }
    // a turn of more than 50 degrees across the ball
    if (hi - lo < 2 * Math.sin((25 * Math.PI) / 180)) continue;
    folds[v] = { e, mid: (hi + lo) / 2 };
    count++;
  }
  if (!count) return {};
  // zero crossings of (normal . e - mid) along edges between fold vertices
  const T = m.triangles;
  const cross = new Map<string, Vec3>();
  const ek = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
  const crossing = (a: number, b: number): Vec3 | null => {
    const fa = folds[a];
    const fb = folds[b];
    if (!fa || !fb) return null;
    const key = ek(a, b);
    if (cross.has(key)) return cross.get(key) as Vec3;
    const e = fa.e;
    const s = dot(fb.e, e) < 0 ? -1 : 1;
    const ga = dot(n(a), e) - fa.mid;
    const gb = dot(n(b), e) - s * fb.mid;
    if (ga * gb >= 0) return null;
    const t = ga / (ga - gb);
    const pa = pointOf(P, a);
    const pb = pointOf(P, b);
    const q: Vec3 = [
      pa[0] + (pb[0] - pa[0]) * t,
      pa[1] + (pb[1] - pa[1]) * t,
      pa[2] + (pb[2] - pa[2]) * t,
    ];
    cross.set(key, q);
    return q;
  };
  const adj = new Map<string, string[]>();
  for (let t = 0; t < T.length; t += 3) {
    const ks: string[] = [];
    for (let k = 0; k < 3; k++) {
      const a = T[t + k];
      const b = T[t + ((k + 1) % 3)];
      if (crossing(a, b)) ks.push(ek(a, b));
    }
    if (ks.length !== 2) continue;
    (adj.get(ks[0]) ?? adj.set(ks[0], []).get(ks[0])!).push(ks[1]);
    (adj.get(ks[1]) ?? adj.set(ks[1], []).get(ks[1])!).push(ks[0]);
  }
  // chain into polylines
  const used = new Set<string>();
  const chains: Vec3[][] = [];
  const starts = [...adj.keys()].sort(
    (a, b) => adj.get(a)!.length - adj.get(b)!.length,
  );
  for (const s of starts) {
    if (used.has(s)) continue;
    const run = [s];
    used.add(s);
    let cur = s;
    for (;;) {
      const nx = (adj.get(cur) ?? []).find((x) => !used.has(x));
      if (!nx) break;
      used.add(nx);
      run.push(nx);
      cur = nx;
    }
    // and the other way from the start
    cur = s;
    for (;;) {
      const nx = (adj.get(cur) ?? []).find((x) => !used.has(x));
      if (!nx) break;
      used.add(nx);
      run.unshift(nx);
      cur = nx;
    }
    const pts = run.map((k) => cross.get(k) as Vec3);
    let L = 0;
    for (let i = 0; i + 1 < pts.length; i++) L += dist(pts[i], pts[i + 1]);
    if (L >= size) chains.push(simplify(pts, 0.05 * size));
  }
  if (!chains.length) return {};
  // one line per band: a chain running beside a longer one (within 0.4 of the size) is the same band
  const lenOf = (c: Vec3[]) =>
    c.reduce((a, p, i) => a + (i ? dist(c[i - 1], p) : 0), 0);
  chains.sort((a, b) => lenOf(b) - lenOf(a));
  const kept: Vec3[][] = [];
  for (const c of chains) {
    const near = c.filter((p) =>
      kept.some((k) =>
        k.some((q, i) => i > 0 && segDist(p, k[i - 1], q) < 0.4 * size),
      ),
    ).length;
    if (near < 0.5 * c.length) kept.push(c);
  }
  const lines = kept.map((points, i) => ({ name: `round${i + 1}`, points }));
  return {
    options: { lines: [...(opts.lines ?? []), ...lines] },
    report: [
      `rounds narrower than the size ${metres(size)}: ${lines.length} kept as hard edges (${lines.map((l) => metres(l.points.reduce((a, p, i, arr) => a + (i ? dist(arr[i - 1], p) : 0), 0))).join(", ")} long).`,
    ],
  };
}

function segDist(p: Vec3, a: Vec3, b: Vec3): number {
  const ab: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const l2 = dot(ab, ab) || 1e-30;
  const t = Math.max(
    0,
    Math.min(
      1,
      ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) /
        l2,
    ),
  );
  return dist(p, [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t]);
}

/** Douglas-Peucker. */
function simplify(p: Vec3[], tol: number): Vec3[] {
  if (p.length < 3) return p;
  const keep = new Uint8Array(p.length);
  keep[0] = 1;
  keep[p.length - 1] = 1;
  const rec = (a: number, b: number) => {
    let worst = -1;
    let wi = -1;
    const A = p[a];
    const B = p[b];
    const ab: Vec3 = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
    const l2 = dot(ab, ab) || 1e-30;
    for (let i = a + 1; i < b; i++) {
      const ap: Vec3 = [p[i][0] - A[0], p[i][1] - A[1], p[i][2] - A[2]];
      const t = Math.max(0, Math.min(1, dot(ap, ab) / l2));
      const d = dist(p[i], [
        A[0] + ab[0] * t,
        A[1] + ab[1] * t,
        A[2] + ab[2] * t,
      ]);
      if (d > worst) {
        worst = d;
        wi = i;
      }
    }
    if (worst > tol && wi > 0) {
      keep[wi] = 1;
      rec(a, wi);
      rec(wi, b);
    }
  };
  rec(0, p.length - 1);
  return p.filter((_, i) => keep[i]);
}
