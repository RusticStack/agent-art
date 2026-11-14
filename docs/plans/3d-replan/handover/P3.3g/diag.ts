// P3.3g diagnostic (not product code): the generated box-pod craft with sections and sculpting as
// panels, clean and hand traced, at panel sizes 0.25 and 0.5; prints triangles, the least flat-face
// angle, faces under 10 degrees, knuckles and the gap per part.
// Run: node docs/plans/3d-replan/handover/P3.3g/diag.ts <out folder> [clean|noisy|both] [sizes, comma separated]
import fs from "node:fs";
import path from "node:path";
import { buildPlanform } from "../../../../../src/core3d/soft/planform.ts";
import {
  faceAngles,
  thinFaces,
} from "../../../../../src/core3d/kernel/mesh/face-angles.ts";
import {
  BOX,
  planformReferences,
  planformSpec,
  sculptSpec,
  truthBody,
} from "../../../../../test/3d/soft/planformcraft.ts";
import { handTracedRefs } from "../../../../../test/3d/ref/noisytrace.ts";

const out = process.argv[2] ?? "evidence/P3.3g/diag";
const which = process.argv[3] ?? "both";
const sizes = (process.argv[4] ?? "0.25,0.5").split(",").map(Number);
const verbose = process.argv[5] === "v";
fs.mkdirSync(out, { recursive: true });
const { refs: clean } = planformReferences(
  path.join(out, "refs"),
  truthBody({ box: true, sculpt: true }),
);
const kinds = which === "both" ? ["clean", "noisy"] : [which];
for (const kind of kinds)
  for (const size of sizes) {
    const refs = kind === "noisy" ? handTracedRefs(clean, 7) : clean;
    const spec = {
      ...planformSpec({ size }),
      sections: [{ name: "pod", span: "top_pod", ...BOX }],
      sculpt: sculptSpec(),
      fair: kind !== "noisy",
    };
    const t0 = Date.now();
    const b = buildPlanform("body", spec as never, { refs });
    const ms = Date.now() - t0;
    const fa = faceAngles(b.mesh.positions, b.mesh.triangles);
    const text = b.report.join("\n");
    const kn = text.match(/along its strip\): (\d+)/)?.[1];
    const gap = b.report.find((l) => l.startsWith("gap to the smooth skin"));
    const g = (p: string) =>
      gap?.match(new RegExp(`${p} largest ([\\d.]+) m`))?.[1];
    console.log(
      `${kind} ${size}: ${b.mesh.triangles.length / 3} tris, valid ${b.mesh.check?.ok}, least face ${fa.least.toFixed(2)} deg at [${fa.at.map((v) => v.toFixed(3)).join(", ")}], under10 ${fa.under10}, under15 ${fa.under15}, knuckles ${kn}, nose ${g("nose")} tail ${g("tail")} middle ${g("middle")} pod ${g("section pod")}, ${ms} ms`,
    );
    if (verbose) {
      for (const l of b.report.filter((l) => /^(network|gap to)/.test(l)))
        console.log("  " + l);
      const th = thinFaces(b.mesh.positions, b.mesh.triangles, 10);
      const by = new Map<string, number>();
      for (const f of th) {
        const r = b.mesh.regions[b.mesh.region[f.tris[0]]].name;
        by.set(r, (by.get(r) ?? 0) + 1);
      }
      console.log("  under 10 by region:", JSON.stringify([...by]));
      for (const f of th.filter((f) => f.at[0] >= 0).slice(0, 12))
        console.log(
          `   ${f.deg.toFixed(2)} at [${f.at.map((v) => v.toFixed(3)).join(", ")}] ${b.mesh.regions[b.mesh.region[f.tris[0]]].name} (${f.tris.length} tris)`,
        );
    }
  }
