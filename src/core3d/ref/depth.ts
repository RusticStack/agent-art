// Depth from a second, perspective picture of a hard model. The model already matches one plain
// view (its outlines sit on the side picture), so what a second picture adds is what that view
// cannot show: how wide each body is, where it sits across, how round a round part is and how
// its section turns at the edges.
//
// 1. The camera of the second picture from point pairs: "this point of the model is at this
//    picture point". Points on the model's mid-plane or on a side plane whose place is known do
//    not depend on the widths still to be found. Unknowns: turn (3), place (3), field of view
//    (1, bounded). Solved by Levenberg-Marquardt from many starts; the field of view is then
//    profiled over its range, and a second camera that fits about as well is named.
// 2. The width of a named body: the lines of the body's side outlines, carried along the
//    across axis, are searched in the picture for edges that run the way the outline does there.
//    The votes per across position give the far and near sides as seen.
// 3. Round parts: the limbs of a round body for each radius tried, searched the same way.
// 4. The section's turn at the near side: one narrow edge (sharp), a broad shading ramp (round)
//    or two edges with a flat band between (chamfer).
import type { Raster } from "../backends/picture.ts";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import type { Basis } from "./campairs.ts";
import { gradAt, gradient } from "./edges.ts";
import type { Gradient } from "./edges.ts";

type V3 = [number, number, number];
type V2 = [number, number];

const D2R = Math.PI / 180;
const mm = (v: number) => (v * 1000).toFixed(1);

// ---------------------------------------------------------------- small linear algebra

function rodrigues(w: V3): number[] {
  const th = Math.hypot(w[0], w[1], w[2]);
  if (th < 1e-12) return [1, -w[2], w[1], w[2], 1, -w[0], -w[1], w[0], 1];
  const k = [w[0] / th, w[1] / th, w[2] / th];
  const s = Math.sin(th);
  const c = 1 - Math.cos(th);
  const K = [0, -k[2]!, k[1]!, k[2]!, 0, -k[0]!, -k[1]!, k[0]!, 0];
  const K2 = mul3(K, K);
  const R: number[] = [];
  for (let i = 0; i < 9; i++)
    R.push((i % 4 === 0 ? 1 : 0) + s * K[i]! + c * K2[i]!);
  return R;
}

function mul3(A: number[], B: number[]): number[] {
  const R = new Array<number>(9).fill(0);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++)
      for (let k = 0; k < 3; k++)
        R[3 * i + j]! += A[3 * i + k]! * B[3 * k + j]!;
  return R;
}

/** Solve A x = b (n x n, row-major) by elimination with pivoting; null when singular. */
function solve(A: number[], b: number[], n: number): number[] | null {
  const M = A.slice();
  const x = b.slice();
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++)
      if (Math.abs(M[r * n + c]!) > Math.abs(M[p * n + c]!)) p = r;
    if (Math.abs(M[p * n + c]!) < 1e-300) return null;
    if (p !== c) {
      for (let k = 0; k < n; k++) {
        const t = M[c * n + k]!;
        M[c * n + k] = M[p * n + k]!;
        M[p * n + k] = t;
      }
      const t = x[c]!;
      x[c] = x[p]!;
      x[p] = t;
    }
    for (let r = c + 1; r < n; r++) {
      const f = M[r * n + c]! / M[c * n + c]!;
      if (!f) continue;
      for (let k = c; k < n; k++) M[r * n + k]! -= f * M[c * n + k]!;
      x[r]! -= f * x[c]!;
    }
  }
  for (let c = n - 1; c >= 0; c--) {
    let s = x[c]!;
    for (let k = c + 1; k < n; k++) s -= M[c * n + k]! * x[k]!;
    x[c] = s / M[c * n + c]!;
  }
  return x;
}

/** Eigenvalues of a symmetric 3 x 3 matrix (Jacobi sweeps), largest first. */
function eig3(S: number[]): number[] {
  const A = S.slice();
  for (let sweep = 0; sweep < 30; sweep++) {
    let off = 0;
    for (const [p, q] of [
      [0, 1],
      [0, 2],
      [1, 2],
    ] as const) {
      const apq = A[3 * p + q]!;
      off += apq * apq;
      if (Math.abs(apq) < 1e-300) continue;
      const th = (A[3 * q + q]! - A[3 * p + p]!) / (2 * apq);
      const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
      const c = 1 / Math.sqrt(t * t + 1);
      const s = t * c;
      for (let k = 0; k < 3; k++) {
        const akp = A[3 * k + p]!;
        const akq = A[3 * k + q]!;
        A[3 * k + p] = c * akp - s * akq;
        A[3 * k + q] = s * akp + c * akq;
      }
      for (let k = 0; k < 3; k++) {
        const apk = A[3 * p + k]!;
        const aqk = A[3 * q + k]!;
        A[3 * p + k] = c * apk - s * aqk;
        A[3 * q + k] = s * apk + c * aqk;
      }
    }
    if (off < 1e-30) break;
  }
  return [A[0]!, A[4]!, A[8]!].sort((a, b) => b - a);
}

// ---------------------------------------------------------------- camera from point pairs

export type PointPair = {
  name: string;
  /** Model point, metres. */
  model: V3;
  /** Picture point, px (pixel centres at i + 0.5). */
  picture: V2;
  /**
   * The point's x (across) is not known: it is solved, one value for every pair of this group
   * (the side of one body). `model[0]` is the start.
   */
  free?: string;
};

export type PairResidual = {
  name: string;
  px: number;
  picture: V2;
  projected: V2;
};

export type PointCamera = {
  basis: Basis;
  fov: number;
  rmsPx: number;
  worst: PairResidual;
  pairs: PairResidual[];
  /** Whether the pairs fix the field of view inside the stated range. */
  fovFixed: boolean;
  /** Field of view range (degrees) whose fit stays within 0.5 px (or 25 %) of the best. */
  fovFits: [number, number];
  /** Another camera from the starts that fits about as well (view direction apart). */
  second?: { rmsPx: number; apartDeg: number };
  /** Pairs far off where the others agree: dropping one alone cuts the rms by over half. */
  disagree: string[];
  /** Free groups: x solved per group, metres, beside the model's start. */
  groups: { name: string; x: number; model: number; pairs: number }[];
  lines: string[];
};

export class DepthRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DepthRefusal";
  }
}

/** Camera, and the across place (x, metres) of each free group of pairs. */
type CamState = { Q: number[]; t: V3; F: number; gx: number[] };

function proj(
  s: CamState,
  X: V3,
  cx: number,
  cy: number,
): [number, number, number] {
  const Q = s.Q;
  const a = Q[0]! * X[0] + Q[1]! * X[1] + Q[2]! * X[2] + s.t[0];
  const b = Q[3]! * X[0] + Q[4]! * X[1] + Q[5]! * X[2] + s.t[1];
  const c = Q[6]! * X[0] + Q[7]! * X[1] + Q[8]! * X[2] + s.t[2];
  const z = -c;
  return [cx + (s.F * a) / z, cy - (s.F * b) / z, z];
}

function basisOf(s: CamState, cx: number, cy: number): Basis {
  const Q = s.Q;
  const r: V3 = [Q[0]!, Q[1]!, Q[2]!];
  const u: V3 = [Q[3]!, Q[4]!, Q[5]!];
  const f: V3 = [-Q[6]!, -Q[7]!, -Q[8]!];
  // P = -Q^T t
  const P: V3 = [
    -(Q[0]! * s.t[0] + Q[3]! * s.t[1] + Q[6]! * s.t[2]),
    -(Q[1]! * s.t[0] + Q[4]! * s.t[1] + Q[7]! * s.t[2]),
    -(Q[2]! * s.t[0] + Q[5]! * s.t[1] + Q[8]! * s.t[2]),
  ];
  return { P, r, u, f, F: s.F, cx, cy };
}

function stateFromPose(P: V3, f: V3, roll: number, F: number): CamState {
  let up: V3 = [0, 1, 0];
  if (Math.abs(f[1]) > 0.98) up = [0, 0, -1];
  let r: V3 = [
    f[1] * up[2] - f[2] * up[1],
    f[2] * up[0] - f[0] * up[2],
    f[0] * up[1] - f[1] * up[0],
  ];
  const rl = Math.hypot(...r);
  r = [r[0] / rl, r[1] / rl, r[2] / rl];
  let u: V3 = [
    r[1] * f[2] - r[2] * f[1],
    r[2] * f[0] - r[0] * f[2],
    r[0] * f[1] - r[1] * f[0],
  ];
  const cs = Math.cos(roll);
  const sn = Math.sin(roll);
  const r2: V3 = [
    r[0] * cs + u[0] * sn,
    r[1] * cs + u[1] * sn,
    r[2] * cs + u[2] * sn,
  ];
  u = [u[0] * cs - r[0] * sn, u[1] * cs - r[1] * sn, u[2] * cs - r[2] * sn];
  r = r2;
  const Q = [r[0], r[1], r[2], u[0], u[1], u[2], -f[0], -f[1], -f[2]];
  const t: V3 = [
    -(Q[0]! * P[0] + Q[1]! * P[1] + Q[2]! * P[2]),
    -(Q[3]! * P[0] + Q[4]! * P[1] + Q[5]! * P[2]),
    -(Q[6]! * P[0] + Q[7]! * P[1] + Q[8]! * P[2]),
  ];
  return { Q, t, F, gx: [] };
}

type Fit = { s: CamState; cost: number };

/** The model point of a pair with its group's x put in. */
const pointOf = (pr: PointPair, gi: number, s: CamState): V3 =>
  gi < 0 ? pr.model : [s.gx[gi]!, pr.model[1], pr.model[2]];

/**
 * Levenberg-Marquardt over turn (a small turn applied to the current one), place and, unless
 * `fixF`, the focal length in the bounded form log F = mid + half tanh(k).
 */
function lm(
  start: CamState,
  pairs: PointPair[],
  cx: number,
  cy: number,
  logF: [number, number],
  fixF: boolean,
  scale: number,
  groupOf: number[] = [],
): Fit {
  const G = start.gx.length;
  const mid = (logF[0] + logF[1]) / 2;
  const half = Math.max(1e-9, (logF[1] - logF[0]) / 2);
  const kOf = (F: number) => {
    const v = Math.min(
      0.999999,
      Math.max(-0.999999, (Math.log(F) - mid) / half),
    );
    return Math.atanh(v);
  };
  // the free entries of p: turn, place, focal unless fixed, then the group x values
  const free: number[] = [0, 1, 2, 3, 4, 5];
  if (!fixF) free.push(6);
  for (let g = 0; g < G; g++) free.push(7 + g);
  const n = free.length;
  let Q0 = start.Q.slice();
  let p = [
    0,
    0,
    0,
    start.t[0],
    start.t[1],
    start.t[2],
    kOf(start.F),
    ...start.gx,
  ];
  const stateOf = (q: number[]): CamState => ({
    Q: mul3(rodrigues([q[0]!, q[1]!, q[2]!]), Q0),
    t: [q[3]!, q[4]!, q[5]!],
    F: fixF ? start.F : Math.exp(mid + half * Math.tanh(q[6]!)),
    gx: q.slice(7, 7 + G),
  });
  const big = 1e4;
  const res = (q: number[]): number[] => {
    const s = stateOf(q);
    const r: number[] = [];
    for (let i = 0; i < pairs.length; i++) {
      const pr = pairs[i]!;
      const [x, y, z] = proj(s, pointOf(pr, groupOf[i] ?? -1, s), cx, cy);
      if (!(z > 1e-6 * scale)) r.push(big, big);
      else r.push(x - pr.picture[0], y - pr.picture[1]);
    }
    return r;
  };
  const sq = (r: number[]) => r.reduce((a, v) => a + v * v, 0);
  let r = res(p);
  let cost = sq(r);
  let lambda = 1e-3;
  const stepOf = (j: number) =>
    j < 3 ? 1e-6 : j < 6 ? 1e-6 * scale : j === 6 ? 1e-5 : 1e-6 * scale;
  for (let it = 0; it < 150; it++) {
    const m = r.length;
    const J: number[][] = [];
    for (const j of free) {
      const q = p.slice();
      q[j]! += stepOf(j);
      const rj = res(q);
      J.push(rj.map((v, i) => (v - r[i]!) / stepOf(j)));
    }
    const A = new Array<number>(n * n).fill(0);
    const g = new Array<number>(n).fill(0);
    for (let a = 0; a < n; a++) {
      for (let i = 0; i < m; i++) g[a]! += J[a]![i]! * r[i]!;
      for (let b = a; b < n; b++) {
        let s = 0;
        for (let i = 0; i < m; i++) s += J[a]![i]! * J[b]![i]!;
        A[a * n + b] = s;
        A[b * n + a] = s;
      }
    }
    let better = false;
    while (lambda < 1e12) {
      const D = A.slice();
      for (let a = 0; a < n; a++)
        D[a * n + a]! += lambda * (A[a * n + a]! + 1e-12);
      const d = solve(
        D,
        g.map((v) => -v),
        n,
      );
      if (!d) {
        lambda *= 10;
        continue;
      }
      const q = p.slice();
      for (let a = 0; a < n; a++) q[free[a]!]! += d[a]!;
      const rq = res(q);
      const cq = sq(rq);
      if (cq < cost) {
        better = cost - cq > 1e-12 * (1 + cost);
        p = q;
        r = rq;
        cost = cq;
        lambda = Math.max(1e-9, lambda / 3);
        // rebase the turn so the small-turn form stays small
        const s = stateOf(p);
        Q0 = s.Q;
        p[0] = 0;
        p[1] = 0;
        p[2] = 0;
        break;
      }
      lambda *= 4;
    }
    if (!better) break;
  }
  return { s: stateOf(p), cost };
}

/** Points on a sphere, about evenly spread. */
function sphere(n: number): V3[] {
  const out: V3[] = [];
  const g = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n;
    const r = Math.sqrt(1 - y * y);
    out.push([Math.cos(g * i) * r, y, Math.sin(g * i) * r]);
  }
  return out;
}

const fovOfF = (F: number, H: number) => (2 * Math.atan(H / 2 / F)) / D2R;
const fOfFov = (fov: number, H: number) => H / 2 / Math.tan((fov * D2R) / 2);

/**
 * The camera of a perspective picture from point pairs. `fov` bounds the field of view
 * (degrees; default 5 to 90). Refused, with the reason, when the pairs cannot fix a camera.
 */
export function solvePointCamera(
  pairs: PointPair[],
  W: number,
  H: number,
  opts: { fov?: [number, number]; starts?: number } = {},
): PointCamera {
  const N = pairs.length;
  if (N < 4)
    throw new DepthRefusal(
      `camera refused: ${N} pair(s); a camera has 7 unknowns (turn 3, place 3, field of view 1), so it needs 4 pairs at least, spread over the model. Add pairs: a hole centre, an outline corner, a fastener.`,
    );
  const names = new Set<string>();
  for (const p of pairs) {
    if (names.has(p.name))
      throw new DepthRefusal(`camera refused: pair name "${p.name}" twice.`);
    names.add(p.name);
  }
  // model points: spread and shape
  const C: V3 = [0, 0, 0];
  for (const p of pairs) for (let k = 0; k < 3; k++) C[k]! += p.model[k]! / N;
  const S = new Array<number>(9).fill(0);
  let spread = 0;
  for (const p of pairs) {
    const d = [p.model[0] - C[0], p.model[1] - C[1], p.model[2] - C[2]];
    spread = Math.max(spread, Math.hypot(d[0]!, d[1]!, d[2]!));
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++) S[3 * i + j]! += (d[i]! * d[j]!) / N;
  }
  const ev = eig3(S);
  if (!(spread > 0) || ev[1]! < 1e-4 * ev[0]!)
    throw new DepthRefusal(
      `camera refused: the ${N} model points lie on one line (or one point); a turn about that line is not fixed. Add a pair off the line (another corner or a hole away from it).`,
    );
  let pc: V2 = [0, 0];
  for (const p of pairs)
    pc = [pc[0] + p.picture[0] / N, pc[1] + p.picture[1] / N];
  let pspread = 0;
  for (const p of pairs)
    pspread = Math.max(
      pspread,
      Math.hypot(p.picture[0] - pc[0], p.picture[1] - pc[1]),
    );
  if (pspread < 10)
    throw new DepthRefusal(
      `camera refused: the picture points lie within ${pspread.toFixed(1)} px of each other; pick points spread over the picture of the model.`,
    );
  const planar = ev[2]! < 1e-4 * ev[0]!;
  // free groups: x solved per group; at least one pair must hold a known x
  const gNames: string[] = [];
  const groupOf = pairs.map((p) => {
    if (!p.free) return -1;
    let g = gNames.indexOf(p.free);
    if (g < 0) {
      g = gNames.length;
      gNames.push(p.free);
    }
    return g;
  });
  if (gNames.length && groupOf.every((g) => g >= 0))
    throw new DepthRefusal(
      `camera refused: every pair has a free x, so the camera can slide across with them. Give at least two pairs whose x is known (a point on the mid-plane x = 0, or on a side whose place you trust) without "free".`,
    );
  if (N - groupOf.filter((g) => g >= 0).length < 2 && gNames.length)
    throw new DepthRefusal(
      `camera refused: only ${N - groupOf.filter((g) => g >= 0).length} pair with a known x; give 2 at least.`,
    );
  const gx0 = gNames.map((n) => {
    const xs = pairs.filter((p) => p.free === n).map((p) => p.model[0]);
    return xs.reduce((a, b) => a + b, 0) / xs.length;
  });
  const unknowns = 7 + gNames.length;
  if (2 * N < unknowns + 1)
    throw new DepthRefusal(
      `camera refused: ${N} pairs give ${2 * N} numbers for ${unknowns} unknowns (camera 7, one x per free group: ${gNames.length}); add pairs.`,
    );
  const fovB: [number, number] = opts.fov ?? [5, 90];
  const stated = !!opts.fov;
  const logF: [number, number] = [
    Math.log(fOfFov(fovB[1], H)),
    Math.log(fOfFov(fovB[0], H)),
  ];
  const cx = W / 2;
  const cy = H / 2;
  const fits: Fit[] = [];
  const dirs = sphere(opts.starts ?? 40);
  const F0 = Math.exp((logF[0] + logF[1]) / 2);
  for (const d of dirs)
    for (const roll of [0, 90, 180, 270]) {
      const D = (F0 * spread) / Math.max(20, pspread);
      const P: V3 = [C[0] + d[0] * D, C[1] + d[1] * D, C[2] + d[2] * D];
      const st = stateFromPose(P, [-d[0], -d[1], -d[2]], roll * D2R, F0);
      st.gx = gx0.slice();
      fits.push(lm(st, pairs, cx, cy, logF, false, spread, groupOf));
    }
  fits.sort((a, b) => a.cost - b.cost);
  const best = fits[0]!;
  const rmsOf = (c: number) => Math.sqrt(c / N);
  const rms = rmsOf(best.cost);
  const B = basisOf(best.s, cx, cy);
  const residuals: PairResidual[] = pairs.map((p, i) => {
    const [x, y] = proj(best.s, pointOf(p, groupOf[i]!, best.s), cx, cy);
    return {
      name: p.name,
      px: Math.hypot(x - p.picture[0], y - p.picture[1]),
      picture: p.picture,
      projected: [x, y],
    };
  });
  const worst = residuals.reduce((a, b) => (b.px > a.px ? b : a));
  // a second camera: another view direction that fits about as well
  const dirOf = (s: CamState): V3 => [-s.Q[6]!, -s.Q[7]!, -s.Q[8]!];
  const fb = dirOf(best.s);
  let second: PointCamera["second"];
  for (const f of fits.slice(1)) {
    const d = dirOf(f.s);
    const ang =
      Math.acos(
        Math.max(-1, Math.min(1, d[0] * fb[0] + d[1] * fb[1] + d[2] * fb[2])),
      ) / D2R;
    if (ang < 5) continue;
    const r2 = rmsOf(f.cost);
    if (r2 <= Math.max(1.5 * rms, rms + 1)) {
      second = { rmsPx: r2, apartDeg: ang };
      break;
    }
  }
  // the field of view's profile: the pose re-fitted at fixed focal lengths over the range
  const prof: { fov: number; rms: number }[] = [];
  for (let k = 0; k <= 20; k++) {
    const lf = logF[0] + ((logF[1] - logF[0]) * k) / 20;
    const F = Math.exp(lf);
    const P = B.P;
    const ratio = F / best.s.F;
    const Pn: V3 = [
      C[0] + (P[0] - C[0]) * ratio,
      C[1] + (P[1] - C[1]) * ratio,
      C[2] + (P[2] - C[2]) * ratio,
    ];
    const Q = best.s.Q;
    const t: V3 = [
      -(Q[0]! * Pn[0] + Q[1]! * Pn[1] + Q[2]! * Pn[2]),
      -(Q[3]! * Pn[0] + Q[4]! * Pn[1] + Q[5]! * Pn[2]),
      -(Q[6]! * Pn[0] + Q[7]! * Pn[1] + Q[8]! * Pn[2]),
    ];
    const f = lm(
      { Q, t, F, gx: best.s.gx.slice() },
      pairs,
      cx,
      cy,
      logF,
      true,
      spread,
      groupOf,
    );
    prof.push({ fov: fovOfF(F, H), rms: rmsOf(f.cost) });
  }
  const limit = Math.max(rms + 0.5, rms * 1.25);
  const ok = prof.filter((p) => p.rms <= limit).map((p) => p.fov);
  const fovFits: [number, number] = ok.length
    ? [Math.min(...ok), Math.max(...ok)]
    : [fovOfF(best.s.F, H), fovOfF(best.s.F, H)];
  const fovFixed = ok.length < prof.length;
  const fov = fovOfF(best.s.F, H);
  if (!fovFixed && !stated)
    throw new DepthRefusal(
      `camera refused: these ${N} pairs do not fix the field of view (every value from ${fovB[0]} to ${fovB[1]} deg fits within ${limit.toFixed(1)} px${planar ? "; all model points lie in one plane" : ""}). Add pairs at other depths (the front and the back of the model, points off the plane), or state fov: [lo, hi] in degrees.`,
    );
  if (second && second.rmsPx <= rms * 1.1 + 0.3)
    throw new DepthRefusal(
      `camera refused: two cameras ${second.apartDeg.toFixed(0)} deg apart fit these pairs equally (${rms.toFixed(1)} and ${second.rmsPx.toFixed(1)} px)${planar ? "; all model points lie in one plane" : ""}. Add a pair off that plane, or one that only one of the two answers can see.`,
    );
  // pairs that disagree: dropping one alone cuts the rms by over half (and it is over 3 px)
  const disagree: string[] = [];
  if (N >= 6 && rms > 2) {
    for (let i = 0; i < N; i++) {
      const rest = pairs.filter((_, j) => j !== i);
      const f = lm(
        best.s,
        rest,
        cx,
        cy,
        logF,
        false,
        spread,
        groupOf.filter((_, j) => j !== i),
      );
      if (rmsOf(f.cost * (N / (N - 1))) < rms / 2 && residuals[i]!.px > 3)
        disagree.push(pairs[i]!.name);
    }
  }
  const lines: string[] = [];
  lines.push(
    `camera from ${N} pairs: rms ${rms.toFixed(1)} px, worst ${worst.name} ${worst.px.toFixed(1)} px; fov ${fov.toFixed(1)} deg${fovFixed ? ` (fits ${fovFits[0].toFixed(0)} to ${fovFits[1].toFixed(0)} deg)` : ` (not fixed by the pairs: every fov from ${fovB[0]} to ${fovB[1]} deg fits; answered at the best)`}; camera ${Math.hypot(B.P[0] - C[0], B.P[1] - C[1], B.P[2] - C[2]).toFixed(3)} m from the pairs' centre`,
  );
  lines.push(
    `pairs: ${residuals.map((r) => `${r.name} ${r.px.toFixed(1)} px`).join(", ")}`,
  );
  const groups = gNames.map((name, g) => ({
    name,
    x: best.s.gx[g]!,
    model: gx0[g]!,
    pairs: groupOf.filter((v) => v === g).length,
  }));
  if (groups.length)
    lines.push(
      `x solved: ${groups.map((g) => `${g.name} ${mm(g.x)} mm (model ${mm(g.model)}, ${g.pairs} pair${g.pairs > 1 ? "s" : ""})`).join(", ")}`,
    );
  if (planar)
    lines.push(
      "all model points lie in one plane: the camera rests on the plane's perspective alone; a pair off it makes it firmer.",
    );
  if (second)
    lines.push(
      `another camera ${second.apartDeg.toFixed(0)} deg apart fits at ${second.rmsPx.toFixed(1)} px: check the overlay, or add a pair off the plane.`,
    );
  if (disagree.length)
    lines.push(
      `disagree: ${disagree.join(", ")}: far off where the others agree. Check that each names the same point on both sides, or solve again without it.`,
    );
  return {
    basis: B,
    fov,
    rmsPx: rms,
    worst,
    pairs: residuals,
    fovFixed,
    fovFits,
    ...(second ? { second } : {}),
    disagree,
    groups,
    lines,
  };
}

/** A picture point of a model point through a basis (null behind the camera). */
export function projectBasis(B: Basis, X: V3): V2 | null {
  const vx = X[0] - B.P[0];
  const vy = X[1] - B.P[1];
  const vz = X[2] - B.P[2];
  const z = vx * B.f[0] + vy * B.f[1] + vz * B.f[2];
  if (z <= 1e-9) return null;
  const x = vx * B.r[0] + vy * B.r[1] + vz * B.r[2];
  const y = vx * B.u[0] + vy * B.u[1] + vz * B.u[2];
  return [B.cx + (B.F * x) / z, B.cy - (B.F * y) / z];
}

function depthOf(B: Basis, X: V3): number {
  return (
    (X[0] - B.P[0]) * B.f[0] +
    (X[1] - B.P[1]) * B.f[1] +
    (X[2] - B.P[2]) * B.f[2]
  );
}

// ---------------------------------------------------------------- mesh: bodies, edges, depth

/**
 * The body a region belongs to: the op before the first ":"; a finish face
 * ("fin:chamfer.<body>:...") goes to the body it rounds.
 */
export function bodyOfRegion(name: string): string {
  const m = /^[^:]+:(?:chamfer|round|fillet)\.([^:|]+):/.exec(name);
  if (m) return m[1]!;
  const i = name.indexOf(":");
  return i < 0 ? name : name.slice(0, i);
}

export type MeshEdges = {
  /** Welded corner positions. */
  pos: Float64Array;
  /** Per feature edge: welded corner a, corner b, body number. */
  edges: Int32Array;
  bodies: string[];
  /** Body number per triangle. */
  triBody: Int32Array;
  /** Welded corner per triangle corner. */
  tri: Int32Array;
  /** Per feature edge: the unit normals of its two triangles (zeros for an open border). */
  normals: Float32Array;
};

/**
 * Feature edges of a region mesh: borders between faces (region names differ), creases over
 * `creaseDeg`, and open borders. Corners are welded by position (faces are meshed apart).
 */
export function meshEdges(mesh: RegionMesh, creaseDeg = 20): MeshEdges {
  const P = mesh.positions;
  const T = mesh.triangles;
  const nt = T.length / 3;
  const key = new Map<string, number>();
  const wpos: number[] = [];
  const weld = new Int32Array(P.length / 3);
  const q = 1e-7;
  for (let i = 0; i < P.length / 3; i++) {
    const k = `${Math.round(P[3 * i]! / q)},${Math.round(P[3 * i + 1]! / q)},${Math.round(P[3 * i + 2]! / q)}`;
    let id = key.get(k);
    if (id === undefined) {
      id = wpos.length / 3;
      key.set(k, id);
      wpos.push(P[3 * i]!, P[3 * i + 1]!, P[3 * i + 2]!);
    }
    weld[i] = id;
  }
  const bodyIndex = new Map<string, number>();
  const bodies: string[] = [];
  const regBody = mesh.regions.map((r) => {
    const b = bodyOfRegion(r.name);
    if (!bodyIndex.has(b)) {
      bodyIndex.set(b, bodies.length);
      bodies.push(b);
    }
    return bodyIndex.get(b)!;
  });
  const triBody = new Int32Array(nt);
  const tri = new Int32Array(3 * nt);
  const normals = new Float64Array(3 * nt);
  for (let t = 0; t < nt; t++) {
    triBody[t] = regBody[mesh.region[t]!] ?? 0;
    for (let k = 0; k < 3; k++) tri[3 * t + k] = weld[T[3 * t + k]!]!;
    const a = 3 * T[3 * t]!;
    const b = 3 * T[3 * t + 1]!;
    const c = 3 * T[3 * t + 2]!;
    const u = [P[b]! - P[a]!, P[b + 1]! - P[a + 1]!, P[b + 2]! - P[a + 2]!];
    const v = [P[c]! - P[a]!, P[c + 1]! - P[a + 1]!, P[c + 2]! - P[a + 2]!];
    const n = [
      u[1]! * v[2]! - u[2]! * v[1]!,
      u[2]! * v[0]! - u[0]! * v[2]!,
      u[0]! * v[1]! - u[1]! * v[0]!,
    ];
    const l = Math.hypot(n[0]!, n[1]!, n[2]!) || 1;
    normals[3 * t] = n[0]! / l;
    normals[3 * t + 1] = n[1]! / l;
    normals[3 * t + 2] = n[2]! / l;
  }
  const emap = new Map<number, number[]>();
  const nv = wpos.length / 3;
  for (let t = 0; t < nt; t++)
    for (let k = 0; k < 3; k++) {
      const a = tri[3 * t + k]!;
      const b = tri[3 * t + ((k + 1) % 3)]!;
      if (a === b) continue;
      const e = Math.min(a, b) * nv + Math.max(a, b);
      const l = emap.get(e);
      if (l) l.push(t);
      else emap.set(e, [t]);
    }
  const cosC = Math.cos(creaseDeg * D2R);
  const out: number[] = [];
  const en: number[] = [];
  for (const [e, ts] of emap) {
    const a = Math.floor(e / nv);
    const b = e % nv;
    let keep = ts.length !== 2;
    let body = triBody[ts[0]!]!;
    if (!keep) {
      const [t0, t1] = ts as [number, number];
      const dot =
        normals[3 * t0]! * normals[3 * t1]! +
        normals[3 * t0 + 1]! * normals[3 * t1 + 1]! +
        normals[3 * t0 + 2]! * normals[3 * t1 + 2]!;
      keep =
        dot < cosC ||
        mesh.region[t0] !== mesh.region[t1] ||
        triBody[t0] !== triBody[t1];
      body = triBody[t0]!;
    }
    if (keep) {
      out.push(a, b, body);
      for (const t of [ts[0]!, ts.length === 2 ? ts[1]! : -1])
        if (t < 0) en.push(0, 0, 0);
        else en.push(normals[3 * t]!, normals[3 * t + 1]!, normals[3 * t + 2]!);
    }
  }
  return {
    pos: Float64Array.from(wpos),
    edges: Int32Array.from(out),
    bodies,
    triBody,
    tri,
    normals: Float32Array.from(en),
  };
}

export type DepthBuffer = {
  w: number;
  h: number;
  iz: Float64Array;
  body: Int32Array;
};

/** Render with depth: 1 / depth and the body per picture pixel (-1 where nothing is). */
export function depthRender(
  E: MeshEdges,
  B: Basis,
  W: number,
  H: number,
): DepthBuffer {
  const P = E.pos;
  const nv = P.length / 3;
  const X = new Float64Array(nv);
  const Y = new Float64Array(nv);
  const IZ = new Float64Array(nv);
  for (let i = 0; i < nv; i++) {
    const vx = P[3 * i]! - B.P[0];
    const vy = P[3 * i + 1]! - B.P[1];
    const vz = P[3 * i + 2]! - B.P[2];
    const z = vx * B.f[0] + vy * B.f[1] + vz * B.f[2];
    IZ[i] = z > 1e-9 ? 1 / z : -1;
    X[i] = B.cx + (B.F * (vx * B.r[0] + vy * B.r[1] + vz * B.r[2])) / z - 0.5;
    Y[i] = B.cy - (B.F * (vx * B.u[0] + vy * B.u[1] + vz * B.u[2])) / z - 0.5;
  }
  const iz = new Float64Array(W * H);
  const body = new Int32Array(W * H).fill(-1);
  const t3 = E.tri;
  for (let t = 0; t < t3.length / 3; t++) {
    const a = t3[3 * t]!;
    const b = t3[3 * t + 1]!;
    const d = t3[3 * t + 2]!;
    if (IZ[a]! <= 0 || IZ[b]! <= 0 || IZ[d]! <= 0) continue;
    const x0 = X[a]!;
    const y0 = Y[a]!;
    const x1 = X[b]!;
    const y1 = Y[b]!;
    const x2 = X[d]!;
    const y2 = Y[d]!;
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (area === 0) continue;
    const minX = Math.max(0, Math.ceil(Math.min(x0, x1, x2)));
    const maxX = Math.min(W - 1, Math.floor(Math.max(x0, x1, x2)));
    const minY = Math.max(0, Math.ceil(Math.min(y0, y1, y2)));
    const maxY = Math.min(H - 1, Math.floor(Math.max(y0, y1, y2)));
    const g = E.triBody[t]!;
    for (let y = minY; y <= maxY; y++)
      for (let x = minX; x <= maxX; x++) {
        const l1 = ((x2 - x) * (y0 - y) - (x0 - x) * (y2 - y)) / area;
        const l2 = ((x0 - x) * (y1 - y) - (x1 - x) * (y0 - y)) / area;
        const l0 = 1 - l1 - l2;
        if (l0 < -1e-9 || l1 < -1e-9 || l2 < -1e-9) continue;
        const v = l0 * IZ[a]! + l1 * IZ[b]! + l2 * IZ[d]!;
        const i = y * W + x;
        if (v > iz[i]!) {
          iz[i] = v;
          body[i] = g;
        }
      }
  }
  return { w: W, h: H, iz, body };
}

/** Whether a model point is seen (not behind another surface), with a small depth slack. */
export function seenAt(D: DepthBuffer, B: Basis, X: V3): boolean {
  const p = projectBasis(B, X);
  if (!p) return false;
  const x = Math.floor(p[0]);
  const y = Math.floor(p[1]);
  if (x < 0 || y < 0 || x >= D.w || y >= D.h) return false;
  const z = depthOf(B, X);
  // the farthest surface in the 3 x 3 neighbourhood: an edge pixel belongs to either face
  let least = Infinity;
  for (let j = -1; j <= 1; j++)
    for (let i = -1; i <= 1; i++) {
      const xx = x + i;
      const yy = y + j;
      if (xx < 0 || yy < 0 || xx >= D.w || yy >= D.h) continue;
      const v = D.iz[yy * D.w + xx]!;
      if (v > 0) least = Math.min(least, v);
    }
  if (!Number.isFinite(least)) return true;
  return 1 / z >= least * (1 - 0.004);
}

/** A flat-shaded grey render through a basis (a picture for tests and sheets). */
export function shadedRender(
  mesh: RegionMesh,
  B: Basis,
  W: number,
  H: number,
  opts: { light?: V3; background?: number; ss?: number } = {},
): Raster {
  const ss = opts.ss ?? 2;
  const w = W * ss;
  const h = H * ss;
  const Bs: Basis = { ...B, F: B.F * ss, cx: B.cx * ss, cy: B.cy * ss };
  const L0 = opts.light ?? [0.35, 0.8, 0.5];
  const ll = Math.hypot(...L0);
  const L = [L0[0] / ll, L0[1] / ll, L0[2] / ll];
  const P = mesh.positions;
  const T = mesh.triangles;
  const iz = new Float64Array(w * h);
  const val = new Float32Array(w * h).fill(opts.background ?? 70);
  const pr = (i: number): [number, number, number] => {
    const vx = P[3 * i]! - Bs.P[0];
    const vy = P[3 * i + 1]! - Bs.P[1];
    const vz = P[3 * i + 2]! - Bs.P[2];
    const z = vx * Bs.f[0] + vy * Bs.f[1] + vz * Bs.f[2];
    return [
      Bs.cx + (Bs.F * (vx * Bs.r[0] + vy * Bs.r[1] + vz * Bs.r[2])) / z - 0.5,
      Bs.cy - (Bs.F * (vx * Bs.u[0] + vy * Bs.u[1] + vz * Bs.u[2])) / z - 0.5,
      z > 1e-9 ? 1 / z : -1,
    ];
  };
  for (let t = 0; t < T.length / 3; t++) {
    const ia = T[3 * t]!;
    const ib = T[3 * t + 1]!;
    const ic = T[3 * t + 2]!;
    const A = pr(ia);
    const Bv = pr(ib);
    const Cv = pr(ic);
    if (A[2] <= 0 || Bv[2] <= 0 || Cv[2] <= 0) continue;
    const u = [
      P[3 * ib]! - P[3 * ia]!,
      P[3 * ib + 1]! - P[3 * ia + 1]!,
      P[3 * ib + 2]! - P[3 * ia + 2]!,
    ];
    const v = [
      P[3 * ic]! - P[3 * ia]!,
      P[3 * ic + 1]! - P[3 * ia + 1]!,
      P[3 * ic + 2]! - P[3 * ia + 2]!,
    ];
    const n = [
      u[1]! * v[2]! - u[2]! * v[1]!,
      u[2]! * v[0]! - u[0]! * v[2]!,
      u[0]! * v[1]! - u[1]! * v[0]!,
    ];
    const nl = Math.hypot(n[0]!, n[1]!, n[2]!) || 1;
    // facing the camera: flip a normal that points away (meshes may be either way)
    const toCam = [
      Bs.P[0] - P[3 * ia]!,
      Bs.P[1] - P[3 * ia + 1]!,
      Bs.P[2] - P[3 * ia + 2]!,
    ];
    const sgn =
      n[0]! * toCam[0]! + n[1]! * toCam[1]! + n[2]! * toCam[2]! < 0 ? -1 : 1;
    const lam = Math.max(
      0,
      (sgn * (n[0]! * L[0]! + n[1]! * L[1]! + n[2]! * L[2]!)) / nl,
    );
    const shade = 40 + 190 * lam;
    const area =
      (Bv[0] - A[0]) * (Cv[1] - A[1]) - (Cv[0] - A[0]) * (Bv[1] - A[1]);
    if (area === 0) continue;
    const minX = Math.max(0, Math.ceil(Math.min(A[0], Bv[0], Cv[0])));
    const maxX = Math.min(w - 1, Math.floor(Math.max(A[0], Bv[0], Cv[0])));
    const minY = Math.max(0, Math.ceil(Math.min(A[1], Bv[1], Cv[1])));
    const maxY = Math.min(h - 1, Math.floor(Math.max(A[1], Bv[1], Cv[1])));
    for (let y = minY; y <= maxY; y++)
      for (let x = minX; x <= maxX; x++) {
        const l1 = ((Cv[0] - x) * (A[1] - y) - (A[0] - x) * (Cv[1] - y)) / area;
        const l2 = ((A[0] - x) * (Bv[1] - y) - (Bv[0] - x) * (A[1] - y)) / area;
        const l0 = 1 - l1 - l2;
        if (l0 < -1e-9 || l1 < -1e-9 || l2 < -1e-9) continue;
        const z = l0 * A[2] + l1 * Bv[2] + l2 * Cv[2];
        const i = y * w + x;
        if (z > iz[i]!) {
          iz[i] = z;
          val[i] = shade;
        }
      }
  }
  const data = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let s = 0;
      for (let j = 0; j < ss; j++)
        for (let i = 0; i < ss; i++) s += val[(y * ss + j) * w + x * ss + i]!;
      const g = Math.round(s / (ss * ss));
      data[3 * (y * W + x)] = g;
      data[3 * (y * W + x) + 1] = g;
      data[3 * (y * W + x) + 2] = g;
    }
  return { width: W, height: H, channels: 3, data };
}

// ---------------------------------------------------------------- overlay

export const BODY_COLOURS = [
  "#ff7f0e",
  "#2ca02c",
  "#d62728",
  "#9467bd",
  "#e377c2",
  "#17becf",
  "#bcbd22",
  "#1f77b4",
  "#ff9896",
  "#98df8a",
  "#c5b0d5",
  "#ffbb78",
];

/**
 * SVG of the model's seen feature edges through the camera, one colour per body, with the
 * pairs (picture point cyan, model point orange, joined) and a legend. `bodies` keeps those.
 */
export function overlaySvg(
  E: MeshEdges,
  B: Basis,
  W: number,
  H: number,
  opts: {
    bodies?: string[];
    pairs?: PairResidual[];
    extra?: string;
    width?: number;
    /** A part of the picture only (picture px), drawn `zoom` times: a close look. */
    view?: { x: number; y: number; w: number; h: number; zoom: number };
  } = {},
): string {
  const D = depthRender(E, B, W, H);
  const vw = opts.view;
  const zx = vw?.zoom ?? 1;
  // picture px to output px
  const ox = (x: number) => (vw ? (x - vw.x) * zx : x);
  const oy = (y: number) => (vw ? (y - vw.y) * zx : y);
  const inView = (p: V2) =>
    !vw ||
    (p[0] >= vw.x &&
      p[0] <= vw.x + vw.w &&
      p[1] >= vw.y &&
      p[1] <= vw.y + vw.h);
  const keep = opts.bodies ? new Set(opts.bodies) : null;
  const paths = new Map<number, string[]>();
  const P = E.pos;
  const at = (i: number): V3 => [P[3 * i]!, P[3 * i + 1]!, P[3 * i + 2]!];
  for (let k = 0; k < E.edges.length; k += 3) {
    const b = E.edges[k + 2]!;
    if (keep && !keep.has(E.bodies[b]!)) continue;
    const A = at(E.edges[k]!);
    const C = at(E.edges[k + 1]!);
    const pa = projectBasis(B, A);
    const pc = projectBasis(B, C);
    if (!pa || !pc) continue;
    const len = Math.hypot(pc[0] - pa[0], pc[1] - pa[1]);
    const n = Math.max(1, Math.ceil(len / 2));
    let run: V2[] = [];
    const flush = () => {
      if (run.length >= 2 && run.some(inView)) {
        const l = paths.get(b) ?? [];
        l.push(
          run
            .map((p) => `${ox(p[0]).toFixed(1)},${oy(p[1]).toFixed(1)}`)
            .join(" "),
        );
        paths.set(b, l);
      }
      run = [];
    };
    for (let s = 0; s <= n; s++) {
      const f = s / n;
      const X: V3 = [
        A[0] + (C[0] - A[0]) * f,
        A[1] + (C[1] - A[1]) * f,
        A[2] + (C[2] - A[2]) * f,
      ];
      if (seenAt(D, B, X)) run.push(projectBasis(B, X)!);
      else flush();
    }
    flush();
  }
  const OW = vw ? Math.round(vw.w * zx) : W;
  const OH = vw ? Math.round(vw.h * zx) : H;
  const sw = opts.width ?? Math.max(1, Math.round(Math.min(OW, OH) / 700));
  const out: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${OW}" height="${OH}">`,
  ];
  for (const [b, l] of paths) {
    const col = BODY_COLOURS[b % BODY_COLOURS.length]!;
    out.push(
      `<g stroke="${col}" stroke-width="${sw}" fill="none" stroke-opacity="0.9">${l.map((p) => `<polyline points="${p}"/>`).join("")}</g>`,
    );
  }
  for (const r0 of opts.pairs ?? []) {
    if (!inView(r0.picture) && !inView(r0.projected)) continue;
    const r = {
      ...r0,
      picture: [ox(r0.picture[0]), oy(r0.picture[1])] as V2,
      projected: [ox(r0.projected[0]), oy(r0.projected[1])] as V2,
    };
    out.push(
      `<line x1="${r.picture[0]}" y1="${r.picture[1]}" x2="${r.projected[0]}" y2="${r.projected[1]}" stroke="#ffffff" stroke-width="${sw}"/>`,
      `<circle cx="${r.picture[0]}" cy="${r.picture[1]}" r="${4 * sw}" fill="none" stroke="#00e5ff" stroke-width="${sw}"/>`,
      `<circle cx="${r.projected[0]}" cy="${r.projected[1]}" r="${2.5 * sw}" fill="#ff8c00"/>`,
      `<text x="${r.picture[0] + 6 * sw}" y="${r.picture[1] - 4 * sw}" font-size="${11 * sw}" fill="#00e5ff" font-family="sans-serif">${esc(r.name)} ${r.px.toFixed(1)}</text>`,
    );
  }
  // legend: the bodies with the most edge drawn, at most 24
  const shown = [...paths.keys()]
    .sort(
      (a, b) => paths.get(b)!.join(" ").length - paths.get(a)!.join(" ").length,
    )
    .slice(0, 24)
    .sort((a, b) => a - b);
  const fs = 12 * sw;
  out.push(
    `<rect x="0" y="0" width="${Math.min(OW, 200 * sw)}" height="${(shown.length + 1) * (fs + 2) + 4}" fill="#000" fill-opacity="0.55"/>`,
  );
  shown.forEach((b, i) =>
    out.push(
      `<text x="${4 * sw}" y="${(i + 1) * (fs + 2)}" font-size="${fs}" fill="${BODY_COLOURS[b % BODY_COLOURS.length]}" font-family="sans-serif">${esc(E.bodies[b]!)}</text>`,
    ),
  );
  if (opts.extra) out.push(opts.extra);
  out.push("</svg>");
  return out.join("");
}

function esc(s: string): string {
  return s.replace(/[<>&"]/g, (c) =>
    c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === "&" ? "&amp;" : "&quot;",
  );
}

// ---------------------------------------------------------------- widths

export type SideSeen = {
  /** Across position of the side in the model, metres. */
  model: number;
  /** Across position seen in the picture, metres; null when no edge was found. */
  seen: number | null;
  /** Share of the searched lines with an edge within 0.6 mm of the side seen (0..1). */
  support: number;
  lines: number;
};

export type AcrossKind = {
  kind: "sharp" | "round" | "chamfer";
  /** Size of the round or chamfer, metres. */
  size: number;
  /** Lines the kind was read from. */
  lines: number;
};

export type BodyWidth = {
  body: string;
  axis: "x";
  kind: "flat" | "round";
  /** Flat-sided bodies: the two sides across. */
  minus?: SideSeen;
  plus?: SideSeen;
  /** Round bodies: radius in the model and seen. */
  radius?: {
    model: number;
    seen: number | null;
    support: number;
    lines: number;
  };
  modelWidth: number;
  seenWidth: number | null;
  seenCentre: number | null;
  across?: AcrossKind;
  line: string;
  /** Evidence for the sheet: picture segments of the model edge and the edge found. */
  evidence: { model: [V2, V2][]; found: [V2, V2][] };
};

type Sample = { y: number; z: number; e: V3; side: number; wall: V3 };

/** Gradient across a picture direction n (unit) at p, with its alignment (0..1). */
function across(G: Gradient, p: V2, n: V2): [number, number] {
  const g = gradAt(G, p[0], p[1]);
  const m = Math.hypot(g[0], g[1]);
  if (m < 1e-9) return [0, 0];
  const a = g[0] * n[0] + g[1] * n[1];
  return [Math.abs(a), Math.abs(a) / m];
}

/** Picture direction (unit) of a model direction e at model point X. */
function imageDir(B: Basis, X: V3, e: V3, h: number): V2 | null {
  const a = projectBasis(B, X);
  const b = projectBasis(B, [
    X[0] + e[0] * h,
    X[1] + e[1] * h,
    X[2] + e[2] * h,
  ]);
  if (!a || !b) return null;
  const d: V2 = [b[0] - a[0], b[1] - a[1]];
  const l = Math.hypot(d[0], d[1]);
  return l > 1e-9 ? [d[0] / l, d[1] / l] : null;
}

/** Strongest flat-sided planes across x of a body: area per 0.1 mm bin of side triangles. */
function sidePlanes(
  mesh: RegionMesh,
  E: MeshEdges,
  b: number,
): { minus: number; plus: number; area: number } | null {
  const P = mesh.positions;
  const T = mesh.triangles;
  const plus = new Map<number, number>();
  const minus = new Map<number, number>();
  let total = 0;
  let xmin = Infinity;
  let xmax = -Infinity;
  for (let t = 0; t < T.length / 3; t++) {
    if (E.triBody[t] !== b) continue;
    const ia = 3 * T[3 * t]!;
    const ib = 3 * T[3 * t + 1]!;
    const ic = 3 * T[3 * t + 2]!;
    const u = [
      P[ib]! - P[ia]!,
      P[ib + 1]! - P[ia + 1]!,
      P[ib + 2]! - P[ia + 2]!,
    ];
    const v = [
      P[ic]! - P[ia]!,
      P[ic + 1]! - P[ia + 1]!,
      P[ic + 2]! - P[ia + 2]!,
    ];
    const n = [
      u[1]! * v[2]! - u[2]! * v[1]!,
      u[2]! * v[0]! - u[0]! * v[2]!,
      u[0]! * v[1]! - u[1]! * v[0]!,
    ];
    const l = Math.hypot(n[0]!, n[1]!, n[2]!);
    if (!l) continue;
    const area = l / 2;
    total += area;
    const x = (P[ia]! + P[ib]! + P[ic]!) / 3;
    xmin = Math.min(xmin, P[ia]!, P[ib]!, P[ic]!);
    xmax = Math.max(xmax, P[ia]!, P[ib]!, P[ic]!);
    const nx = n[0]! / l;
    const key = Math.round(x / 1e-4);
    if (nx > 0.95) plus.set(key, (plus.get(key) ?? 0) + area);
    else if (nx < -0.95) minus.set(key, (minus.get(key) ?? 0) + area);
  }
  const top = (m: Map<number, number>, want: number) => {
    // the bin with the most area among those within 30 % of the body's width of its extreme
    const span = xmax - xmin;
    let best: [number, number] | null = null;
    for (const [k, a] of m) {
      const x = k * 1e-4;
      if (Math.abs(x - want) > 0.3 * span + 2e-4) continue;
      if (!best || a > best[1]) best = [x, a];
    }
    return best;
  };
  const p = top(plus, xmax);
  const m = top(minus, xmin);
  if (!p || !m || p[0] - m[0] < 5e-4) return null;
  return { minus: m[0], plus: p[0], area: total };
}

/** Is the body round about an axis (x, y or z)? Returns the axis, centre and radius. */
function roundBody(
  mesh: RegionMesh,
  E: MeshEdges,
  b: number,
): {
  axis: 0 | 1 | 2;
  c: [number, number];
  r: number;
  lo: number;
  hi: number;
} | null {
  const P = mesh.positions;
  const T = mesh.triangles;
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  const off: V3 = [0, 0, 0];
  let total = 0;
  for (let t = 0; t < T.length / 3; t++) {
    if (E.triBody[t] !== b) continue;
    const ia = 3 * T[3 * t]!;
    const ib = 3 * T[3 * t + 1]!;
    const ic = 3 * T[3 * t + 2]!;
    for (const i of [ia, ib, ic])
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k]!, P[i + k]!);
        hi[k] = Math.max(hi[k]!, P[i + k]!);
      }
    const u = [
      P[ib]! - P[ia]!,
      P[ib + 1]! - P[ia + 1]!,
      P[ib + 2]! - P[ia + 2]!,
    ];
    const v = [
      P[ic]! - P[ia]!,
      P[ic + 1]! - P[ia + 1]!,
      P[ic + 2]! - P[ia + 2]!,
    ];
    const n = [
      u[1]! * v[2]! - u[2]! * v[1]!,
      u[2]! * v[0]! - u[0]! * v[2]!,
      u[0]! * v[1]! - u[1]! * v[0]!,
    ];
    const l = Math.hypot(n[0]!, n[1]!, n[2]!);
    if (!l) continue;
    total += l / 2;
    for (let k = 0; k < 3; k++) if (Math.abs(n[k]! / l) < 0.1) off[k]! += l / 2;
  }
  if (!total) return null;
  for (const a of [0, 1, 2] as const) {
    if (off[a]! < 0.6 * total) continue;
    const o = [0, 1, 2].filter((k) => k !== a) as [number, number];
    const s0 = hi[o[0]]! - lo[o[0]]!;
    const s1 = hi[o[1]]! - lo[o[1]]!;
    if (Math.abs(s0 - s1) > 0.15 * Math.max(s0, s1)) continue;
    if (hi[a]! - lo[a]! < 0.5 * Math.max(s0, s1)) continue;
    return {
      axis: a,
      c: [(hi[o[0]]! + lo[o[0]]!) / 2, (hi[o[1]]! + lo[o[1]]!) / 2],
      r: (s0 + s1) / 4,
      lo: lo[a]!,
      hi: hi[a]!,
    };
  }
  return null;
}

/** Peaks of a score profile along a line: local maxima over `floor`. */
function peaks(s: Float64Array, floor: number): number[] {
  const out: number[] = [];
  for (let i = 1; i < s.length - 1; i++)
    if (s[i]! > floor && s[i]! >= s[i - 1]! && s[i]! > s[i + 1]!) out.push(i);
  return out;
}

/**
 * Widths (and radii) of named bodies as the picture shows them, through a solved camera.
 * `range`: how far past the model's side to search, as a share of the model's half width
 * (default 1.6: a body up to 2.6 times as wide is found). `against`: a body whose seen sides the
 * others are compared with ("stands 4 mm proud of the receiver").
 */
export function measureWidths(
  mesh: RegionMesh,
  B: Basis,
  picture: Raster,
  opts: {
    bodies?: string[];
    range?: number;
    against?: string;
    edges?: MeshEdges;
    sigma?: number;
  } = {},
): { bodies: BodyWidth[]; lines: string[] } {
  const E = opts.edges ?? meshEdges(mesh);
  const W = picture.width;
  const H = picture.height;
  const G = gradient(picture, opts.sigma ?? 1);
  const D = depthRender(E, B, W, H);
  const names = opts.bodies ?? E.bodies;
  const out: BodyWidth[] = [];
  for (const name of names) {
    const b = E.bodies.indexOf(name);
    if (b < 0) {
      out.push({
        body: name,
        axis: "x",
        kind: "flat",
        modelWidth: 0,
        seenWidth: null,
        seenCentre: null,
        line: `${name}: no body of that name in the model (bodies: ${E.bodies.slice(0, 12).join(", ")}${E.bodies.length > 12 ? ", ..." : ""})`,
        evidence: { model: [], found: [] },
      });
      continue;
    }
    const rb = roundBody(mesh, E, b);
    if (rb) {
      out.push(measureRound(name, rb, B, G, W, H, D, E, b));
      continue;
    }
    const sp = sidePlanes(mesh, E, b);
    if (!sp) {
      out.push({
        body: name,
        axis: "x",
        kind: "flat",
        modelWidth: 0,
        seenWidth: null,
        seenCentre: null,
        line: `${name}: no flat sides across x found in the model; width not measured`,
        evidence: { model: [], found: [] },
      });
      continue;
    }
    out.push(measureFlat(name, sp, B, G, W, H, D, E, b, opts.range ?? 1.6));
  }
  // proud of another body
  const lines = out.map((o) => o.line);
  if (opts.against) {
    const a = out.find((o) => o.body === opts.against);
    if (a?.plus?.seen != null && a.minus?.seen != null)
      for (const o of out) {
        if (o === a || o.plus?.seen == null || o.minus?.seen == null) continue;
        const pp = o.plus.seen - a.plus.seen;
        const pm = a.minus.seen - o.minus.seen;
        const t = `${o.body}: stands ${mm(Math.abs(pp))} mm ${pp >= 0 ? "proud of" : "inside"} ${a.body} on +x, ${mm(Math.abs(pm))} mm ${pm >= 0 ? "proud" : "inside"} on -x (as seen)`;
        o.line += `; ${t.slice(o.body.length + 2)}`;
        lines[out.indexOf(o)] = o.line;
      }
  }
  return { bodies: out, lines };
}

/** The share (whole percent) of a over b. */
const pc = (a: number, b: number) => Math.round((100 * a) / (b || 1));

/** Why a flat body's width was not found here, and what would let it be. */
function noWidthWhy(
  w: {
    short: number;
    parallel: number;
    pts: number;
    out: number;
    hidden: number;
    farAway: number;
  },
  samples: number,
  near: SideSeen,
  far: SideSeen,
  xc: number,
): string {
  const lines = samples - w.short;
  const out: string[] = [];
  if (!samples)
    return "the body has no side outline edges in the model to search along";
  if (w.short > samples / 2)
    out.push(
      `${pc(w.short, samples)} % of its across lines are under 4 px long in this picture (the camera looks square at its side): a picture from further front, above or below shows its width`,
    );
  if (lines && w.parallel > lines / 3)
    out.push(
      `${pc(w.parallel, lines)} % of the across lines run along its outline in the picture, so no edge crosses them: a picture that looks more along the body shows its width`,
    );
  if (lines && w.farAway >= lines * 0.9 && far.seen == null)
    out.push(
      `its far side's walls face away from this camera (${pc(w.farAway, lines)} % of the lines), so only the near side can be seen${near.seen != null ? `; centred on ${mm(xc)} mm the width would be ${mm(2 * Math.abs(near.seen - xc))} mm (the near side doubled: take it only if the body is centred there)` : ""}`,
    );
  if (w.pts && w.hidden > w.pts * 0.3)
    out.push(
      `${pc(w.hidden, w.pts)} % of the searched points lie behind other bodies as the model stands: pose or measure those first, or measure against a picture where it stands clear`,
    );
  if (w.pts && w.out > w.pts * 0.3)
    out.push(
      `${pc(w.out, w.pts)} % of the searched points fall outside the picture`,
    );
  if (!out.length)
    out.push(
      `edges were searched on ${lines} lines but no across place reaches 15 % of them (near side ${pc(near.support, 1)} %, far side ${pc(far.support, 1)} %): the picture's edges there are weak or many; read the side on the overlay (rect, zoom) and state it, or pose the body if it stands otherwise in this picture`,
    );
  return out.join("; ");
}

/** What the measure proposes for the body's statement, with its support, and whether to take it. */
function proposal(
  near: SideSeen,
  far: SideSeen,
  seenWidth: number | null,
  modelWidth: number,
  xc: number,
  acrossKind: (AcrossKind & { outer?: number }) | null | undefined,
): string {
  const sup =
    seenWidth != null ? Math.min(near.support, far.support) : near.support;
  const width =
    seenWidth ?? (near.seen != null ? 2 * Math.abs(near.seen - xc) : null);
  if (width == null) return "proposed: nothing (no side found)";
  const acr =
    acrossKind && acrossKind.kind !== "sharp"
      ? `, across: { ${acrossKind.kind}: ${acrossKind.size.toFixed(4)} }`
      : "";
  const what = `width: ${width.toFixed(4)}${acr}${seenWidth == null ? " (near side doubled)" : ""}`;
  const take = sup >= 0.5 && seenWidth != null;
  return `proposed: { ${what} } (model ${mm(modelWidth)} mm), support ${pc(sup, 1)} %: ${take ? "taken as the body's statement if you agree" : `not taken (${seenWidth == null ? "one side only" : "support under 50 %"}); check it on the overlay before stating it`}`;
}

function measureFlat(
  name: string,
  sp: { minus: number; plus: number },
  B: Basis,
  G: Gradient,
  W: number,
  H: number,
  D: DepthBuffer,
  E: MeshEdges,
  b: number,
  range: number,
): BodyWidth {
  const P = E.pos;
  const at = (i: number): V3 => [P[3 * i]!, P[3 * i + 1]!, P[3 * i + 2]!];
  const hw = (sp.plus - sp.minus) / 2;
  const xc = (sp.plus + sp.minus) / 2;
  const x0 = xc - hw * (1 + range);
  const x1 = xc + hw * (1 + range);
  // samples: points along the side outlines (edges lying in a side plane), deduplicated by y, z
  const samples: Sample[] = [];
  const seenKey = new Set<string>();
  const modelSeg: [V2, V2][] = [];
  for (let k = 0; k < E.edges.length; k += 3) {
    if (E.edges[k + 2] !== b) continue;
    const A = at(E.edges[k]!);
    const C = at(E.edges[k + 1]!);
    let side = 0;
    if (Math.abs(A[0] - sp.plus) < 3e-4 && Math.abs(C[0] - sp.plus) < 3e-4)
      side = 1;
    else if (
      Math.abs(A[0] - sp.minus) < 3e-4 &&
      Math.abs(C[0] - sp.minus) < 3e-4
    )
      side = -1;
    if (!side) continue;
    // the wall: the edge's other face (the one not across x); its normal decides whether the
    // far side's edge here can be seen
    const ki = k / 3;
    const n0: V3 = [
      E.normals[6 * ki]!,
      E.normals[6 * ki + 1]!,
      E.normals[6 * ki + 2]!,
    ];
    const n1: V3 = [
      E.normals[6 * ki + 3]!,
      E.normals[6 * ki + 4]!,
      E.normals[6 * ki + 5]!,
    ];
    const wall: V3 = Math.abs(n0[0]) < Math.abs(n1[0]) ? n0 : n1;
    const e: V3 = [0, C[1] - A[1], C[2] - A[2]];
    const len = Math.hypot(e[1], e[2]);
    if (len < 1e-5) continue;
    e[1] /= len;
    e[2] /= len;
    const pa = projectBasis(B, A);
    const pc = projectBasis(B, C);
    if (!pa || !pc) continue;
    if (seenAt(D, B, A) || seenAt(D, B, C)) modelSeg.push([pa, pc]);
    const lpx = Math.hypot(pc[0] - pa[0], pc[1] - pa[1]);
    const n = Math.min(60, Math.max(1, Math.floor(lpx / 3)));
    for (let s = 0; s < n; s++) {
      const f = (s + 0.5) / n;
      const y = A[1] + (C[1] - A[1]) * f;
      const z = A[2] + (C[2] - A[2]) * f;
      const key = `${Math.round(y / 2e-4)},${Math.round(z / 2e-4)}`;
      if (seenKey.has(key)) continue;
      seenKey.add(key);
      samples.push({ y, z, e, side, wall });
    }
  }
  const bin = 1e-4;
  const nb = Math.ceil((x1 - x0) / bin) + 1;
  const hist = new Float64Array(nb);
  const perLine: number[][] = [];
  const eligibleFar: boolean[] = [];
  const profiles: {
    xs: number[];
    sc: Float64Array;
    s: Sample;
    wallSeen: boolean;
  }[] = [];
  const nearSign = Math.sign(B.P[0] - xc) || 1;
  // why a side may not be found: counted per line and per point
  const why = { short: 0, parallel: 0, pts: 0, out: 0, hidden: 0, farAway: 0 };
  for (const s of samples) {
    // a far side's outline edge shows only where its wall faces the camera
    const wallSeen =
      s.wall[1] * (B.P[1] - s.y) +
        s.wall[2] * (B.P[2] - s.z) +
        s.wall[0] * (B.P[0] - xc) >
      0;
    const Xa: V3 = [x0, s.y, s.z];
    const Xb: V3 = [x1, s.y, s.z];
    const pa = projectBasis(B, Xa);
    const pb = projectBasis(B, Xb);
    if (!pa || !pb) continue;
    const lpx = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
    if (lpx < 4) {
      why.short++;
      continue;
    }
    if (!wallSeen) why.farAway++;
    const steps = Math.min(800, Math.ceil(lpx * 2));
    const xs: number[] = [];
    const sc = new Float64Array(steps + 1);
    let usable = true;
    for (let i = 0; i <= steps; i++) {
      const x = x0 + ((x1 - x0) * i) / steps;
      const X: V3 = [x, s.y, s.z];
      const p = projectBasis(B, X);
      const d = imageDir(B, X, s.e, 1e-3);
      const v = imageDir(B, X, [1, 0, 0], 1e-3);
      xs.push(x);
      why.pts++;
      if (
        !p ||
        !d ||
        !v ||
        p[0] < 1 ||
        p[1] < 1 ||
        p[0] > W - 2 ||
        p[1] > H - 2
      ) {
        why.out++;
        continue;
      }
      // the line along x must cross the outline's picture direction, not run with it
      if (Math.abs(d[0] * v[1] - d[1] * v[0]) < 0.3) {
        usable = false;
        why.parallel++;
        break;
      }
      if (Math.sign(x - xc) !== nearSign && !wallSeen) continue;
      // hidden behind another body (as the model stands): no vote
      const px = Math.floor(p[0]);
      const py = Math.floor(p[1]);
      const ob = D.body[py * W + px]!;
      if (ob >= 0 && ob !== b && D.iz[py * W + px]! * depthOf(B, X) > 1.01) {
        why.hidden++;
        continue;
      }
      const [a, al] = across(G, p, [-d[1], d[0]]);
      sc[i] = al > 0.75 ? a : 0;
    }
    if (!usable) continue;
    profiles.push({ xs, sc, s, wallSeen });
  }
  // a common floor: a share of the strong edges' level
  const all: number[] = [];
  for (const pr of profiles) for (const v of pr.sc) if (v > 0) all.push(v);
  all.sort((a, b) => a - b);
  const floor = all.length
    ? Math.max(2, 0.25 * all[Math.floor(all.length * 0.95)]!)
    : 2;
  for (const pr of profiles) {
    const pk = peaks(pr.sc, floor);
    perLine.push(pk.map((i) => pr.xs[i]!));
    eligibleFar.push(pr.wallSeen);
    for (const i of pk) {
      const k = Math.round((pr.xs[i]! - x0) / bin);
      for (let d = -2; d <= 2; d++) {
        const kk = k + d;
        if (kk >= 0 && kk < nb) hist[kk]! += pr.sc[i]! * (1 - Math.abs(d) / 3);
      }
    }
  }
  // lines with an edge near each across position: the side is where most lines agree (one
  // strong edge of another part crosses few of the outline's lines), strength breaks ties
  const count = new Float64Array(nb);
  const near = Math.round(6e-4 / bin);
  for (const l of perLine) {
    const mark = new Uint8Array(nb);
    for (const v of l) {
      const k = Math.round((v - x0) / bin);
      for (let d = -near; d <= near; d++)
        if (k + d >= 0 && k + d < nb) mark[k + d] = 1;
    }
    for (let k = 0; k < nb; k++) count[k]! += mark[k]!;
  }
  let hmax = 0;
  for (const v of hist) hmax = Math.max(hmax, v);
  const pick = (lo: number, hi: number, model: number): SideSeen => {
    let bi = -1;
    const score = (k: number) => count[k]! + (0.5 * hist[k]!) / (hmax || 1);
    for (let k = 0; k < nb; k++) {
      const x = x0 + k * bin;
      if (x < lo || x > hi) continue;
      if (bi < 0 || score(k) > score(bi)) bi = k;
    }
    const far = Math.sign(model - xc) !== nearSign;
    const idx = perLine.map((_, i) => i).filter((i) => !far || eligibleFar[i]);
    const lines = idx.length;
    if (bi < 0 || hist[bi]! <= 0)
      return { model, seen: null, support: 0, lines };
    const x = x0 + bi * bin;
    const sup = idx.filter((i) =>
      perLine[i]!.some((v) => Math.abs(v - x) <= 6e-4),
    ).length;
    const support = lines ? sup / lines : 0;
    return { model, seen: support >= 0.15 ? x : null, support, lines };
  };
  const plus = pick(xc + 0.15 * hw, x1, sp.plus);
  const minus = pick(x0, xc - 0.15 * hw, sp.minus);
  // the near side's turn: past a round or chamfer the side lies at the turn's outer end
  const acrossKind = readAcross(
    profiles,
    nearSign > 0 ? plus : minus,
    nearSign,
    B,
  );
  const nearSide = nearSign > 0 ? plus : minus;
  if (acrossKind && acrossKind.kind !== "sharp" && nearSide.seen != null)
    nearSide.seen = acrossKind.outer;
  const modelWidth = sp.plus - sp.minus;
  const seenWidth =
    plus.seen != null && minus.seen != null ? plus.seen - minus.seen : null;
  const seenCentre =
    plus.seen != null && minus.seen != null
      ? (plus.seen + minus.seen) / 2
      : null;
  // the found edges for the sheet: the side outline carried to the side seen
  const found: [V2, V2][] = [];
  for (const sd of [plus, minus]) {
    if (sd.seen == null) continue;
    for (let k = 0; k < E.edges.length; k += 3) {
      if (E.edges[k + 2] !== b) continue;
      const A = at(E.edges[k]!);
      const C = at(E.edges[k + 1]!);
      if (Math.abs(A[0] - sd.model) > 3e-4 || Math.abs(C[0] - sd.model) > 3e-4)
        continue;
      const pa = projectBasis(B, [sd.seen, A[1], A[2]]);
      const pc = projectBasis(B, [sd.seen, C[1], C[2]]);
      if (pa && pc) found.push([pa, pc]);
    }
  }
  const side = (s: SideSeen, sign: string) =>
    s.seen == null
      ? `no edge found on ${sign}x (${s.lines} lines searched, best support ${Math.round(s.support * 100)} %)`
      : `${sign}x side at ${mm(s.seen)} mm (model ${mm(s.model)}, ${Math.round(s.support * 100)} % of ${s.lines} lines)`;
  let line: string;
  if (seenWidth != null && seenCentre != null)
    line = `${name}: ${mm(seenWidth)} mm wide where the model has ${mm(modelWidth)}; centre ${mm(seenCentre)} mm (model ${mm(xc)}); ${side(minus, "-")}, ${side(plus, "+")}`;
  else
    line = `${name}: width not found (model ${mm(modelWidth)} mm): ${side(minus, "-")}; ${side(plus, "+")}`;
  if (acrossKind)
    line +=
      acrossKind.kind === "sharp"
        ? `; section edge sharp (${acrossKind.lines} lines)`
        : `; section edge proposes ${acrossKind.kind} ${mm(acrossKind.size)} mm across (${acrossKind.lines} lines; the ${nearSign > 0 ? "+" : "-"}x side taken at the turn's outer end)`;
  if (seenWidth == null)
    line += `. Why: ${noWidthWhy(why, samples.length, nearSide, nearSign > 0 ? minus : plus, xc)}`;
  line += `. ${proposal(nearSide, nearSign > 0 ? minus : plus, seenWidth, modelWidth, xc, acrossKind)}`;
  return {
    body: name,
    axis: "x",
    kind: "flat",
    minus,
    plus,
    modelWidth,
    seenWidth,
    seenCentre,
    ...(acrossKind
      ? {
          across: {
            kind: acrossKind.kind,
            size: acrossKind.size,
            lines: acrossKind.lines,
          },
        }
      : {}),
    line,
    evidence: { model: modelSeg, found },
  };
}

/**
 * How the section turns at the near side seen, read on the lines whose wall faces the camera
 * (both faces of the edge show): the span round the side where the score stays over a quarter
 * of its peak (gaps under 1 mm bridged). A span no wider than a sharp edge after the blur: sharp.
 * Two peaks with an empty valley between: chamfer, its size their distance. Otherwise round,
 * its size the span. `outer` is where the span ends outward (the body's side past the turn).
 */
function readAcross(
  profiles: { xs: number[]; sc: Float64Array; s: Sample; wallSeen: boolean }[],
  sd: SideSeen,
  sign: number,
  B: Basis,
): (AcrossKind & { outer: number }) | undefined {
  if (sd.seen == null) return undefined;
  const spans: number[] = [];
  const outers: number[] = [];
  const twins: number[] = [];
  let n = 0;
  for (const pr of profiles) {
    if (!pr.wallSeen) continue;
    const xs = pr.xs;
    const step = xs[1]! - xs[0]!;
    const i0 = Math.round((sd.seen - xs[0]!) / step);
    if (i0 < 1 || i0 >= xs.length - 1) continue;
    const w = Math.max(1, Math.round(6e-4 / step));
    let ip = i0;
    for (let i = Math.max(1, i0 - w); i <= Math.min(xs.length - 2, i0 + w); i++)
      if (pr.sc[i]! > pr.sc[ip]!) ip = i;
    const top = pr.sc[ip]!;
    if (top <= 0) continue;
    const p0 = projectBasis(B, [xs[ip]!, pr.s.y, pr.s.z]);
    const p1 = projectBasis(B, [xs[ip]! + 1e-3, pr.s.y, pr.s.z]);
    if (!p0 || !p1) continue;
    // metres along the line per picture px across the edge: the line crosses the edge at a slant
    const X0: V3 = [xs[ip]!, pr.s.y, pr.s.z];
    const de = imageDir(B, X0, pr.s.e, 1e-3);
    const dl = imageDir(B, X0, [1, 0, 0], 1e-3);
    if (!de || !dl) continue;
    const sin = Math.max(0.3, Math.abs(de[0] * dl[1] - de[1] * dl[0]));
    const mpp =
      1e-3 / Math.max(1e-6, Math.hypot(p1[0] - p0[0], p1[1] - p0[1])) / sin;
    const gap = Math.max(2, Math.round(Math.max(1e-3, 3 * mpp) / step));
    const lim = Math.round(8e-3 / step);
    // walk both ways while the score is over a quarter of the top, bridging short gaps
    const walk = (dir: number) => {
      let last = ip;
      let miss = 0;
      for (
        let j = ip + dir;
        j > 0 && j < xs.length - 1 && Math.abs(j - ip) <= lim;
        j += dir
      ) {
        if (pr.sc[j]! > 0.25 * top) {
          last = j;
          miss = 0;
        } else if (++miss > gap) break;
      }
      return last;
    };
    const a = walk(-1);
    const b = walk(1);
    // peaks inside the span, with the lowest score between them
    const pk: number[] = [];
    for (let j = a; j <= b; j++)
      if (
        pr.sc[j]! > 0.4 * top &&
        pr.sc[j]! >= pr.sc[j - 1]! &&
        pr.sc[j]! > pr.sc[j + 1]!
      )
        pk.push(j);
    n++;
    spans.push(Math.max(0, xs[b]! - xs[a]! - 3 * mpp));
    outers.push(sign > 0 ? xs[b]! : xs[a]!);
    if (pk.length === 2) {
      let low = Infinity;
      for (let j = pk[0]!; j <= pk[1]!; j++) low = Math.min(low, pr.sc[j]!);
      if (low < 0.1 * top && xs[pk[1]!]! - xs[pk[0]!]! > 3 * mpp)
        twins.push(xs[pk[1]!]! - xs[pk[0]!]!);
    }
  }
  if (n < 5) return undefined;
  const med = (v: number[]) => {
    const s = [...v].sort((x, y) => x - y);
    return s[Math.floor(s.length / 2)]!;
  };
  const span = med(spans);
  const outer = med(outers);
  if (span <= 8e-4) return { kind: "sharp", size: 0, lines: n, outer: sd.seen };
  if (twins.length >= 0.5 * n)
    return { kind: "chamfer", size: med(twins), lines: n, outer };
  return { kind: "round", size: span, lines: n, outer };
}
function measureRound(
  name: string,
  rb: {
    axis: 0 | 1 | 2;
    c: [number, number];
    r: number;
    lo: number;
    hi: number;
  },
  B: Basis,
  G: Gradient,
  W: number,
  H: number,
  D: DepthBuffer,
  _E: MeshEdges,
  _b: number,
): BodyWidth {
  const a = rb.axis;
  const o = [0, 1, 2].filter((k) => k !== a) as [number, number];
  const A: V3 = [0, 0, 0];
  A[a] = 1;
  const U: V3 = [0, 0, 0];
  U[o[0]] = 1;
  const V: V3 = [0, 0, 0];
  V[o[1]] = 1;
  const rs: number[] = [];
  for (let r = 0.4 * rb.r; r <= 2.6 * rb.r; r += rb.r / 200) rs.push(r);
  const hist = new Float64Array(rs.length);
  const perLine: number[][] = [];
  const modelSeg: [V2, V2][] = [];
  const stations = 16;
  const len = rb.hi - rb.lo;
  const point = (t: number, r: number, th: number): V3 => {
    const X: V3 = [0, 0, 0];
    X[a] = t;
    X[o[0]] = rb.c[0] + r * Math.cos(th);
    X[o[1]] = rb.c[1] + r * Math.sin(th);
    return X;
  };
  const limbs = (t: number, r: number): number[] => {
    // limb: (X - P) . n = 0 with n = cos U + sin V: a cos + b sin = -r
    const Cc = point(t, 0, 0);
    const d = [Cc[0] - B.P[0], Cc[1] - B.P[1], Cc[2] - B.P[2]];
    const ca = d[o[0]]!;
    const cb = d[o[1]]!;
    const R = Math.hypot(ca, cb);
    if (R <= r) return [];
    const phi = Math.atan2(cb, ca);
    const c = Math.acos(-r / R);
    return [phi + c, phi - c];
  };
  for (let s = 0; s < stations; s++) {
    const t = rb.lo + len * (0.1 + (0.8 * (s + 0.5)) / stations);
    for (const which of [0, 1]) {
      const sc = new Float64Array(rs.length);
      let ok = true;
      for (let i = 0; i < rs.length; i++) {
        const th = limbs(t, rs[i]!)[which];
        if (th === undefined) {
          ok = false;
          break;
        }
        const X = point(t, rs[i]!, th);
        const p = projectBasis(B, X);
        const d = imageDir(B, X, A, 1e-3);
        if (!p || !d || p[0] < 1 || p[1] < 1 || p[0] > W - 2 || p[1] > H - 2)
          continue;
        const [g, al] = across(G, p, [-d[1], d[0]]);
        sc[i] = al > 0.75 ? g : 0;
      }
      if (!ok) continue;
      const th0 = limbs(t, rb.r)[which];
      if (th0 !== undefined) {
        const X = point(t, rb.r, th0);
        const X2 = point(Math.min(rb.hi, t + len / stations), rb.r, th0);
        const p = projectBasis(B, X);
        const q = projectBasis(B, X2);
        if (p && q && seenAt(D, B, X)) modelSeg.push([p, q]);
      }
      let mx = 0;
      for (const v of sc) mx = Math.max(mx, v);
      const pk = peaks(sc, Math.max(2, 0.3 * mx));
      perLine.push(pk.map((i) => rs[i]!));
      for (const i of pk) hist[i]! += sc[i]!;
    }
  }
  // smooth and pick
  let bi = -1;
  for (let i = 2; i < hist.length - 2; i++) {
    const v =
      hist[i - 2]! * 0.2 +
      hist[i - 1]! * 0.6 +
      hist[i]! +
      hist[i + 1]! * 0.6 +
      hist[i + 2]! * 0.2;
    if (
      bi < 0 ||
      v >
        hist[bi - 2]! * 0.2 +
          hist[bi - 1]! * 0.6 +
          hist[bi]! +
          hist[bi + 1]! * 0.6 +
          hist[bi + 2]! * 0.2
    )
      bi = i;
  }
  const lines = perLine.length;
  const r = bi >= 0 ? rs[bi]! : null;
  const sup =
    r == null
      ? 0
      : perLine.filter((l) =>
          l.some((v) => Math.abs(v - r) <= Math.max(3e-4, 0.04 * r)),
        ).length;
  const support = lines ? sup / lines : 0;
  const seen = r != null && support >= 0.25 ? r : null;
  const found: [V2, V2][] = [];
  if (seen != null)
    for (let s = 0; s < stations; s++) {
      const t = rb.lo + len * (0.1 + (0.8 * (s + 0.5)) / stations);
      for (const th of limbs(t, seen)) {
        const p = projectBasis(B, point(t, seen, th));
        const q = projectBasis(
          B,
          point(Math.min(rb.hi, t + len / stations), seen, th),
        );
        if (p && q) found.push([p, q]);
      }
    }
  const axisName = "xyz"[a];
  const line =
    seen != null
      ? `${name}: round along ${axisName}, radius ${mm(seen)} mm seen where the model has ${mm(rb.r)} (${Math.round(support * 100)} % of ${lines} limb lines)`
      : `${name}: round along ${axisName}, radius not found (model ${mm(rb.r)} mm; best support ${Math.round(support * 100)} % of ${lines} limb lines)`;
  return {
    body: name,
    axis: "x",
    kind: "round",
    radius: { model: rb.r, seen, support, lines },
    modelWidth: 2 * rb.r,
    seenWidth: seen != null ? 2 * seen : null,
    seenCentre: null,
    line,
    evidence: { model: modelSeg, found },
  };
}

/** SVG of width evidence: the model's side edges (orange, dashed) and the edges found (green). */
export function widthSvg(results: BodyWidth[], sw = 1): string {
  const out: string[] = [];
  for (const r of results) {
    out.push(
      `<g stroke="#ff8c00" stroke-width="${sw}" stroke-dasharray="${4 * sw},${3 * sw}" fill="none">${r.evidence.model.map(([a, b]) => `<line x1="${a[0].toFixed(1)}" y1="${a[1].toFixed(1)}" x2="${b[0].toFixed(1)}" y2="${b[1].toFixed(1)}"/>`).join("")}</g>`,
      `<g stroke="#39ff14" stroke-width="${1.5 * sw}" fill="none">${r.evidence.found.map(([a, b]) => `<line x1="${a[0].toFixed(1)}" y1="${a[1].toFixed(1)}" x2="${b[0].toFixed(1)}" y2="${b[1].toFixed(1)}"/>`).join("")}</g>`,
    );
  }
  return out.join("");
}
