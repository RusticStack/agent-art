// P3.2q use script (not product code): build an accepted facet part of a state with a closing rule
// and draw 8 views of it alone.
//   node docs/plans/3d-replan/handover/P3.2q/pod.ts <lifted.json> <part> <out.png> '<close JSON>'
import fs from "node:fs";
import { buildFacets } from "../../../../../src/core3d/soft/facets.ts";
import { signedVolume } from "../../../../../src/core3d/soft/geom.ts";
import { readMeshFile } from "../../../../../src/core3d/look/mesh.ts";
import { lookSheet } from "../../../../../src/core3d/look/sheet.ts";

const [liftedFile, part, out, closeArg] = process.argv.slice(2);
const L = JSON.parse(fs.readFileSync(liftedFile, "utf8")) as {
  facets: Record<string, Record<string, unknown>>;
};
const close = JSON.parse(closeArg ?? '"hull_of_open_border"') as unknown;
try {
  const b = buildFacets(part, { ...L.facets[part], close } as never);
  const m = b.mesh;
  for (const l of (b.report as string[]).slice(0, 8)) console.log(l);
  console.log(
    `closed ${m.check?.ok}, volume ${signedVolume(m.positions, m.triangles).toFixed(2)} m3, ${m.triangles.length / 3} triangles`,
  );
  const obj: string[] = [];
  for (let i = 0; i < m.positions.length; i += 3)
    obj.push(`v ${m.positions[i]} ${m.positions[i + 1]} ${m.positions[i + 2]}`);
  for (let i = 0; i < m.triangles.length; i += 3)
    obj.push(
      `f ${m.triangles[i] + 1} ${m.triangles[i + 1] + 1} ${m.triangles[i + 2] + 1}`,
    );
  const objFile = out.replace(/\.png$/, ".obj");
  fs.writeFileSync(objFile, obj.join("\n") + "\n");
  const s = await lookSheet(readMeshFile(objFile), { tile: 500 });
  fs.writeFileSync(out, s.png);
  console.log(out);
} catch (e) {
  console.log(
    `REFUSED: ${(e as Error).message.split("\n").slice(0, 4).join(" | ")}`,
  );
}
