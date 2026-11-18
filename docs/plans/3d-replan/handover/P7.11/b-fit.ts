// P7.11b (development time): a set built as a stack, fixed in every test pose, then each piece
// checked against the body and the pieces it lies over: crossings and clearance per pose.
// node b-fit.ts <sex> <set> [only...]
import { wearBody } from "../../../../../src/core3d/human/wear/body.ts";
import { allPoses, fitCheck } from "../../../../../src/core3d/human/wear/fit.ts";
import { SETS } from "../../../../../src/core3d/human/wear/armour/sets.ts";
import { buildStack, fixStack } from "../../../../../src/core3d/human/wear/armour/stack.ts";

const [sex, set, ...only] = process.argv.slice(2);
const body = wearBody(sex as "male");
const poses = allPoses(body);
const entries = SETS[set].filter((e) => !only.length || only.includes(e.spec.name));
let t = performance.now();
const built = buildStack(body, entries);
console.log(`built ${built.length} pieces in ${Math.round(performance.now() - t)} ms`);
t = performance.now();
const fixed = fixStack(body, built, entries, poses);
console.log(`fixed in ${Math.round(performance.now() - t)} ms`);
fixed.pieces.forEach((p, i) => {
  const e = entries[i];
  const names = e.over === "all" ? fixed.pieces.slice(0, i).map((q) => q.name) : (e.over ?? []);
  const under = fixed.pieces.filter((q) => names.includes(q.name));
  const f = fitCheck(body, p, under, poses);
  const row = f.poses.map((r) => `${r.pose}:${r.crossBody}${r.inside ? `/${r.inside}in` : ""}(${(r.clearanceMin * 1000).toFixed(0)})`).join(" ");
  console.log(`${p.name.padEnd(18)} ${row}`);
});
