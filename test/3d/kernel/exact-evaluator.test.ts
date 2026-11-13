// The exact kernel serves the asset document's rebuild: each operation kind runs on copies of
// its inputs (cached results never change), names come back with every result, and results
// the cache drops are freed through `release`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import {
  addOps,
  createDoc,
  patchOps,
  Rebuilder,
} from "../../../src/core3d/doc/index.ts";
import { exactEvaluator } from "../../../src/core3d/kernel/exact/evaluator.ts";
import { PROFILE, rect } from "./exact-cases.ts";

const cad = await loadCad();

const recipe = (slotX: number) =>
  addOps(
    createDoc({ name: "receiver", solids: [{ name: "rx", kind: "exact" }] })
      .doc,
    [
      {
        id: "body",
        kind: "extrude",
        solid: "rx",
        stage: "form",
        params: { section: PROFILE as never, distance: 0.04 },
        inputs: [],
        names: [],
      },
      {
        id: "slot",
        kind: "extrude",
        solid: "rx",
        stage: "features",
        params: {
          section: {
            ...rect(slotX, 0.03, 0.012, 0.006),
            plane: "front",
            at: -0.01,
          } as never,
          distance: 0.06,
        },
        inputs: [],
        names: [],
      },
      {
        id: "cut1",
        kind: "cut",
        solid: "rx",
        stage: "features",
        params: {},
        inputs: ["body", "slot"],
        names: [],
      },
      {
        id: "edge",
        kind: "chamfer",
        solid: "rx",
        stage: "finish",
        params: { edges: { rimOf: "slot" }, distance: 0.0005 },
        inputs: ["cut1"],
        names: [],
      },
    ],
  ).doc;

test("rebuild through the exact evaluator: names reported, inputs left as they were, dropped results freed", async () => {
  const ev = exactEvaluator(cad);
  let released = 0;
  const release = ev.release!;
  ev.release = (v, id) => {
    released++;
    release(v, id);
  };
  const rb = new Rebuilder(ev, { keep: 1 });
  const d = recipe(0.1);
  const r1 = await rb.rebuild(d);
  assert.equal(r1.ok, true, r1.error?.message ?? "");
  assert.ok(r1.names.has("body:cap.start"));
  assert.ok(
    [...r1.names.keys()].some((n) => n.startsWith("slot:wall.")),
    [...r1.names.keys()].join(" "),
  );
  assert.ok([...r1.names.keys()].some((n) => n.startsWith("edge:chamfer[")));
  const body = r1.results.get("body")!;
  assert.equal(body.measure().faces, 12, "the cached body is not cut in place");
  const fin = r1.results.get("edge")!;
  assert.equal(fin.unnamedCount, 0);
  assert.equal(fin.measure().closed, true);
  // move the slot: body comes from the cache, the rest runs; with keep 1 the old results are freed
  const r2 = await rb.rebuild(
    patchOps(d, [
      {
        id: "slot",
        params: {
          section: {
            ...rect(0.2, 0.03, 0.012, 0.006),
            plane: "front",
            at: -0.01,
          } as never,
        },
      },
    ]).doc,
  );
  assert.equal(r2.ok, true, r2.error?.message ?? "");
  assert.deepEqual(r2.ran, ["slot", "cut1", "edge"]);
  assert.equal(released, 3);
  const walls = r2.results.get("edge")!.faces({ op: "slot" }).items;
  assert.equal(walls.length, 4);
  const meanX = walls.reduce((a, w) => a + w.centre[0], 0) / walls.length;
  assert.ok(Math.abs(meanX - 0.2) < 1e-6, String(meanX));
  rb.dispose();
  assert.equal(released, 7);
});

test("a kernel refusal stops the rebuild at its operation with the kernel's message", async () => {
  const rb = new Rebuilder(exactEvaluator(cad));
  const d = patchOps(recipe(0.1), [
    { id: "edge", params: { distance: 0.02 } },
  ]).doc;
  const r = await rb.rebuild(d);
  assert.equal(r.ok, false);
  assert.equal(r.error?.id, "edge");
  assert.match(r.error!.message, /largest value that works/);
  rb.dispose();
});
