// Fit a followed edge with straight lines and circular arcs, with true corners.
// Greedy: from each start, take the longest line or arc whose worst point stays within `tol` px.
import type { Pt } from "./contour.ts";

export type Segment =
  | {
      kind: "line";
      from: Pt;
      to: Pt;
      first: number;
      last: number;
      median: number;
      worst: number;
    }
  | {
      kind: "arc";
      from: Pt;
      to: Pt;
      center: Pt;
      radius: number;
      /** Signed sweep in radians from `from` to `to` around `center`. */
      sweep: number;
      first: number;
      last: number;
      median: number;
      worst: number;
    };

type LineFit = { c: Pt; dir: Pt; worst: number };
type ArcFit = { c: Pt; r: number; worst: number };

function fitLine(p: Pt[], i: number, j: number): LineFit {
  const n = j - i + 1;
  let mx = 0;
  let my = 0;
  for (let k = i; k <= j; k++) {
    mx += p[k][0];
    my += p[k][1];
  }
  mx /= n;
  my /= n;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let k = i; k <= j; k++) {
    const dx = p[k][0] - mx;
    const dy = p[k][1] - my;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const dir: Pt = [Math.cos(th), Math.sin(th)];
  let worst = 0;
  for (let k = i; k <= j; k++)
    worst = Math.max(
      worst,
      Math.abs((p[k][0] - mx) * -dir[1] + (p[k][1] - my) * dir[0]),
    );
  return { c: [mx, my], dir, worst };
}

function solve3(A: number[][], b: number[]): number[] | null {
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < 3; c++) {
    let p = c;
    for (let r = c + 1; r < 3; r++)
      if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < 3; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k < 4; k++) M[r][k] -= f * M[c][k];
    }
  }
  return [M[0][3] / M[0][0], M[1][3] / M[1][1], M[2][3] / M[2][2]];
}

function fitCircle(p: Pt[], i: number, j: number): ArcFit | null {
  // Algebraic fit (Kasa) on centred data, then a few Gauss-Newton steps on geometric distance.
  const n = j - i + 1;
  if (n < 5) return null;
  let mx = 0;
  let my = 0;
  for (let k = i; k <= j; k++) {
    mx += p[k][0];
    my += p[k][1];
  }
  mx /= n;
  my /= n;
  const A = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const b = [0, 0, 0];
  for (let k = i; k <= j; k++) {
    const x = p[k][0] - mx;
    const y = p[k][1] - my;
    const z = x * x + y * y;
    const row = [x, y, 1];
    for (let a = 0; a < 3; a++) {
      for (let c = 0; c < 3; c++) A[a][c] += row[a] * row[c];
      b[a] += row[a] * z;
    }
  }
  const s = solve3(A, b);
  if (!s) return null;
  let cx = s[0] / 2;
  let cy = s[1] / 2;
  let r = Math.sqrt(s[2] + cx * cx + cy * cy);
  if (!Number.isFinite(r)) return null;
  for (let it = 0; it < 5; it++) {
    const J: number[][] = [
      [0, 0, 0],
      [0, 0, 0],
      [0, 0, 0],
    ];
    const g = [0, 0, 0];
    for (let k = i; k <= j; k++) {
      const dx = p[k][0] - mx - cx;
      const dy = p[k][1] - my - cy;
      const d = Math.hypot(dx, dy) || 1e-9;
      const res = d - r;
      const row = [-dx / d, -dy / d, -1];
      for (let a = 0; a < 3; a++) {
        for (let c = 0; c < 3; c++) J[a][c] += row[a] * row[c];
        g[a] -= row[a] * res;
      }
    }
    const st = solve3(J, g);
    if (!st) break;
    cx += st[0];
    cy += st[1];
    r += st[2];
  }
  let worst = 0;
  for (let k = i; k <= j; k++)
    worst = Math.max(
      worst,
      Math.abs(Math.hypot(p[k][0] - mx - cx, p[k][1] - my - cy) - r),
    );
  return { c: [cx + mx, cy + my], r, worst };
}

function longest(
  test: (j: number) => boolean,
  i: number,
  last: number,
  minLen: number,
): number {
  // Exponential then binary search for the furthest j with test(j) true.
  let good = -1;
  let step = minLen;
  let j = Math.min(last, i + minLen);
  while (j <= last && test(j)) {
    good = j;
    if (j === last) return j;
    step *= 2;
    j = Math.min(last, i + step);
  }
  if (good < 0) return -1;
  let lo = good;
  let hi = j;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (test(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}

function turn(p: Pt[], i: number, w: number, closed: boolean): number {
  const n = p.length;
  const a = p[closed ? (i - w + n) % n : Math.max(0, i - w)];
  const b = p[i];
  const c = p[closed ? (i + w) % n : Math.min(n - 1, i + w)];
  const t1 = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const t2 = Math.atan2(c[1] - b[1], c[0] - b[0]);
  let d = t2 - t1;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return Math.abs(d);
}

function project(s: Segment, q: Pt): Pt {
  if (s.kind === "line") return q;
  const dx = q[0] - s.center[0];
  const dy = q[1] - s.center[1];
  const d = Math.hypot(dx, dy) || 1;
  return [s.center[0] + (dx / d) * s.radius, s.center[1] + (dy / d) * s.radius];
}

/** Distance from a point to a fitted segment (px). */
export function distTo(s: Segment, q: Pt): number {
  if (s.kind === "line") {
    const [ax, ay] = s.from;
    const [bx, by] = s.to;
    const L2 = (bx - ax) ** 2 + (by - ay) ** 2 || 1e-9;
    const t = Math.max(
      0,
      Math.min(1, ((q[0] - ax) * (bx - ax) + (q[1] - ay) * (by - ay)) / L2),
    );
    return Math.hypot(q[0] - ax - t * (bx - ax), q[1] - ay - t * (by - ay));
  }
  const a0 = Math.atan2(s.from[1] - s.center[1], s.from[0] - s.center[0]);
  const aq = Math.atan2(q[1] - s.center[1], q[0] - s.center[0]);
  let rel = aq - a0;
  if (s.sweep >= 0) rel = ((rel % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  else rel = -(((-rel % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI));
  if (Math.abs(rel) <= Math.abs(s.sweep))
    return Math.abs(
      Math.hypot(q[0] - s.center[0], q[1] - s.center[1]) - s.radius,
    );
  return Math.min(
    Math.hypot(q[0] - s.from[0], q[1] - s.from[1]),
    Math.hypot(q[0] - s.to[0], q[1] - s.to[1]),
  );
}

function intersectLines(a: Segment, b: Segment): Pt | null {
  const [x1, y1] = a.from;
  const [x2, y2] = a.to;
  const [x3, y3] = b.from;
  const [x4, y4] = b.to;
  const den = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
  if (Math.abs(den) < 1e-9) return null;
  const t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / den;
  return [x1 + t * (x2 - x1), y1 + t * (y2 - y1)];
}

function angleBetween(a: Segment, b: Segment): number {
  const da = Math.atan2(a.to[1] - a.from[1], a.to[0] - a.from[0]);
  const db = Math.atan2(b.to[1] - b.from[1], b.to[0] - b.from[0]);
  let d = db - da;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return Math.abs(d);
}

function sweepOf(c: Pt, from: Pt, to: Pt, mid: Pt): number {
  const a0 = Math.atan2(from[1] - c[1], from[0] - c[0]);
  const a1 = Math.atan2(to[1] - c[1], to[0] - c[0]);
  const am = Math.atan2(mid[1] - c[1], mid[0] - c[0]);
  const norm = (x: number) =>
    ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const ccw = norm(a1 - a0);
  // pick the direction that passes the middle point
  return norm(am - a0) <= ccw ? ccw : ccw - 2 * Math.PI;
}

export type FitOptions = { tol?: number; minLine?: number };

type Raw = {
  kind: "line" | "arc";
  i: number;
  j: number;
  L?: LineFit;
  A?: ArcFit;
};

function arcOk(p: Pt[], i: number, j: number, tol: number): ArcFit | null {
  const f = fitCircle(p, i, j);
  if (!f || f.worst > tol || f.r >= 4 * (j - i + 1) || f.r < 2.5) return null;
  // a real round, not a blurred sharp corner or a curl round two corners
  return Math.abs(sweepOf(f.c, p[i], p[j], p[(i + j) >> 1])) <=
    (200 * Math.PI) / 180
    ? f
    : null;
}

function greedy(p: Pt[], tol: number): Raw[] {
  const last = p.length - 1;
  const raw: Raw[] = [];
  let i = 0;
  while (i < last) {
    const jl = longest((j) => fitLine(p, i, j).worst <= tol, i, last, 2);
    const ja = longest((j) => !!arcOk(p, i, j, tol), i, last, 5);
    if (ja > jl + 2) {
      raw.push({ kind: "arc", i, j: ja, A: fitCircle(p, i, ja) as ArcFit });
      i = ja;
    } else {
      const j = Math.max(jl, Math.min(last, i + 2));
      raw.push({ kind: "line", i, j, L: fitLine(p, i, j) });
      i = j;
    }
  }
  return raw;
}

function rmsLine(p: Pt[], i: number, j: number, L: LineFit): number {
  let s = 0;
  for (let k = i; k <= j; k++)
    s += ((p[k][0] - L.c[0]) * -L.dir[1] + (p[k][1] - L.c[1]) * L.dir[0]) ** 2;
  return Math.sqrt(s / (j - i + 1));
}

function rmsArc(p: Pt[], i: number, j: number, A: ArcFit): number {
  let s = 0;
  for (let k = i; k <= j; k++)
    s += (Math.hypot(p[k][0] - A.c[0], p[k][1] - A.c[1]) - A.r) ** 2;
  return Math.sqrt(s / (j - i + 1));
}

/**
 * Fewest segments (lines or arcs, each within tol), then the smallest error: dynamic programming
 * over break points. A segment ends where the next begins.
 */
function optimal(p: Pt[], tol: number): Raw[] {
  const n = p.length;
  const best = new Float64Array(n).fill(Infinity);
  const from: (Raw | null)[] = new Array(n).fill(null);
  best[0] = 0;
  for (let j = 1; j < n; j++) {
    let misses = 0;
    for (let i = j - 1; i >= 0 && misses < 6; i--) {
      if (best[i] === Infinity) continue;
      let hit = false;
      const tr = 0;
      const L = fitLine(p, i + tr, j - tr);
      const rl = L.worst <= tol ? rmsLine(p, i + tr, j - tr, L) : Infinity;
      if (rl <= 0.45 * tol) {
        hit = true;
        const c = best[i] + 1 + 0.2 * rl;
        if (c < best[j]) {
          best[j] = c;
          from[j] = { kind: "line", i, j, L };
        }
      }
      if (j - i >= 4) {
        const A = arcOk(p, i, j, tol);
        const ra = A ? rmsArc(p, i, j, A) : Infinity;
        if (A && ra <= 0.45 * tol) {
          hit = true;
          const c = best[i] + 1.05 + 0.2 * ra;
          if (c < best[j]) {
            best[j] = c;
            from[j] = { kind: "arc", i, j, A };
          }
        }
      }
      misses = hit ? 0 : misses + 1;
    }
    if (best[j] === Infinity) {
      // no fit at all (very noisy): a short line
      const L = fitLine(p, j - 1, j);
      best[j] = best[j - 1] + 1;
      from[j] = { kind: "line", i: j - 1, j, L };
    }
  }
  const out: Raw[] = [];
  for (let j = n - 1; j > 0;) {
    const r = from[j] as Raw;
    out.push(r);
    j = r.i;
  }
  return out.reverse();
}

/** Replace two neighbours by one line or arc where one fits both within tol. */
function mergeAdjacent(p: Pt[], raw: Raw[], tol: number): Raw[] {
  let changed = true;
  while (changed && raw.length > 1) {
    changed = false;
    for (let k = 0; k + 1 < raw.length; k++) {
      const i = raw[k].i;
      const j = raw[k + 1].j;
      const L = fitLine(p, i, j);
      // two lines that differ by under 4 degrees are one line with a small wiggle
      const nearlyStraight =
        raw[k].kind === "line" &&
        raw[k + 1].kind === "line" &&
        Math.abs(
          (raw[k].L as LineFit).dir[0] * (raw[k + 1].L as LineFit).dir[1] -
            (raw[k].L as LineFit).dir[1] * (raw[k + 1].L as LineFit).dir[0],
        ) < 0.07 &&
        L.worst <= 1.6 * tol;
      if (L.worst <= tol || nearlyStraight) {
        raw.splice(k, 2, { kind: "line", i, j, L });
        changed = true;
        break;
      }
      const A = arcOk(p, i, j, tol);
      if (A && raw[k].kind === "arc" && raw[k + 1].kind === "arc") {
        raw.splice(k, 2, { kind: "arc", i, j, A });
        changed = true;
        break;
      }
    }
  }
  return raw;
}

/** Fit lines and arcs to a followed path. Point indices in segments refer to `p` as given. */
export function fitPath(
  input: Pt[],
  closed: boolean,
  opts: FitOptions = {},
): Segment[] {
  const tol = opts.tol ?? 0.8;
  const n0 = input.length;
  // For a closed path, start at the sharpest turn so a segment does not begin mid-line.
  let rot = 0;
  if (closed) {
    let best = -1;
    for (let i = 0; i < n0; i++) {
      const t = turn(input, i, 4, true);
      if (t > best) {
        best = t;
        rot = i;
      }
    }
  }
  const rotate = (r: number): Pt[] =>
    closed ? [...input.slice(r), ...input.slice(0, r), input[r]] : input;
  let p = rotate(rot);
  let raw = greedy(p, tol);
  if (closed && raw.length > 1) {
    // Start again at the first real break, so no segment straddles the start.
    rot = (rot + raw[0].j) % n0;
    p = rotate(rot);
  }
  raw = optimal(p, tol);
  raw = mergeAdjacent(p, raw, tol);
  if (closed && raw.length > 2) {
    // If the start fell inside a straight run, start again at the first break after it.
    const a = raw[0];
    const b = raw[raw.length - 1];
    if (a.kind === "line" && b.kind === "line") {
      const da = (a.L as LineFit).dir;
      const db = (b.L as LineFit).dir;
      if (Math.abs(da[0] * db[1] - da[1] * db[0]) < 0.07) {
        rot = (rot + a.j) % n0;
        p = rotate(rot);
        raw = mergeAdjacent(p, optimal(p, tol), tol);
      }
    }
  }
  // Build segments with end points projected onto each primitive.
  const segs: Segment[] = raw.map((r) => {
    const a = p[r.i];
    const b = p[r.j];
    if (r.kind === "line") {
      const L = r.L as LineFit;
      const pr = (q: Pt): Pt => {
        const t = (q[0] - L.c[0]) * L.dir[0] + (q[1] - L.c[1]) * L.dir[1];
        return [L.c[0] + t * L.dir[0], L.c[1] + t * L.dir[1]];
      };
      return {
        kind: "line",
        from: pr(a),
        to: pr(b),
        first: r.i,
        last: r.j,
        median: 0,
        worst: 0,
      };
    }
    const A = r.A as ArcFit;
    const s: Segment = {
      kind: "arc",
      from: a,
      to: b,
      center: A.c,
      radius: A.r,
      sweep: 0,
      first: r.i,
      last: r.j,
      median: 0,
      worst: 0,
    };
    s.from = project(s, a);
    s.to = project(s, b);
    s.sweep = sweepOf(A.c, s.from, s.to, project(s, p[(r.i + r.j) >> 1]));
    return s;
  });
  // Joins: true corners between lines meet at their intersection; other joins meet half way.
  const nj = closed ? segs.length : segs.length - 1;
  for (let k = 0; k < nj; k++) {
    const a = segs[k];
    const b = segs[(k + 1) % segs.length];
    if (a === b) continue;
    let q: Pt | null = null;
    if (a.kind === "line" && b.kind === "line" && angleBetween(a, b) > 0.25) {
      q = intersectLines(a, b);
      if (q && Math.hypot(q[0] - a.to[0], q[1] - a.to[1]) > 4) q = null;
    }
    if (!q) q = [(a.to[0] + b.from[0]) / 2, (a.to[1] + b.from[1]) / 2];
    a.to = q;
    b.from = q;
  }
  for (const s of segs)
    if (s.kind === "arc")
      s.sweep = sweepOf(
        s.center,
        s.from,
        s.to,
        project(s, p[(s.first + s.last) >> 1]),
      );
  // Per-segment distance between the fitted segment and its own followed points.
  for (const s of segs) {
    const ds: number[] = [];
    for (let k = s.first; k <= s.last; k++) ds.push(distTo(s, p[k]));
    ds.sort((x, y) => x - y);
    s.median = ds[ds.length >> 1];
    s.worst = ds[ds.length - 1];
  }
  // Map indices back to the caller's numbering.
  if (closed)
    for (const s of segs) {
      s.first = (s.first + rot) % n0;
      s.last = (s.last + rot) % n0;
    }
  return segs;
}

/** Distance from every followed point to the nearest fitted segment. */
export function residuals(
  pts: Pt[],
  segs: Segment[],
): { median: number; worst: number; within2: number; within1: number } {
  const ds = pts
    .map((q) => Math.min(...segs.map((s) => distTo(s, q))))
    .sort((a, b) => a - b);
  return {
    median: ds[ds.length >> 1],
    worst: ds[ds.length - 1],
    within2: ds.filter((d) => d <= 2).length / ds.length,
    within1: ds.filter((d) => d <= 1).length / ds.length,
  };
}

/** Points along the fitted outline, about `step` px apart (for drawing and checks). */
export function sampleSegments(segs: Segment[], step = 0.5): Pt[] {
  const out: Pt[] = [];
  for (const s of segs) {
    if (s.kind === "line") {
      const L = Math.hypot(s.to[0] - s.from[0], s.to[1] - s.from[1]);
      const k = Math.max(1, Math.ceil(L / step));
      for (let t = 0; t <= k; t++)
        out.push([
          s.from[0] + ((s.to[0] - s.from[0]) * t) / k,
          s.from[1] + ((s.to[1] - s.from[1]) * t) / k,
        ]);
    } else {
      const a0 = Math.atan2(s.from[1] - s.center[1], s.from[0] - s.center[0]);
      const k = Math.max(2, Math.ceil((Math.abs(s.sweep) * s.radius) / step));
      for (let t = 0; t <= k; t++) {
        const a = a0 + (s.sweep * t) / k;
        out.push([
          s.center[0] + s.radius * Math.cos(a),
          s.center[1] + s.radius * Math.sin(a),
        ]);
      }
    }
  }
  return out;
}
