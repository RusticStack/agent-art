// Gaps between bodies and welds into a neighbour: where two closed meshes come closest (metres and
// both points), and a weld piece that runs a body's nearest patch on into its neighbour by a stated
// depth, so a body that floats a little off its neighbour still joins.
import type { MeshKernel } from "../kernel/mesh/index.ts";
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import { boxOf, dist, pointOf } from "./geom.ts";

/** Nearest point of triangle abc to p. */
function nearestOnTri(p: Vec3, a: Vec3, b: Vec3, c: Vec3): Vec3 {
  // Ericson, Real-Time Collision Detection 5.1.5
  const ab: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const ac: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const ap: Vec3 = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const dt = (u: Vec3, v: Vec3) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const at = (u: Vec3, k: number, v: Vec3, m: number): Vec3 => [
    a[0] + u[0] * k + v[0] * m,
    a[1] + u[1] * k + v[1] * m,
    a[2] + u[2] * k + v[2] * m,
  ];
  const d1 = dt(ab, ap);
  const d2 = dt(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp: Vec3 = [p[0] - b[0], p[1] - b[1], p[2] - b[2]];
  const d3 = dt(ab, bp);
  const d4 = dt(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return at(ab, d1 / (d1 - d3), ac, 0);
  const cp: Vec3 = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
  const d5 = dt(ab, cp);
  const d6 = dt(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return at(ab, 0, ac, d2 / (d2 - d6));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return [
      b[0] + (c[0] - b[0]) * w,
      b[1] + (c[1] - b[1]) * w,
      b[2] + (c[2] - b[2]) * w,
    ];
  }
  const den = 1 / (va + vb + vc);
  return at(ab, vb * den, ac, vc * den);
}

/** Nearest point of a mesh's surface to p (triangles culled by their boxes). */
export function nearestOnMesh(m: RegionMesh, p: Vec3): { at: Vec3; d: number } {
  const P = m.positions;
  const T = m.triangles;
  let best = { at: pointOf(P, T[0]), d: Infinity };
  for (let t = 0; t < T.length; t += 3) {
    const a = pointOf(P, T[t]);
    const b = pointOf(P, T[t + 1]);
    const c = pointOf(P, T[t + 2]);
    let out = 0;
    for (let k = 0; k < 3; k++) {
      const lo = Math.min(a[k], b[k], c[k]);
      const hi = Math.max(a[k], b[k], c[k]);
      const g = Math.max(lo - p[k], 0, p[k] - hi);
      out += g * g;
    }
    if (out >= best.d * best.d) continue;
    const q = nearestOnTri(p, a, b, c);
    const d = dist(p, q);
    if (d < best.d) best = { at: q, d };
  }
  return best;
}

export type Closest = { gap: number; onA: Vec3; onB: Vec3 };

/**
 * Where two meshes come closest: vertices of each against the other's triangles (vertices
 * subsampled to `samples` per side). A gap of 0 when the boxes and surfaces overlap (a vertex of
 * one lies within 0.1 mm of the other, or inside it per `inside`).
 */
export function closestBetween(
  a: RegionMesh,
  b: RegionMesh,
  inside?: (m: RegionMesh, p: Vec3) => boolean,
  samples = 1500,
): Closest {
  let best: Closest = { gap: Infinity, onA: [0, 0, 0], onB: [0, 0, 0] };
  const side = (x: RegionMesh, y: RegionMesh, swap: boolean) => {
    const n = x.positions.length / 3;
    const step = Math.max(1, Math.floor(n / samples));
    const by = boxOf(y.positions);
    for (let v = 0; v < n; v += step) {
      const p = pointOf(x.positions, v);
      let out = 0;
      for (let k = 0; k < 3; k++) {
        const g = Math.max(by.min[k] - p[k], 0, p[k] - by.max[k]);
        out += g * g;
      }
      if (out >= best.gap * best.gap) continue;
      const q = nearestOnMesh(y, p);
      if (q.d < best.gap)
        best = swap
          ? { gap: q.d, onA: q.at, onB: p }
          : { gap: q.d, onA: p, onB: q.at };
    }
  };
  side(a, b, false);
  side(b, a, true);
  if (best.gap > 1e-4 && inside) {
    // overlapping bodies whose sampled vertices miss the other's surface: a vertex of one inside
    // the other (the smaller mesh's vertices are tried, so a plate's tip inside a pod counts)
    const [x, y] = a.positions.length <= b.positions.length ? [a, b] : [b, a];
    const by = boxOf(y.positions);
    const n = x.positions.length / 3;
    const step = Math.max(1, Math.floor(n / samples));
    for (let v = 0; v < n; v += step) {
      const p = pointOf(x.positions, v);
      if ([0, 1, 2].some((k) => p[k] < by.min[k] || p[k] > by.max[k])) continue;
      if (inside(y, p)) {
        best = { ...best, gap: 0 };
        break;
      }
    }
  }
  return best;
}

/**
 * A weld piece from body `a` into its neighbour `b`: a's surface patch nearest b (vertices within
 * `gap + reach` of b) together with that patch moved toward b by `gap + weld`, closed as a convex
 * hull. Region `<op>:weld`. Null when a already overlaps b by the weld.
 */
export function weldPiece(
  k: MeshKernel,
  a: RegionMesh,
  b: RegionMesh,
  weld: number,
  op: string,
  inside: (m: RegionMesh, p: Vec3) => boolean,
): { piece: RegionMesh | null; closest: Closest } {
  const c = closestBetween(a, b, inside);
  if (c.gap === 0) return { piece: null, closest: c };
  const d: Vec3 = [
    c.onB[0] - c.onA[0],
    c.onB[1] - c.onA[1],
    c.onB[2] - c.onA[2],
  ];
  const dl = Math.hypot(d[0], d[1], d[2]) || 1;
  const u: Vec3 = [d[0] / dl, d[1] / dl, d[2] / dl];
  const reach = Math.max(weld, 0.5 * c.gap);
  const foot: Vec3[] = [];
  const n = a.positions.length / 3;
  for (let v = 0; v < n; v++) {
    const p = pointOf(a.positions, v);
    // the patch facing b: near the closest point, measured across and along the approach
    const w: Vec3 = [p[0] - c.onA[0], p[1] - c.onA[1], p[2] - c.onA[2]];
    const along = w[0] * u[0] + w[1] * u[1] + w[2] * u[2];
    if (along < -reach) continue;
    const q = nearestOnMesh(b, p);
    if (q.d <= c.gap + reach) foot.push(p);
  }
  if (foot.length < 3) foot.push(c.onA);
  const push = c.gap + weld;
  const tiny = Math.max(1e-4, 0.002 * weld);
  // the hull of small tetrahedra at the patch and at the patch moved into b
  const positions: number[] = [];
  const triangles: number[] = [];
  const tet = (p: Vec3) => {
    const o = positions.length / 3;
    positions.push(
      p[0] + tiny,
      p[1] + tiny,
      p[2] + tiny,
      p[0] + tiny,
      p[1] - tiny,
      p[2] - tiny,
      p[0] - tiny,
      p[1] + tiny,
      p[2] - tiny,
      p[0] - tiny,
      p[1] - tiny,
      p[2] + tiny,
    );
    triangles.push(
      o,
      o + 1,
      o + 2,
      o,
      o + 3,
      o + 1,
      o,
      o + 2,
      o + 3,
      o + 1,
      o + 3,
      o + 2,
    );
  };
  // the piece starts inside a (back by the weld) and is inset 4 % across, so none of its faces lies
  // in a face of a or b (coplanar faces make the union fail)
  const ctr: Vec3 = [0, 1, 2].map(
    (q) => foot.reduce((s, p) => s + p[q], 0) / foot.length,
  ) as Vec3;
  for (const p0 of foot) {
    const p: Vec3 = [0, 1, 2].map(
      (q) => ctr[q] + (p0[q] - ctr[q]) * 0.96 - u[q] * weld,
    ) as Vec3;
    tet(p);
    tet([
      p[0] + u[0] * (push + weld),
      p[1] + u[1] * (push + weld),
      p[2] + u[2] * (push + weld),
    ]);
  }
  const cloud: RegionMesh = {
    positions: Float64Array.from(positions),
    triangles: Uint32Array.from(triangles),
    region: new Uint32Array(triangles.length / 3),
    regions: [{ name: `${op}:weld`, op }],
    hardEdges: new Uint32Array(0),
  };
  const h = k.hull([cloud], op);
  h.regions = h.regions.map((r) => ({ ...r, name: `${op}:weld` }));
  return { piece: h, closest: c };
}
