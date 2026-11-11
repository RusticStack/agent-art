# A1 evidence: archetype engine

Rebuild: `AGENT_ART_HOME=<fresh dir> node docs/plans/evidence/A1/make-sheets.mjs three` (three.js preview,
iso view, 300 px cells). `designs.txt` lists every cell's resolved slots, critique and solver moves.

| Sheet | What |
|---|---|
| `handheld-angular.png`, `handheld-industrial.png` | `handheld`, seeds 1-10, only the language chosen (every other decision left to the seed) |
| `equipment_rack-angular.png`, `equipment_rack-industrial.png` | `equipment_rack`, seeds 1-10, same |
| `vary-family.png` | a sleek wedge scanner and 4 siblings from `vary {keep:["language","body","grip"]}` |
| `weak-model-trial.txt` | the 4-call transcript from the help alone (plus the help read), run through `agent-art tool`: zero errors |

Every one of the 45 designs on the sheets passes `art_asset critique` (score 100). A stress run of 320 designs
(both archetypes, four languages, 40 seeds each) also passes: 0 not pass, 0 errors, about 60 ms per design.

## Honest reading

- Handheld: the ten seeds read as ten different products from one manufacturer: two-tone shells (base over a
  secondary lower shell in angular, banded grey in industrial), one muted orange accent, the same chamfer
  and bevel character. Silhouettes differ at a glance (pistol, carry handle, wand; slab, wedge, hump, tube).
  Weak points: the carry handle is a heavy rectangular staple; emitters are small next to the body and the
  iso camera looks from the rear, so the working end reads less than it should; small detail is sparse
  (bolts, two vent slats); seed 6 puts a top screen under the handle (allowed because the sight line clears).
- Equipment rack: reads as one line of racks (posts, rails, stacked drawers, boxes, screens, shelves with cargo,
  open top bay when the stack is short). Not a random box pile. Weak points: screen modules are big flat cyan
  panels that dominate; single-module racks look sparse; shelves are plain plates.
- Vary family: clearly siblings (same sleek wedge, same grip, same palette) with different emitters, cells and
  screens. The best-reading sheet of the five.
- Overall: clean, low-poly, designed-looking props; not yet "Star Citizen" richness. The archetypes are reference
  families to prove the engine (A2 / A3 / V2 / E5 build the real families).
