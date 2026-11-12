# RL1: render look (surface and light) (branch wp/RL1-render-look)

## Handover (running; newest first)
- A + D (first part) committed: looks `showroom` and `bay` (envpresets.js; ACES, exposure below 1, weak fill, side key,
  `softbox.panels`), preview `light` (named lights) and `set` (hangar_floor, studio, pad, void), the look's default stage
  (LOOK_STAGES), model `facet_tone` (vertex colour on flat facets), model `presentation` (preview default + glb
  asset.extras.presentation). Runtime: `@rusticstack/agent-art-three/stage` (createSet, createLightRig,
  stagePresentation) and `/stagepresets` (pure; byte-identical copy in src/preview3/stagepresets.js).
- Files: packages/three/src/{stage,stagepresets,envpresets,environment}.js, src/preview3/{stage,stagepresets,envpresets,
  model,env,page}.js, web/preview/page.js, src/model/{facettone,build,style}.js, src/modelops.js. Tests:
  test/rl1-look.test.js, packages/three/test/stage.test.js.
- Fixed on the way: the software env fallback threw "fog.density must be above 0" for every look (a look has no haze).
- The floor of a set keeps 8 % of direct specular (a low rim light behind the model made half the floor glow blue).

## Smoke renders (looked at once, scratch only)
- Neutral probe (nine-sided pod, bevelled plate, fin) under `hangar` (before): near-white top facets with almost the same
  value, dark navy backdrop. Under `showroom`: top facets step white -> light grey -> blue grey, no clipped white, soft
  dark gradient cove backdrop, contact shadow. Under `bay`: dark panelled floor with seams, a yellow pad box, red line and
  hazard stripe, soft shadow; the hull facets step in value. facet_tone 0.15: mean change 2 levels on 48k pixels (subtle
  on purpose; 0.3 is the cap).
