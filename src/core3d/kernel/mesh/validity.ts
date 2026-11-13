// Validity of a RegionMesh: closed, no self-intersection, no floating piece, no zero-area
// triangle, consistent winding. Our own checks, independent of the mesh library. Run after
// every kernel operation (the report rides on `mesh.check`) and available as `checkMesh`.
//
// Vertices are welded by position (1 nanometre) before the topology checks, so a mesh whose
// triangles do not share vertex indices is judged by its shape, not by its index layout.

import type { RegionMesh, Vec3 } from "./types.ts";
import { centroid, point, round3, triNormal } from "./types.ts";

export type FaultKind =
  "open" | "self-intersection" | "floating" | "zero-area" | "winding";

export interface Fault {
  kind: FaultKind;
  /** Region name of the triangle at the fault. */
  region: string;
  /** Where, metres (rounded to millimetres). */
  at: Vec3;
  detail: string;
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
  const add = (kind: FaultKind, t: number, at: Vec3, detail: string) => {
    counts[kind]++;
    if (counts[kind] <= limit)
      faults.push({
        kind,
        region: m.regions[m.region[t]]?.name ?? "(none)",
        at: round3(at),
        detail,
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
      add("zero-area", t, centroid(m, t), `area ${area.toExponential(1)} m²`);
  }

  // edges: open, non-manifold, winding
  const directed = new Map<string, number[]>();
  for (let t = 0; t < T; t++)
    for (let k = 0; k < 3; k++) {
      const a = tv(t, k);
      const b = tv(t, (k + 1) % 3);
      if (a === b) continue;
      const key = `${a}>${b}`;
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
    const [a, b] = key.split(">").map(Number);
    const back = directed.get(`${b}>${a}`)?.length ?? 0;
    if (ts.length > 1)
      add(
        "winding",
        ts[0],
        mid(a, b),
        `edge used ${ts.length} times in the same direction`,
      );
    if (ts.length + back < 2)
      add("open", ts[0], mid(a, b), "edge with one triangle (a hole)");
    else if (ts.length + back > 2 && a < b)
      add(
        "open",
        ts[0],
        mid(a, b),
        `edge shared by ${ts.length + back} triangles`,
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
      add("floating", tris[0], at, `separate piece of ${n} triangles`);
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
      );
  }

  if (!opts.skipSelfIntersection)
    selfIntersections(m, weld, (t, at, u) =>
      add(
        "self-intersection",
        t,
        at,
        `crosses a triangle of ${m.regions[m.region[u]]?.name ?? "(none)"}`,
      ),
    );

  const ok = Object.values(counts).every((n) => n === 0);
  const f = faults[0];
  const message = ok
    ? "valid: closed, one piece, no self-intersection"
    : `${f.kind} in region "${f.region}" at (${f.at.join(", ")}) m: ${f.detail}` +
      (faults.length > 1
        ? ` (+${Object.values(counts).reduce((s, n) => s + n, 0) - 1} more)`
        : "");
  return { ok, counts, faults, pieces, message };
}

/** Per vertex: the index of the first vertex at the same position (within 1 nanometre). */
export function weldMap(m: RegionMesh): Uint32Array {
  const n = m.positions.length / 3;
  const out = new Uint32Array(n);
  const seen = new Map<string, number>();
  for (let v = 0; v < n; v++) {
    const key = [0, 1, 2]
      .map((a) => Math.round(m.positions[v * 3 + a] / WELD))
      .join(",");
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

function selfIntersections(
  m: RegionMesh,
  weld: Uint32Array,
  report: (t: number, at: Vec3, other: number) => void,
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
  const grid = new Map<string, number[]>();
  for (let t = 0; t < T; t++) {
    const c0 = [0, 1, 2].map((a) => Math.floor(lo[t * 3 + a] / cell));
    const c1 = [0, 1, 2].map((a) => Math.floor(hi[t * 3 + a] / cell));
    for (let x = c0[0]; x <= c1[0]; x++)
      for (let y = c0[1]; y <= c1[1]; y++)
        for (let z = c0[2]; z <= c1[2]; z++) {
          const key = `${x},${y},${z}`;
          const l = grid.get(key);
          if (l) l.push(t);
          else grid.set(key, [t]);
        }
  }
  const done = new Set<number>();
  const flagged = new Uint8Array(T);
  for (const list of grid.values()) {
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const a = Math.min(list[i], list[j]);
        const b = Math.max(list[i], list[j]);
        const pair = a * T + b;
        if (done.has(pair)) continue;
        done.add(pair);
        if (!boxesOverlap(lo, hi, a, b)) continue;
        if (sharesVertex(m, weld, a, b)) continue;
        const at = triTri(m, a, b);
        if (at && !flagged[a]) {
          flagged[a] = 1;
          report(a, at, b);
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

/** A point where triangles a and b cross (an edge of one through the other), or null. */
function triTri(m: RegionMesh, a: number, b: number): Vec3 | null {
  const A = [0, 1, 2].map((k) => point(m, m.triangles[a * 3 + k]));
  const B = [0, 1, 2].map((k) => point(m, m.triangles[b * 3 + k]));
  for (const [S, Tr] of [
    [A, B],
    [B, A],
  ])
    for (let k = 0; k < 3; k++) {
      const hit = segTri(S[k], S[(k + 1) % 3], Tr);
      if (hit) return hit;
    }
  return null;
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
