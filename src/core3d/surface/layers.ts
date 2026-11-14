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
import { placedOutline } from "../ref/placed.ts";
import type { RefSource } from "../ref/placed.ts";
import type { Bake } from "./bake.ts";
import { Bvh } from "./bvh.ts";
import { materialExtensions, materialOf } from "./materials.ts";
import type { Assignment, Material, MaterialSpec } from "./materials.ts";
import { bodyOf as bodyOfName, nearestNames, resolve } from "./select.ts";
import type { Selector } from "./select.ts";
import type { UVLayout } from "./unwrap.ts";

type V3 = [number, number, number];
type V2 = [number, number];
/** "#rrggbb" (or any CSS colour) or [r, g, b] from 0 to 1. */
export type Colour = string | [number, number, number];

export interface MaskTerm extends Selector {
  /** Curvature from -1 (concave) to 1 (convex): keep values in this range. */
  curvature?: [number, number];
  /** Occlusion from 0 (closed in) to 1 (open). */
  occlusion?: [number, number];
  /** Height along an axis, metres. */
  height?: { axis: "x" | "y" | "z"; from: number; to: number };
  /** Inside an outline seen along a view: a traced outline by name, or a loop in the view's plane (metres). Only what the view sees. */
  outline?: {
    ref?: string;
    loop?: V2[];
    view: PlaneName;
    picture?: string;
    /** Also behind the first surface the view meets (default false). */
    through?: boolean;
  };
  /** Within `radius` metres of a landmark, a point or a face's centre. */
  near?: { landmark?: string; point?: V3; face?: string; radius: number };
  /** Another layer of kind mask, by id. */
  use?: string;
  invert?: boolean;
  /** Width of the soft edge of a range, in its own unit (default: curvature, occlusion 0.05; height and outline one texel). */
  soft?: number;
}

export type LayerKind = "fill" | "paint" | "stamp" | "mask";
export const LAYER_KINDS: LayerKind[] = ["fill", "paint", "stamp", "mask"];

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
}

export interface StackContext {
  owners?: Map<string, string>;
  /** Operation id to its kind, for queries by kind (`opKinds(doc.ops)`). */
  kinds?: Map<string, string>;
  /** Where each region name was in the last evaluation (its centre, metres): a lost name is answered with what lies there now. */
  places?: Map<string, V3>;
  landmarks?: { name: string; at: V3 }[];
  refs?: RefSource;
  origin_px?: V2 | Record<string, V2>;
}

export interface StackDefaults {
  colour?: Colour;
  roughness?: number;
  metallic?: number;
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
  const masks = new Map<string, Float32Array>();
  let bvh: Bvh | null = null;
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
    const r = resolve(names, sel, { owners: ctx.owners, kinds: ctx.kinds });
    if (r.missing.length) {
      const first = r.missing[0];
      const want = first.slice(first.indexOf('"') + 1, -1);
      throw new LostError(
        `${r.missing.join(", ")} in ${what} is gone (${lostHint(first, want)})`,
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
      const a = { x: 0, y: 1, z: 2 }[term.height.axis];
      if (a === undefined)
        throw new Error(`${what}: height axis must be x, y or z`);
      const s = term.soft ?? texel;
      const lo = Math.min(term.height.from, term.height.to),
        hi = Math.max(term.height.from, term.height.to);
      for (let i = 0; i < N; i++)
        m[i] *= ramp(b.position[i * 3 + a], lo, hi, s);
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
      let poly: V2[];
      if (o.ref) {
        if (!ctx.refs)
          throw new LostError(
            `outline "${o.ref}" in ${what}: the document has no references`,
          );
        let placed;
        try {
          placed = placedOutline(ctx.refs, o.ref, {
            picture: o.picture,
            origin_px: ctx.origin_px,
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
      else
        throw new Error(
          `${what}: outline needs ref (a traced outline) or loop (3 or more [u, v] points in metres)`,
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
        let w =
          facing > 0.05 ? ramp(-polyDistance(poly, u, v), 0, Infinity, s) : 0;
        if (w > 0 && !o.through) {
          bvh ??= new Bvh(mesh.positions, mesh.triangles);
          const e = texel * 0.5;
          if (
            bvh.anyHit(
              x + ax.n[0] * e,
              y + ax.n[1] * e,
              z + ax.n[2] * e,
              ax.n[0],
              ax.n[1],
              ax.n[2],
              1e3,
            )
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
    if (term.use) {
      const u = masks.get(term.use);
      if (!u)
        throw new LostError(
          `mask "${term.use}" in ${what} is not defined before it or was lost`,
        );
      for (let i = 0; i < N; i++) m[i] *= u[i];
    }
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
      sel.name !== undefined;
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

  const seenIds = new Set<string>();
  for (const L of layers) {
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
      if (e instanceof LostError) lost.push({ id: L.id, why: e.message });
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
    notes,
    ms: performance.now() - t0,
  };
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
