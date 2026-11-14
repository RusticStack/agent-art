// The form measure: per stated region of a model, the picture against the model for what the
// outline medians do not see. A region is a box in metres (span x, length z, height y) or a body
// by name. In each flat view the picture gives a section of (front and back: across the span; left
// and right: along the length), the picture's outline and the model's silhouette are drawn into one
// grid in metres and read the same way:
// - top flat: the share of the top line within a band of its highest point;
// - shoulder: where the outline turns from the top to the outboard side (span, metres) and how
//   sharply (degrees of turn over a stated arc length);
// - side slope: the outboard side's lean from vertical, degrees (+: wider at the top);
// - belly: the lowest point, y metres.
// No picture outline shows crumple, so the model alone gets a roughness over the region: the
// area-weighted mean angle between each facet's normal and a smooth (quadric) fit of the skin
// round it; a facet that lies in a flat panel filling a good share of its neighbourhood counts as
// on it, so long clean panels score low and a crumpled or noisy skin high.
// One reply table, a few lines per region, and one line naming the worst region and term.
// Axes: metres, Y up, the asset faces +Z, its left is +X.
import type { RegionMesh } from "../kernel/mesh/types.ts";
import type { References } from "../ref/refset.ts";
import { maskLoops } from "../ref/maskborder.ts";
import {
  findOutline,
  largestOutline,
  outlinePoints,
  viewFrame,
  type ViewFrame,
} from "../ref/views.ts";
import { trianglesNamed } from "./outlines.ts";
import {
  fillPolygon,
  fillTriangles,
  type Grid,
  type P2,
  type V3,
} from "./project.ts";

/** A region of the model, stated in metres or by body name. */
export type FormRegion = {
  name: string;
  /** Span from, to (x, metres). Both at or over 0: the craft's left side (+x); both under 0: its right. */
  span?: [number, number];
  /** Length from, to (z, metres). */
  length?: [number, number];
  /** Height from, to (y, metres): only this band of the sections is read. */
  height?: [number, number];
  /** A body (op id or region name): its triangles; its box when span or length is not given. */
  body?: string | string[];
  /** Outline per view (default: the largest closed outline on that view's picture). */
  outlines?: Partial<Record<"front" | "back" | "left" | "right", string>>;
};

export type FormOptions = {
  /** Band under the top line that counts as flat, metres (default 3 % of the region's height). */
  band?: number;
  /** Arc length the shoulder's turn is measured over, metres (default 25 % of the smaller of width and height, 0.08 to 0.4). */
  arc?: number;
  /** Radius of the smooth fit for roughness, metres (default 20 % of the region's smallest side, 0.1 to 0.4). */
  radius?: number;
  /** Grid cell, metres (default the region's smaller side / 150, 5 mm to 2 cm). */
  cell?: number;
  origin_px?: P2 | Record<string, P2>;
};

/** What one outline says over a region, in one view. */
export type FormTerms = {
  /** Share of the top line within `band` of its highest point (0..1). */
  flat: number | null;
  /** Shoulder: span (front/back) in metres and the turn in degrees over `arc`. */
  shoulder: { at: number; y: number; turn: number } | null;
  /** Outboard side's lean from vertical, degrees (+: wider at the top). */
  slope: number | null;
  /** Lowest point, y metres. */
  belly: number | null;
  /** Highest point, y metres. */
  top: number | null;
};

export type FormView = {
  view: string;
  picture: string;
  outline: string;
  /** "section" (front, back: across the span) or "profile" (left, right: along the length). */
  kind: "section" | "profile";
  pic: FormTerms;
  model: FormTerms;
};

export type FormRow = {
  name: string;
  box: { x: [number, number]; y: [number, number]; z: [number, number] };
  triangles: number;
  band: number;
  arc: number;
  views: FormView[];
  roughness: {
    deg: number;
    over10: number;
    radius: number;
    facets: number;
  } | null;
  /** Each term's score: 1 is a clear difference. */
  scores: { term: string; view: string; score: number; text: string }[];
  worst: { term: string; view: string; score: number; text: string } | null;
  lines: string[];
};

export class FormError extends Error {
  readonly retry: string;
  constructor(message: string, retry: string) {
    super(`${message} Fix: ${retry}`);
    this.name = "FormError";
    this.retry = retry;
  }
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r2 = (v: number) => Math.round(v * 100) / 100;
const r0 = (v: number) => Math.round(v);
const pc = (v: number) => Math.round(v * 100);
const DEG = 180 / Math.PI;

/** Triangle centroid, unit normal and area. */
function facet(
  P: Float64Array,
  T: Uint32Array,
  t: number,
): { c: V3; n: V3; a: number } {
  const i = T[t * 3] * 3;
  const j = T[t * 3 + 1] * 3;
  const k = T[t * 3 + 2] * 3;
  const ux = P[j] - P[i];
  const uy = P[j + 1] - P[i + 1];
  const uz = P[j + 2] - P[i + 2];
  const vx = P[k] - P[i];
  const vy = P[k + 1] - P[i + 1];
  const vz = P[k + 2] - P[i + 2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz);
  return {
    c: [
      (P[i] + P[j] + P[k]) / 3,
      (P[i + 1] + P[j + 1] + P[k + 1]) / 3,
      (P[i + 2] + P[j + 2] + P[k + 2]) / 3,
    ],
    n: l > 0 ? [nx / l, ny / l, nz / l] : [0, 0, 0],
    a: l / 2,
  };
}

/** The region's box and the model triangles it takes (all, or the named body's). */
export function regionOf(
  mesh: RegionMesh,
  r: FormRegion,
): {
  box: { x: [number, number]; y: [number, number]; z: [number, number] };
  tris: number[];
  /** The body's triangles when a body is named, else null (all triangles). */
  bodyTris: number[] | null;
} {
  const names = r.body === undefined ? undefined : [r.body].flat();
  const bodyTris = names ? trianglesNamed(mesh, names) : null;
  if (bodyTris && !bodyTris.length)
    throw new FormError(
      `region ${r.name}: no model region matches body ${JSON.stringify(r.body)}.`,
      `give an op id or region name of the model (${[...new Set(mesh.regions.map((x) => x.op))].slice(0, 8).join(", ")}), or a box: { "name": "${r.name}", "span": [x0, x1], "length": [z0, z1] }`,
    );
  if (!r.span && !r.length && !bodyTris)
    throw new FormError(
      `region ${r.name} has no place.`,
      `{ "name": "${r.name}", "span": [x0, x1], "length": [z0, z1] } in metres, or { "name": "${r.name}", "body": "<body>" }`,
    );
  const P = mesh.positions;
  const T = mesh.triangles;
  const pool = bodyTris ?? trianglesNamed(mesh);
  // a body's box: its +x copy when it has one (a mirrored body is measured on the craft's left)
  let lo: V3 = [Infinity, Infinity, Infinity];
  let hi: V3 = [-Infinity, -Infinity, -Infinity];
  if (bodyTris) {
    const left = bodyTris.filter(
      (t) => P[T[t * 3] * 3] + P[T[t * 3 + 1] * 3] + P[T[t * 3 + 2] * 3] > 0.03,
    );
    const use = left.length >= bodyTris.length * 0.25 ? left : bodyTris;
    for (const t of use)
      for (let k = 0; k < 3; k++) {
        const v = T[t * 3 + k] * 3;
        for (let a = 0; a < 3; a++) {
          lo[a] = Math.min(lo[a], P[v + a]);
          hi[a] = Math.max(hi[a], P[v + a]);
        }
      }
    if (use === left) lo[0] = Math.max(0, lo[0]);
  } else {
    lo = [-Infinity, -Infinity, -Infinity];
    hi = [Infinity, Infinity, Infinity];
  }
  const ord = (v: [number, number]): [number, number] =>
    v[0] <= v[1] ? [v[0], v[1]] : [v[1], v[0]];
  const box = {
    x: r.span ? ord(r.span) : ([lo[0], hi[0]] as [number, number]),
    y: r.height ? ord(r.height) : ([lo[1], hi[1]] as [number, number]),
    z: r.length ? ord(r.length) : ([lo[2], hi[2]] as [number, number]),
  };
  // unbounded sides (no body, no stated range) take the model's extent
  let mlo: V3 = [Infinity, Infinity, Infinity];
  let mhi: V3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3)
    for (let a = 0; a < 3; a++) {
      mlo[a] = Math.min(mlo[a], P[i + a]);
      mhi[a] = Math.max(mhi[a], P[i + a]);
    }
  if (!Number.isFinite(mlo[0])) ((mlo = [0, 0, 0]), (mhi = [0, 0, 0]));
  const keys = ["x", "y", "z"] as const;
  keys.forEach((k, a) => {
    if (!Number.isFinite(box[k][0])) box[k][0] = mlo[a];
    if (!Number.isFinite(box[k][1])) box[k][1] = mhi[a];
  });
  // a span on one side; the mirror copy's triangles count too (|x|) when the span is all >= 0
  const mirror = box.x[0] >= 0;
  const tris = pool.filter((t) => {
    const f = facet(P, T, t);
    const x = mirror ? Math.abs(f.c[0]) : f.c[0];
    return (
      x >= box.x[0] &&
      x <= box.x[1] &&
      f.c[1] >= box.y[0] &&
      f.c[1] <= box.y[1] &&
      f.c[2] >= box.z[0] &&
      f.c[2] <= box.z[1]
    );
  });
  return { box, tris, bodyTris };
}

/** Dominant world axis of a direction, with its sign. */
function axisOf(d: V3): { i: number; s: number } {
  let i = 0;
  for (let a = 1; a < 3; a++) if (Math.abs(d[a]) > Math.abs(d[i])) i = a;
  return { i, s: d[i] < 0 ? -1 : 1 };
}

/** A frame's plane coordinates as world axis values: [along the horizontal axis, along the up axis]. */
export function viewAxes(f: ViewFrame): {
  h: { i: number; s: number };
  v: { i: number; s: number };
  names: [string, string];
  fromPx: (p: P2) => P2;
  toPx: (q: P2) => P2;
  ofWorld: (p: V3) => P2;
} {
  const h = axisOf(f.right);
  const v = axisOf(f.up);
  const N = ["x", "y", "z"];
  return {
    h,
    v,
    names: [N[h.i], N[v.i]],
    fromPx: (p) => [
      h.s * (p[0] - f.origin[0]) * f.mpp,
      v.s * -(p[1] - f.origin[1]) * f.mpp,
    ],
    toPx: (q) => [
      f.origin[0] + (h.s * q[0]) / f.mpp,
      f.origin[1] - (v.s * q[1]) / f.mpp,
    ],
    ofWorld: (p) => {
      const q = f.plane(p);
      return [h.s * q[0], v.s * q[1]];
    },
  };
}

type Raster = { g: Grid; m: Uint8Array };

/** What one raster (picture or model, same grid) says over [lo, hi] along the horizontal axis. */
function readTerms(
  ras: Raster,
  lo: number,
  hi: number,
  yb: [number, number],
  kind: "section" | "profile",
  out: number,
  arc: number,
  band: number | null,
): FormTerms & { H: number } {
  const { g, m } = ras;
  const cell = 1 / g.k;
  const A = (i: number) => g.x0 + (i + 0.5) * cell;
  const B = (j: number) => g.y0 + (j + 0.5) * cell;
  const jOf = (y: number) => Math.floor((y - g.y0) * g.k);
  const j0 = Math.max(0, jOf(yb[0]));
  const j1 = Math.min(g.h - 1, jOf(yb[1]));
  const tops: number[] = [];
  const bots: number[] = [];
  for (let i = 0; i < g.w; i++) {
    const a = A(i);
    if (a < lo || a > hi) continue;
    let t = -1;
    let b = -1;
    for (let j = j0; j <= j1; j++)
      if (m[j * g.w + i]) {
        if (b < 0) b = j;
        t = j;
      }
    if (t < 0) continue;
    tops.push(B(t) + cell / 2);
    bots.push(B(b) - cell / 2);
  }
  const none = {
    flat: null,
    shoulder: null,
    slope: null,
    belly: null,
    top: null,
    H: 0,
  };
  if (tops.length < 3) return none;
  const maxT = Math.max(...tops);
  const minB = Math.min(...bots);
  const H = maxT - minB;
  const bd = band ?? Math.max(2 * cell, 0.03 * H);
  const flat = tops.filter((t) => t >= maxT - bd).length / tops.length;
  const res: FormTerms & { H: number } = {
    flat,
    shoulder: null,
    slope: null,
    belly: minB,
    top: maxT,
    H,
  };
  if (kind === "profile") return res;
  // the shoulder: on the outline's loops, upper half, normal pointing up and outboard
  const mid = (maxT + minB) / 2;
  const loops = maskLoops(
    { width: g.w, height: g.h, a: m.map((v) => (v ? 255 : 0)) },
    4,
  );
  const wide = hi - lo;
  const inside = (p: P2) => {
    const i = Math.floor((p[0] - g.x0) * g.k);
    const j = Math.floor((p[1] - g.y0) * g.k);
    return i >= 0 && j >= 0 && i < g.w && j < g.h && m[j * g.w + i] === 1;
  };
  let best: { at: number; y: number; turn: number } | null = null;
  const cand: [number, number, number][] = [];
  for (const L of loops) {
    // the loop in metres, resampled every cell along its length
    const raw = L.pts.map(
      (p) => [g.x0 + p[0] * cell, g.y0 + p[1] * cell] as P2,
    );
    const pts: P2[] = [];
    for (let k = 0; k < raw.length; k++) {
      const a = raw[k];
      const b = raw[(k + 1) % raw.length];
      const n = Math.max(
        1,
        Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / cell),
      );
      for (let s = 0; s < n; s++)
        pts.push([
          a[0] + ((b[0] - a[0]) * s) / n,
          a[1] + ((b[1] - a[1]) * s) / n,
        ]);
    }
    const n = pts.length;
    if (n < 8) continue;
    const half = Math.max(2, Math.round(arc / 2 / cell));
    if (2 * half >= n) continue;
    for (let k = 0; k < n; k++) {
      const p = pts[k];
      if (p[1] < mid || p[1] > yb[1]) continue;
      // within the region, and the outboard margin where a side beyond the span still counts
      const rel = out > 0 ? p[0] - lo : hi - p[0];
      if (rel < 0 || rel > wide * 1.25) continue;
      // keep off the grid's border
      if (
        p[0] < g.x0 + 3 * cell ||
        p[0] > g.x0 + (g.w - 3) * cell ||
        p[1] < g.y0 + 3 * cell ||
        p[1] > g.y0 + (g.h - 3) * cell
      )
        continue;
      const pb = pts[(k - half + n) % n];
      const pf = pts[(k + half) % n];
      const a1 = Math.atan2(p[1] - pb[1], p[0] - pb[0]);
      const a2 = Math.atan2(pf[1] - p[1], pf[0] - p[0]);
      let turn = a2 - a1;
      while (turn > Math.PI) turn -= 2 * Math.PI;
      while (turn < -Math.PI) turn += 2 * Math.PI;
      const dx = pf[0] - pb[0];
      const dy = pf[1] - pb[1];
      const dl = Math.hypot(dx, dy) || 1;
      let nx = -dy / dl;
      let ny = dx / dl;
      if (inside([p[0] + nx * 3 * cell, p[1] + ny * 3 * cell]))
        ((nx = -nx), (ny = -ny));
      if (inside([p[0] + nx * 3 * cell, p[1] + ny * 3 * cell])) continue;
      // a convex turn only (the outline bends away from the outside)
      const conv = inside([p[0] - nx * 2 * cell, p[1] - ny * 2 * cell]);
      if (!conv) continue;
      const phi = Math.atan2(out * nx, ny) * DEG;
      if (phi < 10 || phi > 80) continue;
      const tdeg = Math.abs(turn) * DEG;
      cand.push([p[0], p[1], tdeg]);
      if (!best || tdeg > best.turn) best = { at: p[0], y: p[1], turn: tdeg };
    }
  }
  // the place: where the outline turns, weighted by the turn (a round corner's middle, a hard
  // corner itself); the sharpness: the most turn over the arc
  if (best && cand.length) {
    let sw = 0;
    let sx = 0;
    let sy = 0;
    for (const [x, y, t] of cand) {
      const w = t * t;
      sw += w;
      sx += w * x;
      sy += w * y;
    }
    if (sw > 0) best = { at: sx / sw, y: sy / sw, turn: best.turn };
  }
  res.shoulder = best;
  // the outboard side: per row in the middle of the height, the last filled cell walking out
  const ic = Math.floor(((lo + hi) / 2 - g.x0) * g.k);
  const xs: number[] = [];
  const ys: number[] = [];
  const ja = Math.max(j0, jOf(minB + 0.3 * H));
  const jb = Math.min(j1, jOf(minB + 0.7 * H));
  for (let j = ja; j <= jb; j++) {
    if (ic < 0 || ic >= g.w || !m[j * g.w + ic]) continue;
    let i = ic;
    while (i + out >= 0 && i + out < g.w && m[j * g.w + i + out]) i += out;
    if (i + out < 0 || i + out >= g.w) continue;
    xs.push(A(i) + (out * cell) / 2);
    ys.push(B(j));
  }
  if (xs.length >= 5) {
    const my = ys.reduce((s, v) => s + v, 0) / ys.length;
    const mx = xs.reduce((s, v) => s + v, 0) / xs.length;
    let sxy = 0;
    let syy = 0;
    for (let k = 0; k < xs.length; k++) {
      sxy += (ys[k] - my) * (xs[k] - mx);
      syy += (ys[k] - my) ** 2;
    }
    if (syy > 0) res.slope = Math.atan((out * sxy) / syy) * DEG;
  }
  return res;
}

/** Solve a small symmetric system (Gaussian elimination with pivoting); null when singular. */
function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++)
      if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-14) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      if (f === 0) continue;
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

/**
 * Roughness of the skin over `tris`: per facet the angle between its normal and the normal of a
 * quadric fitted to the facet centres within `radius` (same side of the skin only); a facet in a
 * flat panel that fills at least 30 % of its neighbourhood's area counts as on it. Area-weighted
 * mean in degrees, and the share of the area over 10 degrees.
 */
export function roughness(
  mesh: RegionMesh,
  tris: number[],
  pool: number[],
  radius: number,
): { deg: number; over10: number; facets: number } | null {
  if (!tris.length) return null;
  const P = mesh.positions;
  const T = mesh.triangles;
  const all = new Map<number, { c: V3; n: V3; a: number }>();
  for (const t of pool) all.set(t, facet(P, T, t));
  for (const t of tris) if (!all.has(t)) all.set(t, facet(P, T, t));
  const key = (c: V3) =>
    `${Math.floor(c[0] / radius)},${Math.floor(c[1] / radius)},${Math.floor(c[2] / radius)}`;
  const hash = new Map<string, number[]>();
  for (const [t, f] of all) {
    if (!(f.a > 0)) continue;
    const k = key(f.c);
    const l = hash.get(k);
    if (l) l.push(t);
    else hash.set(k, [t]);
  }
  const R2 = radius * radius;
  const devs: { d: number; a: number }[] = [];
  for (const t of tris) {
    const f = all.get(t)!;
    if (!(f.a > 0)) continue;
    const cx = Math.floor(f.c[0] / radius);
    const cy = Math.floor(f.c[1] / radius);
    const cz = Math.floor(f.c[2] / radius);
    const near: { c: V3; n: V3; a: number }[] = [];
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++)
          for (const u of hash.get(`${cx + dx},${cy + dy},${cz + dz}`) ?? []) {
            const g = all.get(u)!;
            const ex = g.c[0] - f.c[0];
            const ey = g.c[1] - f.c[1];
            const ez = g.c[2] - f.c[2];
            if (ex * ex + ey * ey + ez * ez > R2) continue;
            if (g.n[0] * f.n[0] + g.n[1] * f.n[1] + g.n[2] * f.n[2] < 0.5)
              continue;
            near.push(g);
          }
    // a flat panel: neighbours in the facet's own plane
    let total = 0;
    let panel = 0;
    const N: V3 = [0, 0, 0];
    for (const g of near) {
      total += g.a;
      for (let a = 0; a < 3; a++) N[a] += g.n[a] * g.a;
      const cos = g.n[0] * f.n[0] + g.n[1] * f.n[1] + g.n[2] * f.n[2];
      const off =
        (g.c[0] - f.c[0]) * f.n[0] +
        (g.c[1] - f.c[1]) * f.n[1] +
        (g.c[2] - f.c[2]) * f.n[2];
      if (cos > Math.cos(1.5 / DEG) && Math.abs(off) < 0.002 + 0.01 * radius)
        panel += g.a;
    }
    if (total > 0 && panel / total >= 0.3) {
      devs.push({ d: 0, a: f.a });
      continue;
    }
    const nl = Math.hypot(N[0], N[1], N[2]);
    if (!(nl > 0) || near.length < 3) continue;
    const n0: V3 = [N[0] / nl, N[1] / nl, N[2] / nl];
    const tmp: V3 = Math.abs(n0[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
    const e1: V3 = [
      tmp[1] * n0[2] - tmp[2] * n0[1],
      tmp[2] * n0[0] - tmp[0] * n0[2],
      tmp[0] * n0[1] - tmp[1] * n0[0],
    ];
    const l1 = Math.hypot(...e1);
    for (let a = 0; a < 3; a++) e1[a] /= l1;
    const e2: V3 = [
      n0[1] * e1[2] - n0[2] * e1[1],
      n0[2] * e1[0] - n0[0] * e1[2],
      n0[0] * e1[1] - n0[1] * e1[0],
    ];
    const quad = near.length >= 9;
    const nb = quad ? 6 : 3;
    const A: number[][] = Array.from({ length: nb }, () =>
      new Array(nb).fill(0),
    );
    const b: number[] = new Array(nb).fill(0);
    for (const g of near) {
      const d: V3 = [g.c[0] - f.c[0], g.c[1] - f.c[1], g.c[2] - f.c[2]];
      const u = (d[0] * e1[0] + d[1] * e1[1] + d[2] * e1[2]) / radius;
      const v = (d[0] * e2[0] + d[1] * e2[1] + d[2] * e2[2]) / radius;
      const h = (d[0] * n0[0] + d[1] * n0[1] + d[2] * n0[2]) / radius;
      const row = quad ? [u, v, 1, u * u, u * v, v * v] : [u, v, 1];
      for (let i = 0; i < nb; i++) {
        b[i] += g.a * row[i] * h;
        for (let j = 0; j < nb; j++) A[i][j] += g.a * row[i] * row[j];
      }
    }
    const tr = A.reduce((s, r, i) => s + r[i], 0) / nb;
    for (let i = 0; i < nb; i++) A[i][i] += 1e-9 * tr;
    const c = solve(A, b);
    if (!c) continue;
    const nf: V3 = [
      n0[0] - c[0] * e1[0] - c[1] * e2[0],
      n0[1] - c[0] * e1[1] - c[1] * e2[1],
      n0[2] - c[0] * e1[2] - c[1] * e2[2],
    ];
    const lf = Math.hypot(...nf);
    const cos = (nf[0] * f.n[0] + nf[1] * f.n[1] + nf[2] * f.n[2]) / lf;
    devs.push({ d: Math.acos(Math.max(-1, Math.min(1, cos))) * DEG, a: f.a });
  }
  if (!devs.length) return null;
  // the mean, not the median: on a panel skin most of the area lies in clean panels (0), and the
  // crumpled share is what the number must show
  const A = devs.reduce((s, x) => s + x.a, 0);
  const mean = devs.reduce((s, x) => s + x.d * x.a, 0) / A;
  const over = devs.filter((x) => x.d > 10).reduce((s, x) => s + x.a, 0) / A;
  return { deg: mean, over10: over, facets: devs.length };
}

/** The pictures of the four flat views that give a section or profile, first of each view. */
function viewPictures(refs: References): { view: string; picture: string }[] {
  const out: { view: string; picture: string }[] = [];
  for (const v of ["front", "back", "left", "right"])
    for (const p of refs.pictures)
      if (p.view === v && p.scale && !out.some((o) => o.view === v)) {
        if (refs.outlines.some((o) => o.picture === p.name && o.closed))
          out.push({ view: v, picture: p.name });
      }
  return out;
}

const TERM_WORDS: Record<string, string> = {
  flat: "top flatness",
  shoulder_turn: "shoulder sharpness",
  shoulder_at: "shoulder position",
  slope: "side slope",
  belly: "belly depth",
  roughness: "roughness",
};

const NEXT: Record<string, string> = {
  flat: "state the section's flat top wider or narrower (top) or the side profile's top line",
  shoulder_turn:
    "state a sharper or rounder top corner on that section (n, top, shoulder)",
  shoulder_at: "move the shoulder across the span (the section's top or span)",
  slope:
    "state the side's lean (the section's side, n_bottom, or the plan's width there)",
  belly:
    "state the belly lower or higher (the side profile's bottom line, or belly)",
  roughness:
    "clean the skin there: larger facets, fewer lines crossing, or a smooth skin",
};

/** The form measure over regions; see the module comment. */
export function formMeasure(
  mesh: RegionMesh,
  refs: References,
  regions: FormRegion[],
  opts: FormOptions = {},
): { rows: FormRow[]; lines: string[]; worst: string } {
  if (!regions.length)
    throw new FormError(
      "no region given.",
      '{ "regions": [{ "name": "pod", "span": [3.6, 4.8], "length": [-2.6, 3.7] }] }',
    );
  const pics = viewPictures(refs);
  const frames = new Map<string, ViewFrame>();
  const frameOf = (p: string) => {
    let f = frames.get(p);
    if (!f) {
      f = viewFrame(refs, p, { origin_px: opts.origin_px });
      frames.set(p, f);
    }
    return f;
  };
  const P = mesh.positions;
  const T = mesh.triangles;
  const rows: FormRow[] = [];
  for (const r of regions) {
    const reg = regionOf(mesh, r);
    const { box } = reg;
    const W = box.x[1] - box.x[0];
    const Lz = box.z[1] - box.z[0];
    const Hy = box.y[1] - box.y[0];
    const small = Math.min(W, Hy);
    const arc = opts.arc ?? Math.max(0.08, Math.min(0.4, 0.25 * small));
    const cell =
      opts.cell ?? Math.max(0.005, Math.min(0.02, Math.min(W, Lz, Hy) / 150));
    const radius =
      opts.radius ?? Math.max(0.1, Math.min(0.4, 0.2 * Math.min(W, Lz, Hy)));
    const silTris =
      reg.bodyTris && r.outlines ? reg.bodyTris : trianglesNamed(mesh);
    const views: FormView[] = [];
    let band = opts.band ?? 0;
    for (const vp of pics) {
      const kind =
        vp.view === "front" || vp.view === "back" ? "section" : "profile";
      const f = frameOf(vp.picture);
      const ax = viewAxes(f);
      // the horizontal axis must be the one the region's range is on
      const want = kind === "section" ? 0 : 2;
      if (ax.h.i !== want) continue;
      const stated = r.outlines?.[vp.view as "front"];
      const o = stated
        ? findOutline(refs, stated, vp.picture)
        : largestOutline(refs, vp.picture);
      if (!o) continue;
      const poly = outlinePoints(o, 1).map((p) => ax.fromPx(p));
      const [lo, hi] = kind === "section" ? box.x : box.z;
      const margin = Math.max(0.5 * (hi - lo), 10 * cell);
      // vertical extent: everything the outline and the model reach
      let ylo = Infinity;
      let yhi = -Infinity;
      for (const p of poly)
        ((ylo = Math.min(ylo, p[1])), (yhi = Math.max(yhi, p[1])));
      const proj: P2[] = new Array(P.length / 3);
      for (let i = 0; i < proj.length; i++)
        proj[i] = ax.ofWorld([P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]);
      for (const t of silTris)
        for (let k = 0; k < 3; k++) {
          const q = proj[T[t * 3 + k]];
          ylo = Math.min(ylo, q[1]);
          yhi = Math.max(yhi, q[1]);
        }
      const x0 = lo - margin;
      const x1 = hi + margin;
      const g: Grid = {
        x0,
        y0: ylo - 6 * cell,
        k: 1 / cell,
        w: Math.max(4, Math.ceil((x1 - x0) / cell)),
        h: Math.max(4, Math.ceil((yhi - ylo + 12 * cell) / cell)),
      };
      const picM = fillPolygon(g, poly);
      const tp: P2[][] = [];
      for (const t of silTris) {
        const a = proj[T[t * 3]];
        const b = proj[T[t * 3 + 1]];
        const c = proj[T[t * 3 + 2]];
        if (Math.max(a[0], b[0], c[0]) < x0 || Math.min(a[0], b[0], c[0]) > x1)
          continue;
        tp.push([a, b, c]);
      }
      const modM = fillTriangles(g, tp);
      // the outboard direction: away from the centre plane for sections, +1 for profiles
      const out = kind === "section" ? (lo + hi < 0 ? -1 : 1) : 1;
      const yb: [number, number] = r.height
        ? [box.y[0], box.y[1]]
        : [-Infinity, Infinity];
      const pt = readTerms(
        { g, m: picM },
        lo,
        hi,
        yb,
        kind,
        out,
        arc,
        opts.band ?? null,
      );
      const mt = readTerms(
        { g, m: modM },
        lo,
        hi,
        yb,
        kind,
        out,
        arc,
        opts.band ?? (pt.H > 0 ? Math.max(2 * cell, 0.03 * pt.H) : null),
      );
      if (!band && pt.H > 0) band = Math.max(2 * cell, 0.03 * pt.H);
      const strip = (x: FormTerms & { H: number }): FormTerms => ({
        flat: x.flat,
        shoulder: x.shoulder,
        slope: x.slope,
        belly: x.belly,
        top: x.top,
      });
      views.push({
        view: vp.view,
        picture: vp.picture,
        outline: o.name,
        kind,
        pic: strip(pt),
        model: strip(mt),
      });
    }
    const rough = roughness(
      mesh,
      reg.tris,
      reg.bodyTris ?? trianglesNamed(mesh),
      radius,
    );
    // scores: 1 is a clear difference
    const scores: FormRow["scores"] = [];
    const Hs = Math.max(
      0.05,
      ...views.map((v) => (v.pic.top ?? 0) - (v.pic.belly ?? 0)),
    );
    for (const v of views) {
      const p = v.pic;
      const m = v.model;
      if (p.flat != null && m.flat != null)
        scores.push({
          term: "flat",
          view: v.view,
          score: Math.abs(p.flat - m.flat) / 0.25,
          text: `${v.view}: picture ${pc(p.flat)} %, model ${pc(m.flat)} % of the top within ${r3(band)} m of its highest point`,
        });
      if (v.kind === "section") {
        if (p.shoulder && m.shoulder) {
          scores.push({
            term: "shoulder_turn",
            view: v.view,
            score: Math.abs(p.shoulder.turn - m.shoulder.turn) / 30,
            text: `${v.view}: picture ${r0(p.shoulder.turn)} deg, model ${r0(m.shoulder.turn)} deg of turn over ${r3(arc)} m`,
          });
          scores.push({
            term: "shoulder_at",
            view: v.view,
            // a round corner has no clear place: the position counts as much as both turns are clear
            score:
              (Math.abs(p.shoulder.at - m.shoulder.at) /
                Math.max(0.05, 0.25 * W)) *
              Math.min(1, Math.min(p.shoulder.turn, m.shoulder.turn) / 45),
            text: `${v.view}: picture at x ${r2(p.shoulder.at)} m, model at x ${r2(m.shoulder.at)} m`,
          });
        }
        if (p.slope != null && m.slope != null)
          scores.push({
            term: "slope",
            view: v.view,
            score: Math.abs(p.slope - m.slope) / 10,
            text: `${v.view}: picture ${r0(p.slope)} deg, model ${r0(m.slope)} deg from vertical (+: wider at the top)`,
          });
      }
      if (p.belly != null && m.belly != null)
        scores.push({
          term: "belly",
          view: v.view,
          score: Math.abs(p.belly - m.belly) / Math.max(0.03, 0.1 * Hs),
          text: `${v.view}: picture y ${r2(p.belly)} m, model y ${r2(m.belly)} m`,
        });
    }
    if (rough)
      scores.push({
        term: "roughness",
        view: "model",
        score: Math.max(0, rough.deg - 1) / 3,
        text: `model: ${r2(rough.deg)} deg mean facet off a smooth fit within ${r2(radius)} m, ${pc(rough.over10)} % of the area over 10 deg`,
      });
    scores.sort((a, b) => b.score - a.score);
    const worst = scores[0] ?? null;
    // the table: a few lines per region
    const per = (
      fn: (v: FormView) => string | null,
      only?: "section" | "profile",
    ) =>
      views
        .filter((v) => !only || v.kind === only)
        .map((v) => {
          const s = fn(v);
          return s ? `${v.view} ${s}` : null;
        })
        .filter((s): s is string => !!s)
        .join("; ");
    const pair = (
      a: number | null,
      b: number | null,
      k: (x: number) => string,
    ) =>
      a == null && b == null
        ? null
        : `${a == null ? "-" : k(a)} / ${b == null ? "-" : k(b)}`;
    const lines: string[] = [];
    lines.push(
      `${r.name} (x ${r2(box.x[0])} to ${r2(box.x[1])}, z ${r2(box.z[0])} to ${r2(box.z[1])}${r.height ? `, y ${r2(box.y[0])} to ${r2(box.y[1])}` : ""} m${r.body ? `, body ${[r.body].flat().join("+")}` : ""}; ${reg.tris.length} triangles): picture / model${worst ? `; worst ${TERM_WORDS[worst.term]} (${worst.view}) ${r2(worst.score)}` : ""}`,
    );
    const flatLine = per((v) =>
      pair(v.pic.flat, v.model.flat, (x) => `${pc(x)} %`),
    );
    if (flatLine)
      lines.push(`  top flat (within ${r3(band)} m of its top): ${flatLine}`);
    const sh = per(
      (v) =>
        pair(
          v.pic.shoulder ? 1 : null,
          v.model.shoulder ? 1 : null,
          () => "",
        ) &&
        `${v.pic.shoulder ? `x ${r2(v.pic.shoulder.at)}, ${r0(v.pic.shoulder.turn)} deg` : "-"} / ${v.model.shoulder ? `x ${r2(v.model.shoulder.at)}, ${r0(v.model.shoulder.turn)} deg` : "-"}`,
      "section",
    );
    if (sh) lines.push(`  shoulder (span, turn over ${r3(arc)} m): ${sh}`);
    const sl = per(
      (v) => pair(v.pic.slope, v.model.slope, (x) => `${r0(x)} deg`),
      "section",
    );
    if (sl)
      lines.push(`  side slope (from vertical, + wider at the top): ${sl}`);
    const be = per((v) =>
      pair(v.pic.belly, v.model.belly, (x) => `y ${r2(x)}`),
    );
    if (be) lines.push(`  belly (lowest, m): ${be}`);
    if (rough)
      lines.push(
        `  roughness (model): ${r2(rough.deg)} deg mean facet off a smooth fit within ${r2(radius)} m, ${pc(rough.over10)} % of the area over 10 deg`,
      );
    if (!views.length)
      lines.push(
        "  no picture gives a section here: the front or back picture needs a span, the left or right a length, and each a scale and a closed outline",
      );
    rows.push({
      name: r.name,
      box,
      triangles: reg.tris.length,
      band,
      arc,
      views,
      roughness: rough ? { ...rough, radius } : null,
      scores,
      worst,
      lines,
    });
  }
  const order = [...rows].sort(
    (a, b) => (b.worst?.score ?? 0) - (a.worst?.score ?? 0),
  );
  const top = order[0];
  const worst = top?.worst
    ? `worst: ${top.name}, ${TERM_WORDS[top.worst.term]} (${top.worst.text}); next: ${NEXT[top.worst.term]}. Regions by their worst term: ${order.map((r) => `${r.name} ${r.worst ? `${TERM_WORDS[r.worst.term]} ${r2(r.worst.score)}` : "-"}`).join(", ")}`
    : "worst: nothing measured (no picture gives a section and no facets in the regions)";
  return { rows, lines: [...rows.flatMap((r) => r.lines), worst], worst };
}
