// P7.11c (development time): a set dressed over its clothing on a base (and a morph mix); prints
// per piece the crossings with the body and with the pieces under it (armour and clothing) per
// pose, and the totals. node c-fit.ts <sex> <set> [morph=value ...] [only=name,name] [--nofix]
import { wearBody } from "../../../../../src/core3d/human/wear/body.ts";
import { dressArmour, SETS } from "../../../../../src/core3d/human/wear/armour/sets.ts";

const args = process.argv.slice(2);
const [sex, set] = args;
const morphs: Record<string, number> = {};
let only: string[] = [];
for (const a of args.slice(2)) {
  if (a.startsWith("only=")) only = a.slice(5).split(",");
  else if (a.includes("=")) morphs[a.split("=")[0]] = Number(a.split("=")[1]);
}
const body = wearBody(sex as "male" | "female", Object.keys(morphs).length ? { morphs } : {});
const entries = only.length
  ? SETS[set]
      .filter((e) => only.includes(e.spec.name))
      .map((e) => ({ ...e, over: e.over === "all" ? e.over : e.over?.filter((n) => only.includes(n)) }))
  : SETS[set];
const t = performance.now();
const d = dressArmour(body, entries, { set, fix: !args.includes("--nofix") });
console.log(`${Math.round(performance.now() - t)} ms`);
console.log(d.reply);
d.armour.forEach((p, i) => {
  const f = d.fit[i];
  const bad = f.poses
    .filter((r) => r.crossBody > 0 || Object.values(r.crossLower).some((n) => n > 0))
    .map((r) => {
      const low = Object.entries(r.crossLower)
        .filter(([, n]) => n > 0)
        .map(([k, n]) => `${k}=${n}`);
      return `${r.pose}:${r.crossBody}${low.length ? `[${low.join(",")}]` : ""}`;
    });
  if (bad.length) console.log(`  ${p.name}: ${bad.join(" ")}`);
});
console.log(`clothing: ${d.dressed.totals.map((t) => `${t.pose} ${t.body}/${t.layers}`).join(", ")}`);
