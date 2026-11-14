// A surface that droops from its root line: traced from above, its root height and droop read
// from its rear outline's middle line; the craft no longer points to a standing fin for it.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildCraft } from "../../../src/core3d/soft/craft.ts";
import { viewFrame } from "../../../src/core3d/ref/views.ts";
import { craftReferences, ORIGIN } from "./viewcraft.ts";

type V3 = [number, number, number];

const set = craftReferences(fs.mkdtempSync(path.join(os.tmpdir(), "droop-")), {
  origin: true,
  v3: true,
});
const refs = set.refs;
// a stabiliser from x 1 to 2.2: root at y 0.3, falling 10 degrees, 0.08 m thick
const drop = Math.tan((10 * Math.PI) / 180);
const yAt = (x: number) => 0.3 - (x - 1) * drop;
const add = (name: string, picture: string, world: V3[]) => {
  const f = viewFrame(refs, picture, { origin_px: ORIGIN });
  const px = world.map((w) => f.projector.px(w) as [number, number]);
  const xs = px.map((p) => p[0]);
  const ys = px.map((p) => p[1]);
  refs.outlines.push({
    name,
    picture,
    closed: true,
    made_by: "polygon",
    bounds_px: [
      Math.min(...xs),
      Math.min(...ys),
      Math.max(...xs) - Math.min(...xs),
      Math.max(...ys) - Math.min(...ys),
    ],
    segments_px: px.map((p, i) => [...p, ...px[(i + 1) % px.length]!]),
  } as never);
};
add("top_stab", "pic_top", [
  [1, 0, -5.6],
  [2.2, 0, -5.4],
  [2.2, 0, -4.9],
  [1, 0, -4.2],
]);
add("back_stab", "pic_back", [
  [1, yAt(1) + 0.04, 0],
  [2.2, yAt(2.2) + 0.04, 0],
  [2.2, yAt(2.2) - 0.04, 0],
  [1, yAt(1) - 0.04, 0],
]);

test("droop from the rear outline: root height and droop read off it, no standing-fin warning", () => {
  const r = buildCraft(
    "c",
    {
      bodies: [
        {
          name: "stab",
          kind: "plate",
          spec: { outline: "top_stab", droop: "back_stab", thickness: 0.08 },
        },
      ],
      compare: "none",
    },
    { refs },
  );
  const text = r.report.join("\n");
  const m = /root height ([\d.-]+) m, droops ([\d.]+) deg/.exec(text);
  assert.ok(m, text);
  assert.ok(Math.abs(+m[1] - 0.3) < 0.03, `root ${m[1]}`);
  assert.ok(Math.abs(+m[2] - 10) < 1.5, `droop ${m[2]}`);
  assert.doesNotMatch(text, /stab: warning: this plate/);
  // the tip lies low: the plate's points at x over 2.1 are near the drooped height
  const P = r.mesh.positions;
  let tipY = 0;
  let n = 0;
  for (let i = 0; i < P.length; i += 3)
    if (P[i] > 2.1) {
      tipY += P[i + 1];
      n++;
    }
  assert.ok(n > 0);
  assert.ok(Math.abs(tipY / n - yAt(2.15)) < 0.06, `tip ${tipY / n}`);
});

add("back_stab_r", "pic_back", [
  [-1, yAt(1) + 0.04, 0],
  [-2.2, yAt(2.2) + 0.04, 0],
  [-2.2, yAt(2.2) - 0.04, 0],
  [-1, yAt(1) - 0.04, 0],
]);

test("droop from a rear outline traced on the other side of a mirrored surface", () => {
  const r = buildCraft(
    "c",
    {
      bodies: [
        {
          name: "stab",
          kind: "plate",
          mirror: true,
          spec: { outline: "top_stab", droop: "back_stab_r", thickness: 0.08 },
        },
      ],
      compare: "none",
    },
    { refs },
  );
  const m = /root height ([\d.-]+) m, droops ([\d.]+) deg/.exec(
    r.report.join("\n"),
  );
  assert.ok(m, r.report.join("\n"));
  assert.ok(Math.abs(+m[1] - 0.3) < 0.03, `root ${m[1]}`);
  assert.ok(Math.abs(+m[2] - 10) < 1.5, `droop ${m[2]}`);
});

test("a top-view plate without droop: the warning names the droop call first", () => {
  const r = buildCraft(
    "c",
    {
      bodies: [
        {
          name: "stab",
          kind: "plate",
          spec: { outline: "top_stab", y: 0.3, dihedral: -10, thickness: 0.08 },
        },
      ],
      compare: "none",
    },
    { refs },
  );
  assert.match(r.report.join("\n"), /"droop": "<rear outline>"/);
});
