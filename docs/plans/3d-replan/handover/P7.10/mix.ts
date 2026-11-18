import fs from "node:fs";
import { regionVertices } from "../../../../../src/core3d/soft/fixed/index.ts";
import { fixedFromJSON } from "../../../../../src/core3d/soft/fixed/json.ts";
// mix: positions of the given regions from the baked file, the rest from the original
const [mode, ...regs] = process.argv.slice(2);
for (const sex of ["female","male"]) {
  const od = JSON.parse(fs.readFileSync(`C:/dev-overflow/claude-tmp/P7.10/orig/base-${sex}.json`,"utf8"));
  const bd = JSON.parse(fs.readFileSync(`C:/dev-overflow/claude-tmp/P7.10/try/base-${sex}.json`,"utf8"));
  const a = fixedFromJSON(od.frozen), b = fixedFromJSON(bd.frozen);
  const set = new Set<number>(); for (const r of regs) for (const v of regionVertices(b, r)) set.add(v);
  const out = JSON.parse(JSON.stringify(bd));
  const pos = out.frozen.positions;
  console.log(sex, typeof pos, Array.isArray(pos) ? pos.length : Object.keys(out.frozen));
  for (let v = 0; v < a.positions.length/3; v++) { const take = mode === "only" ? set.has(v) : !set.has(v); if (!take) for (let k=0;k<3;k++) pos[v*3+k] = a.positions[v*3+k]; }
  fs.writeFileSync(`src/core3d/human/data/base-${sex}.json`, JSON.stringify(out));
}
