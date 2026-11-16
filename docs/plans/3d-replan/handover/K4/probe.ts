// K4 probe (not product code): one of each statement the kit uses, to read the planes' axes and
// the replies before the props are stated.
//   node docs/plans/3d-replan/handover/K4/probe.ts <out>
import { Prop, make, sheet, closeStudio } from "./kit.ts";

const out = process.argv[2] ?? "C:/dev-overflow/claude-tmp/K4/probe";
const p = new Prop("probe");
p.pole("post", "pole_wood", [0, 0, 0], [0, 1, 0], 0.05, 0.04);
p.slab(
  "ptop",
  "planks",
  "top",
  [
    [0.2, 0.1],
    [0.6, 0.1],
    [0.6, 0.3],
    [0.2, 0.3],
  ],
  0.04,
  0.5,
);
p.slab(
  "pfront",
  "planks",
  "front",
  [
    [0.2, 0.1],
    [0.6, 0.1],
    [0.6, 0.3],
    [0.2, 0.3],
  ],
  0.04,
  0.5,
);
p.slab(
  "pleft",
  "planks",
  "left",
  [
    [0.2, 0.1],
    [0.6, 0.1],
    [0.6, 0.3],
    [0.2, 0.3],
  ],
  0.04,
  0.5,
);
p.rope(
  "r1",
  [
    [-0.5, 1, 0],
    [0.5, 1, 0],
  ],
  0.012,
  { sag: 0.1 },
);
p.lash("l1", [0, 0.5, 0], [0, 1, 0], 0.045);
const m = await make(p, { out, rays: 8 });
console.log(m.box);
// where each slab landed
const names = m.mesh.regions.map((r) => r.name);
for (const b of ["ptop", "pfront", "pleft"]) {
  const mn = [9, 9, 9],
    mx = [-9, -9, -9];
  for (let t = 0; t < m.mesh.region.length; t++) {
    if (!names[m.mesh.region[t]!]!.startsWith(b + ":")) continue;
    for (let k = 0; k < 3; k++) {
      const v = m.mesh.triangles[t * 3 + k]!;
      for (let c = 0; c < 3; c++) {
        mn[c] = Math.min(mn[c]!, m.mesh.positions[v * 3 + c]!);
        mx[c] = Math.max(mx[c]!, m.mesh.positions[v * 3 + c]!);
      }
    }
  }
  console.log(
    b,
    mn.map((v) => v.toFixed(2)),
    mx.map((v) => v.toFixed(2)),
  );
}
await sheet(
  m.file,
  [{ label: "ob", view: { az: 35, el: 30 } }],
  `${out}/probe.png`,
  { columns: 1 },
);
await closeStudio();
process.exit(0);
