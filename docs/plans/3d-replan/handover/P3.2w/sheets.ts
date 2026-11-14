// P3.2w close-ups (not product code), from the model.json that run.ts writes. Copied from the
// P3.2u sheet script with the close-up targets moved onto this craft's parts.
// Run: node docs/plans/3d-replan/handover/P3.2w/sheets.ts <model.json> <out>
import fs from "node:fs";
import path from "node:path";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";

const [modelFile, out] = process.argv.slice(2);
const raw = JSON.parse(fs.readFileSync(modelFile, "utf8")) as {
  positions: number[];
  triangles: number[];
};
const mesh = fromRegionMesh(
  {
    positions: raw.positions,
    triangles: raw.triangles,
    region: new Array(raw.triangles.length / 3).fill(0),
    regions: [{ name: "craft" }],
    hardEdges: [],
  },
  "clay",
);
const shade = {
  edges: "feature",
  light: { key: "upper_front_left", ratio: 4 },
} as const;
const studio = new Studio();
// close-ups: camera at a distance round a target point (metres)
const close = (
  name: string,
  target: [number, number, number],
  a: number,
  e: number,
  d: number,
) => ({ name, camera: { target, az: a, el: e, distance: d, fov: 35 } });
const cl = await studio.sheet(mesh, {
  ...shade,
  views: [
    close("nose", [0, 0.3, 7.5], 35, 25, 9),
    close("canopy", [0, 1.5, -0.7], 50, 30, 7),
    close("pod_and_wing", [3.6, 0, 0.3], 55, 25, 10),
    close("tail", [0, 0.8, -7.5], 145, 25, 10),
  ],
  tile: 700,
  columns: 2,
} as never);
fs.writeFileSync(path.join(out, "closeups.png"), cl.png);
await studio.close();
console.log("closeups.png written");
