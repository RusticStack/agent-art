# Migration map: `src/model/` files a to f

Read-only survey of 59 files (15,006 lines), branch `next/3d`. Verdicts follow `architecture.md` section 7 and drops R1 to R9 in `README.md`. Importer lists cover `src/` and `test/`; a search of `packages/` was finished only for `aliases.js` and `architecture.js`, so an importer that lives only in `packages/` may be missing for the other files (see Notes).

## Summary

This area holds most of the 3D mesh builders: the general part pipeline (`build.js`, `faces.js`, `box.js`, `bevel.js`), the blueprint / slab-layer stack (`blueprint.js` and every `bp*` file), joined-body features (`bodyfeatures.js`, `formjoin.js`), the form editor (points and polygon faces, every `form*` file), the blended hull (`buildhull.js`), the figure (`figure.js`, `armor.js`), decals (`bpdecal.js`, `decalwrap.js`, `formdecal.js`, `badges.js`), compare (`compare.js`, `compare2.js`), camera fitting (`cuefit.js`, `formcam.js`, `formcues.js`, `bpperspective.js`) and design sheets (`dsheet.js`, `dpaint.js`).

Totals per verdict:
- core: 31 files, 6,998 lines
- split: 8 files, 3,378 lines
- remove: 13 files, 2,909 lines
- unsure: 2 files, 1,237 lines
- tool: 3 files, 286 lines
- park: 1 file, 170 lines
- keep: 1 file, 28 lines

The three biggest risks:
1. There are two mesh representations, and names die between them. A form mass keeps a name on every polygon face (`{ids, id, mat, group, shade}`), but `formMesh` drops the face ids when it triangulates into `Mesh`. `Mesh` faces can carry tags (`tagFaces`), yet `robustBoolean` drops them (stated in `build.js`), and so do `formjoin` and the trim booleans. The kernel needs one representation that keeps regions through booleans.
2. `blueprint.js` (1,117 lines) is shared by the R3 slab builder, places and buildings (about 15 importers under `src/place/` and `src/arch/`), figures, design sheets and reference tracing. Removing R3 cannot be done file by file until the reference and path code is split out of it.
3. `build.js` (`buildModel`) is the only build pipeline. The pixel kit (`art_model`, which must stay byte-identical), places, HUD raster/runtime and joined bodies all go through it. The kernel has to sit beside it, or under it with byte-identical kit output.

## Files

| file | lines | what it does | verdict | target | depends on | used by | notes |
|---|---|---|---|---|---|---|---|
| src/model/aliases.js | 58 | Maps option synonyms (w/width, bevel/chamfer) on part specs, notes unknown keys | tool | art_model pixel kit | registry, options, style | modelops | Pattern worth reusing for one vocabulary across the new tools |
| src/model/architecture.js | 170 | arch, vault, stairs, roof, corner, pillar, balustrade, rubble part builders | park | - | mesh, faces, ruins, round | registry | Mesh groups per material; no region tags |
| src/model/args.js | 28 | Argument helpers for part builders (num, pos, texSize, isVoxel) | keep | - | none | 13 model builders | Infrastructure |
| src/model/armor.js | 184 | Worn plates, pocket recesses, joint lames and straps on figures | remove | R1, replaced by art_wear | mesh, faces, skindetail, layers, bpread | figure.js only | Rigid plate on a bone may be a reference for art_wear; the code goes |
| src/model/backview.js | 46 | Folds `views.back` paths into the front view (mirror x, reverse order, flip depth) | core | reference | none | blueprint, bpread, figure | Keeps path ids |
| src/model/badges.js | 197 | Expands badge, stamp and barcode marks into plain marks (convex clip, fitted text) | core | surface | vfont | preview3/stage, marks, y7 test | 2D vector marks; the design keeps badges and stamps |
| src/model/bevel.js | 297 | Bevel and fillet geometry: autoBevel, fitBevel, bevelHexa, offsetPoly, filletPolygon, rimProfile, bevelOutline | core | kernel | math, poly2d, options | box, build, outline, round, arch/*, sweep, structures, ground/parts, projectstyle | Returns 2D polygons or hexa face lists; callers emit faces marked `soft`. Also used by the kit and by parked places, so it must stay put or be re-exported |
| src/model/blueprint.js | 1117 | Blueprint sheet: normBlueprint/validate, layerParts (build_layers), lineParts, decalAtlas, sheetImage, traceImage | split | reference (paths, views, sheetImage, traceImage as first guess) / remove R3 (layerParts, lineParts) | bpfix, edgehl, figure, bpshape, bpsection, layers, marks, decalwrap, bptrace, bpinner, matlib | blueprintops; model bodyreview, bpfix, bpexpand, bpdry, buildhull, dsheet, figure, formsurf; place/* (8); arch/* (10); many tests | Emits part specs, not meshes: each path becomes a box, bp_shape or bp_loft part, carrying path id and group as `tag`. Imports figure.js (R1) and is imported by parked places: see Entanglements |
| src/model/bodyfeatures.js | 186 | Cuts or raises pocket, step, slot, through, boss, rib_row, rail, chamfer_edge in a closed solid by boolean | core | detail | mesh, meshkit, meshbool, poly2d, faces | build, formjoin, housing | `Mesh`; `prism()` tags each feature with its own `tag`; skips a feature that would open the solid and names it. Tags on the host's own faces are at the mercy of the boolean |
| src/model/bodyreview.js | 75 | Groups touching add paths, names the join call, warns about plate stacks | tool | art_solid | blueprint | blueprintops | Works on blueprint paths; needs re-pointing at traced regions once paths leave blueprint.js |
| src/model/box.js | 153 | block (box, inset, wall, floor, slab, ledge with bevel and taper), faceGreebles, wedge, plane | tool | art_model pixel kit | greeble, mesh, faces, bevel, ruins | registry | Also what slab layers emit; the kit needs it byte-identical |
| src/model/bpdecal.js | 324 | bpDecal (quad with raster made from vector fills, stripes, stroke text), decalRaster, applyWear | core | surface | mesh, vfont, util, formdecal | preview3/stage, decalwrap, form, cloth, formskin, dpaint, formsurf, registry | Decal is its own textured quad group; applyWear edits albedo and roughness in place |
| src/model/bpdry.js | 36 | Store-time dry run of layerParts and strict option checks | remove | R3 | blueprint, registry | blueprintops | The dry-run idea (refuse at store what the build would refuse) belongs in the asset document |
| src/model/bpexpand.js | 219 | Seeded detail proposals (panel lines, edge stamps, vents) for blueprint host paths, proposeMasses | remove | R3, replaced by detail-layer patterns | layers, blueprint, bpinner | blueprintops, t2-expand test | Recipes list is a useful catalogue for detail patterns |
| src/model/bpfix.js | 184 | Auto-fix on store, shortcut expansion, allPathProblems, blueprintWarnings | split | reference (path validation, allPathProblems) / remove R3 (layer warnings) | blueprint, stamps, bpsection | blueprintops, blueprint (circular) | Circular import with blueprint.js |
| src/model/bpinner.js | 160 | Image analysis: innerEdges (Sobel, chains to seams), splitMasses, components, distanceIn | core | reference (first guess only, R6) | none | blueprint, bpperspective, bpexpand, t2-trace test | `innerEdges` is the natural edge source for snap-to-edge tracing |
| src/model/bploftmesh.js | 86 | bp_loft part: lofts section rings along a path, caps, optional trim boolean | remove | R3 / R2, replaced by sculpt layer | mesh, faces, meshbool, bpshapemesh | registry, hs1 test | Single texture; no tags; trim boolean returns a new untagged mesh |
| src/model/bppatch.js | 72 | Edits a stored blueprint by id: add, set, remove, put, replace | split | document (patch-by-id pattern) / park (plan zones, elevations, rooms) | none | blueprintops, ds1 and x2 tests | The id patching model is what the recipe `edit` verb needs |
| src/model/bpperspective.js | 201 | Vanishing-point camera fit for perspective photos, rectifies traced outlines onto side/top/front | core | reference | bpinner | blueprintops, t2-trace test | Third camera-fit path (see Duplicates); auto outlines only as first guess |
| src/model/bpread.js | 142 | Blueprint loading and sampling: loadBlueprint, viewPaths, findPath, pathDepth, inPoly, spanAt, bboxOf | core | reference | fs, path, backview | arch/inhull, meshops; armor, bpreview, buildhull, compare, compare2, figure, hulllayers, hullsec, sculpt, skindetail | Shared by kept compare and by removed hull and figure |
| src/model/bpreview.js | 128 | 2D review of a blueprint before build: counts, symmetry, boxy share, "add X here" hints | remove | R3 | bpread, stamps, poly2d | blueprintops, v3d-review test | |
| src/model/bpsection.js | 624 | Sections and depth for layered parts: sectionRings, wrapRings, frames, staged recesses, rodStack, cableLine, depthReview | split | detail (rodStack, cableLine, alongLine, rodOutline, stageLoops for stepped recesses) / remove R3 (sections, thicken, layering, depthReview) | layers | blueprintops, blueprint, bpfix, dsheet, hs1 and int3 tests | Rings, not meshes. formrod.js covers rods and cables too (Duplicates) |
| src/model/bpshape.js | 421 | bp_shape side: profile stations, taper, cross-view intersection, faceDepthAt, facePlane | remove | R3 / R2, replaced by sculpt layer | none | blueprint, bpshapemesh, w3d test | taperFn/taperCurved are small reusable maths |
| src/model/bpshapemesh.js | 155 | Builds bp_shape: lofts outline through inset loops, caps, tapers, intersects views with robustBoolean / clipToPrism | remove | R3 / R2 | mesh, faces, poly2d, meshbool, prismclip, csg, bpshape, offsetweighted | bploftmesh, registry, w3d and z1 tests | Faces from `uvFace`; tags not kept through robustBoolean |
| src/model/bpsides.js | 35 | Y5: new fp_weapon blueprints mirror parts to both sides by default; oneSided detection | remove | R3 (rule moves to the kernel: symmetric by default) | none | blueprintops, y5 test | |
| src/model/bptrace.js | 119 | from_image: backdrop colour field fit, segmentObject, traceReport | core | reference (first guess only, R6) | none | meshops, blueprint | Must not be the source of truth |
| src/model/bpwidth.js | 48 | After build_layers, compares built thickness with WEAPON_WIDTHS per role | remove | R3 | none | blueprintops | WEAPON_WIDTHS data could inform a compare hint |
| src/model/build.js | 415 | buildModel: expand scene, build and place parts, materials, booleans, joinSolid bodies, wrap decals, edge highlight, merge, finalize | split | document / kernel (part pipeline, joinSolid, tag carry) / park (scene expand for places) / remove R5 (preview3/stage import) | edgehl, matmerge, displace, csg, structures, kitparts, bevel, mesh, facet, registry, decalwrap, overlays, finalize, surfaces, fx3d/socket, placement, preview3/stage | modelops, model3d, hud runtime/check/raster/ops, place/ops, tests | `tagFaces({pid, pty, tag, ov, cs, rs})` per part; form, housing and sculpt members copy `f.form` to `f.tag` before joinSolid (Y5). Hull union loses groove tags |
| src/model/buildhull.js | 312 | build_hull: faceted intersection of view extrusions or smooth skin sections with blend | remove | R2, replaced by sculpt layer | mesh, facet, sculpt, meshbool, bpread, blueprint, hullsec, faces, hulllayers, skindetail, stamps, surfaces, matlib | registry, t2 and v3d tests | Skin detail is projected on; tags partial |
| src/model/cloth.js | 214 | Faceted ground sheet: jittered grid, folds, curled edges, vertex tone, marks as decals | remove | R5 | mesh, util, marks, bpdecal, markread | preview3/stage, registry, x4 test | |
| src/model/compare.js | 221 | Software orthographic silhouette raster vs blueprint loops or image mask: IoU, region diffs in metres, overlay | core | compare | bpread, compare2 | figureops, arch/drawcheck, meshops, place/ops, compare2 | Software raster, not the real renderer (the design wants the real renderer). `setFigureLoops` is R1-only. Circular with compare2 |
| src/model/compare2.js | 415 | Inner-edge agreement, photo fit, silhouette/shaded images, perspectiveFit | split | compare (edgeAgreement, featureSegs, orthoEdgeScore, silhouetteImage) / reference (perspectiveFit) | bpread, compare | blueprintops, modelops, formops, meshops, compare, tests | Triangles in Float64Array, software raster |
| src/model/cuefit.js | 573 | Least-squares camera fit from photo cues (ground lines, uprights, mirror pairs, ellipses, rectangles) | core | reference | none | formcues | Kept for the fitted camera of a perspective reference; whole-scene camera and light matching (R5) is a caller concern, not this solver |
| src/model/decalwrap.js | 343 | wrap_decal: clips host triangles to the decal rectangle after cuts and joins, projected or wrapped round an axis; path wrap decals | core | surface | mesh, bpdecal, formdecal, math | build, blueprint, z1 test | Finds hosts by part id, name or tag; new faces tagged `hp, tag, wrapdecal`. Depends on tags surviving the build |
| src/model/dpaint.js | 283 | Paint engine for design sheets: masks, layers with blends, brushes, smudge, tones, Delaunay, fbm, text | unsure | - | hud/raster, bpdecal, util | dsheet, ds1 test | Design sheets have no place in architecture.md. Settle: owner decides whether the "design sheet freedom" target-drawing step becomes part of art_ref. If yes, core reference (or the 2D layer engine should replace it); if no, remove |
| src/model/dsheet.js | 954 | Design sheets: named views with cameras, underlays, paint layers, construction overlays from blueprint, form and rooms; clayRender; compareSheet | unsure | - | blueprint, bpsection, arch/ops, arch/kit, arch/building, hud/raster, form, formedit, dpaint | blueprintops, meshops, modelops, ds1 and int3/int4 tests | Same question as dpaint. Also imports parked arch modules and has its own software clay render (a third preview path). If kept: compareSheet goes to compare, clayRender is replaced by the look service, room/arch overlays are parked |
| src/model/edgehl.js | 123 | Moves bevel faces tagged edge/rim to brighter colour groups, tapered along runs | core | look | mesh | build, blueprint, formsculpt, x6 and y7 tests | Copies face records, so tags survive; README C9/C11 keeps it for the neutral studio |
| src/model/faces.js | 291 | Face emitters: uvFace, faceTexer, boxFaces, hexaFaces, bevelBoxFaces, insetBoxFaces, prism, greedy voxel mesher | core | kernel | poly2d, ctm, math, args, style | model3d, shipwing, arch/liner, 24 model files | Kit also depends on it byte-identical. Only face naming is the direction names in FACE_NAMES |
| src/model/facet.js | 383 | facet (flat-facet hull ruled between station outlines), plate (outline slab, chamfered rim, holes), paintZones | split | kernel (plate as the flat body kind; paintZones to surface) / remove R4 (facet ruled hull as generator look) | mesh, math, args, faces, poly2d, structures, offsetloop | build, buildhull, registry, t2-layers test | Zones exist only as material groups |
| src/model/facettone.js | 56 | Seeded per-facet grey multiplier into vertex colour, biased by normal | core | surface | util | modelops, build, formsurf, rl1 and x5 tests | Topology untouched |
| src/model/featurescale.js | 32 | Scales feature, seat and housing lengths by k | core | detail | none | formjoin, style | |
| src/model/figure.js | 981 | Figure from a turnaround: joint markers, mirrored pieces, pieceMesh, sweepTube, figureSkeleton, worn plates | remove | R1, replaced by the human system | mesh, faces, poly2d, bpread, hulllayers, style, blueprint, armor, skindetail, backview, shellclip, handform | blueprintops, figurefp, figurehands, figureops, blueprint, registry, figure tests | One Mesh per piece; tags per piece, not per face. `sweepTube` / `figureSkeleton` are the only reusable bits |
| src/model/finalize.js | 104 | worldUV (seamless world-tiled UVs), finalize (CTM, overlays, grime UVs), rebuildGroup | core | surface / export | ctm, math, mesh, faces, overlays, style, grimescatter | model3d, build, surfaces | Shared with the kit |
| src/model/form.js | 1185 | Form modelling: named points, polygon faces, ridges, masses, mirror; ops (extrude, inset, subdivide, bevel), edits, formMesh, selfIntersections | core | sculpt (facet control) / kernel (region-carrying polygon representation) | marks, vfont, mesh, formjoin, style, faces, meshbool, formedit, formgen, bpdecal, formsurf, formskin, formtrace, formsafe, formsculpt, formrod | formops, dsheet, formedit, formjoin, formvisible, registry, many tests | Only builder with a stable name per face that survives its own ops. `formMesh` drops face ids at triangulation. Imports formsculpt (R2) |
| src/model/formcam.js | 291 | fitPairs camera from pixel/point pairs, solvePick, reprojection | core | reference | formcues | formops, meshops, modelops, refops, formtrace; preview3 lightest, lookmatch, aimlight, lightground; about 30 tests | Its preview3 importers are R5 look matching |
| src/model/formcues.js | 170 | fitCues / fitCuesLinear camera fit from image cues, plausibility grading | core | reference | cuefit | formops, formcam, tests | |
| src/model/formdecal.js | 137 | Block and stencil lettering, glyph stamps, screen graphics as 2D loops | core | surface | none | bpdecal, decalwrap, marks, fm2 test | |
| src/model/formdraw.js | 240 | Ridge drawn in a view or camera image projected onto the form; cut_chain edits; resolveDrag | core | sculpt | none | formops, formedit | Split faces keep parent `mat` and `group` |
| src/model/formedit.js | 60 | Replays form.edits (move, slide, split, collapse, add_ridge, extrude, inset, bevel, pull, delete_face) | core | sculpt | form, formdraw | formops, dsheet, form, x4 test | Edits are recorded and replayed: matches the recipe model |
| src/model/formgen.js | 437 | genSolids (box, prism, wedge, tub), closeMass, facetMass, expandUses (sub-forms, repeat) | core | sculpt / kernel | stamps, formsafe | form | Generated ids `<mid>.box<i>_<side>`, facets addressable as `<face>.<n>`; `expandUses` is the "same as that one, here and here" starting point |
| src/model/formjoin.js | 73 | Joins form masses into one closed solid with chamfers/fillets and features | core | kernel | mesh, joinbody, bodyfeatures, featurescale, form | form | Works on Mesh; face ids and region names lost; only material groups kept (`materials:"keep"`) |
| src/model/formrod.js | 73 | Rods, cables, hoses between form points with sag and clips | core | detail | sweep | form, formvisible | One face id `<id>.rod` |
| src/model/formsafe.js | 60 | planarLoop for prisms on best-fit plane; safeRecessDepth clamps recesses | core | kernel | none | form, formgen | |
| src/model/formsculpt.js | 90 | Mass `sculpt` field: side-view outline to closed crowned faceted solid | remove | R2 (sculpt-from-outline) | offsetloop, edgehl | form | Removing needs the `sculpt` branch cut from form.js |
| src/model/formskin.js | 168 | Hull skin detail (recess, vent, glazing, plate, groove) aimed at a face id or a drawn region | split | detail (aiming at a named face, skinFrame) / remove (duplicate feature set; see Duplicates) | mesh, skindetail, layers, poly2d, bpdecal | form | Output split by material role; face ids not kept |
| src/model/formsurf.js | 134 | Resolves form face materials, then wear, glass, PBR, facet tone | core | surface | blueprint, matlib, bpdecal, wearform, surfaces, facettone, mesh, wearaudit, faces, style, grimestyle | form, x5 test | Imports blueprint.js for materials only (MATERIALS / materialFields) |
| src/model/formtrace.js | 420 | Facets traced on a reference through a fitted camera; merged facets get the drawn id; tonesFromRef | core | reference / sculpt | formcam | formops, form, tracestore, y3 and x8 tests | Creates named facets from the agent's drawing: matches principle 9 |
| src/model/formvisible.js | 113 | Per-mass share visible through a fitted camera and which faces occlude it | core | compare | form, formrod | formops | |
| src/model/frames.js | 190 | Spine curves with arc length and rotation-minimising frames | core | kernel | math | arch/geom, arch/parts, hull, sweep, loft2, loft2 test | Sweep support for rods, rails, limbs |

## Entanglements

- `blueprint.js` (split) imports `figure.js` (remove, R1), and `figure.js` imports `blueprint.js` back. Cut the figure branch out of blueprint.js before figure.js is deleted.
- `blueprint.js` is imported by parked code: `src/place/{build,compare,extras,ops,plan,plancheck,relief,stamprail}.js` and `src/arch/{building,inhull,facade,drawcheck,inhulldetail,lights,kit,ops,roofs,room}.js`. They use `layerParts` / `lineParts` (R3) and the path helpers. Parked places therefore pin the R3 layer code, so `layerParts` cannot be deleted while places stay frozen. Options: freeze a copy beside places, or keep `layerParts` as parked.
- `blueprint.js` imports `bpfix.js`, and bpfix imports blueprint.js (circular). It also imports `bpshape.js` (remove), `bpsection.js` (split), `decalwrap.js` (core), `edgehl.js` (core), `bptrace.js` and `bpinner.js` (core reference).
- `build.js` (split) imports `../preview3/stage.js` (R5 hangar set and cloth live there), `./facet.js` (split) and `./registry.js`. Through registry it pulls in buildhull, bp_shape, bp_loft, cloth and figure. Importers `src/hud/*` (park) and `src/place/ops.js` (park) call `buildModel`.
- `form.js` (core) imports `formsculpt.js` (remove, R2) and `formskin.js` (split). The `sculpt` field must be cut from `massPolys` / `formPart` first.
- `formsurf.js` (core) imports `blueprint.js` only for materials. Move `MATERIALS` / `materialFields` to the surface layer and the dependency goes.
- `compare.js` (core) exports `setFigureLoops` (R1), used by `src/figureops.js`. It is also used by `src/arch/drawcheck.js` and `src/place/ops.js` (park).
- `bpread.js` (core) is imported by removed `armor`, `buildhull`, `figure`, `hulllayers`, `hullsec`, `sculpt` and `skindetail`. It is safe as long as the removal happens on the importer side.
- `formcam.js` (core) is imported by `src/preview3/lookmatch.js`, `aimlight.js`, `lightground.js` and `lightest.js` (R5 look and light matching).
- `dsheet.js` (unsure) imports `src/arch/ops.js`, `kit.js` and `building.js` (park), plus `form.js` and `formedit.js` (core).
- `bpdecal.js` (core) is imported by `cloth.js` (R5) and `src/preview3/stage.js` (R5). There is no blocker; delete the importers.
- Helpers shared across verdict groups:
  - `faces.js`, `bevel.js`, `args.js`, `finalize.js` and `box.js` are used by the kit, the kernel candidates, places and the removed builders. Their output for the kit must stay byte-identical.
  - `bpread.js` and `backview.js` are shared by reference, compare and removed builders.
  - `edgehl.js` is shared by build, blueprint and formsculpt.

## Reusable for the core

- **Mesh with regions.**
  - `src/model/form.js` `buildForm` / `massPolys` / `applyOp`: points plus polygon faces, each with a stable id, `mat`, `group` and `shade`; ops keep ids. Limit: no booleans on this representation, and names die at `formMesh`.
  - `Mesh` (`src/model/mesh.js`, outside this area): indexed triangles per material group, with `faces[]` records that `tagFaces` can tag. Limit: tags are lost through `robustBoolean` and `joinbody`.
  - The kernel must pick one of the two and carry region ids through booleans.
- **Closed-solid operations.**
  - `formjoin.js` `joinFormBodies` (via `joinbody.js`): masses become one solid with chamfers or fillets. Limit: only material groups survive.
  - `bodyfeatures.js` `applyFeatures`: refuses to open the solid. Limit: boolean per feature, cost unchecked (backlog B6).
  - `formsafe.js` `safeRecessDepth`: keeps a recess floor inside the solid.
- **Re-mesh to facets.**
  - `formgen.js` `facetMass`: designed faceting of a polygon face; keeps addressable sub-ids.
  - `facet.js` `facet`: ruled hull between stations. Limit: generator-shaped and untagged.
  - `formtrace.js` `applyTrace`: facets cut along drawn camera planes, named by the drawing.
- **Sculpt-like deformation.** `formedit.js` `applyEdit` (move, slide, pull, bevel, inset, extrude) and `formdraw.js` `applyCutChain` / `resolveDrag`. Limit: vertex and face edits only, no falloff brushes (inflate, smooth by region).
- **Features and patterns.**
  - `bodyfeatures.js` FEATURE_KINDS.
  - `formgen.js` `expandUses` (repeat, mirror, transform).
  - `bpexpand.js` RECIPES, as a catalogue only.
  - `bpsection.js` `rodStack` / `cableLine`, `formrod.js` `rodMeshes` and `frames.js` `rmFrames`: rails, rods and sweeps.
  - `bevel.js` `filletPolygon` / `rimProfile`: chamfered rims.
- **UV and texture layers.**
  - `finalize.js` `worldUV`: world-tiled UVs, not an unwrap.
  - `facettone.js`.
  - `formsurf.js` `formSurface`: material per face, which suits "material per region".
  - `dpaint.js` `Layer` / `compositeLayer`: a second layer engine; prefer the existing 2D canvas engine (Duplicates).
- **Decals.**
  - `decalwrap.js` `wrapDecal`: projected or axis-wrapped onto finished triangles, targets by tag.
  - `bpdecal.js` `decalRaster` / `textStrokes`.
  - `formdecal.js` lettering.
  - `badges.js` `expandMark`.
- **Skeleton.** Only `figure.js` `figureSkeleton` (R1), which is not a starting point. The rig layer starts outside this area.
- **Reference handling.**
  - `bpread.js`, `backview.js`.
  - Camera fits: `formcam.js` `fitPairs` / `solvePick` / `reprojection`; `formcues.js` / `cuefit.js` `solveCues`; `bpperspective.js` `fitPerspective` / `rectify`.
  - `bpinner.js` `innerEdges`: edge source for snap.
  - `bptrace.js` `segmentObject`: first guess only.
- **Compare.**
  - `compare.js` `compareView`: IoU and region diffs in metres. Limit: software orthographic raster, no regions by name.
  - `compare2.js` `edgeAgreement` / `perspectiveFit`.
  - `formvisible.js` `visibility`.
- **Preview rendering.** `dsheet.js` `clayRender` (software). The design wants the three.js neutral studio, so none of the renderers here are the target.
- **Export.** `finalize.js` only (UV and overlay baking before export).

## Duplicates

- **Mesh builders (seven in this area):**
  - blueprint parts (`blueprint.js` `layerParts` to box / bp_shape / bp_loft)
  - `bpshapemesh.js`
  - `bploftmesh.js`
  - `buildhull.js`
  - `facet.js` (facet and plate)
  - `form.js` (points and faces)
  - `figure.js` pieces

  On top of these, `box.js` / `architecture.js` serve the kit and places. Only form faces keep names through edits; everything else is `Mesh` groups with optional tags that booleans drop.
- **Feature / detail paths (three):** `bodyfeatures.js` `applyFeatures` (boolean features on bodies), `formskin.js` `formSkinDetail` with `skindetail.js` (recess, vent, groove on hull skin), and `bpexpand.js` proposals with blueprint grooves and stamps. The README example (features cut into a body do not exist for a hull) is exactly this split.
- **Decal paths (three):** `bpdecal.js` `bpDecal` (flat quad), `decalwrap.js` (clipped onto host triangles), and marks as decal copies of top triangles in `cloth.js`. Plus `badges.js` / `formdecal.js` as 2D sources feeding them, which is fine.
- **Compare paths (three):** `compare.js` / `compare2.js` (software silhouette and edges), `dsheet.js` `compareSheet`, and `formvisible.js` (visibility through a camera). Others exist outside this area (`src/arch/drawcheck.js`, `src/place/compare`).
- **Camera fits (four):** `formcam.js` `fitPairs`, `formcues.js` / `cuefit.js` `solveCues`, `bpperspective.js` `fitPerspective`, and `compare2.js` `perspectiveFit`.
- **Rods / cables (two):** `bpsection.js` `rodStack` / `cableLine` and `formrod.js` `rodMeshes`.
- **Paint / layer engines (two):** `dpaint.js` beside the 2D canvas layer engine.
- **Software renderers (two):** `compare.js` raster and `dsheet.js` `clayRender`, while the design wants the real three.js renderer for compare.
- **Sculpt from outline (three):** `formsculpt.js`, `buildhull.js` smooth mode and `bpshape.js` / `bpshapemesh.js`, all R2 / R3.

## Notes for the plan

- The design says the existing feature and joined-body code "is unified" into the kernel. In practice no current representation keeps region names through a boolean. `form.js` faces are the only stable per-face names, and they live on a representation without booleans. The kernel task should state up front how region ids pass through `meshbool` / `joinbody` (for example per-triangle region ids carried through the boolean's face splitting). This is the largest single piece of work in the kernel layer.
- Design sheets (`dsheet.js`, `dpaint.js`, 1,237 lines) are not mentioned in `architecture.md` or the R list. The owner memory "design sheet freedom" treats the sheet as the bottleneck for target drawing. Decide whether drawing a target sheet is part of `art_ref`.
- Parked places depend on R3 code (`blueprint.js` `layerParts`). The design says places are frozen, and R3 says slab layers go once replaced; both cannot be done literally. Pick: keep `layerParts` as parked, or copy it into the places area.
- `build.js` is used by the HUD runtime (`src/hud/runtime/*`, `src/hud/raster.js`), which the design leaves untouched. Any change to `buildModel` touches HUD too.
- The design keeps "per-view compare in the real renderer", but every compare here rasterises in software. The move to the renderer is new work, not a move.
- Camera fitting appears four times. The reference service should keep one (formcam / formcues / cuefit is the most general) and drop `bpperspective.js` `fitPerspective` and `compare2.js` `perspectiveFit` after checking accuracy on the same references.
- Coverage gap: importer searches did not finish over `packages/` for 57 of the 59 files. Before any removal, run `rg -l "<basename>" packages/` per file.
