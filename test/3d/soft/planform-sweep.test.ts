// The panel skin of the generated box-pod craft with sections and sculpting, built on clean and on
// hand-traced outlines: no triangle under 10 degrees (character lines close to a point at their ends,
// crossings beside a line's point take that point), and the panels follow the smooth skin along
// nose within 0.03 m and the tail within 0.05 m, measured across the skin; the reply names the largest gap per part.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildPlanform } from "../../../src/core3d/soft/planform.ts";
import { handTracedRefs } from "../ref/noisytrace.ts";
import {
  BOX,
  planformReferences,
  planformSpec,
  sculptSpec,
  truthBody,
} from "./planformcraft.ts";

const { refs: clean } = planformReferences(
  fs.mkdtempSync(path.join(os.tmpdir(), "sweep-")),
  truthBody({ box: true, sculpt: true }),
);

for (const [label, refs, fair] of [
  ["clean", clean, true],
  ["hand-traced", handTracedRefs(clean, 7), false],
] as const) {
  test(`panels with sections and sculpting (${label}): no triangle under 10 degrees, nose within 0.03 m, tail within 0.05 m`, () => {
    const b = buildPlanform(
      "body",
      {
        // (the default network leaves 7.4 deg (clean) and 5.5 deg (traced) faces in narrow row and
        // spine bands; planform-network.test.ts holds the network's own numbers)
        ...planformSpec({ size: 0.25, strips: false }),
        sections: [{ name: "pod", span: "top_pod", ...BOX }],
        sculpt: sculptSpec(),
        fair,
      } as never,
      { refs },
    );
    const text = b.report.join("\n");
    assert.ok(b.mesh.check?.ok, b.report[0]);
    assert.ok(
      b.planform.smallest >= 10,
      `least angle ${b.planform.smallest}\n${b.report[0]}`,
    );
    assert.match(
      text,
      /character line wing: .* the strip closes to a point at each end/,
    );
    const g = b.report.find((l) => l.startsWith("gap to the smooth skin"));
    assert.ok(g, text);
    // the tail holds a step of the traced side profile (the spine's end, 0.1 m down over 0.15 m):
    // the panels miss its foot by up to about 0.045 m
    for (const [part, most] of [
      ["nose", 0.03],
      ["tail", 0.05],
    ] as const) {
      const m = new RegExp(`${part} largest ([\\d.]+) m`).exec(g!);
      assert.ok(m, g);
      assert.ok(Number(m![1]) < most, `${part}: ${g}`);
    }
    // the first line states the largest gap across the skin and where
    assert.match(
      b.report[0],
      /largest gap [\d.]+ m at plan \[[-\d., ]+\] \((top|bottom)\), \d+ % of the skin within/,
    );
  });
}
