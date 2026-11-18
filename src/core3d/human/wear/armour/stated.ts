// Armour as a stated model: named corners in a frame fitted by landmarks, faces stated by hand.
// A face of four or more corners is one plane (its corners are moved onto their common plane, at
// most `cap` mm), so the piece is a designed set of planes with its edges on the form lines, not a
// sampled surface. Corners are stated in millimetres on the male base: `[x, y, z]` in the frame,
// or a ray from a view onto the body (or onto a host piece) plus a standoff along the surface
// normal. The left half is stated (+x, the body's left); the build mirrors it. A corner whose name
// starts with `m_` lies on the midline; `R.name` is the mirrored corner in a face that spans the
// midline. Faces carry a zone: the borders between zones are cut as grooves, open edges are
// returned inward as a rim, and a piece on a host (`host`) stands raised on it with a chamfer and a
// wall down to it (a mask panel on a shell). A bend over `foldMax` inside one zone must be stated
// in `folds` with its reason, for a zone or for named edges. A frame can also run along a bone (a
// pauldron in the arm's frame), corners can be ratios of the body's width and depth at their
// height (so one statement fits both bases), and a piece can be kept nested inside an earlier one
// (lames tucked under the cuirass's edge).
import type { V3 } from "../../../rig/math.ts";
import type { WearBody, WearPoint } from "../body.ts";
import {
  add3,
  cross3,
  dot3,
  leafSet,
  len3,
  pointOf,
  scale3,
  sub3,
  unit3,
  wearBody,
} from "../body.ts";
import type { Layer, WearPiece } from "../soft.ts";
import { TriTree } from "../../../rig/geom.ts";
import type { ArmourPiece } from "./plate.ts";
import { FACE } from "./plate.ts";
import { MeshB, finish } from "./form.ts";

/**
 * A corner: `[x, y, z]` mm in the frame; or a ray onto the body (or the host) from the front
 * (`front: [x, y]`), the back (`back: [x, y]`), the left side (`side: [z, y]`) or above
 * (`top: [x, z]`), then `off` mm along the surface normal (or `[dx, dy, dz]` mm in the frame).
 */
export type StatedPoint =
  | [number, number, number]
  /**
   * A ratio corner `[fx, y, fz]`: y frame mm; x = fx times the body's half width at that height;
   * z = fz times its front depth (fz >= 0) or -fz times its back depth (fz < 0), measured from the
   * frame's origin over the piece's regions. One statement then fits the male and the female.
   */
  | { rel: [number, number, number] }
  | { front: [number, number]; off?: number | V3 }
  | { back: [number, number]; off?: number | V3 }
  | { side: [number, number]; off?: number | V3 }
  | { top: [number, number]; off?: number | V3 };

export interface StatedFace {
  /** Corner names in order round the face (either way round: faces are turned outward). */
  v: string[];
  /** Zone: borders between zones are grooved (default "main"). */
  zone?: string;
  /** Paint family (default the piece's). */
  family?: string;
}

export interface StatedSpec {
  name: string;
  kind: "armour";
  layer?: Layer;
  /** The bone the piece is bound to (rigid). */
  bone: string;
  stated: {
    /**
     * Frame: origin the mean of `origin` points plus `offset` mm; each axis scaled by a body
     * measure over its value on the male base: `size: { x: ["left_ear_top", "right_ear_top", 146] }`
     * (distance between two landmarks, mm). An axis without a measure takes the y scale.
     */
    frame: {
      /** Origin: the mean of these points (a landmark frame, axes x left, y up, z forward). */
      origin?: WearPoint[];
      /**
       * Or a frame along a bone (the left one; side "right" takes its mirror): origin the bone's
       * head, corners `[along, front, up]` mm, along the bone, "up" world up made square to it.
       * Needs `side`; rays and ratio corners are for landmark frames only.
       */
      bone?: string;
      offset?: V3;
      size?: {
        x?: [string, string, number];
        y?: [string, string, number];
        z?: [string, string, number];
      };
    };
    points: Record<string, StatedPoint>;
    faces: StatedFace[];
    /** An earlier piece the rays land on; the piece then stands raised on it (a panel on a shell). */
    host?: string;
    /** Raised panel: chamfer of its top edge, mm (default 2). */
    chamfer?: number;
    /** Open edges returned inward by this many mm (a shell's visible thickness; default 6). */
    rim?: number;
    /** Zone borders cut as V grooves: width and depth, mm; their paint family (default "groove"). */
    grooves?: { width: number; depth: number; family?: string };
    /** A point inside the piece, frame mm (faces turn away from it; default the origin). */
    inside?: V3;
    /** Largest move of a corner to flatten its planes, mm (default 2). */
    cap?: number;
    /**
     * "ratio": every `[x, y, z]` corner is read as mm on the male base and placed as a ratio
     * corner (its share of the male's half width, front or back depth at its height), so the
     * statement keeps its fit on the female and on morphed bodies.
     */
    fit?: "ratio";
    /**
     * Ratio corners that take their share from the body's section at another corner's height
     * (`{ corner: seatCorner }`), not their own: a collar standing round the neck seats on its
     * foot, so a neck that swells or narrows above the foot does not tip the collar's top.
     */
    seat?: Record<string, string>;
    /**
     * One side only, not mirrored (a shoulder piece): "left" as stated, "right" the statement
     * mirrored (x negated, side rays from the right).
     */
    side?: "left" | "right";
  };
  /** Body regions the rays land on and the room is kept from. */
  regions?: string[];
  /** Least room to the body, mm, kept by scaling about the origin or pushing corners out. */
  clear?: {
    mm: number;
    by: "scale" | "push";
    /** Earlier pieces it also keeps this room from (a mantle over the plates). */
    of?: string[];
    /** Regions the room is kept from (default `regions`, the neck left out for a helmet). */
    regions?: string[];
    /** Most a corner may be pushed out, mm (default 30): past it the build stops and says where. */
    most?: number;
  };
  family?: string;
  /** Largest bend between two planes of one zone without a stated reason, degrees (default 8). */
  foldMax?: number;
  /**
   * Stated folds: a bend over `foldMax` is allowed up to `max` on the named `edges` (corner
   * pairs, mirrored too) or anywhere in the named `zones`, each with its reason. Edge rules win.
   */
  folds?: {
    zones?: string[];
    edges?: [string, string][];
    max: number;
    why: string;
  }[];
  /**
   * Kept inside earlier pieces: corners that lie under piece `in` (within `reach` mm, default 40)
   * are drawn in until they are `mm` inside its outer faces (lames tucked under a cuirass's edge).
   */
  nest?: { in: string; mm: number; reach?: number; corners?: string[] }[];
  /** Report helmet facts (size, length over width, chin point, nearest head point). */
  facts?: "helmet";
}

export type StatedPiece = ArmourPiece & {
  /** Corner names and positions; every bend over `foldMax` inside a zone, with the rule it used. */
  stated: {
    names: string[];
    P: V3[];
    bends: {
      edge: [string, string];
      zone: string;
      deg: number;
      why?: string;
    }[];
  };
  helmetFacts?: {
    W: number;
    L: number;
    H: number;
    drop: number;
    dmin: number;
    scale: number;
  };
};

interface Surf {
  P: ArrayLike<number>;
  T: number[];
  N: (tri: number, b: V3) => V3;
}

const deg = (a: V3, b: V3) =>
  (Math.acos(Math.max(-1, Math.min(1, dot3(unit3(a), unit3(b))))) * 180) /
  Math.PI;

/** First hit of a ray along -axis (or +axis when `from < 0`) through the surface, by projection. */
function rayHit(
  s: Surf,
  axis: 0 | 1 | 2,
  u: number,
  v: number,
  dir: 1 | -1,
): { p: V3; n: V3 } | null {
  const [a1, a2] = axis === 0 ? [2, 1] : axis === 1 ? [0, 2] : [0, 1];
  let best = -Infinity,
    hit: { p: V3; n: V3 } | null = null;
  for (let t = 0; t < s.T.length; t += 3) {
    const A = [0, 1, 2].map(
      (k) =>
        [
          s.P[s.T[t + k] * 3],
          s.P[s.T[t + k] * 3 + 1],
          s.P[s.T[t + k] * 3 + 2],
        ] as V3,
    );
    const [ax, ay, bx, by, cx, cy] = [
      A[0][a1],
      A[0][a2],
      A[1][a1],
      A[1][a2],
      A[2][a1],
      A[2][a2],
    ];
    const d = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(d) < 1e-14) continue;
    const w1 = ((u - ax) * (cy - ay) - (v - ay) * (cx - ax)) / d,
      w2 = ((bx - ax) * (v - ay) - (by - ay) * (u - ax)) / d,
      w0 = 1 - w1 - w2;
    if (w0 < -1e-9 || w1 < -1e-9 || w2 < -1e-9) continue;
    const depth = (w0 * A[0][axis] + w1 * A[1][axis] + w2 * A[2][axis]) * dir;
    if (depth > best) {
      best = depth;
      const b: V3 = [w0, w1, w2];
      hit = {
        p: [0, 1, 2].map(
          (k) => w0 * A[0][k] + w1 * A[1][k] + w2 * A[2][k],
        ) as V3,
        n: s.N(t / 3, b),
      };
    }
  }
  return hit;
}

function vertexNormals(P: ArrayLike<number>, T: ArrayLike<number>): V3[] {
  const n: V3[] = Array.from({ length: P.length / 3 }, () => [0, 0, 0] as V3);
  const at = (i: number): V3 => [P[3 * i], P[3 * i + 1], P[3 * i + 2]];
  for (let t = 0; t < T.length; t += 3) {
    const f = cross3(
      sub3(at(T[t + 1]), at(T[t])),
      sub3(at(T[t + 2]), at(T[t])),
    );
    for (let k = 0; k < 3; k++) n[T[t + k]] = add3(n[T[t + k]], f);
  }
  return n.map((x) => (len3(x) > 0 ? unit3(x) : ([0, 1, 0] as V3)));
}

/** The body's half width, front and back depth (from `O`, metres) in its section at height `yW`. */
function bandOf(
  body: WearBody,
  leaves: Set<number> | null,
  O: V3,
  yW: number,
): [number, number, number] | null {
  let hw = 0,
    zf = 0,
    zb = 0,
    n = 0;
  const P = body.positions,
    T = body.triangles;
  for (let f = 0; f < T.length / 3; f++) {
    if (leaves && !leaves.has(body.leafOfFace[f])) continue;
    for (let k = 0; k < 3; k++) {
      const a = T[3 * f + k],
        b = T[3 * f + ((k + 1) % 3)];
      const ya = P[3 * a + 1] - yW,
        yb = P[3 * b + 1] - yW;
      if (ya > 0 === yb > 0) continue;
      const t = ya / (ya - yb);
      const x = P[3 * a] + (P[3 * b] - P[3 * a]) * t,
        z = P[3 * a + 2] + (P[3 * b + 2] - P[3 * a + 2]) * t;
      n++;
      hw = Math.max(hw, Math.abs(x - O[0]));
      zf = Math.max(zf, z - O[2]);
      zb = Math.min(zb, z - O[2]);
    }
  }
  return n ? [hw, zf, zb] : null;
}
let maleRef: WearBody | null = null;

const mean = (ps: V3[]): V3 =>
  scale3(
    ps.reduce((s, p) => add3(s, p), [0, 0, 0] as V3),
    1 / ps.length,
  );

/** Normal of a polygon (Newell). */
function polyNormal(ps: V3[]): V3 {
  const n: V3 = [0, 0, 0];
  for (let i = 0; i < ps.length; i++) {
    const a = ps[i],
      b = ps[(i + 1) % ps.length];
    n[0] += (a[1] - b[1]) * (a[2] + b[2]);
    n[1] += (a[2] - b[2]) * (a[0] + b[0]);
    n[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return len3(n) > 0 ? unit3(n) : [0, 0, 1];
}

/**
 * Builds a stated piece: `buildStated(body, helmet_trooper)`, or over earlier pieces (`under`)
 * when it stands on a host. Reply: corners, planes, triangles, the flattening, folds, grooves,
 * the frame's scale and the room to the body.
 */
export function buildStated(
  body: WearBody,
  spec: StatedSpec,
  under: WearPiece[] = [],
): StatedPiece {
  const t0 = performance.now();
  const st = spec.stated;
  const name = spec.name;
  const fam = spec.family ?? (st.host ? "mask" : "form");
  // ---- frame
  const fb = st.frame.bone;
  let EX: V3 = [1, 0, 0],
    EY: V3 = [0, 1, 0],
    EZ: V3 = [0, 0, 1];
  let O0: V3;
  if (fb) {
    if (!st.side)
      throw new Error(
        `armour stated ${name}: a frame along a bone needs a side ("left" or "right")`,
      );
    const bn = st.side === "right" ? fb.replace(/\.L$/, ".R") : fb;
    const bi = body.skeleton.byName.get(bn);
    if (bi === undefined)
      throw new Error(`armour stated ${name}: no bone "${bn}" for the frame`);
    const B = body.skeleton.bones[bi];
    const a = unit3(sub3(B.tail, B.head));
    const d = unit3(sub3([0, 1, 0], scale3(a, a[1])));
    EX = a;
    EY = scale3(cross3(a, d), st.side === "right" ? -1 : 1);
    EZ = d;
    O0 = [...B.head] as V3;
  } else {
    if (!st.frame.origin?.length)
      throw new Error(
        `armour stated ${name}: the frame needs origin points or a bone`,
      );
    O0 = mean(st.frame.origin.map((p) => pointOf(body, p)));
  }
  const measure = (m?: [string, string, number]) => {
    if (!m) return undefined;
    const a = pointOf(body, { landmark: m[0] }),
      b = pointOf(body, { landmark: m[1] });
    return (len3(sub3(a, b)) * 1000) / m[2];
  };
  const sy = measure(st.frame.size?.y) ?? 1;
  const sx = measure(st.frame.size?.x) ?? sy;
  const sz = measure(st.frame.size?.z) ?? sy;
  const off0 = st.frame.offset ?? [0, 0, 0];
  /** Frame mm to a world offset at frame scale g. */
  const toW = (v: V3, g: number): V3 =>
    add3(
      add3(
        scale3(EX, (v[0] * sx * g) / 1000),
        scale3(EY, (v[1] * sy * g) / 1000),
      ),
      scale3(EZ, (v[2] * sz * g) / 1000),
    );
  const O: V3 = add3(O0, toW(off0, 1));
  // the body's half width, front and back depth at a height (ratio corners), over the regions
  const bandLeaves = spec.regions?.length ? leafSet(body, spec.regions) : null;
  const bands = new Map<number, [number, number, number]>();
  const bandAt = (yW: number): [number, number, number] => {
    const k = Math.round(yW * 1000);
    const c = bands.get(k);
    if (c) return c;
    const r = bandOf(body, bandLeaves, O, yW);
    if (!r)
      throw new Error(
        `armour stated ${name}: a ratio corner at height ${Math.round((yW - O[1]) * 1000)} mm finds no body in the regions ${(spec.regions ?? []).join(", ")}`,
      );
    bands.set(k, r);
    return r;
  };
  // "ratio" fit: a corner's mm on the male base as its share of the male's width and depth
  const ratioOf = (() => {
    if (st.fit !== "ratio" || fb) return null;
    maleRef ??= wearBody("male");
    const mb = maleRef;
    const mO0 = mean(st.frame.origin!.map((q) => pointOf(mb, q)));
    const mm1 = (m?: [string, string, number]) =>
      m
        ? (len3(
            sub3(
              pointOf(mb, { landmark: m[0] }),
              pointOf(mb, { landmark: m[1] }),
            ),
          ) *
            1000) /
          m[2]
        : undefined;
    const my = mm1(st.frame.size?.y) ?? 1;
    const mx = mm1(st.frame.size?.x) ?? my;
    const mz = mm1(st.frame.size?.z) ?? my;
    const mO: V3 = add3(mO0, [
      (off0[0] * mx) / 1000,
      (off0[1] * my) / 1000,
      (off0[2] * mz) / 1000,
    ]);
    const leaves = spec.regions?.length ? leafSet(mb, spec.regions) : null;
    const cache = new Map<number, [number, number, number]>();
    return (v: V3, ys = v[1]): [number, number, number] => {
      const yW = mO[1] + (ys * my) / 1000;
      const k = Math.round(yW * 1000);
      let b = cache.get(k);
      if (!b) {
        const r = bandOf(mb, leaves, mO, yW);
        if (!r)
          throw new Error(
            `armour stated ${name}: a corner at height ${v[1]} mm finds no male body in the regions to take its ratio from`,
          );
        b = r;
        cache.set(k, b);
      }
      const xw = (v[0] * mx) / 1000,
        zw = (v[2] * mz) / 1000;
      return [
        b[0] > 1e-4 ? xw / b[0] : 0,
        v[1],
        zw >= 0
          ? b[1] > 1e-4
            ? zw / b[1]
            : 0
          : b[2] < -1e-4
            ? -(zw / b[2])
            : 0,
      ];
    };
  })();
  // ---- the surface rays land on
  let surf: Surf;
  const host = st.host ? under.find((u) => u.name === st.host) : undefined;
  if (st.host && !host)
    throw new Error(
      `armour stated ${name}: host "${st.host}" is not built before it; list it earlier and name it in over`,
    );
  const hostTree = host
    ? new TriTree({
        positions: Float64Array.from(host.positions),
        triangles: Uint32Array.from(host.triangles),
      })
    : null;
  /** Highest point of the host along the line through `s` in direction `n` within 30 mm, as a height over `s`. */
  const hostHeight = (s: V3, n: V3): number | null => {
    if (!host) return null;
    const HP = host.positions,
      HT = host.triangles;
    let best: number | null = null;
    for (let t = 0; t < HT.length; t += 3) {
      const a: V3 = [HP[3 * HT[t]], HP[3 * HT[t] + 1], HP[3 * HT[t] + 2]];
      const b: V3 = [
        HP[3 * HT[t + 1]],
        HP[3 * HT[t + 1] + 1],
        HP[3 * HT[t + 1] + 2],
      ];
      const c: V3 = [
        HP[3 * HT[t + 2]],
        HP[3 * HT[t + 2] + 1],
        HP[3 * HT[t + 2] + 2],
      ];
      const e1 = sub3(b, a),
        e2 = sub3(c, a);
      const pv = cross3(n, e2);
      const det = dot3(e1, pv);
      if (Math.abs(det) < 1e-12) continue;
      const tv = sub3(s, a);
      const u = dot3(tv, pv) / det;
      if (u < 0 || u > 1) continue;
      const qv = cross3(tv, e1);
      const v = dot3(n, qv) / det;
      if (v < 0 || u + v > 1) continue;
      const h = dot3(e2, qv) / det; // s + h n lies on the triangle
      if (Math.abs(h) < 0.03 && (best === null || h > best)) best = h;
    }
    return best;
  };
  if (host) {
    const vn = vertexNormals(host.positions, host.triangles);
    const T = Array.from(host.triangles);
    surf = {
      P: host.positions,
      T,
      N: (t, b) =>
        unit3(
          [0, 1, 2].reduce((s, k) => add3(s, scale3(vn[T[3 * t + k]], b[k])), [
            0, 0, 0,
          ] as V3),
        ),
    };
  } else {
    const leaves = spec.regions?.length ? leafSet(body, spec.regions) : null;
    const T: number[] = [];
    for (let f = 0; f < body.triangles.length / 3; f++)
      if (!leaves || leaves.has(body.leafOfFace[f]))
        T.push(
          body.triangles[3 * f],
          body.triangles[3 * f + 1],
          body.triangles[3 * f + 2],
        );
    const BN = body.normals;
    surf = {
      P: body.positions,
      T,
      N: (t, b) =>
        unit3(
          [0, 1, 2].reduce(
            (s, k) =>
              add3(
                s,
                scale3(
                  [
                    BN[3 * T[3 * t + k]],
                    BN[3 * T[3 * t + k] + 1],
                    BN[3 * T[3 * t + k] + 2],
                  ],
                  b[k],
                ),
              ),
            [0, 0, 0] as V3,
          ),
        ),
    };
  }
  const half = Object.entries(st.points);
  /** The frame height whose section a seated ratio corner takes its share from. */
  const seatY = (n: string): number | undefined => {
    const c = st.seat?.[n];
    if (c === undefined) return undefined;
    const sp = st.points[c];
    if (!sp)
      throw new Error(
        `armour stated ${name}: corner ${n} is seated on "${c}", which is not stated`,
      );
    if (Array.isArray(sp)) return sp[1];
    if ("rel" in sp) return sp.rel[1];
    throw new Error(
      `armour stated ${name}: corner ${n} is seated on "${c}", a ray; seat it on a stated corner`,
    );
  };
  const extra = new Map<string, number>(); // pushed out, mm
  const cap = (st.cap ?? 2) / 1000;
  const foldMax = spec.foldMax ?? 8;
  const fs = st.faces;
  const Rs = st.side === "right" && !fb ? -1 : 1;
  // ---- build at a frame scale g (helmets keep their room by scaling)
  const build = (g: number) => {
    const mm = (v: V3): V3 => toW(v, g);
    const ins = st.inside ?? [0, 0, 0];
    const insideW = () => add3(O, mm([ins[0] * Rs, ins[1], ins[2]]));
    const names: string[] = [];
    const P: V3[] = [];
    const base: V3[] = []; // the surface point under a ray corner (raised pieces stand on it)
    const nrm: V3[] = [];
    const idx = new Map<string, number>();
    const meanS = ((sx + sy + sz) / 3) * g;
    for (const [n, sp] of half) {
      let p: V3, b: V3, nn: V3;
      if (Array.isArray(sp) || "rel" in sp) {
        let fm: V3;
        if (Array.isArray(sp) && !ratioOf) fm = [sp[0], sp[1], sp[2]];
        else {
          if (fb)
            throw new Error(
              `armour stated ${name}: corner ${n} is a ratio corner; a frame along a bone takes [along, front, up] mm`,
            );
          const ys = seatY(n);
          const [fx, y, fz] = Array.isArray(sp)
            ? ratioOf!([sp[0], sp[1], sp[2]], ys ?? sp[1])
            : sp.rel;
          const [hw, zf, zb] = bandAt(O[1] + ((ys ?? y) * sy * g) / 1000);
          fm = [
            (fx * hw * 1000) / (sx * g),
            y,
            ((fz >= 0 ? fz * zf : -fz * zb) * 1000) / (sz * g),
          ];
        }
        p = add3(O, mm([fm[0] * Rs, fm[1], fm[2]]));
        b = p;
        nn = unit3(sub3(p, insideW()));
        p = add3(p, scale3(nn, ((extra.get(n) ?? 0) * meanS) / 1000));
      } else {
        if (fb)
          throw new Error(
            `armour stated ${name}: corner ${n} is a ray; a frame along a bone takes [along, front, up] mm`,
          );
        const [axis, dir, u, v] =
          "front" in sp
            ? ([2, 1, sp.front[0] * Rs, sp.front[1]] as const)
            : "back" in sp
              ? ([2, -1, sp.back[0] * Rs, sp.back[1]] as const)
              : "side" in sp
                ? ([0, Rs, sp.side[0], sp.side[1]] as const)
                : ([1, 1, sp.top[0] * Rs, sp.top[1]] as const);
        // u, v are frame mm in the view's plane
        const q =
          axis === 2
            ? add3(O, mm([u, v, 0]))
            : axis === 0
              ? add3(O, mm([0, v, u]))
              : add3(O, mm([u, 0, v]));
        const [c1, c2] = axis === 0 ? [2, 1] : axis === 1 ? [0, 2] : [0, 1];
        const h = rayHit(surf, axis, q[c1], q[c2], dir);
        if (!h)
          throw new Error(
            `armour stated ${name}: corner ${n} (${"front" in sp ? "front" : "back" in sp ? "back" : "side" in sp ? "side" : "top"} ${u}, ${v}) misses the ${host ? `host ${host.name}` : `body regions ${(spec.regions ?? []).join(", ")}`}; move it onto the surface`,
          );
        const o = sp.off ?? 0;
        b = h.p;
        nn = h.n;
        p =
          typeof o === "number"
            ? add3(h.p, scale3(h.n, ((o + (extra.get(n) ?? 0)) * meanS) / 1000))
            : add3(
                add3(h.p, mm(o)),
                scale3(h.n, ((extra.get(n) ?? 0) * meanS) / 1000),
              );
      }
      if (n.startsWith("m_") && !st.side) {
        p = [O[0], p[1], p[2]];
        b = [O[0], b[1], b[2]];
      }
      idx.set(n, P.length);
      names.push(n);
      P.push(p);
      base.push(b);
      nrm.push(nn);
      if (!n.startsWith("m_") && !st.side) {
        const mir = (x: V3): V3 => [2 * O[0] - x[0], x[1], x[2]];
        idx.set("R." + n, P.length);
        names.push("R." + n);
        P.push(mir(p));
        base.push(mir(b));
        nrm.push([-nn[0], nn[1], nn[2]]);
      }
    }
    const P0 = P.map((p) => [...p] as V3);
    // ---- faces, mirrored, turned outward
    const flip = (n: string) =>
      n.startsWith("m_") ? n : n.startsWith("R.") ? n.slice(2) : "R." + n;
    const polys: { ids: number[]; zone: string; family: string }[] = [];
    const inside = insideW();
    const addPoly = (vs: string[], f: StatedFace) => {
      let ids = vs.map((n) => {
        const i = idx.get(n);
        if (i === undefined)
          throw new Error(
            `armour stated ${name}: a face names corner "${n}", which is not stated (corners: ${half.map(([k]) => k).join(", ")})`,
          );
        return i;
      });
      const ps = ids.map((i) => P[i]);
      const n = polyNormal(ps);
      const c = mean(ps);
      const out = host ? mean(ids.map((i) => nrm[i])) : sub3(c, inside);
      if (dot3(n, out) < 0) ids = ids.slice().reverse();
      polys.push({ ids, zone: f.zone ?? "main", family: f.family ?? fam });
    };
    for (const f of fs) {
      addPoly(f.v, f);
      const spans = f.v.some((n) => n.startsWith("R."));
      const mid = f.v.every((n) => n.startsWith("m_"));
      if (!spans && !mid && !st.side) addPoly(f.v.map(flip), f);
    }
    // ---- flatten the planes (corners move at most `cap`)
    const isMid = names.map((n) => n.startsWith("m_"));
    for (let it = 0; it < 40; it++) {
      const mv = P.map(() => [0, 0, 0, 0]);
      for (const q of polys) {
        if (q.ids.length < 4) continue;
        const ps = q.ids.map((i) => P[i]);
        const c = mean(ps);
        const n = polyNormal(ps);
        for (const i of q.ids) {
          const d = dot3(sub3(P[i], c), n);
          for (let k = 0; k < 3; k++) mv[i][k] -= d * n[k];
          mv[i][3]++;
        }
      }
      P.forEach((p, i) => {
        if (!mv[i][3]) return;
        let q: V3 = [
          p[0] + (0.8 * mv[i][0]) / mv[i][3],
          p[1] + (0.8 * mv[i][1]) / mv[i][3],
          p[2] + (0.8 * mv[i][2]) / mv[i][3],
        ];
        const d = sub3(q, P0[i]);
        if (len3(d) > cap) q = add3(P0[i], scale3(d, cap / len3(d)));
        if (isMid[i]) q[0] = O[0];
        P[i] = q;
      });
    }
    let flatWorst = 0,
      moveWorst = 0;
    for (const q of polys) {
      if (q.ids.length < 4) continue;
      const ps = q.ids.map((i) => P[i]);
      const n = polyNormal(ps);
      const c = mean(ps);
      for (const p of ps)
        flatWorst = Math.max(flatWorst, Math.abs(dot3(sub3(p, c), n)));
    }
    P.forEach(
      (p, i) => (moveWorst = Math.max(moveWorst, len3(sub3(p, P0[i])))),
    );
    // ---- edges: faces on each edge, bends
    const ekey = (a: number, b: number) => (a < b ? `${a},${b}` : `${b},${a}`);
    const edgeFaces = new Map<string, number[]>();
    polys.forEach((q, f) =>
      q.ids.forEach((a, k) => {
        const b = q.ids[(k + 1) % q.ids.length];
        const e = ekey(a, b);
        const l = edgeFaces.get(e);
        if (l) l.push(f);
        else edgeFaces.set(e, [f]);
      }),
    );
    const pn = polys.map((q) => polyNormal(q.ids.map((i) => P[i])));
    const pc = polys.map((q) => mean(q.ids.map((i) => P[i])));
    const over: string[] = [];
    const used = new Map<string, number>();
    const bends: StatedPiece["stated"]["bends"] = [];
    let worst = 0;
    for (const [e, fl] of edgeFaces) {
      if (fl.length > 2)
        throw new Error(
          `armour stated ${name}: edge ${e
            .split(",")
            .map((i) => names[+i])
            .join("-")} has ${fl.length} faces; an edge joins at most two`,
        );
      if (fl.length < 2) continue;
      const [f1, f2] = fl;
      if (polys[f1].zone !== polys[f2].zone) continue;
      const a = deg(pn[f1], pn[f2]);
      if (a <= foldMax) {
        worst = Math.max(worst, a);
        continue;
      }
      const z = polys[f1].zone;
      const [ia, ib] = e.split(",").map((i) => names[+i].replace(/^R\./, ""));
      const rules = spec.folds ?? [];
      const rule =
        rules.find((r) =>
          r.edges?.some(
            ([x, y]) => (x === ia && y === ib) || (x === ib && y === ia),
          ),
        ) ?? rules.find((r) => r.zones?.includes(z));
      bends.push({ edge: [ia, ib], zone: z, deg: a, why: rule?.why });
      if (rule && a <= rule.max)
        used.set(rule.why, Math.max(used.get(rule.why) ?? 0, a));
      else
        over.push(
          `${e
            .split(",")
            .map((i) => names[+i])
            .join(
              "-",
            )} in ${z} ${a.toFixed(1)} deg${rule ? ` (over ${rule.max} for ${rule.why})` : ""}`,
        );
    }
    // ---- grooves along zone borders
    const gfam = st.grooves?.family ?? "groove";
    const W = (st.grooves?.width ?? 0) / 2000,
      D = (st.grooves?.depth ?? 0) / 1000;
    const copyOf = new Map<string, V3>(); // `${vertex}|${zone}` -> inset position
    const floorOf = new Map<number, V3>();
    const grooveEdges: [number, number, number, number][] = [];
    if (st.grooves) {
      const perps = new Map<string, V3[]>();
      for (const [e, fl] of edgeFaces) {
        if (fl.length !== 2 || polys[fl[0]].zone === polys[fl[1]].zone)
          continue;
        const [a, b] = e.split(",").map(Number);
        grooveEdges.push([a, b, fl[0], fl[1]]);
        for (const f of fl) {
          const t = unit3(sub3(P[b], P[a]));
          let p = unit3(cross3(pn[f], t));
          if (dot3(p, sub3(pc[f], P[a])) < 0) p = scale3(p, -1);
          for (const v of [a, b]) {
            const k = `${v}|${polys[f].zone}`;
            const l = perps.get(k);
            if (l) l.push(p);
            else perps.set(k, [p]);
          }
        }
      }
      for (const [k, ps] of perps) {
        const v = Number(k.split("|")[0]);
        // the distinct directions (an edge's perpendicular counted once)
        const uniq: V3[] = [];
        for (const p of ps)
          if (!uniq.some((q) => dot3(p, q) > 0.999)) uniq.push(p);
        let d = unit3(uniq.reduce((s, p) => add3(s, p), [0, 0, 0] as V3));
        const c = Math.max(0.5, Math.min(...uniq.map((p) => dot3(d, p))));
        if (!(len3(d) > 0)) d = uniq[0];
        copyOf.set(k, add3(P[v], scale3(d, W / c)));
        if (!floorOf.has(v)) {
          const fn = polys
            .map((q, f) => (q.ids.includes(v) ? pn[f] : null))
            .filter((x): x is V3 => !!x);
          floorOf.set(v, sub3(P[v], scale3(unit3(mean(fn)), D)));
        }
      }
    }
    const at = (v: number, zone: string): V3 =>
      copyOf.get(`${v}|${zone}`) ?? P[v];
    // ---- mesh
    const m = new MeshB();
    const famI = (f: string) => m.famOf(f);
    const kindTop = host ? FACE.top : FACE.top;
    const addPolyMesh = (ps: V3[], kind: number, family: string, out: V3) => {
      if (ps.length === 3) m.tri(ps[0], ps[1], ps[2], kind, famI(family), out);
      else if (ps.length === 4)
        m.quad(ps[0], ps[1], ps[2], ps[3], kind, famI(family), out);
      else
        for (let k = 1; k + 1 < ps.length; k++)
          m.tri(ps[0], ps[k], ps[k + 1], kind, famI(family), out);
    };
    // convexity of stated n-gons (fanned from the first corner)
    polys.forEach((q, f) => {
      if (q.ids.length < 5) return;
      for (let k = 0; k < q.ids.length; k++) {
        const a = P[q.ids[k]],
          b = P[q.ids[(k + 1) % q.ids.length]],
          c = P[q.ids[(k + 2) % q.ids.length]];
        if (dot3(cross3(sub3(b, a), sub3(c, b)), pn[f]) < -1e-9)
          throw new Error(
            `armour stated ${name}: face ${q.ids.map((i) => names[i]).join("-")} is not convex at ${names[q.ids[(k + 1) % q.ids.length]]}; split it`,
          );
      }
    });
    // raised: top faces at the stated height; chamfer and wall down to the host
    const ch = host ? (st.chamfer ?? 2) / 1000 : 0;
    const topAt = new Map<string, V3>();
    const boundary: [number, number, number][] = []; // a, b (in face order), face
    for (const [e, fl] of edgeFaces)
      if (fl.length === 1) {
        const f = fl[0];
        const q = polys[f].ids;
        const [x, y] = e.split(",").map(Number);
        const k = q.indexOf(x);
        const a = q[(k + 1) % q.length] === y ? x : y;
        const b = a === x ? y : x;
        boundary.push([a, b, f]);
      }
    if (host && ch > 0) {
      const perps = new Map<number, V3[]>();
      for (const [a, b, f] of boundary) {
        const t = unit3(sub3(P[b], P[a]));
        let p = unit3(cross3(pn[f], t));
        if (dot3(p, sub3(pc[f], P[a])) < 0) p = scale3(p, -1);
        for (const v of [a, b]) {
          const l = perps.get(v);
          if (l) l.push(p);
          else perps.set(v, [p]);
        }
      }
      for (const [v, ps] of perps) {
        const d = unit3(ps.reduce((s, p) => add3(s, p), [0, 0, 0] as V3));
        const c = Math.max(0.5, Math.min(...ps.map((p) => dot3(d, p))));
        topAt.set(`${v}`, add3(P[v], scale3(d, ch / c)));
      }
    }
    const topOf = (v: number, zone: string): V3 =>
      topAt.get(`${v}`) ?? at(v, zone);
    polys.forEach((q, f) =>
      addPolyMesh(
        q.ids.map((v) => topOf(v, q.zone)),
        kindTop,
        q.family,
        pn[f],
      ),
    );
    for (const [a, b, f1, f2] of grooveEdges)
      for (const f of [f1, f2]) {
        const z = polys[f].zone;
        const t = unit3(sub3(P[b], P[a]));
        let p = unit3(cross3(pn[f], t));
        if (dot3(p, sub3(pc[f], P[a])) < 0) p = scale3(p, -1);
        addPolyMesh(
          [at(a, z), at(b, z), floorOf.get(b)!, floorOf.get(a)!],
          FACE.panelRim,
          gfam,
          add3(scale3(pn[f], 0.3), scale3(p, -1)),
        );
      }
    // open edges: a raised piece's chamfer and wall; a shell's rim returned inward
    const rim = (st.rim ?? 6) / 1000;
    const vn = P.map(() => [0, 0, 0] as V3);
    polys.forEach((q, f) => q.ids.forEach((v) => (vn[v] = add3(vn[v], pn[f]))));
    // a raised piece's wall stands on the host: its foot is lifted over the host's bulge between corners
    const lift = new Map<number, number>();
    if (hostTree)
      for (const [a0, b0] of boundary) {
        const n = unit3(add3(nrm[a0], nrm[b0]));
        let up = 0.0005;
        for (const t of [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1]) {
          const s = add3(
            add3(scale3(base[a0], 1 - t), scale3(base[b0], t)),
            scale3(n, 0.0005),
          );
          // the host's height over the chord, straight along the normal
          const h = hostHeight(s, n);
          if (h !== null) up = Math.max(up, h + 0.002);
        }
        for (const v of [a0, b0]) lift.set(v, Math.max(lift.get(v) ?? 0, up));
      }
    for (const [a0, b0, f] of boundary) {
      const z = polys[f].zone;
      const t = unit3(sub3(P[b0], P[a0]));
      let p = unit3(cross3(pn[f], t));
      if (dot3(p, sub3(pc[f], P[a0])) < 0) p = scale3(p, -1);
      const out = scale3(p, -1);
      // a groove ending on the edge splits it into the zone's copy, the floor, the other copy
      const ends = (v: number): V3 => at(v, z);
      if (host) {
        const midA = sub3(P[a0], scale3(unit3(vn[a0]), ch)),
          midB = sub3(P[b0], scale3(unit3(vn[b0]), ch));
        const baseA = add3(base[a0], scale3(nrm[a0], lift.get(a0) ?? 0.0005)),
          baseB = add3(base[b0], scale3(nrm[b0], lift.get(b0) ?? 0.0005));
        if (ch > 0)
          addPolyMesh(
            [topOf(a0, z), topOf(b0, z), midB, midA],
            FACE.rim,
            polys[f].family,
            add3(out, unit3(vn[a0])),
          );
        addPolyMesh([midA, midB, baseB, baseA], FACE.rim, polys[f].family, out);
      } else {
        const ia = sub3(ends(a0), scale3(unit3(vn[a0]), rim)),
          ib = sub3(ends(b0), scale3(unit3(vn[b0]), rim));
        addPolyMesh(
          [ends(a0), ends(b0), ib, ia],
          FACE.rim,
          polys[f].family,
          out,
        );
      }
    }
    // grooves reaching an open edge: close the V's end down to the rim
    if (!host && st.grooves)
      for (const [a, b, f1, f2] of grooveEdges)
        for (const v of [a, b]) {
          const onEdge = boundary.some(([x, y]) => x === v || y === v);
          if (!onEdge) continue;
          const z1 = polys[f1].zone,
            z2 = polys[f2].zone;
          const fl = floorOf.get(v)!;
          const inA = sub3(at(v, z1), scale3(unit3(vn[v]), rim)),
            inB = sub3(at(v, z2), scale3(unit3(vn[v]), rim));
          const out = unit3(sub3(P[v], P[v === a ? b : a]));
          addPolyMesh([at(v, z1), fl, inA], FACE.rim, gfam, out);
          addPolyMesh([fl, at(v, z2), inB], FACE.rim, gfam, out);
          addPolyMesh([fl, inB, inA], FACE.rim, gfam, out);
        }
    return {
      m,
      names,
      P,
      polys,
      flatWorst,
      moveWorst,
      worst,
      over,
      used,
      bends,
      grooves: grooveEdges.length,
    };
  };
  // ---- room to the body
  const clear = (spec.clear?.mm ?? 0) / 1000;
  const roomRegions =
    spec.clear?.regions ??
    (spec.facts === "helmet"
      ? spec.regions?.filter((r) => r !== "neck")
      : spec.regions);
  const keepLeaves = roomRegions?.length ? leafSet(body, roomRegions) : null;
  let g = 1;
  let built = build(g);
  let dmin = Infinity,
    nearest: V3 = [0, 0, 0];
  let pushed = 0;
  const measureRoom = (b: ReturnType<typeof build>) => {
    const tree = new TriTree({
      positions: Float64Array.from(b.m.P),
      triangles: Uint32Array.from(b.m.T),
    });
    let lo = Infinity;
    for (let i = 1; i < b.m.P.length; i += 3) lo = Math.min(lo, b.m.P[i]);
    const close: { v: V3; d: number; tri: number }[] = [];
    let dm = Infinity,
      nr: V3 = [0, 0, 0];
    const at = (P: ArrayLike<number>, i: number): V3 => [
      P[3 * i],
      P[3 * i + 1],
      P[3 * i + 2],
    ];
    const test = (p: V3) => {
      if (spec.facts === "helmet" && p[1] < lo) return;
      const c = tree.closest(p, 0.1);
      if (c.tri < 0) return;
      const T = b.m.T;
      const n = cross3(
        sub3(at(b.m.P, T[3 * c.tri + 1]), at(b.m.P, T[3 * c.tri])),
        sub3(at(b.m.P, T[3 * c.tri + 2]), at(b.m.P, T[3 * c.tri])),
      );
      // a point on the outer side has come through the piece: its room is negative
      const d =
        len3(n) > 0 &&
        b.m.kind[c.tri] === FACE.top &&
        Math.min(c.bary[0], c.bary[1], c.bary[2]) > 0.01 &&
        dot3(sub3(p, c.point), n) > 0 &&
        c.dist > 1e-6
          ? -c.dist
          : c.dist;
      if (d < dm) ((dm = d), (nr = p));
      if (d < clear) close.push({ v: p, d, tri: c.tri });
    };
    for (let v = 0; v < body.positions.length / 3; v++)
      if (!keepLeaves || keepLeaves.has(body.leafOfVertex[v]))
        test(at(body.positions, v));
    for (const nm of spec.clear?.of ?? []) {
      const u = under.find((x) => x.name === nm);
      if (!u)
        throw new Error(
          `armour stated ${name}: clear of "${nm}", which is not built before it; list it earlier and name it in over`,
        );
      for (let v = 0; v < u.positions.length / 3; v++) test(at(u.positions, v));
    }
    return { dm, nr, close };
  };
  if (clear > 0)
    for (let it = 0; it < 25; it++) {
      const r = measureRoom(built);
      dmin = r.dm;
      nearest = r.nr;
      if (!r.close.length) break;
      if (spec.clear!.by === "scale") {
        const R =
          built.P.reduce((s, p) => s + len3(sub3(p, O)), 0) / built.P.length;
        g *= 1 + (clear - dmin + 0.001) / R;
      } else {
        // push the stated corners of the faces too near out along their normals
        const want = new Map<string, number>();
        for (const c of r.close) {
          const t = built.m.T.slice(3 * c.tri, 3 * c.tri + 3);
          for (const vi of t) {
            const q: V3 = [
              built.m.P[3 * vi],
              built.m.P[3 * vi + 1],
              built.m.P[3 * vi + 2],
            ];
            let bi = -1,
              bd = 0.012;
            built.P.forEach((p, i) => {
              const d = len3(sub3(p, q));
              if (d < bd) ((bd = d), (bi = i));
            });
            if (bi < 0) continue;
            const n = built.names[bi].replace(/^R\./, "");
            want.set(n, Math.max(want.get(n) ?? 0, (clear - c.d) * 1000 + 0.5));
          }
        }
        const most = spec.clear!.most ?? 30;
        for (const [n, w] of want) {
          const e = (extra.get(n) ?? 0) + w;
          if (e > most)
            throw new Error(
              `armour stated ${name}: corner ${n} would be pushed ${e.toFixed(0)} mm out to keep ${clear * 1000} mm from the body (at most ${most}); give it more standoff or move it (the nearest body point is at ${r.close
                .map((c) =>
                  c.v.map((x, k) => Math.round((x - O[k]) * 1000)).join(","),
                )
                .slice(0, 1)
                .join("")} mm in the frame)`,
            );
          extra.set(n, e);
        }
        pushed = extra.size;
      }
      built = build(g);
    }
  if (clear > 0) {
    const r = measureRoom(built);
    dmin = r.dm;
    nearest = r.nr;
  }
  // nested: corners under an earlier piece are drawn in until they lie `mm` inside its outer faces
  let nested = 0;
  for (const ns of spec.nest ?? []) {
    const u = under.find((x) => x.name === ns.in) as ArmourPiece | undefined;
    if (!u)
      throw new Error(
        `armour stated ${name}: nested in "${ns.in}", which is not built before it; list it earlier and name it in over`,
      );
    const TT: number[] = [];
    for (let f = 0; f < u.triangles.length / 3; f++)
      if (u.faceKind[f] === FACE.top)
        TT.push(
          u.triangles[3 * f],
          u.triangles[3 * f + 1],
          u.triangles[3 * f + 2],
        );
    const tree = new TriTree({
      positions: Float64Array.from(u.positions),
      triangles: Uint32Array.from(TT),
    });
    const uat = (i: number): V3 => [
      u.positions[3 * i],
      u.positions[3 * i + 1],
      u.positions[3 * i + 2],
    ];
    const reach = (ns.reach ?? 40) / 1000;
    for (let it = 0; it < 12; it++) {
      const want = new Map<string, number>();
      built.P.forEach((p, i) => {
        if (
          ns.corners &&
          !ns.corners.includes(built.names[i].replace(/^R\./, ""))
        )
          return;
        const c = tree.closest(p, reach);
        if (c.tri < 0 || c.dist > reach) return;
        if (Math.min(c.bary[0], c.bary[1], c.bary[2]) < -0.02) return;
        const n = unit3(
          cross3(
            sub3(uat(TT[3 * c.tri + 1]), uat(TT[3 * c.tri])),
            sub3(uat(TT[3 * c.tri + 2]), uat(TT[3 * c.tri])),
          ),
        );
        const sgn = dot3(sub3(p, c.point), n);
        if (sgn > -ns.mm / 1000 + 0.0002) {
          const nm = built.names[i].replace(/^R\./, "");
          want.set(
            nm,
            Math.max(want.get(nm) ?? 0, (sgn + ns.mm / 1000) * 1000 + 0.3),
          );
        }
      });
      if (!want.size) break;
      for (const [n, w] of want) extra.set(n, (extra.get(n) ?? 0) - w);
      nested = Math.max(nested, want.size);
      built = build(g);
    }
  }
  if (nested && clear > 0) {
    const r = measureRoom(built);
    dmin = r.dm;
    nearest = r.nr;
  }
  // a raised piece's planes stay above the host's creases: corners of a plane the host comes
  // through (or within the chamfer and a millimetre of) are raised
  let raised = 0;
  if (hostTree)
    for (let it = 0; it < 12; it++) {
      const want = new Map<string, number>();
      const room = ((st.chamfer ?? 2) + 1) / 1000;
      built.polys.forEach((q) => {
        const ps = q.ids.map((i) => built.P[i]);
        const n = polyNormal(ps);
        let need = 0;
        for (let k = 1; k + 1 < ps.length; k++)
          for (const [u, v] of [
            [1 / 3, 1 / 3],
            [0.6, 0.2],
            [0.2, 0.6],
            [0.2, 0.2],
            [0.45, 0.45],
            [0.1, 0.45],
            [0.45, 0.1],
          ]) {
            const s = add3(
              add3(scale3(ps[0], 1 - u - v), scale3(ps[k], u)),
              scale3(ps[k + 1], v),
            );
            const h = hostHeight(s, n);
            if (h !== null) need = Math.max(need, h + room);
          }
        if (need > 0.0002)
          for (const i of q.ids) {
            const nm = built.names[i].replace(/^R\./, "");
            want.set(nm, Math.max(want.get(nm) ?? 0, need * 1000));
          }
      });
      if (!want.size) break;
      for (const [n, w] of want) extra.set(n, (extra.get(n) ?? 0) + w);
      raised = extra.size;
      built = build(g);
    }
  if (built.over.length)
    throw new Error(
      `armour stated ${name}: ${built.over.length} bends over ${foldMax} deg inside a zone: ${built.over.slice(0, 8).join("; ")}${built.over.length > 8 ? "; ..." : ""}; move corners, split the zone, or state folds with a reason`,
    );
  const piece = finish(body, built.m, {
    name,
    bone: spec.bone,
    layer: spec.layer,
    spec,
    thickness: (st.rim ?? 6) / 1000,
    t0,
  }) as StatedPiece;
  piece.stated = { names: built.names, P: built.P, bends: built.bends };
  const planes = built.polys.length;
  const ms = Math.round(performance.now() - t0);
  piece.reply = `armour stated ${name}: ${half.length} corners stated (${built.names.length} with the mirror), ${planes} planes, ${piece.triangles.length / 3} triangles on ${spec.bone}; planes flat within ${(built.flatWorst * 1000).toFixed(1)} mm, corners moved up to ${(built.moveWorst * 1000).toFixed(1)} mm to flatten; bends inside zones under ${Math.ceil(built.worst)} deg${built.used.size ? ` (more where stated: ${[...built.used].map(([w, a]) => `${w} ${Math.ceil(a)} deg`).join(", ")})` : ""}${built.grooves ? `; ${built.grooves} groove edges ${st.grooves!.width} x ${st.grooves!.depth} mm` : ""}${host ? `; raised on ${host.name}${raised ? ` (${raised} corners lifted clear of its creases, up to ${Math.max(...extra.values()).toFixed(1)} mm)` : ""}` : `; rim ${st.rim ?? 6} mm`}; frame scale x${sx.toFixed(3)} y${sy.toFixed(3)} z${sz.toFixed(3)}${clear > 0 ? `; nearest body point ${(dmin * 1000).toFixed(1)} mm${g !== 1 ? ` (scaled x${g.toFixed(3)} for ${clear * 1000} mm)` : ""}${pushed ? ` (${pushed} corners pushed out for ${clear * 1000} mm)` : ""}` : ""}${spec.nest?.length ? `; nested in ${spec.nest.map((x) => `${x.in} by ${x.mm} mm`).join(", ")}${nested ? ` (${nested} corners drawn in)` : ""}` : ""}${fb ? `; frame along ${st.side === "right" ? fb.replace(/\.L$/, ".R") : fb}` : ""}, ${ms} ms`;
  if (spec.facts === "helmet") {
    const lo = [Infinity, Infinity, Infinity],
      hi = [-Infinity, -Infinity, -Infinity];
    for (let v = 0; v < piece.positions.length / 3; v++)
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], piece.positions[3 * v + k]);
        hi[k] = Math.max(hi[k], piece.positions[3 * v + k]);
      }
    const W = hi[0] - lo[0],
      L = hi[2] - lo[2],
      H = hi[1] - lo[1];
    const drop = pointOf(body, { landmark: "chin" })[1] - lo[1];
    piece.helmetFacts = { W, L, H, drop, dmin, scale: g };
    piece.reply += `\nhelmet ${name}: ${Math.round(W * 1000)} wide x ${Math.round(L * 1000)} long x ${Math.round(H * 1000)} high mm, length over width ${(L / W).toFixed(2)}, chin point ${Math.round(drop * 1000)} mm below the chin, nearest head point ${(dmin * 1000).toFixed(1)} mm (at height ${nearest[1].toFixed(3)} m, ${Math.round((nearest[2] - O[2]) * 1000)} mm before the origin, ${Math.round(Math.abs(nearest[0] - O[0]) * 1000)} mm aside)`;
  }
  return piece;
}
