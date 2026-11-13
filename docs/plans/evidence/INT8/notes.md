# INT8: merges of X11 (lettering, set fixtures, material merge, glare) and X10 (replies, patches, bugs) into next/3d

## Second merge: X10 (`git merge --no-ff wp/X10-replies-bugs`, commit 56bb0cb)
Conflicts (both sides kept): form.js imports (X7 / X8 + X10 formrod); marks.js imports and MARK_HELP (X11 fonts,
badge, stamp, barcode + X10 read_from, angle); style.js model_form `not` (X8 trace / visible + X10 reply) and
model_blueprint (X10 reply); docs.js form help (X7 trench / skin lines + X10 rods and replies lines); lookhelp.js
(X10 set.floor in the set line + X11 set extras + X9 / X12 lines); preview3/model.js (X11 `res.shots` for glare + X10
floor reply); packages/three stage.js info (X10 floor_y + X11 fixtures / cloth); stagepresets.js both copies (X11
fields + X10 floor; byte-identical). llms-full.txt regenerated.

Interaction fixes beyond the merge (small, in files other packages own):
- marks.js: the X11 vector font ignored X10's 'uv' mirror (read_from behind a "v" sheet left sans letters upside
  down); `angle` on a badge, stamp row or barcode was dropped silently: new `expandOne` turns a badge / stamp row about
  its at (angle added to rot, so badge text turns with it) and a barcode about its own centre.
- cloth.js: read_from on a badge (or the cloth's read_from) now reaches its letters (the badge is expanded first; the
  shape stays, the letters turn / mirror for the reader).
- replycompact.js: X7 `skin_warnings` counts as a problem, so that mass stays listed after any patch; unchanged masses
  with X7 `trench_fixed` or X8 `notes` are named in `masses_rest.notices`.
- formvisible.js: X10 rod masses were missing from X8 `visible` (they neither covered nor were reported); their tubes
  are now rastered as a mass (face id "<id>.rod", the mirror twin not included).
Checks (test/int8-x11.test.js, "X10 a".."X10 c + e"): a compact patch reply keeps skin / skin_warnings / traced /
wear_drawn / trench_fixed on changed or problem masses, reply:"full" all incl. sculpted and rod; b angle 90 swaps the
span of a badge, stamp row, barcode and sans text, 'uv' mirrors the vector font, read_from "-z" on cloth changes 1.51 %
of pixels; d model_blueprint stores X11 mark kinds (badge with angle, stamp, barcode, sans) and re-stores after an X8
to_form sculpt with no refusal; e visible lists a cable at 1.0 (0.089 when buried, covered by body); three.js:
set.floor "y0" -> "floor at y 0 m, .. 8 wall fixtures, a cloth ground of N facets", default -> y 0.9999; a cable 0.6 m
over a slab under a key shadow: slab 148 vs 236 without the cable.
Known, not changed: a mass with a styled grime plus streaks reports "grime 0.5 on 0 faces (every face took another wear
texture)" on the traced block (layers vs grime per face; X9 / X12 territory).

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

## Validation (targeted only, owner rule)
- After the X11 merge: 24 files (int8-x11, x11-set-font, x9-light, x9-grime, x12-grime, x12-paint, x4-scene, rl1-look,
  preview3-look, blueprint-v3c, hs1-depth, int3-depth-strip, t2-expand, t2-layers, t2-trace, w3-blueprint, w3c-stamps,
  w3d-volume, x3-round2, x5-form-surface, quality, tokens, style, llms): 214 / 214 pass.
- After the X10 merge: 22 files (int8-x11, x11-set-font, x10-replies, x7-leftovers, x8-camera-trace, int7-x7x8,
  fm1-form, fm2-form, x5-form-surface, x9-light, x9-grime, x12-grime, x12-paint, x4-scene, rl1-look, preview3-look,
  w3c-stamps, x3-round2, quality, tokens, style, llms): 237 tests, 235 pass, 2 fail:
  - int7-x7x8 check 2 read a mass from a `visible` reply, which X10 now keeps compact: the call passes reply:"full"
    (test edit); file re-run 5 / 5.
  - x7-leftovers "dark library materials ... under every look": dark_anodised under showroom lit face 7.7 / 255.
    Not caused by these merges: it matches X12's own measurement on next/3d (showroom dark_anodised face 0.03 of the
    card) after X9's contrast 2.2 default. Left for the owner of the looks (X9 / X12).
- build:ui ok; check:ui ok (types not stale); check:build ok, preview bundle 827.9 / 972.8 kB raw (827.7 after X11);
  vitest packages/three stage / environment / studio 26 / 26. Tool-list size 47131 measured = cap (unchanged).
- Not run: full suite, limits golden, other vitest files.
