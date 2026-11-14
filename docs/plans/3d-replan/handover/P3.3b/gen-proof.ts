// P3.3b generated proof (not product code): the generated craft's outlines traced by hand (uneven
// points, 1.5 px of noise), faired, built with designed pod sections, beside the craft built on the
// clean outlines and the truth. Per build: numbers per view against the true outlines and per
// body, triangles per body, flat faces of the whole build, and an 8-view sheet.
// Run: node docs/plans/3d-replan/handover/P3.3b/gen-proof.ts <out>
import fs from "node:fs";
import path from "node:path";
import {
  craftReferences,
  wholeCraft,
} from "../../../../../test/3d/soft/viewcraft.ts";
import { handTracedRefs } from "../../../../../test/3d/ref/noisytrace.ts";
import { fairOf } from "../../../../../src/core3d/ref/fairop.ts";
import type { References } from "../../../../../src/core3d/ref/refset.ts";
import { buildCraft } from "../../../../../src/core3d/soft/craft.ts";
import { flatFaces } from "../../../../../src/core3d/soft/fvloft.ts";
import { outlineNumbers } from "../../../../../src/core3d/compare/outlines.ts";
import { MeshKernel } from "../../../../../src/core3d/kernel/mesh/index.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import type { RegionMesh } from "../../../../../src/core3d/kernel/mesh/types.ts";

const out = process.argv[2];
fs.mkdirSync(out, { recursive: true });
const set = craftReferences(path.join(out, "refs"), { origin: true, v3: true });
const truth = set.refs;
const traced = handTracedRefs(truth, 7);
const faired: References = { ...traced, outlines: [...traced.outlines] };
const fairLines: string[] = [];
for (const o of traced.outlines.filter(
  (x) => x.closed && x.name !== "silhouette",
)) {
  const r = fairOf(faired, o.name, {}, o.picture);
  faired.outlines.push(r.outline);
  fairLines.push(r.lines[0]);
}
const kernel = await MeshKernel.load();
const hull = {
  plan: "top_hull",
  profile: "left_hull",
  section: { family: "spine" },
};
const podTraced = {
  plan: "top_pod",
  profile: "left_pod",
  centre: "own",
  section: { front: "front_pod", rear: "back_pod" },
};
const podDesigned = {
  plan: "top_pod",
  profile: "left_pod",
  centre: "own",
  section: {
    family: "designed",
    keys: [
      { at: "front", ref: "front_pod" },
      { at: "rear", ref: "back_pod" },
    ],
  },
};
const craft = (pod: Record<string, unknown>, fair: boolean) => ({
  bodies: [
    {
      name: "hull",
      kind: "from_views" as const,
      spec: hull,
      outlines: ["top_hull", "left_hull"],
    },
    {
      name: "pod",
      kind: "from_views" as const,
      mirror: true,
      spec: pod,
      outlines: ["top_pod", "left_pod", "front_pod"],
    },
  ],
  join: true,
  fair,
});
const runs: {
  name: string;
  refs: References;
  spec: ReturnType<typeof craft>;
}[] = [
  { name: "clean", refs: truth, spec: craft(podTraced, false) },
  { name: "traced", refs: traced, spec: craft(podTraced, false) },
  { name: "faired", refs: faired, spec: craft(podDesigned, true) },
];
const lines: string[] = ["fair outlines:", ...fairLines];
const studio = new Studio();
const sheet = async (m: RegionMesh, file: string) =>
  fs.writeFileSync(
    path.join(out, file),
    (
      await studio.sheet(fromRegionMesh(m, "clay"), {
        edges: "feature",
        light: { key: "upper_front_left", ratio: 4 },
      } as never)
    ).png,
  );
await sheet(wholeCraft(set.parts), "truth-8views.png");
for (const r of runs) {
  const t0 = Date.now();
  const c = buildCraft(r.name, r.spec as never, { refs: r.refs, kernel });
  lines.push(
    `== ${r.name} (${((Date.now() - t0) / 1000).toFixed(1)} s): ${c.report[0]}`,
  );
  const g = outlineNumbers(
    c.mesh,
    truth,
    ["top", "left", "front", "back"].map((v) => ({
      outline: "silhouette",
      picture: `pic_${v}`,
    })),
  ).gaps;
  for (const x of g)
    lines.push(
      `  ${x.view} vs the true silhouette: median ${x.median_px} px (${x.median_m} m), largest ${x.worst_px} px (${x.worst_m} m), overlap ${Math.round(x.overlap * 100)} %`,
    );
  for (const l of c.report.filter((l) =>
    /^\s*(hull|pod)( \(|: (fair|section))/.test(l),
  ))
    lines.push(`  ${l.trim()}`);
  await sheet(c.mesh, `${r.name}-8views.png`);
  lines.push(
    `  faces (flat, 0.5 deg): ${flatFaces(c.mesh)}; triangles ${c.mesh.triangles.length / 3}`,
  );
}
await studio.close();
fs.writeFileSync(path.join(out, "numbers.txt"), lines.join("\n"));
console.log(lines.join("\n"));
