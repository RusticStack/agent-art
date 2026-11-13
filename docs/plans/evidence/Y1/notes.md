# Y1 joined bodies: running handover

Branch `wp/Y1-joined-bodies` from `next/3d` (e6fa451). Scratch and AGENT_ART_HOME under `C:\dev-overflow\claude-tmp\y1\`.

## State (update this block first)

| Item | State | Test (`test/y1-bodies.test.js`) | Measured |
| --- | --- | --- | --- |
| 1 joined body | done for model parts and blueprint paths; NOT done for form masses | 8 tests | bracket of 5 paths: 958 triangles, closed, manifold, 1 shell, self-intersections 0, 77 chamfered edges, 42 fillet facets, build 0.3 s |
| 2 limb (frame body with varying section) | done | 3 tests | closed loop with 6 section stations + a stub: 622 triangles, closed, self-intersections 0; frame + mount + pad as one body: 1032 triangles, closed, self-intersections 0, 92 chamfered edges, 20 of 21 fillets |
| 3 seat / bridge | not done (a pad that overlaps its mount and joins the body with a fillet is the nearest thing today) | | |
| 4 both sides | partly: `sides:"both"` is opt-in, not the default; the review counts detail per side and names the fix | 1 test | |
| 5 sculpt fixes | not done | | |
| 6 review toward bodies | done | 1 test | |

## Validation (after `git merge next/3d` at 29678e3, clean merge, `npm run docs:llms` gave no diff)

- One run, 205 tests, 204 pass, 0 fail, 1 skipped (optional three.js loader): `test/y1-bodies.test.js` (13),
  `quality`, `tokens`, `style`, `k2-help`, `w3-blueprint`, `hs1-depth`, `meshproc`, `x10-replies`, `bevel`,
  `w3d-volume`, `x2-tester-bugs`, `x7-leftovers`, `x1-tester-bugs`, `int6-merge`. `test/llms.test.js`: 4 of 4.
- Tool-list cap unchanged: `size <= 47131` (nothing was added to tool descriptions or schemas).
- 3D help landing page: 9977 of 10000 characters (unchanged by this package).
- `test/x6-weapon-scene.test.js`: 13 of 15. The two failures (item 1 "preview match reads the key light", item 8
  "edge_highlight bevel catches a bright rim", both real renders) fail the same way with the `src` of `next/3d`
  checked out, so they are not from this package. Not fixed here.
- Not run: the full suite, the limits golden, vitest, `check:ui`, `check:build`, `build:ui` (no preview, runtime or
  web code changed).

## What to do next (in this order)

1. Item 4 default: flipping one-sided parts to mirrored by default changes every existing blueprint with x spans; it
   needs the blueprint test files run and their part counts checked, so it was left as `sides:"both"` + a review hint.
2. Item 5: `to_form {style:"sculpt"}` drops the path's material and self-intersects on a concave outline
   (src/model/formops.js, src/model/sculpt.js). Not looked at.
3. Item 3: `seat:{into, depth, lip}` = a pocket cutter on the host (the seated part's outline grown by a gap, `depth`
   deep) plus the part pushed in; `bridge:{from, to, section}` = a two-point limb whose ends lie inside both bodies,
   joined with them. Both can be built from `joinSolid` and the limb builder.
4. Item 1 on form masses: `form` masses are built in src/model/form.js; `joinSolid` takes any closed meshes, so a
   `join` list on the form needs only the masses' meshes kept apart until the join.

## Call shapes added

- Model part `{type:"body", of:[part ids | names], chamfer?, fillet?, angle?:30, color? | material?,
  materials?:"keep", edge_highlight?, wear?, keep_edges?}` after the parts it joins.
- Model part `{type:"limb", path:[[u,v],..] | paths:[[[u,v],..] | {pts, w?, h?, chamfer?, shape?, section_at?,
  closed?}], plane?:"zy"|"xy"|"xz", w, h, chamfer?, shape?:"rect"|"octagon", section_at?:[{t:0..1, w?, h?, chamfer?,
  shape?}], closed?, blend?:"facet"|"sharp", r?, corner?, angle?:50, color}`.
- Blueprint path fields: `join:"<body id>"`, `limb:{..as above, no plane}`, `side:"near"`.
- Blueprint fields: `bodies:[{id, of?:[path ids], chamfer?, fillet?, angle?, material?, materials?:"one"|"keep",
  edge_highlight?, wear?}]` (or `{<id>:{..}}`), `sides:"both"|"near"`.
- `build_layers` reply: `bodies:[{id, parts, triangles, closed, self_intersections, chamfered_edges, fillets,
  notes?}]`, `loose_parts`, `join_hint:[{parts, call}]`, `plate_stack`, `sides:{plus_x, minus_x, centred, hint?}`.
- Help: art_help {topic:"3d", section:"blueprint"}, bullets from "BODIES FIRST, PARTS SECOND" (why, joined body,
  limb, model parts, a worked example, both sides, review). It lives inside the blueprint section because the 3D
  landing page has 22 characters left under its 10000 limit (9977 now): a new section line does not fit.

## Item 1: what was built

- `src/model/joinbody.js`: `joinSolid(meshes, {chamfer, fillet, angle, one, skip})`, `flatFaces`, `selfIntersections`,
  `solidReport`. Union with `unionAll` (src/meshbool.js), then the union is read as flat faces (coplanar triangles of
  one source tag merge, straight runs lose their extra points, each polygon is triangulated again), then one wedge per
  inner edge is added (fillet) and one wedge per outer edge is cut (chamfer) with the new `subtractAll` (meshbool.js).
  Wedge ends: a flat cap on a straight continuation, the bisector at an inner corner of a face outline, the wall's own
  plane where an edge runs into a wall, an overshoot at a free convex corner.
- Robustness ladder: all wedges at once with exact sections, then with sections sunk 10 % past the faces, then the list
  halved and applied piece by piece. A step that leaves an open edge, a non-manifold edge, a pinched point or a flipped
  face is not taken. An edge that cannot be done alone stays sharp and the reply counts it.
- Part type `body` (src/model/build.js `joinBody`, run from `applyBooleans` in part order). Members lose `bevel` /
  `chamfer` when the body has a chamfer. A hidden member is left out, a hidden body hides its members, a cutter that
  targets a member after the join cuts the body. Faces keep the member's `tag`; chamfer faces carry `edge:true`,
  fillet faces `fillet:true`. The part record has `join:{parts, triangles, closed, manifold, shells,
  self_intersections, chamfered_edges, fillets, notes?}`.
- Blueprint: `build_layers` appends one body part per body, after the cutters (cuts and staged recesses are made
  first, their rims are not chamfered again). A body with no chamfer takes its paths' largest bevel. Paths with
  different materials keep them as regions unless `materials:"one"` or a body `material` is given.
- Notes in the reply when the body is not one closed solid: "two parts touch only along an edge: overlap them a
  little", "N separate pieces".

Renders (three renderer, look showroom, yaw 40 and 220): `item1-before-separate.png` (five bevelled plates that touch)
and `item1-after-body.png` (one body: the leg runs into the bar with a facet, the chamfer follows the outline across
the joins, the pad sits in the block and keeps its material, the staged recess and the slot are still there). Seen:
the strut's two ends carry small crowded facets where a 10 mm fillet meets a 20 mm strut.

## Item 2: what was built

- `src/model/limb.js`: every path is cut into stations (its points plus the `section_at` stations); each station has
  an 8-point ring on the mitre plane of its bend; each pair of rings is one closed piece; the pieces go through
  `joinSolid` (fillet r in the inner corners unless `blend:"sharp"`, `corner` chamfers the outer corners at 50 degrees
  and more, so a 45 degree section chamfer is not cut again). A free end that lies on another path is pushed a little
  into it. A hairpin's mitre is capped at 3 times the thickness.
- Blueprint `limb` path: the outline for the sheet is the box of the centrelines, the depth span is the widest `w`
  (or `x` / `depth` when given).

Renders: `item2-limb-loop.png` (one part: a closed four-sided loop whose bar thickens into a rear block, with a stub
growing out of it) and `item2-limb-frame.png` (that loop + a mount plate + a pad in another material as one body).
Seen: one mass with facets in the inner corners; around the mount the fillet facets are small and crowded; the acute
front tip is a long thin point (the mitre cap).

## Known limits

- Members that bake their bevel into their own shape (sections, profile, wrap) keep it; only plain `bevel` / `chamfer`
  are dropped.
- A body is not mirrored as a whole (`mirror` on the body part is ignored); mirrored members join with both copies.
- The chamfer width is clamped per edge by the two faces' area / perimeter, so two edges that meet can differ in width.
- A limb's `section_at` is linear between stations; a limb is flat in its plane (no out-of-plane bends).
- `join_hint` groups parts by outline distance (2.5 mm) and meeting depth spans in one view only.
