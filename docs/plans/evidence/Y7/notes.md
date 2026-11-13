# Y7 marks, grime, set: running handover

Branch `wp/Y7-marks-set` from `next/3d` 211b057. Scratch and AGENT_ART_HOME under `C:\dev-overflow\claude-tmp\y7\`.
Stopped at the context limit after items 1, 2 and two parts of 3. Items 4, 5, 6, 7 and the rest of 3 are NOT started:
nothing of them is in the tree, so another package can take them whole.

## Status by item

1. edge_highlight bevel against a plain chamfer: DONE. Tests `test/y7-edge.test.js` (new, 2), and the two tests that
   wanted opposite things now both pass unchanged: `test/x6-weapon-scene.test.js` "item 8 ... bright rim" and
   `test/x13-chamfer.test.js`.
   - Root cause: the broad softbox clamped its radiance, not what the surface leaves. Fresnel then took a grazing dark
     chamfer to 217 of 255 in showroom, and nothing told a highlighted bevel from a plain one, so both sat at the same
     ceiling (221 against 217).
   - Fix, builder: `src/model/edgehl.js` tags the highlight faces, `flagEdgeHighlight` re-keys their groups onto a flagged
     material after the surface is applied, `src/materials.js` writes glTF material `extras.edge_highlight {amount}`.
     Each run of bevel faces fades over its two ends in two tone steps (`taper` 0.3 of the run, at most 6 bevel widths
     per end; where another bevel face carries on in the same direction there is no end). `taper:0` = one hard tone.
     Style pixel keeps the hard tone and no flag (bytes unchanged) unless `taper` is given.
   - Fix, shader: `packages/three/src/broadbox.js` caps the surface's whole output with the box (linear, before
     exposure): plain cap and highlight cap, per tone curve (`broadCaps(tone)`: aces 0.33 / 2.3, neutral 0.41 / 0.95),
     divided by the look's exposure. A flagged material moves from the plain cap to the highlight cap by
     (amount / 0.4) squared. The cap fades in over the box's soft edge. `ceiling: Infinity` = the box as it was.
   - Measured (sRGB luminance of 255; card, plain chamfer, highlighted bevel, ratio; run end outer / inner step):
     showroom 64, 170, 244, x1.43, 206 / 236. bay 70, 171, 244, x1.43, 206 / 236. hangar 72, 163, 237, x1.45,
     178 / 214. studio 88, 163, 237, x1.45, 181 / 215. dusk 45, 163, 235, x1.44, 177 / 213. Frame peak 244 at most
     (no clipped white; bloom thresholds are 3.0 or more, the highlight cap is 2.56 at most before exposure).
   - x13 after the change (plain chamfer : card, median): showroom 1.17-1.50, bay 1.06-1.07, hangar 1.05, dusk 1.52.
     Before: 1.3 to 2.2. The margin over the required 1.0 is small in bay and hangar: a look change there needs a
     re-run of x13.
   - Not covered: a sculpt mass's `edge_highlight` (form path, `src/model/formsculpt.js`) gets no flag and no taper.
   - Smoke: `edge-showroom.png` (bright rim, stepped fade at both ends), `edge-showroom-plain.png`,
     `edge-showroom-hard.png` (`taper:0`), `edge-hangar.png`.

2. Grime amounts: DONE. Test `test/y7-grime.test.js` (new, 3).
   - Root causes: (a) a styled grime (`grime:{amount, style}`) that was the ONLY wear key on a form mass drew nothing:
     `finishSurface` tested `Number(wear.grime) > 0` on an object (`src/model/formsurf.js`). This is the "cloud at
     0.5-0.7 is invisible" report. (b) The darkening was a fixed factor per style: cloud 0.2 x amount (faint), patchy
     0.55 x contrast up to 0.9 (near black), coverage fixed whatever the amount. (c) The reply took the style from the
     last material of the mass, not from what was drawn.
   - Fix: `src/model/wearform.js` solves the darkening per tile so its mean is the amount's target
     (`grimeTarget`: 0.25 -> 4.6 %, 0.5 -> 12 %, 0.75 -> 21 %, 1 -> 32 %, times contrast), caps every texel
     (0.35 + 0.4 x amount, plus 0.08), carries what the marks cannot under that cap as a soft film, spreads coverage
     with the amount (`grimeCoverage`), and darkens a pale base up to 1.55 x so it reads the same in the picture.
     `grime:{calibrate:false}` = the earlier curve. A plain number and `scatter:false` are untouched.
   - Presets: `grime:{preset:"used"|"worn"|"filthy"}` = cloud grime that gathers in creases + edges + cavity + scuffs
     (a field given beside it wins). `preset:"clean"` zeroes grime, wear, edges, cavity, scuffs, streaks, dust, flank.
   - Reply: `wear_drawn` reads the style from the textures drawn: "grime cloud 0.5 on 6 faces (mean darkening 12 %,
     covers 57 %)"; two styles on one mass are both named.
   - Measured, rendered top view in studio, mean darkening / coverage (share darker than 4 %) at 0.25, 0.5, 0.75:
     grey #808080: cloud 5.7 / 48 %, 11.7 / 59 %, 20.0 / 68 %. speckle 6.4 / 57, 10.4 / 67, 15.7 / 71. patchy 7.2 / 31,
     15.3 / 44, 26.1 / 52. streak 5.3 / 43, 10.3 / 54, 17.1 / 58.
     white #f2f2f2: cloud 2.4 / 20, 11.3 / 43, 21.3 / 57. speckle 2.0 / 15, 7.1 / 41, 15.0 / 52. patchy 5.2 / 27,
     17.4 / 41, 27.6 / 50. streak 1.9 / 19, 9.4 / 36, 17.8 / 43.
     Darkest pixel 70 % at most (was near black). Block variation (6 x 6 blocks, sd / mean) 0.35 to 1.13 everywhere.
     The old cloud curve at 0.6 (calibrate:false): 5.0 %. Presets used / worn / filthy: 4.2 / 7.5 / 11.9 %.
     clean = byte-identical picture to the bare material.
   - Honest read of the sheet: the three amounts read as light, medium, heavy and no tile repeats. Heavy cloud still
     has blobs at 70 % darkening that read close to black on mid-grey. Speckle and streak carry half or more of their
     soiling as a soft film, so at a distance they read as cloud with a few dots or runs. White at 0.25 is faint
     (2 %): the tone curve flattens near white.
   - Also fixed: the scattered cloud field scaled y to stretch the smudges, which broke its wrap: a straight seam
     ran across a face (`src/model/grimescatter.js`, now fewer cells along y).
   - Test adapted (one line, what it guards is kept): `test/x9-grime.test.js` compared a styled cloud of amount 1 with
     the plain number 1; the styled cloud is calibrated now, so that line names `calibrate:false`.
   - Smoke: `grime-amounts-grey.png` (rows cloud, speckle, patchy, streak; columns 0.25, 0.5, 0.75),
     `grime-presets.png` (used, worn, filthy).

3. Marks and decals: PARTLY. Test `test/y7-marks.test.js` (new, 2).
   - Done: text on a cloth under `mark_style:"stepped"` drew hollow boxes. Root cause: a cell-font text is already
     cells of h / 7; `marksToShapes` sampled those cells again on the cloth's grid (2 of 4 sub-samples), so strokes
     thinner than a host cell vanished or doubled. Now a cell-font text at a right angle keeps its own cells, a turned
     one steps at h / 14, a vector font at h / 10 (stencil h / 20). Smoke: `cloth-text-stepped.png`.
   - Done: a barcode box given with its corners the other way round is the same box (`src/model/badges.js`); on
     next/3d it was refused with an error that did not say why; a box with no size now says the fix.
   - NOT done: decal resolution following size, the rotated-mark clip warning, `text_along:"sides"`, anti-aliased
     vector fill, marks on a set cloth, decals clipped to their face.

4. Cloth (tone, fold, facet from a raised camera, rough): NOT started. Seen while testing item 3: a red cloth with
   `facet:0.1` under studio from a raised camera is one flat colour (`cloth-text-stepped.png`).
5. Set (hangar yaw, light strip spill, strip on a ridge, fixture shadow:false): NOT started.
6. Model-only neutral presentation: NOT started.
7. Floor reflection, glint sprite: NOT started.

## Defaults changed (old behaviour in brackets)

- A styled grime `{amount, style}` follows the calibrated curve (`grime:{calibrate:false}`).
- A styled grime alone on a form mass is now drawn (it drew nothing: a defect, no option).
- edge_highlight in style smooth fades at the ends of each run (`edge_highlight:{amount, taper:0}`).
- The broad softbox: a plain dark chamfer is lower (about 1.05-1.5 x a mid-grey card, was 1.3-2.2 x); an
  edge_highlight bevel is higher (`applyBroadSoftbox(.., {ceiling: Infinity})` in a game; no preview option).
- `wear_drawn` grime text carries the style drawn and its measured numbers.
- Text marks under `style:"stepped"` step at their own cell size (was the host's cell).
