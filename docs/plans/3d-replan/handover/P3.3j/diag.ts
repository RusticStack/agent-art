// P3.3j (not product code): a craft document's rails bodies built alone, every reply line and the
// mesh's faults. Run: node docs/plans/3d-replan/handover/P3.3j/diag.ts <craft.json> [refs dir]
// With a refs dir, the generated craft's references are made there (planformcraft.ts).
import fs from "node:fs";
import { buildRailsGroup } from "../../../../../src/core3d/soft/rails.ts";
import {
  planformReferences,
  truthBody,
} from "../../../../../test/3d/soft/planformcraft.ts";

const [file, dir] = process.argv.slice(2);
const craft = JSON.parse(fs.readFileSync(file, "utf8")) as {
  bodies: { name: string; kind: string; spec: never }[];
};
const refs = dir
  ? planformReferences(dir, truthBody({ box: true, sculpt: true })).refs
  : undefined;
const g = buildRailsGroup(
  craft.bodies
    .filter((b) => b.kind === "rails")
    .map((b) => ({ op: b.name, spec: b.spec })),
  { refs },
);
console.log(g.words.join("\n"));
for (const b of g.bodies) console.log(b.report.join("\n"));
for (const f of g.mesh.check?.faults ?? [])
  console.log(`${f.kind} ${f.region} at ${f.at.join(", ")}: ${f.detail}`);
for (const b of g.bodies) {
  const st = b.rails.stations;
  for (const z of [st[0], st[st.length - 1]])
    console.log(
      `ring z ${z}: ${b.rails.names
        .map(
          (n) =>
            `${n} [${b.rails
              .at(n, z)!
              .map((v) => Math.round(v * 1000) / 1000)
              .join(", ")}]`,
        )
        .join(" ")}`,
    );
}
for (const f of g.mesh.check?.faults ?? [])
  for (const t of f.triangles.slice(0, 4))
    console.log(
      `tri ${t} ${g.mesh.regions[g.mesh.region[t]].name}: ${[0, 1, 2]
        .map((k) => {
          const v = g.mesh.triangles[t * 3 + k];
          return `${v}[${[0, 1, 2].map((a) => Math.round(g.mesh.positions[v * 3 + a] * 1000) / 1000).join(",")}]`;
        })
        .join(" ")}`,
    );
const podItem = craft.bodies.find((b) => b.name === "pod");
if (podItem) {
  const { shares: _s, ...alone } = podItem.spec as Record<string, unknown>;
  const a = buildRailsGroup([{ op: "pod", spec: alone as never }]);
  console.log("pod alone:", a.bodies[0].report[0]);
  const noEnds = buildRailsGroup([
    { op: "pod", spec: { ...alone, ends: {} } as never },
  ]);
  console.log("pod alone flat ends:", noEnds.bodies[0].report[0]);
}
