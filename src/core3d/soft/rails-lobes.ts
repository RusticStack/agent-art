// Lobes on a rails body's end (soft/rails.ts, `lobes` on a flat end): the end's outline wraps each
// lobe, a circle round a stated centre (a rounded cowl round a nozzle), with a valley where two
// lobes meet. Each point of the end ring near a lobe moves onto the outline of the lobes' union:
// out from a lobe's centre onto its circle, or, where that lands inside a neighbour, onto the point
// where the two circles cross (the valley). Points farther than `reach` past every circle stay;
// between `reach` and twice it they move part of the way. The last stations blend into the lobed
// ring over `lobe_blend` metres. Where the ring is too coarse to hold the lobes' round, rails are
// added on its sides (on the straight line between two rails at every station, so the body
// elsewhere keeps its shape and its cells stay quads). A lobe with `depth` holds a mouth of its own:
// a round hole in the end face `inset` inside its circle, sunk `depth` into the body.
// Axes: metres, Y up, the body faces +Z, its left is +X.
import type { Vec3 } from "../kernel/mesh/types.ts";
import { triangulatePolygon } from "./cdt.ts";

type V2 = [number, number];

export interface EndLobe {
  /** The lobe's centre in the end's section (x, y), metres. */
  centre: V2;
  radius: number;
  /** A mouth of its own: a round hole this deep (metres) in the end face. */
  depth?: number;
  /** The mouth's rim: this far inside the lobe's circle (default 0.15 of the radius). */
  inset?: number;
  /** End-ring points this far past the circle (metres, default 0.4 of the radius) move onto it. */
  reach?: number;
}

const reachOf = (l: EndLobe) => Math.max(0, l.reach ?? 0.4 * l.radius);

/** Points where two circles cross (none, or two). */
function crossings(a: EndLobe, b: EndLobe): V2[] {
  const dx = b.centre[0] - a.centre[0];
  const dy = b.centre[1] - a.centre[1];
  const d = Math.hypot(dx, dy);
  if (
    d < 1e-12 ||
    d >= a.radius + b.radius ||
    d <= Math.abs(a.radius - b.radius)
  )
    return [];
  const k = (a.radius * a.radius - b.radius * b.radius + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, a.radius * a.radius - k * k));
  const mx = a.centre[0] + (dx * k) / d;
  const my = a.centre[1] + (dy * k) / d;
  return [
    [mx + (-dy * h) / d, my + (dx * h) / d],
    [mx - (-dy * h) / d, my - (dx * h) / d],
  ];
}

const inside = (p: V2, l: EndLobe, tol = 1e-9) =>
  Math.hypot(p[0] - l.centre[0], p[1] - l.centre[1]) < l.radius - tol;

/**
 * Where an end-ring point goes: onto the lobes' outline (weight 1), part way (0 to 1), or not at all.
 */
export function lobeTarget(p: V2, lobes: EndLobe[]): { q: V2; w: number } {
  let best: { q: V2; w: number; d: number } | null = null;
  lobes.forEach((l, i) => {
    const dx = p[0] - l.centre[0];
    const dy = p[1] - l.centre[1];
    const d = Math.hypot(dx, dy);
    const past = d - l.radius;
    const r = reachOf(l);
    const w = past <= r ? 1 : r > 0 && past < 2 * r ? 1 - (past - r) / r : 0;
    if (w <= 0) return;
    let q: V2 =
      d > 1e-12
        ? [l.centre[0] + (dx / d) * l.radius, l.centre[1] + (dy / d) * l.radius]
        : [l.centre[0], l.centre[1] + l.radius];
    // landed inside a neighbour: the nearest point where the two circles cross (the valley)
    lobes.forEach((m, j) => {
      if (j === i || !inside(q, m)) return;
      const xs = crossings(l, m);
      if (!xs.length) return;
      q = xs.reduce((a, b) =>
        Math.hypot(a[0] - p[0], a[1] - p[1]) <=
        Math.hypot(b[0] - p[0], b[1] - p[1])
          ? a
          : b,
      );
    });
    if (lobes.some((m) => inside(q, m, 1e-6))) return;
    const dd = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (
      !best ||
      w > best.w + 1e-9 ||
      (Math.abs(w - best.w) < 1e-9 && dd < best.d)
    )
      best = { q, w, d: dd };
  });
  const b = best as { q: V2; w: number; d: number } | null;
  return b ? { q: b.q, w: b.w } : { q: p, w: 0 };
}

/** The valleys: where two lobes' circles cross on the outline of their union. */
export function lobeValleys(lobes: EndLobe[]): V2[] {
  const out: V2[] = [];
  for (let i = 0; i < lobes.length; i++)
    for (let j = i + 1; j < lobes.length; j++)
      for (const x of crossings(lobes[i], lobes[j]))
        if (!lobes.some((m, k) => k !== i && k !== j && inside(x, m, 1e-6)))
          out.push(x);
  return out;
}

/** The rail sides to split so each lobe's round has points at most about 30 deg apart. */
export function lobeSplits(
  ring: Vec3[],
  closed: boolean,
  lobes: EndLobe[],
): { at: number; parts: number }[] {
  const R = ring.length;
  const out: { at: number; parts: number }[] = [];
  const minR = Math.min(...lobes.map((l) => l.radius));
  const step = 0.5 * minR;
  for (let i = 0; i < (closed ? R : R - 1); i++) {
    const a = ring[i];
    const b = ring[(i + 1) % R];
    // the side sampled: does any of it move, and how long is it after the move
    const N = 16;
    let any = false;
    let lq = 0;
    let prev: V2 | null = null;
    for (let k = 0; k <= N; k++) {
      const t = k / N;
      const p: V2 = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
      const m = lobeTarget(p, lobes);
      if (m.w > 0) any = true;
      const q: V2 = [
        p[0] + m.w * (m.q[0] - p[0]),
        p[1] + m.w * (m.q[1] - p[1]),
      ];
      if (prev) lq += Math.hypot(q[0] - prev[0], q[1] - prev[1]);
      prev = q;
    }
    if (!any) continue;
    const la = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const parts = Math.min(24, Math.ceil(Math.max(la, lq) / step));
    if (parts > 1) out.push({ at: i, parts });
  }
  return out;
}

/** A lobe's mouth ring in the end face: `n` points round its centre, turning as the end ring. */
export function lobeMouthRing(
  l: EndLobe,
  plane: { c: Vec3; n: Vec3 },
  n: number,
  ccw: boolean,
): Vec3[] {
  const r = Math.max(0.01 * l.radius, l.radius - (l.inset ?? 0.15 * l.radius));
  const out: Vec3[] = [];
  for (let k = 0; k < n; k++) {
    const t = ((ccw ? 1 : -1) * 2 * Math.PI * k) / n;
    const x = l.centre[0] + r * Math.cos(t);
    const y = l.centre[1] + r * Math.sin(t);
    // on the face's plane: n . (p - c) = 0
    const nz = Math.abs(plane.n[2]) > 1e-9 ? plane.n[2] : 1e-9;
    const z =
      plane.c[2] -
      (plane.n[0] * (x - plane.c[0]) + plane.n[1] * (y - plane.c[1])) / nz;
    out.push([x, y, z]);
  }
  return out;
}

type T3 = [number, number, number];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const area2 = (q: [number, number][]) => {
  let a = 0;
  for (let i = 0; i < q.length; i++) {
    const p = q[i];
    const r = q[(i + 1) % q.length];
    a += p[0] * r[1] - r[0] * p[1];
  }
  return a / 2;
};

/**
 * An end face with a round mouth per lobe: the face meshed with the mouths as holes (the end ring's
 * points as they are, none added on it), each mouth a wall `depth` into the body and a floor. The
 * triangles turn as the plain cap `capTris` does (so the body's orientation holds). Null when a
 * mouth touches the end ring or the face cannot be meshed.
 */
export function lobeMouthTris(
  loopPts: Vec3[],
  ids: number[],
  capTris: number[][],
  mouths: EndLobe[],
  pl: { c: Vec3; n: Vec3 },
  id: (p: Vec3) => number,
  pos: (v: number) => Vec3,
): { face: T3[]; mouth: T3[] } | null {
  const n = unit(pl.n);
  const normal = (t: number[]) => {
    const [a, b, c] = t.map(pos);
    return cross(sub(b, a), sub(c, a));
  };
  const s0 = Math.sign(dot(normal(capTris[0]), n)) || 1;
  const u = unit(
    Math.abs(n[1]) < 0.9 ? cross([0, 1, 0], n) : cross([1, 0, 0], n),
  );
  const v = cross(n, u);
  const to2 = (p: Vec3): [number, number] => {
    const d = sub(p, pl.c);
    return [dot(d, u), dot(d, v)];
  };
  let outer = loopPts.map((p, k) => ({ p, k }));
  if (area2(outer.map((o) => to2(o.p))) < 0) outer = [...outer].reverse();
  const rings = mouths.map((l) => {
    let r = lobeMouthRing(l, pl, 20, true);
    if (area2(r.map(to2)) > 0) r = [...r].reverse();
    return r;
  });
  // every mouth point inside the end ring
  const o2 = outer.map((o) => to2(o.p));
  const insidePoly = (q: [number, number]) => {
    let c = false;
    for (let i = 0, j = o2.length - 1; i < o2.length; j = i++) {
      const a = o2[i];
      const b = o2[j];
      if (
        a[1] > q[1] !== b[1] > q[1] &&
        q[0] < ((b[0] - a[0]) * (q[1] - a[1])) / (b[1] - a[1]) + a[0]
      )
        c = !c;
    }
    return c;
  };
  if (rings.some((r) => r.some((p) => !insidePoly(to2(p))))) return null;
  const p3: Vec3[] = [...outer.map((o) => o.p), ...rings.flat()];
  const pts2 = p3.map(to2);
  const loops: number[][] = [outer.map((_, i) => i)];
  let at = outer.length;
  for (const r of rings) {
    loops.push(r.map((_, i) => at + i));
    at += r.length;
  }
  const res = triangulatePolygon(pts2, p3, loops, { canSplit: () => false });
  if (!res) return null;
  const vid = (i: number) =>
    i < outer.length ? ids[outer[i].k] : id(res.p3[i]);
  const orient = (t: T3, want: (nm: Vec3, t: T3) => boolean): T3 =>
    want(normal(t), t) ? t : [t[0], t[2], t[1]];
  const asCap = (nm: Vec3) => Math.sign(dot(nm, n)) === s0;
  const face = res.tris.map((t) =>
    orient([vid(t[0]), vid(t[1]), vid(t[2])], asCap),
  );
  const mouth: T3[] = [];
  mouths.forEach((l, m) => {
    const a = rings[m];
    const depth = l.depth!;
    const b = a.map(
      (p) =>
        [p[0] - n[0] * depth, p[1] - n[1] * depth, p[2] - n[2] * depth] as Vec3,
    );
    const ca = a.reduce(
      (s, p) =>
        [
          s[0] + p[0] / a.length,
          s[1] + p[1] / a.length,
          s[2] + p[2] / a.length,
        ] as Vec3,
      [0, 0, 0] as Vec3,
    );
    const cb: Vec3 = [
      ca[0] - n[0] * depth,
      ca[1] - n[1] * depth,
      ca[2] - n[2] * depth,
    ];
    // the wall faces the mouth's axis where the body's outside faces out
    const towardAxis = (nm: Vec3, t: T3) => {
      const g = t.map(pos);
      const mid: Vec3 = [0, 1, 2].map(
        (k) => (g[0][k] + g[1][k] + g[2][k]) / 3,
      ) as Vec3;
      const ax: Vec3 = [
        ca[0] - (n[0] * depth) / 2,
        ca[1] - (n[1] * depth) / 2,
        ca[2] - (n[2] * depth) / 2,
      ];
      return Math.sign(dot(nm, sub(ax, mid))) === s0;
    };
    const A = a.map(id);
    const B = b.map(id);
    const C = id(cb);
    for (let k = 0; k < a.length; k++) {
      const k1 = (k + 1) % a.length;
      mouth.push(orient([A[k], A[k1], B[k1]], towardAxis));
      mouth.push(orient([A[k], B[k1], B[k]], towardAxis));
      mouth.push(orient([C, B[k], B[k1]], asCap));
    }
  });
  return { face, mouth };
}
