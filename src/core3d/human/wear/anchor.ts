// Body coordinates: a point of a wearable is stated against one body face (its id and three
// barycentric weights) plus an offset in that place's own frame (along the face, across it, out
// along the smooth body normal). The same anchors and local offsets rebuild the piece on any
// person made from the same base (both sexes share the topology), so one fit follows every morph.
import type { V3 } from "../../rig/math.ts";
import { closestOnTri } from "../../rig/geom.ts";
import { cross3, dot3, scale3, sub3, unit3, add3 } from "./body.ts";

export interface Anchors {
  /** Body face id per vertex. */
  tri: Int32Array;
  /** Three barycentric weights per vertex. */
  bary: Float64Array;
}

export function makeAnchors(n: number): Anchors {
  return { tri: new Int32Array(n), bary: new Float64Array(n * 3) };
}

export function corner(P: ArrayLike<number>, v: number): V3 {
  return [P[3 * v], P[3 * v + 1], P[3 * v + 2]];
}

/** The body point of an anchor. */
export function anchorPoint(
  P: ArrayLike<number>,
  T: ArrayLike<number>,
  tri: number,
  b: ArrayLike<number>,
  o = 0,
): V3 {
  const out: V3 = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const v = T[3 * tri + k];
    for (let c = 0; c < 3; c++) out[c] += P[3 * v + c] * b[o + k];
  }
  return out;
}

/** The smooth normal at an anchor (interpolated vertex normals, unit). */
export function anchorNormal(
  N: ArrayLike<number>,
  T: ArrayLike<number>,
  tri: number,
  b: ArrayLike<number>,
  o = 0,
): V3 {
  return unit3(anchorPoint(N, T, tri, b, o));
}

/** Barycentric weights of a point in a triangle (its closest point there). */
export function baryIn(
  P: ArrayLike<number>,
  T: ArrayLike<number>,
  tri: number,
  p: V3,
): V3 {
  const r = closestOnTri(
    p,
    corner(P, T[3 * tri]),
    corner(P, T[3 * tri + 1]),
    corner(P, T[3 * tri + 2]),
  );
  return r.bary;
}

/** The frame at an anchor: along the face's first edge, across, and the smooth normal. */
export function anchorFrame(
  P: ArrayLike<number>,
  N: ArrayLike<number>,
  T: ArrayLike<number>,
  tri: number,
  b: ArrayLike<number>,
  o = 0,
): [V3, V3, V3] {
  const n = anchorNormal(N, T, tri, b, o);
  const e = sub3(corner(P, T[3 * tri + 1]), corner(P, T[3 * tri]));
  const t = unit3(sub3(e, scale3(n, dot3(e, n))));
  return [t, cross3(n, t), n];
}

/** Offsets of points from their anchors in each anchor's frame (3 numbers per point). */
export function toLocal(
  P: ArrayLike<number>,
  N: ArrayLike<number>,
  T: ArrayLike<number>,
  a: Anchors,
  points: ArrayLike<number>,
): Float64Array {
  const n = a.tri.length;
  const out = new Float64Array(n * 3);
  for (let v = 0; v < n; v++) {
    const base = anchorPoint(P, T, a.tri[v], a.bary, 3 * v);
    const [t, b, nn] = anchorFrame(P, N, T, a.tri[v], a.bary, 3 * v);
    const d = sub3(corner(points, v), base);
    out[3 * v] = dot3(d, t);
    out[3 * v + 1] = dot3(d, b);
    out[3 * v + 2] = dot3(d, nn);
  }
  return out;
}

/** Points from anchors and local offsets on a body's positions (the inverse of `toLocal`). */
export function fromLocal(
  P: ArrayLike<number>,
  N: ArrayLike<number>,
  T: ArrayLike<number>,
  a: Anchors,
  local: ArrayLike<number>,
): Float64Array {
  const n = a.tri.length;
  const out = new Float64Array(n * 3);
  for (let v = 0; v < n; v++) {
    const base = anchorPoint(P, T, a.tri[v], a.bary, 3 * v);
    const [t, b, nn] = anchorFrame(P, N, T, a.tri[v], a.bary, 3 * v);
    const q = add3(
      base,
      add3(
        add3(scale3(t, local[3 * v]), scale3(b, local[3 * v + 1])),
        scale3(nn, local[3 * v + 2]),
      ),
    );
    out[3 * v] = q[0];
    out[3 * v + 1] = q[1];
    out[3 * v + 2] = q[2];
  }
  return out;
}

/** Per-vertex values of a body (stride numbers each) read at anchors (bary interpolated). */
export function atAnchors(
  T: ArrayLike<number>,
  a: Anchors,
  values: ArrayLike<number>,
  stride: number,
): Float64Array {
  const n = a.tri.length;
  const out = new Float64Array(n * stride);
  for (let v = 0; v < n; v++)
    for (let k = 0; k < 3; k++) {
      const u = T[3 * a.tri[v] + k];
      const w = a.bary[3 * v + k];
      if (!w) continue;
      for (let s = 0; s < stride; s++)
        out[v * stride + s] += values[u * stride + s] * w;
    }
  return out;
}
