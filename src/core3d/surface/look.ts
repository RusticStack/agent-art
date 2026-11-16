// The textured model for the look service: the mesh with its UVs and flattened maps, drawn by the
// studio's textured mode (flat facets under the studio light, metal and gloss reflecting the
// studio's own environment). Regions whose material is glass are drawn see-through. A sheet can
// show another base colour than the exported one (the guides over it) and the baked occlusion at a
// stated strength.

import { encodePNG } from "../../base/png.js";
import { fromRegionMesh } from "../look/mesh.ts";
import type { Mesh } from "../look/mesh.ts";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import type { Flattened } from "./layers.ts";
import type { UVLayout } from "./unwrap.ts";

export interface TexturedOptions {
  /** The base colour to show (default the maps' own): `SurfaceResult.sheetColor` shows the guides. */
  baseColor?: Uint8ClampedArray;
  /** Strength 0 to 1 of the baked occlusion on the indirect light (default 0). */
  occlusion?: number;
  /** The studio environment for reflections (default true). */
  environment?: boolean;
  /**
   * The stated shading the maps were baked in (`SurfaceResult.shading`): the sheet shades with its
   * corner normals and reads the normal map in its tangents. Default: flat facets, as before.
   */
  shading?: { normals: Float32Array; tangents?: Float32Array };
}

export function texturedMesh(
  m: RegionMesh,
  layout: UVLayout,
  maps: Flattened,
  opts: TexturedOptions = {},
): Mesh {
  const S = maps.size;
  const ao = opts.occlusion ?? 0;
  if (!(ao >= 0 && ao <= 1))
    throw new Error(`textured: occlusion strength ${ao} must be 0 to 1`);
  const regionMaterials: Record<string, string> = {};
  maps.materialOfRegion.forEach((k, r) => {
    if (k >= 0 && maps.materials[k].material.glass)
      regionMaterials[m.regions[r].name] = "glass";
  });
  const sh = opts.shading;
  if (sh && sh.normals.length !== (m.triangles.length / 3) * 9)
    throw new Error(
      `textured: shading normals hold ${sh.normals.length / 9} triangles, the mesh ${m.triangles.length / 3}; pass the SurfaceResult.shading of this mesh`,
    );
  return {
    ...fromRegionMesh(m, "clay"),
    regionMaterials,
    ...(sh ? { normals: sh.normals } : {}),
    texture: {
      ...(sh?.tangents ? { tangents: sh.tangents } : {}),
      uv: layout.uv,
      baseColor: encodePNG(S, S, opts.baseColor ?? maps.baseColor),
      metallicRoughness: encodePNG(S, S, maps.metallicRoughness),
      emissive: maps.emissive.some((v, i) => i % 4 !== 3 && v > 0)
        ? encodePNG(S, S, maps.emissive)
        : undefined,
      occlusion: ao,
      environment: opts.environment,
      ...heightMap(maps),
      // the relief as drawn and exported: the normal map at its real slope (not a screen bump)
      normal: maps.normal ? encodePNG(S, S, maps.normal) : undefined,
    },
  };
}

/** The relief (metres per texel) as an 8-bit grey PNG over its range, for the look's bump. */
function heightMap(maps: Flattened): {
  height?: Uint8Array;
  heightRange?: number;
} {
  const h = maps.height;
  if (!h) return {};
  let lo = Infinity,
    hi = -Infinity;
  for (let i = 0; i < h.length; i++) {
    if (h[i] < lo) lo = h[i];
    if (h[i] > hi) hi = h[i];
  }
  if (!(hi - lo > 1e-7)) return {};
  const S = maps.size;
  const px = new Uint8ClampedArray(S * S * 4);
  for (let i = 0; i < S * S; i++) {
    const v = Math.round(((h[i] - lo) / (hi - lo)) * 255);
    px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = v;
    px[i * 4 + 3] = 255;
  }
  return { height: encodePNG(S, S, px), heightRange: hi - lo };
}
