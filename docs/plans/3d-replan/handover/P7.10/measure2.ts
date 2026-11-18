import fs from "node:fs";
import { fixedFromJSON } from "../../../../../src/core3d/soft/fixed/json.ts";
import { measurePlanes } from "../../../../../src/core3d/human/plane-measure.ts";
import { growPlanes } from "../../../../../src/core3d/human/planes.ts";
for (const dir of process.argv.slice(2)) for (const sex of ["female","male"]) {
  const f = fixedFromJSON(JSON.parse(fs.readFileSync(`${dir}/base-${sex}.json`,"utf8")).frozen);
  const head = (l: string) => /^(scalp|forehead|nose|lips|chin|jaw|(left|right)_(brow|eye|cheek|ear))$/.test(l);
  const bp = growPlanes(f, f.positions, { only: head });
  console.log(dir.slice(-6), sex, [0.0005,0.001,0.002].map(t => measurePlanes(f, f.positions, t, bp).flatShare.toFixed(2)).join(" "), bp.planes.filter(p=>p.faces.length>1).length);
}
