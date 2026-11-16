// Bark: long plates between rounded furrows, broken across into blocks by cracks, a fine fibre
// grain along the plates, tone varying block to block, a flaked edge; and fast enough at 2048.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bakeTileDoc } from "../../../src/core3d/surface/tile/index.ts";
import { barkField } from "../../../src/core3d/surface/tile/patterns.ts";
import { makeField, makeGrid } from "../../../src/core3d/surface/tile/field.ts";

const spec = {
  ridge: 0.2,
  length: 6,
  depth: 0.06,
  width: 0.4,
  fissureRidge: 0.04,
  fissureDepth: 0.004,
  angle: 90,
  block: [0.3, 0.8] as [number, number],
  crackShare: 0.6,
  crackDepth: 0.03,
  crackWidth: 0.025,
  blockStep: 0.008,
  fibreW: 0.005,
  fibreL: 0.1,
  fibreDepth: 0.002,
  flakeDepth: 0.005,
  flakeWidth: 0.1,
};

test("bark fibres run along the plates: the fibre field changes far more across than along", () => {
  const f = makeField(makeGrid([1, 1], 512));
  const b = barkField(f, spec, 7);
  let across = 0,
    along = 0;
  for (let y = 1; y < f.h - 1; y++)
    for (let x = 1; x < f.w - 1; x++) {
      const i = y * f.w + x;
      across += Math.abs(b.fibre[i + 1] - b.fibre[i]);
      along += Math.abs(b.fibre[i + f.w] - b.fibre[i]);
    }
  assert.ok(across > 3 * along, `across ${across}, along ${along}`);
  // and it is there at the stated width (2 mm texels, 5 mm fibres)
  assert.ok(
    across / (f.w * f.h) > 0.05,
    `fibre change ${across / (f.w * f.h)}`,
  );
});

test("bark plates break across into blocks: cracks cross the plate tops at about the stated share", () => {
  const f = makeField(makeGrid([2, 2], 512));
  const b = barkField(f, spec, 3);
  // down each column, count where a plate top (deep < 0.2) falls into a crack (deep over 0.35)
  let cracks = 0,
    topRun = 0;
  for (let x = 0; x < f.w; x += 4) {
    let inTop = false;
    for (let y = 0; y < f.h; y++) {
      const d = b.deep[y * f.w + x];
      if (d < 0.2) {
        inTop = true;
        topRun++;
      } else if (d > 0.35 && inTop) {
        cracks++;
        inTop = false;
      }
    }
  }
  const perM = cracks / (topRun * f.ty || 1);
  // blocks about 0.55 m long, 60 % of ends cracked: about one crack a metre of plate
  assert.ok(
    perM > 0.5 && perM < 3,
    `${perM.toFixed(2)} cracks a metre of plate top`,
  );
});

test("bark tone varies block to block; the reply names plates, blocks, fibres and the flaked edge", () => {
  const r = bakeTileDoc({
    size: 2,
    resolution: 256,
    layers: [
      { id: "g", kind: "fill", colour: "#402818" },
      {
        id: "b",
        kind: "bark",
        ridge_mm: 200,
        furrow_mm: 50,
        plate_colours: ["#7c432c", "#6d6058"],
        blocks: { length_mm: [300, 700] },
      },
    ],
  });
  const line = r.lines.find((l) => l.startsWith('bark "b"'))!;
  assert.match(line, /plates [\d.]+ mm wide/);
  assert.match(
    line,
    /blocks about [\d.]+ mm long, \d+ % of their ends cracked/,
  );
  assert.match(line, /fibres [\d.]+ mm wide/);
  assert.match(line, /flaked edge/);
  // red against blue over the plate tops: spread wide between the two plate colours
  const { base, w, h } = r.maps;
  const reds: number[] = [];
  for (let i = 0; i < w * h; i += 7) reds.push(base[i * 4] - base[i * 4 + 2]);
  reds.sort((a, b) => a - b);
  const spread =
    reds[Math.floor(reds.length * 0.9)] - reds[Math.floor(reds.length * 0.5)];
  assert.ok(spread > 8, `red-blue spread ${spread}`);
});

test("bark is fast: its layer costs a few per-texel cell layers, measured in the same run", () => {
  // Wall time alone fails when the machine is busy. The bark layer is timed against a reference
  // layer of the same tile (cells: a Voronoi search per texel), alternately, three times each, and
  // the fastest of each is compared: load slows both alike. The first bark (28 s against about
  // 1 s of cells at 2048) was over 20 times the reference; the bark now is about 1 to 2 times.
  const layerMs = (layer: object, kind: string) => {
    const r = bakeTileDoc({
      size: 3,
      resolution: 1024,
      layers: [
        { id: "g", kind: "fill", colour: "#402818" },
        { id: "b", ...layer } as never,
      ],
      bake: { occlusion: false },
    });
    return Number(
      /\((\d+) ms\)$/.exec(
        r.lines.find((l) => l.startsWith(`${kind} "b"`))!,
      )![1],
    );
  };
  let bark = Infinity,
    ref = Infinity;
  for (let k = 0; k < 3; k++) {
    bark = Math.min(
      bark,
      layerMs({ kind: "bark", ridge_mm: 200, furrow_mm: 70 }, "bark"),
    );
    ref = Math.min(
      ref,
      layerMs(
        { kind: "cells", size_mm: 60, gap: { width_mm: 3, depth_mm: 2 } },
        "cells",
      ),
    );
  }
  const ratio = bark / Math.max(1, ref);
  assert.ok(
    ratio < 8,
    `bark layer ${bark} ms against ${ref} ms of cells: ${ratio.toFixed(2)} times (limit 8)`,
  );
});

test("bark has no one-texel steps along the furrows (they drew bright lines in the light)", () => {
  const r = bakeTileDoc({
    size: 2,
    resolution: 512,
    seed: 5,
    layers: [
      { id: "g", kind: "fill", colour: "#402818" },
      {
        id: "b",
        kind: "bark",
        ridge_mm: 220,
        furrow_mm: 75,
        furrow_width: 0.45,
        blocks: { step_mm: 12 },
        angle: 90,
      },
    ],
    bake: { occlusion: false },
  });
  const H = r.field.height,
    w = r.maps.w,
    h = r.maps.h;
  // a step: the change from one texel to the next is far larger than the changes beside it
  let spikes = 0;
  for (let y = 0; y < h; y++)
    for (let x = 1; x < w - 2; x++) {
      const i = y * w + x;
      const d0 = Math.abs(H[i] - H[i - 1]),
        d1 = Math.abs(H[i + 1] - H[i]),
        d2 = Math.abs(H[i + 2] - H[i + 1]);
      if (d1 > 0.0015 && d1 > 4 * Math.max(d0, d2)) spikes++;
    }
  assert.ok(spikes < w * h * 0.0002, `${spikes} one-texel steps`);
});
