// Sections: closed outlines drawn in a named plane (or on a face), metres.
// A section is data: a start point and segments (lines, arcs through a point, arcs by radius,
// arcs tangent to the previous segment), corner fillets and chamfers, an offset of the whole
// outline, a mirrored half, holes. Every segment carries a name (given, or its number in the
// drawn list); the solids made from a section name their side faces after these segments.
//
// Planes follow the axis convention (right-handed, Y up, an asset faces +Z, its left is +X):
// `front` is XY seen from +Z, `left` is ZY seen from +X, `top` is XZ seen from +Y; `back`,
// `right` and `bottom` look the other way. A frame's y direction is normal x xDir.

import type { Edge3, Frame, Vec3 } from "../../backends/cad.ts";
import { KernelError, fmt, fmtP } from "./errors.ts";

export type V2 = [number, number];

export type SegSpec =
  | { to: V2; name?: string }
  | { to: V2; through: V2; name?: string }
  | {
      to: V2;
      radius: number;
      /** Turn clockwise (default anticlockwise). */
      clockwise?: boolean;
      /** The longer of the two arcs. */
      large?: boolean;
      name?: string;
    }
  | { to: V2; tangent: true; name?: string };

/** A corner at the end of segment `at` (between it and the next one). */
export interface CornerSpec {
  at: string;
  fillet?: number;
  chamfer?: number;
}

export interface LoopSpec {
  start: V2;
  segments: SegSpec[];
  /** Add a straight segment named `close` back to the start. */
  close?: boolean;
  /**
   * The segments are one half; it is mirrored over the plane's x axis (`x`: y to -y) or
   * y axis (`y`: x to -x) and joined into one loop. Mirrored segments are named `<name>.m`.
   */
  mirror?: "x" | "y";
  corners?: CornerSpec[];
  /** Grow (positive) or shrink (negative) the whole outline by this distance, metres. */
  offset?: number;
  /**
   * Smallest feature, metres: corners between two straight segments that lie closer than half
   * this to the line through their neighbours, or that end a segment shorter than this, are
   * removed (for traced outlines). Arcs are kept. Applied before corners and offset.
   */
  simplify?: number;
}

export interface CircleSpec {
  circle: { center: V2; radius: number };
  name?: string;
}

export type PlaneName = "front" | "back" | "left" | "right" | "top" | "bottom";

export type SectionSpec = (LoopSpec | CircleSpec) & {
  /** A named plane (default `front`), moved `at` metres along its normal. */
  plane?: PlaneName;
  at?: number;
  /** An explicit frame instead of a named plane. */
  frame?: Frame;
  /** A planar face of an existing part, by name: the frame sits at the face centre. */
  on?: string;
  holes?: (LoopSpec | CircleSpec)[];
};

export type Prim =
  | { kind: "line"; a: V2; b: V2; name: string }
  | {
      kind: "arc";
      a: V2;
      m: V2;
      b: V2;
      c: V2;
      r: number;
      ccw: boolean;
      name: string;
    }
  | { kind: "circle"; c: V2; r: number; name: string };

export interface ResolvedSection {
  frame: Frame;
  /** Outer loop first, then holes. */
  loops: Prim[][];
}

const EPS = 1e-6; // metres: closure gap and zero length

export const PLANES: Record<PlaneName, Frame> = {
  front: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] },
  back: { origin: [0, 0, 0], xDir: [-1, 0, 0], normal: [0, 0, -1] },
  left: { origin: [0, 0, 0], xDir: [0, 0, -1], normal: [1, 0, 0] },
  right: { origin: [0, 0, 0], xDir: [0, 0, 1], normal: [-1, 0, 0] },
  top: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 1, 0] },
  bottom: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, -1, 0] },
};

// ----- small vector helpers -----
const sub = (a: V2, b: V2): V2 => [a[0] - b[0], a[1] - b[1]];
const add = (a: V2, b: V2): V2 => [a[0] + b[0], a[1] + b[1]];
const mul = (a: V2, k: number): V2 => [a[0] * k, a[1] * k];
const len = (a: V2): number => Math.hypot(a[0], a[1]);
const unit = (a: V2): V2 => mul(a, 1 / (len(a) || 1));
const perp = (a: V2): V2 => [-a[1], a[0]];
const dot2 = (a: V2, b: V2): number => a[0] * b[0] + a[1] * b[1];
const cross2 = (a: V2, b: V2): number => a[0] * b[1] - a[1] * b[0];
const d2 = (a: V2, b: V2): number => len(sub(a, b));

export const cross3 = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/** Frame for a named plane moved `at` metres along its normal. */
export function planeFrame(name: PlaneName, at = 0): Frame {
  const p = PLANES[name];
  if (!p)
    throw new KernelError(
      "section.plane",
      `Unknown plane "${String(name)}".`,
      "",
      `use one of ${Object.keys(PLANES).join(", ")}`,
    );
  return {
    origin: [p.normal[0] * at, p.normal[1] * at, p.normal[2] * at],
    xDir: p.xDir,
    normal: p.normal,
  };
}

/** The x direction a frame on a face with this normal gets: up x normal, or +X when the normal is vertical. */
export function xDirFor(normal: Vec3): Vec3 {
  if (Math.abs(normal[1]) > 0.999) return [1, 0, 0];
  const x = cross3([0, 1, 0], normal);
  const l = Math.hypot(x[0], x[1], x[2]);
  return [x[0] / l, x[1] / l, x[2] / l];
}

/** Maps a point of the frame's plane to space. */
export function to3(frame: Frame, p: V2, lift = 0): Vec3 {
  const x = frame.xDir;
  const n = frame.normal;
  const y = cross3(n, x);
  return [0, 1, 2].map(
    (k) => frame.origin[k] + x[k] * p[0] + y[k] * p[1] + n[k] * lift,
  ) as Vec3;
}

/** Projects a point of space into the frame's plane. */
export function to2(frame: Frame, p: Vec3): V2 {
  const x = frame.xDir;
  const y = cross3(frame.normal, x);
  const r: Vec3 = [
    p[0] - frame.origin[0],
    p[1] - frame.origin[1],
    p[2] - frame.origin[2],
  ];
  return [
    r[0] * x[0] + r[1] * x[1] + r[2] * x[2],
    r[0] * y[0] + r[1] * y[1] + r[2] * y[2],
  ];
}

// ----- arcs -----
function circleThrough(a: V2, m: V2, b: V2): { c: V2; r: number } | null {
  const d =
    2 * (a[0] * (m[1] - b[1]) + m[0] * (b[1] - a[1]) + b[0] * (a[1] - m[1]));
  if (Math.abs(d) < 1e-18) return null;
  const a2 = dot2(a, a);
  const m2 = dot2(m, m);
  const b2 = dot2(b, b);
  const c: V2 = [
    (a2 * (m[1] - b[1]) + m2 * (b[1] - a[1]) + b2 * (a[1] - m[1])) / d,
    (a2 * (b[0] - m[0]) + m2 * (a[0] - b[0]) + b2 * (m[0] - a[0])) / d,
  ];
  return { c, r: d2(c, a) };
}

const ang = (c: V2, p: V2): number => Math.atan2(p[1] - c[1], p[0] - c[0]);

/** Signed sweep from a to b around c in the arc's direction (positive). */
function sweepOf(c: V2, a: V2, b: V2, ccw: boolean): number {
  let s = ang(c, b) - ang(c, a);
  if (ccw) while (s <= 0) s += 2 * Math.PI;
  else while (s >= 0) s -= 2 * Math.PI;
  return Math.abs(s);
}

function arcMid(c: V2, r: number, a: V2, b: V2, ccw: boolean): V2 {
  const s = sweepOf(c, a, b, ccw);
  const t = ang(c, a) + (ccw ? s / 2 : -s / 2);
  return [c[0] + r * Math.cos(t), c[1] + r * Math.sin(t)];
}

function makeArc(
  a: V2,
  b: V2,
  c: V2,
  r: number,
  ccw: boolean,
  name: string,
): Prim {
  return { kind: "arc", a, b, c, r, ccw, m: arcMid(c, r, a, b, ccw), name };
}

const startOf = (p: Prim): V2 =>
  p.kind === "circle" ? [p.c[0] + p.r, p.c[1]] : p.a;
const endOf = (p: Prim): V2 =>
  p.kind === "circle" ? [p.c[0] + p.r, p.c[1]] : p.b;

/** Unit tangent at the end of a primitive. */
function endTangent(p: Prim): V2 {
  if (p.kind === "line") return unit(sub(p.b, p.a));
  if (p.kind === "arc") {
    const t = unit(perp(sub(p.b, p.c)));
    return p.ccw ? t : mul(t, -1);
  }
  return [0, 1];
}

function primLength(p: Prim): number {
  if (p.kind === "line") return d2(p.a, p.b);
  if (p.kind === "arc") return p.r * sweepOf(p.c, p.a, p.b, p.ccw);
  return 2 * Math.PI * p.r;
}

/** Points along a primitive (for crossing tests and areas). */
export function samples(p: Prim, n = 24): V2[] {
  if (p.kind === "line") return [p.a, p.b];
  const a0 = p.kind === "circle" ? 0 : ang(p.c, p.a);
  const s = p.kind === "circle" ? 2 * Math.PI : sweepOf(p.c, p.a, p.b, p.ccw);
  const dir = p.kind === "circle" || p.ccw ? 1 : -1;
  const out: V2[] = [];
  for (let i = 0; i <= n; i++) {
    const t = a0 + (dir * (s * i)) / n;
    out.push([p.c[0] + p.r * Math.cos(t), p.c[1] + p.r * Math.sin(t)]);
  }
  if (p.kind === "arc") {
    out[0] = p.a;
    out[n] = p.b;
  }
  return out;
}

export function loopPolygon(loop: Prim[]): V2[] {
  const pts: V2[] = [];
  for (const p of loop) pts.push(...samples(p).slice(0, -1));
  return pts;
}

export function signedArea(poly: V2[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++)
    a += cross2(poly[i], poly[(i + 1) % poly.length]);
  return a / 2;
}

function inside(poly: V2[], p: V2): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (
      yi > p[1] !== yj > p[1] &&
      p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi
    )
      hit = !hit;
  }
  return hit;
}

// ----- building a loop -----
function drawLoop(spec: LoopSpec, prefix: string): Prim[] {
  const out: Prim[] = [];
  let p: V2 = spec.start;
  spec.segments.forEach((seg, i) => {
    const name = seg.name ?? `${prefix}${i}`;
    const b = seg.to;
    if ("through" in seg) {
      const c = circleThrough(p, seg.through, b);
      if (!c) out.push({ kind: "line", a: p, b, name });
      else {
        const ccw = cross2(sub(seg.through, p), sub(b, seg.through)) > 0;
        out.push({
          ...makeArc(p, b, c.c, c.r, ccw, name),
          m: seg.through,
        } as Prim);
      }
    } else if ("radius" in seg) {
      const h = d2(p, b) / 2;
      if (seg.radius < h - EPS)
        throw new KernelError(
          "section.corner",
          `Arc "${name}" has radius ${fmt(seg.radius)} m, less than half its chord ${fmt(h)} m.`,
          `from ${fmtP(p)} to ${fmtP(b)} m`,
          `use radius >= ${fmt(h)}`,
        );
      const d = Math.sqrt(Math.max(0, seg.radius * seg.radius - h * h));
      const mid = mul(add(p, b), 0.5);
      const nl = unit(perp(sub(b, p)));
      const ccw = !seg.clockwise;
      const side = (seg.large ? -1 : 1) * (ccw ? 1 : -1);
      const c = add(mid, mul(nl, d * side));
      out.push(makeArc(p, b, c, seg.radius, ccw, name));
    } else if ("tangent" in seg) {
      const prev = out[out.length - 1];
      if (!prev)
        throw new KernelError(
          "section.corner",
          `Arc "${name}" is tangent, but it is the first segment.`,
          `at ${fmtP(p)} m`,
          "start with a line or give the arc a through point or radius",
        );
      const t = endTangent(prev);
      const nt = perp(t);
      const pb = sub(p, b);
      const den = 2 * dot2(nt, pb);
      if (Math.abs(den) < 1e-15) out.push({ kind: "line", a: p, b, name });
      else {
        const s = -dot2(pb, pb) / den;
        const c = add(p, mul(nt, s));
        out.push(makeArc(p, b, c, Math.abs(s), s > 0, name));
      }
    } else out.push({ kind: "line", a: p, b, name });
    p = b;
  });
  return out;
}

function reflect(p: V2, axis: "x" | "y"): V2 {
  return axis === "x" ? [p[0], -p[1]] : [-p[0], p[1]];
}

function mirrorLoop(prims: Prim[], axis: "x" | "y"): Prim[] {
  const first = startOf(prims[0]);
  const last = endOf(prims[prims.length - 1]);
  const out = [...prims];
  const onAxis = (q: V2) => Math.abs(axis === "x" ? q[1] : q[0]) < EPS;
  if (!onAxis(last))
    out.push({
      kind: "line",
      a: last,
      b: reflect(last, axis),
      name: "join.end",
    });
  for (let i = prims.length - 1; i >= 0; i--) {
    const p = prims[i];
    const name = `${p.name}.m`;
    if (p.kind === "line")
      out.push({
        kind: "line",
        a: reflect(p.b, axis),
        b: reflect(p.a, axis),
        name,
      });
    else if (p.kind === "arc")
      out.push({
        kind: "arc",
        a: reflect(p.b, axis),
        m: reflect(p.m, axis),
        b: reflect(p.a, axis),
        c: reflect(p.c, axis),
        r: p.r,
        ccw: p.ccw,
        name,
      });
  }
  if (!onAxis(first))
    out.push({
      kind: "line",
      a: reflect(first, axis),
      b: first,
      name: "join.start",
    });
  return out;
}

function checkClosed(loop: Prim[], label: string): void {
  if (loop.length === 1 && loop[0].kind === "circle") return;
  const s = startOf(loop[0]);
  const last = loop[loop.length - 1];
  const e = endOf(last);
  const gap = d2(s, e);
  if (gap > EPS)
    throw new KernelError(
      "section.open",
      `${label} does not close: a gap of ${fmt(gap)} m.`,
      `segment "${last.name}" ends at ${fmtP(e)} m, the start is ${fmtP(s)} m`,
      `end segment "${last.name}" at ${fmtP(s)}, or set close: true`,
    );
}

function checkZero(loop: Prim[], label: string): void {
  for (const p of loop)
    if (
      primLength(p) < EPS ||
      (p.kind !== "circle" && d2(p.a, p.b) < EPS && p.kind === "line")
    )
      throw new KernelError(
        "section.zero",
        `${label}: segment "${p.name}" has zero length.`,
        `at ${fmtP(startOf(p))} m`,
        `remove segment "${p.name}" or move its end point`,
      );
}

function applyCorner(loop: Prim[], c: CornerSpec): Prim[] {
  const i = loop.findIndex((p) => p.name === c.at);
  const names = loop.map((p) => p.name).join(", ");
  if (i < 0)
    throw new KernelError(
      "section.corner",
      `No segment "${c.at}" for a corner.`,
      `segments: ${names}`,
      "name the segment whose end is the corner",
    );
  const j = (i + 1) % loop.length;
  const A = loop[i];
  const B = loop[j];
  const size = c.fillet ?? c.chamfer ?? 0;
  if (A.kind !== "line" || B.kind !== "line")
    throw new KernelError(
      "section.corner",
      `Corner after "${c.at}" joins an arc; fillets and chamfers in a section join two lines.`,
      `at ${fmtP(endOf(A))} m`,
      "draw the rounded corner as an arc, or round the solid's edge later with fillet()",
    );
  const P = A.b;
  const u = unit(sub(A.b, A.a));
  const w = unit(sub(B.b, B.a));
  const LA = d2(A.a, A.b);
  const LB = d2(B.a, B.b);
  const cosT = dot2(mul(u, -1), w);
  const theta = Math.acos(Math.max(-1, Math.min(1, cosT)));
  if (theta > Math.PI - 1e-6 || theta < 1e-6)
    throw new KernelError(
      "section.corner",
      `Corner after "${c.at}" is straight; there is nothing to round.`,
      `at ${fmtP(P)} m`,
      "remove this corner",
    );
  const fillet = c.fillet !== undefined;
  const t = fillet ? size / Math.tan(theta / 2) : size;
  const room = Math.min(LA, LB);
  if (t >= room - EPS) {
    const allows = fillet ? room * Math.tan(theta / 2) : room;
    throw new KernelError(
      "section.corner",
      `${fillet ? "Fillet" : "Chamfer"} ${fmt(size)} m at the corner after "${c.at}" is too large: its segments are ${fmt(LA)} m and ${fmt(LB)} m long.`,
      `corner at ${fmtP(P)} m`,
      `use ${fillet ? "fillet" : "chamfer"}: ${fmt(Math.floor(allows * 0.999 * 1e6) / 1e6)} or less`,
    );
  }
  const pa = sub(P, mul(u, t));
  const pb = add(P, mul(w, t));
  const newA: Prim = { ...A, b: pa };
  const newB: Prim = { ...B, a: pb };
  let mid: Prim;
  if (fillet) {
    const bis = unit(add(mul(u, -1), w));
    const c0 = add(P, mul(bis, size / Math.sin(theta / 2)));
    const ccw = cross2(u, w) > 0;
    mid = makeArc(pa, pb, c0, size, ccw, `${c.at}.fillet`);
  } else mid = { kind: "line", a: pa, b: pb, name: `${c.at}.chamfer` };
  const out = [...loop];
  out[i] = newA;
  out[j] = newB;
  out.splice(i + 1, 0, mid);
  return out;
}

// ----- offset -----
type Curve = { line: [V2, V2] } | { circle: [V2, number] };
const curveOf = (p: Prim): Curve =>
  p.kind === "line" ? { line: [p.a, p.b] } : { circle: [p.c, p.r] };

function intersect(a: Curve, b: Curve): V2[] {
  if ("line" in a && "line" in b) {
    const [p, p2] = a.line;
    const [q, q2] = b.line;
    const r = sub(p2, p);
    const s = sub(q2, q);
    const den = cross2(r, s);
    if (Math.abs(den) < 1e-15) return [];
    const t = cross2(sub(q, p), s) / den;
    return [add(p, mul(r, t))];
  }
  if ("circle" in a && "line" in b) return intersect(b, a);
  if ("line" in a && "circle" in b) {
    const [p, p2] = a.line;
    const [c, r] = b.circle;
    const dv = unit(sub(p2, p));
    const f = sub(p, c);
    const B = dot2(f, dv);
    const C = dot2(f, f) - r * r;
    const disc = B * B - C;
    if (disc < 0) return [];
    const sq = Math.sqrt(disc);
    return [add(p, mul(dv, -B - sq)), add(p, mul(dv, -B + sq))];
  }
  if ("circle" in a && "circle" in b) {
    const [c0, r0] = a.circle;
    const [c1, r1] = b.circle;
    const d = d2(c0, c1);
    if (d < 1e-15 || d > r0 + r1 || d < Math.abs(r0 - r1)) return [];
    const x = (d * d + r0 * r0 - r1 * r1) / (2 * d);
    const h = Math.sqrt(Math.max(0, r0 * r0 - x * x));
    const e = unit(sub(c1, c0));
    const base = add(c0, mul(e, x));
    return [add(base, mul(perp(e), h)), add(base, mul(perp(e), -h))];
  }
  return [];
}

function offsetLoop(loop: Prim[], d: number, label: string): Prim[] {
  if (loop.length === 1 && loop[0].kind === "circle") {
    const c = loop[0];
    if (c.r + d <= EPS)
      throw new KernelError(
        "section.offset",
        `${label}: offset ${fmt(d)} m makes circle "${c.name}" vanish (radius ${fmt(c.r)} m).`,
        `circle at ${fmtP(c.c)} m`,
        `use an offset above ${fmt(-c.r)}`,
      );
    return [{ ...c, r: c.r + d }];
  }
  const ccwLoop = signedArea(loopPolygon(loop)) > 0;
  const outward = (t: V2): V2 => (ccwLoop ? [t[1], -t[0]] : [-t[1], t[0]]);
  const moved: Prim[] = loop.map((p) => {
    if (p.kind === "line") {
      const n = outward(unit(sub(p.b, p.a)));
      return { ...p, a: add(p.a, mul(n, d)), b: add(p.b, mul(n, d)) };
    }
    if (p.kind === "arc") {
      const sign = (ccwLoop ? 1 : -1) * (p.ccw ? 1 : -1);
      const r = p.r + sign * d;
      if (r <= EPS)
        throw new KernelError(
          "section.offset",
          `${label}: offset ${fmt(d)} m makes arc "${p.name}" vanish (radius ${fmt(p.r)} m).`,
          `arc from ${fmtP(p.a)} to ${fmtP(p.b)} m`,
          `use an offset smaller than ${fmt(p.r)} in size`,
        );
      const k = r / p.r;
      const sc = (q: V2): V2 => add(p.c, mul(sub(q, p.c), k));
      return { ...p, r, a: sc(p.a), b: sc(p.b), m: sc(p.m) };
    }
    return p;
  });
  const out: Prim[] = [];
  const n = moved.length;
  const ends = moved.map((p) => [startOf(p), endOf(p)] as [V2, V2]);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if (d2(ends[i][1], ends[j][0]) < EPS) continue;
    const corner = endOf(loop[i]);
    const hits = intersect(curveOf(moved[i]), curveOf(moved[j]));
    if (hits.length) {
      hits.sort((x, y) => d2(x, corner) - d2(y, corner));
      ends[i][1] = hits[0];
      ends[j][0] = hits[0];
    }
  }
  for (let i = 0; i < n; i++) {
    const o = loop[i];
    const p = moved[i];
    const [a, b] = ends[i];
    if (p.kind === "line") {
      if (
        dot2(
          sub(b, a),
          sub(o.kind === "line" ? o.b : a, o.kind === "line" ? o.a : a),
        ) <=
        EPS * EPS
      )
        throw new KernelError(
          "section.offset",
          `${label}: offset ${fmt(d)} m is too large; segment "${p.name}" vanishes.`,
          `segment from ${fmtP(startOf(o))} to ${fmtP(endOf(o))} m`,
          `use a smaller offset`,
        );
      out.push({ ...p, a, b });
    } else if (p.kind === "arc" && o.kind === "arc") {
      const before = sweepOf(o.c, o.a, o.b, o.ccw);
      const after = sweepOf(p.c, a, b, p.ccw);
      if (Math.abs(after - before) > Math.PI)
        throw new KernelError(
          "section.offset",
          `${label}: offset ${fmt(d)} m is too large; arc "${p.name}" vanishes.`,
          `arc from ${fmtP(o.a)} to ${fmtP(o.b)} m`,
          `use a smaller offset`,
        );
      out.push(makeArc(a, b, p.c, p.r, p.ccw, p.name));
    } else out.push(p);
    // a gap the curves could not close (parallel neighbours): join with a line
    const j = (i + 1) % n;
    if (d2(ends[i][1], ends[j][0]) >= EPS)
      out.push({
        kind: "line",
        a: ends[i][1],
        b: ends[j][0],
        name: `${p.name}.join`,
      });
  }
  return out;
}

// ----- crossing -----
function segHit(p: V2, p2: V2, q: V2, q2: V2): V2 | null {
  const r = sub(p2, p);
  const s = sub(q2, q);
  const den = cross2(r, s);
  if (Math.abs(den) < 1e-18) {
    // parallel: overlapping collinear pieces count as crossing
    if (Math.abs(cross2(sub(q, p), r)) > 1e-14) return null;
    const rr = dot2(r, r) || 1;
    const t0 = dot2(sub(q, p), r) / rr;
    const t1 = dot2(sub(q2, p), r) / rr;
    const lo = Math.max(0, Math.min(t0, t1));
    const hi = Math.min(1, Math.max(t0, t1));
    return hi - lo > 1e-9 ? add(p, mul(r, (lo + hi) / 2)) : null;
  }
  const t = cross2(sub(q, p), s) / den;
  const u = cross2(sub(q, p), r) / den;
  if (t < -1e-12 || t > 1 + 1e-12 || u < -1e-12 || u > 1 + 1e-12) return null;
  return add(p, mul(r, t));
}

function checkCrossing(loops: Prim[][]): void {
  const all: {
    prim: Prim;
    pts: V2[];
    loop: number;
    idx: number;
    size: number;
  }[] = [];
  loops.forEach((l, li) =>
    l.forEach((p, idx) =>
      all.push({ prim: p, pts: samples(p), loop: li, idx, size: l.length }),
    ),
  );
  for (let i = 0; i < all.length; i++)
    for (let j = i + 1; j < all.length; j++) {
      const A = all[i];
      const B = all[j];
      const shared: V2[] = [];
      if (A.loop === B.loop) {
        if (B.idx === A.idx + 1) shared.push(endOf(A.prim));
        if (A.idx === 0 && B.idx === A.size - 1) shared.push(startOf(A.prim));
      }
      for (let a = 0; a + 1 < A.pts.length; a++)
        for (let b = 0; b + 1 < B.pts.length; b++) {
          const hit = segHit(A.pts[a], A.pts[a + 1], B.pts[b], B.pts[b + 1]);
          if (!hit || shared.some((s) => d2(s, hit) < 1e-7)) continue;
          // the corners in the caller's coordinates (a traced outline's segments are numbers):
          // each segment's ends, and the corner nearest the crossing
          const ends = [
            startOf(A.prim),
            endOf(A.prim),
            startOf(B.prim),
            endOf(B.prim),
          ];
          const near = ends.reduce((m, p) => (d2(p, hit) < d2(m, hit) ? p : m));
          throw new KernelError(
            "section.crossing",
            `The section crosses itself: segment "${A.prim.name}" crosses segment "${B.prim.name}".`,
            `at ${fmtP(hit)} m; "${A.prim.name}" runs ${fmtP(ends[0]!)} to ${fmtP(ends[1]!)} m, "${B.prim.name}" ${fmtP(ends[2]!)} to ${fmtP(ends[3]!)} m`,
            `move the corner at ${fmtP(near)} m (nearest the crossing) so the outline does not cross; an offset outline crosses where a concave corner's radius is under the offset`,
          );
        }
    }
}

function lineDistance(p: V2, a: V2, b: V2): number {
  const ab = sub(b, a);
  const l = len(ab);
  if (l < EPS) return d2(p, a);
  return Math.abs(cross2(ab, sub(p, a))) / l;
}

/** Removes corners between straight segments below the smallest feature size `s`; see LoopSpec.simplify. */
function simplifyLoop(loop: Prim[], s: number, label: string): Prim[] {
  if (!(s > 0))
    throw new KernelError(
      "section.simplify",
      `${label}: simplify ${fmt(s)} m is not a size.`,
      "simplify",
      "give the smallest feature size in metres, for example simplify: 0.001",
    );
  const area0 = Math.abs(signedArea(loopPolygon(loop)));
  let out = loop.slice();
  for (;;) {
    let best = -1;
    let bestDev = Infinity;
    const n = out.length;
    if (n <= 3) break;
    for (let i = 0; i < n; i++) {
      const prev = out[(i - 1 + n) % n];
      const next = out[i];
      if (prev.kind !== "line" || next.kind !== "line") continue;
      const dev = lineDistance(next.a, prev.a, next.b);
      const short = Math.min(d2(prev.a, prev.b), d2(next.a, next.b)) < s;
      if ((dev < s / 2 || (short && dev < s)) && dev < bestDev) {
        best = i;
        bestDev = dev;
      }
    }
    if (best < 0) break;
    const i = best;
    const j = (i - 1 + n) % n;
    const prev = out[j] as Extract<Prim, { kind: "line" }>;
    const next = out[i] as Extract<Prim, { kind: "line" }>;
    const name =
      d2(prev.a, prev.b) >= d2(next.a, next.b) ? prev.name : next.name;
    const merged: Prim = { kind: "line", a: prev.a, b: next.b, name };
    if (i === 0) out = [...out.slice(1, n - 1), merged];
    else out = [...out.slice(0, j), merged, ...out.slice(i + 1)];
  }
  const area1 =
    out.length >= 3 || out.some((p) => p.kind !== "line")
      ? Math.abs(signedArea(loopPolygon(out)))
      : 0;
  if (area1 < area0 * 0.5)
    throw new KernelError(
      "section.simplify",
      `${label}: simplify ${fmt(s)} m removes the outline itself (area ${fmt(area0)} to ${fmt(area1)} m2).`,
      `outline ${fmtP(loopBounds(loop).min)} to ${fmtP(loopBounds(loop).max)} m`,
      `use a smaller size, below the outline's smallest wanted feature, for example simplify: ${fmt(s / 10)}`,
    );
  return out;
}

function buildLoop(
  spec: LoopSpec | CircleSpec,
  label: string,
  prefix: string,
): Prim[] {
  if ("circle" in spec) {
    const { center, radius } = spec.circle;
    const name = spec.name ?? (prefix ? prefix.replace(/\.$/, "") : "circle");
    if (radius < EPS)
      throw new KernelError(
        "section.zero",
        `${label}: circle "${name}" has zero radius.`,
        `at ${fmtP(center)} m`,
        "give the circle a radius above 0.000001",
      );
    return [{ kind: "circle", c: center, r: radius, name }];
  }
  let loop = drawLoop(spec, prefix);
  if (!loop.length)
    throw new KernelError(
      "section.zero",
      `${label} has no segments.`,
      `start ${fmtP(spec.start)} m`,
      "add segments",
    );
  if (spec.mirror) loop = mirrorLoop(loop, spec.mirror);
  if (spec.close) {
    const s = startOf(loop[0]);
    const e = endOf(loop[loop.length - 1]);
    if (d2(s, e) > EPS)
      loop.push({ kind: "line", a: e, b: s, name: `${prefix}close` });
  }
  checkClosed(loop, label);
  if (spec.simplify) loop = simplifyLoop(loop, spec.simplify, label);
  checkZero(loop, label);
  for (const c of spec.corners ?? []) loop = applyCorner(loop, c);
  if (spec.offset) loop = offsetLoop(loop, spec.offset, label);
  return loop;
}

/** Resolves a section into named primitives in its frame; refuses open, crossing or zero-length outlines. */
export function resolveSection(
  spec: SectionSpec,
  faceFrame?: Frame,
): ResolvedSection {
  const frame =
    faceFrame ?? spec.frame ?? planeFrame(spec.plane ?? "front", spec.at ?? 0);
  const outer = buildLoop(spec, "The section", "");
  const loops = [outer];
  (spec.holes ?? []).forEach((h, k) =>
    loops.push(buildLoop(h, `Hole ${k}`, `hole${k}.`)),
  );
  checkCrossing(loops);
  const poly = loopPolygon(outer);
  for (let k = 1; k < loops.length; k++) {
    const p =
      loops[k][0].kind === "circle"
        ? (loops[k][0] as { c: V2 }).c
        : startOf(loops[k][0]);
    if (!inside(poly, p))
      throw new KernelError(
        "section.hole",
        `Hole ${k - 1} lies outside the outline.`,
        `hole near ${fmtP(p)} m`,
        "move the hole inside the outline",
      );
  }
  return { frame, loops };
}

/** The primitives of a loop as edges in space. */
export function edges3(frame: Frame, loop: Prim[], lift = 0): Edge3[] {
  return loop.map((p) => {
    if (p.kind === "line")
      return {
        kind: "line",
        a: to3(frame, p.a, lift),
        b: to3(frame, p.b, lift),
      };
    if (p.kind === "arc")
      return {
        kind: "arc",
        a: to3(frame, p.a, lift),
        m: to3(frame, p.m, lift),
        b: to3(frame, p.b, lift),
      };
    return {
      kind: "circle",
      center: to3(frame, p.c, lift),
      normal: frame.normal,
      radius: p.r,
    };
  });
}

/** Distance from a plane point to a primitive (to match library edges to drawn segments). */
export function distanceToPrim(p: Prim, q: V2): number {
  if (p.kind === "line") {
    const r = sub(p.b, p.a);
    const t = Math.max(
      0,
      Math.min(1, dot2(sub(q, p.a), r) / (dot2(r, r) || 1)),
    );
    return d2(add(p.a, mul(r, t)), q);
  }
  return Math.abs(d2(p.c, q) - p.r);
}

/** Bounds of a resolved loop in its plane. */
export function loopBounds(loop: Prim[]): { min: V2; max: V2 } {
  const pts = loopPolygon(loop);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return {
    min: [Math.min(...xs), Math.min(...ys)],
    max: [Math.max(...xs), Math.max(...ys)],
  };
}
