import fs from "node:fs";
import { fixedFromJSON } from "../../../../../src/core3d/soft/fixed/json.ts";
import { regionVertices } from "../../../../../src/core3d/soft/fixed/index.ts";
for (const sex of ["female","male"]) {
  const a = fixedFromJSON(JSON.parse(fs.readFileSync(`C:/dev-overflow/claude-tmp/P7.10/orig/base-${sex}.json`,"utf8")).frozen);
  const b = fixedFromJSON(JSON.parse(fs.readFileSync(`src/core3d/human/data/base-${sex}.json`,"utf8")).frozen);
  for (const r of ["right_hand","left_hand","right_arm"]) { let m=0; for (const v of regionVertices(a, r)) m=Math.max(m, Math.hypot(a.positions[v*3]-b.positions[v*3],a.positions[v*3+1]-b.positions[v*3+1],a.positions[v*3+2]-b.positions[v*3+2])); let n=0; for (const v of regionVertices(a, r)) { const d=Math.hypot(a.positions[v*3]-b.positions[v*3],a.positions[v*3+1]-b.positions[v*3+1],a.positions[v*3+2]-b.positions[v*3+2]); if (d>0.0005) n++; } console.log(sex, r, (m*1000).toFixed(2), "mm", n, "moved >0.5mm of", regionVertices(a,r).length); }
}
