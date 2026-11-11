# E4 vegetation: evidence notes

## How it is made

`node docs/plans/evidence/E4/run.mjs <fresh AGENT_ART_HOME>` makes every call through the agent-art CLI
(`art_model`), as an agent would. Replies are in `replies.txt`, pictures in `sheets/`, all with the three
renderer (GPU).

- `sheets/<kind>.png`: one plant kind, seeds 1, 2 and 3 side by side, at medium detail, `env` noon (cloud sea
  off). Left: from 1.7 m eye height, far enough back that all three fit (at least 2 m from the front plant).
  Right: from 50 m.
- `sheets/species_sheet.png`: the ten strips stacked (blossom, broadleaf, conifer, cypress, palm, shrub,
  hedge, flower_bed, grass, potted_plant).
- `sheets/garden.png`: the 6-call garden example from `art_help {topic:"3d", section:"plants"}`, run as
  written (now with a lawn part). `garden_noon.png` is the same preview at `env:"noon"`, `garden_pink_dusk.png`
  the eye shots at `env:"pink_dusk"`.
- `before/species_sheet.png`, `before/garden.png`: the same sheets before the review round (commit 076aeea).

## What the pictures show, judged honestly

Before: crowns were flat umbrellas of separate pink clumps with soft, waxy shading; the cypress was a stack of
pillows; the palm fronds were flat and yellow-green; the help garden had no ground, so its figure stood on a
5 m canopy.

After:
- Blossom and broadleaf: the crown is taller and rounder (a dome, not an umbrella), the clumps are larger and
  overlap, undersides are darker, and the clean low-poly facets read as designed (faceted is now the default).
  No limb ends as a bare spike: limbs stop inside their clump. The three seeds differ in lean and crown shape.
  Still short of the target: the blossom crown is one pink with no petal detail, and at 50 m the clumps merge
  into a single soft blob.
- Conifer: unchanged in shape, good at both distances. Cypress: now a narrow flame of three lobes tapering to a
  point; it reads as a cypress, though the lobe seams are still visible. Palm: darker, fresher green fronds
  with a midrib fold; good.
- Shrub: unchanged mound. Hedge (clipped): a crowned top and soft facets; from the side at a few metres it is
  still close to a plain green box, the weakest piece of the set. Flower bed: kerb, leaf tufts and flowers on
  stems; at 50 m a smudge. Grass: tufts, nearly invisible at 50 m as expected. Potted plant: one bush, the top
  clump no longer floats.
- Garden (noon and pink dusk): the figure stands on the lawn among the trees; trees, hedge and bed take the
  dusk light well; tree and hedge shadows fall on the lawn.
