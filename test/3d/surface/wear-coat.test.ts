// Paint coats over metal: chips at edges and impacts showing the primer, then bare metal with a
// bright rim (paint metalness 0, the metal 1, chips sunk by the coats' thickness); scratches along
// a stated direction; a sun-faded top; overspray past the mask's edge.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import type { LayerSpec } from "../../../src/core3d/surface/layers.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { block } from "./solids.ts";

const PRIMER = [0x8a, 0x3b, 0x24],
  GREEN = [0x3d, 0x5a, 0x3a];
const coats = [
  { name: "primer", colour: "#8a3b24" },
  { name: "green", colour: "#3d5a3a" },
];

async function setup() {
  const { mesh } = await block();
  const l = unwrap(mesh, { size: 1024 });
  const b = bake(mesh, l, { occlusion: { rays: 8 } });
  const run = (coat: object, extra: Partial<LayerSpec> = {}) =>
    compose(
      mesh,
      l,
      b,
      [{ id: "c", kind: "coat", coat, ...extra } as LayerSpec],
      { showMasks: true },
    );
  return { mesh, b, run };
}

const near = (c: Uint8ClampedArray, i: number, rgb: number[], tol = 6) =>
  Math.abs(c[i * 4] - rgb[0]) <= tol &&
  Math.abs(c[i * 4 + 1] - rgb[1]) <= tol &&
  Math.abs(c[i * 4 + 2] - rgb[2]) <= tol;

test("coat: chips show the primer ring, then bare metal with a bright rim; paint is not metal; chips sink by the coats", async () => {
  const { b, run } = await setup();
  const f = run({
    coats,
    chips: { amount: 0.5, size_mm: 3, impacts: 3, rim_mm: 0.3 },
    seed: 3,
  });
  let green = 0,
    primer = 0,
    bare = 0,
    paintMetal = 0,
    rimBright = 0,
    sunk = 0;
  for (let i = 0; i < b.covered.length; i++) {
    if (!b.covered[i]) continue;
    const metal = f.metallicRoughness[i * 4 + 2];
    if (near(f.baseColor, i, GREEN)) {
      green++;
      if (metal > 5) paintMetal++;
    } else if (near(f.baseColor, i, PRIMER)) {
      primer++;
      if (metal > 5) paintMetal++;
      if (f.height![i] < -0.00004) sunk++;
    } else if (metal > 250) {
      bare++;
      if (f.baseColor[i * 4] > 0x8e + 10) rimBright++;
    }
  }
  assert.ok(
    green > primer && primer > 500 && bare > 200,
    `green ${green}, primer ${primer}, bare ${bare}`,
  );
  assert.equal(paintMetal, 0, "paint is not metal");
  assert.ok(
    rimBright > 50 && rimBright < bare,
    `bright rim texels ${rimBright} of ${bare}`,
  );
  assert.ok(
    sunk > primer * 0.9,
    "the primer lies one coat (0.05 mm) under the top",
  );
  assert.match(
    f.effects[0],
    /coat "c": green over primer over metal; chips on \d+ texels round \[.*\] mm \(\d+ texels down to the base, a bright rim 0.30 mm, 3 impact\(s\)\)/,
  );
  // edges chip first: chips are denser near the chamfers than on the faces' middles
  const m = f.masks!["c.chips"];
  let onEdge = 0,
    edgeT = 0,
    onFlat = 0,
    flatT = 0;
  for (let i = 0; i < m.length; i++) {
    if (!b.covered[i]) continue;
    if (b.curvature[i] > 0.3) {
      edgeT++;
      if (m[i] > 0) onEdge++;
    } else if (Math.abs(b.curvature[i]) < 0.01) {
      flatT++;
      if (m[i] > 0) onFlat++;
    }
  }
  assert.ok(
    onEdge / edgeT > 3 * (onFlat / flatT),
    `edge ${onEdge / edgeT}, flat ${onFlat / flatT}`,
  );
});

test("coat: scratches run along the stated direction; the faded top is lighter where the sun reaches; overspray past the mask", async () => {
  const { b, run } = await setup();
  const f = run({
    coats,
    chips: false,
    scratches: {
      direction: [0, 0, 1],
      length_mm: 12,
      density: 0.6,
      width_mm: 0.15,
    },
    seed: 5,
  });
  const s = f.masks!["c.scratches"];
  // texels on scratches: their neighbours along z are more often scratched than along x
  const t = 1 / 1024 / 4;
  const key = (x: number, y: number, z: number) =>
    `${Math.round(x / 0.0002)},${Math.round(y / 0.0002)},${Math.round(z / 0.0002)}`;
  const set = new Set<string>();
  for (let i = 0; i < s.length; i++)
    if (s[i] > 0.5 && b.normal[i * 3 + 1] > 0.98)
      set.add(
        key(b.position[i * 3], b.position[i * 3 + 1], b.position[i * 3 + 2]),
      );
  let along = 0,
    across = 0;
  for (const k of set) {
    const [x, y, z] = k.split(",").map((v) => +v * 0.0002);
    if (set.has(key(x, y, z + 0.0008))) along++;
    if (set.has(key(x + 0.0008, y, z))) across++;
  }
  assert.ok(set.size > 200, `scratch texels on top ${set.size}`);
  assert.ok(along > 4 * across, `along ${along}, across ${across}`);
  void t;
  // scratches go to the metal by default: metal 1 on scratch cores
  let toMetal = 0;
  for (let i = 0; i < s.length; i++)
    if (s[i] > 0.9 && f.metallicRoughness[i * 4 + 2] > 200) toMetal++;
  assert.ok(toMetal > 50);
  // fade toward +y: the top lighter than a side, rougher
  const g = run({
    coats,
    chips: false,
    fade: { toward: [0, 1, 0], amount: 0.6 },
  });
  const lum = (i: number) =>
    g.baseColor[i * 4] + g.baseColor[i * 4 + 1] + g.baseColor[i * 4 + 2];
  let top = 0,
    nt = 0,
    side = 0,
    ns = 0;
  for (let i = 0; i < b.covered.length; i++) {
    if (!b.covered[i]) continue;
    if (b.normal[i * 3 + 1] > 0.98) {
      top += lum(i);
      nt++;
    } else if (Math.abs(b.normal[i * 3 + 1]) < 0.02) {
      side += lum(i);
      ns++;
    }
  }
  assert.ok(
    top / nt > (side / ns) * 1.25,
    `top ${top / nt}, side ${side / ns}`,
  );
  // overspray: the coat masked to x < 0, speckles of green past it within 4 mm
  const o = run(
    { coats, chips: false, overspray: { width_mm: 4, density: 0.6 } },
    { mask: { box: { min: [-1, -1, -1], max: [0, 1, 1] }, soft: 0.0001 } },
  );
  let speck = 0,
    beyond = 0;
  for (let i = 0; i < b.covered.length; i++) {
    if (!b.covered[i]) continue;
    const x = b.position[i * 3];
    const isGreenish =
      o.baseColor[i * 4 + 1] < 0x80 &&
      o.baseColor[i * 4 + 1] > o.baseColor[i * 4];
    if (x > 0.0005 && x < 0.004 && isGreenish) speck++;
    if (x > 0.006 && o.masks!["c.overspray"][i] > 0) beyond++;
  }
  assert.ok(speck > 20, `overspray texels ${speck}`);
  assert.equal(beyond, 0);
});

test("coat: a stated metallic is refused, a clear coat cannot be the bottom, a base between metal and not warns", async () => {
  const { run } = await setup();
  assert.throws(
    () => run({ coats }, { metallic: 0.5 }),
    /paint is not a metal/,
  );
  assert.throws(
    () => run({ coats: [{ clear: true }] }),
    /bottom coat cannot be clear/,
  );
  assert.throws(() => run({}), /coat needs coats/);
  const f = run({ coats, base: { metallic: 0.5 } });
  assert.match(
    f.effects[0],
    /! base metallic 0.5: a surface is a metal \(1\) or not \(0\)/,
  );
  // a clear coat over the colour: the colour shows, glossier
  const c = run({ coats: [...coats, { clear: true }], chips: false });
  assert.ok(c.metallicRoughness.some((v, i) => i % 4 === 1 && v > 0 && v < 40));
});
