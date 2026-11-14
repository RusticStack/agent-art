// A point read off a picture, for a feature on a face that is not parallel to the picture (a
// bevel): with view it is carried along the picture's view direction onto the face, so the
// feature sits where the picture shows it; without view it goes along the face's own normal.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadCad } from "../../../src/core3d/backends/cad.ts";
import { addOps, createDoc, Rebuilder } from "../../../src/core3d/doc/index.ts";
import type { JsonObject } from "../../../src/core3d/doc/index.ts";
import { buildEvaluator } from "../../../src/core3d/hard/evaluator.ts";
import type { HardValue } from "../../../src/core3d/hard/evaluator.ts";
import { Part } from "../../../src/core3d/kernel/exact/part.ts";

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
  return new Rebuilder<HardValue>(buildEvaluator(cad)).rebuild(doc);
}
// a block 0.2 long, 0.05 high, 0.04 across, with a 12 mm bevel along its top edges
const block = {
  id: "b",
  kind: "profile",
  params: {
    outline: {
      start: [0, 0],
      segments: [{ to: [0.2, 0] }, { to: [0.2, 0.05] }, { to: [0, 0.05] }],
      close: true,
    },
    plane: "left",
    width: 0.04,
    across: { chamfer: 0.012 },
  },
};

async function bevel(): Promise<string> {
  const r = await build([block]);
  assert.equal(r.error, undefined, r.error?.message ?? "");
  const p = r.results.get("b") as Part;
  const f = p
    .faces({})
    .items.find((x) => x.planar && x.normal[0] > 0.5 && x.normal[1] > 0.5);
  assert.ok(f, p.names().join(", "));
  return f!.name;
}

test("a picture point on a bevel: with view it lands where the picture shows it", async () => {
  const face = await bevel();
  // seen from the left: y 0.045 (inside the bevel's 12 mm band), z along the block
  const P: [number, number, number] = [0, 0.045, -0.1];
  const steps = (view: boolean): S[] => [
    block,
    {
      id: "k",
      kind: "boss",
      inputs: ["b"],
      params: {
        face,
        outline: { circle: 0.004 },
        at: [
          {
            rel: "offset_from",
            point: P,
            by: [0, 0],
            ...(view ? { view: "left" } : {}),
          },
        ],
        height: 0.001,
        symmetry: "none",
      },
    },
  ];
  const r = await build(steps(true));
  assert.equal(r.error, undefined, r.error?.message ?? "");
  const top = (r.results.get("k") as Part)
    .faces({})
    .items.find((f) => f.base.startsWith("k:top"))!;
  // the top's centre seen from the left: y and z as stated (the top stands 1 mm out along the
  // bevel's normal, 45 deg: 0.7 mm in y)
  assert.ok(
    Math.abs(top.centre[1] - (0.045 + 0.001 * Math.SQRT1_2)) < 3e-4,
    `y ${top.centre[1]}`,
  );
  assert.ok(Math.abs(top.centre[2] - -0.1) < 1e-4, `z ${top.centre[2]}`);
  // without view the point goes along the bevel's normal: several mm off in y
  const r0 = await build(steps(false));
  if (!r0.error) {
    const t0 = (r0.results.get("k") as Part)
      .faces({})
      .items.find((f) => f.base.startsWith("k:top"))!;
    assert.ok(Math.abs(t0.centre[1] - top.centre[1]) > 0.003);
  } else assert.match(r0.error.message, /view: "<its view>"/);
});

test("view must be a plain view", async () => {
  const face = await bevel();
  const r = await build([
    block,
    {
      id: "k",
      kind: "boss",
      inputs: ["b"],
      params: {
        face,
        outline: { circle: 0.004 },
        at: [
          {
            rel: "offset_from",
            point: [0, 0.045, -0.1],
            by: [0, 0],
            view: "side",
          },
        ],
        height: 0.001,
      },
    },
  ]);
  assert.match(r.error?.message ?? "", /view "side" is not a plain view/);
});
