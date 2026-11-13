# X12 light and surface (continues X9): handover

Branch wp/X12-light-surface-2 from wp/X9-light-surface c3adeb6. Scratch: C:\dev-overflow\claude-tmp\x12 (e.mjs runs engine
ops from a json list; ac.mjs grime autocorrelation; m2.mjs facet steps; m3.mjs chamfer : face : card per look; sheet1.mjs
the grime sheet).

## Done
- Item 1 grime that does not repeat (test/x12-grime.test.js; src/model/grimescatter.js new).
  - A styled grime ({style, ..}) is now a large tile (grime.scale, default 3 m, up to 1024 texels; its UVs span the tile
    at any texel density: tex.uvW) with marks at random places (no cell grid), sizes, opacity and edges varied and a slow
    density field. Every face samples it at its own seeded offset and turn (streak and cloud mirror and shift only);
    the faces get mode 1 + f.uvo, so finalize's worldUV keeps the scatter after placement.
  - collect:"edges"|"creases"|"low"|"rear" (or a list): a face scores 0..1 and takes a light (x0.35), normal or heavy
    (x2.2) variant of the same tile. rear = toward -z.
  - Marks are sized in metres and shrink on small parts (feature scale = largest side / 2 m, 0.25..1; form masses use
    the whole mass). Blueprint parts now get the same dots as form masses (before, their grime tile was mis-tiled and
    showed no dots at all).
  - Measured (top view of a 20 m faceted slab, patchy): X9 tile autocorrelation 0.40 at its 0.5 m period; scattered
    below 0.15 at that lag and at the 3 m tile. Speckle tile: no lift at the old 0.3 m cluster cell (< 0.03 over its
    neighbours). Blueprint and form speckle dots within 2x mean size. collect:"low" on a 3 m faceted block: the lower
    third carries at least 1.5x the marked pixels of the upper third.
  - Sheet: grime-scatter.png. Row 1 X9 (scatter:false: the repeating dot pairs and blobs), row 2 X12 on the same 1.8 m
    block (irregular), row 3 a 20 m faceted slab (facet_tone 0.3), row 4 a 0.6 m part with collect:"edges".
  - Known: per-face scatter shows a cut where a large patchy blob crosses a facet edge (it lines up with the facet, so
    it reads as the facet's own tone); a single flat face larger than the tile still repeats at 3 m (raise grime.scale).
- Item 2 painted white (test/x12-paint.test.js): library painted_white (cool #e6ebf1, metal 0.3, satin 0.85) and
  satin:0..1 on any painted material (rough 0.62 - 0.4 s, clearcoat {0.15 + 0.7 s, rough 0.3 - 0.22 s}; explicit rough /
  clearcoat win). Facet step / card (border-weighted mean step between neighbouring facets of a bumped faceted block,
  showroom, card #808080 = 145): satin_white tone 0 0.069, 0.3 0.070, 0.6 0.105; painted_white tone 0 0.091, 0.3 0.094,
  0.6 0.109.
- Item 3 measured only (scratch m3.mjs; chamfered dark bar, 0.03 m chamfers; face = median, chamfer = p97 of the bar,
  both / card). Default looks: studio polymer 0.24 / 1.51, gunmetal 0.23 / 1.51, dark_anodised 0.27 / 1.36; hangar
  0.34 / 0.83, 0.17 / 1.29, 0.04 / 0.66; dusk 0.11 / 0.52, 0.12 / 0.30, 0.01 / 0.21; showroom 0.25 / 1.02, 0.20 / 1.55,
  0.03 / 0.78; bay 0.29 / 0.93, 0.30 / 1.31, 0.08 / 0.91. env softbox.strip 6 changes the chamfer by at most 0.16
  (dusk gunmetal 0.30 -> 0.46) and lifts the faces a little: the strips are 3.6 degrees tall, so a flat chamfer
  rarely reflects them. A ring band round the dome (40-56 degrees) was tried and dropped: it lifted the dark faces
  (gunmetal face 0.20 -> 0.25 at ring 3) without raising the chamfers. No default changed. Weak spot: dusk (gunmetal and
  dark_anodised chamfers at 0.2-0.3 of the card).

## Not done
Items 4 (glass canopy reflection), 5 (warm key preset, cloth sweep, spot falloff), 6 (emissive pools), 7 (light strip
along a lip).

## Validation (owner rule: no full suite, only covering tests)
- test/x12-grime.test.js + test/x9-grime.test.js 8/8; test/x12-paint.test.js 2/2.
- x*, int*, fm*, rl1-look, tokens, style, ds1-sheet, hs1-depth, preview3-look: 251 tests, 249 pass, 0 fail (2 skipped).
- quality, tokens, model3d, style, llms: 99/99. Tool-list cap unchanged (size <= 47131; no growth).
- Tests covering the edited modules (blueprint-v3c, ctm3d, figure, k1-limits, k3-limits, surface3d, t2-expand, t2-layers,
  t2-trace, w3-blueprint, w3c-stamps, w3d-volume): 74/74.
- Ran before the rule change: limits golden by name 1/1; npx vitest run 91 files, 992 tests pass; build:ui ok;
  check:ui ok (types up to date); check:build ok, preview bundle 814.5 / 972.8 kB.

## Defaults changed
- A styled grime ({style:..}) renders differently: no repeat, 3 m tile, per-face scatter, smaller marks on parts under
  2 m. grime:{.., scatter:false} renders exactly as X9. A plain number (the cloud grime) is unchanged.
- The form reply's wear_drawn tile size reads 3 m for styled grime (was 0.5 m).
