// Finish time on a large joined model: the traced test body made longer (traced-large.ts:
// five joined bodies, a framed opening, six windows, ten fasteners, three notch rows of eight,
// 24 rail teeth; about 530 outer edges). The finish step alone must stay under the ceiling,
// end closed, and finish most edges.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject, Stage } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import {
  finishLine,
  finishReport,
  runFinish,
} from "../../../src/core3d/hard/finish.ts";
import type { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { LARGE_ORIGIN_PX, largeBody, largeSteps } from "./traced-large.ts";

const cad = await loadCad();
/** Seconds for the finish step alone (the target on the largest proof is 30 s). */
const CEILING_S = Number(process.env.FINISH_CEILING_S ?? 45);

test(`finish on a large joined model stays under ${CEILING_S} s`, async () => {
  const all = largeSteps(true);
  const fin = all.at(-1)!;
  const steps = all.slice(0, -1);
  const d0 = createDoc({
    name: "t",
    solids: [{ name: "t", kind: "exact" }],
  }).doc;
  const doc = addOps(
    d0,
    steps.map((s) => ({
      id: s.id,
      kind: s.kind,
      solid: "t",
      stage: s.stage as Stage,
      params: s.params as unknown as JsonObject,
      inputs: s.inputs,
      names: [],
    })),
  ).doc;
  const r = await new Rebuilder<HardValue>(
    buildEvaluator(cad, { refs: largeBody(), origin_px: LARGE_ORIGIN_PX }),
  ).rebuild(doc);
  assert.equal(r.ok, true, r.error?.message ?? "");
  const body = r.results.get(fin.inputs[0]!) as Part;
  const t = performance.now();
  const p = runFinish(cad, "fin", body, fin.params);
  const s = (performance.now() - t) / 1000;
  const rep = finishReport(p)!;
  console.log(`${finishLine(rep)}; finish ${s.toFixed(1)} s`);
  assert.ok(rep.closed, finishLine(rep));
  assert.ok(rep.asked > 450, `${rep.asked} edges asked`);
  // every edge is done or refused once (clamped edges are done too)
  assert.equal(rep.done.length + rep.refused.length, rep.asked);
  assert.ok(rep.done.length > 0.85 * rep.asked, finishLine(rep));
  assert.ok(s < CEILING_S, `finish took ${s.toFixed(1)} s`);
  p.dispose();
});
