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
