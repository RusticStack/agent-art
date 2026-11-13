# X7: the items X4, X5 and X6 left open

## Handover
Branch `wp/X7-leftovers` from `next/3d` (0443df3). Tests: `test/x7-leftovers.test.js` (neutral boxes, bars on a grey
card; the browser tests skip only with no Chromium). Smoke renders: run it with `X7_EVIDENCE=docs/plans/evidence/X7`.

Status per item (priority order):
1. Skin detail on form faces: DONE. `src/model/formskin.js`: a form mass `detail:[{skin:"<face id>" | {view, pts} |
   {cam, pts}, op?:"cut"|"add"|"groove", pts?, inset?, ..every hull path option}]`. The mass mesh is turned into the
   face's frame (u right, v up as decals read, the face looking +z), V3d `applySkinDetail` builds the detail there
   (recess, slats, glazing, bevelled plates with gap and steps, grooves) and the result is turned back; added solids and
   recess faces take their own material's finish. Faceted faces by "<id>" / "<id>.<n>" (the source face's plane). A
   region drawn in a view uses the view axes; a region drawn through a fitted camera is resolved by the form action
   (`resolveSkinDrawings` in `src/model/formdraw.js`: the face under each pixel, then the exact ray / face-plane point)
   and stored as skin.plane + skin.uv, so a model build needs no camera. New `frame:w` = a raised ring round a cut
   (a framed grille). Defaults scale to the outline. Mirror twin too. Reply: masses[].skin / skin_warnings.
   Before: `detail:[{skin:..}]` was an error ("use recess / plate / frame .."). Test: 2 tests (render contrast of the
   grille top, faceted / view / camera / mirror routes, closest-id error).
2. Dark materials: DONE. `dark_anodised` #24282d metal 0.88 rough 0.3 -> #40454c metal 0.75 rough 0.36; `rubber`
   #1c1f24 rough 0.92 -> #22262b rough 0.82 (its chamfer caught nothing under dusk; w3d-volume asks rubber rough > 0.8). Table below. Test: one browser
   test, six bars on a #808080 card under all five looks with a key light (face >= 8, face < 0.6 x card, chamfer >
   1.3 x face).

3. Trench: DONE (rails, plates, clamps). Root cause of the unseen rails: the rail's "up" came from vertex normals of
   points no face uses, so it fell back to +y: on a side face the rails lay sideways across the floor; and the
   default `trim` rail read dark beside a dark floor (chrome tried first: it mirrors the dark room and read black).
   Now: rails stand on the floor's normal (mirror twin too), light satin metal {#d4d8dc, metal 0.35, rough 0.28},
   width 6 % of the floor, height 45 % of d, spread over 70 % of the floor; `plates:n` = layered ledges along both
   walls. Self-intersections: the tester's exact nacelle was not reproduced on boxes, prisms, faceted boxes / prisms
   or a non-planar loft face (all closed, no crossings). What does cross: a rim wider than the face can take or a floor
   deeper than the mass: both are now clamped and reported (`trench_fixed`). Tests: clamp (failed before: crossing
   faces), rendered contrast from a far view (rail 109 vs floor 8 after; 5.9 vs 7.9 before).
4. Staged recesses: DONE. `staged:true` | {n, steps with inset / depth left out, tone}: inset 10 % of the narrow side,
   depth 18 % of the thickness per step, a floor plate at 60 % of the part's colour (tone 0.5 default when any default
   is used; explicit steps keep the old look unless tone is given). Test (software render, viewing distance): hand-
   written steps face 64.6 / floor 64.6 (invisible), staged:true face 64.6 / floor 38.7.
6. Turntable: PARTLY. Done: with a camera it swings camera + look point round the model's centre (bounds without
   ground; 0 deg = the camera itself); a set wall between the camera and the model is hidden for that cell (preview
   page, web/preview/page.js); the "Sheet would be" error states the cells, columns and the cell size that fits.
   Not done: the sheet reply's preview look point, the sheet underlay drawn / opacity report.
5, 7, 8, 9: NOT DONE (context budget). 9 was looked at only (the cockpit turntable's third cell: a white bloom
   on the beige nose with the tester's three peak:false point lights in the scene); no reproduction was attempted.

## Item 2 measured table
Bars 0.4 x 0.06 x 0.04 m with a 6 mm bevel on a #808080 card; luminance 0..255, 3 x 3 px mean. "face" = the +x face
toward the camera and the key (directional az 70 el 55 x2.5), "top" = the top face, "chamfer" = the brightest of
three samples on the top-front bevel.

Before (key light): dark_anodised face 1.7 / 1.7 / 1.4 / 0.0 / 0.0 (studio / hangar / dusk / showroom / bay), top
24.5 / 17.0 / 4.1 / 4.3 / 21.7. Rubber with no key under dusk: face 8.7, chamfer 8.7 (no highlight).

After, from the test (key light), face / chamfer / card:

| material | studio | hangar | dusk | showroom | bay |
|---|---|---|---|---|---|
| polymer | 19.9 / 87.9 | 16.9 / 85.9 | 20.0 / 67.8 | 18.7 / 78.8 | 19.7 / 87.6 |
| rubber | 22.4 / 50.2 | 19.2 / 50.9 | 22.9 / 35.9 | 23.8 / 47.4 | 24.7 / 54.8 |
| dark_anodised | 11.1 / 190.7 | 9.1 / 188.7 | 11.2 / 145.5 | 8.8 / 170.5 | 9.7 / 180.3 |
| gunmetal | 11.9 / 145.9 | 10.2 / 142.8 | 12.2 / 114.6 | 9.8 / 131.3 | 9.7 / 144.0 |
| matte_polymer | 51.4 / 79.1 | 44.4 / 79.5 | 44.2 / 59.6 | 48.5 / 69.5 | 52.8 / 81.8 |
| anodised | 36.7 / 149.4 | 35.6 / 148.5 | 38.8 / 117.9 | 20.4 / 132.0 | 19.5 / 147.9 |
| card | 121.1 | 111.0 | 113.3 | 113.1 | 117.4 |

With the looks' own lights only (no added key) the top face (the one their key lights) reads 11.6-48.4 for
dark_anodised and 11.8-22.9 for gunmetal; the +x face there is a shadow side (2.8-6.4) and is not a lit face.

Rubber with the looks' own lights only, after: dusk face 11.5, chamfer 13.3, top 16.5 (before 8.7 / 8.7 / 11.6).

## Validation (2026-11-13)
- Full suite (every test file but test/limits.test.js, concurrency 2; log C:\dev-overflow\claude-tmp\x7\suite.log):
  1462 tests, 1461 pass, 0 fail, 1 skipped (the optional AGENT_ART_THREE loader test). The first run failed
  w3d-volume (rubber rough must stay over 0.8): rubber set to 0.82, suite re-run.
- test/x7-leftovers.test.js: 11 tests. Limits golden by name: pass. quality / tokens / llms: 17 pass. vitest 992 / 992.
- build:ui, check:ui, check:build pass; preview bundle 813.0 / 972.8 kB raw (812.8 before). Tool-list cap unchanged
  (size <= 47131; no tool description or schema changed). llms-full.txt regenerated (npm run docs:llms).
