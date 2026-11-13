# Migration map

Part of the 3D toolset replan. Consolidated 2026-11-13 by the orchestrator from seven read-only code surveys of branch `next/3d` at `ae67d2d`. The surveys are the file-by-file record of that branch; this file is the index, the totals, the decisions the surveys forced, and what is ported when. Read `repo-decisions.md` first: the new line starts from `main`, and `next/3d` is an archive to port from, so the surveys are a catalogue of what to bring in, not a list of what to cut out. Then read the survey for the area a package touches.

## 1. The surveys (one row per file inside each)

| Survey file (`migration/`) | Area | Files |
|---|---|---|
| `model-a-f.md` | `src/model/` a to f: build pipeline, mesh, blueprint, bodies' features, decals, compare, design sheets, figure, form | 59 |
| `model-g-z.md` | `src/model/` g to z: housing, limb, join, hull skin, offsets, placement, clip, sculpt, seat, style, registry, refs, trace, wear | 51 |
| `src-root-a-f.md` | `src/*.js` a to f: engine, document and layers, 2D, bake, csg, figure ops, first-person, form and blueprint ops, damage | 49 |
| `src-root-g-z.md` | `src/*.js` g to z: tool schemas, model ops, ship and kit code, materials, glTF, skeleton and skin, UV, re-mesh, references, weapons | 90 |
| `domains.md` | `src/archetype`, `scene`, `arch`, `place`, `ground`, `plants`, `fx`, `fx3d`, `space`, `asset`, `hud`, `audio` | 162 |
| `preview-runtime-web.md` | `src/preview3`, `packages/three/src`, `web/preview`, 3D parts of `web/src` | 60 + groups |
| `tests-help.md` | `test/`, `packages/three/test/`, help sources, skills, README, llms files, guard tests | 198 + 19 |

Each survey has: Summary, Files table (verdict per file), Entanglements, Reusable for the core, Duplicates, Notes for the plan. `src-root-g-z.md` also lists every `art_model` action and every handler in `src/modelops.js` with a verdict. `tests-help.md` lists the seven places that make up "the help route".

One known gap: in `model-a-f.md` the search for importers inside `packages/` did not finish for 57 files. Check `rg "<module>" packages` before removing any of them.

## 2. Totals (source files, tests excluded)

| Verdict | Files | Lines (about) | Meaning |
|---|---|---|---|
| keep | 95 | 32,000 | 2D, audio, infrastructure, pixel-style kit: untouched |
| core | 120 | 27,300 | starting material for the shared core |
| tool | 22 | 4,200 | thin tool layers that stay with a tool |
| split | 38 | 17,800 | part stays, part goes; the survey names the functions |
| park | 108 | 26,300 | frozen, off the help route, not edited |
| remove | 84 | 20,000 | dropped by R1 to R9 |
| unsure | 4 | 1,900 | settled in section 3 |

Tests: 36 keep, 51 core, 39 split, 32 park, 39 remove. Help: of the 40 sections of the 3D topic, 13 removed, 10 parked, 11 split.

## 3. Decisions the surveys forced

These settle every "unsure" and every gap a survey raised. They are part of the design; `architecture.md` is updated to match.

Read with `repo-decisions.md` W1 and W3 in mind. The new line starts from `main`, so rows that describe how to cut or freeze code inside `next/3d` (M2, M3, M4, M5, M13, M23, and the "tool stays" part of M12) describe a problem that no longer arises. They are kept because they explain why the old line is not continued and what a porting package must not drag along. Rows about what the new code must be (M6, M7, M8, M11, M14 to M22, M24) stand as written. M1 stands in its finding, but its decision is replaced: the kernel is two tested libraries behind our interface, not a mesh type we write (`architecture.md` section 4).

| # | Finding | Decision |
|---|---|---|
| M1 | There is no kernel to move onto. Every builder writes the same triangle `Mesh` (`src/model/mesh.js`), but a region is a loose face prop that booleans, joins and several builders drop; vertices have no stable identity (welded only at export); the form editor has stable face names but no booleans. | The kernel is new work: a mesh type with first-class regions and stable vertex and face ids, and operations that propagate them (boolean first). It is written in a new folder beside the old code. Existing operations are ported onto it one by one, each with its test. |
| M2 | One build pipeline (`buildModel` in `src/model/build.js`, the registry, `modelops.js`) serves the pixel kit, places, HUD runtime and smooth-style assets. The pixel kit's byte-identical output depends on import order and registration side effects of files marked for removal (`hull.js`, `kitship.js`, `kitparts.js`, `structures.js`). | Fork, do not edit. The new core and tools live in new folders (`src/core3d/`, `src/tools3d/`) with their own action routing. `art_model`'s pipeline is frozen: nothing in it is refactored. "Remove" for a legacy file means: delete it only if the pixel kit and the parked areas do not load it; otherwise it stays frozen and only its smooth-style routes and help go. A pixel-output hash test is added before any cut (a package of the first plan; not needed under W1). |
| M3 | The slab-layer code (R3) inside `blueprint.js` is shared with the frozen place builder (18 importers), design sheets and reference tracing. | Slab layers stay as frozen code for places. R3 is carried out by taking slab layers off the help route for assets and not porting them to the core. |
| M4 | 39 test files mix kept and removed subjects; four guard tests assume one tool and an exact tool-list size. | Preparation phase first: split the mixed tests; change the size guard to "at most the number in `test/tool-list-size.json`"; make the README / llms guards work per tool. No area is removed before its tests are split. |
| M5 | Stored presentation (look, set, lights) sits on model definitions and is written into exported files; every look runs through the place-environment render path; preset tables exist as matched copies in `src/preview3` and `packages/three/src`. | The neutral studio is a new, separate render path in the new look service. The old path stays for frozen places. New asset documents never store presentation; old model definitions are not migrated. Matched copies are not touched. |
| M6 | Turntable light today turns with the camera only past 100 degrees. | In the new studio the camera and lights are fixed and the model turns. The key direction is a setting of the studio, in camera space. |
| M7 | Design sheets (`dsheet.js`, `dpaint.js`: the agent draws the target in 2D before building) were missing from the design. They depend on the HUD rasterizer. | Kept, as part of `art_ref`: a drawn sheet is a reference like any picture (for original designs with no picture). The rasterizer functions they use (`coverage`, `strokeLoops`) move to shared 2D code first. |
| M24 | Owner (2026-11-13): 2D and 3D must not be merged; work on the 2D tools must not be able to break the 3D tools. Today 3D code imports 2D tool modules directly (the HUD rasterizer, the canvas document, fonts, first-person helpers), and 2D code imports 3D modules (weapon and melee kits). | Three zones with one-way imports, enforced by a test (`architecture.md` section 9): a small `base` (pixel buffers, layer compositing, raster fill and stroke, image codecs, colour, fonts, the document store), the 2D tools, the 3D core and tools. 2D and 3D each import only `base` and themselves, never each other. Anything both need moves into `base` behind a small interface with its own contract tests; 2D files keep a re-export at the old path so 2D behaviour and pixel goldens do not change. Wherever M7 or another row says "shared 2D code", read `base`. |
| M8 | `shell.js` lifts panels over a body. | Kept as starting material for the detail layer's "raised plate with a gap" feature. |
| M9 | `lightbake.js` bakes lightmaps and probes into exports. | Parked: it decides how an export is lit. Off the help route. |
| M10 | `clodselect.js` is a game-side helper for cluster levels of detail. | Stays where it is, frozen. Cluster level-of-detail export stays in the export service. |
| M11 | `displace.js` has no home. | Sculpt layer (relief on a surface). |
| M12 | `art_asset`: critique checks geometry (open shells, interpenetration, floating pieces, z-fighting, sharp unbevelled edges, palette) and verifies its own fixes; its design / options / vary / dress actions drive generators and dressing. | The geometry checks become kernel validity checks and part of the reply of every build; fix generation is rewritten to patch the recipe. Design, options, vary, dress are removed with R4 / R7. The tool itself stays for the frozen areas until they go. |
| M13 | Scene documents. | Parked with the place builder. |
| M14 | Engine-specific export profiles and texture packing modes. | Kept in the export service: they are export. |
| M15 | The ship livery painter goes with R4. | Replaced by colour blocking in the surface layer (`targets.md` T2): colour by region and by drawn panel outline, stripes along an edge. |
| M16 | `packages/three` is private, yet help tells game developers to import it. | Asset-loading helpers (loader, sockets, clips, materials) are kept. Scene and look helpers are parked. Help stops pointing game developers at parked modules. |
| M17 | R4 as first written named `src/weapon.js`; it is the 2D rig weapon-handling module. `depth.js`, `fpkit.js`, `fpmelee.js` need constants and kits from weapon and melee files. | `src/weapon.js`, `weapon3d.js`, the hold solver, `melee.js`, `meleekit.js` are kept. R4 removes only generator code nothing kept loads: `src/archetype/` (except `sameness.js`, which moves to compare), `shipgen.js`, `layoutgen.js`, and the ship templates' smooth-style routes. |
| M18 | R9: the pixel first-person viewmodels use `weapon3d.js` and the hold code. | Kept. R9 removes only the first-person arms built from a figure (`fp3dops.js`, `figurefp.js`). |
| M19 | `withLocks` (holds hands in place across animation keys) and the pose-from-drawn-sheet solver live in figure files. | Both move to the rig layer before the figure files go. |
| M20 | Internal unit is 1/32 m with a metres wrapper. | The new core works in metres throughout. |
| M21 | Four camera fits, five feature paths, three decal paths, three 2D-offset implementations, four compare paths, three rock builders. | One of each on the core. The surveys' "Duplicates" sections name the files; the port picks the best implementation and the others are not ported. |
| M22 | The web UI has no view for references, compare sheets or turntables. | The UI keeps working through the model file endpoint and thumbnails, which the new tools feed. New views are a late package. |
| M23 | Goldens built through smooth-style builders (limits, damage, materials) will change if those builders change. | They do not change: frozen code is not edited. Goldens of removed subjects are deleted with them; pixel goldens are never re-recorded. |

## 4. What exists that the core can start from

From the surveys' "Reusable for the core" sections (file and function names are in the surveys).

| Core layer | Best starting material | Its limit |
|---|---|---|
| Kernel mesh | `Mesh` class; form editor's named points and polygon faces with stable ids | triangles with loose props; form has no booleans |
| Closed-solid operations | robust boolean (`csg`, `meshbool`), plane-clip trim, join with chamfer and fillet, 2D offsets with edge merging, straight skeleton, solid builders from stacked outlines, sweeps, lathe, offset-shell loft, arc bend | regions lost in booleans; chamfer costly on round bodies |
| Validity | asset critique geometry checks | reads old part definitions |
| Re-mesh and facets | voxel / quad / cleanup re-mesh, decimate, facet guides, distance-field sculpt mesher | sculpt mesher gives one unnamed group |
| Sculpt-like shaping | distance-field sculpt, displacement, loft with sections | wired to the hull builder; no region or landmark addressing |
| Detail | body features (own region per feature), skin detail (only code that cuts into curved skin), housing windows and ribs, raised shell plates | view-axis only; skin detail takes blueprint paths |
| Surface | UV unwrap / bake / check, 2D document and layer engine, decal raster and wrap, vector fonts, badges, calibrated wear, materials and presets | three decal paths; layers not tied to 3D regions; undo per canvas |
| Rig | 3D skeleton, skin weights, transfer, morphs, retarget, clips, sockets, hand locks | no mechanical joints on joined bodies |
| Reference | reference sets, mask hints, regions, fitted cameras, image loading and overlay helpers, design sheets | automatic separation unreliable; helpers sit inside files being split |
| Compare | per-view silhouette and region compare, progress record, silhouette match score | software clay raster only |
| Look | headless browser service, renderer, loader, studio light rig, ambient occlusion | studio entangled with the environment path |
| Export | glTF writer, validation, levels of detail, cluster levels of detail, impostors, engine profiles | fine as is |

## 5. What is ported, and when (replaces the earlier "order of cutting")

Under `repo-decisions.md` W1 nothing is cut out of `next/3d`: the new line starts from `main` and takes from the archive only what a package needs. So there is no splitting of mixed tests, no help-route pruning, no helper surgery and no deletion phase.

| When (phase in `work-packages.md`) | Taken from the archive (see the named survey for files and limits) |
|---|---|
| 0 | Image codecs, vector fonts, rasterizer functions into `base` (`src-root-g-z.md`, `domains.md`). HUD tool as its own 2D package if it comes across clean (`domains.md`). |
| 1 kernel | Mesh class ideas, form editor's named faces, join with chamfer and fillet, 2D offsets with edge merging, straight skeleton, solid builders, plane-clip trim, validity checks from the asset critique (`model-a-f.md`, `model-g-z.md`, `domains.md`). Taken as ideas and as test cases the kernel must pass, not as code: the two libraries do this work (`architecture.md` section 4). Code comes over only for what they lack (named faces through later operations, relations, validity reports). |
| 1 look, reference, compare | Headless browser service, renderer, loader, studio rig, ambient occlusion (`preview-runtime-web.md`); reference sets, mask hints, regions, fitted cameras, image and overlay helpers, design sheets (`model-g-z.md`, `src-root-a-f.md`, `src-root-g-z.md`); per-view compare, progress record, silhouette score (`model-a-f.md`, `domains.md`). |
| 2 hard-surface and detail | Housing, limb, seat, web, body features, raised shell plates, rods (`model-g-z.md`, `model-a-f.md`). |
| 3 sculpt | Distance-field sculpt mesher, displacement, loft with sections, facet guides, skin detail (`model-g-z.md`, `src-root-a-f.md`). |
| 4 surface | Decal raster and wrap, badges and stamps, calibrated wear, material presets added since 1.0.1, UV changes (`model-a-f.md`, `model-g-z.md`, `src-root-g-z.md`). |
| 5 and 7 rig, human | Hand locks, pose-from-sheet solver, skin and weight changes since 1.0.1 (`src-root-a-f.md`, `src-root-g-z.md`). |
| 6 structures | Nothing. `art_structure` is made new on the core; the old place and building code is not a starting point. |
| 9 nature, effects | Tapered limbs and tube graphs for plants, rock meshes, frozen effect meshes (`domains.md`). |
| never | Figures, archetypes, scene critique and dressing, places, buildings, rooms, sets and looks, slab layers, old sculpt-from-outline, blended hull skin, the game-side runtime package, the old plan and evidence files. |

Before porting a piece, the package checks whether `main` already has an older version of the same file (many `src/*.js` files exist on both); the new code goes in the new folders and does not replace the file on `main`.
