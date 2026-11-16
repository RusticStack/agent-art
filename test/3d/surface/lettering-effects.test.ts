// Lettering effects: outlined letters (a stroke in mm along the outline, inside or outside),
// raised and engraved lettering that writes the height map so the light catches it, and a lighter
// ink chosen when the stated one has too little contrast against its face ("keep" leaves it).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { Studio } from "../../../src/core3d/look/sheet.ts";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose, contrastRatio } from "../../../src/core3d/surface/layers.ts";
import type { LayerSpec } from "../../../src/core3d/surface/layers.ts";
import { texturedMesh } from "../../../src/core3d/surface/look.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { block } from "./solids.ts";

const studio = new Studio();
after(() => studio.close());

const FACE = "#2a2c30";
async function run(decal: Record<string, unknown>, colour = "#f0f0e8") {
  const { mesh } = await block();
  const l = unwrap(mesh, { size: 1024 });
  const b = bake(mesh, l, { occlusion: false });
  const layers: LayerSpec[] = [
    { id: "all", kind: "fill", colour: FACE },
    {
      id: "word",
      kind: "decal",
      colour,
      decal: {
        face: "blk:base.start",
        text: "HOME 8",
        height_mm: 10,
        letters: { weight: "heavy" },
        at: { point: [-0.03, 0.025, 0] },
        ...decal,
      },
    } as LayerSpec,
  ];
  const f = compose(mesh, l, b, layers);
  return { f, mesh, l, b };
}

const inked = (
  f: { baseColor: Uint8ClampedArray },
  b: { covered: Uint8Array },
  min = 120,
) => {
  let n = 0;
  for (let i = 0; i < b.covered.length; i++)
    if (b.covered[i] && f.baseColor[i * 4] > min) n++;
  return n;
};

test("lettering: outlined letters inside and outside, with a fill", async () => {
  const filled = await run({});
  const inside = await run({ outline: { width_mm: 0.5 } });
  const outside = await run({ outline: { width_mm: 0.5, side: "outside" } });
  const withFill = await run({
    outline: { width_mm: 0.5, fill: "#c03020" },
  });
  const a = inked(filled.f, filled.b),
    i = inked(inside.f, inside.b),
    o = inked(outside.f, outside.b);
  // heavy letters 10 mm high have strokes about 2 mm wide: an inside outline keeps about half
  assert.ok(i < a * 0.85 && i > a * 0.25, `inside ${i} of ${a}`);
  // outside: a band round the letters, none of the letters' own inside
  assert.ok(o > a * 0.3, `outside ${o} of ${a}`);
  // the fill colours the letters' inside red
  let red = 0;
  const F = withFill.f.baseColor;
  for (let k = 0; k < withFill.b.covered.length; k++)
    if (withFill.b.covered[k] && F[k * 4] > 150 && F[k * 4 + 1] < 90) red++;
  assert.ok(red > a * 0.2, `fill ${red}`);
  await assert.rejects(run({ outline: { width_mm: 0 } }), /outline width_mm 0/);
});

test("lettering: raised and engraved write the height map; the look draws it as relief", async () => {
  const flat = await run({});
  assert.equal(flat.f.height, null);
  const up = await run({ effect: "raised", depth_mm: 0.4 });
  const down = await run({ effect: "engraved" }, "#202020");
  const range = (h: Float32Array) => {
    let lo = 0,
      hi = 0;
    for (const v of h) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    return [lo, hi];
  };
  const [, hi] = range(up.f.height!);
  const [lo] = range(down.f.height!);
  assert.ok(Math.abs(hi - 0.0004) < 1e-6, `raised ${hi}`);
  assert.ok(Math.abs(lo + 0.0003) < 1e-6, `engraved ${lo}`);
  const opts = {
    mode: "textured" as const,
    tile: 700,
    edges: false,
    views: ["right"],
    look: "flat_studio" as const,
  };
  const tm = texturedMesh(up.mesh, up.l, up.f);
  assert.ok(tm.texture!.height && tm.texture!.heightRange! > 0.0003);
  assert.ok(tm.texture!.normal, "no normal map");
  const bumped = await studio.sheet(tm, opts);
  const plain = await studio.sheet(
    {
      ...tm,
      texture: { ...tm.texture!, height: undefined, normal: undefined },
    },
    opts,
  );
  let diff = 0;
  for (let k = 0; k < bumped.png.length && k < plain.png.length; k++)
    if (bumped.png[k] !== plain.png[k]) diff++;
  assert.ok(diff > 100, "the relief does not show");
});

test("lettering: a dark ink on a dark face keeps its colour by default and says so; auto lightens it and says COLOUR CHANGED", async () => {
  const auto = await run({ contrast: "auto" }, "#3a3a3a");
  const line = auto.f.effects.find((s) => s.startsWith('lettering "word"'))!;
  assert.match(
    line,
    /contrast 1\.\d of ink #3a3a3a against the face #2a2c30 is under 3: COLOUR CHANGED, a lighter ink #[0-9a-f]{6} chosen \(contrast [3-9]\.\d\) because contrast: "auto" was asked/,
  );
  const chosen = line.match(/a lighter ink (#[0-9a-f]{6})/)![1];
  const rgb = [1, 3, 5].map((k) => parseInt(chosen.slice(k, k + 2), 16));
  assert.ok(contrastRatio(rgb, [42, 44, 48]) >= 3);
  assert.ok(inked(auto.f, auto.b, 75) > 500, "no lighter letters drawn");
  const keep = await run({}, "#3a3a3a");
  assert.match(
    keep.f.effects.find((s) => s.startsWith('lettering "word"'))!,
    /contrast 1\.\d of ink #3a3a3a against the face #2a2c30, kept as stated \(contrast: "keep", the default/,
  );
  assert.equal(inked(keep.f, keep.b, 75), 0);
  const fine = await run({});
  assert.match(
    fine.f.effects.find((s) => s.startsWith('lettering "word"'))!,
    /kept \(at least 3\)/,
  );
});
