# X4: scene pieces the testers could see and not express

## Handover
Branch `wp/X4-scene-pieces` from `next/3d` (e07a02d). Tests: `test/x4-bundle.test.js` (item 9),
`test/x4-scene.test.js` (items 1, 2, 3, 4, 8; neutral made-up shapes; the two render tests skip only with no Chromium).

Done:
- 1 Cloth / mat: part `cloth` (`src/model/cloth.js`): size or outline, plane xz / xy / zy, jittered triangle grid of
  about `facet`, seeded fold noise up to `fold` m, drawn fold `lines` (grid points snap onto the line: a sharp ridge or
  valley), `curl` per edge, `t` thickness (flat underside + edge skirt: closed), `tone` gradient in vertex colour
  (`f.vtone` folded into g.ao by build.js), `marks` (item 2) on a lifted copy of the top facets clipped to the marks'
  box. Blueprint add path `cloth:{..}` (in the view plane, base at depth[0], marks / lines / tone in path [u,v]).
  Ground: cloth faces (and any part with `ground:true`) are tagged `f.gnd`; preview framing fits the rest
  (`groundlessBounds`, reply `framing`), create replies `bounds_without_ground_m`, blueprint layering already left
  ground paths out (X2), the facade check already exempts ground masses (INT5). Not done: cloth as a form mass and as
  a preview `set` kind (a blueprint path or a part covers the tester's case).
- 2 Stepped markings (`src/model/marks.js`): marks in metres (shapes, solid / dashed / chevron lines, frames with
  corner cuts, block / stencil letters from the 5 x 7 font at any cap height), `style:"stepped"` + `cell`: sampled on
  a cell grid (4 sub-samples, 2 needed) and drawn as row runs, so every edge is a cell step. Works on cloth (`marks`,
  `mark_style`, `mark_cell`), blueprint decal paths (`style`, `cell`, `marks`; stepped text becomes block letters on
  the grid) and form decals (`marks`, `style`, `cell`). decalRaster takes `{multi:[loops]}` shapes (each loop covered
  on its own, max-combined); the decal atlas maps them.
- 3 Sagging cable: blueprint `rod` with `sag` (dip, m) or `slack` (share longer than the chord): an exact catenary
  between each pair of points, `via` control points, `[u,v,d]` ends (depth), `sides` 4-8 flat, `clips`, `plugs`,
  `wires` side by side; blueprint `anchors:{name:[u,v,d]}` named by from / to / via (a cable across parts).
- 4 Ridge by drawing (`src/model/formdraw.js`): `edit {op:"add_ridge", view | cam, pts:[[u,v],..]}` is resolved to a
  stored `cut_chain` of 3D points (start, every crossing of a shared edge, drawing corners, end); replay inserts each
  point (existing point / on an edge: both faces / inside a face: fanned), splits faces between consecutive points and
  adds the ridge; reply `drawn:[{points}]`. Drag: `edit {op:"move", view | cam, pick:[u,v], to:[u,v], on?:view |
  surface | plane}` -> stored move to a 3D point.
- 8 Lights: kind `pool` (warm, decay 0 inside its range: an even fill with no hot spot; no range = 3 x the nearest
  surface; capped at 3) in the preview and the runtime package (`createLightRig`, so `stagePresentation` in a game
  gets it too). An uncapped point / spot light (`peak:false`) with no range reaches twice the model's farthest corner:
  the far set walls keep their light (test: walls 2.6 m away unchanged, the floor by the model lit). Reply
  `light_range`. Note: in a test scene the far wall changed by 2.5 levels with an unlimited reach too; most of a
  "tint" there is bloom from the uncapped hot spot, which peak:false asks for.
- 9 Bundle budget: the preview bundle was built as an es library and Vite then turns the minifier's codegen off (no
  whitespace removal). Nothing bundles the preview page again: `rolldownOptions.output.minify:true` in
  `vite.preview.config.js`: 972.3 -> 812.1 kB raw (-160.2 kB), initial 911.0 -> 762.3 kB, lazy 61.3 -> 49.8 kB. No
  feature removed. Measured with source maps (scratch script): three.module 376 kB + three.core 265 kB + GLTFLoader
  50 kB were the bulk; no duplicate module between chunks. Five neutral scenes rendered through the bundle and
  through the sources give byte-identical PNGs. Cap unchanged (972.8 kB).

Not done: 5 (skin detail aimed at form faces by id: only marks / stepped decals reach form faces), 6 (staged recess
defaults), 7 (material count merge), cloth as a form mass or a preview set kind.

Help: in section bodies only (blueprint: CLOTH / MARKS / CABLES; form: drawn ridges and drags; look help: pool and
light_range), so the 3D landing page is unchanged.

## Validation (2026-11-13)
- Full suite (every test file but test/limits.test.js, concurrency 2): 1413 tests, 1412 pass, 0 fail, 1 skipped.
  x4-scene 9, x4-bundle 2; style 68 pass; quality / tokens / llms 17 pass; limits golden by name pass; vitest 992 pass;
  check:ui ok (types regenerated with tsc -p packages/three/tsconfig.types.json); build:ui ok; check:build ok.
- Preview bundle 972.3 kB before, 812.1 kB after item 9, 812.8 kB with the pool light. Tool list cap unchanged
  (47131; mcp.js not touched). next/3d did not move (e07a02d): no merge needed.

## Evidence
`smoke-cloth-marks-cable.png`: a neutral block lying on a red cloth (side-view blueprint path), faceted folds, a
stepped frame with cut corners, dashes, chevrons and block letters ZX4 that follow the facets, a two-wire cable hanging
between two named anchors, a stepped "R12" decal on the block. `smoke-cloth-top.png`: a cloth part from above with a
fold line, curled edges and stepped marks.
