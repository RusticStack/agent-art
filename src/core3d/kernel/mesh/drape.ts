// A plan polyline laid on a mesh as built: seen from above (top) or below (bottom), each stretch
// of the line over one triangle is lifted onto that triangle's plane, so the line lies ON the
// facets, broken where it crosses a facet edge, with the triangle index per stretch. Used for lines
// drawn on panels (seams, outlines of hatches) that are not built into the panel layout.
// Axes: metres, Y up; the plan is (x, z).
import type { RegionMesh, Vec3 } from "./types.ts";

export type P2 = [number, number];

export interface DrapeStretch {
  /** The triangle it lies on. */
  tri: number;
  /** Its points on that triangle's plane, metres. */
  pts: Vec3[];
}

export interface DrapeResult {
  stretches: DrapeStretch[];
  /** Plan length laid on the mesh and plan length that found no triangle under it, metres. */
  laid: number;
  missed: number;
}

const EPS = 1e-12;

/**
 * Lays the plan polyline `line` ([x, z] points, metres) on the mesh's triangles that face `side`
 * ("top": the highest triangle over each point among those facing up; "bottom": the lowest facing
 * down). `only` limits the triangles (a body's own regions).
 */
export function drapeLine(
  mesh: RegionMesh,
  line: P2[],
  side: "top" | "bottom",
  only?: (tri: number) => boolean,
): DrapeResult {
  const P = mesh.positions;
  const T = mesh.triangles;
  const nT = T.length / 3;
  const want = side === "top" ? 1 : -1;
  // candidate triangles: facing the side (by over 1 degree from vertical), with their plan box
  const cand: number[] = [];
  const box: number[] = [];
  for (let t = 0; t < nT; t++) {
    if (only && !only(t)) continue;
    const a = T[t * 3] * 3;
    const b = T[t * 3 + 1] * 3;
    const c = T[t * 3 + 2] * 3;
    const ux = P[b] - P[a];
    const uy = P[b + 1] - P[a + 1];
    const uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a];
    const vy = P[c + 1] - P[a + 1];
    const vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const L = Math.hypot(nx, ny, nz);
    if (!(L > 0) || (ny / L) * want < 0.02) continue;
    cand.push(t);
    box.push(
      Math.min(P[a], P[b], P[c]),
      Math.max(P[a], P[b], P[c]),
      Math.min(P[a + 2], P[b + 2], P[c + 2]),
      Math.max(P[a + 2], P[b + 2], P[c + 2]),
    );
  }
  // the height of triangle t over plan point q, or null when q is outside it
  const over = (t: number, x: number, z: number): number | null => {
    const a = T[t * 3] * 3;
    const b = T[t * 3 + 1] * 3;
    const c = T[t * 3 + 2] * 3;
    const x1 = P[a];
    const z1 = P[a + 2];
    const x2 = P[b];
    const z2 = P[b + 2];
    const x3 = P[c];
    const z3 = P[c + 2];
    const d = (z2 - z3) * (x1 - x3) + (x3 - x2) * (z1 - z3);
    if (Math.abs(d) < EPS) return null;
    const l1 = ((z2 - z3) * (x - x3) + (x3 - x2) * (z - z3)) / d;
    const l2 = ((z3 - z1) * (x - x3) + (x1 - x3) * (z - z3)) / d;
    const l3 = 1 - l1 - l2;
    const e = -1e-9;
    if (l1 < e || l2 < e || l3 < e) return null;
    return l1 * P[a + 1] + l2 * P[b + 1] + l3 * P[c + 1];
  };
  const pick = (x: number, z: number): { t: number; y: number } | null => {
    let best: { t: number; y: number } | null = null;
    for (let k = 0; k < cand.length; k++) {
      if (
        x < box[k * 4] - 1e-9 ||
        x > box[k * 4 + 1] + 1e-9 ||
        z < box[k * 4 + 2] - 1e-9 ||
        z > box[k * 4 + 3] + 1e-9
      )
        continue;
      const y = over(cand[k], x, z);
      if (y === null) continue;
      if (!best || (want > 0 ? y > best.y : y < best.y))
        best = { t: cand[k], y };
    }
    return best;
  };
  const stretches: DrapeStretch[] = [];
  let laid = 0;
  let missed = 0;
  for (let i = 0; i + 1 < line.length; i++) {
    const A = line[i];
    const B = line[i + 1];
    const dx = B[0] - A[0];
    const dz = B[1] - A[1];
    const len = Math.hypot(dx, dz);
    if (!(len > 0)) continue;
    // where the segment crosses a candidate triangle's edge (its parameter along the segment)
    const ts = [0, 1];
    const sx0 = Math.min(A[0], B[0]);
    const sx1 = Math.max(A[0], B[0]);
    const sz0 = Math.min(A[1], B[1]);
    const sz1 = Math.max(A[1], B[1]);
    for (let k = 0; k < cand.length; k++) {
      if (
        box[k * 4] > sx1 + 1e-9 ||
        box[k * 4 + 1] < sx0 - 1e-9 ||
        box[k * 4 + 2] > sz1 + 1e-9 ||
        box[k * 4 + 3] < sz0 - 1e-9
      )
        continue;
      const t = cand[k];
      for (let e = 0; e < 3; e++) {
        const p = T[t * 3 + e] * 3;
        const q = T[t * 3 + ((e + 1) % 3)] * 3;
        const ex = P[q] - P[p];
        const ez = P[q + 2] - P[p + 2];
        const den = dx * ez - dz * ex;
        if (Math.abs(den) < EPS) continue;
        const wx = P[p] - A[0];
        const wz = P[p + 2] - A[1];
        const s = (wx * ez - wz * ex) / den;
        const u = (wx * dz - wz * dx) / den;
        if (s > 1e-9 && s < 1 - 1e-9 && u >= -1e-9 && u <= 1 + 1e-9) ts.push(s);
      }
    }
    ts.sort((a, b) => a - b);
    const cut = ts.filter((s, k) => k === 0 || s - ts[k - 1] > 1e-9);
    for (let k = 0; k + 1 < cut.length; k++) {
      const s0 = cut[k];
      const s1 = cut[k + 1];
      const sm = (s0 + s1) / 2;
      const hit = pick(A[0] + dx * sm, A[1] + dz * sm);
      if (!hit) {
        missed += (s1 - s0) * len;
        continue;
      }
      laid += (s1 - s0) * len;
      const on = (s: number): Vec3 => {
        const x = A[0] + dx * s;
        const z = A[1] + dz * s;
        // (on the edge the barycentric test may fall a hair outside: clamp to the plane)
        const y = over(hit.t, x, z) ?? planeY(P, T, hit.t, x, z);
        return [x, y, z];
      };
      const last = stretches[stretches.length - 1];
      if (
        last &&
        last.tri === hit.t &&
        Math.abs(last.pts[last.pts.length - 1][0] - (A[0] + dx * s0)) < 1e-9 &&
        Math.abs(last.pts[last.pts.length - 1][2] - (A[1] + dz * s0)) < 1e-9
      )
        last.pts.push(on(s1));
      else stretches.push({ tri: hit.t, pts: [on(s0), on(s1)] });
    }
  }
  return { stretches, laid, missed };
}

/** The height of triangle t's plane at plan point (x, z). */
function planeY(
  P: ArrayLike<number>,
  T: ArrayLike<number>,
  t: number,
  x: number,
  z: number,
): number {
  const a = T[t * 3] * 3;
  const b = T[t * 3 + 1] * 3;
  const c = T[t * 3 + 2] * 3;
  const ux = P[b] - P[a];
  const uy = P[b + 1] - P[a + 1];
  const uz = P[b + 2] - P[a + 2];
  const vx = P[c] - P[a];
  const vy = P[c + 1] - P[a + 1];
  const vz = P[c + 2] - P[a + 2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  if (Math.abs(ny) < EPS) return P[a + 1];
  return P[a + 1] - (nx * (x - P[a]) + nz * (z - P[a + 2])) / ny;
}

/** Distance from a point to triangle t's plane, metres. */
export function planeDistance(mesh: RegionMesh, t: number, q: Vec3): number {
  const P = mesh.positions;
  const T = mesh.triangles;
  const a = T[t * 3] * 3;
  const b = T[t * 3 + 1] * 3;
  const c = T[t * 3 + 2] * 3;
  const ux = P[b] - P[a];
  const uy = P[b + 1] - P[a + 1];
  const uz = P[b + 2] - P[a + 2];
  const vx = P[c] - P[a];
  const vy = P[c + 1] - P[a + 1];
  const vz = P[c + 2] - P[a + 2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const L = Math.hypot(nx, ny, nz) || 1;
  return Math.abs(
    (nx * (q[0] - P[a]) + ny * (q[1] - P[a + 1]) + nz * (q[2] - P[a + 2])) / L,
  );
}
