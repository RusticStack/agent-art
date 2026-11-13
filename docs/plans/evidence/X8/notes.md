# X8 camera fit and trace: running handover

Branch `wp/X8-camera-trace` from `next/3d` 0443df3. Tests: `test/x8-camera-trace.test.js`.

## State
- Item 1 (cue fit): done. `src/model/cuefit.js` (new) is one Levenberg-Marquardt solve over every cue in pixels;
  `fitCues` in `src/model/formcues.js` calls it (the X5 vanishing-point solve stays as `fitCuesLinear` and is the
  start). Symmetry plane held vertical, the model's yaw against the floor lines solved (`solved.floor_yaw_deg`),
  `principal:"solve"|[u,v]`, `circle`, `right_angle`, `rect`, `length:[..]`, `ground:{a, b}` (3+ lines per family),
  `check:[..]` hold-out cues (`check_px`), `dof:{unknowns, constraints, spare}`, notes for exactly determined cues,
  one mirror pair, pairs under the floor, a centred solve that fits badly. The camera's distance from the
  symmetry plane is the scale gauge (fixed); `centre` sets the floor height (where it meets the symmetry plane).
- Item 3 (facet no-ops): done. `formgen.js` reads a size range at the face point nearest the features (corners, edge
  middles, centre); `faceted.warning` when nothing splits, with a size that works.

## Measured (synthetic, marks with uniform noise)
- 1a ship-like (fov 20.8, 7 deg yaw, short pairs, 1.5 px noise): yaw 7 +- 0.5 deg, pair residuals under half of the
  old solve's, fov +- 0.3 deg, position +- 0.2 m, lifted pairs within 6 cm and above the floor.
- 1b level camera with offset [-0.119, 0.723], no fov given (rim of a circle): offset +- 0.004, fov +- 1 deg,
  position +- 5 cm, rms under 1 px. The centred solve with fov builds a camera over 1 m off.
- 1c parallel uprights + one floor family: fov +- 1 deg from a right angle, a square, an ellipse; +- 1.5 deg from two
  lengths.

## Next
Items 2 (trace), 4 (visible), 5 (sculpt), 6 (skew prism); help text in `src/docs.js` sections; smoke renders.
