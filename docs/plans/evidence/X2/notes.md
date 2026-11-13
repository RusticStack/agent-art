# X2: round-two tester bugs (weapon, ship, cockpit reports)

## Handover
Branch `wp/X2-round2-bugs` from `next/3d` (8eba42a; next/3d had not moved at the end, so no merge was needed).
Tests: `test/x2-tester-bugs.test.js` (one test per fixed item). Tool list unchanged (quality cap 47131, growth 0).

Fixed (weapon report numbering):
- #1 decals / lines / staged recesses on a host wholly below depth 0 were built inside it: the depth[1] face now
  always looks toward +depth; such a host takes the decal or line on both faces (`src/model/blueprint.js`).
- #2 a holed part with chamfer sections filled its hole: the cause was form wear, not the loft. A cavity face
  rebuilt as a wear gradient re-triangulated a keyhole face without its opening. A rebuilt face must keep its area,
  else the flat face stays (`src/model/wearform.js`). A trimmed loft keeps a small height on a ring at a pointed tip
  (it left an open sliver) (`src/model/bpsection.js`). Test: holed receiver with chamfer sections and wear, a wrap
  over it, a frame: each closed, the holes open.
- #3 form overlay draws and scores the whole built model (`overlay_drew`); placement scores
  `outline_on_photo_edges` / `outline_offset_px` beside the edge scores (cockpit d, ship e).
- #4 camera fit with no mass, or no model; hidden masses do not steer `next`. Fit (ship a): the starting camera is a
  prior with 6+ pairs too; principal point centred unless a free one fits clearly better or `fit.cropped:true`;
  `fit.fix_offset` documented; upside-down / under-`fit.ground` cameras never chosen; the form fit refuses rms over
  3% of the diagonal and lists the worst pairs (`fit.strict:false` keeps the old note); residuals in every reply.
- #5 patch order remove, put, set, replace, add; `replace:{side:[whole items]}` in place.
- #6 thin concave plates as blobs: same root cause as #2 (wear gradient on a concave cap); test on U, C, N, arc.
- #7 sheet: `sheet:{views}` on a blueprint call is stored and drawn; `sheet:{path}` written on every route; cameras
  `{fit:"<form camera id>"}` or a fitted camera object (up, offset, size: framed exactly as the image) in sheet views
  and preview views (cockpit c); `focus:[ids]` frames named parts before zoom; JPEG underlays (cockpit b); depth strip
  labels merged per cluster, at most 30, with a note.
- #8 layering leaves out ground parts (`ground:true` or a thin part covering most of the drawing) and is per group.
- #10 a rod / stack placed by `x_at` alone is 2 r wide.
- Help (form section, sheet, patch, depth): merge is top-level, fitted cameras as views, overlay scores, fit options.
- Cockpit a: look match renders at the reference's aspect ratio when no size is given (a manual three.js run with a
  given size showed the same framing in reference / before / after; the reported zoom was not reproduced with size).
- Ship d: a form-only blueprint's next step is preview; the class warning names the class that fits.

Not done: #9 staged depth defaults, #11 material count cap, #12 cast-shadow light estimate, #13 compare inside the
model's silhouette mask (the overlay placement score covers part of it), stencil decal style, sagging cable,
faceted cloth primitive; ship b (stored presentation with env: stored and resolved correctly server-side in a
repro with the tester's exact presentation; the drop must be in the page or reply summary, not found), ship c
(point light glow), ship f (hangar walls).
