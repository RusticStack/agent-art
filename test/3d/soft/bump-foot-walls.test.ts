// A bump stands on the body's surface (no trench round it) unless its own foot is asked for, which
// is then warned as a groove with depth and place; a craft names the walls: flat faces square to
// the surface round them (a flat end showing), with place, height and the bodies round them.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildFromViews } from "../../../src/core3d/soft/fromviews.ts";
import { buildCraft } from "../../../src/core3d/soft/craft.ts";
import { findWalls } from "../../../src/core3d/soft/walls.ts";
import { craftReferences } from "./viewcraft.ts";

const set = craftReferences(fs.mkdtempSync(path.join(os.tmpdir(), "bump-")), {
  origin: true,
});
// the canopy's traced outline has its foot under the hull's spine: its own shape digs in
const spec = (foot?: "surface" | "own") => ({
  plan: "top_hull",
  profile: "left_hull",
  section: { family: "spine" as const },
  bumps: [
    {
      name: "canopy",
      plan: "top_canopy",
      profile: "left_canopy",
      ...(foot ? { foot } : {}),
    },
  ],
});

test("a bump's foot is the body's surface by default; foot own warns with the groove", () => {
  const b = buildFromViews("hull", spec(), { refs: set.refs });
  assert.ok(b.mesh.check?.ok, b.report.join("\n"));
  assert.ok(
    !b.report.some((l) => l.startsWith("warning: bump canopy leaves a groove")),
  );
  const own = buildFromViews("hull", spec("own"), { refs: set.refs });
  const w = own.report.find((l) =>
    l.startsWith("warning: bump canopy leaves a groove"),
  );
  if (w) assert.match(w, /deepest [\d.]+ m at \[/);
  // where the own shape dips under the surface, the default raised it: the default is never lower
  const top = (m: typeof b.mesh, z: number) => {
    let y = -Infinity;
    for (let i = 0; i < m.positions.length; i += 3)
      if (
        Math.abs(m.positions[i + 2] - z) < 0.05 &&
        Math.abs(m.positions[i]) < 0.3
      )
        y = Math.max(y, m.positions[i + 1]);
    return y;
  };
  for (const z of [-0.5, 0, 1, 2, 2.5])
    assert.ok(top(b.mesh, z) >= top(own.mesh, z) - 1e-6, `z ${z}`);
});

test("the craft names a wall: the hull's flat tail, with place, height and body", () => {
  const r = buildCraft(
    "c",
    {
      bodies: [
        {
          name: "hull",
          kind: "from_views",
          spec: { ...spec(), ends: { rear: "flat" } },
        },
      ],
      compare: "none",
    },
    { refs: set.refs },
  );
  const i = r.report.findIndex((l) => /^warning: \d+ wall\(s\)/.test(l));
  assert.ok(i >= 0, r.report.join("\n"));
  const wall = r.report[i + 1];
  assert.match(
    wall,
    /wall [\d.]+ m high, [\d.]+ m wide at \[-?0[.\d]*, [-\d.]+, -5\.9\d*\], hull:tail/,
  );
  const walls = findWalls(r.mesh, { size: 0.2 });
  assert.ok(walls[0].height > 0.8, `${walls[0].height}`);
  const none = buildCraft(
    "c",
    {
      bodies: [{ name: "hull", kind: "from_views", spec: spec() }],
      compare: "none",
      walls: false,
    },
    { refs: set.refs },
  );
  assert.ok(!none.report.some((l) => /wall/.test(l)));
});
