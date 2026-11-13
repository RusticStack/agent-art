// What every soft-body operation yields: a region mesh plus the names a later step needs
// (named lines such as chines and seams, landmarks) and the measured facts for the reply.
import type { RegionMesh, Vec3 } from "../kernel/mesh/types.ts";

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

export interface SoftBody {
  mesh: RegionMesh;
  lines: NamedLine[];
  landmarks: Landmark[];
  /** Skins only (until a later step changes the vertex count). */
  param?: SkinParam;
  /** Reply lines, most important first. */
  report: string[];
}
