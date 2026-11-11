# E0: preview for places, before and after

The scene is the SE spike plaza (`docs/plans/spikes/SE/build.sh`), rebuilt in a scratch `AGENT_ART_HOME`, with a
60 km cloud sea box added under it (`model_cloudy.json`: the scene plus a 60000 x 40 x 60000 px box at y = -4340).
Sizes are px (32 px = 1 m), the same as the model.

## Before (the spike)

`before_eye.png`, `before_plan.png`, `before_aerial.png`. Three separate calls, each with cameras the agent worked out
by hand (pos, look, fov), a hand-written sky, no fog, no scale reference. A ground or sea plane that reaches behind the
camera was dropped, so there was no cloud sea at eye level: the pink gradient below the platform is the mood sky's
ground colour, not a surface.

## After (one call per renderer)

`after_software.png` (`call_software.json`) and `after_three.png` (`call_three.json`). Each call is
`shots: ["eye", "plan", "aerial"]` plus one free camera (`views`, "cloud sea") on the landing pad edge looking out
over the sea, `fog` (pink haze, 700 to 12000 px), a dusk `sky`, and `figure: true`. The software call also has the
spike's `mood`. The reply lists every camera (pos, look, fov, what it aims at), the footprint, the floor level, the
walkable areas, the figure positions and the fog.

Run with `AGENT_ART_HOME=<scratch> node bin/agent-art.js tool art_model @call_software.json --out after_software.png`
after `model_cloudy.json`. Software 14 to 19 s (118786 triangles, six 448 px tiles, with other jobs running on the
machine), three.js 12 s on the GPU.

## How it reads

Software:
- Eye 1 (mass centre, from the landing pad) shows the tower, the garden sign, the canopy and a figure about 4 m in
  front of the camera. The figure is big and a little comic (orange torso, dark legs) but it does what a scale figure
  should: the tower is clearly many figures tall.
- Eye 2 (tallest structure, from under the canopy ribbons) is dominated by the ribbons. The tower, two trees and a lamp
  are readable below them. A weaker frame than the other two.
- Eye 3 (mass centre, from the west side) reads well: planter, figure, trees, a bench, a lamp, the far terrace.
- Plan: the whole platform and the landing pad, a 20 m scale bar bottom left, a north arrow top right, the sea as the
  pink backdrop.
- Aerial: the whole footprint inside the frame with room around it. The tower is the tallest thing, as expected.
- Cloud sea: the vista platform floats over a pale plane that fades into the haze. This is the case near-plane clipping
  fixes: the sea reaches behind the camera and is drawn as a surface. The sea and the sky meet in almost the same
  colour (sky ground = fog colour), so the horizon is soft.

three.js:
- Same cameras, same fog numbers, same figure spots (the reply is identical apart from the renderer line).
- Lighting is the preview's `exterior_day` (cool daylight, soft shadows, AO), not the spike's warm `mood`, which stays
  software-only. So surfaces are whiter and cooler, the plan background is lilac (the sea lit by cool light), and the
  eye views have the three.js shading and ambient occlusion. The fog and sky colours match the software sheet closely.
- Cloud sea: the sea has a faint horizon line where the 60 km box ends (about 940 m away). That is how it should look.
- The plan is orthographic, no fog, with the same scale bar and north arrow (drawn in Node over the three.js tile).

## What is not fixed

- In one trial view in software (a camera on the deck edge a few metres from the tower, looking down at the deck)
  a deck surface showed scanline z-fighting stripes, probably two coplanar layers in the spike model. It does not
  appear in these sheets and was not caused by clipping (the same stripes show with the sea box removed).
- Eye 2 is the weakest of the three automatic eye views. The picker avoids views that are mostly an adjacent surface
  (near fraction above 35 per cent of the probe) but a canopy overhead is not adjacent, so it passes.

## Review fixes (round 2)

Before and after sheets of the same call (software, 256 px tiles, shots eye, plan, aerial, walk x3, figure on), made
with the committed round-1 code and with the fixed code. Scenes are in this folder (scene_*.json).

- review_hangar_before / _after: a 30 x 20 x 8 m hangar with a roof. Before, every eye and walk frame stood on the roof
  (y 10.1 m) and the plan and aerial showed a grey lid. After, the eyes stand 1.7 m over the floor, inside, looking at the
  ship; plan and aerial are a section (cut at 1.7 m over the floor: walls, ship and crates show, the roof is gone). The
  reply says "floor_choice: guessed, no walk area is tagged: covered floor (interior) at 0 m, 526 m2, ceiling 8 m above;
  roof slab at 8.4 m, 625 m2 skipped; override: floor:<height> or at:[x, z]" and "section: plan and aerial are cut at
  1.7 m ... cut:false keeps the roof".
- review_corridor_before / _after: a 2.5 x 30 x 3 m corridor. Before, two of three eyes were on the roof (y 4.9 m). After,
  all eyes and the three walk frames are inside, looking down the corridor, with a figure beside the line of sight.
- review_terrace_before / _after: stepped terraces with stairs. Before, the last walk frame looked off the edge (nothing
  drawn). After, the frames stay on the ground ring and the last one looks at the terraces; one eye stands on the
  3 m terrace and is labelled L2 (the reply lists 3 levels).
- review_cloudsmall_before / _after: a 20 x 14 m deck over a 2 km cloud plane. Before, the footprint was 2 km, the eyes
  and figures stood on the cloud (y -117 m). After, the plane is left out (a note says so), the footprint is the deck and
  everything stands on the deck.
- review_spike_software_before / _after and review_spike_three_before / _after: the spike plaza (se_cloudy) with the
  reviewer's arguments. The plaza has no roof over its deck, so nothing is cut and the shots stay on the deck; eye 3
  moved to a raised planter edge. Both renderers show the same shots, positions and floors.

Not changed: the spike layout scene (se_scene) still reports size_m [0, 0, 0] in the budget action after merging
next/3d (instanced model parts have no bounds). Q1 owns that.
