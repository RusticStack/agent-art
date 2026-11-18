// P7.13 facts (development time): triangles, tips, spikes, plane size per style on both bases.
// Usage: node facts.ts [names]
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { buildHair } from "../../../../../src/core3d/human/hair/build.ts";
import {
  HAIR_STYLES,
  BEARDS,
} from "../../../../../src/core3d/human/hair/styles.ts";
import { loadMesh } from "../../../../../src/core3d/backends/mesh.ts";
import { crossings } from "../../../../../src/core3d/rig/measure.ts";

const lib = await loadMesh();
const ALL = { ...HAIR_STYLES, ...BEARDS };
const names = process.argv[2] ? process.argv[2].split(",") : Object.keys(ALL);
const sexes = (process.env.SEX ?? "female,male").split(",") as (
  "female" | "male"
)[];
for (const sex of sexes) {
  const f = loadBase(sex);
  for (const n of names) {
    const h = await buildHair(ALL[n], f, { lib });
    const x = h.facts;
    console.log(
      `${sex} ${n}: ${x.triangles} tris ${x.closed ? "closed" : "OPEN"} pieces ${x.pieces} tips ${x.tips}${ALL[n].tips !== undefined ? `/${ALL[n].tips}` : ""} spikes ${x.spikes} cross ${x.crossings ?? crossings(h.positions, h.triangles).count} inside ${x.inside_cm3} cm3 planes ${x.plane_mm} mm ${x.inBudget ? "" : "OUT OF BUDGET"} ${h.ms} ms`,
    );
  }
}
