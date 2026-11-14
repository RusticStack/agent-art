// Faults of bodies from views: the tool's own choice of middle plane is stated as a warning, a bump
// that would split is refused with the reason, creases fade out where the section is small, a crease
// line not seen in one view is another outline moved by a stated distance, and a small body's
// tolerance has a floor from the pictures' pixel size.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildFromViews } from "../../../src/core3d/soft/fromviews.ts";
import { isKernelError } from "../../../src/core3d/kernel/exact/errors.ts";
import { craftReferences, MPP, ORIGIN } from "./viewcraft.ts";

const set = craftReferences(
  fs.mkdtempSync(path.join(os.tmpdir(), "fvfaults-")),
  {
    origin: true,
  },
);
const refs = set.refs;

test("own middle chosen near the plane: a warning; a bump that would split: refused with the reason", () => {
  const b = buildFromViews(
    "pod",
    { plan: "top_pod", profile: "left_pod", plane: 3.0 },
    { refs },
  );
  assert.ok(
    b.report.some((l) =>
      /^warning: the plan's middle is 3\.2 m off x 3, within half its width/.test(
        l,
      ),
    ),
  );
  assert.throws(
    () =>
      buildFromViews(
        "hull",
        {
          plan: "top_hull",
          profile: "left_hull",
          centre: "plane",
          plane: 0.3,
          bumps: [
            { name: "canopy", plan: "top_canopy", profile: "left_canopy" },
          ],
        },
        { refs },
      ),
    (e: unknown) =>
      isKernelError(e) &&
      /bump "canopy" .* would split into two humps/.test(String(e)),
  );
});

test("a crease fades out where the section is small; offset_from gives a line not seen in a view", () => {
  const b = buildFromViews(
    "hull",
    {
      plan: "top_hull",
      profile: "left_hull",
      section: { family: "spine" },
      creases: [
        {
          name: "foot",
          top: "top_hull",
          side: { offset_from: "left_hull", by: -0.15 },
          fade: 0.5,
        },
      ],
    },
    { refs },
  );
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  const line = b.report.find((l) => l.startsWith("crease foot")) ?? "";
  assert.match(line, /on \d+ stations/);
  assert.match(
    line,
    /faded out at \d+ station\(s\) where the section's half width is under 0.5 m/,
  );
  // the crease's height follows the profile's top 0.15 m down
  const cr = b.lines.find((l) => l.name === "hull:crease.foot_l")!;
  assert.ok(cr && cr.points.length > 3);
});

test("a small body's tolerance is at least two picture pixels", () => {
  // a 1.2 m box traced in the top and side pictures
  const box = (pic: string, pts: [number, number][]) => {
    const px = pts.map(([a, b]) => [
      ORIGIN[pic.slice(4)][0] + a / MPP,
      ORIGIN[pic.slice(4)][1] + b / MPP,
    ]);
    return {
      name: `${pic}_small`,
      picture: pic,
      closed: true,
      made_by: "polygon",
      bounds_px: [0, 0, 1, 1],
      segments_px: px.map((p, i) => [...p, ...px[(i + 1) % px.length]]),
    };
  };
  const r2 = {
    ...refs,
    outlines: [
      ...refs.outlines,
      box("pic_top", [
        [5, 1],
        [5.3, 1],
        [5.3, 2.2],
        [5, 2.2],
      ]),
      box("pic_left", [
        [-1, -0.1],
        [-2.2, -0.1],
        [-2.2, 0.2],
        [-1, 0.2],
      ]),
    ],
  } as never;
  const b = buildFromViews(
    "small",
    { plan: "pic_top_small", profile: "pic_left_small" },
    { refs: r2 },
  );
  assert.ok(
    b.report.some((l) => /tolerance 0.02 m: two picture pixels/.test(l)),
    b.report.join("\n"),
  );
});
