// The tile document and its bake: float height in metres, wrapped blur, wrapped normal and
// occlusion, 16-bit height out, the stated texel size; the reply's range, slope and seam check.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bakeTile,
  bakeTileDoc,
  decodeGrey16,
  makeField,
  makeGrid,
  tilePngs,
} from "../../../src/core3d/surface/tile/index.ts";

test("ribs at a stated pitch and depth: slope, normal and range follow the metres", () => {
  const r = bakeTileDoc({
    size: [0.2, 0.2],
    resolution: 256,
    layers: [
      { id: "ground", kind: "fill", colour: "#806040" },
      { id: "ribs", kind: "ribs", pitch_mm: 20, depth_mm: 3, angle: 0 },
    ],
    bake: { occlusion: false },
  });
  // height = (0.5 - 0.5 cos(2 pi t) - 1) * depth: range 3 mm, slope pi * depth / pitch
  assert.ok(
    Math.abs(r.maps.max - r.maps.min - 0.003) < 0.0001,
    `range ${r.maps.max - r.maps.min}`,
  );
  const want = (Math.atan((Math.PI * 0.003) / 0.02) * 180) / Math.PI;
  assert.ok(
    Math.abs(r.steepest.degrees - want) < 0.6,
    `slope ${r.steepest.degrees} vs ${want}`,
  );
  // ribs at angle 0 run along x, so the normal leans in y (green) by that angle at the steepest
  const w = r.maps.w;
  let maxLean = 0;
  for (let y = 0; y < r.maps.h; y++) {
    const nx = (r.maps.normal[y * w * 4 + 1] - 127.5) / 127.5;
    maxLean = Math.max(
      maxLean,
      Math.abs(Math.asin(Math.min(1, Math.abs(nx)))) * (180 / Math.PI),
    );
  }
  assert.ok(
    Math.abs(maxLean - want) < 1.5,
    `normal lean ${maxLean} vs ${want}`,
  );
  assert.ok(
    r.seams.every((s) => s.ok),
    r.lines.join("\n"),
  );
  assert.match(r.lines.join("\n"), /height .*range 3 mm/);
  assert.match(r.lines.join("\n"), /steepest slope/);
  assert.match(r.lines.join("\n"), /seam left-right height: .* ok/);
});

test("16-bit height reads back with steps far under a millimetre", () => {
  const r = bakeTileDoc({
    size: 1,
    resolution: 128,
    layers: [
      { id: "g", kind: "fill", colour: "#808080" },
      { id: "n", kind: "noise", size_mm: 300, octaves: 2, depth_mm: 40 },
    ],
  });
  const png = tilePngs(r.maps);
  const back = decodeGrey16(png.height);
  assert.equal(back.width, 128);
  let distinct = new Set<number>();
  for (const v of back.data) distinct.add(v);
  assert.ok(distinct.size > 2000, `distinct ${distinct.size}`);
  // the reply states the step of the 16-bit height
  assert.match(r.lines.join("\n"), /16-bit: 0\.\d+ mm a step/);
});

test("blur, normal and occlusion wrap: a pit on column 0 reaches the last column", () => {
  const g = makeGrid([0.5, 0.5], 64);
  const f = makeField(g);
  for (let y = 28; y < 36; y++)
    for (const x of [0, 1]) f.height[y * 64 + x] = -0.02;
  const r = bakeTile(f, {
    blur_mm: 8,
    occlusion: { radius_mm: 40, strength: 1 },
  });
  const last = 32 * 64 + 63;
  // blurred: the last column sank too
  const h16 = r.maps.height16;
  assert.ok(h16[last] < h16[32 * 64 + 40], "blur did not wrap");
  // normal leans toward the pit across the edge (x -> 0 is +x from the last column)
  const nx = r.maps.normal[last * 4] - 127.5;
  assert.ok(nx > 2, `normal x ${nx}`);
  // the far side of the pit's rim is occluded more than the open middle
  assert.ok(r.maps.occlusion[32 * 64 + 2] <= r.maps.occlusion[32 * 64 + 32]);
  assert.ok(
    r.seams.every((s) => s.ok),
    r.lines.join("\n"),
  );
});

test("a seam is caught: a step at the edge is reported", () => {
  const g = makeGrid([1, 1], 32);
  const f = makeField(g);
  for (let y = 0; y < 32; y++)
    for (let x = 0; x < 32; x++) f.height[y * 32 + x] = x * 0.0001;
  const r = bakeTile(f, { occlusion: false });
  const lr = r.seams.find(
    (s) => s.edge === "left-right" && s.channel === "height",
  )!;
  assert.equal(lr.ok, false);
  assert.match(r.lines.join("\n"), /SEAM/);
});

test("texel size is the stated metres over the texels", () => {
  const r = bakeTileDoc({
    size: [2, 1],
    resolution: 200,
    layers: [{ id: "g", kind: "fill", colour: "#808080" }],
  });
  assert.equal(r.maps.w, 200);
  assert.equal(r.maps.h, 100);
  assert.match(r.lines.join("\n"), /10 mm a texel/);
});

test("a bad statement is refused with the call that works", () => {
  assert.throws(
    () =>
      bakeTileDoc({
        size: 2,
        resolution: 64,
        layers: [{ id: "x", kind: "cells", size_mm: -3 }],
      }),
    /size_mm must be mm above 0.*A working cells layer/,
  );
  assert.throws(
    () =>
      bakeTileDoc({
        size: 2,
        resolution: 64,
        layers: [{ id: "x", kind: "nope" }],
      }),
    /not a tile layer kind; kinds: fill/,
  );
});
