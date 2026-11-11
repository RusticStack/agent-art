# E8 evidence: the place critique

Driver: `node docs/plans/evidence/E8/run.mjs <fresh AGENT_ART_HOME>`. Every call goes through the agent-art CLI.
Outputs: replies in `replies.txt`, the table and fix rounds in `scores.json`, sheets in `sheets/`
(three.js renderer, env "noon", figure on, shots eye / plan / aerial).

## Scores

| place | score | verdict | top findings (not info) |
|---|---|---|---|
| E1 plaza, as authored | 85 | fail | art_model check: 12 hard issues (overlap 8, floating 1, off_ground 1, on_path 2) |
| E1 plaza, after its check fixes | 94 | needs_work | not reachable from the entrances: landmark tower, benches (see the landing pad below) |
| E1 market street, after its check fixes | 71 | fail | cluttered: 51% of the floor off the paths covered, 13% has 2 m free; no landmark; no large form |
| E1 landing platform, after its check fixes | 72 | needs_work | the booth stands 19 m from every path; 3 of 3 eye shots dead; no landmark |
| E2 ring plaza (bare architecture) | 85 | needs_work | 61% of 1460 m2 empty; no medium forms; no plants |
| E2 tower terrace (bare) | 85 | needs_work | 56% of 858 m2 empty; no medium forms; no plants |
| E2 Sonnet garden plaza (bare) | 85 | needs_work | 67% of 1605 m2 empty; no medium forms; no plants |
| E4 garden (help example) | 87 | needs_work | flat (2 height bands, no canopy); no landmark |
| bad: empty deck, one tree | 56 | fail | 94% empty; 3 of 3 eye shots dead; flat |
| bad: clutter | 65 | fail | 53% covered, 1% with 2 m free; no landmark; no large form |
| bad: lamp grid | 54 | fail | check: 7 on_path; 14 lamps 8.5 m from every path; 2 of 3 eye shots dead; 35 identical lamps on a grid |

Each critique took 0.9 to 4.5 s cold and 2,101 to 2,475 characters on page 1.
The 5,000-instance test place takes about 2.2 s.

## Fixes followed literally

The rule: one `art_model update` per round with every verified fix merged, then critique again.

- **bad_clutter**: 65 fail, then 87 needs_work.
  - Round 1 fixes: "every scatter thinned to a third" (crates 220 to 66, benches 21, kiosks 4, trees 9) and "trees mixes 3 variants".
  - Left: no landmark, no large form. Both are worded suggestions with no automatic edit.
  - Sheets: `bad_clutter_before.png`, `bad_clutter_after.png`, `bad_clutter_plan_after.png`. Before: crates wall-to-wall at eye level. After: a walkable grove with benches and crates spread out, and you can see across it.
- **bad_lamp_grid**: 54, then 63, then 63.
  - Round 1 had no verified fix. The check's own on_path fixes ran; the score went to 63.
  - The grid has no verified fix: lining the path with the lamps leaves the deck empty, and the check refuses that. Its suggestion was followed as written: `repeat:{along:{path:"walk", spacing:5, side:"both"}}`.
  - The grid finding goes, but "mostly empty" replaces it, so the score stays 63.
  - Sheets: `bad_lamp_grid_before.png` (a 7 x 5 lattice of identical lamps), `bad_lamp_grid_after.png` (two rows along the walk and an empty deck). The critique is honest here: the place is tidier but still empty.

## Ordering, judged from the sheets

What holds:
- The bad places are lowest: lamp grid 54, empty 56, clutter 65.
- The best-dressed place, the E1 plaza (`e1_plaza.png`: tower, canopy, trees, benches, landing pad), is highest at 94.
- The bad places fail for the reason you can see in the sheet: an empty deck, crates everywhere, a lattice of lamps.

What is doubtful:
- The three bare E2 decks score 85, above the dressed E1 market street (71) and landing platform (72).
  - The bare decks lose only 5 per warning ("empty", "no plants", "no medium forms"). The market street takes a clutter error (15 + weight).
  - Seen side by side, a dressed street is a better place than an empty ring. The empty-deck weight is probably too light for 50 to 70% empty floors. A designer would rank them the other way.
  - I left the weights as they are and report it here instead of tuning them to this table.
- bad_clutter after its fixes scores 87, level with the garden.
  - It now passes layout, but it has no landmark and no large form, which costs only 10.
  - The score is defensible for "walkable, no hierarchy", but the 85 to 94 band is narrow.
- An E1 plaza with 12 hard check issues still scores 85 (one check error, weight 15). The verdict is "fail" and the next action is "fix the hard issues first", so the reply steers correctly, but the number alone hides it.

## The landing pad

E1's own `art_model check` fix rounds move the landing pad 4.9 m to clear an overlap with a lamp. That is a legal fix that passes the check: the pad stays on its support. But the pad leaves the bridge, and the critique of the fixed plaza reports "not reachable from the entrances: landmark tower, ...".

A designer would move the lamp, not the pad. E8's long-move rule covers moves beyond max(2 m, 2 x size) plus the overlap depth. This move falls inside it, because the pad is large. The test suite keeps this as a known finding: the circulation test asserts that the fixed plaza is flagged, and that the authored plaza has no circulation warning.

## Calibration changes made after looking at the sheets

The first clutter fix thinned trees and benches and left the 220 crates. The after sheet still looked cluttered, yet the score passed it.

Two causes:
- The solid mask marked a tree with a crown above head height as the size of its crown.
- Clutter was judged only by the covered share, and 0.34 slipped under the 0.35 threshold.

Now:
- A scattered model counts with its body-height footprint (0.2 to 1.9 m), taken from its own triangles.
- Clutter also uses the share of off-path floor with 2 m free around (no body-height thing within 1 m). Under 0.2 is a warning; under 0.1 is an error.
- Values: bad_clutter 0.01, market street 0.13, E1 plaza 0.41, garden 0.72, open decks 0.99 to 1.

## Every changed line in src/scene/ outside src/scene/critique/

- `src/scene/expand.js` 736: the scene record gains `subs: built` (the placed models' builds, read by the critique), plus a one-line comment.
- `src/scene/report.js`:
  - `settleFixes` tracks `far`, the longest move refused as not a designer's nudge. The note then says "a move of X m was left out (too far for a designer's nudge: move it by hand or remove it)". Lines 128, 137-138, 143.
  - `passes` is split: `localCheck(before, S2, def, fix, mayLose)` (the local re-check, unchanged logic, with an optional `mayLose` list of renewed names), new `longMove(x, fix, S2, def)` and new export `fixClean(before, S2, def, fix, mayLose)` for the critique's fix verification.
  - `passes` refuses a move longer than max(2 m, 2 x the object's size), plus the overlap depth (overlap), the path width and the object's size (on_path), or 2 m (off_ground). It then runs the same checks as before.
  - Lines 150-200.

Everything else in src/scene/ is new under `src/scene/critique/`: context, plan, views, map, index.
