// Fair outlines. A traced line (dozens of points, a pixel or two of noise each, uneven spacing) is
// redrawn the way a modeller draws over a picture: a few corners, each a real turn of the line;
// between them a straight run or a smooth low-degree curve (a cubic B-spline with the fewest
// control points that stays within the tolerance of the trace). A symmetric outline is faired as
// one half and mirrored; ends and corners that touch another outline are kept on it. The result is
// stored as lines and three-point arcs in picture pixels, like any accepted outline.
// Picture pixels throughout (x right, y down).

export type P2 = [number, number];

export interface FairOptions {
  /** Largest distance from the trace a fair curve may keep (its smoothed deviation), px. Default 2. */
  tol?: number;
  /** Stated corner count: the strongest turns of the line, at most this many. */
  corners?: number;
  /** Stated corner points (px): used as they are (moved, added, removed corners); no search. */
  at?: P2[];
  /** A turn of at least this many degrees over a short stretch is a corner (default 35). */
  angle?: number;
  /** Mirror axis x (px, vertical in the picture): faired as one half and mirrored. */
  axis?: number;
  /** Other outlines' lines (px): an end or corner within `snap` px of one is moved onto it. */
  touch?: { name: string; pts: P2[] }[];
  /** Snap distance, px (default 3 * tol). */
  snap?: number;
  /** The stretch a turn is judged over, px (default from the trace's point spacing). */
  window?: number;
}

export interface FairSpan {
  kind: "line" | "curve";
  /** Control points (a curve) or the two ends (a line). */
  ctrl: P2[];
  /** B-spline pieces (1 for a line or a single cubic). */
  pieces: number;
  /** The smoothed deviation from the trace on this span, px. */
  dev: number;
}

export interface FairResult {
  closed: boolean;
  /** Corners kept (px), in order along the line; for an open line the two ends are not counted. */
  corners: P2[];
  spans: FairSpan[];
  pieces: number;
  /** Lines and arcs in the stored outline form: [x0,y0,x1,y1] or [x0,y0,x1,y1,xm,ym]. */
  segments_px: number[][];
  /** Dense points of the fair line. */
  samples: P2[];
  /** Distance from every trace point (1 px apart) to the fair line, px. */
  dist: { max: number; median: number; at: P2 };
  /** Spans whose deviation stays over the tolerance with the most pieces allowed. */
  over: number[];
  /** Ends and corners moved onto another outline. */
  snapped: string[];
  /** The mirror axis used, px. */
  axis?: number;
}

const sub = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];
const len = (a: P2) => Math.hypot(a[0], a[1]);
const dist = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Points every `step` px along a polyline (closed: back to the start, the start not repeated). */
export function resample(poly: P2[], closed: boolean, step = 1): P2[] {
  const pts = closed ? [...poly, poly[0]] : poly;
  const out: P2[] = [];
  if (pts.length < 2) return pts.map((p) => [p[0], p[1]]);
  let carry = 0;
  out.push([pts[0][0], pts[0][1]]);
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const L = dist(a, b);
    let s = step - carry;
    while (s <= L + 1e-9) {
      const f = s / (L || 1);
      out.push([a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1])]);
      s += step;
    }
    carry = L - (s - step);
  }
  if (closed) {
    if (out.length > 1 && dist(out[out.length - 1], out[0]) < step * 0.5)
      out.pop();
  } else {
    const last = pts[pts.length - 1];
    if (dist(out[out.length - 1], last) > step * 0.25)
      out.push([last[0], last[1]]);
    else out[out.length - 1] = [last[0], last[1]];
  }
  return out;
}

const at = (D: P2[], i: number, closed: boolean): P2 =>
  closed
    ? D[((i % D.length) + D.length) % D.length]
    : D[Math.max(0, Math.min(D.length - 1, i))];

/**
 * Turn of the line at i, degrees (signed): the angle between the least squares lines through the
 * w px before and the w px after it (robust to a pixel or two of noise per point).
 */
function turnAt(D: P2[], i: number, w: number, closed: boolean): number {
  if (!closed && (i - w < 0 || i + w > D.length - 1)) return 0;
  const before: P2[] = [];
  const after: P2[] = [];
  for (let k = 0; k <= w; k++) {
    before.push(at(D, i - w + k, closed));
    after.push(at(D, i + k, closed));
  }
  const dirOf = (pts: P2[]): P2 => {
    const l = lsLine(pts);
    const ch = sub(pts[pts.length - 1], pts[0]);
    return l.d[0] * ch[0] + l.d[1] * ch[1] >= 0 ? l.d : [-l.d[0], -l.d[1]];
  };
  const a = dirOf(before);
  const b = dirOf(after);
  const t = Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]);
  return (t * 180) / Math.PI;
}

/** Total least squares line through points: centre and unit direction. */
function lsLine(pts: P2[]): { c: P2; d: P2 } {
  let cx = 0;
  let cy = 0;
  for (const p of pts) {
    cx += p[0];
    cy += p[1];
  }
  cx /= pts.length;
  cy /= pts.length;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const p of pts) {
    const dx = p[0] - cx;
    const dy = p[1] - cy;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { c: [cx, cy], d: [Math.cos(th), Math.sin(th)] };
}

function intersect(p: P2, d: P2, q: P2, e: P2): { pt: P2; sin: number } | null {
  const den = d[0] * e[1] - d[1] * e[0];
  if (Math.abs(den) < 1e-9) return null;
  const w = sub(q, p);
  const s = (w[0] * e[1] - w[1] * e[0]) / den;
  return { pt: [p[0] + s * d[0], p[1] + s * d[1]], sin: Math.abs(den) };
}

/** Indexes of the corners of a densely sampled line (1 px apart). */
function findCorners(
  D: P2[],
  closed: boolean,
  w: number,
  minDeg: number,
  count?: number,
): number[] {
  const n = D.length;
  const t1 = new Float64Array(n);
  const t2 = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    t1[i] = Math.abs(turnAt(D, i, w, closed));
    t2[i] = Math.abs(turnAt(D, i, 2 * w, closed));
  }
  const cand: { i: number; t: number }[] = [];
  for (let i = 0; i < n; i++) {
    let peak = true;
    for (let k = -w; k <= w && peak; k++) {
      if (!k) continue;
      const j = closed ? (((i + k) % n) + n) % n : i + k;
      if (j < 0 || j >= n) continue;
      if (t1[j] > t1[i] || (t1[j] === t1[i] && j < i)) peak = false;
    }
    if (!peak || t1[i] < 1) continue;
    // a corner turns within the short stretch: the longer stretch turns little more (an arc doubles)
    const concentrated = t1[i] >= 0.62 * t2[i];
    cand.push({ i, t: concentrated ? t1[i] : t1[i] * 0.5 });
  }
  cand.sort((a, b) => b.t - a.t);
  const keep =
    count !== undefined
      ? cand.slice(0, count)
      : cand.filter((c) => c.t >= minDeg);
  return keep.map((c) => c.i).sort((a, b) => a - b);
}

/** A corner's place from the two local lines either side of it (crisp, not rounded by noise). */
function cornerPlace(
  D: P2[],
  i: number,
  w: number,
  closed: boolean,
  room: [number, number],
): P2 {
  const side = (from: number, to: number) => {
    const pts: P2[] = [];
    for (let k = from; k <= to; k++) {
      if (!closed && (k < 0 || k >= D.length)) continue;
      pts.push(at(D, k, closed));
    }
    return pts;
  };
  // the points next to the corner are left out: a trace cuts a corner by up to half its spacing
  const ra = Math.max(4, Math.min(3 * w, Math.floor(room[0] * 0.45)));
  const rb = Math.max(4, Math.min(3 * w, Math.floor(room[1] * 0.45)));
  const a = side(i - ra, i - Math.min(Math.ceil(w / 2), Math.floor(ra / 3)));
  const b = side(i + Math.min(Math.ceil(w / 2), Math.floor(rb / 3)), i + rb);
  if (a.length < 3 || b.length < 3) return at(D, i, closed);
  const la = lsLine(a);
  const lb = lsLine(b);
  const x = intersect(la.c, la.d, lb.c, lb.d);
  if (!x || x.sin < 0.25 || dist(x.pt, at(D, i, closed)) > w)
    return at(D, i, closed);
  return x.pt;
}

// ---------- cubic B-splines ----------

/** Clamped uniform cubic B-spline with n control points: the 4 non-zero basis values at t in [0,1]. */
function basis(n: number, t: number): { s: number; N: number[] } {
  const m = n - 3; // spans
  const x = Math.min(m - 1e-9, Math.max(0, t * m));
  const k = Math.floor(x);
  const knot = (j: number) => Math.min(m, Math.max(0, j - 3)); // knots 0,0,0,0,1,..,m,m,m,m
  // Cox-de Boor (NURBS book A2.2) on the span [k, k+1): knot index span = k + 3
  const span = k + 3;
  const N = [1, 0, 0, 0];
  const left = [0, 0, 0, 0];
  const right = [0, 0, 0, 0];
  for (let j = 1; j <= 3; j++) {
    left[j] = x - knot(span + 1 - j);
    right[j] = knot(span + j) - x;
    let saved = 0;
    for (let r = 0; r < j; r++) {
      const den = right[r + 1] + left[j - r];
      const tmp = den ? N[r] / den : 0;
      N[r] = saved + right[r + 1] * tmp;
      saved = left[j - r] * tmp;
    }
    N[j] = saved;
  }
  return { s: span - 3, N };
}

function evalSpline(ctrl: P2[], t: number): P2 {
  const { s, N } = basis(ctrl.length, t);
  let x = 0;
  let y = 0;
  for (let j = 0; j < 4; j++) {
    x += N[j] * ctrl[s + j][0];
    y += N[j] * ctrl[s + j][1];
  }
  return [x, y];
}

function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++)
      if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c] || 1e-12;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / d;
      if (!f) continue;
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => r[n] / (r[i] || 1e-12));
}

type CtrlForm = { base: P2; cols: { u: number; v: P2 }[] }; // P = base + sum v * x[u]

/**
 * Least squares cubic through the points with fixed ends (and, when given, end tangents), n
 * control points. Parameters by arc length, corrected twice by the nearest point on the curve.
 */
function fitCubic(
  pts: P2[],
  a: P2,
  b: P2,
  n: number,
  tanA?: P2,
  tanB?: P2,
): P2[] {
  const m = pts.length;
  let ts = pts.map((_, i) => i / Math.max(1, m - 1));
  // arc length parameters
  {
    // the data may start and end short of the fixed ends (points next to a corner left out)
    const L = [dist(a, pts[0])];
    for (let i = 1; i < m; i++) L.push(L[i - 1] + dist(pts[i], pts[i - 1]));
    const T = L[m - 1] + dist(pts[m - 1], b) || 1;
    ts = L.map((l) => l / T);
  }
  const t0 = ts[0];
  const t1 = ts[m - 1];
  const forms: CtrlForm[] = [];
  let k = 0;
  for (let j = 0; j < n; j++) {
    if (j === 0) forms.push({ base: a, cols: [] });
    else if (j === n - 1) forms.push({ base: b, cols: [] });
    else if (j === 1 && tanA)
      forms.push({ base: a, cols: [{ u: k++, v: tanA }] });
    else if (j === n - 2 && tanB)
      forms.push({ base: b, cols: [{ u: k++, v: [-tanB[0], -tanB[1]] }] });
    else {
      forms.push({
        base: [0, 0],
        cols: [
          { u: k, v: [1, 0] },
          { u: k + 1, v: [0, 1] },
        ],
      });
      k += 2;
    }
  }
  let ctrl: P2[] = [];
  for (let iter = 0; iter < 3; iter++) {
    const A = Array.from({ length: k }, () => new Array<number>(k).fill(0));
    const r = new Array<number>(k).fill(0);
    const addRow = (coef: number[], rhs: number, w = 1) => {
      for (let p = 0; p < k; p++) {
        if (!coef[p]) continue;
        r[p] += w * coef[p] * rhs;
        for (let q = 0; q < k; q++)
          if (coef[q]) A[p][q] += w * coef[p] * coef[q];
      }
    };
    for (let i = 0; i < m; i++) {
      const { s, N } = basis(n, ts[i]);
      for (let d = 0; d < 2; d++) {
        const coef = new Array<number>(k).fill(0);
        let rhs = pts[i][d];
        for (let j = 0; j < 4; j++) {
          const f = forms[s + j];
          rhs -= N[j] * f.base[d];
          for (const c of f.cols) coef[c.u] += N[j] * c.v[d];
        }
        addRow(coef, rhs);
      }
    }
    // a light fairness term: second differences of the control polygon
    const wS = (0.002 * m) / n;
    for (let j = 1; j < n - 1; j++)
      for (let d = 0; d < 2; d++) {
        const coef = new Array<number>(k).fill(0);
        let rhs = 0;
        for (const [jj, f] of [
          [j - 1, 1],
          [j, -2],
          [j + 1, 1],
        ] as const) {
          rhs -= f * forms[jj].base[d];
          for (const c of forms[jj].cols) coef[c.u] += f * c.v[d];
        }
        addRow(coef, rhs, wS);
      }
    for (let p = 0; p < k; p++) A[p][p] += 1e-9;
    const x = k ? solve(A, r) : [];
    ctrl = forms.map((f) => {
      const p: P2 = [f.base[0], f.base[1]];
      for (const c of f.cols) {
        p[0] += c.v[0] * x[c.u];
        p[1] += c.v[1] * x[c.u];
      }
      return p;
    });
    if (iter === 2) break;
    // nearest parameter on the curve for each point (local search on a dense sampling)
    const S = Math.max(64, 8 * m);
    const cs: P2[] = [];
    for (let q = 0; q <= S; q++) cs.push(evalSpline(ctrl, q / S));
    let lo = 0;
    ts = pts.map((p, i) => {
      let best = -1;
      let bd = Infinity;
      const guess = Math.round(ts[i] * S);
      const from = Math.max(lo, guess - Math.ceil(S / 6));
      const to = Math.min(S, guess + Math.ceil(S / 6));
      for (let q = from; q <= to; q++) {
        const d = dist(cs[q], p);
        if (d < bd) {
          bd = d;
          best = q;
        }
      }
      if (best < 0) best = guess;
      lo = Math.max(lo, best - 2);
      return best / S;
    });
    if (t0 === 0) ts[0] = 0;
    if (t1 === 1) ts[m - 1] = 1;
  }
  return ctrl;
}

/** Signed distances of points to a dense polyline (positive left of travel), nearest sample. */
function signedDists(pts: P2[], line: P2[]): number[] {
  const out: number[] = [];
  let lo = 0;
  for (const p of pts) {
    let best = -1;
    let bd = Infinity;
    for (let q = Math.max(0, lo - 20); q < line.length; q++) {
      const d = dist(line[q], p);
      if (d < bd) {
        bd = d;
        best = q;
      }
      if (q > lo + 40 && d > bd + 40) break;
    }
    lo = best;
    const a = line[Math.max(0, best - 1)];
    const b = line[Math.min(line.length - 1, best + 1)];
    const t = sub(b, a);
    const v = sub(p, line[best]);
    // distance to the polyline near the sample (not only to the sample)
    let dd = bd;
    for (const [s0, s1] of [
      [Math.max(0, best - 1), best],
      [best, Math.min(line.length - 1, best + 1)],
    ]) {
      const e = sub(line[s1], line[s0]);
      const L2 = e[0] * e[0] + e[1] * e[1];
      if (!L2) continue;
      const f = Math.max(
        0,
        Math.min(
          1,
          ((p[0] - line[s0][0]) * e[0] + (p[1] - line[s0][1]) * e[1]) / L2,
        ),
      );
      dd = Math.min(
        dd,
        dist(p, [line[s0][0] + f * e[0], line[s0][1] + f * e[1]]),
      );
    }
    const s = t[0] * v[1] - t[1] * v[0] >= 0 ? 1 : -1;
    out.push(s * dd);
  }
  return out;
}

/** Largest windowed mean of signed distance: the curve's own departure, the trace's noise averaged. */
function deviation(sd: number[], half = 4): number {
  let worst = 0;
  for (let i = 0; i < sd.length; i++) {
    let s = 0;
    let c = 0;
    for (
      let k = Math.max(0, i - half);
      k <= Math.min(sd.length - 1, i + half);
      k++
    ) {
      s += sd[k];
      c++;
    }
    worst = Math.max(worst, Math.abs(s / c));
  }
  return worst;
}

function sampleSpan(sp: FairSpan, step = 1): P2[] {
  if (sp.kind === "line") return resample(sp.ctrl, false, step);
  let L = 0;
  for (let i = 1; i < sp.ctrl.length; i++)
    L += dist(sp.ctrl[i], sp.ctrl[i - 1]);
  const S = Math.max(16, Math.ceil((L / step) * 2));
  const out: P2[] = [];
  for (let q = 0; q <= S; q++) out.push(evalSpline(sp.ctrl, q / S));
  return out;
}

/** One stretch between two corners: a line when it holds, else the cubic with the fewest pieces. */
function fitStretch(
  pts: P2[],
  a: P2,
  b: P2,
  tol: number,
  tanA?: P2,
  tanB?: P2,
): FairSpan {
  const line: FairSpan = { kind: "line", ctrl: [a, b], pieces: 1, dev: 0 };
  const lineOk = !tanA && !tanB;
  if (pts.length < 6) return line;
  if (lineOk) {
    line.dev = deviation(signedDists(pts, resample([a, b], false, 0.5)));
    if (line.dev <= tol) return line;
  }
  const most = Math.min(40, Math.max(4, Math.floor(pts.length / 6) + 3));
  let best: FairSpan | null = null;
  for (let n = 4; n <= most; n++) {
    const ctrl = fitCubic(pts, a, b, n, tanA, tanB);
    const sp: FairSpan = { kind: "curve", ctrl, pieces: n - 3, dev: 0 };
    sp.dev = deviation(signedDists(pts, sampleSpan(sp, 0.5)));
    if (!best || sp.dev < best.dev - 1e-9) best = sp;
    if (sp.dev <= tol) return sp;
  }
  if (lineOk && line.dev <= best!.dev) return line;
  return best!;
}

/** A dense fair line as lines and three-point arcs (each arc turning at most 8 degrees). */
export function toSegments(
  samples: P2[],
  closed: boolean,
  cornersAt: Set<number>,
): number[][] {
  const out: number[][] = [];
  const n = samples.length;
  const idx = closed ? [...samples.keys(), 0] : [...samples.keys()];
  let s = 0;
  while (s < idx.length - 1) {
    let e = s + 1;
    let turn = 0;
    let L = dist(samples[idx[s]], samples[idx[e]]);
    while (e < idx.length - 1 && !cornersAt.has(idx[e]) && L < 60) {
      const p = samples[idx[e - 1]];
      const q = samples[idx[e]];
      const r = samples[idx[e + 1]];
      const d1 = sub(q, p);
      const d2 = sub(r, q);
      const t = Math.abs(
        Math.atan2(
          d1[0] * d2[1] - d1[1] * d2[0],
          d1[0] * d2[0] + d1[1] * d2[1],
        ),
      );
      if (((turn + t) * 180) / Math.PI > 8) break;
      turn += t;
      L += len(d2);
      e++;
    }
    const A = samples[idx[s]];
    const B = samples[idx[e]];
    const M = samples[idx[Math.round((s + e) / 2)]];
    const ch = sub(B, A);
    const sag =
      Math.abs(ch[0] * (M[1] - A[1]) - ch[1] * (M[0] - A[0])) / (len(ch) || 1);
    if (e - s < 2 || sag < 0.02) out.push([A[0], A[1], B[0], B[1]]);
    else out.push([A[0], A[1], B[0], B[1], M[0], M[1]]);
    s = e;
  }
  void n;
  return out;
}

function nearestOn(pts: P2[], p: P2): { q: P2; d: number } {
  let best: P2 = pts[0];
  let bd = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const e = sub(pts[i + 1], a);
    const L2 = e[0] * e[0] + e[1] * e[1] || 1;
    const f = Math.max(
      0,
      Math.min(1, ((p[0] - a[0]) * e[0] + (p[1] - a[1]) * e[1]) / L2),
    );
    const q: P2 = [a[0] + f * e[0], a[1] + f * e[1]];
    const d = dist(p, q);
    if (d < bd) {
      bd = d;
      best = q;
    }
  }
  return { q: best, d: bd };
}

/** Index of the dense sample nearest a point. */
function nearestIndex(D: P2[], p: P2): number {
  let best = 0;
  let bd = Infinity;
  D.forEach((q, i) => {
    const d = dist(p, q);
    if (d < bd) {
      bd = d;
      best = i;
    }
  });
  return best;
}

type Path = {
  spans: FairSpan[];
  corners: P2[];
  over: number[];
  snapped: string[];
};

/** Fair a dense line (1 px apart) through corner indexes (closed: at least one corner). */
function fairPath(
  D: P2[],
  closed: boolean,
  cornerIdx: number[],
  cornerPts: P2[],
  tol: number,
  w: number,
  ends: { tanA?: P2; tanB?: P2 } = {},
  fixed: Set<number> = new Set(),
): Path {
  const n = D.length;
  // the trace is rounded by its noise right at a corner: the points within `trim` px of a corner
  // do not count against the stretches either side
  const trim = Math.max(2, Math.round(w / 2));
  const trimmed = (pts: P2[], a: P2, b: P2, ta: boolean, tb: boolean): P2[] => {
    const out = pts.filter(
      (p) => !(ta && dist(p, a) < trim) && !(tb && dist(p, b) < trim),
    );
    return out.length >= 6 ? out : pts;
  };
  /** The trace points of each stretch, those next to a corner left out. */
  const stretches = (
    cs: P2[],
    ci: number[],
  ): { pts: P2[]; a: P2; b: P2; first: boolean; last: boolean }[] => {
    const out: { pts: P2[]; a: P2; b: P2; first: boolean; last: boolean }[] =
      [];
    if (closed) {
      for (let k = 0; k < ci.length; k++) {
        const i0 = ci[k];
        const i1 = ci[(k + 1) % ci.length];
        const pts: P2[] = [];
        const stop = i1 > i0 ? i1 : i1 + n;
        for (let i = i0; i <= stop; i++) pts.push(D[i % n]);
        const a = cs[k];
        const b = cs[(k + 1) % cs.length];
        out.push({
          pts: trimmed(pts, a, b, true, true),
          a,
          b,
          first: false,
          last: false,
        });
      }
    } else {
      const idx = [0, ...ci, n - 1];
      const ptsAll = [D[0], ...cs, D[n - 1]];
      for (let k = 0; k < idx.length - 1; k++)
        out.push({
          pts: trimmed(
            D.slice(idx[k], idx[k + 1] + 1),
            ptsAll[k],
            ptsAll[k + 1],
            k > 0,
            k < idx.length - 2,
          ),
          a: ptsAll[k],
          b: ptsAll[k + 1],
          first: k === 0,
          last: k === idx.length - 2,
        });
    }
    return out;
  };
  const fitAll = (cs: P2[], ci: number[]): FairSpan[] =>
    stretches(cs, ci).map((st) =>
      fitStretch(
        st.pts,
        st.a,
        st.b,
        tol,
        st.first ? ends.tanA : undefined,
        st.last ? ends.tanB : undefined,
      ),
    );
  // corners between straight runs: where the runs' own least squares lines cross (a polygon fit),
  // a corner at the end of one straight run onto that run's line; three rounds
  let cs = cornerPts.map((p): P2 => [p[0], p[1]]);
  let ci = [...cornerIdx];
  for (let round = 0; round < 3; round++) {
    const st = stretches(cs, ci);
    const lines = st.map((s) => {
      if (s.pts.length < 4) return null;
      const l = lsLine(s.pts);
      const sd = s.pts.map(
        (p) => (p[0] - l.c[0]) * -l.d[1] + (p[1] - l.c[1]) * l.d[0],
      );
      return deviation(sd) <= tol ? l : null;
    });
    const m = cs.length;
    let moved = false;
    cs = cs.map((c, k) => {
      if (fixed.has(k)) return c;
      const before = closed ? lines[(k - 1 + m) % m] : lines[k];
      const after = closed ? lines[k] : lines[k + 1];
      let q: P2 = c;
      if (before && after) {
        const x = intersect(before.c, before.d, after.c, after.d);
        if (x && x.sin > 0.2 && dist(x.pt, c) < w) q = x.pt;
      } else if (before || after) {
        const l = (before ?? after)!;
        const t = (c[0] - l.c[0]) * l.d[0] + (c[1] - l.c[1]) * l.d[1];
        const pr: P2 = [l.c[0] + t * l.d[0], l.c[1] + t * l.d[1]];
        if (dist(pr, c) < w / 2) q = pr;
      }
      if (dist(q, c) > 0.05) moved = true;
      return q;
    });
    ci = ci.map((i, k) => {
      let best = i;
      let bd = Infinity;
      for (let d = -w; d <= w; d++) {
        const j = closed
          ? (((i + d) % n) + n) % n
          : Math.max(0, Math.min(n - 1, i + d));
        const e = dist(D[j], cs[k]);
        if (e < bd) {
          bd = e;
          best = j;
        }
      }
      return best;
    });
    if (!moved) break;
  }
  const spans = fitAll(cs, ci);
  const over = spans
    .map((s, i) => (s.dev > tol ? i : -1))
    .filter((i) => i >= 0);
  return { spans, corners: cs, over, snapped: [] };
}

function denseOf(
  spans: FairSpan[],
  closed: boolean,
): { pts: P2[]; cornerAt: Set<number> } {
  const pts: P2[] = [];
  const cornerAt = new Set<number>();
  spans.forEach((sp, k) => {
    const s = sampleSpan(sp, 1);
    if (k > 0) s.shift();
    if (k > 0) cornerAt.add(pts.length - 1);
    pts.push(...s);
  });
  if (closed) {
    pts.pop();
    cornerAt.add(0);
  }
  return { pts, cornerAt };
}

/** Distances from the trace (1 px apart) to the fair line. */
export function traceDistance(
  trace: P2[],
  closed: boolean,
  fair: P2[],
  fairClosed: boolean,
) {
  const D = resample(trace, closed, 1);
  const F = fairClosed
    ? [...resample(fair, true, 0.5), fair[0]]
    : resample(fair, false, 0.5);
  // grid of fair segments for speed
  const cell = 8;
  const grid = new Map<string, number[]>();
  for (let i = 0; i < F.length - 1; i++) {
    const kx = Math.floor(F[i][0] / cell);
    const ky = Math.floor(F[i][1] / cell);
    const key = `${kx},${ky}`;
    const g = grid.get(key);
    if (g) g.push(i);
    else grid.set(key, [i]);
  }
  const ds: number[] = [];
  let max = 0;
  let where: P2 = D[0];
  for (const p of D) {
    let bd = Infinity;
    const kx = Math.floor(p[0] / cell);
    const ky = Math.floor(p[1] / cell);
    for (let r = 1; r < 64 && bd === Infinity; r *= 2)
      for (let x = kx - r; x <= kx + r; x++)
        for (let y = ky - r; y <= ky + r; y++)
          for (const i of grid.get(`${x},${y}`) ?? []) {
            const a = F[i];
            const e = sub(F[i + 1], a);
            const L2 = e[0] * e[0] + e[1] * e[1] || 1;
            const f = Math.max(
              0,
              Math.min(1, ((p[0] - a[0]) * e[0] + (p[1] - a[1]) * e[1]) / L2),
            );
            bd = Math.min(bd, dist(p, [a[0] + f * e[0], a[1] + f * e[1]]));
          }
    if (bd === Infinity) bd = nearestOn(F, p).d;
    ds.push(bd);
    if (bd > max) {
      max = bd;
      where = p;
    }
  }
  const sorted = [...ds].sort((a, b) => a - b);
  return { max, median: sorted[Math.floor(sorted.length / 2)] ?? 0, at: where };
}

/**
 * The stretch over which a turn is judged, px: long enough to average a trace's noise (twice its
 * typical point spacing, at least 5 tolerances), short enough to tell neighbouring corners apart.
 */
export function turnWindow(trace: P2[], closed: boolean, tol: number): number {
  const L: number[] = [];
  for (let i = 1; i < trace.length + (closed ? 1 : 0); i++)
    L.push(dist(trace[i % trace.length], trace[i - 1]));
  L.sort((a, b) => a - b);
  const med = L[Math.floor(L.length / 2)] ?? 0;
  return Math.round(Math.min(24, Math.max(8, 5 * tol, 2 * med)));
}

/** Fair a traced outline (see the module comment). */
export function fairOutline(
  trace: P2[],
  closed: boolean,
  opts: FairOptions = {},
): FairResult {
  const tol = opts.tol ?? 2;
  const w = opts.window ?? turnWindow(trace, closed, tol);
  const minDeg = opts.angle ?? 12;
  const snapD = opts.snap ?? 3 * tol;
  if (opts.axis !== undefined && closed)
    return fairSymmetric(trace, opts.axis, opts);
  const D = resample(trace, closed, 1);
  if (D.length < 4)
    throw new Error("the outline is too short to fair (under 4 px)");
  let idx: number[];
  let pts: P2[];
  const fixed = new Set<number>();
  if (opts.at) {
    const pairs = opts.at.map((p) => ({
      i: nearestIndex(D, p),
      p: [p[0], p[1]] as P2,
    }));
    pairs.sort((a, b) => a.i - b.i);
    idx = pairs.map((q) => q.i);
    pts = pairs.map((q) => q.p);
    pts.forEach((_, k) => fixed.add(k));
  } else {
    idx = findCorners(D, closed, w, minDeg, opts.corners);
    if (!closed) idx = idx.filter((i) => i > w && i < D.length - 1 - w);
    const n = D.length;
    pts = idx.map((i, k) => {
      const prev = k > 0 ? idx[k - 1] : closed ? idx[idx.length - 1] - n : 0;
      const next =
        k < idx.length - 1 ? idx[k + 1] : closed ? idx[0] + n : n - 1;
      const room: [number, number] =
        idx.length === 1 && closed ? [n / 2, n / 2] : [i - prev, next - i];
      return cornerPlace(D, i, w, closed, room);
    });
    // each stretch runs between the trace points nearest the placed corners
    idx = idx.map((i, k) => {
      let best = i;
      let bd = Infinity;
      for (let d = -w; d <= w; d++) {
        const j = closed
          ? (((i + d) % n) + n) % n
          : Math.max(0, Math.min(n - 1, i + d));
        const e = dist(D[j], pts[k]);
        if (e < bd) {
          bd = e;
          best = j;
        }
      }
      return best;
    });
    if (opts.corners === undefined) {
      const kept = pruneCorners(D, closed, idx, pts, tol, w);
      idx = kept.idx;
      pts = kept.pts;
    }
  }
  // ends and corners that touch another outline stay on it
  const snapped: string[] = [];
  const snapPt = (p: P2, label: string): P2 => {
    let best: { q: P2; d: number; name: string } | null = null;
    for (const t of opts.touch ?? []) {
      const r = nearestOn(t.pts, p);
      if (r.d <= snapD && (!best || r.d < best.d))
        best = { ...r, name: t.name };
    }
    if (!best) return p;
    if (best.d > 1e-6)
      snapped.push(`${label} moved ${best.d.toFixed(1)} px onto ${best.name}`);
    return best.q;
  };
  pts = pts.map((p, k) => {
    const q = snapPt(p, `corner ${k + 1}`);
    if (q !== p) fixed.add(k);
    return q;
  });
  if (!closed) {
    D[0] = snapPt(D[0], "start");
    D[D.length - 1] = snapPt(D[D.length - 1], "end");
  }
  if (closed && idx.length === 0) {
    // a smooth closed line: two joins opposite each other, with matching tangents across them
    return fairSmoothLoop(trace, D, tol, snapped);
  }
  const path = fairPath(D, closed, idx, pts, tol, w, {}, fixed);
  return finish(trace, closed, path.spans, path.corners, path.over, snapped);
}

/**
 * A turn under 60 degrees stays a corner only when it is needed: when the line through it as one
 * stretch takes more pieces than the two stretches either side (a tight smooth bend is not a corner).
 */
function pruneCorners(
  D: P2[],
  closed: boolean,
  idx0: number[],
  pts0: P2[],
  tol: number,
  w: number,
): { idx: number[]; pts: P2[] } {
  let idx = [...idx0];
  let pts = [...pts0];
  const n = D.length;
  const stretch = (i0: number, i1: number): P2[] => {
    const out: P2[] = [];
    if (closed) {
      const stop = i1 > i0 ? i1 : i1 + n;
      for (let i = i0; i <= stop; i++) out.push(D[i % n]);
    } else for (let i = i0; i <= i1; i++) out.push(D[i]);
    return out;
  };
  const trim = Math.max(2, Math.round(w / 2));
  const cut = (p: P2[], a: P2, b: P2, ta: boolean, tb: boolean) => {
    const o = p.filter(
      (q) => !(ta && dist(q, a) < trim) && !(tb && dist(q, b) < trim),
    );
    return o.length >= 6 ? o : p;
  };
  // a closed line whose turns are all soft: no corner at all when a smooth loop takes no more pieces
  if (
    closed &&
    idx.length &&
    idx.every((i) => Math.abs(turnAt(D, i, w, closed)) < 60)
  ) {
    const smooth = fairSmoothLoop(D, D, tol, []);
    const m = idx.length;
    let withCorners = 0;
    for (let k = 0; k < m; k++) {
      const a = pts[k];
      const b = pts[(k + 1) % m];
      withCorners += fitStretch(
        cut(stretch(idx[k], idx[(k + 1) % m]), a, b, true, true),
        a,
        b,
        tol,
      ).pieces;
    }
    if (!smooth.over.length && smooth.pieces <= withCorners)
      return { idx: [], pts: [] };
  }
  for (let guard = 0; guard < 64; guard++) {
    if (!idx.length) break;
    const order = idx
      .map((i, k) => ({ k, t: Math.abs(turnAt(D, i, w, closed)) }))
      .filter((c) => c.t < 60)
      .sort((a, b) => a.t - b.t);
    let removed = false;
    for (const { k } of order) {
      const m = idx.length;
      if (closed && m === 1) {
        // the only corner of a closed line: the line once round from it, or a smooth loop
        const whole = fitStretch(
          cut(stretch(idx[0], idx[0] + n - 1), pts[0], pts[0], true, true),
          pts[0],
          pts[0],
          tol,
        );
        const smooth = fairSmoothLoop(D, D, tol, []);
        if (!smooth.over.length && smooth.pieces <= whole.pieces) {
          idx = [];
          pts = [];
          removed = true;
        }
        break;
      }
      const prevK = closed ? (k - 1 + m) % m : k - 1;
      const nextK = closed ? (k + 1) % m : k + 1;
      const a = prevK >= 0 ? pts[prevK] : D[0];
      const ia = prevK >= 0 ? idx[prevK] : 0;
      const b = nextK < m ? pts[nextK] : D[n - 1];
      const ib = nextK < m ? idx[nextK] : n - 1;
      const ta = prevK >= 0;
      const tb = nextK < m;
      const left = fitStretch(
        cut(stretch(ia, idx[k]), a, pts[k], ta, true),
        a,
        pts[k],
        tol,
      );
      const right = fitStretch(
        cut(stretch(idx[k], ib), pts[k], b, true, tb),
        pts[k],
        b,
        tol,
      );
      const both = fitStretch(cut(stretch(ia, ib), a, b, ta, tb), a, b, tol);
      // the fitted stretches meet at a kink of this many degrees: under 10 it is a smooth join
      const endDir = (sp: FairSpan, end: boolean): P2 => {
        const c = sp.ctrl;
        const d = end ? sub(c[c.length - 1], c[c.length - 2]) : sub(c[1], c[0]);
        const L = len(d) || 1;
        return [d[0] / L, d[1] / L];
      };
      const u = endDir(left, true);
      const v = endDir(right, false);
      const kink =
        (Math.abs(
          Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]),
        ) *
          180) /
        Math.PI;
      if (
        (both.dev <= tol && both.pieces <= left.pieces + right.pieces) ||
        (kink < 10 &&
          both.dev <= tol &&
          both.pieces <= left.pieces + right.pieces + 2)
      ) {
        idx = idx.filter((_, j) => j !== k);
        pts = pts.filter((_, j) => j !== k);
        removed = true;
        break;
      }
    }
    if (!removed) break;
  }
  return { idx, pts };
}

function finish(
  trace: P2[],
  closed: boolean,
  spans: FairSpan[],
  corners: P2[],
  over: number[],
  snapped: string[],
  axis?: number,
): FairResult {
  const { pts, cornerAt } = denseOf(spans, closed);
  const segments_px = toSegments(pts, closed, cornerAt);
  const d = traceDistance(trace, closed, pts, closed);
  return {
    closed,
    corners,
    spans,
    pieces: spans.reduce((s, x) => s + x.pieces, 0),
    segments_px,
    samples: pts,
    dist: d,
    over,
    snapped,
    ...(axis !== undefined ? { axis } : {}),
  };
}

/** A closed line with no corner: two halves joined with a shared tangent at both joins. */
function fairSmoothLoop(
  trace: P2[],
  D: P2[],
  tol: number,
  snapped: string[],
): FairResult {
  const n = D.length;
  // joins at the two ends of the longest axis, where the line runs straightest across
  let a = 0;
  let b = Math.floor(n / 2);
  let far = 0;
  for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 64)))
    for (let j = i + 1; j < n; j += Math.max(1, Math.floor(n / 64))) {
      const d = dist(D[i], D[j]);
      if (d > far) {
        far = d;
        a = i;
        b = j;
      }
    }
  // the joins sit where the line crosses the long axis: tangents across it
  const tangent = (i: number): P2 => {
    const k = Math.max(3, Math.round(n / 40));
    const t = sub(D[(i + k) % n], D[(i - k + n) % n]);
    const L = len(t) || 1;
    return [t[0] / L, t[1] / L];
  };
  const ta = tangent(a);
  const tb = tangent(b);
  const half1 = D.slice(a, b + 1);
  const half2 = [...D.slice(b), ...D.slice(0, a + 1)];
  const s1 = fitStretch(half1, D[a], D[b], tol, ta, tb);
  const s2 = fitStretch(half2, D[b], D[a], tol, tb, ta);
  const over = [s1, s2]
    .map((s, i) => (s.dev > tol ? i : -1))
    .filter((i) => i >= 0);
  const { pts } = denseOf([s1, s2], true);
  const segments_px = toSegments(pts, true, new Set());
  return {
    closed: true,
    corners: [],
    spans: [s1, s2],
    pieces: s1.pieces + s2.pieces,
    segments_px,
    samples: pts,
    dist: traceDistance(trace, true, pts, true),
    over,
    snapped,
  };
}

/**
 * A closed outline about a vertical axis: both halves of the trace averaged into one, faired as an
 * open line from the axis to the axis (square to the axis where the line crosses it smoothly), and
 * mirrored. Corners are mirrored with it.
 */
function fairSymmetric(
  trace: P2[],
  axis: number,
  opts: FairOptions,
): FairResult {
  const tol = opts.tol ?? 2;
  const w = opts.window ?? turnWindow(trace, true, tol);
  const D = resample(trace, true, 1);
  const n = D.length;
  // crossings of the axis: the topmost and the bottommost
  const cross: { i: number; y: number; p: P2 }[] = [];
  for (let i = 0; i < n; i++) {
    const p = D[i];
    const q = D[(i + 1) % n];
    if ((p[0] - axis) * (q[0] - axis) <= 0 && p[0] !== q[0]) {
      const f = (axis - p[0]) / (q[0] - p[0]);
      const y = p[1] + f * (q[1] - p[1]);
      cross.push({ i, y, p: [axis, y] });
    }
  }
  if (cross.length < 2) {
    const { axis: _, ...rest } = opts;
    void _;
    return fairOutline(trace, true, rest);
  }
  cross.sort((x, y) => x.y - y.y);
  const top = cross[0];
  const bot = cross[cross.length - 1];
  const run = (from: number, to: number): P2[] => {
    const out: P2[] = [];
    for (let k = from + 1; ; k++) {
      out.push(D[k % n]);
      if (k % n === to % n) break;
    }
    return out;
  };
  const r1 = [top.p, ...run(top.i, bot.i), bot.p];
  const r2 = [bot.p, ...run(bot.i, top.i), top.p].reverse();
  const meanX = (r: P2[]) => r.reduce((s, p) => s + p[0], 0) / r.length;
  const right = meanX(r1) >= meanX(r2) ? r1 : r2;
  const left = (right === r1 ? r2 : r1).map((p): P2 => [2 * axis - p[0], p[1]]);
  const M = Math.max(right.length, left.length);
  const rr = resampleN(right, M);
  const ll = resampleN(left, M);
  const H: P2[] = rr.map((p, i) => [
    (p[0] + ll[i][0]) / 2,
    (p[1] + ll[i][1]) / 2,
  ]);
  H[0] = [axis, H[0][1]];
  H[M - 1] = [axis, H[M - 1][1]];
  // the two halves averaged, mirrored into one exactly symmetric trace, faired as a closed line
  const S: P2[] = [
    ...H,
    ...[...H]
      .reverse()
      .slice(1, -1)
      .map((p): P2 => [2 * axis - p[0], p[1]]),
  ];
  const f = fairOutline(S, true, { ...opts, axis: undefined, window: w });
  // the fair line's right half, mirrored, so the result is symmetric to the last pixel
  const F = f.samples;
  const nF = F.length;
  // the topmost and bottommost points on the axis, and the run between them on the +x side
  let iTop = -1;
  let iBot = -1;
  for (let i = 0; i < nF; i++) {
    if (Math.abs(F[i][0] - axis) > 3) continue;
    if (iTop < 0 || F[i][1] < F[iTop][1]) iTop = i;
    if (iBot < 0 || F[i][1] > F[iBot][1]) iBot = i;
  }
  const runOf = (dir: 1 | -1): P2[] => {
    const out: P2[] = [];
    for (let k = 0; k <= nF; k++) {
      const j = (((iTop + dir * k) % nF) + nF) % nF;
      out.push(F[j]);
      if (j === iBot) break;
    }
    return out;
  };
  const ra = runOf(1);
  const rb = runOf(-1);
  const mean = (r: P2[]) => r.reduce((t, p) => t + p[0], 0) / r.length;
  const half: P2[] = mean(ra) >= mean(rb) ? ra : rb;
  half[0] = [axis, half[0][1]];
  const last = half[half.length - 1];
  half[half.length - 1] = [axis, last[1]];
  const full: P2[] = [
    ...half,
    ...[...half]
      .reverse()
      .slice(1, -1)
      .map((p): P2 => [2 * axis - p[0], p[1]]),
  ];
  const rightCorners = f.corners.filter((c) => c[0] > axis + 1);
  const axisCorners = f.corners.filter((c) => Math.abs(c[0] - axis) <= 1);
  const corners: P2[] = [
    ...axisCorners.map((c): P2 => [axis, c[1]]),
    ...rightCorners,
    ...rightCorners.map((c): P2 => [2 * axis - c[0], c[1]]),
  ];
  const cornerAt = new Set<number>();
  for (const c of corners) cornerAt.add(nearestIndex(full, c));
  const segments_px = toSegments(full, true, cornerAt);
  return {
    closed: true,
    corners,
    spans: f.spans,
    pieces: f.pieces,
    segments_px,
    samples: full,
    dist: traceDistance(trace, true, full, true),
    over: f.over,
    snapped: f.snapped,
    axis,
  };
}

function resampleN(pts: P2[], n: number): P2[] {
  const L = [0];
  for (let i = 1; i < pts.length; i++)
    L.push(L[i - 1] + dist(pts[i], pts[i - 1]));
  const T = L[L.length - 1] || 1;
  const out: P2[] = [];
  let j = 1;
  for (let k = 0; k < n; k++) {
    const s = (T * k) / (n - 1);
    while (j < L.length - 1 && L[j] < s) j++;
    const f = (s - L[j - 1]) / (L[j] - L[j - 1] || 1);
    out.push([
      pts[j - 1][0] + f * (pts[j][0] - pts[j - 1][0]),
      pts[j - 1][1] + f * (pts[j][1] - pts[j - 1][1]),
    ]);
  }
  return out;
}

/** How far a closed trace is from its mirror about a vertical axis: median distance, px. */
export function mirrorMismatch(trace: P2[], axis: number): number {
  const D = resample(trace, true, 2);
  const M = D.map((p): P2 => [2 * axis - p[0], p[1]]);
  const d = traceDistance(M, true, D, true);
  return d.median;
}
