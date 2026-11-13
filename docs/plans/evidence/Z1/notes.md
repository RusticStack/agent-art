# Z1: known limits, layered parts and hulls (wp/Z1-limits-parts-hulls)

## Handover (read this first)

State at the end of this session. Branch `wp/Z1-limits-parts-hulls` from `next/3d` 211b057.

| Entry | State | Test | Numbers |
|---|---|---|---|
| L11 decals wrap, span parts | fixed | `test/z1-decalwrap.test.js` (7 tests) | see below |
| L10 trim without the boolean | partly | `test/z1-trim.test.js` (3 tests) | see below |
| H3, G1, G2 | not started | | |
| L1 to L8, H1, H2, H4, H5 (to verify) | not started | | |
| Neutral proof (hull section) | not done | | |

The session ran out of context on L10. Nothing below the first two rows was touched. The rows of those entries in
`docs/plans/3d-known-limits.md` are unchanged.

### L11 (fixed)

New part type `wrap_decal` and a `follow` option on blueprint decal paths. Code: `src/model/decalwrap.js` (new).
Hooks: `src/model/build.js` (the decal is built after cuts and body joins), `src/model/placement.js` (faces remember
the part they ended up in, only when a model has a wrap decal), `src/model/registry.js`, `src/model/style.js`,
`src/model/blueprint.js` (two small inserts), `src/docs.js` (one help line in the blueprint section; the part
signature is in the generated parts section).

How it works. The decal is laid on the finished triangles of its host parts. Each host triangle is clipped to the
decal's rectangle in decal space and lifted 0.15 mm off its own face, so facets stay facets and a chamfer edge stays
sharp under the decal.
- Projected (no `wrap`): decal space is the plane seen from `read_from`. Faces steeper than `angle` (80 degrees) stay
  bare.
- `wrap:"up"` or `"right"`: the decal bends round that axis of its own frame. The outer section of the hosts is
  measured in 48 slices of 720 angles each (the farthest surface seen from the bend axis), and the decal's width runs
  along the arc length of that section. So a stripe keeps its true width past the silhouette, over corners and round
  the back. A decal longer than the girth closes into a band.
- Hidden pieces (deeper than `reach` under the outer surface) are dropped. A partly hidden piece is halved down to
  1/32 of the decal and its hidden halves dropped.
- One decal is one texture and one material whatever number of parts it lands on. Pieces on a moving part follow
  that part's node.

Call shapes added.
- Part: `{type:"wrap_decal", at, read_from, up?, size:[w,h], on?:[ids], wrap?:"up"|"right", depth?, angle?, reach?,
  lift?, px, shapes, text, screen, glow}`. Reply: `parts[i].wrap {triangles, covered, hosts, girth_m, ms}`.
- Blueprint decal path: `follow:true | "u" | "v"`, `across:[ids] | "all"`, `reach?`, `angle?`, `bend_depth?`.
  (`wrap` was already a path field for shells over a core, so the path option is called `follow`.)

No default changed. `bp_decal` and decal paths without `follow` build exactly as before.

Measured (test and smoke).
- 8-sided post, radius 0.05 m: measured girth 0.3059 m against 0.3061 m. A stripe three quarters of the girth long
  lands whole (covered 1.0), reaches +-135 degrees, and no piece is stretched by more than 1.2 mm.
- The same stripe projected lands under 0.5 of its area (the limit as it was).
- Two blocks of different height: hosts 2, covered 1.0, one texture.
- Smoke model (4 parts, 3 wrap decals): build and store 99 ms in total; the three decals took 42, 16 and 11 ms.

Smoke renders (three renderer, look showroom, yaw 40 and 220), opened and checked:
- `l11-before-flat-quads.png`: the old decals are flat sheets. They hang in the air past the chamfer, past the post
  and over the step between the two blocks.
- `l11-after-wrapped.png`: the stripe runs over the chamfers and down the walls of the block, the hazard band closes
  round the post, and one stripe crosses both blocks, over the step and down their sides.

What remains for L11.
- The bend is round ONE axis. A decal on a doubly curved surface (a nose cone) is exact along the bend and projected
  along the other direction.
- The section is measured from one bend axis, so it must be seen whole from that axis (star shaped). A deep concave
  part (a C channel seen from inside) is measured along its outer hull only.
- Not run on a real hull skin with thousands of triangles (the neutral proof was not reached). Cost grows with the
  host triangle count times the slices.
- Y7 is changing decal resolution and marks. The texture comes from the same `decalRaster` call, so its changes
  carry over. The two inserts in `blueprint.js` sit next to the decal code Y7 edits: expect a small merge conflict.

### L10 (partly)

Trim by a second view (`intersect`) now uses plane clips with caps where that is safe. Code:
`src/model/prismclip.js` (new), call site in `src/model/bpshapemesh.js`.

How it works. The trim outline is cut into convex pieces. The part is clipped by the plane of every outline edge and
each cut is closed with the section it makes. The pieces of one source face are then joined back into one face and
re-triangulated. The outline is moved out by a millionth of its longer side (0.3 micrometres on a 0.3 m part) so a wall lying exactly
on the outline is kept whole. The result is used only when it checks out as a closed, manifold, consistently wound solid.
Otherwise the robust boolean runs as before.

The boolean is still used when:
- the trim outline has its own profile across its depth, or a taper (it is not a straight prism);
- the outline needs more than 12 convex pieces (a long concave curve: 31 pieces took 170 ms by clips against 106 ms
  by the boolean);
- the clip result fails the check. This happens on one of the nine test cases (a 48-point rounded outline with a
  chamfer profile under a 24-gon). There the attempt is wasted: about 119 ms in total against 63 ms for the boolean
  alone. Cause found but not fixed: features about a millionth of the part apart, made by the nudge, close up under
  the 0.0001 unit weld of the checker. A tolerance weld inside the clipper was tried and broke the concave cases, so it was reverted.

Timings, before (boolean) and after (clips), one run each, milliseconds:

| Case | Clips | Boolean | Triangles clips / boolean |
|---|---|---|---|
| plain slab, wedge outline | 2.8 | 5.9 | 12 / 48 |
| chamfered top, wedge outline | 0.8 | 6.0 | 28 / 68 |
| plain slab, waisted outline (concave) | 2.0 | 5.0 | 20 / 64 |
| chamfer profile, waisted outline | 1.8 | 5.8 | 52 / 96 |
| slotted outline (concave) | 1.7 | 10.1 | 28 / 86 |
| stepped side outline, 24-gon | 18.4 | 23.8 | 132 / 240 |
| outline with a hole | 2.0 | 5.3 | 32 / 92 |
| outline equal to the part | 0.3 | 2.7 | 12 / 36 |

Honest reading. The entry called the boolean slow. On these sizes it takes 3 to 60 ms, so the gain is real but small
in absolute terms. The clearer gain is the triangle count: about half, because faces are joined back together.
The volume matches the boolean's to 1 part in 10 000 in every case.

Default changed: yes. `intersect` uses clips first. The old behaviour is `intersect_method:"boolean"` on the path,
or `fit_method:"boolean"` on a `bp_shape` part. The built mesh carries `trim:["clip"|"boolean"]` per fit.

What remains for L10: the wasted attempt above, outlines over 12 pieces, shaped trim outlines. No smoke render was
made for L10 (the solids are the same as before).

## Validation run

Run, all green at the last run:
- `test/z1-decalwrap.test.js` (7), `test/z1-trim.test.js` (3), guards `test/quality.test.js`, `test/tokens.test.js`,
  `test/style.test.js`, `test/llms.test.js`: 96 tests, 96 pass.
- Covering files for the edited modules: `test/w3d-volume.test.js`, `test/t2-layers.test.js` (with z1-trim: 16 of 16
  after the last change to the trim); `test/w3c-stamps.test.js`, `test/fm2-text.test.js`, `test/x4-scene.test.js`,
  `test/y1-bodies.test.js`, `test/x1-tester-bugs.test.js`, `test/x2-tester-bugs.test.js`, `test/k1-limits.test.js`,
  `test/k3-limits.test.js`, `test/x13-chamfer.test.js` (green in the runs before the last trim change, which touched
  only `src/model/prismclip.js`).
- Not run: the full suite, the limits golden, vitest, `check:ui`, `check:build`, `build:ui` (no preview page, web UI
  or `packages/three` file was touched).

Tool-list cap unchanged at 47147 (nothing was added to tool descriptions or schemas). `llms-full.txt` regenerated
with `npm run docs:llms`. `next/3d` was still at 211b057 at the end, so there was nothing to merge.
