// Proof numbers for the asset document (not product code).
// Run: node docs/plans/3d-replan/handover/P1.1/proof.ts
import {
  patchOps,
  Rebuilder,
  summarize,
} from "../../../../../src/core3d/doc/index.ts";
import { fakeEvaluator, recipe } from "../../../../../test/3d/doc/fixtures.ts";

const big = recipe(1000);
const best = async (fn: () => Promise<number>) => {
  const t: number[] = [];
  for (let i = 0; i < 5; i++) t.push(await fn());
  return Math.min(...t).toFixed(1);
};
const cold = await best(
  async () => (await new Rebuilder(fakeEvaluator()).rebuild(big)).ms,
);
const late = await best(async () => {
  const rb = new Rebuilder(fakeEvaluator());
  await rb.rebuild(big);
  const r = await rb.rebuild(
    patchOps(big, [{ id: big.ops.at(-1)!.id, params: { v: 1 } }]).doc,
  );
  return r.ms;
});
const d200 = recipe(200);
console.log(
  `1000 ops from nothing: ${cold} ms; after one late patch: ${late} ms`,
);
console.log(`stored form of 200 ops: ${JSON.stringify(d200).length} bytes`);
console.log(`summary (${summarize(d200).length} chars):\n${summarize(d200)}`);
