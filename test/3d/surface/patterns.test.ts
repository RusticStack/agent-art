// Patterns as layers: stripes and chevrons by region with width and angle in mm, a camouflage of
// flat patches, ribs, weave and knurl as value plus relief; continuous across chart borders within
// a face, aligned to a stated edge.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import type { LayerSpec } from "../../../src/core3d/surface/layers.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { block } from "./solids.ts";

async function run(layer: Record<string, unknown>, size = 1024, solid = block) {
  const { mesh } = await solid();
  const l = unwrap(mesh, { size });
  const b = bake(mesh, l, { occlusion: false });
  const layers: LayerSpec[] = [
    { id: "all", kind: "fill", colour: "#808080" },
    { id: "pat", kind: "pattern", ...layer } as LayerSpec,
  ];
  return { f: compose(mesh, l, b, layers), b, l, mesh };
}

test("patterns: stripes half covered at equal width and gap, along a stated edge", async () => {
  const { f, b } = await run({
    on: { body: "blk" },
    colour: "#f0c020",
    pattern: {
      type: "stripes",
      width_mm: 4,
      gap_mm: 4,
      angle: 45,
      along: { direction: [1, 1, 1] },
    },
  });
  let on = 0,
    all = 0;
  for (let i = 0; i < b.covered.length; i++) {
    if (!b.covered[i]) continue;
    all++;
    if (f.baseColor[i * 4 + 2] < 80) on++;
  }
  assert.ok(Math.abs(on / all - 0.5) < 0.08, `share ${(on / all).toFixed(2)}`);
  const along = await run({
    on: { region: "pk" },
    colour: "#f0c020",
    pattern: {
      type: "chevrons",
      along: { between: [{ face: "pk:floor" }, { face: "pk:wall.0" }] },
    },
  });
  assert.match(
    along.f.effects[0],
    /pattern "pat": chevrons, stripes 4 mm, gaps 4 mm, along \[-?1, 0, 0\]/,
  );
});

for (const [name, solid] of [["block", block]] as const)
  test(`patterns: continuous across chart borders within a face (${name})`, async () => {
    const { f, b, l } = await run(
      {
        colour: "#202020",
        pattern: {
          type: "stripes",
          width_mm: 3,
          gap_mm: 2,
          along: { direction: [1, 0, 1] },
        },
      },
      512,
      solid,
    );
    // texels of one face in two different charts, within 1.5 texels in space: the same value
    const texel = 1 / l.density;
    const grid = new Map<string, number[]>();
    const key = (i: number) =>
      [0, 1, 2]
        .map((q) => Math.floor(b.position[i * 3 + q] / (3 * texel)))
        .join(",");
    for (let i = 0; i < b.covered.length; i++) {
      if (!b.covered[i]) continue;
      const k = key(i);
      (grid.get(k) ?? grid.set(k, []).get(k)!).push(i);
    }
    // the value steps between close texels across a chart border no more often than inside a chart
    const pairs = [0, 0],
      off = [0, 0];
    for (const list of grid.values())
      for (let x = 0; x < list.length; x++)
        for (let y = x + 1; y < list.length; y++) {
          const i = list[x],
            j = list[y];
          if (b.face[i] !== b.face[j]) continue;
          // one plane of the face (a strip that turns a corner changes its frame there)
          const nd =
            b.normal[i * 3] * b.normal[j * 3] +
            b.normal[i * 3 + 1] * b.normal[j * 3 + 1] +
            b.normal[i * 3 + 2] * b.normal[j * 3 + 2];
          if (nd < 0.999) continue;
          const d = Math.hypot(
            b.position[i * 3] - b.position[j * 3],
            b.position[i * 3 + 1] - b.position[j * 3 + 1],
            b.position[i * 3 + 2] - b.position[j * 3 + 2],
          );
          if (d > 1.5 * texel) continue;
          const k = l.chartOf[b.tri[i]] === l.chartOf[b.tri[j]] ? 0 : 1;
          pairs[k]++;
          if (Math.abs(f.baseColor[i * 4] - f.baseColor[j * 4]) > 70) off[k]++;
        }
    assert.ok(pairs[1] > 4, `pairs across chart borders ${pairs[1]}`);
    const inside = off[0] / pairs[0],
      across = off[1] / pairs[1];
    assert.ok(
      across < inside + 0.15,
      `steps across borders ${across.toFixed(2)}, inside charts ${inside.toFixed(2)}`,
    );
  });

test("patterns: camouflage patches by seed; ribs, weave and knurl write relief", async () => {
  const camo = await run({
    on: { body: "blk" },
    colour: "#4a5a30",
    pattern: {
      type: "camo",
      scale_mm: 20,
      colours: ["#2a2a20", "#8a7a50"],
      seed: 2,
    },
  });
  const cols = new Map<number, number>();
  for (let i = 0; i < camo.b.covered.length; i++)
    if (camo.b.covered[i]) {
      const k =
        camo.f.baseColor[i * 4] * 65536 +
        camo.f.baseColor[i * 4 + 1] * 256 +
        camo.f.baseColor[i * 4 + 2];
      cols.set(k, (cols.get(k) ?? 0) + 1);
    }
  cols.delete(0x808080);
  const big = [...cols.values()].filter((n) => n > 2000).length;
  assert.equal(big, 3, `patch colours ${big}`);
  for (const type of ["ribs", "weave", "knurl"]) {
    const r = await run({
      on: { face: "blk:base.start" },
      colour: "#303234",
      pattern: {
        type,
        scale_mm: 2,
        depth_mm: 0.3,
        along: { direction: [0, 0, 1] },
      },
    });
    assert.ok(r.f.height, `${type}: no relief`);
    let hi = 0;
    for (const v of r.f.height!) hi = Math.max(hi, v);
    assert.ok(Math.abs(hi - 0.0003) < 2e-5, `${type} relief ${hi}`);
  }
});
