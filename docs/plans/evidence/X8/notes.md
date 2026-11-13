# X8 camera fit and trace: running handover

Branch `wp/X8-camera-trace` from `next/3d` 0443df3 (next/3d has not moved). Tests: `test/x8-camera-trace.test.js` (18).
New files: `src/model/cuefit.js`, `formtrace.js`, `formvisible.js`, `formsculpt.js`, `formsafe.js`. Small edits:
`formcues.js` (fitCues calls the new solve; the X5 solve stays as `fitCuesLinear`), `formops.js` (trace, visible,
sculpt path, to_form style sculpt, overlay occlusion line), `form.js` (trace / sculpt / notes / tone step plumbing,
recess depth guard), `formgen.js` (facet size near features + warning, prism planarise), `facettone.js` + `build.js`
(per-face tone step `tstep`), `style.js` (model_form `trace`, `visible` classified as not lengths), `docs.js` (form help).

## State per item
1. Cue fit: done. One Levenberg-Marquardt solve over every cue in pixels; symmetry plane upright, floor yaw solved,
   `principal:"solve"|[u,v]`, circle / right_angle / rect / length list, `ground:{a, b}`, `check:[..]`, `dof`, notes.
   The camera's distance from the symmetry plane is the scale gauge (fixed); `centre` sets the floor height.
2. Trace: done. `form {trace:{cam, mass, polys, ridges, tone_from}}` stores the drawing + a camera snapshot on the
   mass; every build cuts the surface along camera planes (visible pieces only), merges the faces inside a polygon into
   one facet `<mass>.<id>` (tone step), lines become hard ridges, mirrored masses repeat drawings wholly on the seen half.
   Limits: a polygon across a crease merges into one bent facet (the crease is lost inside it); a drawn line that
   stops inside a face runs on to that face's nearest corner; tone_from estimates the key light from the traced facets
   themselves (2 facets of different normals explain each other: use 3+).
3. Facet no-ops: done (size range read at the face point nearest the features; `faceted.warning` with a size that works).
4. Visible: done (`form {visible:{cam}}`, overlay `occlusion` line; z-buffer at 400 px; see-through masses never cover).
5. Sculpt: done for side outlines (`sculpt:{outline|path, width, crown, chamfer, facets}`, `to_form style:"sculpt"`).
   Not done: a width that varies across the drawing other than per outline point; a front-view outline.
6. Skew prism / raked frame: done (best-plane base with reported shift; recess depth reduced to stay inside, reported).

## Measured (synthetic cues, uniform marking noise)
- 1a ship-like (fov 20.8, 7 deg yaw, 3 short pairs close together, 1.5 px noise): yaw 7 +- 0.5 deg, worst pair residual
  under half of the old solve's (about 0.7 vs 1.8 px), fov +- 0.3 deg, position +- 0.2 m, lifted pairs within 6 cm,
  all above the floor.
- 1b level camera, offset [-0.119, 0.723], fov from 10 rim points (no fov given): offset +- 0.004, fov +- 1 deg,
  position +- 5 cm, rms under 1 px. The old centred solve with fov 62 puts the camera over 1 m off.
- 1c parallel uprights + one floor family: fov +- 1 deg from a right angle, a square, an ellipse; +- 1.5 deg from two lengths.
- 2 trace: reprojection of drawn corners 0 px (lifted along their rays); facets closed, no self-intersections.

## Evidence
`item2-trace-overlay.png` (drawn facets cut into a block, ridges orange; hidden mirrored flank shows through as lines),
`item2-trace-preview.png` (facets with their tone steps, both flanks), `item5-sculpt.png` (a sculpted handle).

## Validation
See the final report (suite log `C:\dev-overflow\claude-tmp\x8\suite.log`). `test/style.test.js` "registry discovery"
fails on actions asset_dress, fx_*, planet_* that have no ACTION_ARGS entry: not touched by X8.
