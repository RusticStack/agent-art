// P7.13 probe: the guides of a jaw drape (points and their distance to the face).
// Usage: node probe-jaw.ts <beard> <part index> [female|male]
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { BEARDS } from "../../../../../src/core3d/human/hair/styles.ts";
import {
  drapePiece,
  jawGround,
  jawFrame,
  scalpFrame,
} from "../../../../../src/core3d/human/hair/index.ts";
import type { DrapePart } from "../../../../../src/core3d/human/hair/index.ts";

const [name = "full_beard", idx = "2", sex = "male"] = process.argv.slice(2);
const f = loadBase(sex as "female" | "male");
const fr = scalpFrame(f);
const jf = jawFrame(f);
const p = BEARDS[name].parts[Number(idx)] as DrapePart;
const g = jawGround(jf, fr, () => 0);
const r = drapePiece(
  g,
  p,
  (a) => [a[0], jf.level(a[1])],
  () => 0,
  0.024,
  1,
);
for (const gd of r.guides)
  console.log(
    gd.pts
      .map(
        (q) =>
          `[${q.map((x) => x.toFixed(3)).join(",")}] d ${(fr.closest(q).d * 1000).toFixed(1)}`,
      )
      .join("  "),
  );
const P = r.pieces.flatMap((q) => q.positions);
let zmax = -9;
for (let i = 2; i < P.length; i += 3) zmax = Math.max(zmax, P[i]);
console.log(
  "piece z max",
  zmax.toFixed(3),
  "levels",
  JSON.stringify(jf.levels),
);
