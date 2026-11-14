// A finish step in the evaluator runs on a new library instance: the part is moved there,
// finished and moved back with every face name, the fine-detail marks and the report; the
// result works in the build's instance (measures, mesh, a later step); the reply says the
// finish instance's peak and what the build's instance holds. The same finish run in place
// gives the same names.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import {
  fineLines,
  finishReport,
  runFinish,
} from "../../../src/core3d/hard/finish.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { partMesh } from "../../../src/core3d/place/index.ts";

const cad = await loadCad();

const STEPS = [
  {
    id: "block",
    kind: "profile",
    stage: "form",
    params: {
      outline: {
        start: [0, 0],
        segments: [{ to: [0.06, 0] }, { to: [0.06, 0.03] }, { to: [0, 0.03] }],
        close: true,
      },
      plane: "left",
      width: 0.03,
    },
    inputs: [],
  },
  {
    id: "hole",
    kind: "pocket",
    stage: "features",
    params: {
      face: "block:side_left",
      outline: { rect: [0.02, 0.01] },
      depth: 0.004,
    },
    inputs: ["block"],
  },
  {
    id: "fin",
    kind: "finish",
    stage: "finish",
    params: { rules: [{ chamfer: 0.001, edges: "outer" }], clamp: true },
    inputs: ["hole"],
  },
];

test("finish in the evaluator runs on a new instance and comes back whole", async () => {
  const d0 = createDoc({
    name: "r",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  const doc = addOps(
    d0,
    STEPS.map((s) => ({
      ...s,
      solid: "w",
      params: s.params as unknown as JsonObject,
      names: [],
    })) as never,
  ).doc;
  const rb = new Rebuilder<HardValue>(buildEvaluator(cad));
  const r = await rb.rebuild(doc);
  assert.ok(r.ok, r.error?.message ?? "");
  const p = r.results.get("fin") as Part;
  assert.ok(p instanceof Part);
  assert.equal(p.cad, cad, "the result lives in the build's instance");
  const rep = finishReport(p)!;
  assert.ok(rep, "report kept");
  assert.ok(rep.closed && rep.done.length >= 12, `${rep.done.length} done`);
  assert.ok(rep.build! > 0 && rep.peak! > 0, "both sizes");
  const line = fineLines(rep).join("\n");
  assert.match(
    line,
    /finish took [\d.]+ s; library memory peak [\d.]+ GB on a new library instance \(the build's holds [\d.]+ GB; moving the part there and back [\d.]+ s\)/,
  );
  // the same finish in place names the same faces
  const input = r.results.get("hole") as Part;
  const q = runFinish(cad, "fin", input, STEPS[2].params);
  assert.deepEqual(
    [...new Set(p.names())].sort(),
    [...new Set(q.names())].sort(),
  );
  // the moved part measures and meshes in the build's instance
  const m = p.measure();
  assert.ok(m.closed && m.solids === 1);
  assert.ok(Math.abs(m.volume - q.measure().volume) < 1e-12);
  assert.ok(partMesh(cad, p).triangles.length > 0);
  q.dispose();
  rb.dispose();
});

test("pack and unpack keep names, fine marks and the log", async () => {
  const a = Part.extrude(cad, {
    id: "a",
    section: { circle: { center: [0, 0], radius: 0.01 }, plane: "front" },
    distance: 0.02,
  });
  a.fine.set("kn", "knurl");
  const other = await cad.sibling();
  const b = Part.unpack(other, a.pack());
  assert.deepEqual(b.names().sort(), a.names().sort());
  assert.equal(b.fine.get("kn"), "knurl");
  assert.equal(b.log.length, a.log.length);
  // the first instance still works after the second made shapes
  const c = Part.unpack(cad, b.pack());
  assert.deepEqual(c.names().sort(), a.names().sort());
  assert.ok(c.measure().closed);
  b.dispose();
  c.dispose();
  a.dispose();
});
