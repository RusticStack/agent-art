// Lines along one direction through a mesh, answered fast: the mesh's triangles are binned on a grid
// in the plane across the direction, so a query looks only at the triangles over its cell. Each
// query gives every crossing of the whole line (both ways) as a signed distance along the direction
// and whether the line enters or leaves the solid there. Metres.
import type { RegionMesh, Vec3 } from "./types.ts";

export interface Crossing {
  /** Signed distance along the direction from the query point, metres. */
  t: number;
  /** True where the line, running along the direction, enters the solid (the face looks against it). */
  enter: boolean;
  /** The triangle crossed. */
  tri: number;
}

/** The two axes across a direction (unit), the direction third. */
export function acrossFrame(dir: Vec3): { u: Vec3; v: Vec3; n: Vec3 } {
  const l = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  const n: Vec3 = [dir[0] / l, dir[1] / l, dir[2] / l];
  const a: Vec3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1];
  const d = a[0] * n[0] + a[1] * n[1] + a[2] * n[2];
  const ur: Vec3 = [a[0] - d * n[0], a[1] - d * n[1], a[2] - d * n[2]];
  const ul = Math.hypot(ur[0], ur[1], ur[2]);
  const u: Vec3 = [ur[0] / ul, ur[1] / ul, ur[2] / ul];
  const v: Vec3 = [
    n[1] * u[2] - n[2] * u[1],
    n[2] * u[0] - n[0] * u[2],
    n[0] * u[1] - n[1] * u[0],
  ];
  return { u, v, n };
}

/** A mesh binned for lines along one direction. */
export class RayGrid {
  readonly mesh: RegionMesh;
  readonly frame: { u: Vec3; v: Vec3; n: Vec3 };
  private readonly cell: number;
  private readonly lo: [number, number];
  private readonly nu: number;
  private readonly nv: number;
  private readonly bins: number[][];
  /** Per vertex: [u, v, along]. */
  private readonly q: Float64Array;

  constructor(mesh: RegionMesh, dir: Vec3, cell?: number) {
    this.mesh = mesh;
    this.frame = acrossFrame(dir);
    const P = mesh.positions;
    const nV = P.length / 3;
    const q = new Float64Array(nV * 3);
    const { u, v, n } = this.frame;
    let u0 = Infinity;
    let v0 = Infinity;
    let u1 = -Infinity;
    let v1 = -Infinity;
    for (let i = 0; i < nV; i++) {
      const x = P[i * 3];
      const y = P[i * 3 + 1];
      const z = P[i * 3 + 2];
      const a = x * u[0] + y * u[1] + z * u[2];
      const b = x * v[0] + y * v[1] + z * v[2];
      q[i * 3] = a;
      q[i * 3 + 1] = b;
      q[i * 3 + 2] = x * n[0] + y * n[1] + z * n[2];
      u0 = Math.min(u0, a);
      v0 = Math.min(v0, b);
      u1 = Math.max(u1, a);
      v1 = Math.max(v1, b);
    }
    this.q = q;
    const nT = mesh.triangles.length / 3;
    const span = Math.max(u1 - u0, v1 - v0, 1e-6);
    this.cell = cell ?? Math.max(span / Math.max(4, Math.sqrt(nT)), 1e-4);
    this.lo = [u0 - 1e-9, v0 - 1e-9];
    this.nu = Math.max(1, Math.ceil((u1 - u0) / this.cell) + 1);
    this.nv = Math.max(1, Math.ceil((v1 - v0) / this.cell) + 1);
    this.bins = Array.from({ length: this.nu * this.nv }, () => []);
    const T = mesh.triangles;
    for (let t = 0; t < nT; t++) {
      let a0 = Infinity;
      let b0 = Infinity;
      let a1 = -Infinity;
      let b1 = -Infinity;
      for (let k = 0; k < 3; k++) {
        const w = T[t * 3 + k] * 3;
        a0 = Math.min(a0, q[w]);
        a1 = Math.max(a1, q[w]);
        b0 = Math.min(b0, q[w + 1]);
        b1 = Math.max(b1, q[w + 1]);
      }
      const i0 = this.ix(a0, 0);
      const i1 = this.ix(a1, 0);
      const j0 = this.ix(b0, 1);
      const j1 = this.ix(b1, 1);
      for (let i = i0; i <= i1; i++)
        for (let j = j0; j <= j1; j++) this.bins[i * this.nv + j].push(t);
    }
  }

  private ix(x: number, k: 0 | 1): number {
    const n = k === 0 ? this.nu : this.nv;
    return Math.min(
      n - 1,
      Math.max(0, Math.floor((x - this.lo[k]) / this.cell)),
    );
  }

  /** The point's coordinates across the direction and along it. */
  project(p: Vec3): [number, number, number] {
    const { u, v, n } = this.frame;
    return [
      p[0] * u[0] + p[1] * u[1] + p[2] * u[2],
      p[0] * v[0] + p[1] * v[1] + p[2] * v[2],
      p[0] * n[0] + p[1] * n[1] + p[2] * n[2],
    ];
  }

  /** Every crossing of the line through p along the direction, nearest-behind to furthest-ahead. */
  cross(p: Vec3): Crossing[] {
    const [a, b, s] = this.project(p);
    const out: Crossing[] = [];
    if (
      a < this.lo[0] ||
      b < this.lo[1] ||
      a > this.lo[0] + this.nu * this.cell ||
      b > this.lo[1] + this.nv * this.cell
    )
      return out;
    const bin = this.bins[this.ix(a, 0) * this.nv + this.ix(b, 1)];
    const q = this.q;
    const T = this.mesh.triangles;
    for (const t of bin) {
      const i = T[t * 3] * 3;
      const j = T[t * 3 + 1] * 3;
      const k = T[t * 3 + 2] * 3;
      const ax = q[i];
      const ay = q[i + 1];
      const bx = q[j];
      const by = q[j + 1];
      const cx = q[k];
      const cy = q[k + 1];
      const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      if (Math.abs(d) < 1e-16) continue;
      const l1 = ((by - cy) * (a - cx) + (cx - bx) * (b - cy)) / d;
      const l2 = ((cy - ay) * (a - cx) + (ax - cx) * (b - cy)) / d;
      const l3 = 1 - l1 - l2;
      // half-open on edges so a line through a shared edge is counted once
      if (l1 < -1e-12 || l2 < -1e-12 || l3 < -1e-12) continue;
      const at = l1 * q[i + 2] + l2 * q[j + 2] + l3 * q[k + 2];
      // d has the sign of the face normal along the direction: against it, the line enters
      out.push({ t: at - s, enter: d < 0, tri: t });
    }
    out.sort((x, y) => x.t - y.t);
    // a crossing through a shared edge or vertex is found more than once: keep one per place and sense
    return out.filter(
      (c, i) =>
        i === 0 || !(c.t - out[i - 1].t < 1e-9 && c.enter === out[i - 1].enter),
    );
  }

  /**
   * Height of p over the solid along the direction: positive, the distance ahead to where the line
   * enters it (p outside); negative, minus the distance back to where it left it (p inside); null
   * when the line ahead never meets the solid and p is outside.
   */
  height(p: Vec3): number | null {
    const c = this.cross(p);
    let ahead = 0;
    for (const x of c) if (x.t > 0) ahead++;
    // inside: an odd number of crossings ahead
    if (ahead % 2 === 1) {
      let back = -Infinity;
      for (const x of c) if (x.t <= 0) back = Math.max(back, x.t);
      return back === -Infinity ? 0 : back;
    }
    for (const x of c) if (x.t > 0) return x.t;
    return null;
  }
}
