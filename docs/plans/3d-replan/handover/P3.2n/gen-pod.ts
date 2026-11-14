// Proof script (not product code): one part of the generated pod scene through the facet ops,
// printed (a debug aid for gen-proof.ts).
//   node docs/plans/3d-replan/handover/P3.2n/gen-pod.ts <out dir> [pod|hull] [facets call JSON] [close JSON]
import fs from "node:fs";
import path from "node:path";
import { run } from "../../../../../src/core3d/ref/trace.ts";
import { projectB } from "../../../../../src/core3d/ref/symmetry.ts";
import { buildFacets } from "../../../../../src/core3d/soft/facets.ts";
import { hullMesh } from "../../../../../test/3d/ref/hull.ts";
import { B, POD, podScene } from "../../../../../test/3d/ref/podscene.ts";

type V3 = [number, number, number];
const out = process.argv[2];
const part = process.argv[3] ?? "pod";
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const state = await podScene(out);
const H = hullMesh();
const corners: V3[] =
  part === "pod"
    ? Object.values(POD.corners)
    : Array.from({ length: H.positions.length / 3 }, (_, i) => [
        H.positions[3 * i],
        H.positions[3 * i + 1],
        H.positions[3 * i + 2],
      ]);
const P = corners.map((p) => projectB(B, p)!);
const xs = P.map((p) => p[0]);
const ys = P.map((p) => p[1]);
const rect = [
  Math.min(...xs) - 14,
  Math.min(...ys) - 14,
  Math.max(...xs) - Math.min(...xs) + 28,
  Math.max(...ys) - Math.min(...ys) + 28,
];
console.log(
  JSON.stringify(await run(state, { op: "lines" }), null, 1).slice(0, 1500),
);
const g = await run(state, {
  op: "facets",
  part,
  rect,
  ...(process.argv[4] ? JSON.parse(process.argv[4]) : {}),
});
console.log(JSON.stringify(g, null, 1));
const a = await run(state, { op: "facets", part, accept: true });
console.log(JSON.stringify(a, null, 1).slice(0, 2000));
if (!a.ok) process.exit(1);
const body = JSON.parse(fs.readFileSync(String(a.file), "utf8")).facets[part];
fs.writeFileSync(
  path.join(out, `${part}-facets.json`),
  JSON.stringify(body, null, 1),
);
try {
  const b = buildFacets(part, {
    ...body,
    ...(part === "hull" ? { symmetry: true } : {}),
    close: process.argv[5]
      ? JSON.parse(process.argv[5])
      : "hull_of_open_border",
  });
  console.log(b.report.join("\n"));
} catch (e) {
  console.log("BUILD", (e as Error).message);
}
