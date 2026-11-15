// A canopy on a rails body's row whose back does not close but runs onto the host's rails behind
// it (a raised spine faired into the hull): one closed valid piece when joined, the walls limit
// judged on the canopy proper, a refusal naming the stations and the angle.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCraft } from "../../../src/core3d/soft/craft.ts";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { createDoc } from "../../../src/core3d/doc/index.ts";
import { refsOf } from "../../../src/core3d/ref/refset.ts";
import { hullSpec } from "./railshull.ts";
import { materialCounts } from "../../../src/core3d/soft/rails-paint.ts";

const craft = (walls?: number) => ({
  bodies: [
    { name: "hull", kind: "rails" as const, spec: hullSpec() as never },
    {
      name: "canopy",
      kind: "canopy" as const,
      material: "glass",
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
        ...(walls ? { walls } : {}),
      },
    },
  ],
  join: true,
  compare: "none" as const,
});

test("a canopy's back runs onto the hull's rails behind it: one closed valid piece", async () => {
  const k = await MeshKernel.load();
  const refs = refsOf(createDoc({ name: "fair" }).doc);
  const r = buildCraft("craft", craft(), { refs, kernel: k });
  assert.ok(r.mesh.check?.ok, r.mesh.check?.message ?? "");
  assert.equal(r.mesh.check?.pieces, 1);
  const text = r.report.join("\n");
  assert.match(
    text,
    /its back runs onto hull's shoulder, top_centre at its station z -2 \(1 m behind its back\)/,
  );
  // 4 canopy stations on the row and one more on the hull behind it
  assert.match(text, /canopy canopy: faceted, 5 stations across its length/);
  // the body's material on every canopy triangle, carried through the join
  assert.ok((materialCounts(r.mesh).get("glass") ?? 0) > 0);
  assert.match(text, /canopy: material: every triangle glass/);
});

test("too steep a canopy is refused with the stations and the angle", async () => {
  const k = await MeshKernel.load();
  const refs = refsOf(createDoc({ name: "fair" }).doc);
  assert.throws(
    () => buildCraft("craft", craft(20), { refs, kernel: k }),
    /its panels stand at up to [\d.]+ deg from level \(over 20\) between its stations at z -1 and 0/,
  );
});
