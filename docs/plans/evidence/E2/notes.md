# E2 curved architecture: evidence

Driver: `node docs/plans/evidence/E2/run.mjs <fresh AGENT_ART_HOME>`. Every call goes through the agent-art CLI.
Replies are in replies.txt. Sheets are in sheets/ and use the three.js renderer. Defs are in defs/.
Each place is one create and one preview. The close-up sheets come from one more preview.
The driver also runs `art_asset critique` on each place. That is a check, not a build call.

## Call counts and triangles

| Place | Build calls | Triangles | Critique |
| --- | --- | --- | --- |
| ring_plaza (the acceptance scene, the help example) | 2 (create, preview) + 1 close-up | 16416 | 100, pass |
| ring_plaza_before (same brief, parts that existed before E2) | 2 | 3696 | 45, fail |
| tower_terrace (my own place) | 2 + 1 close-up | 29048 | 100, pass |
| arch_kit (every part type, spread out) | 2 + 1 close-up | 33594 | 29, fail (see below) |
| sonnet_garden_plaza (built by Sonnet 5.5) | 5 (2 art_help, 3 art_model) | 25564 | 100, pass |

The help example builds "a sweeping canopy over a ring platform with a railing and a stair" in 2 calls.
The brief allows 6.

Sonnet benchmark: Sonnet 5.5 read the help, then built a garden plaza with no errors in 5 calls.
It judged the result a designed place. It named two weak spots: an empty deck and a small kink at the stair landing.
The sonnet sheet was rendered before the soft-edge round. The critique score above is for its def rebuilt on the current code.

## Sheets

- Before: sheets/ring_plaza_before.png. A cylinder deck, a tube ring and a ribbon roof.
  It reads as primitives. No walk areas are tagged. The stair does not reach the deck, and the parts float.
- After: sheets/ring_plaza.png and sheets/ring_plaza_close.png. A ring deck on pylons with a lip and a teal edge band, glass railings with a gap for the stair,
  a curved stair with a landing and railings that follow the nosing line, and a canopy with a rolled teal edge, ribs and masts.
- sheets/tower_terrace.png and sheets/tower_terrace_close.png. A rounded terrace on ribs, a glass tower with
  slab bands, a setback, fins and a crown ring, a colonnade portico under a curved canopy, a cafe pavilion
  (curved wall with a glass band and mullions), a gate arch, and a ramp with kerbs and railings to a round landing pad.
- sheets/kit.png and sheets/kit_close.png. One of each part type.
- sheets/sonnet_garden_plaza.png and sheets/sonnet_garden_plaza_close.png. The Sonnet build.

## Honest assessment

These read as designed:
- Canopies with the rolled teal edge, the ribs and the masts.
- Glass railings that follow curves and slopes.
- The curved stair with its landing.
- The tower's glass bands, slabs, setback and fins.
- The cafe wall with its glass band and coping.
- Pylons with accent feet.
- The ramp, which meets the terrace edge and the pad cleanly.

These still read as boxes or primitives:
- The decks are plain. There is no paving, no planters and no benches, so large areas look empty.
- From low angles the keel underside shows jagged shading near the bottom ("approach" view in ring_plaza_close.png).
  It is a shading artifact on the long thin keel bands, not open geometry.
- The rib blades under the terrace are flat plates. They are chamfered now, but they are still plates.
- The colonnade beam is a plain rounded bar.

## Critique (P0.6)

Before the soft-edge round, ring_plaza scored 75 (sharp edges on the ring, the deck and the stair). tower_terrace scored 73
(sharp edges on the terrace and the cafe; the ramp clipped into the pad and the terrace; the portico roof floated 3.5 cm).

Fixes:
- Platform and tower profiles have filleted convex corners.
- Railing glass, wall pieces, coping, the ramp deck and the ramp kerbs use rounded sections.
- Stair nosings are rounded.
- Rib blades and mullions are chamfered (prism2d chamfer).
- Railing bars are hexagonal.
- The tower_terrace def puts the portico roof on the beam and ends the ramp at the terrace and pad edges.

The arch_kit fails on purpose. Its parts are spread out as a catalogue, so they float, and the kerb and colonnade bottom edges are
in mid-air (on a deck they would be hidden).

## Review round (walk, edges, options)

Sheets are now lit with the E6 environment (env:"pink_dusk"). New sheets:
- sheets/ring_plaza_times.png: the acceptance place at noon, golden hour, pink dusk and night.
- sheets/ring_plaza_walk.png: the walk path. Frames 1 to 3 are on the lower deck (L1), frames 4 to 6 on the ring (L2).
- ring_plaza_close.png has a fourth view, "walking under the ring": the ring is now 3.2 m up, 2.6 m clear.

| Place | Build calls | Triangles | Critique | walk_check |
| --- | --- | --- | --- | --- |
| ring_plaza (help example, ring raised to 3.2 m) | 2 (+1 close-up) | 18158 | 100, pass | ok, 239 areas, all reachable |
| tower_terrace | 2 (+1) | 30560 | 100, pass | |
| arch_kit (now on a ground deck) | 2 (+1) | 35722 | 100, pass | (a catalogue: raised samples are not linked) |
| reviewer concourse (work/p/c1.json) | 1 | 37714 | 89 (its stair starts off the deck) | ok, 256 areas, all reachable |

What changed for walking:
- Platforms tag a band of areas along every edge plus rows over the rest. An arrival anywhere on an edge lands on an area. The count stays bounded (a 300 m deck is covered).
- Stairs walk on the treads, 3 cm under the nosing line. A stair starts half a tread early, runs 0.7 m onto the deck above, and lays a 12 mm threshold plate there. Its undercroft is closed where it is under 2.1 m.
- Ramps have thin feet that lap onto the deck. They are solid down to the low end where they are under head height, with a plumb step to the open span, and a pad at each end.
- Ribs that would hang low over the ground come down to it.
- walk_check counts samples inside a solid (a column, a kerb, a stair foot) as obstacles, not as low ceilings.

Still reads as primitive: plain decks (no paving or furniture) and flat rib blades (chamfered, not tapered). Ring and pad soffits have no coffer or light option yet. The keel bottom is cleaner with 12 rings.
