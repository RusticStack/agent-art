# X6: round-three tester items (an object with loose pieces on a cloth mat)

## Handover
Branch `wp/X6-weapon-scene` from `next/3d` (e07a02d). Tests: `test/x6-weapon-scene.test.js` (made-up blocks on a
thin sheet; the browser tests skip only when no Chromium is installed). Smoke renders: run the test file with
`X6_EVIDENCE=docs/plans/evidence/X6`.

Done so far:
- 1 Light estimate with the ground as a model part (`src/preview3/lightground.js`, `src/model/partfilter.js`): the
  receiver is ground:"<ids>" or the parts / blueprint paths / form masses with ground:true (used when the call gives
  no ground). Its plane is fitted (any orientation: a vertical mat in a side-view blueprint works), the tone across it
  is fitted robustly (falloff ratio and the side it brightens toward, in model and image words), the shadow is what
  is darker than that fit, the casters are projected onto the plane. Reply adds dir, falloff, receiver, ground_parts.
  The silhouette scores leave the ground parts out (mask_share 1 before).
- 2 Lights aimed in image terms (`src/preview3/aimlight.js`): light / env.sun / presentation light take
  from_view:{cam, shadow:{tip, base, top?}} | {cam, toward:[u,v], elevation} | {cam, from:"upper left", elevation};
  converted to dir (azimuth / elevation for the sun) and echoed in `aimed` with where the shadows fall. A spot light
  existed; the pool light is X4's.
- 3 hide / only at rest (`filterDef`): preview in every renderer (turntable, match, env), form overlay
  (overlay:{hide}), design sheet model underlay (sheet:{hide}), compare. Hiding a part hides its children, cutters
  and the decals drawn on it. frame takes "id1,id2" and blueprint path ids. Turntable reply `turntable` states cells,
  cell width and sheet size and how to change them (size up to 2048 per cell).
- 9b stored presentation set:false / "void" / "none" is honoured (it was stored as null and the look's studio floor
  came back).
