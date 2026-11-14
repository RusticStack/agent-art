// Outlines stated as shapes and snapped per side. The agent states an outline as what it is (a few
// straight sides and arcs, or a whole shape), roughly placed. Each side is fitted on its own:
// gradient ridges are collected in a band round the stated side, grouped into parallel edges
// (a doubled rim gives two or three), one edge is chosen by the stated side (inner or outer) and
// step direction (dark or light inside), and a line, arc, circle or ellipse is fitted to it with
// outliers ignored. Corners are the crossings of neighbouring fitted sides, or a fitted round.
// Coordinates are continuous picture pixels (x right, y down).
import { gradAt, type Gradient } from "./edges.ts";
import type { Pt } from "./contour.ts";
import { sampleSegments, type Segment } from "./fit.ts";
import { segsFromPx } from "./refset.ts";
import {
  ellipseDistance,
  fitCircleTo,
  fitEllipseTo,
  onEllipse,
  shapeSegments,
} from "./shapes.ts";

export type Pref = "inner" | "outer" | "nearest";
export type Step = "dark_inside" | "light_inside" | "any";

/** One stated side: straight from `from` to `to`, or an arc through `through`. */
export type SideSpec = {
  from: Pt;
  to: Pt;
  through?: Pt;
  pref?: Pref;
  step?: Step;
  search?: number;
  /** Edge number chosen by the agent (1 is the innermost found), overrides `pref`. */
  edge?: number;
  /** false: no snapping, the side stays where stated (a box round lettering, a mask border). */
  snap?: boolean;
};

/** Corner radius: 0 sharp, a number in px, or "fit". */
export type CornerSpec = number | "fit";

export type Stated = {
  closed: boolean;
  /** "sides": lines and arcs; "circle" and "ellipse": one round curve. */
  kind: "sides" | "circle" | "ellipse";
  sides: SideSpec[];
  /** Corner i is where side i starts (closed: one per side; open: inner corners only are used). */
  corners: CornerSpec[];
  round?: { centre: Pt; axes: [number, number]; angle: number };
  pref: Pref;
  step: Step;
  search: number;
  /** false: no side snaps unless the side itself says snap: true. */
  snap?: boolean;
};

export type Prim =
  | { kind: "line"; p: Pt; d: Pt }
  | { kind: "circle"; c: Pt; r: number }
  | { kind: "ellipse"; c: Pt; axes: [number, number]; angle: number };

/** One parallel edge found in a side's band. */
export type EdgeGroup = {
  /** Mean offset from the stated side along its outward normal, px. */
  mid: number;
  seen: number;
  /** Seen share lowered by the scatter of its points (texture scatters). */
  quality: number;
  /** +1 dark inside, -1 light inside. */
  sign: number;
  strength: number;
  /** The edge drawn along the stated side (for the overlay). */
  pts: Pt[];
};

export type SideFit = {
  kind: "line" | "arc" | "circle" | "ellipse";
  seen: boolean;
  prim: Prim;
  groups: EdgeGroup[];
  /** 1-based number of the edge taken, 0 when not seen. */
  took: number;
  /** Fraction of the side's stations with a point on the fitted side within 1 px. */
  seenFrac: number;
  median: number;
  worst: number;
  moved: number;
  points: Pt[];
  why?: string;
  /** Kept where stated on purpose (snap off), not for want of an edge. */
  kept?: boolean;
};

export type CornerFit = { at: Pt; radius: number; fitted: boolean };

export type StatedFit = {
  sides: SideFit[];
  corners: CornerFit[];
  segments: Segment[];
  /** Index of the side each segment belongs to (-1 for a corner round). */
  segSide: number[];
  points: Pt[];
};

const STEP = 0.25;

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function median(a: number[]): number {
  if (!a.length) return 0;
  const s = a.slice().sort((x, y) => x - y);
  return s[s.length >> 1];
}

const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]];
const add = (a: Pt, b: Pt): Pt => [a[0] + b[0], a[1] + b[1]];
const mul = (a: Pt, k: number): Pt => [a[0] * k, a[1] * k];
const dot = (a: Pt, b: Pt) => a[0] * b[0] + a[1] * b[1];
const len = (a: Pt) => Math.hypot(a[0], a[1]);
const unit = (a: Pt): Pt => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l];
};

/** +1 when closed points run clockwise on screen (y down); open lines count as clockwise. */
export function orientation(pts: Pt[], closed: boolean): number {
  if (!closed) return 1;
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a >= 0 ? 1 : -1;
}

/** Outward normal of the direction from a to b for an outline of orientation `o`. */
function outward(a: Pt, b: Pt, o: number): Pt {
  const d = unit(sub(b, a));
  return [o * d[1], -o * d[0]];
}

function circleThrough(a: Pt, b: Pt, c: Pt): { c: Pt; r: number } | null {
  const d =
    2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-9) return null;
  const s = (p: Pt) => p[0] * p[0] + p[1] * p[1];
  const ux =
    (s(a) * (b[1] - c[1]) + s(b) * (c[1] - a[1]) + s(c) * (a[1] - b[1])) / d;
  const uy =
    (s(a) * (c[0] - b[0]) + s(b) * (a[0] - c[0]) + s(c) * (b[0] - a[0])) / d;
  return { c: [ux, uy], r: Math.hypot(a[0] - ux, a[1] - uy) };
}

// ---------------------------------------------------------------- stations and ridges

type Ridge = { d: number; s: number; w: number };
type Station = { p: Pt; n: Pt; u: number; ridges: Ridge[] };

/** Ridges of the gradient across the normal at p, within +-search px (signed: + dark inside). */
function ridgesAt(G: Gradient, p: Pt, n: Pt, search: number): Ridge[] {
  const K = Math.ceil(search / STEP);
  const v = new Float32Array(2 * K + 1);
  for (let k = -K; k <= K; k++) {
    const [gx, gy] = gradAt(G, p[0] + n[0] * k * STEP, p[1] + n[1] * k * STEP);
    v[k + K] = gx * n[0] + gy * n[1];
  }
  const out: Ridge[] = [];
  for (let k = 1; k < 2 * K; k++) {
    const a = Math.abs(v[k]);
    if (a < 1.5) continue;
    if (a < Math.abs(v[k - 1]) || a <= Math.abs(v[k + 1])) continue;
    const l = Math.abs(v[k - 1]);
    const r = Math.abs(v[k + 1]);
    const den = l - 2 * a + r;
    const off =
      den < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (l - r)) / den)) : 0;
    out.push({ d: (k - K + off) * STEP, s: v[k] > 0 ? 1 : -1, w: a });
  }
  return out;
}

function collect(
  G: Gradient,
  base: Omit<Station, "ridges">[],
  search: number,
): Station[] {
  const st = base.map((b) => ({ ...b, ridges: ridgesAt(G, b.p, b.n, search) }));
  // drop weak texture ridges: below 15 % of the band's strong ridges
  const all = st.flatMap((s) => s.ridges.map((r) => r.w)).sort((a, b) => a - b);
  const ref = all.length ? all[Math.floor(all.length * 0.9)] : 0;
  const thr = Math.max(2, 0.15 * ref);
  for (const s of st)
    s.ridges = s.ridges
      .filter((r) => r.w >= thr)
      .sort((a, b) => b.w - a.w)
      .slice(0, 8);
  return st;
}

// ---------------------------------------------------------------- grouping into parallel edges

type Basis = (u: number) => number[];

const BASES: Record<string, Basis> = {
  line: (u) => [1, u],
  arc: (u) => [1, u, u * u],
  circle: (u) => [1, Math.cos(u), Math.sin(u)],
  ellipse: (u) => [
    1,
    Math.cos(u),
    Math.sin(u),
    Math.cos(2 * u),
    Math.sin(2 * u),
  ],
};

function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((r, i) => r.concat(b[i]));
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++)
      if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-10) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => r[n] / r[i]);
}

function evalB(basis: Basis, coef: number[], u: number): number {
  const b = basis(u);
  let s = 0;
  for (let i = 0; i < b.length; i++) s += b[i] * coef[i];
  return s;
}

function lsq(
  basis: Basis,
  us: number[],
  ds: number[],
  ws: number[],
): number[] | null {
  const m = basis(0).length;
  const A = Array.from({ length: m }, () => new Array(m).fill(0));
  const b = new Array(m).fill(0);
  for (let i = 0; i < us.length; i++) {
    const f = basis(us[i]);
    for (let r = 0; r < m; r++) {
      b[r] += ws[i] * f[r] * ds[i];
      for (let c = 0; c < m; c++) A[r][c] += ws[i] * f[r] * f[c];
    }
  }
  for (let r = 0; r < m; r++) A[r][r] += 1e-9;
  return solve(A, b);
}

type RawGroup = {
  coef: number[];
  sign: number;
  hit: number[];
  seen: number;
  strength: number;
  quality: number;
};

/** Index of the ridge at station s nearest the model (same sign, unused), or -1. */
function nearestRidge(
  s: Station,
  model: number,
  sign: number,
  tol: number,
  used?: Set<number>,
  si?: number,
): number {
  let best = -1;
  let bd = tol;
  s.ridges.forEach((r, k) => {
    if (r.s !== sign) return;
    if (used && used.has(si! * 16 + k)) return;
    const d = Math.abs(r.d - model);
    if (d <= bd) {
      bd = d;
      best = k;
    }
  });
  return best;
}

/** Parallel edges in the band: robust sampling of the offset model, strongest support first. */
function groupEdges(
  st: Station[],
  basis: Basis,
  seed: number,
  search: number,
): RawGroup[] {
  const m = basis(0).length;
  const rand = rng(seed);
  const used = new Set<number>();
  const groups: RawGroup[] = [];
  const iters = m === 2 ? 400 : m === 3 ? 900 : 1800;
  const withR = st
    .map((s, i) => (s.ridges.length ? i : -1))
    .filter((i) => i >= 0);
  if (withR.length < m + 2) return groups;
  const allW = st.flatMap((s) => s.ridges.map((r) => r.w));
  const wref = median(allW) || 1;
  const tol = 0.75;
  for (let g = 0; g < 6; g++) {
    let best: { coef: number[]; sign: number; score: number } | null = null;
    for (let it = 0; it < iters; it++) {
      const pick: number[] = [];
      let guard = 0;
      while (pick.length < m && guard++ < 50) {
        const i = withR[Math.floor(rand() * withR.length)];
        if (!pick.includes(i)) pick.push(i);
      }
      if (pick.length < m) continue;
      // spread the samples over at least a quarter of the band
      const us = pick.map((i) => st[i].u);
      const span = Math.max(...us) - Math.min(...us);
      const full = st[st.length - 1].u - st[0].u;
      if (span < full * 0.25) continue;
      const r0s = st[pick[0]].ridges.filter(
        (_, k) => !used.has(pick[0] * 16 + k),
      );
      if (!r0s.length) continue;
      const r0 = r0s[Math.floor(rand() * r0s.length)];
      const ds = [r0.d];
      let ok = true;
      for (let q = 1; q < m; q++) {
        const rs = st[pick[q]].ridges.filter(
          (r, k) => r.s === r0.s && !used.has(pick[q] * 16 + k),
        );
        if (!rs.length) {
          ok = false;
          break;
        }
        ds.push(rs[Math.floor(rand() * rs.length)].d);
      }
      if (!ok) continue;
      const coef = solve(
        us.map((u) => basis(u)),
        ds,
      );
      if (!coef) continue;
      let score = 0;
      let out = 0;
      for (let i = 0; i < st.length; i++) {
        const md = evalB(basis, coef, st[i].u);
        if (Math.abs(md) > search + 1) {
          out++;
          continue;
        }
        const k = nearestRidge(st[i], md, r0.s, tol, used, i);
        if (k >= 0) score += 1 + 0.3 * Math.min(2, st[i].ridges[k].w / wref);
      }
      if (out > st.length * 0.2) continue;
      if (!best || score > best.score) best = { coef, sign: r0.s, score };
    }
    if (!best) break;
    // refine on the inliers (least squares, twice)
    let coef = best.coef;
    for (let rep = 0; rep < 3; rep++) {
      const us: number[] = [];
      const ds: number[] = [];
      const ws: number[] = [];
      st.forEach((s, i) => {
        const md = evalB(basis, coef, s.u);
        const k = nearestRidge(s, md, best!.sign, tol, used, i);
        if (k >= 0) {
          us.push(s.u);
          ds.push(s.ridges[k].d);
          ws.push(1);
        }
      });
      if (us.length < m + 1) break;
      coef = lsq(basis, us, ds, ws) ?? coef;
    }
    const hit = st.map((s, i) =>
      nearestRidge(s, evalB(basis, coef, s.u), best!.sign, tol, used, i),
    );
    const n = hit.filter((k) => k >= 0).length;
    const seen = n / st.length;
    if (seen < 0.2 || n < m + 2) break;
    const strength = median(
      hit
        .map((k, i) => (k >= 0 ? st[i].ridges[k].w : -1))
        .filter((x) => x >= 0),
    );
    // mark every ridge within 1 px of this edge as used
    st.forEach((s, i) => {
      const md = evalB(basis, coef, s.u);
      s.ridges.forEach((r, k) => {
        if (r.s === best!.sign && Math.abs(r.d - md) <= 1) used.add(i * 16 + k);
      });
    });
    const spread = median(
      hit
        .map((k, i) =>
          k >= 0
            ? Math.abs(st[i].ridges[k].d - evalB(basis, coef, st[i].u))
            : -1,
        )
        .filter((x) => x >= 0),
    );
    // quality: covered share, lowered where the points scatter about the edge (texture)
    const quality = seen * Math.max(0, 1 - spread / tol);
    groups.push({ coef, sign: best.sign, hit, seen, strength, quality });
  }
  return groups;
}

// ---------------------------------------------------------------- primitive fits

function fitLineTo(pts: Pt[]): Prim & { kind: "line" } {
  let mx = 0;
  let my = 0;
  for (const p of pts) {
    mx += p[0];
    my += p[1];
  }
  mx /= pts.length;
  my /= pts.length;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const p of pts) {
    const dx = p[0] - mx;
    const dy = p[1] - my;
    sxx += dx * dx;
    sxy += dx * dy;
    syy += dy * dy;
  }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { kind: "line", p: [mx, my], d: [Math.cos(th), Math.sin(th)] };
}

export function primDistance(f: Prim, q: Pt): number {
  if (f.kind === "line") {
    const v = sub(q, f.p);
    return Math.abs(v[0] * -f.d[1] + v[1] * f.d[0]);
  }
  if (f.kind === "circle") return Math.abs(len(sub(q, f.c)) - f.r);
  return ellipseDistance(f.c, f.axes, f.angle, q);
}

function fitPrim(kind: SideFit["kind"], pts: Pt[]): Prim | null {
  if (kind === "line") return pts.length >= 2 ? fitLineTo(pts) : null;
  if (kind === "arc" || kind === "circle") {
    if (pts.length < 3) return null;
    const c = fitCircleTo(pts);
    return { kind: "circle", c: c.centre, r: c.radius };
  }
  const e = fitEllipseTo(pts);
  if (!e) return null;
  return {
    kind: "ellipse",
    c: e.centre,
    axes: e.axes,
    angle: (e.angle * Math.PI) / 180,
  };
}

/** Fit with outliers trimmed (beyond 2.5 robust sigma, at least 0.6 px). */
function robustFit(kind: SideFit["kind"], pts: Pt[]): Prim | null {
  let use = pts;
  let f = fitPrim(kind, use);
  for (let rep = 0; rep < 3 && f; rep++) {
    const d = pts.map((p) => primDistance(f as Prim, p));
    const lim = Math.max(0.6, 2.5 * 1.4826 * median(d));
    const keep = pts.filter((_, i) => d[i] <= lim);
    if (keep.length === use.length || keep.length < 6) break;
    use = keep;
    f = fitPrim(kind, use) ?? f;
  }
  return f;
}

// ---------------------------------------------------------------- one side

function statedPrim(s: SideSpec): Prim {
  if (s.through) {
    const c = circleThrough(s.from, s.through, s.to);
    if (c) return { kind: "circle", c: c.c, r: c.r };
  }
  return { kind: "line", p: s.from, d: unit(sub(s.to, s.from)) };
}

/** Stations along a stated side, inside its two ends by `margin` px. */
function sideStations(
  s: SideSpec,
  o: number,
  margin: number,
): Omit<Station, "ridges">[] {
  const out: Omit<Station, "ridges">[] = [];
  const nOut = outward(s.from, s.to, o);
  if (s.through) {
    const C = circleThrough(s.from, s.through, s.to);
    if (C) {
      const a0 = Math.atan2(s.from[1] - C.c[1], s.from[0] - C.c[0]);
      const a1 = Math.atan2(s.to[1] - C.c[1], s.to[0] - C.c[0]);
      const am = Math.atan2(s.through[1] - C.c[1], s.through[0] - C.c[0]);
      const norm = (x: number) =>
        ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      const ccw = norm(a1 - a0);
      const sweep = norm(am - a0) <= ccw ? ccw : ccw - 2 * Math.PI;
      const L = Math.abs(sweep) * C.r;
      const mid: Pt = [Math.cos(a0 + sweep / 2), Math.sin(a0 + sweep / 2)];
      const sgn = dot(mid, nOut) >= 0 ? 1 : -1;
      const m = Math.min(0.3, margin / Math.max(1, L));
      const N = Math.max(8, Math.round(L));
      for (let k = 0; k <= N; k++) {
        const t = m + ((1 - 2 * m) * k) / N;
        const a = a0 + sweep * t;
        const r: Pt = [Math.cos(a), Math.sin(a)];
        out.push({ p: add(C.c, mul(r, C.r)), n: mul(r, sgn), u: 2 * t - 1 });
      }
      return out;
    }
  }
  const L = len(sub(s.to, s.from));
  const d = unit(sub(s.to, s.from));
  const m = Math.min(L * 0.3, margin);
  const N = Math.max(6, Math.round(L - 2 * m));
  for (let k = 0; k <= N; k++) {
    const t = m + ((L - 2 * m) * k) / N;
    out.push({ p: add(s.from, mul(d, t)), n: nOut, u: (2 * t) / L - 1 });
  }
  return out;
}

/** Fit one side (or a whole round curve) from its stations. */
function fitStations(
  G: Gradient,
  base: Omit<Station, "ridges">[],
  kind: SideFit["kind"],
  stated: Prim,
  pref: Pref,
  step: Step,
  search: number,
  edge: number | undefined,
  seed: number,
): SideFit {
  const st = collect(G, base, search);
  const basisName = kind === "line" ? "line" : kind === "arc" ? "arc" : kind;
  const basis = BASES[basisName];
  const raw = groupEdges(st, basis, seed, search);
  // merge duplicates (same place, same step) and order innermost first
  const groups = raw
    .map((g) => {
      const offs = st.map((s) => evalB(basis, g.coef, s.u));
      return {
        g,
        mid: offs.reduce((a, b) => a + b, 0) / Math.max(1, offs.length),
      };
    })
    .sort((a, b) => a.mid - b.mid);
  const merged: typeof groups = [];
  for (const x of groups) {
    const y = merged.find(
      (m) => m.g.sign === x.g.sign && Math.abs(m.mid - x.mid) < 1,
    );
    if (y) {
      if (x.g.seen > y.g.seen) Object.assign(y, x);
    } else merged.push(x);
  }
  const edges: EdgeGroup[] = merged.map(({ g, mid }) => ({
    mid,
    seen: g.seen,
    quality: g.quality,
    sign: g.sign,
    strength: g.strength,
    pts: st.map((s) => add(s.p, mul(s.n, evalB(basis, g.coef, s.u)))),
  }));
  const notSeen = (why: string): SideFit => ({
    kind,
    seen: false,
    prim: stated,
    groups: edges,
    took: 0,
    seenFrac: 0,
    median: 0,
    worst: 0,
    moved: 0,
    points: [],
    why,
  });
  if (!merged.length) return notSeen("no edge along the side");
  const okStep = (s: number) =>
    step === "any" || (step === "dark_inside" ? s > 0 : s < 0);
  let k = -1;
  if (edge !== undefined) {
    if (edge >= 1 && edge <= merged.length) k = edge - 1;
    else return notSeen(`edge ${edge} not found (${merged.length} found)`);
  } else {
    // an edge counts when it runs along most of the side, cleanly, about as well as the best one
    const cand = merged.filter((m) => okStep(m.g.sign));
    const topQ = Math.max(...cand.map((m) => m.g.quality), 0);
    const topS = Math.max(...cand.map((m) => m.g.seen), 0);
    const elig = merged
      .map((m, i) => ({ m, i }))
      .filter(
        (x) =>
          okStep(x.m.g.sign) &&
          x.m.g.seen >= Math.max(0.3, 0.75 * topS) &&
          x.m.g.quality >= 0.45 * topQ,
      );
    if (!elig.length)
      return notSeen(
        step !== "any"
          ? `no ${step.replace("_", " ")} edge seen along the side`
          : "edges seen on under 30 % of the side",
      );
    if (pref === "inner") k = elig[0].i;
    else if (pref === "outer") k = elig[elig.length - 1].i;
    else
      k = elig.reduce((b, x) =>
        Math.abs(x.m.mid) < Math.abs(b.m.mid) ? x : b,
      ).i;
  }
  const g = merged[k].g;
  const pts: Pt[] = [];
  for (const s of st) {
    const r = nearestRidge(s, evalB(basis, g.coef, s.u), g.sign, 1.0);
    if (r >= 0) pts.push(add(s.p, mul(s.n, s.ridges[r].d)));
  }
  const prim = pts.length >= 6 ? robustFit(kind, pts) : null;
  if (!prim) return notSeen("too few edge points");
  // the side's points: per station, the ridge of the taken step nearest the fitted side, within 1.5 px
  const near: Pt[] = [];
  const dist: number[] = [];
  let within1 = 0;
  for (const s of st) {
    let bd = 1.5;
    let bp: Pt | null = null;
    for (const r of s.ridges) {
      if (r.s !== g.sign) continue;
      const q = add(s.p, mul(s.n, r.d));
      const d = primDistance(prim, q);
      if (d <= bd) {
        bd = d;
        bp = q;
      }
    }
    if (bp) {
      near.push(bp);
      dist.push(bd);
      if (bd <= 1) within1++;
    }
  }
  const moved = merged[k].mid;
  return {
    kind,
    seen: true,
    prim,
    groups: edges,
    took: k + 1,
    seenFrac: st.length ? within1 / st.length : 0,
    median: median(dist),
    worst: dist.length ? Math.max(...dist) : 0,
    moved,
    points: near,
  };
}

// ---------------------------------------------------------------- corners

function intersect(a: Prim, c: Prim, near: Pt): Pt | null {
  const lines = (
    p: Prim & { kind: "line" },
    q: Prim & { kind: "line" },
  ): Pt | null => {
    const den = p.d[0] * q.d[1] - p.d[1] * q.d[0];
    if (Math.abs(den) < 1e-6) return null;
    const w = sub(q.p, p.p);
    const t = (w[0] * q.d[1] - w[1] * q.d[0]) / den;
    return add(p.p, mul(p.d, t));
  };
  const lineCircle = (
    p: Prim & { kind: "line" },
    c: { c: Pt; r: number },
  ): Pt[] => {
    const w = sub(p.p, c.c);
    const b2 = dot(w, p.d);
    const cc = dot(w, w) - c.r * c.r;
    const disc = b2 * b2 - cc;
    const foot = add(p.p, mul(p.d, -b2));
    if (disc < 0) return [foot];
    const s = Math.sqrt(disc);
    return [add(p.p, mul(p.d, -b2 + s)), add(p.p, mul(p.d, -b2 - s))];
  };
  const circles = (p: { c: Pt; r: number }, q: { c: Pt; r: number }): Pt[] => {
    const d = len(sub(q.c, p.c));
    const u = unit(sub(q.c, p.c));
    if (d < 1e-9) return [];
    const a = (p.r * p.r - q.r * q.r + d * d) / (2 * d);
    const h2 = p.r * p.r - a * a;
    const m = add(p.c, mul(u, a));
    if (h2 < 0) return [m];
    const h = Math.sqrt(h2);
    return [add(m, [-u[1] * h, u[0] * h]), add(m, [u[1] * h, -u[0] * h])];
  };
  let cand: Pt[] = [];
  if (a.kind === "line" && c.kind === "line") {
    const x = lines(a, c);
    cand = x ? [x] : [];
  } else if (a.kind === "line" && c.kind === "circle") cand = lineCircle(a, c);
  else if (a.kind === "circle" && c.kind === "line") cand = lineCircle(c, a);
  else if (a.kind === "circle" && c.kind === "circle") cand = circles(a, c);
  if (!cand.length) return null;
  return cand.reduce((b, x) => (len(sub(x, near)) < len(sub(b, near)) ? x : b));
}

function project(f: Prim, q: Pt): Pt {
  if (f.kind === "line") return add(f.p, mul(f.d, dot(sub(q, f.p), f.d)));
  if (f.kind === "circle") return add(f.c, mul(unit(sub(q, f.c)), f.r));
  return q;
}

type Fillet = { t1: Pt; t2: Pt; mid: Pt; c: Pt; r: number };

/** Round of radius r between line a (ending at V) and line b (starting at V). */
function fillet(V: Pt, a: Pt, b: Pt, r: number): Fillet | null {
  // a: unit direction from V back along the first side; b: unit direction along the second
  const cosA = Math.max(-1, Math.min(1, dot(a, b)));
  const alpha = Math.acos(cosA);
  if (alpha < 0.05 || alpha > Math.PI - 0.02) return null;
  const t = r / Math.tan(alpha / 2);
  const bis = unit(add(a, b));
  const cd = r / Math.sin(alpha / 2);
  return {
    t1: add(V, mul(a, t)),
    t2: add(V, mul(b, t)),
    c: add(V, mul(bis, cd)),
    mid: add(V, mul(bis, cd - r)),
    r,
  };
}

/** Mean signed edge strength along a path (normals to the outward side of orientation o). */
function pathStrength(G: Gradient, pts: Pt[], o: number, sign: number): number {
  let s = 0;
  let n = 0;
  for (let i = 1; i + 1 < pts.length; i++) {
    const nn = outward(pts[i - 1], pts[i + 1], o);
    const [gx, gy] = gradAt(G, pts[i][0], pts[i][1]);
    const v = sign * (gx * nn[0] + gy * nn[1]);
    s += v;
    n++;
  }
  return n ? s / n : 0;
}

function arcPts(f: Fillet, from: Pt, to: Pt): Pt[] {
  const seg = segsFromPx([
    [from[0], from[1], to[0], to[1], f.mid[0], f.mid[1]],
  ]);
  return sampleSegments(seg, 0.5);
}

function linePts(a: Pt, b: Pt): Pt[] {
  const L = len(sub(b, a));
  const N = Math.max(1, Math.round(L * 2));
  const out: Pt[] = [];
  for (let k = 0; k <= N; k++) out.push(add(a, mul(sub(b, a), k / N)));
  return out;
}

/** Radius of the round at corner V that lies best on the edge (0 = sharp). */
function fitRadius(
  G: Gradient,
  V: Pt,
  a: Pt,
  b: Pt,
  maxT: number,
  o: number,
  sign: number,
): number {
  const alpha = Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
  if (alpha < 0.05 || alpha > Math.PI - 0.02) return 0;
  const rmax = maxT * Math.tan(alpha / 2);
  const P1 = add(V, mul(a, maxT));
  const P2 = add(V, mul(b, maxT));
  let best = 0;
  let bs = pathStrength(
    G,
    linePts(P1, V).concat(linePts(V, P2).slice(1)),
    o,
    sign,
  );
  for (let r = 0.5; r <= rmax; r += 0.25) {
    const f = fillet(V, a, b, r);
    if (!f) continue;
    const path = linePts(P1, f.t1)
      .concat(arcPts(f, f.t1, f.t2).slice(1))
      .concat(linePts(f.t2, P2).slice(1));
    const s = pathStrength(G, path, o, sign);
    if (s > bs) {
      bs = s;
      best = r;
    }
  }
  return best;
}

// ---------------------------------------------------------------- the whole outline

function arcSegment(
  from: Pt,
  to: Pt,
  f: Prim & { kind: "circle" },
  hint: Pt,
): Segment {
  // the arc from `from` to `to` on the circle, on the side of `hint`
  const a0 = Math.atan2(from[1] - f.c[1], from[0] - f.c[0]);
  const a1 = Math.atan2(to[1] - f.c[1], to[0] - f.c[0]);
  const norm = (x: number) =>
    ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const ccw = norm(a1 - a0);
  const m1 = a0 + ccw / 2;
  const m2 = m1 + Math.PI;
  const p1: Pt = add(f.c, [f.r * Math.cos(m1), f.r * Math.sin(m1)]);
  const p2: Pt = add(f.c, [f.r * Math.cos(m2), f.r * Math.sin(m2)]);
  const mid = len(sub(p1, hint)) <= len(sub(p2, hint)) ? p1 : p2;
  return segsFromPx([[from[0], from[1], to[0], to[1], mid[0], mid[1]]])[0];
}

function lineSegment(from: Pt, to: Pt): Segment {
  return { kind: "line", from, to, first: 0, last: 0, median: 0, worst: 0 };
}

export type FitOptions = { seed?: number };

/** Fit a stated outline to the picture. */
export function fitStated(
  G: Gradient,
  S: Stated,
  opt: FitOptions = {},
): StatedFit {
  const seed = opt.seed ?? 7;
  if (S.kind !== "sides") return fitRound(G, S, seed);
  const corners0 = S.sides.map((s) => s.from);
  const o = orientation(corners0, S.closed);
  const n = S.sides.length;
  const sides: SideFit[] = S.sides.map((s, i) => {
    const rounded = (k: number) =>
      S.corners[k] !== undefined && S.corners[k] !== 0;
    const L = len(sub(s.to, s.from));
    const margin = Math.max(
      2,
      (rounded(i) || rounded((i + 1) % n) ? 0.2 : 0.1) * L,
    );
    const st = sideStations(s, o, margin);
    const stated = statedPrim(s);
    if (s.snap === false || (S.snap === false && s.snap !== true))
      return {
        kind: s.through ? "arc" : "line",
        seen: false,
        prim: stated,
        groups: [],
        took: 0,
        seenFrac: 0,
        median: 0,
        worst: 0,
        moved: 0,
        points: [],
        why: "kept where stated (snap off)",
        kept: true,
      };
    return fitStations(
      G,
      st,
      s.through ? "arc" : "line",
      stated,
      s.pref ?? S.pref,
      s.step ?? S.step,
      s.search ?? S.search,
      s.edge,
      seed + i * 101,
    );
  });
  // corners: crossing of neighbouring sides, near the stated corner
  const corners: CornerFit[] = [];
  const vtx: Pt[] = [];
  for (let i = 0; i < n + (S.closed ? 0 : 1); i++) {
    if (!S.closed && (i === 0 || i === n)) {
      const side = i === 0 ? sides[0] : sides[n - 1];
      const p = i === 0 ? S.sides[0].from : S.sides[n - 1].to;
      vtx.push(project(side.prim, p));
      continue;
    }
    const a = sides[(i - 1 + n) % n];
    const b = sides[i % n];
    const near = S.sides[i % n].from;
    let x = intersect(a.prim, b.prim, near);
    // an arc's crossing runs off quickly where two curves meet at a shallow angle: keep it near
    // the stated corner; two lines may cross further off (the round takes the corner)
    const lim =
      a.prim.kind === "line" && b.prim.kind === "line"
        ? 3 * Math.max(S.search, 6)
        : 6;
    if (!x || len(sub(x, near)) > lim) {
      const pa = project(a.prim, near);
      const pb = project(b.prim, near);
      x = mul(add(pa, pb), 0.5);
    }
    vtx.push(x);
  }
  // sides' start and end points, with rounds at corners
  const starts: Pt[] = [];
  const ends: Pt[] = [];
  for (let i = 0; i < n; i++) {
    starts.push(vtx[i]);
    ends.push(vtx[S.closed ? (i + 1) % n : i + 1]);
  }
  const rounds: (Fillet | null)[] = new Array(n + 1).fill(null);
  const cornerCount = S.closed ? n : n + 1;
  for (let i = 0; i < cornerCount; i++) {
    const V = vtx[i];
    let radius = 0;
    let fitted = false;
    const spec = S.corners[i] ?? 0;
    const inner = S.closed || (i > 0 && i < n);
    const a = sides[(i - 1 + n) % n];
    const b = sides[i % n];
    if (
      inner &&
      spec !== 0 &&
      a.prim.kind === "line" &&
      b.prim.kind === "line"
    ) {
      const prevStart = starts[(i - 1 + n) % n];
      const nextEnd = ends[i % n];
      const da = unit(sub(prevStart, V));
      const db = unit(sub(nextEnd, V));
      const maxT =
        0.45 * Math.min(len(sub(prevStart, V)), len(sub(nextEnd, V)));
      if (spec === "fit") {
        const sign = b.seen ? signOf(b) : a.seen ? signOf(a) : stepSign(S.step);
        radius = fitRadius(G, V, da, db, maxT, o, sign);
        fitted = true;
      } else {
        const alpha = Math.acos(Math.max(-1, Math.min(1, dot(da, db))));
        radius = Math.min(spec, maxT * Math.tan(alpha / 2));
      }
      if (radius > 0) {
        const f = fillet(V, da, db, radius);
        if (f) {
          rounds[i] = f;
          ends[(i - 1 + n) % n] = f.t1;
          starts[i % n] = f.t2;
        } else radius = 0;
      }
    }
    corners.push({ at: V, radius, fitted });
  }
  const segments: Segment[] = [];
  const segSide: number[] = [];
  for (let i = 0; i < n; i++) {
    const f = rounds[i];
    if (f && (S.closed || i > 0)) {
      segments.push(
        segsFromPx([
          [f.t1[0], f.t1[1], f.t2[0], f.t2[1], f.mid[0], f.mid[1]],
        ])[0],
      );
      segSide.push(-1);
    }
    const side = sides[i];
    const s = S.sides[i];
    if (side.prim.kind === "circle")
      segments.push(
        arcSegment(
          starts[i],
          ends[i],
          side.prim,
          s.through ?? mul(add(s.from, s.to), 0.5),
        ),
      );
    else segments.push(lineSegment(starts[i], ends[i]));
    segSide.push(i);
  }
  // a closed outline starts at side 0; its corner-0 round is the last segment
  if (S.closed && rounds[0]) {
    const first = segments.shift() as Segment;
    const fs = segSide.shift() as number;
    segments.push(first);
    segSide.push(fs);
  }
  return {
    sides,
    corners,
    segments,
    segSide,
    points: sides.flatMap((s) => s.points),
  };
}

function signOf(s: SideFit): number {
  const g = s.groups[s.took - 1];
  return g ? g.sign : 1;
}

function stepSign(step: Step): number {
  return step === "light_inside" ? -1 : 1;
}

/** Radius in px up to which a whole round snaps to its outermost edge (its rim) by default. */
const SMALL_ROUND = 8;

/** A whole circle or ellipse as one curve. */
function fitRound(G: Gradient, S: Stated, seed: number): StatedFit {
  const R = S.round as NonNullable<Stated["round"]>;
  const { centre, axes, angle } = R;
  const per = Math.PI * (axes[0] + axes[1]);
  const N = Math.max(24, Math.round(per));
  const base: Omit<Station, "ridges">[] = [];
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  for (let k = 0; k < N; k++) {
    const t = (k / N) * 2 * Math.PI;
    const p = onEllipse(centre, axes, angle, t);
    const nx = Math.cos(t) / axes[0];
    const ny = Math.sin(t) / axes[1];
    const nn = unit([nx * ca - ny * sa, nx * sa + ny * ca]);
    base.push({ p, n: nn, u: t });
  }
  const kind = S.kind === "circle" ? "circle" : "ellipse";
  const stated: Prim =
    kind === "circle"
      ? { kind: "circle", c: centre, r: (axes[0] + axes[1]) / 2 }
      : { kind: "ellipse", c: centre, axes, angle };
  const keep = S.snap === false || S.sides[0]?.snap === false;
  // a small round (a pin, a screw head) has a highlight or a slot inside its rim: the rim is the
  // outermost edge, so "nearest" means the outer one below this size
  const small = Math.max(axes[0], axes[1]) <= SMALL_ROUND;
  const side: SideFit = keep
    ? {
        kind,
        seen: false,
        prim: stated,
        groups: [],
        took: 0,
        seenFrac: 0,
        median: 0,
        worst: 0,
        moved: 0,
        points: [],
        why: "kept where stated (snap off)",
        kept: true,
      }
    : fitStations(
        G,
        base,
        kind,
        stated,
        small && S.pref === "nearest" ? "outer" : S.pref,
        S.step,
        S.search,
        S.sides[0]?.edge,
        seed,
      );
  const p = side.prim;
  const segments =
    p.kind === "circle"
      ? shapeSegments({
          shape: "circle",
          centre: p.c,
          radius: p.r,
          worst: 0,
          rms: 0,
        })
      : p.kind === "ellipse"
        ? shapeSegments({
            shape: "ellipse",
            centre: p.c,
            axes: p.axes,
            angle: (p.angle * 180) / Math.PI,
            worst: 0,
            rms: 0,
          })
        : [];
  return {
    sides: [side],
    corners: [],
    segments,
    segSide: segments.map(() => 0),
    points: side.points,
  };
}

// ---------------------------------------------------------------- whole shapes and offsets

export type WholeShape = {
  shape:
    | "rect"
    | "roundrect"
    | "circle"
    | "ellipse"
    | "slot"
    | "polygon"
    | "regular";
  centre: Pt;
  /** [w, h] px (circle: diameter; polygon: across corners). */
  size: [number, number];
  /** Degrees, clockwise on screen. */
  angle?: number;
  sides?: number;
  corner?: CornerSpec;
};

/** A whole shape roughly placed, as stated sides. */
export function statedFromShape(
  w: WholeShape,
  common: { pref: Pref; step: Step; search: number },
): Stated {
  const th = ((w.angle ?? 0) * Math.PI) / 180;
  const rot = (p: Pt): Pt => [
    w.centre[0] + p[0] * Math.cos(th) - p[1] * Math.sin(th),
    w.centre[1] + p[0] * Math.sin(th) + p[1] * Math.cos(th),
  ];
  const [W, H] = w.size;
  if (w.shape === "circle" || w.shape === "ellipse") {
    const axes: [number, number] =
      w.shape === "circle" ? [W / 2, W / 2] : [W / 2, H / 2];
    return {
      closed: true,
      kind: w.shape,
      sides: [{ from: w.centre, to: w.centre }],
      corners: [],
      round: { centre: w.centre, axes, angle: th },
      ...common,
    };
  }
  const poly = (pts: Pt[], corner: CornerSpec): Stated => ({
    closed: true,
    kind: "sides",
    sides: pts.map((p, i) => ({ from: p, to: pts[(i + 1) % pts.length] })),
    corners: pts.map(() => corner),
    ...common,
  });
  if (w.shape === "rect" || w.shape === "roundrect") {
    const pts: Pt[] = [
      [-W / 2, -H / 2],
      [W / 2, -H / 2],
      [W / 2, H / 2],
      [-W / 2, H / 2],
    ].map((p) => rot(p as Pt));
    return poly(pts, w.corner ?? (w.shape === "roundrect" ? "fit" : 0));
  }
  if (w.shape === "slot") {
    const r = H / 2;
    const a = W / 2 - r;
    const pts: Pt[] = [rot([-a, -r]), rot([a, -r]), rot([a, r]), rot([-a, r])];
    return {
      closed: true,
      kind: "sides",
      sides: [
        { from: pts[0], to: pts[1] },
        { from: pts[1], to: pts[2], through: rot([a + r, 0]) },
        { from: pts[2], to: pts[3] },
        { from: pts[3], to: pts[0], through: rot([-a - r, 0]) },
      ],
      corners: [0, 0, 0, 0],
      ...common,
    };
  }
  const n = Math.max(3, Math.round(w.sides ?? 6));
  const pts: Pt[] = [];
  // a level side on top at angle 0
  for (let k = 0; k < n; k++) {
    const a = -Math.PI / 2 - Math.PI / n + (k * 2 * Math.PI) / n;
    pts.push(rot([(W / 2) * Math.cos(a), (H / 2) * Math.sin(a)]));
  }
  return poly(pts, w.corner ?? 0);
}

/** The fitted outline grown outward by w px (negative: inward), as a stated outline with fixed sides. */
export function offsetFit(S: Stated, F: StatedFit, w: number): StatedFit {
  const o =
    S.kind === "sides"
      ? orientation(
          S.sides.map((s) => s.from),
          S.closed,
        )
      : 1;
  if (S.kind !== "sides") {
    const q = F.sides[0].prim;
    const p: Prim =
      q.kind === "circle"
        ? { kind: "circle", c: q.c, r: Math.max(0.5, q.r + w) }
        : q.kind === "ellipse"
          ? {
              kind: "ellipse",
              c: q.c,
              axes: [q.axes[0] + w, q.axes[1] + w],
              angle: q.angle,
            }
          : q;
    const segments =
      p.kind === "circle"
        ? shapeSegments({
            shape: "circle",
            centre: p.c,
            radius: p.r,
            worst: 0,
            rms: 0,
          })
        : p.kind === "ellipse"
          ? shapeSegments({
              shape: "ellipse",
              centre: p.c,
              axes: p.axes,
              angle: (p.angle * 180) / Math.PI,
              worst: 0,
              rms: 0,
            })
          : [];
    return {
      ...F,
      sides: [{ ...F.sides[0], prim: p }],
      segments,
      segSide: segments.map(() => 0),
      points: [],
    };
  }
  // offset each segment: lines move along their outward normal, arcs change radius
  const segs = F.segments.map((s) => {
    if (s.kind === "line") {
      const nn = outward(s.from, s.to, o);
      return {
        kind: "line" as const,
        p: add(s.from, mul(nn, w)),
        d: unit(sub(s.to, s.from)),
      };
    }
    const mid = sampleSegments([s], 0.5);
    const m = mid[mid.length >> 1];
    const nn = outward(
      mid[Math.max(0, (mid.length >> 1) - 1)],
      mid[Math.min(mid.length - 1, (mid.length >> 1) + 1)],
      o,
    );
    const radial = unit(sub(m, s.center));
    const sg = dot(radial, nn) >= 0 ? 1 : -1;
    return {
      kind: "circle" as const,
      c: s.center,
      r: Math.max(0.25, s.radius + sg * w),
    };
  });
  // corners between consecutive offset segments
  const N = segs.length;
  const pts: Pt[] = [];
  for (let k = 0; k < N + (S.closed ? 0 : 1); k++) {
    if (!S.closed && k === 0) {
      pts.push(project(segs[0] as Prim, F.segments[0].from));
      continue;
    }
    if (!S.closed && k === N) {
      pts.push(project(segs[N - 1] as Prim, F.segments[N - 1].to));
      continue;
    }
    const a = segs[(k - 1 + N) % N] as Prim;
    const b = segs[k % N] as Prim;
    const near = F.segments[k % N].from;
    const nearMoved = project(b, near);
    const x = intersect(a, b, nearMoved);
    pts.push(
      x && len(sub(x, nearMoved)) < Math.abs(w) * 4 + 3
        ? x
        : mul(add(project(a, near), nearMoved), 0.5),
    );
  }
  const segments: Segment[] = [];
  for (let k = 0; k < N; k++) {
    const from = pts[k];
    const to = pts[S.closed ? (k + 1) % N : k + 1];
    const p = segs[k];
    if (p.kind === "line") segments.push(lineSegment(from, to));
    else {
      const old = F.segments[k];
      const om = sampleSegments([old], 0.5);
      const hint = om[om.length >> 1];
      segments.push(
        arcSegment(from, to, p, add(p.c, mul(unit(sub(hint, p.c)), p.r))),
      );
    }
  }
  return { ...F, segments, segSide: F.segSide.slice(), points: [] };
}

/**
 * The stated outline grown by w px from a fitted one: each side moved along its outward normal,
 * corners where the moved sides meet. For fitting each side again near the grown place.
 */
export function grownStated(
  S: Stated,
  F: StatedFit,
  w: number,
  search: number,
): Stated {
  if (S.kind !== "sides") {
    const p = F.sides[0].prim;
    const round =
      p.kind === "circle"
        ? {
            centre: p.c,
            axes: [p.r + w, p.r + w] as [number, number],
            angle: 0,
          }
        : p.kind === "ellipse"
          ? {
              centre: p.c,
              axes: [p.axes[0] + w, p.axes[1] + w] as [number, number],
              angle: p.angle,
            }
          : (S.round as NonNullable<Stated["round"]>);
    return {
      ...S,
      round,
      pref: "nearest",
      search,
      sides: S.sides.map((s) => ({ ...s })),
    };
  }
  const o = orientation(
    S.sides.map((s) => s.from),
    S.closed,
  );
  const n = S.sides.length;
  const moved: Prim[] = F.sides.map((sd, i) => {
    const s = S.sides[i];
    const p = sd.prim;
    if (p.kind === "line") {
      const nn = outward(s.from, s.to, o);
      return { kind: "line", p: add(p.p, mul(nn, w)), d: p.d };
    }
    if (p.kind === "circle") {
      const mid = s.through ?? mul(add(s.from, s.to), 0.5);
      const nn = outward(s.from, s.to, o);
      const sg = dot(unit(sub(mid, p.c)), nn) >= 0 ? 1 : -1;
      return { kind: "circle", c: p.c, r: Math.max(0.5, p.r + sg * w) };
    }
    return p;
  });
  const vtx: Pt[] = [];
  for (let i = 0; i < n + (S.closed ? 0 : 1); i++) {
    if (!S.closed && (i === 0 || i === n)) {
      const k = i === 0 ? 0 : n - 1;
      const at =
        i === 0
          ? (F.corners[0]?.at ?? S.sides[0].from)
          : (F.corners[n]?.at ?? S.sides[n - 1].to);
      vtx.push(project(moved[k], at));
      continue;
    }
    const a = moved[(i - 1 + n) % n];
    const b = moved[i % n];
    const V = F.corners[i]?.at ?? S.sides[i % n].from;
    const x = intersect(a, b, V);
    vtx.push(
      x && len(sub(x, V)) < 4 * Math.abs(w) + 6
        ? x
        : mul(add(project(a, V), project(b, V)), 0.5),
    );
  }
  const sides: SideSpec[] = S.sides.map((s, i) => {
    const from = vtx[i];
    const to = vtx[S.closed ? (i + 1) % n : i + 1];
    const out: SideSpec = { from, to };
    const p = moved[i];
    if (s.through && p.kind === "circle") {
      const hint = s.through;
      out.through = add(p.c, mul(unit(sub(hint, p.c)), p.r));
    }
    return out;
  });
  return { ...S, sides, pref: "nearest", search };
}

/** Width of a parallel outline: peaks of mean edge strength along the grown outline. */
export function fitOffset(
  G: Gradient,
  S: Stated,
  F: StatedFit,
  search: number,
  step: Step,
): { widths: { w: number; strength: number }[] } {
  const o =
    S.kind === "sides"
      ? orientation(
          S.sides.map((s) => s.from),
          S.closed,
        )
      : 1;
  const score: { w: number; s: number }[] = [];
  for (let w = -search; w <= search + 1e-9; w += STEP) {
    if (Math.abs(w) < 1) continue;
    const g = offsetFit(S, F, w);
    const pts = sampleSegments(g.segments, 0.5);
    let s = 0;
    let n = 0;
    for (let i = 1; i + 1 < pts.length; i++) {
      const nn = outward(pts[i - 1], pts[i + 1], o);
      if (!Number.isFinite(nn[0])) continue;
      const [gx, gy] = gradAt(G, pts[i][0], pts[i][1]);
      const v = gx * nn[0] + gy * nn[1];
      s += step === "any" ? Math.abs(v) : step === "dark_inside" ? v : -v;
      n++;
    }
    score.push({ w, s: n ? s / n : 0 });
  }
  const peaks: { w: number; strength: number }[] = [];
  const top = Math.max(...score.map((x) => x.s), 0);
  for (let i = 1; i + 1 < score.length; i++) {
    const x = score[i];
    if (x.s < 0.35 * top || x.s < 1) continue;
    if (x.s < score[i - 1].s || x.s <= score[i + 1].s) continue;
    // sub-step: parabola through the three
    const l = score[i - 1].s;
    const r = score[i + 1].s;
    const den = l - 2 * x.s + r;
    const off = den < 0 ? (0.5 * (l - r)) / den : 0;
    const wp = x.w + off * STEP;
    if (Math.abs(wp) >= 1) peaks.push({ w: wp, strength: x.s });
  }
  return { widths: peaks };
}
