// Proportion handles on a frozen mesh: a length between two landmarks, a width between two
// landmarks, a girth round a ring, each stated in metres. The handle solves the vertex moves
// (a few passes until the measure is within 0.1 mm) and applies them as one checked move,
// symmetric across X = 0 by default.
//   length: vertices slide along the line from -> to by their share of the way (0 at `from`,
//           all of the change at and beyond `to`), so rings across the line stay round.
//   width:  the two sides move apart along from -> to, each with a falloff over the surface.
//   girth:  the ring (the slice of the surface through the landmark across `axis`) grows or
//           shrinks about its centre, fading over `radius` along the axis.
import type { Vec3 } from "../../kernel/mesh/types.ts";
import {
  at3,
  fail,
  findLandmark,
  type FixedMesh,
  landmarkAt,
  m,
  pointOnFace,
  regionVertices,
  surfaceDistance,
  vcount,
} from "./mesh.ts";
import { seedsOf } from "./names.ts";
import { applyField, type Falloff, fall, symmetrize } from "./sculpt.ts";

export interface HandleStatement {
  handle: "length" | "width" | "girth";
  /** length, width: the two landmarks. */
  from?: string;
  to?: string;
  /** girth: the landmark the ring passes through. */
  at?: string;
  /** girth: the direction across the ring (default from -> to of `along`, else +Y). */
  axis?: Vec3;
  along?: [string, string];
  /** The wanted value, metres. */
  metres: number;
  /** width, girth: reach of the change over the surface (width) or along the axis (girth), metres. */
  radius?: number;
  falloff?: Falloff;
  /** Only vertices in this region move (length: the limb to stretch). */
  within?: string;
  /** Mirror across X = 0 (default true). */
  symmetric?: boolean;
}

const dist = (a: Vec3, b: Vec3) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const unit = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

function mask(f: FixedMesh, within?: string): Uint8Array {
  const V = vcount(f);
  const k = new Uint8Array(V).fill(within ? 0 : 1);
  if (within) for (const v of regionVertices(f, within)) k[v] = 1;
  return k;
}

/** The ring through a point across an axis: its length (metres), centre and loop points. */
export function ringAt(
  f: FixedMesh,
  P: ArrayLike<number>,
  through: Vec3,
  axis: Vec3,
): { length: number; centre: Vec3; points: Vec3[] } {
  const n = unit(axis);
  const T = f.triangles;
  const h = (v: number) =>
    (P[v * 3] - through[0]) * n[0] +
    (P[v * 3 + 1] - through[1]) * n[1] +
    (P[v * 3 + 2] - through[2]) * n[2];
  // segments keyed by the mesh edges they cross
  const cross = new Map<string, Vec3>();
  const segs: [string, string][] = [];
  const edgeKey = (a: number, b: number) => (a < b ? `${a}_${b}` : `${b}_${a}`);
  for (let t = 0; t < T.length; t += 3) {
    const keys: string[] = [];
    for (let k = 0; k < 3; k++) {
      const a = T[t + k];
      const b = T[t + ((k + 1) % 3)];
      const ha = h(a);
      const hb = h(b);
      if ((ha < 0 && hb >= 0) || (ha >= 0 && hb < 0)) {
        const key = edgeKey(a, b);
        if (!cross.has(key)) {
          const s = ha / (ha - hb);
          cross.set(key, [
            P[a * 3] + (P[b * 3] - P[a * 3]) * s,
            P[a * 3 + 1] + (P[b * 3 + 1] - P[a * 3 + 1]) * s,
            P[a * 3 + 2] + (P[b * 3 + 2] - P[a * 3 + 2]) * s,
          ]);
        }
        keys.push(key);
      }
    }
    if (keys.length === 2) segs.push([keys[0], keys[1]]);
  }
  // loops: connected segments; keep the one nearest the point
  const adj = new Map<string, string[]>();
  for (const [a, b] of segs) {
    adj.set(a, [...(adj.get(a) ?? []), b]);
    adj.set(b, [...(adj.get(b) ?? []), a]);
  }
  const seen = new Set<string>();
  let best: { length: number; centre: Vec3; points: Vec3[]; d: number } | null =
    null;
  for (const start of adj.keys()) {
    if (seen.has(start)) continue;
    const loop: string[] = [];
    const stack = [start];
    seen.add(start);
    while (stack.length) {
      const k = stack.pop() as string;
      loop.push(k);
      for (const u of adj.get(k) ?? [])
        if (!seen.has(u)) {
          seen.add(u);
          stack.push(u);
        }
    }
    let length = 0;
    const c: Vec3 = [0, 0, 0];
    let d = Infinity;
    const inLoop = new Set(loop);
    for (const [a, b] of segs) {
      if (!inLoop.has(a)) continue;
      const pa = cross.get(a) as Vec3;
      const pb = cross.get(b) as Vec3;
      const l = dist(pa, pb);
      length += l;
      for (let k = 0; k < 3; k++) c[k] += ((pa[k] + pb[k]) / 2) * l;
      d = Math.min(d, dist(pa, through));
    }
    if (length > 0 && (!best || d < best.d))
      best = {
        length,
        centre: [c[0] / length, c[1] / length, c[2] / length],
        points: loop.map((k) => cross.get(k) as Vec3),
        d,
      };
  }
  if (!best)
    throw fail(
      "fixed.girth",
      "no ring of the surface crosses that place",
      `at ${at3(through)}`,
      "give a landmark on the surface and an axis along the limb",
    );
  return { length: best.length, centre: best.centre, points: best.points };
}

interface Solver {
  measure: (P: Float64Array) => number;
  /** Field that changes the measure by about `delta` from these positions. */
  field: (P: Float64Array, delta: number) => Float64Array;
}

function solve(
  f: FixedMesh,
  s: Solver,
  want: number,
): { D: Float64Array; got: number } {
  const O = f.positions;
  const P = Float64Array.from(O);
  for (let i = 0; i < 8; i++) {
    const cur = s.measure(P);
    if (Math.abs(cur - want) < 1e-4) break;
    const D = s.field(P, want - cur);
    for (let k = 0; k < P.length; k++) P[k] += D[k];
  }
  const D = new Float64Array(P.length);
  for (let k = 0; k < P.length; k++) D[k] = P[k] - O[k];
  return { D, got: s.measure(P) };
}

/** One proportion handle on `f` (in place). Returns reply lines. */
export function handleFixed(f: FixedMesh, s: HandleStatement): string[] {
  if (!(s.metres > 0))
    throw fail(
      "fixed.handle",
      `${s.handle} needs metres above 0 (got ${String(s.metres)})`,
      "fixed",
      `{ handle: "${s.handle}", ..., metres: 0.25 }`,
    );
  const V = vcount(f);
  const keep = mask(f, s.within);
  let solver: Solver;
  let label: string;
  if (s.handle === "length" || s.handle === "width") {
    if (!s.from || !s.to)
      throw fail(
        "fixed.handle",
        `${s.handle} needs two landmarks, from and to`,
        "fixed",
        `{ handle: "${s.handle}", from: "chin", to: "crown", metres: 0.24 }`,
      );
    const a = s.from;
    const b = s.to;
    findLandmark(f, a);
    findLandmark(f, b);
    label = `${s.handle} ${a} to ${b}`;
    const measure = (P: Float64Array) =>
      dist(landmarkAt(f, a, P), landmarkAt(f, b, P));
    if (s.handle === "length") {
      solver = {
        measure,
        field: (P, delta) => {
          const A = landmarkAt(f, a, P);
          const B = landmarkAt(f, b, P);
          const L = dist(A, B);
          const u = unit(sub(B, A));
          const D = new Float64Array(V * 3);
          for (let v = 0; v < V; v++) {
            if (!keep[v]) continue;
            const t = Math.max(
              0,
              Math.min(
                1,
                ((P[v * 3] - A[0]) * u[0] +
                  (P[v * 3 + 1] - A[1]) * u[1] +
                  (P[v * 3 + 2] - A[2]) * u[2]) /
                  L,
              ),
            );
            for (let k = 0; k < 3; k++) D[v * 3 + k] = u[k] * delta * t;
          }
          return D;
        },
      };
    } else {
      const r = s.radius;
      if (!(r !== undefined && r > 0))
        throw fail(
          "fixed.handle",
          "width needs radius: how far over the surface each side moves with its landmark",
          label,
          `{ handle: "width", from: "${a}", to: "${b}", metres: ${s.metres}, radius: 0.04 }`,
        );
      const fo = s.falloff ?? "smooth";
      solver = {
        measure,
        field: (P, delta) => {
          const A = landmarkAt(f, a, P);
          const B = landmarkAt(f, b, P);
          const u = unit(sub(B, A));
          const g = { positions: P, triangles: f.triangles };
          const da = surfaceDistance(g, seedsOn(f, a, P), { limit: r });
          const db = surfaceDistance(g, seedsOn(f, b, P), { limit: r });
          const D = new Float64Array(V * 3);
          for (let v = 0; v < V; v++) {
            if (!keep[v]) continue;
            const wa = fall(da[v] / r, fo);
            const wb = fall(db[v] / r, fo);
            const w = wb >= wa ? wb : -wa;
            for (let k = 0; k < 3; k++) D[v * 3 + k] = (u[k] * delta * w) / 2;
          }
          return D;
        },
      };
    }
  } else if (s.handle === "girth") {
    if (!s.at)
      throw fail(
        "fixed.handle",
        "girth needs at: the landmark the ring passes through",
        "fixed",
        '{ handle: "girth", at: "left_knee", along: ["left_hip", "left_ankle"], metres: 0.36, radius: 0.08 }',
      );
    const r = s.radius ?? 0;
    if (!(r > 0))
      throw fail(
        "fixed.handle",
        "girth needs radius: how far along the axis the change fades out",
        `girth at ${s.at}`,
        `{ handle: "girth", at: "${s.at}", metres: ${s.metres}, radius: 0.06 }`,
      );
    const at = s.at;
    const fo = s.falloff ?? "smooth";
    const axisOf = (P: Float64Array): Vec3 =>
      s.axis
        ? unit(s.axis)
        : s.along
          ? unit(
              sub(landmarkAt(f, s.along[1], P), landmarkAt(f, s.along[0], P)),
            )
          : [0, 1, 0];
    label = `girth at ${at}`;
    solver = {
      measure: (P) => ringAt(f, P, landmarkAt(f, at, P), axisOf(P)).length,
      field: (P, delta) => {
        const n = axisOf(P);
        const ring = ringAt(f, P, landmarkAt(f, at, P), n);
        const k = (ring.length + delta) / ring.length - 1;
        const c = ring.centre;
        // only the piece of surface round this ring (not another limb the plane also cuts)
        const reach = ring.length / 2 + r;
        const g = { positions: P, triangles: f.triangles };
        const dl = surfaceDistance(g, seedsOn(f, at, P), { limit: reach });
        const D = new Float64Array(V * 3);
        for (let v = 0; v < V; v++) {
          if (!keep[v] || !(dl[v] <= reach)) continue;
          const q: Vec3 = [
            P[v * 3] - c[0],
            P[v * 3 + 1] - c[1],
            P[v * 3 + 2] - c[2],
          ];
          const h = q[0] * n[0] + q[1] * n[1] + q[2] * n[2];
          const w = fall(Math.abs(h) / r, fo);
          if (!(w > 0)) continue;
          for (let j = 0; j < 3; j++) D[v * 3 + j] = (q[j] - n[j] * h) * k * w;
        }
        return D;
      },
    };
  } else
    throw fail(
      "fixed.handle",
      `no handle "${String(s.handle)}"`,
      "fixed",
      "handle: length | width | girth",
    );
  const before = solver.measure(f.positions);
  const { D } = solve(f, solver, s.metres);
  const sym = s.symmetric ?? true;
  if (sym) symmetrize(f, D);
  const moved = applyField(f, D, label, "metres");
  const after = solver.measure(f.positions);
  const pct = ((after - before) / before) * 100;
  return [
    `${label}: ${m(before)} -> ${m(after)} (${pct >= 0 ? "+" : ""}${pct.toFixed(1)} %; wanted ${m(s.metres)})${sym ? ", symmetric" : ""}; moved ${moved.vertices} vertices, largest ${m(moved.max)} at ${at3(moved.at)} (${moved.where}), mean ${m(moved.mean)}.`,
  ];
}

/** Surface-distance seeds of a landmark on given positions. */
function seedsOn(f: FixedMesh, name: string, P: Float64Array) {
  if (P === f.positions) return seedsOf(f, name);
  const l = findLandmark(f, name);
  const p = pointOnFace(f, l, P);
  return [0, 1, 2].map((k) => {
    const v = f.triangles[l.face * 3 + k];
    return {
      vertex: v,
      d: Math.hypot(P[v * 3] - p[0], P[v * 3 + 1] - p[1], P[v * 3 + 2] - p[2]),
    };
  });
}
