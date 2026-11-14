// What every soft-body operation yields: a region mesh plus the names a later step needs
// (named lines such as chines and seams, landmarks) and the measured facts for the reply.
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";
import type { SkinSpec } from "./skin.ts";
import type { PlateSpec } from "./plate.ts";
import type { FacetsSpec } from "./facets.ts";
import type { BandsSpec } from "./band.ts";
import type { RecessesSpec } from "./recess.ts";
import type { DrawnLine } from "./drawn.ts";

/** A named line on the body, as points in metres (kept as hard edges in the mesh too). */
export interface NamedLine {
  /** `<op>:chine.top_left`, `<op>:seam.<a>.<b>`, `<op>:rim.nose`, `<op>:join.<a>.<b>`, `<op>:crease.<name>`. */
  name: string;
  kind: "chine" | "rim" | "seam" | "join" | "crease";
  points: Vec3[];
}

export interface Landmark {
  name: string;
  at: Vec3;
  region?: string;
}

/** Per vertex surface coordinates of a skin: `s` metres along the spine, `p` 0..1 round the section. */
export interface SkinParam {
  s: Float64Array;
  p: Float64Array;
}

/**
 * How a body was built, for faceting from its own structure. A skin keeps its spec and the dense
 * positions it was built with (a sculpt moves the mesh, not these); a join keeps its parts.
 */
export type SoftStructure =
  | { kind: "skin"; op: string; spec: SkinSpec; dense: Float64Array }
  /** A plate: its faces are flat polygons already, faceting keeps them. */
  | { kind: "plate"; op: string; spec: PlateSpec }
  /** A facet body: its faces are the stated facets, faceting keeps them. */
  | { kind: "facets"; op: string; spec: FacetsSpec }
  /** A body with steps: its pieces between the steps, stitched at the steps (steps.ts). */
  | {
      kind: "stepped";
      op: string;
      parts: SoftBody[];
      steps: { at: number; name: string }[];
    }
  /** Bands or recesses laid on a body (band.ts, recess.ts): faceting facets the body, then lays them again. */
  | {
      kind: "detail";
      op: string;
      base: SoftBody;
      detail: { band?: BandsSpec; recess?: RecessesSpec };
    }
  | {
      kind: "join";
      op: string;
      parts: {
        name: string;
        body: SoftBody;
        mirror?: boolean;
        subtract?: boolean;
      }[];
    };

export interface SoftBody {
  mesh: RegionMesh;
  lines: NamedLine[];
  landmarks: Landmark[];
  /** Skins only (until a later step changes the vertex count). */
  param?: SkinParam;
  /** Reply lines, most important first. */
  report: string[];
  /** Skins and joins: what structured faceting rebuilds from. */
  structure?: SoftStructure;
  /** Lines drawn on the panels, not built (statements with `as: "drawn"`). */
  drawn?: DrawnLine[];
}
