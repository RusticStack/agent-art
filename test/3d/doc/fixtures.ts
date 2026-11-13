// Shared fixtures: a seeded recipe generator and a fake evaluator (numbers, no geometry).
import { mulberry32 } from "../../../src/base/numeric.js";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type {
  AssetDoc,
  Evaluator,
  OpSpec,
  Stage,
} from "../../../src/core3d/doc/index.ts";

/** A recipe of `n` operations over solids hull (exact), wing (exact), pod (skin). */
export function recipe(n: number, seed = 7): AssetDoc {
  const rnd = mulberry32(seed);
  const solids = ["hull", "wing", "pod"];
  let doc = createDoc({
    name: "testship",
    solids: [
      { name: "hull", kind: "exact" },
      { name: "wing", kind: "exact" },
      { name: "pod", kind: "skin" },
    ],
  }).doc;
  const specs: OpSpec[] = [];
  const per = Math.floor(n / 3);
  for (const [si, s] of solids.entries()) {
    const count = si === 2 ? n - 2 * per : per;
    const ids: string[] = [];
    for (let i = 0; i < count; i++) {
      const stage: Stage =
        i === 0 ? "form" : i >= count - 3 ? "finish" : "features";
      const id = `${s}${i}`;
      const inputs: string[] = [];
      if (i > 0) {
        // Mostly the form step, sometimes an earlier feature: a tree, not one chain.
        const pick =
          rnd() < 0.4 ? ids[Math.floor(rnd() * ids.length)]! : ids[0]!;
        inputs.push(i % 5 === 0 ? `${pick}:r` : pick);
      }
      specs.push({
        id,
        kind: i === 0 ? "base" : "step",
        solid: s,
        stage,
        params: { v: Math.round(rnd() * 1000) / 1000, label: `${s} ${i}` },
        inputs,
        names: [{ role: "r", kind: "region" }],
      });
      ids.push(id);
    }
  }
  doc = addOps(doc, specs).doc;
  return doc;
}

/** Ids downstream of `id` (itself included). */
export function downstream(doc: AssetDoc, id: string): Set<string> {
  const out = new Set([id]);
  for (const o of doc.ops)
    if (o.inputs.some((r) => out.has(r.split(":")[0]!))) out.add(o.id);
  return out;
}

export interface FakeEval extends Evaluator<number> {
  calls: string[];
  released: string[];
}

/** Values are numbers: the param v plus the inputs. Kind "fail" throws. */
export function fakeEvaluator(): FakeEval {
  const calls: string[] = [];
  const released: string[] = [];
  const run = ({
    op,
    params,
    inputs,
  }: Parameters<Evaluator<number>["kinds"][string]>[0]) => {
    calls.push(op.id);
    const v = Number(params["v"] ?? 0);
    return {
      value: v + inputs.reduce((a, i) => a + (i.value ?? 0), 0),
      names: [`${op.id}:made`],
    };
  };
  return {
    calls,
    released,
    kinds: {
      base: run,
      step: run,
      fail: ({ op }) => {
        calls.push(op.id);
        throw new Error(`fake failure at ${op.id}`);
      },
    },
    release: (_v, id) => {
      released.push(id);
    },
  };
}
