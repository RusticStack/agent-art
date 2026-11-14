// Creases and bumps from the views: a line marked in the top view lies on the skin as a crease,
// one marked in the side view too, one marked in both is a space curve the surface passes
// through; a bump from its own plan and profile outlines raises the top (a canopy bubble).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildFromViews } from "../../../src/core3d/soft/fromviews.ts";
import {
  orthoProjector,
  viewAngles,
  type P2,
} from "../../../src/core3d/compare/project.ts";
import { craftReferences, MPP, ORIGIN, TRUTH } from "./viewcraft.ts";

const set = craftReferences(
  fs.mkdtempSync(path.join(os.tmpdir(), "fromviews-crease-")),
  { origin: true },
);
const hs = TRUTH.hull.stations;
const px = (view: string, p: [number, number, number]): P2 => {
  const [az, el] = viewAngles(view) as [number, number];
  return orthoProjector(az, el, MPP, ORIGIN[view], false).px(p);
};
/** The true spine edge (x = spine * half) and shoulder (y at the shoulder fraction) per true station. */
const spineEdge = hs.map(
  ([z, hw, , t]) => [TRUTH.hull.spine * hw, t, z] as [number, number, number],
);
const shoulder = hs.map(
  ([z, hw, b, t]) =>
    [hw, b + TRUTH.hull.shoulder * (t - b), z] as [number, number, number],
);

/** Vertices of a mesh near z, as [x, y]. */
function near(pos: Float64Array, z: number, dz = 0.02): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < pos.length; i += 3)
    if (Math.abs(pos[i + 2] - z) < dz) out.push([pos[i], pos[i + 1]]);
  return out;
}
const closest = (pts: [number, number][], p: [number, number]) =>
  Math.min(...pts.map((q) => Math.hypot(q[0] - p[0], q[1] - p[1])));

test("a line marked in the top view is a crease of every section it crosses", () => {
  const b = buildFromViews(
    "hull",
    {
      plan: "top_hull",
      profile: "left_hull",
      creases: [
        {
          name: "spine",
          top: { picture: "pic_top", px: spineEdge.map((p) => px("top", p)) },
        },
      ],
    },
    { refs: set.refs },
  );
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  assert.ok(
    b.lines.some(
      (l) => l.kind === "crease" && /:crease\.spine_l$/.test(l.name),
    ),
    b.lines.map((l) => l.name).join(" "),
  );
  const line = b.report.find((l) => l.startsWith("crease spine"));
  assert.match(line ?? "", /on \d+ stations \(top view line carried down/);
  // at a station, a vertex lies at the line's x on the top surface
  const st = b.views!.stations.find((s) => Math.abs(s.z - 1) < 0.5)!;
  const f = (st.z - hs[1][0]) / (hs[2][0] - hs[1][0]);
  const x = TRUTH.hull.spine * (hs[1][1] + f * (hs[2][1] - hs[1][1]));
  const pts = near(b.mesh.positions, st.z);
  assert.ok(
    pts.some((q) => Math.abs(q[0] - x) < 0.02),
    `no vertex at x ${x}`,
  );
});

test("a line marked in two views is a space curve the surface passes through", () => {
  const b = buildFromViews(
    "hull",
    {
      plan: "top_hull",
      profile: "left_hull",
      section: { family: "lens" },
      creases: [
        {
          name: "shoulder",
          top: {
            picture: "pic_top",
            px: shoulder.map((p) => px("top", [p[0] * 0.92, p[1], p[2]])),
          },
          side: { picture: "pic_left", px: shoulder.map((p) => px("left", p)) },
        },
      ],
    },
    { refs: set.refs },
  );
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  assert.ok(b.report.some((l) => /crease shoulder: .*space curve/.test(l)));
  const st = b.views!.stations.find((s) => Math.abs(s.z + 1) < 0.6)!;
  const f = (st.z - hs[1][0]) / (hs[2][0] - hs[1][0]);
  const hw = hs[1][1] + f * (hs[2][1] - hs[1][1]);
  const by = hs[1][2] + f * (hs[2][2] - hs[1][2]);
  const ty = hs[1][3] + f * (hs[2][3] - hs[1][3]);
  const want: [number, number] = [
    hw * 0.92,
    by + TRUTH.hull.shoulder * (ty - by),
  ];
  assert.ok(
    closest(near(b.mesh.positions, st.z), want) < 0.02,
    `surface misses ${want}`,
  );
});

test("a bump from its plan and profile raises the top: the canopy bubble", () => {
  const base = buildFromViews(
    "hull",
    { plan: "top_hull", profile: "left_hull" },
    { refs: set.refs },
  );
  const b = buildFromViews(
    "hull",
    {
      plan: "top_hull",
      profile: "left_hull",
      bumps: [{ name: "canopy", plan: "top_canopy", profile: "left_canopy" }],
    },
    { refs: set.refs },
  );
  assert.ok(b.mesh.check?.ok, b.mesh.check?.message ?? "");
  assert.ok(
    b.report.some((l) =>
      /bump canopy: z -0\.6.* to 2\.6.*creased foot/.test(l),
    ),
    b.report.join("\n"),
  );
  const top = (pos: Float64Array, z: number) =>
    Math.max(...near(pos, z, 0.15).map((p) => p[1]));
  const zc = 1;
  const trueTop = 0.85 + 0.2 + TRUTH.canopy.rise;
  assert.ok(
    Math.abs(top(b.mesh.positions, zc) - trueTop) < 0.05,
    `top ${top(b.mesh.positions, zc)}`,
  );
  assert.ok(top(base.mesh.positions, zc) < 1.1);
  // outside the bump the top is unchanged
  assert.ok(
    Math.abs(top(b.mesh.positions, -4) - top(base.mesh.positions, -4)) < 0.01,
  );
  // the bubble's foot ring is a crease
  assert.ok(b.lines.some((l) => /crease|bump\.canopy\.base/.test(l.name)));
});
