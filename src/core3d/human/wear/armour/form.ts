// Forms: the bulk volumes of armour. A form is a closed faceted solid in one bone's frame, bound
// wholly to that bone: rings of nodes at stations along an axis (the same angles in every ring,
// so the bands are quads), each node at the farthest skin under its sector plus a stated standoff
// or at a stated radius, the ends returned inward to just off the skin (no underside shows) or
// capped. Plates are then built on a form (`on`): outlines in the form's chart (degrees round the
// axis from the front toward the left, and 0..1 along it) cut into cells by seams, each cell a
// closed plate with a side wall down to the form, a chamfer facet and a flat top per form face;
// raised levels and bosses on a plate. No plate is soft-bound and none takes a corrective.
import type { V3 } from "../../../rig/math.ts";
import type { WearBody, WearDir, WearPoint } from "../body.ts";
import {
  add3,
  cross3,
  dirOf,
  dot3,
  leafSet,
  len3,
  pointOf,
  scale3,
  sub3,
  unit3,
} from "../body.ts";
import type { Layer, WearPiece } from "../soft.ts";
import { ROLE, finishPiece } from "../soft.ts";
import { makeAnchors } from "../anchor.ts";
import { crossPairs } from "../cross.ts";
import type { ArmourPiece } from "./plate.ts";
import { FACE } from "./plate.ts";

/** A ring node: `[degrees, standoff m]` over the skin under its sector, or `[degrees, { r }]` a radius in metres. */
export type FormNode = [number, number | { r: number }];

export interface FormStation {
  /** Along the axis, 0 (from) to 1 (to). */
  at: number;
  ring: FormNode[];
}

/** How a form's end is closed: returned inward to 4 mm off the skin, a flat cap, or left open. */
export type FormEnd = "return" | "cap" | "open";

export interface FormSpec {
  name: string;
  kind: "armour";
  layer?: Layer;
  /** The one bone the whole form is bound to. */
  bone: string;
  axis: { from: WearPoint; to: WearPoint };
  /** Direction of 0 degrees (square to the axis). */
  front: WearDir;
  /** Body regions the rings are fitted over (rays meet only these). */
  regions: string[];
  /** 2 or more stations, increasing `at`, the same node angles in each. */
  stations: FormStation[];
  ends?: { from?: FormEnd; to?: FormEnd };
  /**
   * An open ring: no band from the last node round to the first; both side edges return inward
   * to just off the skin (a front or a back half, open at the armpits).
   */
  open?: boolean;
  /** What lies on the skin under the form (an under-suit), metres (default 0.003). */
  under?: number;
  /**
   * Limbs the rings keep off (an arm beside the trunk): each bone taken as a capsule round its
   * segment (radius from the skin bound to it); a node never comes nearer than `gap` m (default
   * 0.01); `nodes`: only the nodes at these angles (default every node).
   */
  avoid?: { bones: string[]; gap?: number; nodes?: number[] };
  /** Largest fold across one band quad, degrees (default 8). */
  foldMax?: number;
  /**
   * Bands allowed to fold more, each with its reason (a socket, a ridge): the bands between
   * stations whose `at` lie within `at` and nodes whose angles lie within `deg`, up to `max`.
   */
  folds?: {
    at: [number, number];
    deg: [number, number];
    max: number;
    why: string;
  }[];
  /** Paint family (default "form": the dark level the plates sit on). */
  family?: string;
  /**
   * The designed shape from traced silhouettes: when given, a node stated as a standoff stands
   * on the shape (its ray from the axis met with the section there), never nearer the skin than
   * the standoff; a stated radius `{ r }` stays as stated.
   */
  shape?: ShapeSpec;
}

/**
 * A shape from three silhouettes, along the form's axis (`t` 0 at the first point, 1 at the
 * second): the side outline (front and back of the section, along the form's front, from the
 * axis), the front outline (half width across) and the top outline as an egg (where along the
 * section it is widest, 0 at the back, 1 at the front; how full: 2 an ellipse, more fuller).
 * Lengths are in `unit` metres (a body measure, so the design scales with the body).
 */
export interface ShapeSpec {
  /** Metres per unit (default 1); "axis": the form's axis length. */
  unit?: number | "axis";
  /** `[t, front, back]` from the axis along the form's front; back `null`: hug the skin. */
  side: [number, number, number | null][];
  /** `[t, half width]`. */
  front: [number, number][];
  /** `[t, widest at]` (default 0.45 everywhere). */
  egg?: [number, number][];
  /** Fullness of the section (default 2.4). */
  round?: number;
  /** Standoff over the skin where the side's back is `null`, metres (default 0.012). */
  hug?: number;
  /** Pits pressed into the shape (eye sockets): nodes within `at` (t) and `deg`, `depth` m in. */
  dents?: { at: [number, number]; deg: [number, number]; depth: number }[];
}

/** Linear look-up in `[t, ...values]` rows at t, value column `c`. */
function lookup(
  rows: (number | null)[][],
  t: number,
  c: number,
): number | null {
  if (!rows.length) return null;
  if (t <= (rows[0][0] as number)) return rows[0][c];
  for (let i = 0; i + 1 < rows.length; i++) {
    const a = rows[i][0] as number,
      b = rows[i + 1][0] as number;
    if (t <= b) {
      const va = rows[i][c],
        vb = rows[i + 1][c];
      if (va === null || vb === null) return t - a < b - t ? va : vb;
      return va + ((vb - va) * (t - a)) / (b - a || 1);
    }
  }
  return rows[rows.length - 1][c];
}

/**
 * The shape's section at t, as a loop in (across, front) metres, and the distance from the axis
 * to its border along a direction at `deg` (0 front, + toward the left).
 */
export function shapeSection(
  sh: ShapeSpec,
  t: number,
  hugBack: () => number,
): { loop: [number, number][]; rayAt: (deg: number) => number } {
  const u = typeof sh.unit === "number" ? sh.unit : 1;
  const zf = (lookup(sh.side, t, 1) as number) * u;
  const zbRaw = lookup(sh.side, t, 2);
  const zb = zbRaw === null ? -hugBack() : zbRaw * u;
  const w = (lookup(sh.front, t, 1) as number) * u;
  const tm = Math.min(
    0.85,
    Math.max(0.15, (sh.egg ? lookup(sh.egg, t, 1) : 0.45) ?? 0.45),
  );
  const a = Math.log(0.5) / Math.log(tm);
  const ex = 2 / (sh.round ?? 2.4);
  const n = 48;
  const right: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const q = i / n;
    const x = w * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(q, a))), ex);
    right.push([x, zb + q * (zf - zb)]);
  }
  const loop: [number, number][] = [
    ...right,
    ...right
      .slice(1, -1)
      .reverse()
      .map(([x, z]) => [-x, z] as [number, number]),
  ];
  const rayAt = (deg: number) => {
    const dx = Math.sin(rad(deg)),
      dz = Math.cos(rad(deg));
    let best = 0;
    for (let i = 0; i < loop.length; i++) {
      const [x0, z0] = loop[i],
        [x1, z1] = loop[(i + 1) % loop.length];
      const ex1 = x1 - x0,
        ez1 = z1 - z0;
      const den = dx * ez1 - dz * ex1;
      if (Math.abs(den) < 1e-12) continue;
      const r = (x0 * ez1 - z0 * ex1) / den;
      const v = (x0 * dz - z0 * dx) / den;
      if (r > 0 && v >= -1e-9 && v <= 1 + 1e-9) best = Math.max(best, r);
    }
    return best;
  };
  return { loop, rayAt };
}

/** A plate region in the form's chart: `[degrees, along]` points. */
export type ChartLoop = [number, number][];

/** A raised level on a plate (a second or third tier), in the form's chart. */
export interface LevelSpec {
  outline: ChartLoop;
  /** Height over the plate's top, metres (0.003 to 0.03). */
  height: number;
  chamfer?: number;
  family?: string;
}

/** A boss: an n-sided stub standing out of the plate at a chart point (bolts, breather stubs). */
export interface BossSpec {
  at: [number, number];
  /** Across the flats, metres. */
  across: number;
  height: number;
  sides?: number;
  family?: string;
}

export interface FormPlateSpec {
  name: string;
  kind: "armour";
  layer?: Layer;
  /** The form it is built on (an earlier piece of the stack). */
  on: string;
  /** Bone (default the form's). */
  bone?: string;
  outline: ChartLoop;
  /** Wall height over the form, metres (0.008 to 0.03 for a plate, up to 0.15 for a unit). */
  thickness: number;
  /** The edge: a chamfer facet `chamfer` m wide (25 to 40 % of the thickness reads best). */
  edge?: { chamfer: number };
  /** "closed": the side wall runs down to the form and no underside is made (the only kind now). */
  wall?: "closed";
  /** Straight seams through the outline: each `[[deg, along], [deg, along]]` a line; cells shrink by half of `gap` m. */
  seams?: { lines: [[number, number], [number, number]][]; gap?: number };
  /** Height of the plate's foot over the form, metres (default 0; a plate on a plate's top). */
  base?: number;
  levels?: LevelSpec[];
  bosses?: BossSpec[];
  family?: string;
  /** The whole plate is glass: tint, transmission. */
  glass?: { tint?: string; transmission?: number };
}

/** The chart of a built form (plates are placed through it). */
export interface FormChart {
  name: string;
  bone: string;
  O: V3;
  A: V3;
  L: number;
  f: V3;
  s: V3;
  /** Node angles, degrees, increasing, spanning less than 360. */
  angles: number[];
  at: number[];
  /** Node positions and normals per station and angle. */
  P: V3[][];
  N: V3[][];
  /** Mean ring radius, metres (the chart's metric scale round the axis). */
  R: number;
}

export type FormPiece = ArmourPiece & { form: FormChart };

const rad = (d: number) => (d * Math.PI) / 180;

/** The direction round the axis at `deg` (0 front, positive toward the left). */
const dirAt = (c: { f: V3; s: V3 }, deg: number): V3 =>
  add3(scale3(c.f, Math.cos(rad(deg))), scale3(c.s, Math.sin(rad(deg))));

/** Farthest hit of a ray on a triangle soup (Moller-Trumbore), or -1. */
function farHit(
  o: V3,
  d: V3,
  P: ArrayLike<number>,
  tris: number[],
  T: ArrayLike<number>,
  reach: number,
): number {
  let best = -1;
  for (const t of tris) {
    const a: V3 = [P[3 * T[3 * t]], P[3 * T[3 * t] + 1], P[3 * T[3 * t] + 2]];
    const b: V3 = [
      P[3 * T[3 * t + 1]],
      P[3 * T[3 * t + 1] + 1],
      P[3 * T[3 * t + 1] + 2],
    ];
    const c: V3 = [
      P[3 * T[3 * t + 2]],
      P[3 * T[3 * t + 2] + 1],
      P[3 * T[3 * t + 2] + 2],
    ];
    const e1 = sub3(b, a),
      e2 = sub3(c, a);
    const p = cross3(d, e2);
    const det = dot3(e1, p);
    if (Math.abs(det) < 1e-12) continue;
    const inv = 1 / det;
    const tv = sub3(o, a);
    const u = dot3(tv, p) * inv;
    if (u < 0 || u > 1) continue;
    const q = cross3(tv, e1);
    const v = dot3(d, q) * inv;
    if (v < 0 || u + v > 1) continue;
    const dist = dot3(e2, q) * inv;
    if (dist > 0 && dist < reach && dist > best) best = dist;
  }
  return best;
}

/** Body faces of the stated regions. */
function regionTris(body: WearBody, regions: string[]): number[] {
  const leaves = leafSet(body, regions);
  const out: number[] = [];
  for (let t = 0; t < body.triangles.length / 3; t++)
    if (leaves.has(body.leafOfFace[t])) out.push(t);
  if (!out.length)
    throw new Error(
      `armour form: no body faces in regions ${regions.join(", ")}; e.g. chest, upper_back, left_forearm`,
    );
  return out;
}

const triNormal = (a: V3, b: V3, c: V3): V3 => {
  const n = cross3(sub3(b, a), sub3(c, a));
  const l = len3(n);
  return l > 1e-15 ? scale3(n, 1 / l) : [0, 0, 0];
};
const angleBetween = (a: V3, b: V3) =>
  (Math.acos(Math.max(-1, Math.min(1, dot3(a, b)))) * 180) / Math.PI;

/** Mesh under construction: positions, triangles, face kind and family per face (also used by stated models). */
export class MeshB {
  P: number[] = [];
  T: number[] = [];
  kind: number[] = [];
  fam: number[] = [];
  families: string[] = [];
  private key = new Map<string, number>();
  famOf(name: string): number {
    let i = this.families.indexOf(name);
    if (i < 0) ((i = this.families.length), this.families.push(name));
    return i;
  }
  v(p: V3, share = true): number {
    const k = share
      ? `${Math.round(p[0] * 1e5)},${Math.round(p[1] * 1e5)},${Math.round(p[2] * 1e5)}`
      : "";
    if (share) {
      const h = this.key.get(k);
      if (h !== undefined) return h;
    }
    const i = this.P.length / 3;
    this.P.push(p[0], p[1], p[2]);
    if (share) this.key.set(k, i);
    return i;
  }
  tri(a: V3, b: V3, c: V3, kind: number, fam: number, out?: V3) {
    const n = triNormal(a, b, c);
    if (len3(n) === 0) return;
    if (out && dot3(n, out) < 0) [b, c] = [c, b];
    this.T.push(this.v(a), this.v(b), this.v(c));
    this.kind.push(kind);
    this.fam.push(fam);
  }
  quad(a: V3, b: V3, c: V3, d: V3, kind: number, fam: number, out?: V3) {
    // split along the shorter diagonal
    if (len3(sub3(a, c)) <= len3(sub3(b, d))) {
      this.tri(a, b, c, kind, fam, out);
      this.tri(a, c, d, kind, fam, out);
    } else {
      this.tri(a, b, d, kind, fam, out);
      this.tri(b, c, d, kind, fam, out);
    }
  }
}

/** The finished piece: anchors at the nearest body face, bound wholly to `bone`. */
export function finish(
  body: WearBody,
  m: MeshB,
  a: {
    name: string;
    bone: string;
    layer?: Layer;
    spec: unknown;
    thickness: number;
    t0: number;
    glass?: { tint?: string; transmission?: number };
  },
): ArmourPiece {
  const P = Float64Array.from(m.P);
  const T = Uint32Array.from(m.T);
  const nv = P.length / 3;
  const anchors = makeAnchors(nv);
  for (let v = 0; v < nv; v++) {
    const c = body.tree.closest([P[3 * v], P[3 * v + 1], P[3 * v + 2]], 2);
    anchors.tri[v] = Math.max(0, c.tri);
    anchors.bary.set(c.tri >= 0 ? c.bary : [1, 0, 0], 3 * v);
  }
  const faceKind = Uint8Array.from(m.kind);
  const role = new Uint8Array(faceKind.length);
  for (let f = 0; f < role.length; f++)
    role[f] =
      faceKind[f] === FACE.top || faceKind[f] === FACE.glass
        ? ROLE.outer
        : faceKind[f] === FACE.rim
          ? ROLE.rim
          : ROLE.detail;
  const piece = finishPiece(body, {
    name: a.name,
    kind: "rigid",
    layer: a.layer ?? "gear",
    positions: P,
    triangles: T,
    role,
    panel: new Uint16Array(role.length),
    panels: ["main"],
    anchors,
    bone: a.bone,
    t0: a.t0,
  });
  return {
    ...piece,
    faceKind,
    family: Uint16Array.from(m.fam),
    families: m.families,
    lines: { face: [], seg: [], width: [] },
    lame: new Int16Array(role.length).fill(-1),
    emissive: {},
    ...(a.glass
      ? {
          glass: {
            tint: a.glass.tint ?? "#2a3038",
            transmission: a.glass.transmission ?? 0.55,
          },
        }
      : {}),
    surface: { facet: 0, clearance: 0, thickness: a.thickness, lames: 0 },
    overlapEdge: [],
    spec: a.spec as ArmourPiece["spec"],
  };
}

/**
 * Builds a form: `buildForm(body, { name: "cuirass", bone: "upper_chest", axis: { from: { bone:
 * "chest", t: 0 }, to: { bone: "upper_chest", t: 1 } }, front: "front", regions: ["chest",
 * "upper_back"], stations: [{ at: 0, ring: [[0, 0.04], [90, 0.012], ...] }, ...] })`.
 * `under`: pieces under it are not used for the rings (the skin plus `under` m is).
 */
export function buildForm(body: WearBody, spec: FormSpec): FormPiece {
  const t0 = performance.now();
  const name = spec.name;
  if (spec.stations.length < 2)
    throw new Error(`armour form ${name}: 2 or more stations, e.g. at 0 and 1`);
  const O = pointOf(body, spec.axis.from);
  const P1 = pointOf(body, spec.axis.to);
  const L = len3(sub3(P1, O));
  if (!(L > 0.01))
    throw new Error(
      `armour form ${name}: the axis is ${L} m long; state two points apart`,
    );
  const A = scale3(sub3(P1, O), 1 / L);
  const fr = dirOf(body, spec.front);
  const f = unit3(sub3(fr, scale3(A, dot3(fr, A))));
  const s = unit3(cross3(A, f));
  const angles = spec.stations[0].ring.map((n) => n[0]);
  for (let k = 1; k < angles.length; k++)
    if (!(angles[k] > angles[k - 1]))
      throw new Error(
        `armour form ${name}: node angles must increase (${angles.join(", ")})`,
      );
  if (angles[angles.length - 1] - angles[0] >= 360)
    throw new Error(
      `armour form ${name}: node angles span 360 degrees or more`,
    );
  spec.stations.forEach((st, i) => {
    if (
      st.ring.length !== angles.length ||
      st.ring.some((n, k) => n[0] !== angles[k])
    )
      throw new Error(
        `armour form ${name}: station ${i} has other node angles than station 0; use ${angles.join(", ")}`,
      );
    if (i && !(st.at > spec.stations[i - 1].at))
      throw new Error(
        `armour form ${name}: stations must increase along the axis`,
      );
  });
  const tris = regionTris(body, spec.regions);
  const under = spec.under ?? 0.003;
  const N = angles.length;
  const S = spec.stations.length;
  const at = spec.stations.map((x) => x.at);
  const reach = 0.6;
  // the skin under a node: farthest hit over its sector and half the station spacing
  const hitAt = (deg: number, along: number): number => {
    const o = add3(O, scale3(A, along * L));
    return farHit(
      o,
      dirAt({ f, s }, deg),
      body.positions,
      tris,
      body.triangles,
      reach,
    );
  };
  // the skin under a node: over its sector and half the station spacing, the farthest skin
  // point measured along the node's own direction (the section's support), so a wide sector
  // does not push the node out by the width of its neighbours
  const env = (i: number, k: number): number => {
    const da0 = (angles[k] - angles[(k - 1 + N) % N] + 360) % 360;
    const da1 = (angles[(k + 1) % N] - angles[k] + 360) % 360;
    const db0 = i > 0 ? (at[i] - at[i - 1]) / 2 : 0;
    const db1 = i < S - 1 ? (at[i + 1] - at[i]) / 2 : 0;
    let best = -1;
    for (const ua of [-0.5 * da0, -0.25 * da0, 0, 0.25 * da1, 0.5 * da1])
      for (const ub of [-db0, 0, db1]) {
        const hd = hitAt(angles[k] + ua, at[i] + ub);
        if (hd > 0) best = Math.max(best, hd * Math.cos(rad(ua)));
      }
    return best;
  };
  // the limbs kept off, as capsules: segment and radius (the skin bound to the bone, 80th centile)
  const caps = (spec.avoid?.bones ?? []).map((bn) => {
    const bi = body.skeleton.byName.get(bn);
    if (bi === undefined)
      throw new Error(
        `armour form ${name}: no bone "${bn}" to keep off; e.g. upper_arm.L`,
      );
    const bone = body.skeleton.bones[bi];
    const h = bone.head as V3,
      t = bone.tail as V3;
    const seg = sub3(t, h);
    const sl = dot3(seg, seg);
    const dist = (p: V3) => {
      const u = Math.max(0, Math.min(1, dot3(sub3(p, h), seg) / sl));
      return len3(sub3(p, add3(h, scale3(seg, u))));
    };
    const ds: number[] = [];
    const nvb = body.positions.length / 3;
    const IN = body.weights.joints.length / nvb;
    for (let v = 0; v < nvb; v++)
      for (let q = 0; q < IN; q++)
        if (
          body.weights.joints[v * IN + q] === bi &&
          body.weights.shares[v * IN + q] >= 0.6
        )
          ds.push(
            dist([
              body.positions[3 * v],
              body.positions[3 * v + 1],
              body.positions[3 * v + 2],
            ]),
          );
    ds.sort((x, y) => x - y);
    return { dist, r: ds.length ? ds[Math.floor(ds.length * 0.8)] : 0.05 };
  });
  const gap = spec.avoid?.gap ?? 0.01;
  const room = (i: number, k: number, r0: number): number => {
    if (!caps.length) return r0;
    if (spec.avoid?.nodes && !spec.avoid.nodes.includes(angles[k])) return r0;
    const o = add3(O, scale3(A, at[i] * L));
    const d = dirAt({ f, s }, angles[k]);
    let r = r0;
    while (
      r > 0.02 &&
      caps.some((c) => c.dist(add3(o, scale3(d, r))) < c.r + gap)
    )
      r -= 0.002;
    return r;
  };
  const missing: string[] = [];
  const kept: string[] = [];
  const sh = spec.shape;
  const sections = sh
    ? at.map((t) =>
        shapeSection(
          { ...sh, unit: sh.unit === "axis" ? L : (sh.unit ?? 1) },
          t,
          () => Math.max(0, hitAt(180, t)) + (sh.hug ?? 0.012),
        ),
      )
    : null;
  const R: number[][] = spec.stations.map((st, i) =>
    st.ring.map(([deg, v], k) => {
      let r: number;
      if (typeof v === "object") r = v.r;
      else {
        const e = env(i, k);
        if (e < 0) missing.push(`station ${i} at ${deg} deg`);
        r = Math.max(0, e) + under + v;
        if (sections) {
          let rs = sections[i].rayAt(deg);
          for (const d of sh!.dents ?? [])
            if (
              at[i] >= d.at[0] &&
              at[i] <= d.at[1] &&
              deg >= d.deg[0] &&
              deg <= d.deg[1]
            )
              rs -= d.depth;
          r = Math.max(r, rs);
        }
      }
      const lim = room(i, k, r);
      if (r > lim) {
        kept.push(
          `station ${i} at ${deg} deg (${Math.round(r * 1000)} to ${Math.round(lim * 1000)} mm)`,
        );
        r = lim;
      }
      return r;
    }),
  );
  const fam = spec.family ?? "form";
  const foldMax = spec.foldMax ?? 8;
  const open = spec.open === true;
  const NK = open ? N - 1 : N;
  const ends = {
    from: spec.ends?.from ?? "return",
    to: spec.ends?.to ?? "return",
  };
  // the inner point of a returned edge: just off the skin straight in from a node
  const innerR = R.map((row, i) =>
    row.map((r, k) => {
      const h = hitAt(angles[k], at[i]);
      return h > 0 ? h + under + 0.004 : r * 0.6;
    }),
  );
  const build = () => {
    const P: V3[][] = R.map((row, i) =>
      row.map((r, k) =>
        add3(
          add3(O, scale3(A, at[i] * L)),
          scale3(dirAt({ f, s }, angles[k]), r),
        ),
      ),
    );
    const m = new MeshB();
    const fi = m.famOf(fam);
    // per face: the nodes that place it ([station, node, 1 for a returned inner point])
    const nodesOf: [number, number, number][][] = [];
    const add = (nodes: [number, number, number][], fn: () => void) => {
      const n0 = m.kind.length;
      fn();
      for (let q = n0; q < m.kind.length; q++) nodesOf.push(nodes);
    };
    let worstFold = 0;
    let worstAt = "";
    // bands over the limit with no stated reason, and the stated ones used
    const over: string[] = [];
    const allowed = new Map<string, number>();
    const Nn: V3[][] = P.map((row) => row.map(() => [0, 0, 0] as V3));
    for (let i = 0; i + 1 < S; i++)
      for (let k = 0; k < NK; k++) {
        const k1 = (k + 1) % N;
        const a = P[i][k],
          b = P[i][k1],
          c = P[i + 1][k1],
          d = P[i + 1][k];
        const mid = scale3(add3(add3(a, b), add3(c, d)), 0.25);
        const ax = add3(O, scale3(A, dot3(sub3(mid, O), A)));
        const out = sub3(mid, ax);
        const n1 = triNormal(a, b, c),
          n2 = triNormal(a, c, d);
        const fold = Math.min(
          angleBetween(n1, n2),
          angleBetween(triNormal(a, b, d), triNormal(b, c, d)),
        );
        const band = `stations ${i} to ${i + 1} at ${angles[k]} to ${angles[k1]} deg`;
        const rule = (spec.folds ?? []).find(
          (f) =>
            at[i] >= f.at[0] - 1e-9 &&
            at[i + 1] <= f.at[1] + 1e-9 &&
            angles[k] >= f.deg[0] &&
            angles[k1] <= f.deg[1],
        );
        if (rule && fold > foldMax) {
          if (fold > rule.max)
            over.push(
              `${band} ${fold.toFixed(1)} deg (over ${rule.max} for ${rule.why})`,
            );
          else
            allowed.set(rule.why, Math.max(allowed.get(rule.why) ?? 0, fold));
        } else if (fold > foldMax) over.push(`${band} ${fold.toFixed(1)} deg`);
        else if (fold > worstFold)
          ((worstFold = fold), (worstAt = `the band between ${band}`));
        add(
          [
            [i, k, 0],
            [i, k1, 0],
            [i + 1, k1, 0],
            [i + 1, k, 0],
          ],
          () => m.quad(a, b, c, d, FACE.top, fi, out),
        );
        let qn = add3(n1, n2);
        if (dot3(qn, out) < 0) qn = scale3(qn, -1);
        for (const [ii, kk] of [
          [i, k],
          [i, k1],
          [i + 1, k1],
          [i + 1, k],
        ])
          Nn[ii][kk] = add3(Nn[ii][kk], qn);
      }
    const Nu: V3[][] = Nn.map((row) => row.map((n) => unit3(n)));
    const innerAt = (i: number, k: number): V3 =>
      add3(
        add3(O, scale3(A, at[i] * L)),
        scale3(
          dirAt({ f, s }, angles[k]),
          Math.min(R[i][k] - 0.004, innerR[i][k]),
        ),
      );
    if (open)
      for (const k of [0, N - 1])
        for (let i = 0; i + 1 < S; i++) {
          const tang = sub3(P[i][k], P[i][k === 0 ? 1 : N - 2]);
          add(
            [
              [i, k, 1],
              [i + 1, k, 1],
            ],
            () =>
              m.quad(
                P[i][k],
                P[i + 1][k],
                innerAt(i + 1, k),
                innerAt(i, k),
                FACE.rim,
                fi,
                tang,
              ),
          );
        }
    for (const [which, i, sign] of [
      ["from", 0, -1],
      ["to", S - 1, 1],
    ] as const) {
      const how = ends[which];
      const out = scale3(A, sign);
      if (how === "cap") {
        const c = scale3(
          P[i].reduce((x, y) => add3(x, y), [0, 0, 0] as V3),
          1 / N,
        );
        for (let k = 0; k < NK; k++)
          add(
            [
              [i, k, 0],
              [i, (k + 1) % N, 0],
            ],
            () => m.tri(c, P[i][k], P[i][(k + 1) % N], FACE.rim, fi, out),
          );
      } else if (how === "return") {
        for (let k = 0; k < NK; k++) {
          const k1 = (k + 1) % N;
          add(
            [
              [i, k, 1],
              [i, k1, 1],
            ],
            () =>
              m.quad(
                P[i][k],
                P[i][k1],
                innerAt(i, k1),
                innerAt(i, k),
                FACE.rim,
                fi,
                out,
              ),
          );
        }
      }
    }
    return { m, P, Nu, worstFold, worstAt, nodesOf, over, allowed };
  };
  // clear of the skin at rest: a face through the skin of the form's own regions moves its nodes
  // out 3 mm a step (named in the reply); a returned edge through another part (an arm root, the
  // jaw) is shortened toward its node; what is left is counted
  const own = leafSet(body, spec.regions);
  const suitP = new Float64Array(body.positions.length);
  for (let i = 0; i < suitP.length; i++)
    suitP[i] =
      body.positions[i] + body.normals[i] * (Math.max(under, 0.003) + 0.002);
  const moved = new Map<string, number>();
  let built = build();
  for (let it = 0; it < 30; it++) {
    const T = Uint32Array.from(built.m.T);
    const Pf = Float64Array.from(built.m.P);
    const outF = crossPairs(Pf, T, suitP, body.triangles, (t) =>
      own.has(body.leafOfFace[t]),
    ).a;
    const inF = new Set<number>();
    for (const fc of crossPairs(
      Pf,
      T,
      suitP,
      body.triangles,
      (t) => !own.has(body.leafOfFace[t]),
    ).a)
      if (built.nodesOf[fc].some((n) => n[2] === 1)) inF.add(fc);
    if (!outF.size && !inF.size) break;
    const step = new Map<string, number>();
    for (const [set, sgn] of [
      [outF, 1],
      [inF, -1],
    ] as const)
      for (const fc of set)
        for (const [i, k, w] of built.nodesOf[fc])
          if (sgn > 0 || w === 1) step.set(`${i},${k},${w}`, sgn);
    for (const [key, sgn] of step) {
      const [i, k, w] = key.split(",").map(Number);
      if (w === 1) {
        // a returned edge: its inner point moves (out of the skin), never past the node
        innerR[i][k] = Math.min(R[i][k] - 0.004, innerR[i][k] + 0.003);
        continue;
      }
      R[i][k] = Math.max(0.01, R[i][k] + 0.003 * sgn);
      const nk = `${i},${k}`;
      moved.set(nk, (moved.get(nk) ?? 0) + 0.003 * sgn);
    }
    built = build();
  }
  const { m, P, Nu, worstFold, worstAt, over, allowed } = built;
  void worstAt;
  const others = crossPairs(
    Float64Array.from(m.P),
    Uint32Array.from(m.T),
    suitP,
    body.triangles,
    (t) => !own.has(body.leafOfFace[t]),
  );
  if (over.length)
    throw new Error(
      `armour form ${name}: ${over.length} bands fold over ${foldMax} deg: ${over.slice(0, 8).join("; ")}${over.length > 8 ? "; ..." : ""}; move nodes there, add a station, or state folds with a reason`,
    );
  const movedText = [...moved]
    .filter(([, v]) => Math.abs(v) > 1e-9)
    .map(([key, v]) => {
      const [i, k] = key.split(",").map(Number);
      return `station ${i} at ${angles[k]} deg ${v > 0 ? "+" : ""}${Math.round(v * 1000)} mm`;
    });
  const chart: FormChart = {
    name,
    bone: spec.bone,
    O,
    A,
    L,
    f,
    s,
    angles,
    at,
    P,
    N: Nu,
    R: R.flat().reduce((x, y) => x + y, 0) / (S * N),
  };
  const piece = finish(body, m, {
    name,
    bone: spec.bone,
    layer: spec.layer,
    spec,
    thickness: 0,
    t0,
  });
  const ms = Math.round(performance.now() - t0);
  piece.reply = `armour form ${name}: ${S} stations x ${N} nodes on ${spec.bone}, ${piece.triangles.length / 3} faces, axis ${Math.round(L * 1000)} mm, mean radius ${Math.round(chart.R * 1000)} mm, folds under ${Math.ceil(worstFold)} deg${allowed.size ? ` (more where stated: ${[...allowed].map(([w, f]) => `${w} ${Math.ceil(f)} deg`).join(", ")})` : ""}, ends ${ends.from}/${ends.to}${kept.length ? `; kept off ${spec.avoid!.bones.join(", ")} at ${kept.join(", ")}` : ""}${missing.length ? `; no skin under ${missing.join(", ")} (standoff from the axis)` : ""}${movedText.length ? `; moved clear of the skin: ${movedText.join(", ")}` : ""}${others.count ? `; ${others.count} face pairs cross other body parts at rest (keep the nodes off them)` : ""}, ${ms} ms`;
  return { ...piece, form: chart };
}

// ------------------------------------------------------------------ the chart

type C2 = [number, number];

/** Position on the form at chart point (deg, along), `h` m out along the form's normals. */
export function chartPoint(
  c: FormChart,
  deg: number,
  along: number,
  h = 0,
): V3 {
  const { angles, at } = c;
  const N = angles.length;
  let d = deg;
  while (d < angles[0]) d += 360;
  while (d >= angles[0] + 360) d -= 360;
  let k = N - 1;
  for (let j = 0; j + 1 < N; j++)
    if (d < angles[j + 1]) {
      k = j;
      break;
    }
  const k1 = (k + 1) % N;
  const span = (angles[k1] - angles[k] + 360) % 360 || 360;
  const u = ((d - angles[k] + 360) % 360) / span;
  let i = at.length - 2;
  for (let j = 0; j + 1 < at.length; j++)
    if (along < at[j + 1]) {
      i = j;
      break;
    }
  const v = (along - at[i]) / (at[i + 1] - at[i]);
  const q = (ii: number, kk: number) =>
    add3(c.P[ii][kk], scale3(c.N[ii][kk], h));
  const a = q(i, k),
    b = q(i, k1),
    cc = q(i + 1, k1),
    dd = q(i + 1, k);
  // on the same two triangles the form's mesh splits the cell into (its shorter diagonal)
  const lerp3 = (x: V3, y: V3, z: V3, wx: number, wy: number, wz: number): V3 =>
    add3(add3(scale3(x, wx), scale3(y, wy)), scale3(z, wz));
  if (
    len3(sub3(c.P[i][k], c.P[i + 1][k1])) <=
    len3(sub3(c.P[i][k1], c.P[i + 1][k]))
  )
    return u >= v
      ? lerp3(a, b, cc, 1 - u, u - v, v)
      : lerp3(a, cc, dd, 1 - v, u, v - u);
  return u + v <= 1
    ? lerp3(a, b, dd, 1 - u - v, u, v)
    : lerp3(b, cc, dd, 1 - v, u + v - 1, 1 - u);
}

/** The form's normal at a chart point (blended node normals). */
function chartNormal(c: FormChart, deg: number, along: number): V3 {
  const p0 = chartPoint(c, deg, along, 0);
  const p1 = chartPoint(c, deg, along, 0.01);
  return unit3(sub3(p1, p0));
}

// metric chart: u round the axis at the mean radius, v along the axis
const toM = (c: FormChart, p: C2): C2 => [rad(p[0]) * c.R, p[1] * c.L];
const fromM = (c: FormChart, p: C2): C2 => [
  ((p[0] / c.R) * 180) / Math.PI,
  p[1] / c.L,
];

const area2 = (l: C2[]) =>
  l.reduce((s, p, i) => {
    const q = l[(i + 1) % l.length];
    return s + p[0] * q[1] - q[0] * p[1];
  }, 0) / 2;

/** Clip a loop to the half plane where `side(p) >= 0` (Sutherland-Hodgman). */
function clipHalf(l: C2[], side: (p: C2) => number): C2[] {
  const out: C2[] = [];
  for (let i = 0; i < l.length; i++) {
    const a = l[i],
      b = l[(i + 1) % l.length];
    const sa = side(a),
      sb = side(b);
    if (sa >= 0) out.push(a);
    if (sa >= 0 !== sb >= 0) {
      const t = sa / (sa - sb);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return out;
}

/** A loop moved inward by `d` (mitred; anticlockwise loop). */
function inset(l: C2[], d: number): C2[] {
  if (d === 0) return l.map((p) => [p[0], p[1]] as C2);
  const n = l.length;
  const lines = l.map((p, i) => {
    const q = l[(i + 1) % n];
    const e: C2 = [q[0] - p[0], q[1] - p[1]];
    const len = Math.hypot(e[0], e[1]) || 1;
    const nIn: C2 = [-e[1] / len, e[0] / len];
    return { p: [p[0] + nIn[0] * d, p[1] + nIn[1] * d] as C2, e };
  });
  return l.map((_, i) => {
    const a = lines[(i - 1 + n) % n],
      b = lines[i];
    const den = a.e[0] * b.e[1] - a.e[1] * b.e[0];
    if (Math.abs(den) < 1e-12) return b.p;
    const t = ((b.p[0] - a.p[0]) * b.e[1] - (b.p[1] - a.p[1]) * b.e[0]) / den;
    return [a.p[0] + a.e[0] * t, a.p[1] + a.e[1] * t] as C2;
  });
}

/** Ear clipping of a simple anticlockwise loop. */
function earcut(l: C2[]): [number, number, number][] {
  const idx = l.map((_, i) => i);
  const out: [number, number, number][] = [];
  const cr = (a: C2, b: C2, c: C2) =>
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const inTri = (p: C2, a: C2, b: C2, c: C2) =>
    cr(a, b, p) > 1e-14 && cr(b, c, p) > 1e-14 && cr(c, a, p) > 1e-14;
  let guard = 0;
  while (idx.length > 3 && guard++ < 10000) {
    let cut = false;
    for (let i = 0; i < idx.length; i++) {
      const ia = idx[(i - 1 + idx.length) % idx.length],
        ib = idx[i],
        ic = idx[(i + 1) % idx.length];
      const a = l[ia],
        b = l[ib],
        c = l[ic];
      if (cr(a, b, c) <= 1e-14) continue;
      if (
        idx.some(
          (j) => j !== ia && j !== ib && j !== ic && inTri(l[j], a, b, c),
        )
      )
        continue;
      out.push([ia, ib, ic]);
      idx.splice(i, 1);
      cut = true;
      break;
    }
    if (!cut) {
      // degenerate rest: fan it
      for (let i = 1; i + 1 < idx.length; i++)
        out.push([idx[0], idx[i], idx[i + 1]]);
      return out;
    }
  }
  if (idx.length === 3) out.push([idx[0], idx[1], idx[2]]);
  return out;
}

/** Drop repeated points (closer than `eps` in chart units). */
function clean(l: C2[], eps = 1e-9): C2[] {
  const out: C2[] = [];
  for (const p of l) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > eps) out.push(p);
  }
  while (out.length > 1) {
    const a = out[0],
      b = out[out.length - 1];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) > eps) break;
    out.pop();
  }
  return out;
}

/** Grid crossings of a chart segment (parameters in 0..1). */
function crossings(c: FormChart, a: C2, b: C2): number[] {
  const ts: number[] = [];
  for (let k = -1; k <= 1; k++)
    for (const g of c.angles) {
      const x = g + 360 * k;
      if ((a[0] - x) * (b[0] - x) < 0) ts.push((x - a[0]) / (b[0] - a[0]));
    }
  for (const y of c.at)
    if ((a[1] - y) * (b[1] - y) < 0) ts.push((y - a[1]) / (b[1] - a[1]));
  return ts.sort((x, y) => x - y);
}

const lerp2 = (a: C2, b: C2, t: number): C2 => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
];

/** Snap chart points to the form's lattice lines within `tol` m (no sliver cells). */
function snap(c: FormChart, l: C2[], tol = 0.0045): C2[] {
  return l.map(([d, b]) => {
    let dd = d,
      bb = b;
    for (let k = -1; k <= 1; k++)
      for (const g of c.angles) {
        const x = g + 360 * k;
        if (Math.abs(rad(x - d) * c.R) < tol) dd = x;
      }
    for (const y of c.at) if (Math.abs((y - b) * c.L) < tol) bb = y;
    return [dd, bb] as C2;
  });
}

/**
 * One closed plate region on the form: wall from `h0` to `h0 + t - ch`, a chamfer facet to the
 * outline inset by `ch`, a flat top per form face at `h0 + t`. Loops in chart degrees/along.
 */
function plateRegion(
  c: FormChart,
  m: MeshB,
  loopDeg: C2[],
  h0: number,
  t: number,
  ch: number,
  kinds: { top: number; chamfer: number; wall: number },
  fi: number,
  name: string,
) {
  let lm = loopDeg.map((p) => toM(c, p));
  if (area2(lm) < 0) lm = lm.reverse();
  const outer = lm;
  const innerM = inset(outer, ch);
  if (
    ch > 0 &&
    (area2(innerM) <= 0 || Math.abs(area2(innerM)) > Math.abs(area2(outer)))
  )
    throw new Error(
      `armour ${name}: the chamfer ${ch * 1000} mm closes a region of ${Math.round(Math.sqrt(Math.abs(area2(outer))) * 1000)} mm; use a smaller chamfer or a larger outline`,
    );
  const oD = outer.map((p) => fromM(c, p));
  // the inner loop on the lattice lines within 4.5 mm too (no sliver top pieces)
  const iD = snap(
    c,
    innerM.map((p) => fromM(c, p)),
  );
  const at = (p: C2, h: number) => chartPoint(c, p[0], p[1], h);
  const nrm = (p: C2) => chartNormal(c, p[0], p[1]);
  // top: the inner loop cut by the lattice cells, each piece flat
  const N = c.angles.length;
  const cellsA: [number, number][] = [];
  for (let k = -1; k <= 1; k++)
    for (let j = 0; j < N; j++) {
      const a0 = c.angles[j] + 360 * k;
      const a1 = (j + 1 < N ? c.angles[j + 1] : c.angles[0] + 360) + 360 * k;
      cellsA.push([a0, a1]);
    }
  const bounds = [-Infinity, ...c.at.slice(1, -1), Infinity];
  const minA = Math.min(...iD.map((p) => p[0])),
    maxA = Math.max(...iD.map((p) => p[0]));
  for (const [a0, a1] of cellsA) {
    if (a1 <= minA || a0 >= maxA) continue;
    for (let i = 0; i + 1 < bounds.length; i++) {
      const b0 = bounds[i],
        b1 = bounds[i + 1];
      let piece = clipHalf(iD, (p) => p[0] - a0);
      piece = clipHalf(piece, (p) => a1 - p[0]);
      if (b0 > -Infinity) piece = clipHalf(piece, (p) => p[1] - b0);
      if (b1 < Infinity) piece = clipHalf(piece, (p) => b1 - p[1]);
      piece = clean(piece);
      if (piece.length < 3) continue;
      const pm = piece.map((p) => toM(c, p));
      if (Math.abs(area2(pm)) < 1e-9) continue;
      const loop = area2(pm) < 0 ? piece.reverse() : piece;
      const loopM = loop.map((p) => toM(c, p));
      const mid: C2 = [
        loop.reduce((s, p) => s + p[0], 0) / loop.length,
        loop.reduce((s, p) => s + p[1], 0) / loop.length,
      ];
      const out = nrm(mid);
      for (const [x, y, z] of earcut(loopM))
        m.tri(
          at(loop[x], h0 + t),
          at(loop[y], h0 + t),
          at(loop[z], h0 + t),
          kinds.top,
          fi,
          out,
        );
    }
  }
  // chamfer and wall, each edge cut where it crosses the lattice
  const n = oD.length;
  for (let e = 0; e < n; e++) {
    const oa = oD[e],
      ob = oD[(e + 1) % n],
      ia = iD[e],
      ib = iD[(e + 1) % n];
    // cut where the outer edge crosses the lattice (the foot follows the form), and where the
    // inner edge does unless that is within 4.5 mm of another cut (no sliver facets)
    const lenE = Math.min(
      len3(sub3(at(oa, h0), at(ob, h0))),
      len3(sub3(at(ia, h0), at(ib, h0))),
    );
    const ts = [0, ...crossings(c, oa, ob), 1];
    for (const t of crossings(c, ia, ib))
      if (ts.every((u) => Math.abs(u - t) * lenE >= 0.0045)) ts.push(t);
    ts.sort((x, y) => x - y);
    for (let q = 0; q + 1 < ts.length; q++) {
      const o0 = lerp2(oa, ob, ts[q]),
        o1 = lerp2(oa, ob, ts[q + 1]);
      const i0 = lerp2(ia, ib, ts[q]),
        i1 = lerp2(ia, ib, ts[q + 1]);
      const midO = lerp2(o0, o1, 0.5);
      const midI = lerp2(i0, i1, 0.5);
      // outward: from the inner loop toward the outer, in the surface
      const outDir = sub3(at(midO, h0 + t), at(midI, h0 + t));
      const up = nrm(midO);
      const wallOut = len3(outDir) > 1e-9 ? unit3(outDir) : up;
      m.quad(
        at(o0, h0),
        at(o1, h0),
        at(o1, h0 + t - ch),
        at(o0, h0 + t - ch),
        kinds.wall,
        fi,
        wallOut,
      );
      if (ch > 0)
        m.quad(
          at(o0, h0 + t - ch),
          at(o1, h0 + t - ch),
          at(i1, h0 + t),
          at(i0, h0 + t),
          kinds.chamfer,
          fi,
          unit3(add3(wallOut, up)),
        );
    }
  }
}

/** The outline cut by the seam lines into cells, each shrunk by half the gap (chart degrees). */
function seamCells(
  c: FormChart,
  outline: C2[],
  seams: FormPlateSpec["seams"],
): C2[][] {
  let cells: C2[][] = [outline];
  if (!seams) return cells;
  for (const [p, q] of seams.lines) {
    const pm = toM(c, p),
      qm = toM(c, q);
    const side = (x: C2) => {
      const xm = toM(c, x);
      return (
        (qm[0] - pm[0]) * (xm[1] - pm[1]) - (qm[1] - pm[1]) * (xm[0] - pm[0])
      );
    };
    const next: C2[][] = [];
    for (const cell of cells)
      for (const half of [
        clipHalf(cell, side),
        clipHalf(cell, (x) => -side(x)),
      ]) {
        const h = clean(half);
        if (h.length >= 3 && Math.abs(area2(h.map((x) => toM(c, x)))) > 1e-7)
          next.push(h);
      }
    cells = next;
  }
  const g = (seams.gap ?? 0.006) / 2;
  return cells.map((cell) => {
    let lm = cell.map((x) => toM(c, x));
    if (area2(lm) < 0) lm = lm.reverse();
    return inset(lm, g).map((x) => fromM(c, x));
  });
}

/** Refuse an outline edge shorter than `min` m (no slivers). */
function checkEdges(c: FormChart, l: C2[], min: number, name: string) {
  const lm = l.map((p) => toM(c, p));
  lm.forEach((p, i) => {
    const q = lm[(i + 1) % lm.length];
    const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (d < min)
      throw new Error(
        `armour ${name}: outline edge ${i} from [${l[i].map((x) => x.toFixed(2))}] is ${(d * 1000).toFixed(1)} mm long; edges must be ${min * 1000} mm or more (merge the two points)`,
      );
  });
}

/**
 * A plate on a form: `buildFormPlate(body, { name: "chest", on: "cuirass", outline: [[-70, 0.1],
 * [70, 0.1], [70, 0.9], [-70, 0.9]], thickness: 0.016, edge: { chamfer: 0.005 }, seams: { lines:
 * [[[0, 0], [0, 1]]], gap: 0.006 } }, under)`; the form is found by name in `under`.
 */
export function buildFormPlate(
  body: WearBody,
  spec: FormPlateSpec,
  under: WearPiece[],
): ArmourPiece {
  const t0 = performance.now();
  const name = spec.name;
  const host = under.find((u) => u.name === spec.on) as FormPiece | undefined;
  if (!host || !host.form)
    throw new Error(
      `armour ${name}: no form "${spec.on}" under it; build the form earlier in the stack and name it in over`,
    );
  const c = host.form;
  const t = spec.thickness;
  if (!(t >= 0.002 && t <= 0.15))
    throw new Error(
      `armour ${name}: thickness ${t} m; use 0.008 to 0.03 for a plate (up to 0.15 for a unit on a plate), e.g. 0.015`,
    );
  const ch = spec.edge?.chamfer ?? 0;
  if (ch < 0 || ch >= t)
    throw new Error(
      `armour ${name}: chamfer ${ch} m must be under the thickness ${t} m (25 to 40 % of it reads best)`,
    );
  const m = new MeshB();
  const fi = m.famOf(spec.family ?? "plate");
  const kinds = spec.glass
    ? { top: FACE.glass, chamfer: FACE.glass, wall: FACE.glass }
    : { top: FACE.top, chamfer: FACE.rim, wall: FACE.panelRim };
  const outline = snap(c, spec.outline);
  checkEdges(c, outline, 0.004, name);
  // the foot stands 1.5 mm off the form: closed to the eye, never through it
  const h0 = (spec.base ?? 0) + 0.0015;
  const cells = seamCells(c, outline, spec.seams);
  for (const cell of cells) plateRegion(c, m, cell, h0, t, ch, kinds, fi, name);
  for (const lv of spec.levels ?? []) {
    const lo = snap(c, lv.outline);
    checkEdges(c, lo, 0.004, `${name} level`);
    const lc = lv.chamfer ?? Math.min(lv.height - 0.004, 0.004);
    plateRegion(
      c,
      m,
      lo,
      h0 + t - 0.0005,
      lv.height + 0.0005,
      lc,
      { top: FACE.top, chamfer: FACE.rim, wall: FACE.panelRim },
      m.famOf(lv.family ?? spec.family ?? "plate"),
      `${name} level`,
    );
  }
  for (const bs of spec.bosses ?? []) {
    const n = bs.sides ?? 6;
    const fb = m.famOf(bs.family ?? "fittings");
    const base = chartPoint(c, bs.at[0], bs.at[1], h0 + t - 0.001);
    const up = chartNormal(c, bs.at[0], bs.at[1]);
    const tg = unit3(
      sub3(
        chartPoint(c, bs.at[0] + 1, bs.at[1], h0 + t),
        chartPoint(c, bs.at[0] - 1, bs.at[1], h0 + t),
      ),
    );
    const bt = unit3(cross3(up, tg));
    const r = bs.across / 2 / Math.cos(Math.PI / n);
    const ring = (h: number) =>
      Array.from({ length: n }, (_, k) => {
        const a = (2 * Math.PI * k) / n;
        return add3(
          add3(base, scale3(up, h)),
          add3(scale3(tg, r * Math.cos(a)), scale3(bt, r * Math.sin(a))),
        );
      });
    const lo = ring(0),
      hi = ring(bs.height + 0.001);
    const top = add3(base, scale3(up, bs.height + 0.001));
    for (let k = 0; k < n; k++) {
      const k1 = (k + 1) % n;
      const mid = scale3(add3(lo[k], lo[k1]), 0.5);
      m.quad(lo[k], lo[k1], hi[k1], hi[k], FACE.fastener, fb, sub3(mid, base));
      m.tri(top, hi[k], hi[k1], FACE.fastener, fb, up);
    }
  }
  const piece = finish(body, m, {
    name,
    bone: spec.bone ?? c.bone,
    layer: spec.layer,
    spec,
    thickness: t,
    t0,
    glass: spec.glass,
  });
  const ms = Math.round(performance.now() - t0);
  piece.reply = `armour ${name}: on ${c.name}, ${cells.length} plate${cells.length > 1 ? "s" : ""}${spec.levels?.length ? ` + ${spec.levels.length} raised level${spec.levels.length > 1 ? "s" : ""}` : ""}${spec.bosses?.length ? ` + ${spec.bosses.length} bosses` : ""}, wall ${Math.round(t * 1000)} mm, chamfer ${Math.round(ch * 1000)} mm, ${piece.triangles.length / 3} faces, bound to ${spec.bone ?? c.bone}, ${ms} ms`;
  return piece;
}
