// P3.3i probe (not product code): the generated box-pod craft as one planform at several panel
// sizes, with and without the root crease and spine: validity, triangles, least flat face.
// Run: node docs/plans/3d-replan/handover/P3.3i/probe.ts <out> [sizes] [variants]
import fs from "node:fs";
import path from "node:path";
import { buildPlanform } from "../../../../../src/core3d/soft/planform.ts";
import { checkMesh } from "../../../../../src/core3d/kernel/mesh/validity.ts";
import {
  faceAngles,
  thinFaces,
} from "../../../../../src/core3d/kernel/mesh/face-angles.ts";
import {
  BOX,
  planformReferences,
  planformSpec,
  truthBody,
} from "../../../../../test/3d/soft/planformcraft.ts";

const out = process.argv[2] ?? "C:/dev-overflow/claude-tmp/P3.3i/probe";
const sizes = (process.argv[3] ?? "0.5,1,1.5,2,2.5").split(",").map(Number);
const variants = (process.argv[4] ?? "root+spine,root,spine,none").split(",");
fs.mkdirSync(out, { recursive: true });
const truth = truthBody({ box: true, sculpt: true });
const { refs } = planformReferences(path.join(out, "refs"), truth);
for (const v of variants)
  for (const size of sizes) {
    const s = planformSpec({ size, tol: size * 0.08 });
    const spec = {
      ...s,
      cuts: s.cuts.map((c) => ({ name: c.name, from: c.from, to: c.to })),
      creases: v.includes("root")
        ? s.creases.filter((c) => c.name === "root")
        : [],
      spines: v.includes("spine") ? s.spines : [],
      sections: [{ name: "pod", span: "top_pod", ...BOX }],
    };
    const t0 = Date.now();
    try {
      const r = buildPlanform("body", spec as never, { refs });
      const chk = checkMesh(r.mesh);
      const fa = faceAngles(r.mesh.positions, r.mesh.triangles);
      console.log(
        `${v} ${size}: ${chk.ok ? "valid" : "NOT valid " + chk.message.slice(0, 160)}; ${r.mesh.triangles.length / 3} tris; least ${fa.least.toFixed(2)}; under10 ${fa.under10}; ${Date.now() - t0} ms`,
      );
      if (process.env.THIN)
        for (const t of thinFaces(r.mesh.positions, r.mesh.triangles, 10).slice(
          0,
          Number(process.env.THIN),
        ))
          console.log(
            `  thin ${t.deg.toFixed(2)} at ${t.at.map((v) => v.toFixed(2)).join(", ")} (${t.tris.length} tris)`,
          );
    } catch (e) {
      console.log(
        `${v} ${size}: refused ${(e as Error).message.slice(0, 200)}`,
      );
    }
  }
