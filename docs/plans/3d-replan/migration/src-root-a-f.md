# Migration map: `src/*.js`, a to f (root only)

Survey of the 49 `.js` files directly in `src/` whose names start with a to f. Read-only; nothing in the code was changed.

## Summary

Most of this area is general infrastructure (engine, canvas document, colour, critique, help text, activity, cleanup, CLI helpers) and the 2D first-person pipeline (`fp*.js`). Under the replan these stay as they are. The 3D files fall into four groups: kernel and export material (`csg`, `arrange`, `clusterlod`, `clodselect`, `atlascount`, `bake`, `displace`), the pixel-kit texture code (`ctm`, `assemblies`), the damage / fracture variants (kept but parked), and the figure toolset (removed by R1). `blueprintops` and `formops` are split.

Totals: keep 29 files / 11,218 lines; core 7 / 1,802; tool 2 / 405; split 2 / 1,248; park 4 / 2,154; remove 5 / 837 (49 files, 17,664 lines).

Three biggest risks:
1. `modelops.js` imports `FIGURE_OPS`, `figurePose` (`figureops.js`) and `withLocks` (`figurehands.js`). `withLocks` is used by `model_animate`, so the hand-lock feature has to be replaced or moved before R1 can delete `figurehands.js`. Also, `model/blueprint.js` and `model/registry.js` import `model/figure.js`.
2. `blueprintops.js` and `formops.js` mix kept and removed code in one module and are imported by `meshops.js`, `refops.js` and `refops2.js` (`loadImage`, `overlayImage`, `wholeModelTris`, `solvedCamera`, `underlays`). Those helpers have to move to the reference / compare layer before the removed parts (figure overlay, place sheets, build_layers, to_form sculpt) can go.
3. `bake.js` (BVH, AO) has 11 importers across kept, parked and removed areas (`walk.js` R7, `proxies.js`, `lightbake.js`, `uvbake.js`, `damageops.js`). It is shared infrastructure and must move to the core first, with its API unchanged. `csg.js` is in the same position, with 11 importers including `hull.js` (R2) and `model/loft2.js`.

## Files

| file | lines | what it does (one line, concrete) | verdict | target | depends on (kept / removed things it imports) | used by | notes |
|---|---|---|---|---|---|---|---|
| src/activity.js | 374 | Timeline of engine ops and MCP calls for the web UI, with before / after snapshots under a byte budget | keep | - | png | engine, mcp, asset/index, hud/ops, projectreview, graph | The new 3D tools can use it as is; their snapshots need the model preview hook |
| src/animlib.js | 288 | 2D animation library: skeletons without art, clips, skins, retarget between 2D skeletons | keep | - | rig | meleeops, libops, skinops | 2D. Its retarget idea is not the 3D retarget |
| src/arrange.js | 326 | Triangle arrangement for robust booleans: intersection segments with symbolic endpoint keys, watertight splitting | core | kernel | meshkit | meshbool | Base of the robust boolean; keep together with meshbool |
| src/assemblies.js | 7 | Registry of art_model kit assemblies (name -> builder), no imports | tool | art_model pixel kit | - | docs, kitship, kitrooms, kitparts, shipkit | Registrants include shipkit / kitship (R4) and kitrooms (R7 park); the registry itself stays for the pixel kit |
| src/assets.js | 81 | Workspace asset index (canvases, projects, rigs, models, audio, exports) for the web UI browser | keep | - | modelops (modelDefs), audio/ops | server | Has to learn the new asset documents once they have their own store |
| src/assettypes.js | 46 | Asset type registry so a kind takes part in the graph and cleanup | keep | - | - | cleanup, libops, graph, space/ops | The new 3D asset document should register here; this is the extension point |
| src/atlascount.js | 53 | Counts glb primitives and materials with and without the palette atlas, without writing | core | export | - | glb, scene/report, scene/expand, model/build | Pure; scene/* users are parked |
| src/bake.js | 351 | BVH over opaque triangles, deterministic hemisphere AO, vertex AO and per-face-chart AO lightmaps | core | surface (texture baking); BVH to kernel | ctm (faceBasis) | damageops, lightbake, matops, modelexport, modelops, restbake, proxies, skinops, uvbake, walk, uvops | The BVH (`BVH`, `bvhOf`) is general ray infrastructure. `walk.js` (R7) and `proxies.js` also use it. The `faceBasis` import from ctm ties it to the pixel kit |
| src/blueprintops.js | 370 | art_model blueprint / build_layers / linework: stores 2D drawings on the model, builds slab parts, draws blueprint sheets with underlays | split | reference (sheets, underlays); kernel (drawn section) | refops, model/bp*, model/blueprint, figureops (drawFigureOverlay, figureViewPoints), model/figure (FIGURE_MATERIALS), place/ops (withPlan, planSheets), formops, model/compare2 | meshops (underlays), modelops (BLUEPRINT_OPS, modelTris) | Keep: `model_blueprint` storage and sheet rendering, `underlays`, `modelTris`, `model_linework`. Remove: `model_build_layers` as the weapon builder (R3; flat plates go to art_solid as one kind of body), the figure overlay branch (R1), place sheets and room / seat cams (R7 park, lines ~300-320), the next-call hints for build_hull (R2) and place / figure |
| src/chain2d.js | 159 | CCD IK, joint limits and per-frame constraints for 2D rigs | keep | - | rig | rig, rigops | 2D |
| src/cleanup.js | 946 | Bulk soft delete into a trash with plan / apply / restore, dependency-aware | keep | - | doc, modelops, audio/ops, assettypes | engine | The new asset documents need a type entry (assettypes) to be cleaned up |
| src/cli.js | 20 | Workspace folder and argument helpers for bin/agent-art.js | keep | - | - | bin/agent-art.js | - |
| src/clodselect.js | 138 | Parser and per-frame selector for the .clod cluster LOD sidecar (runtime side) | core | export | - | clusterlod, meshops | Meant to be shipped to the game as a runtime helper. Architecture section 1 puts runtime helpers out of scope: see the plan notes |
| src/clusterlod.js | 353 | Cluster (meshlet) DAG with locked-border group simplification, discrete LOD cuts, part splitting, .clod writer | core | export (LOD) | meshkit, simplify, clodselect | meshops | Assumes the meshkit indexed mesh. Region names are not carried through the clusters |
| src/color.js | 190 | Colour parse / convert, blend, ramps, median cut | keep | - | - | ~22 modules incl. doc, engine, uvops, uvbake, preview3/options | Shared by 2D and 3D; the surface layer reuses it |
| src/compact.js | 82 | Compacts tool replies (summary by default, full / fields on request) | keep | - | - | libops, mcp | Reuse for the "short replies by default" rule in the new tools |
| src/consistency.js | 123 | Cross-view consistency check of 2D rig cells | keep | - | rig | rigops | 2D |
| src/critique.js | 270 | Pixel-art critique with coordinates (contrast, orphans, banding ...) | keep | - | color | engine, audio/ops | 2D. Can run on texture layers; it is not the 3D compare |
| src/csg.js | 373 | BSP CSG booleans carrying the face record, T-junction repair, merge / weld, manifold stats; hands large inputs to meshbool | core | kernel | model3d, meshbool | damageops, damage, fracture, hull, lod, meshops, model/build, model/bpshapemesh, remesh, model/loft2, model/placement | `booleanMesh`, `mergeMesh`, `manifoldStats` are the kernel's boolean and validity checks. It overlaps with meshbool (see Duplicates). Importers hull (R2) and loft2 are removed or parked |
| src/ctm.js | 398 | Connected-texture tilesets and the neighbour-aware bake per world cell | tool | art_model pixel kit | model/style | damage, bake, fracture, modelops (model_ctm), model/faces, model/finalize, uvunwrap, model/overlays, model/surfaces | `faceBasis` is also used by bake and uvunwrap. That one function should move to the core surface layer so bake does not depend on the pixel kit |
| src/damage.js | 1058 | Seeded damage feature sets and states (dents, panel loss, breaches, scorch, cracks), masks, decal bake | park | (kept asset variants; later on kernel + surface) | model3d, ctm, util, csg, remesh, sweep, model/style | damageops | Section 7: kept, parked until the core is in place. Works on the px kit mesh after world UVs / CTM |
| src/damageops.js | 663 | art_model damage / fracture actions and the damage export (states, masks, chunks, FX sockets) | park | (export variants later) | model3d, damage, fracture, raster3d, sheet, glb, kitparts, matops, csg, lod, modelexport, modelrig, damagerig, skin3d, gltfvalidate, gltfcheck, skinops, bake, lightbake | modelops, preview3/model | It imports `kitparts` (pixel kit) and the export stack. It cannot be deleted. Has a named-platform export profile; do not carry that name into new docs |
| src/damagerig.js | 183 | Keeps a rigid rig's node tree, sockets and clips in every damage state | park | (rig) | model3d, modelrig | damageops, skinops | `skinops` (kept rig code) imports it, which is a reverse entanglement |
| src/damagesprite.js | 230 | 2D damage overlay (cracks, scorch, holes) painted with palette discipline | keep | - | util | doc | 2D draw command. It is not the 3D damage path |
| src/depth.js | 258 | Per-frame draw order for 2D rotated-sprite rigs from a 3D proxy | keep | - | rig, weapon (VIEW_YAW) | libops, rigops, rig | It imports `VIEW_YAW` from `weapon.js`, whose generator side is R4. The constant must stay or move |
| src/displace.js | 208 | Adaptive subdivision plus displacement of faces along the normal from a height map under a triangle budget, seams locked | core | detail (height-map relief); possibly sculpt | model/style (curTexelScale) | model/build | Uses px units and the canvas "height" layer. Feeds the surface-to-geometry link. Longest-edge bisection without T-junctions can be reused for sculpt refinement |
| src/doc.js | 1607 | Canvas document: layers, palette, undo stack, frames, every 2D draw command | keep | - | color, png, util, effects, iso, shading, damagesprite, docs, pixelops, fonts | ~19 modules incl. engine, uvops, modelexport, model/refs, formops | This is the layer engine for the surface layer's texture stack (`Doc`, `Layer`, undo by `undoStack` / `restore`). The 3D asset document needs its own recipe-level undo; this stack is per canvas |
| src/docs.js | 976 | Command reference and help topics in layers (SIGS, art_help topic / op, error usage) | keep | - | model3d (PART_DOCS), assemblies, model/style, audio/space/fx/hud docs, asset/index, archetype/help (R4), scene/dresshelp (R7), fx3d/help (park), place/docs (R7), arch/bdocs (R7), preview3/lookhelp (R5), usage, model/help3d | bin/agent-art.js, doc, mcp | Taking R* areas off the help route (task 2) happens here and in model/help3d. The help sections are imports, so deleting a dropped module breaks docs.js |
| src/effects.js | 343 | 2D lighting and atmosphere commands (dithered bands, quantize) | keep | - | color, util | doc, fx/render, fx/ops, fx/decals | 2D |
| src/engine.js | 1048 | Canvas / project registry, persistence, undo, `run` op dispatch, change events; merges every *_OPS table | keep | - | doc, color, png, zip, sheet, gif, critique, rigops, modelops, fpops, fp2dops, fp3dops (R1), libops, skin2dops, audio, space, meleeops, fx, hud, activity, graph, review, cleanup, projectstyle | bin/agent-art.js, mcp, rigdebug | 3D routes listed below. New tools register their own *_OPS here. Remove the `FP3D_OPS` import with R1 |
| src/figureface.js | 70 | Facial expression morph shapes (soft spheres) around a figure's eyes and mouth | remove | R1 | - | figureops | Replaced by human-system expressions as morphs on the base body |
| src/figurefp.js | 211 | Copies a figure's arm pieces into fp eye space and closes the hands on a weapon | remove | R1 / R9 | modelstore, model/figure, model/style, fpclips, fp | figureops, figurehands | It imports the kept 2D fp modules (`fpclips`, `fp`). Removing it does not affect them |
| src/figurehands.js | 112 | Hand pose library for figure finger joints and hand locks for animate | remove | R1 | model/figure, skeleton3d, modelrig, model/style, figurefp | figureops, modelops (withLocks) | Hand locks (an IK target held across keys) are a rig-layer feature worth keeping. Move `withLocks` to the rig layer before deletion. The pose library is replaced by base-human hand poses |
| src/figureops.js | 405 | art_model figure: builds a figure from the turnaround sheet, skeleton, heat skin, key-pose fitting, overlay | remove | R1 | modelstore, model/figure, model/compare, skeleton3d, modelrig, glb, model/style, png, skinops, figurefp, figurehands, figureface | blueprintops, modelops | `fitDrawn` / `figurePose` (solving bone rotations from drawn joint markers) has no replacement named in the design. See the plan notes |
| src/fonts.js | 126 | Built-in bitmap pixel fonts | keep | - | - | doc, shipgen (R4), structures, uvbake | Vector lettering for 3D decals is not this. uvbake uses it for pixel text |
| src/formops.js | 878 | art_model form: stores / edits points-and-faces form data, camera solve, trace, to_form conversion, overlay over a photo, visible-mass check | split | sculpt (facet control); reference (loadImage, solvedCamera, overlayImage); compare | model/form*, model/tracestore, model/formvisible, model/compare2, model/mesh, simplify, doc, jpeg, png | blueprintops, meshops, modelops, refops, refops2 | Keep: form edit / undo / merge (`patchForm`, `meshToForm`, `formOpsFor` minus sculpt) as facet control. Move `loadImage`, `solvedCamera`, `resolveFit`, `overlayImage`, `wholeModelTris` to reference / compare. Remove: X8 sculpt (`sidePath`-based sculpt spec at ~161-190, `to_form style:"sculpt"` at ~681-717) per R2. `facadeCheck` / `thinByDesign` look like place checks (R7); confirm |
| src/fp.js | 256 | fp v2 eye-space camera, apparent angle, cell pick, runtime-identical compositor | keep | - | - | figurefp (R1), fp2d*, fparms, fpclips, fpmelee, fpops, fpsweep | 2D first-person, unchanged |
| src/fp2d.js | 700 | Hand-drawn key angles warped into the same yaw x pitch sweep as a 3D model | keep | - | fp, fpkit, fpsweep, pixelops, fpclips | fp2darms, fp2dops, fpops | 2D fp |
| src/fp2darms.js | 314 | Hand-drawn arm and hand skins placed along the solved 3D bones | keep | - | fp, fparms, pixelops, fp2d | fp2dops, fpops | 2D fp |
| src/fp2dops.js | 208 | art_fp template / anchors / sweep2d / trace actions | keep | - | doc, fpkit, fpops, fp2d, fp2darms, fp, fpsweep | engine | 2D fp |
| src/fp3dops.js | 39 | art_fp arms3d: builds fp arms from a figure and renders the eye frame through model_preview | remove | R1 / R9 | (calls model_figure, model_preview via engine.run) | engine | Remove the import in engine.js with it |
| src/fparms.js | 276 | fp arm skeleton with two-bone IK, drawn as SDF part sprites per view bucket | keep | - | fp, fppaint | fp2darms, fpclips, fpops | 2D fp output; the 3D solve stays internal to it |
| src/fpclips.js | 496 | fp clip library per handling class with layers and `solveClip` to per-frame sockets | keep | - | fp, fpkit, fparms | figurefp (R1), fp2d, fpops | Fp grip poses could inform the rig layer's grip poses (R9 export path) |
| src/fpkit.js | 359 | Built-in fp guns / mags / attachments / items as art_model definitions (cm) | keep | - | handling, fppaint, meleekit | fp2dops, fp2d, fpmelee, fpclips, fpops | It imports `MELEE_WEAPONS` from `meleekit.js` (melee templates, R4). If R4 deletes meleekit, the fp kit melee items break. Built through `model_create`, so it relies on art_model pixel kit staying identical |
| src/fpmelee.js | 176 | Hit metadata and per-frame hit volumes for fp melee clips | keep | - | fp, melee (meleeEvents, hull), fpkit | fpops | `melee.js` must survive R4 or these helpers move |
| src/fpops.js | 842 | art_fp kit / sweep / batch / composite / check / paint and asset-root manifests | keep | - | fp, fpkit, fpsweep, fpclips, fparms, fppaint, fpmelee, modelrig, png, sheet, modelops, model/style, handling, doc, util, fp2d, fp2darms | engine, fp2dops | Uses `isSmooth` / `scaleLengths` and `modelDefs`, so it also accepts smooth models. It depends on the model store API staying the same |
| src/fppaint.js | 185 | Painted ramp shading for fp sprites (bands, speculars, outline, dither) | keep | - | color | fparms, fpkit, fpsweep | 2D fp |
| src/fpsweep.js | 239 | Renders an art_model gun / mag / attachment / item over a yaw x pitch grid into cell sheets with anchors | keep | - | model3d (buildModel), modelops (texResolver), modelrig, png, fp, fppaint | fpops, fp2dops | Reads art_model through `buildModel`. The 3D kernel change must keep this path (or give it an adapter) |
| src/fracture.js | 250 | Pre-fractured chunks: Voronoi / plane cells intersected with the part via BSP, volumes, hulls | park | (asset variants; later kernel) | csg, ctm, model3d | damageops | Kept, parked. A kernel boolean replaces csg here later |

### 3D actions routed by `engine.js`

`engine.js` merges `RIG_OPS, MODEL_OPS, AUDIO_OPS, GRAPH_OPS, REVIEW_OPS, LIB_OPS, PLANET_OPS, FP_OPS, FP2D_OPS, FP3D_OPS, CLEANUP_OPS, SKIN2D_OPS, MELEE_OPS, FX_OPS, HUD_OPS` into one `OPS` table (line 1045) and dispatches with `OPS[op]`. The 3D routes:

| action | module |
|---|---|
| model_create, model_update, model_info, model_pose, model_animate, model_render, model_check, model_list, model_delete, model_preview, model_material, model_export, model_ctm | src/modelops.js |
| model_blueprint, model_build_layers, model_linework | src/blueprintops.js |
| model_figure | src/figureops.js |
| model_build_place | src/place/ops.js |
| model_trim (+ other MODEL_EXTRA_OPS) | src/modelexport.js |
| model_skeleton, model_skin, model_weights | src/skinops.js |
| model_refs | src/refops.js |
| model_form | src/formops.js |
| model_boolean, model_remesh, model_decimate, model_cluster_lod, model_compare, model_visibility | src/meshops.js |
| model_kit, model_generate, model_livery, model_budget, model_walk_check | src/kitops.js |
| model_damage, model_fracture | src/damageops.js |
| model_unwrap | src/uvops.js |
| asset_critique, asset_allow (assetOps) | src/asset/ops.js |
| asset_design, asset_options, asset_vary | src/archetype/ops.js |
| asset_dress | src/scene/dressops.js |
| projectStyleOps (project style review on models) | src/projectreview.js |
| fp_arms3d | src/fp3dops.js |
| fp_kit, fp_sweep, fp_batch, fp_composite, fp_check, fp_paint | src/fpops.js (3D models rendered to 2D) |
| fp_template, fp_anchors, fp_sweep2d, fp_trace | src/fp2dops.js |
| planet_* | src/space/ops.js (parked) |
| fx_* (incl. 3D effects) | src/fx/ops.js (parked) |

Not all entries in the spread tables (`MODEL_EXTRA_OPS`, `assetOps`, `projectStyleOps`, archetype) were listed one by one. The survey of those folders gives the full list.

## Entanglements

Kept files that import removed or parked code:
- `engine.js` imports `FP3D_OPS` from `fp3dops.js` (R1). Delete both together.
- `docs.js` imports help sections from `archetype/help.js` (`DESIGN_SECTION`, R4), `scene/dresshelp.js` (`DRESSING_SECTION`, R7), `place/docs.js` (`PLACE_SECTION`, R7), `arch/bdocs.js` (`BUILDING_SECTION`, `INTERIOR_SECTION`, R7), `preview3/lookhelp.js` (`RENDER_LOOK_SECTION`, R5), `fx3d/help.js` (`FX3D_SECTION`, park) and the side-effect import `./kitrooms.js` (R7). This is where task 2 (off the help route) is done.
- `depth.js` (kept 2D) imports `VIEW_YAW` from `weapon.js` (R4 generator side).
- `fpkit.js` imports `MELEE_WEAPONS` from `meleekit.js` (R4 melee templates). `fpmelee.js` imports `meleeEvents`, `hull` from `melee.js`.
- `fonts.js` is imported by `shipgen.js` (R4) and `structures.js` (R7). Harmless; it only means those importers go away.
- `bake.js` (core) is imported by `walk.js` (`bvhOf`, R7) and `damageops.js` (park). Its own import of `faceBasis` from `ctm.js` (pixel kit) has to be cut when it moves.
- `csg.js` (core) is imported by `hull.js` (R2), `model/loft2.js` and `damage.js` / `fracture.js` / `damageops.js` (park).
- `blueprintops.js` (split) imports `drawFigureOverlay`, `figureViewPoints` (`figureops.js`, R1), `FIGURE_MATERIALS` (`model/figure.js`, R1), `withPlan`, `planSheets` (`place/ops.js`, R7). `meshops.js` imports `underlays` from it.
- `formops.js` (split) is imported by `refops.js` (`loadImage`, `wholeModelTris`, `solvedCamera`), `refops2.js` (`loadImage`), `meshops.js` (`loadImage`, `overlayImage`) and `modelops.js` (`formOpsFor`, `loadImage`, `resolveFit`).
- `modelops.js` imports `FIGURE_OPS`, `figurePose` (`figureops.js`) and `withLocks` (`figurehands.js`).
- `skinops.js` (kept rig) imports from `damagerig.js` (park).
- `figurefp.js` (R1) imports the kept `fpclips.js` and `fp.js`, so it depends on kept code but nothing kept depends on it.

Shared helpers used across verdict groups: `color.js`, `doc.js` (Doc / Layer), `png.js`, `model/style.js` (`curTexelScale`, `isSmooth`, `scaleLengths`, CLASSES; used by displace, ctm, damage, figure*, fpops, docs), `modelrig.js` (fpsweep, fpops, figure*, damagerig), `model3d.js` (csg, damage, fpsweep, docs), `bake.js` BVH.

## Reusable for the core

- Mesh representation with regions: none of these files owns it. `csg.js` carries a per-face record (part id, texture, UV mode, overlays) through booleans. That is the nearest thing to region names here, but it is a part id, not a named face group.
- Closed-solid operations: `csg.js` `booleanMesh` (BSP; delegates above `ROBUST_THRESHOLD` to meshbool), `mergeMesh` (weld + drop coincident internal faces), `manifoldStats` (edge-manifold / closed check). `arrange.js` provides the symbolic-key triangle arrangement under meshbool. Limits: BSP blows up on large inputs and needs a T-junction pass. The px kit units come from model3d.
- Re-mesh to facets / LOD: `clusterlod.js` `buildClusterDAG`, `discreteLods`, `uniformCut`, `splitParts` (meshkit indexed mesh, locked borders). Regions are not carried.
- Sculpt-like deformation: `displace.js` `displaceMesh`, error-driven longest-edge bisection without cracks, with locked region seams. It is driven by a height texture in px. As refinement code it suits a sculpt brush. `formops.js` `patchForm` / `meshToForm` (points-and-faces edits with undo) are the facet control named in section 7.
- Features: none in this area.
- UV: `ctm.js` `faceBasis` (per-face tangent basis, used by bake and uvunwrap). `bake.js` `chartFaces`, `packCharts`, `chartUV` (one chart per face, shelf packing). This is a crude unwrap and suits AO, not a final layout.
- Texture layers: `doc.js` `Doc` / `Layer` (layers, blend modes, palette, undo stack, frames, 2D draw commands) and `color.js`. These are the layer engine for the surface stack. `effects.js` and `critique.js` can run on texture canvases.
- Skeleton / weights / morphs: `figureface.js` `faceShapes` (morph from soft spheres around landmarks) and `figurehands.js` `withLocks` (IK target held across keys). Both are removed with R1, but the ideas are reusable. `fpclips.js` `solveClip` and `fparms.js` `solveArm` / `twoBone` are a clean two-bone IK in eye space.
- Reference handling: `formops.js` `loadImage`, `solvedCamera`, `resolveFit`, `overlayImage`. `blueprintops.js` `underlays` and blueprint sheet rendering.
- Compare: `formops.js` overlay `diff` and the visible-mass check. `figureops.js` `fitDrawn` (posed model vs drawing).
- Preview rendering: none here (three.js preview is in `preview3/`). `fpsweep.js` `rasterEye` is a software rasterizer for fp cells.
- Export: `atlascount.js` (draw-call count without writing), `bake.js` `bakeAO` (vertex or lightmap AO), `clusterlod.js` `writeClod`.
- Infrastructure for every new tool: `engine.js` `run` / `OPS` dispatch, `activity.js`, `assettypes.js` (register the asset document kind), `cleanup.js`, `compact.js` (short replies).

## Duplicates

- Booleans: `csg.js` (BSP) and `meshbool.js` + `arrange.js` (robust arrangement). csg already hands large inputs to meshbool. Two implementations of one idea (rule 2).
- Damage marks: `damagesprite.js` (2D draw command) and `damage.js` (3D surface: scratches, scorch, cracks, bullet holes). Different targets; they share only the idea, no code. The 3D one also duplicates the decal path of the surface layer.
- Pixel fonts: `fonts.js` and its users in `uvbake.js` / `structures.js` / `shipgen.js` versus vector lettering for decals (outside this area).
- IK: `chain2d.js` (2D CCD), `fparms.js` `twoBone`, `figurehands.js` locks via skeleton3d IK. Three solvers.
- Reference image loading and camera solve: `formops.js` (`loadImage`, `solvedCamera`) and refops / refops2 (outside this area). They import it, but `blueprintops.js` keeps a second underlay path.
- Builders: `blueprintops.js` build_layers (slabs) and `formops.js` form masses / sculpt are two of the several mesh builders the design unifies.
- Per-face chart packing: `bake.js` (`chartFaces`, `packCharts`) and the UV unwrap / atlas in uvops / uvunwrap.

## Notes for the plan

- `clodselect.js` is a runtime helper shipped for import by the game. Architecture section 1 says "runtime helpers for a game" are out of scope, but section 7 keeps cluster levels of detail. Decide whether the .clod sidecar and its selector stay as an export format with a reference reader or are dropped.
- R1 removes `figureops.js`, which holds the only "pose from a drawn key-pose sheet" solver (`fitDrawn`, `figurePose`), and `figurehands.js`, which holds hand locks used by `model_animate` on any rigged model. Neither the design nor human-system.md says where these move. The rig layer should list "hand / IK locks across keys" and possibly "pose from drawn markers".
- The fp 2D pipeline (`fpkit`, `fpsweep`, `fpops`) builds its guns with `model_create` and renders them through `model3d.buildModel`. "art_model stays byte-identical" protects it. Any kernel change to buildModel has to keep this path or give it an adapter.
- R4 (melee templates, weapon generator side) breaks kept 2D code: `depth.js` needs `weapon.js` `VIEW_YAW` and `fpkit.js` / `fpmelee.js` need `meleekit.js` / `melee.js`. R4 must say "remove only the generator parts" for those files.
- Damage / fracture are "kept, parked" in section 7. Here they are classified `park`. They depend on the px pixel-kit pipeline (`ctm`, `kitparts`), so later they need a port rather than a move.
- `displace.js` is not named in the design. It belongs either to the detail layer (height-map relief) or to the surface layer (texture to geometry). One layer should own it.
- `bake.js` holds the only BVH. The kernel, compare (visibility) and look services will need ray queries, so the BVH should move into the kernel as shared infrastructure, separate from AO baking.
- The text in `damageops.js` and `clusterlod.js` names a commercial platform's export profile and limit. New help and docs for the export service should keep to generic wording.
