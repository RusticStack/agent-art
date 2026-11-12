# T3 places, roofs, runtime interiors, kit pieces: notes and handover

## Handover (running; read first)
Branch `wp/T3-places-roofs` (from `next/3d` fb7e4da). Tools only; tests on neutral shapes in `test/t3-places.test.js`.

- A done (P8, P9, P11, P12, P13, P14):
  - P9: railing zone `stamp:"<name>"` (+ params, t, foot, fit, rot, scale, mirror, stamp_material): posts + handrail from the fence part (rails:0), the stamp in every bay built by the facade machinery (`src/place/stamprail.js`, hooked in `src/place/build.js`). Fit stretches the stamp's drawing to the bay.
  - P11: relief `pattern:"steps"` with the square profile (its default) is built as true terraces from mitred insets of the outline (`terraceSteps` in `src/place/relief.js`). tri / round profiles keep the sampled grid.
  - P12: `src/place/vegetation.js`: centripetal Catmull-Rom (the uniform spline overshot where short and long spans met: the real cause of the folds), `filletPath` (corners > 20 deg rounded to >= 1.35 x the radius before the spline), `bendSafe` (ring radius <= 0.92 x the local bend radius). `body.folds` counts inward-wound side quads (0 now). A drawn hairpin whose legs are closer than the tube's diameter still self-intersects (geometry cannot help that).
  - P13: `cards`, `card:leaf|petal`, `card_size` on foliage and drawn_tree: two-sided folded leaf cards or 5-petal flowers on the cluster skin, plant ramp materials (wind + /leaves).
  - P8: plan zone kinds `skyline` (far blocks from B1's far build; templates from blueprint.buildings or generated blocks with a window grid) and `crowd` (figure placeholders), point kind `holo` (panel marked for /holo). `src/place/extras.js`.
  - P14: build_place marks the model a scene (`scene:{intent}`), so `art_asset dress` takes a plan-built place; a later build_place keeps the dress groups. That was the only break found.
- Shared files touched: `src/model/style.js` (card_size lengths, cards/card not-lengths, build_place intent), `src/place/plan.js` (kinds), `src/place/docs.js` (help).
