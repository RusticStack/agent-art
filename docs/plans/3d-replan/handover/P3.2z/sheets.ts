// P3.2z sheets (not product code), from the model.json that P3.3a/build.ts writes.
// Per flat view: the picture, the model beside it and over it at the picture's scale and origin;
// the 8 views flat shaded with feature edges; close-ups of pod, hull, canopy and tail.
// Picture paths come from the views file (outside the repository); nothing here names them.
// Run: node docs/plans/3d-replan/handover/P3.2z/sheets.ts <model.json> <views.json> <tracing doc> <out> [only=closeups|views|8]
import fs from "node:fs";
import path from "node:path";
import { Studio } from "../../../../../src/core3d/look/sheet.ts";
import { fromRegionMesh } from "../../../../../src/core3d/look/mesh.ts";

const [modelFile, viewsFile, docFile, out, only] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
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
const views = JSON.parse(fs.readFileSync(viewsFile, "utf8")) as Record<
  string,
  { file: string; view: string; origin: [number, number] }
>;
const doc = JSON.parse(fs.readFileSync(docFile, "utf8"));
const mpp: Record<string, number> = {};
for (const p of doc.references.pictures) mpp[p.name] = p.scale.metres_per_px;
const shade = {
  edges: "feature",
  light: { key: "upper_front_left", ratio: 4 },
} as const;
const AZ: Record<string, { az: number; el: number }> = {
  top: { az: 0, el: 90 },
  left: { az: 90, el: 0 },
  front: { az: 0, el: 0 },
  back: { az: 180, el: 0 },
};
const studio = new Studio();
const lines: string[] = [];
if (!only || only === "8") {
  const s = await studio.sheet(mesh, { ...shade } as never);
  fs.writeFileSync(path.join(out, "model-8views.png"), s.png);
}
if (!only || only === "views") {
  for (const [name, v] of Object.entries(views)) {
    const s = await studio.sheet(mesh, {
      ...shade,
      views: [],
      reference: {
        file: v.file,
        view: AZ[v.view],
        mpp: mpp[name],
        origin: v.origin,
        overlay: true,
      },
    } as never);
    fs.writeFileSync(path.join(out, `view-${name}.png`), s.png);
    lines.push(`view-${name}.png ${s.width}x${s.height}`);
  }
}
if (!only || only === "closeups") {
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
      close("pod_front", [4.4, -0.3, 2.2], 30, 25, 8),
      close("pod_rear", [4.4, -0.3, -2], 140, 25, 8),
      close("hull_canopy", [0.8, 0.8, 2.5], 40, 28, 11),
      close("tail", [0, 0.8, -7.5], 140, 28, 9),
    ],
    tile: 700,
    columns: 2,
  } as never);
  fs.writeFileSync(path.join(out, "closeups.png"), cl.png);
}
await studio.close();
console.log(lines.join("\n") || "sheets written");
