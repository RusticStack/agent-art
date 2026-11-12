# T2: hulls, layered parts, tracing, effects, figures: open limits (branch wp/T2-hulls-fx-gaps)

## Handover (running; newest first)

### A. Hull skin (done)
| Limit | State | Op / option | File | Test |
|---|---|---|---|---|
| H6 | fixed | a layer cut / plate partly off the skin or over two masses is clipped to the skin, one closed piece per mass (no bevel / steps / slats / glazing on a clipped piece; edge stepped at the layer step); `clip:false` = old sheets | src/model/skinclip.js, skindetail.js | test/t2-hull.test.js |
| H7 | fixed | glazing panes get a transparent glass material group (`layers.glass_opacity`, default 0.35) | buildhull.js | t2-hull |
| H9 | fixed | `shade:"flat"|"smooth"` (+ `crease`) on a hull layer path sets its faces | skindetail.js `shadeFaces` | t2-hull |
| D8 | fixed | sculpt notes / `mesh.lumpiness`: facet plane vs field gradient, best match over a grid in the facet (clean 80-triangle sphere 1.3 deg, lumpy 5120-triangle sphere 13.6 deg; the old bend measure ranks them the other way) | src/model/skinrelax.js | t2-hull |
| H3 | partly | `relax:0..20` on sculpt / build_hull: tangential smoothing pulled back onto the field, feature corners fixed; lowers lumpiness about 15-20 % on a blended test skin (2.75 -> 2.29 deg); default off (no output change) | skinrelax.js, sculpt.js | t2-hull |
| H8 | fixed | `op:"groove"` paths in build_layers: plate cutters (stroked line or ring, 2 x sink thick, V chamfer or `profile:"u"`) on the faces of earlier add paths under them | blueprint.js `grooveCutters` | test/t2-layers.test.js |
| L8 | fixed (opt-in) | placed path `tilt:true`: a plane fitted to the host face under the outline; the part is a 3D plate on it (drawing exact in the view) | bpshape.js `facePlane`, blueprint.js `tiltedPlate` | t2-layers |
| C11 | fixed | open grooves with 2 points validate (no area / self-crossing checks skipped for open lines) | blueprint.js validate | t2-layers |

### B. Tracing (done)
| Limit | State | Op / option | File | Test |
|---|---|---|---|---|
| D3 | tool added | `from_image {inner:true|{threshold,min_px}}` = strong inner edges as candidates in `traced.inner` (op groove; open seams, closed panels; a thin line comes back as its centre line); `accept_inner:true` stores them. `split:true|{neck:m}|{boxes:[[x0,y0,x1,y1] px]}` = the silhouette as masses `<prefix>_mass0..` | src/model/bpinner.js, blueprint.js traceImageRaw, blueprintops.js | test/t2-trace.test.js |
| D2 | tool added | `from_image {perspective:{lines:{x,z,y?}, min_confidence?}|true}`: vanishing points (weighted least squares, Jacobi), focal from two square directions, outline rectified onto side / top / front (each plane its own scale: size_m / width_m), confidence per view; refused with the reason when unreliable. Detection (`true`) groups straight edges into families of 3+ lines; on the test box it finds too few, so the fit refuses (never a wrong camera) | src/model/bpperspective.js | t2-trace (focal within 3 %, side face 4:1 within 3 %, top L/D within 0.1) |
| D7 | fixed (mirror case) | perspective compare refines the mirror twins of the best grid camera and picks among IoU-equal fits by silhouette + `edge_weight` (0.35) x inner-edge F1; `edge_weight:0` = old. Test: yaw 70 truth, old fit 252 deg, new 74 deg. About 2x the fit time (0.3 -> 0.6 s on 2k triangles) | compare2.js, meshops.js | t2-trace |
New export: `shadedImage(T, cam, W, H)` in compare2.js (flat-shaded perspective render for tests).

### C. Drawing richness (done)
| Limit | State | Op | File | Test |
|---|---|---|---|---|
| D6 | tool added | `blueprint {expand:{seed, recipes, density, views, accept, drop, list}}`: recipes panel_lines, edge_stamps, vents, hatches, greebles on every big add path; hull hosts (two views) get depth toward the viewer (+ mirror), slab hosts `on:`; reply = sheet with proposals, stored only with accept. A 2-path slab drawing gets 94 shapes (seed 2) | src/model/bpexpand.js, blueprintops.js | test/t2-expand.test.js; sheet docs/plans/evidence/T2/expand-sheet.png (looked at once: bolts on rims, vents and plates inside; grooves are not drawn on the sheet) |
| H5 | tool added | `expand.masses:true|{top, side, neck}`: one outline per view rasterised, split at necks, matched along z; paths mass0.. with depth from the other view | bpexpand.js proposeMasses | t2-expand |

### D. Effects (done)
| Limit | State | Op | File | Test |
|---|---|---|---|---|
| F1 | tool added | part `rock_scatter {layout ground|field|ring, count, size, r, box, h, kind, variants, spacing, colors, detail, seed}` from `space/rocks.js rockMesh` | src/fx3d/scatter.js (registry, style) | test/t2-fx.test.js; smoke docs/plans/evidence/T2/rocks-smoke.png (looked at once: faceted rocks round a soft smoke column) |
| F2 | fixed | fx part `socket:"<name>"` placed at the model socket (at, dir), marker keeps the name; runtime `createFXFromModel` mounts on the socket node | src/fx3d/socket.js (+1 line in model/build.js), packages/three/src/fx.js | t2-fx, packages/three/test/t2-fx.test.js |
| F3 | partly | `soft:0..1|true` on solid fx: faded core + fainter 1.35x shell (alpha materials, steps of 1/8); runtime the same (transparent core + shell InstancedMesh) | src/fx3d/part.js, packages/three/src/fx.js | both t2-fx |
| F4 | fixed | attachGrade subscribes to onContextRestored and inserts fresh passes on the PostFX's new composer; detach unsubscribes | packages/three/src/grade.js | packages/three/test/t2-fx.test.js |

### E. Layered parts and figures (partly)
| Limit | State | Op | File | Test |
|---|---|---|---|---|
| L10 | partly | `taper:[s0, s1, s2, ..]` (smooth curve, clamped Catmull-Rom) or `{at:[[f, s], ..]}`; the outline is resampled every 1/24 along u so walls follow the curve | bpshape.js taperFn / taperStations, bpshapemesh.js | t2-layers |
| U1 | fixed | the 14 undeclared art_hud arguments declared as `{}` (tool list +160 = the whole growth of this package; cap 47060); `ARGS` exported from src/hud/ops.js | src/hud/index.js | t2-fx |
| L9, L11, L12, C8 (back view), C9 (wrist rotation lock) | not done | stopped at the context limit. C9 plan: in figurehands.withLocks, per locked key solve the IK state, then set the wrist's local rotation = inverse(parent world rotation) x the first key's wrist world rotation. L12 plan: a per-vertex cavity term from the distance to concave creases (wearform.js) and run the classification after the cut booleans. | | |

### Notes for the next package
- No new dependencies. Tool list 46900 -> 47060 (+160, U1 only).
- Shared files touched minimally: model/build.js (1 line + import), model/registry.js (rock_scatter builder + doc line), model/style.js (rock_scatter lengths, fx soft/socket not-lengths), docs.js (help text), quality.test.js (cap), blueprint.js (groove cutters, tilted plates, trace hooks, groove fields on normalised paths), bpshape.js (tilt, taper, groove profile skip).
- `build_hull` exports unchanged (only additions: relax pass-through, glass material on panes).
- Hull blueprints without depth fail `validate` (existing behaviour); masses proposals carry depth for that reason.
