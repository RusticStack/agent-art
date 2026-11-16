// No empty replies: a pin that ends inside the body it sits in says how much of it shows, a
// union names a part that lies mostly inside the others, and a finish that refuses more than a
// tenth of its edges says why, grouped by reason. Generated shapes only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { rebuildHard } from "../../../src/core3d/hard/evaluator.ts";
import { featureReply } from "../../../src/core3d/hard/features.ts";
import { finishLine } from "../../../src/core3d/hard/finish.ts";
import type { FinishReport } from "../../../src/core3d/hard/finish.ts";
import { refLines } from "../../../src/core3d/hard/refs.ts";
import type { Part } from "../../../src/core3d/kernel/exact/part.ts";

const cad = await loadCad();

// left plane: u along -z, v along +y, the width along x about `centre`
const cube = (id: string, h: number, v: number, centre = 0) => ({
  id,
  kind: "profile",
  stage: "form",
  params: {
    plane: "left",
    outline: {
      start: [-h, v - h],
      segments: [{ to: [h, v - h] }, { to: [h, v + h] }, { to: [-h, v + h] }],
      close: true,
    },
    width: 2 * h,
    centre,
  },
});
const BLOCK = cube("block", 0.02, 0);

async function run(steps: object[]) {
  const d0 = createDoc({
    name: "t",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  const doc = addOps(
    d0,
    steps.map((s) => {
      const o = s as { inputs?: string[]; params: object; stage: string };
      return {
        ...(s as object),
        solid: "w",
        stage: o.stage as never,
        params: o.params as unknown as JsonObject,
        inputs: o.inputs ?? [],
        names: [],
      } as never;
    }),
  ).doc;
  return rebuildHard(cad, doc, {}, undefined, {});
}

test("a pin that ends inside its body says how much of it stands outside, and warns when nearly none", async () => {
  // half of the pin's length inside the 40 mm block (its side at x = 0.02)
  const r = await run([
    BLOCK,
    {
      id: "pin",
      kind: "pin",
      stage: "features",
      inputs: ["block"],
      params: {
        from: [0.0, 0.0, 0.0],
        to: [0.04, 0.0, 0.0],
        d: 0.004,
        ends: "plain",
      },
    },
  ]);
  const p = r.report.results.get("pin") as Part;
  const reply = featureReply(p) ?? "";
  assert.ok(reply.length > 0, "empty reply");
  assert.match(reply, /(\d+) % of its volume stands outside "block"/, reply);
  const share = Number(/(\d+) % of its volume/.exec(reply)![1]);
  assert.ok(share > 35 && share < 65, reply);
  // wholly inside: a warning line
  const r2 = await run([
    BLOCK,
    {
      id: "pin",
      kind: "pin",
      stage: "features",
      inputs: ["block"],
      params: {
        from: [-0.01, 0.0, 0.0],
        to: [0.01, 0.0, 0.0],
        d: 0.004,
        ends: "plain",
      },
    },
  ]);
  const p2 = r2.report.results.get("pin") as Part;
  assert.ok(
    refLines(p2).some((l) =>
      /warning: pin "pin" lies \d+ % inside "block"/.test(l),
    ),
    refLines(p2).join("\n"),
  );
});

test("a union names a body that lies mostly inside the others, with the faces that show", async () => {
  const r = await run([
    BLOCK,
    cube("nub", 0.005, 0, 0.0175),
    cube("far", 0.005, 0.024),
    {
      id: "all",
      kind: "union",
      stage: "form",
      inputs: ["block", "nub", "far"],
      params: {},
    },
  ]);
  const p = r.report.results.get("all") as Part;
  const lines = refLines(p).join("\n");
  assert.match(
    lines,
    /mostly inside the others, faces that show: nub 1 of 6/,
    lines,
  );
});

test("a finish that refuses more than a tenth of its edges says why in its line, by reason", () => {
  const e = (edge: string, why: string) => ({
    edge,
    kind: "fillet",
    asked: 0.001,
    at: [0, 0, 0] as [number, number, number],
    why,
  });
  const r = {
    step: "fin",
    asked: 10,
    done: [],
    clamped: [],
    refused: [
      e("a|b", "the library refused it at the top"),
      e("c|d", "the library refused it at the front"),
      e("e|f", "a finish applied before it in this step cut into it"),
    ],
    newFaces: 0,
    closed: true,
  } as unknown as FinishReport;
  const line = finishLine(r);
  assert.match(
    line,
    /3 refused \(why: 2 the library refused the size there; 1 a finish applied before it in this step cut into its faces\)/,
    line,
  );
  // a tenth or fewer: the line as before
  const few = { ...r, asked: 30 } as FinishReport;
  assert.doesNotMatch(finishLine(few), /why:/);
});
