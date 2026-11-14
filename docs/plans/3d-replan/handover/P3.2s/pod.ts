// P3.2s use script (not product code): build an accepted facet part of a lifted file with extra
// spec keys (a closing rule, split_nonflat, ...) and draw 8 views of it alone, corners numbered.
//   node docs/plans/3d-replan/handover/P3.2s/pod.ts <lifted.json> <part> <out.png> '<spec JSON>'
// Started from the P3.2q helper of the same name.
import fs from "node:fs";
import { buildFacets } from "../../../../../src/core3d/soft/facets.ts";
import { signedVolume } from "../../../../../src/core3d/soft/geom.ts";
import { readMeshFile } from "../../../../../src/core3d/look/mesh.ts";
import { lookSheet } from "../../../../../src/core3d/look/sheet.ts";

const [liftedFile, part, out, extraArg] = process.argv.slice(2);
const L = JSON.parse(fs.readFileSync(liftedFile, "utf8")) as {
  facets: Record<string, Record<string, unknown>>;
};
const extra = JSON.parse(extraArg ?? "{}") as Record<string, unknown>;
// "more_edges": edges added to the stored ones (an assumption stated in the report)
if (Array.isArray(extra.more_edges)) {
  extra.edges = [
    ...(L.facets[part].edges as string[][]),
    ...(extra.more_edges as string[][]),
  ];
  delete extra.more_edges;
}
try {
  const b = buildFacets(part, { ...L.facets[part], ...extra } as never);
  const m = b.mesh;
  for (const l of b.report) console.log(l);
  console.log(
    `closed ${m.check?.ok}, volume ${signedVolume(m.positions, m.triangles).toFixed(3)} m3, ${m.triangles.length / 3} triangles`,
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
  const seen = b.landmarks.filter((l) => !/[.~]/.test(l.name));
  const s = await lookSheet(readMeshFile(objFile), {
    tile: 700,
    edges: "feature",
    marks: { landmarks: seen },
  });
  fs.writeFileSync(out, s.png);
  console.log(
    `marks: ${s.marks.map((k) => `${k.n}=${k.name.replace(`${part}_`, "")}`).join(" ")}`,
  );
  console.log(out);
} catch (e) {
  console.log(
    `REFUSED: ${(e as Error).message.split("\n").slice(0, 4).join(" | ")}`,
  );
}
