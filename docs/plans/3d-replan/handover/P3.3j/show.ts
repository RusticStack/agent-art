// P3.3j (not product code): the generated rails hull and its pods sharing the edge rail, as a sheet
// of 8 views. Run: node docs/plans/3d-replan/handover/P3.3j/show.ts <out dir>
import fs from "node:fs";
import path from "node:path";
import { buildRailsGroup } from "../../../../../src/core3d/soft/rails.ts";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";
import { hullSpec, podSpec } from "../../../../../test/3d/soft/railshull.ts";

const out = process.argv[2] ?? "evidence/P3.3j/show";
fs.mkdirSync(out, { recursive: true });
const pod = {
  ...podSpec(-1.5, 1.5),
  stations: [-3, -2.25, -1.5, 0.5, 1.5, 2.25, 3],
  ends: {
    front: { kind: "flat" as const, inset: 0.06, recess: 0.1, rake: 15 },
    rear: { kind: "taper" as const, length: 0.3, scale: 0.7 },
  },
};
const g = buildRailsGroup([
  {
    op: "hull",
    spec: hullSpec({
      ends: { rear: { kind: "taper", length: 0.4, scale: 0.6 } },
    }),
  },
  { op: "pod", spec: pod },
]);
console.log([...g.words, ...g.bodies.flatMap((b) => b.report)].join("\n"));
const studio = new Studio();
const rm = fromRegionMesh(g.mesh, "clay");
const look = (views?: unknown, extra?: object) =>
  ({
    edges: "feature",
    light: { key: "upper_front_left", ratio: 4 },
    ...(views ? { views } : {}),
    ...(extra ?? {}),
  }) as never;
fs.writeFileSync(
  path.join(out, "model-8views.png"),
  (await studio.sheet(rm, look())).png,
);
fs.writeFileSync(
  path.join(out, "persp.png"),
  (await studio.sheet(rm, look([{ name: "persp", az: 24, el: 18 }]))).png,
);
await studio.close();
