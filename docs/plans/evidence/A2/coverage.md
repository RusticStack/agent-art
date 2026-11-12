# A2 critique coverage (testFamily)

## Before (round 1, commit e067311)

12 seeds x 4 languages, plain (48 per family) and inside the four G1 presets (192 per family):

| family | plain with a finding (of 48) | styled with a finding (of 192) |
| --- | --- | --- |
| pistol | 1 | 63 |
| smg | 16 | 73 |
| rifle | 5 | 85 |
| shotgun | 9 | 91 |
| sniper | 11 | 183 |
| lmg | 4 | 153 |
| energy_rifle | 4 | 35 |

Mostly detail density (noise: 16-181 per family), then sharp edges, clips and grazes.

## After (round 2)

Runs at three commits as the work went (each run uses the code of its commit; the fixes after a run are listed):

**Styled sweep, commit 14c9720:** seeds 1-3 x 4 languages x the 4 presets = 48 styled designs per family, each critiqued as fp_weapon with the style check.

| family | styled with a finding (of 48) | what | fixed after the run |
| --- | --- | --- | --- |
| pistol | 0 | | |
| smg | 0 | | |
| rifle | 20 | palm_clear on the built parts (16, bullpup seed 3), rail_top floating 1.1 mm (4, industrial bullpup seed 1) | both: the bullpup deck stays flat (industrial seed 1 now 100 in clean_frontier), the palm box widened (rifle seed 3 plain now passes) |
| shotgun | 16 | palm_clear on the built parts 0.0035 m (needs 0.0045), bullpup seed 3 | **open** |
| sniper | 24 | palm_clear 0.0036 m (16, bullpup seed 3), rail_top floating (4, fixed as the rifle), sharp_edges 26% against 25% (4, rounded seed 3) | floating fixed; **palm_clear and the rounded seed 3 edges open** |
| lmg | 0 | | |
| energy_rifle | 0 | | |

Noise findings: 0 in all 336 styled designs (round 1: 16-181 per family).

**Plain, after the last fixes (commit e810db1 and before):** every plain failure found at seeds 1-3 was traced and fixed by construction (open meshes from unions that were not clean, razor seams on the folding stock and on fused attachment pieces, the grip-feed cell clipping the grip, the slab chamfer grazing a barrel, a split cover sunk under a fused rail) except the same two: palm_clear on bullpup sniper and shotgun seed 3 (4 each) and sniper rounded seed 3 sharp edges.

Language distance (testFamily's shape distance between two lines of one seed; the floor is 0.01): pistol min 0.018 (mean 0.061), smg 0.049 (0.080), rifle 0.055 (0.079), shotgun 0.049 (0.090), sniper 0.060 (0.138), lmg 0.048 (0.096), energy_rifle 0.046 (0.082). Round 1 had pistols reading the same in two languages on one seed.

## What is open

- **palm_clear on the built parts for a bullpup sniper or shotgun** (seed 3 in every language): the built magazine sits 3.5-3.6 mm from the palm box where the layout check asks for 4.5 mm. Moving the bullpup magazine 4 mm back in the layout and widening the palm box did not change the built number, so the closest point is not where the layout measures it; it needs a look at which built face (raked magazine foot or the grip's lean) is closest.
- **sniper rounded seed 3 sharp edges** (26% against a 25% limit).
- **The full 12-seed sweep was not run after the last commit** (each family takes 30-40 minutes under load). It is `test/weapons-sweep.test.js` (`AA_SLOW=1 node --test test/weapons-sweep.test.js`), with a real zero assertion. The suite runs a meaningful sample with a zero assertion: every family plain in all four languages (seed 1) and inside all four presets in one language per family (seed 2), the languages rotating so the seven families cover all four.
