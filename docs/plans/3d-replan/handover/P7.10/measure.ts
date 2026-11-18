import fs from "node:fs";
import { fixedFromJSON } from "../../../../../src/core3d/soft/fixed/json.ts";
import { measurePlanes } from "../../../../../src/core3d/human/plane-measure.ts";
for (const dir of process.argv.slice(2)) for (const sex of ["female","male"]) {
  const f = fixedFromJSON(JSON.parse(fs.readFileSync(`${dir}/base-${sex}.json`,"utf8")).frozen);
  const m = measurePlanes(f);
  const z = m.areaByZone;
  console.log(dir.slice(-6), sex, "flat", m.flatShare.toFixed(2), "angle", m.headSmallestAngle.toFixed(1), JSON.stringify(m.borders), ["eye","nose","lips","ear","forehead","cheek","scalp","jaw","thigh"].map(k=>k+":"+((z[k]??0)*1e4).toFixed(1)).join(" "));
}
