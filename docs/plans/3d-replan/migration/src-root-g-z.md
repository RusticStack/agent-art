# Migration map: `src/*.js` (root files g to z)

Survey of the 90 `.js` files directly in `src/` whose name starts with g to z, against `architecture.md` section 7 and `README.md` drops R1 to R9. Read-only survey, 2026-11-13. Line counts are total lines (`rg -c ""`).

## Summary

This area holds the `art_model` engine (`modelops.js`, 2107 lines, mounts about 40 actions from other files), the MCP tool schemas (`mcp.js`), most of the mesh-processing core (`meshkit`, `meshbool`, `remesh`, `simplify`, `visibility`), the UV / material / export stack (`uv*`, `materials`, `glb`, `gltf*`, `lod`, `impostor`, `restbake`), the 3D skeleton and skin code, the ship / structure generators and kits, the place viewers, and a large block of 2D infrastructure (rigs, skin2d, melee, png, sheet, server, skills).

Totals per verdict (files / lines):
- keep: 38 / 13,645 (2D, pixel-style kit, infrastructure)
- core: 23 / 8,213
- tool: 2 / 993 (`skinops.js` art_rig3d, `uvops.js` art_surface)
- split: 13 / 7,131
- park: 3 / 1,781
- remove: 10 / 3,819 (all R4 ship generator / kit side, plus R7 walk)
- unsure: 1 / 383 (`lightbake.js`)

Three biggest risks:
1. Pixel-kit byte identity runs through shared code that the core wants to change: `model3d.js` imports `hull.js`, `structures.js`, `kitparts.js`, `kitrooms.js`, `kitship.js` for their registration side effects (builder and assembly registry order), every model passes `kitparts.js expandDef`, and new pixel models get the cohesive atlas by default (`uvops.js`, `uvunwrap.js`, `uvbake.js`, `uvcheck.js`). Changing or deleting any of these can change pixel exports. The core must fork or wrap them, not edit them in place.
2. `modelops.js` is one object (`MODEL_OPS`) that mixes pixel-kit, smooth, scene, place, figure, blueprint, ship and skin actions, with one wrapper loop (lines 1415 to 1430) that converts metres for every op. Its `build()` is the single build path for every style. Removing actions means editing the spreads at lines 894 to 1411 and about 80 imports, several of them from removed or parked areas (`shipgen`, `kitops`, `walk`, `placeview`, `figureops`, `place/ops`, `scene/*`).
3. Several "remove" files are reached from kept code by small helpers: `shipLengthHint` (shipgen) in `model_create`, `isKitRef`/`kitTexture` (kittex) in `texResolver`, `markerLengthNotes` (walk) in create / update, `shipkit.js` from `projectstyle.js` and `kitparts.js`, `hull.js curve` from `model/loft2.js`. Each must be cut before the file goes.

## Files

| file | lines | what it does (one line, concrete) | verdict | target | depends on (kept / removed things it imports) | used by | notes |
|---|---|---|---|---|---|---|---|
| gif.js | 106 | Animated GIF89a encoder with exact palettes | keep | | none | engine, server, fx/ops, scripts | 2D export |
| glb.js | 483 | glTF 2.0 binary writer (NEAREST samplers, embedded PNG, alpha mask, emissive / normal textures, `trsMatrix`) | core | export | png, model3d (weld, applyP), atlascount | damageops, figureops(R1), modelrig, modelops, weapon3d, meshops, preview3/model, restbake, skeleton3d, space/ops | Pixel kit exports go through `writeGLB`; output must stay byte-identical. Core export should extend it behind options that default off (as modelexport already does) |
| gltfcheck.js | 308 | Structural glTF validator incl. KHR material extensions, textures, node graph | core | export | none | damageops, matops, skinops, scripts/bench3d | Duplicate of gltfvalidate.js (see Duplicates) |
| gltfskin.js | 150 | glTF skin export of a 2D rig (one joint and quad per part) | keep | | rig, png | libops | 2D art_anim gltf |
| gltfvalidate.js | 184 | Structural glTF validator: accessors, skins, morph targets, animations | core | export | none | damageops, skinops, scripts/bench3d | Merge with gltfcheck.js into one validator |
| graph.js | 649 | Asset graph (relations, tags, notes, groups) persisted in graph.json | keep | | audio/ops, modelops (MODEL ops / model defs), kitparts (expandDef), assettypes, activity | engine | Derives model part edges via `kitparts.expandDef`; see Entanglements |
| greeble.js | 319 | Seeded scatter of small hard-surface details over a rectangle; `box greebles` | keep | (pixel kit) | util, model3d, sweep | model/box.js, model/registry.js | Pixel kit part option. Pattern / scatter logic is a candidate for detail-layer "patterns and repeats" |
| gunship.js | 275 | Hero gunship template (fuselage, interior, walkable) | remove | | hull, walk, util | shipgen | R4 ship templates. Replaced by general tools + worked examples |
| handling.js | 174 | Handling classes, grip geometry, carry positions, conform validator (body units) | keep | | none | fpkit, fpops, weapon, weaponassets | 2D first-person and rig weapon pipeline |
| hull.js | 726 | Ship hull loft from plan / profile / blended sections, creases, panel lines, plates; `hull` part | remove | | model3d, model/style, path2d, model/frames, csg, model/placement, model/math, model/options, model/registry | gunship, kitparts, layoutgen, model/loft2, model/registry, shipgen, shipkit, walk; imported for side effect by model3d.js | R2 (blended hull skin) and R4. `curve` used by model/loft2.js and `hullSurface` by layoutgen / walk must be cut first. Registry entry `hull` must be removed in a way that leaves pixel-kit builder order intact |
| impostor.js | 110 | Octahedral / ring impostor atlases via software raster | core | export | raster3d | modelexport, space/ops | Kept per section 7 |
| iso.js | 103 | Isometric draw commands | keep | | util, color | doc | 2D |
| jpeg.js | 239 | Baseline JPEG decoder (+ `decodeImage` dispatch to PNG / WebP) | keep | | png, webp | blueprintops, formops, hud/io | Reference image loading for art_ref |
| kitops.js | 218 | art_model kit / livery / generate / walk_check / budget actions | remove | | doc, shipgen(R4), layoutgen(R4), kitparts, modelkit, model/style, walk(R7), model/options | modelops (spread `kitOps`) | R4 (kit, livery, generate) and R7 (walk_check). `budget` is ship-class budget (R4). Livery painting: see Notes |
| kitparts.js | 621 | Assembly expansion `expandDef` (assemblies to plain parts, sockets, clips) + ship pass + on_hull hooks | split | | hull(R), util, assemblies, model/style, shipkit(R), model/registry, model/options | asset/critique/context, damageops, graph, kitops, meshops, model/build, modelops, preview3/model, scene/expand, skinops | Keep `expandDef` (pass-through for models without assemblies is what keeps pixel exports identical), `rotOf`, `eulerOf`, `mergeClips`. Remove the ship pass (calls into shipkit) and `on_hull` (R4). Registers 18 assemblies: park with places |
| kitrooms.js | 463 | Interior / industrial / city assemblies (corridor, room, door, hangar, tank, crane, ...) on a deck grid | park | (places) | assemblies | layoutgen; side-effect import in model3d.js | R7 rooms. A cockpit becomes an interior model |
| kitship.js | 656 | Ship detail assemblies (gun pod, fairing, hinges, stairs, clutter, scale figure) | remove | | assemblies, shipwing(R), shipkit(R), model/placement, model/math | side-effect import in model3d.js only | R4 ship kit. Clutter (crate, barrel, terminal) and scale figure registered here too |
| kittex.js | 386 | Code-painted sci-fi kit texture set (hull panels, grating, hazard, wear) with height / metal / rough | remove | | util, surface | modelops (`texResolver`: `kit:` refs), shipgen | R4 ship kit. `texResolver` line 181 resolves kit texture names for any model, pixel ones too: decide whether pixel users rely on them before removal (see Notes) |
| layoutgen.js | 296 | Seeded generators: ship interior inside a hull, mining colony, market district | remove | | hull(R), util, kitrooms(P) | kitops | R4 generators / R7 places |
| libops.js | 779 | art_anim ops (skeletons, clips, skins, retarget, batch strips, glTF) | keep | | rig, sheet, weaponassets, png, rigtemplates, rigops, animlib, depth, gltfskin, compact, assettypes, meleeops, melee | engine | 2D animation library |
| lightbake.js | 383 | Lightmaps on TEXCOORD_1, bent normals, SSS thickness, SH9 probes for exports | unsure | export? | bake, materials, util | damageops, matops, modelexport, restbake, skinops | Section 7 keeps "texture baking" but section 1 says nothing here decides how an export is lit. Lightmaps and probes are lighting. Owner / orchestrator decision settles it; thickness and bent normals are material data and would stay |
| lod.js | 244 | Texture-preserving quadric LOD simplification for exports, `switchDistance` | core | export | model3d, csg | damageops, matops, meshops, modelexport, modelkit, restbake, space/ops | Pixel export `lods` path uses it (byte identity). Duplicate of simplify.js |
| materials.js | 446 | Materials v2: glTF extensions, ORM packing, presets `V2_PRESETS`, profiles three / roblox / minimal, vertex data | core | surface | tangents | lightbake, matops, modelops, shade2, surface | Presets kept (section 7) |
| matops.js | 248 | Materials v2 glue: export stage, material editor op, channel previews | split | surface + art_surface | model3d, png, surface, materials, lod, gltfcheck, raster3d, sheet, lightbake(?), bake, model/style, shade2 | damageops, meshops, modelops, preview3/model, skinops | `exportV2` / `finishV2` to core export; `materialOp` / `describeMaterial` to art_surface; `channelPreview` to look. Roblox profile is engine-side: see Notes |
| mcp.js | 844 | MCP stdio server, tool list `TOOLS` with schemas, instructions text, proxy backend | split | (tool registry) | compact, engine, server, doc, docs, skills, activity, usage, asset/index, hud/index | bin | Keep the server. `art_model` schema loses the actions listed below; new tools art_ref ... art_export3d are added here. `art_fp` keeps `arms3d` only until R1/R9 removal |
| melee.js | 718 | 2D melee clip library and per-frame evaluation | keep | | rigtemplates, rig, rigops, meleekit | fpmelee, libops, meleeops | 2D |
| meleekit.js | 211 | Melee weapon table (sockets, clips) + 3D art_model melee templates + 2D cell | split | | none | fpkit, melee, meleeops, modeltemplates | Keep `MELEE_WEAPONS`, `MELEE_IDS`, `meleeWeapon`, `meleeCell`, `DAMAGE_TYPES` (2D). Remove `meleeTemplate` / `MELEE_TEMPLATES` (R4 melee templates) |
| meleeops.js | 825 | art_anim melee ops (install, check, sheet, paired) | keep | | rig, rigops, animlib, melee, meleekit, util, png, sheet, weaponassets | engine, libops | 2D |
| meshbool.js | 288 | BVH robust booleans, winding classification, T-junction repair | core | kernel | model/mesh, meshkit, arrange | csg, fracture, meshops, model/bodyfeatures, bploftmesh, bpshapemesh, buildhull, form, housing, joinbody, seat, skindetail | Kernel join / cut |
| meshfixtures.js | 90 | Procedural test meshes (boxes, spheres, kitbash hull, skinned bar) | keep | (tests) | model3d | tests only | Uses `kitbashHull` built from own boxes, not hull.js |
| meshkit.js | 675 | Welded triangle soup, BVH, exact orient, winding inside test, Hausdorff, manifold report, cleanup | core | kernel | model/mesh | 19 modules (arrange, critique checks, clusterlod, fracture, meshbool, meshops, model/{bodyfeatures, housing, hulllayers, joinbody, limb, sculpt, seat, skindetail}, remesh, simplify, visibility) | Best base for the kernel's validity checks |
| meshops.js | 528 | art_model boolean / remesh / decimate / cluster_lod / visibility / compare; baked-part store `.mesh.bin` | split | kernel + export + compare | model/partfilter, model3d, model/style, csg, meshbool, remesh, simplify, clusterlod, clodselect, visibility, meshkit, glb, matops, png, model/compare, kitparts, model/compare2, model/bpread, model/stamps, model/bptrace, place/ops(P), model/dsheet, blueprintops(R3 side), arch/drawcheck(P), sheet, formops, model/formcam, meshviz, lod, proxies | modelops | boolean / remesh / decimate to kernel; cluster_lod / visibility to export; `model_compare` (silhouette IoU vs blueprint or image) to compare; `packMesh` / `loadBaked` to document. Imports from place/ops and arch/drawcheck must be cut |
| meshviz.js | 82 | Shaded render + wireframe overlay, colour per face set | core | look | raster3d | meshops | Debug view for facets / clusters |
| model3d.js | 58 | Public entry of the pixel mesh builders; re-exports model/*; side-effect imports in fixed order | keep | (pixel kit) | poly2d, ctm, sweep, greeble, surface, displace, csg, color, hull(R), structures(split), kitparts, kitrooms(P), kitship(R) + model/* | 36 modules | The side-effect import order (lines 33 to 46) fixes registration order. Removing hull / kitship imports needs a check that pixel output is unchanged |
| modelexport.js | 477 | Export / preview extras: morphs, shadow split, GPU-instanced greebles, LOD chains, AO, collision / occluder, impostors, cull, stats; `model_trim` | split | export | model3d, model/style, png, doc, bake, lod, proxies, impostor, raster3d, modelrig, surface, lightbake(?), restbake | damageops, modelops, preview3/model, skinops | Most to core export. `model_trim` (trim sheet canvas) stays in art_model pixel kit. Room / portal cull (R7) parks. Each extra is opt-in, which keeps plain exports identical |
| modelkit.js | 288 | Marker / light nodes, Roblox mesh split, scale-class budgets, draw calls, mood | split | | model3d, lod, modelrig | kitops, modelops, shipgen | Keep `addMarkerNodes` / `markerMeta` (sockets / markers on export). Remove `shipClass`, `SCALE_CLASSES`, `normBudget`, `budgetReport`, `moodOpts` (R4 / R5). `splitScene` / `splitMesh` (triangle limit per engine) is engine-side: see Notes |
| modelops.js | 2107 | art_model engine: store, build, summary, all actions (see list below) | split | art_model pixel kit + several | ~80 imports, incl. removed: shipgen, kitops, kittex, walk, figureops, figurehands, place/ops, placeview, scene/*, preview3 looks | assets, cleanup, engine, fpops, fpsweep, graph, review, server | Handler list with verdicts below |
| modelrig.js | 459 | Rigid-part rigs: nodes, poses, clips, sockets, quaternions, glTF animation | core | rig | model3d, glb, model/style | 14 modules incl. figure*(R1), fpops, fpsweep, skeleton3d, skin3d, weapon3d | Pixel kit rigs (fp_arms / fp_rifle templates, art_fp kit) depend on it: keep its behaviour fixed; sockets / clips code is the rig layer's start |
| modelstore.js | 16 | Late-bound accessor for model defs / build (breaks an import cycle) | keep | document | none | blueprintops, figurefp, figureops, formops, modelops, place/ops, refops | Pattern to reuse for the asset store |
| modeltemplates.js | 270 | `template` starters: fp_arms, fp_rifle, fp_pistol, ship and melee templates | split | | meleekit, shipgen(R) | modelops | Keep fp_arms / fp_rifle / fp_pistol (pixel viewmodels used by art_fp). Remove ship templates (via shipgen) and melee templates (R4) |
| path2d.js | 317 | Compact 2D point grammar (arcs, curves) to polylines | core | kernel | none | arch/geom, hull, model/outline, model/sections, structures, sweep | Shared by pixel builders too; do not change output |
| pixelops.js | 89 | Scale2x / 3x, RotSprite | keep | | none | doc, fp2d*, fppaint, rig, skin2d | 2D |
| placeview.js | 414 | Named place shots, fog, sky, scale figure for preview | park | (places) | color, model3d, raster3d, doc, sheet, png, model/mesh, model/math, placewalk | modelops (`model_preview` path), preview3/model, scene/critique/map | R7. modelops imports 7 functions from it |
| placewalk.js | 904 | Place analysis: footprint, walkable surfaces, eye shots, walk frames | park | (places) | model3d, raster3d | placeview, scene/critique/views | R7 (walk checks are listed as removed; this file is the place viewer's geometry, so park with places) |
| png.js | 154 | PNG encoder / decoder, crc32 | keep | | none | ~45 modules | Infrastructure |
| poly2d.js | 225 | Marching squares, simplification, hole bridging, ear-clip triangulation | core | kernel | none | ~37 modules incl. model3d | Shared by pixel builders; do not change output |
| projectreview.js | 159 | art_project brief / review of a styled 3D project | keep | | activity, png, sheet, model/style, asset/critique, asset/ops, projectstyle | modelops | Touches 3D models; reroute to art_look later |
| projectstyle.js | 787 | Project style for 3D (roles, palettes, bevels, wear, brief) | keep | | color, model/style, model/bevel, model/options, shipkit(R), ground/roles(P) | archetype/*(R4), asset/*, engine, modelops, projectreview, scene/critique/* | Imports shipkit (R4) and ground/roles (parked): cut `ROLES` / shapes from shipkit before shipkit is removed |
| proxies.js | 306 | Convex hulls, box sets (collision / occluder), room + portal cull | split | export | model3d, bake | fracture, meshops, modelexport | `convexHull`, `boxSet`, `buildProxy` to core export; `normCull` / `cullLayout` park (R7 interiors) |
| raster3d.js | 583 | Software rasterizer: views, cameras, z-buffer, nearest sampling | core | look | sheet, model3d, shade2 | 13 modules incl. modelops, placeview, placewalk, uvops, impostor | Pixel kit `render` (sprite sheets) and software preview depend on it: keep its output fixed |
| refops.js | 374 | art_model refs: reference set, outline, regions, measure, compare sheet, build (first mass), turntable, overlay | split | reference + compare | modelstore, formops, model/formcam, png, model/refs, refops2 | blueprintops, modelops | Store / outline / regions / overlay / measure to art_ref; compare and turntable to art_look; `build` / `from_refs` (`fromRefs`) remove (R2) |
| refops2.js | 164 | Full-size prepared reference, modelled-backdrop cut, mask hints, regions at 4 levels, region scores vs facets | split | reference + compare | formops, png, model/refs, model/refseg | refops | R6: automatic separation (`prepared2`, `doubtBoxes`, `regionsOf`) stays only as a first guess for assisted tracing; `regionScores` / `modelRegions` to compare |
| remesh.js | 451 | Voxel dual-contouring remesh, quad retopology, close open mesh, cleanup | core | kernel | model3d, meshkit, simplify, csg | damage, fracture, meshops, visibility | "Re-mesh to facets" base |
| restbake.js | 95 | AO / lightmap / LOD on the rest pose for rigged and skinned exports | core | export | model3d, bake, lightbake(?), glb, lod | modelexport, skinops | Lightmap part follows lightbake's verdict |
| review.js | 317 | Review annotations from the web UI | keep | | png, sheet, modelops | engine | Imports modelops (model thumbnails) |
| rig.js | 998 | 2D rigs: parts, joints, poses, IK, render | keep | | pixelops, weapon, depth, skin2d, chain2d | 16 modules incl. model/build, skinops | `model/build` and `skinops` import it (2D to 3D retarget) |
| rigdebug.js | 89 | Layer stack / debug render for the UI Layers view | keep | | rig, png, engine | server | 2D |
| rigops.js | 810 | art_rig ops | keep | | doc, png, sheet, rigtemplates, weapon, rig, depth, consistency, chain2d, skin2dops | engine, libops, melee, meleeops, skin2dops | 2D |
| rigtemplates.js | 400 | 2D rig templates | keep | | none | libops, melee, rigops, weaponassets | 2D |
| server.js | 417 | HTTP server, REST op API, SSE | keep | | gif, png, assets, modelops, audio/ops, audio/wav, rigdebug | mcp | Imports modelops (thumbnails) |
| shade2.js | 196 | Software shading for materials v2 (lightmap, clearcoat, channel views) | core | look | materials | matops, raster3d | Software path only; three.js studio is the main look |
| shading.js | 257 | 2D form shading and cell patterns | keep | | util, color | doc | 2D (name is not 3D) |
| sheet.js | 124 | Contact sheets, image packing | keep | | doc, color | ~17 modules | Infrastructure; look sheets reuse it |
| shipgen.js | 294 | Ship templates fighter / dropship / hauler / capital_ring, livery painter | remove | | hull(R), util, fonts, modelkit, gunship(R), kittex(R) | kitops, modelops (`shipLengthHint`), modeltemplates | R4. `paintLivery` / `paintKitTextures` go with it |
| shipkit.js | 425 | Ship pass of assembly expansion: clean hull surface, anchors, livery regions, value check | remove | | hull(R), model/placement, model/math, assemblies, model/style | archetype/languages(R4), kitparts, kitship, modelops (`shipReply`, `paletteExport`, `drawCalls`), projectstyle | R4. `deltaE` / `labOf` colour helpers duplicate projectstyle's; `drawCalls` used in modelops summary |
| shipwing.js | 207 | Airfoil wing panel part `airfoil` | remove | | model/mesh, model/faces, model/math | kitship, model/registry | R4. Registry entry must be removed with it |
| simplify.js | 292 | Attribute-aware half-edge quadric decimation on soups | core | kernel | meshkit | clusterlod, formops, meshops, model/sculpt, remesh | Decimate-to-LOD base; duplicate of lod.js |
| skeleton3d.js | 659 | 3D bone hierarchy, templates (humanoid, quadruped, chain), IK, clip sampling, bones from rig parts / 2D library, retarget from 2D | core | rig | model3d, modelrig, glb | figurehands(R1), figureops(R1), modelops, skin3d, skinops | Rig layer start; `landing_gear` template is R4 flavour |
| skills.js | 324 | Skill recipes served via art_help | keep | | audio/docs, space/docs, fx/docs | mcp | 3D skills that name removed actions need rewriting (out of code scope) |
| skin2d.js | 869 | 2D lattice mesh skinning | keep | | pixelops, rig | rig, skin2dops | 2D |
| skin2dops.js | 310 | art_rig skin / weights / shapes / chain / export | keep | | rig, rigops, skin2d, png | engine, rigops | 2D |
| skin3d.js | 625 | Vertex weights (distance / heat / rigid / paint), blend shapes, LBS, sockets, split by bones, Roblox profile | core | rig | model3d, skeleton3d, modelrig | damageops, skinops | Rig layer start; Roblox profile engine-side |
| skinops.js | 403 | art_model skeleton / skin / weights + skeletal animate / pose / retarget hooks | tool | art_rig3d | model3d, model/style, kitparts, modelrig, modelexport, bake, lightbake, restbake, damagerig, rig, animlib, skeleton3d, skin3d, gltfvalidate, gltfcheck, matops, raster3d, png | damageops, figureops(R1), modelops, preview3/model | Thin op layer already |
| structures.js | 693 | Builders truss, beam, revolve, dome, rock, wing panel, catwalk, landing pad, neon, sign, holo, fog card, light, marker, decal; `withGen`, `transformMarkers` | split | | model3d, sweep, model/style, path2d, model/bevel, util, fonts, color | arch/ops, fx3d/part, ground/*, model/build, model/facet, model/registry, place/*, plants/* | Keep `withGen`, `genTex`, `transformMarkers` (model/build), `beamFaces` (model/facet), `textPixels` / `textTex` / `decal` (lettering, decals) and `light` / `marker`. Builders truss / catwalk / landingPad / container / fogCard / holo park with places; `wingPanel` remove (R4); fog card is R5. All registered in model/registry: pixel kit can use them, so do not delete without the byte check |
| surface.js | 274 | PBR presets, metal / rough maps, normal from height, bump, trim sheets | core | surface | util, materials | kittex, matops, model/surfaces, modelexport, modelops, sweep | Pixel kit uses trim and bump: output fixed |
| sweep.js | 304 | Sweep section along a path (pipes, cables, tube part) | keep | (pixel kit) | model3d, poly2d, surface, model/style, path2d, model/bevel, model/frames | damage, greeble, model/formrod, model/registry, structures | Candidate for kernel "rail / rod" body |
| tangents.js | 138 | MikkTSpace-style tangents | core | export | none | materials | |
| usage.js | 363 | MCP usage logging | keep | | none | docs, mcp | |
| util.js | 99 | Seeded RNG, hash, dither, arg parsing | keep | | none | ~60 modules | |
| uvbake.js | 529 | Atlas bakes: resampling into atlas, cohesion masks (AO, cavity, edge wear, grime), palette compose | core | surface | bake, util, color, uvunwrap, fonts | uvops | Pixel kit default atlas runs through it; palette-locked compose is pixel-only. Grime tuning frozen (R8) |
| uvcheck.js | 235 | Cohesion check of a multi-part model | core | surface | uvunwrap, model/style | modelops, uvops | |
| uvops.js | 590 | art_model unwrap op, atlas canvas I/O with paint preservation, projection painting, build hook | tool | art_surface | doc, uvunwrap, uvbake, uvcheck, raster3d, sheet, png, bake, color, model/style, plants/plants(P) | modelops | Default for new pixel models (`AUTO_UNWRAP`): pixel kit needs the current behaviour |
| uvunwrap.js | 682 | Facets, hinge-unfolded charts, seam placement, shelf packing, texel map | core | surface | ctm | modelops, uvbake, uvcheck, uvops | UV layout start |
| visibility.js | 175 | Occluder boxes, cells and portals, sampled PVS | core | export | meshkit, remesh | meshops | Cells / portals are interior-level (R7 flavour); occluders are export |
| walk.js | 336 | Player metrics, deck fitting in hulls, walk_check, navmesh export, `markerLengthNotes` | remove | | hull(R), bake, model3d | gunship(R), kitops(R), modelops | R7 walk checks / R4. `markerLengthNotes` (create / update notes) and `navMesh` / `WALK_KINDS` (export) used by modelops: cut first |
| weapon.js | 1058 | 2D rig weapon handling: grips, carry states, two-bone hands, metrics | keep | | rig, handling | depth, rig, rigops, weaponassets | 2D; NOT a 3D generator (see Notes) |
| weapon3d.js | 361 | First-person 3D hold solver: gun grips, carry states, arms onto grips, dead zone | keep | (pixel kit) | model3d, modelrig, glb | modelops (`model_check {hold}`, `hold` on animate / render) | Used by pixel fp viewmodels (fp_arms + gun models, art_fp kit / sweep). If R9 is read to cover it, it becomes remove; owner reading needed |
| weaponassets.js | 280 | 2D runtime weapon layers, sheets, conform | keep | | rig, weapon, rigtemplates, handling | libops, meleeops | 2D |
| webp.js | 224 | Lossless WebP decoder | keep | | none | hud/io, jpeg | |
| zip.js | 84 | Tiny ZIP writer / reader | keep | | png | engine | |

### `art_model` actions in `mcp.js` (line 305 enum)

| action | handler file | verdict |
|---|---|---|
| create, update, info, list, delete | modelops.js | stays (pixel kit); smooth bodies move to art_solid / art_sculpt `create` / `edit` |
| preview | modelops.js | stays (pixel kit, software + three); looks beyond neutral (`look`, `env`, `match`, set, aimed lights, fx) removed (R5); neutral studio + turntable moves to art_look |
| export | modelops.js | stays (pixel kit); smooth path moves to art_export3d; `walk`, `budget`, `static`/`split` by ship class removed (R4 / R7) |
| ctm | modelops.js | stays (pixel kit) |
| pose, animate | modelops.js | stays (rigid rigs of pixel kit); skeletal `bones` / `retarget` moves to art_rig3d |
| render | modelops.js | stays (pixel sprites) |
| check | modelops.js | stays for `hold` (pixel fp); scene check removed (R7) |
| trim | modelexport.js | stays (pixel kit) |
| skeleton, skin, weights | skinops.js | moves to art_rig3d |
| material | modelops.js / matops.js | moves to art_surface (pixel kit keeps reading materials it already has) |
| boolean, remesh, decimate | meshops.js | moves to kernel ops in art_solid / art_sculpt |
| cluster_lod, visibility | meshops.js | moves to art_export3d |
| kit, livery, generate, budget | kitops.js | removed (R4) |
| walk_check | kitops.js | removed (R7) |
| damage, fracture | damageops.js | parked (kept, later on the core as asset variants) |
| unwrap | uvops.js | moves to art_surface; pixel default auto-unwrap stays internal to art_model |
| blueprint, linework | blueprintops.js | blueprint plan / buildings / rooms parked (R7); drawn sections that feed bodies to art_solid (see the blueprintops survey) |
| build_layers | blueprintops.js | removed (R3) as a weapon builder; flat plate kept as one body kind |
| compare | meshops.js | moves to art_look compare |
| figure | figureops.js | removed (R1) |
| build_place | place/ops.js | parked (R7) |
| form | formops.js | facet editing (points / faces / ridges) moves to art_sculpt facet control; `to_form {style:"sculpt"}` removed (R2) |
| refs | refops.js | moves to art_ref (store, outline, regions, measure, overlay) and art_look (compare, turntable); `build` / `from_refs` removed (R2) |

Schema fields that go with the removed actions: `template` values gunship / fighter / dropship / hauler / capital_ring / melee_* (R4), `kind` interior / mining_colony / market (R4), `hull`, `mood`, `walk`, `budget`, `class` (ship class), `strips` / `stripes` / `hazard` / `mark` / `colors` (livery), `look`, `env`, presentation keys (R5), `lightmap` / `probes` (pending lightbake), `profile:"roblox"`, `r15`.

### `modelops.js` handlers one by one

| handler / block | lines | verdict |
|---|---|---|
| store helpers `modelDir`, `models`, `storedModel`, `getModel`, `saveModel`, `modelDefs` | 89-131, 1697 | keep for pixel kit; pattern for the asset document store |
| `texResolver` | 153 | keep (pixel kit); cut the `kit:` texture branch with kittex (R4) |
| `build`, `buildCtx`, `subBuilder` | 280-326 | keep (pixel kit); the smooth path moves to the kernel's build |
| `summary`, `partsBrief`, `wearReport`, `solidBounds` | 351-452 | keep; measured-facts reply is the model for core replies. Uses shipkit `drawCalls` / `shipReply` (cut) |
| `exportSockets`, `rigOf`, `checkRig`, `clipSamples` | 453-505 | keep (pixel rigs); sockets reused by rig layer |
| `previewImage`, `placeFilter` | 506-601 | keep (software preview); place filter parks |
| sprite render helpers `quantizeFrames`, `outlineFrame`, `placeFrames`, `paletteOf` | 602-702 | keep (pixel kit) |
| `sceneAtlas`, `sceneHash`, `sceneRun`, `sceneVerdict`, `compositionBudget` | 327-350, 703, 768-828 | park (R7 scenes) |
| `placeCritiqueRun` | 829-868 | remove (R7 place critique) |
| `fromTemplate` | 869 | keep for fp_* templates; ship / melee templates removed (R4) |
| `applyPatch`, `partIndex`, `MODEL_KEYS` | 708-767 | keep; MODEL_KEYS loses `livery`, `scene`, `presentation`, `melee`, `fp` only after removal is complete |
| spread `BLUEPRINT_OPS` (blueprint, build_layers, linework) | 895 | see action table: park / remove R3 / to art_solid |
| spread `FIGURE_OPS` (figure) | 896 | remove (R1) |
| spread `PLACE_OPS` (build_place) | 897 | park (R7) |
| `model_ctm` | 902 | keep (pixel kit) |
| `model_create` | 932 | keep (pixel kit); smooth branch to art_solid / art_sculpt; `shipLengthHint` (R4), scene and plant branches (park), `markerLengthNotes` (R7) cut |
| `model_update` | 993 | keep (pixel kit); scene undo / presentation patch (R5) / refs patch (to art_ref) split out |
| `model_info` | 1044 | keep |
| `model_pose` | 1052 | keep (rigid rigs) |
| `model_animate` | 1075 | keep (rigid rigs); skeletal path to art_rig3d; `holdAnimate` keep with weapon3d |
| `model_render` | 1102 | keep (pixel sprites) |
| `model_check` | 1243 | keep (`hold`); scene branch park |
| `model_list`, `model_delete` | 1278, 1281 | keep |
| `model_preview` | 1296 | split: software / three base keep; `matchLook` (R5 scene camera matching), `withLook`, `withStage`, `withKeyLight`, `withFxPreview` (R5 / parked fx) remove; `fitViews` (Y3 fitted camera) to art_look |
| `model_material` | 1317 | to art_surface |
| `model_export` | 1338 | keep (pixel kit); smooth path to art_export3d; walk / budget / static-split ship class removed |
| spread `MODEL_EXTRA_OPS` (`model_trim`) | 1400 | keep |
| spread `skinOps` | 1401 | to art_rig3d |
| spread `refOpsFor` (model_refs) | 1402 | split, see refops.js |
| spread `formOpsFor` (model_form) | 1403 | split (facet control to art_sculpt; to_form sculpt R2 remove) |
| spread `meshOpsFor` | 1404 | split, see meshops.js |
| spread `kitOps` | 1405 | remove (R4 / R7) |
| spread `damageOps` | 1406 | park |
| spread `uvOps` | 1407 | to art_surface (pixel auto-unwrap stays) |
| spread `assetOps` (asset_critique, asset_allow) | 1408 | out of this area (`src/asset/`); its place critique hook removed (R7) |
| spread `projectStyleOps` | 1410 | keep (art_project) |
| metres wrapper loop + `smoothArgs`, `restyled` | 1413-1430, 1535-1565 | moves to core document (one unit vocabulary); pixel ops pass through unchanged |
| `aimArgs`, `refsBeside`, `turntableNote`, `sheetViews`, `turntableViews`, `modelPivot`, `turntableSize` | 1436-1534 | turntable / refs beside to art_look; aimed lights remove (R5) |
| hold block `unitDef`, `holdSetup`, `holdPosed`, `gunVisibility`, `holdReport`, `holdAnimate` | 1577-1696 | keep (pixel fp viewmodels, with weapon3d) |
| `restShown`, `modelThumbnail` | 1757, 1767 | keep |
| `assembleGLB` | 1775-1916 | keep (pixel export); core export starting point |
| `uvExtras`, `cohesionOf`, `exportCohesion`, `suggestUnwrap`, `sweepTrials`, `onWorkspaceCopy`, `seamFix`, `seamWarning`, `unwrapNote` | 1917-2091 | keep with uvops (pixel default atlas) |
| `templateNote`, `socketHint` | 1943, 2079 | keep |

### What the pixel-style kit needs unchanged (byte-identical output)

- Build: `model3d.js` and the side-effect import order it fixes; `model/registry.js` builder set and order (incl. entries from `structures.js`, `greeble.js`, `sweep.js`, and today also `hull.js` and `shipwing.js`); `kitparts.js expandDef` pass-through; `poly2d.js`, `path2d.js`, `surface.js` (trim, bump, PBR), `ctm.js`.
- Texture: `texResolver` (modelops), default atlas `uvops.js` + `uvunwrap.js` + `uvbake.js` + `uvcheck.js` with `AUTO_UNWRAP`.
- Rigs: `modelrig.js`, `modeltemplates.js` fp_* templates, `weapon3d.js` and the hold block for art_fp.
- Output: `glb.js writeGLB`, `assembleGLB`, `modelexport.js` extras (opt-in), `lod.js` for `lods`, `raster3d.js` for render and software preview, `sheet.js`, `png.js`.
- Store / reply: `models`, `saveModel`, `summary`, `MODEL_KEYS`, `applyPatch`.
- Rule for packages: the core forks from these files (new modules) instead of editing them; a golden-file test over a set of pixel models (create, render, export bytes) gates every removal in this area.

## Entanglements

Kept file importing or calling a removed / parked file:
- `modelops.js` -> `shipgen.shipLengthHint` (model_create), `kittex.isKitRef` / `kitTexture` (texResolver), `walk.WALK_KINDS` / `navMesh` / `markerLengthNotes` (create, update, export), `shipkit.shipReply` / `paletteExport` / `drawCalls` (summary, export), `kitops.kitOps` (spread), `modelkit.shipClass` / `SCALE_CLASSES` / `normBudget` / `budgetReport` / `moodOpts`, `placeview.*` (wantsPlace, placeGuard, placeSize, placeViews, figureDef, placeSetup, renderPlaceSoftware), `figureops.FIGURE_OPS` / `figurePose`, `figurehands.withLocks`, `place/ops.PLACE_OPS`, `scene/*`, `plants/plants.*`, preview3 look / stage / keylight / lookmatch / photocompare / envpresets (R5), `fx3d/preview` (parked fx).
- `model3d.js` -> side-effect imports of `hull.js`, `kitrooms.js`, `kitship.js` (assembly / builder registration).
- `model/registry.js` (outside area) -> `hull.hull`, `shipwing.airfoil`, `structures.*` builders.
- `model/loft2.js` (outside area) -> `hull.curve`.
- `kitparts.js` (split) -> `shipkit` ship pass, `hull` hooks.
- `projectstyle.js` (keep) -> `shipkit.js` (roles / colour helpers), `ground/roles.js` (parked).
- `meshops.js` (split) -> `place/ops.js`, `arch/drawcheck.js` (parked), `blueprintops.js` (partly R3).
- `uvops.js` (tool) -> `plants/plants.js` (parked).
- `graph.js`, `review.js`, `server.js` (keep) -> `modelops.js`; `graph.js` -> `kitparts.expandDef`.
- `skinops.js`, `skeleton3d.js`, `modelrig.js` are imported by `figureops.js` / `figurehands.js` (R1): removal of R1 is one-directional and safe for them.
- `modeltemplates.js` -> `shipgen.SHIP_TEMPLATES`, `meleekit.MELEE_TEMPLATES` (R4).
- `structures.js` builders are imported by parked `place/*`, `ground/*`, `plants/*`, `arch/ops.js`: parking keeps them; deleting them would break parked code.

Shared helpers used across verdict groups: `util.js`, `png.js`, `sheet.js`, `model3d.js` (36 importers), `raster3d.js` (13), `meshkit.js` (19), `poly2d.js` (37), `path2d.js`, `modelrig.js` (14), `glb.js`, `bake.js` (outside area), `model/style.js` (outside area, unit conversion everywhere).

Removal order suggested by the imports: (1) cut the small helpers above out of modelops / projectstyle / kitparts / loft2 / registry; (2) remove `kitops`, `layoutgen`, `walk`, `gunship`, `shipgen`, `kitship`, `shipwing`, `kittex`, `shipkit`; (3) remove `hull.js` last, after `model/loft2.js` and `model/registry.js` no longer need it; byte check of pixel models after each step.

## Reusable for the core

- Mesh representation with regions: `meshkit.js soupOf` / `SOUP_FACE_PROPS` / `meshFromTris` (welded soup with per-corner attributes and face props; no named regions or landmarks yet, regions would be a face prop). `model/mesh.js Mesh` (outside area) groups faces by texture, not by region.
- Closed-solid operations: `meshbool.js robustBoolean` / `unionAll` / `subtractAll` (closed inputs give a closed, edge-manifold result; needs closed inputs). `meshkit.js manifoldReport`, `components`, `cleanupMesh`, `TriBVH`, `orient3d` (validity checks). `remesh.js closeOpenMesh`.
- Re-mesh to facets: `remesh.js voxelRemesh` (dual contouring with sharp features; resolution bound, blurs thin parts), `quadRemesh`; `simplify.js decimateMesh` / `simplifySoup` (vertices only move onto neighbours; attribute-aware).
- Sculpt-like deformation: nothing in this area; `skin3d.js` heat-diffusion weights and `subdivideMesh` are the nearest (smooth fall-off over a mesh). Sculpt code is in `model/sculpt.js` (outside area).
- Features / detail: `greeble.js greebleLayout` (non-overlapping scatter on a rectangle, flat region frame only), `sweep.js sweepPath` (rails, rods, cables with rotation-minimising frames), `structures.js textPixels` / `textTex` / `decal` (lettering and decal parts).
- UV: `uvunwrap.js facetsOf`, `buildCharts`, `packIslands`, `texelMap` (isometric charts, seams to least visible edges; tied to the built-model face records); `uvcheck.js cohesionCheck`.
- Texture layers: `uvops.js` atlas canvas I/O with paint preservation (uses the 2D Doc / layer engine, as the design wants); `uvbake.js bakeMasks` (AO, cavity, edge wear, grime masks; palette compose is pixel-only); `surface.js heightToNormal`, `mrTexture`, `paintTrimSheet`.
- Materials: `materials.js normV2`, `V2_PRESETS`, `packORM`, `makeV2`; `matops.js materialOp`.
- Skeleton / weights / morphs: `skeleton3d.js` (templates, IK, `sampleSkelClip`, `solvePoseState`, `retargetFrom2D`, `bonesFromLibrary`); `skin3d.js normalizeWeights`, `skinMesh` (distance / heat / rigid / paint), `deformMesh`, blend shapes, `skelSockets`; `modelexport.js attachMorphs`; `modelrig.js` sockets, quaternions, clip sampling (rigid only).
- Reference handling: `refops.js` (ref set by view, outline, regions, measure, overlay; `sheetUnderlays`); `refops2.js prepared2`, `maskStats`, `doubtBoxes` (first guess and doubt crops for assisted tracing, R6); `jpeg.js` / `webp.js` / `png.js` decoders.
- Compare: `refops2.js regionScores` / `modelRegions` (region-by-region vs model facets from the same view); `meshops.js model_compare` (silhouette IoU); `refops.js compare` sheet. No "change since last run" history in this area except the refs history key in `MODEL_KEYS`.
- Preview rendering: `raster3d.js makeCamera`, `renderCamera`, `renderViews` (orthographic shared scale; nearest texels); `meshviz.js renderMeshViz`; `shade2.js` for channels. The three.js studio is in `preview3/` (outside area).
- Export: `glb.js writeGLB`, `modelops.js assembleGLB`, `modelexport.js exportExtras` (LOD chains, morphs, proxies, impostors), `lod.js`, `impostor.js bakeImpostor`, `proxies.js convexHull` / `boxSet`, `visibility.js occluderBoxes`, `restbake.js bakeRest`, `tangents.js computeTangents`, `gltfcheck.js` + `gltfvalidate.js`, `skin3d.js splitByBones`.

## Duplicates

- Two glTF validators: `gltfcheck.js validateGLB` / `parseGLB` and `gltfvalidate.js validateGLB` / `parseGLB` (same export names; skinops and damageops import both).
- Two quadric decimators: `lod.js simplifyMesh` (on `Mesh`, texture-preserving, for export LODs) and `simplify.js decimateMesh` / `simplifySoup` (on soups, for decimate / cluster LOD / remesh).
- Two compare paths: `meshops.js model_compare` (silhouette IoU vs blueprint or image) and `refops.js` compare (per-view ref sheet with scores) plus `refops2.js regionScores`; also `model/compare.js` / `model/compare2.js` (outside area) and `preview3/photocompare.js`.
- Several mesh builders in this area alone: `hull.js` (blended loft), `shipwing.js` (airfoil loft), `structures.js` (truss, revolve, dome, rock), `sweep.js`, `greeble.js`, plus the `model/*` builders.
- Two rig paths: rigid `modelrig.js` and skeletal `skeleton3d.js` / `skin3d.js` (`skeleton3d.bonesFromRig` bridges them); `qMul` / `qSlerp` in modelrig and `qRot` / `qFromTo` in skeleton3d, and `eulerOfQuat` in both skeleton3d and weapon3d.
- Colour science twice: `shipkit.js labOf` / `deltaE` / `lightness` and `projectstyle.js labOf` / `lchOf` / `deltaE`.
- Two decal / lettering paths in this area: `structures.js decal` / `textTex` and the livery painter `shipgen.js paintLivery` (decals, faction mark); the blueprint decal paths are outside this area.
- Two weapon hold solvers: 2D `weapon.js solveHeld` and 3D `weapon3d.js solveHold3D` (different spaces; both keep, but note it).
- Budget / triangle counts: `modelkit.js meshTriangles` / `sceneTriangles` and `blueprintops.js modelTris` (imported by modelops).

## Notes for the plan

- `README.md` R4 lists "`src/weapon.js` generator side" as removed. `src/weapon.js` is the 2D rig weapon-handling module (art_rig / art_anim), with no generator side; it must be kept. The 3D weapon generator code is elsewhere (`src/archetype/`, blueprint / templates); `weapon3d.js` is the first-person hold solver.
- R9 ("3D first-person composition") vs `weapon3d.js` and the `hold` block in modelops: these serve the pixel viewmodel pipeline (art_fp kit / sweep on fp_arms + gun models), which is pixel-kit work that must stay. The design should say explicitly that R9 removes only figure-built arms (`arms3d`) and not this.
- `lightbake.js` (lightmaps, SH probes) is not named in section 7 and conflicts with "nothing here decides how an export is lit". Needs a decision.
- Engine-specific export profiles (`profile:"roblox"`, Roblox mesh split in `modelkit.js`, `skin3d.robloxProfile`, `matops` SurfaceAppearance, `packing:"unity_mask"`) are not mentioned by the design. Export service lists glTF only.
- Livery (`kitops model_livery`, `shipgen paintLivery`, `shipkit` livery regions and the value / contrast readability check) is removed with R4 here, but the design's surface layer has decals and materials per region only; a ship livery painter (masks, stripes, hazard) has no named replacement. If wanted, it belongs to art_surface as layers.
- `model3d.js` registers ship / room assemblies and the hull builder by import order; the design says the pixel kit stays byte-identical but does not say whether pixel users may still use the `hull`, `airfoil`, assemblies and `kit:` textures through art_model. Removing them changes what the pixel kit accepts (not its bytes for models that do not use them). The owner should confirm that pixel models do not depend on R4 parts.
- Section 7 keeps "visibility" and "cluster levels of detail"; `visibility.js` cells / portals and `proxies.js` room cull are interior-level data for a game (R7 flavour). Suggest keeping occluders and LOD, parking cells / portals / cull.
- The asset document (section 3) needs the metres / units boundary that today lives in the modelops wrapper loop and `model/style.js`; it is not in any layer list.
- `modelstore.js` exists only to break an import cycle with modelops; the new document store should be designed without that cycle.
- `graph.js`, `review.js`, `server.js`, `cleanup.js`, `assets.js` read model definitions directly from modelops; new tools' assets must be visible to them (graph edges, thumbnails, trash) or those features regress for 3D.
