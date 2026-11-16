// Patterns: many copies of a feature in one statement, built in one operation. A pattern step
// names a host face, a feature (any P2.2 feature without its position: pocket, slot, opening,
// boss, plate, panel) and a layout (row, across, grid, circle, path, points; see
// patterns-layout.ts). Every copy is placed on the face, checked (on the face, clear of earlier
// features and of the other copies), turned to the face's normal there, and its tool solid made;
// the tools are united into one tool body and cut or joined once (a plate or panel: one cut and
// one join). Copies are named by index: <id>.<i>:floor, <id>.<i>:wall.<n>, <id>.<i>:top ...;
// the group name <id> selects all of them (`groupFaces`). Several items in one step are named
// <id>.<k>.<i>. A pattern acts on the stated face only. With both_sides: true (or symmetry "x")
// a pattern wholly off X = 0 is mirrored too (roles end .left / .right); one_side wins. `copy_to` repeats the copies on other faces, positions scaled by
// the faces' sizes (not the sizes of the copies), mirrored in u when the face is the mirror image.
// Presets (rail, ribs, louvres, lightening) are a feature and a layout with stated defaults.
// Turn: the feature's own `turn` adds to the turn the layout gives each copy (a row turns its
// copies to the row's direction, an across row by its rake, a circle to face out): a copy stands
// at layout turn + feature turn, counted on the face from its own u axis toward v. The reply
// says both and the first copy's angle.
// Kinds `band` and `wrapped_plate` follow a round face at constant height (patterns-wrap.ts);
// `wrap: true` on a plate in a pattern does the same per copy.

import type { Cad } from "../backends/cad.ts";
import type { EvalArgs, EvalOutput } from "../doc/rebuild.ts";
import { Part } from "../kernel/exact/part.ts";
import { resolveSection } from "../kernel/exact/section.ts";
import type { Prim, V2 } from "../kernel/exact/section.ts";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import {
  Geometry,
  add,
  cross,
  describeDirection,
  dot,
  fmtM,
  nearestNames,
  partMesh,
  place,
  scale,
  sub,
  unit,
} from "../place/index.ts";
import type { FaceInfo, Relation, Vec3 } from "../place/index.ts";
import { zoneFamily } from "./face-piece.ts";
import { FeatureError, hostPiece } from "./features.ts";
import type { FeatureSpec, OutlineSpec } from "./features.ts";
import {
  bounds2,
  insetOutline,
  insidePoly,
  outlinePoints,
  outlinePrims,
  primsToLoop,
  transformPrims,
} from "./features-outline.ts";
import { LayoutError, layoutCopies, placePoints } from "./patterns-layout.ts";
import type { Copy, Layout, LayoutFace } from "./patterns-layout.ts";
import { FOOT, fitRound, renameOp, ring } from "./patterns-wrap.ts";
import { addRefLine } from "./refs.ts";
import { applyWrappedRibs } from "./ribs-wrap.ts";
import type { WrapRibSpec } from "./ribs-wrap.ts";
import type { Round } from "./patterns-wrap.ts";
import { facesByWay } from "./face-words.ts";
import { checking, notePrint } from "./check-mode.ts";
import { facesLine } from "./face-names.ts";
import { applyFlatsPattern, isFlatsLayout } from "./flats.ts";

export type { Layout };

export const PATTERN_FEATURES = [
  "pocket",
  "slot",
  "opening",
  "boss",
  "plate",
  "panel",
  "framed",
] as const;
export type PatternFeatureKind = (typeof PATTERN_FEATURES)[number];

/** A feature without its position. */
export type PatternFeature = Omit<
  FeatureSpec,
  "face" | "at" | "symmetry" | "one_side" | "edge" | "width" | "floor"
> & {
  kind: PatternFeatureKind;
  /** Plate only: follow a round face at constant height. */
  wrap?: boolean;
};

export interface PatternItem {
  feature: PatternFeature;
  layout: Layout;
  /** Circle only: one more copy at the centre (named <id>.centre). */
  centre?: PatternFeature;
}

export const PRESETS = ["rail", "ribs", "louvres", "lightening"] as const;
export type PresetName = (typeof PRESETS)[number];

export interface PatternSpec {
  /** Host face. `face` is taken as well. */
  on?: string;
  face?: string;
  feature?: PatternFeature;
  layout?: Layout;
  /** Several features in one step (one operation for all). */
  items?: PatternItem[];
  /** A named preset; its own params below override the defaults. */
  preset?: PresetName;
  edge?: string;
  count?: number;
  pitch?: number;
  width?: number;
  height?: number;
  depth?: number;
  angle?: number;
  length?: number;
  slope?: number;
  /** Circle: one more copy at the centre. */
  centre?: PatternFeature;
  /** Position of the pattern's centre (grid, circle, path, points, across): relations. */
  at?: Relation[];
  /** Copies off the face or on an earlier feature are dropped and listed instead of refused. */
  clip?: boolean;
  /** "x": also the mirror image across X = 0 (same as both_sides). Default: the stated face only. */
  symmetry?: "x" | "none";
  /** Also the mirror image across X = 0, when the pattern is wholly off that plane. */
  both_sides?: boolean;
  one_side?: boolean;
  allow_overlap?: boolean;
  /** The same copies on these faces too (positions scaled by the faces' sizes). */
  copy_to?: string[];
  /** The layout's points (points, a row's from and to) are world points [x, y, z], taken onto the face. */
  world?: boolean;
  /** Ribs only: run each rib on round onto these faces, or all round (ribs-wrap.ts). */
  wrap?: true | string[];
  /** Ribs with wrap: the direction word the ribs repeat along. */
  along?: string;
  /** Ribs with wrap: metres over which the height ramps up from the band's ends. */
  fade?: number;
  margin?: number;
}

export interface PatternResult {
  text: string;
  names: string[];
  /** Copy names made (`<id>.<i>` and twins share it), dropped copies with the reason. */
  copies: string[];
  dropped: { name: string; why: string }[];
  ms: number;
  /**
   * Each copy's place (mirror twins too): its name with the side, the point on the face, the
   * face's normal there, the face's axes (x, y) and the copy's turn on the face, degrees.
   */
  sites: { op: string; o: Vec3; n: Vec3; x: Vec3; y: Vec3; turn: number }[];
}

/** A layout's points given as world points (x, y, z; `world: true`): taken into the face's own (u, v). */
function worldLayout(
  l: Layout,
  F: { origin: Vec3; across: Vec3; up: Vec3 },
): Layout {
  const uv = (p: number[]): V2 =>
    p.length === 3
      ? [
          dot(sub(p as Vec3, F.origin), F.across),
          dot(sub(p as Vec3, F.origin), F.up),
        ]
      : (p as V2);
  if (l.type === "points")
    return {
      ...l,
      points: l.points.map((p) =>
        p.length === 3 && Array.isArray(p) ? uv(p as number[]) : p,
      ),
    };
  const from = l.type === "row" ? (l.from as number[] | undefined) : undefined;
  const to = l.type === "row" ? (l.to as number[] | undefined) : undefined;
  if (l.type === "row" && (from?.length === 3 || to?.length === 3))
    return {
      ...l,
      ...(from ? { from: uv(from) } : {}),
      ...(to ? { to: uv(to) } : {}),
    };
  return l;
}

const EPS = 1e-4;
const TOL = 1e-5;
const rad = (d: number) => (d * Math.PI) / 180;
const M = (v: Vec3): Vec3 => [-v[0], v[1], v[2]];

function fail(
  code: FeatureError["code"],
  cause: string,
  where: string,
  retry: string,
): never {
  throw new FeatureError(code, cause, where, retry);
}

// ---------- presets ----------

/** Defaults of each preset, as stated in replies and help. */
export const PRESET_TEXT: Record<PresetName, string> = {
  rail: "rail: raised teeth (boss) across the face along `edge`, tooth length half the pitch, height 0.002 m, side to side; give count and/or pitch (default pitch 0.01 m)",
  ribs: "ribs: raised ribs (boss) 0.002 m wide, 0.0015 m high, side to side across the face, raked `angle` deg (default 0), round ends; give count and/or pitch",
  louvres:
    "louvres: slots (pocket) 0.003 m wide, 0.002 m deep, walls 30 deg, across the face with 0.003 m kept free at the sides and ends; give count and/or pitch",
  lightening:
    "lightening: triangular openings (polygon 3, 0.01 m across corners) along `edge`, turned in turn, 0.004 m in from the edge; give count and/or pitch",
};

function presetItems(s: PatternSpec): PatternItem[] {
  const count = s.count;
  const pitch = s.pitch ?? (count === undefined ? 0.01 : undefined);
  switch (s.preset!) {
    case "rail": {
      const p = pitch ?? 0.01;
      return [
        {
          feature: {
            kind: "boss",
            outline: { rect: [s.width ?? p / 2, 1] },
            height: s.height ?? 0.002,
          },
          layout: {
            type: "across",
            ...(s.edge ? { edge: s.edge } : {}),
            ...(count !== undefined ? { count } : {}),
            ...(pitch !== undefined ? { pitch } : {}),
          },
        },
      ];
    }
    case "ribs": {
      const w = s.width ?? 0.002;
      return [
        {
          feature: {
            kind: "boss",
            outline: { rounded: [w, 1, w / 2 - 1e-6] },
            height: s.height ?? 0.0015,
            ...(s.slope !== undefined ? { slope: s.slope } : {}),
          },
          layout: {
            type: "across",
            ...(s.edge ? { edge: s.edge } : {}),
            ...(count !== undefined ? { count } : {}),
            ...(pitch !== undefined ? { pitch } : {}),
            angle: s.angle ?? 0,
          },
        },
      ];
    }
    case "louvres": {
      const w = s.width ?? 0.003;
      return [
        {
          feature: {
            kind: "pocket",
            outline: { rect: [w, 1] },
            depth: s.depth ?? 0.002,
            slope: s.slope ?? 30,
          },
          layout: {
            type: "across",
            ...(s.edge ? { edge: s.edge } : {}),
            ...(count !== undefined ? { count } : {}),
            ...(pitch !== undefined ? { pitch } : {}),
            angle: s.angle ?? 0,
            inset: 0.003,
            margin: 0.003,
          },
        },
      ];
    }
    case "lightening": {
      if (!s.edge)
        fail(
          "query.name",
          'preset "lightening": needs edge (the row runs along it).',
          "",
          'give edge: "<face>|<face>"',
        );
      return [
        {
          feature: {
            kind: "opening",
            outline: { polygon: 3, size: s.width ?? 0.01 },
          },
          layout: {
            type: "row",
            edge: s.edge,
            inset: 0.004,
            ...(count !== undefined ? { count } : {}),
            ...(pitch !== undefined ? { pitch } : {}),
            margin: 0.004,
          },
        },
      ];
    }
  }
}

// ---------- the face the copies sit on ----------

interface Hit {
  t: number;
  region: number;
}

class Rays {
  readonly m: RegionMesh;
  readonly E: Float64Array;
  readonly lo: Vec3;
  readonly hi: Vec3;
  constructor(m: RegionMesh) {
    this.m = m;
    const P = m.positions;
    const T = m.triangles;
    const n = T.length / 3;
    this.E = new Float64Array(n * 9);
    const lo: Vec3 = [Infinity, Infinity, Infinity];
    const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < P.length; i++) {
      lo[i % 3] = Math.min(lo[i % 3]!, P[i]!);
      hi[i % 3] = Math.max(hi[i % 3]!, P[i]!);
    }
    this.lo = lo;
    this.hi = hi;
    for (let t = 0; t < n; t++) {
      const a = T[t * 3]! * 3;
      const b = T[t * 3 + 1]! * 3;
      const c = T[t * 3 + 2]! * 3;
      this.E.set(
        [
          P[a]!,
          P[a + 1]!,
          P[a + 2]!,
          P[b]! - P[a]!,
          P[b + 1]! - P[a + 1]!,
          P[b + 2]! - P[a + 2]!,
          P[c]! - P[a]!,
          P[c + 1]! - P[a + 1]!,
          P[c + 2]! - P[a + 2]!,
        ],
        t * 9,
      );
    }
  }
  get diag(): number {
    return Math.hypot(...sub(this.hi, this.lo));
  }
  regionsOf(name: string): Set<number> {
    const out = new Set<number>();
    this.m.regions.forEach((r, i) => {
      if (r.name === name || r.name.replace(/#\d+$/, "") === name) out.add(i);
    });
    return out;
  }
  ray(o: Vec3, d: Vec3, only: Set<number> | null): Hit[] {
    const hits: Hit[] = [];
    const E = this.E;
    const R = this.m.region;
    const n = E.length / 9;
    const [dx, dy, dz] = d;
    for (let t = 0; t < n; t++) {
      const reg = R[t]!;
      if (only && !only.has(reg)) continue;
      const i = t * 9;
      const e1x = E[i + 3]!,
        e1y = E[i + 4]!,
        e1z = E[i + 5]!;
      const e2x = E[i + 6]!,
        e2y = E[i + 7]!,
        e2z = E[i + 8]!;
      const px = dy * e2z - dz * e2y;
      const py = dz * e2x - dx * e2z;
      const pz = dx * e2y - dy * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      if (Math.abs(det) < 1e-18) continue;
      const sx = o[0] - E[i]!,
        sy = o[1] - E[i + 1]!,
        sz = o[2] - E[i + 2]!;
      const u = (sx * px + sy * py + sz * pz) / det;
      if (u < -1e-9 || u > 1 + 1e-9) continue;
      const qx = sy * e1z - sz * e1y;
      const qy = sz * e1x - sx * e1z;
      const qz = sx * e1y - sy * e1x;
      const v = (dx * qx + dy * qy + dz * qz) / det;
      if (v < -1e-9 || u + v > 1 + 1e-9) continue;
      const k = (e2x * qx + e2y * qy + e2z * qz) / det;
      if (k > 1e-9) hits.push({ t: k, region: reg });
    }
    return hits.sort((x, y) => x.t - y.t);
  }
}

interface Host {
  name: string;
  info: FaceInfo;
  set: Set<number>;
  /** Point on the face under (u, v) along the face normal, or null. */
  hit(q: V2): Vec3 | null;
  world(q: V2): Vec3;
  round: Round | null;
}

interface Site {
  /** Copy name (op) and role suffix. */
  op: string;
  sfx: string;
  o: Vec3;
  n: Vec3;
  x: Vec3;
  y: Vec3;
  prims: Prim[];
  feat: PatternFeature;
  lift: number;
  sink: number;
  thick: number;
  thickMax: number;
  host: Host;
  twin: boolean;
  /** The copy's turn on the face from its layout, degrees. */
  turn: number;
}

/** Feature outline as primitives centred on its box, turned by the feature's own turn. */
function featurePrims(f: PatternFeature, span?: number): Prim[] {
  let ol = f.outline;
  if (!ol)
    fail(
      "section.zero",
      `pattern: the feature has no outline.`,
      "",
      "give feature.outline: {rect: [0.004, 0.01]} (or rounded, circle, slot, polygon, loop)",
    );
  if (span !== undefined) {
    // across: the long size runs side to side
    if ("rect" in ol!) ol = { rect: [ol.rect[0], span] };
    else if ("rounded" in ol!)
      ol = {
        rounded: [
          ol.rounded[0],
          span,
          Math.min(ol.rounded[2], ol.rounded[0] / 2 - 1e-6),
        ],
      };
    else if ("slot" in ol!) ol = { rect: [ol.slot[1], span] };
    else
      fail(
        "section.zero",
        "pattern across: the outline must be rect, rounded or slot (its long size becomes the span).",
        "",
        "give outline: {rect: [width, 1]}",
      );
  }
  const p = transformPrims(
    outlinePrims(ol!, f.corner ?? 0),
    f.turn ?? 0,
    false,
    false,
  );
  const b = bounds2(outlinePoints(p));
  const c: V2 = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2];
  return shift(p, c);
}

function shift(prims: Prim[], c: V2): Prim[] {
  const f = (p: V2): V2 => [p[0] - c[0], p[1] - c[1]];
  return prims.map((p) =>
    p.kind === "line"
      ? { ...p, a: f(p.a), b: f(p.b) }
      : p.kind === "arc"
        ? { ...p, a: f(p.a), b: f(p.b), m: f(p.m), c: f(p.c) }
        : { ...p, c: f(p.c) },
  );
}

const grown = (prims: Prim[], by: number): V2[] =>
  by
    ? outlinePoints(
        resolveSection({
          ...primsToLoop(prims),
          offset: by,
          frame: { origin: [0, 0, 0], xDir: [1, 0, 0], normal: [0, 0, 1] },
        }).loops[0]!,
      )
    : outlinePoints(prims);

const isCut = (k: PatternFeatureKind) => k !== "boss";
const footGrow = (f: PatternFeature) =>
  f.kind === "plate"
    ? (f.gap ?? 0)
    : f.kind === "framed"
      ? (f.rim?.width ?? 0)
      : 0;

/** A tool solid on a site, faces renamed to `<op>:<role><sfx>`. */
function tool(
  cad: Cad,
  s: Site,
  a: {
    inward: boolean;
    start: number;
    length: number;
    offset?: number;
    slope?: number;
    prims?: Prim[];
    o?: Vec3;
    roles: (role: string) => string;
  },
): Part {
  const slope = a.slope ?? 0;
  const t = Math.tan(rad(slope));
  const n = a.inward ? scale(s.n, -1) : s.n;
  const o0 = a.o ?? s.o;
  const origin = a.inward
    ? add(o0, scale(s.n, a.start))
    : add(o0, scale(s.n, -a.start));
  const l = primsToLoop(transformPrims(a.prims ?? s.prims, 0, false, a.inward));
  const off = (a.offset ?? 0) + (slope ? a.start * t : 0);
  const tmp = `${s.op}__t`;
  const part = Part.extrude(cad, {
    id: tmp,
    section: {
      ...(off ? { ...l, offset: off } : l),
      frame: { origin, normal: n, xDir: s.x },
    },
    distance: a.length,
    ...(slope ? { draft: slope } : {}),
  });
  renameOp(part, tmp, (role) => ({ op: s.op, role: a.roles(role) + s.sfx }));
  return part;
}

const sideTo =
  (prefix: string, capEnd: string, capStart: string) => (role: string) =>
    role.startsWith("side.")
      ? `${prefix}.${role.slice(5)}`
      : role === "cap.end"
        ? capEnd
        : role === "cap.start"
          ? capStart
          : role;

/** Tools of one site: what is cut, what is joined, and what is cut after the join. */
function siteTools(
  cad: Cad,
  s: Site,
): { cut: Part[]; join: Part[]; after: Part[] } {
  const f = s.feat;
  const slope = f.slope ?? 0;
  const cut: Part[] = [];
  const join: Part[] = [];
  const after: Part[] = [];
  const depth = typeof f.depth === "number" ? f.depth : 0;
  const through = f.kind === "opening" || f.depth === "through";
  const pocket = (offset: number, d: number, sl: number, prims?: Prim[]) =>
    tool(cad, s, {
      inward: true,
      start: s.lift,
      length: s.lift + d,
      offset,
      slope: sl,
      ...(prims ? { prims } : {}),
      roles: sideTo("wall", "floor", "mouth"),
    });
  if (f.wrap && f.kind === "plate") {
    const R = s.host.round!;
    const gap = f.gap ?? 0;
    const groove = f.groove ?? gap;
    // prisms along the copy's normal through the round, cut to the ring
    // from near the axis outward only, so the ring's far side is not caught
    const prism = (op: string, by: number, roles: (r: string) => string) =>
      tool(
        cad,
        { ...s, op },
        {
          inward: false,
          start: R.radius * 0.9,
          length: R.radius * 0.9 + f.height! + 0.005,
          offset: by,
          roles,
        },
      );
    const along = (q: Vec3) => dot(sub(q, R.centre), R.axis);
    const pts = grown(s.prims, gap).map((q) =>
      along(add(add(s.o, scale(s.x, q[0])), scale(s.y, q[1]))),
    );
    const s0 = Math.min(...pts) - 0.001;
    const s1 = Math.max(...pts) + 0.001;
    if (gap > 0) {
      const g = prism(s.op, gap, sideTo("wall", "floor", "mouth"));
      const rg = ring(
        cad,
        `${s.op}__g`,
        R,
        s0,
        s1,
        R.radius - groove,
        R.radius + 0.002,
      );
      g.intersect(rg);
      renameOp(g, `${s.op}__g`, (role) => ({
        op: s.op,
        role:
          (role === "base" ? "floor" : role === "top" ? "mouth" : role) + s.sfx,
      }));
      cut.push(g);
    }
    const p = prism(s.op, 0, sideTo("plate", "top", "base"));
    const rp = ring(
      cad,
      `${s.op}__r`,
      R,
      s0,
      s1,
      R.radius - Math.max(groove, 0) - FOOT,
      R.radius + f.height!,
    );
    p.intersect(rp);
    renameOp(p, `${s.op}__r`, (role) => ({
      op: s.op,
      role: (role === "base" ? "base" : role === "top" ? "top" : role) + s.sfx,
    }));
    join.push(p);
    return { cut, join, after };
  }
  switch (f.kind) {
    case "pocket":
    case "slot":
    case "opening":
      cut.push(
        pocket(0, through ? s.thickMax + 0.001 : depth, through ? 0 : slope),
      );
      break;
    case "boss":
      join.push(
        tool(cad, s, {
          inward: false,
          start: s.sink,
          length: s.sink + f.height!,
          slope,
          roles: sideTo("wall", "top", "base"),
        }),
      );
      break;
    case "plate": {
      const gap = f.gap!;
      const groove = f.groove ?? gap;
      cut.push(pocket(gap, groove, 0));
      join.push(
        tool(cad, s, {
          inward: false,
          o: add(s.o, scale(s.n, -groove)),
          start: s.sink,
          length: s.sink + groove + f.height!,
          slope,
          roles: sideTo("plate", "top", "base"),
        }),
      );
      break;
    }
    case "panel": {
      const g2 = bounds2(outlinePoints(s.prims)).size;
      const gap = f.gap ?? Math.min(g2[0], g2[1]) / 8;
      const inset = f.inset ?? depth / 2;
      const inner = insetOutline(f.outline!, f.corner ?? 0, gap);
      if (!inner)
        fail(
          "section.offset",
          `panel copy ${s.op}: a gap of ${fmtM(gap)} m leaves no panel.`,
          "",
          `give gap at most ${fmtM(Math.min(g2[0], g2[1]) * 0.4)}`,
        );
      // the inner panel turned like the copy (its prims carry the copy's own turn)
      const ref = transformPrims(
        featurePrims({ ...f, outline: inner!.spec, corner: inner!.corner }),
        s.turn,
        false,
        false,
      );
      const ip = s.twin ? transformPrims(ref, 0, true, false) : ref;
      cut.push(pocket(0, depth, 0));
      join.push(
        tool(cad, s, {
          inward: false,
          o: add(s.o, scale(s.n, -depth)),
          start: s.sink,
          length: s.sink + depth - inset,
          prims: ip,
          roles: sideTo("panel", "top", "base"),
        }),
      );
      break;
    }
    case "framed": {
      // as the framed feature: the rim is joined, then its inner slope and the bore are cut
      const rim = f.rim!;
      const rh = rim.height;
      const foot = Math.max(s.sink, (rim.depth ?? 0) + s.sink);
      if (rh > 0)
        join.push(
          tool(cad, s, {
            inward: false,
            start: foot,
            length: foot + rh,
            offset: rim.width,
            slope: rim.slope_out ?? 0,
            roles: sideTo("rim.out", "rim", "base"),
          }),
        );
      const top: Site = { ...s, lift: rh + EPS };
      const si = rim.slope_in ?? 0;
      const ld = rim.depth ?? 0;
      if (si > 0 && rh + ld > 0)
        after.push(
          tool(cad, top, {
            inward: true,
            start: top.lift,
            length: top.lift + ld + 5e-4,
            offset: ld * Math.tan(rad(si)),
            slope: si,
            roles: sideTo("rim.in", "rim.ledge", "mouth"),
          }),
        );
      after.push(
        tool(cad, top, {
          inward: true,
          start: top.lift,
          length: top.lift + (through ? s.thickMax + 0.001 : depth),
          roles: sideTo("wall", "floor", "mouth"),
        }),
      );
      break;
    }
  }
  return { cut, join, after };
}

// ---------- the pattern ----------

function checkFeature(f: PatternFeature, label: string): void {
  if (!f || !PATTERN_FEATURES.includes(f.kind as never))
    fail(
      "library",
      `${label}: feature kind ${JSON.stringify(f?.kind)} cannot be repeated.`,
      "",
      `use one of ${PATTERN_FEATURES.join(", ")}${(f?.kind as string) === "step" ? " (a step runs the whole length of one edge, so it has no position to repeat; for notches along an edge use a pattern of pocket with a row along that edge)" : ""}`,
    );
  if (
    f.kind === "framed" &&
    !(f.rim && f.rim.width > 0 && f.rim.height >= 0 && f.depth !== undefined)
  )
    fail(
      "extrude.zero",
      `${label}: a framed opening needs rim {width, height} and depth.`,
      "",
      `give rim: {width: 0.003, height: 0.0015, slope_out: 30, slope_in: 30}, depth: "through" or metres`,
    );
  if (f.wrap && f.kind !== "plate")
    fail(
      "library",
      `${label}: wrap is taken on plate only; a ${f.kind} cut into or standing on a round face has a flat floor or top, because the kernel extrudes a flat outline along one normal.`,
      "",
      "leave out wrap, or use a plate with wrap: true (or the band kind for a ring)",
    );
  if ((f.kind === "boss" || f.kind === "plate") && !(f.height! > 0))
    fail(
      "extrude.zero",
      `${label}: ${f.kind} needs height.`,
      "",
      "give height: 0.002",
    );
  if (f.kind === "plate" && !f.wrap && !(f.gap! > 0))
    fail("extrude.zero", `${label}: plate needs gap.`, "", "give gap: 0.001");
  if (
    (f.kind === "pocket" || f.kind === "slot" || f.kind === "panel") &&
    !(typeof f.depth === "number"
      ? f.depth > 0
      : f.depth === "through" && f.kind !== "panel")
  )
    fail(
      "extrude.zero",
      `${label}: ${f.kind} needs depth.`,
      "",
      'give depth: 0.002 (or "through")',
    );
  if (f.depth !== undefined && typeof f.depth === "object")
    fail(
      "extrude.zero",
      `${label}: depth up_to is not taken in a pattern.`,
      "",
      'give depth in metres or "through"',
    );
}

/** The faces of a pattern step: every face whose operation is `<id>` or starts `<id>.`. */
export function groupFaces(part: Part, id: string): string[] {
  return part.names().filter((n) => {
    const op = n.slice(0, n.indexOf(":"));
    return op === id || op.startsWith(`${id}.`);
  });
}

function hostOf(
  geo: Geometry,
  rays: Rays,
  name: string,
  label: string,
  wantRound: boolean,
): Host {
  // a face in pieces is one host: the largest piece gives the frame, all pieces the checks
  const piece = hostPiece(geo, rays.m, { face: name });
  const whole = piece ? name : null;
  if (piece) name = piece;
  if (!geo.hasFace(name))
    fail(
      "query.name",
      `${label}: no face is named "${name}".`,
      `nearest faces: ${nearestNames(name, geo.faceNames()).join(", ")}; the faces by the way they face: ${facesByWay(geo)}`,
      'use one of those names, or a direction word (on: "top")',
    );
  const info = geo.face(name, label);
  const set = rays.regionsOf(whole ?? name);
  // zones raised or sunk on this side stand for it where they moved it: a copy stated on the
  // side lands on the zone's top or floor at its place
  if (!wantRound)
    for (const r of zoneFamily(rays.m, whole ?? name, info.normal)) set.add(r);
  const F = info.frame;
  const BIG = rays.diag * 2 + 1;
  const world = (q: V2): Vec3 =>
    add(add(F.origin, scale(F.across, q[0])), scale(F.up, q[1]));
  const hit = (q: V2): Vec3 | null => {
    const w = world(q);
    const h = rays.ray(
      add(w, scale(info.normal, BIG)),
      scale(info.normal, -1),
      set,
    )[0];
    return h
      ? add(add(w, scale(info.normal, BIG)), scale(info.normal, -h.t))
      : null;
  };
  let round: Round | null = null;
  if (wantRound) {
    // every piece of the round side: name without its piece index
    const base = name.replace(/#\d+$/, "");
    const all = rays.regionsOf(base);
    round = fitRound(rays.m, all.size ? all : set, label);
  }
  return { name, info, set, hit, world, round };
}

/**
 * Applies a pattern to `body` (changed in place): one cut and/or one join for every copy.
 * Throws a FeatureError with the count or pitch that fits.
 */
export function applyPattern(
  cad: Cad,
  body: Part,
  id: string,
  spec: PatternSpec,
  opts: { single?: boolean } = {},
): PatternResult {
  const label = `pattern "${id}"`;
  const faceName = spec?.on ?? spec?.face;
  if (typeof faceName !== "string")
    fail(
      "query.name",
      `${label}: no host face.`,
      "",
      'give on: "<face name>", for example "block:side.3"',
    );
  if (spec.preset !== undefined && !PRESETS.includes(spec.preset))
    fail(
      "library",
      `${label}: preset "${spec.preset}" is unknown.`,
      "",
      `use one of ${PRESETS.join(", ")}`,
    );
  let items: PatternItem[] = spec.preset
    ? presetItems(spec)
    : spec.items?.length
      ? spec.items
      : spec.feature && spec.layout
        ? [
            {
              feature: spec.feature,
              layout: spec.layout,
              ...(spec.centre ? { centre: spec.centre } : {}),
            },
          ]
        : fail(
            "library",
            `${label}: needs feature and layout, items, or a preset.`,
            "",
            'give feature: {kind: "pocket", outline: {circle: 0.004}, depth: 0.002}, layout: {type: "row", edge: "<edge>", count: 6}; or preset: "rail", count: 14, pitch: 0.01',
          );
  items.forEach((it, k) => {
    checkFeature(it.feature, `${label} item ${k}`);
    if (it.centre) checkFeature(it.centre, `${label} centre`);
  });
  const wantsRound = items.some((it) => it.feature.wrap || it.centre?.wrap);
  const mesh = partMesh(cad, body);
  const geo = new Geometry(mesh);
  const rays = new Rays(mesh);
  const BIG = rays.diag * 2 + 1;
  const main = hostOf(geo, rays, faceName!, label, wantsRound);
  if (spec.world)
    items = items.map((it) => ({
      ...it,
      layout: worldLayout(it.layout, main.info.frame),
    }));

  // pattern centre from its relations
  const centreOf = (h: Host, size: V2): V2 => {
    const rels = (spec.at ?? []).filter(
      (r) =>
        r.rel !== "proud_of" && r.rel !== "flush_with" && r.rel !== "seated_in",
    );
    if (!rels.length) return [0, 0];
    const p = place(geo, {
      name: id,
      size: [Math.max(size[0], 1e-5), Math.max(size[1], 1e-5), 1e-4],
      relations: [{ rel: "proud_of", face: h.name }, ...rels],
      symmetry: "none",
    }).parts[0]!;
    const d = sub(p.centre, h.info.frame.origin);
    return [dot(d, h.info.frame.across), dot(d, h.info.frame.up)];
  };
  const layoutNotes: string[] = [];
  const layoutFace = (h: Host, centre: V2): LayoutFace => ({
    notes: layoutNotes,
    on: (q) => h.hit(q) !== null,
    edge: (name) => {
      const e = geo.edge(name, label);
      if (
        !e.faces.some(
          (f) => f.replace(/#\d+$/, "") === h.name.replace(/#\d+$/, ""),
        )
      )
        fail(
          "query.name",
          `${label}: edge "${name}" is not on face "${h.name}".`,
          `its faces: ${e.faces.join(", ")}`,
          `name an edge of ${h.name}`,
        );
      const F = h.info.frame;
      return e.points.map((p) => {
        const d = sub(p, F.origin);
        return [dot(d, F.across), dot(d, F.up)] as V2;
      });
    },
    centre,
    extent: { u: h.info.across, v: h.info.up },
  });

  // ----- copies in the face's 2D frame -----
  interface Plan {
    item: number;
    op: string;
    copy: Copy;
    feat: PatternFeature;
    prims: Prim[];
    host: Host;
  }
  const multi = items.length > 1;
  const plan: Plan[] = [];
  const layoutOf = (
    it: PatternItem,
    k: number,
    lay: Layout,
    h: Host,
  ): Plan[] => {
    const base = featurePrims(
      it.feature,
      lay.type === "across" ? 1 : undefined,
    );
    const sz = bounds2(outlinePoints(base)).size;
    const centre = centreOf(h, sz);
    let copies: Copy[];
    try {
      copies = layoutCopies(lay, layoutFace(h, centre), { u: sz[0], v: sz[1] });
    } catch (e) {
      if (e instanceof LayoutError)
        fail("section.zero", `${label}: ${e.message}`, `on ${h.name}`, e.retry);
      throw e;
    }
    const out: Plan[] = copies.map((c) => ({
      item: k,
      op: opts.single ? id : multi ? `${id}.${k}.${c.i}` : `${id}.${c.i}`,
      copy: c,
      feat: it.feature,
      prims: transformPrims(
        c.span !== undefined ? featurePrims(it.feature, c.span) : base,
        c.turn,
        false,
        false,
      ),
      host: h,
    }));
    if (it.centre && lay.type === "circle")
      out.push({
        item: k,
        op: multi ? `${id}.${k}.centre` : `${id}.centre`,
        copy: { i: -1, at: centre, turn: 0 },
        feat: it.centre,
        prims: featurePrims(it.centre),
        host: h,
      });
    return out;
  };
  items.forEach((it, k) => plan.push(...layoutOf(it, k, it.layout, main)));

  // ----- copy_to: the same copies on other faces, positions scaled by the faces' sizes -----
  const copyText: string[] = [];
  (spec.copy_to ?? []).forEach((to, j) => {
    const h = hostOf(geo, rays, to, label, wantsRound);
    const S = main.info;
    const T = h.info;
    const su = T.width / (S.width || 1);
    const sv = T.height / (S.height || 1);
    const mirrored =
      dot(T.normal, M(S.normal)) > 0.999 && Math.abs(S.normal[0]) > 1e-3;
    const src = plan.filter((p) => p.host === main);
    for (const p of src) {
      const q = p.copy.at;
      plan.push({
        ...p,
        op: `${id}.c${j + 1}${p.op.slice(id.length)}`,
        copy: {
          ...p.copy,
          at: [(mirrored ? -q[0] : q[0]) * su, q[1] * sv],
          turn: mirrored ? -p.copy.turn : p.copy.turn,
        },
        prims: mirrored ? transformPrims(p.prims, 0, true, false) : p.prims,
        host: h,
      });
    }
    copyText.push(
      `${to}${mirrored ? " (mirror image)" : ""}, positions scaled ${su.toFixed(3)} x ${sv.toFixed(3)}`,
    );
  });

  // ----- checks: on the face, clear of earlier features, clear of each other -----
  const dropped: { name: string; why: string }[] = [];
  const keep: Plan[] = [];
  const roleRe = /^(floor|wall\.|top|rim|panel\.|plate\.)/;
  const others = mesh.regions
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => roleRe.test(r.name.slice(r.name.indexOf(":") + 1)));
  const otherPts: { p: Vec3; name: string }[] = [];
  if (others.length && !spec.allow_overlap) {
    const set = new Set(others.map((o) => o.i));
    const P = mesh.positions;
    const Tr = mesh.triangles;
    for (let t = 0; t < Tr.length / 3; t++) {
      if (!set.has(mesh.region[t]!)) continue;
      const v = [0, 1, 2].map((k) => {
        const i = Tr[t * 3 + k]! * 3;
        return [P[i]!, P[i + 1]!, P[i + 2]!] as Vec3;
      });
      const name = mesh.regions[mesh.region[t]!]!.name;
      otherPts.push(...v.map((p) => ({ p, name })), {
        p: scale(add(add(v[0]!, v[1]!), v[2]!), 1 / 3),
        name,
      });
    }
  }
  const polyOf = (p: Plan) =>
    placePoints(grown(p.prims, footGrow(p.feat)), p.copy.at, 0);
  const why = (p: Plan): string | null => {
    const poly = polyOf(p);
    const across = p.copy.span !== undefined;
    // across copies run to the sides: their centre line must be on the face
    const test = across ? [p.copy.at] : poly;
    const miss = test.find((q) => !p.host.hit(q));
    if (miss) {
      // off the host because an earlier feature's face lies there?
      const w = p.host.world(miss);
      const n = p.host.info.normal;
      const h = rays.ray(add(w, scale(n, BIG)), scale(n, -1), null)[0];
      const nm = h ? mesh.regions[h.region]!.name : "";
      if (h && roleRe.test(nm.slice(nm.indexOf(":") + 1)))
        return `on earlier feature ${nm.split(":")[0]} (${nm})`;
    }
    if (miss) {
      // say which face is there instead (a shaped side's slope, the face past a border)
      const w = p.host.world(miss);
      const n = p.host.info.normal;
      const h = rays.ray(add(w, scale(n, BIG)), scale(n, -1), null)[0];
      const nm = h ? mesh.regions[h.region]!.name : "";
      const there =
        nm && nm !== p.host.name
          ? `; face ${nm} is there, at (${w.map((x) => x.toFixed(3)).join(", ")}) m`
          : "";
      return `off face ${p.host.name} near (${fmtM(miss[0])}, ${fmtM(miss[1])}) m${there}`;
    }
    if (!p.host.hit(p.copy.at)) return `off face ${p.host.name}`;
    if (otherPts.length) {
      const F = p.host.info.frame;
      const reach = isCut(p.feat.kind)
        ? typeof p.feat.depth === "number"
          ? p.feat.depth
          : BIG
        : 0;
      const up = p.feat.height ?? 0;
      const o = p.host.hit(p.copy.at)!;
      for (const { p: w, name } of otherPts) {
        const d = sub(w, o);
        const h = dot(d, p.host.info.normal);
        if (Math.abs(h) < TOL || h < -reach - TOL || h > up + TOL) continue;
        const q: V2 = [
          dot(sub(w, F.origin), F.across),
          dot(sub(w, F.origin), F.up),
        ];
        if (insidePoly(poly, q))
          return `on earlier feature ${name.split(":")[0]} (${name})`;
      }
    }
    return null;
  };
  for (const p of plan) {
    const w = why(p);
    if (!w) keep.push(p);
    else if (spec.clip) dropped.push({ name: p.op, why: w });
    else {
      const it = items[p.item]!;
      fail(
        "section.zero",
        `${label}: copy ${p.op} is ${w}.`,
        `layout ${it.layout.type} of ${plan.filter((x) => x.item === p.item && x.host === p.host).length} copies on ${p.host.name}`,
        suggest(
          it,
          plan.filter((x) => x.item === p.item && x.host === p.host).length,
          (lay) => {
            const tryPlans = layoutOf(it, p.item, lay, p.host);
            return tryPlans.every((x) => !why(x));
          },
          {
            name: p.host.name,
            across: p.host.info.across,
            up: p.host.info.up,
            frame: p.host.info.frame,
          },
        ),
      );
    }
  }
  // copies of this step must not overlap each other
  const polys = keep.map((p) => ({
    p,
    poly: polyOf(p),
    b: bounds2(polyOf(p)),
  }));
  for (let a = 0; a < polys.length; a++)
    for (let b = a + 1; b < polys.length; b++) {
      const A = polys[a]!;
      const B = polys[b]!;
      if (A.p.host !== B.p.host || spec.allow_overlap) continue;
      if (
        A.b.max[0] < B.b.min[0] ||
        B.b.max[0] < A.b.min[0] ||
        A.b.max[1] < B.b.min[1] ||
        B.b.max[1] < A.b.min[1]
      )
        continue;
      const inA = (q: V2) => insidePoly(A.poly, q);
      const inB = (q: V2) => insidePoly(B.poly, q);
      if (B.poly.some(inA) || A.poly.some(inB)) {
        const it = items[A.p.item]!;
        fail(
          "boolean.pieces",
          `${label}: copies ${A.p.op} and ${B.p.op} overlap.`,
          `at (${fmtM(A.p.copy.at[0])}, ${fmtM(A.p.copy.at[1])}) and (${fmtM(B.p.copy.at[0])}, ${fmtM(B.p.copy.at[1])}) m on ${A.p.host.name}`,
          A.p.item === B.p.item
            ? suggest(
                it,
                keep.filter((x) => x.item === A.p.item && x.host === A.p.host)
                  .length,
                (lay) => {
                  const ps = layoutOf(it, A.p.item, lay, A.p.host).map(polyOf);
                  for (let i = 0; i < ps.length; i++)
                    for (let j = i + 1; j < ps.length; j++)
                      if (ps[j]!.some((q) => insidePoly(ps[i]!, q)))
                        return false;
                  return true;
                },
              )
            : "move one of the items, or say allow_overlap: true",
        );
      }
    }
  if (!keep.length)
    fail(
      "section.zero",
      `${label}: no copy is left on the face.`,
      dropped
        .slice(0, 3)
        .map((d) => `${d.name} ${d.why}`)
        .join("; "),
      "make the pattern smaller or centre it on the face",
    );

  // ----- sites: onto the face, normal there, the solid under it -----
  const sites: Site[] = [];
  const mirrorAll =
    (spec.both_sides === true || spec.symmetry === "x") &&
    !spec.one_side &&
    keep.every((p) => {
      const o = p.host.hit(p.copy.at)!;
      return Math.abs(o[0]) > 1e-6;
    }) &&
    (() => {
      // the whole pattern on one side of X = 0
      const xs = keep.flatMap((p) => polyOf(p).map((q) => p.host.world(q)[0]));
      return Math.min(...xs) > 1e-6 || Math.max(...xs) < -1e-6;
    })();
  for (const p of keep) {
    const h = p.host;
    const pm = h.hit(p.copy.at)!;
    let o = pm;
    let n = h.info.normal;
    if (!h.info.planar) {
      const reg = rays.ray(
        add(pm, scale(h.info.normal, 1e-4)),
        scale(h.info.normal, -1),
        h.set,
      )[0];
      const on = reg
        ? body.onFace(mesh.regions[reg.region]!.name, pm, h.info.normal)
        : null;
      if (on) {
        o = on.point;
        n = on.normal;
      }
      if (h.round && p.feat.wrap) {
        // on a round face the plate's normal is radial
        const rel = sub(o, h.round.centre);
        n = unit(sub(rel, scale(h.round.axis, dot(rel, h.round.axis))));
      }
    }
    const F = h.info.frame;
    const x = unit(sub(F.across, scale(n, dot(F.across, n))));
    const y = cross(n, x);
    const base: Site = {
      op: p.op,
      sfx: "",
      o,
      n,
      x,
      y,
      prims: p.prims,
      turn: p.copy.turn,
      feat: p.feat,
      lift: 0,
      sink: 0,
      thick: Infinity,
      thickMax: 0,
      host: h,
      twin: false,
    };
    const list: Site[] = [base];
    if (mirrorAll) {
      const own = o[0] > 0 ? ".left" : ".right";
      base.sfx = own;
      list.push({
        ...base,
        sfx: own === ".left" ? ".right" : ".left",
        o: M(o),
        n: M(n),
        x: scale(M(x), -1),
        y: M(y),
        prims: transformPrims(base.prims, 0, true, false),
        twin: true,
      });
    }
    for (const s of list) {
      const poly = grown(s.prims, footGrow(s.feat));
      const H: number[] = [];
      let thick = Infinity;
      let thickMax = 0;
      for (const q of [[0, 0] as V2, ...poly]) {
        const w = add(add(s.o, scale(s.x, q[0])), scale(s.y, q[1]));
        const hh = rays.ray(add(w, scale(s.n, BIG)), scale(s.n, -1), null)[0];
        if (!hh) continue;
        const height = BIG - hh.t;
        H.push(height);
        const at = add(w, scale(s.n, height - 1e-7));
        const far = rays.ray(at, scale(s.n, -1), null).find((z) => z.t > 1e-6);
        if (far) {
          thick = Math.min(thick, far.t);
          thickMax = Math.max(thickMax, far.t);
        }
      }
      const margin = h.info.planar ? EPS : EPS + 3e-4;
      s.lift = Math.max(0, ...H) + margin;
      s.sink = Math.max(0, ...H.map((v) => -v)) + margin;
      if (s.feat.kind === "boss" && (s.feat.slope ?? 0) > 0)
        s.sink += s.sink * Math.tan(rad(s.feat.slope!)) + EPS;
      s.thick = thick;
      s.thickMax = thickMax;
      const d = s.feat.depth;
      if (typeof d === "number" && isCut(s.feat.kind) && d >= thick - TOL)
        fail(
          "boolean.pieces",
          `${label}: depth ${fmtM(d)} m of copy ${s.op} goes through the far side; the solid under it is ${fmtM(thick)} m.`,
          `on ${h.name} at (${s.o.map(fmtM).join(", ")}) m`,
          `give depth at most ${fmtM(Math.max(0, thick - 0.0005))} (leaves 0.5 mm), or depth: "through"`,
        );
      sites.push(s);
    }
  }

  // check mode: the box the copies reach (outline with depth or height)
  if (checking())
    notePrint(
      id,
      sites.map((s) => {
        const d = s.feat.depth;
        return {
          o: s.o,
          x: s.x,
          y: s.y,
          n: s.n,
          poly: outlinePoints(s.prims),
          below: isCut(s.feat.kind)
            ? typeof d === "number"
              ? d
              : s.thickMax
            : s.sink,
          above: s.feat.height ?? 0,
        };
      }),
    );

  // ----- tools: united, then one cut and one join -----
  const tBuild = performance.now();
  const cuts: Part[] = [];
  const joins: Part[] = [];
  const afters: Part[] = [];
  // check mode: every copy placed and checked, nothing cut
  for (const s of checking() ? [] : sites) {
    const t = siteTools(cad, s);
    cuts.push(...t.cut);
    joins.push(...t.join);
    afters.push(...t.after);
  }
  const ops: string[] = [];
  if (cuts.length) {
    body.cut(Part.compound(cuts));
    ops.push("one cut");
  }
  if (joins.length) {
    body.join(Part.compound(joins));
    ops.push("one join");
  }
  if (afters.length) {
    body.cut(Part.compound(afters));
    ops.push("one cut after");
  }
  const buildMs = performance.now() - tBuild;

  // ----- reply -----
  const names = new Set<string>();
  for (const n of groupFaces(body, id)) names.add(n.replace(/#\d+$/, ""));
  const meas = body.measure();
  const madeOps = [...new Set(keep.map((p) => p.op))];
  const describe = (it: PatternItem, k: number) => {
    const f = it.feature;
    const ps = keep.filter(
      (p) => p.item === k && p.host === main && p.copy.i >= 0,
    );
    const sz = bounds2(outlinePoints(ps[0]?.prims ?? featurePrims(f))).size;
    const lay = it.layout;
    const size =
      lay.type === "across" && ps[0]?.copy.span !== undefined
        ? `${fmtM(
            bounds2(outlinePoints(featurePrims(f, 1))).size[0],
          )} m wide, ${fmtM(Math.min(...ps.map((p) => p.copy.span!)))} to ${fmtM(Math.max(...ps.map((p) => p.copy.span!)))} m long`
        : `${fmtM(sz[0])} x ${fmtM(sz[1])} m`;
    const how =
      f.kind === "boss"
        ? `${fmtM(f.height!)} m high`
        : f.kind === "plate"
          ? `${fmtM(f.height!)} m high${f.gap ? `, gap ${fmtM(f.gap)} m` : ""}`
          : f.kind === "opening" || f.depth === "through"
            ? "through"
            : `${fmtM(f.depth as number)} m deep`;
    const pitchOf = () => {
      if (ps.length < 2) return "";
      const a = ps[0]!.copy.at;
      const b = ps[1]!.copy.at;
      return `, pitch ${fmtM(Math.hypot(b[0] - a[0], b[1] - a[1]))} m`;
    };
    const where =
      lay.type === "row"
        ? `row ${lay.edge ? `along ${lay.edge}` : "between two points"}${pitchOf()}${lay.orient === "fixed" ? ", kept parallel" : ", turned to the path"}`
        : lay.type === "across"
          ? `across the face${pitchOf()}${lay.angle ? `, raked ${lay.angle} deg` : ""}`
          : lay.type === "grid"
            ? `grid ${lay.rows} x ${lay.cols}, pitch ${typeof lay.pitch === "number" ? fmtM(lay.pitch) : lay.pitch.map(fmtM).join(" x ")} m${lay.stagger ? ", staggered" : ""}${lay.skip?.length ? `, ${lay.skip.length} skipped` : ""}`
            : lay.type === "circle"
              ? `circle of radius ${fmtM(lay.radius)} m from ${lay.start ?? 0} deg${it.centre ? `, ${it.centre.kind} at the centre` : ""}`
              : lay.type === "path"
                ? `path${pitchOf()}`
                : `${ps.length} listed points`;
    const first = ps[0]?.op ?? `${id}.0`;
    const last = ps[ps.length - 1]?.op ?? first;
    // a copy's own turn adds to the turn the layout gives it (the row's direction, a rake)
    const lt = ps[0]?.copy.turn ?? 0;
    const turnText =
      f.turn && ps.length
        ? `; the feature's turn ${f.turn} deg adds to the layout's ${Math.round(lt * 10) / 10} deg: the first copy stands at ${Math.round((lt + f.turn) * 10) / 10} deg on the face (give turn ${Math.round(-lt * 10) / 10} to keep copies square to the face's own axes)`
        : "";
    return `${ps.length} ${f.kind}${f.wrap ? " (wrapped)" : ""} ${size}, ${how}${f.slope ? `, walls ${f.slope} deg` : ""}, ${where}: ${first} to ${last}${turnText}`;
  };
  const text = [
    `pattern ${id} on ${main.name}, faces ${describeDirection(main.info.normal)}: ${items.map(describe).join("; ")}${spec.preset ? ` (preset ${spec.preset})` : ""}; group ${id}${mirrorAll ? `; mirrored (${id}.*:*.left and .right)` : ""}; ${ops.join(" and ")} for ${sites.length} copies, ${(buildMs / 1000).toFixed(2)} s; ${meas.closed ? "closed" : "NOT closed"}, ${meas.faces} faces.`,
    ...(copyText.length ? [`copied to ${copyText.join("; ")}`] : []),
    ...(names.size ? [facesLine(names, id)] : []),
    ...layoutNotes,
    ...(dropped.length
      ? [
          `dropped ${dropped.length}: ${dropped
            .slice(0, 8)
            .map((d) => `${d.name} (${d.why})`)
            .join(", ")}${dropped.length > 8 ? ", ..." : ""}`,
        ]
      : []),
  ].join("\n");
  return {
    text,
    names: [...names].sort(),
    copies: madeOps,
    dropped,
    ms: buildMs,
    sites: sites.map((s) => ({
      op: `${s.op}${s.sfx}`,
      o: s.o,
      n: s.n,
      x: s.x,
      y: s.y,
      turn: s.turn,
    })),
  };
}

/** The largest count, pitch or radius that fits, as a retry text. */
function suggest(
  it: PatternItem,
  current: number,
  fits: (lay: Layout) => boolean,
  face?: {
    name: string;
    across: [number, number];
    up: [number, number];
    frame: { across: Vec3; up: Vec3 };
  },
): string {
  const lay = it.layout;
  const safe = (l: Layout) => {
    try {
      return fits(l);
    } catch {
      return false;
    }
  };
  const tips: string[] = [];
  if (lay.type === "row" || lay.type === "across" || lay.type === "path") {
    const n0 = lay.count ?? current;
    if (lay.count !== undefined || lay.pitch !== undefined) {
      for (let n = Math.min(n0, 200) - 1; n >= 1; n--)
        if (safe({ ...lay, count: n } as Layout)) {
          tips.push(
            `count at most ${n}${lay.pitch !== undefined ? ` at pitch ${fmtM(lay.pitch)}` : ""}`,
          );
          break;
        }
    }
    if (lay.pitch !== undefined && lay.count !== undefined) {
      let lo = 0;
      let hi = lay.pitch;
      for (let i = 0; i < 24; i++) {
        const m = (lo + hi) / 2;
        if (safe({ ...lay, pitch: m } as Layout)) lo = m;
        else hi = m;
      }
      if (lo > 0)
        tips.push(
          `pitch at most ${fmtM(Math.floor(lo * 1e4) / 1e4)} for ${lay.count} copies`,
        );
    }
    if (lay.pitch === undefined && lay.count !== undefined) {
      let n = lay.count;
      while (n > 1 && !safe({ ...lay, count: n } as Layout)) n--;
      if (n < lay.count) tips.push(`count at most ${n}`);
    }
    // one copy is no row: the row along the face's own long direction, with the count and
    // pitch that fit there (the face keeps its own axes, not a turned feature's)
    const isOne = (t: string) => /^count at most 1( |$)/.test(t);
    const one = tips.some(isOne);
    if ((one || !tips.length) && face) {
      for (let k = tips.length - 1; k >= 0; k--)
        if (isOne(tips[k]!)) tips.splice(k, 1);
      const W = face.across[1] - face.across[0];
      const H = face.up[1] - face.up[0];
      const along: "across" | "up" = W >= H ? "across" : "up";
      const want = Math.max(2, lay.count ?? current);
      let fit = 0;
      for (let n = Math.min(want, 200); n >= 2 && !fit; n--)
        if (safe({ type: "across", along, count: n } as Layout)) fit = n;
      const axis = along === "across" ? face.frame.across : face.frame.up;
      const lenAlong = along === "across" ? W : H;
      const span = `face "${face.name}" is ${fmtM(W)} x ${fmtM(H)} m in its own (u, v), longest along ${along === "across" ? "u" : "v"} (${describeDirection(axis)})`;
      if (fit)
        tips.unshift(
          `layout: { type: "across", along: "${along}", count: ${fit} } (${fit} copies, about ${fmtM(lenAlong / fit)} m apart, along the ${span})`,
        );
      else
        tips.push(
          `a face that takes the row: the ${span}, too small for 2 copies of this size; a smaller feature, or a larger face`,
        );
    }
  } else if (lay.type === "grid") {
    const [pu, pv] =
      typeof lay.pitch === "number" ? [lay.pitch, lay.pitch] : lay.pitch;
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 20; i++) {
      const m = (lo + hi) / 2;
      if (safe({ ...lay, pitch: [pu * m, pv * m] })) lo = m;
      else hi = m;
    }
    if (lo > 0) tips.push(`pitch at most ${fmtM(pu * lo)} x ${fmtM(pv * lo)}`);
    for (const [r, c] of [
      [lay.rows - 1, lay.cols],
      [lay.rows, lay.cols - 1],
    ] as const)
      if (r >= 1 && c >= 1 && safe({ ...lay, rows: r, cols: c }))
        tips.push(`${r} x ${c}`);
  } else if (lay.type === "circle") {
    let lo = 0;
    let hi = lay.radius;
    for (let i = 0; i < 24; i++) {
      const m = (lo + hi) / 2;
      if (safe({ ...lay, radius: m })) lo = m;
      else hi = m;
    }
    if (lo > 0) tips.push(`radius at most ${fmtM(Math.floor(lo * 1e4) / 1e4)}`);
    for (let n = lay.count - 1; n >= 1; n--)
      if (safe({ ...lay, count: n })) {
        tips.push(`count at most ${n}`);
        break;
      }
  }
  return tips.length
    ? `give ${[...new Set(tips)].join(", or ")}; or say clip: true to drop the copies that do not fit`
    : "move or shrink the pattern, or say clip: true to drop the copies that do not fit";
}

// ---------- band and wrapped plate (single statements) ----------

export interface BandSpec {
  /** A round side (any piece of it). */
  face: string;
  /** Width along the axis and height out of the face, metres. */
  width: number;
  height: number;
  /** Centre along the axis, metres from the face's middle (+ toward +Z, else +Y, else +X). */
  at?: number;
}

/** A band round a tube, at constant height over the round face. One join. */
export function applyBand(
  cad: Cad,
  body: Part,
  id: string,
  spec: BandSpec,
): PatternResult {
  const label = `band "${id}"`;
  if (!(spec?.width > 0 && spec.height > 0))
    fail(
      "extrude.zero",
      `${label}: needs width and height.`,
      "",
      "give width: 0.008, height: 0.002",
    );
  const mesh = partMesh(cad, body);
  const geo = new Geometry(mesh);
  const rays = new Rays(mesh);
  const h = hostOf(geo, rays, spec.face, label, true);
  const R = h.round!;
  const at = spec.at ?? 0;
  const s0 = at - spec.width / 2;
  const s1 = at + spec.width / 2;
  if (s0 < R.along[0] - TOL || s1 > R.along[1] + TOL)
    fail(
      "section.zero",
      `${label}: the band runs off the round face: it spans ${fmtM(s0)} to ${fmtM(s1)} m along the axis; the face spans ${fmtM(R.along[0])} to ${fmtM(R.along[1])} m.`,
      `axis ${describeDirection(R.axis)}, radius ${fmtM(R.radius)} m`,
      `give at between ${fmtM(R.along[0] + spec.width / 2)} and ${fmtM(R.along[1] - spec.width / 2)}`,
    );
  const t = performance.now();
  body.join(ring(cad, id, R, s0, s1, R.radius - FOOT, R.radius + spec.height));
  const buildMs = performance.now() - t;
  const meas = body.measure();
  const names = groupFaces(body, id).map((n) => n.replace(/#\d+$/, ""));
  return {
    text: `band ${id} round ${spec.face} (radius ${fmtM(R.radius)} m, axis ${describeDirection(R.axis)}): ${fmtM(spec.width)} m wide, ${fmtM(spec.height)} m high, centre ${fmtM(at)} m along the axis from the face's middle; one join, ${(buildMs / 1000).toFixed(2)} s; ${meas.closed ? "closed" : "NOT closed"}, ${meas.faces} faces.`,
    names: [...new Set(names)].sort(),
    sites: [],
    copies: [id],
    dropped: [],
    ms: buildMs,
  };
}

/** A plate on a round face at constant height: a one-copy pattern with wrap. */
export function applyWrappedPlate(
  cad: Cad,
  body: Part,
  id: string,
  spec: Omit<PatternFeature, "kind" | "wrap"> & {
    face: string;
    at?: Relation[];
    symmetry?: "x" | "none";
    one_side?: boolean;
  },
): PatternResult {
  const { face, at, symmetry, one_side, ...feat } = spec;
  const r = applyPattern(
    cad,
    body,
    id,
    {
      on: face,
      feature: { ...feat, kind: "plate", wrap: true } as PatternFeature,
      layout: { type: "points", points: [[0, 0]] },
      ...(at ? { at } : {}),
      // a single plate keeps the features' default: mirrored unless "none"
      symmetry: symmetry ?? "x",
      ...(one_side ? { one_side: true } : {}),
    },
    { single: true },
  );
  return {
    ...r,
    text: r.text
      .replace(/^pattern /, "wrapped_plate ")
      .replace(/: 1 plate \(wrapped\) /, ": plate ")
      .replace(/, 1 listed points: [\w.]+ to [\w.]+/, "")
      .replace("for 1 copies", "for 1 plate"),
  };
}

// ---------- recipe steps ----------

/**
 * Recipe kinds `pattern`, `band` and `wrapped_plate` (pattern of `featureKinds`): input 0 is
 * the body; work on a copy; every face name reported.
 */
export function patternKinds(
  cad: Cad,
): Record<
  "pattern" | "band" | "wrapped_plate",
  (a: EvalArgs<Part>) => EvalOutput<Part>
> {
  const one =
    (kind: string, fn: (p: Part, id: string, params: never) => PatternResult) =>
    (a: EvalArgs<Part>) => {
      const src = a.inputs[0]?.value;
      if (!(src instanceof Part))
        throw new FeatureError(
          "library",
          `${kind} "${a.op.id}" needs input 0 to be an exact body.`,
          `inputs ${JSON.stringify(a.op.inputs)}`,
          `give inputs: ["<body op>"]`,
        );
      const p = src.copy();
      try {
        fn(p, a.op.id, a.params as never);
      } catch (e) {
        p.dispose();
        throw e;
      }
      return { value: p, names: [...new Set(p.names())] };
    };
  return {
    pattern: one("pattern", (p, id, s) =>
      isFlatsLayout((s as PatternSpec).layout)
        ? {
            text: applyFlatsPattern(cad, p, id, s),
            names: [],
            copies: [],
            dropped: [],
            ms: 0,
            sites: [],
          }
        : (s as PatternSpec).preset === "ribs" && (s as PatternSpec).wrap
          ? wrappedRibsResult(cad, p, id, s)
          : applyPattern(cad, p, id, s),
    ),
    band: one("band", (p, id, s) => applyBand(cad, p, id, s)),
    wrapped_plate: one("wrapped_plate", (p, id, s) =>
      applyWrappedPlate(cad, p, id, s),
    ),
  };
}

export type { OutlineSpec };

/** Ribs with `wrap` (ribs-wrap.ts) as a pattern result; the reply line goes on the part. */
function wrappedRibsResult(
  cad: Cad,
  p: Part,
  id: string,
  s: PatternSpec,
): PatternResult {
  const t = performance.now();
  const r = applyWrappedRibs(cad, p, id, s as WrapRibSpec);
  addRefLine(p, r.text);
  return {
    text: r.text,
    names: [],
    copies: Array.from({ length: r.ribs }, (_, k) => `${id}.${k}`),
    dropped: r.dropped.map((why, k) => ({ name: `${id}.${k}`, why })),
    ms: performance.now() - t,
    sites: [],
  };
}
