# X2: round-two tester bugs (weapon, ship, cockpit reports)

## Handover (running)
Branch `wp/X2-round2-bugs` from `next/3d`. Tests: `test/x2-tester-bugs.test.js` (one test per fixed item).

Done:
- #1 decals / lines / staged on a host wholly below depth 0: the depth[1] face always looks toward +depth; such a
  host takes the decal or line on both faces (`src/model/blueprint.js` lineParts / stagedCutters).
- #2 holed parts with chamfer sections: the hole was filled by form wear (a cavity face rebuilt as a gradient
  re-triangulated a keyhole face without its opening). Rebuilt faces must keep their area, else the flat face stays
  (`src/model/wearform.js`). A trimmed loft also keeps a small height on a ring at a pointed tip (it left an open
  sliver) (`src/model/bpsection.js`). Test: holed receiver with chamfer sections + wear, a wrap over it, a frame.
- #3 form overlay draws and scores the whole built model (`overlay_drew` in the reply); placement scores
  `outline_on_photo_edges` and `outline_offset_px` beside the edge scores (cockpit d).
- #4 camera fit with no mass or no model; hidden masses do not steer `next`. Fit: the starting camera is a prior
  also with 6+ pairs; principal point centred unless a free offset fits clearly better or `fit.cropped:true`;
  upside-down / under-`fit.ground` cameras never chosen; the form fit refuses a fit with rms over 3% of the image
  diagonal and lists the worst pairs (`fit.strict:false` keeps the old note); residuals always in the reply (ship a).
- #5 patch order remove, put, set, replace, add; `replace:{side:[whole items]}` in place.

Next: #7 sheet, #6 concave thin plates, #8 flat warning, #10 rod x_w, #11 materials, help, ship b-f, cockpit a-b.
