// The inner line of outlined letters is never thinner than MIN_INLINE_TEXELS: a line of one texel
// is widened, a line of half a texel is dropped, each with a warning line. A stamp cut from a
// picture drawn from too few picture pixels per texel says so.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import type { LayerSpec } from "../../../src/core3d/surface/layers.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import {
  MIN_INLINE_TEXELS,
  MIN_STAMP_PX_PER_TEXEL,
} from "../../../src/core3d/surface/decal.ts";
import { block } from "./solids.ts";

async function run(decal: Record<string, unknown>) {
  const { mesh } = await block();
  const l = unwrap(mesh, { size: 1024 });
  const b = bake(mesh, l, { occlusion: false });
  const layers: LayerSpec[] = [
    { id: "all", kind: "fill", colour: "#2a2c30" },
    {
      id: "word",
      kind: "decal",
      colour: "#f0f0e8",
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
  const f = compose(mesh, l, b, layers);
  return { f, b, rep: f.decals.find((d) => d.id === "word")! };
}

const ink = (r: Awaited<ReturnType<typeof run>>) => {
  let n = 0;
  for (let i = 0; i < r.b.covered.length; i++)
    if (r.b.covered[i] && r.f.baseColor[i * 4] > 120) n++;
  return n;
};

test("an inner line of one texel is widened, of half a texel dropped; each says so", async () => {
  const probe = await run({ outline: { width_mm: 0.35 } });
  const mmPerTexel = 1000 / probe.rep.density;
  const one = await run({
    outline: { width_mm: 0.35, inline: { width_mm: mmPerTexel, gap_mm: 0.3 } },
  });
  assert.ok(
    one.rep.warnings.some((w) =>
      new RegExp(
        `inner line .* is 1\\.0 texels \\(it speckles under ${MIN_INLINE_TEXELS}\\): widened to`,
      ).test(w),
    ),
    one.rep.warnings.join("; "),
  );
  const half = await run({
    outline: {
      width_mm: 0.35,
      inline: { width_mm: mmPerTexel * 0.5, gap_mm: 0.3 },
    },
  });
  assert.ok(
    half.rep.warnings.some((w) => /inner line .* DROPPED .* texels\/m/.test(w)),
    half.rep.warnings.join("; "),
  );
  // dropped: the same ink as the single outline; widened: more
  assert.equal(ink(half), ink(probe));
  assert.ok(ink(one) > ink(probe));
  // a line wide enough is kept as stated, no warning
  const wide = await run({
    outline: {
      width_mm: 0.35,
      inline: { width_mm: mmPerTexel * 2, gap_mm: 0.3 },
    },
  });
  assert.ok(!wide.rep.warnings.some((w) => /inner line/.test(w)));
  assert.equal(MIN_STAMP_PX_PER_TEXEL, 0.5);
});
