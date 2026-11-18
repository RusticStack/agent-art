import fs from "node:fs";
import { fixedFromJSON } from "../../../../../src/core3d/soft/fixed/json.ts";
for (const dir of process.argv.slice(2)) for (const sex of ["female","male"]) {
  const f = fixedFromJSON(JSON.parse(fs.readFileSync(`${dir}/base-${sex}.json`,"utf8")).frozen);
  const P = f.positions; let w = 0, at = -1;
  for (let v = 0; v < P.length/3; v++) { const m = f.mirror[v]; if (m < 0) continue; const d = Math.max(Math.abs(P[v*3]+P[m*3]), Math.abs(P[v*3+1]-P[m*3+1]), Math.abs(P[v*3+2]-P[m*3+2])); if (d > w) { w = d; at = v; } }
  console.log(dir.slice(-8), sex, "mirror worst", (w*1000).toFixed(3), "mm at", at, [P[at*3],P[at*3+1],P[at*3+2]].map(x=>x.toFixed(3)).join(","));
}
