# E5 set dressing: evidence notes

Reproduce: `node docs/plans/evidence/E5/run.mjs <fresh AGENT_ART_HOME> all` (families, places, sweep). Replies are in
`replies.txt`, numbers in `results.json`, images in `sheets/`.

## Families (11 archetypes)

| archetype | dress kind | types | sweep (12 seeds x 4 languages x 5 styles) | least language distance |
|---|---|---|---|---|
| bench | seating | straight, curved, backless, planter_end, lounge, seat_wall | 240, 0 failures | 0.027 |
| street_lamp | light | single_arm, double_arm, arc, post_top, catenary | 240, 0 | 0.036 |
| path_light | light | bollard, mushroom, uplight, wall, strip | 240, 0 | 0.088 |
| wayfinding | sign | totem, hanging, plaque, blade, board | 240, 0 | 0.024 |
| kiosk | kiosk | info, vending, shop_front, terminal | 240, 0 | 0.012 |
| barrier | barrier | bollard, planter, queue_rail, glass_infill | 240, 0 | 0.020 |
| utility | utility | bin, recycling, service_post, vent, hatch | 240, 0 | 0.028 |
| shelter | shelter | canopy, pergola, parasol | 240, 0 | 0.032 |
| decor | decor | sculpture, banner_mast, flag, data_pillar | 240, 0 | 0.059 |
| pad_kit | landing | pad_light, marking, crate, cart, chocks, pad_barrier | 240, 0 | 0.013 |
| hologram | hologram | panel, ad_column, projector, ticker, waypoint | 240, 0 | 0.031 |

"5 styles" is no project plus the four G1 presets. Every design passes the critique at the prop class and the style
check: 2,640 designs, zero failures. Sheets: `sheets/<id>-languages.png` and `sheets/<id>-presets.png`.

What a design carries for the place critique and F2: the model `class` is `prop` (budgets, bevels), and
`model.archetype` records `{id, dress, tag}`. `dress` is the kind in the table. `tag` is a word the place critique
reads as its scale class before any name (lamp, bollard, bench, sign, kiosk, planter, bin, shelter, crate), chosen only
where the type always sits in that class's size range. Other types get their own word (path_light, vending_unit,
hologram, ...) and count by size and glow. Emissive parts use the emissive role; lamps also carry a `light` part.
Hologram parts carry `extras.hologram` on their glTF material.

Checked: the dressed E3 plaza scores 77 with its own model names and 77 again with every piece model copied under a
meaningless name (zz_m0..), so the tag, not the name, carries the class.

Scene against one model (the same E3 plaza and the same dressing groups): as a scene with the plaza as its ground
model it scores 53 bare and 77 dressed; as one model (the plaza's own parts are the place's root parts) it scores 86
bare and 100 dressed. The dressing adds a similar amount both ways (+24, +14 up to the cap). The 33-point gap is
already there before any dressing: the critique reads the plaza's fountain, trees and beds as root parts of a one-model
place but not inside a ground model (no landmark, no plants). That is for the place critique (F2) to close, not the
families.

## Places, before and after one `art_asset dress` call

Critique e8.6 (F2), three.js previews at noon, pink_dusk and night with eye, aerial and vista shots:
`sheets/<place>_<before|after>_<env>.png`.

| place | set | score | added | dressed export |
|---|---|---|---|---|
| E3 44 m ring plaza | plaza | 53 -> 77 | 11 lamps, 13 benches, 11 path lights, 5 bollard lights, 7 bins, 3 totems, 6 planters, 3 parasols, 1 kiosk, 1 holo column | 164,672 triangles; 18 draw calls instanced (8 with the atlas merge) |
| E2 ring plaza | plaza | 59 -> 89 | 14 lamps, 12 benches, 8 path lights, 6 bollard lights, 6 bins, 3 totems, 6 planters, 1 kiosk, 1 holo column | 148,870; 12 instanced (3 merged) |
| E2 tower terrace | terrace | 60 -> 89 | 7 lamp posts, 14 path lights, 6 loungers, 3 planters, 3 parasols, 1 totem | 114,840; 8 instanced (2 merged) |
| E4 garden | garden | 71 -> 78 | 6 path lights, 1 lamp post | 29,008; 8 instanced (1 merged) |

Each dress reply is 650-950 characters. A plaza is dressed in 3 calls (`art_help {topic:"3d", section:"dressing"}`,
`art_asset dress`, `art_model preview`).

## Honest findings

- The plazas now read inhabited: a ring of seating and path lights round the fountain, lamps along the ring walk, bins
  beside benches, totems at the entrances. At night the lamps and holo column glow; at noon the hologram reads as a lit
  column with content, not a flat cyan card.
- E3 plaza still has "no landmark" and "no plants at all" after dressing. Both are about the plaza used as a ground
  model: its fountain and trees are parts of the ground model, which the critique does not count as landmark or
  vegetation in this arrangement (see the scene against one model check above). Before the "a street lamp is never the landmark" fix the lamps faked a landmark
  (11 landmarks competing); the score dropped from 79 to 77 when that stopped, which is the honest number.
- The garden gets only lighting. Its 10 scattered sakura crowns, the hedge, the bed and the walk leave no free flat
  floor for a bench: the plan keeps clear of every scattered crown because art_model check counts a bench under a
  crown as an overlap. A garden with fewer trees, or a scatter told to avoid the pieces, would take benches.
- "No accent" stays on every place: the dressing uses the place's own neutral and emissive colours.
- Real plants cannot be parts of a planter prop (they read razor sharp at prop scale, and a green dome is off palette in
  styled projects); planters ship empty-topped with soil.
- Weak spots seen on sheets: lounge arm rests read as clips; the uplight cone dominates its fitting; the vent cowl
  is a blob; pergolas are thin; the kiosk language distance is borderline (0.012).
- The critique's one-model fixes (F2) now place a library street_lamp or bench design as a model when one exists,
  instead of a post with a light part or a box named bench.
