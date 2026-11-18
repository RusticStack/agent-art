// P7.11 (development time): fit of library pieces in every test pose, fairness and lame overlap.
// node fit.ts <sex> <module.ts> <export> [names...]
import { wearBody } from "../../../../../src/core3d/human/wear/body.ts";
import { allPoses, fitCheck } from "../../../../../src/core3d/human/wear/fit.ts";
import { buildArmour } from "../../../../../src/core3d/human/wear/armour/plate.ts";
import { fairness, lameOverlap } from "../../../../../src/core3d/human/wear/armour/check.ts";
import { fixArmour } from "../../../../../src/core3d/human/wear/armour/fix.ts";
import { pathToFileURL } from "node:url";
import path from "node:path";

const [sex, mod, exp, ...names] = process.argv.slice(2);
const body = wearBody(sex as "male");
const poses = allPoses(body);
const lib = (await import(pathToFileURL(path.resolve(mod)).href))[exp];
for (const n of names.length ? names : Object.keys(lib)) {
  let p = buildArmour(body, lib[n]);
  if (!process.env.NOFIX) {
    const t = performance.now();
    const fx = fixArmour(body, p, { poses });
    p = fx.piece;
    console.log(fx.reply, `${Math.round(performance.now() - t)} ms`);
  }
  const f = fitCheck(body, p, [], poses);
  console.log(f.reply);
  const fa = fairness(body, p);
  console.log(`  fairness: plate mean ${fa.plateMean.toFixed(1)} deg max ${fa.plateMax.toFixed(1)}, body mean ${fa.bodyMean.toFixed(1)} deg`);
  if (p.overlapEdge.length)
    for (const o of lameOverlap(body, p, poses))
      console.log(`  overlap ${o.pose}: ${o.kept.map((k) => k.toFixed(2)).join(" ")} worst ${(o.worst * 1000).toFixed(1)} mm`);
}
