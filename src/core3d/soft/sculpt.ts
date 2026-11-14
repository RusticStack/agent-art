// Sculpt operations on a soft body, as statements: move, inflate, flatten, crease, pinch,
// smooth. Each is addressed by a region, a named landmark, a point (the nearest surface point)
// or a stroke (a list of points), with a radius and a falloff. `symmetry: "x"` applies the same
// statement mirrored across X = 0 and keeps mirrored vertex pairs exactly equal.
// Vertices only move; connectivity never changes (a crease also marks its line hard).
// Every operation reports how far it moved the surface (largest and mean) and refuses when the
// surface would cross itself, naming where and the largest amount that keeps it clear.
import { KernelError } from "../kernel/exact/errors.ts";
import { checkMesh } from "../kernel/mesh/validity.ts";
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import {
  add,
  at3,
  closestOnPolyline,
  cross,
  dist,
  dot,
  metres,
  mul,
  norm,
  PointGrid,
  pointOf,
  sub,
  vertexNeighbours,
  vertexNormals,
} from "./geom.ts";
import type { NamedLine, SoftBody } from "./types.ts";

export type Falloff = "smooth" | "linear" | "sharp" | "flat";

export interface SculptWhere {
  /** Region name, full (`pod:span1.top`) or the role after the body's op. */
  region?: string;
  /** A landmark of the body by name. */
  landmark?: string;
  /** A position; the operation centres on the nearest surface point. */
  point?: Vec3;
  /** A stroke: points in metres (each is moved onto the surface first). */
  stroke?: Vec3[];
}

export interface SculptOp {
  op: "move" | "inflate" | "flatten" | "crease" | "pinch" | "smooth";
  where: SculptWhere;
  /** Reach of the falloff beyond the target, metres. */
  radius: number;
  falloff?: Falloff;
  /** move: displacement, metres. */
  by?: Vec3;
  /** inflate: metres along the normal (negative deflates); crease: depth in metres (negative raises a ridge); pinch: 0..1; smooth: passes (default 3). */
  amount?: number;
  /** flatten: the plane (default: fitted to the weighted area). */
  plane?: { point?: Vec3; normal?: Vec3 };
  /** crease: name of the new line (default crease1, crease2, ...). */
  name?: string;
  symmetry?: "x" | false;
}

const fail = (
  code: `${string}.${string}`,
  cause: string,
  place: string,
  retry: string,
) => new KernelError(code, cause, place, retry);

function fall(x: number, f: Falloff): number {
  if (x >= 1) return 0;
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

const swapWords = (s: string): string =>
  s.replace(/left|right/g, (w) => (w === "left" ? "right" : "left"));
const mirrorX = (p: Vec3): Vec3 => [-p[0], p[1], p[2]];

/** The target of a statement as a distance function over the body, with the target points. */
function target(
  body: SoftBody,
  op: string,
  w: SculptWhere,
  mirrored: boolean,
): { d: (p: Vec3) => number; pts: Vec3[]; stroke?: Vec3[] } {
  const m = body.mesh;
  const P = m.positions;
  if (w.region) {
    let name = w.region.includes(":") ? w.region : `${op}:${w.region}`;
    if (mirrored)
      name = `${name.slice(0, name.indexOf(":") + 1)}${swapWords(name.slice(name.indexOf(":") + 1))}`;
    const r = m.regions.findIndex((x) => x.name === name);
    if (r < 0)
      throw fail(
        "sculpt.where",
        `no region ${name}`,
        op,
        `regions: ${m.regions
          .map((x) => x.name)
          .slice(0, 14)
          .join(", ")}`,
      );
    const vs = new Set<number>();
    for (let t = 0; t < m.region.length; t++)
      if (m.region[t] === r)
        for (let k = 0; k < 3; k++) vs.add(m.triangles[t * 3 + k]);
    const flat: number[] = [];
    for (const v of vs) flat.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]);
    const grid = new PointGrid(flat, 0.02);
    return {
      pts: [...vs].map((v) => pointOf(P, v)),
      d: (p) => {
        const i = grid.nearest(p);
        return i < 0
          ? Infinity
          : Math.hypot(
              flat[i * 3] - p[0],
              flat[i * 3 + 1] - p[1],
              flat[i * 3 + 2] - p[2],
            );
      },
    };
  }
  if (w.landmark) {
    const l = body.landmarks.find(
      (x) => x.name === w.landmark || x.name.endsWith(`.${w.landmark}`),
    );
    if (!l)
      throw fail(
        "sculpt.where",
        `no landmark ${w.landmark}`,
        op,
        `landmarks: ${body.landmarks.map((x) => x.name).join(", ") || "none (state landmarks on the skin)"}`,
      );
    const at = mirrored ? mirrorX(l.at) : l.at;
    return { pts: [at], d: (p) => dist(p, at) };
  }
  if (w.point) {
    const g = mirrored ? mirrorX(w.point) : w.point;
    let best = 0;
    let bd = Infinity;
    for (let v = 0; v < P.length / 3; v++) {
      const d = Math.hypot(
        P[v * 3] - g[0],
        P[v * 3 + 1] - g[1],
        P[v * 3 + 2] - g[2],
      );
      if (d < bd) {
        bd = d;
        best = v;
      }
    }
    const at = pointOf(P, best);
    return { pts: [at], d: (p) => dist(p, at) };
  }
  if (w.stroke && w.stroke.length) {
    const s = mirrored ? w.stroke.map(mirrorX) : w.stroke;
    return { pts: s, stroke: s, d: (p) => closestOnPolyline(p, s).d };
  }
  throw fail(
    "sculpt.where",
    "the statement has no target",
    op,
    'where: { region: "span1.top" } or { landmark } or { point: [x, y, z] } or { stroke: [[x,y,z], ...] }',
  );
}

/** Displacements of one statement for one target (not yet scaled or checked). */
function displace(
  body: SoftBody,
  op: string,
  s: SculptOp,
  mirrored: boolean,
): { D: Float64Array; W: Float64Array; path?: number[] } {
  const m = body.mesh;
  const P = m.positions;
  const V = P.length / 3;
  const tg = target(body, op, s.where, mirrored);
  const f: Falloff = s.falloff ?? (s.op === "crease" ? "linear" : "smooth");
  const W = new Float64Array(V);
  const r = Math.max(1e-9, s.radius);
  for (let v = 0; v < V; v++) W[v] = fall(tg.d(pointOf(P, v)) / r, f);
  const D = new Float64Array(V * 3);
  const N = vertexNormals(m);
  const nrm = (v: number): Vec3 => [N[v * 3], N[v * 3 + 1], N[v * 3 + 2]];
  const set = (v: number, d: Vec3) => {
    D[v * 3] = d[0];
    D[v * 3 + 1] = d[1];
    D[v * 3 + 2] = d[2];
  };
  if (s.op === "move") {
    const by = s.by ?? [0, 0, 0];
    const b = mirrored ? mirrorX(by) : by;
    for (let v = 0; v < V; v++) if (W[v] > 0) set(v, mul(b, W[v]));
  } else if (s.op === "inflate") {
    const a = s.amount ?? 0;
    for (let v = 0; v < V; v++) if (W[v] > 0) set(v, mul(nrm(v), a * W[v]));
  } else if (s.op === "flatten") {
    let pt: Vec3 = [0, 0, 0];
    let n: Vec3 = [0, 0, 0];
    let ws = 0;
    for (let v = 0; v < V; v++)
      if (W[v] > 0) {
        pt = add(pt, mul(pointOf(P, v), W[v]));
        n = add(n, mul(nrm(v), W[v]));
        ws += W[v];
      }
    if (!(ws > 0)) return { D, W };
    let plane = { point: mul(pt, 1 / ws), normal: norm(n) };
    if (s.plane) {
      const sp = {
        point: s.plane.point ?? plane.point,
        normal: norm(s.plane.normal ?? plane.normal),
      };
      plane = mirrored
        ? { point: mirrorX(sp.point), normal: mirrorX(sp.normal) }
        : sp;
    }
    for (let v = 0; v < V; v++)
      if (W[v] > 0) {
        const p = pointOf(P, v);
        set(
          v,
          mul(plane.normal, -dot(sub(p, plane.point), plane.normal) * W[v]),
        );
      }
  } else if (s.op === "pinch") {
    const a = Math.max(0, Math.min(1, s.amount ?? 0.5));
    for (let v = 0; v < V; v++)
      if (W[v] > 0) {
        const p = pointOf(P, v);
        let q = tg.pts[0];
        if (tg.stroke) q = closestOnPolyline(p, tg.stroke).q;
        else {
          let bd = Infinity;
          for (const c of tg.pts) {
            const d = dist(p, c);
            if (d < bd) {
              bd = d;
              q = c;
            }
          }
        }
        const n = nrm(v);
        let d = sub(q, p);
        d = sub(d, mul(n, dot(d, n)));
        set(v, mul(d, a * W[v]));
      }
  } else if (s.op === "smooth") {
    const nb = vertexNeighbours(m);
    const passes = Math.max(1, Math.round(s.amount ?? 3));
    const Q = Float64Array.from(P);
    const step = (lam: number) => {
      const R = Float64Array.from(Q);
      for (let v = 0; v < V; v++) {
        if (!(W[v] > 0) || !nb[v].length) continue;
        const c: Vec3 = [0, 0, 0];
        for (const u of nb[v])
          for (let k = 0; k < 3; k++) c[k] += Q[u * 3 + k] / nb[v].length;
        for (let k = 0; k < 3; k++)
          R[v * 3 + k] = Q[v * 3 + k] + lam * W[v] * (c[k] - Q[v * 3 + k]);
      }
      Q.set(R);
    };
    for (let i = 0; i < passes; i++) {
      step(0.5);
      step(-0.53);
    }
    for (let i = 0; i < D.length; i++) D[i] = Q[i] - P[i];
  } else if (s.op === "crease") {
    if (!tg.stroke || tg.stroke.length < 2)
      throw fail(
        "sculpt.crease",
        "a crease needs a stroke of at least 2 points",
        op,
        "where: { stroke: [[x, y, z], [x, y, z]] }",
      );
    const depth = s.amount ?? 0;
    for (let v = 0; v < V; v++)
      if (W[v] > 0) set(v, mul(nrm(v), -depth * W[v]));
    // the crease line: the cheapest edge path near the stroke, from end to end
    const nb = vertexNeighbours(m);
    const grid = new PointGrid(P, Math.max(r, 1e-3));
    const ends = tg.stroke.map((q) => grid.nearest(q));
    const path: number[] = [ends[0]];
    for (let i = 0; i + 1 < ends.length; i++) {
      const goal = ends[i + 1];
      const segA = tg.stroke[i];
      const segB = tg.stroke[i + 1];
      const cost = new Map<number, number>([[ends[i], 0]]);
      const prev = new Map<number, number>();
      const open: [number, number][] = [[0, ends[i]]];
      while (open.length) {
        open.sort((a, b) => a[0] - b[0]);
        const [c, v] = open.shift() as [number, number];
        if (v === goal) break;
        if (c > (cost.get(v) ?? Infinity)) continue;
        for (const u of nb[v]) {
          const off = closestOnPolyline(pointOf(P, u), [segA, segB]).d;
          if (off > r) continue;
          const nc = c + dist(pointOf(P, u), pointOf(P, v)) + 4 * off;
          if (nc < (cost.get(u) ?? Infinity)) {
            cost.set(u, nc);
            prev.set(u, v);
            open.push([nc, u]);
          }
        }
      }
      if (!prev.has(goal) && goal !== ends[i])
        throw fail(
          "sculpt.crease",
          "the stroke does not run over the surface within the radius",
          `${op}, between stroke points ${i + 1} and ${i + 2}`,
          "give stroke points on the surface, or a larger radius",
        );
      const seg: number[] = [];
      for (let v = goal; v !== ends[i]; v = prev.get(v) as number) seg.push(v);
      path.push(...seg.reverse());
    }
    return { D, W, path };
  }
  return { D, W };
}

export interface SculptResult extends SoftBody {
  moved: { max: number; mean: number; vertices: number };
}

function mirrorPartners(P: Float64Array): Int32Array {
  const V = P.length / 3;
  const grid = new PointGrid(P, 0.01);
  const out = new Int32Array(V).fill(-1);
  for (let v = 0; v < V; v++) {
    const q: Vec3 = [-P[v * 3], P[v * 3 + 1], P[v * 3 + 2]];
    const c = grid.within(q, 1e-6);
    if (c.length) out[v] = c[0];
  }
  return out;
}

/** Positions after applying displacement D scaled by k; returns the check of that surface. */
function tryScale(
  m: RegionMesh,
  D: Float64Array,
  k: number,
): {
  P: Float64Array;
  ok: boolean;
  message: string;
  at?: Vec3;
  region?: string;
} {
  const P = Float64Array.from(m.positions);
  for (let i = 0; i < P.length; i++) P[i] += D[i] * k;
  const mm: RegionMesh = { ...m, positions: P };
  // a triangle turned over counts as a fold even before it crosses anything
  for (let t = 0; t < m.triangles.length; t += 3) {
    const n0 = cross(
      sub(
        pointOf(m.positions, m.triangles[t + 1]),
        pointOf(m.positions, m.triangles[t]),
      ),
      sub(
        pointOf(m.positions, m.triangles[t + 2]),
        pointOf(m.positions, m.triangles[t]),
      ),
    );
    const n1 = cross(
      sub(pointOf(P, m.triangles[t + 1]), pointOf(P, m.triangles[t])),
      sub(pointOf(P, m.triangles[t + 2]), pointOf(P, m.triangles[t])),
    );
    if (dot(n0, n1) <= 0) {
      const a = pointOf(P, m.triangles[t]);
      return {
        P,
        ok: false,
        message: "a triangle folds over",
        at: a,
        region: m.regions[m.region[t / 3]].name,
      };
    }
  }
  const c = checkMesh(mm);
  const f = c.faults[0];
  return { P, ok: c.ok, message: c.message, at: f?.at, region: f?.region };
}

/** Applies one sculpt statement to a body. `op` names the body (its regions are `<op>:...`). */
export function sculpt(body: SoftBody, op: string, s: SculptOp): SculptResult {
  const m = body.mesh;
  if (!(s.radius >= 0))
    throw fail(
      "sculpt.radius",
      "radius must be 0 m or more",
      op,
      "give radius in metres, for example 0.05",
    );
  const V = m.positions.length / 3;
  const a = displace(body, op, s, false);
  let D = a.D;
  const paths: number[][] = a.path ? [a.path] : [];
  let pairs = 0;
  if (s.symmetry === "x") {
    const b = displace(body, op, s, true);
    if (b.path) paths.push(b.path);
    D = new Float64Array(V * 3);
    for (let v = 0; v < V; v++) {
      const src = a.W[v] >= b.W[v] ? a.D : b.D;
      for (let k = 0; k < 3; k++) D[v * 3 + k] = src[v * 3 + k];
    }
    // exact symmetry: every mirrored pair takes the + side's move, mirrored
    const partner = mirrorPartners(m.positions);
    for (let v = 0; v < V; v++) {
      const u = partner[v];
      if (u < 0 || m.positions[v * 3] <= 0) continue;
      pairs++;
      D[u * 3] = -D[v * 3];
      D[u * 3 + 1] = D[v * 3 + 1];
      D[u * 3 + 2] = D[v * 3 + 2];
    }
    for (let v = 0; v < V; v++) if (partner[v] === v) D[v * 3] = 0;
  }
  const full = tryScale(m, D, 1);
  if (!full.ok) {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 6; i++) {
      const mid = (lo + hi) / 2;
      if (tryScale(m, D, mid).ok) lo = mid;
      else hi = mid;
    }
    const what = s.op === "move" ? "by" : "amount";
    throw fail(
      "sculpt.crossing",
      `${s.op} would make the surface cross itself (${full.message})`,
      `${op}, region ${full.region ?? "?"} at ${full.at ? at3(full.at) : "?"}`,
      lo > 0
        ? `the largest ${what} that keeps it clear is ${Math.floor(lo * 100)} % of the stated one; or give a larger radius`
        : `give a smaller ${what} or a larger radius`,
    );
  }
  let max = 0;
  let sum = 0;
  let n = 0;
  for (let v = 0; v < V; v++) {
    const l = Math.hypot(D[v * 3], D[v * 3 + 1], D[v * 3 + 2]);
    if (l > 1e-12) {
      max = Math.max(max, l);
      sum += l;
      n++;
    }
  }
  const mesh: RegionMesh = {
    ...m,
    positions: full.P,
    region: m.region,
    triangles: m.triangles,
  };
  // crease lines become hard edges and named lines
  const lines: NamedLine[] = body.lines.map((l) => ({ ...l }));
  const hard = Array.from(m.hardEdges);
  const count = lines.filter((l) => l.kind === "crease").length;
  paths.forEach((path, i) => {
    for (let q = 0; q + 1 < path.length; q++)
      hard.push(Math.min(path[q], path[q + 1]), Math.max(path[q], path[q + 1]));
    const base = s.name ?? `crease${count + 1}`;
    lines.push({
      name: `${op}:crease.${base}${i ? ".m" : ""}`,
      kind: "crease",
      points: path.map((v) => pointOf(full.P, v)),
    });
  });
  mesh.hardEdges = Uint32Array.from(hard);
  mesh.check = checkMesh(mesh);
  // lines and landmarks follow the surface: each point moves with its nearest vertex
  const grid = new PointGrid(m.positions, 0.01);
  const follow = (p: Vec3): Vec3 => {
    const v = grid.nearest(p);
    return v < 0
      ? p
      : [p[0] + D[v * 3], p[1] + D[v * 3 + 1], p[2] + D[v * 3 + 2]];
  };
  const moved = { max, mean: n ? sum / n : 0, vertices: n };
  return {
    mesh,
    lines: lines.map((l) =>
      l.kind === "crease" && paths.length
        ? l
        : { ...l, points: l.points.map(follow) },
    ),
    landmarks: body.landmarks.map((l) => ({ ...l, at: follow(l.at) })),
    param: body.param,
    // a skin keeps its structure (its spec and the positions it was built with); a join's
    // parts no longer describe the moved surface
    structure: body.structure?.kind === "skin" ? body.structure : undefined,
    moved,
    report: [
      `${s.op} on ${op}: moved ${n} vertices, largest ${metres(max)}, mean ${metres(moved.mean)}${s.symmetry === "x" ? `, symmetric (${pairs} mirrored pairs)` : ""}; ${mesh.check.ok ? "closed and valid" : `NOT valid: ${mesh.check.message}`}.`,
      ...(paths.length
        ? [
            `crease line: ${lines
              .filter((l) => l.kind === "crease")
              .slice(-paths.length)
              .map((l) => l.name)
              .join(", ")} (hard edges).`,
          ]
        : []),
    ],
  };
}

/** Several statements in order (one call, many operations). */
export function sculptAll(
  body: SoftBody,
  op: string,
  ops: SculptOp[],
): SculptResult {
  let b: SculptResult = { ...body, moved: { max: 0, mean: 0, vertices: 0 } };
  const report: string[] = [];
  ops.forEach((s, i) => {
    try {
      b = sculpt(b, op, s);
    } catch (e) {
      if (e instanceof KernelError)
        throw new KernelError(
          e.code,
          `statement ${i + 1} (${s.op}): ${e.message}`,
          "",
          "",
        );
      throw e;
    }
    report.push(...b.report);
  });
  // moved over the whole list: final positions against the body as given (same vertices)
  const O = body.mesh.positions;
  const P = b.mesh.positions;
  let max = 0;
  let sum = 0;
  let n = 0;
  for (let v = 0; v < O.length / 3; v++) {
    const d = Math.hypot(
      P[v * 3] - O[v * 3],
      P[v * 3 + 1] - O[v * 3 + 1],
      P[v * 3 + 2] - O[v * 3 + 2],
    );
    if (d <= 1e-9) continue;
    max = Math.max(max, d);
    sum += d;
    n++;
  }
  return { ...b, report, moved: { max, mean: n ? sum / n : 0, vertices: n } };
}
