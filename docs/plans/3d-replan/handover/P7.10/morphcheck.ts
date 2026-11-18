import fs from "node:fs";
import { fixedFromJSON } from "../../../../../src/core3d/soft/fixed/json.ts";
import { withHumanMorphs } from "../../../../../src/core3d/human/morphs.ts";
for (const sex of ["female","male"]) {
  const f = fixedFromJSON(JSON.parse(fs.readFileSync(`${process.argv[2]}/base-${sex}.json`,"utf8")).frozen);
  try { withHumanMorphs(f); console.log(sex, "ok"); } catch (e) { console.log(sex, String(e).slice(0,200)); }
}
