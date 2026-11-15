// The ends of a rails body (soft/rails.ts): a point (every rail meets one apex), a flat cut
// (optionally raked, with an inset rim and a recess behind it: an intake mouth) or a taper to a
// smaller section. An end is extra rings beyond the end station plus a cap: the rings take the
// same cells as the stations (one panel or two triangles each), the cap is one flat face cut into
// triangles by ear clipping. Rings are whole loops round the body here (a mirrored body's half
// ring and its mirror), so an inset rim keeps the centre line's points on it.
// Axes: metres, Y up, the body faces +Z, its left is +X.
import type { Vec3 } from "../kernel/mesh/types.ts";

/** How one end of a rails body closes. A string is the kind alone. */
export interface RailsEnd {
  /** `flat` (default): a cap; `point`: an apex; `taper`: a smaller ring, then a cap or a point. */
  kind?: "flat" | "point" | "taper";
  /** Flat: degrees from upright, the top leaning out (negative: in). */
  rake?: number;
  /** Flat: a rim this wide (metres) inside the end ring, in its plane. */
  inset?: number;
  /** Flat with inset: the mouth inside the rim sunk this deep (metres). */
  recess?: number;
  /** Point: the apex this far out of the end ring's middle (metres, default 0); taper: its length. */
  length?: number;
  /** Taper: the end ring's size against the last station's (default 0.6). */
  scale?: number;
  /** Taper: how the small ring closes (default flat). */
  then?: "flat" | "point";
}

export type RailsEndSpec = RailsEnd | "flat" | "point";

export const endOf = (e: RailsEndSpec | undefined): RailsEnd =>
  e === undefined ? { kind: "flat" } : typeof e === "string" ? { kind: e } : e;

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 1e-15 ? mul(a, 1 / l) : [0, 0, 0];
};
const same = (a: Vec3, b: Vec3) =>
  Math.abs(a[0] - b[0]) < 1e-9 &&
  Math.abs(a[1] - b[1]) < 1e-9 &&
  Math.abs(a[2] - b[2]) < 1e-9;

/** A loop's middle (mean of its distinct points) and its plane normal (Newell), `out` side. */
export function loopPlane(
  loop: Vec3[],
  out: Vec3,
): { c: Vec3; n: Vec3; area: number } {
  const pts = distinct(loop);
  const c: Vec3 = [0, 0, 0];
  for (const p of pts) for (let k = 0; k < 3; k++) c[k] += p[k] / pts.length;
  let n: Vec3 = [0, 0, 0];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    n = add(n, cross(a, b));
  }
  const area = Math.hypot(n[0], n[1], n[2]) / 2;
  n = norm(n);
  if (area < 1e-12) n = norm(out);
  else if (dot(n, out) < 0) n = mul(n, -1);
  return { c, n, area };
}

/** The loop with consecutive repeats (rails run together) taken out, cyclic. */
export function distinct(loop: Vec3[]): Vec3[] {
  const out: Vec3[] = [];
  for (const p of loop)
    if (!out.length || !same(out[out.length - 1], p)) out.push(p);
  while (out.length > 1 && same(out[0], out[out.length - 1])) out.pop();
  return out;
}

/**
 * Rake: the end ring's points moved along the body (z) so the end face leans `deg` from upright,
 * its top out. `dir` +1 at the front end (out is +z), -1 at the rear.
 */
export function rakeRing(ring: Vec3[], deg: number, dir: 1 | -1): Vec3[] {
  const ys = ring.map((p) => p[1]);
  const yc = (Math.min(...ys) + Math.max(...ys)) / 2;
  const t = Math.tan((deg * Math.PI) / 180);
  return ring.map((p) => [p[0], p[1], p[2] + dir * (p[1] - yc) * t] as Vec3);
}

/**
 * A ring inside the loop by `w` metres in its plane (each point along the bisector of its two
 * edges; repeats keep their neighbours' move), held inside 0.8 of the way to the middle.
 */
export function insetLoop(loop: Vec3[], w: number, out: Vec3): Vec3[] {
  const { c, n } = loopPlane(loop, out);
  const N = loop.length;
  // in-plane inward normal of an edge a->b: the side the middle is on
  const inward = (a: Vec3, b: Vec3): Vec3 | null => {
    const e = sub(b, a);
    if (Math.hypot(e[0], e[1], e[2]) < 1e-9) return null;
    let m = norm(cross(n, e));
    const mid = mul(add(a, b), 0.5);
    if (dot(m, sub(c, mid)) < 0) m = mul(m, -1);
    return m;
  };
  return loop.map((p, i) => {
    // the nearest distinct neighbours on both sides
    let a = (i - 1 + N) % N;
    while (a !== i && same(loop[a], p)) a = (a - 1 + N) % N;
    let b = (i + 1) % N;
    while (b !== i && same(loop[b], p)) b = (b + 1) % N;
    const n1 = inward(loop[a], p);
    const n2 = inward(p, loop[b]);
    if (!n1 || !n2) return mul(add(p, c), 0.5);
    const d = norm(add(n1, n2));
    const k = Math.max(0.3, dot(d, n1));
    const far = Math.hypot(...sub(c, p));
    const s = Math.min(w / k, 0.8 * far);
    return add(p, mul(d, s));
  });
}

/** Each point moved along `n` by `by` metres. */
export const shiftLoop = (loop: Vec3[], n: Vec3, by: number): Vec3[] =>
  loop.map((p) => add(p, mul(n, by)));

/** The loop scaled about its middle and moved `len` along its plane's outward normal. */
export function taperLoop(
  loop: Vec3[],
  scale: number,
  len: number,
  out: Vec3,
): Vec3[] {
  const { c, n } = loopPlane(loop, out);
  return loop.map((p) => add(add(c, mul(sub(p, c), scale)), mul(n, len)));
}

/**
 * Ear clipping of a planar loop of vertex ids (no repeats): triangles in the loop's own turning
 * order (so the cap faces the way the loop runs). Null when the loop has no area.
 */
export function earClip(
  ids: number[],
  pos: (v: number) => Vec3,
  normal: Vec3,
): number[][] | null {
  if (ids.length < 3) return null;
  // a 2D frame in the plane
  const n = norm(normal);
  const ax: Vec3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u = norm(cross(n, ax));
  const v = cross(n, u);
  const p2 = new Map<number, [number, number]>();
  for (const id of ids) {
    const p = pos(id);
    p2.set(id, [dot(p, u), dot(p, v)]);
  }
  let area = 0;
  for (let i = 0; i < ids.length; i++) {
    const a = p2.get(ids[i])!;
    const b = p2.get(ids[(i + 1) % ids.length])!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  if (Math.abs(area) < 1e-12) return null;
  const sgn = Math.sign(area);
  const crossOf = (a: number[], b: number[], c: number[]) =>
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const inside = (q: number[], a: number[], b: number[], c: number[]) =>
    sgn * crossOf(a, b, q) > 1e-14 &&
    sgn * crossOf(b, c, q) > 1e-14 &&
    sgn * crossOf(c, a, q) > 1e-14;
  const left = [...ids];
  const out: number[][] = [];
  let guard = 0;
  while (left.length > 3 && guard++ < 10000) {
    // the ear with the widest least angle first (no thin slivers where a wider ear exists)
    let best = -1;
    let bestScore = -Infinity;
    for (let i = 0; i < left.length; i++) {
      const a = p2.get(left[(i - 1 + left.length) % left.length])!;
      const b = p2.get(left[i])!;
      const c = p2.get(left[(i + 1) % left.length])!;
      if (sgn * crossOf(a, b, c) <= 1e-14) continue;
      let ok = true;
      for (const id of left) {
        const q = p2.get(id)!;
        if (q === a || q === b || q === c) continue;
        if (inside(q, a, b, c)) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      const score = leastAngle2(a, b, c);
      if (score > bestScore) ((bestScore = score), (best = i));
    }
    if (best < 0) break;
    const i = best;
    out.push([
      left[(i - 1 + left.length) % left.length],
      left[i],
      left[(i + 1) % left.length],
    ]);
    left.splice(i, 1);
  }
  if (left.length === 3) out.push([left[0], left[1], left[2]]);
  else if (left.length > 3) return null;
  // a loop with points in a line (rails ending on one straight side) can leave a triangle with no
  // area: turn the edge it lies along (shared with the triangle beyond) so both have area
  const area2 = (t: number[]) => {
    const [a, b, c] = t.map((id) => p2.get(id)!);
    return sgn * crossOf(a, b, c);
  };
  for (let pass = 0; pass < 4 * out.length; pass++) {
    const bad = out.findIndex((t) => area2(t) <= 1e-12);
    if (bad < 0) break;
    const t = out[bad];
    // its longest edge (the one the middle point lies on)
    let e = 0;
    let longest = -1;
    for (let k = 0; k < 3; k++) {
      const a = p2.get(t[k])!;
      const b = p2.get(t[(k + 1) % 3])!;
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (l > longest) ((longest = l), (e = k));
    }
    const a = t[e];
    const b = t[(e + 1) % 3];
    const m = t[(e + 2) % 3];
    const other = out.findIndex(
      (u, i) =>
        i !== bad && [0, 1, 2].some((k) => u[k] === b && u[(k + 1) % 3] === a),
    );
    if (other < 0) return null;
    const u = out[other];
    const k = u.indexOf(b);
    const x = u[(k + 2) % 3];
    out[bad] = [a, x, m];
    out[other] = [x, b, m];
    if (area2(out[bad]) <= 1e-12 || area2(out[other]) <= 1e-12) return null;
  }
  return out;
}

function leastAngle2(a: number[], b: number[], c: number[]): number {
  const ang = (o: number[], p: number[], q: number[]) => {
    const x = [p[0] - o[0], p[1] - o[1]];
    const y = [q[0] - o[0], q[1] - o[1]];
    const l = Math.hypot(x[0], x[1]) * Math.hypot(y[0], y[1]);
    return l > 0
      ? Math.acos(Math.max(-1, Math.min(1, (x[0] * y[0] + x[1] * y[1]) / l)))
      : 0;
  };
  return Math.min(ang(a, b, c), ang(b, c, a), ang(c, a, b));
}
