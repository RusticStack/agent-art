// Letter forms of our own for decals: upper and lower case, weights, widths and styles, text fitted
// to the box a picture's lettering fills, the least cap height that reads per weight, and the
// close-up of a decal beside its own region of the picture, through the same camera.
import { test } from "node:test";
import assert from "node:assert/strict";
import { coverage } from "../../../src/base/vector.js";
import { bake } from "../../../src/core3d/surface/bake.ts";
import {
  decalPictureClose,
  leastCapTexels,
} from "../../../src/core3d/surface/decal.ts";
import type { DecalReport } from "../../../src/core3d/surface/decal.ts";
import { projectToPicture } from "../../../src/core3d/surface/guide.ts";
import type { Basis } from "../../../src/core3d/surface/guide.ts";
import { compose } from "../../../src/core3d/surface/layers.ts";
import type { LayerSpec } from "../../../src/core3d/surface/layers.ts";
import {
  LETTER_CHARS,
  lettersInk,
  lettersLoops,
  lettersText,
  lettersWidth,
} from "../../../src/core3d/surface/letters.ts";
import type { LetterStyle } from "../../../src/core3d/surface/letters.ts";
import { unwrap } from "../../../src/core3d/surface/unwrap.ts";
import { block } from "./solids.ts";

type V2 = [number, number];
type V3 = [number, number, number];
const { mesh } = await block();
const layout = unwrap(mesh, { density: 3000 });
const maps = bake(mesh, layout, { occlusion: false });
const run = (layers: LayerSpec[], ctx = {}) =>
  compose(mesh, layout, maps, layers, ctx, { colour: "#808080" });
const decal = (id: string, d: LayerSpec["decal"]): LayerSpec => ({
  id,
  kind: "decal",
  colour: "#f0f0f0",
  decal: d,
});

/** A text rasterised straight onto a texel grid, `cap` texels high, offset by a part of a texel. */
function raster(s: string, style: LetterStyle, cap: number, o: V2 = [0, 0]) {
  const W = Math.ceil(lettersWidth(s, style) * cap) + 8,
    H = Math.ceil(cap * 1.6) + 8;
  const img = new Float32Array(W * H);
  for (const L of lettersLoops(s, { ...style, align: "left" })) {
    const P = L.map(
      ([x, y]) => [4 + o[0] + x * cap, H / 2 + o[1] - y * cap] as V2,
    );
    const c = coverage([P], "nonzero", [0, 0, W, H]);
    if (!c) continue;
    for (let j = 0; j < c.h; j++)
      for (let i = 0; i < c.w; i++) {
        const k = (c.y0 + j) * W + c.x0 + i;
        img[k] = Math.max(img[k], c.a[j * c.w + i]);
      }
  }
  return {
    img,
    W,
    H,
    at: (x: number, y: number) =>
      img[
        Math.floor(H / 2 + o[1] - y * cap) * W + Math.floor(4 + o[0] + x * cap)
      ],
  };
}
const inkOf = (img: Float32Array) => img.reduce((a, v) => a + v, 0);

test("letter forms: lower case of its own, weights, widths and styles; an unknown character is named", () => {
  for (const ch of LETTER_CHARS)
    assert.ok(lettersLoops(ch).length > 0, `no loops for ${ch}`);
  // lower case is drawn as itself: smaller ink, a different outline
  const up = inkOf(raster("abeg", {}, 20).img),
    low = inkOf(raster("ABEG", {}, 20).img);
  assert.ok(up < low * 0.85, `lower ${up} upper ${low}`);
  assert.ok(lettersInk("g").bottom < -0.2, "g has a descender");
  assert.ok(
    Math.abs(lettersInk("x").top - 0.7) < 0.05,
    "x reaches the x-height",
  );
  // heavier letters carry more ink, wider letters are wider, a slant leans them
  const ink = (w: LetterStyle["weight"]) =>
    inkOf(raster("HANDLE 42", { weight: w }, 16).img);
  assert.ok(ink("light") < ink("regular") && ink("regular") < ink("heavy"));
  assert.ok(
    lettersWidth("HANDLE", { width: "condensed" }) < lettersWidth("HANDLE") &&
      lettersWidth("HANDLE") < lettersWidth("HANDLE", { width: "wide" }),
  );
  const xs = (st: LetterStyle) => {
    let top = 0,
      bot = 0;
    for (const L of lettersLoops("I", st))
      for (const [x, y] of L) {
        if (y > 0.4) top = Math.max(top, x);
        if (y < -0.4) bot = Math.max(bot, x);
      }
    return top - bot;
  };
  assert.ok(Math.abs(xs({})) < 1e-9);
  assert.ok(xs({ style: "slanted" }) > 0.15);
  // a heavy horizontal is thinner than a heavy vertical (a broad pen keeps the counters open)
  const H = raster("H", { weight: "heavy" }, 40);
  let col = 0,
    row = 0;
  for (let y = 0; y < H.H; y++)
    if (H.img[y * H.W + Math.floor(4 + 0.06 * 40)] > 0.5) col++;
  for (let x = 0; x < H.W; x++)
    if (H.img[Math.floor(H.H / 2) * H.W + x] > 0.5) row++;
  let bar = 0;
  for (let y = 0; y < H.H; y++)
    if (H.img[y * H.W + Math.floor(4 + 0.37 * 40)] > 0.5) bar++;
  assert.ok(bar < 0.22 * 40 * 0.85, `bar ${bar} texels thick`);
  assert.ok(row >= 2 * 0.22 * 40 * 0.9, `stems ${row}`);
  assert.throws(() => lettersText("A~B"), /no letter form for "~"/);
  assert.throws(
    () => lettersWidth("A", { weight: "bold" as never }),
    /light, regular, heavy/,
  );
});

test("the least cap height that reads, per weight: counters open and strokes clear at it, closed well under it", () => {
  assert.equal(leastCapTexels({ weight: "light" }), 13);
  assert.equal(leastCapTexels({ weight: "regular" }), 9);
  assert.equal(leastCapTexels({ weight: "heavy" }), 8);
  assert.ok(
    leastCapTexels({ weight: 0.18 }) > 8 &&
      leastCapTexels({ weight: 0.18 }) < 9,
  );
  // at the least height, at every quarter-texel placement, the O's counter stays open and the
  // stroke reaches clear ink; under half that height a light stroke never does
  for (const weight of ["light", "regular", "heavy"] as const) {
    const cap = leastCapTexels({ weight });
    for (const o of [
      [0, 0],
      [0.25, 0.5],
      [0.5, 0.25],
      [0.75, 0.75],
    ] as V2[]) {
      const r = raster("O", { weight }, cap, o);
      const w = lettersWidth("O", { weight });
      assert.ok(
        r.at(w / 2, 0) < 0.4,
        `${weight} O at ${cap} texels: counter ${r.at(w / 2, 0)}`,
      );
      assert.ok(Math.max(...r.img) >= 0.6, `${weight} stroke at ${cap} texels`);
    }
  }
  const small = raster("O", { weight: "light" }, 6, [0.5, 0.5]);
  assert.ok(Math.max(...small.img) < 0.6);
  // the reply warns by the letters' own least height (3000 texels/m: a texel is 1/3 mm)
  const f = run([
    decal("heavy", {
      face: "blk:base.left",
      text: "Heavy 8",
      height_mm: 2.9,
      letters: { weight: "heavy" },
      at: { point: [0, 0.035, 0.06] },
    }),
    decal("light", {
      face: "blk:base.left",
      text: "light 10",
      height_mm: 3.4,
      letters: { weight: "light" },
      at: { point: [0, 0.015, 0.06] },
    }),
  ]);
  const h = f.decals.find((d) => d.id === "heavy")!,
    l = f.decals.find((d) => d.id === "light")!;
  assert.deepEqual(h.warnings, []);
  assert.match(
    l.warnings.join(" "),
    /under 13 it does not read in these letters; .* or make the text 4\.33 mm high/,
  );
});

test("text fitted to a box: by size in mm, and by a picture box through a guide's camera", () => {
  const f = run([
    decal("fit", {
      face: "blk:base.left",
      text: "Type 4b",
      letters: { weight: "heavy", style: "slanted" },
      fit: { size_mm: [60, 9] },
      at: { point: [0, 0.025, 0.06] },
    }),
  ]);
  const r = f.decals[0];
  assert.ok(Math.abs(r.size_mm[0] - 60) < 0.6, `${r.size_mm}`);
  assert.ok(Math.abs(r.size_mm[1] - 9) < 0.1, `${r.size_mm}`);
  assert.match(r.what, /fitted to 60\.0 x 9\.0 mm \(cap [\d.]+ mm, spacing/);
  // a box much wider than the text: the spacing stops at 0.45 and the letters widen instead
  const wide = run([
    decal("wide", {
      face: "blk:base.left",
      text: "abc",
      letters: {},
      fit: { size_mm: [40, 8] },
      at: { point: [0, 0.025, 0.06] },
    }),
  ]).decals[0];
  assert.match(wide.what, /spacing 0\.45, letters [\d.]+ wide\)/);
  assert.ok(Math.abs(wide.size_mm[0] - 40) < 0.5, `${wide.size_mm}`);
  // descenders are part of the content: the g and j land under the line, not cut off
  const desc = run([
    decal("desc", {
      face: "blk:base.left",
      text: "jog",
      letters: {},
      height_mm: 4,
      at: { point: [0, 0.025, 0.06] },
    }),
  ]).decals[0];
  assert.ok(desc.size_mm[1] > 4 * 1.5, `${desc.size_mm}`);
  // past what the letters can reach the reply says how far short it stays
  const far = run([
    decal("far", {
      face: "blk:base.left",
      text: "abc",
      letters: {},
      fit: { size_mm: [100, 8] },
      at: { point: [0, 0.025, 0.06] },
    }),
  ]).decals[0];
  assert.match(
    far.what,
    /mm short of the box: the letters are as wide as they go/,
  );
  // through a top camera: 150 x 40 picture pixels at 0.2 mm each are 30 x 8 mm on the top face,
  // the text at the box's centre
  const cam = {
    view: "top" as const,
    mpp: 0.0002,
    origin_px: [400, 300] as V2,
  };
  const c = projectToPicture(cam, [0.005, 0.05, -0.02])!;
  const g = run(
    [
      decal("pic", {
        text: "Lot 07",
        letters: { weight: "regular" },
        fit: {
          box_px: [
            [c[0] - 75, c[1] - 20],
            [c[0] + 75, c[1] + 20],
          ],
          guide: "top",
        },
      }),
    ],
    { cameras: { top: cam } },
  ).decals[0];
  assert.equal(g.face, "blk:base.top");
  assert.ok(
    Math.abs(g.size_mm[0] - 30) < 0.5 && Math.abs(g.size_mm[1] - 8) < 0.2,
    `${g.size_mm}`,
  );
  assert.ok(
    Math.hypot(g.centre[0] - 0.005, g.centre[2] + 0.02) < 0.0005,
    `${g.centre}`,
  );
  assert.throws(
    () =>
      run([
        decal("no", {
          face: "blk:base.top",
          symbol: "disc",
          size_mm: [4, 4],
          fit: { size_mm: [4, 4] },
        }),
      ]),
    /fit is for text/,
  );
});

test("a close-up beside the decal's own region of the picture, through the same camera", () => {
  const rep = (box: [V3, V3]): DecalReport => ({
    id: "m1",
    what: "text",
    face: "blk:base.top",
    centre: box[0].map((v, k) => (v + box[1][k]) / 2) as V3,
    normal: [0, 1, 0],
    size_mm: [20, 6],
    density: 3000,
    wrapped: [],
    texels: 100,
    clipped: null,
    warnings: [],
    box,
    picture: false,
  });
  const cam = {
    view: "top" as const,
    mpp: 0.0002,
    origin_px: [400, 300] as V2,
  };
  const pic = { file: "side.png", width: 800, height: 600 };
  const box: [V3, V3] = [
    [-0.01, 0.05, 0.02],
    [0.01, 0.05, 0.026],
  ];
  const c = decalPictureClose(rep(box), cam, pic, { pad: 0.002 });
  const [x, y, w, h] = c.crop;
  // square, the decals' 24 x 10 mm (padded) over 0.9 of it: 24 mm / 0.2 mm / 0.9 = 133 px
  assert.equal(w, h);
  assert.ok(Math.abs(w - 133) <= 1, `${c.crop}`);
  const mid = projectToPicture(cam, [0, 0.05, 0.023])!;
  assert.ok(
    Math.abs(x + w / 2 - mid[0]) <= 1 && Math.abs(y + h / 2 - mid[1]) <= 1,
    `${c.crop} ${mid}`,
  );
  assert.deepEqual(c.reference, {
    file: "side.png",
    crop: c.crop,
    view: "top",
    mpp: 0.0002,
    origin: [400, 300],
    overlay: false,
  });
  assert.match(
    c.text,
    /close-up of m1: picture \[\d+, \d+\] to \[\d+, \d+\] px/,
  );
  // at the picture's border the crop stays inside, same size
  const edge = decalPictureClose(
    rep([
      [0.075, 0.05, -0.058],
      [0.079, 0.05, -0.055],
    ]),
    cam,
    pic,
  );
  assert.ok(
    edge.crop[0] + edge.crop[2] <= 800 &&
      edge.crop[1] >= 0 &&
      edge.crop[0] >= 0,
    `${edge.crop}`,
  );
  // a perspective picture: the model's camera is the picture's with its centre moved by the crop,
  // so a point lands at the same pixel of the crop as of the picture
  const P: V3 = [0.25, 0.2, 0.3];
  const n = Math.hypot(...P);
  const f: V3 = [-P[0] / n, -P[1] / n, -P[2] / n];
  const rr = Math.hypot(f[2], f[0]);
  const r: V3 = [-f[2] / rr, 0, f[0] / rr];
  const u: V3 = [
    r[1] * f[2] - r[2] * f[1],
    r[2] * f[0] - r[0] * f[2],
    r[0] * f[1] - r[1] * f[0],
  ];
  const B: Basis = { P, f, r, u, F: 1400, cx: 512, cy: 384 };
  const pc = decalPictureClose(
    rep(box),
    { basis: B },
    { file: "three.png", width: 1024, height: 768 },
  );
  const v = pc.reference.view as Exclude<typeof pc.reference.view, string>;
  assert.equal(v.camera.aspect, pc.crop[2] / pc.crop[3]);
  // the camera's projection carries the crop's shift: x = (cx - crop x) - crop w / 2 in clip terms
  const sx = (-2 * (B.cx - pc.crop[0] - pc.crop[2] / 2)) / pc.crop[2];
  assert.ok(
    Math.abs(v.camera.projection[8] - sx) < 1e-9,
    `${v.camera.projection[8]} ${sx}`,
  );
  const pp = projectToPicture({ basis: B }, [0, 0.05, 0.023])!;
  const pq = projectToPicture(
    { basis: { ...B, cx: B.cx - pc.crop[0], cy: B.cy - pc.crop[1] } },
    [0, 0.05, 0.023],
  )!;
  assert.ok(
    Math.abs(pq[0] - (pp[0] - pc.crop[0])) < 1e-9 &&
      Math.abs(pq[1] - (pp[1] - pc.crop[1])) < 1e-9,
  );
  assert.ok(
    Math.abs(pq[0] - pc.crop[2] / 2) < 2 &&
      Math.abs(pq[1] - pc.crop[3] / 2) < 2,
    `${pq} ${pc.crop}`,
  );
  assert.throws(() => decalPictureClose([], cam, pic), /no placed decal/);
});
