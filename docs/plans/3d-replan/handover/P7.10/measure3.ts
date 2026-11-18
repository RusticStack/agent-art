import fs from "node:fs";
import { fixedFromJSON } from "../../../../../src/core3d/soft/fixed/json.ts";
import { measurePlanes } from "../../../../../src/core3d/human/plane-measure.ts";
for (const dir of process.argv.slice(2)) for (const sex of ["female","male"]) {
  const f = fixedFromJSON(JSON.parse(fs.readFileSync(`${dir}/base-${sex}.json`,"utf8")).frozen);
  console.log(dir.slice(-6), sex, "flat@1mm", measurePlanes(f, f.positions, 0.001).flatShare.toFixed(2));
}
