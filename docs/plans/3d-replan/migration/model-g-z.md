# Migration map: `src/model/` files g to z

Survey of 51 files (`src/model/grimescatter.js` to `src/model/wearform.js`), read-only, 2026-11-13. Line counts by `rg -c ""`.

## Summary

This area holds the builder core of `art_model`: the `Mesh` class every builder writes into, the closed-solid work of Y1/Y5 (joined bodies, housing, limb, seat, prism clip), the V3b/V3d hull path (SDF sculpt, hull sections, hull layers, skin detail), offsets, wear and grime, marks and lettering, reference helpers, the units/style tables and the part registry.

Totals per verdict:
- core: 33 files, 6,509 lines
- tool: 7 files, 1,064 lines
- split: 6 files, 2,702 lines
- remove: 4 files, 440 lines
- unsure: 1 file, 310 lines
- keep / park: 0 (the parked areas are outside this folder, but they import from it; see Entanglements)

Three biggest risks:
1. The kernel exists only as a convention. `Mesh` (`mesh.js`) is texture-grouped indexed triangles with per-face records, and a "region" is whatever prop a builder chose to write: `tag` (housing, joinbody), `region` / `ring` / `section` (loft2), nothing at all (limb, sculpt, shell, skindetail). Whether a region survives an operation depends on each operation copying face props. Some do (prismclip, wearform, meshkit `SOUP_FACE_PROPS`) and some do not.
2. `style.js` (1,095 lines) and `registry.js` are imported by about 70 modules across every verdict group (archetype, ships, places, critique, figure, pixel kit). Every removal touches them, and the metres-to-internal-units tables (`LENGTHS`, `NOT_LENGTH`, `ACTION_ARGS`) mix kept and removed part types in one object.
3. The best sculpt-like code (`sculpt.js`: SDF, dual contouring, simplify, relax) is wired to the removed hull path (`buildhull.js`, R2), and its output carries no region names. The hull-detail code (`skindetail.js`, the only "features on a curved skin" implementation) takes blueprint layer paths and view axes, not regions.

## Files

| file | lines | what it does (one line, concrete) | verdict | target | depends on (kept / removed things it imports) | used by | notes |
|---|---|---|---|---|---|---|---|
| src/model/grimescatter.js | 175 | Non-repeating grime tile: random marks, per-face seeded offset and turn, "collect" scores (edges/creases/low/rear) | core | surface | util hash3, math, faces tileBasis | finalize, grimestyle, wearform | R8: keep calibrated values and presets; no more tuning. |
| src/model/grimestyle.js | 136 | Grime styles (cloud/speckle/patchy/streak) and named grime presets producing darkness fields | core | surface | grimescatter | blueprint, formsurf, wearaudit, wearform | R8 as above. |
| src/model/handform.js | 45 | Block hand of a figure (palm, chamfered finger blocks) | remove | - | mesh | figure.js only | R1 (figure toolset); replaced by the base human's hands. |
| src/model/help3d.js | 32 | `ROUTE_3D` / `LESS_USED_3D` text: the art_help 3d entry route | split | art_model pixel kit help + per-tool help | none | docs.js, test/k2-help | The route lists figure, build_layers, build_hull, places, buildings, rooms (R1/R2/R3/R7). Rewrite to the pixel-kit route; new tools get their own pages. Off the help route first (architecture section 9 step 2). |
| src/model/housing.js | 151 | Stacked box/oct/hex/round segments as ONE closed body; windows with inner parts; ribs as repeated cuts; features | core | kernel | args, joinbody, meshbool, meshkit, limb ringSolid, bodyfeatures | registry | Representation: `Mesh`; every segment tagged `tag:<seg id>`, inner parts `<id>_inner`. Regions survive the join (joinbody keeps tag). Windows / ribs are cuts, so they are Detail-layer candidates. |
| src/model/hulllayers.js | 126 | Projects blueprint view paths onto a built hull as plates, recess panels and lines | remove | - | mesh, meshkit, poly2d, bpread, faces | buildhull, figure | R2 (blended hull skin); figure use is R1. Duplicates skindetail.js (older, sheets not solids). |
| src/model/hullsec.js | 136 | Cross-sections at stations fitted into top/side outlines (`sectionControl`, `sampleSection`, `hullFrame`) | remove | - | bpread | buildhull, sculpt (hull kind), arch/inhull (parked), test | R2. `arch/inhull.js` (parked) imports it, so the file must stay until places are removed or redesigned. `sectionControl` is useful section-shape code if loft stays. |
| src/model/joinbody.js | 426 | Robust union of parts into one closed solid; re-read as flat faces; inner fillet and outer chamfer on the solid's own edges; `selfIntersections`, `solidReport` | core | kernel | mesh, meshkit, meshbool, poly2d, faces | build, formjoin, housing, limb, tests | Best kernel seed. Works on the meshkit soup (P,T,G,F); faces keyed by group and `F.tag`, so tags are kept; chamfer faces get `edge:true`, fillets `fillet:true`. Polygon faces are rebuilt per (tag, plane). |
| src/model/layers.js | 152 | Plate stepped layers; `insetLoop2`, `insetLoopSafe2`, `roundLoop2`, `roundedPlate` | core | kernel | math, args, poly2d, offsetloop | armor, blueprint, bpexpand, bpsection, formskin, registry, skindetail | R3 removes slab layers as a weapon builder; "flat plates remain as one kind of body". The 2D loop helpers are used widely. No region tags. |
| src/model/lights.js | 51 | Light parts (baked lighting markers, light_n nodes) and vertex paint colours | tool | art_model pixel kit | color, math | arch/inhull, arch/room (parked), build | Light parts are a scene thing for the HD-2D kit; R5 rules them out of the 3D tools. Vertex paint could move to surface. |
| src/model/limb.js | 289 | Centreline limb with varying section; branches, 3D paths, collars; `ringSolid`, `sweepSolid` | core | kernel | mesh, args, faces, joinbody, meshkit | housing, registry, seat, seatbuild | Representation: `Mesh` from ring bands, then joinSolid. No tags written: a limb is one unnamed region. Needs region names (per path, per collar) on the kernel. |
| src/model/loft2.js | 365 | Loft of N sections along a spine with twist/scale curves, caps; ribbon | core | kernel | mesh, poly2d, csg, hull curve, style, frames, sections, options, registry | arch/geom (parked), plants (parked), registry, test | Writes `f.region` = side/cap_start/cap_end, `f.ring`, `f.section`: a second, incompatible region scheme (not `tag`). Imports `../hull.js` (R4) for `curve`. Not named in architecture's body list; see Notes. |
| src/model/markread.js | 54 | Text marks turned to read upright from a named side | core | surface | none | cloth (R5), marks, test | Pure. |
| src/model/marks.js | 224 | Marks in metres: shapes, lines, frames, block/vector text, badges, stamps, barcodes, stepped style; output loops or decal shapes | core | surface | formdecal glyphCells, vfont, badges, markread | blueprint, cloth (R5), form, preview3/stage (R5), tests | The one marking vocabulary; decals elsewhere should consume it. |
| src/model/math.js | 39 | Vec3 and 3x4 affine matrix helpers | core | kernel | none | about 35 modules in every group | Shared helper; stays wherever it moves. |
| src/model/matlib.js | 100 | Material library (painted_metal, bare_metal, ...) with PBR v2 fields and wear keys | core | surface | none | blueprintops, modelops, blueprint, buildhull, formsurf, tests | Kept as materials presets. |
| src/model/matmerge.js | 56 | Merges flat-colour wear texture variants to cut material count | core | surface | none | modelops, build, test | Export-side cleanup. |
| src/model/mesh.js | 191 | `Mesh`: triangles grouped by texture, per-face records `{v,vc,i,ic,n,mode,...props}`, overlay groups, `tagFaces`, `transform`, `weld`, `groundlessBounds` | core | kernel | math | about 50 modules (every builder, preview3, meshkit, meshbool, places, fx) | The de-facto mesh representation. Regions are face props, not a first-class map; the material is the group key, so a material change moves a face to another group. |
| src/model/normals.js | 406 | Smooth-style normal pass: logical weld, smoothing fans by crease angle, soft bevel faces | core | kernel (output) / look | style | build, test | Reads `f.soft`, `f.hard`, `f.crease` face props. |
| src/model/offsetloop.js | 86 | Inward 2D loop offset with edge-collapse events (`collapseOffset`, `offsetFolds`) | core | kernel | none | facet, formsculpt, layers, wearform, test | 2D only; the base for chamfer rims and panel insets. |
| src/model/offsetweighted.js | 68 | Per-edge weighted inward offset with collapse (`weightedCollapse`) | core | kernel | none | bpshapemesh | 2D only; same skeleton idea as offsetloop (duplicate core with a weight per edge). |
| src/model/options.js | 115 | Unknown-option check with edit distance against part docs and style tables | core | document | style tables | archetype (R4), kitops/kitparts (R4), hull, scene, plants, registry, modelops, loft2, preview3 | General arg checking; currently keyed on the part registry. New tools need the same on their own verbs. |
| src/model/partfilter.js | 184 | Hide/only parts by key on any view; cutters, children, ground parts | core | look | none | blueprintops, formops, modelops, meshops, tests | `groundParts` / `splitGround` serve places (parked). |
| src/model/placement.js | 113 | `partMatrix` (scale, rotate, turn, pivot, at), `originShift`, mirror/array copies, boolean parts via csg | core | document | csg booleanMesh, wearform, math | build, rig, model3d, hull (R4), kitship (R4), shipkit (R4) | Matrices only; no mesh representation of its own. Imports `formWear` (wear on boolean results). |
| src/model/prespatch.js | 101 | Patch lists by id / "add" / null; presentation patching | split | document (patchList, deepPatch, isListPatch) / remove R5 (patchPresentation, checkPresentationNow, presentationOnUpdate) | preview3 stage/options/env, fx3d preview | modelops, test | The id patch is the recipe-edit mechanism the design wants. The presentation half imports the R5 stage and FX preview. |
| src/model/prismclip.js | 314 | Exact clip of a closed mesh to an outline prism (convex pieces, plane clips, caps), without a boolean | core | kernel | mesh, faces, poly2d | bpshapemesh, test | Representation: polygons from `Mesh` face records; output `Mesh.polygon`; copies the source face's props (tag kept); cap faces get only `hard:true` (no region). |
| src/model/refs.js | 646 | Reference sets: views, crop/turn/flip, subject mask, outline trace, ortho raster of the model, IoU / distance / proportions compare, overlay sheets, first mass from views | split | reference (REF_VIEWS, normRef, mergeRefs, prepImage, refFrame, overlay drawing) / compare (rasterTris, orthoProject, rasterView, maskIoU, compareMasks, proportions, bestShift) / first guess only (subjectMask, maskOutline, simplifyLoop, innerEdges) / remove R2 (hullFromViews, massTris) | doc.js font | modelops, refops, refops2, tests | Compare runs on a software raster, not the real renderer (backlog A8 wants the real renderer). |
| src/model/refseg.js | 604 | Modelled-backdrop subject separation (light field, periodic tile, palette, shadows, hints, doubt boxes) | core | reference | none | refops2, test | R6: kept only as the first guess inside assisted tracing; stop adding rules. |
| src/model/registry.js | 232 | `BUILDERS` table of every part type, `PART_DOCS`, plate layers wrapper, sweep option check | split | art_model pixel kit (pixel builders) / tools (housing, limb, loft, plate, sculpt) / remove (figure_piece R1, build_hull R2, cloth R5, hull/airfoil R4) / park (arch, ground, plants, place, fx) | imports nearly every builder in every group | model3d, build, aliases, bpdry, loft2, hull, kitparts, scene/expand, arch, plants, packages/three (4 files) | The hub that ties every verdict group together; it cannot move until each builder has a new home. packages/three imports it (preview). |
| src/model/replycompact.js | 81 | Short patch replies: changed items only, grouped warnings, `hash32` | core | document | none | formops, modelops | Matches design rule 12 (short replies). |
| src/model/rig.js | 75 | Rig layout: named parts become nodes with pivot joints and parents | core | rig | math, placement, scene/expand `isScene` | build, model3d | Rigid part hierarchy (no weights). Imports scene/expand (parked scene). Seed for "rigid piece on a bone". |
| src/model/round.js | 206 | Lathe from a canvas silhouette, cylinder/frustum/cone with bevels | tool | art_model pixel kit | poly2d, math, mesh, args, faces, style, bevel | architecture, registry | Pixel-kit primitive; no tags. |
| src/model/ruins.js | 109 | Broken edges and mask holes on boxes/architecture (smooth outline or voxel) | tool | art_model pixel kit | util, poly2d, faces | architecture, box | Pixel kit. |
| src/model/sculpt.js | 596 | SDF shapes (body, ellipsoid, capsule, box, cylinder, half, hull, prism, views) with smooth add/cut/intersect, dual contouring, simplify, relax, disk cache | split | sculpt (compileShapes for primitives, contour, smin/smax, simplify + relax, cache) / remove R2 (kinds hull, views, prism that read blueprints; the build_hull use) | mesh, style, args, faces, meshkit, skinrelax, simplify, bpread, hullsec | buildhull (R2), registry, test | Output: one `Mesh` group (`sculpt:geo`) of triangles; faces coloured by the nearest shape; NO region names. Free-mode re-mesh seed, not fixed-topology. |
| src/model/seat.js | 98 | Seat a part in a pocket of its own shape (gap, lip, direction); web bridge between parts | core | kernel | math, meshkit, meshbool, limb ringSolid | seatbuild | Boolean on `Mesh`; regions survive as far as meshbool keeps `F` props. Lip faces have no region. |
| src/model/seatbuild.js | 62 | Runs seats and webs on placed parts by id before body joins | tool | art_solid | limb, seat, style, surfaces | build | Glue to the part list; becomes the art_solid "seat" verb. |
| src/model/sections.js | 147 | Section outlines for loft (named shapes, path outlines) resampled to one point count | core | kernel | path2d | loft2, test | Goes with loft2. |
| src/model/shell.js | 310 | Shell panels over a station body (gap, thickness, chamfered rim), `facetPlus` | unsure | detail (panel) or remove with R3 | mesh, math, args, faces, poly2d | registry, test | Builds separate thin plates over a body: the "separate thin objects" R3 criticises, but also the only panel-over-body builder. Settle: does the detail layer's "recessed panel" replace raised cover plates, or is a lifted plate a wanted feature kind? No tags written. |
| src/model/shellclip.js | 133 | Exact cut of figure shell host triangles along keep planes and a visor outline | remove | - | poly2d | figure | R1. The algorithm (cut a mesh along a drawn outline) is useful for art_wear shells from body regions. |
| src/model/skinclip.js | 82 | Skin detail pieces that run off the skin: kept triangles offset into closed pieces | core | detail | mesh, faces, skindetail sheet2 | skindetail | Goes with skindetail. |
| src/model/skindetail.js | 468 | Cuts (recess, slats, glazing), adds (plates with steps), grooves projected onto a curved skin along a view axis; robust boolean | core | detail | mesh, meshkit, poly2d, layers insetLoop2, bpread, faces, meshbool, skinclip | armor (R1), buildhull (R2), figure (R1), formskin, skinclip, tests | Only implementation of features on a curved surface. Input is blueprint paths + view axis, not region + face normal. No region names on what it makes. |
| src/model/skinrelax.js | 99 | Lumpiness measure and tangential relax back onto an SDF surface | core | sculpt | none | sculpt, test | Needs the field; works only with sculpt.js geometry. |
| src/model/stamps.js | 415 | Blueprint stamps: reusable sub-drawings with params, repeats along a path; built-in library (bolt, vent, grille, rail, ribs, knurl ...) | core | detail | none | meshops, blueprint, bpfix, bpreview, buildhull, formgen, test | Patterns and repeats are wanted (design point 10), but stamps expand to 2D blueprint paths, not to features on a body. |
| src/model/style.js | 1095 | Pixel/smooth style, asset classes, units, texel scale, metres-to-internal tables for every part type and action | split | document (units, classes, toInternal, metresReply, classBudget) / per-tool arg tables / remove rows for R1-R5,R7 types | featurescale | about 70 modules in every verdict group | Internal unit is 1/32 m; design point 6 wants metres everywhere. The tables are one object per part type including removed ones. |
| src/model/surfaces.js | 161 | Part materials: opacity, glass, double sided, PBR/bump/material v2, trim sheets, instancing flatten | core | surface | surface.js, ctm, math, mesh, finalize | arch/parts (parked), build, buildhull, formsurf, seatbuild, model3d | Moves faces between texture groups. |
| src/model/tracestore.js | 159 | List / remove / re-tone stored form traces; one fitted light per reference camera | tool | art_sculpt (facet control) | formtrace TONE_MAX | formops | Re-tone from a photo is close to R5/R6 territory; the list/remove part is plain facet editing. |
| src/model/vfont.js | 207 | Vector stroke fonts (sans, sans_stencil) to closed outlines | core | surface | none | badges, blueprint, bpdecal, form, marks, preview3/stage (R5), test | Decal lettering. |
| src/model/wearaudit.js | 83 | Reads a built mesh to report which wear actually landed and at what tile size | core | surface | style, grimestyle | formsurf | Reply facts for wear. |
| src/model/wearform.js | 345 | Wear by form: edge/cavity/streak/grime/scuff/dust/flank texture variants per face | core | surface | mesh, util, style, poly2d, offsetloop, grimestyle, grimescatter | build, formsurf, placement, registry, test | Keeps every triangle; copies face records (`{...f}`), so tags survive. R8: no more tuning. |

## Entanglements

Kept file imports a removed or parked thing:
- `loft2.js` (core) imports `curve` from `src/hull.js` (R4 hull/ship side). Move `curve` before hull.js goes.
- `rig.js` (core rig) imports `isScene` from `src/scene/expand.js` (parked scene).
- `prespatch.js` (split) imports `withStage` (preview3/stage, R5), `withLook` (preview3/options, R5), `envList`, `withFxPreview` (fx3d, parked).
- `sculpt.js` (split) imports `hullFromViews`-side helpers indirectly: `hullFrame` from `hullsec.js` (R2) and `loadBlueprint` / `loopPoints` / `polyDist` / `VIEW_AXES` from `bpread.js` for its hull/views/prism kinds.
- `skindetail.js` (core) imports `loopPoints`, `VIEW_AXES` from `bpread.js` (blueprint reader; fate set by the a-f survey).
- `placement.js` (core) imports `booleanMesh` from `src/csg.js` and `formWear` from `wearform.js` (both kept); it is imported by `hull.js`, `kitship.js`, `shipkit.js` (R4).
- `registry.js` (split) imports every builder: figure (R1), build_hull (R2), cloth (R5), hull / airfoil (R4), arch / ground / plants / place / fx (parked), and is imported by packages/three (`envhaze.js`, `state.js`, `renderer.js`, `loader.js`).
- `options.js` (core) is imported by `archetype/index.js`, `archetype/design.js`, `kitops.js`, `kitparts.js` (R4), `scene/expand.js`, `scene/dressops.js` (parked/R7) and reads the `style.js` tables.

Removed or parked file imports a kept one (removal order: the remover goes first or the import is cut):
- `figure.js` (R1) imports `handform.js`, `hulllayers.js`, `shellclip.js`, `skindetail.js`.
- `armor.js` (R1 armour plates) imports `skindetail.js`, `layers.js`.
- `buildhull.js` (R2) imports `sculpt`, `hullsec`, `hulllayers`, `skindetail`, `stamps`, `matlib`, `surfaces`, `style`.
- `arch/inhull.js` (parked) imports `hullsec.js` (removed) and `lights.js`; `arch/room.js` imports `lights.js`. hullsec cannot be deleted while places are only parked.
- `cloth.js` (R5) imports `marks.js`, `markread.js`; `preview3/stage.js` (R5) imports `marks.js`, `vfont.js`.
- `arch/geom.js`, `plants/plants.js` (parked) import `loft2.js`.
- `hull.js`, `kitship.js`, `shipkit.js` (R4) import `placement.js`.
- `formsculpt.js` (R2 sculpt-from-outline) imports `offsetloop.js`.

Shared helpers used by several verdict groups: `mesh.js`, `math.js`, `style.js`, `options.js`, `registry.js`, `layers.js` (insetLoop2), `offsetloop.js`, `wearform.js`, `surfaces.js`, `faces.js` (outside this area, imported by most builders here for `uvFace`).

## Reusable for the core

Mesh representations found here (the question asked for this area):

| builder / operation | file | representation | regions through the operation |
|---|---|---|---|
| Mesh class | mesh.js | indexed triangles in groups keyed by texture; per-face records (polygon fan, normal, UV mode, free props) | carrier only; `tagFaces(props)` stamps all faces |
| housing | housing.js | `Mesh` per segment, then union (meshbool) + joinSolid | yes: `tag` per segment / inner part |
| limb | limb.js | `Mesh` ring bands per path piece, then joinSolid | no tags written (one anonymous region) |
| joined bodies | joinbody.js | meshkit soup (P,T,G,F) to flat polygon faces, re-triangulated into `Mesh` | yes: faces grouped by (group, tag); new chamfer/fillet faces flagged `edge` / `fillet` |
| hull skin (blended) | sculpt.js + hullsec.js | SDF, dual-contoured triangles in one group; per-shape colour | no regions |
| hull layers | hulllayers.js | projected sheets added to `Mesh` | no |
| skin detail | skindetail.js, skinclip.js | projected triangulated outlines, closed solids, robust boolean against the hull | no names on the made faces; host props as meshbool keeps them |
| offsets | offsetloop.js, offsetweighted.js | 2D loops, index-aligned displacement per point | n/a (2D) |
| placement | placement.js | 3x4 matrices on part specs | n/a |
| prism clip | prismclip.js | `Mesh` face polygons clipped by planes, caps triangulated | yes for source faces (props copied); caps untagged |
| sculpt | sculpt.js | SDF to triangles | no |
| seat | seat.js | `Mesh` booleans (subtract pocket, union lip) | as meshbool keeps `F` props; lip/pocket walls unnamed |
| style | style.js | no mesh; unit and length tables | n/a |
| trace | tracestore.js | stored form polygons per mass (form point/face data) | by mass id and facet id |
| wear | wearform.js | regroups faces into wear texture variants; triangles unchanged | yes (`{...f}` copy) |
| loft | loft2.js | `Mesh` bands and caps | own scheme: `region`, `ring`, `section` |
| shell panels | shell.js | `Mesh` plates per panel | no |

Best starting material per layer:
- Mesh with regions: `Mesh` (mesh.js) plus meshkit `soupOf` / `SOUP_FACE_PROPS`. Limit: regions are untyped face props; texture is the group key, so material and geometry are tangled; no persistent vertex identity (needed for frozen topology, morphs, weights).
- Closed-solid operations: `joinSolid`, `flatFaces`, `selfIntersections`, `solidReport` (joinbody.js); `clipToPrism`, `convexPieces` (prismclip.js); `seatInto` (seat.js). Limit: joinSolid chamfers every convex edge over an angle, not named edges; prismclip only cuts to straight prisms.
- Bodies: `housing` (housing.js), `limb` / `ringSolid` / `sweepSolid` (limb.js), `loftCore` (loft2.js) with `sectionOutline` / `resample` (sections.js), `layerPlates` / `roundedPlate` (layers.js). Limit: each takes its own arg language; limb writes no regions.
- Re-mesh to facets: `contour` + simplify path in sculpt.js (dual contouring keeps creases). Limit: needs an SDF input, so it cannot re-mesh an arbitrary edited mesh without building a field from it.
- Sculpt-like deformation: `relaxSkin` (skinrelax.js) and the smooth union `smin`/`smax` in sculpt.js. Limit: field-based; nothing here moves an existing mesh by region or landmark.
- Features: housing windows/ribs (cuts into the body), skindetail cut/add/groove/slats/glaze on curved skins, stamps library (bolt, vent, grille, rail, ribs, knurl) with repeat along a path. Limit: skindetail and stamps address by view-projected 2D paths, not by region and face normal.
- 2D offsets: `collapseOffset`, `offsetFolds` (offsetloop.js), `weightedCollapse` (offsetweighted.js), `insetLoop2` / `insetLoopSafe2` (layers.js).
- Texture layers / wear: `formWear`, `classifyFaces` (wearform.js), grime fields (grimestyle.js, grimescatter.js), `wearAudit` (wearaudit.js), `mergeMaterials` (matmerge.js), material presets (matlib.js), `materialSpec` and PBR (surfaces.js). Limit: wear produces generated texture variants per face group, not layers in a texture stack.
- Decals / lettering: `markLoops`, `marksToShapes` (marks.js), `vfontLoops` (vfont.js), `resolveRead` / `turnLoops` (markread.js).
- Skeleton: `rigLayout` (rig.js): rigid node hierarchy only.
- Reference handling: `REF_VIEWS`, `normRef`, `mergeRefs`, `prepImage`, `refFrame` (refs.js); refseg.js as first guess with doubt boxes.
- Compare: `rasterView`, `orthoProject`, `maskIoU`, `compareMasks`, `proportions`, `proportionDiffs`, `bestShift` (refs.js). Limit: software raster, flat orthographic silhouettes; no per-region scores in metres.
- Recipe / document: `patchList`, `deepPatch` (prespatch.js), `replycompact.js`, `partMatrix` (placement.js), units in style.js, option checking in options.js.
- Normals for the faceted look: `normalPass` (normals.js).

## Duplicates

- Region naming: `f.tag` (housing, joinbody, meshkit) vs `f.region` / `f.ring` / `f.section` (loft2) vs none (limb, sculpt, shell, skindetail, seat lip).
- Features on a surface: housing windows / ribs (+ bodyfeatures.js) vs skindetail cuts/adds/grooves vs hulllayers plates/recesses/lines vs shell panels vs stamps (2D paths) vs layers.js stepped plates.
- Curved closed volumes: sculpt.js (SDF) vs hullsec + buildhull sections vs loft2 vs limb sweeps (plus figure masses and form sculpt outside this area).
- Inward 2D offset: offsetloop.js (`collapseOffset`) vs offsetweighted.js (`weightedCollapse`) vs layers.js (`insetLoop2`, `insetLoopSafe2`); the same edge-collapse skeleton idea written twice.
- Cut a mesh along a drawn outline: prismclip.js (planes of a prism) vs shellclip.js (keep planes + visor outline) vs skinclip.js (outline projected on a skin).
- Grime: grimestyle.js field vs grimescatter.js `grimeField2` (X9 vs X12, both live behind `scatter:false`) vs overlays.js grime decal shells (pixel kit).
- Compare: refs.js software raster compare vs the renderer-side compare elsewhere (backlog A8).
- Small vector helpers redefined locally in joinbody, tracestore, skinclip, shellclip, handform instead of math.js.

## Notes for the plan

- The design's body list (housing, limb, drawn section, sculpted block) does not name loft (loft2.js + sections.js, 512 lines), which is a working general body builder that parked places and plants also use. Decide whether it becomes a kernel body or is folded into limb (both sweep a section along a path).
- The design needs region names kept "through every operation", but there is no single region field today. The kernel package should fix one field (`tag` is the most used), require every builder and operation to write and copy it, and name the new faces it makes (chamfer, cap, lip, pocket wall).
- Fixed-topology mode needs stable vertex identity. `Mesh` duplicates vertices per face (fan per polygon) and weld happens only at export (`weld`) or logically in normals.js, so vertex-level recipe steps have nothing stable to address yet.
- The design asks for metres everywhere; the internal unit is 1/32 m (style.js `UNITS_PER_METRE`) and every builder here works in those units with pixel-tuned epsilons. Either keep the conversion at the document boundary on purpose or plan the change; it touches every file in this area.
- `sculpt.js` writes a disk cache under `<home>/cache/sculpt`; the design's per-step recipe cache should absorb it.
- Shell panels (shell.js) are not mentioned anywhere in section 7; their fate is the single `unsure` row above.
- Placement by relation ("flush with", "centred on", "3 cm proud of") has no code here; placement.js is matrix-only.
- Light parts (lights.js) and overlays (overlays.js) are pixel-kit scene pieces; confirm the pixel kit keeps them byte-identical, as architecture section 5 says for `art_model`.
