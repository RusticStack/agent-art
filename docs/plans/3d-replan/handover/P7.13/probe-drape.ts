// P7.13 probe: the guide ends of each drape of a style (length, end height, arc).
// Usage: node probe-drape.ts <style> [female|male]
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { buildHair } from "../../../../../src/core3d/human/hair/build.ts";
import {
  HAIR_STYLES,
  BEARDS,
} from "../../../../../src/core3d/human/hair/styles.ts";
import { loadMesh } from "../../../../../src/core3d/backends/mesh.ts";
import {
  drapePiece,
  scalpGround,
  capThickness,
} from "../../../../../src/core3d/human/hair/index.ts";
import type {
  DrapePart,
  CapPart,
} from "../../../../../src/core3d/human/hair/index.ts";

const lib = await loadMesh();
const ALL = { ...HAIR_STYLES, ...BEARDS };
const [name = "shoulder_loose", sex = "female"] = process.argv.slice(2);
const f = loadBase(sex as "female" | "male");
const h = await buildHair(ALL[name], f, { lib });
const cap = ALL[name].parts.find((p) => p.part === "cap") as CapPart;
const g = scalpGround(h.frame, (u, v) => capThickness(cap, u, v));
for (const p of ALL[name].parts) {
  if (p.part !== "drape" || p.on === "jaw") continue;
  const r = drapePiece(
    g,
    p as DrapePart,
    (a) => [a[0], a[1] as number],
    (q) => {
      const [u, v] = h.frame.uvOf(q);
      return capThickness(cap, u, v);
    },
    0.04,
    1,
  );
  console.log(
    r.guides
      .map((gd) => {
        const e = gd.pts[gd.pts.length - 1];
        let arc = 0;
        for (let i = 1; i < gd.pts.length; i++)
          arc += Math.hypot(...gd.pts[i].map((x, k) => x - gd.pts[i - 1][k]));
        return `y ${e[1].toFixed(3)} arc ${arc.toFixed(3)}`;
      })
      .join(" | "),
  );
}
