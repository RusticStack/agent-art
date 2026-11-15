// A cheap inside test on a body's triangles, used before the exact one.
//
// The exact inside test (one distance tool per point and solid) costs about 10 ms a point on a
// body of a thousand faces. This file sorts points with the body's mesh first:
// - far from every triangle (more than `near`) and outside by the ray count: outside;
// - far from every triangle and inside by the ray count: inside;
// - near a triangle (within the mesh's chord plus the shape's tolerance): unknown, the exact
//   test decides.
// The ray runs along a slanted direction (a fixed shear), so it rarely meets an edge or a corner
// of the axis-aligned shapes the hard tools make; a ray that passes within 1e-9 of a triangle's
// edge gives unknown too. The ray count is the signed crossing count (closed, outward triangles:
// 1 inside, 0 outside, more where solids of one body overlap). A mesh that is not closed or not
// oriented outward (some directed edge without its opposite, or a negative volume) gives unknown
// for every point: the exact test decides them all.

import type { CadMesh, Vec3 } from "../../backends/cad.ts";

/** What the mesh tells about a point ("on": on a flat face, within `onBand`). */
export type MeshSide = "inside" | "outside" | "on" | "unknown";

/** A body's triangles sorted into columns along the slanted ray, for `side` queries. */
export interface MeshIndex {
  /** False: the mesh is not closed or not outward; every point is "unknown". */
  sound: boolean;
  /** Points nearer than this to a triangle are "unknown" (m). */
  near: number;
  side(p: Vec3): MeshSide;
}

// the ray's slant: x and y move by these per unit of z (a sheared frame makes it vertical)
const SX = 0.0137;
const SY = 0.0291;

/**
 * Closed and oriented, allowing T-junctions (one face's border edge split by a corner the
 * face beside it has): every edge left without its opposite must lie along edges of the
 * opposite direction (each one's middle on such an edge).
 */
function closed(tris: Uint32Array, pos: Float64Array, gap: number): boolean {
  const seen = new Map<number, number>();
  const n = tris.length / 3;
  for (let t = 0; t < n; t++)
    for (let k = 0; k < 3; k++) {
      const a = tris[t * 3 + k]!;
      const b = tris[t * 3 + ((k + 1) % 3)]!;
      if (a === b) continue;
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      const key = lo * 4294967296 + hi;
      seen.set(key, (seen.get(key) ?? 0) + (a < b ? 1 : -1));
    }
  if (!seen.size) return false;
  const open: { a: number; b: number }[] = [];
  for (const [key, v] of seen) {
    if (v === 0) continue;
    if (Math.abs(v) > 1 || open.length > 2000) return false;
    const lo = Math.floor(key / 4294967296);
    const hi = key - lo * 4294967296;
    open.push(v > 0 ? { a: lo, b: hi } : { a: hi, b: lo });
  }
  const P = (i: number): Vec3 => [
    pos[i * 3]!,
    pos[i * 3 + 1]!,
    pos[i * 3 + 2]!,
  ];
  for (const e of open) {
    const a = P(e.a);
    const b = P(e.b);
    const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const m: Vec3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
    const ok = open.some((f) => {
      if (f === e) return false;
      const p = P(f.a);
      const q = P(f.b);
      const g: Vec3 = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
      // opposite direction
      if (g[0] * d[0] + g[1] * d[1] + g[2] * d[2] >= 0) return false;
      const gg = g[0] * g[0] + g[1] * g[1] + g[2] * g[2];
      const t =
        ((m[0] - p[0]) * g[0] + (m[1] - p[1]) * g[1] + (m[2] - p[2]) * g[2]) /
        gg;
      // the nearest point of that edge to the middle, within the gap
      const tc = Math.max(0, Math.min(1, t));
      const off = Math.hypot(
        p[0] + g[0] * tc - m[0],
        p[1] + g[1] * tc - m[1],
        p[2] + g[2] * tc - m[2],
      );
      return off < gap;
    });
    if (!ok) return false;
  }
  return true;
}

function signedVolume(pos: Float64Array, tris: Uint32Array): number {
  let v = 0;
  for (let t = 0; t < tris.length; t += 3) {
    const a = tris[t]! * 3;
    const b = tris[t + 1]! * 3;
    const c = tris[t + 2]! * 3;
    v +=
      pos[a]! * (pos[b + 1]! * pos[c + 2]! - pos[b + 2]! * pos[c + 1]!) -
      pos[a + 1]! * (pos[b]! * pos[c + 2]! - pos[b + 2]! * pos[c]!) +
      pos[a + 2]! * (pos[b]! * pos[c + 1]! - pos[b + 1]! * pos[c]!);
  }
  return v / 6;
}

/** Squared distance from p to triangle abc (closest point by regions). */
function distSqTri(
  p: Vec3,
  pos: Float64Array,
  ia: number,
  ib: number,
  ic: number,
): number {
  const ax = pos[ia]!,
    ay = pos[ia + 1]!,
    az = pos[ia + 2]!;
  const abx = pos[ib]! - ax,
    aby = pos[ib + 1]! - ay,
    abz = pos[ib + 2]! - az;
  const acx = pos[ic]! - ax,
    acy = pos[ic + 1]! - ay,
    acz = pos[ic + 2]! - az;
  const apx = p[0] - ax,
    apy = p[1] - ay,
    apz = p[2] - az;
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  const sq = (x: number, y: number, z: number) => x * x + y * y + z * z;
  if (d1 <= 0 && d2 <= 0) return sq(apx, apy, apz);
  const bpx = p[0] - pos[ib]!,
    bpy = p[1] - pos[ib + 1]!,
    bpz = p[2] - pos[ib + 2]!;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return sq(bpx, bpy, bpz);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    return sq(apx - v * abx, apy - v * aby, apz - v * abz);
  }
  const cpx = p[0] - pos[ic]!,
    cpy = p[1] - pos[ic + 1]!,
    cpz = p[2] - pos[ic + 2]!;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return sq(cpx, cpy, cpz);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    return sq(apx - w * acx, apy - w * acy, apz - w * acz);
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    const bcx = pos[ic]! - pos[ib]!,
      bcy = pos[ic + 1]! - pos[ib + 1]!,
      bcz = pos[ic + 2]! - pos[ib + 2]!;
    return sq(bpx - w * bcx, bpy - w * bcy, bpz - w * bcz);
  }
  const den = 1 / (va + vb + vc);
  const v = vb * den;
  const w = vc * den;
  return sq(
    apx - abx * v - acx * w,
    apy - aby * v - acy * w,
    apz - abz * v - acz * w,
  );
}

/**
 * Indexes a body's mesh for `side` queries. `near`: the band round the surface where the mesh
 * cannot tell (give the mesh's chord tolerance plus the shape's tolerance, with a margin).
 */
export function meshIndex(
  m: CadMesh,
  near: number,
  flat?: { band: number; on: number },
): MeshIndex {
  const pos = m.positions;
  // corners within 10 nm are one (the library's edge polygons can differ in the last digits)
  const key = new Map<string, number>();
  const tris = Uint32Array.from(m.triangles, (i) => {
    const k = `${Math.round(pos[i * 3]! * 1e8)},${Math.round(pos[i * 3 + 1]! * 1e8)},${Math.round(pos[i * 3 + 2]! * 1e8)}`;
    const had = key.get(k);
    if (had !== undefined) return had;
    key.set(k, i);
    return i;
  });
  const nt = tris.length / 3;
  const sound =
    nt > 0 && closed(tris, pos, near) && signedVolume(pos, tris) > 0;
  if (!sound) return { sound, near, side: () => "unknown" };
  // the triangles of a flat face lie on the face itself (no chord): nearer than `flat.on` is on
  // the face, nearer than `flat.band` unknown; the triangles of a curved face keep `near`
  const isFlat = new Uint8Array(nt);
  if (flat) {
    const byFace = new Map<number, number[]>();
    for (let t = 0; t < nt; t++) {
      const f = m.faceOfTriangle[t] ?? -1;
      if (f < 0) continue;
      let l = byFace.get(f);
      if (!l) byFace.set(f, (l = []));
      l.push(t);
    }
    for (const list of byFace.values()) {
      let n: Vec3 | null = null;
      let d = 0;
      let ok = true;
      for (const t of list) {
        const a = tris[t * 3]! * 3,
          b = tris[t * 3 + 1]! * 3,
          c = tris[t * 3 + 2]! * 3;
        const ux = pos[b]! - pos[a]!,
          uy = pos[b + 1]! - pos[a + 1]!,
          uz = pos[b + 2]! - pos[a + 2]!;
        const vx = pos[c]! - pos[a]!,
          vy = pos[c + 1]! - pos[a + 1]!,
          vz = pos[c + 2]! - pos[a + 2]!;
        const cx = uy * vz - uz * vy,
          cy = uz * vx - ux * vz,
          cz = ux * vy - uy * vx;
        const l = Math.hypot(cx, cy, cz);
        if (l < 1e-18) continue;
        const nn: Vec3 = [cx / l, cy / l, cz / l];
        if (!n) {
          n = nn;
          d = n[0] * pos[a]! + n[1] * pos[a + 1]! + n[2] * pos[a + 2]!;
          continue;
        }
        if (n[0] * nn[0] + n[1] * nn[1] + n[2] * nn[2] < 1 - 1e-9) ok = false;
        for (const v of [a, b, c])
          if (
            Math.abs(
              n[0] * pos[v]! + n[1] * pos[v + 1]! + n[2] * pos[v + 2]! - d,
            ) > 1e-9
          )
            ok = false;
        if (!ok) break;
      }
      if (ok) for (const t of list) isFlat[t] = 1;
    }
  }
  const flatBand2 = flat ? flat.band * flat.band : 0;
  const on2 = flat ? flat.on * flat.on : 0;
  // the sheared frame: (x - SX z, y - SY z) is the column of a point along the ray
  const nv = pos.length / 3;
  const u = new Float64Array(nv);
  const w = new Float64Array(nv);
  let u0 = Infinity,
    u1 = -Infinity,
    w0 = Infinity,
    w1 = -Infinity;
  for (let i = 0; i < nv; i++) {
    u[i] = pos[i * 3]! - SX * pos[i * 3 + 2]!;
    w[i] = pos[i * 3 + 1]! - SY * pos[i * 3 + 2]!;
    u0 = Math.min(u0, u[i]!);
    u1 = Math.max(u1, u[i]!);
    w0 = Math.min(w0, w[i]!);
    w1 = Math.max(w1, w[i]!);
  }
  u0 -= near;
  w0 -= near;
  u1 += near;
  w1 += near;
  const cells = Math.max(1, Math.min(160, Math.round(Math.sqrt(nt / 2))));
  const du = (u1 - u0) / cells || 1;
  const dw = (w1 - w0) / cells || 1;
  const col = (x: number, lo: number, d: number) =>
    Math.max(0, Math.min(cells - 1, Math.floor((x - lo) / d)));
  const bins: number[][] = Array.from({ length: cells * cells }, () => []);
  // the slant moves a point by at most |SX|,|SY| times its distance along z: a triangle's column
  // box is padded by the band so a near point finds it in its own column
  const pad = near * (1 + Math.max(SX, SY));
  for (let t = 0; t < nt; t++) {
    const a = tris[t * 3]!,
      b = tris[t * 3 + 1]!,
      c = tris[t * 3 + 2]!;
    const i0 = col(Math.min(u[a]!, u[b]!, u[c]!) - pad, u0, du);
    const i1 = col(Math.max(u[a]!, u[b]!, u[c]!) + pad, u0, du);
    const j0 = col(Math.min(w[a]!, w[b]!, w[c]!) - pad, w0, dw);
    const j1 = col(Math.max(w[a]!, w[b]!, w[c]!) + pad, w0, dw);
    for (let i = i0; i <= i1; i++)
      for (let j = j0; j <= j1; j++) bins[i * cells + j]!.push(t);
  }
  const near2 = near * near;
  const side = (p: Vec3): MeshSide => {
    const pu = p[0] - SX * p[2];
    const pw = p[1] - SY * p[2];
    if (pu < u0 || pu > u1 || pw < w0 || pw > w1) return "outside";
    const list = bins[col(pu, u0, du) * cells + col(pw, w0, dw)]!;
    let count = 0;
    let unsure = false;
    for (const t of list) {
      const a = tris[t * 3]!,
        b = tris[t * 3 + 1]!,
        c = tris[t * 3 + 2]!;
      const d2 = distSqTri(p, pos, a * 3, b * 3, c * 3);
      if (isFlat[t]) {
        if (d2 <= on2) return "on";
        if (d2 <= flatBand2) unsure = true;
      } else if (d2 <= near2) unsure = true;
      if (unsure) continue;
      // the vertical ray in the sheared frame from (pu, pw, z) upward
      const ua = u[a]! - pu,
        wa = w[a]! - pw;
      const ub = u[b]! - pu,
        wb = w[b]! - pw;
      const uc = u[c]! - pu,
        wc = w[c]! - pw;
      const e0 = ua * wb - wa * ub;
      const e1 = ub * wc - wb * uc;
      const e2 = uc * wa - wc * ua;
      const area = e0 + e1 + e2;
      if (Math.abs(area) < 1e-18) continue; // edge-on to the ray
      const tol = 1e-9 * Math.abs(area);
      if (Math.abs(e0) <= tol || Math.abs(e1) <= tol || Math.abs(e2) <= tol) {
        // the ray grazes an edge: only unknown when the crossing would be above the point
        const z = Math.max(pos[a * 3 + 2]!, pos[b * 3 + 2]!, pos[c * 3 + 2]!);
        if (z >= p[2]) unsure = true;
        continue;
      }
      const inside =
        (e0 > 0 && e1 > 0 && e2 > 0) || (e0 < 0 && e1 < 0 && e2 < 0);
      if (!inside) continue;
      // the crossing's height: barycentric weights e1 (a), e2 (b), e0 (c)
      const z =
        (e1 * pos[a * 3 + 2]! + e2 * pos[b * 3 + 2]! + e0 * pos[c * 3 + 2]!) /
        area;
      if (z <= p[2]) continue;
      // outward triangle facing up in the sheared frame: the ray leaves the solid there
      count += area > 0 ? 1 : -1;
    }
    if (unsure) return "unknown";
    return count > 0 ? "inside" : count === 0 ? "outside" : "unknown";
  };
  return { sound, near, side };
}
