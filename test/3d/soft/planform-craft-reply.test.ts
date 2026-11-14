// The craft reply for a planform body lists its stations with their sections, its panel lines and
// statistics, its sculpting and its gap to the smooth skin; a canopy takes a traced top-view
// outline as its plan.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Vec3 } from "../../../src/core3d/kernel/mesh/types.ts";
import type { References } from "../../../src/core3d/ref/refset.ts";
import { viewFrame } from "../../../src/core3d/ref/views.ts";
import { buildCraft } from "../../../src/core3d/soft/craft.ts";
import {
  BOX,
  planformReferences,
  planformSpec,
  sculptSpec,
  truthBody,
} from "./planformcraft.ts";

const { refs } = planformReferences(
  fs.mkdtempSync(path.join(os.tmpdir(), "reply-")),
  truthBody({ box: true, sculpt: true }),
);

/** A closed top-view outline added to the reference set from world points. */
function addTop(r: References, name: string, world: Vec3[]) {
  const f = viewFrame(r, "pic_top");
  const px = world.map((w) => f.projector.px(w) as [number, number]);
  const xs = px.map((p) => p[0]);
  const ys = px.map((p) => p[1]);
  r.outlines.push({
    name,
    picture: "pic_top",
    closed: true,
    made_by: "polygon",
    bounds_px: [
      Math.min(...xs),
      Math.min(...ys),
      Math.max(...xs) - Math.min(...xs),
      Math.max(...ys) - Math.min(...ys),
    ],
    segments_px: px.map((p, i) => [...p, ...px[(i + 1) % px.length]]),
  } as never);
}

test("the craft reply shows a planform body's stations, sections, panel lines and sculpting; a canopy on a traced outline", () => {
  addTop(refs, "top_canopy", [
    [-0.28, 0, 4.2],
    [0.28, 0, 4.2],
    [0.3, 0, 2.2],
    [-0.3, 0, 2.2],
  ]);
  const r = buildCraft(
    "craft",
    {
      bodies: [
        {
          name: "body",
          kind: "planform",
          spec: {
            ...planformSpec({ size: 0.25 }),
            sections: [{ name: "pod", span: "top_pod", ...BOX }],
            sculpt: sculptSpec(),
          },
        },
        {
          name: "canopy",
          kind: "canopy",
          spec: { on: "body", outline: "top_canopy", height: 0.22 },
        },
      ],
      compare: "none",
      walls: false,
    } as never,
    { refs },
  );
  const text = r.report.join("\n");
  for (const b of r.craft.bodies) assert.ok(b.ok, `${b.name}: ${b.message}`);
  // stations with their section and its numbers
  assert.match(
    text,
    /body: span: 3 stations: .*top_pod at x [\d.]+ m \(profile left_pod, flat; in section 1 pod: shoulder 0\.6/,
  );
  assert.match(text, /body: section pod across x/);
  // panel lines by kind, with the statistics
  assert.match(
    text,
    /body: panels: \d+ plan points; 11 rows along the edge|body: panels: \d+ plan points; \d+ rows along the edge .* crease, spine, step and station lines, \d+ columns and \d+ rows across the length.* triangles under 10 deg/,
  );
  assert.match(text, /body: gap to the smooth skin .*nose largest/);
  // the sculpting
  assert.match(text, /body: hollow flank: 0\.04 m into the top/);
  assert.match(text, /body: character line wing: /);
  assert.match(text, /body: character line trail: /);
  // the canopy on the traced outline
  assert.match(
    text,
    /canopy: canopy canopy: its plan is the traced outline top_canopy \(\d+ points\)/,
  );
});
