// Other bodies on a rails body: the faceted canopy with its foot on a stated rail over a stretch of
// stations (one canopy station per hull station, its foot on the hull's rail edges), drawn lines (a
// hatch outline and a seam) laid on the rails panels, joined in one craft.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCraft } from "../../../src/core3d/soft/craft.ts";
import { MeshKernel } from "../../../src/core3d/kernel/mesh/index.ts";
import { createDoc } from "../../../src/core3d/doc/index.ts";
import { refsOf } from "../../../src/core3d/ref/refset.ts";
import { planeDistance } from "../../../src/core3d/kernel/mesh/drape.ts";
import { hullSpec } from "./railshull.ts";

test("a faceted canopy on a rail row and drawn lines on a rails hull, joined", async () => {
  const k = await MeshKernel.load();
  const refs = refsOf(createDoc({ name: "rails" }).doc);
  const hull = hullSpec({
    drawn: [
      {
        name: "hatch",
        line: [
          [0.5, -2.6],
          [0.75, -2.6],
          [0.75, -1.4],
          [0.5, -1.4],
          [0.5, -2.6],
        ],
      },
      {
        name: "seam",
        line: [
          [0.6, 2.5],
          [1.0, -1],
        ],
        kind: "sunk",
        by: 0.01,
      },
    ],
  });
  const r = buildCraft(
    "craft",
    {
      bodies: [
        { name: "hull", kind: "rails", spec: hull as never },
        {
          name: "canopy",
          kind: "canopy",
          spec: {
            on: "hull",
            row: { rail: "shoulder", from: -1, to: 2 },
            height: 0.22,
            crown: { peak: 0.8, front: 25, back: 20 },
            n: 0.9,
            facets: { across: 2 },
          },
        },
      ],
      join: true,
      compare: "none",
    },
    { refs, kernel: k },
  );
  assert.ok(r.mesh.check?.ok, r.mesh.check?.message ?? "");
  assert.equal(r.mesh.check?.pieces, 1);
  const text = r.report.join("\n");
  assert.match(text, /joined: one closed, valid piece/);
  // the canopy's foot is the hull's rail at its stations: 4 stations from z -1 to 2
  assert.match(text, /canopy canopy: faceted, 4 stations across its length/);
  assert.match(text, /the edge row hull built for it \(4 points\)/);
  // the drawn lines lie on the finished panels (hatch and its mirror, seam and its mirror)
  const drawn =
    (
      r as {
        drawn?: {
          name: string;
          stretches: { tri: number; pts: number[][] }[];
          missed: number;
        }[];
      }
    ).drawn ?? [];
  assert.equal(drawn.length, 4);
  for (const d of drawn) {
    assert.ok(d.missed < 1e-3, `${d.name} missed ${d.missed}`);
    for (const s of d.stretches)
      for (const p of s.pts)
        assert.ok(planeDistance(r.mesh, s.tri, p as never) < 1e-4);
  }
  assert.match(text, /drawn lines: 4 laid on the finished panels/);
});
