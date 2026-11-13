// Measures a placed part against the parent's faces and edges, independently of the solver.
import type {
  FaceInfo,
  Geometry,
  Placed,
} from "../../../src/core3d/place/index.ts";
import type { Vec3 } from "../../../src/core3d/place/frame.ts";

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];

/** Top centre and base centre of the part. */
export const top = (p: Placed): Vec3 =>
  add(p.centre, mul(p.axes[2], p.size[2] / 2));
export const base = (p: Placed): Vec3 =>
  add(p.centre, mul(p.axes[2], -p.size[2] / 2));

/** Signed height of a point above a face's plane. */
export const above = (f: FaceInfo, q: Vec3) =>
  dot(sub(q, f.frame.origin), f.normal);

/** Half extent of the part along a direction. */
export const half = (p: Placed, v: Vec3) =>
  (Math.abs(dot(p.axes[0], v)) * p.size[0] +
    Math.abs(dot(p.axes[1], v)) * p.size[1] +
    Math.abs(dot(p.axes[2], v)) * p.size[2]) /
  2;

/** In-face coordinates of a point in a face's frame. */
export const inFace = (f: FaceInfo, q: Vec3): [number, number] => {
  const d = sub(q, f.frame.origin);
  return [dot(d, f.frame.across), dot(d, f.frame.up)];
};

/** Distance along an edge's direction from its first point to the projection of q. */
export const alongEdge = (g: Geometry, edge: string, q: Vec3) => {
  const e = g.edge(edge, "test");
  return dot(sub(q, e.points[0]!), e.direction);
};

/** Distance in the face, perpendicular to an edge, from the edge line to the part's nearest side. */
export const insetFrom = (
  g: Geometry,
  f: FaceInfo,
  edge: string,
  p: Placed,
) => {
  const e = g.edge(edge, "test");
  const n = f.normal;
  // in-face direction perpendicular to the edge, pointing to the part
  const t = e.direction;
  let m: Vec3 = [
    n[1] * t[2] - n[2] * t[1],
    n[2] * t[0] - n[0] * t[2],
    n[0] * t[1] - n[1] * t[0],
  ];
  const c = dot(sub(p.centre, e.points[0]!), m);
  if (c < 0) m = mul(m, -1);
  return Math.abs(c) - half(p, m);
};
