# X3: round-two tester items X2 left open

## Handover
Branch `wp/X3-round2-remaining` from `next/3d` (3f2ff2e). Tests: `test/x3-round2.test.js` (made-up blocks and plates;
the browser tests skip only when no Chromium is installed).

Done:
- 1 Light estimate (`src/preview3/lightest.js`): with a fitted camera view, `preview {match}` reads the key light from
  the model's cast shadow on a ground plane (`ground:<y m>` or `true`; a set implies it) and from facet shading fitted
  per material (lum = a_m + b_m max(0, n.L)); combined with a confidence. Reply `look_match.light_estimate`:
  direction, confidence, from, key_fill, shadow_softness, kelvin, colour, material roughness suggestion from highlight
  streaks on top faces, `not_estimated` with reasons. The look's rim is lowered when the reference's key dominates
  (key / fill >= 3) and shadow softness is mapped to env.shadow. Tests: a small ray tracer renders a neutral scene;
  shadow and shading each recover 6 light positions (at least 5 within 15 deg, all within 20); the real preview path
  recovers 5 of 5 rendered key lights within 15 deg. Not done: a separate neutral-probe render (albedo is handled by
  fitting each material on its own instead).
- 2 `look_match.silhouette` (`src/preview3/photocompare.js`): scores inside the model's silhouette through the fitted
  camera: tone per region (4 x 3 cells), edges inside the silhouette (precision / recall / f1), placement (outline on
  the reference's edges, best shift px), worst regions as boxes in reference pixels around the pixels that differ.
- 3 Stored presentation: the tester's failing call named `look:"bay"` (call 37 was 13 characters longer than the
  working one: `"look":"bay",`), and any named look skipped the whole stored presentation. Now the stored keys fill
  what the call leaves out when the call names no look or the stored look; another look or the call's own env skips
  it; the reply's `presentation` line says which keys were used (`src/preview3/stage.js presentationUse`).
- 4 Point-light glow: no sprite existed; the blob was bloom from a hot spot (25 cd at 0.2 m). Rig point / spot
  lights are capped so the nearest model surface gets at most 3 (reply `light_capped`; `peak:false` keeps the old
  intensity); `bulb:true` draws a small glowing bulb. Evidence: `before-point-light-glow.png` (orange halo in the air
  above the slab) and `after-hangar-walls-capped-light.png` (same light, no halo).
- 5 Hangar set: `walls:true | {sides, distance, height, color, fixtures}` (panelled walls, pillars, top beam, dim
  strip fixtures; part of the set group, never the model's pixels), `seams` contrast, markings `pad` (filled, outline
  in color2), `hazard`, `text` (expanded on the Node side into stroke lines; a game's createSet skips text).
- 9 Look match framing: not reproducible. Reference, before and after panels put two marker cubes at the pixel the
  camera projects to (within 6 px) at 1568 x 875. The tester's own clean previews (final.png) show the same mismatch
  against the target, so the difference is in the model (hazard band wider than the target's), not the framing.

Not done: 6 staged recess defaults, 7 material count merge / cap, 8 stepped decal style, sagging cable, cloth sheet.

Budgets: preview bundle 972.3 of 972.8 kB raw (stage chunk +5.3 kB for walls, pad markings, bulb, hot-spot cap);
lazy viewers 54.5 of 55 kB (unchanged). Tool list unchanged (no schema change).
