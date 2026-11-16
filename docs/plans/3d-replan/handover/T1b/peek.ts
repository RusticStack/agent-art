// T1b use run (not product code): a clay close-up of one box of a build, for the short part rounds.
//
//   node docs/plans/3d-replan/handover/T1b/peek.ts <build dir> <out.png> u0,v0,u1,v1[,x0,x1] az,el[;az,el...]
//
// The box in the side frame's millimetres (u toward the butt, v up, x across).
import fs from "node:fs";
import path from "node:path";

const root = new URL("../../../../../", import.meta.url);
const { Studio } = await import(new URL("src/core3d/look/sheet.ts", root).href);
const { fromRegionMesh } = await import(
  new URL("src/core3d/look/mesh.ts", root).href
);
const [dir, outFile, boxS, viewsS] = process.argv.slice(2);
const j = JSON.parse(
  fs.readFileSync(path.join(dir!, "high", "weapon.json"), "utf8"),
);
const mesh = fromRegionMesh(
  {
    positions: j.positions,
    triangles: j.triangles,
    region: j.region,
    regions: j.regions,
    hardEdges: j.hardEdges ?? [],
  } as never,
  "clay",
);
const [u0, v0, u1, v1, x0 = -40, x1 = 40] = boxS!
  .split(",")
  .map(Number) as number[];
const box = [
  [x0! / 1000, v0! / 1000, -u1! / 1000],
  [x1! / 1000, v1! / 1000, -u0! / 1000],
];
const views = viewsS!.split(";").map((s, k) => {
  const [az, el] = s.split(",").map(Number);
  return { az: az!, el: el!, name: `v${k}` };
});
const studio = new Studio();
const s = await studio.sheet(mesh, {
  mode: "clay",
  tile: 700,
  edges: false,
  views,
  close: { box, pad: 0.003 },
  light: { key: [0.45, 0.8, 0.4], space: "world" },
} as never);
fs.writeFileSync(outFile!, Buffer.from(s.png));
console.log(outFile);
await studio.close();
process.exit(0);
