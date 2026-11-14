// Advice an agent can act on: a move is a difference with its direction in millimetres, the
// new centre prints apart from the present one, and the face's border under the miss is given
// in the body's coordinates and, for a traced outline, in the picture's pixels.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { fmtMm, fmtPApart } from "../../../src/core3d/hard/features.ts";
import { ORIGIN_PX, tracedBody } from "./traced-body.ts";

const cad = await loadCad();
type S = { id: string; kind: string; inputs?: string[]; params: unknown };
async function build(steps: S[]) {
  const d0 = createDoc({
    name: "f",
    solids: [{ name: "w", kind: "exact" }],
  }).doc;
  const doc = addOps(
    d0,
    steps.map((s) => ({
      id: s.id,
      kind: s.kind,
      solid: "w",
      stage: (s.kind === "profile" ? "form" : "features") as never,
      params: s.params as JsonObject,
      inputs: s.inputs ?? [],
      names: [],
    })),
  ).doc;
  return new Rebuilder<HardValue>(
    buildEvaluator(cad, { refs: tracedBody(), origin_px: ORIGIN_PX }),
  ).rebuild(doc);
}
const guard = {
  id: "guard",
  kind: "profile",
  params: { outline: { ref: "guard" }, width: 0.026 },
};

test("numbers print apart: millimetres with two digits, points with enough decimals", () => {
  assert.equal(fmtMm(0.00064), "0.64 mm");
  assert.equal(fmtMm(0.0123), "12.3 mm");
  assert.equal(
    fmtPApart([0.017, -0.074, 0.16064], [0.017, -0.074, 0.16]),
    "(0.017, -0.074, 0.161)",
  );
  assert.equal(
    fmtPApart([0.017, -0.074, 0.16024], [0.017, -0.074, 0.16]),
    "(0.0170, -0.0740, 0.1602)",
  );
});

test("a small move is a difference with its direction, and the new centre differs from the old", async () => {
  // a 10 mm boss 1 mm short of the guard's top border (picture y 330 -> y -0.0075)
  const r = await build([
    guard,
    {
      id: "fx",
      kind: "boss",
      inputs: ["guard"],
      params: {
        face: "guard:side_left",
        outline: { circle: 0.01 },
        at: [
          { rel: "offset_from", point: [0.013, -0.0115, 0.016], by: [0, 0] },
        ],
        height: 0.001,
      },
    },
  ]);
  assert.ok(r.error);
  const m = r.error!.message;
  const mv = m.match(
    /move its centre ([\d.]+) mm toward (\S+).*?, to (\([^)]*\)) m \(now (\([^)]*\)) m\)/,
  );
  assert.ok(mv, m);
  assert.match(mv![2]!, /-Y/);
  assert.notEqual(mv![3], mv![4]);
  assert.match(
    m,
    /the face ends at \([^)]*\) m there, [\d.]+ mm inside the outline/,
  );
});

test("a traced outline past the face: the border is given in the picture's pixels too", async () => {
  const r = await build([
    guard,
    {
      id: "p",
      kind: "pocket",
      inputs: ["guard"],
      params: {
        outline: { ref: "guard_opening", offset: 0.0045 },
        depth: 0.001,
      },
    },
  ]);
  assert.ok(r.error);
  const m = r.error!.message;
  const px = m.match(
    /In picture "side" \(left view\): the face's border under the miss at px \(([\d.-]+), ([\d.-]+)\), the outline's point past it at px \(([\d.-]+), ([\d.-]+)\)/,
  );
  assert.ok(px, m);
  // the guard's border runs along picture x 470..600 (top y 330, bottom 420, right x 600)
  const [bx, by] = [Number(px![1]), Number(px![2])];
  const onBorder =
    Math.abs(by - 330) < 2 || Math.abs(by - 420) < 2 || Math.abs(bx - 600) < 2;
  assert.ok(onBorder, `border at px (${bx}, ${by})`);
});
