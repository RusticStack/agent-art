// Periodic patterns at real scales: directional noise, long cells, grain, ribs and bark repeat on
// the tile; bark reaches furrows centimetres deep whose colour darkens gradually (no drawn line).
import { test } from "node:test";
import assert from "node:assert/strict";
import { bakeTileDoc } from "../../../src/core3d/surface/tile/index.ts";
import { cellsAt } from "../../../src/core3d/surface/tile/patterns.ts";
import { lattice } from "../../../src/core3d/surface/tile/field.ts";

const tile = (layers: object[], size = 1, res = 192) =>
  bakeTileDoc({
    size,
    resolution: res,
    layers: [
      { id: "g", kind: "fill", colour: "#806040" },
      ...(layers as never[]),
    ],
  });

test("every pattern repeats on the tile (no seam), turned ones too", () => {
  for (const l of [
    {
      id: "n",
      kind: "noise",
      size_mm: [200, 30],
      angle: 30,
      depth_mm: 5,
      colours: ["#202020", "#e0e0e0"],
    },
    {
      id: "c",
      kind: "cells",
      size_mm: [150, 50],
      angle: 60,
      colours: ["#404040", "#c0c0c0"],
      gap: { width_mm: 6, depth_mm: 5 },
    },
    { id: "w", kind: "grain", spacing_mm: 6, angle: 10 },
    { id: "r", kind: "ribs", pitch_mm: 40, angle: 45, depth_mm: 4 },
    { id: "b", kind: "bark", ridge_mm: 90, furrow_mm: 50 },
  ]) {
    const r = tile([l]);
    assert.ok(
      r.seams.every((s) => s.ok),
      `${l.kind}: ${r.lines.join("\n")}`,
    );
  }
});

test("a turned pattern holds the nearest angle that repeats and says so", () => {
  const r = tile([
    { id: "n", kind: "noise", size_mm: [200, 30], angle: 30, depth_mm: 5 },
  ]);
  assert.match(
    r.lines.join("\n"),
    /noise "n": features [\d.]+ mm along x [\d.]+ mm across at [\d.]+ deg/,
  );
  const L = lattice([1, 1], 0.2, 0.03, 30);
  assert.ok(Math.abs(L.angleHeld - 30) < 5, `held ${L.angleHeld}`);
});

test("cells stated [along, across] are long: the cell runs longer along than across", () => {
  const L = lattice([1, 1], 0.24, 0.06, 0);
  let along = 0,
    across = 0,
    na = 0,
    nc = 0;
  const N = 200;
  const id = (x: number, y: number) =>
    cellsAt(L, [1, 1], x / N, y / N, 3, 0.8).id;
  for (let y = 0; y < N; y += 10) {
    let run = 1;
    for (let x = 1; x < N; x++) {
      if (id(x, y) === id(x - 1, y)) run++;
      else {
        along += run;
        na++;
        run = 1;
      }
    }
  }
  for (let x = 0; x < N; x += 10) {
    let run = 1;
    for (let y = 1; y < N; y++) {
      if (id(x, y) === id(x, y - 1)) run++;
      else {
        across += run;
        nc++;
        run = 1;
      }
    }
  }
  const ratio = along / na / (across / nc);
  assert.ok(ratio > 2.5, `along / across ${ratio}`);
});

test("bark: furrows centimetres deep, colour darkens gradually into them", () => {
  const r = tile(
    [
      {
        id: "b",
        kind: "bark",
        ridge_mm: 90,
        furrow_mm: 60,
        fissures: { ridge_mm: 20, depth_mm: 6 },
      },
    ],
    2,
    768,
  );
  const span = r.maps.max - r.maps.min;
  assert.ok(span > 0.05 && span < 0.09, `relief ${span}`);
  // no drawn outline: neighbouring texels never jump in lightness by much
  const { base, w, h } = r.maps;
  const lum = (i: number) =>
    0.3 * base[i * 4] + 0.59 * base[i * 4 + 1] + 0.11 * base[i * 4 + 2];
  let big = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w - 1; x++)
      big = Math.max(big, Math.abs(lum(y * w + x + 1) - lum(y * w + x)));
  assert.ok(big < 40, `largest lightness step ${big} of 255`);
  // and the darkest texels sit at the bottom of the relief
  let darkH = 0,
    lightH = 0,
    nd = 0,
    nl = 0;
  for (let i = 0; i < w * h; i++) {
    const L = lum(i);
    if (L < 50) {
      darkH += r.maps.height16[i];
      nd++;
    } else if (L > 110) {
      lightH += r.maps.height16[i];
      nl++;
    }
  }
  assert.ok(nd > 0 && nl > 0 && darkH / nd < lightH / nl, "dark is deep");
});

test("cells gaps have the stated width and depth", () => {
  const r = tile(
    [
      {
        id: "c",
        kind: "cells",
        size_mm: 120,
        gap: { width_mm: 10, depth_mm: 8, soft_mm: 2 },
      },
    ],
    1,
    256,
  );
  assert.match(r.lines.join("\n"), /gaps 10 mm wide, 8 mm deep, edge 2 mm/);
  assert.ok(
    r.maps.max - r.maps.min > 0.0075,
    `relief ${r.maps.max - r.maps.min}`,
  );
});
