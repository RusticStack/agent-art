// P7.13 probe: spikes of a plain feathered cap (no tips) on a base.
// Usage: node probe-cap.ts [female|male] [feather] [round]
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { buildHair } from "../../../../../src/core3d/human/hair/build.ts";
import { loadMesh } from "../../../../../src/core3d/backends/mesh.ts";
import { hairEdges } from "../../../../../src/core3d/human/hair/edges.ts";

const lib = await loadMesh();
const [sex = "male", fe = "0.3", round] = process.argv.slice(2);
const f = loadBase(sex as "female" | "male");
const h = await buildHair(
  {
    name: "calm",
    parts: [
      {
        part: "cap",
        top: 0.012,
        feather: Number(fe),
        ...(round ? { round: Number(round) } : {}),
      },
    ],
  },
  f,
  { lib },
);
const e = hairEdges(
  h.positions,
  h.triangles,
  Uint8Array.from(h.record, (r) => (h.records[r].kind === "root" ? 1 : 0)),
  [],
);
for (const p of e.spikes) {
  const [u, v] = h.frame.uvOf(p);
  console.log(
    `u ${u.toFixed(0)} v ${v.toFixed(2)} skin ${(h.frame.closest(p).d * 1000).toFixed(1)} mm`,
  );
}
console.log(h.facts.spikes, "spikes");
