# X5 handover (form surface, defs, facet, mirror, camera from cues, look match, shading, small fixes)

Branch `wp/X5-form-surface-camera` from next/3d e07a02d. Tests: `test/x5-*.test.js`.

## Status per item
1. Wear on form: DONE. Root cause: form faces are mode 0 with UVs tiled for the 1x1 colour texture they were built
   in; wear moved them onto N x N grime / scuff textures without re-tiling, so each grime tile repeated hundreds of
   times per metre and rendered as a flat average. Fix: `retile()` in `src/model/formsurf.js`. Edge wear on form was
   a 0.95-metal near-mirror that renders dark or unchanged: form edges now use a light satin bare metal (`light`
   flag in `src/model/wearform.js`, hull path unchanged). Reply: `wear_drawn` per mass from the finished mesh
   (`src/model/wearaudit.js`, read by the form reply through `WEAR_AUDIT`), and a warning if a wear texture is ever
   tiled at the wrong size again. Tests: `test/x5-form-surface.test.js` (software render pixel stats; failed before).
2. defs + use: DONE. Root cause: expandUses moved only def points; a numeric box.at / size, prism dir / shift / depth
   stayed in world units at the origin. Def boxes now become 8 transformed points + 6 faces (ids kept); prism / tub
   numbers follow. Mirrored non-manifold copies: twin lookup took another mass's point at the mirrored spot (copies on
   top of each other); mirrorMass now looks in the mass's own points first. `use_warnings`: coincident copies, copies
   far outside the form's points.
3. facet: DONE. (a) facets carry `of` / `k`: "<id>" = all facets, "<id>.<n>" one (polysById); decals on a faceted
   face lie on its plane lifted over the highest facet; shell detail too. (b) guides, size:[min,max] + fine_near
   {ridges, points, box, radius}, large, along (+stretch); seed unchanged. (c) facet_tone 0..0.6 (default 0.08; the
   rl1 test's range line updated). (d) bump: crossing facets' centres eased back (halved, then flat); reported as
   faceted.bump_eased.
4. mirror plane: DONE. -x points within 2 mm of a mirror weld (snapped, point_warnings); a mass given on both sides
   is not mirrored again; a face across the plane is not mirrored; same-spot points named; |x| < 2 mm snapped to 0.
6. look match: DONE (stored presentation is the start; low-confidence estimate keeps the key; keeps the better of
   before / after). No browser test of the stored-presentation start (smoke render only).
7. shading: DONE for the blue shadows (root cause: sky-blue rim lights, hemisphere sky and kicker / bounce in the
   looks; colours swapped for neutral greys of the same luminance in BOTH byte-identical preset copies; env.tint:cool
   restores). Directional lights capped at 6 (Node side). The grazing white glare itself was not reproduced.
   Test edits in others' files: rl1-look region ratio 0.6 -> 0.62 (now 0.603); x1 #15 samples the background beside
   the box (its centre sample hit the box, blue only from the old fill).
8. small: PARTLY. Done: form model on a blueprint-first weapon class gets the class its size fits; CLI relative
   --out (INIT_CWD, refused inside the package); no "close the open edges" next for exempt masses. Not done:
   turntable orbit centre / walls and size error, sheet look point, trench rails, sheet underlay report.
9. NOT DONE (stencil font, winged glyph stamps).
5. camera from cues: DONE (`src/model/formcues.js`, fit:{from}); plausibility in fitPairs too; silhouette
   at_search_limit.

## Validation (final)
Full suite (every test file but test/limits.test.js, concurrency 2): 1421 tests, 1420 pass, 0 fail, 1 skipped (log C:\dev-overflow\claude-tmp\x5\suite.log). Limits golden by name: pass. Targeted list: 341 tests, 0 fail. build:ui, check:ui, check:build pass (preview bundle 972.3 / 972.8 kB raw). vitest 992 / 992. Tool-list cap unchanged (size <= 47131). Extra test edit: int4-look-fit framing bottom tolerance 20 px (neutral fill).

