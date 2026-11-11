# E6 evidence: sky, light and air

Built with `node docs/plans/evidence/E6/run.mjs <fresh AGENT_ART_HOME>`: the E1 plaza (spike SE components plus
`E1/defs/scene.json`) and the E1 landing platform, through the agent-art CLI, then previews. Replies in `replies.txt`.
Renderer: the three.js headless preview on the hardware GPU (`three (GPU)`), 384 px tiles.

| Sheet | What it is |
| --- | --- |
| `sheets/plaza_before.png` | Today's best three.js place preview: exterior_day rig, the E1 dusk sky gradient composited behind, eye 1, eye 2, aerial. |
| `sheets/plaza_after_times.png` | The same three views with `env:"times"`: a row per view, columns noon, golden hour, pink dusk, night. One call. |
| `sheets/plaza_after_pink_dusk_eye.png`, `..._aerial.png` | `env:"pink_dusk"` at 768 px. |
| `sheets/plaza_software_pink_dusk.png` | `renderer:"software", env:"pink_dusk"`: the software preview's nearest mood (sky, haze as fog, sun as key light). |
| `sheets/landing_before.png`, `sheets/landing_after_times.png` | The landing platform, eye and aerial, before and at the four times. |

## What the sheets show, honestly

- **Before** reads as a flat tech render: a sky painted behind the frame, one neutral key light, no haze, no clouds, a
  hard edge where the deck meets an empty sky, distant platforms as sharp as near ones.
- **After** reads much closer to a shipped stylised game. A real sky with drifting clouds and a sun glow, a cloud sea
  under the platforms that the aerial view floats over, distance haze that tints toward the horizon, sun shadows
  (the canopy's shadow at noon, long soft streaks at golden hour and dusk), warm and cool fill per time of day, and
  at night the lamps, the tower band, the sign rail and the pool edge glow and bloom while the rest goes blue. The
  pink-dusk eye shot is the closest to the reference mood (a garden plaza above a cloud sea at dusk).
- Weak points that remain:
  - Dusk and golden hour flatten white surfaces into one pastel tone; the aerial at pink dusk is almost monochrome
    pink. The haze, the fill and the IBL all lean the same colour, and with the light kept at 15 degrees the deck gets
    little direct sun. Good for mood, weaker for reading forms from far away.
  - Noon whites are close to clipping on the deck.
  - No reflections: the pool is an opaque cyan slab at every hour; glass shows only the sky's IBL.
  - No ambient occlusion beyond the PostFX's screen-space GTAO; contact shadows under benches and planters are faint.
  - The cloud sea is a 2D noise layer: it reads as clouds from above at a distance, flat up close; the sky clouds are
    a projected layer, not volumes (X2 owns volumetric clouds).
  - The landing platform at night has no emissive materials (its lamp heads are plain colour), so nothing carries the
    night scene: it is a dark blue platform. Night needs emissive parts in the asset; the environment boosts them, it
    does not invent them.
  - The software fallback keeps only the sky gradient, fog and light colour: no shadows, clouds, sea or bloom (its note says so).

## Numbers

- Preview time per call (GPU, one-shot CLI, browser start included, from `replies.txt`): plaza before 2.9 s, the 12-tile four-times sheet 3.5 s, one 768 px view 2.8-3.2 s (96k triangles); landing four-times sheet 2.2 s; software fallback 1.6 s.
- Frame cost, `browser-tests.mjs --only envPerf --perf` (100k-triangle test place, 1280 x 720): see the package README,
  "Environment". RX 9070 XT: 1.2 ms baseline, 1.2 / 1.8 / 1.3 ms low / medium / high. SwiftShader: 76-81 ms baseline,
  77-84 / 134 / 144-156 ms.
