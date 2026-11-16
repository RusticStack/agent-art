// Lettering leftovers: engraved ink gets a contrast check (darker on a light face, a paint fill
// where no darkening reaches it on a dark face); outlined letters take an inner line (a double
// outline); a slant in degrees leans any of our letter forms; an outlined text fitted to a box
// fills it with its outline counted.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import type { LayerSpec } from "../../../src/core3d/surface/layers.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { block } from "./solids.ts";

async function run(
  decal: Record<string, unknown>,
  colour = "#f0f0e8",
  face = "#2a2c30",
) {
  const { mesh } = await block();
  const l = unwrap(mesh, { size: 1024 });
  const b = bake(mesh, l, { occlusion: false });
  const layers: LayerSpec[] = [
    { id: "all", kind: "fill", colour: face },
    {
      id: "word",
      kind: "decal",
      colour,
      decal: {
        face: "blk:base.start",
        text: "HOME 8",
        height_mm: 10,
        letters: { weight: "heavy", width: "wide" },
        at: { point: [-0.03, 0.025, 0] },
        ...decal,
      },
    } as LayerSpec,
  ];
  return { f: compose(mesh, l, b, layers), b };
}
const count = (
  r: Awaited<ReturnType<typeof run>>,
  test: (c: Uint8ClampedArray, i: number) => boolean,
) => {
  let n = 0;
  for (let i = 0; i < r.b.covered.length; i++)
    if (r.b.covered[i] && test(r.f.baseColor, i)) n++;
  return n;
};
const line = (r: Awaited<ReturnType<typeof run>>) =>
  r.f.effects.find((s) => s.startsWith('lettering "word"')) ?? "";

test("engraved lettering: darker on a light face, a paint fill on a dark one, keep leaves it", async () => {
  const light = await run(
    { effect: "engraved", contrast: "auto" },
    "#d0d0d0",
    "#a8acb0",
  );
  assert.match(
    line(light),
    /engraved contrast 1\.\d of ink #d0d0d0 .* is under 3: COLOUR CHANGED, a darker ink #[0-9a-f]{6} chosen \(contrast [3-9]\.\d\)/,
  );
  const dark = await run({ effect: "engraved", contrast: "auto" }, "#3c3c3c");
  assert.match(
    line(dark),
    /no darker ink reaches it on a face this dark \(black gives 1\.\d\): COLOUR CHANGED, the cut is filled with paint #[0-9a-f]{6} \(contrast [3-9]\.\d\)/,
  );
  // the filled cut shows light letters on the dark face
  assert.ok(count(dark, (c, i) => c[i * 4] > 120) > 500);
  // the default keeps the stated ink and says it may not read
  const keep = await run({ effect: "engraved" }, "#3c3c3c");
  assert.match(
    line(keep),
    /kept as stated \(contrast: "keep", the default.*\); under 3 it may not read: contrast: "auto"/,
  );
  assert.equal(
    count(keep, (c, i) => c[i * 4] > 120),
    0,
  );
});

test("outlined letters with an inner line: a double outline", async () => {
  const single = await run({ outline: { width_mm: 0.35 } });
  const double = await run({
    outline: { width_mm: 0.35, inline: { width_mm: 0.25, gap_mm: 0.3 } },
  });
  const ink = (r: Awaited<ReturnType<typeof run>>) =>
    count(r, (c, i) => c[i * 4] > 120);
  const s = ink(single),
    d = ink(double);
  // heavy wide letters 10 mm high: strokes near 2.5 mm, room for a line 0.65 mm in from the outline
  assert.ok(d > s * 1.25, `double ${d}, single ${s}`);
  await assert.rejects(
    run({ outline: { width_mm: 0.35, inline: { width_mm: 0 } } }),
    /outline inline needs width_mm above 0/,
  );
  // outside the letters, the inner line sits in from the outline itself
  const out = await run({
    outline: {
      width_mm: 0.35,
      side: "outside",
      inline: { width_mm: 0.25, gap_mm: 0.3 },
    },
  });
  const plainOut = await run({ outline: { width_mm: 0.35, side: "outside" } });
  assert.ok(
    ink(out) > ink(plainOut) * 1.1,
    `outside double ${ink(out)}, single ${ink(plainOut)}`,
  );
});

test("a slant in degrees leans heavy wide letters; an outlined fit fills its box", async () => {
  const lean = async (slant: number) => {
    const r = await run({ text: "I", slant });
    // the ink's mean column (texel u) at the top half against the bottom half
    const S = r.b.covered.length ** 0.5;
    let top = 0,
      nt = 0,
      bot = 0,
      nb = 0;
    const ys: number[] = [];
    for (let i = 0; i < r.b.covered.length; i++)
      if (r.b.covered[i] && r.f.baseColor[i * 4] > 120)
        ys.push(Math.floor(i / S));
    const mid = (Math.min(...ys) + Math.max(...ys)) / 2;
    for (let i = 0; i < r.b.covered.length; i++) {
      if (!(r.b.covered[i] && r.f.baseColor[i * 4] > 120)) continue;
      const y = Math.floor(i / S),
        x = i % S;
      if (y < mid) {
        top += x;
        nt++;
      } else {
        bot += x;
        nb++;
      }
    }
    return Math.abs(top / nt - bot / nb);
  };
  const upright = await lean(0),
    leaned = await lean(15);
  const said = await run({ text: "I", slant: 15 });
  assert.match(said.f.decals[0].what, /heavy wide slanted 15 degrees/);
  assert.ok(
    leaned > upright + 3,
    `upright shift ${upright.toFixed(1)}, slanted ${leaned.toFixed(1)} texels`,
  );
  // fitted 40 x 10 mm with a 0.5 mm outline outside: the ink's box is the stated box
  const fit = await run({
    text: "HOME",
    height_mm: undefined,
    fit: { size_mm: [40, 10] },
    outline: { width_mm: 0.5, side: "outside" },
  });
  const d = fit.f.decals[0];
  assert.ok(
    Math.abs(d.size_mm[0] - 40) < 1.2 && Math.abs(d.size_mm[1] - 10) < 1.2,
    `size ${d.size_mm.map((v) => v.toFixed(1)).join(" x ")} mm`,
  );
});
