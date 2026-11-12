# V2 ship archetype: evidence (work in progress)

Seven ship roles over one ship core: light_fighter, heavy_fighter, courier and snub (vehicle_small), and
hauler, explorer and dropship (vehicle_large, with a walkable bay behind a rear ramp). The pixel style ship
templates are unchanged and are the starting point for the pixel style.

## Sheets

All sheets are three.js previews. The studio sheets use the mid-grey backdrop.

- `before-templates.png`: the stock templates (fighter, dropship, hauler) as they were. This is the "before".
- `studio.png`: one of each role.
- `languages.png`: every role (rows) in angular, rounded, industrial and sleek (columns), same seed.
- `line-aurel.png`: a six-ship manufacturer line (maker aurel).
- `vary.png`: a heavy fighter and five siblings from `asset_vary` (language and hull kept).
- `liveries.png`: one light fighter in the four style presets.
- `pad-noon.png` and `pad-pink_dusk.png`: a hauler and a light fighter on a pad with the 1.8 m figure.
- `cockpit-fp.png`: a first-person view from the pilot seat of a light fighter and a hauler.
- The critique matrix log is not committed, because `*.log` is git-ignored. It is in the scratch folder:
  `C:\dev-overflow\claude-tmp\V2\mx_<role>.log`, with a copy in this folder as `matrix.log`.

## Honest assessment

The look is not at the bar. I score it about 5/10, not the 7/10 the plan asks for.

- Silhouettes are distinct per role and per seed. Ten angular light fighter seeds are all further apart than
  NEAR (tested).
- They read as clean toys, not as finished craft. There is too little surface detail and paneling. The
  engines are plain cans. The large ships have small canopies for their size.
- The cockpit view shows the frame bows, the console glow and the nose. It has no instruments and no cabin
  detail. The hauler's flight deck reads as a small bubble on a big box.
- Per role:
  - **light_fighter**: the best of the set.
  - **heavy_fighter**: reads well in industrial.
  - **courier**: the pod_and_boom hull keeps a razor-edge residue in rounded.
  - **snub**: over its triangle budget (see below).
  - **hauler, explorer, dropship**: the bay and ramp work and pass walk_check, but the exterior is a plain box.

## Critique matrix

The matrix is 12 seeds × 4 languages × 4 presets per role, 1,344 designs in all. Run with `critp.mjs` from
the scratch folder; `matrix.log` lists every design that did not pass.

| role | designs | not passing |
|---|---|---|
| light_fighter | 192 | 22 |
| heavy_fighter | 192 | 8 |
| courier | 192 | 100 |
| snub | 192 | 117 |
| hauler | 192 | 68 |
| explorer | 192 | 45 |
| dropship | 192 | 43 |
| total | 1,344 | 403 |

The plan asks for zero failures, so this is not met. The residue, by issue kind, counted per issue across
all designs:

| issue kind | count |
|---|---|
| graze (needs_work) | 114 |
| noise (needs_work) | 101 |
| accent_overused (needs_work) | 47 |
| clip (fail) | 40 |
| floating (fail) | 19 |
| sharp_edges (fail) | 16 |
| gear leg too short to reach the ground (design error) | 12 |
| clip (needs_work) | 12 |
| z_fighting (fail) | 8 |
| open_mesh (fail) | 4 |
| seated (needs_work) | 4 |
| floating (needs_work) | 3 |
| incomplete critique (time budget) | 4 |
| a seed that picks an option set with no engine_mount (explorer s12 sleek) | 3 |

What each kind is:

- **graze**: mostly gear doors and legs grazing a curved belly, and offset canopies on side slopes.
- **noise and accent_overused**: the style checks of the presets. The large ships have too many small
  details for clean_frontier and corporate_orbital. In military_matte the accent bands cover 8.1 to 8.6 %
  against a range of 1 to 8 %.
- **clip, open_mesh and floating**: mostly wings that cut into the body on some seeds, and pods.
- **sharp_edges**: courier pod_and_boom in rounded.

Seeds 1 to 3 without a preset are much cleaner: 11 of 84 do not pass, all of them needs_work.

## Budgets and draw calls

Measured triangles:

- light fighter: about 10k (budget 14k).
- hauler: about 12.7k (budget 80k).
- dropship: within its 45k budget.
- snub: 6.2k to 9.7k, against a target of 6k. **Over budget.** The cockpit interior, the gear (1.6k to 1.7k)
  and the nozzles (1.3k to 1.5k) dominate. The test guards a measured ceiling of 10.5k for now.

Draw calls: in a styled project every kit colour maps to a project role, so a ship uses at most 9 materials
(a light fighter in clean_frontier), within the vehicle_small budget of 10. At one draw call per material,
that is at most 9 draw calls per ship. All roles share one palette atlas.

## Identity checks

- The V1 evidence ships (lancer, manta, twinboom) export byte-identically with the next/3d sources. Checked
  by comparing glb hashes.
- The stock fighter, gunship, dropship and hauler template previews are also byte-identical.
- The new kit options are all opt-in and default to the old values: `shell_section`, `segments`,
  `seat_fasteners`, `ring_r`, `bay_patch: false`, and the hose, groove, fastener, seat_frame and stick
  colour keys.

## Reference notes

See `reference-notes.md`. Those notes are my own words. No assets were copied and no existing ship was
replicated.
