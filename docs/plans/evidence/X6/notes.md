# X6: round-three tester items (an object with loose pieces on a cloth mat)

## Handover
Branch `wp/X6-weapon-scene` from `next/3d` (e07a02d). Tests: `test/x6-weapon-scene.test.js` (made-up blocks on a
thin sheet, bars on a grey card; the browser tests skip only when no Chromium is installed). Smoke renders: run the
test file with `X6_EVIDENCE=docs/plans/evidence/X6`. Every item was reproduced as a failing call first (the tester's
call on neutral shapes), then fixed.

All nine items done:
- 1 Light estimate with the ground as a model part (`src/preview3/lightground.js`, `src/model/partfilter.js`). Root
  cause: the shadow reader only took ground pixels that no model triangle covered, so a mat part left 0 px. Now the
  receiver is ground:"<ids>" or the parts / blueprint paths / form masses with ground:true (used when the call gives
  no ground). Its plane is fitted (a vertical mat in a side-view blueprint works), the tone across it is fitted
  robustly (falloff ratio and the side it brightens toward, in model and image words), the shadow is what is darker
  than that fit, the casters are projected onto the plane. Reply adds dir, falloff, receiver, ground_parts. The
  silhouette scores leave the ground parts out (mask_share was 1).
- 2 Lights aimed in image terms (`src/preview3/aimlight.js`): light / env.sun / presentation light take
  from_view:{cam, shadow:{tip, base, top?}} | {cam, toward:[u,v], elevation} | {cam, from:"upper left", elevation};
  converted to dir (azimuth / elevation for the sun) and echoed in `aimed` with where the shadows fall. A spot light
  existed; the pool light is X4's.
- 3 hide / only at rest (`filterDef`). Root cause: only posed and place previews read them. Now every preview at rest
  (turntable, match, env, both renderers), form overlay:{hide}, design sheet sheet:{hide}, compare {hide}. Hiding a
  part hides its children, cutters and the decals drawn on it. frame takes "id1,id2" and blueprint path ids. The
  turntable reply `turntable` states cells, cell width and sheet size and how to change them.
- 4 to_form: path ids ("grip" = "bp:grip"), cuts aimed at the part carried into the mass, the cutters hidden with it
  (root cause of the unrelated error: the hidden target left its cutter aimed at nothing). form {list:"parts"}.
- 5 revolve axis outside the outline warns with the likely axis; stamps_grew says how each stamp grew from at;
  a stamp reaching past its host warns (`src/model/bpfix.js` blueprintWarnings).
- 6 auto_fixed: ids snake_case once lowered (references follow), bevel over half the depth clamped, revolve x_at
  without x_w; a rejected store lists every path's problem (normBlueprint stopped at the first).
- 7 build_layers `thickness` for weapon classes (`src/model/bpwidth.js`): overall thickness, thin parts by role
  against real widths (also in the blueprint help); width:w and section:{w, c, cb, shape} shortcuts.
- 8 polymer / gunmetal / dark_anodised: darker base, tighter specular (polymer: thin clear coat). edge_highlight on
  bevelled paths / parts (`src/model/edgehl.js`; plate chamfer bands tagged rim). Smoke: polymer face 18 vs card 103
  luminance; chamfer 63 -> 114 with edge_highlight 0.45 (showroom). Evidence item8-*.png.
- 9 compositions (2+ placed models) judged on the sum of their class budgets; the design review leaves ground:true
  paths and their markings out; stored set:false honoured (resolveSet stored it as null, so the look's studio floor came back); "void" was already a set kind (kept as is).

Evidence: item1-match-ground-part.png (reference, before, after; the after panel is over-exposed by match's existing
exposure / sky estimate on a saturated red mat: X5 owns "match not applying worse suggestions"),
item3-turntable-hide-mat.png, item7-before-thin-turntable.png / item7-after-widths-turntable.png,
item8-before-old-materials-no-highlight-showroom.png / item8-dark-bars-showroom.png / item8-dark-bars-dusk.png.

Validation (after merging next/3d with X4, 46b8f09): full suite 1428 tests, 1427 pass, 0 fail, 1 skipped (126 files,
every test file but test/limits.test.js); limits corpus golden pass; vitest 992 / 992; check:ui and check:build pass;
preview bundle 812.8 / 972.8 kB (972.3 before the X4 merge, unchanged by X6); tool-list cap unchanged at 47131 (no
schema change).
