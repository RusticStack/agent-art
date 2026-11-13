# FM2 form surface, cost, solids: handover (running)

Branch `wp/FM2-form-surface` (from `next/3d`). Tests: `test/fm2-form.test.js` (A, B, C, ship items), `test/fm2-text.test.js` (D, E when done).

## State
- A done: `src/model/formsurf.js`. Form faces / masses resolve materials like blueprint parts (roles, library names,
  `{lib, ..}`, inline objects, #hex): glass / transmission, emissive (screen, lamp), PBR v2, painted-metal wear and
  form-following wear (edges / cavity / streaks / grime / scuffs / dust / flank) classified on the whole mass, per-mass
  `wear` / `emissive` / `facet_tone`, per-face `facet_tone` / `wear`, `face_set` for generated faces. Reply per mass:
  `surface` (what was applied) and `surface_warnings` (unknown material, part colour override). Generator material on
  strip / loft / fan / grid is honoured (it already was in the builder; the test now pins it). Model materials named by a
  colour texture (`color__c4782c`) apply (src/model/surfaces.js matches the texture name).
- B done: `patch` (points / masses / faces / add_faces / defs by id, null removes, `changed` + `sent_chars` in the reply),
  case-insensitive mass ids (`ids_lowered`), `defs` + `use` with at / rotate / scale / mirror / params / material / repeat
  (line, to-point, grid) in `src/model/formgen.js`, points relative to an anchor `{from, by}`. merge masses match ids
  case-insensitively. Help says merge / patch sit beside form, not inside it (SMG report).
- C done: `box`, `prism`, `wedge`, `tub` (rim + floor or depth, wall; real inner walls and lip), `close:true`, `thicken`
  (alias of thickness); facade check in every form reply (open masses, single panels, back-face share per standard view,
  warning over 15 %); `preview {views:"turntable"}` (8 angles, `turntable:n`). Not done: `shell_of` as a primitive
  (detail shell covers offset panels).
- Ship report items: (1) `facet:{size, vary, bump, seed, faces, levels}` designed faceting, ridges and outline exact,
  deterministic; ridge by a drawn polyline: only the existing split / add_ridge edits (not a polyline in a view).
  (2) generator material: pinned by a test (it works on next/3d; the tester's strip likely had its material
  replaced elsewhere). (3) `detail:[{trench:[faces], d, w, rails}]`. (4) `canopy:{tint, frame:{ridges, w}}`.
- E partly: `holo:{color}` (glow tubes + faint faces), canopy preset. Smoke: `smoke-turntable-ACE.png` (tub with grime,
  console with screen face, red lamp, wire holo sphere, amber glass canopy framed on two ridges only; six angles).
- D done: `src/model/formdecal.js`. Block font (5 x 7 cells, A-Z 0-9 - . / : ! + # space) drawn as bold filled runs,
  `font:"stencil"` with bridges in bowl glyphs, weight and size control; every glyph checked cell by cell against the
  table (`test/fm2-text.test.js`). Glyph stamps `icon: warning | arrow | chevrons | kills | barcode` (inside their box,
  seeded). bp_decal `read_from` + `up` (u to the reader's right, v up; tested on six directions and three tilted
  faces), `screen:{bg, items:[bars, grid, text, gauge, line, icon]}` rendered to a glowing texture. Form `decals:[{face,
  text | shapes | screen, size, offset, up, mirror}]` on face ids, the mirror twin gets its own readable copy. Blueprint
  decal paths take `font`. Smoke: `smoke-decals-D.png` (stencil name, kill marks, barcode, whole warning triangle, a
  glowing screen with grid / bars / text / gauge, block "SAFE STEP"; all read correctly from outside).
- E partly: hologram and canopy presets (above); no separate bloom control (the preview's emissive bloom applies).
  Canopy interior shows through the transmission (smoke sheet); no reflection probe of a hangar.

## Gaps (next round)
- A ridge added by a drawn polyline in a view or on the reference image (ship ask 1, second half): only split /
  add_ridge edits by point ids.
- `shell_of` primitive; hologram bloom control; canopy reflection of a set (hangar) beyond the env.
- Form-face skin detail other than decals (layer paths, slats, vents, glazing) addressed by face id: decals and the
  existing face detail (recess / plate / frame / trench) only.
- Wear on a face set that spans two materials classifies cavities on the whole mass, but each material keeps its own
  wear keys.

## Validation (2026-11-13)
- Full suite (121 files, every one but test/limits.test.js): 1381 tests, 1380 pass, 0 fail, 1 skipped. fm2-form 6, fm2-text 5; FM1 + related files (29 files, 199 tests) pass; style, tokens, quality, llms pass; limits
  golden by name pass; build:ui ok. web/ and packages/three untouched (no vitest / check:build needed).
- Tool list cap unchanged: 47131 (mcp.js not touched).

## Cost (tester's kind of edit)
- Before: every change re-sent the form: 99-172 KB per round (cockpit tester, 7 rounds, 95 % of 812 KB).
- After: two face materials + one moved point by patch = 99 characters (`test/fm2-form.test.js` checks patch < 1/20 of
  the form). A repeated lamp / slat written once as a def: one `use` line per row.

## Files touched outside my own
src/model/form.js, build.js (facet tone on form faces), facettone.js (per-face tone), wearform.js (pre-classified kinds),
bpdecal.js (applyWear with n = null), surfaces.js (colour texture names), stamps.js (export subst), style.js
(form.wear, model_form.patch), modelops.js (turntable views), formops.js, docs.js (form section).
