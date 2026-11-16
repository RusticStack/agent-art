// The compare service meshes a document as meshDocument does: a statement's mesh rule changes the
// compared mesh (and a changed rule is not answered from the mesh of the earlier rule).
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { Rebuilder } from "../../../src/core3d/doc/rebuild.ts";
import { documentEvaluator } from "../../../src/core3d/compare/document.ts";

const cad = await loadCad();
const docOf = (mesh?: unknown) =>
  addOps(
    createDoc({ name: "cm", solids: [{ name: "w", kind: "exact" }] }).doc,
    [
      {
        id: "rod",
        kind: "turned",
        solid: "w",
        stage: "form" as never,
        inputs: [],
        names: [],
        params: {
          axis: [
            [0, 0, 0],
            [0, 0, 0.1],
          ],
          stations: [
            { at: 0, d: 0.03 },
            { at: 0.1, d: 0.03 },
          ],
          ...(mesh ? { mesh } : {}),
        } as unknown as JsonObject,
      },
    ],
  ).doc;

test("a mesh rule on a statement reaches the compared mesh", async () => {
  const ev = await documentEvaluator(cad);
  const rb = new Rebuilder(ev.evaluator);
  const plain = docOf();
  const r0 = await rb.rebuild(plain);
  const n0 = ev.meshOf(r0, plain).triangles.length / 3;
  const fine = docOf({ tolerance: 0.00002, angle: 0.05 });
  const r1 = await rb.rebuild(fine);
  const n1 = ev.meshOf(r1, fine).triangles.length / 3;
  assert.ok(n1 > 2 * n0, `${n1} with the rule, ${n0} without`);
  // the same part with the rule taken away again: the plain mesh
  const n2 = ev.meshOf(r1, plain).triangles.length / 3;
  assert.equal(n2, n0);
});
