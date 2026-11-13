# INT7: merge of X8 (camera cue fit, trace, visible, sculpt) into next/3d (X7)

## Handover
Branch `wp/INT7-x8` from `next/3d` 9e5ee87, `git merge --no-ff wp/X8-camera-trace`. Tests: `test/int7-x7x8.test.js`
(5 tests on a neutral block, a box pod and a made-up handle outline; the three.js one skips only with no Chromium).
Smoke renders: run it with `INT7_EVIDENCE=docs/plans/evidence/INT7`.

Conflicts (both sides kept):
- `src/model/form.js` imports: X7 `formSkinDetail` + X8 `normTrace / applyTrace`, `safeRecessDepth`, `genSculpt`.
- `src/model/form.js` mass report: X7 `trench_fixed` + X8 `traced`, `notes`, `sculpted`.
- `src/docs.js` form help: X7's turntable text (orbit about the model centre, walls hidden, the cell size that fits) in
  the "Solids" line; X8's longer "Facets" line (a superset of X7's) and its trace / visible / sculpt / guards lines.
- `llms-full.txt`: regenerated with `npm run docs:llms`.
Auto-merged and read: `src/formops.js` (X7 resolves camera-drawn skin regions before the build, X8 stores the trace
after the cameras: both run, the trace build sees the traced facets), `src/model/style.js` (X8 `trace`, `visible`
not lengths), `src/model/formdraw.js` and `src/modelops.js` (X7 only).

Style test "registry discovery" failure (on X8 only): the length scan reads calls with a regex over the raw source, so
words in a message counted as calls. X8's sculpt error text "is stored (form {name, ..})" made `normSculpt` call
`stored()` (blueprintops.js, which loads models), so `massPolys` -> `buildForm` reached the model store; text in
fx/render.js ("the surface (128 grey)") and a raster3d comment already linked fx / planet / asset ops to
`formops.js surface()` -> `buildForm`. Not test order, not a stale build. Fix in `test/fixtures/length-scan.js`:
calls and loader hits are read from the code with comment and string text blanked (template `${..}` kept, regex
literals skipped). The op set after the fix is exactly next/3d's (45 ops, same list, no flags) on both trees. New
test pins it (a message, a template and a regex literal).

Interaction findings fixed beyond the merge:
1. Skin detail dropped `facet_tone` and X8's traced tone step: the skin boolean (`meshFromTris`) carries only
   `SOUP_FACE_PROPS`; `ftone`, `tstep`, `wkind` added (src/meshkit.js). Before: deck tone 0.4 vs 0.1 round a grille
   133.5 / 133.5; after 159.4 / 140.0. facet_tone with a skin cut: 0 px changed before, 10306 after.
2. Edge wear on a sculpted mass landed on 0 faces (its crown steps meet at about 30 deg, under the crease). The rim and
   crown faces now carry `wkind:"edge"` (formsculpt.js -> form.js addPoly / emitMass -> wearform.js): "edges 0.8 on
   30 faces".
3. `sculpt.edge_highlight` (0..1 | {amount, color}) = X6's edge highlight on the sculpt's chamfer band: a brighter
   colour of a "#hex" mass material, else a tone step up; `to_form style:"sculpt"` keeps a side path's edge_highlight
   (it hid the source part and lost it). Reply: sculpted.edge_highlight.
4. The trace reply lists the facet ids (`trace.ids`), the ids skin detail and decals take. face_set does not take
   them (it runs before the trace).

Checks (test/int7-x7x8.test.js): 1 a framed slatted grille by a traced id, a camera-drawn cut inside a traced facet
(stored on its plane), decal marks on another traced facet, closest-id errors; 2 visible: body 0.959 / pod 1.0 with
grille, port cut and a railed trench, same as the plain masses, no warning, overlay "every mass is mostly seen";
3 sculpt with wear, facet_tone, skin grille on its flat side, edge highlight; 4 cue fit camera in the software
turntable (cells 699 / 497 / 699 / 497 px) and overlay, and in the three.js turntable behind a back wall.
Known limit: visible z-buffers the mass polygons; mesh-level detail (skin plates, trench rails) never covers another
mass (they stand millimetres to centimetres proud).

Evidence: `check1-trace-skin.png`, `check3-sculpt-skin-wear.png`, `check4-cuefit-turntable-wall.png`.
