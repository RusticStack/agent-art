// Armour plates: a plate is drawn by its outline in a body region's own surface coordinates (round
// a limb or the trunk: degrees round an axis and the fraction along it; over a dome: degrees round
// a pole and degrees down from it), lifted to a designed surface (the body, and the layers under,
// cast along rays from the axis or centre, then faired: smoothed over `smooth` metres and held
// `clearance` off everything under it), meshed in rings of `facet` metres (large flat facets, no
// copy of the body's triangles), given thickness and an edge (square, bevel, rolled, lip), raised
// inset panels, panel lines and vents (kept as lines for the paint's grooves), fasteners, a cloth
// pad under it, and, over a joint, split into overlapping lames bound between two or more bones
// so the overlap holds as the joint bends. Our own meshes: no kernel call.
import type { V3 } from "../../../rig/math.ts";
import { INFLUENCES } from "../../../rig/weights.ts";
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
import { makeAnchors } from "../anchor.ts";
import type { Layer, WearPiece } from "../soft.ts";
import { ROLE, finishPiece } from "../soft.ts";
import { mirrored } from "../pieces.ts";
import { TriTree } from "../../../rig/geom.ts";
import type { FacetSpec, Lattice } from "./facets.ts";
import {
  envelope,
  latticeAt,
  latticeFacts,
  latticeMesh,
  makeLattice,
  nearestNode,
} from "./facets.ts";

// ------------------------------------------------------------------ statements

/**
 * A direction, toward a body region's middle (squared off the axis): `{ region: "left_hand_back" }`,
 * or square to two directions: `{ cross: [a, b] }` (a x b: the back of a finger from its bone and
 * the line across the knuckles).
 */
export type FrameDir =
  WearDir | { region: string } | { cross: [WearDir, WearDir] };

/**
 * Where a plate's coordinates live.
 * - `wrap`: round an axis from `from` to `to` (points inside the limb or trunk); a point is
 *   `[around, along]`: degrees round the axis (0 toward `front`, 90 toward `side`) and the fraction
 *   from `from` (0) to `to` (1), below 0 or past 1 allowed.
 * - `cap`: over a dome round `centre`; a point is `[around, down]`: degrees round the `pole`
 *   (0 toward `front`, 90 toward `side`) and degrees down from the pole.
 */
export type ArmourFrame =
  | {
      wrap: {
        from: WearPoint;
        to: WearPoint;
        front?: FrameDir;
        side?: WearDir;
      };
    }
  | {
      cap: {
        centre: WearPoint;
        pole: WearDir;
        front?: FrameDir;
        side?: WearDir;
      };
    };

/** A closed outline in frame coordinates, or a box `[a0, a1, b0, b1]` with corners cut by `cut: [da, db]`. */
export type Outline =
  | [number, number][]
  | { box: [number, number, number, number]; cut?: [number, number] };

/** The plate's edge: square, a bevel of `bevel` m, a rolled bead of `roll` m, a turned-out `lip` of m. */
export type EdgeSpec =
  "square" | { bevel: number } | { roll: number } | { lip: number };

/** A panel line (a groove in the paint's normal map and a darker line), in frame coordinates. */
export interface LineSpec {
  points: [number, number][];
  closed?: boolean;
  /** Groove width, metres (default 0.0015). */
  width?: number;
}

/** A raised panel on the plate (`height` > 0), or a sunk one (`height` < 0: a closed groove and a darker fill). */
export interface InsetSpec {
  outline: Outline;
  height: number;
  edge?: EdgeSpec;
  /** A lit strip (its own emissive material). */
  emissive?: string;
  /** Paint family of the panel (default the plate's). */
  family?: string;
}

/** Slots of a vent: `count` grooves `length` m long, `spacing` m apart, centred at `at`, turned `turn` degrees. */
export interface VentSpec {
  at: [number, number];
  count: number;
  length: number;
  spacing: number;
  turn?: number;
}

/** Bolt heads: at stated points, and/or round the rim every `every` m, `inset` m inside the edge. */
export interface FastenerSpec {
  at?: [number, number][];
  rim?: { every: number; inset?: number };
  /** Head across, metres (default 0.008). */
  size?: number;
  /** Head height, metres (default 0.0025). */
  height?: number;
}

/**
 * Lames over a joint: the outline split along its `along` coordinate into `count` bands that
 * overlap by `overlap` (in frame units), each a little tilted so its lower edge lies on the next
 * one; each lame bound between `bones` (first lame wholly to the first bone, last to the last).
 */
export interface LameSpec {
  count: number;
  overlap: number;
  bones: string[];
  /** Room between two lames where they overlap, metres (default 0.0015). */
  gap?: number;
  /** Share of the first bone per lame (default a straight run from the first bone to the last). */
  blend?: number[];
}

export interface ArmourSpec {
  name: string;
  kind: "armour";
  layer?: Layer;
  frame: ArmourFrame;
  outline: Outline;
  /** The bone it is bound to (lames: their own bones). */
  bone: string;
  /** Body regions the surface is fitted to (default every region the rays meet). */
  regions?: string[];
  /** Room between the plate and what is under it, metres (default 0.006). */
  clearance?: number;
  /** Plate thickness, metres (default 0.005). */
  thickness?: number;
  /** Facet size, metres (default 0.03). */
  facet?: number;
  /** Fairing: the surface is smoothed over this many metres (default 0.05). */
  smooth?: number;
  /** Extra rise in the middle (0 at the edge), metres (default 0). */
  bulge?: number;
  /** Ridge along the middle of `along` (wrap) or front to back (cap): height m, half width in frame units. */
  ridge?: { height: number; width: number; at?: number };
  edge?: EdgeSpec;
  lines?: LineSpec[];
  insets?: InsetSpec[];
  vents?: VentSpec[];
  fasteners?: FastenerSpec;
  lames?: LameSpec;
  /** Cloth padding under the plate: thickness m, how far past the plate's outline it shows (frame units). */
  pad?: { thickness: number; margin?: number };
  /** The whole piece is glass (a visor or face shield): tint #rrggbb, transmission 0..1. */
  glass?: { tint?: string; transmission?: number };
  /** Paint family name (default "plate"): pieces of one family share a material. */
  family?: string;
  /** Reach of the rays, metres (default 0.4). */
  reach?: number;
  /**
   * Angular shell: the surface is built from flat panels on a lattice of stated lines (frame
   * coordinates), lifted just over what is under it at `clearance`; creases between panels stay
   * sharp. `bulge` and `ridge` then raise the lattice nodes, `lift` single nodes.
   */
  facets?: FacetSpec;
  /**
   * How it moves: `"bone"` (default) rigid on `bone` (or its lames' bones); `"body"` follows the
   * body under it (its anchors read the body's weights, as cloth does): a carrier, a glove, a
   * pauldron strapped over the deltoid (its lames then follow the body too).
   */
  bind?: "bone" | "body";
  /** A raised rim along the outline: `width` m inward, standing `height` m over the plate. */
  rim?: { width: number; height: number; family?: string };
}

/** Face kinds of an armour piece (paint and materials). */
export const FACE = {
  top: 0,
  inner: 1,
  rim: 2,
  panel: 3,
  panelRim: 4,
  fastener: 5,
  pad: 6,
  glass: 7,
  emissive: 8,
} as const;
export const FACE_NAMES = [
  "top",
  "inner",
  "rim",
  "panel",
  "panel_rim",
  "fastener",
  "pad",
  "glass",
  "emissive",
];

export interface ArmourPiece extends WearPiece {
  /** Per face: FACE value. */
  faceKind: Uint8Array;
  /** Per face: paint family index into `families`. */
  family: Uint16Array;
  families: string[];
  /** Panel lines, vents and sunk panels (segments of 6 numbers, one face per segment, groove width). */
  lines: { face: number[]; seg: number[]; width: number[] };
  /** Per face: lame index (-1 for none). */
  lame: Int16Array;
  /** Emissive colour per family (when a panel is lit). */
  emissive: Record<string, string>;
  glass?: { tint: string; transmission: number };
  /** Frame and outline numbers for checks: the faired surface's facts. */
  surface: {
    facet: number;
    clearance: number;
    thickness: number;
    lames: number;
  };
  /** Per lame but the last: its edge vertices that lie over the next lame (the overlap check). */
  overlapEdge: { lame: number; vertices: number[] }[];
  /** An angular shell's facts: panels, crease angles between panels (degrees), largest panel side (m). */
  angular?: ReturnType<typeof latticeFacts>;
  spec: ArmourSpec;
}

// ------------------------------------------------------------------ frames

interface Frame {
  kind: "wrap" | "cap";
  /** 2D chart coordinates of a frame point (wrap: [around, along]; cap: disc [x, y] in degrees). */
  chart: (p: [number, number]) => [number, number];
  /** Ray origin and unit direction of a chart point. */
  ray: (x: number, y: number) => { o: V3; d: V3 };
}

function frameDir(body: WearBody, d: FrameDir, at: V3): V3 {
  if (typeof d === "object" && !Array.isArray(d) && "cross" in d)
    return unit3(cross3(dirOf(body, d.cross[0]), dirOf(body, d.cross[1])));
  if (typeof d === "object" && !Array.isArray(d) && "region" in d) {
    const leaves = leafSet(body, [d.region]);
    const c: V3 = [0, 0, 0];
    let n = 0;
    for (let v = 0; v < body.positions.length / 3; v++)
      if (leaves.has(body.leafOfVertex[v])) {
        for (let k = 0; k < 3; k++) c[k] += body.positions[3 * v + k];
        n++;
      }
    if (!n) throw new Error(`armour: region "${d.region}" has no vertices`);
    return unit3(sub3(scale3(c, 1 / n), at));
  }
  return dirOf(body, d as WearDir);
}

/** A mirrored cross keeps its side of the body: the mirror turns a x b over, so the pair is swapped. */
function swapCross<T>(d: T): T {
  if (d && typeof d === "object" && !Array.isArray(d) && "cross" in d) {
    const c = (d as { cross: [WearDir, WearDir] }).cross;
    return { cross: [c[1], c[0]] } as T;
  }
  return d;
}

function makeFrame(
  body: WearBody,
  f: ArmourFrame,
  chartOf?: [number, number][],
): Frame {
  if ("wrap" in f) {
    const A = pointOf(body, f.wrap.from),
      B = pointOf(body, f.wrap.to);
    const ax = sub3(B, A);
    const L = len3(ax);
    if (L < 1e-4)
      throw new Error("armour frame: wrap from and to are the same point");
    const z = unit3(ax);
    const mid = add3(A, scale3(ax, 0.5));
    let fr = frameDir(body, f.wrap.front ?? "front", mid);
    fr = sub3(fr, scale3(z, dot3(fr, z)));
    if (len3(fr) < 1e-6)
      throw new Error(
        "armour frame: front lies along the wrap axis; state another front",
      );
    fr = unit3(fr);
    let sd = dirOf(body, f.wrap.side ?? "left");
    sd = sub3(sd, scale3(z, dot3(sd, z)));
    sd = sub3(sd, scale3(fr, dot3(sd, fr)));
    if (len3(sd) < 1e-6) sd = cross3(z, fr);
    sd = unit3(sd);
    return {
      kind: "wrap",
      chart: (p) => [p[0], p[1]],
      ray: (x, y) => {
        const a = (x * Math.PI) / 180;
        return {
          o: add3(A, scale3(ax, y)),
          d: unit3(add3(scale3(fr, Math.cos(a)), scale3(sd, Math.sin(a)))),
        };
      },
    };
  }
  const C = pointOf(body, f.cap.centre);
  const pole = dirOf(body, f.cap.pole);
  let fr = frameDir(body, f.cap.front ?? "front", C);
  fr = sub3(fr, scale3(pole, dot3(fr, pole)));
  if (len3(fr) < 1e-6)
    throw new Error("armour frame: front lies along the pole; state another");
  fr = unit3(fr);
  let sd = dirOf(body, f.cap.side ?? "left");
  sd = sub3(sd, scale3(pole, dot3(sd, pole)));
  sd = sub3(sd, scale3(fr, dot3(sd, fr)));
  if (len3(sd) < 1e-6) sd = cross3(pole, fr);
  sd = unit3(sd);
  const dirAP = (a: number, p: number): V3 => {
    const ar = (a * Math.PI) / 180,
      pr = (p * Math.PI) / 180;
    const across = add3(scale3(fr, Math.cos(ar)), scale3(sd, Math.sin(ar)));
    return unit3(
      add3(scale3(pole, Math.cos(pr)), scale3(across, Math.sin(pr))),
    );
  };
  // the chart is a disc round the outline's own middle direction (a band low on the dome stays
  // a band, not a ring round the pole)
  let Q: V3 = pole;
  // a dome round the pole (the outline encloses it) keeps the pole as its middle
  const aroundPole = (() => {
    if (!chartOf?.length) return true;
    const d = chartOf.map(([a, p]) => {
      const r = (a * Math.PI) / 180;
      return [p * Math.sin(r), p * Math.cos(r)];
    });
    let inside = false;
    for (let i = 0, j = d.length - 1; i < d.length; j = i++) {
      const [xi, yi] = d[i],
        [xj, yj] = d[j];
      if (yi > 0 !== yj > 0 && 0 < ((xj - xi) * (0 - yi)) / (yj - yi) + xi)
        inside = !inside;
    }
    return inside;
  })();
  if (chartOf?.length && !aroundPole) {
    let m: V3 = [0, 0, 0];
    for (const [a, p] of chartOf) m = add3(m, dirAP(a, p));
    if (len3(m) > 1e-6) Q = unit3(m);
  }
  let e1 = sub3(fr, scale3(Q, dot3(fr, Q)));
  if (len3(e1) < 1e-3) e1 = sub3(pole, scale3(Q, dot3(pole, Q)));
  e1 = unit3(e1);
  const e2 = cross3(Q, e1);
  // keep the side on +x
  const flip = dot3(e2, sd) < 0 ? -1 : 1;
  return {
    kind: "cap",
    // disc coordinates in degrees from the chart's middle: x toward the side, y toward the front
    chart: ([a, p]) => {
      const d = dirAP(a, p);
      const q =
        (Math.acos(Math.max(-1, Math.min(1, dot3(d, Q)))) * 180) / Math.PI;
      const b = Math.atan2(flip * dot3(d, e2), dot3(d, e1));
      return [q * Math.sin(b), q * Math.cos(b)];
    },
    ray: (x, y) => {
      const q = (Math.hypot(x, y) * Math.PI) / 180;
      const b = Math.atan2(x, y);
      const across = add3(
        scale3(e1, Math.cos(b)),
        scale3(e2, flip * Math.sin(b)),
      );
      return {
        o: C,
        d: unit3(add3(scale3(Q, Math.cos(q)), scale3(across, Math.sin(q)))),
      };
    },
  };
}

/** An outline as chart points (a box with cut corners expanded). */
export function outlinePoints(o: Outline): [number, number][] {
  if (Array.isArray(o)) {
    if (o.length < 3)
      throw new Error("armour outline: give at least three points");
    return o.map((p) => [p[0], p[1]]);
  }
  const [a0, a1, b0, b1] = o.box;
  const [ca, cb] = o.cut ?? [0, 0];
  if (!(a1 > a0 && b1 > b0))
    throw new Error(
      "armour outline: box is [a0, a1, b0, b1] with a1 > a0, b1 > b0",
    );
  if (!ca || !cb)
    return [
      [a0, b0],
      [a1, b0],
      [a1, b1],
      [a0, b1],
    ];
  return [
    [a0 + ca, b0],
    [a1 - ca, b0],
    [a1, b0 + cb],
    [a1, b1 - cb],
    [a1 - ca, b1],
    [a0 + ca, b1],
    [a0, b1 - cb],
    [a0, b0 + cb],
  ];
}

// ------------------------------------------------------------------ casting and fairing

interface Caster {
  tris: Float64Array; // 9 per triangle
  n: number;
}

function casterOf(
  body: WearBody,
  regions: string[] | undefined,
  under: WearPiece[],
  extra: { positions: ArrayLike<number>; triangles: ArrayLike<number> }[],
  near: V3[],
  reach: number,
): Caster {
  const leaves = regions?.length ? leafSet(body, regions) : null;
  const out: number[] = [];
  const close = (a: V3, b: V3, c: V3) => {
    const m = scale3(add3(add3(a, b), c), 1 / 3);
    for (const q of near) if (len3(sub3(m, q)) < reach + 0.1) return true;
    return false;
  };
  const push = (P: ArrayLike<number>, T: ArrayLike<number>, f: number) => {
    const a: V3 = [P[3 * T[3 * f]], P[3 * T[3 * f] + 1], P[3 * T[3 * f] + 2]];
    const b: V3 = [
      P[3 * T[3 * f + 1]],
      P[3 * T[3 * f + 1] + 1],
      P[3 * T[3 * f + 1] + 2],
    ];
    const c: V3 = [
      P[3 * T[3 * f + 2]],
      P[3 * T[3 * f + 2] + 1],
      P[3 * T[3 * f + 2] + 2],
    ];
    if (!close(a, b, c)) return;
    out.push(...a, ...b, ...c);
  };
  const BT = body.triangles;
  for (let f = 0; f < BT.length / 3; f++)
    if (!leaves || leaves.has(body.leafOfFace[f])) push(body.positions, BT, f);
  for (const u of under)
    for (let f = 0; f < u.role.length; f++) {
      if (u.role[f] === ROLE.inner) continue;
      if (
        leaves &&
        !leaves.has(body.leafOfFace[u.anchors.tri[u.triangles[3 * f]]])
      )
        continue;
      push(u.positions, u.triangles, f);
    }
  for (const e of extra)
    for (let f = 0; f < e.triangles.length / 3; f++)
      push(e.positions, e.triangles, f);
  return { tris: Float64Array.from(out), n: out.length / 9 };
}

/** Farthest hit along a ray among the caster's triangles (NaN when none within reach). */
function farHit(c: Caster, o: V3, d: V3, reach: number): number {
  let far = NaN;
  const T = c.tris;
  for (let t = 0; t < c.n; t++) {
    const i = 9 * t;
    const e1x = T[i + 3] - T[i],
      e1y = T[i + 4] - T[i + 1],
      e1z = T[i + 5] - T[i + 2];
    const e2x = T[i + 6] - T[i],
      e2y = T[i + 7] - T[i + 1],
      e2z = T[i + 8] - T[i + 2];
    const px = d[1] * e2z - d[2] * e2y,
      py = d[2] * e2x - d[0] * e2z,
      pz = d[0] * e2y - d[1] * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-12) continue;
    const inv = 1 / det;
    const sx = o[0] - T[i],
      sy = o[1] - T[i + 1],
      sz = o[2] - T[i + 2];
    const u = (sx * px + sy * py + sz * pz) * inv;
    if (u < 0 || u > 1) continue;
    const qx = sy * e1z - sz * e1y,
      qy = sz * e1x - sx * e1z,
      qz = sx * e1y - sy * e1x;
    const v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
    if (v < 0 || u + v > 1) continue;
    const s = (e2x * qx + e2y * qy + e2z * qz) * inv;
    if (s > 0 && s < reach && !(s <= far)) far = s;
  }
  return far;
}

/** The faired surface: a grid of ray lengths over a chart box. */
interface Surface {
  x0: number;
  y0: number;
  dx: number;
  dy: number;
  nx: number;
  ny: number;
  r: Float64Array;
  /** What is under, with the clearance (the least the surface may be). */
  floor: Float64Array;
}

function blur(g: Float64Array, nx: number, ny: number, hx: number, hy: number) {
  const tmp = new Float64Array(g.length);
  for (let pass = 0; pass < 3; pass++) {
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        let s = 0,
          n = 0;
        for (let k = -hx; k <= hx; k++) {
          const ii = Math.max(0, Math.min(nx - 1, i + k));
          s += g[j * nx + ii];
          n++;
        }
        tmp[j * nx + i] = s / n;
      }
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        let s = 0,
          n = 0;
        for (let k = -hy; k <= hy; k++) {
          const jj = Math.max(0, Math.min(ny - 1, j + k));
          s += tmp[jj * nx + i];
          n++;
        }
        g[j * nx + i] = s / n;
      }
  }
}

function fairSurface(
  fr: Frame,
  caster: Caster,
  box: [number, number, number, number],
  cellM: number,
  smooth: number,
  clearance: number,
  reach: number,
  name: string,
): Surface {
  const [xa, xb, ya, yb] = box;
  // metres per chart unit near the middle
  const mx = (xa + xb) / 2,
    my = (ya + yb) / 2;
  const probe = (x: number, y: number) => {
    const r = fr.ray(x, y);
    const h = farHit(caster, r.o, r.d, reach);
    return add3(r.o, scale3(r.d, Number.isFinite(h) ? h : 0.1));
  };
  const ex = (xb - xa) / 8 || 1,
    ey = (yb - ya) / 8 || 0.1;
  const sx = Math.max(
    1e-5,
    len3(sub3(probe(mx + ex, my), probe(mx - ex, my))) / (2 * ex),
  );
  const sy = Math.max(
    1e-5,
    len3(sub3(probe(mx, my + ey), probe(mx, my - ey))) / (2 * ey),
  );
  const nx = Math.max(
    4,
    Math.min(140, Math.ceil(((xb - xa) * sx) / cellM) + 1),
  );
  const ny = Math.max(
    4,
    Math.min(140, Math.ceil(((yb - ya) * sy) / cellM) + 1),
  );
  const dx = (xb - xa) / (nx - 1),
    dy = (yb - ya) / (ny - 1);
  const raw = new Float64Array(nx * ny).fill(NaN);
  let hits = 0;
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const r = fr.ray(xa + i * dx, ya + j * dy);
      const h = farHit(caster, r.o, r.d, reach);
      raw[j * nx + i] = h;
      if (Number.isFinite(h)) hits++;
    }
  if (!hits)
    throw new Error(
      `armour ${name}: no ray from the frame meets the body or the layers under it; move the frame inside the regions or widen "regions"`,
    );
  // gaps (rays past the body's edge) take their neighbours' lengths
  for (let guard = 0; guard < nx + ny; guard++) {
    let left = 0;
    const next = Float64Array.from(raw);
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        if (Number.isFinite(raw[j * nx + i])) continue;
        let s = 0,
          n = 0;
        for (const [a, b] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const ii = i + a,
            jj = j + b;
          if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
          const v = raw[jj * nx + ii];
          if (Number.isFinite(v)) ((s += v), n++);
        }
        if (n) next[j * nx + i] = s / n;
        else left++;
      }
    raw.set(next);
    if (!left) break;
  }
  const floor = raw.map((v) => v + clearance);
  const r = Float64Array.from(floor);
  const hx = Math.max(1, Math.round(smooth / (dx * sx) / 2));
  const hy = Math.max(1, Math.round(smooth / (dy * sy) / 2));
  for (let it = 0; it < 8; it++) {
    blur(r, nx, ny, hx, hy);
    for (let k = 0; k < r.length; k++) r[k] = Math.max(r[k], floor[k]);
  }
  return { x0: xa, y0: ya, dx, dy, nx, ny, r, floor };
}

function sampleGrid(s: Surface, g: Float64Array, x: number, y: number): number {
  const fx = Math.max(0, Math.min(s.nx - 1.000001, (x - s.x0) / s.dx));
  const fy = Math.max(0, Math.min(s.ny - 1.000001, (y - s.y0) / s.dy));
  const i = Math.floor(fx),
    j = Math.floor(fy);
  const u = fx - i,
    v = fy - j;
  const a = g[j * s.nx + i],
    b = g[j * s.nx + i + 1],
    c = g[(j + 1) * s.nx + i],
    d = g[(j + 1) * s.nx + i + 1];
  return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
}

// ------------------------------------------------------------------ meshing

interface Build {
  P: number[];
  T: number[];
  kind: number[];
  fam: number[];
  lame: number[];
  /** Per vertex: weights group (lame index or -1 for the plate's bone). */
  group: number[];
}

interface Ctx {
  fr: Frame;
  surf: Surface;
  facet: number;
  /** Rise in the middle of the main outline, 0 at its edge (metres at a chart point). */
  bulge: (x: number, y: number) => number;
  ridge?: { height: number; width: number; at: number };
  /** Angular shell (the `facets` statement): flat panels, the surface read from it. */
  lat?: Lattice;
}

const norm2 = (v: [number, number]): [number, number] => {
  const l = Math.hypot(v[0], v[1]) || 1;
  return [v[0] / l, v[1] / l];
};

/** 0 at a polygon's centre, 1 on its outline (along the ray from the centre through the point). */
function starFraction(
  poly: [number, number][],
  c: [number, number],
  p: [number, number],
): number {
  const dx = p[0] - c[0],
    dy = p[1] - c[1];
  const L = Math.hypot(dx, dy);
  if (L < 1e-12) return 0;
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i],
      b = poly[(i + 1) % poly.length];
    const ex = b[0] - a[0],
      ey = b[1] - a[1];
    const den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((a[0] - c[0]) * ey - (a[1] - c[1]) * ex) / den;
    const s = ((a[0] - c[0]) * dy - (a[1] - c[1]) * dx) / den;
    if (t > 1e-9 && s >= -1e-9 && s <= 1 + 1e-9) best = Math.min(best, t);
  }
  return Number.isFinite(best) ? 1 / best : 1;
}

/** A point of the faired surface, `off` metres out along its ray. */
function at3(c: Ctx, x: number, y: number, off: number): V3 {
  if (c.lat) return latticeAt(c.lat, x, y, off);
  const r = c.fr.ray(x, y);
  let h = sampleGrid(c.surf, c.surf.r, x, y) + off + c.bulge(x, y);
  if (c.ridge) {
    const coord = c.fr.kind === "wrap" ? x : x; // across the middle line (x: around or side)
    const d = Math.abs(coord - c.ridge.at) / c.ridge.width;
    if (d < 1) h += c.ridge.height * (1 - d);
  }
  return add3(r.o, scale3(r.d, h));
}

function polyArea(p: [number, number][]) {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const [x1, y1] = p[i],
      [x2, y2] = p[(i + 1) % p.length];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

function centroid(p: [number, number][]): [number, number] {
  let cx = 0,
    cy = 0,
    a = 0;
  for (let i = 0; i < p.length; i++) {
    const [x1, y1] = p[i],
      [x2, y2] = p[(i + 1) % p.length];
    const k = x1 * y2 - x2 * y1;
    a += k;
    cx += (x1 + x2) * k;
    cy += (y1 + y2) * k;
  }
  if (Math.abs(a) < 1e-12) {
    const m = p.reduce((s, q) => [s[0] + q[0], s[1] + q[1]], [0, 0]);
    return [m[0] / p.length, m[1] / p.length];
  }
  return [cx / (3 * a), cy / (3 * a)];
}

/** Clips a polygon to y0 <= y <= y1 (chart units). */
function clipBand(p: [number, number][], y0: number, y1: number) {
  const clip = (
    q: [number, number][],
    keep: (y: number) => boolean,
    yc: number,
  ) => {
    const out: [number, number][] = [];
    for (let i = 0; i < q.length; i++) {
      const a = q[i],
        b = q[(i + 1) % q.length];
      const ia = keep(a[1]),
        ib = keep(b[1]);
      if (ia) out.push(a);
      if (ia !== ib) {
        const t = (yc - a[1]) / (b[1] - a[1]);
        out.push([a[0] + (b[0] - a[0]) * t, yc]);
      }
    }
    return out;
  };
  const out = clip(
    clip(p, (y) => y >= y0, y0),
    (y) => y <= y1,
    y1,
  );
  // drop repeated points (a corner on the band line)
  return out.filter((q, i) => {
    const r = out[(i + 1) % out.length];
    return Math.abs(q[0] - r[0]) + Math.abs(q[1] - r[1]) > 1e-6;
  });
}

/** Edge profile: [inset m, height over the base m] from the top surface down to the base. */
function profile(e: EdgeSpec, t: number): [number, number][] {
  if (e === "square")
    return [
      [0, t],
      [0, 0],
    ];
  if ("bevel" in e) {
    const b = Math.min(e.bevel, t * 0.8);
    return [
      [e.bevel, t],
      [0, t - b],
      [0, 0],
    ];
  }
  if ("roll" in e) {
    const r = e.roll;
    return [
      [2.2 * r, t],
      [1.2 * r, t + 0.8 * r],
      [0.3 * r, t + 0.7 * r],
      [-0.2 * r, t * 0.5],
      [0, 0],
    ];
  }
  const l = e.lip;
  return [
    [0.6 * l, t],
    [-0.4 * l, t * 0.6 + 0.1 * l],
    [-l, -0.15 * l],
    [-0.7 * l, -0.4 * l],
    [0, 0],
  ];
}

/**
 * One closed plate component: the outline meshed (rings toward the middle for a round plate,
 * a strip across a narrow band), lifted to the surface between `base(x, y)` and
 * `base + thickness`, with an edge profile. Returns the rim's 3D points, inward and outward
 * directions (for rim fasteners) and the rim vertex ids with their chart points.
 */
function component(
  c: Ctx,
  b: Build,
  outline: [number, number][],
  base: (x: number, y: number) => number,
  thickness: number,
  edge: EdgeSpec,
  kinds: { top: number; inner: number; rim: number },
  fam: number,
  lame: number,
  embed = 0,
): {
  rim3: V3[];
  inward: V3[];
  normals: V3[];
  chart: [number, number][];
  ids: number[];
  idsChart: [number, number][];
} {
  let poly = outline;
  if (polyArea(poly) < 0) poly = [...poly].reverse();
  const [cx, cy] = centroid(poly);
  const at = (x: number, y: number, off: number) =>
    at3(c, x, y, base(x, y) + off);
  const latMesh = c.lat ? latticeMesh(c.lat, poly) : null;
  // the outline sampled by its 3D length (corners kept)
  const edgeLen = poly.map((p, i) => {
    const q = poly[(i + 1) % poly.length];
    let L = 0;
    let prev = at(p[0], p[1], 0);
    for (let k = 1; k <= 6; k++) {
      const s = k / 6;
      const cur = at(p[0] + (q[0] - p[0]) * s, p[1] + (q[1] - p[1]) * s, 0);
      L += len3(sub3(cur, prev));
      prev = cur;
    }
    return L;
  });
  const ringPts: [number, number][] = latMesh
    ? latMesh.pts.slice(0, latMesh.M)
    : [];
  if (!latMesh)
    poly.forEach((p, i) => {
      const q = poly[(i + 1) % poly.length];
      const n = Math.max(1, Math.round(edgeLen[i] / c.facet));
      for (let k = 0; k < n; k++) {
        const s = k / n;
        ringPts.push([p[0] + (q[0] - p[0]) * s, p[1] + (q[1] - p[1]) * s]);
      }
    });
  const M = ringPts.length;
  // narrow or round: the least width across (metres) against the facet
  const cen3 = at(cx, cy, 0);
  let reachMax = 0,
    reachMin = Infinity;
  for (const p of ringPts) {
    const d = len3(sub3(at(p[0], p[1], 0), cen3));
    reachMax = Math.max(reachMax, d);
    reachMin = Math.min(reachMin, d);
  }
  // chart points and triangles of one side of the plate; the outline comes first (0..M-1)
  const pts: [number, number][] = latMesh ? [...latMesh.pts] : [...ringPts];
  let tris: number[] = latMesh ? latMesh.tris : [];
  void reachMin;
  // the chart scaled to metres near the middle; the outline's long and short axes there
  const m = (() => {
    const e = 0.5;
    const px = len3(sub3(at(cx + e, cy, 0), cen3)) / e;
    const ey = c.fr.kind === "wrap" ? 0.005 : 0.5;
    const py = len3(sub3(at(cx, cy + ey, 0), cen3)) / ey;
    return [px || 1, py || 1];
  })();
  const mp = ringPts.map(
    ([x, y]) => [(x - cx) * m[0], (y - cy) * m[1]] as [number, number],
  );
  let sxx = 0,
    syy = 0,
    sxy = 0;
  for (const [x, y] of mp) ((sxx += x * x), (syy += y * y), (sxy += x * y));
  sxx /= M;
  syy /= M;
  sxy /= M;
  const tr = sxx + syy,
    det = sxx * syy - sxy * sxy;
  const l1 = tr / 2 + Math.sqrt(Math.max(0, (tr * tr) / 4 - det)),
    l2 = Math.max(0, tr - l1);
  const major: [number, number] =
    Math.abs(sxy) > 1e-12
      ? norm2([l1 - syy, sxy])
      : sxx >= syy
        ? [1, 0]
        : [0, 1];
  const minorWidth = 2.8 * Math.sqrt(l2);
  const band =
    minorWidth < 2.5 * c.facet && Math.sqrt(l1) > 1.5 * Math.sqrt(l2);
  if (latMesh) {
    // the lattice mesh: every lattice line an edge, every panel flat
  } else if (band) {
    // a strip: the outline split at its two ends along the long axis, the two sides zipped
    const t = mp.map(([x, y]) => x * major[0] + y * major[1]);
    let iMin = 0,
      iMax = 0;
    t.forEach((v, i) => {
      if (v < t[iMin]) iMin = i;
      if (v > t[iMax]) iMax = i;
    });
    const sideA: number[] = [],
      sideB: number[] = [];
    for (let i = iMin; ; i = (i + 1) % M) {
      sideA.push(i);
      if (i === iMax) break;
    }
    for (let i = iMax; ; i = (i + 1) % M) {
      sideB.push(i);
      if (i === iMin) break;
    }
    sideB.reverse();
    tris = [];
    let i = 0,
      j = 0;
    while (i < sideA.length - 1 || j < sideB.length - 1) {
      const nextA = i < sideA.length - 1 ? t[sideA[i + 1]] : Infinity;
      const nextB = j < sideB.length - 1 ? t[sideB[j + 1]] : Infinity;
      if (nextA <= nextB) {
        tris.push(sideA[i], sideA[i + 1], sideB[j]);
        i++;
      } else {
        tris.push(sideA[i], sideB[j + 1], sideB[j]);
        j++;
      }
    }
    // every triangle counter-clockwise in the chart, none left flat
    const keep: number[] = [];
    for (let k = 0; k < tris.length; k += 3) {
      if (
        tris[k] === tris[k + 1] ||
        tris[k + 1] === tris[k + 2] ||
        tris[k] === tris[k + 2]
      )
        continue;
      const [a, bq, cc] = [mp[tris[k]], mp[tris[k + 1]], mp[tris[k + 2]]];
      const ar =
        (bq[0] - a[0]) * (cc[1] - a[1]) - (bq[1] - a[1]) * (cc[0] - a[0]);
      if (ar >= 0) keep.push(tris[k], tris[k + 1], tris[k + 2]);
      else keep.push(tris[k], tris[k + 2], tris[k + 1]);
    }
    tris = keep;
  } else {
    // rings toward the middle, every ring with the outline's points: quads ring to ring
    const K = Math.max(2, Math.ceil(reachMax / c.facet));
    const ring: number[][] = [Array.from({ length: M }, (_, j) => j)];
    for (let k = K - 1; k >= 1; k--) {
      const f = k / K;
      const ids: number[] = [];
      for (const [x, y] of ringPts) {
        ids.push(pts.length);
        pts.push([cx + (x - cx) * f, cy + (y - cy) * f]);
      }
      ring.push(ids);
    }
    const centre = pts.length;
    pts.push([cx, cy]);
    tris = [];
    for (let k = 0; k < ring.length - 1; k++) {
      const A = ring[k],
        B = ring[k + 1];
      for (let j = 0; j < M; j++) {
        const j2 = (j + 1) % M;
        const pa = at(pts[A[j]][0], pts[A[j]][1], 0),
          pa2 = at(pts[A[j2]][0], pts[A[j2]][1], 0),
          pb = at(pts[B[j]][0], pts[B[j]][1], 0),
          pb2 = at(pts[B[j2]][0], pts[B[j2]][1], 0);
        if (len3(sub3(pa, pb2)) <= len3(sub3(pa2, pb)))
          tris.push(A[j], A[j2], B[j2], A[j], B[j2], B[j]);
        else tris.push(A[j], A[j2], B[j], A[j2], B[j2], B[j]);
      }
    }
    const last = ring[ring.length - 1];
    for (let j = 0; j < M; j++) tris.push(last[j], last[(j + 1) % M], centre);
  }
  const v3 = (p: V3) => {
    b.P.push(p[0], p[1], p[2]);
    b.group.push(lame);
    return b.P.length / 3 - 1;
  };
  const inner = pts.map(([x, y]) => v3(at(x, y, -embed)));
  const top = pts.map(([x, y]) => v3(at(x, y, thickness)));
  const face = (a: number, bb: number, cc: number, k: number) => {
    b.T.push(a, bb, cc);
    b.kind.push(k);
    b.fam.push(fam);
    b.lame.push(lame);
  };
  const g = (v: number): V3 => [b.P[3 * v], b.P[3 * v + 1], b.P[3 * v + 2]];
  // the outline runs counter-clockwise in the chart; which way that faces is read from 3D
  let outSign = 1;
  {
    let s = 0;
    for (let t = 0; t < tris.length; t += 3) {
      const A = g(inner[tris[t]]),
        B = g(inner[tris[t + 1]]),
        C = g(inner[tris[t + 2]]);
      const n = cross3(sub3(B, A), sub3(C, A));
      const m = pts[tris[t]];
      s += dot3(n, c.fr.ray(m[0], m[1]).d);
    }
    outSign = s >= 0 ? 1 : -1;
  }
  const tri = (a: number, bb: number, cc: number, k: number, out: boolean) =>
    out === outSign > 0 ? face(a, bb, cc, k) : face(a, cc, bb, k);
  // rim: inward along the surface, square to the outline
  const rimInner = ringPts.map((_, j) => g(inner[j]));
  const inward: V3[] = [],
    normals: V3[] = [];
  for (let j = 0; j < M; j++) {
    const [x, y] = ringPts[j];
    const d = c.fr.ray(x, y).d;
    const tan = sub3(rimInner[(j + 1) % M], rimInner[(j + M - 1) % M]);
    let w = unit3(cross3(d, tan));
    // toward the middle
    if (dot3(w, sub3(cen3, rimInner[j])) < 0) w = scale3(w, -1);
    inward.push(w);
    normals.push(d);
  }
  const prof = profile(edge, thickness);
  const profRings: number[][] = prof.map(([ins, h], pi) => {
    if (pi === prof.length - 1) return inner.slice(0, M);
    return rimInner.map((p, j) => {
      const q = add3(add3(p, scale3(inward[j], ins)), scale3(normals[j], h));
      if (pi === 0) {
        const v = top[j];
        b.P[3 * v] = q[0];
        b.P[3 * v + 1] = q[1];
        b.P[3 * v + 2] = q[2];
        return v;
      }
      return v3(q);
    });
  });
  for (let t = 0; t < tris.length; t += 3) {
    tri(top[tris[t]], top[tris[t + 1]], top[tris[t + 2]], kinds.top, true);
    tri(
      inner[tris[t]],
      inner[tris[t + 1]],
      inner[tris[t + 2]],
      kinds.inner,
      false,
    );
  }
  // the edge strips: profile ring to the next, outward facing
  for (let pi = 0; pi < profRings.length - 1; pi++) {
    const A = profRings[pi],
      B2 = profRings[pi + 1];
    for (let j = 0; j < M; j++) {
      const j2 = (j + 1) % M;
      // the outline's direction (counter-clockwise in the chart) with top over bottom faces out
      tri(A[j], B2[j], B2[j2], kinds.rim, true);
      tri(A[j], B2[j2], A[j2], kinds.rim, true);
    }
  }
  const rim3 = top.slice(0, M).map(g);
  return {
    rim3,
    inward,
    normals,
    chart: ringPts,
    ids: [...top.slice(0, M), ...inner.slice(0, M)],
    idsChart: [...ringPts, ...ringPts],
  };
}

/** A hexagonal bolt head standing on a surface point. */
function boltHead(
  b: Build,
  p: V3,
  n: V3,
  size: number,
  h: number,
  fam: number,
  lame: number,
) {
  const t = unit3(
    Math.abs(n[1]) < 0.9 ? cross3(n, [0, 1, 0]) : cross3(n, [1, 0, 0]),
  );
  const u = cross3(n, t);
  const base = b.P.length / 3;
  const ring = (off: number, r: number) => {
    for (let k = 0; k < 6; k++) {
      const a = (k * Math.PI) / 3;
      const q = add3(
        add3(p, scale3(n, off)),
        add3(scale3(t, Math.cos(a) * r), scale3(u, Math.sin(a) * r)),
      );
      b.P.push(q[0], q[1], q[2]);
      b.group.push(lame);
    }
  };
  ring(-0.0008, size / 2);
  ring(h * 0.7, size / 2);
  ring(h, size / 2.6);
  const centre = b.P.length / 3;
  const top = add3(p, scale3(n, h));
  b.P.push(top[0], top[1], top[2]);
  b.group.push(lame);
  const bot = add3(p, scale3(n, -0.0008));
  b.P.push(bot[0], bot[1], bot[2]);
  b.group.push(lame);
  const f = (x: number, y: number, z: number) => {
    b.T.push(x, y, z);
    b.kind.push(FACE.fastener);
    b.fam.push(fam);
    b.lame.push(lame);
  };
  for (let k = 0; k < 6; k++) {
    const k2 = (k + 1) % 6;
    for (let r = 0; r < 2; r++) {
      const a = base + r * 6 + k,
        a2 = base + r * 6 + k2,
        c = base + (r + 1) * 6 + k,
        c2 = base + (r + 1) * 6 + k2;
      f(a, a2, c2);
      f(a, c2, c);
    }
    f(base + 12 + k, base + 12 + k2, centre);
    f(base + k2, base + k, centre + 1);
  }
}

/**
 * A raised rim along an outline as two half bands (each a simple polygon): the outline and its
 * copy `width` metres inside, split at two opposite corners.
 */
function rimBands(
  c: Ctx,
  outline: [number, number][],
  width: number,
  off: number,
): [number, number][][] {
  let poly = outline;
  if (polyArea(poly) < 0) poly = [...poly].reverse();
  const n = poly.length;
  const inner = poly.map((p, i) => {
    const a = poly[(i + n - 1) % n],
      q = poly[(i + 1) % n];
    const m = metric(c, p[0], p[1], off);
    // edge directions in metres, their inward normals (left of a CCW outline), the bisector
    const d1 = norm2([(p[0] - a[0]) * m.perX, (p[1] - a[1]) * m.perY]);
    const d2 = norm2([(q[0] - p[0]) * m.perX, (q[1] - p[1]) * m.perY]);
    const n1: [number, number] = [-d1[1], d1[0]],
      n2: [number, number] = [-d2[1], d2[0]];
    const bis = norm2([n1[0] + n2[0], n1[1] + n2[1]]);
    const cos = Math.max(0.5, bis[0] * n1[0] + bis[1] * n1[1]);
    const w = width / cos;
    return [p[0] + (bis[0] * w) / m.perX, p[1] + (bis[1] * w) / m.perY] as [
      number,
      number,
    ];
  });
  const h = Math.floor(n / 2);
  const band = (i0: number, i1: number) => {
    const out: [number, number][] = [];
    for (let i = i0; ; i = (i + 1) % n) {
      out.push(poly[i]);
      if (i === i1) break;
    }
    for (let i = i1; ; i = (i + n - 1) % n) {
      out.push(inner[i]);
      if (i === i0) break;
    }
    return out;
  };
  return [band(0, h), band(h, 0)];
}

// ------------------------------------------------------------------ the call

function familyIndex(fams: string[], name: string) {
  let i = fams.indexOf(name);
  if (i < 0) {
    fams.push(name);
    i = fams.length - 1;
  }
  return i;
}

/** Local chart axes in metres at a chart point: unit chart steps for one metre along x and y. */
function metric(c: Ctx, x: number, y: number, off: number) {
  const e = 0.25;
  const p = at3(c, x, y, off);
  const px = sub3(at3(c, x + e, y, off), p),
    py = sub3(at3(c, x, y + e * (c.fr.kind === "wrap" ? 0.01 : 1), off), p);
  const ey = c.fr.kind === "wrap" ? e * 0.01 : e;
  return {
    p,
    perX: len3(px) / e, // metres per chart unit
    perY: len3(py) / ey,
    ux: unit3(px),
    uy: unit3(py),
  };
}

/**
 * Builds an armour piece on a body over the pieces under it (and `extra` meshes, such as a hair
 * shell under a helmet): `buildArmour(body, ARMOUR.pauldron, [jacket])`.
 */
export function buildArmour(
  body: WearBody,
  spec: ArmourSpec,
  under: WearPiece[] = [],
  extra: { positions: ArrayLike<number>; triangles: ArrayLike<number> }[] = [],
): ArmourPiece {
  const t0 = performance.now();
  const name = spec.name;
  const fr = makeFrame(body, spec.frame, outlinePoints(spec.outline));
  const clearance = spec.clearance ?? 0.006;
  const thickness = spec.thickness ?? 0.005;
  const facet = spec.facet ?? 0.03;
  const smooth = spec.smooth ?? 0.05;
  const reach = spec.reach ?? 0.4;
  if (!(thickness > 0 && thickness < 0.1))
    throw new Error(
      `armour ${name}: thickness ${thickness} m; use 0.002 to 0.03, e.g. 0.005`,
    );
  if (!(facet >= 0.004 && facet <= 0.2))
    throw new Error(
      `armour ${name}: facet ${facet} m; use 0.004 to 0.2, e.g. 0.03`,
    );
  const outline = outlinePoints(spec.outline).map(fr.chart);
  const padM = spec.pad?.margin ?? 0;
  // the chart box (with the pad's margin and a border for the fairing)
  let xa = Infinity,
    xb = -Infinity,
    ya = Infinity,
    yb = -Infinity;
  for (const [x, y] of outline) {
    xa = Math.min(xa, x);
    xb = Math.max(xb, x);
    ya = Math.min(ya, y);
    yb = Math.max(yb, y);
  }
  const bx = (xb - xa) * 0.15 + padM * 2,
    by = (yb - ya) * 0.15 + padM * 2;
  const box: [number, number, number, number] = [
    xa - bx,
    xb + bx,
    ya - by,
    yb + by,
  ];
  // rays meet what lies near the frame's origin line
  const near: V3[] = [];
  for (let k = 0; k <= 4; k++) {
    const r = fr.ray(xa + ((xb - xa) * k) / 4, ya + ((yb - ya) * k) / 4);
    near.push(r.o);
  }
  const caster = casterOf(body, spec.regions, under, extra, near, reach);
  const padT = spec.pad?.thickness ?? 0;
  const surf = fairSurface(
    fr,
    caster,
    box,
    Math.min(facet / 2, 0.012),
    smooth,
    clearance,
    reach,
    name,
  );
  const ctx: Ctx = {
    fr,
    surf,
    facet,
    bulge: (() => {
      const B = spec.bulge ?? 0;
      if (!B) return () => 0;
      const cen = centroid(outline);
      return (x: number, y: number) => {
        const f = Math.min(1, starFraction(outline, cen, [x, y]));
        return B * (1 - f * f);
      };
    })(),
    ...(spec.ridge
      ? {
          ridge: {
            height: spec.ridge.height,
            width: spec.ridge.width,
            at: spec.ridge.at ?? 0,
          },
        }
      : {}),
  };
  // angular shell: the lattice lifted over the floor, then the design's rises on its nodes
  let latGap = 0;
  if (spec.facets) {
    const L = makeLattice(spec.facets, fr.chart, fr.ray, name);
    latGap = envelope(L, (x, y) => sampleGrid(surf, surf.floor, x, y), fr.ray);
    for (let k = 0; k < L.N.length; k++) {
      const [x, y] = L.N[k];
      let h = ctx.bulge(x, y);
      if (ctx.ridge) {
        const d = Math.abs(x - ctx.ridge.at) / ctx.ridge.width;
        if (d < 1) h += ctx.ridge.height * (1 - d);
      }
      L.H[k] += h;
    }
    for (const [a, bb, by] of spec.facets.lift ?? [])
      L.H[nearestNode(L, fr.chart([a, bb]))] += by;
    ctx.lat = L;
  }
  const b: Build = { P: [], T: [], kind: [], fam: [], lame: [], group: [] };
  const families: string[] = [];
  const famMain = familyIndex(families, spec.family ?? "plate");
  const edge = spec.edge ?? { bevel: Math.min(0.004, thickness * 0.8) };
  const glass = !!spec.glass;
  const kinds = glass
    ? { top: FACE.glass, inner: FACE.glass, rim: FACE.glass }
    : { top: FACE.top, inner: FACE.inner, rim: FACE.rim };
  // pad under the plate
  if (padT > 0) {
    const famPad = familyIndex(families, "pad");
    const [cx, cy] = centroid(outline);
    const grow = (p: [number, number]): [number, number] => {
      const dx = p[0] - cx,
        dy = p[1] - cy;
      const l = Math.hypot(dx, dy) || 1;
      return [p[0] + (dx / l) * padM, p[1] + (dy / l) * padM];
    };
    component(
      ctx,
      b,
      outline.map(grow),
      () => 0,
      padT,
      { roll: padT * 0.5 },
      { top: FACE.pad, inner: FACE.pad, rim: FACE.pad },
      famPad,
      -1,
    );
  }
  const plateBase = padT > 0 ? padT - 0.0005 : 0;
  const lam = spec.lames;
  const lameOutlines: { poly: [number, number][]; y0: number; y1: number }[] =
    [];
  if (lam) {
    if (fr.kind !== "wrap")
      throw new Error(
        `armour ${name}: lames need a wrap frame (bands along it)`,
      );
    if (!(lam.count >= 2 && lam.count <= 12))
      throw new Error(`armour ${name}: lames count ${lam.count}; use 2 to 12`);
    if (!lam.bones.length)
      throw new Error(
        `armour ${name}: lames need bones, e.g. ["upper_leg.L", "lower_leg.L"]`,
      );
    const step = (yb - ya) / lam.count;
    for (let i = 0; i < lam.count; i++) {
      const y0 = ya + i * step - (i ? lam.overlap / 2 : 0);
      const y1 =
        ya + (i + 1) * step + (i < lam.count - 1 ? lam.overlap / 2 : 0);
      const poly = clipBand(outline, y0, y1);
      if (poly.length >= 3) lameOutlines.push({ poly, y0, y1 });
    }
  } else lameOutlines.push({ poly: outline, y0: ya, y1: yb });
  const gap = lam?.gap ?? 0.0015;
  let rimTop: V3[] = [],
    rimIn: V3[] = [],
    rimN: V3[] = [];
  const overlapEdge: { lame: number; vertices: number[] }[] = [];
  lameOutlines.forEach((lo, i) => {
    // shingles: each lame rises toward its lower edge, which lies on the next lame
    const rise = lam && i < lameOutlines.length - 1 ? thickness + gap : 0;
    const base = (_x: number, y: number) =>
      plateBase +
      rise * Math.max(0, Math.min(1, (y - lo.y0) / (lo.y1 - lo.y0 || 1)));
    const r = component(
      ctx,
      b,
      lo.poly,
      base,
      thickness,
      edge,
      kinds,
      famMain,
      lam ? i : -1,
    );
    if (lam && i < lameOutlines.length - 1)
      overlapEdge.push({
        lame: i,
        vertices: r.ids.filter(
          (_, k) => r.idsChart[k][1] >= lo.y1 - lam.overlap * 0.25,
        ),
      });
    if (spec.rim)
      for (const half of rimBands(
        ctx,
        lo.poly,
        spec.rim.width,
        plateBase + thickness,
      ))
        component(
          ctx,
          b,
          half,
          (x, y) => base(x, y) + thickness - 0.0006,
          spec.rim.height + 0.0006,
          { bevel: Math.min(spec.rim.height * 0.7, 0.003) },
          { top: FACE.panel, inner: FACE.panelRim, rim: FACE.panelRim },
          familyIndex(families, spec.rim.family ?? spec.family ?? "plate"),
          lam ? i : -1,
        );
    if (!lam || i === 0) {
      rimTop = r.rim3;
      rimIn = r.inward;
      rimN = r.normals;
    }
  });
  // raised panels; sunk ones become closed grooves
  const lineSegs: { a: V3; b: V3; w: number }[] = [];
  const addLine = (pts: V3[], closed: boolean, w: number) => {
    for (let i = 0; i < pts.length - (closed ? 0 : 1); i++)
      lineSegs.push({ a: pts[i], b: pts[(i + 1) % pts.length], w });
  };
  const top = thickness + plateBase;
  const chartLine = (pts: [number, number][], closed: boolean, dense = 6) => {
    const out: V3[] = [];
    const n = closed ? pts.length : pts.length - 1;
    for (let i = 0; i < n; i++) {
      const p = pts[i],
        q = pts[(i + 1) % pts.length];
      for (let k = 0; k < dense; k++) {
        const s = k / dense;
        out.push(
          at3(ctx, p[0] + (q[0] - p[0]) * s, p[1] + (q[1] - p[1]) * s, top),
        );
      }
    }
    if (!closed) {
      const l = pts[pts.length - 1];
      out.push(at3(ctx, l[0], l[1], top));
    }
    return out;
  };
  const emissive: Record<string, string> = {};
  for (const ins of spec.insets ?? []) {
    const poly = outlinePoints(ins.outline).map(fr.chart);
    if (ins.height > 0) {
      const fam = familyIndex(families, ins.family ?? spec.family ?? "plate");
      if (ins.emissive) emissive[families[fam]] = ins.emissive;
      component(
        ctx,
        b,
        poly,
        () => top - 0.0006,
        ins.height + 0.0006,
        ins.edge ?? { bevel: Math.min(ins.height * 0.7, 0.003) },
        ins.emissive
          ? { top: FACE.emissive, inner: FACE.panelRim, rim: FACE.panelRim }
          : { top: FACE.panel, inner: FACE.panelRim, rim: FACE.panelRim },
        fam,
        -1,
      );
    } else addLine(chartLine(poly, true), true, Math.max(0.0015, -ins.height));
  }
  for (const l of spec.lines ?? []) {
    const pts = l.points.map(fr.chart);
    addLine(chartLine(pts, !!l.closed), !!l.closed, l.width ?? 0.0015);
  }
  for (const v of spec.vents ?? []) {
    const [x, y] = fr.chart(v.at);
    const m = metric(ctx, x, y, top);
    const turn = ((v.turn ?? 0) * Math.PI) / 180;
    // slot direction across x (around), slots stacked along y; metres to chart units
    const dir: [number, number] = [
      Math.cos(turn) / m.perX,
      Math.sin(turn) / m.perY,
    ];
    const stack: [number, number] = [
      -Math.sin(turn) / m.perX,
      Math.cos(turn) / m.perY,
    ];
    for (let k = 0; k < v.count; k++) {
      const o = (k - (v.count - 1) / 2) * v.spacing;
      const c0: [number, number] = [x + stack[0] * o, y + stack[1] * o];
      const a: [number, number] = [
        c0[0] - (dir[0] * v.length) / 2,
        c0[1] - (dir[1] * v.length) / 2,
      ];
      const bb: [number, number] = [
        c0[0] + (dir[0] * v.length) / 2,
        c0[1] + (dir[1] * v.length) / 2,
      ];
      addLine(
        chartLine([a, bb], false),
        false,
        Math.min(0.004, v.spacing * 0.45),
      );
    }
  }
  // fasteners
  const fs = spec.fasteners;
  if (fs) {
    const size = fs.size ?? 0.008,
      h = fs.height ?? 0.0025;
    const famF = familyIndex(families, "fastener");
    for (const p of fs.at ?? []) {
      const [x, y] = fr.chart(p);
      boltHead(b, at3(ctx, x, y, top), fr.ray(x, y).d, size, h, famF, -1);
    }
    if (fs.rim && rimTop.length) {
      const inset = fs.rim.inset ?? 0.012;
      let acc = fs.rim.every / 2;
      for (let i = 0; i < rimTop.length; i++) {
        const a = rimTop[i],
          bq = rimTop[(i + 1) % rimTop.length];
        const L = len3(sub3(bq, a));
        while (acc < L) {
          const s = acc / L;
          const p = add3(a, scale3(sub3(bq, a), s));
          const w = unit3(
            add3(
              scale3(rimIn[i], 1 - s),
              scale3(rimIn[(i + 1) % rimIn.length], s),
            ),
          );
          const n = unit3(
            add3(
              scale3(rimN[i], 1 - s),
              scale3(rimN[(i + 1) % rimN.length], s),
            ),
          );
          boltHead(
            b,
            add3(p, scale3(w, inset)),
            n,
            size,
            h,
            famF,
            lam ? 0 : -1,
          );
          acc += fs.rim.every;
        }
        acc -= L;
      }
    }
  }
  const P = Float64Array.from(b.P);
  const T = Uint32Array.from(b.T);
  const nv = P.length / 3;
  // anchors: the closest body face of each vertex
  const anchors = makeAnchors(nv);
  // a body-bound piece anchors on its own regions only (a carrier never takes the arm's weights)
  const own = (() => {
    if (spec.bind !== "body" || !spec.regions?.length) return null;
    const leaves = leafSet(body, spec.regions);
    const ids: number[] = [];
    const T2: number[] = [];
    for (let f = 0; f < body.triangles.length / 3; f++)
      if (leaves.has(body.leafOfFace[f])) {
        ids.push(f);
        T2.push(
          body.triangles[3 * f],
          body.triangles[3 * f + 1],
          body.triangles[3 * f + 2],
        );
      }
    return {
      ids,
      tree: new TriTree({
        positions: body.positions,
        triangles: Uint32Array.from(T2),
      }),
    };
  })();
  for (let v = 0; v < nv; v++) {
    const q: V3 = [P[3 * v], P[3 * v + 1], P[3 * v + 2]];
    const c = own ? own.tree.closest(q, 2) : body.tree.closest(q, 2);
    const tri = own && c.tri >= 0 ? own.ids[c.tri] : c.tri;
    anchors.tri[v] = Math.max(0, tri);
    anchors.bary.set(c.tri >= 0 ? c.bary : [1, 0, 0], 3 * v);
  }
  const role = new Uint8Array(T.length / 3);
  const faceKind = Uint8Array.from(b.kind);
  for (let f = 0; f < role.length; f++) {
    const k = faceKind[f];
    role[f] =
      k === FACE.top || k === FACE.glass || k === FACE.emissive
        ? ROLE.outer
        : k === FACE.inner || k === FACE.pad
          ? ROLE.inner
          : k === FACE.rim
            ? ROLE.rim
            : ROLE.detail;
  }
  const mainBone = lam ? lam.bones[0] : spec.bone;
  const piece = finishPiece(body, {
    name,
    kind: spec.bind === "body" ? "soft" : "rigid",
    layer: spec.layer ?? "gear",
    positions: P,
    triangles: T,
    role,
    panel: new Uint16Array(role.length),
    panels: ["main"],
    anchors,
    bone: mainBone,
    t0,
  });
  // lames: each lame's vertices share one blend of the stated bones (it moves as one plate)
  if (lam && spec.bind !== "body") {
    const ids = lam.bones.map((n) => {
      const i = body.skeleton.byName.get(n);
      if (i === undefined)
        throw new Error(`armour ${name}: no bone "${n}" for the lames`);
      return i;
    });
    const nL = lameOutlines.length;
    const joints = new Int16Array(nv * INFLUENCES).fill(-1);
    const shares = new Float64Array(nv * INFLUENCES);
    const blendOf = (i: number): [number, number, number] => {
      if (lam.blend) {
        const s = Math.max(0, Math.min(1, lam.blend[i] ?? 0));
        return ids.length > 1 ? [0, 1, s] : [0, 0, 1];
      }
      const x = nL > 1 ? (i / (nL - 1)) * (ids.length - 1) : 0;
      const k = Math.min(ids.length - 2, Math.floor(x));
      if (ids.length === 1) return [0, 0, 1];
      return [k, k + 1, 1 - (x - k)];
    };
    for (let v = 0; v < nv; v++) {
      const g = b.group[v] < 0 ? 0 : b.group[v];
      const [k0, k1, s] = blendOf(g);
      joints[v * INFLUENCES] = ids[k0];
      shares[v * INFLUENCES] = s;
      if (s < 1 && k1 !== k0) {
        joints[v * INFLUENCES + 1] = ids[k1];
        shares[v * INFLUENCES + 1] = 1 - s;
      }
    }
    piece.weights = { joints, shares } as typeof piece.weights;
  }
  // lines: each segment's face (the closest top face)
  const lines = {
    face: [] as number[],
    seg: [] as number[],
    width: [] as number[],
  };
  if (lineSegs.length) {
    const cent: V3[] = [];
    for (let f = 0; f < T.length / 3; f++) {
      const c: V3 = [0, 0, 0];
      for (let k = 0; k < 3; k++)
        for (let j = 0; j < 3; j++) c[j] += P[3 * T[3 * f + k] + j] / 3;
      cent.push(c);
    }
    for (const s of lineSegs) {
      const m = scale3(add3(s.a, s.b), 0.5);
      let bf = -1,
        bd = Infinity;
      for (let f = 0; f < cent.length; f++) {
        if (faceKind[f] !== FACE.top) continue;
        const d = len3(sub3(cent[f], m));
        if (d < bd) ((bd = d), (bf = f));
      }
      if (bf < 0) continue;
      lines.face.push(bf);
      lines.seg.push(...s.a, ...s.b);
      lines.width.push(s.w);
    }
  }
  const lf = ctx.lat ? latticeFacts(ctx.lat) : null;
  const out: ArmourPiece = {
    ...piece,
    faceKind,
    family: Uint16Array.from(b.fam),
    families,
    lines,
    lame: Int16Array.from(b.lame),
    emissive,
    ...(spec.glass
      ? {
          glass: {
            tint: spec.glass.tint ?? "#2a3038",
            transmission: spec.glass.transmission ?? 0.55,
          },
        }
      : {}),
    surface: {
      facet,
      clearance,
      thickness,
      lames: lam ? lameOutlines.length : 0,
    },
    overlapEdge,
    ...(lf ? { angular: lf } : {}),
    spec,
  };
  const mm = (x: number) => `${Math.round(x * 1000)} mm`;
  out.reply = `${piece.reply}\narmour ${name}: ${spec.frame && "wrap" in spec.frame ? "wrap" : "cap"} frame, ${T.length / 3} faces, facet ${mm(facet)}, thickness ${mm(thickness)}, clearance ${mm(clearance)}${lam ? `, ${lameOutlines.length} lames on ${lam.bones.join(" > ")}` : spec.bind === "body" ? ", follows the body" : `, bound to ${spec.bone}`}${padT ? `, pad ${mm(padT)}` : ""}${spec.insets?.length ? `, ${spec.insets.length} panels` : ""}${lines.face.length ? `, ${lines.face.length} line segments` : ""}${
    lf
      ? `
angular shell: ${lf.panels} panels, largest side ${mm(lf.panelMax)}, creases ${Math.round(lf.creaseMin)} to ${Math.round(lf.creaseMax)} deg (median ${Math.round(lf.creaseMedian)}), folds under ${Math.ceil(lf.foldMax)} deg${latGap > 0.0005 ? `, ${mm(latGap)} under the floor left` : ""}`
      : ""
  }`;
  return out;
}

/** A statement mirrored to the other side (names, bones and sides swapped; `side` stated). */
export function mirrorArmour(s: ArmourSpec): ArmourSpec {
  const f = s.frame;
  const withSide: ArmourSpec =
    "wrap" in f
      ? { ...s, frame: { wrap: { ...f.wrap, side: f.wrap.side ?? "left" } } }
      : { ...s, frame: { cap: { ...f.cap, side: f.cap.side ?? "left" } } };
  const m = mirrored(withSide);
  if ("wrap" in m.frame) m.frame.wrap.front = swapCross(m.frame.wrap.front);
  else m.frame.cap.front = swapCross(m.frame.cap.front);
  // plain number lists keep their numbers (a three-number blend is not a point)
  if (s.lames?.blend && m.lames) m.lames.blend = [...s.lames.blend];
  // frame coordinates keep their numbers (the side is swapped), lifts included
  if (s.facets && m.facets) {
    m.facets.around = [...s.facets.around];
    m.facets.along = [...s.facets.along];
    if (s.facets.lift)
      m.facets.lift = s.facets.lift.map((l) => [l[0], l[1], l[2]]);
  }
  return m;
}
