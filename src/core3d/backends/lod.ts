// A level-of-detail copy of a surfaced asset: the same maps on fewer triangles. The mesh is split
// where its UVs differ (one vertex per position and UV), reduced by the mesh library's quadric
// edge collapse (meshoptimizer, through backends/mesh.ts) to a stated share or count, and written
// back with the same UVs, so the full asset's maps still fit. Chart borders are seams: both sides
// collapse together, so the UVs stay continuous; open borders (a leaf's edge) keep their outline.
// The reply states the triangles before and after and the error reached (metres).
import type { MeshLib } from "./mesh.ts";
import type { GlbInput } from "./gltf.ts";
import type { RegionMesh } from "../kernel/mesh/types.ts";

export interface LodOptions {
  /** Share of the triangles to keep, 0.02 to 1 (default 0.5). */
  ratio?: number;
  /** Or a triangle count. */
  triangles?: number;
  /** Largest move allowed, a share of the asset's size (default 0.02). */
  error?: number;
  /**
   * Texels a side of the copy's own maps (a power of two under the full maps' size): the maps are
   * box-filtered down, so the far copy's file is small. Default: the full maps, as before.
   */
  mapSize?: number;
}

/** RGBA8 maps box-filtered from 
 to m texels a side (m divides n). */
function shrink(
  src: Uint8ClampedArray,
  n: number,
  m: number,
  normal = false,
): Uint8ClampedArray {
  const f = n / m;
  const out = new Uint8ClampedArray(m * m * 4);
  for (let y = 0; y < m; y++)
    for (let x = 0; x < m; x++) {
      const s = [0, 0, 0, 0];
      for (let j = 0; j < f; j++)
        for (let i = 0; i < f; i++) {
          const k = ((y * f + j) * n + x * f + i) * 4;
          for (let c = 0; c < 4; c++) s[c] += src[k + c];
        }
      const o = (y * m + x) * 4;
      for (let c = 0; c < 4; c++) out[o + c] = s[c] / (f * f);
      if (normal) {
        // the averaged normal set back to unit length
        const v = [0, 1, 2].map((c) => out[o + c] / 127.5 - 1);
        const l = Math.hypot(v[0], v[1], v[2]) || 1;
        for (let c = 0; c < 3; c++)
          out[o + c] = Math.round((v[c] / l + 1) * 127.5);
      }
    }
  return out;
}

function shrinkF(src: Float32Array, n: number, m: number): Float32Array {
  const f = n / m;
  const out = new Float32Array(m * m);
  for (let y = 0; y < m; y++)
    for (let x = 0; x < m; x++) {
      let s = 0;
      for (let j = 0; j < f; j++)
        for (let i = 0; i < f; i++) s += src[(y * f + j) * n + x * f + i];
      out[y * m + x] = s / (f * f);
    }
  return out;
}

export function lodCopy(
  lib: MeshLib,
  input: GlbInput,
  o: LodOptions = {},
): { input: GlbInput; words: string } {
  const m = input.mesh;
  const L = input.layout;
  const T = m.triangles.length / 3;
  const ratio = o.ratio ?? 0.5;
  if (o.triangles === undefined && !(ratio >= 0.02 && ratio <= 1))
    throw new Error(
      `lod: ratio ${ratio} must be 0.02 to 1 (share of the triangles kept), e.g. { ratio: 0.4 }`,
    );
  const target = Math.max(4, Math.round(o.triangles ?? T * ratio));
  // one vertex per position and UV
  const key = new Map<string, number>();
  const pos: number[] = [];
  const uv: number[] = [];
  const chartOfV: number[] = [];
  const regionOfV: number[] = [];
  const tri = new Uint32Array(T * 3);
  for (let t = 0; t < T; t++)
    for (let k = 0; k < 3; k++) {
      const v = m.triangles[t * 3 + k];
      const u0 = L.uv[(t * 3 + k) * 2],
        v0 = L.uv[(t * 3 + k) * 2 + 1];
      const kk = `${v}|${Math.fround(u0)}|${Math.fround(v0)}`;
      let id = key.get(kk);
      if (id === undefined) {
        id = pos.length / 3;
        key.set(kk, id);
        pos.push(
          m.positions[v * 3],
          m.positions[v * 3 + 1],
          m.positions[v * 3 + 2],
        );
        uv.push(u0, v0);
        chartOfV.push(L.chartOf[t]);
        regionOfV.push(m.region[t]);
      }
      tri[t * 3 + k] = id;
    }
  const P = Float64Array.from(pos);
  const r = lib.simplifyLocked(
    P,
    tri,
    target,
    o.error ?? 0.02,
    new Uint8Array(P.length / 3),
    {},
  );
  const nT = r.triangles.length / 3;
  const newUV = new Float32Array(nT * 6);
  const chartOf = new Uint32Array(nT);
  const region = new Uint32Array(nT);
  for (let t = 0; t < nT; t++) {
    for (let k = 0; k < 3; k++) {
      const v = r.triangles[t * 3 + k];
      newUV[(t * 3 + k) * 2] = uv[v * 2];
      newUV[(t * 3 + k) * 2 + 1] = uv[v * 2 + 1];
    }
    chartOf[t] = chartOfV[r.triangles[t * 3]];
    region[t] = regionOfV[r.triangles[t * 3]];
  }
  const mesh: RegionMesh = {
    positions: P,
    triangles: r.triangles,
    region,
    regions: m.regions,
    hardEdges: new Uint32Array(0),
  };
  // the box diagonal, for the error in metres
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], P[i + k]);
      hi[k] = Math.max(hi[k], P[i + k]);
    }
  const diag = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  const { shading: _s, morphs: _m, ...rest } = input;
  let maps = input.maps;
  let mapWords = "the same maps and UVs";
  const n0 = input.maps.size;
  if (o.mapSize !== undefined) {
    const m0 = o.mapSize;
    if (!(
      m0 >= 16 &&
      m0 <= n0 &&
      Number.isInteger(n0 / m0) &&
      ((n0 / m0) & (n0 / m0 - 1)) === 0
    ))
      throw new Error(
        `lod: mapSize ${m0} must be the full maps' ${n0} divided by a power of two (e.g. ${Math.max(16, n0 / 4)})`,
      );
    if (m0 < n0) {
      maps = {
        ...input.maps,
        size: m0,
        baseColor: shrink(input.maps.baseColor, n0, m0),
        metallicRoughness: shrink(input.maps.metallicRoughness, n0, m0),
        emissive: shrink(input.maps.emissive, n0, m0),
        normal: input.maps.normal
          ? shrink(input.maps.normal, n0, m0, true)
          : null,
        height: input.maps.height ? shrinkF(input.maps.height, n0, m0) : null,
        ...(input.maps.sheetOverlay
          ? { sheetOverlay: shrink(input.maps.sheetOverlay, n0, m0) }
          : {}),
      };
      mapWords = `its own maps at ${m0} x ${m0} texels (box-filtered from ${n0}), the same UVs`;
    }
  }
  return {
    input: {
      ...rest,
      maps,
      mesh,
      layout: { ...L, uv: newUV, chartOf },
    },
    words: `lod: ${T} to ${nT} triangles (${Math.round((100 * nT) / T)} %, asked ${target}), largest move about ${Math.round(r.error * diag * 1000) / 1000} m; ${mapWords} (chart borders collapse together); flat facet normals`,
  };
}
