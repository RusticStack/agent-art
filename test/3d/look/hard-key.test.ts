// The hard key look: on a generated block of one grey, the face toward the key and a face
// sideways to it show the step a look picture lit by one strong light shows (185 against 68, a
// ratio of 2.7), within 10 percent, without clipping; the flat studio's most is stated and lower.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { Studio } from "../../../src/core3d/look/sheet.ts";
import { hardKeyLook } from "../../../src/core3d/surface/hardkey.ts";
import { greyBlock, middles } from "./greyblock.ts";

const studio = new Studio();
after(() => studio.close());
const GREY = "#9a9ca0";

test("hard key: a top-to-side step of 2.7 on a grey block, within 10 %, not clipped; the flat studio's most is lower", async () => {
  const tm = await greyBlock();
  // the key straight above: the top is toward it, the +x side sideways to it
  const hk = hardKeyLook({
    dir: [0, 1, 0],
    side: [1, 0, 0],
    steps: { toward: 185, side: 68 },
    colour: GREY,
    environment_share: 0,
  });
  console.log(hk.text);
  assert.ok(hk.ceiling.ratio < 2.7, `flat studio ceiling ${hk.ceiling.ratio}`);
  const s = await studio.sheet(tm, {
    mode: "textured",
    views: ["top", "left"],
    tile: 700,
    edges: false,
    look: hk.look,
  });
  const [top, side] = middles(s);
  const ratio = top.median / side.median;
  console.log(
    `rendered: top ${top.median.toFixed(0)}, side ${side.median.toFixed(0)}, ratio ${ratio.toFixed(2)}`,
  );
  assert.ok(
    Math.abs(ratio / 2.72 - 1) <= 0.1,
    `ratio ${ratio.toFixed(2)} (top ${top.median}, side ${side.median})`,
  );
  assert.ok(top.max < 255, `top clipped (${top.max})`);
  assert.ok(Math.abs(top.median - 185) <= 12, `top ${top.median}`);
  // the flat studio at the same key: a smaller step
  const f = await studio.sheet(tm, {
    mode: "textured",
    views: ["top", "left"],
    tile: 700,
    edges: false,
    look: { preset: "flat_studio", dir: [0, 1, 0] },
  });
  const [ft, fs] = middles(f);
  console.log(
    `flat studio: top ${ft.median.toFixed(0)}, side ${fs.median.toFixed(0)}, ratio ${(ft.median / fs.median).toFixed(2)}`,
  );
  assert.ok(ft.median / fs.median < ratio - 0.4);
  assert.match(s.light, /exposure [\d.]+ \(every light part times it\)/);
});

test("hard key: refusals say what works", () => {
  assert.throws(
    () => hardKeyLook({ steps: { toward: 254, side: 60 } }),
    /over 250 clips/,
  );
  assert.throws(
    () => hardKeyLook({ steps: { toward: 100, side: 120 } }),
    /side < toward/,
  );
});
