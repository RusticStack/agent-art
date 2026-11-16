// Repetition: the reply measures the tile-scale waves of the lit tile (what the eye joins into a
// grid at a distance) and flags a tile that will show its lattice; `bake.even` takes those waves
// out of the colour; `macro` adds large low-contrast variation with no wave of one or two a tile.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bakeTileDoc } from "../../../src/core3d/surface/tile/index.ts";

const blob = (extra: object = {}) =>
  bakeTileDoc({
    size: 2,
    resolution: 128,
    seed: 3,
    layers: [
      { id: "g", kind: "fill", colour: "#806040" },
      // one soft blob a tile: features as large as the tile
      {
        id: "b",
        kind: "noise",
        size_mm: 2000,
        octaves: 1,
        depth_mm: 40,
        colours: ["#403020", "#c09070"],
      },
    ],
    ...extra,
  });

test("a tile with one blob a tile is flagged as a lattice; fine detail is not", () => {
  const r = blob();
  assert.ok(r.repetition.lattice, r.repetition.line);
  assert.match(
    r.lines.find((l) => l.startsWith("repetition"))!,
    /LATTICE.*even/,
  );
  const fine = bakeTileDoc({
    size: 2,
    resolution: 128,
    layers: [
      { id: "g", kind: "fill", colour: "#806040" },
      {
        id: "n",
        kind: "noise",
        size_mm: 60,
        depth_mm: 3,
        colours: ["#504030", "#a08060"],
      },
    ],
  });
  assert.ok(!fine.repetition.lattice, fine.repetition.line);
});

test("bake.even takes the tile-scale waves out of the colour, and the tile still has no seam", () => {
  const r = blob({ bake: { even: 1 } });
  assert.ok(
    r.repetition.strongest < 0.006,
    `left ${r.repetition.strongest}`,
  );
  assert.ok(r.lines.some((l) => l.startsWith("evened")));
  assert.ok(
    r.seams.every((s) => s.ok),
    r.seams.map((s) => s.ok).join(),
  );
});

test("macro: large low-contrast variation, several features a tile, no grid; a scale over a third is refused", () => {
  const plain = bakeTileDoc({
    size: 2,
    resolution: 128,
    layers: [{ id: "g", kind: "fill", colour: "#806040" }],
  });
  const m = bakeTileDoc({
    size: 2,
    resolution: 128,
    seed: 4,
    layers: [{ id: "g", kind: "fill", colour: "#806040" }],
    macro: { tone: 0.1, height_mm: 8, colours: ["#706050", "#80704a"] },
  });
  const sd = (b: Uint8Array) => {
    let s = 0,
      s2 = 0;
    const n = b.length / 4;
    for (let i = 0; i < n; i++) {
      s += b[i * 4 + 1];
      s2 += b[i * 4 + 1] ** 2;
    }
    return Math.sqrt(s2 / n - (s / n) ** 2);
  };
  assert.ok(sd(plain.maps.base) < 0.5);
  assert.ok(sd(m.maps.base) > 4, `spread ${sd(m.maps.base)}`);
  assert.ok(m.maps.max - m.maps.min > 0.01);
  assert.ok(!m.repetition.lattice, m.repetition.line);
  assert.match(m.lines.join("\n"), /macro: lightness \+-10 %.*3 scales/);
  assert.throws(
    () =>
      bakeTileDoc({
        size: 2,
        resolution: 64,
        layers: [{ id: "g", kind: "fill", colour: "#806040" }],
        macro: { scales_mm: [1000] },
      }),
    /fewer than three features.*at most 666 mm/,
  );
});
