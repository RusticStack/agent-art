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

## How the evidence is made

`node docs/plans/evidence/E1/run.mjs <fresh AGENT_ART_HOME> [plaza] [faults] [market] [landing]`. Every call
goes through the agent-art CLI; replies go to `replies.txt`, sheets to `sheets/` (three.js renderer). Fix
rounds follow the weak-model path: `check`, then one `update` with every fix the check printed, pasted as
given, until the check passes. No fix in this evidence was written by hand.

## The spike plaza re-expressed

Definitions: `defs/scene.json` (the place), `defs/planter_bed.json` (the spike planter without its per-copy
flower greeble), the spike's other 17 component definitions unchanged (`docs/plans/spikes/SE/defs`).

| | Spike SE (`se_plaza`, pixel units) | E1 scene (`e1_plaza`, metres) |
|---|---|---|
| Place definition | `plaza.json` 45 lines + `scene.json` 11 lines (layout of a layout), every y typed by hand (12 placements), coordinates x32 | `scene.json` 42 lines, one document: 26 placements, 4 repeats, 1 scatter of 800 flowers, 5 vista platforms in a group, a path, 3 figures; heights come from `on` / the ground |
| All definitions | 334 lines | 263 lines (components 211 + planter 10 + scene 42); the fixes are not written, they are pasted from the check |
| Calls | about 60 while iterating; 30 in the final script (19 component calls, 11 for the place) | 29: the same 19 component calls, 10 for the place (create, check, update, check, update, check, export, 3 previews) |
| Objects | 35 placements, flowers copied inside each planter (greeble) | 834 objects: 28 placed, 6 repeat copies, 800 scattered flowers |
| Triangles | 116,034 (plaza; 118,774 with the vista) | stored (unique) 40,612; drawn 96,054 including the 5 vista platforms |
| Flowers | 71k of 116k triangles, one copy per planter | one 60-triangle mesh, 800 GPU instances (48,000 drawn) |
| glb | 2.8 MB (plaza, `instances:true`: shared meshes, one node per placement) | 1.75 MB (plaza + vista, EXT_mesh_gpu_instancing: one node per placed model) + `e1_plaza.scene.json` manifest |
| Draw calls | 76 materials, one node per placement | 109 instanced (one per model and material), 82 if merged |
| Problems found | by eye, two rounds of moving things (about 10 calls) | by `check` on the first draft: 8 overlaps, 1 floating lamp, 1 lamp off the deck, 2 objects standing on the promenade path; two rounds of printed fixes cleared all of them |

Honest notes:

- The line count drops less than the call count. The plaza is mostly unique objects, each still one line;
  the scene adds what the spike could not say (a path, 800 flowers, named objects, a vista group).
- The first draft carries the spike's own collisions (the canopy ribbons pass through two trees and a
  planter; benches touch the shelter and a cypress) plus lamp copies off the deck from my path. Every fix
  printed was checked in memory before it was printed; pasting them cleared the scene in two rounds.
- Some printed fixes are legal but not what a designer would pick: one lamp copy is moved 17 m along the
  deck, and the info sign is moved 6.6 m to get off the promenade (both sideways moves hit the landing
  bridge). They pass the check; a human would probably delete the lamp and shorten the sign's move.
- The trees under the canopy now move with their beds (objects `on` a moved object follow it), so the
  fix moves only the bed; the earlier version of this evidence moved both by hand.
- Flowers: 800 instead of the spike's roughly 1,200 per-planter copies; the stored cost is 60 triangles
  either way here, so the count is a design choice now, not a budget one.
- Eye-level shots, fog and the figure belong to E0.

## The reviewer's market street and landing platform

Definitions: `defs/market/` (six components and the scene, pixel units) and `defs/landing/` (six components
and the scene, metres), both as the reviewer wrote them. `defs/market/scene_as_written.json` is the
reviewer's first draft unchanged (with `rotation`); `defs/market/scene.json` is the same with `rotate`.

Market street, the natural weak-model path (`replies.txt`, section market), 15 calls:

1. Six component creates.
2. create as written: `unknown option "rotation" on placement crate_pile (part 5) (did you mean "rotate"?)`.
3. create again with `rotate`: the shrubs stand on their own copy's bed (`on:"bed"` inside the repeated
   group), 3 issues: crates overlap three lamps, crate_pile has nothing of stall_3 under it, crate_pile
   stands on the road.
4. check, update with the printed fixes, check, update with the printed fixes, check: pass.
5. preview (three.js), export.

That is 9 calls for the place (create error, create, 3 checks, 2 updates, preview, export). Before the fixes
the same draft failed at create (`on "bed" is not an earlier placement`), the reviewer needed 27 calls, and
following the printed fixes literally deleted five of the six bed copies.

Landing platform, 12 calls (6 components, create, check, update, check, preview, export). The check found two
objects on the walkway: a pad light and one rail copy where the walkway meets the railing. The printed fix
moves the rail copy inward; a designer would remove it to leave a gap in the railing (`remove:["rail_e_2"]`
is one copy only now). Mirrored rail rows render correctly in three.js.

## Sheets

- Before (the spike, software renderer, copied): `sheets/before_aerial.png`, `sheets/before_eye.png`,
  `sheets/before_plan.png`.
- After (three.js renderer): `sheets/sheet_aerial.png`, `sheets/sheet_eye.png`, `sheets/sheet_plan.png`.
- Faults: `sheets/sheet_faults_before.png`, `sheets/sheet_faults_after.png`.
- Reviewer scenes: `sheets/market_street.png` (street view and top), `sheets/landing_platform.png` (aerial and top).

What they show: the aerial and eye sheets are the spike's cameras converted to metres (tower, ribbon canopy,
curved shelter, terrace and pool, planters with blossom trees, lamps, landing pad and ship, a far platform).
Differences from the spike: lamps moved or removed near the landing bridge by the fixes, flowers spread over
the whole soil of each planter, two planters shifted out from under the canopy feet, the info sign moved off
the promenade. The market street shows one shrub per bed, stalls with crates on the north walk and lamps on
both sides of the road. The landing platform shows the ship on the pad, the light ring, crates beside the
booth, rails on all four sides (two rows are mirror copies) and the walkway lights.

## Planted faults

`defs/faults.json`: a small scene on the spike platform with three planted faults: a bench pushed into the
info totem, a bench at 1.4 m with `on:false`, and nothing in the south-east quadrant. `check` reply (from
`replies.txt`):

```
overlap    bench_a x info, depth 0.31 m   fix {set:{bench_a:{move:[0,0,-0.447]}}}
floating   bench_b, gap 1.4 m             fix {set:{bench_b:{on:"below", at:[-6,0,9]}}}
suggestion SE (+x,+z) is empty (coverage 0, 16 x 14 m free around [8.69, 6.7]): place something there,
           or mark it open on purpose: update {scene:{open:[[[0.69,-0.3],[16.69,-0.3],[16.69,13.7],[0.69,13.7]]]}}
```

The two fixes pasted into one update give a passing check; the empty quarter stays a suggestion (it is not
an error, and the checker no longer invents a filler). `defs/faults_feature.json` follows the suggestion with
a planter, a tree on it and a bench next to it; the next check has no suggestion. The faults sheets: before,
bench_b hangs in the air and the south-east quarter is empty; after, bench_b stands on the deck, bench_a is
clear of the totem and the new planter group fills the quarter.

## Review fixes (coordinator's list)

Repro scripts: `C:\dev-overflow\claude-tmp\E1\fix\` (copies of the reviewer's probes pointed at this branch).
Covering tests: `test/scene-review.test.js` (18 tests, all failing on the code before these fixes and passing
after), the mirrored-instance test in `test/preview3-browser.test.js`, and the updated `test/scene.test.js`.

Performance (reviewer's probe, same machine, `probe/perf50.mjs`): 5,000 objects create 0.6 s, check 0.8 s,
export 0.1 s (was 4.0 / 3.2 / 3.9 s); 50,000 objects create 4.7 s, check 5.7 s, export 1.9 s (was 340 / 325 /
402 s). Check pages come from a cache keyed by the scene's content hash (memory and
`AGENT_ART_HOME/cache/scene-check/<name>.json`), so paging never rebuilds.
