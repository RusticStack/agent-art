// Validity of a RegionMesh: closed, no self-intersection, no floating piece, no zero-area
// triangle, consistent winding. Our own checks, independent of the mesh library. Run after
// every kernel operation (the report rides on `mesh.check`) and available as `checkMesh`.
//
// Vertices are welded by position (1 nanometre) before the topology checks, so a mesh whose
// triangles do not share vertex indices is judged by its shape, not by its index layout.
//
// Every fault lists the triangle numbers it sits on (`triangles`, indices into the mesh's
// triangle list): an open edge its one triangle, a non-manifold edge every triangle on it, a
// self-intersection both triangles of the pair, a zero-area triangle itself, a flipped edge
// both triangles that run it the same way, a floating piece all its triangles.
// Coplanar triangles that overlap with a positive area count as a self-intersection.

import type { RegionMesh, Vec3 } from "./types.ts";
import { centroid, point, round3, triNormal } from "./types.ts";
import { kernels } from "../../backends/kernels.ts";

export type FaultKind =
  "open" | "self-intersection" | "floating" | "zero-area" | "winding";

export interface Fault {
  kind: FaultKind;
  /** Region name of the triangle at the fault. */
  region: string;
  /** Where, metres (rounded to millimetres). */
  at: Vec3;
  detail: string;
  /** Triangle numbers of the fault (see the file header); empty for a mesh turned inside out. */
  triangles: number[];
  /** Edge faults: "open" (one triangle) or "non-manifold" (three or more). */
  edge?: "open" | "non-manifold";
}

export interface ValidityReport {
  ok: boolean;
  /** Count per kind (all faults, also those not listed). */
  counts: Record<FaultKind, number>;
  /** Up to `listLimit` faults per kind. */
  faults: Fault[];
  /** Number of separate pieces. */
  pieces: number;
  /** One line for a reply: the first fault, or "valid". */
  message: string;
  /** True when the self-intersection test was skipped: the report is not the full check. */
  partial?: boolean;
}

export interface CheckOptions {
  /** Pieces allowed before the extra ones count as floating (default 1). */
  pieces?: number;
  /** Skip the self-intersection test (the slowest). */
  skipSelfIntersection?: boolean;
  listLimit?: number;
}

const WELD = 1e-9;
const MIN_AREA = 1e-14; // m², a triangle of about a tenth of a micrometre

export function checkMesh(
  m: RegionMesh,
  opts: CheckOptions = {},
): ValidityReport {
  const limit = opts.listLimit ?? 8;
  const counts: Record<FaultKind, number> = {
    open: 0,
    "self-intersection": 0,
    floating: 0,
    "zero-area": 0,
    winding: 0,
  };
  const faults: Fault[] = [];
  const add = (
    kind: FaultKind,
    t: number,
    at: Vec3,
    detail: string,
    triangles: number[] | (() => number[]),
    edge?: Fault["edge"],
  ) => {
    counts[kind]++;
    if (counts[kind] <= limit)
      faults.push({
        kind,
        region: m.regions[m.region[t]]?.name ?? "(none)",
        at: round3(at),
        detail,
        triangles: typeof triangles === "function" ? triangles() : triangles,
        ...(edge ? { edge } : {}),
      });
  };
  const T = m.triangles.length / 3;
  const weld = weldMap(m);
  const tv = (t: number, k: number) => weld[m.triangles[t * 3 + k]];

  // zero area
  for (let t = 0; t < T; t++) {
    const n = triNormal(m, t);
    const area = Math.hypot(n[0], n[1], n[2]) / 2;
    if (
      area < MIN_AREA ||
      tv(t, 0) === tv(t, 1) ||
      tv(t, 1) === tv(t, 2) ||
      tv(t, 0) === tv(t, 2)
    )
      add("zero-area", t, centroid(m, t), `area ${area.toExponential(1)} m²`, [
        t,
      ]);
  }

  // edges: open, non-manifold, winding (numeric keys: a * V + b stays exact below 2^53)
  const V = m.positions.length / 3;
  const directed = new Map<number, number[]>();
  for (let t = 0; t < T; t++)
    for (let k = 0; k < 3; k++) {
      const a = tv(t, k);
      const b = tv(t, (k + 1) % 3);
      if (a === b) continue;
      const key = a * V + b;
      const list = directed.get(key);
      if (list) list.push(t);
      else directed.set(key, [t]);
    }
  const mid = (a: number, b: number): Vec3 => {
    const p = point(m, a);
    const q = point(m, b);
    return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2];
  };
  for (const [key, ts] of directed) {
    const a = Math.floor(key / V);
    const b = key - a * V;
    const backList = directed.get(b * V + a);
    const back = backList?.length ?? 0;
    if (ts.length > 1)
      add(
        "winding",
        ts[0],
        mid(a, b),
        `edge used ${ts.length} times in the same direction`,
        [...ts],
      );
    if (ts.length + back < 2)
      add(
        "open",
        ts[0],
        mid(a, b),
        "edge with one triangle (a hole)",
        [...ts],
        "open",
      );
    else if (ts.length + back > 2 && a < b)
      add(
        "open",
        ts[0],
        mid(a, b),
        `edge shared by ${ts.length + back} triangles`,
        [...ts, ...(backList ?? [])],
        "non-manifold",
      );
  }

  // pieces
  const comp = components(m, weld);
  const sizes = new Map<number, number>();
  for (let t = 0; t < T; t++) sizes.set(comp[t], (sizes.get(comp[t]) ?? 0) + 1);
  const pieces = sizes.size;
  const allowed = opts.pieces ?? 1;
  if (pieces > allowed) {
    const order = [...sizes.entries()].sort((x, y) => y[1] - x[1]);
    for (const [c, n] of order.slice(allowed)) {
      const tris: number[] = [];
      for (let t = 0; t < T; t++) if (comp[t] === c) tris.push(t);
      const at: Vec3 = [0, 0, 0];
      for (const t of tris) {
        const ct = centroid(m, t);
        for (let a = 0; a < 3; a++) at[a] += ct[a] / tris.length;
      }
      add("floating", tris[0], at, `separate piece of ${n} triangles`, tris);
    }
  }

  // inside out: whole-mesh signed volume negative (only meaningful when closed)
  if (counts.open === 0 && counts.winding === 0 && T > 0) {
    let vol = 0;
    for (let t = 0; t < T; t++) {
      const [a, b, c] = [0, 1, 2].map((k) => point(m, m.triangles[t * 3 + k]));
      vol +=
        (a[0] * (b[1] * c[2] - b[2] * c[1]) -
          a[1] * (b[0] * c[2] - b[2] * c[0]) +
          a[2] * (b[0] * c[1] - b[1] * c[0])) /
        6;
    }
    if (vol < 0)
      add(
        "winding",
        0,
        centroid(m, 0),
        `inside out (volume ${vol.toExponential(2)} m³)`,
        [],
      );
  }

  if (!opts.skipSelfIntersection)
    selfIntersections(m, weld, (t, at, u, coplanar) =>
      add(
        "self-intersection",
        t,
        at,
        `${coplanar ? "overlaps (coplanar) " : "crosses "}a triangle of ${m.regions[m.region[u]]?.name ?? "(none)"}`,
        [t, u],
      ),
    );

  const ok = Object.values(counts).every((n) => n === 0);
  const f = faults[0];
  const message = ok
    ? opts.skipSelfIntersection
      ? "valid without the self-intersection test: closed, one piece"
      : "valid: closed, one piece, no self-intersection"
    : `${f.kind} in region "${f.region}" at (${f.at.join(", ")}) m: ${f.detail}` +
      (faults.length > 1
        ? ` (+${Object.values(counts).reduce((s, n) => s + n, 0) - 1} more)`
        : "");
  return {
    ok,
    counts,
    faults,
    pieces,
    message,
    ...(opts.skipSelfIntersection ? { partial: true } : {}),
  };
}

/**
 * The self-intersection part of checkMesh alone, for crossing counters that read nothing else:
 * the same count, and the same pairs in the same order with `at` rounded as checkMesh lists it
 * (at most `limit`, as checkMesh's listLimit).
 */
export function selfCrossings(
  m: RegionMesh,
  limit = 8,
): { count: number; pairs: { triangles: [number, number]; at: Vec3 }[] } {
  let count = 0;
  const pairs: { triangles: [number, number]; at: Vec3 }[] = [];
  // a kernel welds itself; the TypeScript path welds here
  selfIntersections(m, kernels() ? null : weldMap(m), (t, at, u) => {
    count++;
    if (count <= limit) pairs.push({ triangles: [t, u], at: round3(at) });
  });
  return { count, pairs };
}

/**
 * Every pair the self-intersection pass reports, unrounded, in report order: triangle pairs
 * [t, other], coplanar flags, points. For the kernel's differential tests.
 */
export function crossingHits(m: RegionMesh): {
  pairs: number[];
  coplanar: boolean[];
  at: number[];
} {
  const r = {
    pairs: [] as number[],
    coplanar: [] as boolean[],
    at: [] as number[],
  };
  selfIntersections(m, kernels() ? null : weldMap(m), (t, at, u, co) => {
    r.pairs.push(t, u);
    r.coplanar.push(co);
    r.at.push(...at);
  });
  return r;
}

/** Per vertex: the index of the first vertex at the same position (within 1 nanometre). */
export function weldMap(m: RegionMesh): Uint32Array {
  const k = kernels();
  if (k) return k.weldMap(f64(m.positions));
  const n = m.positions.length / 3;
  const out = new Uint32Array(n);
  const seen = new Map<string, number>();
  const P = m.positions;
  for (let v = 0; v < n; v++) {
    const key = `${Math.round(P[v * 3] / WELD)},${Math.round(P[v * 3 + 1] / WELD)},${Math.round(P[v * 3 + 2] / WELD)}`;
    const first = seen.get(key);
    if (first === undefined) {
      seen.set(key, v);
      out[v] = v;
    } else out[v] = first;
  }
  return out;
}

/** Per triangle: its connected piece (triangles sharing a welded vertex are one piece). */
export function components(m: RegionMesh, weld = weldMap(m)): Int32Array {
  const n = m.positions.length / 3;
  const parent = new Int32Array(n).map((_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) x = parent[x] = parent[parent[x]];
    return x;
  };
  const T = m.triangles.length / 3;
  for (let t = 0; t < T; t++) {
    const a = find(weld[m.triangles[t * 3]]);
    for (let k = 1; k < 3; k++) {
      const b = find(weld[m.triangles[t * 3 + k]]);
      if (a !== b) parent[b] = a;
    }
  }
  const comp = new Int32Array(T);
  for (let t = 0; t < T; t++) comp[t] = find(weld[m.triangles[t * 3]]);
  return comp;
}

const f64 = (a: ArrayLike<number>): Float64Array =>
  a instanceof Float64Array ? a : Float64Array.from(a);
const u32 = (a: ArrayLike<number>): Uint32Array =>
  a instanceof Uint32Array ? a : Uint32Array.from(a);

/**
 * Every crossing pair, in grid order with one partner per triangle. Runs the kernel (native or
 * WASM) when one is loaded, else the TypeScript below; both give the same bits. `weld` null:
 * weld first (the kernel does it itself).
 */
function selfIntersections(
  m: RegionMesh,
  weld: Uint32Array | null,
  report: (t: number, at: Vec3, other: number, coplanar: boolean) => void,
): void {
  const k = kernels();
  if (k) {
    const h = k.crossings(
      f64(m.positions),
      u32(m.triangles),
      weld ?? undefined,
    );
    for (let i = 0; i < h.count; i++)
      report(
        h.pairs[i * 2],
        [h.at[i * 3], h.at[i * 3 + 1], h.at[i * 3 + 2]],
        h.pairs[i * 2 + 1],
        h.coplanar[i] === 1,
      );
    return;
  }
  selfIntersectionsTs(m, weld ?? weldMap(m), report);
}

/** The TypeScript reference of the crossing kernel (native/kernels/src/cross.rs). */
function selfIntersectionsTs(
  m: RegionMesh,
  weld: Uint32Array,
  report: (t: number, at: Vec3, other: number, coplanar: boolean) => void,
): void {
  const T = m.triangles.length / 3;
  if (T < 2) return;
  const P = m.positions;
  const lo = new Float64Array(T * 3);
  const hi = new Float64Array(T * 3);
  let ext = 0;
  for (let t = 0; t < T; t++) {
    for (let a = 0; a < 3; a++) {
      lo[t * 3 + a] = Infinity;
      hi[t * 3 + a] = -Infinity;
    }
    for (let k = 0; k < 3; k++) {
      const v = m.triangles[t * 3 + k];
      for (let a = 0; a < 3; a++) {
        lo[t * 3 + a] = Math.min(lo[t * 3 + a], P[v * 3 + a]);
        hi[t * 3 + a] = Math.max(hi[t * 3 + a], P[v * 3 + a]);
      }
    }
    let e = 0;
    for (let a = 0; a < 3; a++) e = Math.max(e, hi[t * 3 + a] - lo[t * 3 + a]);
    ext += e / T;
  }
  const cell = ext > 0 ? 2 * ext : 1;
  // integer cell coordinates, packed exactly into one number per cell
  const c0 = new Int32Array(T * 3);
  const c1 = new Int32Array(T * 3);
  const cmin = [Infinity, Infinity, Infinity];
  const cmax = [-Infinity, -Infinity, -Infinity];
  for (let t = 0; t < T; t++)
    for (let a = 0; a < 3; a++) {
      c0[t * 3 + a] = Math.floor(lo[t * 3 + a] / cell);
      c1[t * 3 + a] = Math.floor(hi[t * 3 + a] / cell);
      cmin[a] = Math.min(cmin[a], c0[t * 3 + a]);
      cmax[a] = Math.max(cmax[a], c1[t * 3 + a]);
    }
  const nx = cmax[0] - cmin[0] + 1;
  const ny = cmax[1] - cmin[1] + 1;
  const pack = (x: number, y: number, z: number) =>
    x - cmin[0] + nx * (y - cmin[1] + ny * (z - cmin[2]));
  const grid = new Map<number, number[]>();
  for (let t = 0; t < T; t++)
    for (let x = c0[t * 3]; x <= c1[t * 3]; x++)
      for (let y = c0[t * 3 + 1]; y <= c1[t * 3 + 1]; y++)
        for (let z = c0[t * 3 + 2]; z <= c1[t * 3 + 2]; z++) {
          const key = pack(x, y, z);
          const l = grid.get(key);
          if (l) l.push(t);
          else grid.set(key, [t]);
        }
  const flagged = new Uint8Array(T);
  for (const [key, list] of grid) {
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const a = Math.min(list[i], list[j]);
        const b = Math.max(list[i], list[j]);
        if (!boxesOverlap(lo, hi, a, b)) continue;
        // test each pair once: in the cell that holds the low corner of the two boxes' overlap
        const own = pack(
          Math.max(c0[a * 3], c0[b * 3]),
          Math.max(c0[a * 3 + 1], c0[b * 3 + 1]),
          Math.max(c0[a * 3 + 2], c0[b * 3 + 2]),
        );
        if (own !== key) continue;
        if (sharesVertex(m, weld, a, b)) continue;
        const hit = triTri(m, a, b);
        if (hit && !flagged[a]) {
          flagged[a] = 1;
          report(a, hit.at, b, hit.coplanar);
        }
      }
  }
}

function boxesOverlap(
  lo: Float64Array,
  hi: Float64Array,
  a: number,
  b: number,
): boolean {
  for (let k = 0; k < 3; k++)
    if (
      lo[a * 3 + k] > hi[b * 3 + k] + 1e-12 ||
      lo[b * 3 + k] > hi[a * 3 + k] + 1e-12
    )
      return false;
  return true;
}

function sharesVertex(
  m: RegionMesh,
  weld: Uint32Array,
  a: number,
  b: number,
): boolean {
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++)
      if (weld[m.triangles[a * 3 + i]] === weld[m.triangles[b * 3 + j]])
        return true;
  return false;
}

const sub = (p: Vec3, q: Vec3): Vec3 => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
const crossV = (u: Vec3, w: Vec3): Vec3 => [
  u[1] * w[2] - u[2] * w[1],
  u[2] * w[0] - u[0] * w[2],
  u[0] * w[1] - u[1] * w[0],
];
const dotV = (u: Vec3, w: Vec3) => u[0] * w[0] + u[1] * w[1] + u[2] * w[2];

/** Where triangles a and b cross (an edge of one through the other) or overlap in one plane, or null. */
function triTri(
  m: RegionMesh,
  a: number,
  b: number,
): { at: Vec3; coplanar: boolean } | null {
  const A = [0, 1, 2].map((k) => point(m, m.triangles[a * 3 + k]));
  const B = [0, 1, 2].map((k) => point(m, m.triangles[b * 3 + k]));
  const co = coplanarOverlap(A, B);
  if (co) return { at: co, coplanar: true };
  // in one plane without overlap: they do not cross (an edge test in their plane is ill-posed and
  // found false crossings between two cells of one flat strip)
  if (inOnePlane(A, B)) return null;
  for (const [S, Tr] of [
    [A, B],
    [B, A],
  ])
    for (let k = 0; k < 3; k++) {
      const hit = segTri(S[k], S[(k + 1) % 3], Tr);
      if (hit) return { at: hit, coplanar: false };
    }
  return null;
}

/** B's corners all within 1 nanometre of A's plane (A not degenerate). */
function inOnePlane(A: Vec3[], B: Vec3[]): boolean {
  const n = crossV(sub(A[1], A[0]), sub(A[2], A[0]));
  const ln = Math.hypot(n[0], n[1], n[2]);
  if (ln < 1e-20) return false;
  const u: Vec3 = [n[0] / ln, n[1] / ln, n[2] / ln];
  return B.every((p) => Math.abs(dotV(sub(p, A[0]), u)) <= 1e-9);
}

/**
 * Two triangles in one plane (within 1 nanometre) whose insides overlap with a positive area:
 * the mean of the overlap's sample points, or null. Touching along an edge or at a corner is
 * not an overlap.
 */
function coplanarOverlap(A: Vec3[], B: Vec3[]): Vec3 | null {
  const n = crossV(sub(A[1], A[0]), sub(A[2], A[0]));
  const ln = Math.hypot(n[0], n[1], n[2]);
  if (ln < 1e-20) return null;
  const u: Vec3 = [n[0] / ln, n[1] / ln, n[2] / ln];
  for (const p of B) if (Math.abs(dotV(sub(p, A[0]), u)) > 1e-9) return null;
  // project on the plane: 2D coordinates along two in-plane axes
  const ax: Vec3 =
    Math.abs(u[0]) < 0.9 ? crossV(u, [1, 0, 0]) : crossV(u, [0, 1, 0]);
  const la = Math.hypot(ax[0], ax[1], ax[2]);
  const e1: Vec3 = [ax[0] / la, ax[1] / la, ax[2] / la];
  const e2 = crossV(u, e1);
  const to2 = (p: Vec3): [number, number] => [dotV(p, e1), dotV(p, e2)];
  const a2 = A.map(to2);
  const b2 = B.map(to2);
  // separating axis: the edge normals of both triangles; touching (gap <= eps) separates
  const scale = Math.max(
    ...[...a2, ...b2].map((p) => Math.max(Math.abs(p[0]), Math.abs(p[1]))),
    1e-9,
  );
  const eps = 1e-9 * Math.max(1, scale);
  for (const tri of [a2, b2])
    for (let k = 0; k < 3; k++) {
      const p = tri[k];
      const q = tri[(k + 1) % 3];
      const nx = -(q[1] - p[1]);
      const ny = q[0] - p[0];
      const l = Math.hypot(nx, ny);
      if (l < 1e-20) return null;
      let amin = Infinity;
      let amax = -Infinity;
      let bmin = Infinity;
      let bmax = -Infinity;
      for (const s of a2) {
        const d = (s[0] * nx + s[1] * ny) / l;
        amin = Math.min(amin, d);
        amax = Math.max(amax, d);
      }
      for (const s of b2) {
        const d = (s[0] * nx + s[1] * ny) / l;
        bmin = Math.min(bmin, d);
        bmax = Math.max(bmax, d);
      }
      if (amax <= bmin + eps || bmax <= amin + eps) return null;
    }
  const at: Vec3 = [0, 0, 0];
  for (const p of [...A, ...B]) for (let k = 0; k < 3; k++) at[k] += p[k] / 6;
  return at;
}

function segTri(p: Vec3, q: Vec3, tri: Vec3[]): Vec3 | null {
  const eps = 1e-9;
  const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
  const e1 = [
    tri[1][0] - tri[0][0],
    tri[1][1] - tri[0][1],
    tri[1][2] - tri[0][2],
  ];
  const e2 = [
    tri[2][0] - tri[0][0],
    tri[2][1] - tri[0][1],
    tri[2][2] - tri[0][2],
  ];
  const h = [
    d[1] * e2[2] - d[2] * e2[1],
    d[2] * e2[0] - d[0] * e2[2],
    d[0] * e2[1] - d[1] * e2[0],
  ];
  const det = e1[0] * h[0] + e1[1] * h[1] + e1[2] * h[2];
  if (Math.abs(det) < 1e-18) return null;
  const f = 1 / det;
  const s = [p[0] - tri[0][0], p[1] - tri[0][1], p[2] - tri[0][2]];
  const u = f * (s[0] * h[0] + s[1] * h[1] + s[2] * h[2]);
  if (u <= eps || u >= 1 - eps) return null;
  const qv = [
    s[1] * e1[2] - s[2] * e1[1],
    s[2] * e1[0] - s[0] * e1[2],
    s[0] * e1[1] - s[1] * e1[0],
  ];
  const v = f * (d[0] * qv[0] + d[1] * qv[1] + d[2] * qv[2]);
  if (v <= eps || u + v >= 1 - eps) return null;
  const tt = f * (e2[0] * qv[0] + e2[1] * qv[1] + e2[2] * qv[2]);
  if (tt <= eps || tt >= 1 - eps) return null;
  return [p[0] + d[0] * tt, p[1] + d[1] * tt, p[2] + d[2] * tt];
}
