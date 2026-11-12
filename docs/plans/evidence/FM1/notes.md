# FM1 form modelling: handover (running)

Branch `wp/FM1-form-modelling` (from `next/3d`). Schema written to `briefs/blueprint-spec.md` under "FM1 additions" for DS1.

## State
- A done: `src/model/form.js` (form part `{type:"form"}`; points, faces, ridges hard / soft, mirror x with `_m` / `_l`->`_r` twins,
  loft / fan / strip / grid, ops extrude / inset / subdivide / bevel, consistent outward winding, open / non-manifold /
  self-intersection / non-planar reports with ids and a fix, thickness, wire (+ only), booleans between masses, hidden masses).
  Action `form` in `src/formops.js` (store on blueprint.form, merge / remove, report). Test `test/fm1-form.test.js`.
- C done: overlay over a camera's image (`form {overlay}`), and the tester camera bugs: compare perspective returns
  `preview_view` (pos, look, up, fov vertical, offset) + `preview_size` that preview renders exactly (software and three);
  preview `size:[w,h]` / `width`+`height` / `aspect`; marked-pair fit (`compare pairs`); roi / mask; hints as bounds
  (`hint_tol`); confidence + note; JPEG (`src/jpeg.js`, baseline); `frame:[part ids]`; notes for unread view keys;
  `create overwrite` keeps the blueprint; blueprint `next` names build_hull for multi-view drawings; path `round` note in
  build_hull facets / smooth. Test `test/fm1-camera.test.js`.
- B done: `src/model/formcam.js` (camera model, DLT + LM fit from pairs, picks: symmetry, plane, line, ray depth, surface,
  triangulation; refusals for grazing / parallel solves; reprojection). Test `test/fm1-edit.test.js`.
- D done for form masses: `src/model/formedit.js` (move, slide, scale, pull, split, collapse, flip_edge, extrude, inset, bevel,
  add_ridge, shade, add / delete face, add_point), picks by view or camera, stored in `form.edits`, replayed by the part, undo.
  `to_form` converts any part (build_hull / sculpt / build_layers output included) into a form mass. Edits directly on
  build_hull / sculpt / build_layers without to_form: not done.
- E partly: detail on named faces (recess, plate, frame, shell, pipe, rail, groove). Not done: the existing skin detail
  (layers paths, slats, decals, form-following wear, material library `lib`) addressed by form face ids.
- Cockpit asks: form masses as room items (`items:[{kind:"form", mass}]`, `src/arch/kit.js`), wire tubes. Room bugs left to the
  other agent as instructed.

## Validation (2026-11-12)
- fm1-form 12, fm1-camera 5, fm1-edit 4: pass. v3d-*, t2-*, blueprint*, llms, style, tokens, quality, k1-limits, k2-help,
  model3d: pass after the fixes listed in the commits. Limits golden by name: pass. build:ui, vitest, check:ui, check:build:
  ok (lazy viewers 54.5 / 55 kB unchanged; web/ and packages/three untouched).
- Full suite (every file but test/limits.test.js): 1306 tests, 1303 pass, 2 fail (both kit-kind tests, fixed after and re-run green:
  b1-arch, t3-places). t3-places B8 now skips kind "form" like "model" (it places authored masses, no own bevel).
- Tool list cap 47060 -> 47131 (+71: the action enum entry "form" and one description phrase).
- Cost: a 280-face mirrored pod is 5.4k characters with loft, 8.5k with every face written (about 1.5k / 2.4k tokens).

## Gaps (next round)
- E: existing skin detail (layers paths, slats, decals, wear, material lib) addressed by form face ids; per-face lib materials.
- D: edits addressed straight onto build_hull / sculpt / build_layers output (today: to_form first, then edit).
- B: camera fit from vanishing lines inside the form action (compare has the silhouette and pair fits; bpperspective has
  vanishing points but is not wired to form cameras).
- C: overlay diff is edge based; no silhouette IoU in the form overlay (compare gives it).
- Bevel on a chain of edges is per edge (sequential edits); no rounded (multi-segment) bevel.

## Files touched outside my own
src/model/registry.js, build.js, style.js, blueprint.js (form-only blueprint), buildhull.js (round note), compare2.js,
src/meshops.js, modelops.js, mcp.js (action enum + one description phrase), raster3d.js, preview3/{cameras,model,options}.js,
blueprintops.js (next), arch/kit.js, docs.js, model/help3d.js.
