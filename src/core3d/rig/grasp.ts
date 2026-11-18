// A hand that grips a weapon part by contact. The weapon states its grip parts (a frame on the
// part's centre line, the usable length, a convex section, where the palm sits round it); the hand
// is placed with its distal palm skin on the section's surface, then each finger closes on bone
// capsules against the section (a grid over its flexions) until its phalanges lie on the surface,
// the three flexions refined together (no phalanx inside, the end joint tied to the middle joint), the skinned mesh is
// checked and backed off where it still enters, and the thumb is laid along the near face.
//
// Weapon space: +Z toward the muzzle, +Y up, +X the weapon's left side; metres. Section
// coordinates: (side, up), side = up x axis.

import type { Rigid, V3 } from "./math.ts";
import {
  DEG,
  add,
  cross,
  dist,
  dot,
  norm,
  perp,
  qAxis,
  qNorm,
  qMul,
  qRot,
  rApply,
  rInv,
  scl,
  sub,
} from "./math.ts";
import {
  alignRotation,
  depthData,
  objectDepth3,
  objectDepthTuple,
} from "./grip.ts";
import type { DepthData, GripObject } from "./grip.ts";
import type { TriMesh } from "./geom.ts";
import { INFLUENCES } from "./weights.ts";
import { handShape } from "./thumb.ts";
import type { HandShape } from "./thumb.ts";
import type {
  ArmAim,
  ArmResult,
  FpPose,
  FpRig,
  HandGoal,
  Side,
} from "./fparms.ts";
import type { FpPacked } from "./fparms.ts";
import {
  FP_REFERENCE,
  fpBase,
  fpForward,
  fpForwardMoved,
  fpForwardPacked,
  fpPack,
  fpSkinAt,
  handGoal,
  solveArm,
} from "./fparms.ts";
import { FINGER_RANGES, spreadNeutral } from "./fpfingers.ts";
import { chainConsts, packedOut, rotAddS, rotS } from "./pose.ts";
import { kernels } from "../backends/kernels.ts";

type P2 = [number, number];

export type GripPartName =
  "handguard" | "pistol_grip" | "magazine" | "pistol_frame" | "bolt";

/** A part of the weapon a hand can grip (weapon space, metres, degrees). */
export interface GripPart {
  name: GripPartName;
  /** `at` on the part's centre line; `axis` along it; `up` the section's up. */
  frame: { at: V3; axis: V3; up: V3 };
  /** Usable length along the axis, metres from `at`. */
  span: [number, number];
  /** Convex outline in the (side, up) plane, counter-clockwise; derived from the mesh when missing. */
  section?: P2[];
  /** Height of the top plane in the section (a wrapping fingertip stays below it). */
  top?: number;
  /** Boxes no finger may enter (weapon space). */
  keepOut?: { min: V3; max: V3 }[];
  grip: {
    /** Where the palm sits round the section, degrees from straight down toward the holding hand's side. */
    contact: [number, number];
    /** The fingers' angle off square to the axis, degrees toward the muzzle. */
    spin: [number, number];
    thumb: "side" | "over" | "opposed";
    /** The index wraps with the others (default) or lies forward along the side. */
    index?: "wrap" | "forward";
    /**
     * Which way the fingers go round the section from the palm: toward its down (a hand guard: under
     * it, then up the far side; default) or toward its up (a pistol grip whose section up is the front
     * strap: round the front).
     */
    wrap?: "down" | "up";
    /** The fingers that wrap (0 index .. 3 little); default all four. A firing hand leaves the index to the trigger. */
    fingers?: number[];
    /**
     * "web": the index knuckle sits at the span's upper end (a pistol grip: the web of the thumb at
     * the top of the back strap) instead of the palm sliding over the span.
     */
    seat?: "web";
  };
  /**
   * The second hand's grip over this part and the first hand (a pistol held in two hands): the part
   * joined with the first hand's capsules (partWithHand).
   */
  second?: GripPart["grip"];
  /** The trigger guard (weapon space box): the firing hand's middle base phalanx lies under it, 0 to 3 mm off. */
  triggerGuard?: { min: V3; max: V3 };
}

/** A part with its section resolved and its signed distance (weapon space, negative inside). */
export interface PartShape {
  part: GripPart;
  side: V3;
  up: V3;
  axis: V3;
  section: P2[];
  top: number;
  sdf: (q: V3) => number;
  /** sdf on scalars (same bits), when the shape has one: the search's form, no tuple per call. */
  sdf3?: (x: number, y: number, z: number) => number;
  /**
   * sdf3 as data, for the native grip cost: the frame (at, side, up, axis, span lo, hi), the prism
   * edges (7 each) and the other hand's capsules (8 each, or null). Missing: TypeScript only.
   */
  kernel?: { frame: Float64Array; E: Float64Array; caps: Float64Array | null };
}

/** A part's signed distance on scalars (its sdf3, or its sdf on a tuple). */
export const sdfOf = (ps: PartShape) =>
  ps.sdf3 ?? ((x: number, y: number, z: number) => ps.sdf([x, y, z]));

/** Convex hull of 2D points, counter-clockwise. */
export function hull2(points: P2[]): P2[] {
  const s = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o: P2, a: P2, b: P2) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: P2[] = [],
    up: P2[] = [];
  for (const q of s) {
    while (
      lo.length >= 2 &&
      cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 1e-12
    )
      lo.pop();
    lo.push(q);
  }
  for (const q of s.reverse()) {
    while (
      up.length >= 2 &&
      cr(up[up.length - 2], up[up.length - 1], q) <= 1e-12
    )
      up.pop();
    up.push(q);
  }
  return [...lo.slice(0, -1), ...up.slice(0, -1)];
}

const basis = (fr: GripPart["frame"]) => {
  const axis = norm(fr.axis);
  const up = norm(perp(fr.up, axis));
  return { axis, up, side: norm(cross(up, axis)) };
};

/**
 * A part's section from a mesh: the convex hull of the vertices inside its span, projected on the
 * section plane; vertices above `top` (section up, metres) left out when it is given.
 */
export function sectionOf(
  mesh: TriMesh,
  frame: GripPart["frame"],
  span: [number, number],
  top?: number,
): P2[] {
  const { axis, up, side } = basis(frame);
  const P = mesh.positions;
  const T = mesh.triangles;
  const pts: P2[] = [];
  const loc = (v: number): V3 => {
    const d = sub([P[3 * v], P[3 * v + 1], P[3 * v + 2]], frame.at);
    return [dot(d, side), dot(d, up), dot(d, axis)];
  };
  const keep = (s: number, u: number) => {
    if (top === undefined || u <= top + 1e-9) pts.push([s, u]);
  };
  // vertices inside the span, and every edge cut by the span's end planes and a few planes between
  // (a long part's faces have their vertices only at its ends)
  for (let v = 0; v < P.length / 3; v++) {
    const q = loc(v);
    if (q[2] >= span[0] - 1e-9 && q[2] <= span[1] + 1e-9) keep(q[0], q[1]);
  }
  const planes = [0, 0.25, 0.5, 0.75, 1].map(
    (s) => span[0] + s * (span[1] - span[0]),
  );
  for (let t = 0; t < T.length / 3; t++)
    for (let e = 0; e < 3; e++) {
      const a = loc(T[3 * t + e]),
        b = loc(T[3 * t + ((e + 1) % 3)]);
      for (const z of planes) {
        if ((a[2] - z) * (b[2] - z) >= 0) continue;
        const s = (z - a[2]) / (b[2] - a[2]);
        keep(a[0] + s * (b[0] - a[0]), a[1] + s * (b[1] - a[1]));
      }
    }
  return hull2(pts);
}

/** The part's section resolved (from `mesh` when the part states none) and its signed distance. */
export function partShape(part: GripPart, mesh: TriMesh): PartShape {
  const { axis, up, side } = basis(part.frame);
  const section = part.section ?? sectionOf(mesh, part.frame, part.span);
  const top = part.top ?? Math.max(...section.map((p) => p[1]));
  const n = section.length;
  const edges = section.map((a, i) => {
    const b = section[(i + 1) % n];
    const ex = b[0] - a[0],
      ey = b[1] - a[1];
    const L = Math.hypot(ex, ey);
    return { a, ex, ey, L, nx: ey / L, ny: -ex / L };
  });
  // the prism as data: per edge a0, a1, ex, ey, L * L, nx, ny
  const E = new Float64Array(7 * n);
  edges.forEach((e, i) =>
    E.set([e.a[0], e.a[1], e.ex, e.ey, e.L * e.L, e.nx, e.ny], 7 * i),
  );
  const [f0, f1, f2] = part.frame.at;
  const [s0, s1, s2] = side,
    [u0, u1, u2] = up,
    [x0, x1, x2] = axis;
  const D2 = new Float64Array(n),
    DX = new Float64Array(2 * n);
  const lo = part.span[0],
    hi = part.span[1];
  const sdf3 = (qx: number, qy: number, qz: number): number => {
    const d0 = qx - f0,
      d1 = qy - f1,
      d2_ = qz - f2;
    const s = d0 * s0 + d1 * s1 + d2_ * s2,
      u = d0 * u0 + d1 * u1 + d2_ * u2,
      a = d0 * x0 + d1 * x1 + d2_ * x2;
    let inside = true,
      dIn = -Infinity;
    for (let o = 0; o < E.length; o += 7) {
      const k = (s - E[o]) * E[o + 5] + (u - E[o + 1]) * E[o + 6];
      // outside one edge: outside the prism, and the inside depth is not used
      if (k > 0) {
        inside = false;
        break;
      }
      dIn = Math.max(dIn, k);
    }
    let d2 = dIn;
    if (!inside) {
      // the nearest edge: squared distances pick the candidates (within a relative 1e-6 of the
      // least, far wider than either form's rounding), and the least hypot among them is the
      // least over every edge, the same bits as taking hypot of each
      let m2 = Infinity;
      for (let o = 0, j = 0; o < E.length; o += 7, j++) {
        const sa = s - E[o],
          ua = u - E[o + 1];
        const ex = E[o + 2],
          ey = E[o + 3];
        const t = Math.max(0, Math.min(1, (sa * ex + ua * ey) / E[o + 4]));
        const px = sa - t * ex,
          py = ua - t * ey;
        const q = px * px + py * py;
        D2[j] = q;
        DX[2 * j] = px;
        DX[2 * j + 1] = py;
        if (q < m2) m2 = q;
        else if (q !== q) m2 = NaN;
      }
      // a NaN (a degenerate edge) reaches the min as it did: every edge then takes the hypot
      const cut = m2 === m2 ? m2 * (1 + 1e-6) + 1e-200 : Infinity;
      let dOut = Infinity;
      for (let j = 0; j < n; j++)
        if (D2[j] <= cut || cut === Infinity)
          dOut = Math.min(dOut, Math.hypot(DX[2 * j], DX[2 * j + 1]));
      d2 = dOut;
    }
    const dz = Math.max(lo - a, a - hi);
    return dz <= 0 ? d2 : d2 <= 0 ? dz : Math.hypot(d2, dz);
  };
  const sdf = (q: V3): number => sdf3(q[0], q[1], q[2]);
  const kernel = {
    frame: Float64Array.from([
      f0,
      f1,
      f2,
      s0,
      s1,
      s2,
      u0,
      u1,
      u2,
      x0,
      x1,
      x2,
      lo,
      hi,
    ]),
    E,
    caps: null,
  };
  return { part, side, up, axis, section, top, sdf, sdf3, kernel };
}

/** The outward direction (weapon space) at contact angle `phi` (degrees) for hand side `S`. */
export function contactDir(ps: PartShape, phi: number, S: Side): V3 {
  const toHand = dot([S === "L" ? 1 : -1, 0, 0], ps.side) >= 0 ? 1 : -1;
  return norm(
    add(
      scl(ps.side, toHand * Math.sin(phi * DEG)),
      scl(ps.up, -Math.cos(phi * DEG)),
    ),
  );
}

/** Distance from the centre line to the surface along `d` at `along` metres (bisection; starts inside). */
export function surfaceAt(ps: PartShape, d: V3, along: number): number {
  const O = add(ps.part.frame.at, scl(ps.axis, along));
  let lo = 0,
    hi = 0.2;
  for (let i = 0; i < 40; i++) {
    const m = (lo + hi) / 2;
    if (ps.sdf(add(O, scl(d, m))) < 0) lo = m;
    else hi = m;
  }
  return (lo + hi) / 2;
}

// ------------------------------------------------------------------ the hand's own measures

export interface HandData {
  hs: HandShape;
  /** Vertices led by a hand, thumb or finger bone; palm vertices (hand and thumb base at least half). */
  verts: number[];
  palm: number[];
  /** The vertices the hand bone leads (no thumb base): the seat check of an opposed-thumb grip. */
  palmHand: number[];
  /** The palm point in the hand bone's frame (bone axis) and the palm skin's height over it, metres. */
  palmLocal: V3;
  palmSkin: number;
  /** The middle finger's rest direction in the hand bone's frame, square to the palm normal. */
  fingerLocal: V3;
  /**
   * The contact point: the distal palm, 0.65 of the way from the palm point to the middle
   * knuckle in the palm's plane (a support hand holds a narrow part in the root of the fingers, not
   * in the palm's hollow), and its skin height, metres.
   */
  contactLocal: V3;
  contactSkin: number;
  /** The index knuckle (base head) in the hand bone's frame. */
  indexKnuckle: V3;
  /** Capsule radius per bone (0.8 of the vertex radius: a 3 to 5 sided loop over-states its flats). */
  rad: (b: number) => number;
  /** Per finger: the base joint's spread that lays it parallel to the middle finger, degrees. */
  neutral: number[];
}

const handCache = new WeakMap<FpRig, Partial<Record<Side, HandData>>>();
export const CAPSULE = 0.8;

const share = (rig: FpRig, v: number, set: Set<number>) => {
  let s = 0;
  for (let k = 0; k < INFLUENCES; k++)
    if (set.has(rig.w.joints[v * INFLUENCES + k]))
      s += rig.w.shares[v * INFLUENCES + k];
  return s;
};

/** The hand's vertices, palm skin height and adducted neutral (cached per rig and side). */
export function handData(rig: FpRig, S: Side): HandData {
  const c = handCache.get(rig)?.[S];
  if (c) return c;
  const sk = rig.sk;
  const hs = handShape(rig.sides[S], S);
  const own = new Set([hs.hand, ...hs.thumb, ...hs.fingers.flat()]);
  const verts: number[] = [];
  for (let v = 0; v < rig.armsV; v++) {
    let b = -1,
      s = 0;
    for (let q = 0; q < INFLUENCES; q++)
      if (rig.w.shares[v * INFLUENCES + q] > s) {
        s = rig.w.shares[v * INFLUENCES + q];
        b = rig.w.joints[v * INFLUENCES + q];
      }
    if (own.has(b)) verts.push(v);
  }
  const palmSet = new Set([hs.hand, hs.thumb[0]]);
  const palm = verts.filter((v) => share(rig, v, palmSet) >= 0.5);
  const palmHand = verts.filter(
    (v) => share(rig, v, new Set([hs.hand])) >= 0.5,
  );
  const palmLocal = handGoal(rig, S, [0, 0, 0], [0, 0, 1], [1, 0, 0]).local;
  // ray from the bone-axis palm point along the palm normal to the rest skin
  const Hr = sk.bones[hs.hand].rest;
  const ro = rApply(Hr, palmLocal),
    rd = qRot(Hr.q, [0, 0, 1]);
  const T = rig.mesh.triangles,
    Pm = rig.mesh.positions;
  const pset = new Set(palm);
  const vx = (i: number): V3 => [Pm[3 * i], Pm[3 * i + 1], Pm[3 * i + 2]];
  let palmSkin = 0;
  for (let t = 0; t < rig.armsT; t++) {
    const ia = T[3 * t],
      ib = T[3 * t + 1],
      ic = T[3 * t + 2];
    if (!pset.has(ia) && !pset.has(ib) && !pset.has(ic)) continue;
    const hit = rayTri(ro, rd, vx(ia), vx(ib), vx(ic));
    if (hit !== null && hit > 0 && hit < 0.06)
      palmSkin = Math.max(palmSkin, hit);
  }
  if (!palmSkin) palmSkin = hs.palmZ - palmLocal[2];
  const rad = (b: number) => (hs.radius.get(b) ?? 0.008) * CAPSULE;
  const neutral = spreadNeutral(rig, S);
  const restPose: FpPose = {
    name: "rest",
    angles: sk.bones.map(() => ({ x: 0, y: 0, z: 0 })),
    at: sk.bones.map((b) => [...b.head] as V3),
  };
  const mid = hs.fingers[1];
  // the middle finger's line at rest (base head to end tip) in the hand bone's frame
  const P0 = fpForward(rig, restPose);
  const tipW = rApply(P0.world[mid[2]], [0, sk.bones[mid[2]].length, 0]);
  const Hq = P0.world[hs.hand].q;
  const fl = qRot(
    [-Hq[0], -Hq[1], -Hq[2], Hq[3]],
    sub(tipW, P0.world[mid[0]].t),
  );
  const fingerLocal = norm(perp(fl, [0, 0, 1]));
  const knuckle = qRot(
    [-Hq[0], -Hq[1], -Hq[2], Hq[3]],
    sub(P0.world[mid[0]].t, P0.world[hs.hand].t),
  );
  const toK = perp(sub(knuckle, palmLocal), [0, 0, 1]);
  // the index knuckle (base head) in the hand bone's frame
  const indexKnuckle = qRot(
    [-Hq[0], -Hq[1], -Hq[2], Hq[3]],
    sub(P0.world[hs.fingers[0][0]].t, P0.world[hs.hand].t),
  );
  const contactLocal = add(palmLocal, scl(toK, 0.3));
  // its skin: the first hand surface along the palm normal
  const co = rApply(Hr, contactLocal);
  let contactSkin = Infinity;
  const hset = new Set(verts);
  for (let t = 0; t < rig.armsT; t++) {
    if (
      !hset.has(T[3 * t]) ||
      !hset.has(T[3 * t + 1]) ||
      !hset.has(T[3 * t + 2])
    )
      continue;
    const hit = rayTri(
      co,
      rd,
      vx(T[3 * t]),
      vx(T[3 * t + 1]),
      vx(T[3 * t + 2]),
    );
    if (hit !== null && hit > 0 && hit < contactSkin) contactSkin = hit;
  }
  if (!Number.isFinite(contactSkin)) contactSkin = palmSkin;
  const out: HandData = {
    hs,
    verts,
    palm,
    palmHand,
    palmLocal,
    palmSkin,
    fingerLocal,
    contactLocal,
    contactSkin,
    indexKnuckle,
    rad,
    neutral,
  };
  handCache.set(rig, { ...(handCache.get(rig) ?? {}), [S]: out });
  return out;
}

function rayTri(o: V3, d: V3, a: V3, b: V3, c: V3): number | null {
  const e1 = sub(b, a),
    e2 = sub(c, a),
    h = cross(d, e2),
    det = dot(e1, h);
  if (Math.abs(det) < 1e-12) return null;
  const s = sub(o, a),
    u = dot(s, h) / det;
  if (u < 0 || u > 1) return null;
  const q = cross(s, e1),
    v = dot(d, q) / det;
  if (v < 0 || u + v > 1) return null;
  return dot(e2, q) / det;
}

/** Closest distance between segments ab and cd. */
export function segDist(a: V3, b: V3, c: V3, d: V3): number {
  const u = sub(b, a),
    v = sub(d, c),
    w = sub(a, c);
  const A = dot(u, u),
    B = dot(u, v),
    C = dot(v, v),
    D = dot(u, w),
    E = dot(v, w);
  const den = A * C - B * B;
  let s = den > 1e-14 ? Math.max(0, Math.min(1, (B * E - C * D) / den)) : 0;
  let t = C > 1e-14 ? (B * s + E) / C : 0;
  if (t < 0) {
    t = 0;
    s = A > 1e-14 ? Math.max(0, Math.min(1, -D / A)) : 0;
  } else if (t > 1) {
    t = 1;
    s = A > 1e-14 ? Math.max(0, Math.min(1, (B - D) / A)) : 0;
  }
  return dist(add(a, scl(u, s)), add(c, scl(v, t)));
}

/** One number a packed cost hands back beside its value. */
const COV = new Float64Array(1);

/** segDist on scalars (the same expressions). */
function segDistS(
  a0: number,
  a1: number,
  a2: number,
  b0: number,
  b1: number,
  b2: number,
  c0: number,
  c1: number,
  c2: number,
  d0: number,
  d1: number,
  d2: number,
): number {
  const u0 = b0 - a0,
    u1 = b1 - a1,
    u2 = b2 - a2;
  const v0 = d0 - c0,
    v1 = d1 - c1,
    v2 = d2 - c2;
  const w0 = a0 - c0,
    w1 = a1 - c1,
    w2 = a2 - c2;
  const A = u0 * u0 + u1 * u1 + u2 * u2,
    B = u0 * v0 + u1 * v1 + u2 * v2,
    C = v0 * v0 + v1 * v1 + v2 * v2,
    D = u0 * w0 + u1 * w1 + u2 * w2,
    E = v0 * w0 + v1 * w1 + v2 * w2;
  const den = A * C - B * B;
  let s = den > 1e-14 ? Math.max(0, Math.min(1, (B * E - C * D) / den)) : 0;
  let t = C > 1e-14 ? (B * s + E) / C : 0;
  if (t < 0) {
    t = 0;
    s = A > 1e-14 ? Math.max(0, Math.min(1, -D / A)) : 0;
  } else if (t > 1) {
    t = 1;
    s = A > 1e-14 ? Math.max(0, Math.min(1, (B - D) / A)) : 0;
  }
  return Math.hypot(
    a0 + u0 * s - (c0 + v0 * t),
    a1 + u1 * s - (c1 + v1 * t),
    a2 + u2 * s - (c2 + v2 * t),
  );
}

const boxDepth = (q: V3, b: { min: V3; max: V3 }) => {
  // positive inside (metres to the nearest face), negative outside
  let m = Infinity;
  for (let k = 0; k < 3; k++) m = Math.min(m, q[k] - b.min[k], b.max[k] - q[k]);
  return m;
};

// ------------------------------------------------------------------ steps 1 to 3: place and seat

export interface GraspPlace {
  arm: ArmResult;
  /** Contact angle, spin (degrees) and place along the axis (metres) used. */
  phi: number;
  spin: number;
  along: number;
  /** Extra offset of the bone-axis palm point over (surface + palm skin), metres, after seating. */
  offset: number;
  rounds: number;
  /** The chosen candidate's score (lower is better; 0 when not searched). */
  score: number;
}

const mid2 = (r: [number, number]) => (r[0] + r[1]) / 2;

/** A hand goal with its palm skin on the part at (phi, along), spun by `spin` degrees toward the muzzle. */
export function graspGoal(
  rig: FpRig,
  place: Rigid,
  ps: PartShape,
  S: Side,
  phi: number,
  spin: number,
  along: number,
  extra = 0.001,
): HandGoal {
  const hd = handData(rig, S);
  const d = contactDir(ps, phi, S);
  const r = surfaceAt(ps, d, along);
  const at = add(ps.part.frame.at, scl(ps.axis, along));
  const palmW = rApply(place, add(at, scl(d, r + hd.contactSkin + extra)));
  const dW = qRot(place.q, d),
    axW = qRot(place.q, ps.axis);
  const g = handGoal(rig, S, palmW, scl(dW, -1), axW);
  // the fingers square to the axis, round the part away from the hand's side (under it, then up
  // the far side), then spun about the palm normal toward the muzzle
  const hand = rApply(place, [S === "L" ? 1 : -1, 0, 0]);
  let t = norm(cross(axW, dW));
  if (ps.part.grip.wrap === "up") {
    if (dot(t, qRot(place.q, ps.up)) < 0) t = scl(t, -1);
  } else if (dot(t, sub(rApply(place, [0, 0, 0]), hand)) < 0) t = scl(t, -1);
  const q0 = alignRotation([0, 0, 1], hd.fingerLocal, scl(dW, -1), t);
  const fingerOf = (q: HandGoal["q"]) => qRot(q, hd.fingerLocal);
  const qa = qNorm(qMul(qAxis(dW, spin * DEG), q0)),
    qb = qNorm(qMul(qAxis(dW, -spin * DEG), q0));
  const q = dot(fingerOf(qa), axW) >= dot(fingerOf(qb), axW) ? qa : qb;
  return { ...g, q, local: hd.contactLocal };
}

/**
 * Steps 1 to 3: the palm skin on the part's surface. Searches the contact angle, spin and place
 * along the part inside the part's ranges with the arm, rebuilds the goal on the surface at the
 * angle found, and seats it: while palm skin is more than 1 mm inside, moves out and solves again.
 */
export function graspPlace(
  rig: FpRig,
  pose: FpPose,
  place: Rigid,
  ps: PartShape,
  S: Side,
  aim: ArmAim,
  opts: { search?: boolean } = {},
): GraspPlace {
  const g = ps.part.grip;
  const hd = handData(rig, S);
  // the palm's centre slides only where the whole palm is on the part
  const half = Math.min(
    (hd.hs.palmX[1] - hd.hs.palmX[0]) / 2,
    (ps.part.span[1] - ps.part.span[0]) / 2,
  );
  const slide: [number, number] = [
    ps.part.span[0] + half,
    ps.part.span[1] - half,
  ];
  const phi0 = mid2(g.contact),
    spin0 = mid2(g.spin),
    along0 = mid2(slide);
  const axW = qRot(place.q, ps.axis);
  const at0W = rApply(place, add(ps.part.frame.at, scl(ps.axis, along0)));
  const g0 = graspGoal(rig, place, ps, S, phi0, spin0, along0);
  const dW0 = qRot(place.q, contactDir(ps, phi0, S));
  for (const b of [...hd.hs.thumb, ...hd.hs.fingers.flat()])
    pose.angles[b] = { x: 0, y: 0, z: 0 };
  const first = solveArm(
    rig,
    pose,
    {
      ...g0,
      // spin first (about the palm normal through the palm point), then round the part, then slide
      turns: [
        {
          name: "spin",
          axis: dW0,
          pivot: g0.palm,
          range: (g.spin[1] - g.spin[0]) / 2,
        },
        {
          name: "round the part",
          axis: axW,
          pivot: at0W,
          range: (g.contact[1] - g.contact[0]) / 2,
        },
        {
          name: "slide along the part (mm)",
          axis: axW,
          pivot: at0W,
          range: ((slide[1] - slide[0]) / 2) * 1000,
          slide: true,
        },
      ],
    },
    aim,
  );
  // the angle and place found, read back from the turned goal (weapon space)
  const inv = rInv(place);
  const pal = rApply(inv, first.goal.palm);
  const rel = sub(pal, ps.part.frame.at);
  let along = Math.max(slide[0], Math.min(slide[1], dot(rel, ps.axis)));
  if (g.seat === "web") {
    // the index knuckle at the span's top: the contact point below it by the knuckle's offset across
    // the palm (the fingers square to the axis lay the palm's across line along it)
    const across = norm(cross([0, 0, 1], hd.fingerLocal));
    const off = Math.abs(dot(sub(hd.indexKnuckle, hd.contactLocal), across));
    along = Math.max(ps.part.span[0], ps.part.span[1] - off);
  }
  const toHand = dot([S === "L" ? 1 : -1, 0, 0], ps.side) >= 0 ? 1 : -1;
  const phi = Math.atan2(toHand * dot(rel, ps.side), -dot(rel, ps.up)) / DEG;
  // spin read back as the fingers' angle toward the muzzle
  const spin =
    Math.asin(
      Math.max(-1, Math.min(1, dot(qRot(first.goal.q, hd.fingerLocal), axW))),
    ) / DEG;
  // seat a goal at (phi, along) with the hand turned as `q`: while palm skin is more than 1 mm
  // inside, move out and solve again
  const seat = (q: HandGoal["q"], ph: number, al: number, extra0 = 0.001) => {
    const dd = contactDir(ps, ph, S);
    let extra = extra0,
      arm: ArmResult = first,
      rounds = 0;
    for (; rounds < 4; rounds++) {
      const r = surfaceAt(ps, dd, al);
      const at = add(ps.part.frame.at, scl(ps.axis, al));
      const goal: HandGoal = {
        ...first.goal,
        q,
        palm: rApply(place, add(at, scl(dd, r + hd.contactSkin + extra))),
        turns: [],
      };
      arm = solveArm(rig, pose, goal, aim);
      const palmV = g.thumb === "opposed" ? hd.palmHand : hd.palm;
      const P = fpSkinAt(rig, pose, palmV);
      let pen = 0;
      for (const v of palmV)
        pen = Math.max(
          pen,
          -ps.sdf(rApply(inv, [P[3 * v], P[3 * v + 1], P[3 * v + 2]])),
        );
      if (pen <= 0.001) break;
      extra += pen - 0.0005;
    }
    return { arm, offset: extra, rounds: rounds + 1 };
  };
  if (opts.search === false) {
    const s = seat(first.goal.q, phi, along);
    return { ...s, phi, spin, along, score: 0 };
  }
  // the arm's own choice and a grid over the part's contact and spin ranges, each seated and its
  // fingers closed; the best by the grip's numbers, the palm's miss and the forearm's turn off its
  // elbow target (a forearm that leaves the frame sideways turns far)
  const cands: { q: HandGoal["q"]; phi: number; spin: number }[] = [
    { q: first.goal.q, phi, spin },
  ];
  for (const ph of [g.contact[0], mid2(g.contact), g.contact[1]])
    for (const sp of [g.spin[0], mid2(g.spin), g.spin[1]])
      cands.push({
        q: graspGoal(rig, place, ps, S, ph, sp, along).q,
        phi: ph,
        spin: sp,
      });
  let best: (GraspPlace & { angles: FpPose["angles"]; at: V3[] }) | null = null;
  for (const c of cands) {
    let s = seat(c.q, c.phi, along);
    graspFingers(rig, pose, place, ps, S);
    let n = graspReport(rig, pose, ps, S);
    // skin still inside after the fingers closed (knuckle skin the fingers pull in): seat further out once
    if (n.skinMm > 1.8) {
      s = seat(c.q, c.phi, along, s.offset + n.skinMm / 1000 - 0.0012);
      graspFingers(rig, pose, place, ps, S);
      n = graspReport(rig, pose, ps, S);
    }
    const score =
      100 * (1 - n.share) +
      10 * Math.max(0, 8 - n.touching) +
      3 * Math.max(0, n.curlStep - 45) +
      20 * Math.max(0, n.skinMm - 2) +
      20 * Math.max(0, n.tipOverTop) +
      20 * Math.max(0, n.palmMm - 3, -n.palmMm) +
      30 * Math.max(0, s.arm.mm - 3) +
      2 * Math.max(0, n.normalDeg - 10) +
      s.arm.turned;
    if (!best || score < best.score)
      best = {
        ...s,
        phi: c.phi,
        spin: c.spin,
        along,
        score,
        angles: pose.angles.map((a) => ({ ...a })),
        at: pose.at.map((a) => [...a] as V3),
      };
  }
  pose.angles.splice(0, pose.angles.length, ...best!.angles);
  pose.at.splice(0, pose.at.length, ...best!.at);
  const { angles: _a, at: _t, ...out } = best!;
  return out;
}

// ------------------------------------------------------------------ steps 4 to 8: fingers and thumb

const LIM = FINGER_RANGES.finger.map((r) => r.x[1]);

export interface GraspFingers {
  /** Per finger (index .. little) the three flexions and the base spread, degrees. */
  flex: number[][];
  spread: number[];
  /** Capsule radius added by the skin check, per finger its largest over the three bones, mm. */
  extraMm: number[];
  thumb: { x: number; y: number; z: number }[];
  /** Joint steps backed off by the skin check, and the worst skin depth left, mm. */
  backed: number;
  skinMm: number;
}

/**
 * Steps 4 to 8 on one hand already placed: spread to the adducted neutral, close each finger on
 * capsules against the part (a grid, then the three flexions together), close again with thicker
 * capsules where the skinned mesh still enters, and lay the thumb along the near face ("side").
 */
export function graspFingers(
  rig: FpRig,
  pose: FpPose,
  place: Rigid,
  ps: PartShape,
  S: Side,
): GraspFingers {
  const sk = rig.sk;
  const hd = handData(rig, S);
  const { hs, rad } = hd;
  const inv = rInv(place);
  const keep = ps.part.keepOut ?? [];
  // the keep-out boxes as data: min x y z, max x y z per box
  const KB = new Float64Array(6 * keep.length);
  keep.forEach((bx, i) => KB.set([...bx.min, ...bx.max], 6 * i));
  const capGap = (P: { world: Rigid[] }, b: number, extra = 0) => {
    let m = Infinity;
    const L = sk.bones[b].length;
    const r = rad(b) + extra;
    for (const s of [0.15, 0.4, 0.65, 0.9, 1]) {
      const q = rApply(inv, rApply(P.world[b], [0, s * L, 0]));
      m = Math.min(m, ps.sdf(q) - r);
      for (const bx of keep) m = Math.min(m, -boxDepth(q, bx) - r);
    }
    return m;
  };
  const seg = (P: { world: Rigid[] }, b: number): [V3, V3] => [
    P.world[b].t,
    rApply(P.world[b], [0, sk.bones[b].length, 0]),
  ];
  // the packed kernel: the same expressions on packed frames and scalars (FP_REFERENCE.full runs the
  // tuple forms above, the reference the differential test compares against)
  const packed = !FP_REFERENCE.full;
  const sdf3 = sdfOf(ps);
  const [i0, i1, i2, i3] = inv.q,
    [it0, it1, it2] = inv.t;
  const PK = packedOut();
  const nb = sk.bones.length;
  const LEN = new Float64Array(nb),
    RAD = new Float64Array(nb);
  for (let b = 0; b < nb; b++) LEN[b] = sk.bones[b].length;
  for (const b of [...hs.thumb, ...hs.fingers.flat()]) RAD[b] = rad(b);
  const SAMPLES = [0.15, 0.4, 0.65, 0.9, 1];
  const [a0, a1, a2] = ps.part.frame.at;
  /** capGap on packed frames. */
  const capGapP = (W: Float64Array, b: number, extra = 0) => {
    let m = Infinity;
    const L = LEN[b];
    const r = RAD[b] + extra;
    const o = 7 * b;
    for (let k = 0; k < 5; k++) {
      rotAddS(
        W[o],
        W[o + 1],
        W[o + 2],
        W[o + 3],
        0,
        SAMPLES[k] * L,
        0,
        W[o + 4],
        W[o + 5],
        W[o + 6],
      );
      rotAddS(i0, i1, i2, i3, PK[4], PK[5], PK[6], it0, it1, it2);
      const qx = PK[4],
        qy = PK[5],
        qz = PK[6];
      m = Math.min(m, sdf3(qx, qy, qz) - r);
      for (let o = 0; o < KB.length; o += 6) {
        // boxDepth on the packed box (min x y z, max x y z)
        let bd = Infinity;
        bd = Math.min(bd, qx - KB[o], KB[o + 3] - qx);
        bd = Math.min(bd, qy - KB[o + 1], KB[o + 4] - qy);
        bd = Math.min(bd, qz - KB[o + 2], KB[o + 5] - qz);
        m = Math.min(m, -bd - r);
      }
    }
    return m;
  };
  /**
   * segDist of two bones' segments on packed frames, when it can be under `near` metres; Infinity
   * when the segments' bounding spheres are surely farther apart than that (callers only use the
   * distance below it).
   */
  const segGapP = (W: Float64Array, b: number, c: number, near: number) => {
    const o = 7 * b,
      p = 7 * c;
    rotAddS(
      W[o],
      W[o + 1],
      W[o + 2],
      W[o + 3],
      0,
      LEN[b],
      0,
      W[o + 4],
      W[o + 5],
      W[o + 6],
    );
    const b0 = PK[4],
      b1 = PK[5],
      b2 = PK[6];
    rotAddS(
      W[p],
      W[p + 1],
      W[p + 2],
      W[p + 3],
      0,
      LEN[c],
      0,
      W[p + 4],
      W[p + 5],
      W[p + 6],
    );
    const a0 = W[o + 4],
      a1 = W[o + 5],
      a2 = W[o + 6],
      c0 = W[p + 4],
      c1 = W[p + 5],
      c2 = W[p + 6];
    const mx = (a0 + b0 - c0 - PK[4]) / 2,
      my = (a1 + b1 - c1 - PK[5]) / 2,
      mz = (a2 + b2 - c2 - PK[6]) / 2;
    const reach = (LEN[b] + LEN[c]) / 2 + near;
    if (mx * mx + my * my + mz * mz > reach * reach * (1 + 1e-6) + 1e-12)
      return Infinity;
    return segDistS(a0, a1, a2, b0, b1, b2, c0, c1, c2, PK[4], PK[5], PK[6]);
  };
  for (const b of [...hs.thumb, ...hs.fingers.flat()])
    pose.angles[b] = { x: 0, y: 0, z: 0 };
  // per finger: extra capsule radius the skin check found needed (metres)
  const extra = new Map<number, number>();
  const sumOf = (f: number) =>
    hs.fingers[f].reduce((t, b) => t + pose.angles[b].x, 0);
  const forward = ps.part.grip.index === "forward";
  const wrapF = ps.part.grip.fingers ?? [0, 1, 2, 3];
  // each finger's base spread: the adducted neutral, opened where neighbours' capsules overlap
  const zs = hd.neutral.slice();
  const others = (f: number) =>
    wrapF.filter((h) => h !== f).flatMap((h) => hs.fingers[h]);
  const nbs = (f: number) =>
    [f - 1, f + 1]
      .filter((h) => wrapF.includes(h) && !(forward && h === 0))
      .map(sumOf);
  // one packed base per call: packed from fpBase once, then the hand's bones (the only angles this
  // function changes) posed again in place before each search (fpForwardPacked: the same bits)
  const handBones = [...hs.thumb, ...hs.fingers.flat()];
  let hpk: FpPacked | null = null;
  const syncPk = (): FpPacked => {
    if (!hpk) hpk = fpPack(rig, pose, fpBase(rig, pose));
    else fpForwardPacked(rig, pose, hpk, handBones);
    return hpk;
  };
  // the native grip cost (rig/grip.rs): one input array per search, built here; null runs the
  // TypeScript (no kernel, no part data, or a chain the kernel does not pose)
  const KN = packed ? kernels() : null;
  const kd = ps.kernel;
  const kernelS = (
    chain: readonly number[],
    mode: 0 | 1,
    oth: readonly number[],
    pk: FpPacked,
    extraOf: (b: number) => number,
    dir: V3,
  ): Float64Array | null => {
    if (!KN || !kd || chain.length !== 3) return null;
    const cc = chain.map((b) => chainConsts(sk, b));
    if (
      cc.some((c) => !c) ||
      sk.bones[chain[1]].parent !== chain[0] ||
      sk.bones[chain[2]].parent !== chain[1]
    )
      return null;
    const ne = kd.E.length / 7,
      nc = kd.caps ? kd.caps.length / 8 : 0,
      nk = KB.length / 6,
      nd = oth.length;
    const S = new Float64Array(95 + 7 * ne + 8 * nc + 6 * nk + 9 * nd);
    S[19] = mode;
    S[20] = ne;
    S[21] = nc;
    S[22] = nk;
    S[23] = nd;
    S.set([...inv.q, ...inv.t], 24);
    S.set(kd.frame, 31);
    S.set([...ps.part.frame.at, ...ps.up, ps.top], 45);
    const pp = 7 * sk.bones[chain[0]].parent;
    S.set(pk.raw.subarray(pp, pp + 7), 52);
    S.set(pk.d.subarray(3 * chain[0], 3 * chain[0] + 3), 59);
    S.set(dir, 62);
    chain.forEach((b, k) =>
      S.set(
        [...cc[k]!.q, ...cc[k]!.t, LEN[b], RAD[b], extraOf(b)],
        65 + 10 * k,
      ),
    );
    let o = 95;
    S.set(kd.E, o);
    o += 7 * ne;
    if (kd.caps) S.set(kd.caps, o);
    o += 8 * nc;
    S.set(KB, o);
    o += 6 * nk;
    for (const b of oth) {
      S.set(pk.world.subarray(7 * b, 7 * b + 7), o);
      S[o + 7] = LEN[b];
      S[o + 8] = RAD[b];
      o += 9;
    }
    return S;
  };
  /** The sines and cosines of a bone's half angles into S (forwardPackedList's expressions). */
  const trigInto = (
    S: Float64Array,
    k: number,
    x: number,
    y: number,
    z: number,
  ) => {
    const xa = x * DEG,
      ya = y * DEG,
      za = z * DEG;
    const o = 1 + 6 * k;
    S[o] = Math.sin(xa / 2);
    S[o + 1] = Math.cos(xa / 2);
    S[o + 2] = Math.sin(ya / 2);
    S[o + 3] = Math.cos(ya / 2);
    S[o + 4] = Math.sin(za / 2);
    S[o + 5] = Math.cos(za / 2);
  };
  // nb: neighbours' total curl to stay within 40 degrees of (a wrap reads as one fist)
  const closeFinger = (f: number, done: number[], nb: number[] = []) => {
    const ch = hs.fingers[f];
    pose.angles[ch[0]] = { x: 0, y: 0, z: zs[f] };
    // only this finger's bones move in the search: the rest of the skeleton is posed once
    // (the reference path; the packed path keeps one packed base per call, synced below)
    const base = packed ? null : fpBase(rig, pose);
    const set = (a: number[]) =>
      ch.forEach((b, k) => (pose.angles[b] = { ...pose.angles[b], x: a[k] }));
    const evalA = (a: number[]) => {
      set(a);
      const P = fpForwardMoved(rig, pose, base!, ch);
      const gaps = ch.map((b) => capGap(P, b, extra.get(b) ?? 0));
      // overlap with the fingers already closed
      let over = 0;
      for (const b of ch) {
        const [p0, p1] = seg(P, b);
        for (const o of done) {
          const [q0, q1] = seg(P, o);
          over = Math.max(over, rad(b) + rad(o) - segDist(p0, p1, q0, q1));
        }
      }
      // the fingertip stays under the part's top plane (a wrap grip)
      const tip = sub(
        rApply(inv, rApply(P.world[ch[2]], [0, sk.bones[ch[2]].length, 0])),
        ps.part.frame.at,
      );
      const above = dot(tip, ps.up) + rad(ch[2]) - ps.top;
      return { gaps, over: Math.max(over, above) };
    };
    // the packed form of evalA and its cost's gap terms: the chain's angles set in place
    let pk: FpPacked | null = null;
    if (packed) {
      for (const b of ch) pose.angles[b] = { ...pose.angles[b] };
      pk = syncPk();
    }
    const c2 = ch[2];
    const KS = pk
      ? kernelS(ch, 0, done, pk, (b) => extra.get(b) ?? 0, [0, 0, 0])
      : null;
    if (KS)
      for (let k = 0; k < 3; k++) {
        const A = pose.angles[ch[k]];
        trigInto(KS, k, 0, A.y, A.z);
      }
    const costGaps = (t: number[]): number => {
      for (let k = 0; k < 3; k++) pose.angles[ch[k]].x = t[k];
      if (KS) {
        for (let k = 0; k < 3; k++) {
          const xa = t[k] * DEG;
          KS[1 + 6 * k] = Math.sin(xa / 2);
          KS[2 + 6 * k] = Math.cos(xa / 2);
        }
        const c = KN!.gripCost(KS);
        COV[0] = KS[0];
        return c;
      }
      fpForwardPacked(rig, pose, pk!, ch);
      const W = pk!.world;
      let c = 0;
      for (let k = 0; k < 3; k++) {
        const mm = capGapP(W, ch[k], extra.get(ch[k]) ?? 0) * 1000;
        c += mm > 0 ? mm * mm * (k === 2 ? 1.5 : 1) : 60 * mm * mm;
      }
      let over = 0;
      for (let k = 0; k < 3; k++) {
        const b = ch[k];
        for (const o of done)
          over = Math.max(
            over,
            RAD[b] + RAD[o] - segGapP(W, b, o, RAD[b] + RAD[o]),
          );
      }
      const o = 7 * c2;
      rotAddS(
        W[o],
        W[o + 1],
        W[o + 2],
        W[o + 3],
        0,
        LEN[c2],
        0,
        W[o + 4],
        W[o + 5],
        W[o + 6],
      );
      rotAddS(i0, i1, i2, i3, PK[4], PK[5], PK[6], it0, it1, it2);
      const above =
        (PK[4] - a0) * ps.up[0] +
        (PK[5] - a1) * ps.up[1] +
        (PK[6] - a2) * ps.up[2] +
        RAD[c2] -
        ps.top;
      COV[0] = Math.max(over, above);
      return c;
    };
    const cost = (t: number[]) => {
      let c = 0,
        eover: number;
      if (packed) {
        c = costGaps(t);
        eover = COV[0];
      } else {
        const e = evalA(t);
        e.gaps.forEach((q, k) => {
          const mm = q * 1000;
          c += mm > 0 ? mm * mm * (k === 2 ? 1.5 : 1) : 60 * mm * mm;
        });
        eover = e.over;
      }
      const ov = Math.max(0, eover * 1000);
      // over the top plane: a linear term as well, so a tenth of a millimetre still counts
      c += 60 * ov * ov + 100 * ov;
      const tie = Math.max(0, t[1] / 3 - t[2], t[2] - (t[1] * 0.9 + 15));
      // a curl, not a flat finger standing on its base joint: the middle joint follows the base
      const flat = Math.max(0, 0.7 * t[0] - t[1]);
      const sum = t[0] + t[1] + t[2];
      let bal = 0;
      for (const n of nb) bal += Math.max(0, Math.abs(sum - n) - 40) ** 2;
      // "index forward": the index lies along the side, straight
      if (forward && f === 0) return c + 4 * tie * tie + 2 * sum * sum;
      return c + 4 * tie * tie + 0.05 * flat * flat + 0.5 * bal;
    };
    // a grid over base and middle (end at a third, two thirds and the full tie of the middle), so
    // the curl is chosen as a whole instead of base first
    let a = [0, 0, 0],
      best = cost(a);
    for (let b0 = 0; b0 <= LIM[0]; b0 += 6)
      for (let b1 = 0; b1 <= LIM[1]; b1 += 6)
        for (const s of [1 / 3, 2 / 3, 0.9]) {
          const t = [
            b0,
            b1,
            Math.min(LIM[2], Math.max(b1 / 3, s * b1 + (s === 0.9 ? 10 : 0))),
          ];
          const c = cost(t);
          if (c < best) ((best = c), (a = t));
        }
    for (let step = 8; step >= 0.5; step /= 2) {
      let moved = true;
      while (moved) {
        moved = false;
        for (let k = 0; k < 3; k++)
          for (const s of [-1, 1]) {
            const t = [...a];
            t[k] = Math.max(0, Math.min(LIM[k], t[k] + s * step));
            // the end joint stays inside its tie with the middle joint (a hard bound, not a cost)
            t[2] = Math.min(LIM[2], t[1] * 0.9 + 15, Math.max(t[1] / 3, t[2]));
            const c = cost(t);
            if (c < best - 1e-9) ((best = c), (a = t), (moved = true));
          }
      }
    }
    set(a);
  };
  wrapF.forEach((f, i) =>
    closeFinger(
      f,
      wrapF.slice(0, i).flatMap((h) => hs.fingers[h]),
    ),
  );
  // balance: each finger closed again against its neighbours' curl (twice)
  for (let pass = 0; pass < 2; pass++)
    for (const f of wrapF) {
      if (forward && f === 0) continue;
      closeFinger(f, others(f), nbs(f));
    }
  // finger-to-finger capsules: a finger overlapping its neighbour toward the index opens away from
  // it, 1 degree at a time, at most 4 (method step 4), and closes again
  const away = Math.sign(hd.neutral[3] - hd.neutral[0]) || 1;
  const overlapOf = (f: number, h: number) => {
    const P = fpForward(rig, pose);
    let o = 0;
    for (const b of hs.fingers[f])
      for (const q of hs.fingers[h]) {
        const [a0, a1] = seg(P, b),
          [b0, b1] = seg(P, q);
        o = Math.max(o, rad(b) + rad(q) - segDist(a0, a1, b0, b1));
      }
    return o;
  };
  const opened = [0, 0, 0, 0];
  for (let i = 1; i < wrapF.length; i++) {
    const f = wrapF[i];
    while (overlapOf(wrapF[i - 1], f) > 0.0005 && opened[f] < 4) {
      opened[f] += 1;
      zs[f] += away;
      closeFinger(f, others(f), nbs(f));
    }
  }
  // thumb along the near face: pad on the surface, pointing toward the muzzle, clear of the index
  const th = hs.thumb;
  // "side": along the part toward the muzzle; "opposed": round the far side toward the section's up
  const thumbDir = ps.part.grip.thumb === "opposed" ? ps.up : ps.axis;
  const TR = FINGER_RANGES.thumb;
  const lo5 = [TR[0].x[0], TR[0].y[0], TR[0].z[0], TR[1].x[0], TR[2].x[0]],
    hi5 = [TR[0].x[1], TR[0].y[1], TR[0].z[1], TR[1].x[1], TR[2].x[1]];
  // only the thumb's bones move in the search: the rest of the skeleton is posed once
  const thumbBase = packed ? null : fpBase(rig, pose);
  const evalT = (t: number[]) => {
    pose.angles[th[0]] = { x: t[0], y: t[1], z: t[2] };
    pose.angles[th[1]] = { x: t[3], y: 0, z: 0 };
    pose.angles[th[2]] = { x: t[4], y: 0, z: 0 };
    const P = fpForwardMoved(rig, pose, thumbBase!, th);
    let c = 0;
    th.forEach((b, k) => {
      const q = capGap(P, b) * 1000;
      c += q > 0 ? q * q * [0.2, 0.6, 1][k] : 60 * q * q;
    });
    const dir = qRot(inv.q, qRot(P.world[th[2]].q, [0, 1, 0]));
    c += 600 * (1 - dot(dir, thumbDir)) ** 2;
    const [t0, t1] = seg(P, th[2]);
    for (const b of hs.fingers[0]) {
      const [i0, i1] = seg(P, b);
      const di = segDist(t0, t1, i0, i1) - rad(th[2]) - rad(b);
      if (di < 0) c += 60 * (di * 1000) ** 2;
    }
    return c;
  };
  const W8 = [0.2, 0.6, 1];
  let tpk: FpPacked | null = null;
  if (packed) {
    for (const b of th) pose.angles[b] = { x: 0, y: 0, z: 0 };
    tpk = syncPk();
  }
  const TS = tpk ? kernelS(th, 1, hs.fingers[0], tpk, () => 0, thumbDir) : null;
  const [td0, td1, td2] = thumbDir;
  const evalTP = (t: number[]) => {
    const A0 = pose.angles[th[0]],
      A1 = pose.angles[th[1]],
      A2 = pose.angles[th[2]];
    A0.x = t[0];
    A0.y = t[1];
    A0.z = t[2];
    A1.x = t[3];
    A1.y = 0;
    A1.z = 0;
    A2.x = t[4];
    A2.y = 0;
    A2.z = 0;
    if (TS) {
      trigInto(TS, 0, A0.x, A0.y, A0.z);
      trigInto(TS, 1, A1.x, A1.y, A1.z);
      trigInto(TS, 2, A2.x, A2.y, A2.z);
      return KN!.gripCost(TS);
    }
    fpForwardPacked(rig, pose, tpk!, th);
    const W = tpk!.world;
    let c = 0;
    for (let k = 0; k < 3; k++) {
      const q = capGapP(W, th[k]) * 1000;
      c += q > 0 ? q * q * W8[k] : 60 * q * q;
    }
    const o = 7 * th[2];
    rotS(W[o], W[o + 1], W[o + 2], W[o + 3], 0, 1, 0);
    rotS(i0, i1, i2, i3, PK[4], PK[5], PK[6]);
    c += 600 * (1 - (PK[4] * td0 + PK[5] * td1 + PK[6] * td2)) ** 2;
    for (const b of hs.fingers[0]) {
      const di =
        segGapP(W, th[2], b, RAD[th[2]] + RAD[b]) - RAD[th[2]] - RAD[b];
      if (di < 0) c += 60 * (di * 1000) ** 2;
    }
    return c;
  };
  let tb = Infinity,
    ta: number[] = [0, 0, 0, 0, 0];
  for (let x = -15; x <= 45; x += 10)
    for (let y = -45; y <= 45; y += 15)
      for (let z = -35; z <= 35; z += 10)
        for (const t2 of [0, 20, 40])
          for (const t3 of [0, 20, 40]) {
            const c = (packed ? evalTP : evalT)([x, y, z, t2, t3]);
            if (c < tb) ((tb = c), (ta = [x, y, z, t2, t3]));
          }
  for (let step = 5; step >= 0.6; step /= 2)
    for (let k = 0; k < 5; k++)
      for (const s of [-1, 1]) {
        const t = [...ta];
        t[k] = Math.max(lo5[k], Math.min(hi5[k], t[k] + s * step));
        const c = (packed ? evalTP : evalT)(t);
        if (c < tb) ((tb = c), (ta = t));
      }
  (packed ? evalTP : evalT)(ta);
  // step 7: the skinned mesh. A finger whose skin enters more than 1.5 mm closes again with a
  // thicker capsule (keeps its curl); what is left (the thumb) backs its worst joint off
  const fingerBones = new Set([...wrapF.flatMap((f) => hs.fingers[f]), ...th]);
  const lead = (v: number) => {
    let b = -1,
      s = 0;
    for (let q = 0; q < INFLUENCES; q++)
      if (rig.w.shares[v * INFLUENCES + q] > s)
        ((s = rig.w.shares[v * INFLUENCES + q]),
          (b = rig.w.joints[v * INFLUENCES + q]));
    return b;
  };
  const vset = new Set(hd.verts);
  const tris: number[] = [];
  const T = rig.mesh.triangles;
  for (let t = 0; t < rig.armsT; t++)
    if (vset.has(T[3 * t]) && vset.has(T[3 * t + 1]) && vset.has(T[3 * t + 2]))
      tris.push(t);
  const fingerOf = new Map<number, number>();
  for (const f of wrapF) hs.fingers[f].forEach((b) => fingerOf.set(b, f));
  for (let round = 0; round < 4; round++) {
    const P = fpSkinAt(rig, pose, hd.verts);
    // the deepest skin per finger bone (the bone that leads the vertex)
    const deep = new Map<number, number>();
    const note = (b: number, d: number) => {
      if (fingerOf.has(b)) deep.set(b, Math.max(deep.get(b) ?? 0, d));
    };
    for (const v of hd.verts)
      note(
        lead(v),
        -ps.sdf(rApply(inv, [P[3 * v], P[3 * v + 1], P[3 * v + 2]])),
      );
    for (const t of tris) {
      const c = scl(
        add(
          add(
            [P[3 * T[3 * t]], P[3 * T[3 * t] + 1], P[3 * T[3 * t] + 2]],
            [
              P[3 * T[3 * t + 1]],
              P[3 * T[3 * t + 1] + 1],
              P[3 * T[3 * t + 1] + 2],
            ],
          ),
          [
            P[3 * T[3 * t + 2]],
            P[3 * T[3 * t + 2] + 1],
            P[3 * T[3 * t + 2] + 2],
          ],
        ),
        1 / 3,
      );
      note(lead(T[3 * t]), -ps.sdf(rApply(inv, c)));
    }
    const redo = new Set<number>();
    for (const [b, d] of deep)
      if (d > 0.0015) {
        extra.set(b, Math.min(0.004, (extra.get(b) ?? 0) + d - 0.0012));
        redo.add(fingerOf.get(b)!);
      }
    if (!redo.size) break;
    for (const f of redo) closeFinger(f, others(f), nbs(f));
  }
  let backed = 0,
    worst = 0;
  for (let it = 0; it < 80; it++) {
    const P = fpSkinAt(rig, pose, hd.verts);
    const pt = (v: number): V3 =>
      rApply(inv, [P[3 * v], P[3 * v + 1], P[3 * v + 2]]);
    worst = 0;
    let wb = -1;
    for (const v of hd.verts) {
      const dpt = -ps.sdf(pt(v));
      if (dpt > worst) ((worst = dpt), (wb = lead(v)));
    }
    for (const t of tris) {
      const a = pt(T[3 * t]),
        b = pt(T[3 * t + 1]),
        c = pt(T[3 * t + 2]);
      const dpt = -ps.sdf(scl(add(add(a, b), c), 1 / 3));
      if (dpt > worst) ((worst = dpt), (wb = lead(T[3 * t])));
    }
    if (worst <= 0.0015 || wb < 0 || !fingerBones.has(wb)) break;
    // the joint to open: the bone itself, or its parent when it is already straight
    let j = wb;
    while (fingerBones.has(j) && pose.angles[j].x <= 0) j = sk.bones[j].parent;
    if (!fingerBones.has(j)) break;
    pose.angles[j] = {
      ...pose.angles[j],
      x: Math.max(0, pose.angles[j].x - 1),
    };
    // keep the end joint inside its tie with the middle joint
    for (const ch of hs.fingers) {
      const m = pose.angles[ch[1]].x,
        e = pose.angles[ch[2]].x;
      if (e < m / 3) pose.angles[ch[2]] = { ...pose.angles[ch[2]], x: m / 3 };
      if (e > m * 0.9 + 15)
        pose.angles[ch[2]] = { ...pose.angles[ch[2]], x: m * 0.9 + 15 };
    }
    backed++;
  }
  return {
    flex: hs.fingers.map((ch) => ch.map((b) => pose.angles[b].x)),
    extraMm: hs.fingers.map(
      (ch) => Math.max(...ch.map((b) => extra.get(b) ?? 0)) * 1000,
    ),
    spread: zs,
    thumb: th.map((b) => ({ ...pose.angles[b] })),
    backed,
    skinMm: worst * 1000,
  };
}

// ------------------------------------------------------------------ the numbers

export interface GraspNumbers {
  /** The contact point's skin (distal palm) to the part's surface, mm (negative inside); the palm centre's. */
  palmMm: number;
  palmCentreMm: number;
  /** Palm normal against the surface normal there, degrees. */
  normalDeg: number;
  /** Capsule gap per phalanx (index .. little, base, middle, end), mm. */
  gaps: number[][];
  /** Phalanges with a gap from -1.5 to 4 mm (little finger to 8) and their share of the finger length. */
  touching: number;
  /** Phalanges touching per finger (index .. little). */
  perFinger: number[];
  share: number;
  /** Deepest skin of the hand inside the part (vertices and triangle centres), mm. */
  skinMm: number;
  /** Highest fingertip (top of its capsule) against the part's top plane, mm. */
  tipOverTop: number;
  /** Fingers whose end joint is outside [middle / 3, 0.9 * middle + 15]. */
  tieOff: string[];
  /** Base spread off the adducted neutral per finger, and the largest neighbour difference, degrees. */
  spread: number[];
  spreadStep: number;
  /** Largest difference of neighbours' total curl, degrees. */
  curlStep: number;
  /** Deepest finger capsule in another finger's capsule, mm. */
  fingerInFinger: number;
  flex: number[][];
  /** The wrapping fingers (0 index .. 3 little) the numbers count. */
  fingers: number[];
  /** Firing hand: the middle base phalanx's capsule to the trigger guard, mm. */
  guardMm?: number;
  /** The thumb's end bone against the part's axis toward the muzzle, degrees, and its pad's gap, mm. */
  thumbDeg: number;
  thumbGap: number;
  reply: string;
}

/** The section 4 numbers of one hand on one part. */
export function graspReport(
  rig: FpRig,
  pose: FpPose,
  ps: PartShape,
  S: Side,
): GraspNumbers {
  const sk = rig.sk;
  const hd = handData(rig, S);
  const { hs, rad } = hd;
  const P = fpForward(rig, pose);
  const place = P.world[rig.roots.weapon];
  const inv = rInv(place);
  const g = (q: V3) => rApply(inv, q);
  const contactMax = (f: number) => (f === 3 ? 0.008 : 0.004);
  const wrapF = ps.part.grip.fingers ?? [0, 1, 2, 3];
  const gaps: number[][] = [];
  const perFinger = [0, 0, 0, 0];
  let touching = 0,
    inLen = 0,
    allLen = 0,
    tipOver = -Infinity;
  hs.fingers.forEach((ch, f) => {
    gaps.push(
      ch.map((b) => {
        let m = Infinity;
        for (const s of [0.15, 0.4, 0.65, 0.9, 1])
          m = Math.min(
            m,
            ps.sdf(g(rApply(P.world[b], [0, s * sk.bones[b].length, 0]))) -
              rad(b),
          );
        const L = sk.bones[b].length;
        if (!wrapF.includes(f)) return m * 1000;
        allLen += L;
        if (m >= -0.0015 && m <= contactMax(f)) {
          touching += 1;
          inLen += L;
          perFinger[f] += 1;
        }
        return m * 1000;
      }),
    );
    const tip = sub(
      g(rApply(P.world[ch[2]], [0, sk.bones[ch[2]].length, 0])),
      ps.part.frame.at,
    );
    if (wrapF.includes(f))
      tipOver = Math.max(
        tipOver,
        (dot(tip, ps.up) + rad(ch[2]) - ps.top) * 1000,
      );
  });
  const Hw = P.world[hs.hand];
  const n = qRot(Hw.q, [0, 0, 1]);
  const skinPt = g(add(rApply(Hw, hd.contactLocal), scl(n, hd.contactSkin)));
  const palmMm = ps.sdf(skinPt) * 1000;
  const palmCentreMm =
    ps.sdf(g(add(rApply(Hw, hd.palmLocal), scl(n, hd.palmSkin)))) * 1000;
  const e = 1e-4;
  const grad = norm([
    ps.sdf(add(skinPt, [e, 0, 0])) - ps.sdf(add(skinPt, [-e, 0, 0])),
    ps.sdf(add(skinPt, [0, e, 0])) - ps.sdf(add(skinPt, [0, -e, 0])),
    ps.sdf(add(skinPt, [0, 0, e])) - ps.sdf(add(skinPt, [0, 0, -e])),
  ]);
  const nW = qRot(inv.q, n);
  const normalDeg = Math.acos(Math.max(-1, Math.min(1, -dot(nW, grad)))) / DEG;
  const Sk = fpSkinAt(rig, pose, hd.verts);
  const pt = (v: number): V3 => g([Sk[3 * v], Sk[3 * v + 1], Sk[3 * v + 2]]);
  let skin = 0;
  const vset = new Set(hd.verts);
  for (const v of hd.verts) skin = Math.max(skin, -ps.sdf(pt(v)));
  const T = rig.mesh.triangles;
  for (let t = 0; t < rig.armsT; t++)
    if (vset.has(T[3 * t]) && vset.has(T[3 * t + 1]) && vset.has(T[3 * t + 2]))
      skin = Math.max(
        skin,
        -ps.sdf(
          scl(
            add(add(pt(T[3 * t]), pt(T[3 * t + 1])), pt(T[3 * t + 2])),
            1 / 3,
          ),
        ),
      );
  const names = ["index", "middle", "ring", "little"];
  const flex = hs.fingers.map((ch) => ch.map((b) => pose.angles[b].x));
  const tieOff = names.filter((_, f) => {
    if (!wrapF.includes(f)) return false;
    const [, m, en] = flex[f];
    return en < m / 3 - 0.5 || en > 0.9 * m + 15 + 0.5;
  });
  const spread = hs.fingers.map(
    (ch, f) => pose.angles[ch[0]].z - hd.neutral[f],
  );
  // neighbours among the wrapping fingers
  const pairs = wrapF.slice(1).map((f, i) => [wrapF[i], f]);
  const spreadStep = Math.max(
    0,
    ...pairs.map(([a, b]) => Math.abs(spread[a] - spread[b])),
  );
  const curl = flex.map((a) => a[0] + a[1] + a[2]);
  const curlStep = Math.max(
    0,
    ...pairs.map(([a, b]) => Math.abs(curl[a] - curl[b])),
  );
  let fif = 0;
  const segOf = (b: number): [V3, V3] => [
    P.world[b].t,
    rApply(P.world[b], [0, sk.bones[b].length, 0]),
  ];
  for (const f of wrapF)
    for (const h of wrapF.filter((x) => x > f))
      for (const b of hs.fingers[f])
        for (const o of hs.fingers[h]) {
          const [a0, a1] = segOf(b),
            [b0, b1] = segOf(o);
          fif = Math.max(
            fif,
            (rad(b) + rad(o) - segDist(a0, a1, b0, b1)) * 1000,
          );
        }
  const share = inLen / allLen;
  const t3 = hs.thumb[2];
  const thumbDeg =
    Math.acos(
      Math.max(
        -1,
        Math.min(1, dot(qRot(inv.q, qRot(P.world[t3].q, [0, 1, 0])), ps.axis)),
      ),
    ) / DEG;
  let thumbGap = Infinity;
  for (const s of [0.4, 0.7, 1])
    thumbGap = Math.min(
      thumbGap,
      ps.sdf(g(rApply(P.world[t3], [0, s * sk.bones[t3].length, 0]))) - rad(t3),
    );
  thumbGap *= 1000;
  // the firing hand: the middle base phalanx's capsule under the trigger guard, mm: the box distance in
  // the weapon's side view (y, z), as the phalanx lies on the grip's side and the guard is narrower
  let guardMm: number | undefined;
  const tg = ps.part.triggerGuard;
  if (tg) {
    const b = hs.fingers[1][0];
    guardMm = Infinity;
    for (const s of [0.2, 0.4, 0.6, 0.8, 1]) {
      const q = g(rApply(P.world[b], [0, s * sk.bones[b].length, 0]));
      const d = Math.hypot(
        ...[1, 2].map((k) => Math.max(0, tg.min[k] - q[k], q[k] - tg.max[k])),
      );
      guardMm = Math.min(guardMm, (d - rad(b)) * 1000);
    }
  }
  const f1 = (x: number) => x.toFixed(1);
  const reply =
    `${S} hand on the ${ps.part.name}: distal palm skin ${f1(palmMm)} mm off the surface (palm centre ${f1(palmCentreMm)}), normal ${normalDeg.toFixed(0)} deg off; ` +
    `${touching} of ${3 * wrapF.length} phalanges touch (${(share * 100).toFixed(0)} % of finger length); skin ${f1(skin * 1000)} mm inside; ` +
    `highest fingertip ${f1(tipOver)} mm against the top plane; end joint tie ${tieOff.length ? `off on ${tieOff.join(", ")}` : "holds"}; ` +
    `spread off neutral ${spread.map((x) => x.toFixed(0)).join("/")} deg; neighbours' curl differ up to ${curlStep.toFixed(0)} deg; finger in finger ${f1(Math.max(0, fif))} mm; thumb ${thumbDeg.toFixed(0)} deg off the axis, pad ${f1(thumbGap)} mm off${guardMm !== undefined ? `; middle base phalanx ${f1(guardMm)} mm under the trigger guard` : ""}`;
  return {
    palmMm,
    palmCentreMm,
    normalDeg,
    gaps,
    touching,
    perFinger,
    fingers: wrapF,
    ...(guardMm !== undefined ? { guardMm } : {}),
    share,
    skinMm: skin * 1000,
    tipOverTop: tipOver,
    tieOff,
    spread,
    spreadStep,
    curlStep,
    fingerInFinger: Math.max(0, fif),
    flex,
    thumbDeg,
    thumbGap,
    reply,
  };
}

/** The part of a weapon by name, with its section resolved against the weapon's body. */
export function gunPart(rig: FpRig, name: GripPartName): PartShape | null {
  const p = rig.gun.frames.parts?.find((x) => x.name === name);
  if (!p) return null;
  // the magazine and the bolt are their own meshes (weapon space at rest)
  const mesh =
    name === "magazine"
      ? (rig.gun.magazine ?? rig.gun.body)
      : name === "bolt"
        ? (rig.gun.bolt ?? rig.gun.body)
        : rig.gun.body;
  return partShape(p, mesh);
}

/** One hand's bone capsules in weapon space (hand bone at the palm's thickness), for a hand over a hand. */
export function handCapsules(
  rig: FpRig,
  pose: FpPose,
  S: Side,
): { a: V3; b: V3; r: number }[] {
  const hd = handData(rig, S);
  const { hs, rad } = hd;
  const P = fpForward(rig, pose);
  const inv = rInv(P.world[rig.roots.weapon]);
  const cap = (b: number, r: number) => ({
    a: rApply(inv, P.world[b].t),
    b: rApply(inv, rApply(P.world[b], [0, rig.sk.bones[b].length, 0])),
    r,
  });
  return [
    cap(hs.hand, hd.palmSkin * 0.8),
    ...[...hs.thumb, ...hs.fingers.flat()].map((b) => cap(b, rad(b))),
  ];
}

/**
 * A part joined with the other hand's capsules (a pistol's second hand closing over the firing
 * hand): the signed distance is the least of the part's and the capsules'. `handSdf` is the
 * capsules' alone (the support phalanges on the firing hand, and hand in hand).
 */
export function partWithHand(
  ps: PartShape,
  caps: { a: V3; b: V3; r: number }[],
): PartShape & { handSdf: (q: V3) => number } {
  // the capsules as data: per capsule a, ab = b - a, dot(ab, ab), r
  const nc = caps.length;
  const C = new Float64Array(8 * nc);
  caps.forEach((c, i) => {
    const ab = sub(c.b, c.a);
    C.set(
      [c.a[0], c.a[1], c.a[2], ab[0], ab[1], ab[2], dot(ab, ab), c.r],
      8 * i,
    );
  });
  const DX = new Float64Array(3 * nc),
    AP = new Float64Array(nc);
  /**
   * Distance from the point to each capsule's segment less its radius, least over the capsules: square roots pick the candidates (within 1e-9 m
   * of the least, far wider than either form's rounding), hypot is taken for those only, so the
   * least is the same bits as taking hypot of each.
   */
  const handSdf3 = (x: number, y: number, z: number) => {
    let best = Infinity,
      bad = false;
    for (let i = 0, o = 0; i < nc; i++, o += 8) {
      const a0 = C[o],
        a1 = C[o + 1],
        a2 = C[o + 2],
        b0 = C[o + 3],
        b1 = C[o + 4],
        b2 = C[o + 5];
      const t = Math.max(
        0,
        Math.min(1, ((x - a0) * b0 + (y - a1) * b1 + (z - a2) * b2) / C[o + 6]),
      );
      const px = x - (a0 + b0 * t),
        py = y - (a1 + b1 * t),
        pz = z - (a2 + b2 * t);
      DX[3 * i] = px;
      DX[3 * i + 1] = py;
      DX[3 * i + 2] = pz;
      const ap = Math.sqrt(px * px + py * py + pz * pz) - C[o + 7];
      AP[i] = ap;
      if (ap < best) best = ap;
      else if (ap !== ap) bad = true;
    }
    const cut = best + 1e-9;
    let m = Infinity;
    for (let i = 0; i < nc; i++)
      if (bad || AP[i] <= cut)
        m = Math.min(
          m,
          Math.hypot(DX[3 * i], DX[3 * i + 1], DX[3 * i + 2]) - C[8 * i + 7],
        );
    return m;
  };
  const handSdf = (q: V3) => handSdf3(q[0], q[1], q[2]);
  const own = sdfOf(ps);
  return {
    ...ps,
    sdf: (q) => Math.min(ps.sdf(q), handSdf(q)),
    sdf3: (x, y, z) => Math.min(own(x, y, z), handSdf3(x, y, z)),
    // one set of capsules over a prism as data; a part joined twice stays TypeScript
    kernel:
      ps.kernel && !ps.kernel.caps ? { ...ps.kernel, caps: C } : undefined,
    handSdf,
  };
}

/**
 * The section 4 pass numbers a wrap grip misses, one line each (empty when every one is met).
 * Skin may be 3 mm inside with gloves, 2 mm bare.
 */
export function graspMisses(
  n: GraspNumbers,
  opts: { gloved?: boolean } = {},
): string[] {
  const out: string[] = [];
  const f1 = (x: number) => x.toFixed(1);
  const skinMax = opts.gloved ? 3 : 2;
  if (n.palmMm < 0 || n.palmMm > 3)
    out.push(`palm skin ${f1(n.palmMm)} mm off the part (0 to 3)`);
  if (n.normalDeg > 10)
    out.push(
      `palm normal ${n.normalDeg.toFixed(0)} deg off the surface (most 10)`,
    );
  // two thirds of the wrapping fingers' phalanges (8 of 12; 6 of 9 for a firing hand)
  const all = 3 * n.fingers.length,
    need = Math.ceil((2 * all) / 3);
  if (n.touching < need || n.share < 0.6)
    out.push(
      `fingers: ${n.touching} of ${all} phalanges, ${(n.share * 100).toFixed(0)} % of length touch (least ${need}, 60 %)`,
    );
  const names = ["index", "middle", "ring"];
  const few = names.filter(
    (_, f) => n.fingers.includes(f) && n.perFinger[f] < 2,
  );
  if (few.length)
    out.push(`${few.join(", ")} touch with fewer than 2 phalanges`);
  if (n.skinMm > skinMax)
    out.push(`hand skin ${f1(n.skinMm)} mm inside the part (most ${skinMax})`);
  if (n.tipOverTop > 0)
    out.push(
      `fingertip ${f1(n.tipOverTop)} mm over the part's top plane (most 0)`,
    );
  if (n.tieOff.length)
    out.push(`end joint off its middle joint on ${n.tieOff.join(", ")}`);
  if (
    Math.max(...n.fingers.map((f) => Math.abs(n.spread[f]))) > 6 ||
    n.spreadStep > 6
  )
    out.push(
      `spread ${n.spread.map((x) => x.toFixed(0)).join("/")} deg off neutral (most 6, neighbours 6)`,
    );
  if (n.curlStep > 45)
    out.push(`neighbours' curl differ ${n.curlStep.toFixed(0)} deg (most 45)`);
  if (n.fingerInFinger > 1)
    out.push(`finger in finger ${f1(n.fingerInFinger)} mm (most 1)`);
  if (n.guardMm !== undefined && (n.guardMm < 0 || n.guardMm > 3))
    out.push(
      `middle base phalanx ${f1(n.guardMm)} mm from the trigger guard (0 to 3)`,
    );
  return out;
}

/**
 * Depth inside a weapon mesh made of many closed parts (positive inside, metres): the largest over
 * its connected parts, each signed by its own nearest face. A single nearest face over the joined
 * mesh can be a hidden inner face of another part and read the inside as outside. Away from every
 * part's box the value is minus the distance to the nearest box (a bound, not the exact distance).
 */
export function unionDepth(o: GripObject | TriMesh): (p: V3) => number {
  const d3 = unionDepth3(unionData(o));
  return (p) => d3(p[0], p[1], p[2]);
}

/** unionDepth's data: one cylinder, or per connected part its box (lo, hi) and its depth data. */
export type UnionData =
  | { kind: "cylinder"; depth: DepthData }
  | {
      kind: "parts";
      /** Per part: lo x y z, hi x y z. */
      box: Float64Array;
      parts: DepthData[];
    };

/** unionDepth on scalars over its data (the same bits, no tuple per call). */
export function unionDepth3(
  U: UnionData,
): (x: number, y: number, z: number) => number {
  if (U.kind === "cylinder") return objectDepth3(U.depth);
  const B = U.box;
  const fns = U.parts.map(objectDepth3);
  return (x, y, z) => {
    let best = -Infinity,
      boxGap = Infinity;
    for (let i = 0, o = 0; i < fns.length; i++, o += 6) {
      let g = 0;
      g = Math.max(g, B[o] - x, x - B[o + 3]);
      g = Math.max(g, B[o + 1] - y, y - B[o + 4]);
      g = Math.max(g, B[o + 2] - z, z - B[o + 5]);
      if (g > 0.001) {
        boxGap = Math.min(boxGap, g);
        continue;
      }
      best = Math.max(best, fns[i](x, y, z));
    }
    return best > -Infinity ? best : -boxGap;
  };
}

/** The data unionDepth reads: the connected parts of a mesh (or one cylinder). */
export function unionData(o: GripObject | TriMesh): UnionData {
  if ("kind" in o && o.kind === "cylinder")
    return { kind: "cylinder", depth: depthData(o) };
  const ref = unionDepthParts(o as TriMesh);
  const box = new Float64Array(6 * ref.length);
  ref.forEach((q, i) => box.set([...q.lo, ...q.hi], 6 * i));
  return { kind: "parts", box, parts: ref.map((q) => q.data) };
}

/** unionDepth as it was (tuples): the reference the differential test compares against. */
export function unionDepthTuple(o: GripObject | TriMesh): (p: V3) => number {
  if ("kind" in o && o.kind === "cylinder") return objectDepthTuple(o);
  const parts = unionDepthParts(o as TriMesh).map((q) => ({
    lo: q.lo,
    hi: q.hi,
    depth: objectDepthTuple(q.mesh),
  }));
  return (p) => {
    let best = -Infinity,
      boxGap = Infinity;
    for (const q of parts) {
      let g = 0;
      for (let k = 0; k < 3; k++)
        g = Math.max(g, q.lo[k] - p[k], p[k] - q.hi[k]);
      if (g > 0.001) {
        boxGap = Math.min(boxGap, g);
        continue;
      }
      best = Math.max(best, q.depth(p));
    }
    return best > -Infinity ? best : -boxGap;
  };
}

/** A mesh's connected parts (union-find over its triangles), each with its box. */
function unionDepthParts(o: TriMesh) {
  const T = o.triangles,
    P = o.positions;
  const nv = P.length / 3;
  const up = Int32Array.from({ length: nv }, (_, i) => i);
  const root = (i: number): number => {
    while (up[i] !== i) i = up[i] = up[up[i]];
    return i;
  };
  for (let t = 0; t < T.length; t += 3) {
    const a = root(T[t]);
    for (const v of [T[t + 1], T[t + 2]]) {
      const b = root(v);
      if (a !== b) up[b] = a;
    }
  }
  const groups = new Map<number, number[]>();
  for (let t = 0; t < T.length / 3; t++) {
    const r = root(T[3 * t]);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r)!.push(t);
  }
  return [...groups.values()].map((tris) => {
    const map = new Map<number, number>();
    const pos: number[] = [],
      tri: number[] = [];
    const lo: V3 = [Infinity, Infinity, Infinity],
      hi: V3 = [-Infinity, -Infinity, -Infinity];
    for (const t of tris)
      for (let k = 0; k < 3; k++) {
        const v = T[3 * t + k];
        if (!map.has(v)) {
          map.set(v, pos.length / 3);
          for (let q = 0; q < 3; q++) {
            const x = P[3 * v + q];
            pos.push(x);
            lo[q] = Math.min(lo[q], x);
            hi[q] = Math.max(hi[q], x);
          }
        }
        tri.push(map.get(v)!);
      }
    const mesh: GripObject = {
      kind: "mesh",
      positions: Float64Array.from(pos),
      triangles: Uint32Array.from(tri),
    };
    return { lo, hi, mesh, data: depthData(mesh) };
  });
}
