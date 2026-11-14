// A reference picture that is not a true flat view: a perspective picture standing for one of
// the plain views (most pictures of anything). Its camera is solved from what the picture gives
// before any model exists:
// - `origin`: the picture pixel of the world origin;
// - `length`: two picture points on a stated plane and the metres between them;
// - `along`: picture lines stated as parallel to a model axis (their vanishing points);
// - `twins`: one feature seen on both sides (near and far, mirrored across x = 0): its two points
//   lie on a line along the across axis;
// - `pairs`: model points of built bodies and their picture points (a later refinement).
// An outline traced on such a picture is carried through the camera onto a stated plane (the
// centre plane, a side plane at a stated or solved offset) and becomes an outline in metres in
// the plane of the view it stands for, usable wherever a flat view's outline is.
import type { Basis } from "./campairs.ts";
import type { TracedLoop } from "./simplify.ts";
import { segsFromPx } from "./refset.ts";

export type V2 = [number, number];
export type V3 = [number, number, number];
export type Side = "left" | "right" | "front" | "back" | "top" | "bottom";
export type Axis = "x" | "y" | "z";

/** World axes of a plain view's plane: u (picture right), v (picture up), n (towards the viewer). */
export const SIDE_FRAME: Record<Side, { u: V3; v: V3; n: V3 }> = {
  left: { u: [0, 0, -1], v: [0, 1, 0], n: [1, 0, 0] },
  right: { u: [0, 0, 1], v: [0, 1, 0], n: [-1, 0, 0] },
  front: { u: [1, 0, 0], v: [0, 1, 0], n: [0, 0, 1] },
  back: { u: [-1, 0, 0], v: [0, 1, 0], n: [0, 0, -1] },
  top: { u: [1, 0, 0], v: [0, 0, -1], n: [0, 1, 0] },
  bottom: { u: [1, 0, 0], v: [0, 0, 1], n: [0, -1, 0] },
};

/**
 * A plane of the view: "centre" (through the origin, square to the view), or a side plane at
 * `offset` metres towards the viewer (negative: away), or one whose offset is solved from twins
 * (the same corner seen on the near and the far side).
 */
export type PlaneSpec =
  | "centre"
  | { offset: number }
  | { offset: "solve"; twins: { near: V2; far: V2 }[] };

export type Statements = {
  stands_for: Side;
  origin: V2;
  /**
   * The origin pixel shows the origin's place on this plane (a visible corner on a side at a
   * known offset); default the centre plane.
   */
  origin_on?: PlaneSpec;
  length?: { from: V2; to: V2; metres: number; on?: PlaneSpec };
  along?: { axis: Axis; lines: [V2, V2][] }[];
  twins?: { near: V2; far: V2 }[];
  pairs?: { name: string; model: V3; picture: V2; body?: string }[];
  /** Degrees: one value fixes it, a range bounds it (default 10 to 90). */
  fov?: number | [number, number];
};

export type KindFit = {
  kind: string;
  count: number;
  rmsPx: number;
  worstPx: number;
};

export type PerspCamera = {
  basis: Basis;
  fov: number;
  rmsPx: number;
  kinds: KindFit[];
  fovFixed: boolean;
  fovFits: [number, number];
  /** When the fov is not fixed: how far points on the centre plane move between the ends of fovFits. */
  fovEffectMm?: number;
  lines: string[];
};

export class PerspRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PerspRefusal";
  }
}

const D2R = Math.PI / 180;
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const scl = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const addV = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const norm = (a: V3): V3 => scl(a, 1 / (Math.hypot(...a) || 1));
const AXV: Record<Axis, V3> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
const fovOfF = (F: number, H: number) => (2 * Math.atan(H / 2 / F)) / D2R;
const fOfFov = (fov: number, H: number) => H / 2 / Math.tan((fov * D2R) / 2);

/** Rotation matrix (rows) of a turn vector (Rodrigues). */
function rot(w: V3): number[] {
  const t = Math.hypot(...w);
  if (t < 1e-15) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const [x, y, z] = scl(w, 1 / t);
  const c = Math.cos(t);
  const s = Math.sin(t);
  const C = 1 - c;
  return [
    c + x * x * C,
    x * y * C - z * s,
    x * z * C + y * s,
    y * x * C + z * s,
    c + y * y * C,
    y * z * C - x * s,
    z * x * C - y * s,
    z * y * C + x * s,
    c + z * z * C,
  ];
}

/** Rows r, u, f of a basis turned by a small turn in world axes. */
function turned(B: { r: V3; u: V3; f: V3 }, w: V3): { r: V3; u: V3; f: V3 } {
  const R = rot(w);
  const ap = (v: V3): V3 => [
    R[0]! * v[0] + R[1]! * v[1] + R[2]! * v[2],
    R[3]! * v[0] + R[4]! * v[1] + R[5]! * v[2],
    R[6]! * v[0] + R[7]! * v[1] + R[8]! * v[2],
  ];
  return { r: ap(B.r), u: ap(B.u), f: ap(B.f) };
}

/** The ray direction (world) of a picture point. */
export function rayOf(B: Basis, p: V2): V3 {
  const a = (p[0] - B.cx) / B.F;
  const b = -(p[1] - B.cy) / B.F;
  return addV(addV(B.f, scl(B.r, a)), scl(B.u, b));
}

/** Where a picture point's ray meets the plane n.X = c (null when it does not, or behind). */
export function onPlane(B: Basis, p: V2, n: V3, c: number): V3 | null {
  const d = rayOf(B, p);
  const nd = dot(n, d);
  if (Math.abs(nd) < 1e-12) return null;
  const t = (c - dot(n, B.P)) / nd;
  if (!(t > 0)) return null;
  return addV(B.P, scl(d, t));
}

export function project(B: Basis, X: V3): V2 | null {
  const v: V3 = [X[0] - B.P[0], X[1] - B.P[1], X[2] - B.P[2]];
  const z = dot(v, B.f);
  if (z <= 1e-9) return null;
  return [B.cx + (B.F * dot(v, B.r)) / z, B.cy - (B.F * dot(v, B.u)) / z];
}

/** Picture distance of point a from the line through m towards the vanishing point of d. */
function lineMiss(B: Basis, a: V2, m: V2, d: V3): number {
  // vanishing point, homogeneous
  const fd = dot(B.f, d);
  const vx = B.cx * fd + B.F * dot(B.r, d);
  const vy = B.cy * fd - B.F * dot(B.u, d);
  const vw = fd;
  // line through m (m, 1) and v
  const l0 = m[1] * vw - vy;
  const l1 = vx - m[0] * vw;
  const l2 = m[0] * vy - m[1] * vx;
  const L = Math.hypot(l0, l1);
  if (L < 1e-15) return 0;
  return (l0 * a[0] + l1 * a[1] + l2) / L;
}

/** The plane offset of a spec (solving it from twins through a camera when asked). */
export function planeOffset(B: Basis, side: Side, spec: PlaneSpec): number {
  if (spec === "centre") return 0;
  if (typeof spec.offset === "number") return spec.offset;
  return solveOffset(B, side, spec.twins);
}

/**
 * The offset a of a side plane from twins: near on n.X = a, far on n.X = -a, same place in the
 * plane. Searched over 0..0.5 m (then refined) for the least picture miss of the far point.
 */
export function solveOffset(
  B: Basis,
  side: Side,
  twins: { near: V2; far: V2 }[],
): number {
  if (!twins.length)
    throw new PerspRefusal(
      'offset "solve" needs twins: [{ "near": [x, y], "far": [x, y] }] (one corner seen on the near and the far side).',
    );
  const n = SIDE_FRAME[side].n;
  const miss = (a: number) => {
    let s = 0;
    for (const t of twins) {
      const X = onPlane(B, t.near, n, a);
      if (!X) return Infinity;
      const Xf = addV(X, scl(n, -2 * a));
      const q = project(B, Xf);
      if (!q) return Infinity;
      s += (q[0] - t.far[0]) ** 2 + (q[1] - t.far[1]) ** 2;
    }
    return s;
  };
  let best = 0;
  let bestV = Infinity;
  for (let k = 0; k <= 500; k++) {
    const a = k * 0.001;
    const v = miss(a);
    if (v < bestV) {
      bestV = v;
      best = a;
    }
  }
  let lo = Math.max(0, best - 0.001);
  let hi = best + 0.001;
  for (let it = 0; it < 40; it++) {
    const a = lo + (hi - lo) / 3;
    const b = hi - (hi - lo) / 3;
    if (miss(a) < miss(b)) hi = b;
    else lo = a;
  }
  return (lo + hi) / 2;
}

/** The model point the stated origin pixel shows: the world origin, or its twin on a side plane. */
export function originPoint(st: Statements): V3 {
  const a =
    st.origin_on &&
    st.origin_on !== "centre" &&
    typeof st.origin_on.offset === "number"
      ? st.origin_on.offset
      : 0;
  return scl(SIDE_FRAME[st.stands_for].n, a);
}

/** Residuals in px, grouped by kind. */
function residuals(
  B: Basis,
  st: Statements,
  W: number,
): { kind: string; v: number }[] {
  const out: { kind: string; v: number }[] = [];
  const big = 1e4;
  const o = project(B, originPoint(st));
  if (!o) out.push({ kind: "origin", v: big }, { kind: "origin", v: big });
  else
    out.push(
      { kind: "origin", v: o[0] - st.origin[0] },
      { kind: "origin", v: o[1] - st.origin[1] },
    );
  const lineSets: { axis: Axis; lines: [V2, V2][] }[] = [...(st.along ?? [])];
  if (st.twins?.length)
    lineSets.push({
      axis: "x",
      lines: st.twins.map((t) => [t.near, t.far] as [V2, V2]),
    });
  for (const g of lineSets)
    for (const [a, b] of g.lines) {
      const m: V2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const d = AXV[g.axis];
      out.push(
        { kind: `along ${g.axis}`, v: lineMiss(B, a, m, d) },
        { kind: `along ${g.axis}`, v: lineMiss(B, b, m, d) },
      );
    }
  if (st.length) {
    const L = st.length;
    const n = SIDE_FRAME[st.stands_for].n;
    const c =
      L.on && L.on !== "centre" && typeof L.on.offset === "number"
        ? L.on.offset
        : 0;
    const A = onPlane(B, L.from, n, c);
    const Bp = onPlane(B, L.to, n, c);
    const px = Math.hypot(L.to[0] - L.from[0], L.to[1] - L.from[1]);
    if (!A || !Bp) out.push({ kind: "length", v: big });
    else
      out.push({
        kind: "length",
        v:
          (Math.hypot(A[0] - Bp[0], A[1] - Bp[1], A[2] - Bp[2]) / L.metres -
            1) *
          px,
      });
  }
  for (const p of st.pairs ?? []) {
    const q = project(B, p.model);
    if (!q) out.push({ kind: "pairs", v: big }, { kind: "pairs", v: big });
    else
      out.push(
        { kind: "pairs", v: q[0] - p.picture[0] },
        { kind: "pairs", v: q[1] - p.picture[1] },
      );
  }
  void W;
  return out;
}

/** Least squares (Levenberg-Marquardt, numeric Jacobian) over the free entries of x. */
function lmSolve(
  x0: number[],
  free: number[],
  res: (x: number[]) => number[],
  steps: number[],
  iters = 120,
): { x: number[]; cost: number } {
  let x = x0.slice();
  let r = res(x);
  const sq = (v: number[]) => v.reduce((a, b) => a + b * b, 0);
  let cost = sq(r);
  let lambda = 1e-3;
  const n = free.length;
  for (let it = 0; it < iters; it++) {
    const J: number[][] = free.map((j) => {
      const q = x.slice();
      q[j]! += steps[j]!;
      const rq = res(q);
      return rq.map((v, i) => (v - r[i]!) / steps[j]!);
    });
    const A = new Array<number>(n * n).fill(0);
    const g = new Array<number>(n).fill(0);
    for (let a = 0; a < n; a++) {
      for (let i = 0; i < r.length; i++) g[a]! += J[a]![i]! * r[i]!;
      for (let b = a; b < n; b++) {
        let s = 0;
        for (let i = 0; i < r.length; i++) s += J[a]![i]! * J[b]![i]!;
        A[a * n + b] = s;
        A[b * n + a] = s;
      }
    }
    let better = false;
    while (lambda < 1e12) {
      const D = A.slice();
      for (let a = 0; a < n; a++)
        D[a * n + a]! += lambda * (A[a * n + a]! + 1e-9);
      const d = gauss(
        D,
        g.map((v) => -v),
        n,
      );
      if (!d) {
        lambda *= 10;
        continue;
      }
      const q = x.slice();
      for (let a = 0; a < n; a++) q[free[a]!]! += d[a]!;
      const rq = res(q);
      const cq = sq(rq);
      if (cq < cost) {
        better = cost - cq > 1e-12 * (1 + cost);
        x = q;
        r = rq;
        cost = cq;
        lambda = Math.max(1e-9, lambda / 3);
        break;
      }
      lambda *= 4;
    }
    if (!better) break;
  }
  return { x, cost };
}

function gauss(A: number[], b: number[], n: number): number[] | null {
  const M = A.slice();
  const v = b.slice();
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
      const t = v[c]!;
      v[c] = v[p]!;
      v[p] = t;
    }
    for (let r = c + 1; r < n; r++) {
      const f = M[r * n + c]! / M[c * n + c]!;
      if (!f) continue;
      for (let k = c; k < n; k++) M[r * n + k]! -= f * M[c * n + k]!;
      v[r]! -= f * v[c]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = v[r]!;
    for (let k = r + 1; k < n; k++) s -= M[r * n + k]! * x[k]!;
    x[r] = s / M[r * n + r]!;
  }
  return x;
}

/**
 * The camera of a perspective picture from statements (see the file header). Refused, with the
 * reason, when the statements cannot fix it.
 */
export function solvePerspective(
  st: Statements,
  W: number,
  H: number,
): PerspCamera {
  const frame = SIDE_FRAME[st.stands_for];
  if (!frame)
    throw new PerspRefusal(
      `stands_for "${String(st.stands_for)}": give the plain view this picture stands for: left, right, front, back, top or bottom.`,
    );
  if (!Array.isArray(st.origin) || st.origin.length !== 2)
    throw new PerspRefusal(
      'give "origin": [x, y], the picture pixel of the world origin (the point the flat view would put at 0, 0).',
    );
  const nLines =
    (st.along ?? []).reduce((a, g) => a + g.lines.length, 0) +
    (st.twins?.length ?? 0);
  const nPairs = st.pairs?.length ?? 0;
  if (!st.length && nPairs < 3)
    throw new PerspRefusal(
      'nothing fixes the size: give "length": {"from":[x,y],"to":[x,y],"metres":m} (two points on the centre plane and the length between them), or 3 or more pairs on built bodies.',
    );
  const axes = new Set(
    (st.along ?? []).filter((g) => g.lines.length).map((g) => g.axis),
  );
  if (st.twins?.length) axes.add("x");
  if (axes.size < 2 && nPairs < 4)
    throw new PerspRefusal(
      `the turn of the camera is not fixed: lines along ${axes.size ? [...axes].join(", ") : "no axis"} only. State picture lines along two axes, for example "along":[{"axis":"z","lines":[[[x,y],[x,y]],...]},{"axis":"y","lines":[...]}] (edges that run lengthwise and upright on the model), 2 or more per axis.`,
    );
  void nLines;
  const fixedFov = typeof st.fov === "number" ? st.fov : null;
  const fovB: [number, number] = Array.isArray(st.fov) ? st.fov : [10, 90];
  const logF: [number, number] = [
    Math.log(fOfFov(fovB[1], H)),
    Math.log(fOfFov(fovB[0], H)),
  ];
  const mid = (logF[0] + logF[1]) / 2;
  const half = Math.max(1e-9, (logF[1] - logF[0]) / 2);
  const cx = W / 2;
  const cy = H / 2;
  let R0 = { r: frame.u, u: frame.v, f: scl(frame.n, -1) };
  const basisOf = (x: number[], Fset?: number): Basis => {
    const t = turned(R0, [x[0]!, x[1]!, x[2]!]);
    const F =
      Fset ??
      (fixedFov !== null
        ? fOfFov(fixedFov, H)
        : Math.exp(mid + half * Math.tanh(x[6]!)));
    return { P: [x[3]!, x[4]!, x[5]!], r: t.r, u: t.u, f: t.f, F, cx, cy };
  };
  const scale = st.length
    ? st.length.metres
    : Math.max(0.1, ...(st.pairs ?? []).map((p) => Math.hypot(...p.model)));
  const resOf = (Fset?: number) => (x: number[]) =>
    residuals(basisOf(x, Fset), st, W).map((r) => r.v);
  const steps = [
    1e-6,
    1e-6,
    1e-6,
    1e-6 * scale,
    1e-6 * scale,
    1e-6 * scale,
    1e-5,
  ];
  const free = fixedFov !== null ? [0, 1, 2, 3, 4, 5] : [0, 1, 2, 3, 4, 5, 6];
  // starts: turns about the view's own axes, distance from the length
  const pxLen = st.length
    ? Math.hypot(
        st.length.to[0] - st.length.from[0],
        st.length.to[1] - st.length.from[1],
      )
    : 0.25 * Math.max(W, H);
  let best: { x: number[]; cost: number } | null = null;
  for (const fov0 of fixedFov !== null ? [fixedFov] : [25, 50])
    for (const yaw of [-40, -20, 0, 20, 40])
      for (const pitch of [-30, -15, 0, 15, 30])
        for (const roll of [-12, 0, 12]) {
          const w0 = addV(
            addV(scl(frame.v, yaw * D2R), scl(frame.u, pitch * D2R)),
            scl(frame.n, roll * D2R),
          );
          const R = turned(R0, w0);
          const F0 = fOfFov(Math.min(fovB[1], Math.max(fovB[0], fov0)), H);
          const D = (F0 * scale) / pxLen;
          const b0: Basis = { P: [0, 0, 0], ...R, F: F0, cx, cy };
          const d = norm(rayOf(b0, st.origin));
          const P = scl(d, -D);
          const k0 =
            fixedFov !== null
              ? 0
              : Math.atanh(
                  Math.max(
                    -0.999,
                    Math.min(0.999, (Math.log(F0) - mid) / half),
                  ),
                );
          const x0 = [w0[0], w0[1], w0[2], P[0], P[1], P[2], k0];
          const f = lmSolve(x0, free, resOf(), steps, 80);
          if (!best || f.cost < best.cost) best = f;
        }
  const fit = lmSolve(best!.x, free, resOf(), steps, 200);
  const B = basisOf(fit.x);
  const all = residuals(B, st, W);
  const nRes = all.length;
  const rms = Math.sqrt(fit.cost / Math.max(1, nRes));
  const kinds: KindFit[] = [];
  for (const k of [...new Set(all.map((r) => r.kind))]) {
    const v = all.filter((r) => r.kind === k).map((r) => Math.abs(r.v));
    kinds.push({
      kind: k,
      count: k === "length" ? v.length : v.length / 2,
      rmsPx: Math.sqrt(v.reduce((a, b) => a + b * b, 0) / v.length),
      worstPx: Math.max(...v),
    });
  }
  const fov = fovOfF(B.F, H);
  // fov profile: refit at fixed focal lengths over the range
  let fovFits: [number, number] = [fov, fov];
  let fovFixed = true;
  let fovEffectMm: number | undefined;
  if (fixedFov === null) {
    const prof: { fov: number; rms: number; x: number[]; F: number }[] = [];
    for (let k = 0; k <= 16; k++) {
      const F = Math.exp(logF[0] + ((logF[1] - logF[0]) * k) / 16);
      // keep the size: move the camera back along its view as the focal length grows
      const ratio = F / B.F;
      const O = onPlane(B, st.origin, frame.n, 0) ?? [0, 0, 0];
      const Pn = addV(O, scl(addV(B.P, scl(O, -1)), ratio));
      const x0 = fit.x.slice();
      x0[3] = Pn[0];
      x0[4] = Pn[1];
      x0[5] = Pn[2];
      const f = lmSolve(x0, [0, 1, 2, 3, 4, 5], resOf(F), steps, 80);
      prof.push({
        fov: fovOfF(F, H),
        rms: Math.sqrt(f.cost / nRes),
        x: f.x,
        F,
      });
    }
    const limit = Math.max(rms + 0.5, rms * 1.25);
    const ok = prof.filter((p) => p.rms <= limit);
    if (ok.length) {
      fovFits = [
        Math.min(...ok.map((p) => p.fov)),
        Math.max(...ok.map((p) => p.fov)),
      ];
      fovFixed = ok.length < prof.length - 1;
      // what changes with it: the centre plane's points between the two ends
      const lo = ok.reduce((a, b) => (b.fov < a.fov ? b : a));
      const hi = ok.reduce((a, b) => (b.fov > a.fov ? b : a));
      const Blo = basisOf(lo.x, lo.F);
      const Bhi = basisOf(hi.x, hi.F);
      const probe: V2[] = [st.origin];
      if (st.length) probe.push(st.length.from, st.length.to);
      for (const g of st.along ?? [])
        for (const l of g.lines) probe.push(l[0], l[1]);
      let worst = 0;
      for (const p of probe) {
        const a = onPlane(Blo, p, frame.n, 0);
        const b = onPlane(Bhi, p, frame.n, 0);
        if (a && b)
          worst = Math.max(
            worst,
            Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]),
          );
      }
      fovEffectMm = worst * 1000;
    }
  }
  const lines: string[] = [];
  lines.push(
    `camera of the ${st.stands_for} picture: rms ${rms.toFixed(1)} px over ${kinds.map((k) => `${k.kind} ${k.count} (${k.rmsPx.toFixed(1)} px, worst ${k.worstPx.toFixed(1)})`).join(", ")}; fov ${fov.toFixed(1)} deg; camera ${Math.hypot(...B.P).toFixed(3)} m from the origin, turned ${turnFromView(B, st.stands_for)} from the flat ${st.stands_for} view`,
  );
  if (fixedFov !== null) lines.push(`fov stated: ${fixedFov} deg.`);
  else if (fovFixed)
    lines.push(
      `the picture fixes the fov: ${fovFits[0].toFixed(0)} to ${fovFits[1].toFixed(0)} deg fit.`,
    );
  else
    lines.push(
      `the picture does not fix the fov: every fov from ${fovFits[0].toFixed(0)} to ${fovFits[1].toFixed(0)} deg fits; answered at ${fov.toFixed(0)} deg. Between those ends points on the centre plane move up to ${(fovEffectMm ?? 0).toFixed(1)} mm. ${(fovEffectMm ?? 0) > 2 ? 'State "fov": <deg> if you know it, or add lines along a third axis (across, x) or twins.' : "That is small: the outlines hardly depend on it."}`,
    );
  const bad = kinds.filter((k) => k.worstPx > Math.max(4, 3 * rms));
  if (bad.length)
    lines.push(
      `off: ${bad.map((k) => `${k.kind} worst ${k.worstPx.toFixed(1)} px`).join(", ")}; check those statements on the picture.`,
    );
  return {
    basis: B,
    fov,
    rmsPx: rms,
    kinds,
    fovFixed: fixedFov !== null || fovFixed,
    fovFits,
    ...(fovEffectMm !== undefined && !fovFixed ? { fovEffectMm } : {}),
    lines,
  };
}

/** How the camera is turned from the flat view, in words (yaw, pitch, roll in degrees). */
function turnFromView(B: Basis, side: Side): string {
  const fr = SIDE_FRAME[side];
  const yaw = Math.atan2(dot(B.f, fr.u), -dot(B.f, fr.n)) / D2R;
  const pitch = Math.asin(Math.max(-1, Math.min(1, dot(B.f, fr.v)))) / D2R;
  const roll = Math.atan2(-dot(B.r, fr.v), dot(B.u, fr.v)) / D2R;
  return `yaw ${yaw.toFixed(1)}, pitch ${pitch.toFixed(1)}, roll ${roll.toFixed(1)} deg`;
}

// ---------------------------------------------------------------- outlines carried onto a plane

/** A picture point on a plane of the view, in that plane's 2D metres (u right, v up). */
export function planePoint(
  B: Basis,
  side: Side,
  offset: number,
  p: V2,
): V2 | null {
  const fr = SIDE_FRAME[side];
  const X = onPlane(B, p, fr.n, offset);
  if (!X) return null;
  return [dot(X, fr.u), dot(X, fr.v)];
}

/** A model point in a plane's 2D metres back to the picture. */
export function planeToPicture(
  B: Basis,
  side: Side,
  offset: number,
  q: V2,
): V2 | null {
  const fr = SIDE_FRAME[side];
  const X = addV(addV(scl(fr.u, q[0]), scl(fr.v, q[1])), scl(fr.n, offset));
  return project(B, X);
}

const r6 = (v: number) => Math.round(v * 1e6) / 1e6;

/**
 * An outline's picture segments ([x0,y0,x1,y1] lines, [x0,y0,x1,y1,xm,ym] arcs) carried onto a
 * plane: a section loop in the plane's metres (arcs through their carried middle point) and its
 * bounds (arcs sampled).
 */
export function carrySegments(
  B: Basis,
  side: Side,
  offset: number,
  segmentsPx: number[][],
  closed: boolean,
): { loop: TracedLoop; min: V2; max: V2 } {
  const q = (x: number, y: number): V2 => {
    const p = planePoint(B, side, offset, [x, y]);
    if (!p)
      throw new PerspRefusal(
        `picture point (${x.toFixed(0)}, ${y.toFixed(0)}) does not meet the plane at ${(offset * 1000).toFixed(1)} mm through this camera (the plane is seen edge on or behind it).`,
      );
    return [r6(p[0]), r6(p[1])];
  };
  const s0 = segmentsPx[0]!;
  const start = q(s0[0]!, s0[1]!);
  const segments = segmentsPx.map((s, k) => {
    const to = closed && k === segmentsPx.length - 1 ? start : q(s[2]!, s[3]!);
    return s.length >= 6 ? { to, through: q(s[4]!, s[5]!) } : { to };
  });
  const xs: number[] = [];
  const ys: number[] = [];
  const segs = segsFromPx(segmentsPx);
  for (const s of segs) {
    const n = s.kind === "arc" ? 12 : 1;
    for (let i = 0; i <= n; i++) {
      let p: V2;
      if (s.kind === "arc") {
        const a0 = Math.atan2(s.from[1] - s.center[1], s.from[0] - s.center[0]);
        const a = a0 + (s.sweep * i) / n;
        p = [
          s.center[0] + s.radius * Math.cos(a),
          s.center[1] + s.radius * Math.sin(a),
        ];
      } else p = i ? [s.to[0], s.to[1]] : [s.from[0], s.from[1]];
      const m = q(p[0], p[1]);
      xs.push(m[0]);
      ys.push(m[1]);
    }
  }
  const loop: TracedLoop = { start, segments };
  return {
    loop,
    min: [r6(Math.min(...xs)), r6(Math.min(...ys))],
    max: [r6(Math.max(...xs)), r6(Math.max(...ys))],
  };
}

/** What a perspective picture keeps on the reference set (`pictures[k].perspective`). */
export type PerspRecord = {
  stands_for: Side;
  statements: Statements;
  basis: Basis;
  fov: number;
  rms_px: number;
  fov_fixed: boolean;
  fov_fits: [number, number];
  /** The plane each outline lies on (by outline name); `default` for the rest. */
  on: { default: PlaneSpec; outlines: Record<string, PlaneSpec> };
};

/** The plane spec and offset of one outline of a perspective picture. */
export function outlinePlane(
  rec: PerspRecord,
  name: string,
): { spec: PlaneSpec; offset: number } {
  const spec = rec.on.outlines[name] ?? rec.on.default ?? "centre";
  return { spec, offset: planeOffset(rec.basis, rec.stands_for, spec) };
}

/** Checks a plane spec from a call. */
export function checkPlane(v: unknown, where: string): PlaneSpec {
  if (v === "centre" || v === undefined) return "centre";
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (typeof o.offset === "number" && Number.isFinite(o.offset))
      return { offset: o.offset };
    if (o.offset === "solve" && Array.isArray(o.twins))
      return { offset: "solve", twins: o.twins as { near: V2; far: V2 }[] };
  }
  throw new PerspRefusal(
    `${where}: a plane is "centre", {"offset": <metres towards the viewer>} (a side plane, for example the body's half width) or {"offset":"solve","twins":[{"near":[x,y],"far":[x,y]}]}.`,
  );
}
