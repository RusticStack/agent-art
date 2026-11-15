// The ends of a rails body (soft/rails.ts): a point (every rail meets one apex), a flat cut
// (optionally raked, with an inset rim and a recess behind it: an intake mouth) or a taper to a
// smaller section. An end is extra rings beyond the end station plus a cap: the rings take the
// same cells as the stations (one panel or two triangles each), the cap is one flat face cut into
// triangles by ear clipping. Rings are whole loops round the body here (a mirrored body's half
// ring and its mirror), so an inset rim keeps the centre line's points on it.
// Axes: metres, Y up, the body faces +Z, its left is +X.
import type { Vec3 } from "../kernel/mesh/types.ts";
import type { EndLobe } from "./rails-lobes.ts";
import type { EndRound } from "./rails-round.ts";
import type { EndDisc, EndSlats } from "./rails-endface.ts";

/** How one end of a rails body closes. A string is the kind alone. */
export interface RailsEnd {
  /**
   * `flat` (default): a cap; `point`: an apex; `taper`: a smaller ring, then a cap or a point;
   * `round`: rings shrinking over `steps` to a small flat or a point along a round profile.
   */
  kind?: "flat" | "point" | "taper" | "round";
  /** Flat, round: degrees from upright, the top leaning out (negative: in). */
  rake?: number;
  /**
   * Flat, round: degrees in plan, the side away from the centre line (a ring: away from its
   * middle) set back toward the body (negative: forward). With `rake`, both.
   */
  sweep?: number;
  /**
   * Flat: a rim this wide (metres) inside the end ring, in its plane; or per side
   * (`{ "top": 0.25, "bottom": 0.06, "inner": 0.12, "outer": 0.12 }`, `sides` for inner and
   * outer): a mouth that is a slot under a broad top rim.
   */
  inset?: number | (EndSides & { sides?: number });
  /**
   * Flat: a lip, the end ring brought out along the cut's normal by `proud` metres on the stated
   * sides (default top), so the rim stands proud of the face there (a mouth under a lip).
   */
  lip?: { proud: number; sides?: EndSide[] };
  /** Flat with inset: the mouth inside the rim sunk this deep (metres). */
  recess?: number;
  /**
   * The recess goes back along the body (`body`, the default on a raked or swept cut: back along z
   * and in plan along each rail's slope from the end station inward), straight along z (`axis`)
   * or along the cut's normal (`normal`, the default on an upright cut, where it is z).
   */
  recess_dir?: "body" | "axis" | "normal";
  /**
   * Point: the apex this far out of the end ring's middle (metres, default 0); taper: its length;
   * round: how far the round reaches out of the end ring (default half the ring's width).
   */
  length?: number;
  /** Taper: the end ring's size against the last station's (default 0.6). */
  scale?: number;
  /** Taper: how the small ring closes (default flat). */
  then?: "flat" | "point";
  /** Taper then point: the apex this far beyond the small ring (metres, default 0). */
  tip?: number;
  /** Round: rings out to the end (default 3). */
  steps?: number;
  /** Round: its profile in plan and in side view (2 round, 1 straight, larger fuller; default 2). */
  plan?: number;
  side?: number;
  /** Round: the end flat at this fraction of the ring's size (default 0: a point). */
  flat?: number;
  /**
   * Flat (raked, swept, with a mouth or not): the rim between the end face and the body's sides
   * rounded over `width` metres in `facets` panels (1 to 4, default 2); `mouth`: the lip between
   * the rim and the recess wall rounded over that width (soft/rails-round.ts).
   */
  round?: EndRound;
  /**
   * Flat (upright or raked): the end ring wraps these lobes, circles round stated centres (x, y),
   * with a valley where two meet; each may hold a mouth of its own (`depth`). soft/rails-lobes.ts.
   */
  lobes?: EndLobe[];
  /** The last stations blend into the lobed ring over this length (metres, default 0.4). */
  lobe_blend?: number;
  /**
   * Rows of cells over the blend (default: each about 0.6 of the smallest lobe's radius long,
   * stations added); 1 keeps the stations as stated.
   */
  lobe_rows?: number;
  /**
   * Flat with inset: a thin rim round the mouth, `width` metres of the face in its own material,
   * level with the face (`flush`, no step; it replaces a `lip`).
   */
  rim?: { width: number; flush?: boolean; material?: string };
  /** Flat: a round disc set into the end face (or standing out), a rim round it (rails-endface.ts). */
  disc?: EndDisc;
  /** Flat: slats, parallel slots sunk into the end face or the disc's floor (rails-endface.ts). */
  slats?: EndSlats;
}

export type RailsEndSpec = RailsEnd | "flat" | "point" | "round";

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
 * Rake and sweep together: the end ring's points moved along the body (z) so its face leans `rake`
 * from upright (top out) and `sweep` in plan (the side away from the middle set back). The middle
 * in plan is x 0 for a mirrored body's half ring (both halves alike), else the ring's own middle.
 * The ring stays one plane.
 */
export function shearRing(
  ring: Vec3[],
  rake: number,
  sweep: number,
  dir: 1 | -1,
  mirror: boolean,
): Vec3[] {
  const ys = ring.map((p) => p[1]);
  const yc = (Math.min(...ys) + Math.max(...ys)) / 2;
  const xs = ring.map((p) => p[0]);
  const xc = mirror ? 0 : (Math.min(...xs) + Math.max(...xs)) / 2;
  const tr = Math.tan((rake * Math.PI) / 180);
  const ts = Math.tan((sweep * Math.PI) / 180);
  // a ring off the centre line: "away from the middle" is away from x 0 too, so the outer side
  // (farther from x 0) is set back; a mirrored half: |x| from 0
  const away = (x: number) =>
    mirror ? Math.abs(x) : (x - xc) * (xc >= 0 ? 1 : -1);
  return ring.map(
    (p) =>
      [p[0], p[1], p[2] + dir * ((p[1] - yc) * tr - away(p[0]) * ts)] as Vec3,
  );
}

/**
 * A round end: rings out of the end loop along its normal, each scaled about the loop's middle
 * by the profile (in plan by `plan`, in height by `side`), the last at `flat` of the size (a
 * point when 0). Steps are even in the profile's angle, so the rings close up toward the end.
 */
export function roundRings(
  loop: Vec3[],
  out: Vec3,
  o: {
    length: number;
    steps: number;
    plan: number;
    side: number;
    flat: number;
  },
): Vec3[][] {
  const { c, n } = loopPlane(loop, out);
  let ex = norm(cross([0, 1, 0], n));
  if (Math.hypot(...ex) < 0.5) ex = [1, 0, 0];
  const ey = cross(n, ex);
  const prof = (t: number, p: number) =>
    Math.pow(Math.max(0, 1 - Math.pow(Math.min(1, t), p)), 1 / p);
  const rings: Vec3[][] = [];
  for (let k = 1; k <= o.steps; k++) {
    const t = Math.sin(((k / o.steps) * Math.PI) / 2);
    const sx = o.flat + (1 - o.flat) * prof(t, o.plan);
    const sy = o.flat + (1 - o.flat) * prof(t, o.side);
    rings.push(
      loop.map((p) => {
        const d = sub(p, c);
        const a = dot(d, ex);
        const b = dot(d, ey);
        const h = dot(d, n);
        return add(
          add(add(c, mul(ex, a * sx)), add(mul(ey, b * sy), mul(n, h))),
          mul(n, o.length * t),
        );
      }),
    );
  }
  return rings;
}

/** Sides of an end ring, as seen on the cut: top, bottom, inner (toward x 0), outer. */
export type EndSide = "top" | "bottom" | "inner" | "outer";
export type EndSides = Partial<Record<EndSide, number>>;

/**
 * Per edge of the loop (edge i runs from point i to i + 1): its inward direction in the plane and
 * how much of it faces each side (shares summing to 1). An edge whose inward direction points down
 * is on the top; one whose inward direction points away from x 0 is on the inner side.
 */
function edgeSides(
  loop: Vec3[],
  out: Vec3,
): { m: (Vec3 | null)[]; share: Record<EndSide, number>[]; n: Vec3 } {
  const { c, n } = loopPlane(loop, out);
  const N = loop.length;
  const flat = (v: Vec3): Vec3 => norm(sub(v, mul(n, dot(v, n))));
  const up = flat([0, 1, 0]);
  const m: (Vec3 | null)[] = [];
  const share: Record<EndSide, number>[] = [];
  for (let i = 0; i < N; i++) {
    const a = loop[i];
    const b = loop[(i + 1) % N];
    const e = sub(b, a);
    const zero = { top: 0, bottom: 0, inner: 0, outer: 0 };
    if (Math.hypot(e[0], e[1], e[2]) < 1e-9) {
      m.push(null);
      share.push(zero);
      continue;
    }
    let d = norm(cross(n, e));
    const mid = mul(add(a, b), 0.5);
    if (dot(d, sub(c, mid)) < 0) d = mul(d, -1);
    m.push(d);
    // away from the centre line, in the plane (a ring off the centre: its side away from x 0)
    const awayX = flat([Math.sign(mid[0]) || Math.sign(c[0]) || 1, 0, 0]);
    const k = {
      top: Math.max(0, -dot(d, up)) ** 2,
      bottom: Math.max(0, dot(d, up)) ** 2,
      inner: Math.max(0, dot(d, awayX)) ** 2,
      outer: Math.max(0, -dot(d, awayX)) ** 2,
    };
    const s = k.top + k.bottom + k.inner + k.outer || 1;
    share.push({
      top: k.top / s,
      bottom: k.bottom / s,
      inner: k.inner / s,
      outer: k.outer / s,
    });
  }
  return { m, share, n };
}

/**
 * A ring inside the loop by a width per side (metres; `sides` for inner and outer together) in
 * its plane: each edge moves in by its sides' widths (shared where it faces two), each point to
 * where its two edges' moved lines meet, held inside 0.8 of the way to the middle.
 */
export function insetSidesLoop(
  loop: Vec3[],
  w: EndSides & { sides?: number },
  out: Vec3,
): Vec3[] {
  const { c } = loopPlane(loop, out);
  const { m, share } = edgeSides(loop, out);
  const N = loop.length;
  const val = (k: EndSide) =>
    w[k] ?? (k === "inner" || k === "outer" ? w.sides : undefined) ?? 0;
  const width = share.map(
    (s) =>
      s.top * val("top") +
      s.bottom * val("bottom") +
      s.inner * val("inner") +
      s.outer * val("outer"),
  );
  const res = loop.map((p, i) => {
    let a = (i - 1 + N) % N;
    for (let g = 0; g < N && !m[a]; g++) a = (a - 1 + N) % N;
    let b = i;
    for (let g = 0; g < N && !m[b]; g++) b = (b + 1) % N;
    const n1 = m[a];
    const n2 = m[b];
    if (!n1 || !n2) return mul(add(p, c), 0.5);
    const w1 = width[a];
    const w2 = width[b];
    const k = dot(n1, n2);
    let d: Vec3;
    // edges within about 20 deg of each other (rails close together, a gently bent side): the
    // point moves along their mean direction by their mean width, not to where two nearly
    // parallel moved lines meet (far off when the widths differ)
    if (k > 0.94) {
      const bi = norm(add(n1, n2));
      d = mul(bi, (w1 + w2) / 2 / Math.max(0.3, dot(bi, n1)));
    } else {
      const al = (w1 - k * w2) / (1 - k * k);
      const be = (w2 - k * w1) / (1 - k * k);
      d = add(mul(n1, al), mul(n2, be));
    }
    const far = Math.hypot(...sub(c, p));
    const most = Math.min(0.8 * far, 3 * Math.max(w1, w2));
    const l = Math.hypot(d[0], d[1], d[2]);
    if (l > most) d = mul(d, most / l);
    return add(p, d);
  });
  // a fold: an edge of the inset turned back against its edge on the loop (short edges at a
  // rounded corner, under a wide side). Then the inset is the loop cut by each edge's moved line,
  // and each point goes to the nearest place on it, so points in order stay in order and points
  // together stay together.
  let folded = false;
  for (let i = 0; i < N && !folded; i++) {
    const e = sub(loop[(i + 1) % N], loop[i]);
    const f = sub(res[(i + 1) % N], res[i]);
    if (m[i] && dot(e, f) < -1e-12) folded = true;
  }
  return folded ? (clippedInset(loop, m, width, out) ?? res) : res;
}

/** The loop cut in its plane by each edge's line moved in by its width; each point to the nearest place on the cut. */
function clippedInset(
  loop: Vec3[],
  m: (Vec3 | null)[],
  width: number[],
  out: Vec3,
): Vec3[] | null {
  const { c, n } = loopPlane(loop, out);
  let ex = norm(cross([0, 1, 0], n));
  if (Math.hypot(...ex) < 0.5) ex = [1, 0, 0];
  const ey = cross(n, ex);
  const to2 = (p: Vec3): [number, number] => {
    const d = sub(p, c);
    return [dot(d, ex), dot(d, ey)];
  };
  const N = loop.length;
  let poly = loop.map(to2);
  for (let i = 0; i < N && poly.length >= 3; i++) {
    const mi = m[i];
    if (!mi) continue;
    const q = to2(add(loop[i], mul(mi, width[i])));
    const nn: [number, number] = [dot(mi, ex), dot(mi, ey)];
    const side = (p: [number, number]) =>
      (p[0] - q[0]) * nn[0] + (p[1] - q[1]) * nn[1];
    const next: [number, number][] = [];
    for (let k = 0; k < poly.length; k++) {
      const a = poly[k];
      const b = poly[(k + 1) % poly.length];
      const sa = side(a);
      const sb = side(b);
      if (sa >= 0) next.push(a);
      if (sa >= 0 !== sb >= 0) {
        const t = sa / (sa - sb);
        next.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    }
    poly = next;
  }
  if (poly.length < 3) return null;
  return loop.map((p) => {
    const [x, y] = to2(p);
    let best: [number, number] = poly[0];
    let bd = Infinity;
    for (let k = 0; k < poly.length; k++) {
      const a = poly[k];
      const b = poly[(k + 1) % poly.length];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const l2 = dx * dx + dy * dy;
      const t =
        l2 > 1e-18
          ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2))
          : 0;
      const s: [number, number] = [a[0] + dx * t, a[1] + dy * t];
      const d = (s[0] - x) ** 2 + (s[1] - y) ** 2;
      if (d < bd) ((bd = d), (best = s));
    }
    // within 2 mm of a corner of the cut: on the corner, so points that land together are one
    // point (no sliver between them)
    for (const q of poly)
      if (Math.hypot(q[0] - best[0], q[1] - best[1]) < 0.002) best = q;
    const h = dot(sub(p, c), n);
    return add(add(c, add(mul(ex, best[0]), mul(ey, best[1]))), mul(n, h));
  });
}

/**
 * The lip: the end ring brought out along the cut's normal by `proud` metres on the stated sides
 * (each point by how much its two edges face them), so a rim stands proud of the face there.
 */
export function lipLoop(
  loop: Vec3[],
  sides: EndSide[],
  proud: number,
  out: Vec3,
): Vec3[] {
  const { m, share, n } = edgeSides(loop, out);
  const N = loop.length;
  const of = (i: number) => sides.reduce((s, k) => s + share[i][k], 0);
  return loop.map((p, i) => {
    // the nearest edges of length on both sides: points where rails run together move as one
    let a = (i - 1 + N) % N;
    for (let g = 0; g < N && !m[a]; g++) a = (a - 1 + N) % N;
    let b = i;
    for (let g = 0; g < N && !m[b]; g++) b = (b + 1) % N;
    const f = Math.min(1, 0.5 * (of(a) + of(b)));
    return add(p, mul(n, proud * f));
  });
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
  const res = loop.map((p, i) => {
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
  // a fold (short edges at a rounded corner, narrower than the inset): the loop cut by each
  // edge's moved line instead, as for an inset per side
  const m = loop.map((p, i) => inward(p, loop[(i + 1) % N]));
  for (let i = 0; i < N; i++) {
    const e = sub(loop[(i + 1) % N], loop[i]);
    const f = sub(res[(i + 1) % N], res[i]);
    if (m[i] && dot(e, f) < -1e-12)
      return (
        clippedInset(
          loop,
          m,
          m.map(() => w),
          out,
        ) ?? res
      );
  }
  return res;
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
/**
 * A cap the ear clip could not make (points nearly in a line along a side, a slight dent): a fan
 * from the loop's middle, when every point sees the middle (each edge and the middle turn the
 * loop's way). The middle is a new point, made by `idOf` only when the fan is good.
 */
export function fanCap(
  ids: number[],
  pos: (v: number) => Vec3,
  normal: Vec3,
  idOf: (p: Vec3) => number,
): number[][] | null {
  if (ids.length < 3) return null;
  const n = norm(normal);
  const ax: Vec3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
  const u = norm(cross(n, ax));
  const v = cross(n, u);
  const P = ids.map(pos);
  const c: Vec3 = [0, 0, 0];
  for (const p of P) for (let k = 0; k < 3; k++) c[k] += p[k] / P.length;
  const to2 = (p: Vec3) => [dot(p, u), dot(p, v)];
  const q = P.map(to2);
  const m = to2(c);
  let area = 0;
  for (let i = 0; i < q.length; i++) {
    const a = q[i];
    const b = q[(i + 1) % q.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  if (Math.abs(area) < 1e-12) return null;
  const sgn = Math.sign(area);
  for (let i = 0; i < q.length; i++) {
    const a = q[i];
    const b = q[(i + 1) % q.length];
    const cr = (a[0] - m[0]) * (b[1] - m[1]) - (a[1] - m[1]) * (b[0] - m[0]);
    if (sgn * cr <= 1e-12) return null;
  }
  const mid = idOf(c);
  return ids.map((id, i) => [mid, id, ids[(i + 1) % ids.length]]);
}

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
