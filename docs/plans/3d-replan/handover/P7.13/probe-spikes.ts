// P7.13 probe: where the spikes of a style are (scalp u, v and height), and which test found them.
// Usage: node probe-spikes.ts <style> [female|male]
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { buildHair } from "../../../../../src/core3d/human/hair/build.ts";
import {
  HAIR_STYLES,
  BEARDS,
} from "../../../../../src/core3d/human/hair/styles.ts";
import { loadMesh } from "../../../../../src/core3d/backends/mesh.ts";
import { hairEdges } from "../../../../../src/core3d/human/hair/edges.ts";

const lib = await loadMesh();
const ALL = { ...HAIR_STYLES, ...BEARDS };
const [name = "shoulder_loose", sex = "female"] = process.argv.slice(2);
const f = loadBase(sex as "female" | "male");
const h = await buildHair(ALL[name], f, { lib });
const e = hairEdges(
  h.positions,
  h.triangles,
  Uint8Array.from(h.record, (r) => (h.records[r].kind === "root" ? 1 : 0)),
  h.tips.map((t) => t.at),
);
for (const p of e.spikes) {
  const [u, v] = h.frame.uvOf(p);
  console.log(
    `u ${u.toFixed(0)} v ${v.toFixed(2)} y ${p[1].toFixed(3)} skin ${(h.frame.closest(p).d * 1000).toFixed(1)} mm`,
  );
}
console.log(
  "tips",
  h.tips
    .map(
      (t) =>
        `${t.at.map((x) => x.toFixed(3))} ${(t.length * 1000).toFixed(0)}mm`,
    )
    .join(" | "),
);
