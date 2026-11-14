// Sculpting on the planform skin: a hollow with a hard rim, a soft-rimmed raised panel, character
// lines (a hard crease with a step on one side) and a notch in the plan's edge, smooth and as
// panels, on the generated craft.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildPlanform, cutNotch } from "../../../src/core3d/soft/planform.ts";
import type { References } from "../../../src/core3d/ref/refset.ts";
import {
  SCULPT,
  planformReferences,
  planformSpec,
  sculptSpec,
} from "./planformcraft.ts";

let cached: References | null = null;
const refs = () =>
  (cached ??= planformReferences(
    fs.mkdtempSync(path.join(os.tmpdir(), "sculpt-")),
  ).refs);

test("a notch is a V into the plan loop at the nearest edge point", () => {
  const sq: [number, number][] = [
    [0, 0],
    [2, 0],
    [2, 2],
    [0, 2],
  ];
  const r = cutNotch(sq, [2.1, 1], 0.4, 0.2)!;
  assert.ok(r);
  assert.equal(r.loop.length, 7);
  const apex = r.corners[1];
  assert.ok(Math.abs(apex[0] - 1.8) < 1e-9 && Math.abs(apex[1] - 1) < 1e-9);
});

let plainB: ReturnType<typeof buildPlanform> | null = null;
const plainBody = () =>
  (plainB ??= buildPlanform("body", planformSpec() as never, {
    refs: refs(),
  }));

test("a hollow and two character lines: the skin sinks and steps where stated", () => {
  const plain = plainBody();
  const b = buildPlanform(
    "body",
    { ...planformSpec(), sculpt: sculptSpec() } as never,
    { refs: refs() },
  );
  assert.ok(b.mesh.check?.ok, b.report[0]);
  const text = b.report.join("\n");
  assert.match(
    text,
    /hollow flank: 0\.04 m into the top inside an outline 0\.35 by 1\.6 m .* hard rim falling over 0\.05 m/,
  );
  assert.match(text, /character line wing: a hard crease .* raised 0\.025 m/);
  // the floor of the hollow lies its depth under the plain skin; the rim keeps the plain height
  const d = (x: number, z: number) =>
    plain.planform.heights(x, z).top - b.planform.heights(x, z).top;
  assert.ok(Math.abs(d(0.575, -1.8) - 0.04) < 0.002, `floor ${d(0.575, -1.8)}`);
  assert.ok(Math.abs(d(0.4, -1.8)) < 0.002, `rim ${d(0.4, -1.8)}`);
  // the character line's left side stands its height above the plain skin, the right side not
  // (left of the line's direction), and is back on the skin past the fade
  const n = [0.3 / Math.hypot(0.3, 1.25), 1.25 / Math.hypot(0.3, 1.25)];
  const at = (k: number) => -d(1.725 + n[0] * k, -1.7 + n[1] * k);
  assert.ok(Math.abs(at(0.06) - 0.025) < 0.002, `raised side ${at(0.06)}`);
  assert.ok(Math.abs(at(-0.06)) < 0.002, `other side ${at(-0.06)}`);
  assert.ok(Math.abs(at(0.4)) < 0.002, `past the fade ${at(0.4)}`);
  // past the line's end the step is gone
  assert.ok(
    Math.abs(-d(2.74, -1.94)) < 0.002,
    `past the end ${-d(2.74, -1.94)}`,
  );
});

test("sculpted panels: rims and steps are panel lines, no triangle under 8 degrees", () => {
  const b = buildPlanform(
    "body",
    {
      ...planformSpec({ size: 0.25, strips: false }),
      sculpt: sculptSpec(),
    } as never,
    { refs: refs() },
  );
  assert.ok(b.mesh.check?.ok, b.report[0]);
  const least = b.planform.smallest;
  // (two line ends 0.27 m apart near the pod leave a pair at about 8.5 degrees)
  assert.ok(least >= 8, `least angle ${least}\n${b.report[0]}`);
  // the hollow's four rim corners are plan points
  const pts = b.planform.plan.pts;
  for (const c of SCULPT.hollow.outline)
    assert.ok(
      pts.some((p) => Math.hypot(p[0] - c[0], p[1] - c[1]) < 0.01),
      `rim corner ${c}`,
    );
});

test("a soft raised panel and a notch in the edge", () => {
  const b = buildPlanform(
    "body",
    {
      ...planformSpec(),
      sculpt: [
        {
          kind: "raised",
          name: "pad",
          outline: [
            [1.3, -1.4],
            [1.8, -1.4],
            [1.8, -2.0],
            [1.3, -2.0],
          ],
          depth: 0.02,
          width: 0.1,
          rim: "soft",
        },
        {
          kind: "notch",
          name: "slot",
          at: [3.5, -1.0],
          width: 0.3,
          depth: 0.15,
        },
      ],
    } as never,
    { refs: refs() },
  );
  assert.ok(b.mesh.check?.ok, b.report[0]);
  const text = b.report.join("\n");
  assert.match(text, /raised panel pad: 0\.02 m out of the top/);
  assert.match(
    text,
    /notch slot: 0\.15 m into the plan's edge at \[3\.5, -1\]/,
  );
  // the soft rim: little rise just inside the outline, the full height in the middle
  const up = (x: number) =>
    b.planform.heights(x, -1.7).top - plainBody().planform.heights(x, -1.7).top;
  assert.ok(Math.abs(up(1.55) - 0.02) < 0.002, `middle ${up(1.55)}`);
  assert.ok(up(1.31) < 0.001, `just inside ${up(1.31)}`);
  assert.ok(Math.abs(up(1.29)) < 1e-6, `outside ${up(1.29)}`);
  // the notch: its apex is inside the plan's edge, the plan there is gone
  assert.ok(
    b.planform.plan.pts.some(
      (p) => Math.abs(p[0] - 3.35) < 0.01 && Math.abs(p[1] + 1) < 0.01,
    ),
    "notch apex",
  );
});
