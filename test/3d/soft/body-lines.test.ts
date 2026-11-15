// Lines on any body of a craft: a canopy (not a rails body) with a frame bow across it and a groove
// along its crown, cut after it is built, in their own regions; the craft joined is one valid piece.
// A line that misses the body is refused. Generated shapes only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCraft } from "../../../src/core3d/soft/craft.ts";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { createDoc } from "../../../src/core3d/doc/index.ts";
import { refsOf } from "../../../src/core3d/ref/refset.ts";
import { hullSpec } from "./railshull.ts";

const craft = (lines: Record<string, unknown>) => ({
  bodies: [
    { name: "hull", kind: "rails" as const, spec: hullSpec() as never },
    {
      name: "canopy",
      kind: "canopy" as const,
      material: "glass",
      lines,
      spec: {
        on: "hull",
        row: { rail: "shoulder", from: -1, to: 2 },
        height: 0.22,
        crown: [
          [2, 0],
          [0.8, 0.22],
          [-1, 0.16],
        ],
        n: 1.2,
        facets: { across: 2 },
        fair: { onto: ["shoulder", "top_centre"], length: 1 },
      },
    },
  ],
  join: true,
  compare: "none" as const,
});

test("a canopy with a frame bow across it and a groove along its crown: one valid piece", async () => {
  const k = await MeshKernel.load();
  const refs = refsOf(createDoc({ name: "lines" }).doc);
  const r = buildCraft(
    "craft",
    craft({
      frames: [
        {
          name: "bow",
          line: [
            [-0.3, 0.6],
            [0.3, 0.6],
          ],
          width: 0.04,
          height: 0.02,
          material: "dark",
        },
      ],
      grooves: [
        {
          name: "spine",
          line: [
            [0, -0.6],
            [0, 0.3],
          ],
          width: 0.02,
          depth: 0.006,
        },
      ],
    }),
    { refs, kernel: k },
  );
  assert.ok(r.mesh.check?.ok, r.mesh.check?.message ?? "");
  assert.equal(r.mesh.check?.pieces, 1);
  const names = new Set(r.mesh.regions.map((q) => q.name));
  assert.ok(names.has("canopy:frame.bow~dark"), [...names].join(", "));
  assert.ok([...names].some((n) => n.startsWith("canopy:groove.spine")));
  const text = r.report.join("\n");
  assert.match(
    text,
    /lines on canopy \(each also mirrored across x 0\): .*frame bow/,
  );
  assert.match(text, /groove spine: 0\.02 m wide, 0\.006 m deep/);
});

test("a line that misses the body is refused", async () => {
  const k = await MeshKernel.load();
  const refs = refsOf(createDoc({ name: "lines" }).doc);
  assert.throws(
    () =>
      buildCraft(
        "craft",
        craft({
          frames: [
            {
              name: "far",
              line: [
                [3, 6],
                [4, 6],
              ],
            },
          ],
        }),
        { refs, kernel: k },
      ),
    /frame far does not cross canopy's faces/,
  );
});
