# HS1 hard-surface depth: notes and handover

## Handover (running; read first)
Branch `wp/HS1-hard-surface-depth` (from `next/3d` c3aedc5). Tools only; tests on neutral shapes in `test/hs1-depth.test.js`.
Why: a side-view `build_layers` build read as one thick plank (every part an outline extruded with one constant depth).

- A done. `sections:[{at|u, pts|shape+params, open+wall, fit, soft, hard}]` on a side path: cross-sections (x lateral,
  y up) lofted along the outline. Presets rect, chamfer, wedge, slope, channel, tee, hex, octagon, round. Fitted sections
  stretch to the outline's height at each u, so the outline stays the silhouette; an outline with a notch or holes (or a
  `fit:false` section) is trimmed exactly by the robust boolean. Stations with different point counts get points on their
  longest edges. Soft points: the builder's own smooth normals across the section (`f.nm = "source"`); hard otherwise.
  New part type `bp_loft` (src/model/bploftmesh.js); ring maths in src/model/bpsection.js.
- B done. `x:[x0,x1]` / `x_at`+`x_w` (side view), `side:"left"|"right"|"both"` without a host (used to be an error),
  `standoff` with `on`. Front-view paths with `section_of:"<side id>"` give a side part its section (no top view needed;
  the side part may leave depth out). Help now says `depth` is `[d0,d1]` or one number (the tester read `| w` as a key).
- C done. `wrap` (shell over a core's section round the named sides, gap, stepped rim as two layers, trimmed by its own
  outline), `frame` (outer rail, inner rails round holes at their own depth, web or open), `staged` (stepped recess;
  full depth = window), `rod` (tube with collars), `stack` (round / hex / knurl / cone along an axis).
- D done. `depthData` (per-part lateral extent, generated top and front outlines, layering = distinct visible outer
  planes in an 8 x 3 grid sampled 4 x 4), `depthReview` (wide constant slabs, hidden parts, coplanar overlap, same-material
  neighbours with no gap). `blueprint {review:true}` adds them; `review:"depth"` adds the table and outlines;
  `build_layers` replies `depth {planes_avg, flat_regions, flat?}`.
- E done. `blueprint.edge {w, segments}` = default bevel of every path without one (plates: chamfer, rounded rim when
  segments > 1; lofts: chamfered hard corners and ends); paths override with bevel or edge; thin parts are clamped and
  not reported as a problem. Flat faces by default and smooth only on round parts were already the behaviour.
- Smoke render (looked at once, not committed): `C:\dev-overflow\claude-tmp\hs1\smoke1.png` (script `smoke.mjs` there).
  Wrap with its shadow gap over the core, channel and tee rails, box-to-wedge nose, rod with a collar, hex / knurl /
  cone stack, frame with an inner rail round an octagon hole, staged panel recess: each reads as intended.

Remaining gaps:
1. Wrap edge "chamfer" bevels the bends of the band only; the rim where the outline trims it stays square. No closed
   sleeve (all four sides): two wraps.
2. Loft soft shading after an exact trim falls back to the normal pass (crease 35) instead of the builder's normals.
3. Sections are side-view only for x / x_at; in top / front views use depth. A wrap's core may not itself be a wrap.
4. Layering samples the front-most face per point; mirrored or back faces are not counted separately.
5. The sheet does not draw the depth strip yet: DS1 can draw `review:"depth"` top / front outlines.
6. Knurl is a core with raised rings (reads at a distance), not a diamond knurl.

Files touched outside the new ones (small): `src/model/blueprint.js` (normPath fields, bindSections / wrapDepths,
loft / wrap / frame / rod / staged parts), `src/model/bpshape.js` (standoff, side message), `src/model/bpshapemesh.js`
(export shapeMesh), `src/model/registry.js`, `src/model/style.js` (bp_loft lengths), `src/blueprintops.js` (review and
reply), `src/docs.js` (DEPTH line, depth wording), `src/model/help3d.js` (weapon route), `llms-full.txt`.
Tool-list size unchanged (cap 47060, growth 0).

Validation (branch head, next/3d c3aedc5 merged: already up to date): hs1-depth 9/9; w3d-volume, t2-layers, blueprint-hull, blueprint-v3c, k1-limits, w3-blueprint, w3c-stamps, style 120/120; k2-help, quality, tokens, llms, model3d green; limits corpus by name 1/1; npm run docs:llms regenerated; build:ui ok. Full suite (107 files, every test file but test/limits.test.js, concurrency 2, log C:\dev-overflow\claude-tmp\hs1\suite.log): 1294 tests, 1293 pass, 0 fail, 1 skipped.