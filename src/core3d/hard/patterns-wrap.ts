// Plates and bands that follow a round face at constant height: a band round a tube (a barrel
// band) and a plate on a cylinder's side. The round face is fitted from its mesh (axis from the
// normals, centre and radius by a least-squares circle), so any round side works: an extruded
// circle, a revolved tube, a cylinder piece `#k`. The band is a ring (outer radius R + height,
// inner radius a little under R so it fuses), the wrapped plate is that ring in common with a
// prism of the outline along the face normal at the plate's centre.
// Names: band <id>:top (the outer round face), <id>:wall.0 / wall.1 (its two sides, wall.0 at
// the lower end along the axis); wrapped plate <id>:top and <id>:plate.<n> (its sides).

import type { Cad } from "../backends/cad.ts";
import { KernelError } from "../kernel/exact/errors.ts";
import { Part } from "../kernel/exact/part.ts";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import { add, cross, dot, fmtM, scale, sub, unit } from "../place/index.ts";
import type { Vec3 } from "../place/index.ts";

export interface Round {
  /** A point on the axis (the middle of the face along it), the unit axis, the radius. */
  centre: Vec3;
  axis: Vec3;
  radius: number;
  /** Extent of the face along the axis from the centre, metres. */
  along: [number, number];
  /** Largest distance of a face point from the fitted radius, metres. */
  residual: number;
  /**
   * A tapered round (a cone): the radius grows this much per metre along the axis; `radius` is
   * the radius at the centre. Absent on a cylinder.
   */
  taper?: number;
}

/** The radius of a round at `s` metres along its axis from its centre. */
export const radiusAt = (R: Round, s: number): number =>
  R.radius + (R.taper ?? 0) * s;

/** The smallest-eigenvalue direction of a symmetric 3 x 3 matrix (Jacobi rotations). */
function smallestEigen(m: number[][]): Vec3 {
  const a = m.map((r) => [...r]);
  const v = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  for (let sweep = 0; sweep < 50; sweep++) {
    let off = 0;
    for (let p = 0; p < 3; p++)
      for (let q = p + 1; q < 3; q++) off += a[p]![q]! ** 2;
    if (off < 1e-30) break;
    for (let p = 0; p < 3; p++)
      for (let q = p + 1; q < 3; q++) {
        if (Math.abs(a[p]![q]!) < 1e-300) continue;
        const th = (a[q]![q]! - a[p]![p]!) / (2 * a[p]![q]!);
        const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < 3; k++) {
          const akp = a[k]![p]!;
          const akq = a[k]![q]!;
          a[k]![p] = c * akp - s * akq;
          a[k]![q] = s * akp + c * akq;
        }
        for (let k = 0; k < 3; k++) {
          const apk = a[p]![k]!;
          const aqk = a[q]![k]!;
          a[p]![k] = c * apk - s * aqk;
          a[q]![k] = s * apk + c * aqk;
        }
        for (let k = 0; k < 3; k++) {
          const vkp = v[k]![p]!;
          const vkq = v[k]![q]!;
          v[k]![p] = c * vkp - s * vkq;
          v[k]![q] = s * vkp + c * vkq;
        }
      }
  }
  let best = 0;
  for (let k = 1; k < 3; k++) if (a[k]![k]! < a[best]![best]!) best = k;
  return unit([v[0]![best]!, v[1]![best]!, v[2]![best]!]);
}

/** Fits a round face (all regions in `regions`) of a mesh. Throws when it is not round. */
export function fitRound(
  m: RegionMesh,
  regions: Set<number>,
  label: string,
  opts: { taper?: boolean } = {},
): Round {
  const P = m.positions;
  const T = m.triangles;
  const pt = (v: number): Vec3 => [P[v * 3]!, P[v * 3 + 1]!, P[v * 3 + 2]!];
  const S = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const cs: Vec3[] = [];
  for (let t = 0; t < T.length / 3; t++) {
    if (!regions.has(m.region[t]!)) continue;
    const a = pt(T[t * 3]!);
    const b = pt(T[t * 3 + 1]!);
    const c = pt(T[t * 3 + 2]!);
    const n = cross(sub(b, a), sub(c, a));
    const area = Math.hypot(...n);
    if (area < 1e-14) continue;
    const u = scale(n, 1 / area);
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++) S[i]![j]! += area * u[i]! * u[j]!;
    cs.push(a, b, c);
  }
  if (cs.length < 9)
    throw new KernelError(
      "query.name",
      `${label}: the face is not round (too few triangles to fit a circle).`,
      "",
      "name a round side, for example cyl:side.0#0",
    );
  let axis = smallestEigen(S);
  // a stable sign: the axis points to +Z, else +Y, else +X
  const k = Math.abs(axis[2]) > 1e-6 ? 2 : Math.abs(axis[1]) > 1e-6 ? 1 : 0;
  if (axis[k] < 0) axis = scale(axis, -1);
  const e1 = unit(
    Math.abs(axis[0]) < 0.9 ? cross(axis, [1, 0, 0]) : cross(axis, [0, 1, 0]),
  );
  const e2 = cross(axis, e1);
  // circle fit (Kasa): x^2 + y^2 + D x + E y + F = 0
  const N = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const r = [0, 0, 0];
  for (const p of cs) {
    const x = dot(p, e1);
    const y = dot(p, e2);
    const row = [x, y, 1];
    const z = -(x * x + y * y);
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) N[i]![j]! += row[i]! * row[j]!;
      r[i]! += row[i]! * z;
    }
  }
  const sol = solve3(N, r);
  const cx = -sol[0] / 2;
  const cy = -sol[1] / 2;
  const R = Math.sqrt(Math.max(0, cx * cx + cy * cy - sol[2]));
  let lo = Infinity;
  let hi = -Infinity;
  let res = 0;
  for (const p of cs) {
    const x = dot(p, e1) - cx;
    const y = dot(p, e2) - cy;
    res = Math.max(res, Math.abs(Math.hypot(x, y) - R));
    const s = dot(p, axis);
    lo = Math.min(lo, s);
    hi = Math.max(hi, s);
  }
  const tol = Math.max(5e-4, R * 0.02);
  if ((!(R > 0) || res > tol) && opts.taper) {
    const cone = fitCone(cs, axis, e1, e2);
    if (cone && cone.res <= Math.max(2e-4, cone.radius * 0.02))
      return cone.round;
  }
  if (!(R > 0) || res > tol)
    throw new KernelError(
      "section.plane",
      `${label}: the face is not round: its points lie up to ${fmtM(res)} m off the best circle (radius ${fmtM(R)} m).`,
      "",
      opts.taper
        ? "use a round side: a cylinder or a cone (a body of circle stations); on other faces use plate without wrap"
        : "wrap on a round side (an extruded circle, a tube); on other faces use plate without wrap",
    );
  const mid = (lo + hi) / 2;
  const centre = add(add(scale(e1, cx), scale(e2, cy)), scale(axis, mid));
  return {
    centre,
    axis,
    radius: R,
    along: [lo - mid, hi - mid],
    residual: res,
  };
}

function solve3(A: number[][], b: number[]): [number, number, number] {
  const m = A.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < 3; c++) {
    let p = c;
    for (let r = c + 1; r < 3; r++)
      if (Math.abs(m[r]![c]!) > Math.abs(m[p]![c]!)) p = r;
    [m[c], m[p]] = [m[p]!, m[c]!];
    const d = m[c]![c]! || 1e-300;
    for (let r = 0; r < 3; r++) {
      if (r === c) continue;
      const f = m[r]![c]! / d;
      for (let k = c; k < 4; k++) m[r]![k]! -= f * m[c]![k]!;
    }
  }
  return [m[0]![3]! / m[0]![0]!, m[1]![3]! / m[1]![1]!, m[2]![3]! / m[2]![2]!];
}

/** Renames an operation's faces on a part in place (the kernel's `rename`, merges allowed). */
export function renameOp(
  p: Part,
  op: string,
  fn: (role: string) => { op: string; role: string } | null,
): void {
  p.rename(
    (f) => {
      if (f.op !== op) return null;
      const n = fn(f.role);
      return n ? `${n.op}:${n.role}` : null;
    },
    { merge: true },
  );
}

/**
 * A ring round the axis from `s0` to `s1` (metres along it from the round's centre), radii
 * `r0` (inner) to `r1` (outer). Faces: `<op>:top` outer, `<op>:base` inner, `<op>:wall.0` at
 * s0, `<op>:wall.1` at s1.
 */
export function ring(
  cad: Cad,
  op: string,
  R: Round,
  s0: number,
  s1: number,
  r0: number,
  r1: number,
): Part {
  const e1 = unit(
    Math.abs(R.axis[0]) < 0.9
      ? cross(R.axis, [1, 0, 0])
      : cross(R.axis, [0, 1, 0]),
  );
  const tmp = `${op}__ring`;
  // a rectangle in a plane through the axis (local x radial, local y along the axis), revolved
  const part = Part.revolve(cad, {
    id: tmp,
    section: {
      start: [r0, s0],
      segments: [
        { to: [r1, s0], name: "w0" },
        { to: [r1, s1], name: "out" },
        { to: [r0, s1], name: "w1" },
        { to: [r0, s0], name: "in" },
      ],
      frame: { origin: R.centre, normal: cross(e1, R.axis), xDir: e1 },
    },
    axis: "y",
  });
  const map: Record<string, string> = {
    w0: "wall.0",
    out: "top",
    w1: "wall.1",
    in: "base",
  };
  renameOp(part, tmp, (role) => ({
    op,
    role: map[role.replace(/^side\./, "").replace(/#\d+$/, "")] ?? role,
  }));
  return part;
}

/** How far into the solid a band or plate's foot reaches, metres (so the fuse is solid). */
export const FOOT = 3e-4;

/**
 * A cone fitted to face points: centre (cx, cy) across the axis and a radius linear along it,
 * from x^2 + y^2 + D x + E y + F + G s + H s^2 = 0 (the squared radius is quadratic in s).
 */
function fitCone(
  cs: Vec3[],
  axis: Vec3,
  e1: Vec3,
  e2: Vec3,
): { round: Round; res: number; radius: number } | null {
  const n = 5;
  const N = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const r = new Array<number>(n).fill(0);
  let lo = Infinity;
  let hi = -Infinity;
  for (const p of cs) {
    const s = dot(p, axis);
    lo = Math.min(lo, s);
    hi = Math.max(hi, s);
  }
  const mid = (lo + hi) / 2;
  for (const p of cs) {
    const x = dot(p, e1);
    const y = dot(p, e2);
    const s = dot(p, axis) - mid;
    const row = [x, y, 1, s, s * s];
    const z = -(x * x + y * y);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) N[i]![j]! += row[i]! * row[j]!;
      r[i]! += row[i]! * z;
    }
  }
  const sol = solveN(N, r);
  if (!sol) return null;
  const cx = -sol[0]! / 2;
  const cy = -sol[1]! / 2;
  const rr = (s: number) =>
    Math.sqrt(
      Math.max(0, cx * cx + cy * cy - sol[2]! - sol[3]! * s - sol[4]! * s * s),
    );
  const r0 = rr(0);
  const k = (rr(hi - mid) - rr(lo - mid)) / Math.max(1e-9, hi - lo);
  if (!(r0 > 0)) return null;
  let res = 0;
  for (const p of cs) {
    const x = dot(p, e1) - cx;
    const y = dot(p, e2) - cy;
    const s = dot(p, axis) - mid;
    res = Math.max(res, Math.abs(Math.hypot(x, y) - (r0 + k * s)));
  }
  const centre = add(add(scale(e1, cx), scale(e2, cy)), scale(axis, mid));
  return {
    round: {
      centre,
      axis,
      radius: r0,
      along: [lo - mid, hi - mid],
      residual: res,
      ...(Math.abs(k) > 1e-4 ? { taper: k } : {}),
    },
    res,
    radius: r0,
  };
}

/** Solve A x = b (n x n) by elimination with pivoting; null when singular. */
function solveN(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let i = c + 1; i < n; i++)
      if (Math.abs(M[i]![c]!) > Math.abs(M[p]![c]!)) p = i;
    if (Math.abs(M[p]![c]!) < 1e-300) return null;
    [M[c], M[p]] = [M[p]!, M[c]!];
    for (let i = c + 1; i < n; i++) {
      const f = M[i]![c]! / M[c]![c]!;
      for (let j = c; j <= n; j++) M[i]![j]! -= f * M[c]![j]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = M[i]![n]!;
    for (let j = i + 1; j < n; j++) s -= M[i]![j]! * x[j]!;
    x[i] = s / M[i]![i]!;
  }
  return x;
}
