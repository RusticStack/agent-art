// Fibrous bark: ridges along the trunk round deep furrows, ridges that split and rejoin, fibres
// across each ridge, flaking strips, a real height range, no seam, and a ridge cover for masks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bakeTileDoc } from "../../../src/core3d/surface/tile/index.ts";

const doc = (extra: object = {}, size: [number, number] = [0.5, 1]) =>
  ({
    size,
    resolution: 256,
    seed: 3,
    layers: [
      { id: "base", kind: "fill", colour: "#2a120a" },
      {
        id: "bark",
        kind: "fibre_bark",
        ridge_mm: [40, 90],
        length_mm: [300, 700],
        furrow_mm: 50,
        fibre: { width_mm: [3, 6], depth_mm: 2 },
        strips: { share: 0.2, lift_mm: 4 },
        ...extra,
      },
    ],
  }) as never;

test("furrows are deep and dark, ridges stand up the trunk, and the tile has no seam", () => {
  const r = bakeTileDoc(doc());
  const f = r.field;
  const span = r.maps.max - r.maps.min;
  assert.ok(span > 0.04 && span < 0.09, `height range ${span} m`);
  assert.ok(
    r.seams.every((s) => s.ok),
    r.lines.join("\n"),
  );
  // the deepest tenth (furrow floors) far darker than the highest tenth (ridge tops)
  const idx = Array.from(f.height.keys()).sort(
    (a, b) => f.height[a] - f.height[b],
  );
  const lum = (i: number) =>
    0.2126 * f.colour[i * 3] +
    0.7152 * f.colour[i * 3 + 1] +
    0.0722 * f.colour[i * 3 + 2];
  const k = Math.floor(idx.length / 10);
  let lo = 0,
    hi = 0;
  for (let j = 0; j < k; j++) {
    lo += lum(idx[j]);
    hi += lum(idx[idx.length - 1 - j]);
  }
  assert.ok(hi > lo * 2, `ridge tops ${hi / k} against furrows ${lo / k}`);
  // ridges run along y: the height changes far more across x than along y
  let gx = 0,
    gy = 0;
  for (let y = 1; y < f.h - 1; y++)
    for (let x = 1; x < f.w - 1; x++) {
      const i = y * f.w + x;
      gx += Math.abs(f.height[i + 1] - f.height[i - 1]);
      gy += Math.abs(f.height[i + f.w] - f.height[i - f.w]);
    }
  assert.ok(gx > gy * 2, `across ${gx}, along ${gy}`);
});

test("ridges split and rejoin: a row across the trunk meets a changing number of ridges up it", () => {
  const r = bakeTileDoc(doc());
  const cover = r.covers.get("bark")!;
  const f = r.field;
  const counts: number[] = [];
  for (let y = 0; y < f.h; y += 8) {
    let n = 0;
    for (let x = 0; x < f.w; x++) {
      const a = cover[y * f.w + x] > 0.5,
        b = cover[y * f.w + ((x + 1) % f.w)] > 0.5;
      if (a && !b) n++;
    }
    counts.push(n);
  }
  assert.ok(
    Math.max(...counts) > Math.min(...counts),
    `ridges per row ${counts.join(",")}`,
  );
  const mean = counts.reduce((a, b) => a + b, 0) / counts.length;
  assert.ok(mean >= 3, `ridges round on average ${mean}`);
});

test("the reply states ridges, furrow depth, fibres, strips and texels a metre; fine ridges are refused", () => {
  const r = bakeTileDoc(doc());
  const line = r.lines.find((l) => l.startsWith('fibre_bark "bark"'))!;
  assert.match(
    line,
    /furrows round .* closing and opening so ridges split and rejoin/,
  );
  assert.match(line, /furrows 50 mm deep/);
  assert.match(line, /flaking strips on [\d.]+ %/);
  assert.match(line, /texels a metre/);
  // strips lift: with strips the highest point is above the same bark without them
  const none = bakeTileDoc(doc({ strips: { share: 0 } }));
  assert.ok(r.maps.max > none.maps.max, `${r.maps.max} over ${none.maps.max}`);
  assert.throws(
    () => bakeTileDoc(doc({ ridge_mm: [5, 8] })),
    /under eight texels/,
  );
});
