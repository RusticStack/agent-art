# Y1 joined bodies: running handover

Branch `wp/Y1-joined-bodies` from `next/3d` (e6fa451). Scratch and AGENT_ART_HOME under `C:\dev-overflow\claude-tmp\y1\`.

## State (update this block first)

| Item | State | Test | Measured |
| --- | --- | --- | --- |
| 1 joined body | done | `test/y1-bodies.test.js` (8 tests) | bracket of 5 paths: 958 triangles, closed, manifold, 1 shell, self-intersections 0, 77 chamfered edges, 42 fillet facets, build 0.3 s |
| 2 frame / limb body with varying section | not started | | |
| 3 seat / bridge | not started | | |
| 4 both sides by default | not started | | |
| 5 sculpt fixes | not started | | |
| 6 review that pushes toward bodies | not started | | |

## Item 1: what was built

- `src/model/joinbody.js`: `joinSolid(meshes, {chamfer, fillet, angle, one, skip})`, `flatFaces`, `selfIntersections`,
  `solidReport`. Union with `unionAll` (src/meshbool.js), then the union is read as flat faces (coplanar triangles of
  one source tag merge, straight runs lose their extra points, each polygon is triangulated again), then one wedge per
  inner edge is added (fillet) and one wedge per outer edge is cut (chamfer) with the new `subtractAll` (meshbool.js).
  Wedge ends: a flat cap on a straight continuation, the bisector at an inner corner of a face outline, the wall's own
  plane where an edge runs into a wall, an overshoot at a free convex corner.
- Robustness ladder: all wedges at once with exact sections, then with sections sunk 10 % past the faces, then the list
  halved and applied piece by piece. An edge that cannot be done alone stays sharp and the reply counts it.
- Part type `body {of:[ids], chamfer?, fillet?, angle?, color? | material?, materials?:"keep", edge_highlight?, wear?,
  keep_edges?}` (src/model/build.js `joinBody`, run from `applyBooleans` in part order). Members lose `bevel` /
  `chamfer` when the body has a chamfer. A hidden member is left out, a hidden body hides its members, a cutter that
  targets a member after the join cuts the body. Faces keep the member's `tag`; chamfer faces carry `edge:true`,
  fillet faces `fillet:true`. The part record has `join:{parts, triangles, closed, manifold, shells,
  self_intersections, chamfered_edges, fillets, notes?}`.
- Blueprint: `join:"<body id>"` on add paths, and / or `bodies:[{id, of:[path ids], chamfer?, fillet?, angle?,
  material?, materials?:"one"|"keep", edge_highlight?, wear?}]` (also `{<id>:{..}}`). `build_layers` appends one body
  part per body, after the cutters (cuts and staged recesses are made first, their rims are not chamfered again). A
  body with no chamfer takes its paths' largest bevel. Paths with different materials keep them as regions unless
  `materials:"one"` or a body `material` is given. Reply: `bodies:[{id, parts, triangles, closed, self_intersections,
  chamfered_edges, fillets, notes?}]`.
- Notes in the reply when the body is not one closed solid: "two parts touch only along an edge: overlap them a
  little", "N separate pieces".

Renders (three renderer, look showroom, yaw 40 and 220): `item1-before-separate.png` (five bevelled plates that touch)
and `item1-after-body.png` (one body: the leg runs into the bar with a facet, the chamfer follows the outline across
the joins, the pad sits in the block and keeps its material, the staged recess and the slot are still there). Seen:
the strut's two ends carry small crowded facets where a 10 mm fillet meets a 20 mm strut.

## Known limits of item 1

- Members that bake their bevel into their own shape (sections, profile, wrap) keep it; only plain `bevel` / `chamfer`
  are dropped.
- A body is not mirrored as a whole (`mirror` on the body part is ignored); mirrored members join with both copies.
- The chamfer width is clamped per edge by the two faces' area / perimeter, so two edges that meet can differ in width.
