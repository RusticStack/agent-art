// Sculpt on a frozen mesh: move, inflate, flatten, smooth, crease, pinch. Only positions move.
// The falloff is measured over the surface from the target (so an upper lip does not drag the
// lower one across a closed mouth), symmetric across X = 0 by default (mirror pairs by id).
// A move that would fold a face or make the surface cross itself is refused with the largest
// share of it that stays clear.
import type { Vec3 } from "../../kernel/mesh/types.ts";
import { checkMesh } from "../../kernel/mesh/validity.ts";
import {
  at3,
  closestOnSurface,
  fail,
  findLandmark,
  type FixedMesh,
  m,
  pointOnFace,
  pt,
  regionVertices,
  type Seed,
  surfaceDistance,
  toRegionMesh,
  vcount,
  vertexNeighbours,
  vertexNormals,
} from "./mesh.ts";

export type Falloff = "smooth" | "linear" | "sharp" | "flat";

export interface FixedWhere {
  /** A named region (full weight inside; the falloff runs outward from its border). */
  region?: string;
  landmark?: string;
  /** A position: the closest surface point. */
  point?: Vec3;
  /** Points in metres; each is moved onto the surface. */
  stroke?: Vec3[];
}

export interface SculptStatement {
  sculpt: "move" | "inflate" | "flatten" | "smooth" | "crease" | "pinch";
  where: FixedWhere;
  /** Reach of the falloff beyond the target, metres over the surface. */
  radius: number;
  falloff?: Falloff;
  /** move: metres. */
  by?: Vec3;
  /** inflate: metres along the normal (negative deflates); crease: depth (negative raises a ridge); pinch: 0..1; smooth: passes (default 3). */
  amount?: number;
  /** flatten: the plane (default fitted to the weighted area). */
  plane?: { point?: Vec3; normal?: Vec3 };
  /** Mirror across X = 0 (default true). */
  symmetric?: boolean;
  /** Only vertices in this region move. */
  within?: string;
}

export function fall(x: number, f: Falloff): number {
  if (x >= 1) return f === "flat" && x === 1 ? 1 : 0;
  if (x <= 0) return 1;
  switch (f) {
    case "linear":
      return 1 - x;
    case "sharp":
      return (1 - x) * (1 - x);
    case "flat":
      return 1;
    default:
      return 1 - x * x * (3 - 2 * x);
  }
}

interface Target {
  seeds: Seed[];
  /** Target points (for pinch and the reply). */
  pts: Vec3[];
  stroke?: Vec3[];
  what: string;
}

function target(f: FixedMesh, w: FixedWhere): Target {
  const P = f.positions;
  if (w.region) {
    const vs = regionVertices(f, w.region);
    return {
      seeds: [...vs].map((v) => ({ vertex: v, d: 0 })),
      pts: [...vs].map((v) => pt(P, v)),
      what: `region ${w.region}`,
    };
  }
  if (w.landmark) {
    const l = findLandmark(f, w.landmark);
    return { ...pointTarget(f, l), what: `landmark ${l.name}` };
  }
  if (w.point) {
    const c = closestOnSurface(P, f.triangles, w.point);
    return { ...pointTarget(f, c), what: `point ${at3(c.at)}` };
  }
  if (w.stroke && w.stroke.length) {
    const seeds: Seed[] = [];
    const pts: Vec3[] = [];
    for (let i = 0; i < w.stroke.length; i++) {
      const a = w.stroke[i];
      const b = w.stroke[Math.min(i + 1, w.stroke.length - 1)];
      const n = i + 1 < w.stroke.length ? 8 : 1;
      for (let j = 0; j < n; j++) {
        const t = j / n;
        const q: Vec3 = [
          a[0] + (b[0] - a[0]) * t,
          a[1] + (b[1] - a[1]) * t,
          a[2] + (b[2] - a[2]) * t,
        ];
        const c = closestOnSurface(P, f.triangles, q);
        const tg = pointTarget(f, c);
        seeds.push(...tg.seeds);
        pts.push(c.at);
      }
    }
    return {
      seeds,
      pts,
      stroke: pts,
      what: `stroke of ${w.stroke.length} points`,
    };
  }
  throw fail(
    "fixed.where",
    "the statement has no target",
    "fixed",
    'where: { region: "left_cheek" } or { landmark: "nose_tip" } or { point: [x, y, z] } or { stroke: [[x, y, z], ...] }',
  );
}

function pointTarget(
  f: FixedMesh,
  l: { face: number; bary: [number, number, number] },
): { seeds: Seed[]; pts: Vec3[] } {
  const p = pointOnFace(f, l);
  const seeds = [0, 1, 2].map((k) => {
    const v = f.triangles[l.face * 3 + k];
    return {
      vertex: v,
      d: Math.hypot(
        f.positions[v * 3] - p[0],
        f.positions[v * 3 + 1] - p[1],
        f.positions[v * 3 + 2] - p[2],
      ),
    };
  });
  return { seeds, pts: [p] };
}

/** Weight per vertex id from the surface distance to the target. */
export function weights(
  f: FixedMesh,
  seeds: Seed[],
  radius: number,
  falloff: Falloff,
  within?: string,
): Float64Array {
  const D = surfaceDistance(f, seeds, { limit: radius * 1.0001 + 1e-9 });
  const V = vcount(f);
  const W = new Float64Array(V);
  const r = Math.max(radius, 1e-9);
  for (let v = 0; v < V; v++)
    W[v] = D[v] === Infinity ? 0 : fall(D[v] / r, falloff);
  if (within) {
    const keep = new Uint8Array(V);
    for (const v of regionVertices(f, within)) keep[v] = 1;
    for (let v = 0; v < V; v++) if (!keep[v]) W[v] = 0;
  }
  return W;
}

/**
 * Makes a displacement field exactly symmetric across X = 0 by mirror pairs: each pair takes the
 * larger of its two moves, mirrored; a vertex on the plane keeps x = 0. Returns the pair count used.
 */
export function symmetrize(f: FixedMesh, D: Float64Array): number {
  let used = 0;
  for (let v = 0; v < vcount(f); v++) {
    const u = f.mirror[v];
    if (u < 0) continue;
    if (u === v) {
      D[v * 3] = 0;
      continue;
    }
    if (u < v) continue;
    const lv = Math.hypot(D[v * 3], D[v * 3 + 1], D[v * 3 + 2]);
    const lu = Math.hypot(D[u * 3], D[u * 3 + 1], D[u * 3 + 2]);
    if (lv === 0 && lu === 0) continue;
    used++;
    const [s, d] = lv >= lu ? [v, u] : [u, v];
    D[d * 3] = -D[s * 3];
    D[d * 3 + 1] = D[s * 3 + 1];
    D[d * 3 + 2] = D[s * 3 + 2];
  }
  return used;
}

/** Displacement of one sculpt statement (before symmetry and checks). */
function displace(
  f: FixedMesh,
  s: SculptStatement,
): { D: Float64Array; path?: number[]; what: string } {
  const P = f.positions;
  const V = vcount(f);
  const tg = target(f, s.where);
  const fo: Falloff =
    s.falloff ?? (s.sculpt === "crease" ? "linear" : "smooth");
  const W = weights(f, tg.seeds, s.radius, fo, s.within);
  const D = new Float64Array(V * 3);
  const N = vertexNormals(P, f.triangles);
  if (s.sculpt === "move") {
    const by = s.by ?? [0, 0, 0];
    for (let v = 0; v < V; v++)
      for (let k = 0; k < 3; k++) D[v * 3 + k] = by[k] * W[v];
  } else if (s.sculpt === "inflate" || s.sculpt === "crease") {
    const a = (s.sculpt === "crease" ? -1 : 1) * (s.amount ?? 0);
    for (let v = 0; v < V; v++)
      for (let k = 0; k < 3; k++) D[v * 3 + k] = N[v * 3 + k] * a * W[v];
  } else if (s.sculpt === "flatten") {
    const c: Vec3 = [0, 0, 0];
    const n: Vec3 = [0, 0, 0];
    let ws = 0;
    for (let v = 0; v < V; v++)
      if (W[v] > 0)
        for (let k = 0; k < 3; k++) {
          c[k] += P[v * 3 + k] * W[v];
          n[k] += N[v * 3 + k] * W[v];
          if (k === 0) ws += W[v];
        }
    if (ws > 0) {
      let o: Vec3 = [c[0] / ws, c[1] / ws, c[2] / ws];
      let nn = n;
      if (s.plane?.point) o = s.plane.point;
      if (s.plane?.normal) nn = s.plane.normal;
      const l = Math.hypot(nn[0], nn[1], nn[2]) || 1;
      nn = [nn[0] / l, nn[1] / l, nn[2] / l];
      for (let v = 0; v < V; v++)
        if (W[v] > 0) {
          const h =
            (P[v * 3] - o[0]) * nn[0] +
            (P[v * 3 + 1] - o[1]) * nn[1] +
            (P[v * 3 + 2] - o[2]) * nn[2];
          for (let k = 0; k < 3; k++) D[v * 3 + k] = -nn[k] * h * W[v];
        }
    }
  } else if (s.sculpt === "pinch") {
    const a = Math.max(0, Math.min(1, s.amount ?? 0.5));
    for (let v = 0; v < V; v++)
      if (W[v] > 0) {
        const p = pt(P, v);
        let q = tg.pts[0];
        let bd = Infinity;
        for (const c of tg.pts) {
          const d = Math.hypot(c[0] - p[0], c[1] - p[1], c[2] - p[2]);
          if (d < bd) {
            bd = d;
            q = c;
          }
        }
        const d: Vec3 = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
        const dn = d[0] * N[v * 3] + d[1] * N[v * 3 + 1] + d[2] * N[v * 3 + 2];
        for (let k = 0; k < 3; k++)
          D[v * 3 + k] = (d[k] - N[v * 3 + k] * dn) * a * W[v];
      }
  } else if (s.sculpt === "smooth") {
    const nb = vertexNeighbours(f);
    const passes = Math.max(1, Math.round(s.amount ?? 3));
    const Q = Float64Array.from(P);
    const step = (lam: number) => {
      const R = Float64Array.from(Q);
      for (let v = 0; v < V; v++) {
        if (!(W[v] > 0) || !nb[v].length) continue;
        for (let k = 0; k < 3; k++) {
          let c = 0;
          for (const u of nb[v]) c += Q[u * 3 + k];
          c /= nb[v].length;
          R[v * 3 + k] = Q[v * 3 + k] + lam * W[v] * (c - Q[v * 3 + k]);
        }
      }
      Q.set(R);
    };
    for (let i = 0; i < passes; i++) {
      step(0.5);
      step(-0.53);
    }
    for (let i = 0; i < D.length; i++) D[i] = Q[i] - P[i];
  } else {
    throw fail(
      "fixed.sculpt",
      `no sculpt "${String(s.sculpt)}"`,
      "fixed",
      "sculpt: move | inflate | flatten | smooth | crease | pinch",
    );
  }
  let path: number[] | undefined;
  if (s.sculpt === "crease") {
    if (!tg.stroke || tg.stroke.length < 2)
      throw fail(
        "fixed.crease",
        "a crease needs a stroke of at least 2 points",
        "fixed",
        "where: { stroke: [[x, y, z], [x, y, z]] }",
      );
    path = edgePath(f, tg.stroke, s.radius);
  }
  return { D, path, what: tg.what };
}

/** The cheapest run of edges near a stroke (its vertex ids), for a crease line. */
function edgePath(f: FixedMesh, stroke: Vec3[], radius: number): number[] {
  const P = f.positions;
  const nb = vertexNeighbours(f);
  const near = (q: Vec3) => {
    const c = closestOnSurface(P, f.triangles, q);
    let k = 0;
    if (c.bary[1] > c.bary[k]) k = 1;
    if (c.bary[2] > c.bary[k]) k = 2;
    return f.triangles[c.face * 3 + k];
  };
  const ends = [stroke[0], stroke[stroke.length - 1]].map(near);
  // distance to the stroke line as an extra cost keeps the path on the stroke
  const offLine = (v: number) => {
    const p = pt(P, v);
    let bd = Infinity;
    for (let i = 0; i + 1 < stroke.length; i++) {
      const a = stroke[i];
      const b = stroke[i + 1];
      const ab: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const l2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2 || 1;
      const t = Math.max(
        0,
        Math.min(
          1,
          ((p[0] - a[0]) * ab[0] +
            (p[1] - a[1]) * ab[1] +
            (p[2] - a[2]) * ab[2]) /
            l2,
        ),
      );
      bd = Math.min(
        bd,
        Math.hypot(
          p[0] - a[0] - ab[0] * t,
          p[1] - a[1] - ab[1] * t,
          p[2] - a[2] - ab[2] * t,
        ),
      );
    }
    return bd;
  };
  const cost = new Map<number, number>([[ends[0], 0]]);
  const prev = new Map<number, number>();
  const open: [number, number][] = [[0, ends[0]]];
  while (open.length) {
    open.sort((a, b) => a[0] - b[0]);
    const [c, v] = open.shift() as [number, number];
    if (v === ends[1]) break;
    if (c > (cost.get(v) ?? Infinity)) continue;
    for (const u of nb[v]) {
      const off = offLine(u);
      if (off > radius) continue;
      const nc =
        c +
        Math.hypot(
          P[u * 3] - P[v * 3],
          P[u * 3 + 1] - P[v * 3 + 1],
          P[u * 3 + 2] - P[v * 3 + 2],
        ) +
        4 * off;
      if (nc < (cost.get(u) ?? Infinity)) {
        cost.set(u, nc);
        prev.set(u, v);
        open.push([nc, u]);
      }
    }
  }
  if (ends[0] !== ends[1] && !prev.has(ends[1]))
    throw fail(
      "fixed.crease",
      "the stroke does not run over the surface within the radius",
      "fixed",
      "give stroke points on the surface, or a larger radius",
    );
  const path: number[] = [];
  for (let v = ends[1]; v !== ends[0]; v = prev.get(v) as number) path.push(v);
  path.push(ends[0]);
  return path.reverse();
}

export interface Moved {
  max: number;
  mean: number;
  vertices: number;
  /** Where the largest move is. */
  at: Vec3;
  /** The named region (or face group) at the largest move. */
  where: string;
}

/** Measures a displacement field. */
export function measure(f: FixedMesh, D: Float64Array): Moved {
  let max = 0,
    sum = 0,
    n = 0,
    vmax = 0;
  for (let v = 0; v < vcount(f); v++) {
    const l = Math.hypot(D[v * 3], D[v * 3 + 1], D[v * 3 + 2]);
    if (l > 1e-9) {
      n++;
      sum += l;
      if (l > max) {
        max = l;
        vmax = v;
      }
    }
  }
  return {
    max,
    mean: n ? sum / n : 0,
    vertices: n,
    at: pt(f.positions, vmax),
    where: placeOf(f, vmax),
  };
}

/** The smallest named region holding a vertex, else the face group of a face round it. */
export function placeOf(f: FixedMesh, v: number): string {
  let best = "";
  let size = Infinity;
  for (const r of f.regions)
    if (r.vertices.length < size && binHas(r.vertices, v)) {
      best = r.name;
      size = r.vertices.length;
    }
  if (best) return best;
  const t = f.triangles.indexOf(v);
  return t >= 0 ? (f.groups[f.faceGroup[Math.floor(t / 3)]] ?? "?") : "?";
}

function binHas(a: Uint32Array, v: number): boolean {
  let lo = 0,
    hi = a.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (a[mid] === v) return true;
    if (a[mid] < v) lo = mid + 1;
    else hi = mid - 1;
  }
  return false;
}

/** Positions after D scaled by k, and whether the surface stays clear. */
function tryScale(
  f: FixedMesh,
  D: Float64Array,
  k: number,
  before: number,
): {
  P: Float64Array;
  ok: boolean;
  message: string;
  at?: Vec3;
  where?: string;
} {
  const O = f.positions;
  const P = Float64Array.from(O);
  for (let i = 0; i < P.length; i++) P[i] += D[i] * k;
  const T = f.triangles;
  for (let t = 0; t < T.length; t += 3) {
    const n0 = triN(O, T[t], T[t + 1], T[t + 2]);
    const n1 = triN(P, T[t], T[t + 1], T[t + 2]);
    if (n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2] <= 0) {
      return {
        P,
        ok: false,
        message: "a face folds over",
        at: pt(P, T[t]),
        where: placeOf(f, T[t]),
      };
    }
  }
  const c = checkMesh(toRegionMesh(f, P));
  const flt = c.faults.find((x) => x.kind === "self-intersection");
  if (c.counts["self-intersection"] <= before)
    return { P, ok: true, message: "" };
  return {
    P,
    ok: false,
    message: c.message,
    at: flt?.at,
    where: flt?.region,
  };
}

/** Self-intersections the mesh already has (an imported mesh may carry some; only new ones are refused). */
function crossingsNow(f: FixedMesh): number {
  return checkMesh(toRegionMesh(f)).counts["self-intersection"];
}

function triN(P: ArrayLike<number>, a: number, b: number, c: number): Vec3 {
  const u = [
    P[b * 3] - P[a * 3],
    P[b * 3 + 1] - P[a * 3 + 1],
    P[b * 3 + 2] - P[a * 3 + 2],
  ];
  const w = [
    P[c * 3] - P[a * 3],
    P[c * 3 + 1] - P[a * 3 + 1],
    P[c * 3 + 2] - P[a * 3 + 2],
  ];
  return [
    u[1] * w[2] - u[2] * w[1],
    u[2] * w[0] - u[0] * w[2],
    u[0] * w[1] - u[1] * w[0],
  ];
}

/**
 * Applies a displacement field to `f` in place after checking it. `label` names the statement
 * in the refusal. Returns the measured move.
 */
export function applyField(
  f: FixedMesh,
  D: Float64Array,
  label: string,
  what: "by" | "amount" | "metres" = "amount",
): Moved {
  const before = crossingsNow(f);
  const full = tryScale(f, D, 1, before);
  if (!full.ok) {
    let lo = 0,
      hi = 1;
    for (let i = 0; i < 6; i++) {
      const mid = (lo + hi) / 2;
      if (tryScale(f, D, mid, before).ok) lo = mid;
      else hi = mid;
    }
    throw fail(
      "fixed.crossing",
      `${label} would make the surface cross itself (${full.message})`,
      `${full.where ?? "?"} at ${full.at ? at3(full.at) : "?"}`,
      lo > 0
        ? `the largest ${what} that keeps it clear is ${Math.floor(lo * 100)} % of the stated one; or give a larger radius`
        : `give a smaller ${what} or a larger radius`,
    );
  }
  const moved = measure(f, D);
  f.positions = full.P;
  return moved;
}

/** One sculpt statement on `f` (in place). Returns reply lines. */
export function sculptFixed(f: FixedMesh, s: SculptStatement): string[] {
  if (!(s.radius >= 0))
    throw fail(
      "fixed.radius",
      "radius must be 0 m or more",
      "fixed",
      "give radius in metres over the surface, for example 0.02",
    );
  const { D, path, what } = displace(f, s);
  const sym = s.symmetric ?? true;
  const pairs = sym ? symmetrize(f, D) : 0;
  const moved = applyField(
    f,
    D,
    `${s.sculpt} on ${what}`,
    s.sculpt === "move" ? "by" : "amount",
  );
  const lines = [
    `${s.sculpt} on ${what}${sym ? ` (symmetric, ${pairs} mirror pairs)` : ""}: moved ${moved.vertices} vertices, largest ${m(moved.max)} at ${at3(moved.at)} (${moved.where}), mean ${m(moved.mean)}.`,
  ];
  if (path) {
    const hard = Array.from(f.hardEdges);
    const add = (p: number[]) => {
      for (let i = 0; i + 1 < p.length; i++)
        hard.push(Math.min(p[i], p[i + 1]), Math.max(p[i], p[i + 1]));
    };
    add(path);
    let mirrored = 0;
    if (sym) {
      const mp = path.map((v) => f.mirror[v]);
      if (mp.every((u) => u >= 0) && mp.some((u, i) => u !== path[i])) {
        add(mp);
        mirrored = 1;
      }
    }
    f.hardEdges = Uint32Array.from(hard);
    lines.push(
      `crease line: ${path.length - 1} edges marked hard${mirrored ? ", and its mirror" : ""}.`,
    );
  }
  return lines;
}
