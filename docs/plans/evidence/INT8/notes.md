# INT8: merge of X11 (lettering, set fixtures, material merge, glare) into next/3d (X7, X8, X9, X12)

## Handover
Branch `wp/INT8-x11` from `next/3d` 246291a, `git merge --no-ff wp/X11-set-font`. Tests: `test/int8-x11.test.js`
(neutral made-up shapes: grey plates, faceted boxes, a 2 x 1 x 4 m block, a pale box; the three.js tests skip only
with no Chromium). Smoke renders: run it with `INT8_EVIDENCE=docs/plans/evidence/INT8`.

Conflicts (both sides kept):
- `src/model/blueprint.js` imports: X11 `vfontWidth, VFONTS` + X12 `satinFields`.
- `src/model/build.js` facet tone: X8's `f.tstep` trigger (next/3d) kept, X11's `mergeMaterials` call after it.
- `src/preview3/stage.js` stageReply: X11 "N wall fixtures" / "a cloth ground of N facets" + X9 shadow strength in the
  light line and `key_sun`.
- `src/preview3/lookhelp.js`: next/3d's light, materials (painted_white, satin) and wear lines (styled grime, layers,
  scatter) kept; X11's "set extras" line added and its highlight guard sentence appended to the light line.
- `llms-full.txt`: regenerated with `npm run docs:llms`.
Auto-merged and read: form.js (X11 vfont decals; X7 / X8 changes elsewhere), style.js (X11 MARK_FIELDS and
merge_materials; X8 trace / visible), modelops.js (X11 material_merge reply; X9 withKeyLight), packages/three
stage.js (X11 fixtures / cloth / poly markings; X9 shadow intensity), page.js (X11 glare guard), docs.js. Preset copies
in src/preview3 and packages/three/src are byte-identical. Nothing changed beyond the merge.

Interaction checks (test/int8-x11.test.js):
1. Merge vs scattered / layered grime: merge policy keeps groups apart when a grime field (style, tile) differs or a
   group carries per-face data; plates (plain, patchy, speckle, collect:"edges", grime + streaks): 17 -> 8 materials,
   every grime / streak material kept (4 of 4), software render mean change 0.004 levels, 0 % of pixels over 8
   (X11 bound: < 1 level, < 0.2 %). Form masses with patchy / speckle grime and streaks: wear_drawn identical with
   merge on and off; patchy and speckle masses of one colour keep their own grime materials.
2. Badge (hazard border), sans text and stamps on an X8 traced facet, sans_stencil text on the X7 skin-detailed traced
   deck (slatted grille), painted_white satin 0.6: skin placed 1 of 1, no warnings, closed. Render: 1977 px darker by
   60+ levels than the plain block, 3669 badge px. Sheet: check2-marks-satin.png (lettering crisp; deck text drawn
   across the slats).
3. Fixtures + light strip, look bay, contrast 2.2, key directional shadow strength 0.9: key_sun "one shadow
   direction", the strip lifts the wall by 122 / 146 / 155 levels at three points (X11 asked > 8), model area changes
   0.00 levels with fixtures, no glare_warning. Sheet: check3-fixtures-key.png. Note: the strip spill is a large
   near-white rectangle on the wall, the same as X11's own item2-fixtures.png (not caused by the merge); the guard
   ignores it because the set is excluded.
4. Glare with a shadow:{strength 0.5, soft 2} key: none; plus a pool light (intensity 2): none; plus three uncapped
   points 0.32 m from the face: warns, naming p0 (51 % of 34785 px). A hot pool (intensity 40, range 1) gave no
   warning (pool has no inverse-square hot spot).

## Validation
See the commit / report: targeted node tests, build:ui, check:ui (types not stale), check:build (preview bundle
827.7 / 972.8 kB raw), vitest stage / environment / studio 26 / 26. Tool-list cap unchanged (47131).
