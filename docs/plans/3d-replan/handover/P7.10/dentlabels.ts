// P7.10 (development time): the corner labels round each male cranium dent (nb base, before the bake).
import fs from "node:fs";
import { fixedFromJSON } from "../../../../../src/core3d/soft/fixed/json.ts";
import { headFacts } from "../../../../../src/core3d/human/head-facts.ts";
const f = fixedFromJSON(JSON.parse(fs.readFileSync(`${process.argv[2]}/base-male.json`, "utf8")).frozen);
const h = headFacts(f);
const leaf: string[] = new Array(f.positions.length / 3).fill("?");
for (const r of f.regions) for (const v of r.vertices) if (leaf[v] === "?" || r.vertices.length < 400) leaf[v] = r.name;
const P = f.positions;
for (const [x, y, z, d] of h.dentsAt) {
  const near = [];
  for (let v = 0; v < P.length / 3; v++) {
    const dd = Math.hypot(P[v * 3] - x, P[v * 3 + 1] - y, P[v * 3 + 2] - z);
    if (dd < 0.015) near.push(`${leaf[v]}@${(dd * 1000).toFixed(0)}`);
  }
  console.log(x, y, z, d, near.join(" "));
}
