// P7.7 exploration (development time): the base body's bones, landmarks and regions, printed.
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { baseRig } from "../../../../../src/core3d/human/rig.ts";
import { landmarkAt } from "../../../../../src/core3d/soft/fixed/mesh.ts";

const sex = (process.argv[2] ?? "female") as "female" | "male";
const f = loadBase(sex);
const t0 = performance.now();
const rig = baseRig(f, { correctives: false });
console.log(`rig ${Math.round(performance.now() - t0)} ms`);
const r3 = (v: number[]) => v.map((x) => x.toFixed(3)).join(", ");
for (const b of rig.skeleton.bones)
  console.log(
    `bone ${b.name} parent ${b.parent >= 0 ? rig.skeleton.bones[b.parent].name : "-"} head [${r3(b.head)}] tail [${r3(b.tail)}]`,
  );
for (const s of rig.skeleton.sockets)
  console.log(`socket ${s.name} bone ${rig.skeleton.bones[s.bone].name}`);
for (const l of f.landmarks)
  console.log(`landmark ${l.name} [${r3(landmarkAt(f, l.name))}]`);
console.log(
  `regions: ${f.regions.map((r) => `${r.name}(${r.vertices.length})`).join(" ")}`,
);
console.log(`groups: ${f.groups.join(" ")}`);
