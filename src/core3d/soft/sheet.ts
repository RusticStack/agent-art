// Kind `sheet`: thin blades and leaves. A blade is an outline laid along a spine curve: it leaves
// its base along a stated direction, droops (the tip bends down under its weight), twists about
// its spine and may fold along its midrib. With `leaflets` the blade is a rib carrying a stated
// count of small blades on each side (a frond), each with its own outline, angle and droop. With
// `array` the blade is repeated round a crown with seeded variation (tilt, turn, length, droop).
//
// `thickness` 0 (default) gives one sheet: an open surface, written double-sided by the export
// (regions `<op>:sheet.blade`, `<op>:sheet.leaflet`). A stated thickness gives a closed slab
// (regions `<op>:blade`, `<op>:leaflet`). The reply states the triangle cost per part.
// Axes: metres, Y up.
import { KernelError } from "../kernel/exact/errors.ts";
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import { checkMesh } from "../kernel/mesh/validity.ts";
import { withMaterial } from "./rails-paint.ts";
import type { SoftBody } from "./types.ts";

export type SheetShape =
  "lance" | "oval" | "strap" | "blade" | "heart" | [number, number][];

export interface LeafletSpec {
  /** Leaflets on each side of the rib. */
  count: number;
  /** Length, metres: one number, or [t, metres] pairs along the rib (t 0 base to 1 tip). */
  length: number | [number, number][];
  /** Widest width as a share of its length (default 0.25). */
  width?: number;
  shape?: SheetShape;
  /** Degrees between the rib (toward its tip) and a leaflet (default 70). */
  angle?: number;
  /** Degrees each leaflet's tip bends down (default 20). */
  droop?: number;
  /** Where along the rib the leaflets start and end, 0 to 1 (default 0.12 and 0.97). */
  from?: number;
  to?: number;
  /** Stations along each leaflet (default 2: four triangles a leaflet). */
  stations?: number;
  /** Degrees each half of a leaflet lifts about its midrib (default 0). */
  fold?: number;
  /** true: the two sides alternate instead of facing each other. */
  alternate?: boolean;
  /**
   * "point" (default): a leaflet leaves the rib at one point. "broad": its base runs along the rib
   * (the base corners sit on the rib), so it grows out of it and tapers to its tip.
   */
  base?: "point" | "broad";
}

export interface CrownSpec {
  /** Metres: the stock the fronds leave from (a short tapered column at the base). */
  height: number;
  radius: number;
  /** Sides of the stock (default 6). */
  sides?: number;
  /** Young fronds still curled (fiddleheads) standing in the crown (default 0). */
  fiddleheads?: number;
  /** Fiddlehead length, metres (default a quarter of the frond length). */
  curl_length?: number;
}

export interface SheetArray {
  /** Copies round the base. */
  count: number;
  seed?: number;
  /** Degrees from straight up: [least, most] (default [35, 65]). */
  tilt?: [number, number];
  /** Degrees of random turn added to the even spacing (default 12). */
  jitter?: number;
  /** Length scale: [least, most] (default [0.8, 1.1]). */
  length?: [number, number];
  /** Degrees added to the droop: [least, most] (default [-10, 10]). */
  droop?: [number, number];
}

export interface SheetSpec {
  /** Where the blade leaves, metres (default [0, 0, 0]). */
  base?: Vec3;
  /** Direction it leaves in (default straight up); with `array` the copies tilt from up. */
  direction?: Vec3;
  /** Spine length, metres. */
  length: number;
  /** Widest width, metres (a rib carrying leaflets: the rib's own width). */
  width: number;
  /** Outline along the spine: a named shape or [t, share of the width] pairs (default lance). */
  shape?: SheetShape;
  /** Degrees the tip bends down by the end of the spine (default 0). */
  droop?: number;
  /** Degrees it turns about its spine from base to tip (default 0). */
  twist?: number;
  /** Degrees each half lifts about the midrib (a V fold, default 0). */
  fold?: number;
  /** Stations along the spine (default 8). */
  stations?: number;
  /** Metres; 0 (default) one sheet, two-sided in export. */
  thickness?: number;
  leaflets?: LeafletSpec;
  array?: SheetArray;
  /** A crown at the base: the stock the fronds leave from, with curled young fronds. */
  crown?: CrownSpec;
  material?: string;
}

const fail = (cause: string, place: string, retry: string) =>
  new KernelError("sheet.spec", cause, place, retry);

export const SHEET_EXAMPLE =
  '{ "length": 0.9, "width": 0.02, "droop": 60, "leaflets": { "count": 14, "length": [[0, 0.12], [0.4, 0.16], [1, 0.03]] }, "array": { "count": 8, "seed": 3 } }';

type V3 = Vec3;
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 1e-15 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};
/** v turned about unit axis k by angle a (radians). */
const turn = (v: V3, k: V3, a: number): V3 => {
  const c = Math.cos(a),
    s = Math.sin(a);
  return add(add(mul(v, c), mul(cross(k, v), s)), mul(k, dot(k, v) * (1 - c)));
};
const D = Math.PI / 180;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Width share at t (0 base, 1 tip) of a named or stated outline. */
export function shapeAt(shape: SheetShape, t: number): number {
  if (Array.isArray(shape)) {
    if (t <= shape[0][0]) return shape[0][1];
    for (let i = 1; i < shape.length; i++)
      if (t <= shape[i][0]) {
        const [t0, w0] = shape[i - 1];
        const [t1, w1] = shape[i];
        return w0 + ((w1 - w0) * (t - t0)) / Math.max(1e-9, t1 - t0);
      }
    return shape[shape.length - 1][1];
  }
  switch (shape) {
    case "strap":
      return t >= 1 ? 0 : t > 0.85 ? (1 - t) / 0.15 : 1;
    case "blade":
      return t >= 1 ? 0 : Math.min(1, 0.5 + 2 * t) * Math.pow(1 - t, 0.7);
    case "oval":
      return Math.sin(Math.PI * t);
    case "heart":
      return t >= 1
        ? 0
        : Math.sin(Math.PI * Math.pow(t, 0.6)) * (t < 0.08 ? 0.6 + 5 * t : 1);
    default:
      // lance: widest a third of the way, a long point
      return t <= 0 || t >= 1
        ? 0
        : Math.pow(Math.sin(Math.PI * Math.pow(t, 0.6)), 1.2);
  }
}

/** A seeded random stream (same seed, same values). */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

interface Blade {
  base: V3;
  dir: V3;
  /** Across the blade at its base (its left), unit, square to `dir`. */
  across: V3;
  length: number;
  width: number;
  shape: SheetShape;
  droop: number;
  twist: number;
  fold: number;
  stations: number;
  /** Degrees the spine rolls up about its own across direction (a fiddlehead), instead of drooping. */
  curl?: number;
}

/** Spine points with their tangent and across direction, drooping and twisting. */
function spine(b: Blade): { p: V3; t: V3; a: V3; s: number }[] {
  const n = Math.max(1, b.stations);
  const out: { p: V3; t: V3; a: V3; s: number }[] = [];
  let p = b.base;
  let t = unit(b.dir);
  let a = unit(sub(b.across, mul(t, dot(b.across, t))));
  const seg = b.length / n;
  for (let i = 0; i <= n; i++) {
    const s = i / n;
    // twist turns the across direction about the spine
    const tw = turn(a, t, b.twist * D * s);
    out.push({ p, t, a: tw, s });
    if (i === n) break;
    p = add(p, mul(t, seg));
    if (b.curl) {
      // a roll about the blade's own across direction, tighter toward the tip
      const step = ((b.curl * D) / n) * (0.3 + 1.4 * s);
      t = unit(turn(t, a, -step));
      continue;
    }
    // droop: bend down, more toward the tip (the weight hangs beyond)
    const bendAxis = unit(cross(t, [0, -1, 0]));
    const step = ((b.droop * D) / n) * (0.4 + 1.2 * s);
    if (Math.hypot(...bendAxis) > 1e-9) {
      t = unit(turn(t, bendAxis, step));
      a = unit(turn(a, bendAxis, step));
    }
  }
  return out;
}

class Builder {
  P: number[] = [];
  T: number[] = [];
  R: number[] = [];
  N: V3[] = [];
  vert(p: V3, n: V3): number {
    this.P.push(p[0], p[1], p[2]);
    this.N.push(n);
    return this.N.length - 1;
  }
  tri(a: number, b: number, c: number, r: number) {
    // wound so the face looks along the sheet's own up side
    const pa: V3 = [this.P[a * 3], this.P[a * 3 + 1], this.P[a * 3 + 2]];
    const pb: V3 = [this.P[b * 3], this.P[b * 3 + 1], this.P[b * 3 + 2]];
    const pc: V3 = [this.P[c * 3], this.P[c * 3 + 1], this.P[c * 3 + 2]];
    const n = cross(sub(pb, pa), sub(pc, pa));
    if (Math.hypot(...n) < 1e-14) return;
    const up = add(add(this.N[a], this.N[b]), this.N[c]);
    if (dot(n, up) >= 0) this.T.push(a, b, c);
    else this.T.push(a, c, b);
    this.R.push(r);
  }
}

/**
 * One blade laid into the builder; returns its triangle count. With `onRib` (the rib's direction
 * at the base) the base row is two corners on the rib, so the blade grows out of it.
 */
function layBlade(bl: Builder, b: Blade, r: number, onRib?: V3): number {
  const t0 = bl.T.length;
  const sp = spine(b);
  const rows: number[][] = sp.map((q, qi) => {
    const w = (b.width / 2) * shapeAt(b.shape, q.s);
    const n = unit(cross(q.t, q.a));
    if (qi === 0 && onRib && w > 1e-5) {
      // the base corners slide along the rib so the base edge lies on it
      const sn = Math.max(0.35, Math.abs(dot(cross(q.t, onRib), n)));
      const k = dot(q.a, onRib) >= 0 ? 1 : -1;
      const L = bl.vert(add(q.p, mul(onRib, (k * w) / sn)), n);
      const R = bl.vert(sub(q.p, mul(onRib, (k * w) / sn)), n);
      return [L, R];
    }
    const mid = bl.vert(q.p, n);
    if (w < 1e-5) return [mid];
    const lift = Math.sin(b.fold * D) * w;
    const flat = Math.cos(b.fold * D) * w;
    const L = bl.vert(add(add(q.p, mul(q.a, flat)), mul(n, lift)), n);
    const R = bl.vert(add(sub(q.p, mul(q.a, flat)), mul(n, lift)), n);
    return [L, mid, R];
  });
  for (let i = 0; i + 1 < rows.length; i++) {
    const A = rows[i],
      B = rows[i + 1];
    if (A.length === 3 && B.length === 3) {
      bl.tri(A[0], B[0], A[1], r);
      bl.tri(A[1], B[0], B[1], r);
      bl.tri(A[1], B[1], A[2], r);
      bl.tri(A[2], B[1], B[2], r);
    } else if (A.length === 1 && B.length === 3) {
      bl.tri(A[0], B[0], B[1], r);
      bl.tri(A[0], B[1], B[2], r);
    } else if (A.length === 2 && B.length === 3) {
      bl.tri(A[0], B[0], B[1], r);
      bl.tri(A[0], B[1], A[1], r);
      bl.tri(A[1], B[1], B[2], r);
    } else if (A.length === 2 && B.length === 1) {
      bl.tri(A[0], B[0], A[1], r);
    } else if (A.length === 3 && B.length === 1) {
      bl.tri(A[0], B[0], A[1], r);
      bl.tri(A[1], B[0], A[2], r);
    }
  }
  return (bl.T.length - t0) / 3;
}

const lengthAt = (l: LeafletSpec["length"], t: number): number =>
  typeof l === "number" ? l : shapeAt(l, t);

/** Builds a sheet body (one blade, a frond, or an array of either round a crown). */
export function buildSheets(op: string, spec: SheetSpec): SoftBody {
  const where = `sheet ${op}`;
  if (!(spec.length > 0) || !(spec.width > 0))
    throw fail(
      `${where}: "length" and "width" must be above 0 m`,
      where,
      SHEET_EXAMPLE,
    );
  const th = spec.thickness ?? 0;
  if (!(th >= 0 && th <= spec.width))
    throw fail(
      `${where}: "thickness" ${th} m must be 0 to its width ${spec.width} m`,
      where,
      '"thickness": 0',
    );
  const lf = spec.leaflets;
  if (lf && !(lf.count >= 1 && lf.count <= 200))
    throw fail(
      `${where}: leaflets.count ${lf.count} must be 1 to 200 a side`,
      where,
      '"leaflets": { "count": 14, "length": 0.12 }',
    );
  const ar = spec.array;
  if (ar && !(ar.count >= 1 && ar.count <= 400))
    throw fail(
      `${where}: array.count must be 1 to 400`,
      where,
      '"array": { "count": 8 }',
    );
  const base = spec.base ?? [0, 0, 0];
  const up: V3 = unit(spec.direction ?? [0, 1, 0]);
  const rnd = rng(ar?.seed ?? 1);
  const copies: { dir: V3; across: V3; scale: number; droop: number }[] = [];
  const n = ar?.count ?? 1;
  for (let i = 0; i < n; i++) {
    if (!ar) {
      const ref: V3 = Math.abs(up[1]) < 0.9 ? [0, 1, 0] : [0, 0, 1];
      copies.push({
        dir: up,
        across: unit(cross(ref, up)),
        scale: 1,
        droop: 0,
      });
      continue;
    }
    const [t0, t1] = ar.tilt ?? [35, 65];
    const [l0, l1] = ar.length ?? [0.8, 1.1];
    const [d0, d1] = ar.droop ?? [-10, 10];
    const az =
      ((i + 0.5) / n) * 2 * Math.PI + (rnd() * 2 - 1) * (ar.jitter ?? 12) * D;
    const tilt = (t0 + (t1 - t0) * rnd()) * D;
    const out: V3 = [Math.cos(az), 0, Math.sin(az)];
    const dir: V3 = unit(
      add(mul(up, Math.cos(tilt)), mul(out, Math.sin(tilt))),
    );
    copies.push({
      dir,
      across: unit(cross(dir, out)),
      scale: l0 + (l1 - l0) * rnd(),
      droop: d0 + (d1 - d0) * rnd(),
    });
  }
  // a pointed outline (no width at its base and its tip) laid with one station has no triangles:
  // it is laid with two, and the reply says so
  const raised = new Set<string>();
  const laid = (n: number, shape: SheetShape, broad: boolean, what: string) => {
    const s = Math.max(1, Math.round(n));
    if (
      s < 2 &&
      !broad &&
      shapeAt(shape, 0) < 1e-5 &&
      shapeAt(shape, 1) < 1e-5
    ) {
      raised.add(what);
      return 2;
    }
    return s;
  };
  const bl = new Builder();
  const thin = th === 0;
  const rBlade = 0,
    rLeaf = 1;
  let ribTris = 0,
    leafTris = 0,
    leaves = 0;
  // a crown: the fronds leave from a ring at the top of the stock
  const cr = spec.crown;
  const top: V3 = cr ? add(base, mul(up, cr.height)) : base;
  for (const c of copies) {
    const out = unit(sub(c.dir, mul(up, dot(c.dir, up))));
    const rib: Blade = {
      base: cr ? add(top, mul(out, cr.radius * 0.6)) : base,
      dir: c.dir,
      across: c.across,
      length: spec.length * c.scale,
      width: spec.width,
      shape: spec.shape ?? (lf ? "strap" : "lance"),
      droop: (spec.droop ?? 0) + c.droop,
      twist: spec.twist ?? 0,
      fold: spec.fold ?? 0,
      stations: laid(
        spec.stations ?? 8,
        spec.shape ?? (lf ? "strap" : "lance"),
        false,
        "blade",
      ),
    };
    ribTris += layBlade(bl, rib, rBlade);
    if (!lf) continue;
    // leaflets: along the rib's own (drooped, twisted) spine as it is laid (its own stations), each
    // in the frond's plane. A finer spine droops along another curve than the coarse rib, so the
    // leaflets left the rib and its upper part stood bare.
    const sp = spine(rib);
    const ns = sp.length - 1;
    const at = (s: number) => {
      const k = Math.min(ns - 1, Math.floor(s * ns));
      const f = s * ns - k;
      const a = sp[k],
        b = sp[k + 1];
      return {
        p: add(a.p, mul(sub(b.p, a.p), f)),
        t: unit(add(mul(a.t, 1 - f), mul(b.t, f))),
        a: unit(add(mul(a.a, 1 - f), mul(b.a, f))),
      };
    };
    const from = lf.from ?? 0.12,
      to = lf.to ?? 0.97;
    for (let k = 0; k < lf.count; k++) {
      for (const side of [1, -1]) {
        const s0 =
          from +
          ((to - from) * (k + (lf.alternate && side < 0 ? 0.5 : 0))) /
            Math.max(1, lf.count - (lf.alternate ? 0.5 : 1));
        const s = Math.min(to, s0);
        const q = at(s);
        const L = lengthAt(lf.length, s) * c.scale;
        if (!(L > 1e-4)) continue;
        const ang = (lf.angle ?? 70) * D;
        const n = unit(cross(q.t, q.a));
        const dir = unit(
          add(mul(q.t, Math.cos(ang)), mul(q.a, side * Math.sin(ang))),
        );
        const across = unit(cross(n, dir));
        leafTris += layBlade(
          bl,
          {
            base: add(
              q.p,
              mul(q.a, ((side * spec.width) / 2) * shapeAt(rib.shape, s)),
            ),
            dir,
            across: side > 0 ? across : mul(across, -1),
            length: L,
            width: L * (lf.width ?? 0.25),
            shape: lf.shape ?? "lance",
            droop: lf.droop ?? 20,
            twist: 0,
            fold: lf.fold ?? 0,
            stations: laid(
              lf.stations ?? 2,
              lf.shape ?? "lance",
              lf.base === "broad",
              "leaflets",
            ),
          },
          rLeaf,
          lf.base === "broad" ? q.t : undefined,
        );
        leaves++;
      }
    }
  }
  let crownTris = 0;
  // triangle index range of the closed stock: kept single in a slab (offsetting a solid both
  // ways leaves a shell inside it that darkens its occlusion)
  let stock: [number, number] = [0, 0];
  if (cr) {
    if (!(cr.height > 0 && cr.radius > 0))
      throw fail(
        `${where}: crown needs height and radius above 0 m`,
        where,
        '"crown": { "height": 0.12, "radius": 0.09, "fiddleheads": 3 }',
      );
    const rCrown = 2;
    const t0 = bl.T.length;
    // the stock: a tapered column of `sides` faces, closed at the top
    const k = Math.max(3, Math.round(cr.sides ?? 6));
    const ref: V3 = Math.abs(up[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const e1 = unit(cross(ref, up));
    const e2 = cross(up, e1);
    const ring = (c: V3, r: number, ph: number) =>
      Array.from({ length: k }, (_, i) => {
        const a = ph + (i / k) * 2 * Math.PI;
        const o = add(mul(e1, Math.cos(a) * r), mul(e2, Math.sin(a) * r));
        return bl.vert(add(c, o), unit(o));
      });
    const low = ring(sub(base, mul(up, cr.radius * 0.3)), cr.radius, 0);
    const high = ring(top, cr.radius * 0.72, Math.PI / k);
    const cap = bl.vert(add(top, mul(up, cr.radius * 0.25)), up);
    for (let i = 0; i < k; i++) {
      const j = (i + 1) % k;
      bl.tri(low[i], low[j], high[i], rCrown);
      bl.tri(low[j], high[j], high[i], rCrown);
    }
    // the top as a low cone: its faces look up and out
    for (let i = 0; i < k; i++) {
      const j = (i + 1) % k;
      bl.tri(high[i], high[j], cap, rCrown);
    }
    // closed underneath, so the stock is a solid of its own (the slab leaves it single)
    const foot = bl.vert(sub(base, mul(up, cr.radius * 0.3)), mul(up, -1));
    for (let i = 0; i < k; i++) bl.tri(low[(i + 1) % k], low[i], foot, rCrown);
    stock = [t0, bl.T.length];
    // young fronds rolled up, standing in the crown
    const nf = Math.max(0, Math.round(cr.fiddleheads ?? 0));
    for (let i = 0; i < nf; i++) {
      const az = ((i + 0.3) / Math.max(1, nf)) * 2 * Math.PI + rnd() * 0.6;
      const out: V3 = add(mul(e1, Math.cos(az)), mul(e2, Math.sin(az)));
      const dir = unit(add(up, mul(out, 0.25)));
      layBlade(
        bl,
        {
          base: add(top, mul(out, cr.radius * 0.3)),
          dir,
          across: unit(cross(dir, out)),
          length: cr.curl_length ?? spec.length * 0.25,
          width: Math.max(spec.width * 1.6, 0.02),
          shape: "strap",
          droop: 0,
          twist: 0,
          fold: 0,
          stations: 6,
          curl: 330,
        },
        rCrown,
      );
    }
    crownTris = (bl.T.length - t0) / 3;
  }
  const mat = spec.material ?? null;
  let positions = bl.P;
  let triangles = bl.T;
  let region = bl.R;
  if (!thin) {
    // a slab: the sheet offset both ways along its normals, the open border walled
    const V = bl.N.length;
    const P2: number[] = [];
    for (const side of [1, -1])
      for (let v = 0; v < V; v++)
        for (let k = 0; k < 3; k++)
          P2.push(bl.P[v * 3 + k] + (side * th * bl.N[v][k]) / 2);
    const T2: number[] = [];
    const R2: number[] = [];
    const uses = new Map<string, number>();
    const solid = (t: number) => t >= stock[0] && t < stock[1];
    for (let t = 0; t < bl.T.length; t += 3) {
      const [a, b, c] = [bl.T[t], bl.T[t + 1], bl.T[t + 2]];
      if (solid(t)) {
        T2.push(a, b, c);
        R2.push(bl.R[t / 3]);
        continue;
      }
      T2.push(a, b, c, a + V, c + V, b + V);
      R2.push(bl.R[t / 3], bl.R[t / 3]);
      for (const [x, y] of [
        [a, b],
        [b, c],
        [c, a],
      ]) {
        const key = x < y ? `${x},${y}` : `${y},${x}`;
        uses.set(key, (uses.get(key) ?? 0) + 1);
      }
    }
    for (let t = 0; t < bl.T.length; t += 3) {
      if (solid(t)) continue;
      const [a, b, c] = [bl.T[t], bl.T[t + 1], bl.T[t + 2]];
      for (const [x, y] of [
        [a, b],
        [b, c],
        [c, a],
      ]) {
        const key = x < y ? `${x},${y}` : `${y},${x}`;
        if (uses.get(key) !== 1) continue;
        T2.push(y, x, x + V, y, x + V, y + V);
        R2.push(bl.R[t / 3], bl.R[t / 3]);
      }
    }
    positions = P2;
    triangles = T2;
    region = R2;
  }
  const names = thin
    ? [`${op}:sheet.blade`, `${op}:sheet.leaflet`, `${op}:sheet.crown`]
    : [`${op}:blade`, `${op}:leaflet`, `${op}:crown`];
  const used = [...new Set(region)].sort();
  const remap = new Map(used.map((r, i) => [r, i]));
  const mesh: RegionMesh = {
    positions: Float64Array.from(positions),
    triangles: Uint32Array.from(triangles),
    region: Uint32Array.from(region.map((r) => remap.get(r)!)),
    regions: used.map((r) => ({ name: withMaterial(names[r], mat), op })),
    hardEdges: new Uint32Array(0),
  };
  mesh.check = checkMesh(mesh);
  // one sheet: its open border is meant (the export writes it double-sided)
  if (thin && mesh.check)
    mesh.check = {
      ...mesh.check,
      ok: true,
      message: "one open sheet: its open edges are meant",
    };
  const T = triangles.length / 3;
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], positions[i + k]);
      hi[k] = Math.max(hi[k], positions[i + k]);
    }
  const what = lf
    ? `${copies.length} frond${copies.length > 1 ? "s" : ""}, each a rib with ${lf.count} leaflets a side`
    : `${copies.length} blade${copies.length > 1 ? "s" : ""}`;
  const report = [
    `sheet ${op}: ${what}; ${T} triangles (${thin ? "" : "slab, "}rib ${ribTris}${lf ? `, leaflets ${leafTris} = ${leaves} x ${r3(leafTris / Math.max(1, leaves))}` : ""}${cr ? `, crown ${crownTris} (stock ${cr.height} m, ${Math.round(cr.fiddleheads ?? 0)} curled young fronds)` : ""}${thin ? "" : `, times two sides plus walls`}); box ${hi.map((h, k) => r3(h - lo[k])).join(" x ")} m`,
    thin
      ? "one sheet (open surface): the export writes it double-sided"
      : `a slab ${th} m thick (closed)`,
    ...(ar
      ? [`array: ${ar.count} round [${base.join(", ")}], seed ${ar.seed ?? 1}`]
      : []),
    ...[...raised].map(
      (w) =>
        `${w}: pointed at both ends: laid with 2 stations (one station gives no triangles)`,
    ),
  ];
  return { mesh, lines: [], landmarks: [], report };
}
