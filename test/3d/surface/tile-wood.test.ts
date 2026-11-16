// Wood as a family: rings by the stated cut, knots, checks, tool marks that scoop (adze) or facet
// (knife), carved motifs cut in bands with paint in the cuts; boards can draw true ring figure; a
// cells layer can scoop its cells (negative dome).
import { test } from "node:test";
import assert from "node:assert/strict";
import { bakeTileDoc } from "../../../src/core3d/surface/tile/index.ts";
import { makeField, makeGrid } from "../../../src/core3d/surface/tile/field.ts";
import { lateWood, toolMarks } from "../../../src/core3d/surface/tile/wood.ts";

const wood = (layer: object, size = 1, res = 256) =>
  bakeTileDoc({
    size,
    resolution: res,
    seed: 4,
    layers: [
      { id: "g", kind: "fill", colour: "#806040" },
      { id: "w", kind: "wood", ...layer } as never,
    ],
    bake: { occlusion: false },
  });

test("late wood: a sharp dark band at the end of each year, light early wood", () => {
  // light through most of the year, dark at its end, back to light at once
  assert.ok(lateWood(0.2, 0.3) < 0.2, `early ${lateWood(0.2, 0.3)}`);
  assert.ok(lateWood(0.97, 0.3) > 0.8, `late ${lateWood(0.97, 0.3)}`);
  assert.ok(lateWood(1.06, 0.3) < 0.3, `next year ${lateWood(1.06, 0.3)}`);
});

test("wood: each cut builds and says what it built; the tile repeats", () => {
  for (const cut of ["flat", "quarter", "round", "end"]) {
    const r = wood({
      cut,
      rings: { spacing_mm: 6 },
      knots: { count: 3 },
      checks: { count: 3 },
    });
    const line = r.lines.find((l) => l.startsWith('wood "w"'))!;
    assert.match(line, new RegExp(`${cut}-sawn rings`));
    assert.match(line, /3 knots .* grain flowing round/);
    assert.match(line, /checks .* long/);
    for (const s of r.lines.filter((l) => l.startsWith("seam")))
      assert.match(s, /: ok$/, s);
  }
});

test("flat-sawn rings make arches: the ring lines bend, unlike quarter-sawn straight lines", () => {
  // along the grain (x), the colour changes where the arches cross; quarter-sawn lines run along x
  const along = (cut: string) => {
    const r = wood(
      { cut, rings: { spacing_mm: 8, contrast: 0.8 }, fibre: { contrast: 0 } },
      1,
      256,
    );
    const { base, w, h } = r.maps;
    let s = 0;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w - 1; x++)
        s += Math.abs(base[(y * w + x + 1) * 4] - base[(y * w + x) * 4]);
    return s / (w * h);
  };
  const flat = along("flat"),
    quarter = along("quarter");
  assert.ok(
    flat > quarter * 2,
    `flat ${flat.toFixed(2)}, quarter ${quarter.toFixed(2)}`,
  );
});

test("tool marks: adze scoops are dishes (concave), knife facets are flat planes meeting at creases", () => {
  const f = makeField(makeGrid([1, 1], 256));
  const adze = toolMarks(
    f,
    { kind: "adze", size_mm: [90, 45], depth_mm: 2 },
    0,
    3,
    "t",
  );
  const knife = toolMarks(
    f,
    { kind: "knife", size_mm: [200, 60], depth_mm: 2 },
    0,
    3,
    "t",
  );
  const curv = (h: Float32Array) => {
    let pos = 0,
      flat = 0;
    for (let y = 1; y < f.h - 1; y++)
      for (let x = 1; x < f.w - 1; x++) {
        const i = y * f.w + x;
        const lap = h[i - 1] + h[i + 1] + h[i - f.w] + h[i + f.w] - 4 * h[i];
        if (lap > 1e-7) pos++;
        if (Math.abs(lap) < 2e-7) flat++;
      }
    return { pos: pos / (f.w * f.h), flat: flat / (f.w * f.h) };
  };
  const a = curv(adze.height),
    k = curv(knife.height);
  // a dish curves up everywhere inside it; a facet is flat inside
  assert.ok(a.pos > 0.6, `adze concave share ${a.pos.toFixed(2)}`);
  assert.ok(
    k.flat > a.flat + 0.2,
    `knife flat ${k.flat.toFixed(2)}, adze flat ${a.flat.toFixed(2)}`,
  );
  assert.match(adze.line, /adze scoops/);
  assert.match(knife.line, /knife facets/);
});

test("carving: motifs cut in their band to the stated depth, paint rubbed into the cuts", () => {
  const r = wood(
    {
      cut: "quarter",
      along: "y",
      carving: {
        bands: [
          { motif: "notches", at: 0.5, width_mm: 120, depth_mm: 8, count: 6 },
        ],
        paint: ["#2060c0"],
        paint_share: 1,
      },
    },
    1,
    256,
  );
  const line = r.lines.find((l) => l.startsWith('wood "w"'))!;
  assert.match(line, /notches 6 round, band 120 mm wide/);
  const { base, w, h } = r.maps;
  const H = r.field.height;
  // outside the band nothing is cut; inside, cuts reach most of the stated depth
  let inMin = 0,
    outMin = 0,
    blue = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const v = ((y + 0.5) / h - 0.5) * 1000;
      if (Math.abs(v) < 60) inMin = Math.min(inMin, H[i]);
      else if (Math.abs(v) > 80) outMin = Math.min(outMin, H[i]);
      if (base[i * 4 + 2] > base[i * 4] + 40) blue++;
    }
  assert.ok(inMin < -0.006, `deepest cut ${inMin}`);
  assert.ok(outMin > -0.001, `outside ${outMin}`);
  assert.ok(blue > 50, `painted texels ${blue}`);
});

test("cells: a negative dome scoops each cell (centre lower than its border)", () => {
  const r = bakeTileDoc({
    size: 1,
    resolution: 128,
    layers: [
      { id: "g", kind: "fill", colour: "#806040" },
      {
        id: "c",
        kind: "cells",
        size_mm: 120,
        jitter: 0,
        dome_mm: -3,
        gap: { width_mm: 0, depth_mm: 0 },
      },
    ],
    bake: { occlusion: false },
  });
  assert.ok(r.maps.min < -0.0025, `lowest ${r.maps.min}`);
  assert.ok(r.maps.max > -0.0005, `highest ${r.maps.max}`);
});

test("boards: grain figure rings draws rings round a pith; the default stays as before", () => {
  const deck = (grain: object) =>
    bakeTileDoc({
      size: 1,
      resolution: 256,
      seed: 2,
      layers: [
        {
          id: "d",
          kind: "boards",
          width_mm: [140, 180],
          length_mm: [600, 900],
          grain,
          knots: 0,
        },
      ],
      bake: { occlusion: false },
    });
  const a = deck({ spacing_mm: 6 }),
    b = deck({ spacing_mm: 6, figure: "rings" }),
    c = deck({ spacing_mm: 6, figure: "wander" });
  assert.deepEqual(Buffer.from(c.maps.base), Buffer.from(a.maps.base));
  assert.notDeepEqual(Buffer.from(b.maps.base), Buffer.from(a.maps.base));
  assert.throws(
    () => deck({ figure: "swirl" }),
    /figure must be "rings" or "wander"/,
  );
});
