// The facing mask term: how far a surface turns from a stated direction, by a normal smoothed
// across facets (each vertex's normal is the area-weighted mean of every triangle at its position,
// whatever face or chart it belongs to, then blended across the triangle), so the edge of moss on
// a faceted trunk follows the form, not the facet borders. Soft between `from_deg` (full) and
// `to_deg` (none); a noise breaks the edge into a ragged line.
// `exposure` (masks.ts) uses the bake's own normal, smooth inside a face but sharp across face
// borders, and counts the model's shadow: it stays as it was.
import type { RegionMesh } from "../kernel/mesh/types.ts";
import type { Bake } from "./bake.ts";
import { fbm3 } from "./effects.ts";

export interface FacingSpec {
  /** The direction (default up, [0, 1, 0]). */
  direction?: [number, number, number];
  /** Degrees from it where the mask is full (default 30). */
  from_deg?: number;
  /** Degrees from it where it is gone (default 60). */
  to_deg?: number;
  /** A ragged edge: degrees the edge wanders, over a stated size (default none). */
  noise?: { degrees: number; scale_mm: number; seed?: number };
}

/**
 * Normals per triangle corner, welded by position across faces and charts: the area-weighted mean
 * of the triangles at the corner's position that turn less than 60 degrees from its own triangle,
 * so a soft form reads smooth across facets while a hard corner (a flat end) stays a corner.
 */
export function weldedNormals(m: RegionMesh): Float32Array {
  const P = m.positions,
    T = m.triangles;
  const V = P.length / 3;
  const nT = T.length / 3;
  const key = (v: number) =>
    `${Math.round(P[v * 3] * 1e5)},${Math.round(P[v * 3 + 1] * 1e5)},${Math.round(P[v * 3 + 2] * 1e5)}`;
  const at = new Map<string, number>();
  const rep = new Int32Array(V);
  for (let v = 0; v < V; v++) {
    const k = key(v);
    const r = at.get(k);
    rep[v] = r ?? v;
    if (r === undefined) at.set(k, v);
  }
  const TN = new Float64Array(nT * 3);
  const around = new Map<number, number[]>();
  for (let t = 0; t < nT; t++) {
    const a = T[t * 3] * 3,
      b = T[t * 3 + 1] * 3,
      c = T[t * 3 + 2] * 3;
    const ux = P[b] - P[a],
      uy = P[b + 1] - P[a + 1],
      uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a],
      vy = P[c + 1] - P[a + 1],
      vz = P[c + 2] - P[a + 2];
    TN[t * 3] = uy * vz - uz * vy;
    TN[t * 3 + 1] = uz * vx - ux * vz;
    TN[t * 3 + 2] = ux * vy - uy * vx;
    for (let k = 0; k < 3; k++) {
      const r = rep[T[t * 3 + k]];
      (around.get(r) ?? around.set(r, []).get(r)!).push(t);
    }
  }
  const unitOf = (t: number) => {
    const l = Math.hypot(TN[t * 3], TN[t * 3 + 1], TN[t * 3 + 2]) || 1;
    return [TN[t * 3] / l, TN[t * 3 + 1] / l, TN[t * 3 + 2] / l];
  };
  const out = new Float32Array(nT * 9);
  for (let t = 0; t < nT; t++) {
    const own = unitOf(t);
    for (let k = 0; k < 3; k++) {
      let x = 0,
        y = 0,
        z = 0;
      for (const s of around.get(rep[T[t * 3 + k]]) ?? []) {
        const o = unitOf(s);
        if (o[0] * own[0] + o[1] * own[1] + o[2] * own[2] < 0.5) continue;
        x += TN[s * 3];
        y += TN[s * 3 + 1];
        z += TN[s * 3 + 2];
      }
      const l = Math.hypot(x, y, z) || 1;
      out[t * 9 + k * 3] = x / l;
      out[t * 9 + k * 3 + 1] = y / l;
      out[t * 9 + k * 3 + 2] = z / l;
    }
  }
  return out;
}
/** The facing share per texel, 0..1. */
export function facingMask(
  b: Bake,
  m: RegionMesh,
  f: FacingSpec,
  allow: (i: number) => boolean,
  what: string,
): Float32Array {
  const d = f.direction ?? [0, 1, 0];
  const l = Math.hypot(d[0], d[1], d[2]);
  if (!(l > 0))
    throw new Error(`${what}: facing.direction needs [x, y, z], not all 0`);
  const lo = f.from_deg ?? 30,
    hi = f.to_deg ?? 60;
  if (!(lo >= 0 && hi > lo && hi <= 180))
    throw new Error(
      `${what}: facing needs 0 <= from_deg < to_deg <= 180 (degrees from the direction), e.g. { facing: { direction: [0, 1, 0], from_deg: 25, to_deg: 55 } }`,
    );
  const D = [d[0] / l, d[1] / l, d[2] / l];
  const VN = weldedNormals(m);
  const P = m.positions,
    T = m.triangles;
  const N = b.size * b.size;
  const out = new Float32Array(N);
  const nz = f.noise;
  for (let i = 0; i < N; i++) {
    const t = b.tri[i];
    if (t < 0 || b.face[i] < 0 || !allow(i)) continue;
    // barycentric weights of the texel's point in its triangle
    const a = T[t * 3] * 3,
      bb = T[t * 3 + 1] * 3,
      c = T[t * 3 + 2] * 3;
    const px = b.position[i * 3],
      py = b.position[i * 3 + 1],
      pz = b.position[i * 3 + 2];
    const e0 = [P[bb] - P[a], P[bb + 1] - P[a + 1], P[bb + 2] - P[a + 2]];
    const e1 = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    const e2 = [px - P[a], py - P[a + 1], pz - P[a + 2]];
    const d00 = e0[0] * e0[0] + e0[1] * e0[1] + e0[2] * e0[2];
    const d01 = e0[0] * e1[0] + e0[1] * e1[1] + e0[2] * e1[2];
    const d11 = e1[0] * e1[0] + e1[1] * e1[1] + e1[2] * e1[2];
    const d20 = e2[0] * e0[0] + e2[1] * e0[1] + e2[2] * e0[2];
    const d21 = e2[0] * e1[0] + e2[1] * e1[1] + e2[2] * e1[2];
    const den = d00 * d11 - d01 * d01 || 1;
    let w1 = (d11 * d20 - d01 * d21) / den;
    let w2 = (d00 * d21 - d01 * d20) / den;
    w1 = Math.min(1, Math.max(0, w1));
    w2 = Math.min(1 - w1, Math.max(0, w2));
    const w0 = 1 - w1 - w2;
    const ia = t * 9,
      ib = t * 9 + 3,
      ic = t * 9 + 6;
    const n = [0, 1, 2].map(
      (k) => VN[ia + k] * w0 + VN[ib + k] * w1 + VN[ic + k] * w2,
    );
    const nl = Math.hypot(n[0], n[1], n[2]) || 1;
    const cos = (n[0] * D[0] + n[1] * D[1] + n[2] * D[2]) / nl;
    let ang = (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
    if (nz) {
      const s = nz.scale_mm / 1000;
      ang += nz.degrees * fbm3(px / s, py / s, pz / s, nz.seed ?? 1) * 1.4;
    }
    const x = Math.min(1, Math.max(0, (ang - lo) / (hi - lo)));
    out[i] = 1 - x * x * (3 - 2 * x);
  }
  return out;
}
