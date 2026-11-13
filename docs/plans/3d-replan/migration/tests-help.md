# Migration map: tests and help

Read-only survey of `test/` (174 entries incl. `tool-list-size.json`), `packages/three/test/` (24 files incl. the `fakes.js` helper), the help sources and the guard tests, against `architecture.md` section 7 and `README.md` R1 to R9. Verdicts for tests follow the fate of their subject: `keep`, `core` (must keep passing while its subject moves onto the core; target = layer), `split` (one file mixes kept and dropped subjects), `park`, `remove` (target = the R number).

## Summary

- Area: 198 test files (about 43,800 lines) plus 15 help-source files (`src/docs.js` 976 lines, `src/skills.js` 324, 13 per-area `*docs*.js` / `*help*.js`, together about 1,700 lines) and the generated / hand-written help (`README.md` 412, `llms.txt` 95, `llms-full.txt` 2,885 generated, `docs/plans/3d-known-limits.md` 137).
- Tests by verdict: keep 36 files / 9,754 lines; core 51 / 9,563; split 39 / 12,311; park 32 / 6,349; remove 39 / 5,848.
- Help: the `3d` topic has 40 sections; 12 lead into removed areas, 11 into parked areas (list below). Four of 17 skills are 3D; two (`ship-model` partly, `ships-structures`) are R4, `fp-weapon` is R9 / R4, `3d-kit` keeps.
- Risk 1: 39 split test files (the largest group by lines, incl. `style.test.js` 1,414 and `critique3d.test.js` 1,398) must be cut before any removal, or removing an area turns kept assertions red; rule 8 ("a failing test in a dropped area is removed with the area") cannot be applied file by file.
- Risk 2: the guard tests are hard-wired to one `art_model` tool: `test/quality.test.js` pins the exact tool-list size (47229), `test/llms.test.js` demands every action of every tool in the README table and a byte-equal `llms-full.txt`, `test/style.test.js` and `test/k2-help.test.js` match literal `art_model` description and `ROUTE_3D` text. Every help-route change and every tool split breaks four guards in one commit.
- Risk 3: byte-identical golden corpora (`limits-golden-0.9.json` 260 entries, `damage-golden-0.8.json`, `golden-0.7.json`) are built through `art_model` actions and current builders; moving builders onto a new kernel changes the bytes, so these goldens either get regenerated with a stated reason or the 3D entries leave the corpus.

## Files

Cost column folded into "what it does" as "(cost: ...)": three render = uses `src/preview3/service` (software or three path), headless browser = launches a browser, PNG = decodes / compares images, golden = byte-identical digests. All tests are used only by `npm test` (node --test) or vitest (`packages/three`).

| file | lines | what it does (one line, concrete) | verdict | target | depends on | used by | notes |
|---|---|---|---|---|---|---|---|
| test/animation.test.js | 285 | 2D animation frames, GIF encoder | keep | - | src/engine, src/png, src/gif | node test |  |
| test/animlib.test.js | 353 | art_anim skeletons, clip library, rotated sprites (2D) | keep | - | src/engine, src/rig, src/png, src/animlib, src/rigdebug | node test |  |
| test/arch.test.js | 402 | E2 curved architecture parts (platform, arc_beam, colonnade, glass_tower, stair_path) | park | places | src/engine, src/model3d, src/modelops, src/csg, src/docs, src/arch/parts, src/arch/geom | node test | R7 frozen; imports src/docs only for section text |
| test/archetype-engine.test.js | 352 | archetype solver, design, vary, style languages | remove | R4 | src/engine, src/archetype/solver, src/archetype/design, src/archetype/index, src/archetype/forms, src/archetype/ops, src/archetype/descriptor, src/archetype/style, src/projectstyle, src/archetype/test | node test | replaced by no generators |
| test/archetype.test.js | 274 | archetype engine via art_asset design / vary; shipkit, sameness | remove | R4 | src/engine, src/mcp, src/asset/index, src/docs, src/archetype/solver, src/archetype/design, src/archetype/index, src/archetype/languages, src/shipkit, src/archetype/sameness, scripts/bench3d/sameness, | node test | also asserts help section text (design) |
| test/audio.test.js | 324 | art_audio DSP, wav, notation, sfx, critique | keep | - | src/audio/dsp, src/audio/wav, src/audio/analysis, src/audio/notation, src/audio/song, src/audio/sfx, src/audio/critique, src/audio/perception, src/audio/generators, src/mcp, src/engine, src/docs, src/ | node test |  |
| test/b1-arch.test.js | 127 | buildings and interiors from drawings (src/arch facade, building, room, kit) | park | places | src/engine, src/model3d, src/modelops, src/csg, src/arch/facade, src/arch/building, src/arch/room, src/arch/kit, src/docs | node test | R7 |
| test/backview.test.js | 106 | 2D rig back-view holding of a gun (src/weapon, rigops) | keep | - | src/engine, src/rig, src/weapon, src/rigops | node test | 2D weapon handling |
| test/bench3d.test.js | 1076 | scripts/bench3d harness: scripted subject plays briefs through the wrapper (create, preview, export, budget, unwrap) (cost: renders previews, PNG, long timeouts; 1076 lines, 42 tests) | keep | - |  | node test | harness stays; its fixture briefs that name templates must be re-aimed (unsure which; settle by reading scripts/bench3d/fixtures.mjs) |
| test/bevel.test.js | 281 | bevel width/segments on box, cylinder, shape, loft, tube, wing_panel | core | kernel / detail | src/engine, src/model3d, src/modelops, src/csg, src/docs, src/model/bevel | node test | wing_panel is a ship part (R4) inside one case |
| test/blueprint-hull.test.js | 150 | build_hull from views (faceted intersection, section loft, blended skins), sculpt (cost: PNG) | remove | R2 | src/engine, src/png, src/model/hullsec | node test | replaced by sculpt core |
| test/blueprint-v3c.test.js | 84 | build_hull mode facets, per-surface shading, recesses / plates | remove | R2 | src/engine, src/model/blueprint | node test | per-surface shading idea goes to surface layer |
| test/cleanup-deps.test.js | 103 | art_cleanup dependency edges (trim sheets, baked, extrude canvases) | keep | - | src/engine | node test | uses engine part types only as fixtures |
| test/cleanup.test.js | 451 | art_cleanup selectors, cascade, trash, restore | keep | - | src/engine, src/mcp, src/assettypes, src/cleanup, src/assets | node test |  |
| test/cli-home.test.js | 80 | CLI --home, image paths | keep | - | src/engine | node test |  |
| test/critique3d-perf.test.js | 95 | art_asset critique deadline at scale (cost: long loop) | core | compare | src/engine, src/asset/critique/index | node test | geometry checks survive as kernel / compare checks (design does not name them: see Notes) |
| test/critique3d.test.js | 1398 | art_asset critique geometry checks, spec, fixes, hooks, oracle corpus (cost: corpus loops) | split | compare | src/engine, src/mcp, src/docs, src/activity, src/asset/critique/checks/index, src/asset/critique/index, src/asset/critique/spec, src/model/style, src/asset/critique/hooks, src/asset/critique/fixes | node test | geometry checks core; hull / revolve fixtures and project-style hooks entangled with R4 |
| test/ctm3d.test.js | 396 | world-space UVs, ruins, overlays, CTM on wall / floor / arch (cost: PNG) | keep | art_model pixel kit | src/engine, src/model3d, src/modelops, src/ctm, src/poly2d | node test | pixel kit |
| test/damage.test.js | 486 | damage states, fracture, damage export; 0.8 golden digests (cost: golden corpus) | park | surface (later) | src/engine, src/model3d, src/fracture, src/csg, src/png, src/gltfcheck, src/gltfvalidate | node test | kept but parked until core (architecture 7) |
| test/ds1-sheet.test.js | 198 | design sheets: free views, painted shading, brushes, patch; blueprint + build_layers | split | reference | src/engine, src/mcp, src/modelops, src/model/dsheet, src/model/dpaint, src/model/bppatch | node test | sheet paint/compare -> reference; build_layers part R3 |
| test/e0-place-review.test.js | 420 | interiors, multi-level places, walk paths, placeview, placewalk (cost: three render) | park | places | src/engine, src/png, src/raster3d, src/placeview, src/placewalk, src/preview3/service, src/preview3/options | node test | R7 (walk checks R7 remove) |
| test/e0-preview-browser.test.js | 87 | place preview through headless browser (fog, scale figure) (cost: headless browser) | park | places | src/engine, src/png, src/preview3/service | node test | R7 |
| test/e0-preview.test.js | 470 | near-plane clipping in raster3d, named place shots, fog; golden safety (cost: renders, PNG) | split | look / places | src/engine, src/png, src/raster3d, src/placeview, src/preview3/service, src/model/style | node test | near-plane clip + golden safety -> look; shots / fog park |
| test/e5-dressing.test.js | 230 | set dressing families via art_asset dress | remove | R7 | src/engine, src/archetype/index, src/archetype/testkit, src/projectstyle, src/scene/critique/dress, src/scene/geom, src/docs, src/model3d, src/modelops, src/scene/critique/context | node test |  |
| test/engine.test.js | 328 | core 2D engine, PNG, colour | keep | - | src/engine, src/png, src/color | node test |  |
| test/f1-review.test.js | 211 | F1 review items: uvunwrap, gltfcheck, scatter, platform, canopy_roof, tree | split | uv / places | src/engine, src/uvunwrap, src/gltfcheck | node test | uv items core; place parts park |
| test/f2.test.js | 342 | F2 follow-ups: asset options, archetype help, place view, plants, pools (cost: three render) | split | places / R4 | src/engine, src/docs, src/asset/index, src/archetype/help, src/preview3/service, src/placeview, src/gltfcheck, src/png | node test | archetype help R4; places park |
| test/facet.test.js | 83 | facet (station outlines, plate layers, edge frames), plate | remove | R3 | src/engine | node test | flat plate stays as one body kind; facet layering R3 |
| test/figure-o2.test.js | 167 | first-person arms from the figure rig | remove | R1 | src/engine, src/modelops, src/model3d, src/model/figure | node test | R1 + R9 |
| test/figure.test.js | 141 | figure tools from turnaround sheets (puppet, creature) | remove | R1 | src/engine, src/model/figure, src/model/mesh, src/modelops, src/model3d, src/model/blueprint, src/gltfcheck | node test |  |
| test/fixes-v1.test.js | 133 | regressions: layers, stamp_visible, sfx | keep | - | src/engine, src/mcp, src/usage | node test |  |
| test/fixes-v1b.test.js | 189 | regressions: skin2d, livery, song, melee kit create | split | keep / R4 | src/engine, src/mcp, src/audio/image, src/skills, src/docs, src/meleekit | node test | livery + meleekit templates R4; rest keep |
| test/fixes-v1c.test.js | 85 | UV unwrap showcase fixes (uvcheck, uvunwrap) | core | surface (UV) | src/engine, src/uvcheck, src/uvunwrap, src/mcp | node test |  |
| test/fixes.test.js | 216 | 2D regressions | keep | - | src/engine, src/png, src/util | node test |  |
| test/fm1-camera.test.js | 137 | perspective camera fit from silhouette or marked pairs (formcam) (cost: PNG) | core | reference | src/engine, src/png, src/jpeg, src/model/formcam | node test |  |
| test/fm1-edit.test.js | 97 | points from a reference image, overlay, persistent edits, to_form (cost: PNG) | core | sculpt (facet control) | src/engine, src/png, src/model/formcam | node test | to_form of R3 parts goes with R3 |
| test/fm1-form.test.js | 153 | form meshes from named points | core | sculpt (facet control) | src/engine, src/model/form | node test |  |
| test/fm2-form.test.js | 142 | surface on form masses, patch, defs/use, closed solids, faceting | core | sculpt / surface | src/engine, src/model/form | node test |  |
| test/fm2-text.test.js | 85 | block and stencil lettering, glyph stamps, decals on form faces | core | surface | src/model/formdecal, src/model/bpdecal, src/model/form | node test |  |
| test/fp.test.js | 274 | art_fp v2: 2D arms IK, sweeps, kit, clips (cost: PNG) | keep | - | src/engine, src/fp, src/fpkit, src/fpsweep, src/fparms, src/fpclips, src/fpops, src/fppaint, src/modelrig, src/png | node test | imports src/modelrig (3D rig) for kit; check against R9 |
| test/fp2d.test.js | 305 | hand-drawn first person fp2d (cost: PNG) | keep | - | src/engine, src/fp, src/fpsweep, src/fpops, src/fpkit, src/fp2d, src/fp2darms, src/png, src/mcp, scripts/fp2d-art | node test |  |
| test/fx.test.js | 271 | art_fx 2D combat effects (cost: PNG) | keep | - | src/engine, src/png, src/mcp, src/skills, src/docs, src/fx/effects, src/fx/render, src/fx/decals, src/audio/sfx, src/activity | node test |  |
| test/fx3d.test.js | 157 | fx parts, fxsim, facet sky (cost: PNG) | park | effects | src/engine, src/model3d, src/modelops, src/docs, src/fx3d/fxsim, src/fx3d/preview | node test |  |
| test/graph.test.js | 258 | art_graph, art_review | keep | - | src/engine, src/mcp, src/png | node test |  |
| test/ground-fix.test.js | 232 | paving, deck, pool, fountain fixes | park | places | src/engine, src/model3d, src/modelops, src/docs, src/gltfcheck, src/ground/geom, src/ground/roles | node test |  |
| test/ground.test.js | 297 | ground and water parts | park | places | src/engine, src/model3d, src/modelops, src/csg, src/docs, src/gltfcheck, src/ground/geom | node test |  |
| test/hs1-depth.test.js | 227 | sections along a layered part, build_layers depth | remove | R3 | src/model/blueprint, src/model/bpsection, src/model/bploftmesh, src/engine, src/mcp | node test |  |
| test/hud.test.js | 421 | art_hud runtime, raster, schema (cost: PNG) | keep | - | src/engine, src/png, src/mcp, src/docs, src/hud/runtime/util, src/hud/runtime/font, src/hud/runtime/icons, src/hud/runtime/layout, src/hud/runtime/build, src/hud/runtime/canvas, src/hud/raster, src/hu | node test |  |
| test/hull2.test.js | 241 | hull v2 presets, camber, branches, canopy (src/hull, kitparts, walk) | remove | R4 | src/engine, src/model3d, src/modelops, src/csg, src/hull, src/kitparts, src/walk, src/model/math | node test | R2 too (hull skin) |
| test/int3-depth-strip.test.js | 54 | design sheet draws HS1 depth data | remove | R3 | src/model/dsheet, src/model/blueprint, src/model/bpsection | node test |  |
| test/int3-preview-lazy.test.js | 36 | RL1 stage code stays out of the headless bundle | remove | R5 | scripts/check-ui-build | node test | replace with a bundle check for the neutral studio if wanted (viewer bundle size is parked) |
| test/int4-look-fit.test.js | 102 | look match key light from a fitted camera (cost: three render) | remove | R5 | src/engine, src/png, src/model/dsheet, src/preview3/lookmatch, src/model/formcam, src/modelops | node test | fitted camera part already in fm1-camera / y3-fitview |
| test/int4-sheet-form.test.js | 42 | design sheets draw form masses (cost: three render) | core | reference | src/engine, src/png, src/model/dsheet, src/preview3/lookmatch, src/model/formcam, src/modelops | node test | imports preview3/lookmatch (R5) for the camera only |
| test/int4-to-form.test.js | 36 | to_form of a bp_loft part (cost: three render) | remove | R3 | src/engine, src/png, src/model/dsheet, src/preview3/lookmatch, src/model/formcam, src/modelops | node test |  |
| test/int5-form-surface.test.js | 144 | form surface with whole-model overlay and fitted cameras (cost: three render, PNG) | core | surface | src/engine, src/png, src/model/formcam, src/preview3/service | node test |  |
| test/int6-merge.test.js | 208 | form surface, mirror, defs/use + look match, cloth, stepped marks (cost: three render, PNG) | split | surface / R5 | src/engine, src/png, src/model/form, src/model3d, src/modelops, src/model/partfilter, src/model/formcam, src/preview3/service | node test | look match + cloth R5 |
| test/int7-x7x8.test.js | 225 | skin detail on form faces, trench rails + turntable inside set walls (cost: three render, PNG) | split | detail / R5 | src/engine, src/png, src/model/formcam, src/model/form, src/modelops, src/preview3/service | node test | set walls R5 |
| test/int8-x11.test.js | 322 | vector fonts, badges, barcodes, material merge + set fixtures, floor insets, cloth ground (cost: three render, PNG) | split | surface / R5 | src/engine, src/png, src/model/formcam, src/model/matmerge, src/model/marks, src/preview3/stagepresets, src/preview3/service | node test | fixtures / insets / cloth R5 |
| test/k1-imports.test.js | 42 | every src module loads alone in a fresh process (cost: spawns one process per module) | keep | - |  | node test | list shrinks as modules are removed; no change needed |
| test/k1-limits.test.js | 213 | registry, offsetloop, arch kit / building / liner / inhull, build_hull | split | kernel / places / R2 | src/model/registry, src/model/offsetloop, src/engine, src/model3d, src/modelops, src/csg, src/model/style, src/arch/kit, src/arch/building, src/arch/liner, src/arch/inhull | node test | registry + offsetloop core; arch park; build_hull R2 |
| test/k2-help.test.js | 79 | 3d help route and section names, aliases, unknown keys, next-step replies | split | guard | src/docs, src/engine, src/model/help3d | node test | aliases / unknown keys core; route assertions name Place, Building, Room, Effect, Character, ship-kits, design, dressing |
| test/k3-limits.test.js | 197 | figure limits (faces, figure, skeleton3d), bpshapemesh, places replies | remove | R1 | src/engine, src/modelops, src/model3d, src/skeleton3d, src/model/style, src/modelrig, src/model/blueprint, src/figureface, src/model/figure, src/model/bpshapemesh | node test | one or two non-figure cases (layered parts R3) |
| test/limits.test.js | 587 | 0.9 limits corpus: fp aim, muzzle sprites, steam sfx, damage UV/LOD, melee; 260-entry golden (cost: golden corpus) | keep | - | src/engine, src/png, src/audio/sfx, src/fx/render, src/gltfvalidate, src/gltfcheck, src/csg, src/meleeops, src/rigops, src/animlib, src/mcp, src/rig | node test | golden contains 3D damage digests: see guard section |
| test/llms.test.js | 72 | llms-full drift, topics / skills / actions listed in README and llms.txt, links | keep | guard | scripts/build-llms, src/mcp, src/docs, src/skills | node test | see guard section |
| test/loft2.test.js | 315 | loft v2 sections, frames, ribbons, tube up:auto + hull, canopy | split | kernel / R4 | src/engine, src/model3d, src/modelops, src/csg, src/docs, src/model/frames, src/model/sections, src/model/loft2, src/model/style | node test | hull / canopy cases R4 |
| test/materials.test.js | 440 | materials v2: tangents, lightmaps, probes, displacement; 0.7 golden digests (cost: golden) | core | surface / export | src/engine, src/png, src/model3d, src/modelops, src/tangents, src/gltfcheck, src/lightbake, src/materials, src/surface, src/docs, src/mcp, src/server | node test |  |
| test/melee.test.js | 468 | melee clip library (art_anim) + melee model kit templates (cost: PNG) | split | keep / R4 | src/engine, src/png, src/meleekit, src/melee, src/docs, src/mcp, src/fpops, src/fpmelee, src/activity | node test | meleekit model templates R4; clips keep |
| test/meshproc.test.js | 388 | boolean, remesh, decimate, cluster_lod, visibility (cost: loops) | core | kernel | src/engine, src/mcp, src/docs, src/csg, src/meshbool, src/meshkit, src/remesh, src/simplify, src/clusterlod, src/clodselect, src/visibility, src/meshops, src/meshfixtures, src/gltfcheck | node test |  |
| test/model3d.test.js | 555 | builder geometry, glb validity, preview, art_model create/update/info/list/export (cost: preview render) | core | kernel / pixel kit | src/engine, src/png, src/server, src/mcp, src/docs, src/skills, src/model3d, src/modelops, src/csg, src/raster3d | node test | touches every action; first test to adapt to the tool split |
| test/modelrig.test.js | 354 | rigid rigs, poses, clips, sockets + fp_arms / fp_rifle / fp_pistol templates | split | rig / R9 | src/engine, src/png, src/model3d, src/modelops, src/modelrig, src/glb, src/docs, src/mcp | node test | templates R4/R9; sockets, clips core |
| test/normals.test.js | 253 | smooth-style normal pass, crease split | core | kernel | src/engine, src/model3d, src/modelops, src/gltfcheck, src/model/normals | node test |  |
| test/path2d.test.js | 231 | rounded 2D point grammar | core | kernel | src/path2d | node test |  |
| test/place.test.js | 152 | plan view, build_place, compare plan | park | places | src/engine, src/model3d, src/modelops, src/csg, src/place/plan, src/place/build, src/place/ops, src/docs | node test |  |
| test/planets.test.js | 496 | art_planet (own tool, untouched) (cost: PNG) | keep | - | src/engine, src/png, src/mcp, src/skills, src/docs, src/space/planet, src/space/noise, src/space/terrain, src/space/tiles, src/space/skybox, src/space/ops, src/util | node test |  |
| test/plants.test.js | 371 | trees, shrubs, grass | park | places | src/engine, src/gltfcheck, src/model3d, src/csg, src/plants/plants, src/docs | node test |  |
| test/preview3-browser.test.js | 405 | three.js preview in a real headless browser (cost: headless browser) | core | look | src/engine, src/png, src/preview3/service, src/preview3/page | node test |  |
| test/preview3-env.test.js | 204 | env time of day (cost: headless browser) | park | places | src/engine, src/png, src/gltfcheck, src/preview3/service, src/preview3/options, src/preview3/env, src/preview3/envpresets | node test | R5 for staged looks |
| test/preview3-look.test.js | 25 | look studio / hangar / dusk presets | remove | R5 | src/preview3/options, src/preview3/env, src/preview3/envpresets | node test | studio becomes the only look: rewrite to assert one neutral studio |
| test/preview3-vista.test.js | 175 | scene.vista far view (cost: headless browser) | park | places | src/engine, src/png, src/gltfcheck, src/preview3/service, src/preview3/vistapresets, src/docs | node test |  |
| test/preview3.test.js | 271 | renderer choice, option mapping, cameras, page, no browser | core | look | src/engine, src/png, src/preview3/options, src/preview3/cameras, src/preview3/page, src/preview3/service, src/raster3d, src/preview3/model, src/modelops, src/gltfcheck | node test |  |
| test/projects.test.js | 73 | art_project, zip | keep | - | src/engine, src/png, src/zip | node test |  |
| test/projectstyle.test.js | 881 | project style block, presets, roles + style critique, shipkit | split | look / R4 | src/engine, src/mcp, src/docs, src/activity, src/projectstyle, src/asset/critique/checks/style, src/shipkit, src/asset/critique/hooks, src/png, src/gltfcheck | node test | shipkit cases R4; style roles / critique hooks unsure in design |
| test/q1.test.js | 693 | socket names, walk_check, engine, hull, room | split | export / R4 / R7 | src/engine, src/docs, src/fpops, src/model3d, src/modelops, src/csg | node test | sockets core (export); walk_check R7; hull / engine R4 |
| test/quality.test.js | 153 | 2D critique, shade, rotsprite + help and tool-list size | keep | guard | src/engine, src/png, src/docs, src/doc, src/skills | node test | see guard section |
| test/rig.test.js | 458 | art_rig 2D rigs (cost: PNG) | keep | - | src/engine, src/png, src/rig | node test |  |
| test/rl1-look.test.js | 298 | showroom / bay looks, light rig, sets, look match, facet tone (cost: headless browser, PNG) | split | look / R5 | src/engine, src/png, src/gltfcheck, src/preview3/service, src/preview3/envpresets, src/preview3/stagepresets, src/preview3/stage, src/preview3/options, src/model/facettone, src/model/blueprint, src/pr | node test | neutral studio set + facet tone keep; showroom / bay / hangar / match R5 |
| test/rounded3d.test.js | 301 | rounded profiles in shape, loft, revolve, tube; hull, neon | core | kernel | src/engine, src/model3d, src/modelops, src/csg, src/docs, src/path2d | node test | hull / neon cases small |
| test/scene-critique-order.test.js | 95 | place critique ranking | remove | R7 | src/engine | node test |  |
| test/scene-critique.test.js | 383 | place critique | remove | R7 | src/engine, src/scene/critique/map | node test |  |
| test/scene-review.test.js | 435 | scene documents: groups, instances, scatter | park | places | src/engine, src/gltfcheck, src/scene/report | node test |  |
| test/scene.test.js | 426 | scene documents (expand, loader) | park | places | src/engine, src/gltfcheck, src/docs, src/scene/expand | node test | imports packages/three/src/loader (core) |
| test/shipparts.test.js | 493 | ship_wing, ship_fin, gear, ship_engine, ship_canopy | remove | R4 | src/engine, src/model3d, src/kitparts, src/shipwing, src/shipkit, src/docs, src/hull, src/model/style | node test |  |
| test/ships3d.test.js | 368 | hull, layoutgen, shipgen, structures, kit (cost: PNG) | remove | R4 | src/engine, src/model3d, src/hull, src/kitparts, src/structures, src/layoutgen, src/modelkit, src/shipgen, src/docs, src/skills, src/png, src/mcp | node test |  |
| test/skin2d.test.js | 435 | art_rig 2D skinning (cost: PNG) | keep | - | src/engine, src/server, src/mcp, src/docs, src/rig, src/rigops, src/skin2d, src/png | node test |  |
| test/skin3d.test.js | 639 | skeletons, skin weights, IK, constraints, glTF skin | core | rig | src/engine, src/skin3d, src/skeleton3d, src/gltfvalidate, src/mcp, src/docs, src/rig, src/tangents, src/gltfcheck, src/model3d | node test |  |
| test/style.test.js | 1414 | style smooth: metres, classes, budgets, length scan; help + art_model description text (cost: scans) | split | kernel / R4 | src/engine, src/gltfcheck, src/model/style, src/modelops, src/model3d, src/kitparts, src/damageops, src/docs, src/mcp, src/png | node test | hull / engine / truss cases R4; help and description assertions need rewrite |
| test/surface3d.test.js | 495 | PBR, normal maps, greebles, baked AO, LODs, impostors (cost: PNG) | core | surface / export | src/engine, src/png, src/model3d, src/modelops, src/surface, src/greeble, src/csg, src/lod, src/impostor, src/ctm, src/docs | node test |  |
| test/t1-interiors.test.js | 181 | rooms inside hulls, liner | park | places | src/engine, src/model3d, src/modelops, src/model/style, src/arch/inhull, src/arch/liner, src/arch/room, src/arch/building | node test | R7 cockpit-as-room |
| test/t2-expand.test.js | 82 | blueprint expand, sculpt masses from silhouettes | remove | R2 | src/model/bpexpand, src/model/blueprint, src/model/buildhull, src/engine | node test |  |
| test/t2-fx.test.js | 72 | rock_scatter, fx parts, HUD binding | park | effects | src/engine, src/model3d, src/modelops, src/hud/index, src/hud/ops | node test | HUD part keep |
| test/t2-hull.test.js | 103 | hull skin limits (skindetail, skinrelax, sculpt) | remove | R2 | src/model/buildhull, src/model/skindetail, src/model/skinrelax, src/model/sculpt | node test |  |
| test/t2-layers.test.js | 74 | grooves in slabs, slope tilt | remove | R3 | src/model/blueprint, src/model/facet, src/model/bpshapemesh, src/model/bpshape | node test |  |
| test/t2-trace.test.js | 131 | inner edges, mass split from silhouette, perspective photos, compare2 (cost: PNG) | split | reference / R6 | src/model/blueprint, src/model/bpinner, src/model/bpperspective, src/model/compare2, src/model/buildhull, src/engine, src/png | node test | auto split R6; perspective fit + compare2 core |
| test/t3-places.test.js | 258 | places, vegetation, roofs, facades, kit pieces | park | places | src/engine, src/model3d, src/modelops, src/csg, src/model/style, src/place/build, src/place/plan, src/place/stamprail, src/arch/building, src/arch/skeleton, src/arch/roofs, src/arch/facade, src/arch/c | node test |  |
| test/tokens.test.js | 83 | help section integrity, msys paths, ship-template unit note, art_asset budget | split | guard / R4 | src/docs, src/engine, src/mcp, src/asset/index | node test | ship template test R4 |
| test/tool-list-size.json | 5 | stated tool list size 47229 chars | keep | guard |  | node test | rewritten by npm run tools:size -- --write |
| test/ui-token.test.js | 49 | web UI token | keep | - | src/engine, src/server | node test |  |
| test/ui.test.js | 464 | web UI plumbing, SSE, model GLB (cost: headless browser) | keep | - | src/engine, src/server, src/activity, scripts/vite-notices, src/mcp, scripts/check-ui-build | node test |  |
| test/unknown-options.test.js | 81 | unknown keys are noted (tube, sweep, loft, turret) | core | kernel | src/engine, src/model/options | node test | turret case R4 |
| test/usage.test.js | 159 | usage logging | keep | - | src/usage, src/png, src/docs | node test |  |
| test/uvunwrap.test.js | 615 | UV atlas, bakes, projection, export (cost: PNG) | core | surface | src/engine, src/model3d, src/modelops, src/uvops, src/uvunwrap, src/raster3d, src/uvbake, src/gltfcheck, src/mcp, src/docs | node test |  |
| test/v030-3d.test.js | 132 | 0.3.0 3D regressions (wall, floor, lathe) | core | kernel / pixel kit | src/engine, src/modelops, src/glb, src/poly2d | node test |  |
| test/v030-audio.test.js | 135 | audio regressions | keep | - | src/audio/dsp, src/audio/wav, src/audio/fx, src/audio/perception, src/audio/critique, src/engine, src/audio/song, src/audio/docs | node test |  |
| test/v030.test.js | 119 | CLI / server regressions | keep | - | src/engine, src/server, src/mcp, src/cli | node test |  |
| test/v3d-compare.test.js | 73 | inner-edge agreement, photo fit, perspective camera fit (cost: PNG) | core | compare | src/engine, src/png, src/model/buildhull, src/model/compare2 | node test | drives build_hull for the subject; swap fixture |
| test/v3d-hull-detail.test.js | 83 | recesses, vents, glazing on hull skins | remove | R2 | src/model/buildhull, src/model/skindetail, src/model/bpread | node test | detail ideas -> detail layer |
| test/v3d-review.test.js | 54 | blueprint review, from_image inner edges, mass split | split | reference / R2 | src/engine, src/model/bpreview, src/model/buildhull, src/model/skindetail | node test | review core; mass split R6/R2 |
| test/voice.test.js | 123 | voice acting (mock API) | keep | - | src/mcp, src/engine, src/audio/elevenlabs, src/audio/critique | node test |  |
| test/w3-blueprint.test.js | 129 | blueprint store / validate, build_layers, linework | remove | R3 | src/engine, src/mcp, src/modelops, src/model/blueprint | node test | blueprint store + sheet part core (reference); split if kept |
| test/w3-shell.test.js | 124 | shell panels over a station body, facet shells | remove | R3 | src/engine, src/model3d, src/modelops, src/csg, src/model/layers, src/model/shell | node test |  |
| test/w3c-stamps.test.js | 121 | stamps library, revolve, rounded rims, gap / steps | split | surface / R3 | src/engine, src/modelops, src/model/blueprint, src/model/stamps, src/model/bpdecal | node test | stamps core |
| test/w3d-volume.test.js | 252 | shaped cross-sections, intersect, decals, wearform, matlib, meshbool (cost: PNG) | split | kernel / R3 | src/model/blueprint, src/model/bpshape, src/model/bpshapemesh, src/model/bpdecal, src/engine, src/png, src/model/wearform, src/model/matlib, src/meshbool | node test | bp_shape volume R3; wearform, matlib core |
| test/walk3d.test.js | 123 | walkable ship hulls, rooms, ladders | remove | R7 | src/engine, src/model3d, src/walk, src/kittex | node test | R4 too |
| test/weapon.test.js | 410 | art_rig 2D weapon handling | keep | - | src/engine, src/rig, src/weapon, src/mcp, src/critique, src/png | node test |  |
| test/weapon3d.test.js | 90 | art_model weapon + hold FP 3D grips | remove | R9 | src/engine | node test |  |
| test/weaponsockets.test.js | 220 | runtime weapon layers (2D) (cost: PNG) | keep | - | src/engine, src/rig, src/png, src/weaponassets, src/handling | node test |  |
| test/x1-tester-bugs.test.js | 295 | round-one tester bugs: build_hull, arch kit, compare2, decal, env (cost: three render, PNG) | split | kernel / R2 / places | src/engine, src/model3d, src/modelops, src/model/style, src/arch/kit, src/docs, src/arch/building, src/model/compare2, src/png, src/model/bpdecal, src/preview3/options, src/preview3/env | node test | per-test split |
| test/x10-replies.test.js | 263 | short replies, patches by id, marks, cloth, stage presets (cost: three render) | split | kernel / R5 | src/engine, src/preview3/service, src/preview3/renderguard, src/model/mesh, src/model/markread, src/model/marks, src/model/dsheet, src/formops, src/model/form, src/model/compare2, src/model/formcam, s | node test | cloth / stage R5 |
| test/x11-set-font.test.js | 304 | vector lettering, badges, barcodes + set fixtures, markings (cost: three render, PNG) | split | surface / R5 | src/engine, src/model/marks, src/model/bpdecal, src/model/vfont, src/png, src/preview3/service, src/preview3/stagepresets, src/preview3/stage, src/model/formcam | node test | set fixtures R5 |
| test/x12-grime.test.js | 118 | non-repeating grime, scatter (cost: three render) | core | surface | src/engine, src/png, src/model/grimestyle, src/model/grimescatter, src/preview3/service | node test | R8: frozen amounts, test stays |
| test/x12-paint.test.js | 72 | painted white facets, satin (cost: three render) | core | surface | src/engine, src/png, src/model/matlib, src/model/blueprint, src/preview3/service | node test |  |
| test/x13-chamfer.test.js | 72 | look softbox makes chamfers read (cost: three render) | remove | R5 | src/engine, src/png, src/model/formcam, src/preview3/service | node test | neutral studio must keep chamfers readable: rewrite on studio |
| test/x13-glass.test.js | 107 | see-through canopy glass + reflection in looks (cost: three render) | split | surface / R5 | src/engine, src/png, src/model/formcam, src/preview3/service | node test |  |
| test/x13-pools.test.js | 77 | emissive pool lights (cost: three render) | remove | R5 | src/engine, src/png, src/model/formcam, src/preview3/service | node test |  |
| test/x13-wear.test.js | 42 | grime + streaks reported in wear_drawn | core | surface | src/engine, src/model/formcam | node test |  |
| test/x2-tester-bugs.test.js | 248 | round-two tester bugs: bppatch, formcam (cost: PNG) | split | kernel / R5 | src/engine, src/mcp, src/model3d, src/modelops, src/model/style, src/model/bppatch, src/model/formcam, src/png | node test |  |
| test/x3-round2.test.js | 313 | lightest, photocompare, stage presets (cost: three render, PNG) | split | compare / R5 | src/model/formcam, src/model3d, src/modelops, src/model/style, src/preview3/lightest, src/engine, src/png, src/preview3/service, src/preview3/photocompare, src/preview3/stage, src/preview3/stagepreset | node test | photocompare core |
| test/x4-bundle.test.js | 32 | preview bundle minified | park | look |  | node test | viewer bundle size parked |
| test/x4-scene.test.js | 274 | cloth, marks, decals, form edit on scene pieces (cost: three render) | split | surface / R5 | src/engine, src/model3d, src/modelops, src/model/style, src/model/cloth, src/model/marks, src/model/bpdecal, src/model/mesh, src/model/form, src/model/formedit, src/model/formcam, src/png, src/preview | node test | cloth R5; marks + formedit core |
| test/x5-form-surface.test.js | 301 | form surfaces, facet tone, cues + look match, env presets (cost: three render, PNG, long) | split | surface / R5 | src/engine, src/png, src/model/form, src/model/facettone, src/model/formcam, src/model/formcues, src/preview3/photocompare, src/preview3/lookmatch, src/preview3/envpresets, src/preview3/options, src/p | node test |  |
| test/x6-weapon-scene.test.js | 386 | loose pieces on a cloth mat, aim light, light ground (cost: three render, PNG) | remove | R5 | src/model/formcam, src/preview3/lightest, src/preview3/lightground, src/model/partfilter, src/engine, src/png, src/preview3/aimlight, src/modelops, src/preview3/service, src/model3d, src/model/edgehl | node test | edgehl + partfilter cases move to y7-edge |
| test/x7-leftovers.test.js | 203 | X4-X6 leftovers: env presets, sheet (cost: three render, PNG) | split | look / R5 | src/engine, src/png, src/model/formcam, src/modelops, src/preview3/envpresets, src/preview3/service, src/sheet | node test |  |
| test/x8-camera-trace.test.js | 322 | cue fit, facet trace, occlusion (cost: PNG) | core | reference | src/model/formcam, src/model/formcues, src/model/form, src/engine, src/modelops, src/png | node test |  |
| test/x9-grime.test.js | 85 | grime styles and layering (cost: three render) | core | surface | src/engine, src/png, src/model/grimestyle, src/preview3/service | node test |  |
| test/x9-light.test.js | 145 | shadow direction, key:fill on looks (cost: headless browser) | split | look / R5 | src/engine, src/png, src/preview3/service, src/preview3/envpresets, src/preview3/stagepresets, src/preview3/keylight, src/preview3/stage, src/preview3/options, src/preview3/lookmatch | node test | studio light core; looks R5 |
| test/y1-bodies.test.js | 272 | joined bodies, body review | core | kernel | src/engine, src/model3d, src/modelops, src/model/joinbody, src/model/blueprint, src/model/bodyreview, src/docs | node test |  |
| test/y2-refs.test.js | 216 | reference sets per view + first mass from silhouettes (cost: PNG) | split | reference / R2 | src/engine, src/png, src/blueprintops, src/modelstore, src/docs, src/model/refs | node test | refs {build} R2 |
| test/y3-cuefit.test.js | 126 | stable cue fit | core | reference | src/model/formcam, src/model/formcues | node test |  |
| test/y3-fitview.test.js | 131 | fitted camera keeps aspect and framing (cost: three render, PNG) | core | reference | src/engine, src/png, src/preview3/fitframe, src/preview3/service | node test |  |
| test/y3-replies.test.js | 123 | form geometry replies | core | sculpt | src/model/formcam, src/model/form, src/engine, src/modelops, src/png | node test |  |
| test/y3-skin-budget.test.js | 71 | skin detail cost on loft faces | remove | R2 | src/engine, src/model/skindetail | node test |  |
| test/y3-trace.test.js | 210 | trace fixes on synthetic cameras (cost: PNG) | core | reference | src/model/formcam, src/model/form, src/engine, src/modelops, src/png | node test |  |
| test/y4-black.test.js | 63 | black frame render guard (cost: three render) | core | look | src/engine, src/png, src/preview3/renderguard, src/preview3/service | node test |  |
| test/y4-light.test.js | 190 | one light, shadow, falloff + lookhelp (cost: three render) | split | look / R5 | src/engine, src/png, src/model/formcam, src/preview3/stagepresets, src/preview3/envpresets, src/preview3/keylight, src/preview3/service, src/preview3/lookhelp | node test |  |
| test/y4-patch.test.js | 67 | presentation patch, aim light (cost: three render) | remove | R5 | src/engine, src/preview3/aimlight, src/preview3/envpresets, src/preview3/stagepresets, src/preview3/stage, src/model/prespatch | node test |  |
| test/y5-form-join.test.js | 111 | form masses join into one solid | core | kernel | src/engine, src/model3d, src/modelops, src/model/joinbody | node test |  |
| test/y5-housing-seat.test.js | 162 | seat, web, housing, limb | core | kernel | src/engine, src/model3d, src/modelops, src/model/joinbody | node test |  |
| test/y5-limb.test.js | 92 | limb tips and edges | core | kernel | src/engine, src/model3d, src/modelops, src/model/joinbody | node test |  |
| test/y5-sculpt.test.js | 30 | to_form style sculpt | remove | R2 | src/engine, src/modelstore | node test |  |
| test/y5-sides.test.js | 69 | blueprint sides:"both" for weapon class | remove | R3 | src/engine, src/modelstore, src/model/bpsides | node test | unsure: symmetry default may be wanted in kernel |
| test/y6-refs.test.js | 203 | references with detail; subject cut from backdrops (refseg) (cost: PNG) | split | reference / R6 | src/engine, src/png, src/modelstore, src/model/refs, src/model/refseg | node test | refseg R6 (first guess only) |
| test/y7-edge.test.js | 89 | edge_highlight bevel (cost: three render, PNG) | core | detail | src/engine, src/png, src/model/formcam, src/model3d, src/modelops, src/model/edgehl, src/preview3/service | node test |  |
| test/y7-grime.test.js | 128 | grime amounts calibration (cost: three render, PNG) | core | surface | src/engine, src/png, src/model/grimestyle, src/preview3/service | node test | R8 frozen |
| test/y7-marks.test.js | 37 | cell-font lettering, barcode | core | surface | src/model/badges, src/model/marks | node test |  |
| test/z1-decalwrap.test.js | 163 | wrap_decal over built parts | core | surface | src/engine, src/model3d, src/modelops, src/model/decalwrap | node test |  |
| test/z1-trim.test.js | 101 | second-view trim by plane clips (prismclip) on bp_shape | split | kernel / R3 | src/engine, src/modelops, src/model/blueprint, src/model/bpshapemesh, src/csg, src/model/prismclip | node test | prismclip core; bp_shape R3 |
| test/z2-figures.test.js | 202 | figure helmet / armour limits (cost: three render) | remove | R1 | src/engine, src/modelops, src/model3d, src/model/figure, src/png, src/preview3/service | node test |  |
| test/z2-fp3d.test.js | 76 | 3D arms from a figure holding a weapon (cost: three render) | remove | R9 | src/engine, src/modelops, src/png, src/preview3/service | node test | R1 too |
| test/z2-hud.test.js | 289 | HUD limits U2-U6 (cost: PNG) | keep | - | src/engine, src/png, src/jpeg, src/webp, src/mcp, src/docs, src/hud/runtime/font, src/hud/runtime/build, src/hud/runtime/anim, src/hud/runtime/fx, src/hud/raster, src/hud/schema | node test | U6 guide renders the weapon model: check R9 |
| test/z2-verify.test.js | 116 | figure plates, grips, faces (cost: three render) | remove | R1 | src/engine, src/modelops, src/model3d, src/model/figure, src/preview3/service | node test |  |
| test/z3-critique.test.js | 136 | place critique richness | remove | R7 | src/engine, src/scene/critique/richness, src/scene/critique/planroles, src/scene/critique/parts | node test |  |
| test/z3-plan-verify.test.js | 125 | place plan limits | park | places | src/engine, src/arch/ops | node test |  |
| test/z3-scene-remove.test.js | 92 | scene remove | park | places | src/engine | node test |  |
| packages/three/test/dispose.test.js | 44 | dispose helper | core | look | src/dispose | node test |  |
| packages/three/test/environment.test.js | 282 | environment / time of day (cost: jsdom) | park | places | src/renderer, src/environment, src/envpresets | node test | studio path inside is core |
| packages/three/test/fakes.js | 85 | test fakes (WebGL-less renderer) | keep | - |  | node test | helper |
| packages/three/test/fx.test.js | 131 | runtime fx, particles, sky facets, grade, leaves | park | effects | src/fx, src/particles, src/skyfacets, src/grade, src/leaves | node test |  |
| packages/three/test/gtao-noise.test.js | 52 | deterministic GTAO noise | core | look | src/aonoise | node test |  |
| packages/three/test/holo-leaves.test.js | 144 | holograms, leaves (dressing) | park | places | src/holo, src/leaves | node test |  |
| packages/three/test/interior.test.js | 86 | interior area lights | park | places | src/interior | node test |  |
| packages/three/test/lamps.test.js | 109 | lamps from extras.light | park | places | src/lamps | node test |  |
| packages/three/test/lighting.test.js | 275 | renderer lighting (cost: jsdom) | core | look | src/renderer, src/lighting | node test |  |
| packages/three/test/loader.test.js | 191 | loadAsset | core | export | src/loader, src/registry | node test |  |
| packages/three/test/paving.test.js | 53 | paving offset | park | places | src/paving | node test |  |
| packages/three/test/postfx.test.js | 160 | post effects (grade, bloom) (cost: jsdom) | split | look / R5 | src/renderer, src/postfx | node test | glare tuning R5 |
| packages/three/test/sockets.test.js | 104 | findSocket / listSockets | core | export | src/sockets | node test |  |
| packages/three/test/stage.test.js | 69 | createSet (hangar_floor, studio, pad, void), light rig | split | look / R5 | src/stage | node test | studio keep; others R5 |
| packages/three/test/state.test.js | 192 | renderer state (cost: jsdom) | core | look | src/renderer, src/state | node test |  |
| packages/three/test/studio.test.js | 78 | studio (cost: jsdom) | core | look | src/renderer, src/environment, src/envpresets, src/studio | node test |  |
| packages/three/test/sun.test.js | 31 | sun shading maths | core | look | src/sun | node test |  |
| packages/three/test/t2-fx.test.js | 58 | fx + grade + registry state | park | effects | src/fx, src/grade, src/registry, src/state | node test |  |
| packages/three/test/views.test.js | 110 | camera maths, frameObject | core | look | src/views, src/frame | node test |  |
| packages/three/test/vista-env.test.js | 36 | vista in environment (cost: jsdom) | park | places | src/environment, src/vista | node test |  |
| packages/three/test/vista.test.js | 246 | vista | park | places | src/vista, src/environment, src/envpresets, src/vistapresets | node test |  |
| packages/three/test/water.test.js | 251 | water | park | places | src/water, src/environment | node test |  |
| packages/three/test/wind.test.js | 133 | wind | park | places | src/wind | node test |  |
| packages/three/test/z3-near-lamp.test.js | 89 | near-lamp flare cap (cost: jsdom) | park | places | src/renderer, src/environment, src/envpresets, src/lamps | node test | R5 glare |
`test/fixtures/` (not in the table, helpers): `figure-puppet.js`, `z2-trooper.js`, `z2-carbine.js`, `z2-parts.js` go with R1 / R9; `z3-places.js` parks with places; `critique3d-*`, `uv-corpus.js`, `corpus.js`, `damage-corpus.js`, `limits-corpus.js`, `rounded-*`, `length-scan.js`, `scan-bites.js`, `q1-crate.json` stay with their tests; the three golden JSONs are discussed under guards.

### Help sources

| file | lines | what it does | verdict | notes |
|---|---|---|---|---|
| src/docs.js | 976 | SIGS / DETAILS for art_draw, TOPICS, TOPIC_SECTIONS, helpText; imports every area's section text | split | 2D topics keep; `3d` topic split by section (below); `places` topic park; `scenes` keep (2D) |
| src/model/help3d.js | 32 | ROUTE_3D (the landing of `art_help {topic:"3d"}`), LESS_USED_3D | split | route lines for Vehicle/ship (R2/R4), Character (R1), Place, Building, Room (R7), Effect (park), Handheld (R3 build_layers), quick starts (R4/R7), looks showroom/bay (R5) |
| src/skills.js | 324 | 17 skills, skill text and SKILL.md frontmatter | split | see skills table |
| src/archetype/help.js | 32 | DESIGN_SECTION (art_asset design) | remove R4 | |
| src/scene/dresshelp.js | 16 | DRESSING_SECTION | remove R7 | |
| src/preview3/lookhelp.js | 36 | RENDER_LOOK_SECTION (showroom, bay, sets, light rig, match) | remove R5 | also imported by test/y4-light.test.js |
| src/place/docs.js | 25 | PLACE_SECTION | park | |
| src/arch/bdocs.js | 31 | BUILDING_SECTION, INTERIOR_SECTION (cockpit kit) | park | cockpit-as-room R7 |
| src/arch/docs.js | 15 | architecture part docs | park | |
| src/ground/docs.js | 13 | ground part docs | park | |
| src/fx3d/help.js | 32 | FX3D_SECTION | park | |
| src/space/docs.js | 172 | PLANET_TOPICS | keep | own tool |
| src/fx/docs.js | 63 | FX_TOPICS (2D) | keep | |
| src/hud/help.js | 53 | HUD text + sections | keep | |
| src/audio/docs.js | 169 | AUDIO_TOPICS | keep | |
| scripts/build-llms.js | 94 | builds llms-full.txt from INSTRUCTIONS, TOOLS, TOPICS (full), SKILLS | keep | regenerates automatically; anything left in TOPICS/TOOLS/SKILLS stays in llms-full |
| README.md | 412 | feature tour (3D models, damage, fp), tools table (every action), help-topic and skill tables | split | rows must change with the tool split (guarded) |
| llms.txt | 95 | hand list: feature guides, `- <topic>:`, `- <skill>:` lines | split | guarded by llms.test |
| llms-full.txt | 2885 | generated | keep | never hand-edit; `npm run docs:llms` |
| docs/plans/3d-known-limits.md | 137 | open limits by area | split | sections Hulls (R2), Places / scene critique / dressing (R7 park/remove), Buildings and interiors (park), Characters (R1), Effects (park), Earlier generator work (R4) close; Drawing sheets / tracing / comparison keeps (R6 rows close); HUD keeps; Cross-cutting keeps |

### `art_help {topic:"3d"}` sections (TOPIC_SECTIONS['3d'] in src/docs.js)

| section | verdict | why |
|---|---|---|
| basics | keep | pixel workflow, units, preview, export (art_model pixel kit) |
| parts | split | part list mixes kernel parts with hull, truss, decal, sign, light, ship parts; LESS_USED_3D names build_hull, sculpt, generate street, figure class |
| textures | keep | pixel kit textures, unwrap, overlays, CTM |
| recipes | split | pixel recipes keep; spaceship hull, engine ring R4 |
| hard-surface | core (surface / detail) | PBR, normals, greebles, boolean |
| rounded-2d | core (kernel) | |
| curved-bodies | split | loft v2 core; hull v2 presets R2/R4; ribbon roofs park |
| places | park | place shots, fog, sky, scale figure |
| architecture | park | |
| ground | park | |
| render-cost | core (export) | LODs, impostors, collision; cull rooms park |
| mesh | core (kernel) | |
| hard-surface-recipes | split | hull greebling R4; corridor / city block park |
| ships | remove R4 | |
| assemblies | remove R4 | canopy engine wing turret, corridor room (R7) |
| ship-kits | remove R4 | templates, kit, livery, generate, walk_check |
| ship-parts | remove R4 | |
| forms | remove R3 | facet, plate layers |
| hulls | remove R2 | build_hull, blended skins, sculpt |
| refs | split | reference sets core; first mass loft R2 |
| form | core (sculpt facet control / reference) | to_form of R3 parts and sculpt style go |
| bodies | core (kernel) | |
| blueprint | split | blueprint paths per view core (reference); build_layers, linework, volumes R3; from_image auto split R6 |
| sheet | core (reference) | |
| rigs | split | rigid rigs, sockets core; fp_arms / fp_rifle / fp_pistol templates R4/R9 |
| sprites | split | model to sprites keep; arms holding a gun (hold) R9 |
| skinning | core (rig) | |
| figures | remove R1 | |
| smooth | core (kernel) | names fp_weapon class (style.test asserts it) |
| normals | core (kernel) | |
| project-style | split | colour roles keep; liveries / set review R4/R5 |
| plants | park | |
| time-of-day | park / R5 | env park; look studio / hangar / dusk R5 |
| design | remove R4 | DESIGN_SECTION |
| dressing | remove R7 | DRESSING_SECTION |
| fx3d | park | |
| place | park | |
| building | park | |
| interior | park | cockpit kit R7 |
| render-look | remove R5 | RENDER_LOOK_SECTION |

Other topics: `places` (whole topic) park; `damage` park (kept, parked); `materials` core; `asset` split (critique keep, `design` / `vary` / `dress` / scene critique R4 / R7); `fp` keep but its `arms3d {figure, weapon}` line in the art_fp description is R1/R9; `library`, `melee` keep (melee model templates in `art_model` are R4); `rig` keep; `planets`, `fx`, `hud`, audio topics keep.

### Skills (src/skills.js)

| skill | verdict | notes |
|---|---|---|
| tileable-texture, sprite, rig, rig-hd, weapon-handling, anim-library, walk-cycle, iso-scene, hd2d-scene, minecraft-pack, ui-icons | keep | 2D |
| 3d-kit | keep | pixel kit (art_model pixel kit) |
| ship-model | split | plain parts loft / wedge / cone keep as a worked example; framing as "ship" generator-free is fine; refers to style smooth ships |
| hard-surface | core | greebles, trims, PBR, LOD, impostor; step 7 cull rooms park |
| ships-structures | remove R4 / R7 | templates, kit, livery, generate interior / mining_colony / market, walk_check |
| fp-weapon | remove R9 / R4 | fp_rifle / fp_pistol / fp_arms templates, hold; the 2D sprite half (5b, 6, 7) could move to an art_fp skill |
| prop-rig | core (rig) | rigid prop rig; check its body for template names before keeping |
| planets-space | keep | |

### What "taking an area off the help route" means concretely

An agent reaches 3D areas only through these strings; each must lose the dropped / parked names (code untouched):

1. `src/mcp.js` INSTRUCTIONS (line 28 and the `Details on demand` topic list): "Planets ... art_planet" stays; remove "places" from the topic list (llms.test requires every TOPICS key to be listed here, so either delete the topic from TOPICS or keep it listed: see guards); "First-person arms ... art_fp" keep; "Combat effects ... art_fx" keep.
2. `src/mcp.js` `art_model` description (line 301) and schema: the `template` enum (`fp_arms`, `fp_rifle`, `fp_pistol`, `gunship`, `fighter`, `dropship`, `hauler`, `capital_ring`, eight `melee_*`), the action enum entries `kit`, `livery`, `generate`, `walk_check`, `figure`, `build_place`, `build_layers`, `linework`, the `weapon` / `arms` / `hold` / `carries` properties, and description text for templates and rigs. `art_asset` description: `design`, `vary`, `dress`, scene critique. `art_fp` description: `arms3d {figure, weapon}`.
3. `src/model/help3d.js` ROUTE_3D: the lines Handheld (build_layers, linework), Vehicle / ship (build_hull, hull layers), Character / creature (figure), Place, Building, Room / cockpit, Effect, the "Quick starts" line (design, dressing, ship-kits) and the final look line (showroom / bay). LESS_USED_3D: build_hull, sculpt, hull patch / plateau, generate street, figure class, linework sink_all.
4. `src/docs.js` TOPIC_SECTIONS['3d'] index entries (the index text is what a model sees by default) for the removed / parked sections above, and the imports of DESIGN_SECTION, DRESSING_SECTION, FX3D_SECTION, PLACE_SECTION, BUILDING/INTERIOR_SECTION, RENDER_LOOK_SECTION that inject them into TOPICS['3d'].
5. `src/skills.js`: `ships-structures`, `fp-weapon` (and the generated SKILL.md files they produce through `skillFile`).
6. `README.md` feature tour paragraphs (3D models, Damage parked, First-person) and the tools / topics / skills table rows; `llms.txt` feature-guide and topic / skill lines.
7. Replies: `next` strings in model ops that point to build_layers, linework, figure, build_place, walk_check, ship templates (k2-help asserts two of them: `review -> build_layers`, `linework -> compare`). These are in code, not help, but they route agents.

## Guard tests

| guard | what it enforces | current numbers | needed for the art_model split into several tools |
|---|---|---|---|
| test/quality.test.js ('mcp: help tool ...') | `JSON.stringify(tools).length === TOOL_LIST_SIZE` read from `test/tool-list-size.json`; `art_critique` present; prompts >= 5; help op `cells`; every skill has frontmatter; every SIGS op has usage | 47229 chars (exact) | new tools change the size: rerun `npm run tools:size -- --write` with a stated reason; consider a ceiling instead of equality while tools split (the design wants fewer tokens: assert size <= 47229) |
| test/tool-list-size.json | stated size | 47229 | regenerated, never hand-edited |
| test/tokens.test.js | every TOPIC_SECTIONS heading found in order and core + sections == topic; 3d default reply < 1/5 of the full topic; index lines `- <id> (~N tok)`; error text lists ids starting `basics, parts,`; art_asset description < 260 chars, schema < 1000, asset topic < 6000; ship template unit note (R4) | 3d landing < TOPICS['3d'].length / 5; asset 4678 measured | new tools each get a topic or section list (TOPIC_SECTIONS); if sections move to new topics the `basics, parts,` error-text regex and the render-cost / skinning sample need updating; the ship-template test is removed with R4; add per-tool description / schema budgets like art_asset's |
| test/llms.test.js | llms-full.txt byte-equal to `buildLlmsFull()`; every TOPICS key in the art_help enum and in INSTRUCTIONS; README tools table has a row per tool listing every action enum value; README / llms.txt list every topic and skill; links resolve | 4 tests | each new tool (art_ref, art_solid, art_sculpt, art_human, art_hair, art_wear, art_surface, art_rig3d, art_look, art_export3d) needs a README row with all its actions; removing an action from art_model's enum is the only way to drop it from the README row requirement; regenerate llms-full in the same commit; parked topics must stay listed or leave TOPICS |
| test/k2-help.test.js | landing reply starts with ROUTE_3D; route has lines Handheld, Vehicle / ship, Character / creature, Place, Building, Room / cockpit, Effect, HUD / UI; every `Read:` section exists; >= 8 named sections; landing < 10000 chars; parts section names 7 less-used options; design / dressing / ship-kits sections contain "When to use"; aliases and unknown-key notes; `next` after review / linework | landing < 10000; >= 8 sections | the kind list is the route being removed: rewrite to the new route (one line per new tool); drop the design / dressing / ship-kits assertions (R4/R7); move the alias / unknown-key tests (kernel, keep) to a kernel test file; the build_layers / linework `next` assertions go with R3 |
| test/style.test.js | (guard parts) `art_model` description matches `Units px (32 = 1 unit; style:"smooth": metres, texel_density px/m)`; schema has `style`, `class`, `texel_density`; 3d help has SMOOTH STYLE, `smooth` section mentions `fp_weapon`, `px_size`, `1/32 m`; materials topic text; CHANGELOG line | literal strings | if the metre / style options move to art_solid or a shared schema, the description regex and the `TOOLS.find(art_model)` lookups follow the tool that owns them |
| test/limits.test.js (limits golden) | 260-entry corpus (`test/fixtures/limits-corpus.js`) byte-equal to `limits-golden-0.9.json` except 3 INTENDED melee keys | 260 entries | corpus calls 2D, audio, fx and 3D damage / glTF; a kernel move changes 3D digests: list them in INTENDED with a CHANGELOG reason, or move the 3D entries out of this corpus |
| test/damage.test.js, test/materials.test.js (pixel / export goldens) | plain exports byte-identical to `damage-golden-0.8.json` / `golden-0.7.json` | digests of pixel-style corpus models | pixel kit should keep bytes (pixel kit stays); smooth-style entries will differ once on the kernel |
| test/e0-preview.test.js 'golden safety' | previews byte-identical to pre-E0 when nothing is behind the camera / no fog | in-test comparison | survives if the software rasterizer stays; place parts of the file park |
| test/k1-imports.test.js | every src module imports alone | one process per module | none; shrinks with removals |
| test/x4-bundle.test.js, test/int3-preview-lazy.test.js | bundle minified; stage code out of the headless bundle | | parked / R5; no split impact |

## Entanglements

Test files that mix kept (keep / core) and removed or parked subjects; each must be split before its removed half can go:

- test/style.test.js (1414): smooth style kernel + hull / engine / truss / stairs (R4 / pixel) + help and description text guards.
- test/critique3d.test.js (1398): geometry critique checks + hull / revolve fixtures + project-style hooks (`src/asset/critique/hooks`) that read shipkit style.
- test/projectstyle.test.js (881): style roles + `src/shipkit` (R4) + style critique.
- test/q1.test.js (693): sockets (export, core) + walk_check, room (R7) + engine / hull (R4) + `packages/three/src/sockets`.
- test/melee.test.js (468), test/fixes-v1b.test.js (189): 2D melee clips / skin2d keep + `src/meleekit` model templates and livery (R4).
- test/modelrig.test.js (354): rig clips, sockets (core) + fp templates (R4 / R9).
- test/loft2.test.js (315), test/rounded3d.test.js (301), test/bevel.test.js (281), test/unknown-options.test.js (81): kernel builders with one or two hull / canopy / wing_panel / turret cases (R4).
- test/rl1-look.test.js, test/x9-light.test.js, test/y4-light.test.js, test/x13-glass.test.js, packages/three/test/stage.test.js, packages/three/test/postfx.test.js: neutral studio, key light, shadow (core look) + showroom / bay / hangar / sets / glare (R5).
- test/int6-merge, int7-x7x8, int8-x11, x4-scene, x10-replies, x11-set-font, x5-form-surface, x7-leftovers, x3-round2, x2-tester-bugs, x1-tester-bugs: surface / form / marks / photocompare (core) + cloth, set fixtures, stage presets, look match (R5) and build_hull (R2).
- test/e0-preview.test.js: rasterizer near-plane clip and golden safety (look) + place shots / fog (park). test/f1-review.test.js, test/f2.test.js: uv (core) + places (park) + archetype help (R4). test/k1-limits.test.js: registry / offsetloop (kernel) + arch (park) + build_hull (R2).
- test/ds1-sheet, w3c-stamps, w3d-volume, z1-trim, int4-sheet-form, y2-refs, y6-refs, t2-trace, v3d-review: reference / stamps / decals / prism clip / wearform (core) + build_layers, bp_shape volumes (R3), first mass (R2), refseg auto separation (R6).
- test/tokens.test.js, test/k2-help.test.js: help guards (keep) + ship template and design / dressing / ship-kits assertions (R4 / R7).
- test/v3d-compare.test.js (core) builds its subject with build_hull (R2): swap the fixture to a kept builder.
- test/int4-sheet-form.test.js (core) imports `src/preview3/lookmatch` (R5) for camera helpers.
- test/fp.test.js (keep) imports `src/modelrig` (3D rig); test/z2-hud.test.js (keep) renders a weapon model in the HUD guide (U6): both touch R9 boundaries; confirm the exported-weapon path they use survives.
- test/scene.test.js (park) imports `packages/three/src/loader` (core); harmless direction.

Shared helpers used across verdict groups: `src/preview3/service` (34 test files: core look + R5 + park), `src/model/formcam` (core reference, also used by R5 tests), `src/modelops` / `src/model3d` / `src/csg` (every group), `src/docs` (guards + area tests asserting help text: arch, archetype, b1-arch, e5-dressing, f2, ground, place, plants, shipparts, ships3d, style, k2-help, tokens), `test/fixtures/z2-trooper.js` (R1 only).

Help-side entanglement: `src/docs.js` imports `./model3d.js` (PART_DOCS), `./assemblies.js` (ASSEMBLY_DOCS, R4), `./kitrooms.js` (side-effect import, R7 rooms), and the six section constants above; removing those modules breaks `src/docs.js` loading, which breaks every help guard. Remove the text import first, the module second.

## Reusable for the core

Tests are the reusable material here, as acceptance checks for each layer:

- kernel: test/meshproc.test.js (boolean, remesh, decimate, cluster LOD on `src/meshfixtures`), test/y1-bodies, y5-form-join, y5-housing-seat, y5-limb (joined solids closed and wound), test/normals, test/path2d, test/rounded3d (watertight profiles), test/model3d (closed, outward, UVs, glb validity). Limit: all assert on the current part-based mesh, not a region-tagged document.
- sculpt (facet control): test/fm1-form, fm2-form, y3-replies, fm1-edit.
- detail: test/bevel, test/y7-edge, test/surface3d (greebles).
- surface: test/uvunwrap (`test/fixtures/uv-corpus.js`), test/materials, test/fm2-text, test/z1-decalwrap, test/y7-marks, grime tests x9 / x12 / y7 / x13-wear (calibrated amounts, R8 frozen).
- rig: test/skin3d, rig half of test/modelrig.
- reference / compare: test/fm1-camera, y3-cuefit, y3-fitview, y3-trace, x8-camera-trace, v3d-compare, critique3d geometry checks; refs half of y2-refs.
- look: test/preview3, preview3-browser, y4-black, packages/three views / studio / lighting / state / gtao-noise / sun.
- export: test/damage export half (parked), packages/three sockets and loader, `src/gltfvalidate` / `src/gltfcheck` used by about 20 tests.
- Help: `topicParts` / `helpText` section machinery in src/docs.js and the `estimateTokens` index are general and can serve the new tools' topics unchanged.

## Duplicates

- Two compare paths in tests: `src/model/compare2` (t2-trace, v3d-compare, x1, x10) and `src/preview3/photocompare` (x3-round2, x5-form-surface); plus critique3d geometry checks.
- Fitted cameras tested three times: fm1-camera, y3-fitview, int4-look-fit (R5 copy).
- Hull / volume builders tested in parallel: build_hull (blueprint-hull, blueprint-v3c, t2-hull, v3d-hull-detail), hull v2 (hull2, ships3d), bp_shape volumes (w3d-volume, t2-layers), form masses (fm1 / fm2), joined bodies (y1 / y5).
- Decal paths: `src/model/bpdecal` (w3c-stamps, w3d-volume, x4-scene, x11), `src/model/formdecal` (fm2-text), `src/model/decalwrap` (z1-decalwrap), `src/fx/decals` (2D, keep).
- Help text duplicated: `ROUTE_3D` route vs `skills.js` ship-model / ships-structures / fp-weapon recipes vs README feature tour vs llms.txt feature guides; four places to edit for every route change.
- Two first-person paths: art_fp (2D, keep) and art_model templates / hold / figure arms (R1 / R9), each with tests.

## Notes for the plan

- The architecture does not say what happens to `art_asset critique` geometry checks (`src/asset/critique/`), the largest single 3D test (1,398 lines). This map assumes they become compare-layer checks; the plan should state it.
- Damage is "kept, parked": its golden test will break on the kernel move with nobody working on it. Decide whether parked tests may be regenerated or are skipped while parked (rule 8 covers only dropped areas).
- The tool-list-size equality guard works against "off the help route immediately": every description trim changes the number. The step "take removed areas off the help route" must include `npm run tools:size -- --write` and `npm run docs:llms` in the same change.
- `art_help` topic `places` and the parked 3d sections: parked means "off the help route" but llms.test requires every TOPICS key in INSTRUCTIONS and README; parking therefore means removing the key from TOPICS (keeping the text in its module), not hiding it.
- Owner memory says subagents run only the tests for what they changed; the split files above make "the tests for what I changed" ambiguous until they are split.
- `bench3d.test.js` (1,076 lines) exercises the benchmark harness through art_model; the new tool names will need its wrapper template (`scripts/bench3d/wrapper.template.mjs`) updated. Not read in detail.
- No R covers `fx3d` / `t2-fx` HUD-binding tests; treated as parked effects.

## Not covered

None by file; `test/bench3d.test.js`, `test/critique3d.test.js` and `test/style.test.js` were classified from their headers, imports and actions, not read in full.
