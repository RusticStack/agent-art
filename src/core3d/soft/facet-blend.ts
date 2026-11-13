// Seeded faceting of blends and other soft meshes: preparation from the form.
import type { SeededOptions } from "../kernel/mesh/seeded.ts";
import type { FacetBodyOptions } from "./join.ts";
import type { SoftBody } from "./types.ts";

export function blendLines(
  body: SoftBody,
  opts: FacetBodyOptions,
): { options?: Partial<SeededOptions>; report?: string[] } {
  void body;
  void opts;
  return {};
}
