// P0.8 trial: the four finishing operations and the test bodies. Not product code.

import type { MeshLib } from "../../../../../src/core3d/backends/mesh.ts";
import {
  BVH, Sparse, add, cg, closestOnTri, cotan, cross, dot, faceNormals, len, neighbours, norm, scl,
  signedDistance, sub, vertexNormals, vtx, weld,
} from "./geom.ts";
import type { Mesh, V3 } from "./geom.ts";

// ======================= test bodies =======================

/** A prism: 2D triangle (in the plane of axes a,b) extruded along axis `ax` from lo to hi. */
function prism(lib: MeshLib, ax: number, tri: [number, number][], lo: number, hi: number) {
  const a = (ax + 1) % 3, b = (ax + 2) % 3;
  const P = (u: [number, number], w: number) => {
    const p = [0, 0, 0];
    p[ax] = w; p[a] = u[0]; p[b] = u[1];
    return p;
  };
  let t = tri;
  const area = (t[1][0] - t[0][0]) * (t[2][1] - t[0][1]) - (t[2][0] - t[0][0]) * (t[1][1] - t[0][1]);
  if (area < 0) t = [t[0], t[2], t[1]];
  const pos = [...t.map((u) => P(u, lo)), ...t.map((u) => P(u, hi))].flat();
  // bottom (lo) faces -ax, top +ax; sides
  const idx = [0, 2, 1, 3, 4, 5, 0, 1, 4, 0, 4, 3, 1, 2, 5, 1, 5, 4, 2, 0, 3, 2, 3, 5];
  return lib.solid(pos, idx, new Array(8).fill(0));
}

/** Block 120 x 40 x 80 mm with three pockets, a slot, a side hole and a chamfered top rim (4 mm). */
export function buildBlock(lib: MeshLib): Mesh {
  const X = 0.06, Y = 0.04, Z = 0.04, c = 0.004;
  let s = lib.box([-X, 0, -Z], [X, Y, Z]);
  const cutBox = (mn: V3, mx: V3) => { s = lib.subtract(s, lib.box(mn, mx)); };
  cutBox([-0.045, 0.02, -0.025], [-0.01, Y + 0.01, 0.02]); // deep pocket, 20 mm
  cutBox([0.005, 0.03, -0.025], [0.045, Y + 0.01, 0.0]); // shallow pocket, 10 mm
  cutBox([0.015, 0.015, -0.015], [0.035, Y, -0.005]); // step inside the shallow pocket, to 25 mm deep
  cutBox([0.005, 0.034, 0.01], [0.05, Y + 0.01, 0.016]); // slot, 6 mm deep
  cutBox([-0.03, 0.008, Z - 0.012], [-0.02, 0.016, Z + 0.01]); // side hole into the front, 12 mm deep
  // chamfer the four top edges with wedges (corners come out mitred)
  const e = 0.02;
  s = lib.subtract(s, prism(lib, 0, [[Y, Z - c], [Y - c, Z], [Y + e, Z + e]], -X - e, X + e)); // front: axes y,z
  s = lib.subtract(s, prism(lib, 0, [[Y, -Z + c], [Y - c, -Z], [Y + e, -Z - e]], -X - e, X + e)); // back
  s = lib.subtract(s, prism(lib, 2, [[X - c, Y], [X, Y - c], [X + e, Y + e]], -Z - e, Z + e)); // +x: axes x,y
  s = lib.subtract(s, prism(lib, 2, [[-X + c, Y], [-X, Y - c], [-X - e, Y + e]], -Z - e, Z + e)); // -x
  const d = lib.data(s);
  return weld(d.positions, d.triangles, 1e-9);
}

export type Bone = { name: string; head: V3; tail: V3; parent: number; radius: number };

/** T-pose skeleton, metres. Front is +Z, the body's left is +X. */
export const SKELETON: Bone[] = [
  { name: "spine", head: [0, 0.95, 0], tail: [0, 1.45, 0], parent: -1, radius: 0.15 },
  { name: "upperarm.L", head: [0.2, 1.4, 0], tail: [0.48, 1.4, 0], parent: 0, radius: 0.055 },
  { name: "forearm.L", head: [0.48, 1.4, 0], tail: [0.75, 1.4, 0], parent: 1, radius: 0.045 },
  { name: "upperarm.R", head: [-0.2, 1.4, 0], tail: [-0.48, 1.4, 0], parent: 0, radius: 0.055 },
  { name: "forearm.R", head: [-0.48, 1.4, 0], tail: [-0.75, 1.4, 0], parent: 3, radius: 0.045 },
  { name: "thigh.L", head: [0.1, 0.92, 0], tail: [0.1, 0.5, 0], parent: 0, radius: 0.08 },
  { name: "shin.L", head: [0.1, 0.5, 0], tail: [0.1, 0.08, 0], parent: 5, radius: 0.06 },
  { name: "thigh.R", head: [-0.1, 0.92, 0], tail: [-0.1, 0.5, 0], parent: 0, radius: 0.08 },
  { name: "shin.R", head: [-0.1, 0.5, 0], tail: [-0.1, 0.08, 0], parent: 7, radius: 0.06 },
];

function segDist(p: V3, a: V3, b: V3): { d: number; q: V3 } {
  const ab = sub(b, a);
  const h = Math.max(0, Math.min(1, dot(sub(p, a), ab) / dot(ab, ab)));
  const q = add(a, scl(ab, h));
  return { d: len(sub(p, q)), q };
}
const smin = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};

/** Signed distance of the limbed body (negative inside); the shoulder capsule bridges torso and arm. */
export function bodySdf(p: V3, inflate = 0): number {
  let d = Infinity;
  const B = SKELETON;
  // torso slightly wider than the spine bone radius, plus a shoulder bar
  d = segDist(p, [0, 0.92, 0], [0, 1.42, 0]).d - 0.15;
  d = smin(d, segDist(p, [-0.17, 1.4, 0], [0.17, 1.4, 0]).d - 0.07, 0.06);
  for (let i = 1; i < B.length; i++) {
    const b = B[i];
    d = smin(d, segDist(p, b.head, b.tail).d - b.radius, i % 2 === 1 ? 0.05 : 0.03);
  }
  return d - inflate;
}

export function buildBody(lib: MeshLib, edge = 0.03): Mesh {
  const s = lib.levelSet((p) => -bodySdf(p as V3), [-0.9, -0.05, -0.25], [0.9, 1.65, 0.25], edge);
  const d = lib.data(s);
  return weld(d.positions, d.triangles, 1e-9);
}

/**
 * Loose sleeve over the left arm and shoulder: the body surface pushed out by 45 mm with
 * ring folds of +-12 mm every 60 mm, kept between x = 0.20 m and x = 0.70 m (open at both ends).
 */
export function buildSleeve(lib: MeshLib, edge = 0.012): Mesh {
  const inside = (p: number[]) => {
    const fold = 0.012 * Math.sin((2 * Math.PI * p[0]) / 0.06);
    return -(bodySdf(p as V3) - 0.045 - fold);
  };
  const s = lib.levelSet(inside, [0.1, 1.0, -0.3], [0.86, 1.7, 0.3], edge);
  const d = lib.data(s);
  const m = weld(d.positions, d.triangles, 1e-9);
  const keep: number[] = [];
  for (let t = 0; t < m.indices.length; t += 3) {
    let cx = 0;
    for (let k = 0; k < 3; k++) cx += m.positions[3 * m.indices[t + k]] / 3;
    let cy = 0;
    for (let k = 0; k < 3; k++) cy += m.positions[3 * m.indices[t + k] + 1] / 3;
    if (cx > 0.2 && cx < 0.7 && cy > 1.2) keep.push(m.indices[t], m.indices[t + 1], m.indices[t + 2]);
  }
  return compact({ positions: m.positions, indices: Uint32Array.from(keep) });
}

/** Drops unused vertices. */
export function compact(m: Mesh): Mesh {
  const map = new Int32Array(m.positions.length / 3).fill(-1);
  const pos: number[] = [];
  const idx = new Uint32Array(m.indices.length);
  for (let i = 0; i < m.indices.length; i++) {
    const v = m.indices[i];
    if (map[v] < 0) { map[v] = pos.length / 3; pos.push(m.positions[3 * v], m.positions[3 * v + 1], m.positions[3 * v + 2]); }
    idx[i] = map[v];
  }
  return { positions: Float64Array.from(pos), indices: idx };
}

// ======================= 1. occlusion and curvature =======================

/**
 * Occlusion per facet: `rays` cosine-weighted directions over the hemisphere (Fibonacci spiral,
 * turned by a per-facet angle from a hash), any hit within `reach` metres counts. Returns openness 0..1.
 */
export function bakeOcclusion(m: Mesh, bvh: BVH, rays: number, reach: number): Float64Array {
  const fn = faceNormals(m);
  const nt = m.indices.length / 3;
  const out = new Float64Array(nt);
  const golden = Math.PI * (3 - Math.sqrt(5));
  const eps = 1e-6;
  for (let t = 0; t < nt; t++) {
    const n: V3 = [fn[3 * t], fn[3 * t + 1], fn[3 * t + 2]];
    const c = [0, 0, 0] as V3;
    for (let k = 0; k < 3; k++) for (let d = 0; d < 3; d++) c[d] += m.positions[3 * m.indices[3 * t + k] + d] / 3;
    const o = add(c, scl(n, eps));
    const tx = norm(Math.abs(n[0]) < 0.9 ? cross(n, [1, 0, 0]) : cross(n, [0, 1, 0]));
    const ty = cross(n, tx);
    const turn = (((t * 2654435761) >>> 0) / 4294967296) * 2 * Math.PI;
    let hit = 0;
    for (let i = 0; i < rays; i++) {
      const r = Math.sqrt((i + 0.5) / rays);
      const phi = i * golden + turn;
      const x = r * Math.cos(phi), y = r * Math.sin(phi), z = Math.sqrt(Math.max(0, 1 - r * r));
      const d: V3 = [tx[0] * x + ty[0] * y + n[0] * z, tx[1] * x + ty[1] * y + n[1] * z, tx[2] * x + ty[2] * y + n[2] * z];
      if (bvh.ray(o, d, reach, true, t).t < Infinity) hit++;
    }
    out[t] = 1 - hit / rays;
  }
  return out;
}

/**
 * Curvature per facet: every edge carries its signed dihedral angle (convex +, concave -).
 * A facet sums the edges within `radius` metres of its centroid, weighted by length and a
 * smooth falloff, divided by the falloff's integral: the result is an angle in radians,
 * about the dihedral angle when the facet sits on one straight edge.
 */
export function bakeCurvature(m: Mesh, radius: number): Float64Array {
  const fn = faceNormals(m);
  const edges = new Map<string, number[]>();
  for (let t = 0; t < m.indices.length / 3; t++)
    for (let k = 0; k < 3; k++) {
      const a = m.indices[3 * t + k], b = m.indices[3 * t + ((k + 1) % 3)];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      (edges.get(key) ?? edges.set(key, []).get(key)!).push(t);
    }
  type E = { a: V3; b: V3; ang: number };
  const sharp: E[] = [];
  for (const [key, ts] of edges) {
    if (ts.length !== 2) continue;
    const [i, j] = key.split(",").map(Number);
    const n1: V3 = [fn[3 * ts[0]], fn[3 * ts[0] + 1], fn[3 * ts[0] + 2]];
    const n2: V3 = [fn[3 * ts[1]], fn[3 * ts[1] + 1], fn[3 * ts[1] + 2]];
    const ang = Math.acos(Math.max(-1, Math.min(1, dot(n1, n2))));
    if (ang < 0.01) continue;
    // convex when the far corner of the second facet lies below the plane of the first
    const far = [0, 1, 2].map((k) => m.indices[3 * ts[1] + k]).find((v) => v !== i && v !== j)!;
    const s = dot(n1, sub(vtx(m, far), vtx(m, i))) < 0 ? 1 : -1;
    sharp.push({ a: vtx(m, i), b: vtx(m, j), ang: s * ang });
  }
  // grid over edge midpoints; edges longer than a cell are split into pieces first
  const cell = radius;
  const grid = new Map<string, E[]>();
  for (const e of sharp) {
    const L = len(sub(e.b, e.a));
    const pieces = Math.max(1, Math.ceil(L / (cell * 0.5)));
    for (let p = 0; p < pieces; p++) {
      const a = add(e.a, scl(sub(e.b, e.a), p / pieces)), b = add(e.a, scl(sub(e.b, e.a), (p + 1) / pieces));
      const mid = scl(add(a, b), 0.5);
      const k = mid.map((x) => Math.floor(x / cell)).join(",");
      (grid.get(k) ?? grid.set(k, []).get(k)!).push({ a, b, ang: e.ang });
    }
  }
  const nt = m.indices.length / 3;
  const out = new Float64Array(nt);
  const norm16 = (16 / 15) * radius;
  for (let t = 0; t < nt; t++) {
    const c: V3 = [0, 0, 0];
    for (let k = 0; k < 3; k++) for (let d = 0; d < 3; d++) c[d] += m.positions[3 * m.indices[3 * t + k] + d] / 3;
    const g = c.map((x) => Math.floor(x / cell));
    let sum = 0;
    for (let dx = -2; dx <= 2; dx++)
      for (let dy = -2; dy <= 2; dy++)
        for (let dz = -2; dz <= 2; dz++) {
          const list = grid.get(`${g[0] + dx},${g[1] + dy},${g[2] + dz}`);
          if (!list) continue;
          for (const e of list) {
            const s = segDist(c, e.a, e.b).d / radius;
            if (s >= 1) continue;
            sum += e.ang * len(sub(e.b, e.a)) * (1 - s * s) ** 2;
          }
        }
    out[t] = sum / norm16;
  }
  return out;
}

// ======================= skeleton, posing =======================

export type Mat = Float64Array; // 3x4 row-major: [r00 r01 r02 tx, r10 ...]

export function rotAbout(axis: V3, deg: number, pivot: V3): Mat {
  const [x, y, z] = norm(axis);
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), C = 1 - c;
  const R = [
    c + x * x * C, x * y * C - z * s, x * z * C + y * s,
    y * x * C + z * s, c + y * y * C, y * z * C - x * s,
    z * x * C - y * s, z * y * C + x * s, c + z * z * C,
  ];
  const M = new Float64Array(12);
  for (let r = 0; r < 3; r++) {
    M[4 * r] = R[3 * r]; M[4 * r + 1] = R[3 * r + 1]; M[4 * r + 2] = R[3 * r + 2];
    M[4 * r + 3] = pivot[r] - (R[3 * r] * pivot[0] + R[3 * r + 1] * pivot[1] + R[3 * r + 2] * pivot[2]);
  }
  return M;
}
const IDENT = () => Float64Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);
function matMul(A: Mat, B: Mat): Mat {
  const M = new Float64Array(12);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) M[4 * r + c] = A[4 * r] * B[c] + A[4 * r + 1] * B[4 + c] + A[4 * r + 2] * B[8 + c];
    M[4 * r + 3] = A[4 * r] * B[3] + A[4 * r + 1] * B[7] + A[4 * r + 2] * B[11] + A[4 * r + 3];
  }
  return M;
}
const apply = (M: Mat, p: V3): V3 => [
  M[0] * p[0] + M[1] * p[1] + M[2] * p[2] + M[3],
  M[4] * p[0] + M[5] * p[1] + M[6] * p[2] + M[7],
  M[8] * p[0] + M[9] * p[1] + M[10] * p[2] + M[11],
];

/** Skinning matrices (rest space to posed space) from local rotations {bone: [axis, degrees]} about each bone's head. */
export function poseMatrices(rot: Record<number, [V3, number]>): Mat[] {
  const out: Mat[] = [];
  SKELETON.forEach((b, i) => {
    const local = rot[i] ? rotAbout(rot[i][0], rot[i][1], b.head) : IDENT();
    out[i] = b.parent < 0 ? local : matMul(out[b.parent], local);
  });
  return out;
}

/** Weights: per vertex up to 4 (bone, weight) pairs, normalised. */
export type Weights = { bone: Int32Array; w: Float64Array }; // 4 per vertex

export function topFour(dense: Float64Array[], nv: number, floor = 0.01): Weights {
  const bone = new Int32Array(nv * 4).fill(-1), w = new Float64Array(nv * 4);
  for (let v = 0; v < nv; v++) {
    const list = dense.map((col, b) => [b, Math.max(0, col[v])]).sort((a, c) => c[1] - a[1]).slice(0, 4).filter((x) => x[1] >= floor);
    if (!list.length) list.push([dense.map((c) => c[v]).indexOf(Math.max(...dense.map((c) => c[v]))), 1]);
    const s = list.reduce((a, x) => a + x[1], 0);
    list.forEach(([b, x], k) => { bone[4 * v + k] = b; w[4 * v + k] = x / s; });
  }
  return { bone, w };
}

export function denseOf(W: Weights, nv: number, bones: number): Float64Array[] {
  const d = Array.from({ length: bones }, () => new Float64Array(nv));
  for (let v = 0; v < nv; v++) for (let k = 0; k < 4; k++) if (W.bone[4 * v + k] >= 0) d[W.bone[4 * v + k]][v] += W.w[4 * v + k];
  return d;
}

/** Linear blend skinning. */
export function skin(m: Mesh, W: Weights, mats: Mat[]): Mesh {
  const nv = m.positions.length / 3;
  const pos = new Float64Array(m.positions.length);
  for (let v = 0; v < nv; v++) {
    const p = vtx(m, v);
    const q = [0, 0, 0];
    for (let k = 0; k < 4; k++) {
      const b = W.bone[4 * v + k];
      if (b < 0) continue;
      const r = apply(mats[b], p);
      for (let d = 0; d < 3; d++) q[d] += W.w[4 * v + k] * r[d];
    }
    pos.set(q, 3 * v);
  }
  return { positions: pos, indices: m.indices };
}

// ======================= 4. automatic weights =======================

/** Every vertex to its nearest bone, weight 1 (the simple method). */
export function nearestBoneWeights(m: Mesh): Weights {
  const nv = m.positions.length / 3;
  const dense = SKELETON.map(() => new Float64Array(nv));
  for (let v = 0; v < nv; v++) {
    const p = vtx(m, v);
    let best = 0, bd = Infinity;
    SKELETON.forEach((b, i) => { const d = segDist(p, b.head, b.tail).d; if (d < bd) { bd = d; best = i; } });
    dense[best][v] = 1;
  }
  return topFour(dense, nv);
}

/**
 * Bone heat (after Baran and Popovic 2007). For each bone i solve
 *   (L + M H) w_i = M H p_i
 * L: cotangent stiffness (the surface heat operator), M: lumped vertex areas,
 * H_jj = c / d_j^2 where d_j is the distance from vertex j to its nearest bone that it can see
 * (a ray from the vertex to the bone does not leave through the surface), 0 when it sees none;
 * p_i(j) = 1 when bone i is that nearest visible bone (ties within 1% share). One Jacobi-CG solve per bone.
 */
export function heatWeights(m: Mesh, c = 1.0) {
  const nv = m.positions.length / 3;
  const bvh = new BVH(m);
  const { L, area } = cotan(m);
  const H = new Float64Array(nv);
  const P = SKELETON.map(() => new Float64Array(nv));
  let blind = 0;
  for (let v = 0; v < nv; v++) {
    const p = vtx(m, v);
    const cand = SKELETON.map((b, i) => ({ i, ...segDist(p, b.head, b.tail) })).sort((a, b) => a.d - b.d);
    const visible = cand.filter((x) => {
      const dir = norm(sub(x.q, p));
      const o = add(p, scl(dir, 1e-4));
      return bvh.ray(o, dir, x.d * 0.99 - 1e-4, true).t === Infinity;
    });
    if (!visible.length) { blind++; continue; }
    const d0 = visible[0].d;
    H[v] = c / (d0 * d0);
    const ties = visible.filter((x) => x.d <= d0 * 1.01);
    for (const x of ties) P[x.i][v] = 1 / ties.length;
  }
  for (let v = 0; v < nv; v++) L.add(v, v, area[v] * H[v]);
  const A = L.compile();
  let its = 0;
  const dense = P.map((p) => {
    const b = new Float64Array(nv);
    for (let v = 0; v < nv; v++) b[v] = area[v] * H[v] * p[v];
    const r = cg(A, b, p, 1e-8, 4000);
    its += r.iterations;
    return r.x;
  });
  return { weights: topFour(dense, nv), dense, blind, iterations: its };
}

// ======================= 3. weight transfer =======================

/**
 * Each shell vertex takes the weights at the closest point of the body surface (barycentric blend
 * of the three corners), then `smooth` passes of neighbour averaging (factor 0.5) over the shell,
 * then four influences, normalised.
 */
export function transferWeights(body: Mesh, bodyW: Weights, shell: Mesh, smooth = 10): Weights {
  const bvh = new BVH(body);
  const nb = SKELETON.length;
  const src = denseOf(bodyW, body.positions.length / 3, nb);
  const nv = shell.positions.length / 3;
  let dense = Array.from({ length: nb }, () => new Float64Array(nv));
  for (let v = 0; v < nv; v++) {
    const c = bvh.closest(vtx(shell, v));
    for (let k = 0; k < 3; k++) {
      const bv = body.indices[3 * c.tri + k];
      for (let b = 0; b < nb; b++) dense[b][v] += c.bary[k] * src[b][bv];
    }
  }
  const ring = neighbours(shell);
  for (let it = 0; it < smooth; it++) {
    dense = dense.map((col) => {
      const out = new Float64Array(nv);
      for (let v = 0; v < nv; v++) {
        let s = 0;
        for (const u of ring[v]) s += col[u];
        out[v] = 0.5 * col[v] + 0.5 * (ring[v].length ? s / ring[v].length : col[v]);
      }
      return out;
    });
  }
  return topFour(dense, nv);
}

// ======================= 2. shrink-fit =======================

/**
 * Pull a shell onto a closed body to `offset` metres.
 * Each pass: every vertex gets a target = closest body point + offset along the body's normal there;
 * then the shell is solved for positions that keep its original shape detail (uniform Laplacian
 * coordinates of the rest shell, which hold the folds) while matching the targets:
 *   minimise |Lx - delta0|^2 * keep + |x - target|^2 * pull   (per axis, conjugate gradients).
 * After the passes, a push-out moves any vertex closer than `offset` * 0.5 (or inside) back to offset.
 */
export function shrinkFit(shell: Mesh, body: Mesh, offset: number, keepFolds = true, passes = 8, keep = 4.0, pull = 1.0, smoothFolds = 30) {
  const bvh = new BVH(body);
  const vn = vertexNormals(body), fn = faceNormals(body);
  const nv = shell.positions.length / 3;
  const ring = neighbours(shell);
  // uniform Laplacian as a sparse matrix
  const Lu = new Sparse(nv);
  for (let v = 0; v < nv; v++) {
    Lu.add(v, v, 1);
    for (const u of ring[v]) Lu.add(v, u, -1 / ring[v].length);
  }
  const Lc = Lu.compile();
  const delta0 = [0, 1, 2].map((d) => {
    const x = new Float64Array(nv), y = new Float64Array(nv);
    for (let v = 0; v < nv; v++) x[v] = shell.positions[3 * v + d];
    for (let i = 0; i < nv; i++) { let s = 0; for (let k = Lc.ptr[i]; k < Lc.ptr[i + 1]; k++) s += Lc.val[k] * x[Lc.col[k]]; y[i] = s; }
    return y;
  });
  // normal matrix  keep * L^T L + pull * I
  const N = new Sparse(nv);
  const rows: Map<number, number>[] = Array.from({ length: nv }, () => new Map());
  for (let i = 0; i < nv; i++) for (let k = Lc.ptr[i]; k < Lc.ptr[i + 1]; k++) rows[i].set(Lc.col[k], Lc.val[k]);
  for (let i = 0; i < nv; i++) {
    const ri = [...rows[i]];
    for (const [a, va] of ri) for (const [b, vb] of ri) N.add(a, b, keep * va * vb);
    N.add(i, i, pull);
  }
  const Nc = N.compile();
  // L^T delta0
  const LtD = delta0.map((dl) => {
    const out = new Float64Array(nv);
    for (let i = 0; i < nv; i++) for (let k = Lc.ptr[i]; k < Lc.ptr[i + 1]; k++) out[Lc.col[k]] += Lc.val[k] * dl[i];
    return out;
  });
  let pos = Float64Array.from(shell.positions);
  // Fold height: the shell's own distance to the body minus a smoothed copy of it (30 passes of
  // neighbour averaging). A fold keeps that height above `offset`, measured from the lowest fold
  // valley, so valleys land on the offset and crests stand out by the fold's full depth.
  const sd0 = new Float64Array(nv);
  for (let v = 0; v < nv; v++) sd0[v] = signedDistance(bvh, vn, fn, vtx(shell, v)).sd;
  let sm = Float64Array.from(sd0);
  for (let it = 0; it < smoothFolds; it++) {
    const o = new Float64Array(nv);
    for (let v = 0; v < nv; v++) {
      let s = 0;
      for (const u of ring[v]) s += sm[u];
      o[v] = 0.5 * sm[v] + 0.5 * (ring[v].length ? s / ring[v].length : sm[v]);
    }
    sm = o;
  }
  const fold = new Float64Array(nv);
  let lowest = Infinity;
  for (let v = 0; v < nv; v++) { fold[v] = sd0[v] - sm[v]; lowest = Math.min(lowest, fold[v]); }
  for (let v = 0; v < nv; v++) fold[v] = keepFolds ? fold[v] - lowest : 0;
  const target = (p: V3, v: number): V3 => {
    const s = signedDistance(bvh, vn, fn, p);
    const n = norm(s.sd < 0 ? sub(s.point, p) : sub(p, s.point));
    const nn = s.dist < 1e-9 ? ([fn[3 * s.tri], fn[3 * s.tri + 1], fn[3 * s.tri + 2]] as V3) : n;
    return add(s.point, scl(nn, offset + fold[v]));
  };
  for (let pass = 0; pass < passes; pass++) {
    const tg = [new Float64Array(nv), new Float64Array(nv), new Float64Array(nv)];
    for (let v = 0; v < nv; v++) {
      const t = target([pos[3 * v], pos[3 * v + 1], pos[3 * v + 2]], v);
      for (let d = 0; d < 3; d++) tg[d][v] = t[d];
    }
    for (let d = 0; d < 3; d++) {
      const b = new Float64Array(nv);
      for (let v = 0; v < nv; v++) b[v] = keep * LtD[d][v] + pull * tg[d][v];
      const x0 = new Float64Array(nv);
      for (let v = 0; v < nv; v++) x0[v] = pos[3 * v + d];
      const r = cg(Nc, b, x0, 1e-9, 2000);
      for (let v = 0; v < nv; v++) pos[3 * v + d] = r.x[v];
    }
  }
  let pushed = 0;
  for (let v = 0; v < nv; v++) {
    const p: V3 = [pos[3 * v], pos[3 * v + 1], pos[3 * v + 2]];
    const s = signedDistance(bvh, vn, fn, p);
    if (s.sd < offset * 0.5) {
      pushed++;
      const n = s.sd < 0 ? norm(sub(s.point, p)) : norm(sub(p, s.point));
      pos.set(add(s.point, scl(n, offset)), 3 * v);
    }
  }
  return { mesh: { positions: pos, indices: shell.indices } as Mesh, pushed };
}

/** Signed distances of the vertices of `m` to a closed body. */
export function distancesTo(body: Mesh, m: Mesh): Float64Array {
  const bvh = new BVH(body);
  const vn = vertexNormals(body), fn = faceNormals(body);
  const out = new Float64Array(m.positions.length / 3);
  for (let v = 0; v < out.length; v++) out[v] = signedDistance(bvh, vn, fn, vtx(m, v)).sd;
  return out;
}

/** Plane slice of a mesh as segments, drawn as flat ribbons lying in the plane (for the sheet). */
export function sliceRibbons(m: Mesh, axis: number, at: number, width: number): Mesh {
  const pos: number[] = [], idx: number[] = [];
  const nrm: V3 = [0, 0, 0];
  nrm[axis] = 1;
  for (let t = 0; t < m.indices.length; t += 3) {
    const p = [0, 1, 2].map((k) => vtx(m, m.indices[t + k]));
    const pts: V3[] = [];
    for (let k = 0; k < 3; k++) {
      const a = p[k], b = p[(k + 1) % 3];
      const da = a[axis] - at, db = b[axis] - at;
      if ((da < 0) !== (db < 0)) pts.push(add(a, scl(sub(b, a), da / (da - db))));
    }
    if (pts.length !== 2) continue;
    const dir = norm(sub(pts[1], pts[0]));
    const side = scl(norm(cross(nrm, dir)), width / 2);
    const base = pos.length / 3;
    const a0 = sub(pts[0], side), a1 = add(pts[0], side), b0 = sub(pts[1], side), b1 = add(pts[1], side);
    pos.push(...a0, ...a1, ...b1, ...b0);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return { positions: Float64Array.from(pos), indices: Uint32Array.from(idx) };
}

export { closestOnTri };
