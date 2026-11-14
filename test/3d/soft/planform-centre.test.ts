// Sculpting across the centre line of a mirrored body: an outline crossing x 0 is taken whole (its
// half at x >= 0 kept, the mirror makes the rest), a half outline closing on x 0 leaves no rim there,
// a collapsed outline is refused with the reason.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildPlanform } from "../../../src/core3d/soft/planform.ts";
import {
  centreOutline,
  rimRuns,
} from "../../../src/core3d/soft/centre-line.ts";
import type { V2 } from "../../../src/core3d/soft/planform-field.ts";
import {
  planformReferences,
  planformSpec,
  truthBody,
} from "./planformcraft.ts";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "centre-"));
const { refs } = planformReferences(path.join(dir, "refs"), truthBody());
const raised = (outline: V2[]) => ({
  kind: "raised" as const,
  name: "hatch",
  outline,
  depth: 0.04,
  width: 0.04,
});
const ACROSS: V2[] = [
  [-0.25, 3.8],
  [0.25, 3.8],
  [0.25, 4.6],
  [-0.25, 4.6],
];
const HALF: V2[] = [
  [0, 3.8],
  [0.25, 3.8],
  [0.25, 4.6],
  [0, 4.6],
];

test("outlines on the centre line: cut at x 0, the stretch on x 0 no rim, collapsed ones refused", () => {
  const a = centreOutline(ACROSS);
  assert.equal(a.how, "crosses");
  assert.equal(a.mismatch, 0);
  assert.ok(a.loop.every((p) => p[0] >= 0));
  assert.equal(a.centre.filter((c) => c).length, 1);
  // the rim: one open run from x 0 round to x 0
  const runs = rimRuns(a.loop, a.centre);
  assert.equal(runs.length, 1);
  assert.equal(runs[0][0][0], 0);
  assert.equal(runs[0][runs[0].length - 1][0], 0);
  assert.equal(centreOutline(HALF).how, "closes");
  assert.throws(
    () =>
      centreOutline([
        [0, 3.8],
        [0, 4.2],
        [0, 4.6],
      ]),
    /collapses/,
  );
  // wholly at x < 0: its mirror
  const m = centreOutline([
    [-0.3, 3.8],
    [-0.1, 4.2],
    [-0.3, 4.6],
  ]);
  assert.equal(m.how, "mirrored");
  assert.ok(m.loop.every((p) => p[0] > 0));
});

test("a raised panel across the centre line stands its full depth at x 0, as whole or as half", () => {
  const plain = buildPlanform("body", planformSpec() as never, { refs });
  const across = buildPlanform(
    "body",
    { ...planformSpec(), sculpt: [raised(ACROSS)] } as never,
    { refs },
  );
  const half = buildPlanform(
    "body",
    { ...planformSpec(), sculpt: [raised(HALF)] } as never,
    { refs },
  );
  assert.match(
    across.report.join("\n"),
    /it crosses the centre line: taken whole/,
  );
  assert.match(
    half.report.join("\n"),
    /it closes on the centre line: no rim there/,
  );
  for (const x of [0, 0.02, 0.1]) {
    const lift =
      across.planform.heights(x, 4.2).top - plain.planform.heights(x, 4.2).top;
    assert.ok(Math.abs(lift - 0.04) < 0.004, `lift at x ${x}: ${lift}`);
    assert.ok(
      Math.abs(
        half.planform.heights(x, 4.2).top - across.planform.heights(x, 4.2).top,
      ) < 1e-9,
    );
  }
  // the rim at the outline's side
  const side =
    across.planform.heights(0.25, 4.2).top -
    plain.planform.heights(0.25, 4.2).top;
  assert.ok(Math.abs(side) < 0.004, `at the rim ${side}`);
});

test("a raised panel across the centre line as strip panels: valid, its rim ends on x 0", () => {
  const b = buildPlanform(
    "body",
    { ...planformSpec({ size: 0.25 }), sculpt: [raised(ACROSS)] } as never,
    { refs },
  );
  assert.ok(b.mesh.check?.ok, b.report[0]);
  // no vertex of the top skin stands near x 0 at the hatch's middle lower than the hatch's floor
  const P = b.mesh.positions;
  const plain = buildPlanform("body", planformSpec() as never, { refs });
  let low = Infinity;
  for (let i = 0; i < P.length; i += 3) {
    const x = P[i];
    const y = P[i + 1];
    const z = P[i + 2];
    if (Math.abs(x) > 1e-6 || z < 3.9 || z > 4.5) continue;
    if (y < plain.planform.heights(0, z).bot + 0.05) continue;
    low = Math.min(low, y - plain.planform.heights(0, z).top);
  }
  assert.ok(low > 0.03, `top skin at x 0 inside the hatch stands ${low} m`);
});

test("a collapsed outline is refused with the reason", () => {
  assert.throws(
    () =>
      buildPlanform(
        "body",
        {
          ...planformSpec(),
          sculpt: [
            raised([
              [0, 3.8],
              [0, 4.6],
              [0, 4.2],
            ]),
          ],
        } as never,
        { refs },
      ),
    /raised hatch: on the half plan \(x >= 0\) it collapses/,
  );
});
