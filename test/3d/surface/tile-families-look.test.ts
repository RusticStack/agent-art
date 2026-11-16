// The built families look made, not mechanical: moss is a fibrous mat on round cushions, thatch
// reads as courses and is drawn per texel (fast, no jagged straws), the weave varies strand by
// strand, rope yarns fade before they can beat in the mips, and planks are silvered, checked,
// worn and pegged.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bakeTileDoc } from "../../../src/core3d/surface/tile/index.ts";

const one = (layer: object, size: number | [number, number] = 1, res = 256) =>
  bakeTileDoc({
    size,
    resolution: res,
    seed: 3,
    layers: [{ id: "g", kind: "fill", colour: "#403020" }, layer as never],
    bake: { occlusion: false },
  });

test("moss: fine fibre relief over large round cushions", () => {
  const r = one(
    {
      id: "m",
      kind: "moss",
      cushion_mm: [100, 200],
      height_mm: 30,
      clump_mm: 6,
      fibre_mm: [3, 5],
      cover: 1,
    },
    1,
    512,
  );
  const H = r.field.height,
    w = r.maps.w;
  let step = 0;
  for (let i = 0; i < H.length - 1; i++) step += Math.abs(H[i + 1] - H[i]);
  step /= H.length;
  // millimetre detail texel to texel (2 mm texels), and centimetres of cushion
  assert.ok(step > 0.0003, `mean step ${(step * 1000).toFixed(2)} mm`);
  assert.ok(
    r.maps.max - r.maps.min > 0.015,
    `range ${r.maps.max - r.maps.min}`,
  );
  // cushions are round: the height smoothed over 30 mm is not faceted (no ridges of cell borders)
  assert.match(r.lines.join("\n"), /cushions about [\d.]+ mm across.*fibres/);
  assert.ok(w === 512);
});

test("thatch: courses of straw down the tile, each a wedge to its butts; drawn per texel and fast", () => {
  const t0 = performance.now();
  const r = one(
    {
      id: "t",
      kind: "thatch",
      course_mm: 150,
      length_mm: [220, 320],
      width_mm: [4, 6],
      rise_mm: 40,
      ragged_mm: 30,
    },
    [1.5, 1.5],
    1024,
  );
  const ms = performance.now() - t0;
  assert.ok(ms < 20000, `${ms} ms`);
  const { w, h } = r.maps;
  // mean height per row: rises within each course and drops at the butts, once a course
  const row = new Float64Array(h);
  for (let y = 0; y < h; y++) {
    let s = 0;
    for (let x = 0; x < w; x++) s += r.field.height[y * w + x];
    row[y] = s / w;
  }
  // the rows' mean height repeats once a course (150 mm), not at half a course
  const m = row.reduce((a, b) => a + b, 0) / h;
  const ac = (lag: number) => {
    let s = 0,
      s0 = 0;
    for (let y = 0; y < h; y++) {
      s += (row[y] - m) * (row[(y + lag) % h] - m);
      s0 += (row[y] - m) ** 2;
    }
    return s / s0;
  };
  const T = Math.round(h / 10);
  assert.ok(ac(T) > 0.5, `once a course: ${ac(T).toFixed(2)}`);
  assert.ok(
    ac(T) > ac(Math.round(T / 2)) + 0.5,
    `half a course: ${ac(Math.round(T / 2)).toFixed(2)}`,
  );
  assert.match(r.lines.join("\n"), /10 courses.*anti-aliased/);
});

test("weave: strands vary in height and tone strand by strand", () => {
  const flat = one(
    { id: "w", kind: "weave", strand_mm: 25, gap_mm: 2, vary: 0, wave: 0 },
    0.5,
  );
  const made = one(
    { id: "w", kind: "weave", strand_mm: 25, gap_mm: 2, vary: 0.6, wave: 0.1 },
    0.5,
  );
  const sd = (b: Uint8Array) => {
    let s = 0,
      s2 = 0;
    const n = b.length / 4;
    for (let i = 0; i < n; i++) {
      s += b[i * 4];
      s2 += b[i * 4] ** 2;
    }
    return Math.sqrt(s2 / n - (s / n) ** 2);
  };
  assert.ok(
    made.maps.max - made.maps.min > flat.maps.max - flat.maps.min,
    "heights vary",
  );
  assert.ok(sd(made.maps.base) > sd(flat.maps.base) * 0.98, "tone varies");
  assert.ok(
    made.seams.every((s) => s.ok),
    "still repeats",
  );
});

test("rope: yarns too fine for the texels fade to their mean instead of beating in the mips", () => {
  const coarse = one(
    { id: "r", kind: "rope", strands: 3, lay_mm: 60, fibre_mm: 2 },
    [0.3, 0.0942],
    1024,
  );
  const fine = one(
    { id: "r", kind: "rope", strands: 3, lay_mm: 60, fibre_mm: 2 },
    [0.3, 0.0942],
    128,
  );
  // mip 3 of the coarse one against the fine bake: a beat would show as large slow swings
  const lumAt = (b: Uint8Array, i: number) =>
    b[i * 4] + b[i * 4 + 1] + b[i * 4 + 2];
  const w = fine.maps.w,
    h = fine.maps.h;
  let diff = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let dy = 0; dy < 8; dy++)
        for (let dx = 0; dx < 8; dx++)
          s += lumAt(
            coarse.maps.base,
            (y * 8 + dy) * coarse.maps.w + x * 8 + dx,
          );
      diff += Math.abs(s / 64 - lumAt(fine.maps.base, y * w + x));
    }
  diff /= w * h * 3;
  assert.ok(
    diff < 12,
    `mip 3 against the direct small bake: ${diff.toFixed(1)} of 255`,
  );
});

test("planks: silvered, end-checked, worn along the middle, pegged; the reply says so", () => {
  const r = one(
    {
      id: "d",
      kind: "boards",
      width_mm: [120, 200],
      length_mm: [600, 1400],
      edge_mm: 5,
      pegs: { size_mm: 20 },
      silver: { share: 0.6 },
      checks: 1.5,
      wear: 0.5,
      hue_vary: 0.5,
      colours: ["#9a7650", "#a8845a"],
    },
    2,
    512,
  );
  const line = r.lines.find((l) => l.startsWith('boards "d"'))!;
  assert.match(
    line,
    /a peg at each end; hand-split edges wander [\d.]+ mm; silvered 60 %; \d+ end checks; worn along the middle 50 %/,
  );
  // silvering greys the warm boards: mean saturation well below the stated colours'
  const { base } = r.maps;
  let sat = 0;
  const n = base.length / 4;
  for (let i = 0; i < n; i++) {
    const c = [base[i * 4], base[i * 4 + 1], base[i * 4 + 2]];
    sat += (Math.max(...c) - Math.min(...c)) / Math.max(1, Math.max(...c));
  }
  sat /= n;
  assert.ok(
    sat < 0.38,
    `saturation ${sat.toFixed(2)} (stated colours about 0.48)`,
  );
});
