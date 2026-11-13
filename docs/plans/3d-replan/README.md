# 3D toolset replan

Written 2026-11-13 while development is paused, and cleaned of superseded text the same day. Nothing in the code has been removed or changed by this document. The owner delegated the keep / drop decisions to the orchestrator ("it's up to you to decide what to keep and what to drop"), so the drops below are decided; the owner can overrule any row. Development starts when the owner writes "launch".

The single most important decision is in `repo-decisions.md`: the new 3D line starts from the released `main` branch, and the unreleased `next/3d` branch (572 commits, where everything dropped below lives) becomes a read-only archive to port from. "Dropped" therefore means "not carried over", and "kept" means "ported onto the new core by the package that needs it".

Reading order: this file, `repo-decisions.md`, `targets.md`, `technology.md`, `architecture.md`, `human-system.md`, `migration-map.md`, `work-packages.md`, `orchestration.md`.

The rule above all others (owner, 2026-11-13): reaching the target pictures comes first. Speed, size, number of dependencies, native code and model files are all accepted when they buy fidelity. Second rule, same day: everything is inside our MCP; the user installs no other application, and jobs no library covers are our own implementation. Once the targets are reached by the tools alone, skills are written so weaker models reach the same.

Files in this folder
- `README.md` (this file): what the toolset is for, what is dropped for a better approach, what stays, what is left of the old backlog, the order of work, the decisions and the owner's answers.
- `status.md`: created at launch; the running state of packages, phases and open items. Once it exists it is read right after this file.
- `technology.md`: what the toolset is built on: the libraries and models per service, what we implement ourselves, what was tested by hand and what it showed, licences.
- `research/`: the eight web-research reports behind `technology.md` (kernels, mesh processing, artist workflow, human bases, agents doing 3D, vision assists, texturing, rigging). Every claim in them is marked read or search-only; they are evidence, not decisions.
- `future/showcase.md`: a note on the showcase the owner wants after this plan: its own project, before the hosted service.
- `future/remote-service.md`: a note on running the toolset as a hosted service, for much later.
- `repo-decisions.md`: the whole-repository decisions (start from `main`, zones, a proven geometry library, types, tool profiles, tests, evidence, release line).
- `migration-map.md` and `migration/`: the file-by-file surveys of `next/3d` (seven files) and their consolidation: what is worth porting, what each piece assumes, when it is ported.
- `work-packages.md`: the ordered packages, phase by phase, each with its proof against a target.
- `orchestration.md`: how the orchestrator cuts, briefs, accepts and judges packages.
- `targets.md`: the ten target pictures read as assets, the capability list they demand (what exists, what is missing), and what using the current tools by hand showed. The plan is derived from it.
- `architecture.md`: the design, written from the seat of the agent that uses the tools: the asset document, the shared core, the tools, the build loop, the rules that stop the old mistakes.
- `human-system.md`: the base human, its sculpting needs, texture layers, hair and wearables.
- `backlog.md`: the issue list of the archived line (packages Y1 to Y7, Z1 to Z3). It is a record, not a work list: section 5 below gives the verdict for each of its rows, and nothing in it is worked on except through a package in `work-packages.md`.

## 1. What the toolset is for

Tools that let an AI agent make 3D assets and animations and export them. Where the export is used is not our concern. The measure of success is an agent producing better assets with these tools than with a general 3D-editor bridge, in the owner's faceted low-poly look with full geometric detail.

What follows from that:
- Everything is judged by one question: does it make an agent better at producing an exportable asset or animation?
- Presentation (sets, backdrops, moods, staged scenes) is only a means to look at an asset. One neutral studio and a turntable are enough.
- Game-side behaviour (how a place is walked, how a HUD is laid over a frame, how a scene is critiqued as a level) is not asset making.

## 2. What went wrong so far

- One tool took everything. `art_model` now has 38 actions and a description of several thousand characters; parts, drawings, forms, figures, places, rooms, sets, looks and comparisons all hang off it. Each package added options beside the last instead of on a shared base.
- Several mesh builders exist side by side and do not share a kernel: kit parts, blueprint layers (slabs), blended hulls, form (points and faces), sculpt-from-outline, joined bodies, limbs, housings, figure masses and shells. A detail made in one cannot be used in another (features cut into a body do not exist for a hull; decals differ per builder).
- Organic shapes were assembled from pieces. Figures are masses, shells and plates stacked together, so they read as mannequins of boxes.
- A large share of the work went into scenes: hangar sets, cloth mats, light fixtures, looks, camera matching of a whole reference photo, place critique. That was the scene, not the model.
- Reference views are read by automatic image separation that fails on real pictures (dark subject on a dark patterned backdrop, shadows, shading), and each failure got another rule.
- Generators and templates (ship and weapon families, archetypes, kits) produce assets the owner has rejected, and the plan was to keep re-expressing them.

## 3. Drops, each with the better approach

"Drop" means: it is not carried from the archive to the new line, and nobody fixes it. All of these exist only on the unreleased branch, so no released feature is lost. Two corrections from the code surveys: R4 does not touch the weapon-handling and melee modules the 2D tools use, nor the ship templates already released in 1.0.1 (they stay in the legacy tool, untouched); R9 does not touch the pixel first-person viewmodels.

| # | Drop | Why | Better approach |
|---|---|---|---|
| R1 | The whole figure toolset: figure blueprint, masses, shells, armour plates on a figure, block and tube hands, carved head and face, figure-built first-person arms (`src/model/figure.js`, `src/figureops.js`, `src/figureface.js`, `src/figurehands.js`, `src/figurefp.js`, `src/fp3dops.js`, the Z2 figure changes). About 1,800 lines plus tests and help. | A body made of separate pieces can never be a continuous human; every fix so far polished a mannequin. | The human system in `human-system.md`: one continuous sculpted body with bones and a layered texture; hair and wearables as separate assets. First-person arms come from the same body (arms and hands of the base human), not from a second builder. |
| R2 | Sculpt-from-outline (`to_form {style:"sculpt"}`) and the "first mass from views" loft (`refs {build}`), and the blended hull skin as the way to make curved volumes. | Three partial answers to one need (a closed, shaped volume that follows reference silhouettes); each is blocky or lumpy and none can be edited further in a uniform way. | Skins in the mesh kernel (`architecture.md` section 4): a closed volume made from sections, blended volumes or sculpt operations by region and landmark, fitted to the reference silhouettes by the solver, then reduced to clean flat facets. Ships' hulls, pods, grips and helmets come from it, and so do the corrections to the human body. |
| R3 | Slab layers as the main way to build weapons and machines (`build_layers` stacks of constant-thickness plates). | It is the cause of "separate thin objects that only touch". | Bodies first: connected volumes made in the exact kernel (drawn sections, extrusions, lofts, sweeps), with detail cut into the body. Layers remain only for genuinely flat things (a plate, a label backing). |
| R4 | Generators and templates as product: ship and weapon families, archetype solver, gunship / fighter / dropship / hauler templates, ship kit, melee templates (`src/archetype/`, `src/shipgen.js`, `src/shipkit.js`, `src/shipwing.js`, `src/gunship.js`, `src/weapon.js` generator side, kit ships). Backlog G1 and G2 ("re-express as presets") go with it. | The owner rejected their output and asked for less time on templates; they are several thousand lines that each new core change has to keep alive. | No generators. The general tools plus worked examples and skills. A finished hand-built asset can be saved as a starting point; that is a library entry, not generator code. |
| R5 | Presentation sets: hangar set, floor insets, wall fixtures, light strips, cloth mats, pool lights, the family of looks beyond a neutral studio, glare and bloom tuning for staged shots, and matching a whole reference photo's scene camera and lighting. | It is the scene, not the model; it consumed three test rounds. | One neutral studio (plain backdrop, soft key and fill, identical light for every turntable angle, a key direction that can be turned to match a reference's light), a turntable, close-ups by region, and the per-view reference compare. A perspective reference keeps a fitted camera, only to compare the model from that angle. |
| R6 | Automatic separation of the subject and its parts from a photograph as the source of truth (the chase after rules for shadows, patterned backdrops, shading splits). | The agent can see the picture; the code cannot, and every rule breaks on the next picture. | The reference service (`architecture.md` section 4), the heaviest part of the toolset: crops with numbered marks and a grid; masks proposed by segmentation and matting models that run inside the MCP, always shown over the picture and corrected by the agent; the agent's own tracing snapped to the nearest strong image edge with the residual in pixels; every traced part entered in the parts ledger. A model's output is a proposal, never the truth. |
| R7 | The place builder as built today: plan-driven layout, buildings as boxes with facades, skyline blocks, crowds of stacked boxes, set dressing, place and scene critique, walk checks, rooms used as cockpits. | Far from the look, large, and it composes scenes, which is not asset making. | Not carried over, no fixes. Buildings and facilities with interiors are made by a new tool on the core, `art_structure` (phase 6), as kits of modules and as whole assets. Trees, shrubs, grass tufts, rocks, ground tiles and effect meshes are standalone assets in phase 9 (`art_nature`, `art_fx3d`; `targets.md` rows E1 to E5). A cockpit is an interior model made with bodies and features, not a room with windows. |
| R8 | Tuning of procedural grime styles, and the heavy end of them. | The targets show only soft smudges and edge scuffs; the heavy styles are unusable. | Wear stays, as subtle paintable texture layers on the surface stack (`targets.md` T4). The calibrated presets are the starting material; no further tuning of the old styles. |
| R9 | 3D first-person composition inside the 3D tools (frame, guide, weapon hand-off into the first-person tool). | It is use of the asset, not making it. | Export the human's arms and the weapon with sockets and grip poses; composition stays in the existing 2D first-person tool, unchanged. |

Not touched by this replan: the 2D side (pixel canvases, layers, palettes, 2D rigs and animation, first-person 2D, effects sprites, HUD, audio, planets). HUD and audio entries of the backlog are parked, not dropped.

## 4. The architecture in short

The full design is `architecture.md`, and what it is built on is `technology.md`. Where this summary and those files differ, they are right.

One shared core
- Kernel: two tested libraries behind one interface. An exact CAD kernel for hard surfaces (drawn sections, extrude, loft, sweep, cut, shell, chamfer and fillet by named edge or query) and a mesh kernel for everything else (booleans that keep region names, blended volumes, slices, ray casts). Every exact part ends as a mesh with its regions.
- Skins and facets: curved volumes are sculpted or blended, meshed fine, then reduced to a facet budget with hard edges locked and a tone per facet. A fixed-topology mode (vertices move, connectivity does not) serves assets that carry morphs, weights and UVs.
- Detail: one feature system (pockets, slots, ribs, panels, plates, openings, rows and patterns) on any face of any body.
- Surface: UVs, baked masks, a layered texture per asset, materials, one decal path, subtle wear.
- Rig: skeleton, weights, morphs, mechanical joints, sockets, clips. Automatic weights, weight transfer, shrink-fit and bakes are our own code.
- References: marked crops, masks proposed by models that run inside the MCP and corrected by the agent, cameras for perspective pictures, a parts ledger per view.
- Fit solver: the agent states the structure; the solver fits the numbers to the traced outlines.
- Look and compare: one neutral studio, turntable, close-ups, numbered marks on every picture; compare per view, part by part from the ledger.
- Export: glTF with skeleton, morphs, textures, sockets, levels of detail, validated.

Tools on the core (each small, each with its own help): `art_ref`, `art_solid`, `art_sculpt`, `art_surface`, `art_rig3d`, `art_structure`, `art_human`, `art_hair`, `art_wear`, `art_look`, `art_export3d`; later `art_nature` and `art_fx3d`.

What this changes in practice: the released `art_model` is left exactly as it is. The new tools sit beside it behind a 3D tool profile with its own tool-list size guard, and their dependencies are installed only when that profile is set up.

## 5. The backlog, row by row

Verdicts for `backlog.md`, the issue list of the archived line. It is kept as a record of what the new tools must not repeat; nobody works through it as a list. "Keep" = still needed under the new plan. "Rework" = needed, but done differently. "Drop" = do not fix. "Park" = not now, not removed.

### Section A: reference views

| Rows | Verdict | Note |
|---|---|---|
| A1 to A5 | Rework (R6) | Do not add more separation rules. Build the reference service; measure it against a hand-made truth on the weapon side view. |
| A6 | Keep | Mirrored-picture check; cheap, and the agent can also state it. |
| A7 | Rework (R6) | Doubt boxes become the crops the agent is asked to trace. |
| A8 | Keep | Compare sheet in the real renderer, turntable beside every reference. Central to judging a model from every side. |
| A9 | Drop (R2) | Replaced by the sculpt core with silhouette constraints. |
| A10, A11 | Keep | Reference outlines and underlays for every builder that survives. |
| A12 | Keep | Parts of a whole (cockpit in its ship, magazine in its weapon). |
| A13 | Keep | Run ship and cockpit references through the new tracing. |

### Section B: connected bodies

| Rows | Verdict | Note |
|---|---|---|
| B1, B2 | Rework (R2) | Tapered, sloped and curved housing segments and drawn bar sections come from the sculpt layer acting on a body, not from more prism options. |
| B3, B4, B5 | Keep | Features along the face normal, chamfered rims, robust crossing features. Core of hard-surface detail. |
| B6 | Keep | Body chamfer cost and failure: a kernel matter, fix it there. |
| B7 | Drop (R2) | Old sculpt-from-outline; replaced. |
| B8, B11 | Keep | Both sides for every symmetric asset; clean junction facets. |
| B9 | Decided (D-8) | Wrapped decals stay out of the both-sides default. |

### Section C: marks, grime, cloth, set, look

| Rows | Verdict | Note |
|---|---|---|
| C1, C2 | Keep | Decal resolution, clipping warning, text along sides, smooth lettering: they are part of the asset's texture. |
| C3 | Drop (R8) | No more grime tuning. |
| C4 | Decided (D-8) | The changed grime test line stands. |
| C5, C6, C8 | Drop (R5) | Cloth, hangar set, floor reflection, glint. |
| C7 | Keep, first | Neutral model-only studio and turntable. |
| C9, C11 | Rework (R5) | With the looks reduced to the neutral studio, the thin margins between looks disappear; keep the edge highlight working in the neutral studio only. |
| C10 | Drop | Renders of looks that are going away. |

### Section D: known limits

| Rows | Verdict | Note |
|---|---|---|
| D1: G1, G2 | Drop (R4) | Generators go; nothing to re-express. |
| D1: H2, H3, H4, H5 | Drop (R2) | Blended hull skin is replaced by the sculpt core. |
| D1: H1 | Rework | Recessed panels, plates with gaps, seams, vents, framed glazing become body features that work on any body, including a sculpted hull. |
| D1: L1, L2, L8 | Drop (R3) | Slab-layer shaping and placement. |
| D1: L3, L4, L5, L6, L7 | Rework | Windows showing inner parts, decals on curved faces, decal atlas, edge and recess wear: needed, on the kernel. L7 (first-person hand-off) becomes the export with sockets (R9). |
| D2 (L10) | Drop | The boolean is fast enough at these sizes; the report itself says so. |
| D3 (L11) | Keep | Wrapped decals on doubly curved faces and on a real hull. |
| D4 | Keep | Re-run the tests skipped after the last tolerance change. |
| D5 to D8, D10 (figure part) | Drop (R1) | Superseded by the human system. |
| D9, D10 (HUD part) | Park | HUD is outside the 3D asset tools. Z2's HUD changes stay (D-2); the HUD tool comes across as its own 2D package (`repo-decisions.md` W10). |
| D11: F3, F5 | Park | Effects are assets, but after the core. |
| D11: X1 | Park | Viewer bundle size; revisit when the tools are split. |
| D12 to D17 | Drop the fixes (R7) | The place builder is not carried over; structures are made by `art_structure` (phase 6). D16 (cockpit) is rebuilt as an interior model. |
| D18 | Keep | Small hygiene. |

### Sections E and F

| Rows | Verdict | Note |
|---|---|---|
| E1 | Drop with R6 | The failing test belongs to the old image trace. |
| E2 | Keep | Find why the style test is slow. |
| E3 | Decided (Q2) | No full-suite run, not before a push either. |
| F1 | Keep, widened | Proof builds: weapon, ship, cockpit interior, and the base human. |
| F2 | Rework | The old known-limits list stays on the archive. Open items of the new line are tracked in `status.md` (`repo-decisions.md` W7). |
| F3, F4 | Keep | Tester brief, then MCP rebuild and restart, then the test round. |
| F5 | Keep | Later phases; skills now matter more, since they replace the generators. |

### Older known-limits rows (`docs/plans/3d-known-limits.md`, on the archive branch only) by the same rules

- Characters C1 to C13: dropped with R1.
- Generators G1, G2: dropped with R4.
- Places P1 to P14, buildings and interiors B1 to B9: not carried over (R7); `art_structure` starts new.
- HUD U1 to U6: parked.
- Effects F1 to F5: parked.
- Drawing and comparison D1 to D8: reworked under R6, except D4 and D5, which stay.

## 6. Order of work

The order is `work-packages.md`. In short:

| Phase | What | Proof |
|---|---|---|
| 0 | Foundations and trials: `base` zone, TypeScript and build set-up, tool profiles, kernel layer proof, reference-model trial, our own finishing operations, human source data, standalone executable proof; a first studio sheet, a tracing trial, and three slices set beside their targets (a weapon section, a hull section, a head) | pictures and measurements the orchestrator opens; the slices are the gate for what is built on them |
| 1 | The core: asset document, both kernels, relations, look, references, compare, fit solver, first tool shells | references, ledger and fitted block-out of the compact weapon |
| 2 | Hard-surface and detail | the compact weapon's geometry, then the machine gun's |
| 3 | Skins and facets | the white fighter's geometry |
| 4 | Surface | weapon and fighter textured, beside their pictures |
| 5 | Rig for hard surfaces | weapon and fighter with their moving parts |
| 6 | Interiors and structures (`art_structure`) | the cockpit; one hall and one exterior of a large facility |
| 7 | The human, hair, wearables (can run beside phase 6) | the prone marksman; the armoured soldier |
| 8 | The remaining vehicles | the landed transport, the bomber |
| 9 | Nature and effect assets | the pictures that contain them |
| 10 | Tester round six, then skills and `art-startup`, web UI views, release | the owner's judgement |

Every proof is opened by the orchestrator and judged from every rotation against the owner's pictures. There is no removal step: dropped areas never enter the new line (`repo-decisions.md` W1).

## 7. Decided, and what is left for the owner

Decided by the orchestrator (overrule any of them):

| # | Decision |
|---|---|
| D-1 | The whole existing figure toolset goes, not only the Z2 changes (R1). |
| D-2 | Z2's HUD changes stay; they are unrelated to figures. |
| D-3 | Ship and weapon generators, archetypes and templates are dropped outright, not re-expressed (R4). |
| D-4 | Presentation is one neutral studio and a turntable; reference scenes are no longer reproduced (R5). |
| D-5 | The old place builder (places, buildings, rooms) is not carried over (R7). Structures are a new tool on the core: D-15. |
| D-6 | Reference detail comes from the reference service: model proposals and the agent's own tracing over the picture. A model's output is never taken as the truth (R6). |
| D-7 | `art_model` stays exactly as released. The new 3D work is separate tools on a shared core, behind a 3D tool profile with its own tool-list size guard. |
| D-8 | Wrapped decals stay out of the both-sides default (a decal is placed where it is drawn; mirroring one is asked for). The changed grime test line stands: the calibrated curve is the intended behaviour. |
| D-9 | The new 3D line starts from `main`; `next/3d` is archived and ported from, never merged (`repo-decisions.md` W1). |
| D-10 | 2D, new 3D and the legacy tool are separate zones with one-way imports through a small `base`, enforced by a test (W2). |
| D-11 | The server offers tool profiles (W5); tests are organised by zone and subject (W6); evidence images are not committed (W7). The kernel choice is D-14, the language D-17. |
| D-12 | Design sheets (the agent draws the target before building) are kept, as a kind of reference in `art_ref`. |
| D-13 | The game-side runtime package is not carried over (W9). |
| D-14 | Technology (`technology.md`): exact CAD kernel plus mesh kernel, both tested; our own finishing operations (skin weights, weight transfer, shrink-fit, bakes) with no outside program; reference models run inside the MCP; our own two human bases shaped once from open CC0 data, which itself does not ship; parts ledger, numbered marks, fit solver. The zero-dependency rule ends for the 3D profile. |
| D-15 | Buildings and facilities with interiors are phase 6 as `art_structure`, directly after the hard-surface line. Trees, rocks and effects are phase 9. Decided by the orchestrator after the owner left it open on 2026-11-13. |
| D-16 | Hair is a 3D faceted mesh asset, never a texture (owner, 2026-11-13). |
| D-17 | The new 3D code (`src/core3d/`, `src/tools3d/`) is TypeScript; `src/base/` and all released code stay JavaScript; the published package carries JavaScript (W4). |
| D-18 | One runtime-neutral code base, built at the end: a bundled file for Node (start about twice as fast in the trial) and, once P0.10 proves it, a standalone executable per platform that needs no runtime installed. Bun's formatter and type checker are the tools for the new code. Bun is not required as an installed runtime (W14, `technology.md` section 3.5). |
| D-19 | The showcase is its own project after this plan and before the hosted service (owner, 2026-11-13; W15, `future/showcase.md`). |
| D-20 | Evidence beside a real target comes in phase 0, not phase 2: packages P0.11 to P0.15 (studio sheet, tracing trial, weapon slice, hull slice, head slice) and the phase 0 gate. The agent traces by rough points and a chosen contour that the tool follows; it does not state final coordinates (`technology.md` section 3.6). Decided after the owner handed the plan to the orchestrator as its user ("It's not my choice to make, it's yours"); see section 8. |

Answered by the owner on 2026-11-13:

| # | Question | Answer |
|---|---|---|
| Q1 | Human system: one base or two, and the rest | Two bases, male and female, in the look of the marksman picture; variety is mostly texturing on top, with hair as 3D mesh assets (D-16); the rest is the orchestrator's call (`human-system.md`, "Decided"). |
| Q2 | Full-suite test run before a push or release | No. Only the tests of what was changed, always. |
| Q4 | Does the owner's game use the unreleased game-side runtime package | Checked by the orchestrator: the game depends on the renderer library directly and on exported model files, not on our package. Nothing is carried over (`repo-decisions.md` W9). |
| Q5 | Clean up local branches and worktrees | Yes. Done on 2026-11-13 after the archive tag; see `repo-decisions.md` W11 for what was removed and what was kept. |
| Q6 | Commit the plan folder on the new branch | Yes. Done: branch `next/core3d`, worktree `.claude/worktrees/core3d`. |
| Q7 | Where environments sit in the order | "You decide." Decided: D-15. |
| Q8 | Limits on dependencies, languages, run time, hardware | None on weight or time: "the objective is achieving our targets". One limit: everything inside our MCP, no outside application to install (no 3D editor). See `technology.md` section 1. |
| Q9 | The word that starts development | "launch" (owner, 2026-11-13: "Do not start yet, wait until I say launch"). |

| Q10 | The three old agent worktrees with uncommitted changes | "You decide ... if you want to drop them, go ahead." Dropped: their changes were empty (`repo-decisions.md` W11). |
| Q11 | The showcase from the first plan | "A separate later future thing, not part of this plan but it will happen prior to the remote plan." D-19. |
| Q12 | The owner's question: move to TypeScript and Bun 1.4.4? | TypeScript yes for the new code (D-17). The owner then said the single executable and the formatting and checking tools were the main point, usable "without having to make it bun only": that is D-18, with package P0.10 to prove the executable for the whole 3D set. |

No question is open (Q3, where environments sit in the order, became Q7).

## 8. What the orchestrator believes, and what is still unproven

Written 2026-11-13 after the owner asked the orchestrator to make sure it believes the plan, as the one who will use the tools.

Believed, with something tried by hand behind it:

- Hard surfaces on an exact CAD kernel, finished in the mesh kernel. Both libraries were run on a weapon-receiver case (`technology.md` sections 3.1 to 3.3).
- Reading which parts a reference shows, from marked crops (section 3.6).
- TypeScript for the new code, a neutral code base built at the end (section 3.5).
- The order: one asset kind at a time, each phase ending beside the owner's picture, tools before skills.

Believed as a design, not yet shown beside a target. Each has a phase 0 package that shows it or forces a change:

| Claim | What would prove it wrong | Package |
|---|---|---|
| An agent, also a weak one, can trace parts to 2 px with snapping | my own raw points reached 2 px on only half of an outline; a weak model may not manage the snapping either | P0.12 |
| The two libraries give the weapon's look with all its detail, in a number of statements an agent can write | the slice looks like a block with holes, or takes hundreds of statements | P0.13 |
| A smooth form reduced to facets gives the hull's look | the facets look decimated, not designed | P0.14 |
| The same route carries a human face and hands | a faceted head that looks broken, not stylised. This is the claim I trust least | P0.15 |
| Names of faces survive later operations in the CAD kernel | names lost after a cut or chamfer | P0.5 |
| Our own weights, shrink-fit and bakes are good enough | broken bends, cloth through skin | P0.8 |
| The reference models run on this machine | none runs, or none helps | P0.7 |

Known and accepted: a clay render in a neutral studio is judged against lit, textured target pictures until phase 4, so geometry is judged by structure and proportion, not by a number. The MCP registration points at the archive checkout and is rebuilt from the new line only before round six.

