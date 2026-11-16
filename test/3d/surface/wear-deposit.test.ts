// Deposits and heat: heat tint bands along an axis (hot end blue, then purple, bronze, straw; the
// metal stays metal), soot at an opening fading along its direction (not metal, rough), grease
// near a point (darker, glossier), dust on faces up and in cavities (not metal).
import { test } from "node:test";
import assert from "node:assert/strict";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import type { LayerSpec } from "../../../src/core3d/surface/layers.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { block, round } from "./solids.ts";

const STEEL = {
  assign: [{ material: { colour: "#a0a4a8", roughness: 0.3, metallic: 1 } }],
};

async function on(shape: typeof round) {
  const { mesh } = await shape();
  const l = unwrap(mesh, { size: 512 });
  const b = bake(mesh, l, { occlusion: { rays: 8 } });
  const run = (deposit: object, mats: object = STEEL) =>
    compose(
      mesh,
      l,
      b,
      [{ id: "d", kind: "deposit", deposit } as LayerSpec],
      { showMasks: true },
      {},
      mats,
    );
  return { b, run };
}

test("deposit: heat tint from the hot end (blue) to the cool end (straw), the metal kept; soot fades along its direction", async () => {
  const { b, run } = await on(round);
  const f = run({ heat: { from: [0, 0, 0.08], to: [0, 0, 0], length_mm: 60 } });
  const mean = (z0: number, z1: number) => {
    const s = [0, 0, 0];
    let n = 0;
    for (let i = 0; i < b.covered.length; i++) {
      const z = b.position[i * 3 + 2];
      if (
        !b.covered[i] ||
        Math.abs(b.normal[i * 3 + 2]) > 0.3 ||
        z < z0 ||
        z > z1
      )
        continue;
      for (let q = 0; q < 3; q++) s[q] += f.baseColor[i * 4 + q];
      n++;
    }
    return s.map((v) => v / n);
  };
  const hot = mean(0.068, 0.075),
    cool = mean(0.025, 0.032);
  assert.ok(hot[2] > hot[0], `hot end blue: ${hot}`);
  assert.ok(cool[0] > cool[2] + 15, `cool end straw: ${cool}`);
  for (let i = 0; i < b.covered.length; i++)
    if (f.masks!["d.heat"][i] > 0.3)
      assert.ok(f.metallicRoughness[i * 4 + 2] > 250, "heat tint stays metal");
  assert.match(
    f.effects[0],
    /deposit "d": heat on \d+ texels round .*metalness kept/,
  );
  // on a non-metal the reply warns
  assert.match(
    run({ heat: { from: [0, 0, 0.08], to: [0, 0, 0], length_mm: 60 } }, {})
      .effects[0],
    /! heat tint on \d+ texels that are not metal/,
  );
  // soot from a point on the side, fading along +z: further ahead than behind
  const s = run({
    soot: [
      {
        at: [0, 0.015, 0.03],
        radius_mm: 5,
        direction: [0, 0, 1],
        length_mm: 25,
      },
    ],
  });
  const m = s.masks!["d.soot"];
  let ahead = 0,
    behind = 0,
    metal = 0;
  for (let i = 0; i < m.length; i++) {
    if (!(m[i] > 0.1)) continue;
    const z = b.position[i * 3 + 2];
    if (z > 0.04) ahead++;
    if (z < 0.02) behind++;
    if (m[i] > 0.6 && s.metallicRoughness[i * 4 + 2] > 60) metal++;
  }
  assert.ok(
    ahead > 50 && behind < ahead / 5,
    `ahead ${ahead}, behind ${behind}`,
  );
  assert.equal(metal, 0, "soot is not metal");
  assert.throws(() => run({}), /deposit says nothing to do/);
});

test("deposit: grease darkens and glosses near its point; dust settles on faces up, not on the bottom", async () => {
  const { b, run } = await on(block);
  // a rough steel, so the gloss shows
  const ROUGH = {
    assign: [{ material: { colour: "#a0a4a8", roughness: 0.7, metallic: 1 } }],
  };
  const plain = run({ dust: { amount: 0 } }, ROUGH);
  // a point on the top face, beside the pocket
  let at: number[] = [];
  for (let i = 0; i < b.covered.length && !at.length; i++)
    if (
      b.covered[i] &&
      b.normal[i * 3 + 1] > 0.99 &&
      b.position[i * 3 + 1] > 0.049 &&
      Math.abs(b.position[i * 3 + 2]) > 0.02
    )
      at = [b.position[i * 3], b.position[i * 3 + 1], b.position[i * 3 + 2]];
  const g = run({ grease: [{ at, within_mm: 10 }] }, ROUGH);
  let darker = 0,
    glossy = 0;
  for (let i = 0; i < b.covered.length; i++)
    if (g.masks!["d.grease"][i] > 0.3) {
      if (g.baseColor[i * 4] < plain.baseColor[i * 4] - 20) darker++;
      if (
        g.metallicRoughness[i * 4 + 1] <
        plain.metallicRoughness[i * 4 + 1] - 20
      )
        glossy++;
    }
  assert.ok(
    darker > 100 && glossy > 100,
    `${darker} darker, ${glossy} glossier`,
  );
  const d = run({ dust: { amount: 0.6 } });
  const m = d.masks!["d.dust"];
  let up = 0,
    nu = 0,
    down = 0;
  for (let i = 0; i < m.length; i++) {
    if (!b.covered[i]) continue;
    if (b.normal[i * 3 + 1] > 0.95) {
      nu++;
      if (m[i] > 0.3) up++;
    }
    if (b.normal[i * 3 + 1] < -0.95 && m[i] > 0.3) down++;
  }
  assert.ok(up > nu * 0.4, `dust on ${up} of ${nu} faces up`);
  assert.equal(down, 0);
  for (let i = 0; i < m.length; i++)
    if (m[i] > 0.95) assert.ok(d.metallicRoughness[i * 4 + 2] < 20);
});
