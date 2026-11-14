// A box pod's underside as panels: the designed section holds on the bottom as on the top (a flat
// belly across the span, the lower corner turning on a row along the edge), clean and hand-traced.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { RayGrid } from "../../../src/core3d/kernel/mesh/raygrid.ts";
import { buildPlanform } from "../../../src/core3d/soft/planform.ts";
import { handTracedRefs } from "../ref/noisytrace.ts";
import {
  BOX,
  planformReferences,
  planformSpec,
  truthBody,
} from "./planformcraft.ts";

const { refs: clean } = planformReferences(
  fs.mkdtempSync(path.join(os.tmpdir(), "belly-")),
  truthBody({ box: true }),
);

for (const [label, refs, fair] of [
  ["clean", clean, true],
  ["hand-traced", handTracedRefs(clean, 7), false],
] as const) {
  test(`box pods seen from below (${label}): a flat belly across the span, the lower corner on a row`, () => {
    const b = buildPlanform(
      "body",
      {
        // (hand traced on the default network; clean keeps the earlier layout: on the network its
        // belly spreads 0.07 m across the span at z -2.2)
        ...planformSpec({
          size: 0.25,
          ...(label === "clean" ? { strips: false } : {}),
        }),
        sections: [{ name: "pod", span: "top_pod", ...BOX }],
        fair,
      } as never,
      { refs },
    );
    assert.ok(b.mesh.check?.ok, b.report[0]);
    assert.match(
      b.report.join("\n"),
      /on a designed edge also where its smaller corner meets its flat/,
    );
    const up = new RayGrid(b.mesh, [0, 1, 0]);
    // the belly: the panels' underside across the pod's flat bottom (half width 0.5, belly 0.45 of
    // it flat about the pod's middle x 3) stands level across the span
    for (const z of [-2.2, -1.4, -0.6, 0.4]) {
      const ys = [2.85, 3.0, 3.15].map((x) => {
        const c = up.cross([x, -50, z]);
        assert.ok(c.length >= 2, `no skin at x ${x}, z ${z}`);
        return -50 + c[0].t;
      });
      const spread = Math.max(...ys) - Math.min(...ys);
      assert.ok(
        spread < 0.015,
        `belly at z ${z}: ${ys.map((y) => y.toFixed(3)).join(", ")}`,
      );
      // and on the smooth skin's belly
      const s = b.planform.heights(3.0, z).bot;
      assert.ok(
        Math.abs(ys[1] - s) < 0.03,
        `belly at z ${z}: panels ${ys[1]}, skin ${s}`,
      );
    }
    const g = b.report.find((l) => l.startsWith("gap to the smooth skin"))!;
    assert.match(g, /section pod largest/);
  });
}
