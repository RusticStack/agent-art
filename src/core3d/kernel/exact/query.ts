// Queries over the named faces and edges of an exact part. A query returns names with
// position and size in metres; an empty result says what exists nearby.

import type { Vec3 } from "../../backends/cad.ts";
import { fmt, fmtP } from "./errors.ts";
import { planeFrame } from "./section.ts";
import type { PlaneName } from "./section.ts";

export interface FaceItem {
  /** Full name: `<op>:<role>`, with `#<piece>` when a cut split the face. */
  name: string;
  /** Name without the piece index. */
  base: string;
  /**
   * A piece's stable address, kept when a patch moves pieces past each other:
   * `<base>#<name of a face only this piece touches>`. Set only on pieces that have one.
   */
  alias?: string;
  op: string;
  role: string;
  piece: number;
  surface: string;
  planar: boolean;
  /** Centre of area (metres). */
  centre: Vec3;
  /** A point on the face and the outward normal there. */
  point: Vec3;
  normal: Vec3;
  /** Square metres. */
  area: number;
}

export interface EdgeItem {
  /** `<face a>|<face b>` (sorted), with `#<k>` when the same two faces meet more than once. */
  name: string;
  faces: [string, string];
  start: Vec3;
  mid: Vec3;
  end: Vec3;
  length: number;
  kind: "line" | "arc" | "curve";
  radius?: number;
  /** Filled when a query asked for convexity. */
  convexity?: "convex" | "concave" | "smooth";
}

export type PlaneQuery =
  { plane: PlaneName; at?: number } | { point: Vec3; normal: Vec3 };
export interface Box {
  min: Vec3;
  max: Vec3;
}

export interface FaceQuery {
  /** Name pattern; `*` matches any run of characters. Matches the full name or the name without its piece index. */
  name?: string;
  op?: string;
  role?: string;
  /** Planar faces lying in this plane. */
  inPlane?: PlaneQuery;
  /** Faces whose normal points along this direction (within 1 degree). */
  facing?: Vec3;
  /** Area range, square metres. */
  area?: [number, number];
  inBox?: Box;
  /** Distance tolerance for planes and boxes, metres (default 1e-6). */
  tolerance?: number;
}

export interface EdgeQuery {
  name?: string;
  /** Edges with exactly one of these names. */
  names?: string[];
  /** Edges on any face with one of these names (exact names, pieces as `op:role#k`, or a base name for all its pieces). */
  faces?: string[];
  /** Edges between a face matching the first pattern and one matching the second. */
  between?: [string, string];
  /** Edges on a face matching this pattern. */
  of?: string;
  /** Edges where the faces made by this operation meet the rest: the rim of a pocket. */
  rimOf?: string;
  inPlane?: PlaneQuery;
  /** Straight edges parallel to this direction (within 1 degree). */
  along?: Vec3;
  /** Length range, metres. */
  length?: [number, number];
  inBox?: Box;
  kind?: "line" | "arc" | "curve";
  convexity?: "convex" | "concave";
  tolerance?: number;
}

export interface QueryResult<T> {
  items: T[];
  /** Empty when something matched; otherwise what exists nearby. */
  note: string;
}

export const glob = (pattern: string): RegExp =>
  new RegExp(
    "^" +
      pattern
        .split("*")
        .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
        .join(".*") +
      "$",
  );

const matches = (
  re: RegExp,
  item: { name: string; base?: string; alias?: string },
): boolean =>
  re.test(item.name) ||
  (item.base !== undefined && re.test(item.base)) ||
  (item.alias !== undefined && re.test(item.alias));

/** A name with the `@<op>` that says which operation reported it, without that suffix. */
export const withoutOp = (name: string): string =>
  name.replace(/@[A-Za-z0-9_.-]+$/, "");

const baseOf = (name: string): string => name.replace(/#\d+$/, "");

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const dist = (a: Vec3, b: Vec3) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const COS1 = Math.cos(Math.PI / 180);

function planeOf(q: PlaneQuery): { point: Vec3; normal: Vec3 } {
  if ("plane" in q) {
    const f = planeFrame(q.plane, q.at ?? 0);
    return { point: f.origin, normal: f.normal };
  }
  return { point: q.point, normal: norm(q.normal) };
}

const inBox = (p: Vec3, b: Box, tol: number) =>
  [0, 1, 2].every((k) => p[k] >= b.min[k] - tol && p[k] <= b.max[k] + tol);

export function filterFaces(all: FaceItem[], q: FaceQuery): FaceItem[] {
  const tol = q.tolerance ?? 1e-6;
  const name = q.name ? glob(withoutOp(q.name)) : null;
  const op = q.op ? glob(q.op) : null;
  const role = q.role ? glob(q.role) : null;
  const plane = q.inPlane ? planeOf(q.inPlane) : null;
  const facing = q.facing ? norm(q.facing) : null;
  return all.filter((f) => {
    if (name && !matches(name, f)) return false;
    if (op && !op.test(f.op)) return false;
    if (role && !role.test(f.role)) return false;
    if (plane) {
      if (!f.planar || Math.abs(dot(f.normal, plane.normal)) < COS1)
        return false;
      if (Math.abs(dot(sub(f.point, plane.point), plane.normal)) > tol)
        return false;
    }
    if (facing && (!f.planar || dot(f.normal, facing) < COS1)) return false;
    if (q.area && (f.area < q.area[0] || f.area > q.area[1])) return false;
    if (
      q.inBox &&
      !(inBox(f.centre, q.inBox, tol) && inBox(f.point, q.inBox, tol))
    )
      return false;
    return true;
  });
}

export function filterEdges(
  all: EdgeItem[],
  q: EdgeQuery,
  opOf: (faceName: string) => string,
): EdgeItem[] {
  const tol = q.tolerance ?? 1e-6;
  const name = q.name ? glob(q.name) : null;
  const between = q.between ? q.between.map(glob) : null;
  const of = q.of ? glob(q.of) : null;
  const plane = q.inPlane ? planeOf(q.inPlane) : null;
  const along = q.along ? norm(q.along) : null;
  const names = q.names ? new Set(q.names) : null;
  const faces = q.faces ? new Set(q.faces) : null;
  const fm = (re: RegExp, n: string) => re.test(n) || re.test(baseOf(n));
  return all.filter((e) => {
    if (name && !matches(name, { name: e.name, base: baseOf(e.name) }))
      return false;
    if (between) {
      const [a, b] = between;
      const [f0, f1] = e.faces;
      if (!((fm(a, f0) && fm(b, f1)) || (fm(a, f1) && fm(b, f0)))) return false;
    }
    if (of && !(fm(of, e.faces[0]) || fm(of, e.faces[1]))) return false;
    if (names && !names.has(e.name)) return false;
    if (faces && !e.faces.some((f) => faces.has(f) || faces.has(baseOf(f))))
      return false;
    if (q.rimOf) {
      const ins = e.faces.map((f) => opOf(f) === q.rimOf);
      if (ins[0] === ins[1]) return false;
    }
    if (
      plane &&
      ![e.start, e.mid, e.end].every(
        (p) => Math.abs(dot(sub(p, plane.point), plane.normal)) <= tol,
      )
    )
      return false;
    if (along) {
      if (e.kind !== "line") return false;
      if (Math.abs(dot(norm(sub(e.end, e.start)), along)) < COS1) return false;
    }
    if (q.length && (e.length < q.length[0] || e.length > q.length[1]))
      return false;
    if (
      q.inBox &&
      ![e.start, e.mid, e.end].every((p) => inBox(p, q.inBox!, tol))
    )
      return false;
    if (q.kind && e.kind !== q.kind) return false;
    if (q.convexity && e.convexity !== q.convexity) return false;
    return true;
  });
}

/** Where a query looks: a point to measure "nearby" from, when it has one. */
function focus(q: FaceQuery | EdgeQuery): Vec3 | null {
  if (q.inBox)
    return [0, 1, 2].map(
      (k) => (q.inBox!.min[k] + q.inBox!.max[k]) / 2,
    ) as Vec3;
  if (q.inPlane) return planeOf(q.inPlane).point;
  return null;
}

export function nearbyFaces(all: FaceItem[], q: FaceQuery): string {
  const at = focus(q);
  const list = at
    ? [...all].sort((a, b) => dist(a.centre, at) - dist(b.centre, at))
    : similar(all, q.name ?? q.op ?? q.role ?? "");
  const shown = list
    .slice(0, 5)
    .map((f) => `"${f.name}" at ${fmtP(f.centre)} m, ${fmt(f.area)} m2`)
    .join("; ");
  return `No face matches ${JSON.stringify(q)}. Of ${all.length} faces, nearby: ${shown}.`;
}

export function nearbyEdges(all: EdgeItem[], q: EdgeQuery): string {
  const at = focus(q);
  const key = q.name ?? q.between?.join(" ") ?? q.of ?? q.rimOf ?? "";
  const list = at
    ? [...all].sort((a, b) => dist(a.mid, at) - dist(b.mid, at))
    : similar(all, key);
  const shown = list
    .slice(0, 5)
    .map((e) => `"${e.name}" at ${fmtP(e.mid)} m, ${fmt(e.length)} m long`)
    .join("; ");
  return `No edge matches ${JSON.stringify(q)}. Of ${all.length} edges, nearby: ${shown}.`;
}

/** Items whose name shares the most leading characters with the pattern's literal start. */
function similar<T extends { name: string }>(all: T[], pattern: string): T[] {
  const lit = pattern.split("*")[0].split(/[|\s]/)[0];
  const score = (n: string) => {
    let k = 0;
    while (k < lit.length && k < n.length && lit[k] === n[k]) k++;
    return k;
  };
  return [...all].sort((a, b) => score(b.name) - score(a.name));
}
