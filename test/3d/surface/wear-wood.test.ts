// Wood as a layer: rings along the stated grain (long grain on the sides, rings on end faces),
// knots, oil where the mask says hands hold, chips to pale bare wood, species presets; never metal.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import type { LayerSpec } from "../../../src/core3d/surface/layers.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { round } from "./solids.ts";

async function setup() {
  const { mesh } = await round();
  const l = unwrap(mesh, { size: 1024 });
  const b = bake(mesh, l, { occlusion: { rays: 8 } });
  const run = (wood: object, extra: Partial<LayerSpec> = {}) =>
    compose(
      mesh,
      l,
      b,
      [{ id: "w", kind: "wood", wood, ...extra } as LayerSpec],
      { showMasks: true },
      {},
      // a metal under it: wood still ends metalness 0
      {
        assign: [
          { material: { colour: "#909090", roughness: 0.3, metallic: 1 } },
        ],
      },
    );
  return { b, run };
}

const lum = (c: Uint8ClampedArray, i: number) =>
  0.3 * c[i * 4] + 0.59 * c[i * 4 + 1] + 0.11 * c[i * 4 + 2];

test("wood: the grain runs along the stated direction; end faces show rings; never metal", async () => {
  const { b, run } = await setup();
  const f = run({
    grain: { direction: [0, 0, 1], warp: 0 },
    pores: false,
    chips: false,
    dents: false,
  });
  // texels on the round side: colour steps across the grain more than along it
  const key = (x: number, y: number, z: number) =>
    `${Math.round(x / 0.0003)},${Math.round(y / 0.0003)},${Math.round(z / 0.0003)}`;
  const at = new Map<string, number>();
  for (let i = 0; i < b.covered.length; i++)
    if (b.covered[i] && Math.abs(b.normal[i * 3 + 2]) < 0.1)
      at.set(
        key(b.position[i * 3], b.position[i * 3 + 1], b.position[i * 3 + 2]),
        i,
      );
  let dAlong = 0,
    nA = 0,
    dAcross = 0,
    nX = 0;
  for (const i of at.values()) {
    const x = b.position[i * 3],
      y = b.position[i * 3 + 1],
      z = b.position[i * 3 + 2];
    const j = at.get(key(x, y, z + 0.0012));
    if (j !== undefined) {
      dAlong += Math.abs(lum(f.baseColor, i) - lum(f.baseColor, j));
      nA++;
    }
    // round the rod by about 1.2 mm
    const a = Math.atan2(y, x) + 0.0012 / Math.hypot(x, y);
    const r = Math.hypot(x, y);
    const k = at.get(key(r * Math.cos(a), r * Math.sin(a), z));
    if (k !== undefined) {
      dAcross += Math.abs(lum(f.baseColor, i) - lum(f.baseColor, k));
      nX++;
    }
  }
  assert.ok(nA > 500 && nX > 100, `pairs ${nA} along, ${nX} across`);
  assert.ok(
    dAcross / nX > 3 * (dAlong / nA),
    `across ${dAcross / nX}, along ${dAlong / nA}`,
  );
  // end grain on the end faces only
  const e = f.masks!["w.end_grain"];
  let ends = 0,
    sides = 0;
  for (let i = 0; i < e.length; i++) {
    if (!b.covered[i]) continue;
    if (Math.abs(b.normal[i * 3 + 2]) > 0.95 && e[i] > 0.9) ends++;
    if (Math.abs(b.normal[i * 3 + 2]) < 0.3 && e[i] > 0) sides++;
  }
  assert.ok(ends > 300);
  assert.equal(sides, 0);
  for (let i = 0; i < b.covered.length; i++)
    if (b.covered[i]) assert.equal(f.metallicRoughness[i * 4 + 2], 0);
  assert.match(
    f.effects[0],
    /wood "w": species pale, rings 2.0 mm round a pith line through \[.*\] mm along \[0, 0, 1\].*metalness 0 \(wood is not a metal\)/,
  );
  assert.throws(
    () => run({ grain: { direction: [0, 0, 1] } }, { metallic: 1 }),
    /wood is not a metal/,
  );
  assert.throws(() => run({}), /wood needs grain/);
});

test("wood: oil darkens and glosses the held part; chips show pale wood; knots dark; species differ", async () => {
  const { b, run } = await setup();
  const held = { box: { min: [-1, -1, 0.02], max: [1, 1, 0.06] }, soft: 0.001 };
  const plain = run({
    species: "pale",
    grain: { direction: [0, 0, 1] },
    chips: false,
    dents: false,
  });
  const oiled = run({
    species: "pale",
    grain: { direction: [0, 0, 1] },
    chips: false,
    dents: false,
    oil: { mask: held },
  });
  let darker = 0,
    glossier = 0,
    n = 0;
  for (let i = 0; i < b.covered.length; i++) {
    if (!b.covered[i]) continue;
    const z = b.position[i * 3 + 2];
    if (z < 0.025 || z > 0.055) continue;
    n++;
    if (lum(oiled.baseColor, i) < lum(plain.baseColor, i) - 10) darker++;
    if (
      oiled.metallicRoughness[i * 4 + 1] <
      plain.metallicRoughness[i * 4 + 1] - 40
    )
      glossier++;
  }
  assert.ok(
    darker > n * 0.9 && glossier > n * 0.9,
    `${darker}, ${glossier} of ${n}`,
  );
  // chips at the end edges, pale and sunk
  const ch = run({
    species: "oiled_dark",
    grain: { direction: [0, 0, 1] },
    chips: { amount: 0.8, size_mm: 2 },
    dents: false,
  });
  let pale = 0;
  for (let i = 0; i < b.covered.length; i++)
    if (
      ch.masks!["w.chips"][i] > 0.9 &&
      lum(ch.baseColor, i) > 110 &&
      ch.height![i] < -0.0001
    )
      pale++;
  assert.ok(pale > 100, `pale sunk chip texels ${pale}`);
  // a knot at a stated point: dark there
  const pt = [0.015, 0, 0.03];
  const kn = run({
    species: "pale",
    grain: { direction: [0, 0, 1] },
    knots: [{ at: pt, size_mm: 6 }],
    chips: false,
    dents: false,
  });
  let core = 0;
  for (let i = 0; i < b.covered.length; i++) {
    const d = Math.hypot(
      b.position[i * 3] - pt[0],
      b.position[i * 3 + 1] - pt[1],
      b.position[i * 3 + 2] - pt[2],
    );
    if (b.covered[i] && d < 0.0012 && lum(kn.baseColor, i) < 100) core++;
  }
  assert.ok(core > 10, `dark knot core texels ${core}`);
  // species: pale lighter than oiled dark; weathered grey low in colour
  const mean = (f: { baseColor: Uint8ClampedArray }) => {
    const s = [0, 0, 0];
    let k = 0;
    for (let i = 0; i < b.covered.length; i++)
      if (b.covered[i]) {
        for (let q = 0; q < 3; q++) s[q] += f.baseColor[i * 4 + q];
        k++;
      }
    return s.map((v) => v / k);
  };
  const dark = mean(ch),
    pl = mean(plain),
    grey = mean(
      run({ species: "weathered_grey", grain: { direction: [0, 0, 1] } }),
    );
  assert.ok(pl[0] > dark[0] + 50);
  assert.ok(
    grey[0] - grey[2] < 25 && pl[0] - pl[2] > 40,
    `grey ${grey}, pale ${pl}`,
  );
  assert.throws(
    () => run({ species: "oak", grain: { direction: [0, 0, 1] } }),
    /species "oak" is not one of pale, oiled_dark, weathered_grey/,
  );
});
