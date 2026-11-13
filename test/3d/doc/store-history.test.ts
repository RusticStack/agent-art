import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mulberry32 } from "../../../src/base/numeric.js";
import { folderStore } from "../../../src/base/store.js";
import {
  addOps,
  current,
  DocError,
  docKey,
  historyLines,
  listDocs,
  listSolid,
  loadDoc,
  moveOp,
  patchOps,
  record,
  redo,
  removeOps,
  rename,
  saveDoc,
  startHistory,
  summarize,
  SUMMARY_LIMIT,
  undo,
  validate,
} from "../../../src/core3d/doc/index.ts";
import type { AssetDoc, EditResult } from "../../../src/core3d/doc/index.ts";
import { recipe } from "./fixtures.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "asset-doc-"));

test("store: the round trip is exact and the stored form is readable JSON", () => {
  const store = folderStore(tmp());
  const d = recipe(200);
  const key = saveDoc(store, d);
  assert.equal(key, "assets3d/testship.json");
  assert.deepEqual(loadDoc(store, "testship"), d);
  assert.deepEqual(listDocs(store), ["testship"]);
  const text = new TextDecoder().decode(store.readBytes(key)!);
  assert.match(text, /"format":"agent-art.asset3d","version":1/);
});

test("store: an older format version is refused with a clear message", () => {
  const store = folderStore(tmp());
  const d = recipe(10);
  store.writeJSON(docKey(d.name), { ...d, version: 0 });
  assert.throws(
    () => loadDoc(store, d.name),
    (e: unknown) => {
      assert.ok(e instanceof DocError);
      assert.match(
        e.message,
        /saved in format version 0; this build reads version 1 only and has no migration yet/,
      );
      return true;
    },
  );
  assert.throws(() => loadDoc(store, "missing"), /no asset "missing"/);
});

test("history: undo, redo and short lines", () => {
  const d0 = recipe(20);
  let h = startHistory({
    doc: d0,
    change: { edit: "create", ids: [], text: "created testship" },
  });
  h = record(h, patchOps(current(h), [{ id: "hull1", params: { v: 1 } }]));
  h = record(h, rename(current(h), "hull1", "nose"));
  assert.equal(current(h).ops[1]!.id, "nose");
  h = undo(h, 2);
  assert.deepEqual(current(h), d0);
  h = redo(h);
  assert.equal(current(h).ops[1]!.params["v"], 1);
  assert.deepEqual(historyLines(h), [
    "  0 created testship",
    "> 1 patched hull1 v=1",
    "  2 renamed hull1 to nose (undone)",
  ]);
  assert.throws(() => undo(h, 5), /only 1 edit to undo/);
  assert.throws(() => redo(h, 2), /only 1 undone edit/);
});

test("summary of the 200-operation document stays under the limit; one solid is listed whole", () => {
  const d = recipe(200);
  const s = summarize(d);
  assert.ok(s.length < SUMMARY_LIMIT, `${s.length} chars`);
  assert.match(s, /solid hull \(exact\): form 1, features 62, finish 3/);
  assert.match(s, /200 region/);
  const l = listSolid(d, "pod");
  assert.equal(l.split("\n").length, 69);
  assert.match(l, /^pod1 step features <- pod0 /m);
});

// Property: random edit sequences with explicit seeds keep the document valid, and undoing
// everything returns the first document exactly.
for (const seed of [3, 17, 29, 101, 977]) {
  test(`property: random edits stay valid and undo all returns the first document (seed ${seed})`, () => {
    const rnd = mulberry32(seed);
    const pick = <T>(a: T[]): T => a[Math.floor(rnd() * a.length)]!;
    const first: AssetDoc = recipe(40, seed);
    let h = startHistory({
      doc: first,
      change: { edit: "create", ids: [], text: "start" },
    });
    let made = 0;
    let applied = 0;
    for (let step = 0; step < 120; step++) {
      const d = current(h);
      const op = pick(d.ops);
      let r: EditResult | null = null;
      try {
        const choice = rnd();
        if (choice < 0.3)
          r = patchOps(d, [
            { id: op.id, params: { v: Math.round(rnd() * 100) } },
          ]);
        else if (choice < 0.5)
          r = addOps(d, [
            {
              id: `n${made++}`,
              kind: "step",
              solid: op.solid,
              stage: pick(["features", "finish"] as const),
              inputs: [op.id],
            },
          ]);
        else if (choice < 0.65) r = removeOps(d, [op.id]);
        else if (choice < 0.8) {
          const same = d.ops.filter(
            (o) =>
              o.solid === op.solid && o.stage === op.stage && o.id !== op.id,
          );
          if (same.length)
            r = moveOp(
              d,
              op.id,
              rnd() < 0.5
                ? { before: pick(same).id }
                : { after: pick(same).id },
            );
        } else if (choice < 0.9) r = rename(d, op.id, `m${made++}`);
        else if (h.at > 0) h = undo(h);
      } catch (e) {
        assert.ok(
          e instanceof DocError,
          `only DocError refusals, got ${String(e)}`,
        );
      }
      if (r) {
        h = record(h, r);
        applied++;
      }
      validate(current(h));
    }
    assert.ok(applied > 30, `${applied} edits applied`);
    h = undo(h, h.at);
    assert.deepEqual(current(h), first);
  });
}
