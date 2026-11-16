// T2a use run (not product code): a quick clay look at a build, smooth shaded from the document
// (hard only past 40 degrees), several views and an optional close box.
//
//   node docs/plans/3d-replan/handover/T2a/peek.ts <build dir>/high <out.png> [views] [box]
//
// views: comma list of "az:el" (default 30:15,150:15,270:5,90:5); box: "x0,y0,z0,x1,y1,z1" mm.
import fs from "node:fs";
import path from "node:path";

const root = new URL("../../../../../", import.meta.url);
const S = (p: string) => new URL(`src/core3d/${p}`, root).href;
const { Studio } = await import(S("look/sheet.ts"));
const { fromRegionMesh } = await import(S("look/mesh.ts"));

const [dir, out, viewArg, boxArg] = process.argv.slice(2);
const j = JSON.parse(fs.readFileSync(path.join(dir!, "weapon.json"), "utf8"));
const mesh = {
  positions: new Float64Array(j.positions),
  triangles: new Uint32Array(j.triangles),
  region: new Uint32Array(j.region),
  regions: j.regions,
  hardEdges: new Uint32Array(j.hardEdges ?? []),
};
const clay = fromRegionMesh(mesh as never, "clay");
const views = (viewArg ?? "30:15,150:15,270:5,90:5").split(",");
const box = boxArg
  ? (() => {
      const b = boxArg.split(",").map((v) => Number(v) / 1000);
      return [b.slice(0, 3), b.slice(3, 6)];
    })()
  : null;
const studio = new Studio();
const s = await studio.sheet(clay, {
  mode: "clay",
  tile: 800,
  columns: Math.min(4, views.length),
  edges: false,
  views,
  shading: { angle: 40, border: 40, least: 40 },
  ...(box ? { close: { box, pad: 0.002 } } : {}),
} as never);
fs.writeFileSync(out!, Buffer.from(s.png));
console.log(`${out}: ${String((s as any).line ?? "").slice(0, 900)}`);
await studio.close();
process.exit(0);
