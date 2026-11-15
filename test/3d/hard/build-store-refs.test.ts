// The build's cache keys hold what a statement reads besides its params: a traced outline
// restated under the same name rebuilds (in memory and from the disk store), and so does a
// picture whose scale changed; an unchanged outline is reused.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import { HardBuilder, readsOf } from "../../../src/core3d/hard/build.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { addOutline, segsFromPx } from "../../../src/core3d/ref/refset.ts";

const cad = await loadCad();

/** A tracing state: one picture at `mpp` metres per px, a square outline "plate" w x 40 px. */
function tracing(w: number, mpp = 0.001) {
  let d: any = createDoc({
    name: "t",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  d = {
    ...d,
    references: {
      pictures: [
        {
          name: "pic",
          file: "pic.png",
          view: "left",
          mirrored: false,
          kind: "drawn",
          size_px: [200, 200],
          scale: {
            from: [0, 0],
            to: [100, 0],
            metres: 100 * mpp,
            metres_per_px: mpp,
          },
        },
      ],
      outlines: [],
    },
  };
  const px = [
    [50, 50, 50 + w, 50],
    [50 + w, 50, 50 + w, 90],
    [50 + w, 90, 50, 90],
    [50, 90, 50, 50],
  ];
  return addOutline(d, {
    name: "plate",
    picture: "pic",
    closed: true,
    made_by: "agent",
    simplify_px: 1,
    segments: segsFromPx(px),
  }).result.doc;
}

const doc = addOps(
  createDoc({ name: "s", solids: [{ name: "w", kind: "exact" }] }).doc,
  [
    {
      id: "plate",
      kind: "profile",
      solid: "w",
      stage: "form",
      params: { outline: { ref: "plate" }, width: 0.01, across: "flat" },
      inputs: [],
      names: [],
    },
  ],
).doc;

const volume = (r: { results: Map<string, unknown> }) => {
  const p = r.results.get("plate");
  return p instanceof Part ? p.measure().volume * 1e6 : NaN;
};

test("a traced outline restated under the same name rebuilds from the disk store", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "store-refs-"));
  try {
    const run = async (w: number, mpp?: number) => {
      const b = new HardBuilder(cad, {
        refs: tracing(w, mpp),
        origin_px: [100, 100],
        disk: dir,
      });
      const r = await b.build(doc);
      const v = volume(r);
      b.dispose();
      return { ran: r.ran.length, v };
    };
    const a = await run(40);
    assert.equal(a.ran, 1);
    assert.ok(Math.abs(a.v - 16) < 0.05, `${a.v}`);
    // the same outline: read from the store
    const same = await run(40);
    assert.equal(same.ran, 0);
    // 60 px wide under the same name: built again, 24 cm3 (before: 0 ran, 16 cm3)
    const wide = await run(60);
    assert.equal(wide.ran, 1);
    assert.ok(Math.abs(wide.v - 24) < 0.05, `${wide.v}`);
    // the picture's scale doubled: built again, four times the face
    const big = await run(40, 0.002);
    assert.equal(big.ran, 1);
    assert.ok(Math.abs(big.v - 64) < 0.2, `${big.v}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("what a statement reads: its outlines, pictures, and the faces of statements it does not take", () => {
  const op = (params: unknown, inputs: string[] = []) =>
    ({
      id: "s",
      kind: "pocket",
      solid: "w",
      stage: "features",
      params,
      inputs,
      names: [],
    }) as never;
  const refs = tracing(40);
  const r1 = readsOf(op({ outline: { ref: "plate" } }), { refs }, []);
  const r2 = readsOf(
    op({ outline: { ref: "plate" } }),
    { refs: tracing(60) },
    [],
  );
  assert.notDeepEqual(r1, r2);
  // a picture point reads every picture
  const pp = readsOf(
    op({ at: { point: [10, 10], picture: "pic" } }),
    { refs },
    [],
  );
  assert.ok(JSON.stringify(pp).includes("metres_per_px"));
  // a face of "x" named, "x" not an input: its key is read; as an input it is not repeated
  const e = [{ id: "x", key: "k1" }];
  assert.ok(
    JSON.stringify(readsOf(op({ face: "x:top" }, ["base"]), {}, e)).includes(
      "k1",
    ),
  );
  assert.ok(
    !JSON.stringify(readsOf(op({ face: "x:top" }, ["x"]), {}, e)).includes(
      "k1",
    ),
  );
  assert.deepEqual(readsOf(op({ depth: 0.001 }), {}, e), []);
});
