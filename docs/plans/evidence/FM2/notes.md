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
- D: not started at this point.

## Cost (tester's kind of edit)
- Before: every change re-sent the form: 99-172 KB per round (cockpit tester, 7 rounds, 95 % of 812 KB).
- After: two face materials + one moved point by patch = 99 characters (`test/fm2-form.test.js` checks patch < 1/20 of
  the form). A repeated lamp / slat written once as a def: one `use` line per row.

## Files touched outside my own
src/model/form.js, build.js (facet tone on form faces), facettone.js (per-face tone), wearform.js (pre-classified kinds),
bpdecal.js (applyWear with n = null), surfaces.js (colour texture names), stamps.js (export subst), style.js
(form.wear, model_form.patch), modelops.js (turntable views), formops.js, docs.js (form section).
