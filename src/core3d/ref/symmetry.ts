// Points and lines of a mirror-symmetric subject lifted to 3D from one perspective picture.
// The symmetry plane is x = 0 (asset axes: +x is the asset's left, +y up, +z forward).
// A point and its mirror twin seen in one picture are two rays through one camera: the twin of a
// point on ray A lies on ray B, which fixes both. A point on a known plane needs one ray.
//
// What one picture of a symmetric subject fixes: the pairs fix only the vanishing point of the
// x axis (every line joining a point to its twin passes through it). Focal length and the turn
// of the subject about its own x axis are free unless something else is stated: an edge stated
// parallel to the subject's y or z axis (`along`), or a model silhouette (camera.ts). The solver
// reports when the field of view is not fixed by what was stated.
import type { Basis } from "./campairs.ts";
import type { V3 } from "./camera.ts";

export type Px = [number, number];
export type Plane = { point: V3; normal: V3 };

export const SYMMETRY_PLANE: Plane = { point: [0, 0, 0], normal: [1, 0, 0] };

const D2R = Math.PI / 180;

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const addv = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: V3): V3 => mul(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1));
export const mirrorX = (a: V3): V3 => [-a[0], a[1], a[2]];

/** Picture position of a world point, or null behind the camera. */
export function projectB(B: Basis, X: V3): Px | null {
  const d = sub(X, B.P);
  const z = dot(d, B.f);
  if (z <= 1e-9) return null;
  return [B.cx + (B.F * dot(d, B.r)) / z, B.cy - (B.F * dot(d, B.u)) / z];
}

/** Unit direction (world) of the ray through a picture point. */
export function rayOf(B: Basis, p: Px): V3 {
  const x = (p[0] - B.cx) / B.F;
  const y = -(p[1] - B.cy) / B.F;
  return unit(addv(addv(mul(B.r, x), mul(B.u, y)), B.f));
}

/** Where the ray through a picture point meets a plane; null when parallel or behind. */
export function liftOnPlane(B: Basis, p: Px, plane: Plane): V3 | null {
  const d = rayOf(B, p);
  const den = dot(d, plane.normal);
  if (Math.abs(den) < 1e-12) return null;
  const s = dot(sub(plane.point, B.P), plane.normal) / den;
  if (s <= 0) return null;
  return addv(B.P, mul(d, s));
}

export type Lifted = {
  /** The point on the first ray's side (the asset's left when named "left"). */
  at: V3;
  /** Root mean square distance of the two reprojections from what was marked, px. */
  residualPx: number;
  /** A point came out behind the camera. */
  behind: boolean;
};

/** Mean reprojection distance of X at `a` and its mirror twin at `b`, px. */
export function pairRes(B: Basis, X: V3, a: Px, b: Px): number {
  const p = projectB(B, X);
  const q = projectB(B, mirrorX(X));
  if (!p || !q) return 1e6;
  return Math.sqrt(
    (Math.hypot(p[0] - a[0], p[1] - a[1]) ** 2 +
      Math.hypot(q[0] - b[0], q[1] - b[1]) ** 2) /
      2,
  );
}

/** Closed form: X on ray a, its twin nearest ray b (least squares in 3D), midpoint of both. */
export function pairClosed(B: Basis, a: Px, b: Px): { X: V3; behind: boolean } {
  const da = rayOf(B, a);
  const db = rayOf(B, b);
  // M(P + s da) = P + t db  ->  s M(da) - t db = P - M(P)
  const mda = mirrorX(da);
  const rhs = sub(B.P, mirrorX(B.P));
  const a11 = dot(mda, mda);
  const a12 = -dot(mda, db);
  const a22 = dot(db, db);
  const b1 = dot(mda, rhs);
  const b2 = -dot(db, rhs);
  const det = a11 * a22 - a12 * a12;
  if (Math.abs(det) < 1e-14) return { X: addv(B.P, da), behind: true };
  const s = (b1 * a22 - a12 * b2) / det;
  const t = (a11 * b2 - a12 * b1) / det;
  const X1 = addv(B.P, mul(da, s));
  const X2 = mirrorX(addv(B.P, mul(db, t)));
  return { X: mul(addv(X1, X2), 0.5), behind: s <= 0 || t <= 0 };
}

/** Lift one mirrored pair through a known camera: the 3D point that fits both marks best. */
export function liftPair(B: Basis, a: Px, b: Px): Lifted {
  const c = pairClosed(B, a, b);
  let X = c.X;
  // Gauss-Newton on the four reprojection residuals
  const res = (Y: V3): number[] => {
    const p = projectB(B, Y);
    const q = projectB(B, mirrorX(Y));
    if (!p || !q) return [1e3, 1e3, 1e3, 1e3];
    return [p[0] - a[0], p[1] - a[1], q[0] - b[0], q[1] - b[1]];
  };
  const scale = Math.max(1e-6, Math.hypot(...sub(X, B.P)) * 1e-6);
  for (let it = 0; it < 8 && !c.behind; it++) {
    const r0 = res(X);
    const J: number[][] = [0, 1, 2].map((k) => {
      const Y: V3 = [X[0], X[1], X[2]];
      Y[k] += scale;
      return res(Y).map((v, i) => (v - r0[i]) / scale);
    });
    const A = [0, 1, 2].map((i) =>
      [0, 1, 2].map((j) => J[i].reduce((s, v, m) => s + v * J[j][m], 0)),
    );
    const g = [0, 1, 2].map((i) => J[i].reduce((s, v, m) => s + v * r0[m], 0));
    const step = solve(
      A.map((row, i) => row.map((v, j) => (i === j ? v * 1.0001 + 1e-12 : v))),
      g,
    );
    if (!step) break;
    const X2: V3 = [X[0] - step[0], X[1] - step[1], X[2] - step[2]];
    if (pairRes(B, X2, a, b) > pairRes(B, X, a, b)) break;
    X = X2;
  }
  return { at: X, residualPx: pairRes(B, X, a, b), behind: c.behind };
}

/**
 * Mirrored pairs' share of a camera fit's score, px: the mean over pairs of a robust distance
 * (c log(1 + d / c), c = 3 % of the picture diagonal) where d is how far the two rays miss a
 * symmetric point.
 */
export function mirrorCost(
  B: Basis,
  pairs: SymPairObs[],
  W: number,
  H: number,
): number {
  const k = 0.03 * Math.hypot(W, H);
  let s = 0;
  for (const q of pairs) {
    const c = pairClosed(B, q.left, q.right);
    const d = c.behind ? Math.hypot(W, H) : pairRes(B, c.X, q.left, q.right);
    s += k * Math.log(1 + d / k);
  }
  return pairs.length ? s / pairs.length : 0;
}

/** Dense linear solve (Gaussian elimination with partial pivoting); null when singular. */
export function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++)
      if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-18) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) {
      const k = M[r][c] / M[c][c];
      if (k) for (let q = c; q <= n; q++) M[r][q] -= k * M[c][q];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let q = r + 1; q < n; q++) s -= M[r][q] * x[q];
    x[r] = s / M[r][r];
  }
  return x;
}

/** The vanishing point of world +x as a homogeneous picture point. */
export function vanishingX(B: Basis): V3 {
  const a = B.r[0];
  const b = B.u[0];
  const c = B.f[0];
  return [B.cx * c + B.F * a, B.cy * c - B.F * b, c];
}

/** Picture line (homogeneous) through a point and the x vanishing point. */
function epiLine(B: Basis, p: Px): V3 {
  return cross([p[0], p[1], 1], vanishingX(B));
}

export type LiftedLine = {
  /** 3D points along the first line (the asset's left for a left/right pair). */
  points: V3[];
  /** Residual per point, px. */
  residualPx: number[];
  /** Picture points of the first line that found no twin on the second (ends that do not overlap). */
  unmatched: number;
};

/** Densify a polyline to about `step` px between points. */
export function densify(pts: Px[], step: number, closed = false): Px[] {
  const src = closed ? [...pts, pts[0]] : pts;
  const out: Px[] = [];
  for (let i = 0; i + 1 < src.length; i++) {
    const a = src[i];
    const b = src[i + 1];
    const n = Math.max(
      1,
      Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step),
    );
    for (let k = 0; k < n; k++)
      out.push([
        a[0] + ((b[0] - a[0]) * k) / n,
        a[1] + ((b[1] - a[1]) * k) / n,
      ]);
  }
  if (!closed) out.push(src[src.length - 1]);
  return out;
}

/**
 * Lift a traced line and its traced mirror twin. The twin of each point of `a` is where the line
 * through it and the x vanishing point crosses `b` (the symmetry constraint finds the pairs, they
 * are not typed); then each pair is lifted. `step` px between lifted points.
 */
export function liftLinePair(
  B: Basis,
  a: Px[],
  b: Px[],
  opt: { step?: number; closedA?: boolean; closedB?: boolean } = {},
): LiftedLine {
  const A = densify(a, opt.step ?? 6, opt.closedA);
  const Bs = opt.closedB ? [...b, b[0]] : b;
  const out: V3[] = [];
  const res: number[] = [];
  let unmatched = 0;
  let prevK = -1;
  for (const p of A) {
    const l = epiLine(B, p);
    // crossings with the twin polyline; prefer the one nearest along the twin to the last one
    const hits: { q: Px; k: number }[] = [];
    for (let i = 0; i + 1 < Bs.length; i++) {
      const s0 = l[0] * Bs[i][0] + l[1] * Bs[i][1] + l[2];
      const s1 = l[0] * Bs[i + 1][0] + l[1] * Bs[i + 1][1] + l[2];
      if ((s0 <= 0 && s1 >= 0) || (s0 >= 0 && s1 <= 0)) {
        const t = s0 === s1 ? 0 : s0 / (s0 - s1);
        hits.push({
          q: [
            Bs[i][0] + (Bs[i + 1][0] - Bs[i][0]) * t,
            Bs[i][1] + (Bs[i + 1][1] - Bs[i][1]) * t,
          ],
          k: i + t,
        });
      }
    }
    if (!hits.length && !opt.closedB) {
      // an end of the twin within 1.5 px of the line still counts (marks are rounded)
      const ln = Math.hypot(l[0], l[1]) || 1;
      for (const [q, k] of [
        [Bs[0], 0],
        [Bs[Bs.length - 1], Bs.length - 1],
      ] as [Px, number][])
        if (Math.abs(l[0] * q[0] + l[1] * q[1] + l[2]) / ln < 1.5)
          hits.push({ q, k });
    }
    if (!hits.length) {
      unmatched++;
      continue;
    }
    let best = hits[0];
    if (hits.length > 1) {
      // nearest in picture to the point, or nearest along the twin to the previous match
      const score = (h: { q: Px; k: number }) =>
        prevK >= 0
          ? Math.abs(h.k - prevK)
          : Math.hypot(h.q[0] - p[0], h.q[1] - p[1]);
      best = hits.reduce((x, y) => (score(y) < score(x) ? y : x));
    }
    prevK = best.k;
    const L = liftPair(B, p, best.q);
    if (L.behind) {
      unmatched++;
      continue;
    }
    out.push(L.at);
    res.push(L.residualPx);
  }
  return { points: out, residualPx: res, unmatched };
}

/** Lift a traced line that lies in a known plane (one ray per point). */
export function liftLineOnPlane(
  B: Basis,
  a: Px[],
  plane: Plane,
  opt: { step?: number; closed?: boolean } = {},
): LiftedLine {
  const A = densify(a, opt.step ?? 6, opt.closed);
  const pts: V3[] = [];
  let unmatched = 0;
  for (const p of A) {
    const X = liftOnPlane(B, p, plane);
    if (X) pts.push(X);
    else unmatched++;
  }
  return { points: pts, residualPx: pts.map(() => 0), unmatched };
}

/** Plane through three points. */
export function planeThrough(a: V3, b: V3, c: V3): Plane {
  return { point: a, normal: unit(cross(sub(b, a), sub(c, a))) };
}

/**
 * Least-squares plane through three or more points: the normal is the direction of least spread
 * (smallest eigenvector of the scatter, by inverse iteration). `residual` is each point's signed
 * distance from the plane, metres.
 */
export function planeFit(pts: V3[]): Plane & { residual: number[] } {
  if (pts.length < 3) throw new Error("a plane needs at least 3 points");
  const c: V3 = [0, 1, 2].map(
    (k) => pts.reduce((s, p) => s + p[k], 0) / pts.length,
  ) as V3;
  const S = [0, 1, 2].map((i) =>
    [0, 1, 2].map((j) =>
      pts.reduce((s, p) => s + (p[i] - c[i]) * (p[j] - c[j]), 0),
    ),
  );
  const tr = S[0][0] + S[1][1] + S[2][2] || 1;
  // inverse iteration on S + eps I: converges to the smallest eigenvector
  const A = S.map((r, i) => r.map((v, j) => v + (i === j ? 1e-9 * tr : 0)));
  // start: the normal of the three points farthest apart (well away from the plane's directions)
  let n: V3 = unit(
    cross(sub(pts[1], pts[0]), sub(pts[pts.length - 1], pts[0])),
  );
  if (!Number.isFinite(n[0]) || Math.hypot(...n) < 0.5) n = [0, 1, 0];
  n = unit(addv(n, [1e-3, 2e-3, 3e-3]));
  for (let it = 0; it < 40; it++) {
    const x = solve(A, n);
    if (!x) break;
    n = unit(x as V3);
  }
  if (n[1] < 0 || (n[1] === 0 && n[0] < 0)) n = mul(n, -1);
  return {
    point: c,
    normal: n,
    residual: pts.map((p) => dot(sub(p, c), n)),
  };
}

/** The plane with this normal through a point. */
export function planeAt(normal: V3, point: V3): Plane {
  return { point, normal: unit(normal) };
}

/**
 * A point on the ray of `p` nearest a 3D polyline (a hidden twin on a lifted line). Returns the
 * point on the ray and how far it misses the line, metres.
 */
export function liftNearLine(
  B: Basis,
  p: Px,
  line: V3[],
): { at: V3; missM: number } | null {
  const d = rayOf(B, p);
  let best: { at: V3; missM: number } | null = null;
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i];
    const e = sub(line[i + 1], a);
    // closest points between the ray P + s d (s > 0) and the segment a + t e (0 <= t <= 1)
    const w = sub(B.P, a);
    const A11 = dot(d, d);
    const A12 = -dot(d, e);
    const A22 = dot(e, e);
    const b1 = -dot(d, w);
    const b2 = dot(e, w);
    const det = A11 * A22 - A12 * A12;
    let s: number;
    let t: number;
    if (Math.abs(det) < 1e-14) {
      t = 0;
      s = b1 / A11;
    } else {
      s = (b1 * A22 - A12 * b2) / det;
      t = (A11 * b2 - A12 * b1) / det;
    }
    t = Math.max(0, Math.min(1, t));
    // re-solve s for the clamped t
    const q = addv(a, mul(e, t));
    s = Math.max(1e-6, dot(sub(q, B.P), d));
    const X = addv(B.P, mul(d, s));
    const miss = Math.hypot(...sub(X, q));
    if (!best || miss < best.missM) best = { at: X, missM: miss };
  }
  return best;
}

/**
 * A point on the ray of `p` whose stated coordinates match a target (`same: {y: 0.4}` puts it at
 * height 0.4 m): least squares along the ray. Returns the point and the rms miss, metres.
 */
export function liftSame(
  B: Basis,
  p: Px,
  want: Partial<Record<0 | 1 | 2, number>>,
): { at: V3; missM: number } | null {
  const d = rayOf(B, p);
  let num = 0;
  let den = 0;
  const ks = Object.keys(want).map(Number) as (0 | 1 | 2)[];
  for (const k of ks) {
    num += d[k] * ((want[k] as number) - B.P[k]);
    den += d[k] * d[k];
  }
  if (den < 1e-12) return null;
  const s = num / den;
  if (s <= 0) return null;
  const X = addv(B.P, mul(d, s));
  const miss = Math.sqrt(
    ks.reduce((a: number, k) => a + (X[k] - (want[k] as number)) ** 2, 0) /
      ks.length,
  );
  return { at: X, missM: miss };
}

// ---------------------------------------------------------------- camera from symmetry
// The solve itself (all evidence in one) is in camsolve.ts.
export { solveSymmetry } from "./camsolve.ts";
export type { SymOptions, SymPoint, SymSolve } from "./camsolve.ts";

export type SymPairObs = { name: string; left: Px; right: Px };
export type CentreObs = { name: string; at: Px };
export type AlongStatement = {
  from: string;
  to: string;
  /** The line from -> to is parallel to this axis of the subject. For "z" the sign counts: to is ahead. */
  axis: "x" | "y" | "z";
};

export type Cam0 = { r: V3; u: V3; f: V3 };

export function rodrigues(w: V3, v: V3): V3 {
  const th = Math.hypot(w[0], w[1], w[2]);
  if (th < 1e-12) return v;
  const k = mul(w, 1 / th);
  const c = Math.cos(th);
  const s = Math.sin(th);
  return addv(
    addv(mul(v, c), mul(cross(k, v), s)),
    mul(k, dot(k, v) * (1 - c)),
  );
}

export function cost(r: number[]): number {
  let s = 0;
  for (const x of r) s += x * x;
  return s;
}

/** Levenberg-Marquardt over the free entries of v. */
export function lm(
  f: (v: number[]) => number[],
  v0: number[],
  free: number[],
  iters: number,
): { v: number[]; c: number } {
  let v = v0.slice();
  let r = f(v);
  let c = cost(r);
  let lam = 1e-3;
  for (let it = 0; it < iters; it++) {
    const J: number[][] = free.map((k) => {
      const h = 1e-6 * Math.max(1, Math.abs(v[k]));
      const w = v.slice();
      w[k] += h;
      const r2 = f(w);
      return r2.map((x, i) => (x - r[i]) / h);
    });
    const n = free.length;
    const A: number[][] = Array.from({ length: n }, (_, i) =>
      Array.from({ length: n }, (_, j) => {
        let s = 0;
        const a = J[i];
        const b = J[j];
        for (let q = 0; q < a.length; q++) s += a[q] * b[q];
        return s;
      }),
    );
    const g = J.map((a) => a.reduce((s, x, q) => s + x * r[q], 0));
    let improved = false;
    for (let tries = 0; tries < 8; tries++) {
      const D = A.map((row, i) =>
        row.map((x, j) => (i === j ? x + lam * (x + 1e-9) : x)),
      );
      const step = solve(D, g);
      if (!step) {
        lam *= 10;
        continue;
      }
      const w = v.slice();
      free.forEach((k, i) => (w[k] -= step[i]));
      const r2 = f(w);
      const c2 = cost(r2);
      if (c2 < c) {
        const rel = (c - c2) / Math.max(1e-12, c);
        v = w;
        r = r2;
        c = c2;
        lam = Math.max(1e-9, lam / 3);
        improved = true;
        if (rel < 1e-10) it = iters;
        break;
      }
      lam *= 10;
    }
    if (!improved) break;
  }
  return { v, c };
}

export function lookAt(dir: V3, roll: number): Cam0 {
  const f = mul(unit(dir), -1);
  let up: V3 = [0, 1, 0];
  if (Math.abs(f[1]) > 0.999) up = [0, 0, -1];
  let r = unit(cross(f, up));
  let u = cross(r, f);
  const k = roll * D2R;
  const r2 = addv(mul(r, Math.cos(k)), mul(u, Math.sin(k)));
  u = sub(mul(u, Math.cos(k)), mul(r, Math.sin(k)));
  r = r2;
  return { r, u, f };
}

export function dirOf(az: number, el: number): V3 {
  return [
    Math.sin(az * D2R) * Math.cos(el * D2R),
    Math.sin(el * D2R),
    Math.cos(az * D2R) * Math.cos(el * D2R),
  ];
}

/** The camera in the look service's form (position, target, fov; matrix and projection when needed). */
export function lookOfBasis(
  B: Basis,
  W: number,
  H: number,
  target: V3,
): {
  fov: number;
  position: V3;
  target: V3;
  matrix: number[];
  projection?: number[];
} {
  const fov = (2 * Math.atan(H / 2 / B.F)) / D2R;
  // target on the optical axis at the depth of the given point
  const depth = dot(sub(target, B.P), B.f);
  const tgt = addv(B.P, mul(B.f, depth));
  const r7 = (x: number) => Math.round(x * 1e7) / 1e7;
  const z = mul(B.f, -1);
  const out: {
    fov: number;
    position: V3;
    target: V3;
    matrix: number[];
    projection?: number[];
  } = {
    fov: Math.round(fov * 1000) / 1000,
    position: B.P.map(r7) as V3,
    target: tgt.map(r7) as V3,
    matrix: [
      B.r[0],
      B.r[1],
      B.r[2],
      0,
      B.u[0],
      B.u[1],
      B.u[2],
      0,
      z[0],
      z[1],
      z[2],
      0,
      B.P[0],
      B.P[1],
      B.P[2],
      1,
    ].map(r7),
  };
  const sx = B.cx - W / 2;
  const sy = B.cy - H / 2;
  if (Math.abs(sx) > 0.01 || Math.abs(sy) > 0.01) {
    const far = depth * 3 + 10;
    const near = Math.max(far / 20000, 1e-4);
    const t = Math.tan((fov * D2R) / 2);
    const aspect = W / H;
    const ox = (2 * sx) / W;
    const oy = (-2 * sy) / H;
    out.projection = [
      1 / (t * aspect),
      0,
      0,
      0,
      0,
      1 / t,
      0,
      0,
      -ox,
      -oy,
      -(far + near) / (far - near),
      -1,
      0,
      0,
      (-2 * far * near) / (far - near),
      0,
    ].map(r7);
  }
  return out;
}
