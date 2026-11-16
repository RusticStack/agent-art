// Marks: a weld bead along a stated path (raised crown with ripples at the stated pitch, steel,
// a heat-tinted zone each side) and a stamped mark at a stated place (sunk by its depth, darker,
// a raised burr round it).
import { test } from "node:test";
import assert from "node:assert/strict";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import type { LayerSpec } from "../../../src/core3d/surface/layers.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { round } from "./solids.ts";

type V3 = [number, number, number];
const ring = (z: number, r: number): V3[] =>
  Array.from({ length: 65 }, (_, k) => [
    r * Math.cos((k * Math.PI) / 32),
    r * Math.sin((k * Math.PI) / 32),
    z,
  ]);

test("marks: a weld bead rises to its height along its path with ripples, steel; tinted beside it; a stamp sinks with a burr", async () => {
  const { mesh } = await round();
  const l = unwrap(mesh, { size: 1024 });
  const b = bake(mesh, l, { occlusion: false });
  const run = (marks: object) =>
    compose(
      mesh,
      l,
      b,
      [{ id: "m", kind: "marks", marks } as LayerSpec],
      { showMasks: true },
      {},
      {
        assign: [
          { material: { colour: "#a0a4a8", roughness: 0.3, metallic: 1 } },
        ],
      },
    );
  const f = run({
    welds: [
      {
        path: ring(0.03, 0.015),
        width_mm: 5,
        height_mm: 1,
        ripple_mm: 1.2,
        heat_mm: 5,
        spatter: 0,
      },
    ],
    stamps: [
      { at: [0, 0.015, 0.05], shape: "disc", size_mm: 4, depth_mm: 0.2 },
    ],
  });
  const h = f.height!;
  let crown = 0,
    toe = 0,
    tinted = 0,
    metal = 0,
    n = 0;
  const along: number[] = [];
  for (let i = 0; i < h.length; i++) {
    if (!b.covered[i] || Math.abs(b.normal[i * 3 + 2]) > 0.3) continue;
    const dz = Math.abs(b.position[i * 3 + 2] - 0.03);
    if (dz < 0.0002) {
      crown = Math.max(crown, h[i]);
      n++;
      if (f.metallicRoughness[i * 4 + 2] > 200) metal++;
      if (Math.abs(b.position[i * 3 + 1]) < 0.002 && b.position[i * 3] > 0)
        along.push(h[i]);
    }
    if (dz > 0.0024 && dz < 0.003) toe = Math.max(toe, h[i]);
    if (dz > 0.003 && dz < 0.006 && f.masks!["m.heat"][i] > 0.3) tinted++;
  }
  assert.ok(crown > 0.0008 && crown < 0.00105, `crown ${crown}`);
  assert.ok(toe < 0.0004, `toe ${toe}`);
  assert.ok(metal > n * 0.6, `steel on ${metal} of ${n}`);
  assert.ok(tinted > 200, `heat zone ${tinted}`);
  assert.ok(
    Math.max(...along) - Math.min(...along) > 0.00004,
    "ripples along the bead",
  );
  // the stamp: sunk at its middle, a burr just outside
  let floor = 0,
    burr = 0;
  for (let i = 0; i < h.length; i++) {
    if (!b.covered[i]) continue;
    const d = Math.hypot(b.position[i * 3], b.position[i * 3 + 2] - 0.05);
    if (b.position[i * 3 + 1] < 0.01) continue;
    if (d < 0.0012) floor = Math.min(floor, h[i]);
    if (d > 0.0021 && d < 0.0023) burr = Math.max(burr, h[i]);
  }
  assert.ok(floor < -0.00018, `stamp floor ${floor}`);
  assert.ok(burr > 0.00002, `burr ${burr}`);
  assert.match(
    f.effects[0],
    /marks "m": 1 weld bead\(s\), welds on \d+ texels round \[0, 0, 30\] mm .*1 stamp\(s\)/,
  );
  assert.throws(() => run({}), /marks says nothing to do/);
  assert.throws(
    () => run({ stamps: [{ at: [0, 0.5, 0], size_mm: 3 }] }),
    /from the layer's surface/,
  );
});
