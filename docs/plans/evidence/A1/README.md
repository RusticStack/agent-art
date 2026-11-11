# A1 evidence: archetype engine

Rebuild: `AGENT_ART_HOME=<fresh dir> node docs/plans/evidence/A1/make-sheets.mjs three` (three.js preview,
iso view, 300 px cells). `designs.txt` lists every cell's resolved slots, critique, adjustments and the box
constraints measured again on the built parts.

| Sheet | What |
|---|---|
| `handheld-angular.png`, `handheld-industrial.png` | `handheld`, seeds 1-10, only the language chosen (every other decision left to the seed) |
| `equipment_rack-angular.png`, `equipment_rack-industrial.png` | `equipment_rack`, seeds 1-10, same |
| `power_cell-rounded.png` | `power_cell` (the handheld's cell sub-assembly, also usable alone), seeds 1-10 |
| `handheld-4-languages.png`, `equipment_rack-4-languages.png`, `power_cell-4-languages.png` | one design, the same choices and seed, in the four languages side by side |
| `vary-family.png` | a sleek wedge scanner and 4 siblings from `vary {keep:["language","body","grip"]}` |
| `weak-model-trial.txt` | the 4-call transcript from the help alone (round 1), run through `agent-art tool` |

Every design on the sheets passes `art_asset critique` (score 100). Round 2 stress: seeds 1-130 x four
languages x every class the archetype is used as (handheld also as `fp_weapon`, rack also as `interior`,
power cell also as `fp_weapon`): 1560 designs, 3120 critiques, 0 not pass, 0 errors.

Inside G1 styled projects (each preset: clean_frontier, corporate_orbital, industrial_utility,
military_matte; seeds 1-12, four languages, every use class: 576 designs, 1152 critiques): designs emit
"@role" colours only (no livery), take the project's bevel character and material sets, and a style fit
repaints roles (base share, detail-role caps, one accent in range, materials budget) and leaves out small
surface details or lightens bevels to meet the detail density and triangle budget. Every style kind passes
except the detail density (`noise`): 258 of 1152 critiques still fail it, because each lofted shell piece
and each functional small part (trigger, emitter head, feet, handles) counts as a detail, and the interior
class allows 1 small detail per m2 (about 3 on a rack). Plain stress after the G1 merge: 480 designs, 0
not pass.

## Honest reading (round 2)

- Four languages, one design: the handheld reads as one product in four house styles. Angular is a two-tone
  chamfered clamshell, industrial a square banded body with a bolted side and a rear cable, rounded and
  sleek both taper to a soft nose. Rounded and sleek are the closest pair (shape distance about 0.07); the
  lens emitter is small on both. The rack shows the language in the frame weight, the lid (chamfered slab,
  pillow, bolted plate, swept lid), the feet and the module front rhythm, but four of five modules are the
  same boxes, so the racks read alike at a distance (shape distance 0.01-0.06). The power cell shows the
  clearest difference: chamfered, pillowed, banded with end plates, lens-shaped.
- Handheld seeds: ten distinct silhouettes; industrial bands land where mounts leave room (about one in
  three bodies has none because the grip, screens and vents cover the body). Weak points: the carry handle
  is still a heavy staple; inline grips have no grip form; the emitters are small next to the body.
- Rack seeds: a believable product line (posts, rails, drawers, boxes, screens, shelves with cargo). Short
  stacks now get modules that grow and a frame sized to them. Weak points: screen modules are large flat
  panels; shelves are plain plates.
- Overall: clean, low-poly, designed-looking props with honest panel breaks, recessed insets with
  chamfered rims, blended collars, oval grips and fastener rows; still not "Star Citizen" richness. These
  are reference families that prove the engine; A2 / A3 / V2 / E5 build the real ones.
