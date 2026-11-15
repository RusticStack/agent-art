// P2.22: where the finish's time goes on a generated solid of the weapon's size: a base with 30
// bevelled blocks standing into its top and two blocks 0.5 mm over it, joined by a union that
// welds gaps (weld 0.8 mm), finished with a 0.6 mm chamfer on the outer edges. One process:
//   1. cold, finish part by part (the welds made on the parts first);
//   2. warm, a late change (the last block 3 mm higher);
//   3. warm, the same change undone, finish: "later" (the draft);
//   4. cold, per_part: false (the joined part finished whole: what the fallback costs);
// each with its time, the statements that ran and their times, the solid's volume and faces, and
// the joined finish's stages. Run: node docs/plans/3d-replan/handover/P2.22/finish-proof.ts [n]
import { loadCad } from "../../../../../src/core3d/backends/cad.ts";
import {
  HardBuilder,
  buildReply,
} from "../../../../../src/core3d/hard/build.ts";
import { finishReport } from "../../../../../src/core3d/hard/finish.ts";
import { Part } from "../../../../../src/core3d/kernel/exact/part.ts";
import {
  docOf,
  weldSteps,
} from "../../../../../test/3d/hard/through-helpers.ts";

const n = Number(process.argv[2] ?? 15);
const cad = await loadCad();
const s = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const solid = (p: unknown) => {
  if (!(p instanceof Part)) return "no part";
  const m = p.measure();
  return `volume ${m.volume.toExponential(6)} m3, ${m.faces} faces, ${m.solids} solid(s), ${m.closed ? "closed" : "NOT closed"}`;
};
async function run(
  title: string,
  b: HardBuilder,
  steps: ReturnType<typeof weldSteps>,
  o = {},
) {
  const t = performance.now();
  const r = await b.build(docOf(steps), o);
  const ms = performance.now() - t;
  const fin = r.ran
    .filter((x) => x.id.startsWith("fin["))
    .reduce((a, x) => a + x.ms, 0);
  const union = r.ran
    .filter((x) => x.id === "all")
    .reduce((a, x) => a + x.ms, 0);
  const whole = r.ran
    .filter((x) => x.id === "fin")
    .reduce((a, x) => a + x.ms, 0);
  const other = r.ran
    .filter((x) => !x.id.startsWith("fin") && x.id !== "all")
    .reduce((a, x) => a + x.ms, 0);
  console.log(
    `== ${title}: ${s(ms)}; ${r.ran.length} ran: parts and features ${s(other)}, part finishes ${s(fin)}, union ${s(union)}${whole ? `, the joined part's finish ${s(whole)}` : ""}`,
  );
  console.log(`   ${solid(r.results.get(r.last ?? ""))}`);
  const slow = [...r.ran].sort((a, x) => x.ms - a.ms).slice(0, 5);
  console.log(
    `   slowest: ${slow.map((x) => `${x.id} ${s(x.ms)}`).join(", ")}`,
  );
  for (const l of buildReply(r)) console.log(`   ${l.slice(0, 600)}`);
  const p = r.results.get(r.last ?? "");
  const rep = p instanceof Part ? finishReport(p) : undefined;
  if (rep?.stages)
    console.log(
      `   stages: ${rep.stages.map((x) => `${x.stage} ${s(x.ms)}`).join(", ")}`,
    );
  return r;
}
console.log(
  `model: ${2 * n + 3} parts (base, ${2 * n} blocks, 2 blocks over a 0.5 mm gap), weld 0.8 mm, chamfer 0.6 mm outer`,
);
const b = new HardBuilder(cad);
await run("1. cold, part by part", b, weldSteps(0.05, true, n));
await run(
  "2. warm, late change (last block 3 mm higher)",
  b,
  weldSteps(0.053, true, n),
);
await run(
  '3. warm, the change undone, finish: "later"',
  b,
  weldSteps(0.05, true, n),
  { finish: "later" },
);
b.dispose();
const w = new HardBuilder(cad, { perPart: false });
await run(
  "4. cold, per_part: false (the joined part finished whole)",
  w,
  weldSteps(0.05, true, n),
);
w.dispose();
