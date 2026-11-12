# K3 final tool limits: notes and handover

## Handover (running; read first)
Branch `wp/K3-final-limits` (from `next/3d` c3aedc5). Tools only; tests on neutral shapes in `test/k3-limits.test.js`.

- A done (C8, C9):
  - C9 wrist rotation: `src/skeleton3d.js` IK goals take `q` (end bone world rotation, or relative to target.bone); clip keys validate it, sampling slerps it, `solveChain` holds it instead of the FK rotation. `src/figurehands.js` withLocks stores the wrist rotation of the first locked key on every locked key (`rotate:false` = old position-only lock; key bones in metres are now converted before the first-key solve). `src/model/style.js`: `q` is not a length.
  - C9 drawn fingers: `src/model/figure.js` handJoints: `fingers.<finger>.pts` (joints + tip in the hand sheet: u toward the thumb, v along the hand, optional w out of the palm, metres from the wrist) replaces the numeric placement for that finger; thumb too; the mirror copies it.
  - C8 back view: `src/model/backview.js` (`foldBack`, `backToFront`, `backMarker`): views.back on any blueprint is folded into the front view (x mirrored, points reversed, depth flipped; on: paths with no depth get the back half). Hooked in `normBlueprint` (N.back, N.backIds for the sheet), `loadBlueprint` (raw readers), `normFigure`, `markerPos` (back:[u,y]). `src/blueprintops.js` sheetViews: front panel without the folded paths, back panel = a figure's front add outlines mirrored + the back paths; `src/figureops.js` VIEW2.back for the joint overlay. Smoke sheet looked at once (`C:\dev-overflow\claude-tmp\k3\smoke_back_sheet.png`, not committed): back panel shows the body from behind with the plate on the drawing's right, joints over it.
  - C8 expressions: `src/figureface.js` faceShapes: figure.expressions -> skin shapes smile, frown, mouth_open (mouth from expressions.mouth or a carved front path named *mouth*), blink_l/r (lid sphere stops short of the eye part), brow_up/down; merged into the skin spec in model_figure (reply expressions).
  - Help: figures section in `src/docs.js` (back view, expressions, drawn fingers, lock rotate); the "Cannot yet" line shrank to cloth / hair.
