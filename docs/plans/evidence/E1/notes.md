# E1 scene document: evidence notes

## Decision

**A scene is an art_model document, not a new tool or action family.** A scene is a layout model (the
existing `{type:"model"}` parts) that has a `scene` block and/or parts of type `group` and `scatter`, or
placements with the new relative fields (`on`, `next_to`, `facing`, `yaw`, `repeat`, `float`, `walkable`).
Everything else is the existing art_model flow: `create`, `update`, `info`, `preview`, `export`, and
`check` (which already existed for weapon handling; on a scene without `hold` it runs the placement checks).

Why:

- The tool list is at its cap and weak models do better with few tools. The growth is three schema
  properties (`scene`, `undo`, `page`), one help topic name and one description clause: 124 characters,
  no new action.
- Layouts already resolve models by name at build time and already had a shared-mesh export path; a scene
  is the same document with more ways to say where things go.
- Classic layouts keep working byte for byte: a definition is a scene only when it uses a new field or
  part type (`isScene`), and nothing on the old path changed. `test/scene.test.js` pins the digests of a
  pixel layout (merged, `instances:true`, profile three), a mining colony export and a preview, recorded
  on `next/3d` before this package.

How it builds: `src/scene/expand.js` turns the scene into plain placements before the part loop
(`src/model/build.js`): one plain part per placed model carrying its matrices, so N placements are one
mesh plus N transforms (the instanced build path), and the placed models built for the placement checks
are reused by that build. Lengths are classified in `src/model/style.js` (LENGTHS `model` / `group` /
`scatter`, DEF_LENGTHS `scene`, scan scopes `scene.*`); the twin test and the style-switch fixture cover them.

## The spike plaza re-expressed

Definitions: `defs/scene.json` (the place), `defs/planter_bed.json` (the spike planter without its per-copy
flower greeble), the spike's other 17 component definitions unchanged (`docs/plans/spikes/SE/defs`).
Rebuild: `bash docs/plans/evidence/E1/build.sh <fresh AGENT_ART_HOME>`; replies in `replies.txt`.

| | Spike SE (`se_plaza`, pixel units) | E1 scene (`e1_plaza`, metres) |
|---|---|---|
| Place definition | `plaza.json` 45 lines + `scene.json` 11 lines (layout of a layout), every y typed by hand (12 placements), coordinates x32 | `scene.json` 42 lines, one document: 26 placements, 4 repeats, 1 scatter of 800 flowers, 5 vista platforms in a group, a path, 3 figures; heights come from `on` / the ground |
| All definitions | 334 lines | 274 lines (components 211 + planter 10 + scene 42 + two fix patches 6 + check / export / views 5 one-liners) |
| Calls | about 60 while iterating; 30 in the final script (19 component calls, 11 for the place) | 28 in the final script: the same 19 component calls, 9 for the place (create, check, 2 fix updates taken from the replies, check, export, 3 previews) |
| Objects | 35 placements, flowers copied inside each planter (greeble) | 834 objects: 28 placed, 6 repeat copies, 800 scattered flowers |
| Triangles | 116,034 (plaza; 118,774 with the vista) | stored (unique) 40,612; drawn 95,334 including the 5 vista platforms |
| Flowers | 71k of 116k triangles, one copy per planter | one 60-triangle mesh, 800 GPU instances (48,000 drawn) |
| glb | 2.8 MB (plaza, `instances:true`: shared meshes, one node per placement) | 1.82 MB (plaza + vista, EXT_mesh_gpu_instancing: one node per placed model) + `e1_plaza.scene.json` manifest |
| Draw calls | 76 materials, one node per placement | 109 instanced (one per model and material), 82 if merged |
| Overlaps found | by eye, two rounds of moving things (about 10 calls) | by `check`: 8 overlaps, 1 floating lamp, 1 lamp off the deck on the first draft, each with its fix |

Honest notes:

- The line count drops less than the call count. The plaza is mostly unique objects, each still one line;
  the scene adds what the spike could not say (a path, 800 flowers, named objects, a vista group).
- The first draft carried the spike's own collisions (the canopy ribbons pass through two trees and a
  planter; benches touch the shelter and a cypress) plus two lamp copies off the deck from my path. `check`
  listed them with fixes. Two update calls cleared them. The fix moves suggested for the trees under the
  canopy were not the best direction for a concave object (one fix pushed the bed further under the
  ribbon foot); I moved those beds by hand in the first fix call, the second call was the fix as suggested.
- Flowers: 800 instead of the spike's roughly 1,200 per-planter copies; the stored cost is 60 triangles
  either way here, so the count is a design choice now, not a budget one.
- The sheets are the software renderer (as in the spike). `sheets/sheet_aerial_three.png` is one extra
  aerial through `renderer:"three"` (GPU, GTAO) on the same instanced build, to show the three.js preview
  draws the instances (95,334 triangles, 4.3 s); it is not part of `build.sh`. Eye-level shots, fog and the
  figure belong to E0.

## Sheets

- Before (the spike, copied): `sheets/before_aerial.png`, `sheets/before_eye.png`, `sheets/before_plan.png`.
- After: `sheets/sheet_aerial.png`, `sheets/sheet_eye.png`, `sheets/sheet_plan.png`, plus
  `sheets/sheet_aerial_three.png` (three.js renderer).
- Faults: `sheets/sheet_faults_before.png`, `sheets/sheet_faults_after.png`.

What they show: the aerial and eye sheets are the spike's cameras converted to metres and match the spike
frame for frame (tower, ribbon canopy, curved shelter, terrace and pool, planters with blossom trees, lamps,
landing pad and ship, a far platform). Differences: two lamps fewer near the landing bridge (the copies the
check removed), flowers spread over the whole soil of each planter instead of greeble domes, the north-east
planter and the west planter shifted out from under the canopy feet. The plan sheet now frames the plaza
(the spike's plan sheet had no vista; with the vista the default top view is all sky).

## Planted faults

`defs/faults.json`: a small scene on the spike platform with three planted faults: a bench pushed into the
info totem, a bench at 1.4 m with `on:false`, and nothing in the south-east quadrant. `check` reply (from
`replies.txt`):

```
overlap   bench_a x info, depth 0.31 m      fix {set:{bench_a:{move:[0,0,-0.413]}}}
floating  bench_b, gap 1.4 m                fix {set:{bench_b:{on:"below", at:[-6,0,9]}}}
empty_area SE (+x,+z), coverage 0, 16 x 14 m fix {add:[{type:"scatter", name:"fill_se", model:"se_lamp", count:6, min_distance:3.704, within:[..]}]}
coverage: NW 0.20, NE 0.27, SW 0.29, SE 0.00
```

The plan map in the reply shows `!` where bench_a meets the info totem. `defs/faults_fix.json` is the three
fixes pasted into one update; the next check passes (SE coverage 0.42). The fill uses the scene's most placed
model (here a lamp), which fixes the number but is not a design choice; the `or` line offers a feature at
the empty centre instead.

The faults sheets (top view and a south view from eye height): before, the south view shows bench_b in
the air at 1.4 m and the top view shows the bench_a/info pair touching and an empty south-east quarter.
After, bench_b stands on the deck, bench_a has moved clear of the totem, and six lamps fill the
south-east quarter. The overlap is 0.31 m, so it reads better in the check reply than in the pictures.

The final run of `build.sh` (34 calls, fresh home) reproduced every number above.
