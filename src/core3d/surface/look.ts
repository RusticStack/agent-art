// The textured model for the look service: the mesh with its UVs and flattened maps, drawn by the
// studio's textured mode (flat facets under the studio light).

import { encodePNG } from "../../base/png.js";
import { fromRegionMesh } from "../look/mesh.ts";
import type { Mesh } from "../look/mesh.ts";
import type { RegionMesh } from "../kernel/mesh/types.ts";
import type { Flattened } from "./layers.ts";
import type { UVLayout } from "./unwrap.ts";

export function texturedMesh(
  m: RegionMesh,
  layout: UVLayout,
  maps: Flattened,
): Mesh {
  const S = maps.size;
  return {
    ...fromRegionMesh(m, "clay"),
    texture: {
      uv: layout.uv,
      baseColor: encodePNG(S, S, maps.baseColor),
      metallicRoughness: encodePNG(S, S, maps.metallicRoughness),
      emissive: maps.emissive.some((v, i) => i % 4 !== 3 && v > 0)
        ? encodePNG(S, S, maps.emissive)
        : undefined,
    },
  };
}
