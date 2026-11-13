// RegionMesh <-> the mesh library's solid, and the operations that go through the library:
// booleans (single and batch), hull, split by a plane. Regions ride through the library as
// (original solid id, face id): every input mesh becomes a fresh solid whose face id is its
// region index, and the library carries both through every boolean.
//
// Rule for new faces: faces the library makes that belong to no input (a split's cap, a
// hull's faces) get a region `<op>:<role>`, role "cut" for a split, "hull" for a hull.
// A difference keeps the tool's own region names on the faces the tool cut: they are new
// regions of the result, traceable to the tool's operation.

import type {
  BooleanKind,
  MeshData,
  MeshLib,
  SolidRef,
} from "../../backends/mesh.ts";
import type { Region, RegionMesh, Vec3 } from "./types.ts";
import { compactRegions } from "./types.ts";
import { checkMesh } from "./validity.ts";
import type { CheckOptions } from "./validity.ts";

export class FrozenMeshError extends Error {}

/** Refuses an operation that changes connectivity on a frozen mesh. */
export function refuseIfFrozen(op: string, ...meshes: RegionMesh[]): void {
  for (const m of meshes)
    if (m.frozen)
      throw new FrozenMeshError(
        `${op} refused: the mesh is frozen (${m.frozen.ids.length} vertices with stable ids) and ${op} would change its connectivity. ` +
          "Use a vertex operation (moveVertices, transform) on it, or run this on the unfrozen recipe before freezing.",
      );
}

/**
 * How much of the validity check runs after each operation:
 * - `full` (default): every test;
 * - `quick`: without the self-intersection test (the report says `partial: true`);
 * - `none`: no check; `check` stays unset on the result;
 * - `auto`: full below `fullBelow` triangles (default 50 000), quick above.
 * The caller runs the full check once at the end (`MeshKernel.finalCheck`).
 */
export type CheckMode = "full" | "quick" | "none" | "auto";

export interface CheckPolicy {
  check?: CheckMode;
  /** For `auto`: meshes with fewer triangles get the full check. */
  fullBelow?: number;
}

const policies: CheckPolicy[] = [];

/** Runs `fn` with the given check policy for every operation inside it. */
export function withCheckPolicy<T>(policy: CheckPolicy, fn: () => T): T {
  policies.push(policy);
  try {
    return fn();
  } finally {
    policies.pop();
  }
}

/** Attaches the validity report (run after every operation, as the current policy says). */
export function afterOp(m: RegionMesh, opts?: CheckOptions): RegionMesh {
  const p = policies[policies.length - 1];
  const mode = p?.check ?? "full";
  const quick =
    mode === "quick" ||
    (mode === "auto" && m.triangles.length / 3 >= (p?.fullBelow ?? 50_000));
  if (mode === "none") {
    delete m.check;
    return m;
  }
  m.check = checkMesh(
    m,
    quick ? { ...opts, skipSelfIntersection: true } : opts,
  );
  return m;
}

interface Tagged {
  solid: SolidRef;
  table: Map<string, Region>;
  hard: Segment[];
}

type Segment = [Vec3, Vec3];

export function toSolid(lib: MeshLib, m: RegionMesh): Tagged {
  let solid: SolidRef;
  try {
    solid = lib.solid(m.positions, m.triangles, m.region);
  } catch (e) {
    const report = checkMesh(m, { skipSelfIntersection: true });
    throw new Error(
      `The mesh is not a closed solid: ${report.ok ? String((e as Error)?.message ?? e) : report.message}. ` +
        "Close the hole or weld the piece, then retry (checkMesh lists every fault).",
    );
  }
  const id = lib.originalID(solid);
  const table = new Map<string, Region>();
  m.regions.forEach((r, i) => table.set(`${id}:${i}`, r));
  const hard: Segment[] = [];
  for (let e = 0; e < m.hardEdges.length; e += 2)
    hard.push([
      pt(m.positions, m.hardEdges[e]),
      pt(m.positions, m.hardEdges[e + 1]),
    ]);
  return { solid, table, hard };
}

export function fromSolid(
  lib: MeshLib,
  solid: SolidRef,
  table: Map<string, Region>,
  hard: Segment[],
  fallback: Region,
  rimsHard = false,
): RegionMesh {
  const d = cleanData(lib.data(solid));
  const T = d.faceID.length;
  const regions: Region[] = [];
  const index = new Map<string, number>();
  const region = new Uint32Array(T);
  for (let t = 0; t < T; t++) {
    const r = table.get(`${d.originalID[t]}:${d.faceID[t]}`) ?? fallback;
    let n = index.get(r.name);
    if (n === undefined) {
      n = regions.length;
      index.set(r.name, n);
      regions.push(r);
    }
    region[t] = n;
  }
  const m: RegionMesh = {
    positions: d.positions,
    triangles: d.triangles,
    region,
    regions,
    hardEdges: new Uint32Array(0),
  };
  m.hardEdges = carryHardEdges(m, hard);
  if (rimsHard) {
    const src = new Float64Array(T);
    for (let t = 0; t < T; t++)
      src[t] = table.has(`${d.originalID[t]}:${d.faceID[t]}`)
        ? d.originalID[t]
        : -1;
    m.hardEdges = addRims(m, src, m.hardEdges);
  }
  return m;
}

/**
 * Rims: edges whose two triangles come from different inputs (a cut's wall against the body,
 * a split's cap against the sides) and meet at a crease of more than 1 degree. Added to `hard`.
 */
function addRims(
  m: RegionMesh,
  src: Float64Array,
  hard: Uint32Array,
): Uint32Array {
  const V = m.positions.length / 3;
  const T = m.triangles.length / 3;
  const first = new Map<number, number>();
  const out: number[] = Array.from(hard);
  const have = new Set<number>();
  for (let e = 0; e < hard.length; e += 2)
    have.add(
      Math.min(hard[e], hard[e + 1]) * V + Math.max(hard[e], hard[e + 1]),
    );
  const normal = (t: number): Vec3 => {
    const [a, b, c] = [0, 1, 2].map((k) =>
      pt(m.positions, m.triangles[t * 3 + k]),
    );
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n: Vec3 = [
      u[1] * w[2] - u[2] * w[1],
      u[2] * w[0] - u[0] * w[2],
      u[0] * w[1] - u[1] * w[0],
    ];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    return [n[0] / l, n[1] / l, n[2] / l];
  };
  const crease = Math.cos(Math.PI / 180);
  for (let t = 0; t < T; t++)
    for (let k = 0; k < 3; k++) {
      const a = m.triangles[t * 3 + k];
      const b = m.triangles[t * 3 + ((k + 1) % 3)];
      const key = Math.min(a, b) * V + Math.max(a, b);
      const o = first.get(key);
      if (o === undefined) {
        first.set(key, t);
        continue;
      }
      if (src[o] === src[t] || have.has(key)) continue;
      const n1 = normal(o);
      const n2 = normal(t);
      if (n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2] > crease) continue;
      have.add(key);
      out.push(Math.min(a, b), Math.max(a, b));
    }
  return Uint32Array.from(out);
}

/**
 * The library's output made fit for the check: edges under a micrometre collapsed, touching
 * sheets separated, flat triangles flipped away. Used on every result the library hands back.
 */
export function cleanData(d: MeshData): MeshData {
  return flipFlat(separateTouching(collapseTiny(d, 1e-6)));
}

/**
 * The library keeps double precision inside but hands out single precision, and a boolean of
 * nearly tangent surfaces leaves edges far under a micrometre. Collapse every edge shorter than
 * `tol` metres and drop the triangles that vanish with it.
 */
function collapseTiny(d: MeshData, tol: number): MeshData {
  const n = d.positions.length / 3;
  const parent = new Int32Array(n).map((_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) x = parent[x] = parent[parent[x]];
    return x;
  };
  const P = d.positions;
  let any = false;
  for (let i = 0; i < d.triangles.length; i++) {
    const a = d.triangles[i];
    const b = d.triangles[i % 3 === 2 ? i - 2 : i + 1];
    if (
      Math.hypot(
        P[a * 3] - P[b * 3],
        P[a * 3 + 1] - P[b * 3 + 1],
        P[a * 3 + 2] - P[b * 3 + 2],
      ) < tol
    ) {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
      any = true;
    }
  }
  if (!any) return d;
  const tri: number[] = [];
  const face: number[] = [];
  const orig: number[] = [];
  for (let t = 0; t < d.faceID.length; t++) {
    const v = [0, 1, 2].map((k) => find(d.triangles[t * 3 + k]));
    if (v[0] === v[1] || v[1] === v[2] || v[0] === v[2]) continue;
    tri.push(...v);
    face.push(d.faceID[t]);
    orig.push(d.originalID[t]);
  }
  return {
    positions: P,
    triangles: Uint32Array.from(tri),
    faceID: Uint32Array.from(face),
    originalID: Int32Array.from(orig),
  };
}

/**
 * Two bodies that touch along an edge or at a point come out of the library as two sheets with
 * separate vertices at the same position. Welded by position (as the check and the faceting do)
 * that is an edge used twice the same way. Each such vertex moves inwards along its own normal
 * by a few micrometres (more on large coordinates, so single precision keeps them apart), which
 * opens a hairline gap between the sheets. Vertices already apart are not touched.
 */
function separateTouching(d: MeshData): MeshData {
  const P = d.positions;
  const n = P.length / 3;
  const groups = new Map<string, number[]>();
  let reach = 0;
  for (let v = 0; v < n; v++) {
    const key = `${Math.round(P[v * 3] * 1e9)},${Math.round(P[v * 3 + 1] * 1e9)},${Math.round(P[v * 3 + 2] * 1e9)}`;
    const g = groups.get(key);
    if (g) g.push(v);
    else groups.set(key, [v]);
    reach = Math.max(
      reach,
      Math.abs(P[v * 3]),
      Math.abs(P[v * 3 + 1]),
      Math.abs(P[v * 3 + 2]),
    );
  }
  const touching: number[] = [];
  for (const g of groups.values()) if (g.length > 1) touching.push(...g);
  if (!touching.length) return d;
  const want = new Set(touching);
  const N = new Map<number, Vec3>();
  for (const v of touching) N.set(v, [0, 0, 0]);
  const T = d.triangles;
  for (let t = 0; t < T.length; t += 3) {
    const a = pt(P, T[t]);
    const b = pt(P, T[t + 1]);
    const c = pt(P, T[t + 2]);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const nn: Vec3 = [
      u[1] * w[2] - u[2] * w[1],
      u[2] * w[0] - u[0] * w[2],
      u[0] * w[1] - u[1] * w[0],
    ];
    for (let k = 0; k < 3; k++) {
      const s = N.get(T[t + k]);
      if (s && want.has(T[t + k]))
        for (let a2 = 0; a2 < 3; a2++) s[a2] += nn[a2];
    }
  }
  const step = 2e-6 * Math.max(1, reach);
  const out = Float64Array.from(P);
  for (const v of touching) {
    const s = N.get(v) as Vec3;
    const l = Math.hypot(s[0], s[1], s[2]);
    if (!(l > 0)) continue;
    for (let a = 0; a < 3; a++) out[v * 3 + a] -= (s[a] / l) * step;
  }
  return { ...d, positions: out };
}

/**
 * Single precision leaves triangles whose third corner lies on their longest edge (no short
 * edge, so `collapseTiny` keeps them): zero area. Each is removed by flipping that edge with the
 * triangle on its other side, when the new edge does not exist yet.
 */
function flipFlat(d: MeshData): MeshData {
  const P = d.positions;
  const T = Uint32Array.from(d.triangles);
  const n = T.length / 3;
  const area2 = (t: number) => {
    const a = pt(P, T[t * 3]);
    const b = pt(P, T[t * 3 + 1]);
    const c = pt(P, T[t * 3 + 2]);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    return Math.hypot(
      u[1] * w[2] - u[2] * w[1],
      u[2] * w[0] - u[0] * w[2],
      u[0] * w[1] - u[1] * w[0],
    );
  };
  const flat: number[] = [];
  for (let t = 0; t < n; t++) if (area2(t) < 2e-14) flat.push(t);
  if (!flat.length) return d;
  const V = P.length / 3;
  const key = (a: number, b: number) => a * V + b;
  const owner = new Map<number, number>();
  for (let t = 0; t < n; t++)
    for (let k = 0; k < 3; k++)
      owner.set(key(T[t * 3 + k], T[t * 3 + ((k + 1) % 3)]), t);
  const faceID = Uint32Array.from(d.faceID);
  const originalID = Int32Array.from(d.originalID);
  for (const t of flat) {
    if (area2(t) >= 2e-14) continue;
    // longest edge a -> b, opposite corner c
    let best = 0;
    let bl = -1;
    for (let k = 0; k < 3; k++) {
      const p = pt(P, T[t * 3 + k]);
      const q = pt(P, T[t * 3 + ((k + 1) % 3)]);
      const l = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
      if (l > bl) {
        bl = l;
        best = k;
      }
    }
    const a = T[t * 3 + best];
    const b = T[t * 3 + ((best + 1) % 3)];
    const c = T[t * 3 + ((best + 2) % 3)];
    const o = owner.get(key(b, a));
    if (o === undefined || o === t) continue;
    let dv = -1;
    for (let k = 0; k < 3; k++) {
      const x = T[o * 3 + k];
      if (x !== a && x !== b) dv = x;
    }
    if (dv < 0 || owner.has(key(c, dv)) || owner.has(key(dv, c))) continue;
    for (let k = 0; k < 3; k++) {
      owner.delete(key(T[t * 3 + k], T[t * 3 + ((k + 1) % 3)]));
      owner.delete(key(T[o * 3 + k], T[o * 3 + ((k + 1) % 3)]));
    }
    T.set([a, dv, c], t * 3);
    T.set([dv, b, c], o * 3);
    const fo = faceID[o];
    const oo = originalID[o];
    faceID[o] = faceID[t];
    originalID[o] = originalID[t];
    faceID[t] = fo;
    originalID[t] = oo;
    for (const x of [t, o])
      for (let k = 0; k < 3; k++)
        owner.set(key(T[x * 3 + k], T[x * 3 + ((k + 1) % 3)]), x);
  }
  return { ...d, triangles: T, faceID, originalID };
}

/** Edges of `m` that lie on one of the input hard segments (both ends on it, within 1 micrometre). */
function carryHardEdges(m: RegionMesh, hard: Segment[]): Uint32Array {
  if (!hard.length) return new Uint32Array(0);
  const out: number[] = [];
  const seen = new Set<string>();
  for (let t = 0; t < m.triangles.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = m.triangles[t + k];
      const b = m.triangles[t + ((k + 1) % 3)];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const p = pt(m.positions, a);
      const q = pt(m.positions, b);
      if (hard.some((s) => onSegment(p, s) && onSegment(q, s)))
        out.push(Math.min(a, b), Math.max(a, b));
    }
  return Uint32Array.from(out);
}

function onSegment(p: Vec3, [a, b]: Segment): boolean {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const len2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
  const w = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const s = len2 > 0 ? (w[0] * d[0] + w[1] * d[1] + w[2] * d[2]) / len2 : 0;
  if (s < -1e-6 || s > 1 + 1e-6) return false;
  return Math.hypot(w[0] - d[0] * s, w[1] - d[1] * s, w[2] - d[2] * s) < 1e-6;
}

const pt = (P: ArrayLike<number>, v: number): Vec3 => [
  P[v * 3],
  P[v * 3 + 1],
  P[v * 3 + 2],
];

function mergeTables(list: Tagged[]): {
  table: Map<string, Region>;
  hard: Segment[];
} {
  const table = new Map<string, Region>();
  const hard: Segment[] = [];
  for (const t of list) {
    for (const [k, v] of t.table) table.set(k, v);
    hard.push(...t.hard);
  }
  return { table, hard };
}

/** Union, difference (a minus b) or intersection of two closed meshes. */
export function combine(
  lib: MeshLib,
  kind: BooleanKind,
  a: RegionMesh,
  b: RegionMesh,
  op: string,
  check?: CheckOptions,
): RegionMesh {
  return combineMany(lib, kind, [a, b], op, check);
}

/**
 * Batch form: union or intersection of all, or the first minus all others (one body minus
 * forty tools), in one library call.
 */
export function combineMany(
  lib: MeshLib,
  kind: BooleanKind,
  meshes: RegionMesh[],
  op: string,
  check?: CheckOptions,
): RegionMesh {
  refuseIfFrozen(kind, ...meshes);
  if (meshes.length < 2)
    throw new Error(`${kind} needs at least two meshes, got ${meshes.length}.`);
  const tagged = meshes.map((m) => toSolid(lib, m));
  const { table, hard } = mergeTables(tagged);
  const result =
    tagged.length === 2
      ? lib.boolean(tagged[0].solid, tagged[1].solid, kind)
      : lib.batch(
          kind,
          tagged.map((t) => t.solid),
        );
  return afterOp(
    compactRegions(
      fromSolid(
        lib,
        result,
        table,
        hard,
        { name: `${op}:new`, op },
        kind === "difference",
      ),
    ),
    check,
  );
}

/** Convex hull of the meshes: one region `<op>:hull`. */
export function hull(
  lib: MeshLib,
  meshes: RegionMesh[],
  op: string,
): RegionMesh {
  const tagged = meshes.map((m) => toSolid(lib, m));
  const result = lib.hull(tagged.map((t) => t.solid));
  return afterOp(
    fromSolid(lib, result, new Map(), [], { name: `${op}:hull`, op }),
  );
}

/**
 * Split by the plane dot(normal, p) = offset (metres). Returns [positive side, negative side];
 * each cap gets region `<op>:cut`. An empty side is null.
 */
export function splitByPlane(
  lib: MeshLib,
  m: RegionMesh,
  normal: Vec3,
  offset: number,
  op: string,
): [RegionMesh | null, RegionMesh | null] {
  refuseIfFrozen("split", m);
  const t = toSolid(lib, m);
  const len = Math.hypot(...normal);
  const n: Vec3 = [normal[0] / len, normal[1] / len, normal[2] / len];
  const [pos, neg] = lib.splitByPlane(t.solid, n, offset / len);
  const side = (s: SolidRef) =>
    lib.isEmpty(s)
      ? null
      : afterOp(
          compactRegions(
            fromSolid(lib, s, t.table, t.hard, { name: `${op}:cut`, op }, true),
          ),
        );
  return [side(pos), side(neg)];
}

/** Separate pieces as their own meshes (regions kept). */
export function pieces(lib: MeshLib, m: RegionMesh): RegionMesh[] {
  const t = toSolid(lib, m);
  return lib.decompose(t.solid).map((s) =>
    compactRegions(
      fromSolid(lib, s, t.table, t.hard, {
        name: "pieces:new",
        op: "pieces",
      }),
    ),
  );
}
