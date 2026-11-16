// Built tile layers: boards, poles, litter, pebbles, moss, mud, thatch, weave, rope, stone. Each
// repeats on the tile, replies with its real sizes, and has its family's own structure.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bakeTileDoc } from "../../../src/core3d/surface/tile/index.ts";

const one = (layer: object, size: number | [number, number] = 1, res = 256) =>
  bakeTileDoc({
    size,
    resolution: res,
    seed: 2,
    layers: [{ id: "g", kind: "fill", colour: "#403020" }, layer as never],
  });

test("every family repeats on the tile and says what it built", () => {
  const cases: [object, number | [number, number], RegExp][] = [
    [
      {
        id: "b",
        kind: "boards",
        width_mm: [120, 160],
        length_mm: [400, 700],
        nails: { count: 2 },
      },
      1,
      /rows of boards along x, \d+ boards .*square-cut, joints staggered.*nails/,
    ],
    [
      { id: "p", kind: "poles", diameter_mm: [80, 120] },
      1,
      /round poles along y/,
    ],
    [
      { id: "l", kind: "litter", cover: 0.8 },
      1,
      /stones \d+, twigs \d+, needles \d+, leaves \d+/,
    ],
    [
      { id: "s", kind: "pebbles", size_mm: [15, 60], wet: { share: 0.4 } },
      1,
      /pebbles .*kept [\d.]+ mm apart on sand.*wet below/,
    ],
    [{ id: "m", kind: "moss", cushion_mm: [40, 120] }, 1, /cushions .* fibres/],
    [
      { id: "d", kind: "mud", puddles: { share: 0.2 } },
      1,
      /puddles in the lowest 20 %/,
    ],
    [
      { id: "t", kind: "thatch", course_mm: 120, length_mm: [150, 220] },
      1,
      /courses .* straws .* butts rise/,
    ],
    [
      { id: "w", kind: "weave", strand_mm: 20, pattern: "twill" },
      0.5,
      /twill weave, \d+ x \d+ strands/,
    ],
    [
      { id: "r", kind: "rope", strands: 3, lay_mm: 50 },
      [0.2, 0.08],
      /3 strands, lay .*held so the tile repeats/,
    ],
    [{ id: "k", kind: "stone" }, 1, /rock .* cracks/],
  ];
  for (const [layer, size, re] of cases) {
    const r = one(layer, size);
    const text = r.lines.join("\n");
    assert.match(text, re);
    assert.ok(
      r.seams.every((s) => s.ok),
      text,
    );
  }
});

test("boards: square-cut ends (a straight gap across the row) and gaps of the stated depth", () => {
  const r = one(
    {
      id: "b",
      kind: "boards",
      width_mm: [200, 200],
      length_mm: [500, 500],
      gap_mm: 8,
      gap_depth_mm: 12,
    },
    1,
    256,
  );
  assert.ok(
    r.maps.max - r.maps.min > 0.011,
    `relief ${r.maps.max - r.maps.min}`,
  );
  // in each row, the lowest column (an end gap) is low over the row's whole width bar the edges
  const { height16, w } = r.maps;
  const row0 = 0,
    row1 = Math.floor(w * 0.2) - 1; // the first row is about 200 mm = 51 texels wide
  let best = -1,
    bestSum = Infinity;
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = row0 + 8; y < row1 - 8; y++) s += height16[y * w + x];
    if (s < bestSum) {
      bestSum = s;
      best = x;
    }
  }
  const col = [];
  for (let y = row0 + 8; y < row1 - 8; y++) col.push(height16[y * w + best]);
  const spread = Math.max(...col) - Math.min(...col);
  assert.ok(
    spread < 9000,
    `the end gap is straight across the board (spread ${spread} of 65535)`,
  );
});

test("weave: strands pass over and under (each strand is high and low along its length)", () => {
  const r = one(
    { id: "w", kind: "weave", strand_mm: 25, gap_mm: 2, thickness_mm: 4 },
    0.5,
    256,
  );
  const { height16, w } = r.maps;
  // along the centre of the first warp strand (x at half a pitch) the height swings
  const x = Math.round((0.0125 / 0.5) * w);
  let lo = Infinity,
    hi = -Infinity;
  for (let y = 0; y < w; y++) {
    lo = Math.min(lo, height16[y * w + x]);
    hi = Math.max(hi, height16[y * w + x]);
  }
  // over a quarter of the whole height range (gaps included) along one strand
  assert.ok(hi - lo > 65535 * 0.25, `swing ${hi - lo}`);
});

test("mud: puddles are flat and glossy, the ground round them is rough", () => {
  const r = one(
    { id: "d", kind: "mud", puddles: { share: 0.3, edge_mm: 20 } },
    1,
    192,
  );
  const { orm, height16 } = r.maps;
  let flatGloss = 0,
    n = 0;
  for (let i = 0; i < height16.length; i++)
    if (height16[i] < 600) {
      n++;
      if (orm[i * 4 + 1] < 30) flatGloss++;
    }
  assert.ok(n > 1000 && flatGloss / n > 0.9, `${flatGloss} of ${n}`);
});
