# Z3: limits of places, effects and cross-cutting items

Branch `wp/Z3-limits-places-fx`. All cases are made up (`test/fixtures/z3-places.js`: a landing pad place at three
richness levels, a single-seat cockpit).

## Handover (state per entry)

| Entry | State | Test | Numbers |
|---|---|---|---|
| P1, P6 | fixed | `test/z3-critique.test.js` "Z3 P1 P6: three richness tiers..." and "Z3 P1: the reply names what is missing..." | tiers before: 51 / 77 / 81. After: 51 / 76 / 94 to 96. Richness 4 / 39 / 85 to 89 |
| P2 | fixed | `test/e5-dressing.test.js` (tolerance back to 6, floor within 2%) | floor 1460 vs 1464 m2 (was 1499 vs 1464); score 80 vs 80 |
| P5 | partly | `test/z3-critique.test.js` "Z3 P5: ..." (two tests) | rounded hedge and plain bed pass (were 74% and 85% sharp). A kerbed bed passes with `kerb:{bevel:0.02}` (share 21%). The default kerb stays square and is still flagged |
| P4 | fixed | `packages/three/test/z3-near-lamp.test.js` | light on the lamp's own head: over 250 before, under 5 now; floor light the same (0.54) |
| F3 | not done | | not started |
| F5 | not done | | not started |
| X4 | fixed | `test/z3-scene-remove.test.js` (3 tests) | reproduced: a name given twice in `remove` took a sibling out |
| X1 | not done | | measured only: lazy viewers 54.5 of 55 kB gzip |
| X2 | fixed | `test/quality.test.js` reads `test/tool-list-size.json` | 47147 characters on this branch; 47229 after the merge of next/3d (their +82) |
| P3 | verified, two faults fixed | `test/z3-plan-verify.test.js` "Z3 P3: ..." | plan compare 0.78 to 0.93; used 0.78 vs 0.06 for bare boxes |
| P7 | verified, one fault fixed | "Z3 P7: ..." | buildings compare 0.963 over 22 views; worst facade 0.60 |
| P8 | verified | "Z3 P8: ..." | 9 far blocks, 9 figures, 2 holograms |
| X3 | verified, look is poor | "Z3 X3: ..." | room compare 0.969; 14986 triangles |

## What changed, by entry

### P1 and P6: the place score
The old score was "no defect found". It is still reported, as `measures.defects`. The score is now
`min(defects, 60 + 0.4 x richness)`. Richness (0 to 100) is the weighted mean of seven cues: forms 3, floor 2,
layers 2, variety 1.5, planting 1.5, life 1.5, density 1.5. The forms cue counts distinct faces per 100 m2 on each
big built form. It is left out when a place has no big form.

A multiplying factor was tried first. It broke the eye-ranked order of the 18 places in
`test/scene-critique-order.test.js`. A search over weights found no linear mix that keeps that order. The cap does.

The reply names what is missing as findings of check `richness` (weight 0, so they do not lower `defects`): plain
boxes, a plain floor, missing depth layers, few kinds, thin planting, no life. Each has what to draw.
`measures.richness` is one line: `"85 (score cap 94): forms 0.51 floor 1 layers 1 ..."`.

Places built from a plan are now read for what they are. Skyline parts are a backdrop (the floor was 2988 m2 with
the far roofs counted, now 1853). Crowd parts are figures. Drawn trees are plants (the rich place said "no plants").

### P2: one floor measure
A one-model place now reads the walk areas its root parts mark, the same as a scene. Big placed things (over 4 m)
mark the floor under their triangles, not their whole box. The tolerance is back to 6.

Left over: `solid` still differs between the two forms of one place (0.02 vs 0.18).

### P5: sharp edges on plants
Foliage edges are counted (`foliage_len`) and not judged. Trunk, kerb, pot and soil are still judged.
The flower bed kerb has a new option `kerb:{bevel}` (a length; top chamfer).

Not fixed: the default kerb is still square, so `kerb:true` is still flagged. A chamfer by default in the smooth
style only breaks the twin rule of `test/style.test.js` (pixel and smooth build the same geometry). A chamfer in
both styles changes pixel output. So it is an option.

### P4: the lamp at the camera
Two causes, both measured on the landing place at night (`p4_night_after.png`):
1. The real light of a lamp stood 0.15 m under its own head. The head and arm took about 1000 times the light of
   the floor. It now stands a quarter of the way down (0.15 to 1.5 m). `createLamps(root, {drop:0.15})` is the old
   place. This was most of the flare.
2. An emissive surface within 2.5 m of the camera is held at 1.15 bloom thresholds, easing to full at 12 m.
   New env field `near_cap` (0 = off). `p4_night_cap_off.png` is the same view with `near_cap:0`.

### X4: removing objects from a scene
Reproduced: `remove:["a","a"]` took a sibling of `a` out. Keys are now deduplicated. Removing every object without
`add` is refused with a message (a model needs parts), not a crash.

### X2: tool-list size
`npm run tools:size` prints the measured and stated size. `npm run tools:size -- --write` updates
`test/tool-list-size.json`. The cap test reads that file and stays exact. Other branches that edit the old literal
in `test/quality.test.js` will conflict once: take this side and run the `--write` form.

### P3, P7: drawn plan and buildings
Fault 1 (fixed): a building in `blueprint.buildings` with its own `tiers` and no `at` was built at the plan origin,
not on the zone that names it. In the first render both buildings stood on the landing pad. It is now centred on
its zone, and the build notes say so. `at:[0,0]` keeps the drawn coordinates.

Fault 2 (fixed): plan compare wanted a building's top at exactly the zone height, within 0.1 m. A drawn building
has setbacks, a parapet and a roof kit, so both buildings matched 0. A zone that names a drawn building now matches
where something between half and one and a half times as tall stands.

Fault 3 (fixed): `compare views:["buildings"]` ignored the plan zones and scored 0 once buildings stood on them.

Left over: footprint `size_diff_m` counts tall neighbours (trees, lamps) inside the search box. The worst facade
view scores 0.60 ("model extra here" at three windows of the short terminal wall).

### P8, X3
The plan drives the skyline, the crowd and the holograms as documented. The cockpit builds every item.

## Smoke renders (opened)
- `proof_pad_dusk_haze.png`: the rich place at dusk with haze, three views (three quarter, opposite side, eye).
- `tier1_boxy_dusk.png`: the dressed slab with two boxes (score 76).
- `p4_night_after.png`, `p4_night_cap_off.png`: night eye views.
- `p3_plan_compare.png`, `p7_buildings_compare.png`: compare overlays.
- `x3_cockpit.png`: seat eye and the view back from the windscreen.

## What the proof still lacks next to the reference look
- The buildings are pale boxes with windows on some walls and blank walls on the rest. No large curved forms, no
  structure that reads as designed.
- The skyline is nine identical window-grid blocks. From above they sit on the cloud sea like pasted cut-outs, and
  one fills a third of the frame.
- One material everywhere: pale paving and pale walls. No colour accents, no panel breakup at large scale, no
  signage or livery.
- The crowd figures are three stacked boxes each.
- A dressing piece near the queue glows white hot at dusk and at night. It is a second bloom fault, not the lamp.
- The cockpit reads as an office booth: flat walls, flat windows, a desk for a dash. No curved canopy, no frame
  that follows a hull.
- Trees and lamps are the only vertical accents between ground and buildings. No mid-size structures (gantries,
  jet bridges, canopies, vehicles).

## Other things seen, not fixed
- Ramp warning wording: "1:12 is steeper than 1:12".
- A model warning about `holes` in metres on room walls is misleading.
- Landmark names merge tall trees and buildings ("tall part at ...").
- One dressing lamp on the terrace stands right against the terminal wall.
