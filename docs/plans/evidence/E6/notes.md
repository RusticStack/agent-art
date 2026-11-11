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
| `sheets/plaza_flyover.png` | Review 1: the plaza from 200 m and 600 m away (noon, golden hour, pink dusk), the camera-following shadow. |

The sheets were re-rendered after the review fixes (far-camera shadows, the smooth day cycle, the cooler dusk palettes),
on the merge with next/3d 2ff9b48.

## What the sheets show, honestly

- **Before** reads as a flat tech render: a sky painted behind the frame, one neutral key light, no haze, no clouds, a
  hard edge where the deck meets an empty sky, distant platforms as sharp as near ones.
- **After** reads much closer to a shipped stylised game. A real sky with drifting clouds and a sun glow, a cloud sea
  under the platforms that the aerial view floats over, distance haze that tints toward the horizon, sun shadows
  (the canopy's shadow at noon, long soft streaks at golden hour and dusk), warm and cool fill per time of day, and
  at night the lamps, the tower band, the sign rail and the pool edge glow and bloom while the rest goes blue. The
  pink-dusk eye shot is the closest to the reference mood (a garden plaza above a cloud sea at dusk).
- Weak points that remain:
  - Dusk and golden hour were a one-hue wash in the first pass. After the review the fill is cooler (lavender sky
    fill against the warm sun), the haze is cooler than the horizon, and the cloud sea is darker and cooler: the eye
    shots now separate lit faces (warm) from shade (violet), and the deck boards keep their colour. The aerial and the
    flyovers are still mostly one hue at dusk, because the cloud sea fills the frame and the haze is meant to tint
    the distance; the place itself reads.
  - Flyovers: at 200 m the plaza keeps its sun shading and the canopy and tower shadows (the following shadow is
    128 m half-size there, texel 0.125 m); at 600 m the place is about 100 px across and the shadow is 150 m half-size
    (texel 0.146 m), present but too small to judge by eye. The probe below gives the numbers.
  - Noon whites are bright on the deck (sun 2.3, exposure 0.9 after the review; not clipping in these tiles).
  - No reflections: the pool is an opaque cyan slab at every hour; glass shows only the sky's IBL.
  - No ambient occlusion beyond the PostFX's screen-space GTAO; contact shadows under benches and planters are faint.
  - The cloud sea is a 2D noise layer: it reads as clouds from above at a distance, flat up close; the sky clouds are
    a projected layer, not volumes (X2 owns volumetric clouds).
  - The landing platform at night has no emissive materials (its lamp heads are plain colour), so nothing carries the
    night scene: it is a dark blue platform. Night needs emissive parts in the asset; the environment boosts them, it
    does not invent them. Since the review the reply says so (`env night: nothing in this place is emissive ...`,
    see `replies.txt`); the plaza, which has emissive lamps, gets no such note.
  - The software fallback keeps only the sky gradient, fog and light colour: no shadows, clouds, sea or bloom (its note says so).

## Numbers

- Preview time per call (GPU, one-shot CLI, browser start included), first pass on a quiet machine: plaza before 2.9 s, the 12-tile four-times sheet 3.5 s, one 768 px view 2.8-3.2 s (96k triangles); landing four-times sheet 2.2 s; software fallback 1.6 s.
  The re-render after the review ran with the CPU at 99 % (16 other node processes): the reply `ms` were plaza before
  4.5 s, four-times 8.2 s, 768 px views 5.0 s, flyover 5.4 s, landing 1.8 / 2.7 s, software 4.0 s. The software path
  (no environment work) slowed by the same factor, so these are load, not a regression; the first-pass numbers stand.
- Following-shadow probe (the reviewer's `shadowfollow.mjs` on this tree, noon): every camera has the ground at the
  look point inside the shadow depth range. Eye 1.7 m, game camera 30 m, E1 aerial: half 57 m, texel 0.056 m.
  200 m and 400 m flyovers, 5 km overview: half 150 m, texel 0.146 m. Evidence flyovers: 200 m half 128 m, 600 m half
  150 m. Before the fix (41ea133, same probe): NO SHADOW for the 200 m-up, 400 m, 5 km and 600 m cameras (the shadow
  box sat at the camera, 220 m deep). The cost: near cameras now get half 57 m (1.5x steps) instead of 45 m, texel
  0.056 m instead of 0.044 m.
- Frame cost, `browser-tests.mjs --only envPerf --perf` (100k-triangle test place, 1280 x 720): see the package README,
  "Environment". RX 9070 XT: 1.2 ms baseline, 1.2 / 1.8 / 1.3 ms low / medium / high. SwiftShader: 76-81 ms baseline,
  77-84 / 134 / 144-156 ms.
