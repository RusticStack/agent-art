// Relief to a normal map: the flattened height (raised and engraved lettering, ribs, weave,
// knurl; metres per texel) turned into a tangent-space normal map at a stated edge width, so the
// slope is a real one (depth in mm over the edge in mm) and does not depend on the screen.
//
// The height is first softened over the edge width inside each chart (two box passes, so a step
// becomes a ramp about `edge_mm` wide), then its texel gradient becomes a surface gradient through
// each triangle's own UV axes (dP/du, dP/dv), and the tilted normal is written in glTF's tangent
// space: X along +u, Y up the image (toward -v, the OpenGL convention glTF uses), Z the face's
// normal. A glTF viewer that builds MikkTSpace tangents, and the studio's derivative tangents with
// normalScale (1, -1), read it the same way on our flat facets.

import type { RegionMesh } from "../kernel/mesh/types.ts";
import type { Bake } from "./bake.ts";
import type { UVLayout } from "./unwrap.ts";

export interface ReliefNormal {
  /** RGBA8 tangent-space normal map (glTF normalTexture: X +u, Y toward -v, Z out), 128,128,255 where flat. */
  normal: Uint8ClampedArray;
  /** The edge width the slopes are drawn over, mm (at least one texel). */
  edge_mm: number;
  /** The deepest relief, mm (highest minus lowest). */
  depth_mm: number;
  /** The steepest slope in the map, degrees. */
  steepest: number;
  text: string;
}

export const RELIEF_EDGE_MM = 0.3;

/**
 * Per triangle: dP/du and dP/dv in metres per texel and the inverse of their Gram matrix (9
 * numbers: Pu, Pv, a, b, c); all 0 for a triangle with no area in UV.
 */
export function uvAxes(
  mesh: RegionMesh,
  layout: UVLayout,
  S = layout.size,
): Float64Array {
  const P = mesh.positions,
    T = mesh.triangles,
    uv = layout.uv;
  const nt = T.length / 3;
  const axes = new Float64Array(nt * 9);
  for (let t = 0; t < nt; t++) {
    const a = T[t * 3],
      bb = T[t * 3 + 1],
      c = T[t * 3 + 2];
    const e1 = [0, 1, 2].map((k) => P[bb * 3 + k] - P[a * 3 + k]);
    const e2 = [0, 1, 2].map((k) => P[c * 3 + k] - P[a * 3 + k]);
    const du1 = (uv[t * 6 + 2] - uv[t * 6]) * S,
      dv1 = (uv[t * 6 + 3] - uv[t * 6 + 1]) * S;
    const du2 = (uv[t * 6 + 4] - uv[t * 6]) * S,
      dv2 = (uv[t * 6 + 5] - uv[t * 6 + 1]) * S;
    const det = du1 * dv2 - du2 * dv1;
    if (!(Math.abs(det) > 1e-12)) continue;
    const pu = [0, 1, 2].map((k) => (e1[k] * dv2 - e2[k] * dv1) / det);
    const pv = [0, 1, 2].map((k) => (e2[k] * du1 - e1[k] * du2) / det);
    const g11 = pu[0] ** 2 + pu[1] ** 2 + pu[2] ** 2,
      g12 = pu[0] * pv[0] + pu[1] * pv[1] + pu[2] * pv[2],
      g22 = pv[0] ** 2 + pv[1] ** 2 + pv[2] ** 2;
    const gd = g11 * g22 - g12 * g12;
    if (!(gd > 0)) continue;
    axes.set([...pu, ...pv, g22 / gd, -g12 / gd, g11 / gd], t * 9);
  }
  return axes;
}

/**
 * The glTF tangent frame at a texel: tangent along +u, bitangent toward -v (up the image), both
 * at right angles to the normal `n`. `A` is the triangle's `uvAxes` entry; null without one.
 */
export function tangentFrame(
  A: ArrayLike<number>,
  n: ArrayLike<number>,
): { tg: number[]; bt: number[] } | null {
  const pn = A[0] * n[0] + A[1] * n[1] + A[2] * n[2];
  const tg = [0, 1, 2].map((k) => A[k] - pn * n[k]);
  const tl = Math.hypot(tg[0], tg[1], tg[2]);
  if (!(tl > 0)) return null;
  for (let k = 0; k < 3; k++) tg[k] /= tl;
  let bt = [
    n[1] * tg[2] - n[2] * tg[1],
    n[2] * tg[0] - n[0] * tg[2],
    n[0] * tg[1] - n[1] * tg[0],
  ];
  if (bt[0] * A[3] + bt[1] * A[4] + bt[2] * A[5] > 0) bt = bt.map((v) => -v);
  return { tg, bt };
}

export function reliefNormal(
  mesh: RegionMesh,
  layout: UVLayout,
  b: Bake,
  height: Float32Array,
  edge_mm = RELIEF_EDGE_MM,
): ReliefNormal {
  if (!(edge_mm > 0 && edge_mm <= 20))
    throw new Error(
      `relief: edge_mm ${edge_mm} must be above 0 and at most 20`,
    );
  const S = b.size,
    N = S * S;
  const texel_mm = 1000 / layout.density;
  const edge = Math.max(edge_mm, texel_mm);
  // the chart of each texel (-1 outside), so softening and differences stay inside a chart
  const chart = new Int32Array(N).fill(-1);
  for (let i = 0; i < N; i++)
    if (b.filled[i] && b.tri[i] >= 0) chart[i] = layout.chartOf[b.tri[i]];
  // two box passes of radius r: a step becomes a ramp about 2r + 1 texels wide
  const r = Math.max(0, Math.round((edge / texel_mm - 1) / 2));
  let h: Float32Array = height;
  if (r > 0) {
    h = Float32Array.from(height);
    const tmp = new Float32Array(N);
    const pass = (src: Float32Array, dst: Float32Array, dx: number) => {
      for (let i = 0; i < N; i++) {
        const c = chart[i];
        if (c < 0) {
          dst[i] = src[i];
          continue;
        }
        const x = i % S,
          y = (i - x) / S;
        let s = 0,
          n = 0;
        for (let k = -r; k <= r; k++) {
          const xx = dx ? x + k : x,
            yy = dx ? y : y + k;
          if (xx < 0 || yy < 0 || xx >= S || yy >= S) continue;
          const j = yy * S + xx;
          if (chart[j] !== c) continue;
          s += src[j];
          n++;
        }
        dst[i] = s / n;
      }
    };
    for (let p = 0; p < 2; p++) {
      pass(h, tmp, 1);
      pass(tmp, h, 0);
    }
  }
  const axes = uvAxes(mesh, layout, S);
  const out = new Uint8ClampedArray(N * 4);
  let steep = 0,
    lo = Infinity,
    hi = -Infinity;
  for (let i = 0; i < N; i++) {
    out[i * 4] = 128;
    out[i * 4 + 1] = 128;
    out[i * 4 + 2] = 255;
    out[i * 4 + 3] = 255;
    const c = chart[i];
    if (c < 0) continue;
    if (b.covered[i]) {
      if (height[i] < lo) lo = height[i];
      if (height[i] > hi) hi = height[i];
    }
    const x = i % S,
      y = (i - x) / S;
    const diff = (j0: number, j1: number, ok0: boolean, ok1: boolean) => {
      const a = ok0 && chart[j0] === c,
        bb = ok1 && chart[j1] === c;
      if (a && bb) return (h[j1] - h[j0]) / 2;
      if (bb) return h[j1] - h[i];
      if (a) return h[i] - h[j0];
      return 0;
    };
    const gu = diff(i - 1, i + 1, x > 0, x < S - 1);
    const gv = diff(i - S, i + S, y > 0, y < S - 1);
    if (gu === 0 && gv === 0) continue;
    const t = b.tri[i];
    const A = axes.subarray(t * 9, t * 9 + 9);
    if (A[6] === 0 && A[8] === 0) continue;
    const al = A[6] * gu + A[7] * gv,
      be = A[7] * gu + A[8] * gv;
    const n = [b.normal[i * 3], b.normal[i * 3 + 1], b.normal[i * 3 + 2]];
    // the surface gradient of the height, and the tilted normal
    const grad = [0, 1, 2].map((k) => al * A[k] + be * A[3 + k]);
    const gn = grad[0] * n[0] + grad[1] * n[1] + grad[2] * n[2];
    for (let k = 0; k < 3; k++) grad[k] -= gn * n[k];
    const gl = Math.hypot(grad[0], grad[1], grad[2]);
    if (gl > steep) steep = gl;
    const m = [0, 1, 2].map((k) => n[k] - grad[k]);
    const ml = Math.hypot(m[0], m[1], m[2]);
    const fr = tangentFrame(A, n);
    if (!fr) continue;
    const { tg, bt } = fr;
    const tx = (m[0] * tg[0] + m[1] * tg[1] + m[2] * tg[2]) / ml,
      ty = (m[0] * bt[0] + m[1] * bt[1] + m[2] * bt[2]) / ml,
      tz = (m[0] * n[0] + m[1] * n[1] + m[2] * n[2]) / ml;
    out[i * 4] = Math.round((tx * 0.5 + 0.5) * 255);
    out[i * 4 + 1] = Math.round((ty * 0.5 + 0.5) * 255);
    out[i * 4 + 2] = Math.round((tz * 0.5 + 0.5) * 255);
  }
  const depth_mm = hi > lo ? (hi - lo) * 1000 : 0;
  const steepest = (Math.atan(steep) * 180) / Math.PI;
  const f = (v: number) => +v.toFixed(2);
  return {
    normal: out,
    edge_mm: f(edge),
    depth_mm: f(depth_mm),
    steepest: +steepest.toFixed(1),
    text: `relief as a normal map: depth up to ${f(depth_mm)} mm, edges ${f(edge)} mm wide${edge > edge_mm ? ` (one texel; ${edge_mm} mm asked)` : ""}, steepest ${steepest.toFixed(0)} degrees; glTF tangent space (X +u, Y toward -v, Z out) in Flattened.normal`,
  };
}
