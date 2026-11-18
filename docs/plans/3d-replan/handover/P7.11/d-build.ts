// P7.11c (development time): builds a form set over the under-suit at rest and prints each
// piece's reply and the rest crossings (body, suit, the pieces it lies over).
// node d-build.ts <sex> <set> [morph=value ...]
import { wearBody } from "../../../../../src/core3d/human/wear/body.ts";
import { dressArmour } from "../../../../../src/core3d/human/wear/armour/sets.ts";

const args = process.argv.slice(2);
const [sex, set] = args;
const morphs: Record<string, number> = {};
for (const a of args.slice(2)) if (a.includes("=")) morphs[a.split("=")[0]] = Number(a.split("=")[1]);
const body = wearBody(sex as "male" | "female", Object.keys(morphs).length ? { morphs } : {});
const d = dressArmour(body, set, { poses: [], fix: false });
for (const p of d.armour) console.log(p.reply.split("\n").filter((l) => /armour|helmet|form/.test(l)).join("\n"));
d.fit.forEach((f, i) => {
  const r = f.poses[0];
  const low = Object.entries(r.crossLower).filter(([, n]) => n > 0);
  console.log(`  ${d.armour[i].name}: rest body ${r.crossBody}, clearance ${(r.clearanceMin * 1000).toFixed(1)} mm${low.length ? `, layers ${low.map(([k, n]) => `${k}=${n}`).join(" ")}` : ""}`);
});
console.log(d.reply);
