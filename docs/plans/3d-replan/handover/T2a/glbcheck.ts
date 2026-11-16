// T2a use run (not product code): reads the game glb back with the toolset's reader (P5.1
// `readGlb`) and states its nodes, their places, the problems found, and the axes.
//
//   node docs/plans/3d-replan/handover/T2a/glbcheck.ts <file.glb>
import fs from "node:fs";

const root = new URL("../../../../../", import.meta.url);
const { readGlb } = await import(
  new URL("src/core3d/backends/gltf.ts", root).href
);
const file = process.argv[2]!;
const back = readGlb(new Uint8Array(fs.readFileSync(file)));
const j = back.json as any;
console.log(`file ${file}: ${(fs.statSync(file).size / 1e6).toFixed(2)} MB`);
console.log(
  `problems: ${back.problems.length ? back.problems.join("; ") : "none"}`,
);
for (const n of j.nodes)
  console.log(
    `node ${n.name}: ${n.mesh !== undefined ? `mesh ${j.meshes[n.mesh].name}` : "empty"}, at ${JSON.stringify((n.translation ?? [0, 0, 0]).map((v: number) => +v.toFixed(4)))} m${n.children ? `, children ${n.children.map((c: number) => j.nodes[c].name).join(" ")}` : ""}`,
  );
// the bounds of the body mesh and where the muzzle lies against the grip
const mz = j.nodes.find((n: any) => n.name === "muzzle");
console.log(
  `muzzle at z ${mz.translation[2].toFixed(3)} m (forward is -Z: ${mz.translation[2] < 0 ? "yes" : "NO"}); bounds ${j.meshes
    .map((m: any) => {
      const a = j.accessors[m.primitives[0].attributes.POSITION];
      return `${m.name} [${a.min.map((v: number) => v.toFixed(3))}]..[${a.max.map((v: number) => v.toFixed(3))}]`;
    })
    .join("; ")}`,
);
console.log(String(back.reply ?? "").slice(0, 800));
