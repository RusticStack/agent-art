// The key's shadow on the mat: cast along the key and blurred to the softness, so its edge is a
// straight line at every tile size (no stair steps); the frame of a view from above holds it; its
// length follows the key's elevation or a stated shadow_length; under a hand-sized block lit from
// high above the mat next to it is clearly darker.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { decodePNG } from "../../../src/base/png.js";
import { Studio } from "../../../src/core3d/look/sheet.ts";
import type { Sheet } from "../../../src/core3d/look/sheet.ts";
import { bake } from "../../../src/core3d/surface/bake.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import { texturedMesh } from "../../../src/core3d/surface/look.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { block, round } from "../surface/solids.ts";

type V3 = [number, number, number];
const studio = new Studio();
after(() => studio.close());

const textured = async (which: "round" | "block") => {
  const { mesh } = await (which === "round" ? round() : block());
  const l = unwrap(mesh, { size: 256 });
  const b = bake(mesh, l, { occlusion: false });
  return texturedMesh(
    mesh,
    l,
    compose(mesh, l, b, [{ id: "a", kind: "fill", colour: "#9a9ca0" }]),
  );
};
const tileOf = (s: Sheet) => {
  const d = decodePNG(Buffer.from(s.png));
  const t = s.tiles[0];
  const lum = new Float32Array(t.w * t.h);
  for (let y = 0; y < t.h; y++)
    for (let x = 0; x < t.w; x++) {
      const i = ((t.y + y) * d.width + t.x + x) * 4;
      lum[y * t.w + x] =
        0.2126 * d.data[i] + 0.7152 * d.data[i + 1] + 0.0722 * d.data[i + 2];
    }
  return { lum, w: t.w, h: t.h, mpp: t.mpp! };
};
/** Per row, the sub-pixel x where the value first falls halfway from the mat to the shadow, scanning from the left. */
function leftEdge(
  t: ReturnType<typeof tileOf>,
  mat: number,
  dark: number,
  y: number,
) {
  const mid = (mat + dark) / 2;
  for (let x = 1; x < t.w; x++) {
    const a = t.lum[y * t.w + x - 1],
      b = t.lum[y * t.w + x];
    if (a > mid && b <= mid) return x - 1 + (a - mid) / (a - b);
  }
  return -1;
}

test("mat shadow: a straight edge at two tile sizes, held in the frame, as long as the elevation says", async () => {
  const tm = await textured("block");
  const shot = async (tile: number, dir: V3, extra: object = {}) =>
    tileOf(
      await studio.sheet(tm, {
        mode: "textured",
        views: ["top"],
        tile,
        edges: false,
        look: { preset: "flat_studio", dir, top: 0, contact: 0, ...extra },
      }),
    );
  const el = (35 * Math.PI) / 180;
  const dir: V3 = [Math.cos(el), Math.sin(el), 0];
  for (const tile of [700, 1400]) {
    const t = await shot(tile, dir);
    const mat = t.lum[2 * t.w + 2];
    let dark = mat;
    for (const v of t.lum) dark = Math.min(dark, v);
    // the shadow's outer edge over the middle of the block: a straight line (fit and residual)
    const ys: number[] = [],
      xs: number[] = [];
    for (let y = Math.round(t.h * 0.35); y < t.h * 0.65; y++) {
      const x = leftEdge(t, mat, dark, y);
      if (x > 0) {
        ys.push(y);
        xs.push(x);
      }
    }
    assert.ok(ys.length > 20, `${tile}: edge found on ${ys.length} rows`);
    const n = ys.length;
    const my = ys.reduce((a, b) => a + b) / n,
      mx = xs.reduce((a, b) => a + b) / n;
    let sxy = 0,
      syy = 0;
    for (let i = 0; i < n; i++) {
      sxy += (ys[i] - my) * (xs[i] - mx);
      syy += (ys[i] - my) ** 2;
    }
    const k = sxy / syy;
    const worst = Math.max(
      ...xs.map((x, i) => Math.abs(x - (mx + k * (ys[i] - my)))),
    );
    assert.ok(
      // 0.6 on the browser (a blurred texture); 1.2 on the cpu renderer (B5: 16 shadow rays per
      // pixel leave a grain of a level in the penumbra, which scales with the tile: 1.00 px at
      // 700 px and 1.82 px at 1400 px measured)
      worst < (1.2 * tile) / 700,
      `${tile} px tile: the shadow's edge is off a straight line by ${worst.toFixed(2)} px`,
    );
    // the frame holds the shadow: the tile's border is plain mat
    let border = 0;
    for (let x = 0; x < t.w; x++)
      for (const y of [0, 1, t.h - 2, t.h - 1])
        if (Math.abs(t.lum[y * t.w + x] - mat) > 3) border++;
    for (let y = 0; y < t.h; y++)
      for (const x of [0, 1, t.w - 2, t.w - 1])
        if (Math.abs(t.lum[y * t.w + x] - mat) > 3) border++;
    assert.equal(border, 0, `${tile}: ${border} border pixels not plain mat`);
  }
  // the length: the shadow's outer edge from the block's far side (60 mm across, 50 mm high), at
  // shadow_length 1 and 2, in mm
  const reach = async (L: number) => {
    const t = await shot(700, dir, { shadow_length: L });
    const mat = t.lum[2 * t.w + 2];
    let dark = mat;
    for (const v of t.lum) dark = Math.min(dark, v);
    const y = Math.round(t.h / 2);
    // the block's lit side is the last pixel that is not mat; its far side 60 mm left of it
    let x1 = -1;
    for (let x = 0; x < t.w; x++)
      if (Math.abs(t.lum[y * t.w + x] - mat) > 6) x1 = x + 1;
    const far = x1 - 0.06 / t.mpp;
    return (far - leftEdge(t, mat, dark, y)) * t.mpp * 1000;
  };
  const one = await reach(1),
    two = await reach(2);
  // the top edge cast L x its height out
  const want = (L: number) => 50 * L;
  assert.ok(
    Math.abs(one - want(1)) < 2.5,
    `length 1: ${one.toFixed(1)} mm, want ${want(1).toFixed(1)}`,
  );
  assert.ok(
    Math.abs(two - want(2)) < 3.5,
    `length 2: ${two.toFixed(1)} mm, want ${want(2).toFixed(1)}`,
  );
});

test("mat shadow: under a hand-sized block lit from high above, the mat next to it is darker", async () => {
  const tm = await textured("block");
  const el = (80 * Math.PI) / 180;
  const s = await studio.sheet(tm, {
    mode: "textured",
    views: ["top"],
    tile: 700,
    edges: false,
    look: {
      preset: "flat_studio",
      dir: [Math.cos(el) * 0.7, Math.sin(el), Math.cos(el) * 0.7],
    },
  });
  assert.match(s.light, /the key's shadow cast on it smooth/);
  const t = tileOf(s);
  const mat = t.lum[2 * t.w + 2];
  // a row through the middle: the first model pixel from the left, and the mat 1 to 3 mm left of it
  const y = Math.round(t.h / 2);
  let edge = -1;
  for (let x = 0; x < t.w; x++)
    if (Math.abs(t.lum[y * t.w + x] - mat) > 40) {
      edge = x;
      break;
    }
  // B5: a crisp cast shadow is itself more than 40 under the mat (the cpu renderer's; the page's
  // blurred one was not), so go on to the block's lit top, the first pixel back at the mat's value
  while (edge > 0 && edge < t.w && t.lum[y * t.w + edge] < mat - 3) edge++;
  const px = (mm: number) => Math.round(mm / 1000 / t.mpp);
  const near = t.lum[y * t.w + edge - px(2)];
  assert.ok(
    mat - near >= 10,
    `mat ${mat.toFixed(0)}, 2 mm from the block ${near.toFixed(0)}`,
  );
});
