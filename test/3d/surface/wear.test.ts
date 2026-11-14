// Wear as a layer: edge scuffs, dust in recesses and smudges on large faces, each off unless asked,
// bounded by a cap on the value change (it cannot turn into grime), repeatable by seed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import type { LayerSpec } from "../../../src/core3d/surface/layers.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { block } from "./solids.ts";

const base = { id: "all", kind: "fill", colour: "#6a7078" } as LayerSpec;

async function run(wear?: Record<string, unknown>) {
  const { mesh } = await block();
  const l = unwrap(mesh, { size: 1024 });
  const b = bake(mesh, l, { occlusion: { rays: 12 } });
  const layers: LayerSpec[] = [base];
  if (wear) layers.push({ id: "worn", kind: "wear", wear } as LayerSpec);
  return { f: compose(mesh, l, b, layers), b };
}

test("wear: says what it needs; scuffs lighten edges, dust darkens recesses, all within the cap", async () => {
  await assert.rejects(run({ strength: 0.3 }), /scuffs, dust or smudges/);
  const plain = await run();
  const scuffs = await run({ strength: 0.3, scuffs: true });
  const dust = await run({ strength: 0.3, dust: true });
  const cap = 0.18 * 0.3 * 255;
  const delta = (f: { baseColor: Uint8ClampedArray }) => {
    let up = 0,
      down = 0,
      most = 0;
    for (let i = 0; i < plain.b.covered.length; i++) {
      if (!plain.b.covered[i]) continue;
      const d = f.baseColor[i * 4] - plain.f.baseColor[i * 4];
      if (d > 1) up++;
      if (d < -1) down++;
      most = Math.max(most, Math.abs(d));
    }
    return { up, down, most };
  };
  const s = delta(scuffs.f),
    d = delta(dust.f);
  assert.ok(s.up > 200 && s.down === 0, `scuffs up ${s.up} down ${s.down}`);
  assert.ok(d.down > 200 && d.up === 0, `dust up ${d.up} down ${d.down}`);
  for (const x of [s, d])
    assert.ok(x.most <= cap + 1, `change ${x.most} over the cap ${cap}`);
  assert.match(
    scuffs.f.effects[0],
    /wear "worn": scuffs at strength 0.3, cap 46 levels \(at most 14 here\), largest change \d+ levels/,
  );
});

test("wear: smudges on large faces, the same for the same seed, another for another seed", async () => {
  const a = await run({ strength: 0.5, smudges: true, seed: 4 });
  const b = await run({ strength: 0.5, smudges: true, seed: 4 });
  const c = await run({ strength: 0.5, smudges: true, seed: 5 });
  assert.deepEqual(a.f.baseColor, b.f.baseColor);
  let diff = 0,
    moved = 0;
  for (let i = 0; i < a.b.covered.length; i++) {
    if (!a.b.covered[i]) continue;
    if (a.f.baseColor[i * 4] !== c.f.baseColor[i * 4]) diff++;
    if (Math.abs(a.f.baseColor[i * 4] - 0x6a) > 2) moved++;
  }
  assert.ok(diff > 1000, `seeds differ on ${diff} texels`);
  assert.ok(moved > 1000, `smudges on ${moved} texels`);
  await assert.rejects(
    run({ strength: 0.5, smudges: true, cap: 0.9 }),
    /cap 0.9 must be 0 to 0.35/,
  );
});
