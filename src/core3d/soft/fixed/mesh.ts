// The frozen mesh of fixed-topology mode: vertices, faces and their ids never change after
// freezing; only positions move. Everything that must survive later edits (regions, landmarks,
// morphs, UVs, per-vertex data such as skin weights) is stated against the ids.
// Vertex id = vertex index at freezing; face id = face index at freezing.
import type { RegionMesh, Vec3 } from "../../kernel/mesh/types.ts";
import { checkMesh } from "../../kernel/mesh/validity.ts";
import { KernelError } from "../../kernel/exact/errors.ts";
import type { SoftBody } from "../types.ts";

export interface FixedRegion {
  name: string;
  /** Sorted vertex ids. */
  vertices: Uint32Array;
  /** The statement that made it (for the reply and the saved form). */
  how: object;
}

export interface FixedLandmark {
  name: string;
  /** Face id the point lies on. */
  face: number;
  /** Barycentric weights of the face's three corners: the point follows every move. */
  bary: [number, number, number];
  how: object;
}

export interface Morph {
  name: string;
  /** Vertex ids the morph moves. */
  vertices: Uint32Array;
  /** Per listed vertex: the offset in the vertex's own frame (tangent, bitangent, normal), in units of its mean edge length. */
  offsets: Float32Array;
  /** Largest offset in metres on the base it was made on. */
  largest: number;
}

export interface Carried {
  /** u, v per face corner: 6 numbers per face id. */
  uv?: Float32Array;
  /** Per vertex arrays: `stride` numbers per vertex id. */
  perVertex: { [name: string]: { stride: number; data: Float32Array } };
}

export interface FixedMesh {
  hash: string;
  positions: Float64Array;
  triangles: Uint32Array;
  faceGroup: Uint32Array;
  groups: string[];
  hardEdges: Uint32Array;
  regions: FixedRegion[];
  landmarks: FixedLandmark[];
  mirror: Int32Array;
  morphs: Morph[];
  carried: Carried;
  /** Between "begin" and "end" of a morph: its name and the base it started from. */
  recording?: { name: string; base: Float64Array };
}

export const fail = (
  code: `${string}.${string}`,
  cause: string,
  place: string,
  retry: string,
) => new KernelError(code, cause, place, retry);

export const vcount = (f: FixedMesh) => f.positions.length / 3;
export const fcount = (f: FixedMesh) => f.triangles.length / 3;

export const pt = (P: ArrayLike<number>, v: number): Vec3 => [
  P[v * 3],
  P[v * 3 + 1],
  P[v * 3 + 2],
];

/** Metres for a reply: mm under 10 cm, else m. */
export function m(v: number): string {
  const a = Math.abs(v);
  if (a < 0.1) return `${(v * 1000).toFixed(1)} mm`;
  return `${v.toFixed(3)} m`;
}
export const at3 = (p: Vec3) =>
  `[${p.map((x) => (Math.round(x * 1000) / 1000).toFixed(3)).join(", ")}] m`;

/**
 * Connectivity hash: 16 hex characters over the vertex count and the triangles (two 32-bit
 * FNV-1a streams with different seeds). Plain JavaScript, the same in every runtime.
 */
export function connectivityHash(vertices: number, tris: Uint32Array): string {
  let a = 0x811c9dc5 ^ vertices;
  let b = 0x01000193 ^ Math.imul(vertices, 0x9e3779b1);
  const mix = (x: number) => {
    for (let k = 0; k < 4; k++) {
      const byte = (x >>> (k * 8)) & 255;
      a = Math.imul(a ^ byte, 0x01000193);
      b = Math.imul(b ^ byte, 0x01000193) ^ (b >>> 13);
    }
  };
  mix(vertices);
  for (let i = 0; i < tris.length; i++) mix(tris[i]);
  const h = (x: number) => (x >>> 0).toString(16).padStart(8, "0");
  return h(a) + h(b);
}

/** Vertex neighbours over face edges, by vertex id (sorted). */
export function vertexNeighbours(f: {
  positions: ArrayLike<number>;
  triangles: Uint32Array;
}): Uint32Array[] {
  const V = f.positions.length / 3;
  const nb: Set<number>[] = Array.from({ length: V }, () => new Set<number>());
  const T = f.triangles;
  for (let t = 0; t < T.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = T[t + k];
      const b = T[t + ((k + 1) % 3)];
      nb[a].add(b);
      nb[b].add(a);
    }
  return nb.map((s) => Uint32Array.from([...s].sort((x, y) => x - y)));
}

/** Area-weighted vertex normals of a positions array on this connectivity. */
export function vertexNormals(
  P: ArrayLike<number>,
  T: Uint32Array,
): Float64Array {
  const N = new Float64Array(P.length);
  for (let t = 0; t < T.length; t += 3) {
    const a = T[t] * 3,
      b = T[t + 1] * 3,
      c = T[t + 2] * 3;
    const ux = P[b] - P[a],
      uy = P[b + 1] - P[a + 1],
      uz = P[b + 2] - P[a + 2];
    const wx = P[c] - P[a],
      wy = P[c + 1] - P[a + 1],
      wz = P[c + 2] - P[a + 2];
    const nx = uy * wz - uz * wy,
      ny = uz * wx - ux * wz,
      nz = ux * wy - uy * wx;
    for (const v of [a, b, c]) {
      N[v] += nx;
      N[v + 1] += ny;
      N[v + 2] += nz;
    }
  }
  for (let v = 0; v < N.length; v += 3) {
    const l = Math.hypot(N[v], N[v + 1], N[v + 2]) || 1;
    N[v] /= l;
    N[v + 1] /= l;
    N[v + 2] /= l;
  }
  return N;
}

/** Binary min-heap of (distance, vertex). */
class Heap {
  d: number[] = [];
  v: number[] = [];
  get size() {
    return this.d.length;
  }
  push(d: number, v: number) {
    this.d.push(d);
    this.v.push(v);
    let i = this.d.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.d[p] <= this.d[i]) break;
      this.swap(i, p);
      i = p;
    }
  }
  pop(): [number, number] {
    const top: [number, number] = [this.d[0], this.v[0]];
    const ld = this.d.pop() as number;
    const lv = this.v.pop() as number;
    if (this.d.length) {
      this.d[0] = ld;
      this.v[0] = lv;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let s = i;
        if (l < this.d.length && this.d[l] < this.d[s]) s = l;
        if (r < this.d.length && this.d[r] < this.d[s]) s = r;
        if (s === i) break;
        this.swap(i, s);
        i = s;
      }
    }
    return top;
  }
  private swap(i: number, j: number) {
    [this.d[i], this.d[j]] = [this.d[j], this.d[i]];
    [this.v[i], this.v[j]] = [this.v[j], this.v[i]];
  }
}

/** A start of a surface distance: a vertex with a starting distance (metres). */
export interface Seed {
  vertex: number;
  d: number;
}

/**
 * Distance over the surface (metres) from the seeds to every vertex id, along face edges and
 * across faces (each face is crossed by the straight line between a corner and the opposite
 * edge, so the distance is close to the true geodesic, not the zig-zag of edges). Vertices not
 * reached (another piece) get Infinity. `limit` stops the search beyond that distance.
 */
export function surfaceDistance(
  f: { positions: ArrayLike<number>; triangles: Uint32Array },
  seeds: Seed[],
  opts: {
    positions?: ArrayLike<number>;
    limit?: number;
    nb?: Uint32Array[];
  } = {},
): Float64Array {
  const P = opts.positions ?? f.positions;
  const V = P.length / 3;
  const limit = opts.limit ?? Infinity;
  const D = new Float64Array(V).fill(Infinity);
  const nb = opts.nb ?? vertexNeighbours(f);
  const faces = facesOfVertex(f.triangles, V);
  const T = f.triangles;
  const h = new Heap();
  for (const s of seeds)
    if (s.d < D[s.vertex]) {
      D[s.vertex] = s.d;
      h.push(s.d, s.vertex);
    }
  const done = new Uint8Array(V);
  const relax = (u: number, d: number) => {
    if (d < D[u] && d <= limit) {
      D[u] = d;
      h.push(d, u);
    }
  };
  while (h.size) {
    const [d, v] = h.pop();
    if (done[v] || d > D[v]) continue;
    done[v] = 1;
    for (const u of nb[v])
      relax(
        u,
        d +
          Math.hypot(
            P[u * 3] - P[v * 3],
            P[u * 3 + 1] - P[v * 3 + 1],
            P[u * 3 + 2] - P[v * 3 + 2],
          ),
      );
    // across each face: from the two settled corners a, b to the third corner c, unfold the
    // triangle and take the straight line from the virtual source (fast-marching style update)
    for (const t of faces[v]) {
      for (let k = 0; k < 3; k++) {
        const c = T[t * 3 + k];
        if (done[c]) continue;
        const a = T[t * 3 + ((k + 1) % 3)];
        const b = T[t * 3 + ((k + 2) % 3)];
        if (!done[a] || !done[b]) continue;
        const nd = across(P, a, b, c, D[a], D[b]);
        if (nd < D[c]) relax(c, nd);
      }
    }
  }
  return D;
}

/** Distance at c through the face (a, b, c) from a source at distances da, db of a, b. */
function across(
  P: ArrayLike<number>,
  a: number,
  b: number,
  c: number,
  da: number,
  db: number,
): number {
  const ab = Math.hypot(
    P[b * 3] - P[a * 3],
    P[b * 3 + 1] - P[a * 3 + 1],
    P[b * 3 + 2] - P[a * 3 + 2],
  );
  if (!(ab > 1e-12)) return Infinity;
  // unfold: a at (0,0), b at (ab,0), c at (cx,cy) with cy > 0
  const acx = P[c * 3] - P[a * 3],
    acy = P[c * 3 + 1] - P[a * 3 + 1],
    acz = P[c * 3 + 2] - P[a * 3 + 2];
  const ux = (P[b * 3] - P[a * 3]) / ab,
    uy = (P[b * 3 + 1] - P[a * 3 + 1]) / ab,
    uz = (P[b * 3 + 2] - P[a * 3 + 2]) / ab;
  const cx = acx * ux + acy * uy + acz * uz;
  const cy = Math.sqrt(
    Math.max(0, acx * acx + acy * acy + acz * acz - cx * cx),
  );
  // the source s on the far side (sy <= 0) with |s-a| = da, |s-b| = db
  const sx = (da * da - db * db + ab * ab) / (2 * ab);
  const sy2 = da * da - sx * sx;
  if (sy2 < 0) return Infinity;
  const sy = -Math.sqrt(sy2);
  // the straight line s -> c must cross the edge ab between a and b
  const tx = sx + ((cx - sx) * (0 - sy)) / (cy - sy);
  if (tx < 0 || tx > ab) return Infinity;
  return Math.hypot(cx - sx, cy - sy);
}

export function facesOfVertex(T: Uint32Array, V: number): number[][] {
  const out: number[][] = Array.from({ length: V }, () => []);
  for (let t = 0; t < T.length / 3; t++)
    for (let k = 0; k < 3; k++) out[T[t * 3 + k]].push(t);
  return out;
}

/** The closest point on the surface to p: face id, barycentric weights, the point and its distance. */
export function closestOnSurface(
  P: ArrayLike<number>,
  T: Uint32Array,
  p: Vec3,
): { face: number; bary: [number, number, number]; at: Vec3; d: number } {
  let best = {
    face: -1,
    bary: [1, 0, 0] as [number, number, number],
    at: p,
    d: Infinity,
  };
  for (let t = 0; t < T.length / 3; t++) {
    const r = closestOnTriangle(
      p,
      pt(P, T[t * 3]),
      pt(P, T[t * 3 + 1]),
      pt(P, T[t * 3 + 2]),
    );
    if (r.d < best.d) best = { face: t, bary: r.bary, at: r.at, d: r.d };
  }
  return best;
}

/** Closest point on a triangle (Ericson's region test), with barycentric weights. */
export function closestOnTriangle(
  p: Vec3,
  a: Vec3,
  b: Vec3,
  c: Vec3,
): { bary: [number, number, number]; at: Vec3; d: number } {
  const sub = (x: Vec3, y: Vec3): Vec3 => [
    x[0] - y[0],
    x[1] - y[1],
    x[2] - y[2],
  ];
  const dot = (x: Vec3, y: Vec3) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
  const ab = sub(b, a),
    ac = sub(c, a),
    ap = sub(p, a);
  const out = (u: number, v: number, w: number) => {
    const at: Vec3 = [
      a[0] * u + b[0] * v + c[0] * w,
      a[1] * u + b[1] * v + c[1] * w,
      a[2] * u + b[2] * v + c[2] * w,
    ];
    return {
      bary: [u, v, w] as [number, number, number],
      at,
      d: Math.hypot(p[0] - at[0], p[1] - at[1], p[2] - at[2]),
    };
  };
  const d1 = dot(ab, ap),
    d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return out(1, 0, 0);
  const bp = sub(p, b);
  const d3 = dot(ab, bp),
    d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return out(0, 1, 0);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return out(1 - v, v, 0);
  }
  const cp = sub(p, c);
  const d5 = dot(ab, cp),
    d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return out(0, 0, 1);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return out(1 - w, 0, w);
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return out(0, 1 - w, w);
  }
  const den = 1 / (va + vb + vc);
  const v = vb * den,
    w = vc * den;
  return out(1 - v - w, v, w);
}

/** Mirror partners across X = 0 within `tol` metres: partner id, itself on the plane, -1 none. */
export function mirrorPairs(P: ArrayLike<number>, tol: number): Int32Array {
  const V = P.length / 3;
  const out = new Int32Array(V).fill(-1);
  const cell = Math.max(tol * 4, 1e-6);
  const grid = new Map<string, number[]>();
  const key = (x: number, y: number, z: number) =>
    `${Math.floor(x / cell)},${Math.floor(y / cell)},${Math.floor(z / cell)}`;
  for (let v = 0; v < V; v++) {
    const k = key(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]);
    const l = grid.get(k);
    if (l) l.push(v);
    else grid.set(k, [v]);
  }
  for (let v = 0; v < V; v++) {
    const qx = -P[v * 3],
      qy = P[v * 3 + 1],
      qz = P[v * 3 + 2];
    const ix = Math.floor(qx / cell),
      iy = Math.floor(qy / cell),
      iz = Math.floor(qz / cell);
    let best = -1;
    let bd = tol;
    for (let x = ix - 1; x <= ix + 1; x++)
      for (let y = iy - 1; y <= iy + 1; y++)
        for (let z = iz - 1; z <= iz + 1; z++)
          for (const u of grid.get(`${x},${y},${z}`) ?? []) {
            const d = Math.hypot(
              P[u * 3] - qx,
              P[u * 3 + 1] - qy,
              P[u * 3 + 2] - qz,
            );
            if (d <= bd) {
              bd = d;
              best = u;
            }
          }
    out[v] = best;
  }
  // keep only mutual pairs
  for (let v = 0; v < V; v++) if (out[v] >= 0 && out[out[v]] !== v) out[v] = -1;
  return out;
}

export function mirrorCounts(mirror: Int32Array): {
  pairs: number;
  onPlane: number;
  unpaired: number;
} {
  let pairs = 0,
    onPlane = 0,
    unpaired = 0;
  for (let v = 0; v < mirror.length; v++) {
    if (mirror[v] < 0) unpaired++;
    else if (mirror[v] === v) onPlane++;
    else if (mirror[v] > v) pairs++;
  }
  return { pairs, onPlane, unpaired };
}

/** The mesh as the rest of the toolset reads it: a RegionMesh with stable ids (`frozen.ids`). */
export function toRegionMesh(
  f: FixedMesh,
  positions: Float64Array = f.positions,
): RegionMesh {
  const V = vcount(f);
  const ids = new Uint32Array(V);
  for (let i = 0; i < V; i++) ids[i] = i;
  return {
    positions: Float64Array.from(positions),
    triangles: Uint32Array.from(f.triangles),
    region: Uint32Array.from(f.faceGroup),
    regions: f.groups.map((name) => ({
      name,
      op: name.includes(":") ? name.slice(0, name.indexOf(":")) : name,
    })),
    hardEdges: Uint32Array.from(f.hardEdges),
    frozen: { ids, nextId: V },
  };
}

export interface FreezeOptions {
  /** Mirror pairs: largest distance between a vertex and the mirror of its partner (default 0.1 mm). */
  tolerance?: number;
  /** UVs per face corner (6 per face) to carry. */
  uv?: ArrayLike<number>;
  /** Per vertex arrays to carry (skin weights and the like). */
  perVertex?: { [name: string]: { stride: number; data: ArrayLike<number> } };
}

export interface FreezeResult {
  fixed: FixedMesh;
  report: string[];
}

/**
 * Freezes a soft body or an imported mesh. Its landmarks become landmarks on the surface; its
 * regions become face groups. Already frozen input keeps its ids (the reply says so).
 */
export function freezeMesh(
  input: SoftBody | RegionMesh,
  opts: FreezeOptions = {},
): FreezeResult {
  const mesh: RegionMesh = "mesh" in input ? input.mesh : input;
  const V = mesh.positions.length / 3;
  const F = mesh.triangles.length / 3;
  if (!V || !F)
    throw fail(
      "freeze.empty",
      "the mesh has no faces",
      "freeze",
      "freeze a body with faces (a skin, blend, join or an imported mesh)",
    );
  if (opts.uv && opts.uv.length !== F * 6)
    throw fail(
      "freeze.uv",
      `uv has ${opts.uv.length} numbers; it needs 6 per face (${F * 6})`,
      "freeze",
      "give u, v per face corner in face order",
    );
  const perVertex: Carried["perVertex"] = {};
  for (const [name, a] of Object.entries(opts.perVertex ?? {})) {
    if (!(a.stride >= 1) || a.data.length !== a.stride * V)
      throw fail(
        "freeze.carried",
        `${name} has ${a.data.length} numbers; it needs stride x vertices = ${a.stride} x ${V}`,
        "freeze",
        "give one row of `stride` numbers per vertex, in vertex order",
      );
    perVertex[name] = { stride: a.stride, data: Float32Array.from(a.data) };
  }
  const T = Uint32Array.from(mesh.triangles);
  const P = Float64Array.from(mesh.positions);
  const size = diag(P);
  const tol = opts.tolerance ?? Math.max(1e-4, size * 1e-5);
  const f: FixedMesh = {
    hash: connectivityHash(V, T),
    positions: P,
    triangles: T,
    faceGroup: Uint32Array.from(mesh.region),
    groups: mesh.regions.map((r) => r.name),
    hardEdges: Uint32Array.from(mesh.hardEdges),
    regions: [],
    landmarks: [],
    mirror: mirrorPairs(P, tol),
    morphs: [],
    carried: {
      ...(opts.uv ? { uv: Float32Array.from(opts.uv) } : {}),
      perVertex,
    },
  };
  if ("mesh" in input)
    for (const l of input.landmarks) {
      const c = closestOnSurface(P, T, l.at);
      f.landmarks.push({
        name: l.name,
        face: c.face,
        bary: c.bary,
        how: { from: "body", at: l.at },
      });
    }
  const check = checkMesh(toRegionMesh(f));
  const mc = mirrorCounts(f.mirror);
  const report = [
    `${already(mesh)}frozen ${f.hash}: ${V} vertices, ${F} faces, ${f.groups.length} face groups, ${f.landmarks.length} landmarks; ${check.ok ? "closed and valid" : `NOT valid: ${check.message}`}.`,
    `mirror across X = 0: ${mc.pairs} pairs, ${mc.onPlane} on the plane, ${mc.unpaired} without a partner (tolerance ${m(tol)}).`,
    "connectivity is fixed from here: shape it with fixed statements (sculpt, handle, morph); facet, join, band, recess and booleans are refused.",
  ];
  return { fixed: f, report };
}

const already = (mesh: RegionMesh) =>
  mesh.frozen ? "already frozen (ids kept as given); " : "";

function diag(P: ArrayLike<number>): number {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], P[i + k]);
      hi[k] = Math.max(hi[k], P[i + k]);
    }
  return Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
}

/** A deep copy (every edit works on a copy, so earlier results never change). */
export function cloneFixed(f: FixedMesh): FixedMesh {
  const perVertex: Carried["perVertex"] = {};
  for (const [k, a] of Object.entries(f.carried.perVertex))
    perVertex[k] = { stride: a.stride, data: Float32Array.from(a.data) };
  return {
    hash: f.hash,
    positions: Float64Array.from(f.positions),
    triangles: f.triangles,
    faceGroup: f.faceGroup,
    groups: [...f.groups],
    hardEdges: Uint32Array.from(f.hardEdges),
    regions: f.regions.map((r) => ({ ...r })),
    landmarks: f.landmarks.map((l) => ({
      ...l,
      bary: [...l.bary] as [number, number, number],
    })),
    mirror: f.mirror,
    morphs: f.morphs.map((x) => ({ ...x })),
    carried: {
      ...(f.carried.uv ? { uv: Float32Array.from(f.carried.uv) } : {}),
      perVertex,
    },
    ...(f.recording
      ? {
          recording: {
            name: f.recording.name,
            base: Float64Array.from(f.recording.base),
          },
        }
      : {}),
  };
}

/** Sorted vertex ids of a named region. */
export function regionVertices(f: FixedMesh, name: string): Uint32Array {
  const r = f.regions.find((x) => x.name === name);
  if (r) return r.vertices;
  const g = f.groups.findIndex(
    (x) => x === name || x.slice(x.indexOf(":") + 1) === name,
  );
  if (g >= 0) {
    const s = new Set<number>();
    for (let t = 0; t < f.faceGroup.length; t++)
      if (f.faceGroup[t] === g)
        for (let k = 0; k < 3; k++) s.add(f.triangles[t * 3 + k]);
    return Uint32Array.from([...s].sort((a, b) => a - b));
  }
  throw fail(
    "fixed.region",
    `no region ${name}`,
    "fixed",
    `regions: ${[...f.regions.map((x) => x.name), ...f.groups].slice(0, 20).join(", ") || "none; state one with { region: name, box | sphere | plane | grow | group }"}`,
  );
}

/** Face ids whose three corners are in the region. */
export function regionFaces(f: FixedMesh, name: string): Uint32Array {
  const vs = new Uint8Array(vcount(f));
  for (const v of regionVertices(f, name)) vs[v] = 1;
  const out: number[] = [];
  for (let t = 0; t < fcount(f); t++)
    if (
      vs[f.triangles[t * 3]] &&
      vs[f.triangles[t * 3 + 1]] &&
      vs[f.triangles[t * 3 + 2]]
    )
      out.push(t);
  return Uint32Array.from(out);
}

export function findLandmark(f: FixedMesh, name: string): FixedLandmark {
  const l = f.landmarks.find(
    (x) => x.name === name || x.name.endsWith(`.${name}`),
  );
  if (!l)
    throw fail(
      "fixed.landmark",
      `no landmark ${name}`,
      "fixed",
      `landmarks: ${f.landmarks.map((x) => x.name).join(", ") || "none; state one with { landmark: name, at: [x, y, z] }"}`,
    );
  return l;
}

/** Position of a landmark on these positions (base by default, or a posed array). */
export function landmarkAt(
  f: FixedMesh,
  name: string,
  positions: ArrayLike<number> = f.positions,
): Vec3 {
  return pointOnFace(f, findLandmark(f, name), positions);
}

export function pointOnFace(
  f: FixedMesh,
  l: { face: number; bary: [number, number, number] },
  P: ArrayLike<number> = f.positions,
): Vec3 {
  const out: Vec3 = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const v = f.triangles[l.face * 3 + k];
    for (let c = 0; c < 3; c++) out[c] += P[v * 3 + c] * l.bary[k];
  }
  return out;
}

/** Swap the words left and right in a name. */
export const swapSide = (s: string): string =>
  s.replace(/left|right|Left|Right|LEFT|RIGHT/g, (w) => {
    const map: Record<string, string> = {
      left: "right",
      right: "left",
      Left: "Right",
      Right: "Left",
      LEFT: "RIGHT",
      RIGHT: "LEFT",
    };
    return map[w];
  });

export const hasSide = (s: string) => /left|right/i.test(s);
