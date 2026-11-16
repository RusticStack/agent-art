// Surface effects drawn from the geometry and the baked masks, each a layer of the stack:
// - edge lines: a lighter line along convex edges and a darker one in concave edges and round
//   recess rims, crisp, its width in millimetres (measured on the surface, so it holds across
//   charts of any texel density);
// - wear: edge scuffs, dust in recesses, soft smudges on large faces, each off unless asked,
//   bounded by a cap on the value change so it cannot turn into grime;
// - patterns: stripes, chevrons, camouflage patches, ribs, weave and knurl, computed from the
//   surface point (continuous across chart borders within a face) and aligned to a stated edge.
// Each function returns, per texel, a coverage and a colour (worked out against the colour under
// the layer) and, for relief, a height in metres.

import type { RegionMesh } from "../kernel/mesh/types.ts";
import type { Bake } from "./bake.ts";
import type { Topology } from "./topology.ts";

type V3 = [number, number, number];

/** One line kind: width on each face from the edge (mm), strength 0..1, or a stated colour. */
export interface EdgeLine {
  width_mm?: number;
  strength?: number;
  /** "#rrggbb": the line's own colour instead of the material lightened or darkened. */
  colour?: string;
}

export interface EdgesSpec {
  /** Folds sharper than this are edges, degrees (default 25): a curve's own facets stay unlined. */
  angle?: number;
  /** The light line on convex edges (default width 0.45 mm, strength 0.35); false: none. */
  convex?: EdgeLine | false;
  /** The dark line in concave edges (default width 0.5 mm, strength 0.45); false: none. */
  concave?: EdgeLine | false;
  /** Convex rims of recesses and holes take the dark line (default true). */
  rims?: boolean;
  /** Other settings by body, region, face or material (later entries win). */
  by?: EdgeOverride[];
}

export interface EdgeOverride {
  body?: string | string[];
  region?: string | string[];
  face?: string | string[];
  /** A material assignment's id or material name. */
  material?: string;
  convex?: EdgeLine | false;
  concave?: EdgeLine | false;
}

export const EDGE_DEFAULTS = {
  angle: 25,
  convex: { width_mm: 0.45, strength: 0.35 },
  concave: { width_mm: 0.5, strength: 0.45 },
};

/** Resolved line settings per region: width (m, 0 = none), strength, stated colour. */
export interface RegionLines {
  cw: Float32Array;
  cs: Float32Array;
  cc: (number[] | null)[];
  kw: Float32Array;
  ks: Float32Array;
  kc: (number[] | null)[];
}

/** Feature edges: segments (6 numbers), sign (1 convex, -1 concave, 2 recess rim), the two triangles. */
export interface FeatureEdges {
  segs: Float64Array;
  sign: Int8Array;
  tris: Int32Array;
  count: number;
}

/** Edges whose fold is sharper than `angle` degrees; a convex edge next to a closed-in face is a rim. */
export function featureEdges(
  m: RegionMesh,
  topo: Topology,
  angle: number,
  rims: boolean,
  regionOcc: Float32Array | null,
): FeatureEdges {
  const lim = (angle * Math.PI) / 180;
  const T = m.triangles.length / 3;
  const segs: number[] = [];
  const sign: number[] = [];
  const tris: number[] = [];
  const P = m.positions,
    tr = m.triangles;
  for (let t = 0; t < T; t++)
    for (let k = 0; k < 3; k++) {
      const q = topo.nb[t * 3 + k];
      if (q < 0 || q < t) continue;
      const a = topo.dihedral[t * 3 + k];
      if (Math.abs(a) < lim) continue;
      const i0 = tr[t * 3 + k] * 3,
        i1 = tr[t * 3 + ((k + 1) % 3)] * 3;
      segs.push(P[i0], P[i0 + 1], P[i0 + 2], P[i1], P[i1 + 1], P[i1 + 2]);
      let s = a > 0 ? 1 : -1;
      if (s > 0 && rims && regionOcc) {
        const oa = regionOcc[m.region[t]],
          ob = regionOcc[m.region[q]];
        if (Math.min(oa, ob) < 0.55 && Math.abs(oa - ob) > 0.2) s = 2;
      }
      sign.push(s);
      tris.push(t, q);
    }
  return {
    segs: Float64Array.from(segs),
    sign: Int8Array.from(sign),
    tris: Int32Array.from(tris),
    count: sign.length,
  };
}

/** Mean baked occlusion per region (1 when not baked). */
export function regionOcclusion(m: RegionMesh, b: Bake): Float32Array {
  const R = m.regions.length;
  const sum = new Float64Array(R),
    n = new Float64Array(R);
  if (b.occlusion.length)
    for (let i = 0; i < b.face.length; i++)
      if (b.covered[i] && b.face[i] >= 0) {
        sum[b.face[i]] += b.occlusion[i];
        n[b.face[i]]++;
      }
  const out = new Float32Array(R);
  for (let r = 0; r < R; r++) out[r] = n[r] ? sum[r] / n[r] : 1;
  return out;
}

/**
 * Per texel the distance (m) to the nearest edge of each kind on the texel's own face side
 * (the edge's triangle facing as the texel does), up to `reach`; Infinity beyond.
 */
export function edgeDistances(
  b: Bake,
  topo: Topology,
  fe: FeatureEdges,
  reach: number,
  want: (i: number) => boolean,
): { convex: Float32Array; concave: Float32Array; rim: Float32Array } {
  const N = b.size * b.size;
  const convex = new Float32Array(N).fill(Infinity);
  const concave = new Float32Array(N).fill(Infinity);
  const rim = new Float32Array(N).fill(Infinity);
  if (!fe.count || !(reach > 0)) return { convex, concave, rim };
  const cell = reach;
  const grid = new Map<number, number[]>();
  const key = (i: number, j: number, k: number) =>
    ((i * 73856093) ^ (j * 19349663) ^ (k * 83492791)) | 0;
  const S = fe.segs;
  for (let e = 0; e < fe.count; e++) {
    const o = e * 6;
    const L = Math.hypot(
      S[o + 3] - S[o],
      S[o + 4] - S[o + 1],
      S[o + 5] - S[o + 2],
    );
    const steps = Math.max(1, Math.ceil(L / (cell * 0.5)));
    let last = NaN;
    for (let s = 0; s <= steps; s++) {
      const f = s / steps;
      const k = key(
        Math.floor((S[o] + (S[o + 3] - S[o]) * f) / cell),
        Math.floor((S[o + 1] + (S[o + 4] - S[o + 1]) * f) / cell),
        Math.floor((S[o + 2] + (S[o + 5] - S[o + 2]) * f) / cell),
      );
      if (k === last) continue;
      last = k;
      let l = grid.get(k);
      if (!l) grid.set(k, (l = []));
      if (l[l.length - 1] !== e) l.push(e);
    }
  }
  const nrm = topo.normal;
  const seen = new Int32Array(fe.count).fill(-1);
  for (let i = 0; i < N; i++) {
    if (b.face[i] < 0 || !want(i)) continue;
    const x = b.position[i * 3],
      y = b.position[i * 3 + 1],
      z = b.position[i * 3 + 2];
    const nx = b.normal[i * 3],
      ny = b.normal[i * 3 + 1],
      nz = b.normal[i * 3 + 2];
    const ci = Math.floor(x / cell),
      cj = Math.floor(y / cell),
      ck = Math.floor(z / cell);
    let bc = Infinity,
      bk = Infinity,
      br = Infinity;
    for (let di = -1; di <= 1; di++)
      for (let dj = -1; dj <= 1; dj++)
        for (let dk = -1; dk <= 1; dk++) {
          const l = grid.get(key(ci + di, cj + dj, ck + dk));
          if (!l) continue;
          for (const e of l) {
            if (seen[e] === i) continue;
            seen[e] = i;
            // the texel lies on one of the edge's two faces (it faces as that triangle does)
            const ta = fe.tris[e * 2],
              tb = fe.tris[e * 2 + 1];
            const da =
              nx * nrm[ta * 3] + ny * nrm[ta * 3 + 1] + nz * nrm[ta * 3 + 2];
            const db =
              nx * nrm[tb * 3] + ny * nrm[tb * 3 + 1] + nz * nrm[tb * 3 + 2];
            if (da < 0.8 && db < 0.8) continue;
            const o = e * 6;
            const ex = S[o + 3] - S[o],
              ey = S[o + 4] - S[o + 1],
              ez = S[o + 5] - S[o + 2];
            const L2 = ex * ex + ey * ey + ez * ez;
            let f =
              L2 > 0
                ? ((x - S[o]) * ex +
                    (y - S[o + 1]) * ey +
                    (z - S[o + 2]) * ez) /
                  L2
                : 0;
            f = f < 0 ? 0 : f > 1 ? 1 : f;
            const d = Math.hypot(
              x - S[o] - ex * f,
              y - S[o + 1] - ey * f,
              z - S[o + 2] - ez * f,
            );
            const s = fe.sign[e];
            if (s === 1) {
              if (d < bc) bc = d;
            } else if (s === -1) {
              if (d < bk) bk = d;
            } else if (d < br) br = d;
          }
        }
    if (bc <= reach) convex[i] = bc;
    if (bk <= reach) concave[i] = bk;
    if (br <= reach) rim[i] = br;
  }
  return { convex, concave, rim };
}

/** Total length (m) of the edges of each kind that touch the chosen regions. */
export function edgeLengths(
  m: RegionMesh,
  fe: FeatureEdges,
  inRegion: (r: number) => boolean,
): {
  convex: number;
  concave: number;
  rim: number;
  n: [number, number, number];
} {
  const out = {
    convex: 0,
    concave: 0,
    rim: 0,
    n: [0, 0, 0] as [number, number, number],
  };
  const S = fe.segs;
  for (let e = 0; e < fe.count; e++) {
    const ta = fe.tris[e * 2],
      tb = fe.tris[e * 2 + 1];
    if (!inRegion(m.region[ta]) && !inRegion(m.region[tb])) continue;
    const o = e * 6;
    const L = Math.hypot(
      S[o + 3] - S[o],
      S[o + 4] - S[o + 1],
      S[o + 5] - S[o + 2],
    );
    const s = fe.sign[e];
    if (s === 1) {
      out.convex += L;
      out.n[0]++;
    } else if (s === -1) {
      out.concave += L;
      out.n[1]++;
    } else {
      out.rim += L;
      out.n[2]++;
    }
  }
  return out;
}

/** Crisp coverage of a band of half width `w` (m) at distance `d`, antialiased over one texel. */
export const band = (d: number, w: number, texel: number) =>
  d === Infinity || w <= 0
    ? 0
    : Math.min(1, Math.max(0, (w - d) / texel + 0.5));

/**
 * The edge lines over the colour under them: cover and colour per texel, the light line on convex
 * edges (the colour lightened by its strength), the dark line in concave edges and rims.
 */
export function edgeLines(
  b: Bake,
  dist: { convex: Float32Array; concave: Float32Array; rim: Float32Array },
  lines: RegionLines,
  under: Uint8ClampedArray,
  texel: number,
  allow: Float32Array,
): { cover: Float32Array; rgb: Float32Array; texels: number } {
  const N = b.size * b.size;
  const cover = new Float32Array(N);
  const rgb = new Float32Array(N * 3);
  let texels = 0;
  for (let i = 0; i < N; i++) {
    const r = b.face[i];
    if (r < 0 || !(allow[i] > 0)) continue;
    const a = band(dist.convex[i], lines.cw[r], texel);
    const k = Math.max(
      band(dist.concave[i], lines.kw[r], texel),
      band(dist.rim[i], lines.kw[r], texel),
    );
    if (!(a > 0) && !(k > 0)) continue;
    const dark = k >= a;
    const c = dark ? lines.kc[r] : lines.cc[r];
    const s = dark ? lines.ks[r] : lines.cs[r];
    for (let q = 0; q < 3; q++) {
      const u = under[i * 4 + q];
      rgb[i * 3 + q] = c ? c[q] : dark ? u * (1 - s) : u + (255 - u) * s;
    }
    cover[i] = Math.max(a, k) * allow[i];
    if (cover[i] > 0.004) texels++;
  }
  return { cover, rgb, texels };
}

// ---------------------------------------------------------------- noise

/** Value noise in 3D, smooth, -1..1, deterministic by seed. */
export function noise3(x: number, y: number, z: number, seed: number): number {
  const xi = Math.floor(x),
    yi = Math.floor(y),
    zi = Math.floor(z);
  const fx = x - xi,
    fy = y - yi,
    fz = z - zi;
  const s = (t: number) => t * t * (3 - 2 * t);
  const u = s(fx),
    v = s(fy),
    w = s(fz);
  const h = (i: number, j: number, k: number) => {
    let n =
      (i * 374761393 + j * 668265263 + k * 1274126177 + seed * 974634271) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    n ^= n >>> 16;
    return ((n >>> 0) / 4294967295) * 2 - 1;
  };
  const l = (a: number, b2: number, t: number) => a + (b2 - a) * t;
  return l(
    l(
      l(h(xi, yi, zi), h(xi + 1, yi, zi), u),
      l(h(xi, yi + 1, zi), h(xi + 1, yi + 1, zi), u),
      v,
    ),
    l(
      l(h(xi, yi, zi + 1), h(xi + 1, yi, zi + 1), u),
      l(h(xi, yi + 1, zi + 1), h(xi + 1, yi + 1, zi + 1), u),
      v,
    ),
    w,
  );
}

/** Three octaves of `noise3`, about -1..1. */
export function fbm3(x: number, y: number, z: number, seed: number): number {
  return (
    (noise3(x, y, z, seed) +
      0.5 * noise3(x * 2.03, y * 2.03, z * 2.03, seed + 17) +
      0.25 * noise3(x * 4.01, y * 4.01, z * 4.01, seed + 31)) /
    1.2
  );
}

// ---------------------------------------------------------------- wear

export interface WearSpec {
  /** 0..1 (default 0.3): how much of the cap is used. */
  strength?: number;
  /** The most any channel may change at strength 1, share of full range (default 0.18, at most 0.35). */
  cap?: number;
  seed?: number;
  /** A broken lighter line on exposed convex edges. */
  scuffs?: boolean | { width_mm?: number; scale_mm?: number };
  /** Darkening in recesses (by the baked occlusion). */
  dust?: boolean | { scale_mm?: number };
  /** Soft darker and lighter patches on large faces. */
  smudges?: boolean | { scale_mm?: number };
}

export const WEAR_CAP_MAX = 0.35;

/**
 * Wear over the colour under it, bounded: no channel moves more than cap x strength x 255.
 * Returns the new colour where it changed (cover 1) and the largest change it made.
 */
export function wear(
  b: Bake,
  spec: WearSpec,
  convexDist: Float32Array | null,
  under: Uint8ClampedArray,
  allow: Float32Array,
  texel: number,
): {
  cover: Float32Array;
  rgb: Float32Array;
  texels: number;
  maxChange: number;
  parts: string[];
} {
  const N = b.size * b.size;
  const st = Math.min(1, Math.max(0, spec.strength ?? 0.3));
  const cap = Math.min(WEAR_CAP_MAX, Math.max(0, spec.cap ?? 0.18));
  const lim = cap * st * 255;
  const seed = spec.seed ?? 1;
  const opt = <T extends object>(v: boolean | T | undefined): T | null =>
    v ? (typeof v === "object" ? v : ({} as T)) : null;
  const sc = opt(spec.scuffs),
    du = opt(spec.dust),
    sm = opt(spec.smudges);
  const parts: string[] = [];
  if (sc) parts.push("scuffs");
  if (du) parts.push("dust");
  if (sm) parts.push("smudges");
  const cover = new Float32Array(N);
  const rgb = new Float32Array(N * 3);
  let texels = 0,
    maxChange = 0;
  const scW = ((sc?.width_mm ?? 1.2) / 1000) as number;
  const scS = ((sc?.scale_mm ?? 3) / 1000) as number;
  const duS = ((du?.scale_mm ?? 12) / 1000) as number;
  const smS = ((sm?.scale_mm ?? 60) / 1000) as number;
  const occ = b.occlusion;
  for (let i = 0; i < N; i++) {
    if (b.face[i] < 0 || !(allow[i] > 0)) continue;
    const x = b.position[i * 3],
      y = b.position[i * 3 + 1],
      z = b.position[i * 3 + 2];
    const open = occ.length ? occ[i] : 1;
    let d = 0; // signed change in value, share of lim
    if (sc && convexDist) {
      const e = band(convexDist[i], scW, texel);
      if (e > 0) {
        // broken along the edge, more where the edge is exposed (open to the sky round it)
        const n = noise3(x / scS, y / scS, z / scS, seed);
        const broken = Math.min(1, Math.max(0, (n - 0.1) * 3));
        d += e * broken * Math.min(1, open * 1.2);
      }
    }
    if (du && occ.length) {
      const closed = Math.min(1, Math.max(0, (0.85 - open) / 0.45));
      if (closed > 0) {
        const n = 0.6 + 0.4 * noise3(x / duS, y / duS, z / duS, seed + 5);
        d -= closed * n;
      }
    }
    if (sm) {
      const n = fbm3(x / smS, y / smS, z / smS, seed + 11);
      // patches, not a speckle: only the stronger parts of the field
      const p = Math.sign(n) * Math.max(0, Math.abs(n) - 0.15) * 1.6;
      const far = convexDist ? (convexDist[i] === Infinity ? 1 : 0.5) : 1;
      d += p * 0.6 * far;
    }
    if (d === 0) continue;
    d = Math.max(-1, Math.min(1, d));
    const ch = d * lim * allow[i];
    for (let q = 0; q < 3; q++)
      rgb[i * 3 + q] = Math.min(255, Math.max(0, under[i * 4 + q] + ch));
    cover[i] = 1;
    if (Math.abs(ch) > 0.5) texels++;
    maxChange = Math.max(maxChange, Math.abs(ch));
  }
  return { cover, rgb, texels, maxChange, parts };
}

// ---------------------------------------------------------------- patterns

export const PATTERNS = [
  "stripes",
  "chevrons",
  "camo",
  "ribs",
  "weave",
  "knurl",
  "bark",
] as const;
export type PatternType = (typeof PATTERNS)[number];

export interface PatternSpec {
  type: PatternType;
  /** The direction the pattern runs along: the edge two selections share, or a vector (default x). */
  along?: { between?: [object, object]; direction?: V3 };
  /** Degrees, turned about each face's normal from `along` (default 0). */
  angle?: number;
  /** stripes, chevrons: stripe width and gap, mm (default 4 and 4). */
  width_mm?: number;
  gap_mm?: number;
  /** camo: patch size, mm (default 25); ribs, weave, knurl: pitch, mm (default 2). */
  scale_mm?: number;
  /** The second colour (stripes, chevrons: the gap, default none; ribs, weave, knurl: the grooves, default the colour darkened). */
  colour2?: string;
  /** camo: the patch colours over the layer's colour. */
  colours?: string[];
  seed?: number;
  /** ribs, weave, knurl, bark: relief depth, mm (default 0.4); 0: value only. */
  depth_mm?: number;
  /**
   * Where the pattern's coordinates come from. "face" (default): the direction laid onto each face.
   * "body": along the body and round it, from the texel's own position, so the pattern runs on
   * across facets and chart seams and follows a flare (u round the body, v along it: ribs become
   * furrows along it). "radial": rings round the axis through `origin` (u out from it, v round it:
   * ribs become annual rings on a cut face).
   */
  frame?: "face" | "body" | "radial";
  /** body, radial: the axis (default [0, 1, 0]) and a point on it (default [0, 0, 0]). */
  axis?: V3;
  origin?: V3;
  /**
   * body: centre lines instead of one axis (a trunk and its roots): each texel follows the nearest.
   * A line may be `{ path, radius, flange }` (what a branches body hands out as its frame lines,
   * `craft.frames.<body>`): bark then runs round each branch at its own radius, down each flange
   * along its crest, and blends where they meet.
   */
  paths?: (V3[] | FrameLine)[];
  /** body: the radius the round pitch is measured at, metres (default the texels' mean distance). */
  radius?: number;
  /** bark: furrow length over spacing (default 6). */
  stretch?: number;
}

/** A centre line for a body-frame pattern, with its radius and an optional flange on it. */
export interface FrameLine {
  name?: string;
  path: V3[];
  /** Metres, one per path point or one number (the round pitch is measured at it). */
  radius?: number | number[];
  /** A wall standing on the line, its crest falling from `top` (world height) to the line at `reach` metres along it. */
  flange?: {
    top: number;
    reach: number;
    sweep: number;
    from?: number;
    y0?: number;
  };
}

/** The pattern frame: direction and origin (the edge's start when aligned to an edge). */
export interface PatternFrame {
  dir: V3;
  origin: V3;
}

const fr = (v: number) => v - Math.floor(v);

/**
 * A pattern per texel: coverage of the colour (stripes, chevrons), a patch index (camo) or a
 * height 0..1 (ribs, weave, knurl). Coordinates come from the surface point in a frame of the
 * texel's face (the direction laid onto the face, its cross in the face), so the pattern runs on
 * across chart borders within a face.
 */
export function patternField(
  b: Bake,
  p: PatternSpec,
  f: PatternFrame,
  allow: Float32Array,
  texel: number,
): {
  value: Float32Array;
  index: Uint8Array | null;
  height: Float32Array | null;
} {
  const N = b.size * b.size;
  const value = new Float32Array(N);
  const camo = p.type === "camo";
  const index = camo ? new Uint8Array(N) : null;
  const relief =
    p.type === "ribs" ||
    p.type === "weave" ||
    p.type === "knurl" ||
    p.type === "bark";
  const height = relief ? new Float32Array(N) : null;
  const ang = ((p.angle ?? 0) * Math.PI) / 180;
  const W = (p.width_mm ?? 4) / 1000,
    G = (p.gap_mm ?? 4) / 1000;
  const P = (p.scale_mm ?? (camo ? 25 : 2)) / 1000;
  const seed = p.seed ?? 1;
  const nC = camo ? (p.colours?.length ?? 2) + 1 : 0;
  // bark along centre lines: its own field (round each line at its radius, blended at joints)
  if (p.type === "bark" && p.frame !== "radial" && p.paths?.length) {
    barkField(b, p, allow, P, value, height!);
    return { value, index, height };
  }
  // a body or radial frame: coordinates from each texel's position, the same across faces
  const bf =
    p.frame === "body" || p.frame === "radial" || p.type === "bark"
      ? bodyCoords(b, p, f, allow, P)
      : null;
  for (let i = 0; i < N; i++) {
    if (b.face[i] < 0 || !(allow[i] > 0)) continue;
    const x = b.position[i * 3] - f.origin[0],
      y = b.position[i * 3 + 1] - f.origin[1],
      z = b.position[i * 3 + 2] - f.origin[2];
    if (camo) {
      // flat patches: the field cut into bands, one colour each; a second field breaks them up
      const s = P * 2.2;
      const n =
        fbm3(x / s, y / s, z / s, seed) * 0.8 +
        0.2 * noise3(x / (s * 0.35), y / (s * 0.35), z / (s * 0.35), seed + 3);
      const t = Math.min(
        nC - 1,
        Math.max(0, Math.floor(((n + 0.55) / 1.1) * nC)),
      );
      index![i] = t;
      value[i] = 1;
      continue;
    }
    if (bf && p.type === "bark") {
      // plates between long furrows: the zero lines of a stretched noise are the furrows
      const st = p.stretch ?? 6;
      const g = Math.abs(
        fbm3(bf.x[i] / P, bf.y[i] / P, bf.s[i] / (P * st), seed),
      );
      const plate =
        0.12 *
        noise3(bf.x[i] / (P * 0.4), bf.y[i] / (P * 0.4), bf.s[i] / P, seed + 7);
      const t = Math.min(1, Math.max(0, g / 0.2));
      const hb = Math.min(1, Math.max(0, t * t * (3 - 2 * t) * (0.88 + plate)));
      height![i] = hb;
      value[i] = hb;
      continue;
    }
    if (bf && p.frame !== "face") {
      const u = bf.u[i] * Math.cos(ang) + bf.v[i] * Math.sin(ang),
        v = -bf.u[i] * Math.sin(ang) + bf.v[i] * Math.cos(ang);
      const r = patternAt(p.type, u, v, W, G, P, texel);
      if (height) height[i] = r;
      value[i] = r;
      continue;
    }
    const nx = b.normal[i * 3],
      ny = b.normal[i * 3 + 1],
      nz = b.normal[i * 3 + 2];
    // the direction laid onto this face, turned by the angle about the normal
    const dn = f.dir[0] * nx + f.dir[1] * ny + f.dir[2] * nz;
    let ux = f.dir[0] - nx * dn,
      uy = f.dir[1] - ny * dn,
      uz = f.dir[2] - nz * dn;
    let L = Math.hypot(ux, uy, uz);
    if (L < 0.35 && p.type !== "weave" && p.type !== "knurl") {
      // a face looking along the direction (a rod's end for ribs round it): the pattern does not run there
      if (height) height[i] = 1;
      value[i] = height ? 1 : 0;
      continue;
    }
    if (L < 1e-6) {
      // the face looks along the direction: any axis in the face
      ux = Math.abs(nx) < 0.9 ? 0 : 1;
      uy = Math.abs(nx) < 0.9 ? -nz : 0;
      uz = Math.abs(nx) < 0.9 ? ny : 0;
      L = Math.hypot(ux, uy, uz) || 1;
    }
    ux /= L;
    uy /= L;
    uz /= L;
    const vx = ny * uz - nz * uy,
      vy = nz * ux - nx * uz,
      vz = nx * uy - ny * ux;
    const u0 = x * ux + y * uy + z * uz,
      v0 = x * vx + y * vy + z * vz;
    const u = u0 * Math.cos(ang) + v0 * Math.sin(ang),
      v = -u0 * Math.sin(ang) + v0 * Math.cos(ang);
    if (p.type === "stripes" || p.type === "chevrons") {
      const s = p.type === "chevrons" ? u + Math.abs(v) : u;
      const t = fr(s / (W + G)) * (W + G); // position in the period, m
      // antialiased: distance to the stripe's edges in texels
      const inS = Math.min(t, W - t);
      value[i] =
        t < W
          ? Math.min(1, 0.5 + inS / texel)
          : Math.max(0, 0.5 - Math.min(t - W, W + G - t) / texel);
      continue;
    }
    let h: number;
    if (p.type === "ribs") {
      // rounded ribs across the direction: flat tops, round grooves
      const t = fr(u / P);
      h = Math.min(1, 1.6 * (0.5 - 0.5 * Math.cos(2 * Math.PI * t)));
    } else if (p.type === "weave") {
      // threads over and under: each cell a ridge along u or v, alternating
      const cu = Math.floor(u / P),
        cv = Math.floor(v / P);
      const tu = fr(u / P),
        tv = fr(v / P);
      h = (cu + cv) % 2 === 0 ? Math.sin(Math.PI * tv) : Math.sin(Math.PI * tu);
      h = 0.15 + 0.85 * h;
    } else {
      // knurl: pyramids between two crossing groove sets
      const a = fr((u + v) / P),
        c = fr((u - v) / P);
      h = Math.min(1, 2 * Math.min(Math.min(a, 1 - a), Math.min(c, 1 - c)) * 2);
    }
    height![i] = h;
    value[i] = h;
  }
  return { value, index, height };
}

/** One pattern's value at (u, v) metres: stripe coverage, or relief height 0..1 (ribs, weave, knurl). */
function patternAt(
  type: PatternType,
  u: number,
  v: number,
  W: number,
  G: number,
  P: number,
  texel: number,
): number {
  if (type === "stripes" || type === "chevrons") {
    const s = type === "chevrons" ? u + Math.abs(v) : u;
    const t = fr(s / (W + G)) * (W + G);
    const inS = Math.min(t, W - t);
    return t < W
      ? Math.min(1, 0.5 + inS / texel)
      : Math.max(0, 0.5 - Math.min(t - W, W + G - t) / texel);
  }
  if (type === "ribs") {
    const t = fr(u / P);
    return Math.min(1, 1.6 * (0.5 - 0.5 * Math.cos(2 * Math.PI * t)));
  }
  if (type === "weave") {
    const cu = Math.floor(u / P),
      cv = Math.floor(v / P);
    const h =
      (cu + cv) % 2 === 0
        ? Math.sin(Math.PI * fr(v / P))
        : Math.sin(Math.PI * fr(u / P));
    return 0.15 + 0.85 * h;
  }
  const a = fr((u + v) / P),
    c = fr((u - v) / P);
  return Math.min(1, 2 * Math.min(Math.min(a, 1 - a), Math.min(c, 1 - c)) * 2);
}

type BV = [number, number, number];
const bsub = (a: BV, b: BV): BV => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const bdot = (a: BV, b: BV) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const bcross = (a: BV, b: BV): BV => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const bunit = (a: BV): BV => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 1e-15 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};

/**
 * Bark height 0..1: long plates between furrows that run along the body. `a` is the position
 * across the furrows in pitches (round a branch: its angle times a whole furrow count, so no seam);
 * X, Y, Z (pitches; Z along the furrows) drive the wander, so furrows wave, merge and split as
 * they run. The walls slope (colour darkens gradually into a furrow); plates are broken by short
 * cracks across.
 */
export function barkHeight(
  a: number,
  X: number,
  Y: number,
  Z: number,
  stretch: number,
  seed: number,
): number {
  const warp =
    0.55 * fbm3(X * 0.5, Y * 0.5, Z * 0.7, seed + 3) +
    0.18 * noise3(X * 1.3, Y * 1.3, Z * 2.2, seed + 4);
  const f = a + warp;
  const e = Math.abs(f - Math.round(f)) * 2; // 0 in a furrow, 1 mid-plate
  const w = 0.5 + 0.18 * noise3(X * 0.9, Y * 0.9, Z * 1.6, seed + 5);
  const t = Math.min(1, e / w);
  const plate = Math.pow(t * t * (3 - 2 * t), 0.75);
  const c = Math.abs(
    noise3(X * 0.9 + f * 2.1, Y * 0.9, (Z * stretch) / 1.4, seed + 11),
  );
  // short cracks across, on some plates only (a crack across every plate reads as a band)
  const some =
    Math.max(0, noise3(X * 0.6, Y * 0.6, Z * 1.3, seed + 12) - 0.15) * 2.5;
  const crack =
    (1 - Math.min(1, c / 0.05)) * Math.min(1, e * 1.6) * Math.min(1, some);
  const top = 0.86 + 0.14 * noise3(X * 2.4, Y * 2.4, Z * 1.8, seed + 7);
  return Math.max(0, Math.min(1, plate * top * (1 - 0.4 * crack)));
}
/**
 * The bark field along stated centre lines: each texel takes the coordinates of every line near
 * it (round a branch at the branch's radius: a whole furrow count round it, no seam; or up a
 * flange's wall and along its crest), and the heights blend by the distance to each surface, so
 * no band shows where a root or a flange meets the trunk.
 */
function barkField(
  b: Bake,
  p: PatternSpec,
  allow: Float32Array,
  P: number,
  value: Float32Array,
  height: Float32Array,
): void {
  const N = b.size * b.size;
  const st = p.stretch ?? 6;
  const seed = p.seed ?? 1;
  const W = Math.max(0.25, 1.2 * P);
  interface Run {
    a: BV;
    d: BV;
    L: number;
    U: BV;
    V: BV;
    s0: number;
    ra: number;
    rb: number;
  }
  const lines = p.paths!.map((l) => {
    const fl: FrameLine = Array.isArray(l) ? { path: l as V3[] } : l;
    const pts = fl.path as BV[];
    const R = Array.isArray(fl.radius)
      ? fl.radius
      : pts.map(() => (fl.radius as number | undefined) ?? p.radius ?? 1);
    const runs: Run[] = [];
    let U: BV | null = null;
    let s0 = 0;
    for (let j = 0; j + 1 < pts.length; j++) {
      const dv = bsub(pts[j + 1], pts[j]);
      const L = Math.hypot(...dv);
      if (L < 1e-9) continue;
      const d: BV = [dv[0] / L, dv[1] / L, dv[2] / L];
      if (!U) {
        U =
          Math.abs(d[1]) >= 0.9
            ? bunit([1 - d[0] * d[0], -d[0] * d[1], -d[0] * d[2]])
            : bunit(bcross([0, 1, 0], d));
      } else {
        const k = bdot(U, d);
        U = bunit([U[0] - d[0] * k, U[1] - d[1] * k, U[2] - d[2] * k]);
      }
      runs.push({
        a: pts[j],
        d,
        L,
        U,
        V: bcross(d, U),
        s0,
        ra: R[j] ?? 1,
        rb: R[j + 1] ?? 1,
      });
      s0 += L;
    }
    const pad = Math.max(...R) * 2 + (fl.flange ? fl.flange.top : 0) + 3;
    const lo = [0, 1, 2].map((k) => Math.min(...pts.map((q) => q[k])) - pad);
    const hi = [0, 1, 2].map((k) => Math.max(...pts.map((q) => q[k])) + pad);
    const y0 = pts[0][1];
    return { runs, flange: fl.flange, lo, hi, y0 };
  });
  const cd = new Float64Array(lines.length * 2);
  const ch = new Float64Array(lines.length * 2);
  for (let i = 0; i < N; i++) {
    if (b.face[i] < 0 || !(allow[i] > 0)) continue;
    const q: BV = [
      b.position[i * 3],
      b.position[i * 3 + 1],
      b.position[i * 3 + 2],
    ];
    let dmin = Infinity;
    let nc = 0;
    for (const ln of lines) {
      if (
        q[0] < ln.lo[0] ||
        q[1] < ln.lo[1] ||
        q[2] < ln.lo[2] ||
        q[0] > ln.hi[0] ||
        q[1] > ln.hi[1] ||
        q[2] > ln.hi[2]
      )
        continue;
      // round the line
      let best = Infinity,
        bx = 0,
        by = 0,
        bs = 0,
        br = 1;
      for (const r of ln.runs) {
        const w0 = bsub(q, r.a);
        const hh = Math.min(r.L, Math.max(0, bdot(w0, r.d)));
        const w: BV = [
          w0[0] - r.d[0] * hh,
          w0[1] - r.d[1] * hh,
          w0[2] - r.d[2] * hh,
        ];
        const dd = Math.hypot(...w);
        const rad = r.ra + ((r.rb - r.ra) * hh) / r.L;
        if (dd - rad < best) {
          best = dd - rad;
          bx = bdot(w, r.U);
          by = bdot(w, r.V);
          bs = r.s0 + hh;
          br = rad;
        }
      }
      if (best < Infinity) {
        const th = Math.atan2(by, bx);
        // a whole number of pitches round the branch at its radius
        // (the two whole counts either side blended, so a tapering branch shows no band where
        // the count steps)
        const nf = Math.max(3, (2 * Math.PI * br) / P);
        const n0 = Math.floor(nf);
        const fr = nf - n0;
        const at = (n: number) => {
          const k = n / (2 * Math.PI);
          return barkHeight(
            (th / (2 * Math.PI)) * n,
            Math.cos(th) * k * 0.6,
            Math.sin(th) * k * 0.6,
            bs / (P * st),
            st,
            seed + n,
          );
        };
        const s = fr * fr * (3 - 2 * fr);
        cd[nc] = best;
        ch[nc] =
          s < 0.02
            ? at(n0)
            : s > 0.98
              ? at(n0 + 1)
              : at(n0) * (1 - s) + at(n0 + 1) * s;
        nc++;
        dmin = Math.min(dmin, best);
      }
      if (ln.flange) {
        // up the flange's wall: across = height share under its crest, along = its run
        const F = ln.flange;
        let fb = Infinity,
          ft = 0,
          fs = 0,
          fy = 0;
        for (const r of ln.runs) {
          const hx = r.d[0] * r.L,
            hz = r.d[2] * r.L;
          const L2 = Math.hypot(hx, hz);
          if (L2 < 1e-9) continue;
          const qx = q[0] - r.a[0],
            qz = q[2] - r.a[2];
          const hu = (qx * hx + qz * hz) / (L2 * L2);
          const hc = Math.min(1, Math.max(0, hu));
          const ta = (qx * hz - qz * hx) / L2;
          const o = Math.max(0, -hu, hu - 1) * L2;
          const kk = Math.hypot(ta, o);
          if (kk < fb) {
            fb = kk;
            ft = ta;
            fs = r.s0 + hc * r.L;
            fy = r.a[1] + r.d[1] * hc * r.L;
          }
        }
        const y0 = F.y0 ?? ln.y0;
        const f = Math.max(0, 1 - Math.max(0, fs - (F.from ?? 0)) / F.reach);
        const H = (F.top - y0) * Math.pow(f, F.sweep);
        const hgt = q[1] - fy;
        if (H > 0.05 && hgt > -0.2) {
          const share = Math.min(1.2, Math.max(0, hgt / H));
          const dWall = Math.max(Math.abs(ft) - 0.25, hgt - H, 0);
          const Href = Math.max(0.5, (F.top - y0) * 0.5);
          cd[nc] = dWall;
          ch[nc] = barkHeight(
            (share * Href) / P,
            ft / P,
            (share * Href * 0.6) / P,
            fs / (P * st),
            st,
            seed + 1,
          );
          nc++;
          dmin = Math.min(dmin, dWall);
        }
      }
    }
    if (!nc) continue;
    let ws = 0,
      hs = 0;
    for (let c = 0; c < nc; c++) {
      const x = (cd[c] - dmin) / W;
      if (x > 2) continue;
      const w = Math.exp(-x * x * 2);
      ws += w;
      hs += w * ch[c];
    }
    const h = hs / ws;
    height[i] = h;
    value[i] = h;
  }
}

/**
 * Body coordinates per texel from its position: `s` along the nearest centre line (one axis, or
 * the nearest of `paths`), `x`, `y` across it (metres), and the pattern's (u, v): body: u round
 * the body (the angle times a radius chosen so a whole number of pitches goes round: no seam),
 * v along it; radial: u out from the axis, v round it.
 */
function bodyCoords(
  b: Bake,
  p: PatternSpec,
  f: PatternFrame,
  allow: Float32Array,
  P: number,
): {
  u: Float32Array;
  v: Float32Array;
  x: Float32Array;
  y: Float32Array;
  s: Float32Array;
} {
  const N = b.size * b.size;
  const out = {
    u: new Float32Array(N),
    v: new Float32Array(N),
    x: new Float32Array(N),
    y: new Float32Array(N),
    s: new Float32Array(N),
  };
  // the centre lines as runs with frames carried along without twist
  const lines: BV[][] =
    p.paths && p.paths.length
      ? p.paths.map((l) => (Array.isArray(l) ? l : l.path) as BV[])
      : (() => {
          const a = bunit((p.axis ?? (p.frame ? [0, 1, 0] : f.dir)) as BV);
          const o = (p.origin ?? (p.frame ? [0, 0, 0] : f.origin)) as BV;
          return [
            [
              [o[0] - a[0] * 1e4, o[1] - a[1] * 1e4, o[2] - a[2] * 1e4],
              [o[0] + a[0] * 1e4, o[1] + a[1] * 1e4, o[2] + a[2] * 1e4],
            ] as BV[],
          ];
        })();
  const runs: {
    a: BV;
    d: BV;
    L: number;
    U: BV;
    V: BV;
    s0: number;
    line: number;
  }[] = [];
  lines.forEach((pts, li) => {
    let U: BV | null = null;
    let s0 = p.paths ? 0 : -1e4;
    for (let j = 0; j + 1 < pts.length; j++) {
      const dv = bsub(pts[j + 1], pts[j]);
      const L = Math.hypot(...dv);
      if (L < 1e-9) continue;
      const d: BV = [dv[0] / L, dv[1] / L, dv[2] / L];
      if (!U) {
        const ref: BV = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
        U = bunit(bcross(ref, d));
      } else {
        const k = bdot(U, d);
        U = bunit([U[0] - d[0] * k, U[1] - d[1] * k, U[2] - d[2] * k]);
      }
      runs.push({ a: pts[j], d, L, U, V: bcross(d, U), s0, line: li });
      s0 += L;
    }
  });
  const rho = new Float32Array(N);
  const th = new Float32Array(N);
  const which = new Int32Array(N);
  const sum = new Float64Array(lines.length),
    cnt = new Float64Array(lines.length);
  for (let i = 0; i < N; i++) {
    if (b.face[i] < 0 || !(allow[i] > 0)) continue;
    const q: BV = [
      b.position[i * 3],
      b.position[i * 3 + 1],
      b.position[i * 3 + 2],
    ];
    let best = Infinity;
    for (const r of runs) {
      const w0 = bsub(q, r.a);
      const h = Math.min(r.L, Math.max(0, bdot(w0, r.d)));
      const w: BV = [
        w0[0] - r.d[0] * h,
        w0[1] - r.d[1] * h,
        w0[2] - r.d[2] * h,
      ];
      const dd = Math.hypot(...w);
      if (dd < best) {
        best = dd;
        const x = bdot(w, r.U),
          y = bdot(w, r.V);
        out.x[i] = x;
        out.y[i] = y;
        out.s[i] = r.s0 + h;
        rho[i] = dd;
        th[i] = Math.atan2(y, x);
        which[i] = r.line;
      }
    }
    sum[which[i]] += rho[i];
    cnt[which[i]]++;
  }
  // the round pitch: a whole number of pitches round each line at its radius
  const R = lines.map((_, li) => p.radius ?? (cnt[li] ? sum[li] / cnt[li] : 1));
  const k = R.map((r) => {
    const n = Math.max(1, Math.round((2 * Math.PI * r) / P));
    return (n * P) / (2 * Math.PI);
  });
  for (let i = 0; i < N; i++) {
    if (b.face[i] < 0 || !(allow[i] > 0)) continue;
    if (p.frame === "radial") {
      out.u[i] = rho[i];
      out.v[i] = th[i] * k[which[i]];
    } else {
      out.u[i] = th[i] * k[which[i]];
      out.v[i] = out.s[i];
    }
  }
  return out;
}
