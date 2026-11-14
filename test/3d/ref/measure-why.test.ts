// A width measured on a second picture says what it proposes for the body's statement (width,
// across), its support and whether it is taken; when no width is found it says why and what
// picture or step would let it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { partMesh } from "../../../src/core3d/place/index.ts";
import { camBasis } from "../../../src/core3d/ref/campairs.ts";
import { measureWidths, shadedRender } from "../../../src/core3d/ref/depth.ts";

const cad = await loadCad();
const d0 = createDoc({ name: "m", solids: [{ name: "w", kind: "exact" }] }).doc;
const doc = addOps(d0, [
  {
    id: "receiver",
    kind: "profile",
    solid: "w",
    stage: "form" as never,
    params: {
      outline: {
        start: [0, 0],
        segments: [{ to: [0.2, 0] }, { to: [0.2, 0.05] }, { to: [0, 0.05] }],
        close: true,
      },
      plane: "left",
      width: 0.03,
    } as JsonObject,
    inputs: [],
    names: [],
  },
]).doc;
const r = await new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(doc);
const mesh = partMesh(cad, r.results.get("receiver") as Part, 0.0001);
const W0 = 1200;
const H0 = 800;
const cam = (az: number, el: number) =>
  camBasis(
    { az, el, roll: 0, fov: 34, distance: 0.42, sx: 0, sy: 0 },
    [0, 0.025, -0.1],
    W0,
    H0,
  );

test("a width found: proposed with its support and taken", () => {
  const B = cam(38, 24);
  const m = measureWidths(mesh, B, shadedRender(mesh, B, W0, H0), {
    bodies: ["receiver"],
  });
  const line = m.bodies[0]!.line;
  assert.match(
    line,
    /proposed: \{ width: 0\.0[23]\d+ \} \(model 30\.0 mm\), support \d+ %: taken/,
  );
});

test("no width from a square side view: the reason and the picture that would show it", () => {
  const B = cam(90, 0);
  const m = measureWidths(mesh, B, shadedRender(mesh, B, W0, H0), {
    bodies: ["receiver"],
  });
  const line = m.bodies[0]!.line;
  assert.match(line, /width not found/);
  assert.match(
    line,
    /Why: .*(looks square at its side|far side's walls face away)/,
  );
  assert.match(line, /proposed: /);
});
