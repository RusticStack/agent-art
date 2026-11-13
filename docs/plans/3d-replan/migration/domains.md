# Migration map: domain folders

Survey area: `src/archetype/` (with `families/`), `src/scene/`, `src/arch/`, `src/place/`, `src/ground/`, `src/plants/`, `src/fx/`, `src/fx3d/`, `src/space/`, `src/asset/`, `src/hud/`, `src/audio/`. Read-only survey, 2026-11-13, against `architecture.md` section 7 and `README.md` section 3.

## Summary

These folders hold the generators (archetypes), the place / building / room / ground / plant builders that register as `art_model` part types, scene documents and their critique, 3D and 2D effects, planets, the HUD tool, the audio tool and the single-model critique behind `art_asset critique`.

Totals (162 code files, 37,958 lines; the bundled audio sample bank is 29 data files, one row):

| verdict | files | lines |
|---|---|---|
| remove | 38 | 9,346 |
| park | 80 | 17,303 |
| keep | 26 (+29 data) | 7,095 |
| core | 6 | 1,478 |
| tool | 8 | 1,406 |
| split | 4 | 1,330 |
| unsure | 0 | 0 |

The three biggest risks:
1. `src/model/build.js` (kept, core starting material) imports parked code on every build: `isScene` / `expandScene` (`scene/expand.js`), `NON_WALK_TOP` (`scene/geom.js`), `sharePaveStrips` (`ground/share.js`), `wrapMesh` / `wrapFrame` (`arch/wrap.js`), `liningWrapMesh` (`arch/liningwrap.js`), `bindFxSockets` (`fx3d/socket.js`). `src/model/registry.js` registers about 40 part types from `arch/`, `ground/`, `plants/`, `place/`, `fx3d/`. Parking these folders while moving build and registry onto the kernel needs a seam (a parked-part plug-in list) or the kernel inherits them.
2. The kept decal path depends on the parked HUD rasterizer: `src/model/dpaint.js` and `src/model/dsheet.js` import `coverage` / `strokeLoops` from `hud/raster.js` (which re-exports `strokeLoops` from `hud/runtime/fx.js`). The surface layer cannot be moved without either moving the rasterizer into shared code or keeping a cross-dependency on `hud/`.
3. The single-model critique (`src/asset/critique/`) is the only working validity check (open shells, interpenetration, floating, z-fighting, exact triangle distance on BVHs) but it reads `art_model` part definitions (`model3d.js`, `kitparts.js`, `meshkit.js`) and its fixes are `art_model update {set:{<part>}}` calls verified by rebuild. On the kernel the checks survive; the fix generation and the part-to-face source map must be rewritten against the recipe, and `archetype/ops.js` and `scene/critique/plan.js` both call into it, so removal order matters.

## Files

Lines from `rg -c ""`. "model" means `art_model`. Imports of `src/model/*` that are not named are core starting material from other areas.

### src/archetype (R4: generators and archetypes)

| file | lines | what it does | verdict | target | depends on | used by | notes |
|---|---|---|---|---|---|---|---|
| src/archetype/index.js | 187 | archetype registry, `archetypeIds`, family list | remove | - | solver, forms, subs, languages, families; model/options, model/style | archetype/*, place/ops.js, scene/dressops.js | R4. Replaced by library entries (saved hand-built assets). place/ops and scene/dressops import `archetypeIds` |
| src/archetype/ops.js | 493 | `archetypeOps`: asset options / design / vary engine ops; definition check runs the critique | remove | - | design, sameness, descriptor, solver, style; asset/critique/index.js `runCritique`; projectstyle | asset/ops.js | R4 |
| src/archetype/design.js | 529 | choices + seed -> slots -> solve -> form kit -> smooth model definition | remove | - | index, languages, forms, solver, rng, subs, style, dressing/common | ops, testkit | R4 |
| src/archetype/forms.js | 1026 | form kit: lofted shells through stations, oval grips, emitters, pods, bands turned into ordinary model parts | remove | - | languages, model/style, asset/critique/spec.js, style | design, index, families | R4. Its exported 2D helpers (`clipPoly`, `sliceY`, `filletPath`, `rotMatrix`, `eulerOf`) duplicate poly2d / model math |
| src/archetype/solver.js | 237 | constraint solver over slot layouts (one free parameter per violated constraint) | remove | - | - | design, index, ops | R4 |
| src/archetype/languages.js | 135 | style languages: surface roles per manufacturer as data | remove | - | ../shipkit.js | design, forms, style, testkit, families, scene/dressops.js | R4. Imports the ship kit (also R4) |
| src/archetype/style.js | 63 | reads project style for the archetype engine | remove | - | languages, model/style, projectstyle | design, forms, ops, testkit | R4 |
| src/archetype/subs.js | 70 | sub-assemblies via slot sockets (cell in handheld) | remove | - | - | design, index | R4. Idea survives as asset parts in the document (section 3) |
| src/archetype/rng.js | 16 | per-key seeded streams | remove | - | util | design | R4 |
| src/archetype/descriptor.js | 108 | design descriptor and `designDistance` | remove | - | sameness | ops, testkit, tests | R4 |
| src/archetype/sameness.js | 115 | three-view binary silhouettes of a triangle soup, IoU over 4 flips, `silhouetteDistance` | core | compare | - | ops, descriptor, scripts/bench3d/sameness.mjs, tests | Move out of archetype; the 3D benchmark depends on it unchanged. Must become a metric of the one compare service, not a second compare |
| src/archetype/testkit.js | 70 | `testFamily` harness | remove | - | index, languages, design, ops, descriptor, style | tests | R4 |
| src/archetype/help.js | 32 | `DESIGN_SECTION` help text | remove | - | - | src/docs.js | R4; off the help route first |
| src/archetype/families/handheld.js | 427 | handheld device archetype | remove | - | languages, forms | index | R4 |
| src/archetype/families/rack.js | 250 | equipment rack archetype | remove | - | forms | index | R4 |
| src/archetype/families/power_cell.js | 75 | power cell sub-archetype | remove | - | - | index | R4 |
| src/archetype/families/dressing/common.js | 153 | shared set-dressing pieces (posts, caps, emissive) | remove | - | forms | dressing families, design | R4 + set dressing (section 7) |
| src/archetype/families/dressing/decor.js | 568 | decor, pad kit, holograms | remove | - | common | index | R4 |
| src/archetype/families/dressing/kiosk.js | 155 | kiosk / vending | remove | - | common, signage | index | R4 |
| src/archetype/families/dressing/lighting.js | 303 | street lamps | remove | - | common | index | R4 |
| src/archetype/families/dressing/seating.js | 283 | benches | remove | - | common | index | R4 |
| src/archetype/families/dressing/signage.js | 207 | wayfinding signs | remove | - | common | index, kiosk | R4 |
| src/archetype/families/dressing/street.js | 462 | bollards, barriers, shelters | remove | - | common | index | R4 |

### src/scene (scene documents: park; scene critique and set dressing: remove)

| file | lines | what it does | verdict | target | depends on | used by | notes |
|---|---|---|---|---|---|---|---|
| src/scene/expand.js | 817 | scene documents: placements, groups, scatter, relative placement (on, next_to, facing), `expandScene` | park | - | model/math, style, registry, options, kitparts, atlascount, preview3/envpresets, preview3/vistapresets, geom | model/build.js (`isScene`, `expandScene`), model/rig.js, modelops.js, asset/ops.js, scene/* | Hard entanglement with build; also imports presentation presets (R5). Off route until an environment tool exists |
| src/scene/geom.js | 306 | seeded rng, 2D polygon helpers, triangle sets with vertical ray (height under a point), walk quads, `NON_WALK_TOP` | park | - | model/math | model/build.js (`NON_WALK_TOP`), place/compare.js, scene/* | `NON_WALK_TOP` is a face tag written by build for every part; walk-specific |
| src/scene/report.js | 686 | scene numbers: counts, bounds, triangles, draw calls, overlap / floating / sunk objects | park | - | geom, expand, model/style, atlascount | modelops.js (`sceneReport`, `sceneCheck`, ...), scene/export.js | Overlap and floating per placed object duplicate the asset critique |
| src/scene/edit.js | 229 | scene edits by name (set / remove / move), history | park | - | expand | modelops.js | - |
| src/scene/export.js | 63 | scene manifest JSON and per-zone glb | park | - | geom, report | modelops.js | Game-side streaming data; out of scope (section 1) |
| src/scene/dressing.js | 552 | dressing sets: plans placements on a place | remove | - | geom | dressops | Section 7 set dressing |
| src/scene/dressops.js | 154 | `asset_dress` op | remove | - | expand, critique/context, critique/index, dressing, archetype/index, archetype/languages, model/options | asset/ops.js | Section 7 + R4 |
| src/scene/dresshelp.js | 16 | `DRESSING_SECTION` help | remove | - | - | src/docs.js | Off route first |
| src/scene/critique/index.js | 317 | place critique: score, findings, verified fixes, plan image | remove | - | geom, model/math, context, parts, plan, views, map, dress, richness, planroles | modelops.js (`placeCritique`, `placePage`, `placePlanImage`, `CRITIQUE_VERSION`), dressops | Section 7 scene and place critique |
| src/scene/critique/context.js | 403 | reads what a scene is (kinds, scale classes, floor) | remove | - | geom, model/math, model/style, projectstyle, parts | critique/*, dressops | - |
| src/scene/critique/plan.js | 665 | layout / repetition / scale / hierarchy checks | remove | - | geom, context, parts, projectstyle, asset/critique/checks/style.js | critique/index | Calls the asset style check |
| src/scene/critique/views.js | 390 | visitor eye shots and walkability | remove | - | model/math, placewalk.js, projectstyle, geom, context | critique/index | Walk checks (section 7) |
| src/scene/critique/parts.js | 276 | classifies root parts by part type | remove | - | - | critique/* | - |
| src/scene/critique/richness.js | 201 | seven richness cues | remove | - | - | critique/index | - |
| src/scene/critique/dress.js | 340 | constructive dressing fixes | remove | - | context | critique/index | - |
| src/scene/critique/map.js | 87 | text grid and plan image of a place | remove | - | geom, placeview.js, doc.js | critique/index | - |
| src/scene/critique/planroles.js | 18 | plan roles of `pl:` parts | remove | - | - | critique/index | - |

### src/arch (buildings, rooms, architecture parts: park, R7)

| file | lines | what it does | verdict | target | depends on | used by | notes |
|---|---|---|---|---|---|---|---|
| src/arch/parts.js | 992 | part types platform, arc_beam, colonnade, canopy_roof, curved_wall, glass_tower, railing, kerb, ramp_path, stair_path | park | - | model/mesh, math, surfaces, options, registry, bevel, style, frames; poly2d; ground/roles | model/registry.js, ground/*, place/* | Registered part types; kernel move must keep a plug-in seam |
| src/arch/geom.js | 599 | closed solids from stacked plan loops (`layeredSolid`), vertical sweeps (`vsweep`), `frameSweep`, `lathe`, `prism2d`, `frustum`, `offsetLoops`, fillets, arcs | park | - | units, poly2d, model/frames, loft2, style, bevel, path2d | arch/parts, ground/*, place/* | General solid builders; see Reusable |
| src/arch/units.js | 3 | `UPM` internal units per metre | park | - | - | arch/geom, plants/v3 | Leaf module for an import cycle |
| src/arch/skeleton.js | 187 | weighted straight skeleton of a simple polygon, `liftFaces` | park | - | - | roofs | Pure geometry, no imports; see Reusable |
| src/arch/roofs.js | 78 | gable / hip / shell roofs on any footprint | park | - | blueprint, place/plan, skeleton | building | - |
| src/arch/liner.js | 97 | `liner`: lofted lining skin through section rings with thickness t, ends closed | park | - | model/mesh, faces, poly2d, style | t1parts, inhull, inhulldetail; part `liner` in model/style.js | Offset-shell loft; see Reusable |
| src/arch/t1parts.js | 8 | registers T1 builders (`liner`) | park | - | liner | model/registry.js | - |
| src/arch/wrap.js | 97 | bend a built part onto an arc in planar slices (`wrapFrame`, `wrapMesh`) | park | - | - | model/build.js (`arc_wrap` part option) | Called inside the core build for every part with `arc_wrap`; a general bend deformer; see Reusable |
| src/arch/liningwrap.js | 111 | move wall detail onto a hull room's lining | park | - | - | model/build.js (`lining_wrap`), inhulldetail | Entangled with build |
| src/arch/curvechain.js | 57 | footprint arcs as one facade chain with `arc_wrap` | park | - | - | building | - |
| src/arch/facade.js | 177 | elevations on plan lines from blueprint paths | park | - | model/blueprint | building, room, kit, lights, inhull*, place/stamprail | - |
| src/arch/building.js | 280 | buildings from drawings: tiers, facades, roofs, far versions; `archMats` | park | - | blueprint, place/plan, facade, kit, roofs, curvechain | arch/ops, room, inhull, drawcheck, place/build, place/extras, model/dsheet.js (`archMats`) | - |
| src/arch/room.js | 241 | interiors from drawings: shell, openings, panels, lights, kit | park | - | blueprint, place/plan, facade, kit, building, lights, joinslab | arch/ops, inhulldetail | R7: "rooms used as cockpits" |
| src/arch/joinslab.js | 30 | floor / ceiling slabs of joined rooms | park | - | - | room | - |
| src/arch/inhull.js | 181 | rooms inside a hull mass | park | - | model/bpread, hullsec, blueprint, kit, building, facade, lights, liner, inhulldetail | arch/ops, place/ops | Depends on the blended hull (R2 removal) via `model/hullsec.js` |
| src/arch/inhulldetail.js | 122 | wall detail on a hull room lining | park | - | facade, liner, room, liningwrap, blueprint | inhull | - |
| src/arch/kit.js | 379 | interior kit: seat, stick, console, screens, buttons (ordinary parts) | park | - | blueprint, facade | room, building, inhull, bdocs, model/dsheet.js (`kitParts`) | - |
| src/arch/lights.js | 81 | interior light fixtures + real light parts, haze cards, shafts | park | - | blueprint, facade | room, inhull | R5 overlap (staged light) |
| src/arch/ops.js | 94 | buildings and rooms in build_place, far LOD; `normArch` | park | - | building, room, inhull, blueprint, place/plan, structures | place/ops, drawcheck, model/dsheet.js (`normArch`) | - |
| src/arch/drawcheck.js | 159 | compare built rooms / buildings with their drawing | park | - | model/compare.js, blueprint, place/plan, png, ops, building | meshops.js (`compareArch`, `ARCH_VIEWS`) | A place-specific compare path inside the kept compare action |
| src/arch/docs.js | 15 | part signatures for arch parts | park | - | - | model/registry.js | - |
| src/arch/bdocs.js | 31 | help sections building / interior | park | - | kit | src/docs.js | Off route first |

### src/place (plan-driven places: park, R7)

| file | lines | what it does | verdict | target | depends on | used by | notes |
|---|---|---|---|---|---|---|---|
| src/place/plan.js | 416 | place blueprints: typed zones, points, annotations | park | - | blueprint | place/*, arch/* | - |
| src/place/build.js | 148 | plan -> parts | park | - | plan, blueprint, stamprail, extras, arch/building | place/ops | - |
| src/place/ops.js | 153 | `build_place`, plan hooks, `comparePlace`, `withPlan`, `planSheets` | park | - | modelstore, plan, build, compare, blueprint, structures, png, scene/dressing, archetype/index, arch/ops, arch/inhull | modelops.js (`PLACE_OPS`), meshops.js (`comparePlace`), blueprintops.js (`withPlan`, `planSheets`) | Imports removed code (scene/dressing, archetype/index): fill zones design dress pieces. Must be cut before those are deleted |
| src/place/compare.js | 145 | place height-map compare | park | - | plan, blueprint, scene/geom, plancheck | place/ops | Third compare path (with model/compare and arch/drawcheck) |
| src/place/plancheck.js | 102 | footprint / coverage / sight-line checks from above | park | - | plan, blueprint | compare | - |
| src/place/parts.js | 191 | part types terrace, fence; `outlineOf`, `chamferSlab` | park | - | model/mesh, arch/geom, ground/geom, arch/parts, poly2d | model/registry.js, relief, vegetation | - |
| src/place/relief.js | 308 | part types relief (patterned faceted surface over an outline), marking | park | - | model/mesh, arch/geom, poly2d, arch/parts, parts, blueprint, structures, ground/roles, ground/geom | model/registry.js | relief is a height-pattern surface; could be a standalone ground tile |
| src/place/vegetation.js | 451 | part types branching (tube graph, recursive growth), foliage, drawn_tree, rock_stack, tufts; `tube`, `filletPath` | park | - | model/mesh, arch/geom, arch/parts, poly2d, plants/geom, ground/roles, parts | model/registry.js | Standalone assets: a drawn tree, rock stack, grass tuft as one part each; see notes (c) |
| src/place/stamprail.js | 63 | railings filled with a stamp per bay | park | - | blueprint, arch/facade | build | - |
| src/place/extras.js | 107 | skyline far blocks, crowds of placeholder figures | park | - | arch/building, plan, blueprint | build | R7 names these ("crowds of stacked boxes") |
| src/place/docs.js | 25 | `PLACE_DOCS`, `PLACE_SECTION` | park | - | - | model/registry.js, src/docs.js | Off route first |

### src/ground (paving, water: park, R7)

| file | lines | what it does | verdict | target | depends on | used by | notes |
|---|---|---|---|---|---|---|---|
| src/ground/parts.js | 604 | part types paving, deck, planter_bed, pool, channel, fountain | park | - | model/mesh, bevel, math, style; structures, color, poly2d, arch/parts, arch/geom, geom, roles, fine | model/registry.js | Dressing a place, not standalone assets (they take a platform outline) |
| src/ground/geom.js | 578 | bands along an outline, rim solids with a profile, water slab, convex clip, `coplanarOverlaps` | park | - | poly2d, arch/geom, arch/parts | parts, place/parts, place/relief, place/vegetation | `rimSolid` (profile along a loop) and `clipConvex` are general |
| src/ground/fine.js | 72 | paving sett texture in world space | park | - | structures, color | parts | - |
| src/ground/roles.js | 72 | project-style colour roles of ground parts | park | - | - | projectstyle.js (`GROUND_PART_TYPES`, `groundDefaults`), arch/parts, place/* | Kept projectstyle imports it; move the table or leave the import |
| src/ground/share.js | 87 | paving strips share one material | park | - | model/mesh | model/build.js (`sharePaveStrips`) | Called by core build for every non-nested model |
| src/ground/docs.js | 13 | part signatures | park | - | - | model/registry.js | - |

### src/plants (park, R7)

| file | lines | what it does | verdict | target | depends on | used by | notes |
|---|---|---|---|---|---|---|---|
| src/plants/plants.js | 838 | part types tree (5 kinds), shrub, hedge, flower_bed, grass, potted_plant; seeded variants; wind vertex attributes | park | - | model/mesh, loft2, math, options, registry; poly2d, color, structures, geom | model/registry.js, modelops.js (`plantVariant`, `allPlants`, `windAttributes`, ...), uvops.js (`allPlants`) | Standalone: a model with one `tree` part exports as one tree glb with variants and a wind attribute. uvops and modelops special-case plants |
| src/plants/geom.js | 312 | tapered limbs, low-poly canopy blobs, cone tiers, fronds, ramp textures | park | - | v3, util, color, structures | plants, place/vegetation | See Reusable |
| src/plants/v3.js | 16 | vector helpers and units | park | - | (arch/units) | plants/geom | - |

### src/fx (2D combat effects: keep)

| file | lines | what it does | verdict | target | depends on | used by | notes |
|---|---|---|---|---|---|---|---|
| src/fx/effects.js | 619 | 2D effect generators (muzzle, tracer, impact, smoke, fire, ...) | keep | - | raster, space/tiles | render, decals, ops | Imports parked space/tiles |
| src/fx/raster.js | 215 | particle fields to dithered pixel sheets | keep | - | util, color, space/noise | effects, decals, render, ops | Imports parked space/noise |
| src/fx/render.js | 243 | options -> frames -> flipbook + metadata | keep | - | effects, decals, raster, audio/sfx | ops | - |
| src/fx/decals.js | 115 | 2D decal atlas (bullet holes, scorch) with normal map | keep | - | raster, effects | render, ops | A second decal idea (sprite atlas for the game), not the asset decal path |
| src/fx/ops.js | 288 | art_fx ops | keep | - | png, gif, sheet, doc, space/noise, util, local | engine.js | - |
| src/fx/docs.js | 63 | help topic fx, skill | keep | - | - | src/docs.js, skills.js | - |

### src/fx3d (faceted 3D effects: park)

| file | lines | what it does | verdict | target | depends on | used by | notes |
|---|---|---|---|---|---|---|---|
| src/fx3d/fxsim.js | 511 | 3D effect parameter sets, particle state at t, chunky shapes (`fxShapeTriangles`), faceted sky, post grades | park | - | - | part, preview | Byte-identical copy of `packages/three/src/fxsim.js` (test-enforced). Sky and grades are R5 presentation |
| src/fx3d/part.js | 84 | part type `fx`: effect frozen at time t as a mesh (puffs, cones, star spikes) | park | - | model/mesh, structures, model/style, fxsim | model/registry.js | Standalone: a model with one fx part exports a faceted smoke puff / muzzle flash mesh |
| src/fx3d/socket.js | 18 | bind an fx part to a model socket | park | - | - | model/build.js (`bindFxSockets`, every build) | Entangled with build |
| src/fx3d/scatter.js | 80 | part type `scatter`: rocks / debris as one faceted part | park | - | model/mesh, space/rocks | model/registry.js | - |
| src/fx3d/preview.js | 54 | preview options fx_time, post, facet_sky | park | - | fxsim | modelops.js, model/prespatch.js, preview3/model.js (`fxJob`, `fxReply`) | Preview renderer (kept, reduced to studio) imports it; post / facet_sky are R5 |
| src/fx3d/help.js | 32 | help section fx3d | park | - | - | src/docs.js | Off route first |

### src/space (planets: park)

| file | lines | what it does | verdict | target | depends on | used by | notes |
|---|---|---|---|---|---|---|---|
| src/space/ops.js | 853 | art_planet ops (planets, systems, terrain, rock kits, asteroids, skyboxes, fx) | park | - | glb, png, sheet, doc, raster3d, lod, impostor, model3d, assettypes, util, local | engine.js | Uses kept export pieces (glb, lod, impostor) |
| src/space/planet.js | 669 | planet field, maps, cube-sphere meshes, tiles | park | - | noise, util | terrain, ops | - |
| src/space/terrain.js | 613 | landing-zone terrain patch, erosion, splat | park | - | util, noise, planet, tiles | ops | - |
| src/space/rocks.js | 235 | `rockMesh` (noise-bent icosphere with planar cuts), crystals, grass cards, formations | park | - | model3d, util, noise | ops, fx3d/scatter | Standalone rock / crystal / grass-card assets already export as glb via `planet_rocks` |
| src/space/noise.js | 215 | seeded 3D noise, sphere projections, quantize | park | - | util | space/*, fx/raster, fx/ops | Kept fx imports it |
| src/space/tiles.js | 202 | tileable pixel material tiles | park | - | util, noise, doc | terrain, fx, fx/effects | Kept fx imports it |
| src/space/skybox.js | 170 | nebula / starfield skyboxes | park | - | util, noise | ops | - |
| src/space/fx.js | 110 | sun, flare, debris, storm sprites | park | - | util, noise, tiles | ops | - |
| src/space/docs.js | 172 | help topic planets, skill | park | - | - | src/docs.js, skills.js | Stays on route (own tool, untouched) |

### src/asset (art_asset: single-model critique kept; archetype and dress actions removed)

| file | lines | what it does | verdict | target | depends on | used by | notes |
|---|---|---|---|---|---|---|---|
| src/asset/index.js | 97 | art_asset tool registry: schema, routing, help topic | split | art_look | activity, actions/* | mcp.js, docs.js | critique / allow move to art_look; design / options / vary / dress go (R4, set dressing). The tool itself ends when art_look exists |
| src/asset/ops.js | 116 | `critiqueBuild` (geometry-only build, instanced greebles merged and tagged), `assetOps` mounting | split | art_look | critique/index, model/style, scene/expand, projectstyle, checks/style, archetype/ops (`archetypeOps`), scene/dressops | modelops.js (`assetOps`), projectreview.js (`critiqueBuild`) | Keep `critiqueBuild` / critique / allow ops; drop the `archetypeOps` spread and the dress mount; scene branch (`isScene`) goes with scenes |
| src/asset/critique/index.js | 570 | runs checks, verifies candidate fixes by rebuild, scores 0-100, groups, caps reply | tool | art_look | checks, spec, model/style, context, hooks, fixes | asset/ops, archetype/ops, projectreview.js, tests | Verification loop is general; reply shape fits "errors say what to change" |
| src/asset/critique/context.js | 437 | welded triangle soup, per-part triangle sets, lazy BVHs, topology, box index, thresholds, `sourceMap` | tool | art_look | model3d.js, kitparts.js, meshkit.js, geom | checks, index | Part = model part; on the kernel a "part" becomes a region / child asset |
| src/asset/critique/spec.js | 115 | per-class tolerances in metres converted to units | tool | art_look | model/style | index, archetype/forms | - |
| src/asset/critique/fixes.js | 527 | fix vocabulary: candidates, gate, verified command text | split | art_look | hooks, model/style | checks, index | Gate and verification framing keep; command text is `art_model update {set:{<part>}}` and must emit recipe patches instead |
| src/asset/critique/hooks.js | 9 | mutation-test hook | tool | art_look | - | checks | - |
| src/asset/critique/geom.js | 420 | exact triangle-triangle crossing and distance, closest points, piece distance, enclosed / deep point, contact moves, separation | core | kernel | - | context, checks | Validity checks after every op (self-intersection, closed) |
| src/asset/critique/checks/index.js | 34 | check registry | tool | art_look | checks | index | - |
| src/asset/critique/checks/open_mesh.js | 72 | parts that should be closed but have holes | core | kernel | context, fixes | registry | "Closed" validity |
| src/asset/critique/checks/interpenetration.js | 404 | volume overlap of solid parts / copies (sweep and prune, point-in-solid grid) | core | kernel | fixes, geom, hooks | registry | With one closed solid per body this becomes "parts not joined but overlapping" |
| src/asset/critique/checks/floating.js | 260 | shells attached to nothing, gap vector | core | kernel | context, fixes, geom, hooks | registry | - |
| src/asset/critique/checks/z_fighting.js | 207 | coplanar overlapping faces of different parts | core | kernel | meshkit, fixes | registry | Also catches decals flush on support (overlay) |
| src/asset/critique/checks/sharp_edges.js | 188 | share of unbevelled exposed hard edges per part | tool | art_look | context, meshkit, fixes, projectstyle, checks/style | registry | Faceted target look wants crisp facets; thresholds need revisiting, not removal |
| src/asset/critique/checks/style.js | 590 | colours vs project role palette (dE), role shares, accent use | split | art_look | context, fixes, model/style, projectstyle | registry, asset/ops, scene/critique/plan.js | Palette and role-share measure fits the surface layer; role caps are tied to model part roles |
| src/asset/actions/critique.js | 39 | spec of critique | tool | art_look | - | index | - |
| src/asset/actions/allow.js | 14 | spec of allow (author marks an issue intended) | tool | art_look | - | index | - |
| src/asset/actions/design.js | 24 | spec of design | remove | - | - | index | R4 |
| src/asset/actions/options.js | 15 | spec of options | remove | - | - | index | R4 |
| src/asset/actions/vary.js | 18 | spec of vary | remove | - | - | index | R4 |
| src/asset/actions/dress.js | 21 | spec of dress | remove | - | - | index | Section 7 set dressing |

### src/hud (HUD tool: park)

| file | lines | what it does | verdict | target | depends on | used by | notes |
|---|---|---|---|---|---|---|---|
| src/hud/index.js | 30 | art_hud registry | park | - | help | mcp.js, docs.js | Tool stays live (README: HUD untouched); "park" = no work |
| src/hud/ops.js | 294 | art_hud ops | park | - | png, activity, util, local | engine.js, guide | - |
| src/hud/schema.js | 110 | HUD document validation | park | - | runtime | ops | - |
| src/hud/raster.js | 268 | anti-aliased vector rasterizer: `coverage`, `rasterize`, `strokeLoops` re-export | park | - | runtime/build, runtime/fx | ops, export, guide, model/dpaint.js, model/dsheet.js | Kept decal painting depends on it; candidate to move into shared 2D code |
| src/hud/io.js | 33 | size args, `loadImage`, output folders | park | - | png, jpeg, webp | ops, export, guide, modelops.js (`loadImage`) | Generic image loader used by model ops |
| src/hud/check.js | 156 | HUD review checks | park | - | runtime | ops | - |
| src/hud/export.js | 119 | layout JSON, atlas, runtime copy, demo | park | - | png, raster, runtime, io | ops | - |
| src/hud/guide.js | 190 | first-person composition guide overlay | park | - | png, raster, runtime/layout, io, ops | ops | 2D composition; R9 keeps composition here |
| src/hud/help.js | 53 | help topic hud | park | - | runtime | index | - |
| src/hud/runtime/index.js | 10 | runtime entry `drawHud` | park | - | - | exports | Shipped into game exports |
| src/hud/runtime/build.js | 401 | layout -> display list | park | - | util, font, icons, layout, anim, fx | raster, canvas, ops, check | - |
| src/hud/runtime/layout.js | 162 | normalise, bind, anchor layout | park | - | font, util | many | - |
| src/hud/runtime/util.js | 162 | colours, 2D matrices, path flattening, dashes, convex clip | park | - | - | runtime, schema, check | - |
| src/hud/runtime/fx.js | 88 | perspective tilt, homography, `strokeLoops` | park | - | util | raster, build, ops | `strokeLoops` reaches model/dpaint via raster |
| src/hud/runtime/font.js | 171 | stroke font on a 4x6 grid | park | - | - | build, layout, ops | Vector lettering for decals might reuse it (check model/dpaint) |
| src/hud/runtime/icons.js | 61 | built-in icons | park | - | util | build, check, help, ops | - |
| src/hud/runtime/canvas.js | 68 | canvas 2D backend | park | - | util, build | runtime | - |
| src/hud/runtime/anim.js | 88 | transitions | park | - | util | build, schema, export, ops | - |

### src/audio (keep)

| file | lines | what it does | verdict | target | depends on | used by | notes |
|---|---|---|---|---|---|---|---|
| src/audio/ops.js | 428 | art_audio ops | keep | - | local | engine.js, server.js, assets.js, cleanup.js, graph.js | - |
| src/audio/dsp.js | 515 | seeded DSP core | keep | - | util | audio/* | - |
| src/audio/analysis.js | 199 | loudness, true peak, STFT, bands, seams | keep | - | dsp | audio/* | - |
| src/audio/perception.js | 1199 | perceptual description of a track | keep | - | local | audio/* | - |
| src/audio/critique.js | 80 | audio critique | keep | - | genres | ops | - |
| src/audio/image.js | 216 | waveform / spectrogram images | keep | - | local | ops | - |
| src/audio/sfx.js | 499 | parametric SFX and layered recipes | keep | - | local | ops, fx/render.js | - |
| src/audio/recipes_fps.js | 175 | firearm / UI / footstep recipes | keep | - | local | sfx | - |
| src/audio/samples.js | 45 | bundled recordings bank access | keep | - | - | sfx | - |
| src/audio/song.js | 363 | song renderer | keep | - | local | ops | - |
| src/audio/voice.js | 223 | voice renderer | keep | - | local | song | - |
| src/audio/notation.js | 199 | text notation | keep | - | - | song, ops | - |
| src/audio/generators.js | 152 | pattern generators | keep | - | - | ops | - |
| src/audio/presets.js | 234 | instrument presets | keep | - | - | song, docs | - |
| src/audio/genres.js | 38 | genre profiles | keep | - | - | perception, critique, docs | - |
| src/audio/fx.js | 481 | mixing processors | keep | - | local | song, docs | - |
| src/audio/wav.js | 209 | WAV read/write, ffmpeg | keep | - | - | ops, server.js | - |
| src/audio/elevenlabs.js | 99 | text-to-speech requests | keep | - | node | ops | - |
| src/audio/elevenlabs-request.js | 29 | child process for one request | keep | - | node:fs | elevenlabs | - |
| src/audio/docs.js | 169 | help topics, skills | keep | - | sfx, presets, genres, fx | docs.js, skills.js | - |
| src/audio/samples/ (27 .wav, bank.json, CREDITS.md) | data | CC0 gun recordings bank | keep | - | - | samples.js | Data, not code |

## Entanglements

Kept code that imports parked or removed code in this area (decides removal order):

| kept importer | imports | from (verdict) | consequence |
|---|---|---|---|
| src/model/build.js | `isScene`, `expandScene` | scene/expand.js (park) | Every build branches on scenes. Kernel build needs this behind a hook |
| src/model/build.js | `NON_WALK_TOP` | scene/geom.js (park) | Face tag `pty` written for every part; walk-specific |
| src/model/build.js | `sharePaveStrips` | ground/share.js (park) | Post-pass on every non-nested build |
| src/model/build.js | `wrapMesh`, `wrapFrame` | arch/wrap.js (park) | `arc_wrap` part option, any part |
| src/model/build.js | `liningWrapMesh` | arch/liningwrap.js (park) | `lining_wrap` part option |
| src/model/build.js | `bindFxSockets` | fx3d/socket.js (park) | Runs on every definition |
| src/model/rig.js | `isScene` | scene/expand.js (park) | - |
| src/model/registry.js | part builders and docs | arch/parts, arch/docs, arch/t1parts, plants/plants, ground/parts, ground/docs, fx3d/part, fx3d/scatter, place/parts, place/relief, place/vegetation, place/docs (all park) | About 40 part types; registry is the plug-in seam to keep |
| src/model/style.js | `liner` option table | arch/liner (park) | Part option schema lists parked part |
| src/model/dsheet.js | `normArch`, `kitParts`, `archMats`, `strokeLoops` | arch/ops, arch/kit, arch/building (park); hud/raster (park) | Design sheets draw buildings and kit items |
| src/model/dpaint.js | `coverage`, `strokeLoops` | hud/raster.js (park) | Kept decal / lettering painting rasterizes through the HUD |
| src/model/prespatch.js, src/preview3/model.js | `withFxPreview`, `fxJob`, `fxReply` | fx3d/preview.js (park) | Preview renderer (kept, reduced) carries fx time, post, faceted sky (R5) |
| src/modelops.js | `PLACE_OPS`; scene report / edit / export / critique; `assetOps`; `withFxPreview`; `loadImage`; plant variant helpers | place/ops, scene/* (park + remove), asset/ops (split), fx3d/preview, hud/io, plants/plants (park) | The art_model op layer is the main knot; the split of art_model must sort these |
| src/meshops.js | `comparePlace`; `compareArch`, `ARCH_VIEWS` | place/ops, arch/drawcheck (park) | The kept compare action dispatches to two place compares |
| src/blueprintops.js | `withPlan`, `planSheets` | place/ops (park) | Blueprint action knows plans |
| src/uvops.js | `allPlants` | plants/plants (park) | UV path special-cases plants |
| src/projectstyle.js | `GROUND_PART_TYPES`, `groundDefaults` | ground/roles (park) | Style defaults table |
| src/projectreview.js | `runCritique`, `scoreOf`, `critiqueBuild` | asset/critique/index (tool), asset/ops (split) | Fine once asset/ops is split |
| src/docs.js | `DESIGN_SECTION`, `DRESSING_SECTION`, `FX3D_SECTION`, `PLACE_SECTION`, `BUILDING_SECTION`, `INTERIOR_SECTION`, `ASSET_TOPIC` | archetype/help, scene/dresshelp (remove); fx3d/help, place/docs, arch/bdocs (park); asset/index (split) | Help-route removal (first task) is these lines |
| src/fx/* (keep) | `space/noise.js`, `space/tiles.js`; `audio/sfx.js` | space (park) | Harmless while space is parked, not removed |

Parked code that imports removed code (must be cut before deletion):
- `place/ops.js` imports `scene/dressing.js` and `archetype/index.js` (`archetypeIds`): fill zones design dress pieces through archetypes.
- `scene/expand.js` (park) imports `preview3/envpresets.js`, `preview3/vistapresets.js` (presentation, R5).
- `arch/inhull.js` imports `model/hullsec.js` and `model/bpread.js` (blended hull, R2).
- `archetype/languages.js` (remove) imports `shipkit.js` (R4): same removal group.

Kept / core code in this area called by removed code: `asset/critique/index.js` `runCritique` by `archetype/ops.js`; `asset/critique/spec.js` by `archetype/forms.js`; `asset/critique/checks/style.js` by `scene/critique/plan.js`. Removal of the callers is free; nothing kept depends on them.

Shared helpers used across verdict groups: `arch/geom.js` (by arch, ground, place parts), `arch/parts.js` helpers `check`, `edgesOf`, `safeOffset` (ground, place), `ground/roles.js` (arch, place, projectstyle), `plants/geom.js` (plants, place/vegetation), `space/noise.js` (space, fx, fx3d via rocks), `scene/geom.js` (scene, place/compare, model/build).

## Reusable for the core

| layer | file and function | limits |
|---|---|---|
| kernel: validity | `asset/critique/geom.js` `trisCross`, `triTriDist`, `closestOnTri`, `surfacesCross`, `piecesDistance`, `enclosed`, `separation` | Triangle soup + BVH from `meshkit.js`; exact and robust, but piece = model part; no notion of regions |
| kernel: validity | `asset/critique/checks/open_mesh.js`, `interpenetration.js`, `floating.js`, `z_fighting.js` | Judge parts against parts; on one closed solid per body they become self-intersection / stray-shell / coplanar checks. Thresholds per asset class in metres (`spec.js`) are reusable as is |
| kernel: solids | `arch/geom.js` `layeredSolid` (closed solid from stacked plan loops), `vsweep`, `frameSweep`, `lathe`, `prism2d`, `frustum`, `beamBox`, `offsetLoops`, `filletPts`, `roundRectPts` | Internal units (32/m), plan-oriented (loops in x-z, y up); emits `model/mesh` faces without region names |
| kernel: offset shell | `arch/liner.js` `liner`, `pushOut`, `outNormals` | Loft through rings of equal point count along z with thickness; no caps beyond the ends, one axis only |
| kernel: profile along a loop | `ground/geom.js` `rimSolid`, `bandSolid`, `chamBand`, `clipConvex`, `insetConvex` | Plan loops only; convex clipping only |
| kernel / detail: roof-like bevel | `arch/skeleton.js` `skeleton`, `liftFaces` | Weighted straight skeleton of a simple polygon (pure, no imports); also the basis for an inset / hip-style top on any footprint; no holes |
| sculpt: bend deform | `arch/wrap.js` `wrapFrame`, `wrapMesh` | Bends along one circular arc in planar slices; no general curve; works on any built mesh |
| sculpt / organic | `plants/geom.js` `limb` (tapered tube), `blob` (low-poly canopy), `sphere`, `tier`, `frond`; `place/vegetation.js` `tube`, `branching` (tube graph and recursive growth), `filletPath` | Produce separate pieces (not one closed solid); ramp-texture UVs; no regions |
| sculpt: rocks | `space/rocks.js` `rockMesh` (noise-bent icosphere with planar cuts, flat shaded), `formationMesh`, `crystalMesh` | Built on `model3d.js`, metres, pixel textures; seeded, not editable after |
| compare | `archetype/sameness.js` `silhouettesOf`, `silhouettesOfMesh`, `pairIoU`, `silhouetteDistance` | Fixed 64 grid, three axis views, bounding-box normalised (scale-free), best of four flips: asset-to-asset sameness, not model-to-reference |
| look (judging) | `asset/critique/index.js` `runCritique` verify-by-rebuild loop; `context.js` `critiqueContext`; `checks/sharp_edges.js`; `checks/style.js` palette share in CIE Lab | Rebuild uses `art_model` definitions; fixes are `art_model update` calls (`fixes.js`); style check needs an art_project style |
| surface: 2D raster | `hud/raster.js` `coverage`, `rasterize`; `hud/runtime/fx.js` `strokeLoops`; `hud/runtime/font.js` stroke font | Already used by decals; pure, dependency-free; should move to shared 2D code |
| export | `fx3d/fxsim.js` `fxShapeTriangles` | Standalone faceted effect shapes at a time t (puff, cone, star spike); data only |

What the asset critique measures (point d), and its use for a single model:
- open_mesh: holes / broken edges in parts that should be closed. Useful as is.
- interpenetration: volume and mean depth of overlap between parts or mirror / array copies without a boolean relation. Useful (unjoined overlaps are the "thin objects that only touch" failure's opposite).
- floating: shell groups not touching the main body, with the closing vector. Useful as is.
- z_fighting: coplanar overlapping faces of different parts, decal overlays separated. Useful.
- sharp_edges: share of unbevelled exposed hard edges per part. Useful but the faceted target look needs class thresholds re-set.
- style: colour distance to the project palette and role shares. Useful for the surface layer only inside a styled project.
- Score 0-100, issues capped and grouped, every fix verified by rebuilding: the reply discipline the design asks for; the fix vocabulary must move from part patches to recipe patches.
- Not measured: anything against references (no silhouette, no region compare) and nothing about facet density or detail richness. Those come from the compare service.

Standalone exportable assets (point c), as opposed to place dressing:
- Plants: `tree`, `shrub`, `hedge`, `grass`, `potted_plant`, `flower_bed` are part types; one part in a model exports as one asset with seeded variants and wind attributes. `drawn_tree`, `branching`, `foliage`, `tufts`, `rock_stack` (`place/vegetation.js`) likewise.
- Rocks: `space/rocks.js` rocks, boulders, slabs, crystals, grass cards, formations; `planet_rocks` already exports kits as glb. `fx3d/scatter.js` gives a debris / rock field as one part.
- Effects: `fx3d/part.js` freezes a smoke puff, dust, explosion, exhaust cone or muzzle-flash star as a mesh at time t; one part in a model exports it.
- Ground: `ground/parts.js` and `place/relief.js` need a platform outline; they dress a place. `relief` over a plain outline could serve as a terrain tile.
- Buildings and rooms (`arch/`): blueprint-driven, not standalone assets in the new sense.

## Duplicates

- Compare: `src/model/compare.js` (kept), `arch/drawcheck.js` (rooms / buildings vs drawing), `place/compare.js` + `place/plancheck.js` (place height map), `archetype/sameness.js` (silhouette IoU), `scene/critique/views.js` (rendered eye shots). The compare action dispatches to three of them via meshops.js.
- Overlap / floating checks: `asset/critique/checks/{interpenetration,floating}.js` and `scene/report.js` (per placed object).
- Critique frameworks: `asset/critique/index.js` and `scene/critique/index.js` (both score 0-100 with verified fixes).
- Decals: kept 3D decal path (`model/dpaint.js`) vs `fx/decals.js` (2D sprite atlas for the game; different purpose, keep both) vs ground marking (`place/relief.js` `marking`).
- Mesh builders: `arch/geom.js` solids, `ground/geom.js` bands and rims, `place/parts.js` `chamferSlab`, `plants/geom.js` limbs and blobs, `place/vegetation.js` `tube`, `space/rocks.js` on `model3d.js`, `archetype/forms.js` lofts (via model parts). None share a region-aware kernel.
- 2D geometry: `archetype/forms.js` (`clipPoly`, `polyBounds`, `filletPath`), `scene/geom.js` (`pointInPoly`, `polyBounds`, `polyArea`), `ground/geom.js` (`clipConvex`, `tidyPoly`), `plants/geom.js` (`area2`, `insetPoly`), `arch/skeleton.js` (`area2`, `cleanLoop`), `place/vegetation.js` `filletPath` vs `arch/geom.js` `filletPts`, alongside `src/poly2d.js`.
- Seeded RNG: `archetype/rng.js`, `scene/geom.js` `rng`, `plants/geom.js` `rngOf`, `space/noise.js` `seedOf`, `audio/dsp.js` `makeRng`.
- `fx3d/fxsim.js` is a byte-identical copy of `packages/three/src/fxsim.js` (enforced by test/fx3d.test.js).

## Notes for the plan

- Section 7 parks "places, buildings, rooms, plants, ground" but the core build (`model/build.js`) and registry run their code on every build (see Entanglements). The kernel package needs an explicit seam for parked part types and build post-passes, or a decision to leave them on the old build path.
- Scene documents themselves (`scene/expand.js`, `edit.js`, `report.js`, `export.js`) are not named in section 7; only scene critique, set dressing and walk checks are removed. This map parks scene documents with places. The plan should state it.
- `art_asset` is not in the tool list of section 5. Its critique belongs in `art_look` (judging) and its validity checks in the kernel; design / options / vary / dress go. The plan should say `art_asset` ends.
- The decal path (kept, surface layer) depends on the HUD rasterizer; "HUD untouched" and "surface on the 2D engine" meet in `hud/raster.js`. Moving the rasterizer to shared 2D code is a prerequisite package.
- `scene/expand.js` imports `preview3/envpresets.js` and `vistapresets.js` (R5 presentation); removing presets breaks a parked module. Either the presets stay as long as scenes are parked or scenes lose their environment preset field.
- `fx3d/preview.js` post effects and faceted sky are R5 presentation inside the kept preview; `fx_time` (freezing effect parts) is the only effect-related part the studio needs.
- Standalone environment and effect assets (trees, rocks, tufts, effect meshes) already exist as part types; a later environment tool can start from them, but they do not produce closed region-named solids.
- `space/rocks.js` rock meshes overlap the planned `art_sculpt` rocks; the sculpt layer should replace or wrap them, not add a third rock builder (with `place/vegetation.js` `rock_stack`).
- Removal order for R4 / set dressing: cut `place/ops.js` imports (`scene/dressing.js`, `archetypeIds`), cut `asset/ops.js` mounts (`archetypeOps`, dress), cut `scene/critique` from `modelops.js`, then delete `src/archetype/`, `scene/critique/`, `scene/dressing*.js`, `asset/actions/{design,options,vary,dress}.js`. `archetype/sameness.js` must move first (benchmark script and tests import it).
