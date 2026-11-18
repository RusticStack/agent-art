// P7.13b probe: a chained style through the simulated motions (hairSwingCheck), both bases.
// Usage: node probe-swing.ts [style] [every] [female,male]
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { baseRig } from "../../../../../src/core3d/human/rig.ts";
import { loadMesh } from "../../../../../src/core3d/backends/mesh.ts";
import {
  buildHair,
  HAIR_STYLES,
  simLine,
} from "../../../../../src/core3d/human/hair/index.ts";
import { hairSwingCheck } from "../../../../../src/core3d/human/hair/swing.ts";

const [name = "shoulder_loose", every = "6", sexes = "female,male"] =
  process.argv.slice(2);
const lib = await loadMesh();
for (const sex of sexes.split(",") as ("female" | "male")[]) {
  const f = loadBase(sex);
  const rig = baseRig(f, { correctives: false });
  const h = await buildHair(HAIR_STYLES[name], f, { lib });
  const t0 = performance.now();
  const r = await hairSwingCheck([h], f, rig, { lib, every: Number(every) });
  console.log(
    `${sex} ${name}: ${r.reply} (${Math.round(performance.now() - t0)} ms)`,
  );
  console.log(
    "  colliders: " +
      r.physics.colliders
        .map((c) => `${c.name} ${Math.round(c.radius * 1000)} mm`)
        .join(", "),
  );
  for (const row of r.rows)
    console.log(
      `  ${row.motion}: inside ${row.inside_cm3} cm3, deepest ${row.deepest_mm} mm (${row.where}), crossings ${row.crossings}, cover miss ${row.cover_miss}, ring ${row.ring_change} | ${simLine(row.sim)}`,
    );
}
