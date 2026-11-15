// Shapes of the hardware kit as flat-faced solids (low poly by construction): every item is a
// stack of closed loops ("levels") joined band by band, closed by caps, built in its own frame
// (z out of the face it sits on, x and y on the face) and named face by face. A band between two
// loops of the same count is a ring of quads (two triangles where a twist leaves a quad not
// flat); a band between loops at one height is a flat step (an annulus). A cap may carry a recess
// (a socket, a slot) or a bore through the whole stack. Faces in one plane with one role merge
// into one face (the library's polyhedron with merge).

import type { Cad, Vec3 } from "../backends/cad.ts";
import { Part } from "../kernel/exact/part.ts";

export type V2 = [number, number];

/** One loop of the stack: its height and its points (anticlockwise seen from +z, round the axis). */
export interface Level {
  z: number;
  loop: V2[];
}

export interface StackSpec {
  levels: Level[];
  /** Role of band k (between level k and k + 1), or a role per loop side of that band. */
  bands: (string | ((side: number) => string))[];
  bottom: string;
  top: string;
  /** A recess in the top cap: its loop, depth, wall and floor roles. */
  recess?: { loop: V2[]; depth: number; wall: string; floor: string };
  /** A bore through every level (anticlockwise loop), its wall role. */
  bore?: { loop: V2[]; wall: string };
}

/** Flat polygons with roles: what `Part.polyhedron` takes, plus each polygon's role and plane. */
export interface Poly {
  points: Vec3[];
  faces: number[][];
  roles: string[];
}

const sub3 = (a: Vec3, b: Vec3): Vec3 => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
];
const cross3 = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot3 = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Newell's normal of a polygon (not unit). */
export function newell(ps: Vec3[]): Vec3 {
  const n: Vec3 = [0, 0, 0];
  ps.forEach((a, i) => {
    const b = ps[(i + 1) % ps.length]!;
    n[0] += (a[1] - b[1]) * (a[2] + b[2]);
    n[1] += (a[2] - b[2]) * (a[0] + b[0]);
    n[2] += (a[0] - b[0]) * (a[1] + b[1]);
  });
  return n;
}

/** A regular n-gon whose flats are `across` apart, a flat centred at angle `turn` (degrees). */
export function ngon(n: number, across: number, turn = 0): V2[] {
  const R = across / 2 / Math.cos(Math.PI / n);
  const t0 = (turn * Math.PI) / 180;
  return Array.from({ length: n }, (_, k) => {
    const a = t0 + ((2 * k - 1) * Math.PI) / n;
    return [R * Math.cos(a), R * Math.sin(a)] as V2;
  });
}

/** A rectangle w (x) by h (y), centred, anticlockwise. */
export const rect2 = (w: number, h: number): V2[] => [
  [-w / 2, -h / 2],
  [w / 2, -h / 2],
  [w / 2, h / 2],
  [-w / 2, h / 2],
];

/** The loop moved out (or in, negative) along each point's direction from the axis. */
export const radial = (loop: V2[], by: number): V2[] =>
  loop.map(([x, y]) => {
    const r = Math.hypot(x, y) || 1;
    return [x + (x / r) * by, y + (y / r) * by] as V2;
  });

/** The loop turned by `deg` about the axis. */
export const turned2 = (loop: V2[], deg: number): V2[] => {
  const c = Math.cos((deg * Math.PI) / 180);
  const s = Math.sin((deg * Math.PI) / 180);
  return loop.map(([x, y]) => [x * c - y * s, x * s + y * c] as V2);
};

const ang = (p: V2) => {
  const a = Math.atan2(p[1], p[0]);
  return a < 0 ? a + 2 * Math.PI : a;
};

function convex(loop: V2[]): boolean {
  let sign = 0;
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i]!;
    const b = loop[(i + 1) % loop.length]!;
    const c = loop[(i + 2) % loop.length]!;
    const z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(z) < 1e-15) continue;
    if (sign && Math.sign(z) !== sign) return false;
    sign = Math.sign(z);
  }
  return true;
}

class Builder {
  points: Vec3[] = [];
  faces: number[][] = [];
  roles: string[] = [];
  add(p: Vec3): number {
    this.points.push(p);
    return this.points.length - 1;
  }
  ring(loop: V2[], z: number): number[] {
    return loop.map(([x, y]) => this.add([x, y, z]));
  }
  /** A face oriented so its normal points along `want` (when given). */
  face(idx: number[], role: string, want?: Vec3): void {
    let f = idx;
    if (want) {
      const n = newell(f.map((i) => this.points[i]!));
      if (dot3(n, want) < 0) f = [...f].reverse();
    }
    this.faces.push(f);
    this.roles.push(role);
  }
  /** A quad, or two triangles when it is not flat. */
  quad(q: number[], role: string, want?: Vec3): void {
    const P = q.map((i) => this.points[i]!);
    const n = newell(P);
    const l = Math.hypot(...n) || 1;
    const off = Math.max(
      ...P.map((p) => Math.abs(dot3(sub3(p, P[0]!), n) / l)),
    );
    if (off < 1e-10) this.face(q, role, want);
    else {
      this.face([q[0]!, q[1]!, q[2]!], role, want);
      this.face([q[0]!, q[2]!, q[3]!], role, want);
    }
  }
  /**
   * The flat annulus between an outer and an inner loop at one height, as triangles merged
   * later: an outer loop that is not convex first gets a convex helper loop under its points.
   */
  annulus(outer: number[], inner: number[], role: string, up: boolean): void {
    const want: Vec3 = [0, 0, up ? 1 : -1];
    const P2 = (i: number) => [this.points[i]![0], this.points[i]![1]] as V2;
    const z = this.points[outer[0]!]![2];
    let O = outer;
    if (!convex(O.map(P2))) {
      const rIn = Math.max(...inner.map((i) => Math.hypot(...P2(i))));
      const rMin = Math.min(...O.map((i) => Math.hypot(...P2(i))));
      const r = rIn + (rMin - rIn) * 0.5;
      const helper = O.map((i) => {
        const a = ang(P2(i));
        return this.add([r * Math.cos(a), r * Math.sin(a), z]);
      });
      for (let k = 0; k < O.length; k++) {
        const k1 = (k + 1) % O.length;
        this.face([O[k]!, O[k1]!, helper[k1]!, helper[k]!], role, want);
      }
      O = helper;
    }
    // merge the two loops by angle from their smallest-angle points
    const start = (L: number[]) => {
      let b = 0;
      L.forEach((i, k) => {
        if (ang(P2(i)) < ang(P2(L[b]!))) b = k;
      });
      return [...L.slice(b), ...L.slice(0, b)];
    };
    const A = start(O);
    const B = start(inner);
    const at = (L: number[], k: number) =>
      ang(P2(L[k % L.length]!)) + (k >= L.length ? 2 * Math.PI : 0);
    let i = 0;
    let j = 0;
    while (i < A.length || j < B.length) {
      const nextA = i < A.length ? at(A, i + 1) : Infinity;
      const nextB = j < B.length ? at(B, j + 1) : Infinity;
      if (nextA <= nextB) {
        this.face(
          [A[i % A.length]!, A[(i + 1) % A.length]!, B[j % B.length]!],
          role,
          want,
        );
        i++;
      } else {
        this.face(
          [A[i % A.length]!, B[(j + 1) % B.length]!, B[j % B.length]!],
          role,
          want,
        );
        j++;
      }
    }
  }
}

const outward = (pts: Vec3[], sign = 1): Vec3 => {
  const c = pts.reduce<Vec3>(
    (s, p) => [s[0] + p[0] / pts.length, s[1] + p[1] / pts.length, 0],
    [0, 0, 0],
  );
  return [c[0] * sign, c[1] * sign, 0];
};

/** The stack as flat polygons with roles (see the file header). */
export function stackPoly(s: StackSpec): Poly {
  const b = new Builder();
  const L = s.levels;
  const rings = L.map((l) => b.ring(l.loop, l.z));
  const boreRings = s.bore
    ? [b.ring(s.bore.loop, L[0]!.z), b.ring(s.bore.loop, L[L.length - 1]!.z)]
    : null;
  // bottom cap
  if (boreRings) b.annulus(rings[0]!, boreRings[0]!, s.bottom, false);
  else b.face(rings[0]!, s.bottom, [0, 0, -1]);
  // bands
  for (let k = 0; k + 1 < L.length; k++) {
    const r0 = rings[k]!;
    const r1 = rings[k + 1]!;
    const rb = s.bands[k] ?? `band${k}`;
    const roleOf = (i: number) => (typeof rb === "string" ? rb : rb(i));
    const role = roleOf(0);
    if (Math.abs(L[k]!.z - L[k + 1]!.z) < 1e-12) {
      // a step: the inner loop is the narrower one
      const m0 = Math.max(...L[k]!.loop.map((p) => Math.hypot(...p)));
      const m1 = Math.max(...L[k + 1]!.loop.map((p) => Math.hypot(...p)));
      if (m1 < m0) b.annulus(r0, r1, role, true);
      else b.annulus(r1, r0, role, false);
      continue;
    }
    if (r0.length !== r1.length)
      throw new Error(
        `band ${k}: loops of ${r0.length} and ${r1.length} points at different heights`,
      );
    for (let i = 0; i < r0.length; i++) {
      const i1 = (i + 1) % r0.length;
      const q = [r0[i]!, r0[i1]!, r1[i1]!, r1[i]!];
      b.quad(q, roleOf(i));
    }
  }
  const top = rings[rings.length - 1]!;
  const zt = L[L.length - 1]!.z;
  if (boreRings) {
    b.annulus(top, boreRings[1]!, s.top, true);
    const [lo, hi] = boreRings;
    for (let i = 0; i < lo.length; i++) {
      const i1 = (i + 1) % lo.length;
      const q = [lo[i]!, lo[i1]!, hi[i1]!, hi[i]!];
      b.quad(
        q,
        s.bore!.wall,
        outward(
          q.map((x) => b.points[x]!),
          -1,
        ),
      );
    }
  } else if (s.recess) {
    const rt = b.ring(s.recess.loop, zt);
    const rf = b.ring(s.recess.loop, zt - s.recess.depth);
    b.annulus(top, rt, s.top, true);
    for (let i = 0; i < rt.length; i++) {
      const i1 = (i + 1) % rt.length;
      const q = [rt[i]!, rt[i1]!, rf[i1]!, rf[i]!];
      b.quad(
        q,
        s.recess.wall,
        outward(
          q.map((x) => b.points[x]!),
          -1,
        ),
      );
    }
    b.face(rf, s.recess.floor, [0, 0, 1]);
  } else b.face(top, s.top, [0, 0, 1]);
  return { points: b.points, faces: b.faces, roles: b.roles };
}

/** A closed plate: a loop extruded from z0 to z1 (side role per loop side, or one role). */
export function prismPoly(
  loop: V2[],
  z0: number,
  z1: number,
  roles: {
    bottom: string;
    top: string;
    side: string | ((k: number) => string);
  },
): Poly {
  const b = new Builder();
  const lo = b.ring(loop, z0);
  const hi = b.ring(loop, z1);
  // anticlockwise loop: the side quads face out by their own winding
  const area = loop.reduce(
    (s, p, i) =>
      s +
      p[0] * loop[(i + 1) % loop.length]![1] -
      loop[(i + 1) % loop.length]![0] * p[1],
    0,
  );
  const ccw = area > 0;
  b.face(lo, roles.bottom, [0, 0, -1]);
  b.face(hi, roles.top, [0, 0, 1]);
  for (let i = 0; i < loop.length; i++) {
    const i1 = (i + 1) % loop.length;
    const q = ccw
      ? [lo[i]!, lo[i1]!, hi[i1]!, hi[i]!]
      : [lo[i1]!, lo[i]!, hi[i]!, hi[i1]!];
    b.faces.push(q);
    b.roles.push(typeof roles.side === "string" ? roles.side : roles.side(i));
  }
  return { points: b.points, faces: b.faces, roles: b.roles };
}

/** A poly moved into a frame: origin o, axes x, y, z (columns). */
export function placePoly(p: Poly, o: Vec3, x: Vec3, y: Vec3, z: Vec3): Poly {
  return {
    ...p,
    points: p.points.map(
      (q) =>
        [
          o[0] + x[0] * q[0] + y[0] * q[1] + z[0] * q[2],
          o[1] + x[1] * q[0] + y[1] * q[1] + z[1] * q[2],
          o[2] + x[2] * q[0] + y[2] * q[1] + z[2] * q[2],
        ] as Vec3,
    ),
  };
}

/**
 * The poly as a closed solid named `<id>:<role>`: each face of the solid takes the role of the
 * polygon in its plane that holds its point (faces of one role in one plane are merged).
 */
export function polyPart(cad: Cad, id: string, p: Poly): Part {
  const planes = p.faces.map((f) => {
    const pts = f.map((i) => p.points[i]!);
    const n = newell(pts);
    const l = Math.hypot(...n) || 1;
    const u: Vec3 = [n[0] / l, n[1] / l, n[2] / l];
    return { u, d: dot3(u, pts[0]!), pts };
  });
  const inPoly = (q: Vec3, k: number): number => {
    // distance from q to the polygon (0 inside), in its plane
    const { u, pts } = planes[k]!;
    let inside = true;
    let best = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % pts.length]!;
      const e = sub3(b, a);
      const w = sub3(q, a);
      if (dot3(cross3(e, w), u) < -1e-12) inside = false;
      const t = Math.max(0, Math.min(1, dot3(w, e) / (dot3(e, e) || 1)));
      best = Math.min(
        best,
        Math.hypot(...sub3(w, [e[0] * t, e[1] * t, e[2] * t])),
      );
    }
    return inside ? 0 : best;
  };
  return Part.polyhedron(cad, {
    id,
    points: p.points,
    faces: p.faces,
    merge: true,
    name: (info) => {
      let best = -1;
      let bestD = Infinity;
      planes.forEach((pl, k) => {
        if (dot3(pl.u, info.normal) < 0.999) return;
        if (Math.abs(dot3(pl.u, info.point) - pl.d) > 1e-7) return;
        const d = inPoly(info.point, k);
        if (d < bestD) {
          bestD = d;
          best = k;
        }
      });
      return best >= 0 ? p.roles[best]! : "face";
    },
  });
}
