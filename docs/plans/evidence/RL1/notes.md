# RL1: render look (surface and light) (branch wp/RL1-render-look)

## Handover (running; newest first)
State: A, B, C, D, E committed; F (runtime parity) done through the new `/stage` subpath and the glb extras; help
section `render-look` and the route surface steps written. Validation: see the table at the end.

| Item | What | Where | Test |
|---|---|---|---|
| A | looks `showroom`, `bay` (ACES, exposure < 1, side key, weak fill, `softbox.panels`); preview `light` (named directional / point / spot lights, shadows, range falloff); model `facet_tone` (per-facet value in COLOR_0, rig nodes too) | packages/three/src/{envpresets,environment,stage,stagepresets}.js, src/model/facettone.js, src/model/build.js, src/modelops.js | rl1-look: looks, light rig, facet_tone, browser bay |
| B | library: satin_white, dark_anodised, gunmetal, gold_metal, chrome, matte_polymer, tinted_glass (transmission + tint + clear coat), screen (glyph graphic + clear coat), lamp; v2 fields pass through roles; build_layers replies `materials:{role: summary}` | src/model/matlib.js, src/model/blueprint.js, src/blueprintops.js | rl1-look: material library |
| C | wear keys grime / scuffs / dust / flank / scale (m) as world-aligned tiling colour + roughness + metalness textures, masks by form; linework `contrast` | src/model/wearform.js, src/model/blueprint.js | rl1-look: wear (>= 2 levels mean change at ~50 px/m; amount 0 = byte-identical), panel lines |
| D | preview `set`: hangar_floor (panels, seams, markings from a small description, contact pool), studio (seamless cove, gradient, `shadow:false`), pad, void; never in bounds, pixels or compare | packages/three/src/stage.js, web/preview/page.js, src/preview3/stage.js | rl1-look: sets, browser bay; packages/three/test/stage.test.js |
| E | preview `match:"<png>"`: backdrop, exposure, contrast, key direction (image gradients), highlight colour + kelvin, bloom -> env settings; before / after histogram (EMD) and 3 x 3 region distance; image reference / before / after | src/preview3/lookmatch.js, src/modelops.js | rl1-look: look match (pure + browser) |
| F | `stagePresentation(asset.extras.presentation, {scene, renderer, models, camera})`, `createSet`, `createLightRig` in `@rusticstack/agent-art-three/stage`; model `presentation {look, env, set, light}` = preview default + glb asset.extras.presentation | packages/three/src/stage.js, src/modelops.js | rl1-look: presentation; stage.test.js |

Fixed on the way (small edits outside the obvious area): the software env fallback threw "fog.density must be above 0"
for every look (src/preview3/env.js); `facet_tone` / `presentation` added to MODEL_KEYS.

Gaps (not done or partial):
- E: the key direction comes from image gradients only (no camera fit is used; FM1 owns the fitted camera). On the
  smoke it moved the region distance 56.7 -> 10.4 and the histogram distance 0.131 -> 0.033, but the key azimuth was
  still off (the reference's dark end cap stayed lit). PNG only.
- C: edge wear stays the W3d "lighter chamfer" variant: on white paint it barely shows (lighter than white is white).
  Scuffs are small at 0.5 and hard to see at 50 px/m. No per-face gradient inside a flank face (whole face takes it).
- B: tinted_glass is real transmission (three's transmission pass): costlier than alpha; the frame is geometry the
  author draws. screen uses the hologram shader's glyph content, not an authored graphic.
- A: facet_tone is subtle by design (0.15 = about 2 levels mean change); bake_ao vertex mode overwrites it (bake.js
  sets g.ao); not merged.
- The look's floor drops direct specular entirely (a low rim light made half the floor glow blue); reflections of the
  softbox panels stay (envMapIntensity 0.45).

## Validation (after the last code commit; next/3d had no new commits, so no merge was needed)
- Full node suite (every test file except test/limits.test.js, concurrency 2): 1298 tests, 1297 pass, 0 fail, 1 skipped.
- Limits golden by name: pass. test/rl1-look.test.js: 15 tests (3 need the browser; they ran).
- vitest: 91 files, 992 tests pass. check:ui ok (types/ up to date). build:ui + check:build ok: preview bundle
  966.9 / 972.8 kB raw (was 942.3: the /stage chunk), lazy viewers 54.5 / 55 kB (unchanged; nothing added there).
- Tool list: unchanged, the quality cap stays `size <= 47060` (all new detail is in help text).

## Smoke renders (looked at, scratch first; sheets committed here)
- `looks-before-after.png`: neutral probe (nine-sided pod, bevelled plate, fin). hangar (before): near-white top facets
  with almost the same value on a navy backdrop. showroom: top facets step white -> light grey -> blue grey, no clipped
  white, a soft grey cove with a contact shadow. bay: a dark neutral panelled floor with seams, yellow pad lines and a
  hazard stripe, soft shadow; the hull facets step in value. Still far from the targets' richness (no grime on this
  probe, no reflections of a real hangar).
- `materials.png`: one slab per library material under showroom: gold reads gold, chrome shows sharp panel
  highlights, dark anodised and gunmetal separate from painted grey, the screen shows its glyph graphic, the lamp
  blooms (a large disc, so a large glow); tinted glass reads as a dark reflective pane.
- `wear.png`: the same block clean (back) and with grime 0.6, dust 0.5, flank 0.6, scuffs 0.5 (front): soft
  downward smudges on the faces, a darker grimy lower chamfer, visible at this distance. Value noise shows a faint
  lattice up close.
- `look-match.png`: reference (warm key from the right, brighter, lighter backdrop) | before (showroom) | after: the
  backdrop and exposure match; the key direction only partly.
