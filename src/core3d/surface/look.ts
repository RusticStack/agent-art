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
  return {
    ...fromRegionMesh(m, "clay"),
    regionMaterials,
    texture: {
      uv: layout.uv,
      baseColor: encodePNG(S, S, opts.baseColor ?? maps.baseColor),
      metallicRoughness: encodePNG(S, S, maps.metallicRoughness),
      emissive: maps.emissive.some((v, i) => i % 4 !== 3 && v > 0)
        ? encodePNG(S, S, maps.emissive)
        : undefined,
      occlusion: ao,
      environment: opts.environment,
    },
  };
}
