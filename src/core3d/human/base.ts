// The two base bodies (female 1.66 m, male 1.78 m): frozen meshes on one shared faceted topology,
// derived once from the open human-maker base mesh (hm08, CC0 1.0) and shipped as asset
// documents in `data/`. Female and male have the same connectivity hash, regions, landmarks and
// morphs (jaw_open, brow_up, smile); only the vertex positions differ.
// Carried per vertex: `source_bone` (4 indices into `baseBones()`) and `source_weight` (4
// weights summing to 1), the source skeleton's skin weights read at each corner, for the rig.
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import type { AssetDoc, JsonObject } from "../doc/types.ts";
import { fixedFromJSON } from "../soft/fixed/json.ts";
import type { FixedMesh } from "../soft/fixed/mesh.ts";

export type Sex = "female" | "male";
export const SEXES: readonly Sex[] = ["female", "male"];

const file = (name: string) =>
  fileURLToPath(new URL(`./data/${name}`, import.meta.url));

/** The base document of one sex (a fresh copy each call). */
export function baseDoc(sex: Sex): AssetDoc {
  if (!SEXES.includes(sex))
    throw new Error(`no base body "${String(sex)}": use "female" or "male"`);
  return JSON.parse(
    fs.readFileSync(file(`base-${sex}.json`), "utf8"),
  ) as AssetDoc;
}

/** The frozen base body of one sex. */
export function loadBase(sex: Sex): FixedMesh {
  return fixedFromJSON(baseDoc(sex).frozen as JsonObject);
}

/** Source bone names, in the order `source_bone` indexes them. */
export function baseBones(): string[] {
  return JSON.parse(fs.readFileSync(file("bones.json"), "utf8")) as string[];
}

/** One line per base: what it is, for replies and help. */
export function baseFacts(f: FixedMesh, sex: Sex): string {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 1; i < f.positions.length; i += 3) {
    lo = Math.min(lo, f.positions[i]);
    hi = Math.max(hi, f.positions[i]);
  }
  return `base ${sex} ${f.hash}: ${(hi - lo).toFixed(3)} m tall, ${f.positions.length / 3} vertices, ${f.triangles.length / 3} triangles, ${f.regions.length} regions, ${f.landmarks.length} landmarks, morphs ${f.morphs.map((m) => m.name).join(", ")}.`;
}
