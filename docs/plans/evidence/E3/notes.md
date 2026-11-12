# E3 ground and water: evidence

Driver: `node docs/plans/evidence/E3/run.mjs <fresh AGENT_ART_HOME>` (every call goes through the CLI; replies in
`replies.txt`, sheets in `sheets/`, definitions in `defs/`). Three.js renderer, figure on, `env:"noon"` and
`env:"pink_dusk"`, eye-level (1.7 m) and aerial views, plus a close-up sheet per place.

| place | calls | triangles | materials | walk_check | critique (class structure) |
|---|---|---|---|---|---|
| `terrace` (the help example) | 4 (create, noon, dusk, close-ups) | 9920 | 16 | ok, 0 problems | 100 pass |
| `terrace_before` (box slab water, box deck, box planters) | 3 | 6140 | 10 | not ok, 18 problems | 50 fail |
| `fountain_court` (our own place) | 4 | 17794 | 17 | ok, 0 problems | 100 pass |
| `fountain_court_before` (cylinder basin, box rill, arc platforms as beds) | 3 | 12550 | 11 | not ok, 12 problems | 27 fail |

The "before" places are the same briefs built with the parts that existed before E3: an opaque cyan box or cylinder
for the water, a flat box for the deck, boxes for the planters. They fail the critique on floating parts, hidden
overlaps and razor-sharp edges; the new parts do not.

Sheets: `terrace_noon.png`, `terrace_dusk.png`, `terrace_close.png`, `terrace_before_noon.png`,
`terrace_before_dusk.png`, `fountain_court_noon.png`, `fountain_court_dusk.png`, `fountain_court_close.png`,
`fountain_court_before_noon.png`, `fountain_court_before_dusk.png`.

## What reads as designed (looked at with the image reader)

- The pool: a wall with a rounded rim, water a hand below the rim, a gradient from the pale shore to a deeper blue,
  ripples and a sky tint from `applyWater`. From above it reads as water in a basin, not a blue slab. At dusk it
  carries the pink of the sky.
- Planter beds: a white kerb, dark soil, a wood bench seat along the outside; the shrubs stand on the soil, they do
  not float. The arc beds of the court follow the platform's curve.
- The deck: border board, planks with chamfered edges in two rows of tone, and its own shadow; it reads as a patio.
- Paving: the grid joints, the border band that follows the rounded rectangle, the accent line and the bands. In the
  aerial views the border and the bands are what make the deck read as paved from far away; the 3 cm joints are only
  visible at eye level and in the close-ups. The fan paving of the court (radial joints and two rings) reads as a
  plaza.
- The tiered fountain with the rill: three bowls, a water disc in each, thin jets; the rill's end wall reads as a pipe
  from the basin.

## What does not read as well

- The paving is an overlay on the platform: the platform's own pale grey stays the field, so the big deck is still
  pale. Joints, bands and the accent line add structure, not colour or value. A tinted field needs `slab:true`.
- The fountain jets are thin spikes (flat quads in a water material): fine at a distance, a little like a crown
  close up. A real fountain would want a particle or shader layer in the engine.
- The arc deck (dais) has ragged ends: the boards are cut to the curve and small triangular gaps show between the
  border board and the cut ends. The rectangular patio shows one tiny dark notch where two board ends meet at a
  corner.
- The deck planks differ in tone row by row only in the unstyled default; a styled project gets one plank colour
  (the style asks for one material per role).
- At the default pitch a 26 m round plaza has only 14 radial joints (pitch widened from 1.5 m to stay inside the
  2400 triangle budget, as `body.pitch_m` reports); the example sets `pitch:4` to say so up front.
- The fountain water in the bowls and the basin are two materials (`water_*` with depth, `water_*_flat` without):
  the flat one has no `_WATER` attribute, so `applyWater` gives it ripples but no depth colour.

## Notes for other work packages

- The E4 plants `flower_bed` and `hedge` fail `sharp_edges` (88 %, 87 % of their hard-edge length) and `floating`
  at class structure: the terrace uses shrubs and a tree, which pass. Shrubs can float up to 4 cm above a soil top
  depending on the seed (the courts' shrubs stand 4 cm in the soil).
- The E2 platform's default accent (a lip line) alone covers 19.5 % of a platform in `corporate_orbital` (limit
  10 %): the styled test asks for `accent:"@base"` on the platform.
- A small-detail count (style check `noise`) counts every connected shell: planks are shells, so a deck with
  `board_len:0` and a wide plank costs fewer than the default staggered boards.

## Fix round: the large ring plaza (run_plaza.mjs, sheets/plaza_*.png)

A 44 m disc (concentric paving with a border and two bands, a central two-tier fountain with a rill, two curved beds
with benches, 7 trees and shrubs on each, a raised deck dais). 31,988 triangles (paving 12,504 of a 26,672 budget).
Each sheet: eye level, close, aerial (a free camera 110 m up), 50 m, and the dais at eye level; unstyled and in
clean_frontier and corporate_orbital, at noon and pink_dusk. Every sheet was viewed.

What reads: from 50 m and from the aerial the plaza is a designed surface in all three looks: alternating tone rings,
a border, two bands, joints at every ring, the beds with their benches, the fountain and its rill, the dais as warm
wood (dark wood in clean_frontier). corporate_orbital is no longer all white: the bands are the trim blue and the
rings alternate two cool greys. The default tone step is now 9 % (it was 5 %, too faint to carry a 44 m field).

What does not:
- At eye level the field in front of the camera is two flat tones with a thin joint line: a 2 m wide ring is
  simply a pale floor from 1.7 m. The band is the only thing that reads there. A real plaza would carry furniture
  and planting across the floor (see the E8 critique below).
- At pink_dusk the sky and the haze flatten the pale field; the rings read at 50 m but only just at eye level.
- The aerial free camera has a near plane of 0.1 m, so its depth buffer is coarse at 110 m: the dais boards are
  partly covered by the paving strips there (the polygon offset pulls them forward). The named `aerial` shot (near
  1 m) is clean (checked with go-style `shots:["aerial"]`). The runtime offset is now units only (factor 0,
  units -2 per level), which removed the same smear at 50 m; anything lying only a few centimetres above a strip
  can still be covered beyond ~100 m with a coarse depth buffer: the dais stands 15 cm up for that reason
  (documented in packages/three/README.md).
- The first dais (flush, 1.2 cm plate) vanished into the paving at 110 m: a deck laid straight on paving needs
  `slab_t` ~0.15 for far views.

E8 scene critique (art_asset critique) on the three plazas: score 46 (unstyled) / 45 / 45, verdict fail. Verbatim:
"a bare test deck, not a place yet: 93% of 1499 m2 is more than 1.5 m from anything (paths and open areas do not
count as dressed)"; "nothing at human scale: no seating, plants, lights or props. This is architecture or a test
deck, not a place yet"; "no focal point in 3 eye shots"; "flat: one level and every object in 2 height bands".
Measures: used 0.07, solid 0, vegetation 0, lights 0, dressing 0. The paving counts as floor (walk_m2 1292, nothing
blocked, the pools and beds are NOT counted as clutter), but the benches, trees, shrubs, fountain and beds are parts
of the one model, and the scene critique only classifies placed objects (scene add and scatter of other models), so the
whole model reads as one root structure and nothing in it is dressing. This is E8's reading of a single-model
plaza, not something a ground part can tag its way out of; a plaza built as a scene (benches, trees, kiosks placed
or scattered from their own models on the paving) is what it scores. Not changed.
