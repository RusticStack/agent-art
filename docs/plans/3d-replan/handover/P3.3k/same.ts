// P3.3k (not product code): builds one craft document and writes its mesh (positions, triangles,
// regions) to <out.json>, then, given an earlier such file, says where the two differ. Used to show
// that existing rails documents build to the same mesh after the P3.3k changes.
// Run: node docs/plans/3d-replan/handover/P3.3k/same.ts <doc> <views.json> <traces.json> <craft.json> <out.json> [before.json]
import fs from "node:fs";
import { loadRefs } from "../P3.3a/build.ts";
import {
  buildCraft,
  type CraftSpec,
} from "../../../../../src/core3d/soft/craft.ts";
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";

const [docFile, viewsFile, tracesFile, craftFile, outFile, beforeFile] =
  process.argv.slice(2);
const { refs, origin_px } = loadRefs(docFile, viewsFile, tracesFile);
const spec = JSON.parse(fs.readFileSync(craftFile, "utf8")) as CraftSpec;
const k = await MeshKernel.load();
const r = buildCraft("craft", { origin_px, ...spec }, { refs, kernel: k });
const m = r.mesh;
const now = {
  positions: Array.from(m.positions),
  triangles: Array.from(m.triangles),
  regions: Array.from(m.region).map((x) => m.regions[x].name),
};
fs.writeFileSync(outFile, JSON.stringify(now));
console.log(
  `${now.triangles.length / 3} triangles, ${now.positions.length / 3} vertices, valid ${m.check?.ok}`,
);
if (beforeFile) {
  const b = JSON.parse(fs.readFileSync(beforeFile, "utf8")) as typeof now;
  const same =
    b.triangles.length === now.triangles.length &&
    b.positions.length === now.positions.length &&
    b.positions.every((v, i) => Math.abs(v - now.positions[i]) < 1e-9) &&
    b.triangles.every((v, i) => v === now.triangles[i]) &&
    b.regions.every((v, i) => v === now.regions[i]);
  console.log(same ? "the same mesh as before" : "DIFFERS from before");
  if (!same) {
    // per region: triangle counts before and now
    const count = (x: string[]) => {
      const c = new Map<string, number>();
      for (const n of x) c.set(n, (c.get(n) ?? 0) + 1);
      return c;
    };
    const cb = count(b.regions);
    const cn = count(now.regions);
    for (const n of new Set([...cb.keys(), ...cn.keys()]))
      if (cb.get(n) !== cn.get(n))
        console.log(`  ${n}: ${cb.get(n) ?? 0} -> ${cn.get(n) ?? 0} triangles`);
  }
}
