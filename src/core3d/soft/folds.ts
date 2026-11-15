// Folds as built: a stated fold (a spine's top edge, a crease with its rise) is an edge row of the
// panels. Its dihedral as built is measured over the mesh edges lying on the line (the turn between
// the two faces on it, weighted by edge length) and set against the turn the statement gives: the
// chords of the stated skin from the line to its two sides (a spine: across its flat top to the
// centre and down its flank to the foot; a crease: to the ends of its rise on both sides).
// Axes: metres, Y up, the craft faces +Z, its left is +X.
import type { RegionMesh } from "../kernel/mesh/types.ts";
import type { V2 } from "./planform-field.ts";

const DEG = 180 / Math.PI;

export interface FoldStatement {
  name: string;
  /** The fold line on the plan (+x half). */
  pts: V2[];
  /** How far across to each side the stated turn is read (toward its left, toward its right). */
  left: number;
  right: number;
}

export interface FoldMeasure {
  name: string;
  /** Mean dihedral (turn between the faces) along the line as built, degrees. */
  built: number;
  /** The stated turn, degrees. */
  stated: number;
  /** Plan length of the line carried by mesh edges, and the line's length, metres. */
  carried: number;
  length: number;
}

const len = (p: V2[]) => {
  let s = 0;
  for (let i = 0; i + 1 < p.length; i++)
    s += Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]);
  return s;
};

function segDist2(q: V2, a: V2, b: V2): { d: number; t: number } {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const L = dx * dx + dz * dz || 1e-12;
  const t = Math.max(
    0,
    Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dz) / L),
  );
  return { d: Math.hypot(q[0] - a[0] - t * dx, q[1] - a[1] - t * dz), t };
}

/** The fold's turn as built and as stated, per fold. `top(x, z)` is the stated top skin. */
export function measureFolds(
  mesh: RegionMesh,
  folds: FoldStatement[],
  top: (x: number, z: number) => number,
): FoldMeasure[] {
  const P = mesh.positions;
  const T = mesh.triangles;
  const nT = T.length / 3;
  // edge -> its triangles
  const owner = new Map<string, number[]>();
  for (let t = 0; t < nT; t++)
    for (let e = 0; e < 3; e++) {
      const a = T[t * 3 + e];
      const b = T[t * 3 + ((e + 1) % 3)];
      const k = a < b ? `${a},${b}` : `${b},${a}`;
      const l = owner.get(k);
      if (l) l.push(t);
      else owner.set(k, [t]);
    }
  const normal = (t: number): [number, number, number] => {
    const a = T[t * 3] * 3;
    const b = T[t * 3 + 1] * 3;
    const c = T[t * 3 + 2] * 3;
    const u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]];
    const v = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    const n: [number, number, number] = [
      u[1] * v[2] - u[2] * v[1],
      u[2] * v[0] - u[0] * v[2],
      u[0] * v[1] - u[1] * v[0],
    ];
    const L = Math.hypot(n[0], n[1], n[2]) || 1;
    return [n[0] / L, n[1] / L, n[2] / L];
  };
  const out: FoldMeasure[] = [];
  for (const f of folds) {
    let wsum = 0;
    let asum = 0;
    for (const [k, ts] of owner) {
      if (ts.length !== 2) continue;
      const [a, b] = k.split(",").map(Number);
      // the +x top half
      if (P[a * 3] < -1e-9 || P[b * 3] < -1e-9) continue;
      const qa: V2 = [P[a * 3], P[a * 3 + 2]];
      const qb: V2 = [P[b * 3], P[b * 3 + 2]];
      let on = false;
      for (let i = 0; i + 1 < f.pts.length && !on; i++)
        on =
          segDist2(qa, f.pts[i], f.pts[i + 1]).d < 1e-4 &&
          segDist2(qb, f.pts[i], f.pts[i + 1]).d < 1e-4;
      if (!on) continue;
      const ya = top(qa[0], qa[1]);
      const yb = top(qb[0], qb[1]);
      // (only the top skin's edge on the line)
      if (
        Math.abs(P[a * 3 + 1] - ya) > 0.3 ||
        Math.abs(P[b * 3 + 1] - yb) > 0.3
      )
        continue;
      const n1 = normal(ts[0]);
      const n2 = normal(ts[1]);
      const c = Math.max(
        -1,
        Math.min(1, n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2]),
      );
      const w = Math.hypot(qa[0] - qb[0], qa[1] - qb[1]);
      wsum += w;
      asum += Math.acos(c) * DEG * w;
    }
    // stated: at points along the line, the chords to both sides (across the line)
    let ssum = 0;
    let sn = 0;
    const L = len(f.pts);
    for (let i = 0; i + 1 < f.pts.length; i++) {
      const A = f.pts[i];
      const B = f.pts[i + 1];
      const dx = B[0] - A[0];
      const dz = B[1] - A[1];
      const l = Math.hypot(dx, dz) || 1;
      const nx = -dz / l;
      const nz = dx / l;
      const n = Math.max(1, Math.round(l / 0.25));
      for (let k = 0; k < n; k++) {
        const s = (k + 0.5) / n;
        const q: V2 = [A[0] + dx * s, A[1] + dz * s];
        const y = top(q[0], q[1]);
        const yl = top(Math.abs(q[0] + nx * f.left), q[1] + nz * f.left);
        const yr = top(Math.abs(q[0] - nx * f.right), q[1] - nz * f.right);
        // the two chords in the plane across the line
        const g1 = Math.atan2(yl - y, f.left);
        const g2 = Math.atan2(yr - y, f.right);
        // the turn between the chords (a straight skin through the line turns 0)
        ssum += Math.abs(g1 + g2) * DEG;
        sn++;
      }
    }
    out.push({
      name: f.name,
      built: wsum > 0 ? asum / wsum : 0,
      stated: sn ? ssum / sn : 0,
      carried: wsum,
      length: L,
    });
  }
  return out;
}

/** The reply line for the folds. */
export function foldWords(ms: FoldMeasure[]): string[] {
  if (!ms.length) return [];
  const r1 = (v: number) => Math.round(v * 10) / 10;
  return [
    `folds: ${ms
      .map(
        (m) =>
          `${m.name}: dihedral ${r1(m.built)} deg (stated ${r1(m.stated)}), ${Math.round((100 * m.carried) / Math.max(1e-9, m.length))} % of its ${r1(m.length)} m an edge of the panels`,
      )
      .join("; ")}`,
  ];
}
