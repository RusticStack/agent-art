// Round and regular shapes fitted to a followed edge: circle, ellipse (a round part seen at an
// angle), regular polygon with rounded corners. Each comes back as lines and arcs, so it is stored
// and drawn like any other fitted outline.
import type { Pt } from "./contour.ts";
import type { Segment } from "./fit.ts";

export type ShapeFit =
  | { shape: "circle"; centre: Pt; radius: number; worst: number; rms: number }
  | {
      shape: "ellipse";
      centre: Pt;
      axes: [number, number];
      /** Angle of the first axis from +x, degrees (y down). */
      angle: number;
      worst: number;
      rms: number;
    }
  | {
      shape: "polygon";
      centre: Pt;
      sides: number;
      /** Centre to the middle of a side, px. */
      apothem: number;
      /** Rotation of the first side's normal from +x, degrees. */
      angle: number;
      corner: number;
      worst: number;
      rms: number;
    };

function stats(
  pts: Pt[],
  dist: (p: Pt) => number,
): { worst: number; rms: number } {
  let w = 0;
  let s = 0;
  for (const p of pts) {
    const d = Math.abs(dist(p));
    w = Math.max(w, d);
    s += d * d;
  }
  return { worst: w, rms: Math.sqrt(s / Math.max(1, pts.length)) };
}

/** Least-squares circle (algebraic, then geometric refinement). */
export function fitCircleTo(pts: Pt[]): ShapeFit & { shape: "circle" } {
  let mx = 0;
  let my = 0;
  for (const p of pts) {
    mx += p[0];
    my += p[1];
  }
  mx /= pts.length;
  my /= pts.length;
  let suu = 0;
  let suv = 0;
  let svv = 0;
  let suuu = 0;
  let svvv = 0;
  let suvv = 0;
  let svuu = 0;
  for (const p of pts) {
    const u = p[0] - mx;
    const v = p[1] - my;
    suu += u * u;
    suv += u * v;
    svv += v * v;
    suuu += u * u * u;
    svvv += v * v * v;
    suvv += u * v * v;
    svuu += v * u * u;
  }
  const det = suu * svv - suv * suv || 1e-9;
  const b1 = 0.5 * (suuu + suvv);
  const b2 = 0.5 * (svvv + svuu);
  let cx = (b1 * svv - b2 * suv) / det + mx;
  let cy = (suu * b2 - suv * b1) / det + my;
  let r = 0;
  for (let it = 0; it < 20; it++) {
    r = 0;
    for (const p of pts) r += Math.hypot(p[0] - cx, p[1] - cy);
    r /= pts.length;
    let gx = 0;
    let gy = 0;
    for (const p of pts) {
      const d = Math.hypot(p[0] - cx, p[1] - cy) || 1e-9;
      gx += ((p[0] - cx) / d) * (d - r);
      gy += ((p[1] - cy) / d) * (d - r);
    }
    cx += gx / pts.length;
    cy += gy / pts.length;
  }
  const s = stats(pts, (p) => Math.hypot(p[0] - cx, p[1] - cy) - r);
  return { shape: "circle", centre: [cx, cy], radius: r, ...s };
}

function eig3vec(M: number[][], lam: number): number[] {
  const A = M.map((r, i) => r.map((v, j) => v - (i === j ? lam : 0)));
  const cr = (a: number[], b: number[]) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const c = [cr(A[0], A[1]), cr(A[0], A[2]), cr(A[1], A[2])];
  c.sort((x, y) => Math.hypot(...y) - Math.hypot(...x));
  return c[0];
}

function cubicRoots(a: number, b: number, c: number, d: number): number[] {
  // real roots of a x^3 + b x^2 + c x + d
  const p = b / a;
  const q = c / a;
  const r = d / a;
  const Q = (3 * q - p * p) / 9;
  const Rr = (9 * p * q - 27 * r - 2 * p * p * p) / 54;
  const D = Q * Q * Q + Rr * Rr;
  if (D >= 0) {
    const S = Math.cbrt(Rr + Math.sqrt(D));
    const T = Math.cbrt(Rr - Math.sqrt(D));
    return [-p / 3 + S + T];
  }
  const th = Math.acos(Rr / Math.sqrt(-Q * Q * Q));
  const m = 2 * Math.sqrt(-Q);
  return [0, 1, 2].map((k) => m * Math.cos((th + 2 * Math.PI * k) / 3) - p / 3);
}

/** Point on an ellipse at parameter t. */
export function onEllipse(
  c: Pt,
  ax: [number, number],
  ang: number,
  t: number,
): Pt {
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);
  const x = ax[0] * Math.cos(t);
  const y = ax[1] * Math.sin(t);
  return [c[0] + x * ca - y * sa, c[1] + x * sa + y * ca];
}

/** Distance from p to an ellipse (dense sampling with one refinement). */
export function ellipseDistance(
  c: Pt,
  ax: [number, number],
  ang: number,
  p: Pt,
): number {
  let bt = 0;
  let bd = Infinity;
  for (let k = 0; k < 360; k++) {
    const t = (k / 360) * 2 * Math.PI;
    const q = onEllipse(c, ax, ang, t);
    const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (d < bd) {
      bd = d;
      bt = t;
    }
  }
  for (let k = -20; k <= 20; k++) {
    const t = bt + (k / 20) * ((2 * Math.PI) / 360);
    const q = onEllipse(c, ax, ang, t);
    bd = Math.min(bd, Math.hypot(q[0] - p[0], q[1] - p[1]));
  }
  return bd;
}

/** Direct least-squares ellipse (Fitzgibbon, in the numerically stable form of Halir and Flusser). */
export function fitEllipseTo(
  pts: Pt[],
): (ShapeFit & { shape: "ellipse" }) | null {
  if (pts.length < 6) return null;
  let mx = 0;
  let my = 0;
  for (const p of pts) {
    mx += p[0];
    my += p[1];
  }
  mx /= pts.length;
  my /= pts.length;
  let sc = 0;
  for (const p of pts) sc += Math.hypot(p[0] - mx, p[1] - my);
  sc = sc / pts.length || 1;
  const S1 = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const S2 = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const S3 = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (const p of pts) {
    const x = (p[0] - mx) / sc;
    const y = (p[1] - my) / sc;
    const d1 = [x * x, x * y, y * y];
    const d2 = [x, y, 1];
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++) {
        S1[i][j] += d1[i] * d1[j];
        S2[i][j] += d1[i] * d2[j];
        S3[i][j] += d2[i] * d2[j];
      }
  }
  const inv = (m: number[][]): number[][] | null => {
    const [a, b, c] = m[0];
    const [d, e, f] = m[1];
    const [g, h, i] = m[2];
    const A = e * i - f * h;
    const B = -(d * i - f * g);
    const C = d * h - e * g;
    const det = a * A + b * B + c * C;
    if (Math.abs(det) < 1e-15) return null;
    return [
      [A / det, -(b * i - c * h) / det, (b * f - c * e) / det],
      [B / det, (a * i - c * g) / det, -(a * f - c * d) / det],
      [C / det, -(a * h - b * g) / det, (a * e - b * d) / det],
    ];
  };
  const S3i = inv(S3);
  if (!S3i) return null;
  // T = -S3^-1 S2^T
  const T = [0, 1, 2].map((i) =>
    [0, 1, 2].map(
      (j) =>
        -(S3i[i][0] * S2[j][0] + S3i[i][1] * S2[j][1] + S3i[i][2] * S2[j][2]),
    ),
  );
  const M = [0, 1, 2].map((i) =>
    [0, 1, 2].map(
      (j) =>
        S1[i][j] + S2[i][0] * T[0][j] + S2[i][1] * T[1][j] + S2[i][2] * T[2][j],
    ),
  );
  const Mp = [
    M[2].map((v) => v / 2),
    M[1].map((v) => -v),
    M[0].map((v) => v / 2),
  ];
  // characteristic polynomial of Mp
  const [a, b, c] = Mp[0];
  const [d, e, f] = Mp[1];
  const [g, h, i] = Mp[2];
  const tr = a + e + i;
  const c2 = a * e - b * d + a * i - c * g + e * i - f * h;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  const roots = cubicRoots(-1, tr, -c2, det);
  let a1: number[] | null = null;
  for (const lam of roots) {
    const v = eig3vec(Mp, lam);
    if (4 * v[0] * v[2] - v[1] * v[1] > 0) {
      a1 = v;
      break;
    }
  }
  if (!a1) return null;
  const a2 = [0, 1, 2].map(
    (k) => T[k][0] * a1[0] + T[k][1] * a1[1] + T[k][2] * a1[2],
  );
  const [A, B, C] = a1;
  const [D, E, F] = a2;
  // centre, axes, angle of A x^2 + B xy + C y^2 + D x + E y + F = 0 (normalised coordinates)
  const den = B * B - 4 * A * C;
  const x0 = (2 * C * D - B * E) / den;
  const y0 = (2 * A * E - B * D) / den;
  const F0 = A * x0 * x0 + B * x0 * y0 + C * y0 * y0 + D * x0 + E * y0 + F;
  const th = 0.5 * Math.atan2(B, A - C);
  const ct = Math.cos(th);
  const st = Math.sin(th);
  const Ap = A * ct * ct + B * ct * st + C * st * st;
  const Cp = A * st * st - B * ct * st + C * ct * ct;
  const r1 = Math.sqrt(-F0 / Ap);
  const r2 = Math.sqrt(-F0 / Cp);
  if (!Number.isFinite(r1) || !Number.isFinite(r2)) return null;
  const centre: Pt = [x0 * sc + mx, y0 * sc + my];
  // the long axis first
  const swap = r2 > r1;
  const axes: [number, number] = swap ? [r2 * sc, r1 * sc] : [r1 * sc, r2 * sc];
  let ang = swap ? th + Math.PI / 2 : th;
  if (ang > Math.PI / 2) ang -= Math.PI;
  const s = stats(pts, (p) => ellipseDistance(centre, axes, ang, p));
  return {
    shape: "ellipse",
    centre,
    axes,
    angle: (ang * 180) / Math.PI,
    ...s,
  };
}

/** Signed distance to a regular n-gon (apothem `ap`, first side normal at `rot`) with corners rounded by `rc`. */
export function sdRegular(
  p: Pt,
  c: Pt,
  n: number,
  ap: number,
  rot: number,
  rc: number,
): number {
  const x = p[0] - c[0];
  const y = p[1] - c[1];
  const sector = (2 * Math.PI) / n;
  let a = Math.atan2(y, x) - rot;
  a = (((a % sector) + sector * 1.5) % sector) - sector / 2;
  const r = Math.hypot(x, y);
  const qx = r * Math.cos(a);
  const qy = Math.abs(r * Math.sin(a));
  // shrunk polygon (apothem ap - rc), then offset by rc
  const ai = ap - rc;
  const half = ai * Math.tan(Math.PI / n);
  // inside the folded sector, |y| beyond the side's half length implies x beyond the side
  const d = qy > half ? Math.hypot(qx - ai, qy - half) : qx - ai;
  return d - rc;
}

function nelderMead(
  f: (x: number[]) => number,
  x0: number[],
  step: number[],
  iters = 400,
): number[] {
  const n = x0.length;
  let simplex = [x0.slice()];
  for (let i = 0; i < n; i++) {
    const x = x0.slice();
    x[i] += step[i];
    simplex.push(x);
  }
  let vals = simplex.map(f);
  for (let it = 0; it < iters; it++) {
    const order = vals.map((_, i) => i).sort((a, b) => vals[a] - vals[b]);
    simplex = order.map((i) => simplex[i]);
    vals = order.map((i) => vals[i]);
    const c = new Array(n).fill(0);
    for (let i = 0; i < n; i++)
      for (let k = 0; k < n; k++) c[k] += simplex[i][k] / n;
    const w = simplex[n];
    const xr = c.map((v, k) => v + (v - w[k]));
    const fr = f(xr);
    if (fr < vals[0]) {
      const xe = c.map((v, k) => v + 2 * (v - w[k]));
      const fe = f(xe);
      if (fe < fr) {
        simplex[n] = xe;
        vals[n] = fe;
      } else {
        simplex[n] = xr;
        vals[n] = fr;
      }
    } else if (fr < vals[n - 1]) {
      simplex[n] = xr;
      vals[n] = fr;
    } else {
      const xc = c.map((v, k) => v + 0.5 * (w[k] - v));
      const fc = f(xc);
      if (fc < vals[n]) {
        simplex[n] = xc;
        vals[n] = fc;
      } else {
        for (let i = 1; i <= n; i++) {
          simplex[i] = simplex[i].map(
            (v, k) => simplex[0][k] + 0.5 * (v - simplex[0][k]),
          );
          vals[i] = f(simplex[i]);
        }
      }
    }
  }
  return simplex[vals.indexOf(Math.min(...vals))];
}

/** Regular polygon with rounded corners; `corner` fixed when given, else fitted. */
export function fitRegularTo(
  pts: Pt[],
  sides: number,
  corner?: number,
): ShapeFit & { shape: "polygon" } {
  const circ = fitCircleTo(pts);
  const n = Math.max(3, Math.round(sides));
  const sector = (2 * Math.PI) / n;
  const cost = (x: number[]) => {
    const rc =
      corner ?? Math.max(0, Math.min(x[3] * Math.cos(Math.PI / n), x[4]));
    let s = 0;
    for (const p of pts)
      s += sdRegular(p, [x[0], x[1]], n, x[3], x[2], rc) ** 2;
    return s;
  };
  let best: number[] = [];
  let bv = Infinity;
  for (let k = 0; k < 12; k++) {
    const x0 = [
      circ.centre[0],
      circ.centre[1],
      (k / 12) * sector,
      circ.radius * 0.95,
      circ.radius * 0.1,
    ];
    const v = cost(x0);
    if (v < bv) {
      bv = v;
      best = x0;
    }
  }
  const x = nelderMead(cost, best, [1, 1, sector / 8, 1, 1], 600);
  const rc =
    corner ?? Math.max(0, Math.min(x[3] * Math.cos(Math.PI / n), x[4]));
  const c: Pt = [x[0], x[1]];
  const rot = ((x[2] % sector) + sector) % sector;
  const s = stats(pts, (p) => sdRegular(p, c, n, x[3], rot, rc));
  return {
    shape: "polygon",
    centre: c,
    sides: n,
    apothem: x[3],
    angle: (rot * 180) / Math.PI,
    corner: rc,
    ...s,
  };
}

function arcSeg(centre: Pt, radius: number, a0: number, a1: number): Segment {
  return {
    kind: "arc",
    from: [
      centre[0] + radius * Math.cos(a0),
      centre[1] + radius * Math.sin(a0),
    ],
    to: [centre[0] + radius * Math.cos(a1), centre[1] + radius * Math.sin(a1)],
    center: centre,
    radius,
    sweep: a1 - a0,
    first: 0,
    last: 0,
    median: 0,
    worst: 0,
  };
}

function circleThrough(a: Pt, b: Pt, c: Pt): { c: Pt; r: number } {
  const d =
    2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  const s = (p: Pt) => p[0] * p[0] + p[1] * p[1];
  const ux =
    (s(a) * (b[1] - c[1]) + s(b) * (c[1] - a[1]) + s(c) * (a[1] - b[1])) / d;
  const uy =
    (s(a) * (c[0] - b[0]) + s(b) * (a[0] - c[0]) + s(c) * (b[0] - a[0])) / d;
  return { c: [ux, uy], r: Math.hypot(a[0] - ux, a[1] - uy) };
}

/** The shape as lines and arcs (an ellipse as 8 arcs, each through three of its points). */
export function shapeSegments(f: ShapeFit): Segment[] {
  if (f.shape === "circle")
    return [0, 1, 2, 3].map((k) =>
      arcSeg(f.centre, f.radius, (k * Math.PI) / 2, ((k + 1) * Math.PI) / 2),
    );
  if (f.shape === "ellipse") {
    const th = (f.angle * Math.PI) / 180;
    const out: Segment[] = [];
    for (let k = 0; k < 8; k++) {
      const t0 = (k / 8) * 2 * Math.PI;
      const t1 = ((k + 1) / 8) * 2 * Math.PI;
      const a = onEllipse(f.centre, f.axes, th, t0);
      const m = onEllipse(f.centre, f.axes, th, (t0 + t1) / 2);
      const b = onEllipse(f.centre, f.axes, th, t1);
      const C = circleThrough(a, m, b);
      const a0 = Math.atan2(a[1] - C.c[1], a[0] - C.c[0]);
      let a1 = Math.atan2(b[1] - C.c[1], b[0] - C.c[0]);
      const am = Math.atan2(m[1] - C.c[1], m[0] - C.c[0]);
      // choose the direction through m
      const norm = (x: number) =>
        ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      const ccw = norm(a1 - a0);
      a1 = norm(am - a0) <= ccw ? a0 + ccw : a0 + ccw - 2 * Math.PI;
      const s = arcSeg(C.c, C.r, a0, a1);
      s.from = a;
      s.to = b;
      out.push(s);
    }
    return out;
  }
  const n = f.sides;
  const rot = (f.angle * Math.PI) / 180;
  const ai = f.apothem - f.corner;
  const R = ai / Math.cos(Math.PI / n);
  const out: Segment[] = [];
  for (let k = 0; k < n; k++) {
    // corner k between side k (normal rot + k sector) and side k + 1
    const na = rot + (k * 2 * Math.PI) / n;
    const nb = rot + ((k + 1) * 2 * Math.PI) / n;
    const ca = rot + ((k + 0.5) * 2 * Math.PI) / n;
    const cc: Pt = [
      f.centre[0] + R * Math.cos(ca),
      f.centre[1] + R * Math.sin(ca),
    ];
    if (f.corner > 1e-6) out.push(arcSeg(cc, f.corner, na, nb));
    // side k + 1 from this corner to the next
    const cn = rot + ((k + 1.5) * 2 * Math.PI) / n;
    const cc2: Pt = [
      f.centre[0] + R * Math.cos(cn),
      f.centre[1] + R * Math.sin(cn),
    ];
    const from: Pt = [
      cc[0] + f.corner * Math.cos(nb),
      cc[1] + f.corner * Math.sin(nb),
    ];
    const to: Pt = [
      cc2[0] + f.corner * Math.cos(nb),
      cc2[1] + f.corner * Math.sin(nb),
    ];
    out.push({
      kind: "line",
      from,
      to,
      first: 0,
      last: 0,
      median: 0,
      worst: 0,
    });
  }
  return out;
}
