// The texture layer stack: an asset's texture as layers (fill, paint, stamp, mask), each placed
// by name (region, face, body, landmark), never by pixels. Masks come from the baked maps (by
// region, curvature range, occlusion range, height range along an axis), from a point and a
// radius, and from an outline seen along a view (a traced reference outline `{ ref }` or a loop
// in that view's plane, metres). Layers are composited with the base layer engine
// (`src/base/layers.js`) and flattened to glTF channels: base colour (sRGB), metallic-roughness
// (R occlusion, G roughness, B metallic) and emissive.

import { parseColor } from "../../base/color.js";
import { readImage } from "../../base/image.js";
import { compositeLayers, Layer } from "../../base/layers.js";
import { BLEND_MODES } from "../../base/numeric.js";
import fs from "node:fs";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import { PLANES } from "../kernel/exact/section.ts";
import type { PlaneName } from "../kernel/exact/section.ts";
import { placedOutline, referencesOf } from "../ref/placed.ts";
import type { RefSource } from "../ref/placed.ts";
import type { Bake } from "./bake.ts";
import { Bvh } from "./bvh.ts";
import { reliefFits } from "./relief-check.ts";
import { facingMask, type FacingSpec } from "./facing.ts";
import type { DetailBake } from "./detail.ts";
import { outlineThroughCamera, perspectiveOf } from "./picture-mask.ts";
import { topology } from "./topology.ts";
import type { Topology } from "./topology.ts";
import { materialExtensions, materialOf } from "./materials.ts";
import type { Assignment, Material, MaterialSpec } from "./materials.ts";
import { bodyOf as bodyOfName, nearestNames, resolve } from "./select.ts";
import type { Form, Selector } from "./select.ts";
import type { UVLayout } from "./unwrap.ts";
import { renderDecal } from "./decal.ts";
import { RELIEF_EDGE_MM, reliefNormal } from "./normalmap.ts";
import type { DecalHost, DecalReport, DecalSpec, SymbolName } from "./decal.ts";
import {
  EDGE_DEFAULTS,
  PATTERNS,
  edgeDistances,
  edgeLengths,
  edgeLines,
  featureEdges,
  patternField,
  regionOcclusion,
  WEAR_CAP_MAX,
  wear,
} from "./effects.ts";
import {
  breakup,
  distanceToTexels,
  exposure,
  noiseMask,
  smooth,
  unit,
} from "./masks.ts";
import type { BreakupSpec, NoiseSpec } from "./masks.ts";
import {
  coat,
  deposit,
  FINISH_EXAMPLES,
  FINISH_KINDS,
  marks,
  polymer,
  rust,
  wood,
} from "./finish.ts";
import type {
  CoatSpec,
  DepositSpec,
  FinishHost,
  FinishKind,
  FinishOut,
  MarksSpec,
  PolymerSpec,
  RustSpec,
  WoodSpec,
} from "./finish.ts";
import type {
  EdgeLine,
  EdgesSpec,
  FeatureEdges,
  PatternSpec,
  RegionLines,
  WearSpec,
} from "./effects.ts";

type V3 = [number, number, number];
type V2 = [number, number];
/** "#rrggbb" (or any CSS colour) or [r, g, b] from 0 to 1. */
export type Colour = string | [number, number, number];

export interface MaskTerm extends Selector {
  /** Curvature from -1 (concave) to 1 (convex): keep values in this range. */
  curvature?: [number, number];
  /** Occlusion from 0 (closed in) to 1 (open). */
  occlusion?: [number, number];
  /** Height along an axis (or any direction [x, y, z]: height above the plane through 0 across it), metres. */
  height?: { axis: "x" | "y" | "z" | V3; from: number; to: number };
  /** Near an edge: 1 on edges folding over `angle` degrees (default 25), falling to 0 at `within_mm`; convex (default), concave or both. */
  edge?: {
    side?: "convex" | "concave" | "both";
    within_mm: number;
    angle?: number;
  };
  /** Near named faces (bolts, seams, openings): 1 on them, falling to 0 at `within_mm` (through space). */
  distance?: { to: Selector; within_mm: number };
  /**
   * Facing a direction (the sky for rain and dust, the sun for fading): the cosine of the face to
   * it, 0 where the model stands in the way (`shadow: false` leaves the model out); kept from
   * `from` (default 0) to `to` (default 1).
   */
  exposure?: { direction: V3; from?: number; to?: number; shadow?: boolean };
  /**
   * Facing a direction by the form's own smooth normal (facets and face borders ignored): full up to
   * `from_deg` from it, gone by `to_deg`, the edge ragged by `noise` (surface/facing.ts). Moss on
   * upward surfaces: `{ facing: { direction: [0, 1, 0], from_deg: 25, to_deg: 55, noise: { degrees: 12, scale_mm: 300 } } }`.
   */
  facing?: FacingSpec;
  /** A hand-contact zone as a box (corners, metres); its edge soft over `soft` (default 3 mm). */
  box?: { min: V3; max: V3 };
  /** A hand-contact zone as a sphere (metres); its edge soft over `soft` (default 3 mm). */
  sphere?: { centre: V3; radius: number };
  /** A noise field cut into a mask (`scale_mm`, `from`, `to`, `seed`). */
  noise?: NoiseSpec;
  /** The mask's edge broken up by noise after every other term (`scale_mm`, `amount`, `seed`, `sharp`). */
  breakup?: BreakupSpec;
  /** Or: the largest of these terms. */
  any?: MaskTerm[];
  /** And: all of these terms (a list of terms is already "and"). */
  all?: MaskTerm[];
  /** Minus: these terms taken away. */
  minus?: MaskTerm | MaskTerm[];
  /** Inside an outline seen along a view: a traced outline by name, or a loop in the view's plane (metres). Only what the view sees. */
  outline?: {
    ref?: string;
    loop?: V2[];
    /**
     * Points in picture pixels on `picture`, drawn round the panel: a plain view with a scale, or a
     * perspective picture with its fitted camera (a reference picture's or a guide's basis); then
     * each texel is seen through that camera, and `view` is not used.
     */
    points_px?: V2[];
    view: PlaneName;
    picture?: string;
    /** Also behind the first surface the view meets (default false). */
    through?: boolean;
    /** "near" (default): the faces that look toward the view; "both": also those that look away (the far side, seen through the model). */
    side?: "near" | "both";
  };
  /**
   * A band along an edge or a path: texels whose distance to it lies from `offset` to `offset +
   * width` metres. `between` names the two faces whose shared edge it runs along (selectors);
   * `path` is a polyline in metres. `count` bands `pitch` metres apart make stripes.
   */
  band?: {
    between?: [Selector, Selector];
    path?: V3[];
    width: number;
    offset?: number;
    count?: number;
    pitch?: number;
  };
  /** Within `radius` metres of a landmark, a point or a face's centre. */
  near?: { landmark?: string; point?: V3; face?: string; radius: number };
  /** Another layer of kind mask, by id. */
  use?: string;
  /**
   * Texels whose baked detail (the stack's `detail`, `bakeDetail`) shows these faces of the
   * detailed build (names as `region`, `face`, `body`); `detail: true` keeps only the detail's own
   * faces (those the plain build does not have): a groove floor or an insert.
   */
  baked?: Selector & { detail?: boolean };
  invert?: boolean;
  /** Width of the soft edge of a range, in its own unit (default: curvature, occlusion 0.05; height and outline one texel). */
  soft?: number;
}

export type LayerKind =
  | "fill"
  | "paint"
  | "stamp"
  | "mask"
  | "decal"
  | "edges"
  | "wear"
  | "pattern"
  | "baked"
  | FinishKind;
export const LAYER_KINDS: LayerKind[] = [
  "fill",
  "paint",
  "stamp",
  "mask",
  "decal",
  "edges",
  "wear",
  "pattern",
  "baked",
  ...FINISH_KINDS,
];

export interface LayerSpec {
  id: string;
  kind: LayerKind;
  /** Where the layer may go (default: everywhere; a stamp defaults to its face). */
  on?: Selector;
  mask?: MaskTerm | MaskTerm[];
  colour?: Colour;
  roughness?: number;
  metallic?: number;
  emissive?: Colour;
  /** 0..1, default 1. */
  opacity?: number;
  /** normal, multiply, screen, add, overlay, darken, lighten, soft-light (base colour only). */
  blend?: string;
  /** paint: the dab's centre. */
  at?: { landmark?: string; point?: V3; face?: string };
  /** paint: radius, metres; hardness 0..1 (default 0.5) is the share at full strength. */
  radius?: number;
  hardness?: number;
  /** stamp: the face it sits on (its centre and normal). */
  face?: string;
  /** stamp: a shape, or a picture file (its colours and alpha). */
  shape?: "disc" | "ring" | "square" | "triangle" | "cross" | "stripes";
  picture?: string;
  /** stamp: size in metres (one number: square), turn in degrees, offset from the face centre in metres (right, up). */
  size?: number | V2;
  angle?: number;
  offset?: V2;
  /** mask: the terms (all must hold). */
  by?: MaskTerm[];
  /** decal: lettering, a label, a symbol, stripes or a picture region, placed by name (`decal.ts`); `colour` is its ink. */
  decal?: DecalSpec;
  /** edges: light lines on convex edges, dark in concave edges and recess rims (`effects.ts`). */
  edges?: EdgesSpec;
  /** wear: scuffs, dust, smudges, each off unless asked, bounded by a cap. */
  wear?: WearSpec;
  /** pattern: stripes, chevrons, camo, ribs, weave or knurl; `colour` is its main colour. */
  pattern?: PatternSpec;
  /**
   * baked: the stack's detail bake (`StackContext.detail`) where `on` and `mask` allow: its normal
   * map (default on; relief layers are laid over it), its occlusion multiplied in at `occlusion`
   * strength (0..1, default 1), its height kept for export. Colour and roughness per baked face go
   * on fill layers with a `baked` mask term.
   */
  baked?: { normal?: boolean; occlusion?: number };
  /** wood: grain along the part, rings, knots, pores, oil where held, chips and dents (`finish.ts`). */
  wood?: WoodSpec;
  /** rust: seeded from edges, seams, fasteners and exposure; pits; runs down along gravity. */
  rust?: RustSpec;
  /** coat: paint coats over metal with chips, scratches, fading and overspray. */
  coat?: CoatSpec;
  /** deposit: soot at openings, heat tint bands, grease near moving parts, dust. */
  deposit?: DepositSpec;
  /** polymer: moulding grain, parting line, pebble stipple, weave, tape wraps, handling polish. */
  polymer?: PolymerSpec;
  /** marks: weld beads and stamped marks as height with their colour change. */
  marks?: MarksSpec;
}

export interface StackContext {
  owners?: Map<string, string>;
  /** Operation id to its kind, for queries by kind (`opKinds(doc.ops)`). */
  kinds?: Map<string, string>;
  /** Operation id to its form, for queries by form (`formsOf`). */
  forms?: Map<string, Form>;
  /** Where each region name was in the last evaluation (its centre, metres): a lost name is answered with what lies there now. */
  places?: Map<string, V3>;
  landmarks?: { name: string; at: V3 }[];
  refs?: RefSource;
  origin_px?: V2 | Record<string, V2>;
  /** The guides' cameras by id: decals placed through a picture. */
  cameras?: DecalHost["cameras"];
  /** A guide's picture by id (with its white balance gains): decals cut from a picture. */
  pictures?: DecalHost["picture"];
  /** The detailed build baked onto this mesh's layout (`bakeDetail`): what `baked` layers and mask terms read. */
  detail?: DetailBake;
  /** Keep every mask layer and each wear layer's own masks in `Flattened.masks` (for mask sheets, `maskPicture`). */
  showMasks?: boolean;
}

export interface StackDefaults {
  colour?: Colour;
  roughness?: number;
  metallic?: number;
  /** Width of a relief edge in the normal map, mm (default 0.3, at least one texel): the slope is depth over this. */
  relief_edge_mm?: number;
}

/** Materials of the asset: named ones and the assignments, applied under the layers in order. */
export interface StackMaterials {
  named?: Record<string, MaterialSpec>;
  assign?: Assignment[];
}

export interface AppliedMaterial {
  id: string;
  name: string;
  material: Material;
  /** Region indices it covers (after later assignments took their share). */
  regions: number[];
  texels: number;
  /** glTF extensions the exporter writes for it. */
  extensions: string[];
}

export interface Flattened {
  size: number;
  /** RGBA8, sRGB. */
  baseColor: Uint8ClampedArray;
  /** RGBA8: R occlusion, G roughness, B metallic (glTF layout). */
  metallicRoughness: Uint8ClampedArray;
  /** RGBA8 emissive colour (black where none). */
  emissive: Uint8ClampedArray;
  applied: string[];
  lost: { id: string; why: string }[];
  /** Materials assigned, in order; empty when none is. */
  materials: AppliedMaterial[];
  /** Bodies with no material on any of their texels (they show the default). */
  bare: string[];
  /** Per region: index into `materials` of the one on it (-1: none). */
  materialOfRegion: Int32Array;
  /** Per applied layer: texels it touched (at full strength or part). */
  touched: Record<string, number>;
  /** Every placed decal: size in mm and texels, where it landed, what was clipped. */
  decals: DecalReport[];
  /** Picture content not exported (RGBA, alpha its coverage): sheets lay it over the base colour. */
  sheetOverlay?: Uint8ClampedArray;
  /** Relief in metres per texel (raised and engraved decals, ribbed patterns); null when none. */
  height: Float32Array | null;
  /**
   * The relief as a tangent-space normal map (RGBA8, glTF normalTexture: X +u, Y toward -v, Z out;
   * edges `StackDefaults.relief_edge_mm` wide); null when there is no relief. The exporter writes
   * this as the material's normalTexture.
   */
  normal: Uint8ClampedArray | null;
  /** The baked detail's height where `baked` layers apply, metres per texel (export it as a height or displacement map); null without. */
  bakedHeight?: Float32Array | null;
  /** With `showMasks`: mask layers by id and wear layers' masks as `<kind>.<part>` (0..1 per texel). */
  masks?: Record<string, Float32Array>;
  /** Reply lines of edge lines, wear, patterns and lettering contrast. */
  effects: string[];
  notes: string[];
  ms: number;
}

class LostError extends Error {}

const rgbOf = (c: Colour, what: string): [number, number, number] => {
  if (Array.isArray(c)) {
    if (c.length !== 3 || !c.every((v) => v >= 0 && v <= 1))
      throw new Error(`${what}: colour [r, g, b] takes numbers from 0 to 1`);
    return [c[0] * 255, c[1] * 255, c[2] * 255];
  }
  const p = parseColor(c);
  return [p[0], p[1], p[2]];
};

const ramp = (v: number, lo: number, hi: number, s: number) => {
  if (s <= 0) return v >= lo && v <= hi ? 1 : 0;
  const a = Math.min(1, Math.max(0, (v - lo + s) / s));
  const b = Math.min(1, Math.max(0, (hi + s - v) / s));
  return Math.min(a, b);
};

/** Points of a traced loop: lines as they are, arcs (start, through, end) sampled every 5 degrees. */
export function loopPoints(
  start: V2,
  segs: ({ to: V2 } | { to: V2; through: V2 })[],
): V2[] {
  const out: V2[] = [start];
  let p = start;
  for (const s of segs) {
    if ("through" in s) {
      const [a, b, c] = [p, s.through, s.to];
      const d =
        2 *
        (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
      if (Math.abs(d) < 1e-15) out.push(s.to);
      else {
        const ux =
          ((a[0] ** 2 + a[1] ** 2) * (b[1] - c[1]) +
            (b[0] ** 2 + b[1] ** 2) * (c[1] - a[1]) +
            (c[0] ** 2 + c[1] ** 2) * (a[1] - b[1])) /
          d;
        const uy =
          ((a[0] ** 2 + a[1] ** 2) * (c[0] - b[0]) +
            (b[0] ** 2 + b[1] ** 2) * (a[0] - c[0]) +
            (c[0] ** 2 + c[1] ** 2) * (b[0] - a[0])) /
          d;
        const ang = (q: V2) => Math.atan2(q[1] - uy, q[0] - ux);
        const a0 = ang(a);
        const norm = (x: number) =>
          ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        // sweep direction that passes the middle point
        const ccw = norm(ang(b) - a0) < norm(ang(c) - a0);
        const sweep = ccw ? norm(ang(c) - a0) : -norm(a0 - ang(c));
        const r = Math.hypot(a[0] - ux, a[1] - uy);
        const n = Math.max(
          2,
          Math.ceil(Math.abs(sweep) / ((5 * Math.PI) / 180)),
        );
        for (let i = 1; i <= n; i++) {
          const t = a0 + (sweep * i) / n;
          out.push([ux + r * Math.cos(t), uy + r * Math.sin(t)]);
        }
      }
    } else out.push(s.to);
    p = s.to;
  }
  return out;
}

/**
 * A plain-view picture's origin (the pixel of the world origin), stated once: the reference
 * record's own `origin_px`, else the one the evaluate context gives, else the picture's centre. A
 * second statement that differs from the record's is refused, never silently dropped.
 */
export function pictureOrigin(
  pic: { name: string; size_px: V2 | number[]; origin_px?: V2 | number[] },
  given: V2 | Record<string, V2> | undefined,
  what: string,
): V2 {
  const g = Array.isArray(given) ? given : given?.[pic.name];
  const own = pic.origin_px as V2 | undefined;
  if (
    own &&
    g &&
    (Math.abs(own[0] - g[0]) > 1e-6 || Math.abs(own[1] - g[1]) > 1e-6)
  )
    throw new Error(
      `${what}: picture "${pic.name}" states its origin at [${own.join(", ")}] px in its reference record; a second, different origin [${g.join(", ")}] px is refused. State it once: drop origin_px from the evaluate context (the record's is used)`,
    );
  return (own ?? g ?? [pic.size_px[0] / 2, pic.size_px[1] / 2]) as V2;
}

/** Signed distance to a polygon (negative inside), 2D. */
function polyDistance(poly: V2[], x: number, y: number): number {
  let inside = false;
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[j],
      [bx, by] = poly[i];
    if (by > y !== ay > y && x < ((ax - bx) * (y - by)) / (ay - by) + bx)
      inside = !inside;
    const ex = bx - ax,
      ey = by - ay;
    const L2 = ex * ex + ey * ey;
    let f = L2 > 0 ? ((x - ax) * ex + (y - ay) * ey) / L2 : 0;
    f = f < 0 ? 0 : f > 1 ? 1 : f;
    best = Math.min(best, Math.hypot(x - ax - ex * f, y - ay - ey * f));
  }
  return inside ? -best : best;
}

function viewAxes(view: PlaneName): { u: V3; v: V3; n: V3 } {
  const f = PLANES[view];
  if (!f)
    throw new LostError(
      `view "${view}" is not one of front, back, left, right, top, bottom`,
    );
  const x = f.xDir as V3,
    n = f.normal as V3;
  return {
    u: x,
    v: [
      n[1] * x[2] - n[2] * x[1],
      n[2] * x[0] - n[0] * x[2],
      n[0] * x[1] - n[1] * x[0],
    ],
    n,
  };
}

/** Composites the layers and flattens them to glTF maps. Layers naming something that is gone are skipped and listed in `lost`. */
export function compose(
  mesh: RegionMesh,
  layout: UVLayout,
  b: Bake,
  layers: LayerSpec[],
  ctx: StackContext = {},
  defaults: StackDefaults = {},
  mats: StackMaterials = {},
): Flattened {
  const t0 = performance.now();
  const S = b.size,
    N = S * S;
  const texel = 1 / layout.density;
  const names = mesh.regions.map((r) => r.name);
  const notes: string[] = [];
  const lost: Flattened["lost"] = [];
  const applied: string[] = [];
  const touched: Record<string, number> = {};
  const decals: DecalReport[] = [];
  let sheetOverlay: Uint8ClampedArray | undefined;
  let height: Float32Array | null = null;
  const effects: string[] = [];
  const feCache = new Map<string, FeatureEdges>();
  let regOcc: Float32Array | null = null;
  const edgesOf = (angle: number, rims: boolean) => {
    const k = `${angle}|${rims}`;
    let fe = feCache.get(k);
    if (!fe) {
      topo ??= topology(mesh);
      regOcc ??= regionOcclusion(mesh, b);
      fe = featureEdges(mesh, topo, angle, rims, regOcc);
      feCache.set(k, fe);
    }
    return fe;
  };
  const addHeight = (h: Float32Array, k: number) => {
    height ??= new Float32Array(N);
    for (let i = 0; i < N; i++) if (h[i]) height[i] += h[i] * k;
  };
  /** A normal layer of per-texel colours with per-texel cover. */
  const colourLayer = (id: string, cv: Float32Array, rgb: Float32Array) => {
    const l = new Layer(id, S, S);
    for (let i = 0; i < N; i++) {
      if (!(cv[i] > 0)) continue;
      l.data[i * 4] = rgb[i * 3];
      l.data[i * 4 + 1] = rgb[i * 3 + 1];
      l.data[i * 4 + 2] = rgb[i * 3 + 2];
      l.data[i * 4 + 3] = Math.round(Math.min(1, cv[i]) * 255);
    }
    return l;
  };
  const masks = new Map<string, Float32Array>();
  let bvh: Bvh | null = null;
  let topo: Topology | null = null;
  // region centres now, for a lost name answered by place
  let centres: V3[] | null = null;
  const centresNow = (): V3[] => {
    if (centres) return centres;
    const acc = names.map(() => [0, 0, 0, 0]);
    const P = mesh.positions,
      tr = mesh.triangles;
    for (let t = 0; t < tr.length / 3; t++) {
      const a = acc[mesh.region[t]];
      for (let k = 0; k < 3; k++)
        for (let q = 0; q < 3; q++) a[q] += P[tr[t * 3 + k] * 3 + q];
      a[3] += 3;
    }
    centres = acc.map(
      (a) => [a[0] / (a[3] || 1), a[1] / (a[3] || 1), a[2] / (a[3] || 1)] as V3,
    );
    return centres;
  };
  /** Where a lost name was and what lies there now; by spelling only when its place is unknown. */
  const lostHint = (missing: string, want: string): string => {
    const kind = missing.slice(0, missing.indexOf(" "));
    const was: V3[] = [];
    if (ctx.places && (kind === "region" || kind === "face"))
      for (const [n, c] of ctx.places)
        if (
          n === want ||
          n.startsWith(`${want}#`) ||
          (kind === "region" &&
            (n.startsWith(`${want}:`) || n.startsWith(`${want}.`)))
        )
          was.push(c);
    if (!was.length)
      return `near by spelling: ${nearestNames(names, want, 3).join(", ")}`;
    const c = [0, 1, 2].map(
      (q) => was.reduce((s, p) => s + p[q], 0) / was.length,
    ) as V3;
    const now = centresNow()
      .map((p, i) => ({
        i,
        d: Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]),
      }))
      .sort((a, b) => a.d - b.d || a.i - b.i)
      .slice(0, 3);
    return `it was at [${c.map((v) => +v.toFixed(4)).join(", ")}] m; there now: ${now
      .map(({ i, d }) => `${names[i]} (${(d * 1000).toFixed(1)} mm)`)
      .join(", ")}`;
  };

  const faceSet = (sel: Selector, what: string): Uint8Array => {
    const r = resolve(names, sel, {
      owners: ctx.owners,
      kinds: ctx.kinds,
      forms: ctx.forms,
    });
    if (r.missing.length) {
      const hint = (m: string) => lostHint(m, m.slice(m.indexOf('"') + 1, -1));
      if (!r.regions.size)
        throw new LostError(
          `${r.missing.join(", ")} in ${what} is gone (${hint(r.missing[0])})`,
        );
      // the names that match are kept; each one that does not is said
      notes.push(
        `${what}: ${r.missing.map((m) => `${m} matches no face (${hint(m)})`).join("; ")}; kept the ${r.regions.size} face(s) the other names match`,
      );
    }
    const out = new Uint8Array(names.length);
    for (const i of r.regions) out[i] = 1;
    return out;
  };
  const faceFrame = (face: string, near?: V3, what = "the stamp") => {
    const set = faceSet({ face }, what);
    const c: V3 = [0, 0, 0],
      n: V3 = [0, 0, 0];
    let A = 0;
    const P = mesh.positions,
      tr = mesh.triangles;
    let best = Infinity;
    let bestT = -1;
    for (let t = 0; t < tr.length / 3; t++) {
      if (!set[mesh.region[t]]) continue;
      if (near) {
        let d = 0;
        for (let a = 0; a < 3; a++) {
          const g =
            (P[tr[t * 3] * 3 + a] +
              P[tr[t * 3 + 1] * 3 + a] +
              P[tr[t * 3 + 2] * 3 + a]) /
            3;
          d += (g - near[a]) ** 2;
        }
        if (d < best) {
          best = d;
          bestT = t;
        }
        continue;
      }
      const p = [0, 1, 2].map((k) => [
        P[tr[t * 3 + k] * 3],
        P[tr[t * 3 + k] * 3 + 1],
        P[tr[t * 3 + k] * 3 + 2],
      ]);
      const e1 = [0, 1, 2].map((a) => p[1][a] - p[0][a]),
        e2 = [0, 1, 2].map((a) => p[2][a] - p[0][a]);
      const cr: V3 = [
        e1[1] * e2[2] - e1[2] * e2[1],
        e1[2] * e2[0] - e1[0] * e2[2],
        e1[0] * e2[1] - e1[1] * e2[0],
      ];
      const a = Math.hypot(...cr) / 2;
      A += a;
      for (let k = 0; k < 3; k++) {
        c[k] += ((p[0][k] + p[1][k] + p[2][k]) / 3) * a;
        n[k] += cr[k] / 2;
      }
    }
    let normal: V3, centre: V3;
    if (near) {
      // the face's triangle nearest the point: its normal, the point dropped onto its plane
      const t = bestT;
      const p0 = [0, 1, 2].map((a) => P[tr[t * 3] * 3 + a]);
      const e1 = [0, 1, 2].map((a) => P[tr[t * 3 + 1] * 3 + a] - p0[a]),
        e2 = [0, 1, 2].map((a) => P[tr[t * 3 + 2] * 3 + a] - p0[a]);
      const cr = [
        e1[1] * e2[2] - e1[2] * e2[1],
        e1[2] * e2[0] - e1[0] * e2[2],
        e1[0] * e2[1] - e1[1] * e2[0],
      ];
      const l = Math.hypot(...cr) || 1;
      normal = cr.map((x) => x / l) as V3;
      const d =
        (near[0] - p0[0]) * normal[0] +
        (near[1] - p0[1]) * normal[1] +
        (near[2] - p0[2]) * normal[2];
      centre = near.map((x, k) => x - d * normal[k]) as V3;
    } else {
      const nl = Math.hypot(...n);
      if (!(nl > 0.5 * A))
        throw new Error(
          `${what}: face "${face}" is curved all round (its normals cancel out); give at: { point: [x, y, z] } or { landmark } on it`,
        );
      normal = n.map((x) => x / nl) as V3;
      centre = c.map((x) => x / (A || 1)) as V3;
    }
    // up: world +Y on the face; on a face looking up or down, world -Z (the top view's up)
    const ref: V3 =
      Math.abs(normal[1]) > 0.9 ? [0, 0, -Math.sign(normal[1])] : [0, 1, 0];
    const d = ref[0] * normal[0] + ref[1] * normal[1] + ref[2] * normal[2];
    let up = ref.map((x, k) => x - d * normal[k]) as V3;
    const ul = Math.hypot(...up) || 1;
    up = up.map((x) => x / ul) as V3;
    const right: V3 = [
      up[1] * normal[2] - up[2] * normal[1],
      up[2] * normal[0] - up[0] * normal[2],
      up[0] * normal[1] - up[1] * normal[0],
    ];
    return { centre, normal, up, right, set };
  };
  /** Picture pixels on a plain-view picture to that view's plane, metres (as traced outlines are placed). */
  const pointsToPlane = (
    pts: V2[],
    picture: string | undefined,
    view: PlaneName,
    what: string,
  ): V2[] => {
    const refs = ctx.refs ? referencesOf(ctx.refs) : null;
    const pic = refs?.pictures.find((p) => p.name === picture);
    // a guide with a plain camera ({ view, mpp, origin_px }) serves as well as a reference picture
    const cam = picture ? ctx.cameras?.[picture] : undefined;
    if (!pic && cam && "view" in cam) {
      if (cam.view !== view)
        notes.push(
          `${what}: points on the ${cam.view} guide projected along ${view}`,
        );
      const sx = cam.mirrored ? -1 : 1;
      return pts.map(([x, y]) => [
        sx * (x - cam.origin_px[0]) * cam.mpp,
        -(y - cam.origin_px[1]) * cam.mpp,
      ]);
    }
    if (!pic)
      throw new LostError(
        `points_px in ${what}: picture "${picture}" is not a reference picture (${refs?.pictures.map((p) => p.name).join(", ") || "none"}) nor a guide with a plain camera (${
          Object.entries(ctx.cameras ?? {})
            .filter(([, c]) => "view" in c)
            .map(([k]) => k)
            .join(", ") || "none"
        })`,
      );
    if (!pic.scale)
      throw new Error(
        `points_px in ${what}: picture "${pic.name}" has no scale`,
      );
    if (pic.view !== view)
      notes.push(
        `${what}: points on the ${pic.view} picture projected along ${view}`,
      );
    const mpp = pic.scale.metres_per_px;
    const o = pictureOrigin(pic, ctx.origin_px, `points_px in ${what}`);
    const sx = pic.mirrored ? -1 : 1;
    return pts.map(([x, y]) => [sx * (x - o[0]) * mpp, -(y - o[1]) * mpp]);
  };
  /** Segments (6 numbers each) of the mesh edges between a face of A and a face of B. */
  const sharedEdges = (A: Uint8Array, B: Uint8Array): number[] => {
    topo ??= topology(mesh);
    const out: number[] = [];
    const P = mesh.positions,
      tr = mesh.triangles;
    for (let t = 0; t < tr.length / 3; t++) {
      if (!A[mesh.region[t]]) continue;
      for (let k = 0; k < 3; k++) {
        const q = topo.nb[t * 3 + k];
        if (q < 0 || !B[mesh.region[q]] || A[mesh.region[q]]) continue;
        const a = tr[t * 3 + k] * 3,
          c = tr[t * 3 + ((k + 1) % 3)] * 3;
        out.push(P[a], P[a + 1], P[a + 2], P[c], P[c + 1], P[c + 2]);
      }
    }
    return out;
  };
  const pointOf = (
    at: { landmark?: string; point?: V3; face?: string },
    what: string,
  ): V3 => {
    if (at.point) return at.point;
    if (at.landmark) {
      const l = (ctx.landmarks ?? []).find((x) => x.name === at.landmark);
      if (!l)
        throw new LostError(
          `landmark "${at.landmark}" in ${what} is gone (landmarks: ${
            (ctx.landmarks ?? [])
              .map((x) => x.name)
              .slice(0, 6)
              .join(", ") || "none"
          })`,
        );
      return l.at;
    }
    if (at.face) return faceFrame(at.face, undefined, what).centre;
    throw new Error(`${what}: give a landmark, a point [x, y, z] or a face`);
  };

  /** The stack's detail bake, checked against this layout. */
  const detailOf = (what: string): DetailBake => {
    const d = ctx.detail;
    if (!d)
      throw new LostError(
        `${what} reads the baked detail, but none is given: bake it with bakeDetail(plainMesh, detailedMesh, { layout }) and pass it as the stack's detail (or state surface.detail in the document and evaluate with the detailed mesh)`,
      );
    if (d.size !== S || Math.abs(d.density - layout.density) > 1e-6)
      throw new Error(
        `${what}: the baked detail is ${d.size} texels at ${Math.round(d.density)} texels/m, this layout ${S} at ${Math.round(layout.density)}; bake it again on this layout`,
      );
    return d;
  };
  /** Baked layers: where each applies (cover), its normal, its occlusion strength. */
  const bakedLayers: {
    id: string;
    cover: Float32Array;
    normal: boolean;
    occlusion: number;
  }[] = [];
  const termMask = (term: MaskTerm, what: string): Float32Array => {
    const m = new Float32Array(N).fill(1);
    const sel =
      term.region !== undefined ||
      term.face !== undefined ||
      term.body !== undefined;
    if (sel) {
      const set = faceSet(term, what);
      for (let i = 0; i < N; i++)
        m[i] = b.face[i] >= 0 && set[b.face[i]] ? 1 : 0;
    }
    if (term.baked) {
      const d = detailOf(what);
      const want = term.baked;
      const named =
        want.region !== undefined ||
        want.face !== undefined ||
        want.body !== undefined;
      const ok = new Uint8Array(d.idNames.length);
      if (named) {
        const r = resolve(d.idNames, want, {});
        const near = (m: string) =>
          nearestNames(d.idNames, m.slice(m.indexOf('"') + 1, -1), 3).join(
            ", ",
          );
        if (r.missing.length && !r.regions.size)
          throw new LostError(
            `${r.missing.join(", ")} in ${what} is not a face of the baked detail (near by spelling: ${near(r.missing[0])})`,
          );
        if (r.missing.length)
          notes.push(
            `${what}: ${r.missing.map((m) => `${m} is not a face of the baked detail (near by spelling: ${near(m)})`).join("; ")}; kept the ${r.regions.size} face(s) the other names match`,
          );
        for (const k of r.regions) ok[k] = 1;
      } else ok.fill(1);
      if (want.detail) {
        const own = new Set(d.detailNames);
        d.idNames.forEach((n, k) => {
          if (!own.has(n)) ok[k] = 0;
        });
      }
      for (let i = 0; i < N; i++) m[i] *= d.id[i] >= 0 && ok[d.id[i]] ? 1 : 0;
    }
    if (term.curvature) {
      const s = term.soft ?? 0.05;
      for (let i = 0; i < N; i++)
        m[i] *= ramp(b.curvature[i], term.curvature[0], term.curvature[1], s);
    }
    if (term.occlusion) {
      if (!b.occlusion.length)
        throw new Error(
          `${what}: occlusion mask, but no occlusion map was baked`,
        );
      const s = term.soft ?? 0.05;
      for (let i = 0; i < N; i++)
        m[i] *= ramp(b.occlusion[i], term.occlusion[0], term.occlusion[1], s);
    }
    if (term.height) {
      const ax = term.height.axis;
      const dir: V3 | null = Array.isArray(ax)
        ? unit(ax, `${what}: height axis`)
        : null;
      const a = dir ? 0 : { x: 0, y: 1, z: 2 }[ax as "x"];
      if (a === undefined)
        throw new Error(
          `${what}: height axis must be x, y, z or a direction [x, y, z]`,
        );
      const s = term.soft ?? texel;
      const lo = Math.min(term.height.from, term.height.to),
        hi = Math.max(term.height.from, term.height.to);
      for (let i = 0; i < N; i++)
        m[i] *= ramp(
          dir
            ? b.position[i * 3] * dir[0] +
                b.position[i * 3 + 1] * dir[1] +
                b.position[i * 3 + 2] * dir[2]
            : b.position[i * 3 + a],
          lo,
          hi,
          s,
        );
    }
    if (term.edge) {
      const e = term.edge;
      const w = e.within_mm / 1000;
      if (!(w > 0 && w <= 0.1))
        throw new Error(
          `${what}: edge within_mm ${e.within_mm} must be 0 to 100`,
        );
      const side = e.side ?? "convex";
      if (!["convex", "concave", "both"].includes(side))
        throw new Error(
          `${what}: edge side "${side}" is not convex, concave or both`,
        );
      const fe = edgesOf(e.angle ?? EDGE_DEFAULTS.angle, true);
      const d = edgeDistances(b, topo!, fe, w, (i) => m[i] > 0);
      for (let i = 0; i < N; i++) {
        if (!m[i]) continue;
        const dd =
          side === "convex"
            ? d.convex[i]
            : side === "concave"
              ? Math.min(d.concave[i], d.rim[i])
              : Math.min(d.convex[i], d.concave[i], d.rim[i]);
        m[i] *= dd === Infinity ? 0 : 1 - smooth(0, w, dd);
      }
    }
    if (term.distance) {
      const w = term.distance.within_mm / 1000;
      if (!(w > 0 && w <= 0.5))
        throw new Error(
          `${what}: distance within_mm ${term.distance.within_mm} must be 0 to 500`,
        );
      if (!term.distance.to)
        throw new Error(
          `${what}: distance needs to: a selector, e.g. { to: { name: "bolt*" }, within_mm: 6 }`,
        );
      const set = faceSet(term.distance.to, what);
      const d = distanceToTexels(b, (i) => !!set[b.face[i]], w, texel);
      for (let i = 0; i < N; i++)
        if (m[i]) m[i] *= d[i] === Infinity ? 0 : 1 - smooth(0, w, d[i]);
    }
    if (term.exposure) {
      const x = term.exposure;
      const dir = unit(x.direction ?? [], `${what}: exposure direction`);
      const ex = exposure(
        b,
        dir,
        (i) => m[i] > 0,
        x.shadow === false
          ? null
          : () => (bvh ??= new Bvh(mesh.positions, mesh.triangles)),
        texel,
      );
      const lo = x.from ?? 0,
        hi = x.to ?? 1;
      for (let i = 0; i < N; i++)
        if (m[i]) m[i] *= ex[i] > 0 ? smooth(lo, hi, ex[i]) : 0;
    }
    if (term.facing) {
      const fm = facingMask(b, mesh, term.facing, (i) => m[i] > 0, what);
      for (let i = 0; i < N; i++) if (m[i]) m[i] *= fm[i];
    }
    if (term.box) {
      const { min, max } = term.box;
      if (!(min?.length === 3 && max?.length === 3))
        throw new Error(`${what}: box needs min and max corners [x, y, z]`);
      const s = term.soft ?? 0.003;
      for (let i = 0; i < N; i++) {
        if (!m[i]) continue;
        let w = 1;
        for (let a = 0; a < 3; a++)
          w = Math.min(
            w,
            ramp(
              b.position[i * 3 + a],
              Math.min(min[a], max[a]),
              Math.max(min[a], max[a]),
              s,
            ),
          );
        m[i] *= w;
      }
    }
    if (term.sphere) {
      const { centre, radius } = term.sphere;
      if (!(centre?.length === 3 && radius > 0))
        throw new Error(
          `${what}: sphere needs centre [x, y, z] and radius in metres above 0`,
        );
      const s = term.soft ?? 0.003;
      for (let i = 0; i < N; i++)
        if (m[i])
          m[i] *= ramp(
            Math.hypot(
              b.position[i * 3] - centre[0],
              b.position[i * 3 + 1] - centre[1],
              b.position[i * 3 + 2] - centre[2],
            ),
            -1,
            radius,
            s,
          );
    }
    if (term.noise) {
      const n = noiseMask(b, term.noise, (i) => m[i] > 0, what);
      for (let i = 0; i < N; i++) m[i] *= n[i];
    }
    if (term.all) {
      const a = termsMask(term.all, what);
      if (a) for (let i = 0; i < N; i++) m[i] *= a[i];
    }
    if (term.any) {
      if (!term.any.length)
        throw new Error(`${what}: any needs one or more terms`);
      const best = new Float32Array(N);
      for (const t of term.any) {
        const a = termMask(t, what);
        for (let i = 0; i < N; i++) if (a[i] > best[i]) best[i] = a[i];
      }
      for (let i = 0; i < N; i++) m[i] *= best[i];
    }
    if (term.minus) {
      const a = termsMask(term.minus, what)!;
      for (let i = 0; i < N; i++) m[i] *= 1 - Math.min(1, a[i]);
    }
    if (term.near) {
      const p = pointOf(term.near, what);
      const r = term.near.radius;
      if (!(r > 0))
        throw new Error(`${what}: near needs radius in metres above 0`);
      const s = term.soft ?? texel;
      for (let i = 0; i < N; i++) {
        const d = Math.hypot(
          b.position[i * 3] - p[0],
          b.position[i * 3 + 1] - p[1],
          b.position[i * 3 + 2] - p[2],
        );
        m[i] *= ramp(d, -1, r, s);
      }
    }
    if (term.outline) {
      const o = term.outline;
      let poly: V2[] = [];
      // picture points on a perspective picture: through its fitted camera (picture-mask.ts)
      const persp =
        !o.ref && o.points_px && o.points_px.length >= 3
          ? perspectiveOf(ctx.refs, ctx.cameras, o.picture)
          : null;
      if (persp) {
        if (o.side !== undefined && o.side !== "near" && o.side !== "both")
          throw new Error(
            `${what}: outline side "${o.side}" is not near or both`,
          );
        const hidden = outlineThroughCamera(
          m,
          b,
          persp,
          o.points_px!,
          term.soft ?? texel,
          o.side === "both" ? "both" : "near",
          !!o.through,
          () => (bvh ??= new Bvh(mesh.positions, mesh.triangles)),
          texel,
        );
        if (hidden)
          notes.push(
            `${what}: ${hidden} texels inside the outline are hidden from picture "${o.picture}"'s camera and left out`,
          );
      } else if (o.ref) {
        if (!ctx.refs)
          throw new LostError(
            `outline "${o.ref}" in ${what}: the document has no references`,
          );
        let placed;
        // one origin per picture: the record's own, or the one the context states (never two)
        const origins: Record<string, V2> = {};
        for (const p of referencesOf(ctx.refs).pictures)
          if (
            (p as { origin_px?: V2 }).origin_px ||
            (Array.isArray(ctx.origin_px)
              ? ctx.origin_px
              : ctx.origin_px?.[p.name])
          )
            origins[p.name] = pictureOrigin(
              p,
              ctx.origin_px,
              `outline "${o.ref}" in ${what}`,
            );
        try {
          placed = placedOutline(ctx.refs, o.ref, {
            picture: o.picture,
            origin_px: origins,
          });
        } catch (e) {
          throw new LostError(
            `outline "${o.ref}" in ${what}: ${(e as Error).message}`,
          );
        }
        poly = loopPoints(placed.loop.start, placed.loop.segments);
        if (placed.plane !== o.view)
          notes.push(
            `${what}: outline "${o.ref}" is traced on the ${placed.plane} view; projected along ${o.view}`,
          );
      } else if (o.loop && o.loop.length >= 3) poly = o.loop;
      else if (o.points_px && o.points_px.length >= 3)
        poly = pointsToPlane(o.points_px, o.picture, o.view, what);
      else
        throw new Error(
          `${what}: outline needs ref (a traced outline), loop (3 or more [u, v] points in metres) or points_px (3 or more picture pixels, with picture)`,
        );
      if (!persp) {
        const both = o.side === "both";
        if (o.side !== undefined && o.side !== "near" && !both)
          throw new Error(
            `${what}: outline side "${o.side}" is not near or both`,
          );
        const ax = viewAxes(o.view);
        const s = term.soft ?? texel;
        let hidden = 0;
        for (let i = 0; i < N; i++) {
          if (!m[i] || b.face[i] < 0) {
            m[i] = 0;
            continue;
          }
          const x = b.position[i * 3],
            y = b.position[i * 3 + 1],
            z = b.position[i * 3 + 2];
          const u = x * ax.u[0] + y * ax.u[1] + z * ax.u[2];
          const v = x * ax.v[0] + y * ax.v[1] + z * ax.v[2];
          const facing =
            b.normal[i * 3] * ax.n[0] +
            b.normal[i * 3 + 1] * ax.n[1] +
            b.normal[i * 3 + 2] * ax.n[2];
          const toward = facing > 0.05 ? 1 : both && facing < -0.05 ? -1 : 0;
          let w = toward ? ramp(-polyDistance(poly, u, v), 0, Infinity, s) : 0;
          if (w > 0 && !o.through) {
            bvh ??= new Bvh(mesh.positions, mesh.triangles);
            const e = texel * 0.5;
            const dx = ax.n[0] * toward,
              dy = ax.n[1] * toward,
              dz = ax.n[2] * toward;
            if (
              bvh.anyHit(x + dx * e, y + dy * e, z + dz * e, dx, dy, dz, 1e3)
            ) {
              w = 0;
              hidden++;
            }
          }
          m[i] *= w;
        }
        if (hidden)
          notes.push(
            `${what}: ${hidden} texels inside the outline are hidden from the ${o.view} view and left out`,
          );
      }
    }
    if (term.band) {
      const bd = term.band;
      if (!(bd.width > 0))
        throw new Error(`${what}: band needs width in metres above 0`);
      const off = bd.offset ?? 0;
      const count = Math.max(1, Math.round(bd.count ?? 1));
      const pitch = bd.pitch ?? bd.width * 2;
      if (count > 1 && !(pitch > 0))
        throw new Error(`${what}: band pitch must be metres above 0`);
      let segs: number[];
      if (bd.between) {
        if (bd.between.length !== 2)
          throw new Error(
            `${what}: band between takes two selectors, e.g. [{ face: "a:top" }, { face: "a:side" }]`,
          );
        const A = faceSet(bd.between[0], what),
          B = faceSet(bd.between[1], what);
        segs = sharedEdges(A, B);
        if (!segs.length)
          throw new LostError(
            `band in ${what}: the two faces share no edge (they do not touch)`,
          );
      } else if (bd.path && bd.path.length >= 2) {
        segs = [];
        for (let k = 0; k + 1 < bd.path.length; k++)
          segs.push(...bd.path[k], ...bd.path[k + 1]);
      } else
        throw new Error(
          `${what}: band needs between: [faceA, faceB] (their shared edge) or path: [[x, y, z], ...] in metres`,
        );
      const reach = off + (count - 1) * pitch + bd.width;
      const dist = distanceToSegments(segs, b, reach + texel);
      const s = term.soft ?? texel;
      for (let i = 0; i < N; i++) {
        if (!m[i]) continue;
        const d = dist[i];
        let w = 0;
        for (let k = 0; k < count && w < 1; k++) {
          const lo = off + k * pitch;
          w = Math.max(w, ramp(d, lo, lo + bd.width, s));
        }
        m[i] *= w;
      }
    }
    if (term.use) {
      const u = masks.get(term.use);
      if (!u)
        throw new LostError(
          `mask "${term.use}" in ${what} is not defined before it or was lost`,
        );
      for (let i = 0; i < N; i++) m[i] *= u[i];
    }
    if (term.breakup) breakup(b, m, term.breakup, what);
    if (term.invert) for (let i = 0; i < N; i++) m[i] = 1 - m[i];
    return m;
  };
  const termsMask = (
    terms: MaskTerm | MaskTerm[] | undefined,
    what: string,
  ): Float32Array | null => {
    if (!terms) return null;
    const list = Array.isArray(terms) ? terms : [terms];
    let out: Float32Array | null = null;
    for (const t of list) {
      const m = termMask(t, what);
      if (!out) out = m;
      else for (let i = 0; i < N; i++) out[i] *= m[i];
    }
    return out;
  };

  // channel stacks for the base engine (bottom layer first)
  const full = (rgb: number[]) => {
    const d = new Uint8ClampedArray(N * 4);
    for (let i = 0; i < N; i++) d.set([rgb[0], rgb[1], rgb[2], 255], i * 4);
    return d;
  };
  const baseStack: Layer[] = [];
  const roughStack: Layer[] = [];
  const metalStack: Layer[] = [];
  const emitStack: Layer[] = [];
  const bottom = (name: string, rgb: number[]) => {
    const l = new Layer(name, S, S);
    l.data = full(rgb);
    return l;
  };
  baseStack.push(
    bottom("base", rgbOf(defaults.colour ?? "#9a9a9a", "defaults")),
  );
  const r0 = Math.round((defaults.roughness ?? 0.7) * 255);
  const m0 = Math.round((defaults.metallic ?? 0) * 255);
  roughStack.push(bottom("base", [r0, r0, r0]));
  metalStack.push(bottom("base", [m0, m0, m0]));
  emitStack.push(bottom("base", [0, 0, 0]));

  // materials, under the layers: each assignment a full-strength fill of its material
  const materials: AppliedMaterial[] = [];
  const materialOfRegion = new Int32Array(names.length).fill(-1);
  (mats.assign ?? []).forEach((a, k) => {
    const id =
      a.id ??
      `${typeof a.material === "string" ? a.material : "material"}-${k + 1}`;
    const what = `assignment "${id}"`;
    const m = materialOf(a.material, mats.named ?? {});
    const { material: _m, id: _id, ...sel } = a;
    const any =
      sel.region !== undefined ||
      sel.face !== undefined ||
      sel.body !== undefined ||
      sel.kind !== undefined ||
      sel.role !== undefined ||
      sel.name !== undefined ||
      sel.round !== undefined ||
      sel.diameter_mm !== undefined ||
      sel.recess !== undefined;
    let set: Uint8Array;
    try {
      set = any ? faceSet(sel, what) : new Uint8Array(names.length).fill(1);
    } catch (e) {
      if (e instanceof LostError) {
        lost.push({ id, why: e.message });
        return;
      }
      throw e;
    }
    const idx = materials.length;
    for (let r = 0; r < names.length; r++)
      if (set[r]) materialOfRegion[r] = idx;
    const cover = new Uint8Array(N);
    let texels = 0;
    for (let i = 0; i < N; i++)
      if (b.face[i] >= 0 && set[b.face[i]]) {
        cover[i] = 1;
        texels++;
      }
    const fill = (stack: Layer[], rgb: number[]) => {
      const l = new Layer(id, S, S);
      for (let i = 0; i < N; i++)
        if (cover[i]) l.data.set([rgb[0], rgb[1], rgb[2], 255], i * 4);
      stack.push(l);
    };
    fill(baseStack, rgbOf(m.colour, what));
    const rr = m.roughness * 255,
      mm = m.metallic * 255;
    fill(roughStack, [rr, rr, rr]);
    fill(metalStack, [mm, mm, mm]);
    if (m.emissive !== undefined) fill(emitStack, rgbOf(m.emissive, what));
    materials.push({
      id,
      name: m.name,
      material: m,
      regions: [],
      texels,
      extensions: materialExtensions(m),
    });
  });
  materialOfRegion.forEach((k, r) => {
    if (k >= 0) materials[k].regions.push(r);
  });
  const bodyHas = new Map<string, boolean>();
  for (let r = 0; r < names.length; r++) {
    const body = bodyOfName(names[r], ctx.owners);
    bodyHas.set(body, (bodyHas.get(body) ?? false) || materialOfRegion[r] >= 0);
  }
  const bare = [...bodyHas]
    .filter(([, v]) => !v)
    .map(([k]) => k)
    .sort();

  /** Edge lines, wear or a pattern over the colour under it; returns its reply line. */
  const surfaceEffect = (
    L: LayerSpec,
    what: string,
    cover: Float32Array,
    onSet: Uint8Array | null,
    under: Uint8ClampedArray,
  ): string => {
    const R = names.length;
    if (L.kind === "edges") {
      const e = L.edges ?? {};
      const angle = e.angle ?? EDGE_DEFAULTS.angle;
      if (!(angle > 0 && angle < 180))
        throw new Error(
          `${what}: edges angle ${angle} must be 0 to 180 degrees`,
        );
      const lines: RegionLines = {
        cw: new Float32Array(R),
        cs: new Float32Array(R),
        cc: new Array(R).fill(null),
        kw: new Float32Array(R),
        ks: new Float32Array(R),
        kc: new Array(R).fill(null),
      };
      const setLine = (r: number, l: EdgeLine | false, dark: boolean) => {
        const d = dark ? EDGE_DEFAULTS.concave : EDGE_DEFAULTS.convex;
        const w = l === false ? 0 : (l.width_mm ?? d.width_mm) / 1000;
        const st = l === false ? 0 : (l.strength ?? d.strength);
        if (!(w >= 0 && w <= 0.05))
          throw new Error(`${what}: line width_mm ${w * 1000} must be 0 to 50`);
        if (!(st >= 0 && st <= 1))
          throw new Error(`${what}: line strength ${st} must be 0 to 1`);
        const c = l !== false && l.colour ? rgbOf(l.colour, what) : null;
        if (dark) {
          lines.kw[r] = w;
          lines.ks[r] = st;
          lines.kc[r] = c;
        } else {
          lines.cw[r] = w;
          lines.cs[r] = st;
          lines.cc[r] = c;
        }
      };
      const cBase = e.convex ?? {},
        kBase = e.concave ?? {};
      for (let r = 0; r < R; r++) {
        setLine(r, cBase, false);
        setLine(r, kBase, true);
      }
      for (const o of e.by ?? []) {
        let set: Uint8Array;
        if (o.material !== undefined) {
          const ks = materials
            .map((mm, k) =>
              mm.id === o.material || mm.name === o.material ? k : -1,
            )
            .filter((k) => k >= 0);
          if (!ks.length) {
            // that entry is skipped; the layer and its other entries are kept
            const assigned = [
              ...new Set(materials.map((mm) => mm.id ?? mm.name)),
            ];
            notes.push(
              `${what}: by material "${o.material}" is not assigned on this mesh, that entry skipped (assigned: ${nearestNames(assigned, String(o.material), 3).join(", ") || "none"})`,
            );
            continue;
          }
          set = new Uint8Array(R);
          for (let r = 0; r < R; r++)
            if (ks.includes(materialOfRegion[r])) set[r] = 1;
        } else
          set = faceSet({ body: o.body, region: o.region, face: o.face }, what);
        for (let r = 0; r < R; r++) {
          if (!set[r]) continue;
          if (o.convex !== undefined) setLine(r, o.convex, false);
          if (o.concave !== undefined) setLine(r, o.concave, true);
        }
      }
      const fe = edgesOf(angle, e.rims !== false);
      let reach = 0;
      for (let r = 0; r < R; r++)
        reach = Math.max(reach, lines.cw[r], lines.kw[r]);
      reach += 1.5 * texel;
      const dist = edgeDistances(b, topo!, fe, reach, (i) => cover[i] > 0);
      const out = edgeLines(b, dist, lines, under, texel, cover);
      baseStack.push(colourLayer(L.id, out.cover, out.rgb));
      touched[L.id] = out.texels;
      const len = edgeLengths(mesh, fe, (r) => !onSet || !!onSet[r]);
      const cw = cBase === false ? 0 : (cBase.width_mm ?? 0.45);
      const kw = kBase === false ? 0 : (kBase.width_mm ?? 0.5);
      const thin = Math.min(cw || Infinity, kw || Infinity) / 1000 < texel;
      return (
        `edges "${L.id}": light line on ${len.convex.toFixed(3)} m of convex edges (${len.n[0]}), dark line in ${len.concave.toFixed(3)} m of concave edges (${len.n[1]}) and ${len.rim.toFixed(3)} m of recess rims (${len.n[2]}); width ${cw} / ${kw} mm = ${(cw / 1000 / texel).toFixed(1)} / ${(kw / 1000 / texel).toFixed(1)} texels at ${Math.round(layout.density)} texels/m, folds over ${angle} degrees, ${out.texels} texels` +
        (thin
          ? `; ! a line under 1 texel wide does not read: make it ${(texel * 1000).toFixed(2)} mm or more, or raise the density`
          : "")
      );
    }
    if (L.kind === "wear") {
      const w = L.wear ?? {};
      if (!w.scuffs && !w.dust && !w.smudges)
        throw new Error(
          `${what}: wear says nothing to do; ask for scuffs, dust or smudges (each off by default), e.g. { strength: 0.3, scuffs: true }`,
        );
      if (w.strength !== undefined && !(w.strength >= 0 && w.strength <= 1))
        throw new Error(`${what}: wear strength ${w.strength} must be 0 to 1`);
      if (w.cap !== undefined && !(w.cap >= 0 && w.cap <= WEAR_CAP_MAX))
        throw new Error(
          `${what}: wear cap ${w.cap} must be 0 to ${WEAR_CAP_MAX} (share of the full range)`,
        );
      let cd: Float32Array | null = null;
      if (w.scuffs || w.smudges) {
        const fe = edgesOf(EDGE_DEFAULTS.angle, true);
        const sw =
          (typeof w.scuffs === "object" ? (w.scuffs.width_mm ?? 1.2) : 1.2) /
          1000;
        cd = edgeDistances(
          b,
          topo!,
          fe,
          Math.max(sw + 2 * texel, 0.003),
          (i) => cover[i] > 0,
        ).convex;
      }
      const out = wear(b, w, cd, under, cover, texel);
      baseStack.push(colourLayer(L.id, out.cover, out.rgb));
      touched[L.id] = out.texels;
      const st = Math.min(1, Math.max(0, w.strength ?? 0.3));
      const cap = w.cap ?? 0.18;
      return `wear "${L.id}": ${out.parts.join(", ")} at strength ${st}, cap ${Math.round(cap * 255)} levels (at most ${Math.round(cap * st * 255)} here), largest change ${Math.round(out.maxChange)} levels on ${out.texels} texels, seed ${w.seed ?? 1}`;
    }
    const p = L.pattern;
    if (!p || !(PATTERNS as readonly string[]).includes(p.type))
      throw new Error(
        `${what}: a pattern layer needs pattern: { type: ${PATTERNS.join(" | ")}, ... }`,
      );
    // the frame: along a shared edge (origin at its start) or a direction
    let dir: V3 = [1, 0, 0],
      origin: V3 = [0, 0, 0];
    if (p.along?.between) {
      const [sa, sb] = p.along.between as [Selector, Selector];
      const segs = sharedEdges(faceSet(sa, what), faceSet(sb, what));
      if (!segs.length)
        throw new LostError(
          `${what}: the two selections of along.between share no edge`,
        );
      // the longest segment of the shared edge sets the direction
      let best = 0,
        bl = 0;
      for (let k = 0; k < segs.length; k += 6) {
        const l = Math.hypot(
          segs[k + 3] - segs[k],
          segs[k + 4] - segs[k + 1],
          segs[k + 5] - segs[k + 2],
        );
        if (l > bl) {
          bl = l;
          best = k;
        }
      }
      dir = [0, 1, 2].map(
        (q) => (segs[best + 3 + q] - segs[best + q]) / bl,
      ) as V3;
      origin = [segs[best], segs[best + 1], segs[best + 2]];
    } else if (p.along?.direction) {
      const d = p.along.direction;
      const l = Math.hypot(d[0], d[1], d[2]);
      if (!(l > 0))
        throw new Error(`${what}: along.direction needs [x, y, z], not all 0`);
      dir = [d[0] / l, d[1] / l, d[2] / l];
    }
    const f = patternField(b, p, { dir, origin }, cover, texel);
    const main = rgbOf(L.colour ?? "#3a3a3a", what);
    const rgb = new Float32Array(N * 3);
    const cv = new Float32Array(N);
    let texels = 0;
    if (p.type === "camo") {
      const cols = [
        main,
        ...(p.colours ?? ["#55603c"]).map((c) => rgbOf(c, what)),
      ];
      for (let i = 0; i < N; i++) {
        if (!(cover[i] > 0)) continue;
        rgb.set(cols[Math.min(cols.length - 1, f.index![i])], i * 3);
        cv[i] = cover[i];
        texels++;
      }
    } else if (f.height) {
      const dark = p.colour2
        ? rgbOf(p.colour2, what)
        : [main[0] * 0.55, main[1] * 0.55, main[2] * 0.55];
      for (let i = 0; i < N; i++) {
        if (!(cover[i] > 0)) continue;
        const h = f.height[i];
        for (let q = 0; q < 3; q++)
          rgb[i * 3 + q] = dark[q] + (main[q] - dark[q]) * h;
        cv[i] = cover[i];
        texels++;
      }
      const depth = (p.depth_mm ?? 0.4) / 1000;
      if (!(depth >= 0))
        throw new Error(`${what}: depth_mm ${depth * 1000} must be 0 or more`);
      if (depth > 0.01)
        reliefFits(
          what,
          depth,
          (p.scale_mm ?? 2) / 1000,
          texel,
          b,
          f.height,
          () => (bvh ??= new Bvh(mesh.positions, mesh.triangles)),
        );
      if (depth > 0) {
        const hh = new Float32Array(N);
        for (let i = 0; i < N; i++) hh[i] = f.height[i] * cover[i];
        addHeight(hh, depth);
      }
    } else {
      const two = p.colour2 ? rgbOf(p.colour2, what) : null;
      for (let i = 0; i < N; i++) {
        if (!(cover[i] > 0)) continue;
        const v = f.value[i];
        if (two) {
          for (let q = 0; q < 3; q++)
            rgb[i * 3 + q] = two[q] + (main[q] - two[q]) * v;
          cv[i] = cover[i];
        } else {
          rgb.set(main, i * 3);
          cv[i] = cover[i] * v;
        }
        if (cv[i] > 0.004) texels++;
      }
    }
    baseStack.push(colourLayer(L.id, cv, rgb));
    for (const [key, stack] of [
      ["roughness", roughStack],
      ["metallic", metalStack],
    ] as const) {
      const v = L[key];
      if (v === undefined) continue;
      if (!(v >= 0 && v <= 1))
        throw new Error(`${what}: ${key} ${v} must be 0 to 1`);
      const l = new Layer(L.id, S, S);
      for (let i = 0; i < N; i++)
        if (cv[i] > 0)
          l.data.set(
            [v * 255, v * 255, v * 255, Math.round(cv[i] * 255)],
            i * 4,
          );
      stack.push(l);
    }
    touched[L.id] = texels;
    const sz =
      p.type === "stripes" || p.type === "chevrons"
        ? `stripes ${p.width_mm ?? 4} mm, gaps ${p.gap_mm ?? 4} mm`
        : p.type === "camo"
          ? `patches about ${p.scale_mm ?? 25} mm, ${(p.colours?.length ?? 1) + 1} colours, seed ${p.seed ?? 1}`
          : `pitch ${p.scale_mm ?? 2} mm, relief ${p.depth_mm ?? 0.4} mm`;
    const frameWords =
      p.frame === "body"
        ? p.paths?.length
          ? `, body frame along ${p.paths.length} centre line(s) (u round, v along; continuous across facets)`
          : `, body frame round the axis [${(p.axis ?? [0, 1, 0]).join(", ")}] (u round, v along; continuous across facets)`
        : p.frame === "radial"
          ? `, radial frame: rings round the axis [${(p.axis ?? [0, 1, 0]).join(", ")}] through [${(p.origin ?? [0, 0, 0]).join(", ")}]`
          : "";
    return `pattern "${L.id}": ${p.type}, ${sz}${frameWords}, along [${dir.map((v) => +v.toFixed(3)).join(", ")}]${p.angle ? ` turned ${p.angle} degrees` : ""}, ${texels} texels`;
  };

  const seenIds = new Set<string>();
  for (const L0 of layers) {
    const L = stampAsDecal(L0);
    const what = `layer "${L.id}"`;
    if (!L.id || seenIds.has(L.id))
      throw new Error(`${what}: every layer needs its own id`);
    seenIds.add(L.id);
    if (!LAYER_KINDS.includes(L.kind))
      throw new Error(
        `${what}: kind "${L.kind}" is not one of ${LAYER_KINDS.join(", ")}`,
      );
    if (L.blend && !BLEND_MODES.includes(L.blend))
      throw new Error(
        `${what}: blend "${L.blend}" is not one of ${BLEND_MODES.join(", ")}`,
      );
    const opacity = L.opacity ?? 1;
    if (!(opacity >= 0 && opacity <= 1))
      throw new Error(`${what}: opacity ${opacity} must be 0 to 1`);
    try {
      if (L.kind === "mask") {
        if (!L.by?.length)
          throw new Error(`${what}: a mask layer needs by: [terms]`);
        masks.set(L.id, termsMask(L.by, what)!);
        applied.push(L.id);
        continue;
      }
      // where
      const cover = new Float32Array(N);
      const onSet = L.on ? faceSet(L.on, what) : null;
      for (let i = 0; i < N; i++)
        cover[i] = b.face[i] >= 0 && (!onSet || onSet[b.face[i]]) ? opacity : 0;
      const m = termsMask(L.mask, what);
      if (m) for (let i = 0; i < N; i++) cover[i] *= m[i];
      if (L.kind === "baked") {
        const d = detailOf(what);
        const oc = L.baked?.occlusion ?? 1;
        if (!(oc >= 0 && oc <= 1))
          throw new Error(`${what}: baked occlusion ${oc} must be 0 to 1`);
        let n = 0;
        for (let i = 0; i < N; i++) if (cover[i] > 0 && d.id[i] >= 0) n++;
        bakedLayers.push({
          id: L.id,
          cover,
          normal: L.baked?.normal !== false,
          occlusion: d.occlusion ? oc : 0,
        });
        touched[L.id] = n;
        applied.push(L.id);
        continue;
      }
      if ((FINISH_KINDS as readonly string[]).includes(L.kind)) {
        const k = L.kind as FinishKind;
        const spec = L[k];
        if (!spec || typeof spec !== "object")
          throw new Error(
            `${what}: a ${k} layer needs ${k}: { ... }, e.g. ${FINISH_EXAMPLES[k]}`,
          );
        const host: FinishHost = {
          b,
          texel,
          cover,
          under: compositeLayers(baseStack, N * 4),
          rough: compositeLayers(roughStack, N * 4),
          metal: compositeLayers(metalStack, N * 4),
          mask: (t, w) => termsMask(t as MaskTerm | MaskTerm[], w)!,
          edges: (reach, want) => {
            const fe = edgesOf(EDGE_DEFAULTS.angle, true);
            return edgeDistances(b, topo!, fe, reach, want);
          },
          distance: (sel, reach, w) => {
            const set = faceSet(sel, w);
            return distanceToTexels(b, (i) => !!set[b.face[i]], reach, texel);
          },
          rgbOf: (c, w) => rgbOf(c, w),
          bvh: () => (bvh ??= new Bvh(mesh.positions, mesh.triangles)),
          shape: (s, x, y, px) =>
            shapeCoverage(s as NonNullable<LayerSpec["shape"]>, x, y, px),
          keep: !!ctx.showMasks,
        };
        const fn = { wood, rust, coat, deposit, polymer, marks }[k] as (
          h: FinishHost,
          s: object,
          l: LayerSpec,
          w: string,
        ) => FinishOut;
        const out = fn(host, spec, L, what);
        const toLayer = (
          v: (i: number) => [number, number, number],
          stack: Layer[],
        ) => {
          const l = new Layer(L.id, S, S);
          for (let i = 0; i < N; i++) {
            const a = out.alpha[i];
            if (!(a > 0)) continue;
            const c = v(i);
            l.data[i * 4] = c[0];
            l.data[i * 4 + 1] = c[1];
            l.data[i * 4 + 2] = c[2];
            l.data[i * 4 + 3] = Math.round(Math.min(1, a) * 255);
          }
          stack.push(l);
        };
        toLayer(
          (i) => [out.rgb[i * 3], out.rgb[i * 3 + 1], out.rgb[i * 3 + 2]],
          baseStack,
        );
        toLayer((i) => {
          const v = Math.min(1, Math.max(0, out.rough[i])) * 255;
          return [v, v, v];
        }, roughStack);
        toLayer((i) => {
          const v = Math.min(1, Math.max(0, out.metal[i])) * 255;
          return [v, v, v];
        }, metalStack);
        if (out.height) {
          const hh = new Float32Array(N);
          for (let i = 0; i < N; i++)
            hh[i] = out.height[i] * Math.min(1, out.alpha[i]);
          addHeight(hh, 1);
        }
        if (ctx.showMasks)
          for (const [name, v] of Object.entries(out.masks))
            masks.set(`${L.id}.${name.slice(name.indexOf(".") + 1)}`, v);
        touched[L.id] = out.texels;
        effects.push(
          `${k} "${L.id}": ${out.line.slice(out.line.indexOf(":") + 2)}` +
            out.warnings.map((x) => `; ! ${x}`).join(""),
        );
        applied.push(L.id);
        continue;
      }
      if (L.kind === "edges" || L.kind === "wear" || L.kind === "pattern") {
        const under = compositeLayers(baseStack, N * 4);
        const line = surfaceEffect(L, what, cover, onSet, under);
        effects.push(line);
        applied.push(L.id);
        continue;
      }
      if (L.kind === "decal") {
        if (!L.decal)
          throw new Error(
            `${what}: a decal layer needs decal: { face, text | symbol | stripes | picture, height_mm | size_mm, at? }`,
          );
        const host: DecalHost = {
          mesh,
          layout,
          bake: b,
          topo: () => (topo ??= topology(mesh)),
          bvh: () => (bvh ??= new Bvh(mesh.positions, mesh.triangles)),
          faceSet,
          sharedEdges,
          pointOf: (at, w) => pointOf(at, w),
          rgbOf: (c, w) => rgbOf(c, w),
          cameras: ctx.cameras,
          picture: ctx.pictures,
          wasAt: (face) => {
            if (!ctx.places) return null;
            const was: V3[] = [];
            for (const [n, c] of ctx.places)
              if (n === face || n.startsWith(`${face}#`)) was.push(c);
            if (!was.length) return null;
            return [0, 1, 2].map(
              (q) => was.reduce((s, p) => s + p[q], 0) / was.length,
            ) as V3;
          },
          lost: (msg) => new LostError(msg),
        };
        const typed =
          typeof L.colour === "string" || L.colour === undefined
            ? L.colour
            : `#${rgbOf(L.colour, what)
                .map((v) => Math.round(v).toString(16).padStart(2, "0"))
                .join("")}`;
        const r = renderDecal(host, L.id, L.decal, typed);
        decals.push(...r.reports);
        let count = 0;
        const any = new Uint8Array(N);
        for (const ink of r.inks) {
          const a = new Float32Array(N);
          for (let i = 0; i < N; i++) {
            a[i] = ink.cover[i] * cover[i];
            if (a[i] > 0.004) any[i] = 1;
          }
          const layerOf = (rgb: number[] | null, blend = "normal") => {
            const l = new Layer(L.id, S, S);
            for (let i = 0; i < N; i++) {
              if (!(a[i] > 0)) continue;
              if (rgb) l.data.set([rgb[0], rgb[1], rgb[2]], i * 4);
              else if (ink.rgb)
                l.data.set(
                  [ink.rgb[i * 3], ink.rgb[i * 3 + 1], ink.rgb[i * 3 + 2]],
                  i * 4,
                );
              l.data[i * 4 + 3] = Math.round(a[i] * 255);
            }
            l.blend = blend;
            return l;
          };
          const grey = (v: number) => [v * 255, v * 255, v * 255];
          let col: number[] | null = ink.rgb ? null : ink.colour;
          let engravedFill = false;
          if (col && ink.text && ink.effect === "engraved") {
            // engraved ink darkens the face (multiply): its contrast is the darkened face against
            // the face; where no darkening reaches the least contrast (a dark face), the cut is
            // filled with a paint that does
            const c = engravedContrast(
              compositeLayers(baseStack, N * 4),
              a,
              col,
              L.decal.contrast ?? CONTRAST_DEFAULT,
              L.decal.min_contrast ?? 3,
            );
            if (c) {
              col = c.ink;
              engravedFill = c.fill;
              effects.push(`lettering "${L.id}": ${c.text}`);
            }
          }
          if (
            col &&
            ink.text &&
            (ink.effect === "paint" || ink.effect === "raised")
          ) {
            const c = inkContrast(
              compositeLayers(baseStack, N * 4),
              a,
              col,
              L.decal.contrast ?? CONTRAST_DEFAULT,
              L.decal.min_contrast ?? 3,
            );
            if (c) {
              col = c.ink;
              effects.push(`lettering "${L.id}": ${c.text}`);
            }
          }
          if (ink.depth) addHeight(a, ink.depth);
          if (ink.rgb && !L.decal.picture?.export) {
            // picture content: on sheets only, unless the decal says export: true
            sheetOverlay ??= new Uint8ClampedArray(N * 4);
            for (let i = 0; i < N; i++) {
              if (!(a[i] > 0)) continue;
              sheetOverlay.set(
                [ink.rgb[i * 3], ink.rgb[i * 3 + 1], ink.rgb[i * 3 + 2]],
                i * 4,
              );
              sheetOverlay[i * 4 + 3] = Math.max(
                sheetOverlay[i * 4 + 3],
                Math.round(a[i] * 255),
              );
            }
            notes.push(
              `decal "${L.id}" is picture content: on sheets only (export: true puts it in the maps)`,
            );
            continue;
          }
          switch (ink.effect) {
            case "engraved":
              // cut into the surface: the base darkened (or filled with a paint), rougher
              baseStack.push(
                layerOf(col, engravedFill ? undefined : "multiply"),
              );
              roughStack.push(layerOf(grey(ink.roughness ?? 0.85)));
              break;
            case "emissive":
              baseStack.push(layerOf(col));
              emitStack.push(layerOf(ink.colour));
              roughStack.push(layerOf(grey(ink.roughness ?? 0.5)));
              break;
            case "foil":
              baseStack.push(layerOf(col));
              roughStack.push(layerOf(grey(ink.roughness ?? 0.25)));
              metalStack.push(layerOf(grey(1)));
              break;
            default:
              baseStack.push(layerOf(col));
              roughStack.push(layerOf(grey(ink.roughness ?? 0.55)));
              metalStack.push(layerOf(grey(0)));
          }
        }
        for (let i = 0; i < N; i++) count += any[i];
        touched[L.id] = count;
        applied.push(L.id);
        continue;
      }
      let pic: { rgb: Float32Array; w: number; h: number } | null = null;
      if (L.kind === "paint") {
        if (!L.at)
          throw new Error(
            `${what}: paint needs at: { landmark | point | face }`,
          );
        const p = pointOf(L.at, what);
        const r = L.radius;
        if (!(r && r > 0))
          throw new Error(`${what}: paint needs radius in metres above 0`);
        const hard = Math.min(1, Math.max(0, L.hardness ?? 0.5));
        for (let i = 0; i < N; i++) {
          if (!cover[i]) continue;
          const d = Math.hypot(
            b.position[i * 3] - p[0],
            b.position[i * 3 + 1] - p[1],
            b.position[i * 3 + 2] - p[2],
          );
          const w =
            d <= hard * r
              ? 1
              : d >= r
                ? 0
                : 1 - (d - hard * r) / (r - hard * r);
          cover[i] *= w * w * (3 - 2 * w);
        }
      } else if (L.kind === "stamp") {
        if (!L.face)
          throw new Error(`${what}: a stamp needs face: "<face name>"`);
        const f = faceFrame(
          L.face,
          L.at ? pointOf({ ...L.at, face: undefined }, what) : undefined,
          what,
        );
        if (!L.on)
          for (let i = 0; i < N; i++)
            if (b.face[i] < 0 || !f.set[b.face[i]]) cover[i] = 0;
        const size: V2 = Array.isArray(L.size)
          ? L.size
          : [L.size ?? 0, L.size ?? 0];
        if (!(size[0] > 0 && size[1] > 0))
          throw new Error(
            `${what}: a stamp needs size in metres (a number or [w, h])`,
          );
        const off = L.offset ?? [0, 0];
        const ang = ((L.angle ?? 0) * Math.PI) / 180;
        const ca = Math.cos(ang),
          sa = Math.sin(ang);
        let img: {
          width: number;
          height: number;
          data: ArrayLike<number>;
        } | null = null;
        if (L.picture) {
          if (!fs.existsSync(L.picture))
            throw new LostError(
              `picture "${L.picture}" in ${what} is not there`,
            );
          img = readImage(new Uint8Array(fs.readFileSync(L.picture)));
          pic = { rgb: new Float32Array(N * 3), w: img.width, h: img.height };
        } else if (!L.shape)
          throw new Error(
            `${what}: a stamp needs shape (disc, ring, square, triangle, cross, stripes) or picture`,
          );
        for (let i = 0; i < N; i++) {
          if (!cover[i]) continue;
          const dx = b.position[i * 3] - f.centre[0],
            dy = b.position[i * 3 + 1] - f.centre[1],
            dz = b.position[i * 3 + 2] - f.centre[2];
          const facing =
            b.normal[i * 3] * f.normal[0] +
            b.normal[i * 3 + 1] * f.normal[1] +
            b.normal[i * 3 + 2] * f.normal[2];
          if (facing < 0.3) {
            cover[i] = 0;
            continue;
          }
          const a0 =
            dx * f.right[0] + dy * f.right[1] + dz * f.right[2] - off[0];
          const b0 = dx * f.up[0] + dy * f.up[1] + dz * f.up[2] - off[1];
          // to the stamp's own axes, from -1 to 1
          const x = (a0 * ca + b0 * sa) / (size[0] / 2);
          const y = (-a0 * sa + b0 * ca) / (size[1] / 2);
          const px = texel / (Math.min(size[0], size[1]) / 2);
          let w: number;
          if (img && pic) {
            if (Math.abs(x) > 1 || Math.abs(y) > 1) w = 0;
            else {
              const sx = Math.min(
                img.width - 1,
                Math.floor(((x + 1) / 2) * img.width),
              );
              const sy = Math.min(
                img.height - 1,
                Math.floor(((1 - y) / 2) * img.height),
              );
              const o = (sy * img.width + sx) * 4;
              w = img.data[o + 3] / 255;
              pic.rgb.set(
                [img.data[o], img.data[o + 1], img.data[o + 2]],
                i * 3,
              );
            }
          } else w = shapeCoverage(L.shape!, x, y, px);
          cover[i] *= w;
        }
      }
      let count = 0;
      for (let i = 0; i < N; i++) if (cover[i] > 0.004) count++;
      touched[L.id] = count;
      // to the channel stacks
      const push = (stack: Layer[], rgb: number[] | null, blend = "normal") => {
        const l = new Layer(L.id, S, S);
        const d = l.data;
        for (let i = 0; i < N; i++) {
          const a = cover[i];
          if (!(a > 0)) continue;
          if (rgb) {
            d[i * 4] = rgb[0];
            d[i * 4 + 1] = rgb[1];
            d[i * 4 + 2] = rgb[2];
          } else if (pic) {
            d[i * 4] = pic.rgb[i * 3];
            d[i * 4 + 1] = pic.rgb[i * 3 + 1];
            d[i * 4 + 2] = pic.rgb[i * 3 + 2];
          }
          d[i * 4 + 3] = Math.round(a * 255);
        }
        l.blend = blend;
        stack.push(l);
      };
      const any =
        L.colour !== undefined ||
        pic ||
        L.roughness !== undefined ||
        L.metallic !== undefined ||
        L.emissive !== undefined;
      if (!any)
        throw new Error(
          `${what}: says nothing to paint; give colour, roughness, metallic or emissive`,
        );
      if (L.colour !== undefined)
        push(baseStack, rgbOf(L.colour, what), L.blend ?? "normal");
      else if (pic) push(baseStack, null, L.blend ?? "normal");
      for (const [key, stack] of [
        ["roughness", roughStack],
        ["metallic", metalStack],
      ] as const) {
        const v = L[key];
        if (v === undefined) continue;
        if (!(v >= 0 && v <= 1))
          throw new Error(`${what}: ${key} ${v} must be 0 to 1`);
        push(stack, [v * 255, v * 255, v * 255]);
      }
      if (L.emissive !== undefined) push(emitStack, rgbOf(L.emissive, what));
      applied.push(L.id);
    } catch (e) {
      if (e instanceof LostError)
        lost.push({
          id: L.id,
          // a stamp drawn as a decal is still named as the layer it was written as
          why:
            L === L0
              ? e.message
              : e.message.split(`decal "${L.id}"`).join(`layer "${L.id}"`),
        });
      else throw e;
    }
  }
  const baseColor = compositeLayers(baseStack, N * 4);
  const rough = compositeLayers(roughStack, N * 4);
  const metal = compositeLayers(metalStack, N * 4);
  const emissive = compositeLayers(emitStack, N * 4);
  const mr = new Uint8ClampedArray(N * 4);
  for (let i = 0; i < N; i++) {
    mr[i * 4] = b.occlusion.length ? Math.round(b.occlusion[i] * 255) : 255;
    mr[i * 4 + 1] = rough[i * 4];
    mr[i * 4 + 2] = metal[i * 4];
    mr[i * 4 + 3] = 255;
  }
  let normal: Uint8ClampedArray | null = null;
  const relief = height as Float32Array | null; // set inside the layer closures
  if (relief) {
    const rn = reliefNormal(
      mesh,
      layout,
      b,
      relief,
      defaults.relief_edge_mm ?? RELIEF_EDGE_MM,
    );
    normal = rn.normal;
    effects.push(rn.text);
  }
  let bakedHeight: Float32Array | null = null;
  if (bakedLayers.length) {
    const d = ctx.detail!;
    // where the baked normal and occlusion apply: the strongest baked layer at each texel
    const wN = new Float32Array(N),
      wO = new Float32Array(N);
    for (const l of bakedLayers)
      for (let i = 0; i < N; i++) {
        const c = Math.min(1, l.cover[i]);
        if (l.normal && c > wN[i]) wN[i] = c;
        if (c * l.occlusion > wO[i]) wO[i] = c * l.occlusion;
      }
    const out = new Uint8ClampedArray(N * 4);
    const dec = (a: Uint8ClampedArray, i: number) => [
      a[i * 4] / 127.5 - 1,
      a[i * 4 + 1] / 127.5 - 1,
      a[i * 4 + 2] / 127.5 - 1,
    ];
    let normalTexels = 0,
      under = 0;
    bakedHeight = new Float32Array(N);
    let hmax = 0;
    for (let i = 0; i < N; i++) {
      // the baked normal at its share, then the relief laid over it (reoriented normal mapping)
      let base = [0, 0, 1];
      if (wN[i] > 0) {
        const bn = dec(d.normal, i);
        base = base.map((v, k) => v * (1 - wN[i]) + bn[k] * wN[i]);
        const l = Math.hypot(base[0], base[1], base[2]) || 1;
        base = base.map((v) => v / l);
        if (Math.abs(base[0]) + Math.abs(base[1]) > 0.01) normalTexels++;
        bakedHeight[i] = d.height[i] * wN[i];
        if (Math.abs(bakedHeight[i]) > hmax) hmax = Math.abs(bakedHeight[i]);
      }
      let r = base;
      if (normal) {
        const rn = dec(normal, i);
        if (Math.abs(rn[0]) + Math.abs(rn[1]) > 0.01) {
          if (wN[i] > 0) under++;
          const t = [base[0], base[1], base[2] + 1];
          const u = [-rn[0], -rn[1], rn[2]];
          const k = (t[0] * u[0] + t[1] * u[1] + t[2] * u[2]) / t[2];
          r = [t[0] * k - u[0], t[1] * k - u[1], t[2] * k - u[2]];
          const l = Math.hypot(r[0], r[1], r[2]) || 1;
          r = r.map((v) => v / l);
        }
      }
      out[i * 4] = Math.round((r[0] * 0.5 + 0.5) * 255);
      out[i * 4 + 1] = Math.round((r[1] * 0.5 + 0.5) * 255);
      out[i * 4 + 2] = Math.round((r[2] * 0.5 + 0.5) * 255);
      out[i * 4 + 3] = 255;
      // the detail's occlusion takes the low bake's place at its strength: it was cast against
      // the whole detailed mesh, which holds what closes the low surface in too, so a product
      // counted every cavity twice (charts near 0, a hard band where a baked layer's mask ends)
      if (wO[i] > 0 && d.occlusion)
        mr[i * 4] = Math.round(
          mr[i * 4] * (1 - wO[i]) + 255 * d.occlusion[i] * wO[i],
        );
    }
    normal = out;
    effects.push(
      `baked detail (${bakedLayers.map((l) => l.id).join(", ")}): its normal map on ${normalTexels} tilted texels${under ? `, relief layers laid over it on ${under} (reoriented normal mapping)` : ""}; its occlusion in place of the plain bake's where it applies (cast against the whole detailed mesh)${d.occlusion ? "" : " (none baked)"}; its height kept for export in Flattened.bakedHeight (up to ${(hmax * 1000).toFixed(2)} mm); the outline is the plain mesh's`,
    );
  }
  return {
    size: S,
    baseColor,
    metallicRoughness: mr,
    emissive,
    applied,
    lost,
    materials,
    bare,
    materialOfRegion,
    touched,
    decals,
    sheetOverlay,
    height,
    normal,
    bakedHeight,
    ...(ctx.showMasks ? { masks: Object.fromEntries(masks) } : {}),
    effects,
    notes,
    ms: performance.now() - t0,
  };
}

/** Relative luminance (WCAG) of an sRGB colour 0..255. */
export function luminance(c: ArrayLike<number>): number {
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
}

export const contrastRatio = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  const la = luminance(a),
    lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
};

const hexOf = (c: ArrayLike<number>) =>
  `#${[0, 1, 2].map((q) => Math.round(c[q]).toString(16).padStart(2, "0")).join("")}`;

/**
 * Lettering keeps its stated colour unless `contrast: "auto"` is asked: the stated ink is the
 * design's choice (a dark stamp on dark paint is often meant), and a colour moved without being
 * asked made text come out lighter than stated. Under the least contrast the reply says so.
 */
export const CONTRAST_DEFAULT: "auto" | "keep" = "keep";

const keptLine = (said: string, min: number) =>
  `${said}, kept as stated (contrast: "keep", the default: the stated colour is the design's); under ${min} it may not read: contrast: "auto" moves it toward white or black until it does`;

/**
 * The text ink against the face under it (the mean colour under the letters' cover): the contrast,
 * and with "auto" an ink moved toward white (light letters, or a dark face) or black until it
 * reaches `min`. Null where the letters cover nothing.
 */
export function inkContrast(
  under: Uint8ClampedArray,
  cover: Float32Array,
  ink: number[],
  mode: "auto" | "keep",
  min: number,
): { ink: number[]; text: string } | null {
  const face = [0, 0, 0];
  let w = 0;
  for (let i = 0; i < cover.length; i++) {
    const a = cover[i];
    if (!(a > 0.5)) continue;
    for (let q = 0; q < 3; q++) face[q] += under[i * 4 + q] * a;
    w += a;
  }
  if (!w) return null;
  for (let q = 0; q < 3; q++) face[q] /= w;
  const r0 = contrastRatio(ink, face);
  const said = `contrast ${r0.toFixed(1)} of ink ${hexOf(ink)} against the face ${hexOf(face)}`;
  if (r0 >= min) return { ink, text: `${said}, kept (at least ${min})` };
  if (mode === "keep") return { ink, text: keptLine(said, min) };
  // a hue apart from its face reads though its lightness is close (red on grey)
  const apart = Math.hypot(
    ink[0] - face[0],
    ink[1] - face[1],
    ink[2] - face[2],
  );
  if (apart >= 120)
    return {
      ink,
      text: `${said}, kept: its colour differs from the face by ${Math.round(apart)} (120 or more reads by hue)`,
    };
  const lighter = luminance(ink) >= luminance(face) || luminance(face) < 0.18;
  const to = lighter ? 255 : 0;
  let best = ink;
  for (let t = 0.05; t <= 1.0001; t += 0.05) {
    best = ink.map((v) => v + (to - v) * t);
    if (contrastRatio(best, face) >= min) break;
  }
  const r1 = contrastRatio(best, face);
  return {
    ink: best,
    text: `${said} is under ${min}: COLOUR CHANGED, ${lighter ? "a lighter" : "a darker"} ink ${hexOf(best)} chosen (contrast ${r1.toFixed(1)}) because contrast: "auto" was asked; leave it out to keep the stated ink`,
  };
}

/**
 * Engraved lettering against its face: the ink multiplies the face, so what shows is face x ink.
 * Below `min` with "auto" the ink darkens in 5 % steps toward black; when even black cannot reach
 * `min` (a face too dark to darken further) the cut is filled with a paint chosen by `inkContrast`.
 */
export function engravedContrast(
  under: Uint8ClampedArray,
  cover: Float32Array,
  ink: number[],
  mode: "auto" | "keep",
  min: number,
): { ink: number[]; fill: boolean; text: string } | null {
  const face = [0, 0, 0];
  let w = 0;
  for (let i = 0; i < cover.length; i++) {
    const a = cover[i];
    if (!(a > 0.5)) continue;
    for (let q = 0; q < 3; q++) face[q] += under[i * 4 + q] * a;
    w += a;
  }
  if (!w) return null;
  for (let q = 0; q < 3; q++) face[q] /= w;
  const shows = (k: number[]) => face.map((v, q) => (v * k[q]) / 255);
  const r0 = contrastRatio(shows(ink), face);
  const said = `engraved contrast ${r0.toFixed(1)} of ink ${hexOf(ink)} (showing ${hexOf(shows(ink))}) against the face ${hexOf(face)}`;
  if (r0 >= min)
    return { ink, fill: false, text: `${said}, kept (at least ${min})` };
  if (mode === "keep") return { ink, fill: false, text: keptLine(said, min) };
  const darkest = contrastRatio([0, 0, 0], face);
  if (darkest >= min) {
    let best = ink;
    for (let t = 0.05; t <= 1.0001; t += 0.05) {
      best = ink.map((v) => v * (1 - t));
      if (contrastRatio(shows(best), face) >= min) break;
    }
    return {
      ink: best,
      fill: false,
      text: `${said} is under ${min}: COLOUR CHANGED, a darker ink ${hexOf(best)} chosen (contrast ${contrastRatio(shows(best), face).toFixed(1)}) because contrast: "auto" was asked; leave it out to keep the stated ink`,
    };
  }
  const c = inkContrast(
    under,
    cover,
    [Math.max(ink[0], 200), Math.max(ink[1], 200), Math.max(ink[2], 200)],
    "auto",
    min,
  )!;
  return {
    ink: c.ink,
    fill: true,
    text: `${said} is under ${min}, and no darker ink reaches it on a face this dark (black gives ${darkest.toFixed(1)}): COLOUR CHANGED, the cut is filled with paint ${hexOf(c.ink)} (contrast ${contrastRatio(c.ink, face).toFixed(1)}) because contrast: "auto" was asked; leave it out to keep the stated ink`,
  };
}

const STAMP_SYMBOL: Record<string, SymbolName> = {
  disc: "disc",
  ring: "ring",
  square: "bar",
  triangle: "triangle",
  cross: "plus",
};

/**
 * The stamp is folded into decals: a stamp of a shape that paints a colour (no picture, no
 * roughness, metallic or emissive, blend normal) is drawn as a decal on its face, without wrap,
 * centred on the face's point nearest `at` or on the face, size in metres to mm, angle to rotate,
 * offset to at.offset_mm. Other stamps keep their own path.
 */
export function stampAsDecal(L: LayerSpec): LayerSpec {
  if (
    L.kind !== "stamp" ||
    !L.face ||
    !L.shape ||
    L.picture ||
    L.colour === undefined ||
    L.roughness !== undefined ||
    L.metallic !== undefined ||
    L.emissive !== undefined ||
    (L.blend && L.blend !== "normal")
  )
    return L;
  const size: V2 = Array.isArray(L.size) ? L.size : [L.size ?? 0, L.size ?? 0];
  if (!(size[0] > 0 && size[1] > 0)) return L; // its own path names the fault
  const mm: V2 = [size[0] * 1000, size[1] * 1000];
  const at: DecalSpec["at"] = {};
  if (L.at?.point) at.point = L.at.point;
  if (L.at?.landmark) at.landmark = L.at.landmark;
  if (L.offset) at.offset_mm = [L.offset[0] * 1000, L.offset[1] * 1000];
  const decal: DecalSpec = {
    face: L.face,
    at,
    size_mm: mm,
    rotate: L.angle ?? 0,
    wrap: false,
  };
  if (L.shape === "stripes")
    decal.stripes = { stripe_mm: Math.min(mm[0], mm[1]) / 5, angle: 45 };
  else if (STAMP_SYMBOL[L.shape]) decal.symbol = STAMP_SYMBOL[L.shape];
  else return L;
  return { ...L, kind: "decal", decal, shape: undefined, size: undefined };
}

/** Coverage 0..1 of a shape at (x, y) in its own box from -1 to 1; `px` is one texel in those units. */
export function shapeCoverage(
  shape: string,
  x: number,
  y: number,
  px: number,
): number {
  const edge = (d: number) => Math.min(1, Math.max(0, 0.5 - d / px)); // d: signed distance, negative inside
  const r = Math.hypot(x, y);
  switch (shape) {
    case "disc":
      return edge(r - 1);
    case "ring":
      return Math.min(edge(r - 1), edge(0.65 - r));
    case "square":
      return edge(Math.max(Math.abs(x), Math.abs(y)) - 1);
    case "triangle": {
      // point up, base at y = -1
      const d = Math.max(
        -y - 1,
        ((y + 2 * Math.abs(x) - 1) / Math.sqrt(5)) * 2,
      );
      return edge(d);
    }
    case "cross":
      return (
        edge(Math.max(Math.abs(x), Math.abs(y)) - 1) *
        Math.max(edge(Math.abs(x) - 0.3), edge(Math.abs(y) - 0.3))
      );
    case "stripes": {
      const inBox = edge(Math.max(Math.abs(x), Math.abs(y)) - 1);
      const t = ((((x + y) * 2.5) % 1) + 1) % 1;
      return inBox * (t < 0.5 ? 1 : 0);
    }
    default:
      throw new Error(
        `stamp shape "${shape}" is not one of disc, ring, square, triangle, cross, stripes`,
      );
  }
}

/** The materials line: what is assigned where, which bodies have none, the export extensions. */
export function materialsText(f: Flattened): string {
  if (!f.materials.length)
    return `materials: NONE assigned; every body shows the default colour. Assign one per body, region, face or query, e.g. { body: "housing", material: "anodised" }`;
  const ext = [...new Set(f.materials.flatMap((m) => m.extensions))];
  const parts = f.materials.map(
    (m) =>
      `${m.id} = ${m.name} (${typeof m.material.colour === "string" ? m.material.colour : `[${m.material.colour.join(", ")}]`}, rough ${m.material.roughness}, metal ${m.material.metallic}) on ${m.regions.length} faces`,
  );
  return (
    `materials: ${f.materials.length} assigned: ${parts.join("; ")}` +
    (f.bare.length
      ? ` | ${f.bare.length} bodies without a material: ${f.bare.slice(0, 8).join(", ")}${f.bare.length > 8 ? ", ..." : ""}`
      : " | every body has a material") +
    (ext.length ? ` | export needs ${ext.join(", ")}` : "")
  );
}

/** Reply line of a flattened stack. */
export function stackLine(f: Flattened): string {
  const lost = f.lost.length
    ? ` LOST ${f.lost.length}: ${f.lost.map((l) => `${l.id} (${l.why})`).join("; ")} |`
    : "";
  const parts = f.applied
    .map((id) =>
      f.touched[id] !== undefined
        ? `${id} ${f.touched[id]} texels`
        : `${id} (mask)`,
    )
    .join(", ");
  const zero = f.applied.filter((id) => f.touched[id] === 0);
  return `layers: ${f.applied.length} applied, ${f.lost.length} lost |${lost} ${parts}${zero.length ? ` | touched nothing: ${zero.join(", ")} (check its names and mask)` : ""}${f.notes.length ? ` | ${f.notes.join("; ")}` : ""} | ${f.ms.toFixed(0)} ms`;
}

/**
 * Distance in metres from each covered texel's surface point to the nearest segment (6 numbers
 * each), up to `reach` (Infinity beyond it). A grid of `reach`-sized cells keeps it local.
 */
export function distanceToSegments(
  segs: number[],
  b: Bake,
  reach: number,
): Float32Array {
  const N = b.size * b.size;
  const out = new Float32Array(N).fill(Infinity);
  const E = segs.length / 6;
  const cell = Math.max(reach, 1e-6);
  const grid = new Map<string, number[]>();
  const key = (i: number, j: number, k: number) => `${i},${j},${k}`;
  for (let e = 0; e < E; e++) {
    const o = e * 6;
    const lo = [0, 1, 2].map((a) => Math.min(segs[o + a], segs[o + 3 + a]));
    const hi = [0, 1, 2].map((a) => Math.max(segs[o + a], segs[o + 3 + a]));
    for (let i = Math.floor(lo[0] / cell); i <= Math.floor(hi[0] / cell); i++)
      for (let j = Math.floor(lo[1] / cell); j <= Math.floor(hi[1] / cell); j++)
        for (
          let k = Math.floor(lo[2] / cell);
          k <= Math.floor(hi[2] / cell);
          k++
        ) {
          const g = key(i, j, k);
          let l = grid.get(g);
          if (!l) grid.set(g, (l = []));
          l.push(e);
        }
  }
  for (let i = 0; i < N; i++) {
    if (b.face[i] < 0) continue;
    const x = b.position[i * 3],
      y = b.position[i * 3 + 1],
      z = b.position[i * 3 + 2];
    const ci = Math.floor(x / cell),
      cj = Math.floor(y / cell),
      ck = Math.floor(z / cell);
    let best = Infinity;
    for (let di = -1; di <= 1; di++)
      for (let dj = -1; dj <= 1; dj++)
        for (let dk = -1; dk <= 1; dk++) {
          const l = grid.get(key(ci + di, cj + dj, ck + dk));
          if (!l) continue;
          for (const e of l) {
            const o = e * 6;
            const ex = segs[o + 3] - segs[o],
              ey = segs[o + 4] - segs[o + 1],
              ez = segs[o + 5] - segs[o + 2];
            const L2 = ex * ex + ey * ey + ez * ez;
            let f =
              L2 > 0
                ? ((x - segs[o]) * ex +
                    (y - segs[o + 1]) * ey +
                    (z - segs[o + 2]) * ez) /
                  L2
                : 0;
            f = f < 0 ? 0 : f > 1 ? 1 : f;
            const d = Math.hypot(
              x - segs[o] - ex * f,
              y - segs[o + 1] - ey * f,
              z - segs[o + 2] - ez * f,
            );
            if (d < best) best = d;
          }
        }
    out[i] = best <= reach ? best : Infinity;
  }
  return out;
}
