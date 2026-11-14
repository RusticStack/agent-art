// The widths of flat bodies from several pictures in one call: both sides in one picture; the
// near side in each of two opposite pictures; one side only, said so, with its uncertainty.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { HardBuilder } from "../../../src/core3d/hard/build.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";
import { partMesh } from "../../../src/core3d/place/index.ts";
import { camBasis } from "../../../src/core3d/ref/campairs.ts";
import { shadedRender } from "../../../src/core3d/ref/depth.ts";
import { widthTable } from "../../../src/core3d/ref/width-table.ts";

const cad = await loadCad();
const body = (width: number) =>
  addOps(createDoc({ name: "m", solids: [{ name: "w", kind: "exact" }] }).doc, [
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
        width,
      } as JsonObject,
      inputs: [],
      names: [],
    },
  ]).doc;
const meshOf = async (w: number) => {
  const r = await new HardBuilder(cad).build(body(w));
  return partMesh(cad, r.results.get("receiver") as Part, 0.0001);
};
// the picture's body is 30 mm wide; the model stands at 30 mm too
const truth = await meshOf(0.03);
const W0 = 1200;
const H0 = 800;
const view = (name: string, az: number, el: number) => {
  const basis = camBasis(
    { az, el, roll: 0, fov: 34, distance: 0.42, sx: 0, sy: 0 },
    [0, 0.025, -0.1],
    W0,
    H0,
  );
  return { name, basis, picture: shadedRender(truth, basis, W0, H0) };
};

test("both sides, two near sides, one side: each said with its uncertainty", () => {
  const both = widthTable(truth, [view("quarter", 38, 24)]);
  const r0 = both.rows[0]!;
  assert.equal(r0.basis, "both sides", r0.line);
  assert.ok(Math.abs(r0.width! - 0.03) < 0.0015, r0.line);
  assert.match(both.lines[0]!, /widths from 1 picture/);
  // square side views: each sees only its near side
  const L = view("L", 90, 0);
  const R = view("R", -90, 0);
  const one = widthTable(truth, [L]).rows[0]!;
  assert.equal(one.basis, "one side", one.line);
  assert.match(
    one.line,
    /one side only: the \+x side in L .*doubled about the centre/,
  );
  assert.ok(one.uncertainty! >= 0.0006);
  const two = widthTable(truth, [L, R]).rows[0]!;
  assert.equal(two.basis, "two near sides", two.line);
  assert.ok(Math.abs(two.width! - 0.03) < 0.0015, two.line);
  assert.match(two.line, /the \+x side in L .* and the -x side in R/);
  assert.match(two.line, /proposed: \{ width: 0\.0[23]\d+ \}/);
});
