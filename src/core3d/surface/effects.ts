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
  /** ribs, weave, knurl: relief depth, mm (default 0.4); 0: value only. */
  depth_mm?: number;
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
  const relief = p.type === "ribs" || p.type === "weave" || p.type === "knurl";
  const height = relief ? new Float32Array(N) : null;
  const ang = ((p.angle ?? 0) * Math.PI) / 180;
  const W = (p.width_mm ?? 4) / 1000,
    G = (p.gap_mm ?? 4) / 1000;
  const P = (p.scale_mm ?? (camo ? 25 : 2)) / 1000;
  const seed = p.seed ?? 1;
  const nC = camo ? (p.colours?.length ?? 2) + 1 : 0;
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
