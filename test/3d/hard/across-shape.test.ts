// A body that is not a slab, in one statement: the across section of a side outline stated as
// widths at heights seen from the front (bevelled shoulders, a stepped side), measured from the
// outline's own bottom and top; with a swell it also tapers along the length.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { refLines } from "../../../src/core3d/hard/refs.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { partMesh } from "../../../src/core3d/place/index.ts";

const cad = await loadCad();
function build(params: object) {
  const d = createDoc({
    name: "t",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  const doc = addOps(d, [
    {
      id: "housing",
      kind: "profile",
      solid: "w",
      stage: "form",
      params: params as JsonObject,
      inputs: [],
      names: [],
    },
  ]).doc;
  return new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(doc);
}
// a side outline 0.4 m long, 0.1 m high (y 0 to 0.1), drawn in the left plane
const outline = {
  start: [-0.2, 0],
  segments: [{ to: [0.2, 0] }, { to: [0.2, 0.1] }, { to: [-0.2, 0.1] }],
  close: true,
};
/** Half the widest x of the mesh vertices at height y (within 0.1 mm), over z in [z0, z1]. */
function halfWidthAt(p: Part, y: number, z0 = -1, z1 = 1): number {
  const m = partMesh(cad, p);
  let w = 0;
  for (let i = 0; i < m.positions.length; i += 3) {
    const [x, yy, z] = [
      m.positions[i]!,
      m.positions[i + 1]!,
      m.positions[i + 2]!,
    ];
    if ((Number.isNaN(y) || Math.abs(yy - y) < 1e-4) && z >= z0 && z <= z1)
      w = Math.max(w, Math.abs(x));
  }
  return w;
}

test("bevelled shoulders and a stepped side from widths at heights, one statement", async () => {
  const r = await build({
    outline,
    width: 0.084,
    across: {
      shape: [
        [0.07, "bottom"],
        [0.07, 0.03],
        [0.084, 0.03],
        [0.084, -0.012],
        [0.06, "top"],
      ],
    },
  });
  assert.ok(r.ok, r.error?.message ?? "");
  const p = r.results.get("housing") as Part;
  assert.ok(p.measure().closed);
  // lower part 70 mm wide, upper part 84 mm, top 60 mm (the shoulders bevel 12 mm down)
  assert.ok(Math.abs(halfWidthAt(p, 0) - 0.035) < 2e-4, `${halfWidthAt(p, 0)}`);
  assert.ok(
    Math.abs(halfWidthAt(p, 0.1) - 0.03) < 2e-4,
    `${halfWidthAt(p, 0.1)}`,
  );
  assert.ok(Math.abs(halfWidthAt(p, 0.088) - 0.042) < 2e-4);
  // the flat sides keep their names; the shaped faces are listed
  assert.ok(p.names().includes("housing:side_left"), p.names().join(" "));
  const reply = refLines(p).join(" ");
  assert.match(reply, /across shape: \d+ shaped faces \(.*ledge/);
  assert.match(reply, /slope/);
});

test("with a swell the shaped body also tapers along its length", async () => {
  const r = await build({
    outline,
    width: 0.084,
    across: {
      shape: [
        [0.084, "bottom"],
        [0.084, -0.012],
        [0.06, "top"],
      ],
    },
    swell: [
      { at: -0.2, width: 0.084 },
      { at: 0.2, width: 0.05 },
    ],
    blend: "linear",
  });
  assert.ok(r.ok, r.error?.message ?? "");
  const p = r.results.get("housing") as Part;
  assert.ok(p.measure().closed);
  // u = -z in the left plane: the wide end at z = +0.2, the narrow end at z = -0.2
  const wide = halfWidthAt(p, NaN, 0.15, 0.21);
  const narrow = halfWidthAt(p, NaN, -0.21, -0.15);
  assert.ok(wide > narrow + 0.01, `${wide} vs ${narrow}`);
});

test("a row outside the outline's height is refused with the range", async () => {
  const r = await build({
    outline,
    width: 0.084,
    across: {
      shape: [
        [0.084, "bottom"],
        [0.06, 0.15],
      ],
    },
  });
  assert.match(
    r.error?.message ?? "",
    /outside the outline's height 0\.1 m.*give at between 0 and 0\.1/s,
  );
});
