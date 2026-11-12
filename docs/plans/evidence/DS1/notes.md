# DS1 design sheets: handover

## Status (newest first)
- A free views, B shaded drawing, C brushes, D construction vs concept (review, compare), E output, plus the
  coordinator's three findings (rooms from inside, decals / items / labels / one scale, patch) are implemented and
  tested in `test/ds1-sheet.test.js` (10 tests).
- Code: `src/model/dsheet.js` (views, cameras, layout, construction drawing, concept paint, clay underlay, review,
  compare), `src/model/dpaint.js` (masks, layers, blend modes, brushes, tones, facets; reuses the HUD coverage
  rasteriser and the decal stroke font), `src/model/bppatch.js` (patch). Glue: `src/blueprintops.js` (design reply,
  classic sheet at one scale, rooms inside views, patch, sheet review, validation), `src/meshops.js` (compare
  views:["sheet:<id>"]), `src/modelops.js` (preview views:["sheet:<id>"], build provider), `src/modelstore.js`
  (buildModel), small edits: `src/model/blueprint.js` (a form / sheet alone needs no named view),
  `src/model/bpread.js` (same for compare), `src/arch/ops.js` (no identical item circles on the classic plan),
  `src/model/style.js` (patch classified), help (`src/docs.js` section "sheet", `src/model/help3d.js` route).

## Validation (after commit 1840c5e)
- Full suite, every test file except exactly test/limits.test.js, concurrency 2: 1295 tests, 1294 pass, 0 fail
  (log C:\dev-overflow\claude-tmp\ds1\suite.log). Limits golden by name: 1/1 pass. npm run build:ui: ok, no tracked
  changes. llms-full.txt regenerated. Tool list cap unchanged (no schema or description growth).
- Evidence: before-flat-sheet.png (old flat sheet: decals as plain boxes), after-design-sheet.png (painted side
  with facets, ao, rim, glass, glow, grime, swatch; smooth-shaded top; perspective form view; detail call-out;
  section with its cut line).

## Format
See `C:\dev-overflow\claude-tmp\briefs\blueprint-spec.md`, "DS1 additions".

## Shared contract with FM1
`form = {points:{id:[x,y,z]}, ridges:[[ids]|{pts}], faces:[[ids]|{pts|ids, id?, group?, material?}], mirror?}`. The
sheet only draws it (faces lit by their true normal, ridges as crease lines, mirror across x = 0); FM1 builds it.
If FM1 names fields differently, adapt `formOf()` in `src/model/dsheet.js` (one function).

## Known gaps
- Construction paths draw only in the view whose camera matches their named view (side / top / front); other
  angles show form, rooms, items and the model underlay.
- The model underlay is a clay render (grey, flat lit), not materials.
- Preview of a rolled view ignores roll (noted in the listing).
- Label placement avoids overlap within a view only.
