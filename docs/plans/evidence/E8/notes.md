# E8 evidence: the place critique (after the fix round)

Driver: `node docs/plans/evidence/E8/run.mjs <fresh AGENT_ART_HOME>`. Every call goes through the agent-art CLI.
Outputs: replies in `replies.txt`, the table and fix rounds in `scores.json`, sheets in `sheets/`
(three.js renderer, env "noon", figure on, shots eye / plan / aerial).

The reviewer's eight places are stored in `defs/review_places.json`. The tests use the same fixtures:
`test/scene-critique-order.test.js` (ordering, the fix loop) and `test/scene-critique.test.js`.

## Scores

| place | score | verdict | eye tier |
|---|---|---|---|
| E1 plaza, after its check fixes | 100 | pass | 1 |
| reviewer r_good (composed small plaza) | 83 | fail (2 overlaps, verified check fixes) | 1 |
| E4 garden (help example) | 71 | needs_work | 2 |
| E1 plaza, as authored (12 hard issues) | 71 | fail | (not ranked: a correctness case) |
| reviewer r_sym (mirrored, one of each) | 66 | needs_work | 2 |
| E1 market street | 65 | fail (clutter: stalls are placed objects, no verified thinning) | 2 |
| E1 landing platform | 63 | needs_work | 3 |
| reviewer r_clutter | 63 | fail | 4 |
| E2 tower terrace (bare) | 60 | fail | 4 |
| bad: clutter | 60 | fail | 4 |
| E2 ring plaza (bare) | 59 | fail | 4 |
| E2 Sonnet garden plaza (bare) | 57 | fail | 4 |
| reviewer r_meh_a (trees, lamps, no seating) | 57 | fail | 3 |
| reviewer r_meh_b (tower, benches, bare deck) | 57 | fail | 4 |
| reviewer r_multi (two levels, sparse) | 56 | fail | 3 |
| reviewer r_corner (a pile in one corner) | 52 | fail | 5 |
| bad: empty | 49 | fail | 5 |
| bad: lamp grid | 45 | fail | 4 |
| reviewer r_bare | 40 | fail | 5 |

### The eye tiers

I set the tiers by looking at each place's sheet (eye shots and aerial) before reading the new scores:
- the reviewer's renders in `C:\dev-overflow\claude-tmp\e8-review\out\`;
- the E8 sheets;
- fresh renders of the market street, landing platform, garden and bare ring plaza.

The reviewer's own eye table was not in their output folder, so these tiers are mine.

| tier | meaning |
|---|---|
| T1 | composed and dressed |
| T2 | dressed, with one weakness |
| T3 | sparse or repetitive |
| T4 | bare architecture, barren, or cluttered |
| T5 | bare decks |

r_meh_a was a close call between T2 and T3. I put it in T3 because the reviewer named it mediocre.

### The rule the ordering test enforces

Every place scores above every place two tiers below it, and every bare E2 deck scores below both the market street and the landing platform. Both hold:
- T2's lowest (65) is above T4's highest (63).
- T3's lowest (56) is above T5's highest (52).
- The bare decks (57 to 60) are below the market street (65) and the landing platform (63).
- r_meh_b, a bare deck with one tower, scores 57. After its check fixes it scores 69, against r_good's 83, and is not a pass.

### Honest notes on the ordering

- The margins between adjacent tiers are thin, 1 to 3 points. Inside a tier, the order is not meaningful.
- The E1 plaza scores 100. It is the densest, most layered place here, but 100 says "no defect found", not "meets the owner's bar". It has no far skyline (`scene.vista`), and the critique does not ask for one.
- r_good fails only because of two overlaps that the check fixes with verified moves. Its score after those fixes would be in the 90s.

## What changed the order

| change | effect |
|---|---|
| empty weight | `70 x (0.6 - used)` below 0.6, an error below 0.3 with the message "a bare test deck, not a place yet". It used to drop from about 27 to 5 at used = 0.2. |
| paths and open areas | No longer count as dressed floor. |
| new `undressed` error (weight 30) | No seating, plants, lights or props: "architecture or a test deck". |
| new `dressing` warning | 4 per missing category: seating, lights, props. |
| new `variety` warning | Fewer than six kinds of things: 3 per missing kind. Without it, r_corner after its fixes (one tree species, a tower, crates) scored 100. |
| no plants | Weight 10. |
| art_model check finding | `15 + min(20, 2 x (n - 1))`. |
| landmark threshold | A candidate is compared with the others only. A lone tower used to need twice its own height. |
| declared open floor | Counts as dressed up to 35% of the floor; 50% for a plaza framed by things at its edge with a landmark in it. Beyond that, an `open_large` warning. The empty-area suggestion offers `open` only within that budget. Marking a bare deck open no longer raises its score: the test checks the score is not above the bare deck's plus 3 points. |

## Fixes followed literally

The rule: in each round, do what `next` says.
- `art_model check` rounds when the check has verified fixes.
- Otherwise, one `art_model update` with every printed fix merged (set, add and remove).

Before and after sheets are in `sheets/`.

| place | scores by round | what was printed and applied |
|---|---|---|
| r_corner | 52 → 84 → 93 | a row of `e8_tree` with variants along the left edge of `walk`, then the right edge; `se_tower` as the landmark where `walk` points |
| r_meh_a | 57 → 78 | lamps every 9 m on both sides of `walk`, benches every 11 m facing it, `se_tower` where the path points |
| r_meh_b | 57 → 64 → 80 → 83 | check fixes, then planting along `walk`, then benches |
| bad_clutter | 60 → 79 | every scatter thinned to a third; tree variants |
| bad_lamp_grid | 45 → 53 → 55 → 56 | lamps along the path, benches (see below) |

- **r_corner** (`r_corner_before.png`, `r_corner_after.png`): before, a bare deck with a pile of crates and trees in one corner. After, a tower with two rows of trees along the walk. Better by eye. The rows read like an orchard, and the critique still says "few kinds of things".
- **r_meh_a** (`r_meh_a_before.png`, `r_meh_a_after.png`): after, it has seating, light and a focal tower. It stays "fail" because one tree/lamp overlap has no verified fix. `next` words the hand edit and moves on to the verified fixes.
- **r_meh_b** (`r_meh_b_before.png`, `r_meh_b_after.png`): a planted edge and seating appear. Still sparse, and the critique still says "mostly empty".
- **bad_clutter** (`bad_clutter_before.png`, `bad_clutter_after.png`): crates wall to wall become a walkable grove.
- **bad_lamp_grid**: the grid finding has no verified fix. Lining the path with the lamps removes the grid but leaves an emptier deck, and the score would drop, so the fix is refused. The driver then follows the grid suggestion by hand (lamps along the path). The score falls to 47, as it should, and the next printed fixes bring it to 73 (`bad_lamp_grid_before.png`, `bad_lamp_grid_after.png`).

No place's score went down between rounds once every printed fix had to raise the score. The earlier run had a 58 → 53 dip: the grid-to-line fix removed its own finding but exposed empty floor.

## The landing pad: corrected

The first E8 report said the E1 check moved the landing pad. That was a regression caused by E8, not by E1:
- On next/3d, the check moves the lamp by -4.87 m.
- E8's long-move rule refused that lamp move. The next candidate, "the other one moves the other way", then moved the pad by +4.87 m off its bridge.

Now:
- An overlap fix moves only the smaller object, and only when that object is not fixed in place. Fixed in place means:
  - the ground;
  - a walk surface (walkable, or a model with walk areas; seat markers do not count);
  - a support of 40 m² or more that other placements or scatters stand on;
  - a piece that others are placed next to or on.
- The "other one" candidate is gone.
- After the nudges comes the named removal of one copy of a repeat ("removes this one copy (se_lamp_row_1_1) of its repeat").

In the E1 plaza, the lamp copy gives way, the pad stays on its bridge, and the critique reports no unreachable target. The check moves the planter beds 2.4 m with their trees to clear the canopy.

The test asserts:
- no check fix touches `landing`;
- the fixed plaza has no circulation warning;
- a lamp 17 m off the deck gets its copy removed, never a long move.

## Speed

On an idle run, the 5,000-instance place takes about 1.2 s wall clock and 2.0 s of process CPU time, page 1 2,433 characters. CPU time exceeds wall time because of the engine's helper threads.

The test bounds CPU time below 5 s, which other processes do not inflate, and wall time below 10 s. Per-place critiques in the evidence run took 0.7 to 2.8 s cold.

## Every changed line in src/scene/ outside src/scene/critique/

`src/scene/expand.js`:
- The scene record gains `subs: built`, plus a comment line.
- `SCENE_KEYS` gains `intent`, and the new export `SCENE_INTENTS` lists the allowed values.
- `normSceneSpec` validates `intent` and returns it only when it is set. Specs without an intent are unchanged.

`src/scene/report.js`:
- `settleFixes` tracks `far`; the note then reads "a move of X m was left out".
- `localCheck`, `longMove` and the exported `fixClean` (the first E8 commit).
- `overlapIssue`: the "the other one moves the other way" candidate is removed. The mover's candidates are guarded by the new `fixedInPlace`. A copy of a repeat may be removed, named in the note.
- The new `fixedInPlace(S, o, pair)`.
