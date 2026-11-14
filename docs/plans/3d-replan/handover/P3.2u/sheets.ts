// P3.2u final sheets (not product code): a perspective view beside a picture, and close-ups, from the
// model.json the build runner writes. Writes only into <out> (the package's private scratch folder).
// Run: node docs/plans/3d-replan/handover/P3.2u/sheets.ts <model.json> <out> <picture> <az> <el>
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";

const [modelFile, out, picture, az, el] = process.argv.slice(2);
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
const persp = await studio.sheet(mesh, {
  ...shade,
  views: [{ az: Number(az), el: Number(el), name: "perspective" }],
  tile: 900,
  columns: 1,
} as never);
const pm = await sharp(persp.png).metadata();
const pic = await sharp(picture)
  .resize({ height: pm.height ?? 900 })
  .png()
  .toBuffer();
const qm = await sharp(pic).metadata();
await sharp({
  create: {
    width: (qm.width ?? 0) + (pm.width ?? 0) + 8,
    height: pm.height ?? 900,
    channels: 3,
    background: "#222",
  },
})
  .composite([
    { input: pic, left: 0, top: 0 },
    { input: persp.png, left: (qm.width ?? 0) + 8, top: 0 },
  ])
  .png()
  .toFile(path.join(out, "persp-beside.png"));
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
    close("nose", [0, 0, 7.5], 35, 25, 9),
    close("canopy", [0, 1.2, -0.5], 50, 30, 7),
    close("pod_and_wing", [3.2, 0, 0.5], 55, 25, 10),
    close("tail", [0, 0.6, -7.5], 145, 25, 9),
  ],
  tile: 700,
  columns: 2,
} as never);
fs.writeFileSync(path.join(out, "closeups.png"), cl.png);
await studio.close();
console.log("persp-beside.png closeups.png written");
