# E4 vegetation: evidence notes

## How it is made

`node docs/plans/evidence/E4/run.mjs <fresh AGENT_ART_HOME>` makes every call through the agent-art CLI
(`art_model`), as an agent would. Replies are in `replies.txt`, pictures in `sheets/`, all with the three
renderer (GPU).

- `sheets/<kind>.png`: one plant kind, seeds 1, 2 and 3 side by side, at medium detail. Left: from 1.7 m eye
  height, far enough back that all three fit (at least 2 m from the front plant). Right: from 50 m.
- `sheets/species_sheet.png`: the ten strips stacked (blossom, broadleaf, conifer, cypress, palm, shrub,
  hedge, flower_bed, grass, potted_plant).
- `sheets/garden.png`: the 6-call garden example from `art_help {topic:"3d", section:"plants"}`, run as
  written (blossom tree with 3 variants, a curved hedge, a round bed with a kerb, a scene that scatters 10
  trees around a walk, the preview, the export with wind). Eye level and aerial, with the scale figure.

## What the pictures show, judged honestly

- Blossom tree: reads as a designed stylised tree, not a lollipop. The trunk forks into visible swept limbs,
  the crown is several overlapping faceted clumps with darker undersides, and the three seeds have different
  branching and clump layouts at one height and width. Weak points: the crown is wide and flat-topped, closer
  to an umbrella than a rounded cherry; clumps are one pink with ramp shading, no separate petals.
- Broadleaf: same structure in green; reads well. Conifer: clean drooping tiers, good at both distances.
  Palm: curved ringed trunks and arched fronds; good. Cypress: a tall flame of lumps; recognisable, the
  lumpiest of the trees.
- Shrub: a mound of blobs with flower specks. Hedge (clipped): a box with a softly nudged surface and a
  lighter top; plain but correct for a clipped hedge. Flower bed: kerb, leaf mound and many small heads; reads
  at eye level, a smudge at 50 m. Grass: small tufts, meant for scattering (nearly invisible at 50 m, as
  expected). Potted plant: pot, rim, soil and a bush; the top clump is paler than the rest (height shading).
- At 50 m every tree keeps its silhouette (fork, tiers, fronds). Small plants are a few pixels, as expected.
- Garden: ten trees of the three variants spaced around the walk and the bed (none on them), the curved
  hedge on the north side, the figure gives scale. In the eye shot the scale figure stands right in front of
  the camera and covers the left edge (that is the E1 preview's figure placement, not a plant issue). The
  scene reply still says "room for detail" for class structure (E1's scene reply).

## Fixed while looking

- The potted shrub's top clump floated above its side clumps (a narrow, tall shrub): the side clumps now grow
  with the height and the top clump reaches down into them; the pot shrub is a little wider than the pot.
- Plant replies no longer say "room for detail (bevels, segments, greebles)" (plants have their own budgets,
  set by `detail`) and multi-plant models no longer get the atlas cohesion nag (plants share ramp textures
  by design). A scene that contains plants still gets the class verdict (that is E1's reply).
