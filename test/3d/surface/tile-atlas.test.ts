// Alpha card atlases: rectangles and pivots in the reply, cards inside the atlas apart by the
// padding, and the edge fill (no halo in the smaller mips).
import { test } from "node:test";
import assert from "node:assert/strict";
import { bakeAtlas } from "../../../src/core3d/surface/tile/index.ts";

const doc = {
  resolution: 256,
  padding_px: 4,
  seed: 1,
  cards: [
    {
      id: "a",
      kind: "leaf_spray" as const,
      size_mm: [300, 450] as [number, number],
    },
    {
      id: "b",
      kind: "fern_frond" as const,
      size_mm: [300, 500] as [number, number],
    },
    {
      id: "c",
      kind: "grass_tuft" as const,
      size_mm: [250, 300] as [number, number],
    },
    {
      id: "d",
      kind: "needle_twig" as const,
      size_mm: [250, 400] as [number, number],
    },
  ],
};

test("atlas: every card has a rect and a pivot in the reply, inside the atlas, apart by the padding", () => {
  const r = bakeAtlas(doc);
  const text = r.lines.join("\n");
  for (const c of r.cards) {
    assert.match(
      text,
      new RegExp(
        `card "${c.id}" ${c.kind}: .*rect \\[${c.rect.join(", ")}\\] px.*pivot`,
      ),
    );
    const [x, y, w, h] = c.rect;
    assert.ok(
      x >= 4 && y >= 4 && x + w <= 252 && y + h <= 252,
      `${c.id} inside`,
    );
    assert.ok(
      c.pivot[0] > x &&
        c.pivot[0] < x + w &&
        c.pivot[1] > y &&
        c.pivot[1] <= y + h,
    );
    assert.ok(c.parts > 0);
    for (const o of r.cards) {
      if (o === c) continue;
      const [ox, oy, ow, oh] = o.rect;
      const apart =
        x + w + 8 <= ox ||
        ox + ow + 8 <= x ||
        y + h + 8 <= oy ||
        oy + oh + 8 <= y;
      assert.ok(apart, `${c.id} and ${o.id} kept apart by twice the padding`);
    }
  }
  // each card has drawn texels, and something is cut out round them
  let on = 0;
  for (let i = 0; i < r.w * r.w; i++) if (r.rgba[i * 4 + 3] > 128) on++;
  assert.ok(on > 0.05 * r.w * r.w && on < 0.8 * r.w * r.w, `covered ${on}`);
});

test("atlas: the edge fill leaves no empty texel black and narrows the mips' halo", () => {
  const r = bakeAtlas(doc);
  let black = 0;
  for (let i = 0; i < r.w * r.w; i++)
    if (
      r.rgba[i * 4 + 3] === 0 &&
      r.rgba[i * 4] + r.rgba[i * 4 + 1] + r.rgba[i * 4 + 2] === 0
    )
      black++;
  assert.equal(black, 0);
  const worstFilled = Math.max(...r.halo.slice(1).map((h) => h.filled));
  const worstUnfilled = Math.max(...r.halo.slice(1).map((h) => h.unfilled));
  assert.ok(worstFilled < worstUnfilled, `${worstFilled} < ${worstUnfilled}`);
});

test("atlas: a wrong card kind is refused with an example", () => {
  assert.throws(
    () =>
      bakeAtlas({
        cards: [{ id: "x", kind: "palm" as never, size_mm: [100, 100] }],
      }),
    /kind must be one of leaf_spray, fern_frond, grass_tuft, needle_twig, e\.g\./,
  );
});
