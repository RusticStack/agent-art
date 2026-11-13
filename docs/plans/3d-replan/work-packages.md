# Work packages

Part of the 3D toolset replan. Written 2026-11-13, revised the same day after the technology research and trials (`technology.md`). This is the ordered list of packages the orchestrator hands to subagents after the owner writes "launch". Each package is one agent in its own worktree, small enough to finish inside one context, with a proof the orchestrator opens. How packages are run is in `orchestration.md`.

Reading a row: "Done when" is what must be shown. "Read" is the plan sections and survey the agent is pointed at. Targets are named by their neutral labels from `targets.md`.

Branches (`repo-decisions.md` W1): `next/3d` is tagged as an archive and never merged. The integration branch `next/core3d` is cut from `main` (the released 1.0.1). Packages branch from it as `wp/<id>-<slug>`.

Standing rule for every package (owner, 2026-11-13): the target comes first. A package may add a library, native code or a model file when that is what reaches the proof, as long as our own install brings it; it says so in its report and adds the piece to `THIRD-PARTY.md`. No package may make the product depend on an application the user has to install. A package never writes an algorithm that a library in `technology.md` already provides, and writes our own where none does (`technology.md` section 5a).

## Phase 0: foundations and trials

Nothing here changes what the released tools do. The trials (P0.7 to P0.9) decide open choices with pictures and measurements; the orchestrator opens every picture before a choice is written down.

Added on 2026-11-13 after the orchestrator's own review of the plan (`README.md` section 8): the first plan showed nothing beside a real target before phase 2, and nothing of a human before phase 7. Packages P0.11 to P0.15 put a first picture beside a target for each of the plan's three riskiest claims (the agent can trace a reference; the two libraries reach the weapon's look; a smooth form reduced to facets reaches the hull's and the face's look) before the core is built on them. They are slices written directly on the libraries, small and disposable. What they teach goes into the phase 1 to 3 and phase 7 briefs.

| Id | Package | Done when | Read |
|---|---|---|---|
| P0.1 | Orchestrator, by hand: archive tag; `next/core3d` cut from `main`; this plan folder committed there; git-ignored `evidence/` folder | done 2026-11-13 except the `evidence/` line in `.gitignore`, added at launch | `repo-decisions.md` W1, W7 |
| P0.2 | `base` zone and the import-boundary test: `src/base/` with what both sides need (pixel buffer and compositing, raster fill and stroke, image reading and writing, colour, fonts, document store and undo, compact replies), a re-export at each old path, contract tests; storage behind an interface that never assumes a local path | 2D and legacy tests covering moved files pass unchanged; contract tests exist; boundary report | `architecture.md` section 9; W2 |
| P0.3 | TypeScript set-up: `src/core3d/` and `src/tools3d/` as strict TypeScript with erasable syntax only, `src/base/` as JavaScript with checked JSDoc types; one check command (`bun check`) and one format command (`bun fmt`) scoped to the new folders and their tests; the publish step that compiles the 3D folders and bundles the server into one file; a start-up test of the server and one 3D test file run under Node and under Bun; a verdict on adding a separate linter | a mistyped file fails the check; the sources run unbuilt under both runtimes; a packed package installs and starts on Node with no TypeScript file in it, with start time before and after | W4, W14; `technology.md` section 3.5 |
| P0.10 | Standalone executable proof (after P0.5 and P0.7 have something to pack): the server with both kernels as one executable per platform, built from a build-only entry file; the picture and model runtime and the browser found beside it or fetched by `agent-art setup 3d`; started from a folder with no project files; built for Windows, macOS and Linux, run on what this machine can run | a table: what packs inside, what sits beside, size and start time per platform, what could not be run here; a recommendation on whether the executable becomes the main way to install | W14; `technology.md` section 3.5 |
| P0.4 | Tool profiles, per-profile size guard, one-place tool registration; the 3D profile's own dependency set and `agent-art setup 3d`; `THIRD-PARTY.md` | default profile lists exactly what 1.0.1 lists; the 2D install is unchanged; enabling 3D installs the kernel libraries | W5; `technology.md` sections 6, 7 |
| P0.5 | Kernel layer proof on the two tested libraries: an exact part (drawn section, extrude, 40 cuts, chamfer by query) whose faces keep the name of the operation that made them through later operations and through meshing into the mesh kernel; a chamfer request that is too large answered with the edges and the largest value that works; a faceted skin with a hard cut, regions intact | the three cases as tests; a short note on how face names are kept (the library's own history where exposed, geometry match where not) | `technology.md` section 3; `architecture.md` section 4 |
| P0.6 | From the archive into `base`: image codecs, vector fonts, the rasterizer functions that references and decals need. Separately the HUD tool as a 2D package if it comes across without 3D code | contract tests; HUD tests green or a note why it stays on the archive | W10; `domains.md`, `src-root-g-z.md` |
| P0.7 | Reference models trial, run inside the MCP through the Node model runtime, on all ten targets and the multi-view originals (outputs only in the private folder): cut-out and part masks with the large promptable models and a matting model (following an outline between the agent's points is P0.12, not here); camera, depth and normals from a geometry model; a 3D scaffold from one picture; flat views drawn by an image model, checked against subjects where real views exist; which of these run on this machine (graphics card or processor) and which have no usable export yet; licences read | a sheet per target that the orchestrator opens and the owner sees; a table model by model: runs here or not, time and memory on the processor alone and with the graphics card, licence, verdict by eye; a recommendation and the interface | `technology.md` section 4; `research/vision-assists.md` |
| P0.8 | Finishing operations, proof that our own versions are good enough: occlusion and curvature bake by ray casting; shrink-fit of a shell onto a body; weight transfer between two meshes; automatic weights by heat spread on a rigged test body | each output rendered and opened; bends of the weighted body at elbow, knee and shoulder shown; what is weak is listed for the packages that finish each job (P4.1, P5.2, P7.7) | `technology.md` section 5a; `research/rigging-animation.md`, `research/texturing.md` |
| P0.9 | Human source data inspection: fetch the open CC0 human data (base mesh, shape targets, poses, rig files; data only, never the program or its interface) and the CC0 rigged characters, each into its own folder outside the repository; record every file's licence; report topology (face, eye and mouth loops, hands with fingers), counts, UVs, rig, how male and female are expressed; render each | renders opened by the orchestrator; a recommendation for the source of our two bases and for the skeleton naming; the licence record. Nothing fetched here is shipped | `human-system.md`; `research/human-base.md` |

| P0.11 | Studio sheet, first form: a mesh in, one sheet out. Fixed camera and lights, the model turns, clay only, the model fills the frame, a chosen angle can be set beside a reference crop. Drawn with the renderer library in a headless browser (the route `technology.md` names for the look service). One command that every other trial calls, so that all phase 0 pictures are lit the same way | a test solid at 8 angles with identical light; white, grey and near-black solids neither clipped nor crushed; a model beside a reference crop on one sheet; the command documented in the handover. P1.5 completes it (marks, close-ups, textured mode) | `architecture.md` section 4; `targets.md` J1, J3 |
| P0.12 | Tracing trial on the compact weapon's side view and on one target that exists only as a perspective picture: crops with a grid and numbered marks; the agent states rough points and which contour it means; the tool follows that contour in the picture, fits straight lines and arcs, shows numbered candidates where contours are nested, and draws the result over the picture. The agent traces five parts with it: a stretch of the silhouette against the patterned backdrop, the foregrip opening with its rim, a small control, a cable, a label. The orchestrator then runs the same five on the weakest model | per part: the overlay, opened by the orchestrator at eight times zoom; distance to the chosen edge; calls used; the same for the weak model. A recommended call shape for P1.6. If the weak model cannot do it, the handover says what would have to change | `technology.md` sections 3.6 and 4; `architecture.md` section 2 point 9 |
| P0.13 | Weapon slice (after P0.11 and P0.12): the compact weapon's foregrip section (the block with its through-opening and rim, the fasteners beside it, the rail above it) written directly on the CAD library from the outlines P0.12 traced, depth taken from the other source views, small chamfers last; shown on the studio sheet from the source view's angle beside the source crop, and from the other rotations | the orchestrator opens the sheet and lists every difference; the handover lists what was awkward or impossible to say directly to the library, as requirements for phase 2 | `targets.md` sections 1 to 3; `technology.md` section 3.2 |
| P0.14 | Hull slice (after P0.11): the white fighter's nose and one wing root as bare geometry, by at least two routes: a smooth form from sections reduced to a facet budget with feature edges locked; facets stated directly as planes. Each on the studio sheet from the picture's angle beside the picture | the orchestrator chooses the route by eye, or rejects both; the handover states what facet control the phase 3 packages must offer | `targets.md` S4, S5, T1; `technology.md` section 5 |
| P0.15 | Head slice (after P0.9 and P0.14): the head and one hand of the base source P0.9 recommends, brought to the faceted look by the route P0.14 chose, beside the close-ups of the marksman picture | the orchestrator and the owner see it; the handover says whether that route carries the human bases (P7.1) or what else they need | `human-system.md`; `targets.md` section on humans |

Order. At launch, in parallel (different folders): P0.2, P0.4, P0.5, P0.7, P0.9, P0.11, P0.12. After P0.2: P0.3 and P0.6. After P0.11: P0.8 and P0.14. After P0.11 and P0.12: P0.13. After P0.5 and P0.7: P0.10. After P0.9 and P0.14: P0.15. P0.9 renders with the studio sheet if it is merged by then, and with any plain render if not.

The packages that write new 3D code write TypeScript from the start, since Node runs it unbuilt; P0.3 adds the check afterwards and fixes what it flags. Slice code (P0.13 to P0.15) is committed beside the handover note, in `handover/<id>/`, as a record and does not enter `src/`. The studio sheet (P0.11) and the tracing code (P0.12) are written as the first form of their services in `src/core3d/`.

Gate of phase 0. The orchestrator opens the three slices beside their pictures before the briefs that build on them are written: P1.6 waits for P0.12, P1.5 for P0.11, the phase 2 briefs for P0.13, the phase 3 briefs for P0.14, P7.1 for P0.15. Core packages that depend on none of them (P1.1 to P1.4) start as soon as P0.2, P0.3 and P0.5 are merged. If a slice is not on the way to its picture, the route is changed in `architecture.md` first, and the owner is told what changed and why.

## Phase 1: the core

Sequential where marked. Everything later stands on this.

| Id | Package | Done when | Read |
|---|---|---|---|
| P1.1 | Asset document: recipe of operations with ids; solids with a kind (exact, skin) and three stages (form, features, finish); named results; rebuild with per-step cache; undo; store; parts of a whole; joints as data; parts ledger as data | create, patch by operation id, rebuild, undo, store, re-read; unit tests | `architecture.md` section 3 |
| P1.2 | Kernel, exact side: the interface over the CAD library; drawing a section (lines, arcs, offsets, mirrored half), extrude, revolve, loft, sweep, cut, join, shell; face and edge names and queries; errors translated | P0.5's first two cases through the interface; every error names place and fix | `architecture.md` section 4; `research/solid-kernels.md` section 4 |
| P1.3 | Kernel, mesh side: the interface over the mesh library; exact parts meshed in with regions; boolean, hull, distance-field solids; validity (closed, self-intersection, floating piece); mirror; stable ids on a frozen mesh | regions survive every operation in property tests; validity report on known-bad meshes | same; M1, M12, M20 |
| P1.4 | Relations and placement: seated in, flush with, centred on, proud of, same size as, along an edge; symmetry by default; one axis convention and view names in every reply | a part placed by relation stays placed when its parent's size is patched | `architecture.md` section 2 points 5, 6 |
| P1.5 | Look service, completed from P0.11: the neutral studio (camera and lights fixed, model turns, key direction settable), model fills the frame, one sheet per call, close-up by region, clay and textured modes, numbered marks on parts, landmarks and edges | sheet of a test solid at 8 angles with identical light; white, grey and near-black solids neither clipped nor crushed; a 3 mm feature readable in a close-up; marks legible | M5, M6; `targets.md` J1, J3, J4; `technology.md` section 5 point 2 |
| P1.6 | Reference service, part 1, in the call shape P0.12 proved: reference sets on the document; crops with marks and a grid; the agent's tracing (rough points and a chosen contour, the tool follows the contour and fits lines and arcs); scale from one known length; drawn sheets as references; the parts ledger filled from traced regions | on the compact weapon's views: every outline accepted by the orchestrator on the overlay at eight times zoom and within 2 px of the edge it follows; every visible part a ledger entry | `architecture.md` section 4; `backlog.md` A1 to A7, A12 |
| P1.7 | Reference service, part 2: the models chosen in P0.7 behind one interface, run inside the MCP: masks as proposals over the picture, camera of a perspective picture, scaffold, drawn flat views; who made each outline recorded | the single-picture targets get a camera and part proposals the orchestrator accepts or corrects in a few calls | `technology.md` section 4 |
| P1.8 | Compare service: per reference view, silhouette and the ledger part by part in metres; change since last run; reference beside and over the model on the look sheet | a deliberately wrong test model gets each wrong part named with position and size error | `backlog.md` A8; `targets.md` J2 |
| P1.9 | Fit solver: adjusts chosen recipe numbers to the traced outlines of all views at once; reports each value changed; never adds or removes structure | a block-out with wrong proportions pulled onto three traced views; residual per view before and after | `technology.md` section 5 point 4 |
| P1.10 | Tool shells and reply shape: `art_ref`, `art_solid`, `art_look`, `art_export3d` with shared verbs; replies lead with the most important fact; help page and one worked example per tool, each built and looked at by a test; export to glTF checked by the validator | see proof | `architecture.md` sections 2, 5 |

Proof of phase 1 (orchestrator, by hand through the tool bridge): references, tracing and ledger for the compact weapon; a block-out fitted by the solver; a compare sheet from every reference view. Judged for usability and for whether the references are finally true to the pictures.

## Phase 2: hard-surface and detail

| Id | Package | Done when | Read |
|---|---|---|---|
| P2.1 | Forms: a body from sections that change along its length (loft), frame bars from a drawn section along a path (sweep) that flow into grips and mounts, stacked and stepped housings | the stock frame and stacked receiver of the compact weapon as connected volumes | `targets.md` S1 to S3, S6 |
| P2.2 | Features on any face along its normal: pocket, step, slot, through-opening, boss, recessed panel with walls and floor, raised plate with a gap, framed opening; each its own region | every kind on a flat, a raked and a curved face, closed | `targets.md` D1, D3 |
| P2.3 | Rows and patterns along an edge or path (ribs, slots, louvres, bolt circle, rail teeth, lightening holes); copy detail to mirrored and similar regions; a grid of small controls; many features per call | a rail, a ribbed grip, a vent, a control panel, each one operation | `targets.md` D2, D4, D6 |
| P2.4 | Finish: chamfer and fillet by named edge or query as the last stage; sizes checked first; default small chamfer on all outer edges with exceptions by name | the receiver with its even small chamfers; a too-large request answered usefully | `technology.md` section 3.2 |
| P2.5 | Cables and hoses between named points; glass pane in a frame | on the weapon proof | `targets.md` S7, S8 |

Proof of phase 2: the compact weapon's geometry, both sides, judged from every rotation against every source view, clay mode, ledger complete. Then the green machine gun's geometry as proof it was not fitted to one asset.

## Phase 3: skins and facets

| Id | Package | Done when | Read |
|---|---|---|---|
| P3.1 | Skins: from sections, from blended volumes (distance field), from sculpt operations on a mesh (move, inflate, flatten, crease, pinch, smooth by region, landmark or stroke); symmetry; proportion handles; fitted to silhouettes by the solver; a hull as several bodies from straight-sided sections, each checked by outline overlay on top, side and front views, joined by union | a pod, a nose cone, a seat cushion, each against two silhouettes | `targets.md` S4 |
| P3.2 | Faceting from seeds (replaces reduction to a budget; `status.md` Findings P0.14, trial code `handover/P0.14/route-e.ts`): facet size per solid or region and an unevenness; creases and region borders kept; each patch one flat facet (its triangles in one plane); closed and valid by construction at every size, no angle under 12 degrees, also along creases; hand-stated facets or drawn lines as an override for a named place; tone per facet; behind the `method` field of the mesh kernel's facet call | the forward hull of the white fighter as several bodies, faceted at three sizes, each closed and valid, lit by a key light, beside the picture from a camera fitted to the picture's silhouette; the pod close-up | `targets.md` S5, T1 |
| P3.3 | Features on a skin (the phase 2 features cut into it in the mesh kernel), canopy glass in a frame on a curved hull, exact parts seated into a skin | recessed panels, vents and a canopy on the hull | `targets.md` D1, S8 |
| P3.4 | Fixed-topology mode: freeze, then sculpt and morph without changing connectivity | morphs survive edits; ids stable | `human-system.md` |

Proof of phase 3: the white fighter's geometry, every rotation against every source view.

## Phase 4: surface

| Id | Package | Done when | Read |
|---|---|---|---|
| P4.1 | UVs (unwrap with chart borders on hard edges), baked maps (region id, occlusion, curvature, position), the texture layer stack on `base` compositing with masks, addressed by region and landmark | paint and stamp a layer on a named region; masks from baked maps; flatten on export | `targets.md` T7; `research/texturing.md` |
| P4.2 | Colour blocking by region and drawn panel outline; stripes along an edge; materials including glass and emissive (with the format's extensions); screens with content; the reference picture projected as a guide layer and sampled for a palette per region | the fighter's and the weapon's colour layout | `targets.md` T2, T6; `technology.md` section 5 point 9 |
| P4.3 | One decal path: lettering, numbers, labels, warning marks, hazard stripes, stencils; sharp vector text at small sizes; wrap over edges and curves | the cockpit's and weapon's markings | `targets.md` T3 |
| P4.4 | Wear and patterns as layers from the baked masks: soft smudges, edge scuffs, dust in recesses, kept subtle; camouflage and fabric patterns | the white hull's smudges; a camouflage sleeve | `targets.md` T4, T5 |

Proof of phase 4: the compact weapon and the white fighter, textured, each beside its target picture with the studio key turned to the picture's light.

## Phase 5: rig for hard surfaces

| Id | Package | Done when | Read |
|---|---|---|---|
| P5.1 | `art_rig3d`: mechanical joints (hinge, slide, rotate, limits) between solids; one control driving several parts; sockets; clips baked to plain keyframes; export | magazine out and in, stock fold, canopy open, gear down, each a clip in the export | `targets.md` M1, M3; `research/rigging-animation.md` section 6 |
| P5.2 | Skinning operations finished from the P0.8 proofs: automatic weights, weight transfer, smoothing, weight edit by region; posing solvers for hand and foot targets | a rigged test body bends cleanly; a sleeve follows an arm | `technology.md` section 5a |

Proof: the weapon and the fighter with their moving parts.

## Phase 6: interiors and structures

Moved up by the orchestrator's decision of 2026-11-13 (the owner left it open and named large facilities with interiors as a goal): a building is hard-surface work at a larger scale, so it belongs directly after the hard-surface line, not with trees and rocks.

| Id | Package | Done when | Read |
|---|---|---|---|
| P6.1 | The cockpit target, built as part of its craft with phases 1 to 5. Gaps found become packages here | the cockpit judged against its picture | `targets.md` |
| P6.2 | `art_structure`, part 1: modules on a grid (wall, floor, ceiling, column, beam, door and window frames), rooms from a drawn plan, storeys, openings; each module an asset, the set a kit | a hall with a mezzanine from a plan; kit exported | `architecture.md` section 5; `targets.md` section on structures |
| P6.3 | `art_structure`, part 2: runs along a path (stairs, ramps, railings, pipe and cable runs with bends and brackets, catwalks), large cantilevered masses with panel seams, signage and hazard marking through the decal path | a stair with railing, a ceiling pipe run, a framed gate, a slab-like building mass with seams | same |

Proof of phase 6: the cockpit; one interior hall and one exterior of a large facility from the owner's structure pictures, in the target look, judged from several angles.

## Phase 7: the human (can start once P3.4, P4.1, P5.2 and P0.9 are done, in parallel with phase 6)

Our two bases are made once by us, shaped from open source data into the target look, and only they ship: not the open project, its variants or its interface (`human-system.md`).

| Id | Package | Done when | Read |
|---|---|---|---|
| P7.1 | The two base bodies (male, female) from the data chosen in P0.9: true proportions and size, one continuous volume, shared topology; brought to the target's faceted look with deliberate edge flow on face and hands (our facet control and sculpt operations) | orchestrator and owner accept both from every side; face and hand close-ups beside the marksman picture | `human-system.md` |
| P7.2 | Freeze topology; regions and landmarks named; UVs; a small set of our own morphs on this topology (build, a few face shapes), not the source project's catalogue | morph tests; ids stable | same |
| P7.3 | Skeleton with standard names, weights (our automatic weights, then corrected by region), test poses, grip poses, expressions; a starter set of clips retargeted onto it from the open library | arms up, squat, fist, hand on a grip, prone, a walk clip, without broken facets | same; M19 |
| P7.4 | Default texture, skin-tone parameter, detail layers (wrinkles, scars and the like) | three skin tones and a scar from one value and one layer each | same |
| P7.5 | `art_human`: a new human from a base in one call; body and face variation by morphs; expression | two distinct people per base | same |
| P7.6 | `art_hair`: hair as its own 3D faceted mesh assets (cap, clumps, strands as solid shapes), fitted to the scalp, bound to the head | three styles on both bases, matching the look of the pictures | same |
| P7.7 | `art_wear`: cloth as shells shrink-fitted to body regions with weights transferred; rigid pieces on bones built with the hard-surface tools; layer order; hide mask; fit check | the marksman's outfit; then an armoured soldier with helmet | same; `targets.md` H3, H4 |

Proof of phase 7: the prone marksman as assets (human, hood, jacket, gloves, plates, helmet) posed with the long rifle; the armoured soldier.

## Phase 8: the remaining vehicles

The landed transport (large hull, door, stairs, gear, glazing with a pilot inside) and the bomber. No new tool expected; gaps become packages.

## Phase 9: nature and effect assets

`art_nature` (trees with faceted canopies, shrubs, grass tufts, rocks, ground tiles) and `art_fx3d` (flash, smoke puff, flame, beam, debris) on the core, judged against the pictures that contain them.

## Phase 10: the round, then skills, then release

Order set by the owner: the targets are reached with the tools first; skills come after, so that weaker models reach the same fidelity.

| Id | Package | Done when |
|---|---|---|
| P10.1 | Rebuild the MCP from `next/core3d`; the owner restarts; round six: testers on the strongest model rebuild the targets from the references with the tools alone | the owner's judgement; the aim is that the first round reaches the targets |
| P10.2 | Skills, one per tool, and the `art-startup` skill; weak-model trials on the same final asset; a weak model that fails with a skill is rerun on the strong model for feedback on the skill | a weak model following the skills reaches an acceptable asset |
| P10.3 | Web UI views for references, ledgers, compare sheets and turntables | the owner can watch a build |
| P10.4 | Legacy help points smooth-style work to the new tools (W12); README and llms for the 3D profile | guards green |
| P10.5 | Merge to `main` behind the 3D profile when the owner says | released line stays green |

Merging `next/core3d` into `main` does not wait for phase 10: it can happen at any phase gate the owner chooses (W8).

## What is deliberately not in this list

Fixes to anything `README.md` marks dropped or parked; the old place builder; planets; audio; game-side helpers; the showcase (`future/showcase.md`; its own project after this plan); a hosted service (`future/remote-service.md`; after the showcase).
