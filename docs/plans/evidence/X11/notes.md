# X11: lettering, set fixtures, material count, glare (what X7 did not reach)

## Handover
Branch `wp/X11-set-font` from `next/3d` (9e5ee87). Tests: `test/x11-set-font.test.js` (neutral made-up content: grey
slabs, pale boxes, plates; the browser tests skip only with no Chromium). Smoke renders: run it with
`X11_EVIDENCE=docs/plans/evidence/X11`.

Status per item (priority order):
1. LETTERING, BADGES, STAMPS, BARCODES: DONE. New `src/model/vfont.js`: two vector fonts authored as stroke skeletons
   on a 0..10 grid (original shapes): `font:"sans"` (heavy smooth sans, rounded-square letters) and
   `font:"sans_stencil"` (the same skeleton cut at stencil bridges). A-Z, 0-9 and . , : ; - + / ! ? ' " # % ( ) = _ *
   < >; weight 0..1 (stroke 0.10..0.26 of the cap height, 0.6 default), tracking (share of h), slant (deg). Outlines
   are fillets + mitred joins + square / butt ends, one closed loop per stroke run (a union in the decal raster), so
   letters are smooth at any size and step cleanly in style:"stepped". Unknown characters error and point at stamps.
   New `src/model/badges.js`: `{badge:"rect"|"chamfer"|"triangle"|"arrow"|"pill", at, size, rot?, fill, border:{w,
   hazard, color2, stripe}, stripes:{w, gap, angle, band}, text:"W" | ["L1","L2"], ...}` expands into plain marks (fill,
   border ring with hazard pattern, stripes clipped inside, text lines fitted inside the inner outline; arrow text stays
   on the body). `{stamp:{pts, holes}, at, size, count, gap}` = a row of a custom glyph; `{barcode:seed, box}` = seeded
   bars; `{loops:[..]}` = filled outlines; `pattern:"hazard"` on any filled mark. All through marksToShapes, so they
   work on cloth, blueprint decal paths and form decals (faceted ids too), smooth and stepped. Decal text items
   (`{s, box, font:"sans"}`) draw the vector font too (bpdecal decalRaster). Tests: 4 node tests + 1 browser smoke.
   Lengths classified in style.js MARK_FIELDS (size, box, loops, stripe, border, stripes).
2. SET FIXTURES AND MARKINGS: DONE. `set.walls.fixtures:[{kind:"console"|"pillar"|"pipe_run"|"light_strip"|"panel"|
   "vent"|"door"|"crate", wall, at:[u, y] | u, size?, color?, glow?, intensity?, n?}]` (a number still means the old
   strip count): faceted box / prism kit pieces in front of the wall's raised panels; a light_strip has an emissive bar
   and an additive spill quad that lights the wall round it (no extra shader light). `walls.panel` (m) = wall panel
   width. Floor: `insets` 0..1 (inset groove per panel), `bolts` 0..8 per panel side. Markings: `cut` (chamfered
   box / pad), `dash` + `gap` (line, box), `style:"stepped"` + `cell` (any kind, texel takes its cell centre),
   `kind:"poly"` (loops, even-odd or union, color2 = hazard stripes), `kind:"marks"` (any X4 / X11 marks incl. badges;
   the preview expands them to poly), text `font:"sans"`. `set.cloth: true | {size, facet, fold, seed, color}` = the
   cloth part's faceted sheet as a set ground (the preview builds the mesh with clothSurface; no size = fitted to 2.4 x
   the footprint on the page). Reply: "N wall fixtures", "a cloth ground of N facets". All part of the set group
   (helper): not in bounds, framing, compare or scores. Tests: 1 node test, 2 browser tests (strip lights the wall by
   > 8 levels at three points; the model area changes < 6 levels with fixtures; chamfered corner bare, dashes).
   Not done: marks drawn on the cloth ground itself (the cloth covers flat markings under it).
3. MATERIAL COUNT: DONE. `src/model/matmerge.js`, run at the end of buildModel: generated wear variants of one flat
   colour (edge wear, worn edge, cavity; every texel the same colour / metal / rough) merge when colour is within
   6/255 per channel and metal / rough within 13/255 (0.05) of the cluster's first variant (its texture is kept).
   Painted textures, user materials, overlays and groups with morphs / skin / extra per-vertex data never merge.
   Reply `material_merge` ("24 -> 16 materials: 8 look-alike wear variants merged into 4 (policy...)") and
   `material_merged` (into <- from). Opt-out: model option `merge_materials:false` (MODEL_KEYS). Test: 8 plates in close
   greys with edge / cavity / grime wear: 24 -> 16 materials, software render mean change 0.005 levels, under 0.2 % of
   pixels over 8 levels.
4. GLARE: DONE (guard; no new dimming). Reproduction: three peak:false point lights 0.32 m from a pale box face
   (intensity 1.2): 37 % of the face's pixels clip to white. Measured: the same three lights with the cap on (each
   capped to 3 at its nearest surface) clip 0 pixels, so a combined cap was tried and removed (it halved the lights
   with no clipping to fix: it would flatten highlights). New `web/preview/glare.js`: after every perspective shot with
   a light rig, the model meshes are drawn in id colours and each mesh's share of pure-white pixels (>= 250 in r, g, b)
   is counted; over 4 % (and >= 60 px) the reply's `glare_warning` names the view, mesh, share and the light sending it
   the most light (point / spot / pool: intensity / distance^2 to the mesh box; directional: intensity), with the fix.
   Test: uncapped warns naming p0..p2; capped and an ordinary key light (not capped, highlight peak > 150) do not warn.
5. SHEET underlay: NOT DONE (context budget). The look point and the underlay drawn / opacity report stay open.

## Evidence
- `item1-lettering.png`: a grey slab (three.js, showroom): "UNIT 7 BRAVO" in sans, a row of five winged stamps, a
  seeded barcode, a down triangle with a hazard border and "KEEP CLEAR", a yellow arrow "EXIT" pointing left, and
  "SAFE STEP" in sans_stencil. Letters are smooth; the triangle's text is small because the border is thick.
- `item2-fixtures.png`: the back wall with a console (green screen), pillar, three-pipe run, glowing light strip with
  its spill on the wall, raised panel, vent; crate on the left wall; inset floor panels with bolts.
- `item2-markings-top.png`: from above: a chamfered outline, a dashed yellow line, a green pad with chamfered corners
  and a light outline, an arrow badge "TAXI", a stepped red frame with cut corners, "PAD 07" in sans, the cloth ground
  under the box.
- `item4-glare-uncapped.png`: the reproduction (three peak:false point lights near the pale face: blown out).

## Validation (2026-11-13)
- Focused run (node --test, concurrency 2): every test/x*, int*, fm* file, ds1-sheet, rl1-look, hs1-depth, preview3-look,
  style, quality, model3d, tokens and the llms test (30 files): 281 tests, 278 pass, 2 skipped (preview bundle checks
  before build:ui), 1 fail (style "registry discovery": merge_materials unclassified) -> classified in DEF_FIELDS.not,
  that test re-run: pass. After the last change: x11-set-font + rl1-look 23 / 23 pass. test/x11-set-font.test.js: 10 tests.
- Limits golden by name: pass (run after item 3). npm run docs:llms: regenerated. build:ui ok, vitest 992 / 992,
  check:ui ok (runtime types regenerated), check:build ok: preview bundle 825.9 / 972.8 kB raw (813.0 before).
- Tool-list cap unchanged (size <= 47131; no tool description or schema changed).
- Full suite: started, then stopped on the owner's new rule (no full suite); 605 tests had passed, 0 failed.
