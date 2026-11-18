// P7.10 (development time): where the cranium dents are, per base (or per base document given).
import fs from "node:fs";
import { loadBase } from "../../../../../src/core3d/human/base.ts";
import { fixedFromJSON } from "../../../../../src/core3d/soft/fixed/json.ts";
import { headFacts } from "../../../../../src/core3d/human/head-facts.ts";
const dir = process.argv[2];
for (const sex of ["female", "male"] as const) {
  const f = dir ? fixedFromJSON(JSON.parse(fs.readFileSync(`${dir}/base-${sex}.json`, "utf8")).frozen) : loadBase(sex);
  const h = headFacts(f);
  console.log(sex, h.craniumDents, JSON.stringify(h.dentsAt), "scalp turn", h.zones.scalp.turn, "forehead", h.zones.forehead.turn);
}
