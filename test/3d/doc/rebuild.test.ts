import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addOps,
  current,
  patchOps,
  Rebuilder,
  rebuildLine,
  record,
  startHistory,
  undo,
} from "../../../src/core3d/doc/index.ts";
import { downstream, fakeEvaluator, recipe } from "./fixtures.ts";

test("rebuild: 200 operations run once, then all come from the cache", async () => {
  const ev = fakeEvaluator();
  const rb = new Rebuilder(ev);
  const d = recipe(200);
  const r1 = await rb.rebuild(d);
  assert.equal(r1.ok, true);
  assert.equal(r1.ran.length, 200);
  assert.equal(r1.results.size, 200);
  assert.equal(r1.names.get("hull3:made"), "hull3");
  assert.equal(r1.names.get("pod0:r"), "pod0");
  const r2 = await rb.rebuild(d);
  assert.deepEqual([r2.ran.length, r2.reused], [0, 200]);
});

test("rebuild: an early patch runs only its downstream; a late patch runs one", async () => {
  const ev = fakeEvaluator();
  const rb = new Rebuilder(ev);
  const d = recipe(200);
  await rb.rebuild(d);
  const early = "hull1";
  const p = patchOps(d, [{ id: early, params: { v: 99 } }]).doc;
  const r = await rb.rebuild(p);
  const want = downstream(p, early);
  assert.ok(want.size > 1 && want.size < 200, `downstream size ${want.size}`);
  assert.deepEqual(new Set(r.ran), want);
  const last = p.ops.at(-1)!.id;
  const r2 = await rb.rebuild(
    patchOps(p, [{ id: last, params: { v: 5 } }]).doc,
  );
  assert.deepEqual(r2.ran, [last]);
  assert.match(rebuildLine(r2), /^rebuilt: 1 ran, 199 cached/);
});

test("undo restores the document and the cached results are used again", async () => {
  const ev = fakeEvaluator();
  const rb = new Rebuilder(ev);
  const first = recipe(200);
  let h = startHistory({
    doc: first,
    change: { edit: "create", ids: [], text: "start" },
  });
  const r0 = await rb.rebuild(current(h));
  h = record(h, patchOps(current(h), [{ id: "wing2", params: { v: 7 } }]));
  await rb.rebuild(current(h));
  h = undo(h);
  assert.deepEqual(current(h), first);
  const r = await rb.rebuild(current(h));
  assert.deepEqual([r.ran.length, r.reused], [0, 200]);
  assert.deepEqual(r.results, r0.results);
});

test("a failing operation stops the rebuild at its id; results before it stay", async () => {
  const ev = fakeEvaluator();
  const rb = new Rebuilder(ev);
  const d = addOps(recipe(30), [
    {
      id: "broken",
      kind: "fail",
      solid: "wing",
      stage: "features",
      inputs: ["wing0"],
    },
  ]).doc;
  const at = d.ops.findIndex((o) => o.id === "broken");
  assert.ok(at > 0 && at < d.ops.length - 1, "failure sits in the middle");
  const r = await rb.rebuild(d);
  assert.equal(r.ok, false);
  assert.equal(r.error!.id, "broken");
  assert.match(rebuildLine(r), /failed at "broken": fake failure at broken/);
  assert.equal(r.results.size, at);
  assert.ok(!r.results.has("broken"));
  const unknown = await rb.rebuild(
    patchOps(d, [{ id: "broken", kind: "warp" }]).doc,
  );
  assert.match(
    unknown.error!.message,
    /no evaluator for kind "warp"; known kinds: base, step, fail/,
  );
});

test("dropped cache entries are released exactly once", async () => {
  const ev = fakeEvaluator();
  const rb = new Rebuilder(ev, { keep: 1 });
  const d = recipe(30);
  await rb.rebuild(d);
  const last = d.ops.at(-1)!.id;
  await rb.rebuild(patchOps(d, [{ id: last, params: { v: 3 } }]).doc);
  assert.deepEqual(ev.released, [last]);
  rb.dispose();
  assert.equal(ev.released.length, 31);
  assert.equal(rb.size, 0);
});
