# 3D toolset replan

Written 2026-11-13 while development is paused. Nothing in the code has been removed or changed by this document. The owner delegated the keep / drop decisions to the orchestrator the same day ("it's up to you to decide what to keep and what to drop"), so the drops below are decided; the owner can overrule any row. Code is removed only after resume, and only once its replacement works.

The single most important decision is in `repo-decisions.md`: the new 3D line starts from the released `main` branch, and the unreleased `next/3d` branch (572 commits, where everything dropped below lives) becomes a read-only archive to port from. "Dropped" therefore means "not carried over", and "kept" means "ported onto the new core by the package that needs it".

Reading order: this file, `repo-decisions.md`, `targets.md`, `technology.md`, `architecture.md`, `human-system.md`, `migration-map.md`, `work-packages.md`, `orchestration.md`.

The rule above all others (owner, 2026-11-13): reaching the target pictures comes first. Speed, size, number of dependencies, native code and model files are all accepted when they buy fidelity. Second rule, same day: everything is inside our MCP; the user installs no other application, and jobs no library covers are our own implementation. Once the targets are reached by the tools alone, skills are written so weaker models reach the same.

Files in this folder
- `README.md` (this file): what the toolset is for, what is dropped for a better approach, what stays, what is left of the backlog, the order of work, the few questions left for the owner.
- `technology.md`: what the toolset is built on: the libraries and models per service, what we implement ourselves, what was tested by hand and what it showed, licences.
- `research/`: the eight web-research reports behind `technology.md` (kernels, mesh processing, artist workflow, human bases, agents doing 3D, vision assists, texturing, rigging). Every claim in them is marked read or search-only; they are evidence, not decisions.
- `future/remote-service.md`: a short note on running the toolset as a hosted service, for much later.
- `repo-decisions.md`: the whole-repository decisions (start from `main`, zones, a proven geometry library, types, tool profiles, tests, evidence, release line).
- `migration-map.md` and `migration/`: the file-by-file surveys of `next/3d` (seven files) and their consolidation: what is worth porting, what each piece assumes, when it is ported.
- `work-packages.md`: the ordered packages, phase by phase, each with its proof against a target.
- `orchestration.md`: how the orchestrator cuts, briefs, accepts and judges packages.
- `targets.md`: the ten target pictures read as assets, the capability list they demand (what exists, what is missing), and what using the current tools by hand showed. The plan is derived from it.
- `architecture.md`: the design, written from the seat of the agent that uses the tools: the asset document, the shared core, the tools, the build loop, the rules that stop the old mistakes.
- `human-system.md`: the base human, its sculpting needs, texture layers, hair and wearables.
- `backlog.md`: the full issue list from the last batch of packages (Y1 to Y7, Z1 to Z3), unchanged. Section 5 below gives a verdict for each of its rows.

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
| R2 | Sculpt-from-outline (`to_form {style:"sculpt"}`) and the "first mass from views" loft (`refs {build}`), and the blended hull skin as the way to make curved volumes. | Three partial answers to one need (a closed, shaped volume that follows reference silhouettes); each is blocky or lumpy and none can be edited further in a uniform way. | One sculpt core (section 4): a closed mesh that is pushed, pulled, creased and cut by region and landmark, constrained by the reference silhouettes, then re-meshed to clean flat facets. Ships' hulls, pods, grips, helmets and the human body all come from it. |
| R3 | Slab layers as the main way to build weapons and machines (`build_layers` stacks of constant-thickness plates). | It is the cause of "separate thin objects that only touch". | Bodies first: the joined-body and housing work stays, moved onto the shared kernel, with detail cut into the body. Layers remain only for genuinely flat things (a plate, a label backing). |
| R4 | Generators and templates as product: ship and weapon families, archetype solver, gunship / fighter / dropship / hauler templates, ship kit, melee templates (`src/archetype/`, `src/shipgen.js`, `src/shipkit.js`, `src/shipwing.js`, `src/gunship.js`, `src/weapon.js` generator side, kit ships). Backlog G1 and G2 ("re-express as presets") go with it. | The owner rejected their output and asked for less time on templates; they are several thousand lines that each new core change has to keep alive. | No generators. The general tools plus worked examples and skills. A finished hand-built asset can be saved as a starting point; that is a library entry, not generator code. |
| R5 | Presentation sets: hangar set, floor insets, wall fixtures, light strips, cloth mats, pool lights, the family of looks beyond a neutral studio, glare and bloom tuning for staged shots, and matching a whole reference photo's scene camera and lighting. | It is the scene, not the model; it consumed three test rounds. | One neutral studio (plain backdrop, soft key and fill, identical light for every turntable angle, a key direction that can be turned to match a reference's light), a turntable, close-ups by region, and the per-view reference compare. A perspective reference keeps a fitted camera, only to compare the model from that angle. |
| R6 | Automatic separation of the subject and its parts from a photograph as the source of truth (the chase after rules for shadows, patterned backdrops, shading splits). | The agent can see the picture; the code cannot, and every rule breaks on the next picture. | Assisted tracing: the tool serves zoomed crops with a coordinate grid; the agent states outlines and part regions itself; the tool snaps them to the nearest strong image edge, reports the residual in pixels, and stores them as the reference's regions. Automatic separation stays only as a first guess the agent corrects. |
| R7 | The place builder as built today: plan-driven layout, buildings as boxes with facades, skyline blocks, crowds of stacked boxes, set dressing, place and scene critique, walk checks, rooms used as cockpits. | Far from the look, large, and it composes scenes, which is not asset making. | Freeze now, no fixes. Environment ASSETS stay in scope and get their own phases after the main targets (`targets.md` rows E1 to E5): trees, shrubs, grass tufts, rocks, ground tiles, structures and effect meshes, each a standalone exportable asset made on the same core. A cockpit is an interior model made with bodies and features, not a room with windows. |
| R8 | Tuning of procedural grime styles, and the heavy end of them. | The targets show only soft smudges and edge scuffs; the heavy styles are unusable. | Wear stays, as subtle paintable texture layers on the surface stack (`targets.md` T4). The calibrated presets are the starting material; no further tuning of the old styles. |
| R9 | 3D first-person composition inside the 3D tools (frame, guide, weapon hand-off into the first-person tool). | It is use of the asset, not making it. | Export the human's arms and the weapon with sockets and grip poses; composition stays in the existing 2D first-person tool, unchanged. |

Not touched by this replan: the 2D side (pixel canvases, layers, palettes, 2D rigs and animation, first-person 2D, effects sprites, HUD, audio, planets). HUD and audio entries of the backlog are parked, not dropped.

## 4. The architecture in short

The full design is in `architecture.md`. In short:

One shared core
- Mesh kernel: one closed-solid mesh representation with regions (named face groups), used by every tool. Operations: join, cut features, chamfer, mirror, seat one part in another, re-mesh to flat facets with a triangle budget, keep regions through every operation.
- Sculpt layer on the kernel: move / inflate / flatten / crease / smooth applied by region, landmark or drawn stroke; symmetry; silhouette constraints from references; fixed-topology mode (vertices move, connectivity does not) for assets that carry morphs, weights and UVs.
- Surface: UVs, a layered texture per asset (reusing the existing 2D canvas and layer engine), facet tones, materials, decals as layers.
- Skeleton and skin: bones, weights, morphs, sockets, clips.
- References and compare: reference sets, assisted tracing, per-view compare in the real renderer, progress per view.
- Look-at: neutral studio, turntable, crops. Export: glTF with skeleton, morphs, textures, sockets, level-of-detail.

Tools on the core (each small, each with its own help)
- Hard-surface modelling (weapons, machines, ship parts): bodies, housings, limbs, features, seat, web.
- Sculpting (free volumes: hulls, pods, grips, helmets, rocks).
- Human (base body, variation, face), Hair, Wearables.
- Rig and animate.
- Texture and material.
- Reference and compare.
- Export.
- Environment (later).

What this changes in practice: `art_model` is split; the action list and schemas grow in total (the owner accepts heavier tools), so the tool-list size cap must be re-set deliberately once, not nudged per merge.

## 5. The backlog, row by row

Verdicts for `backlog.md`. "Keep" = still needed under the new plan. "Rework" = needed, but done differently. "Drop" = do not fix. "Park" = not now, not removed.

### Section A: reference views

| Rows | Verdict | Note |
|---|---|---|
| A1 to A5 | Rework (R6) | Do not add more separation rules. Build assisted tracing; measure it against a hand-made truth on the weapon side view. |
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
| B9 | Decision | Decals in the both-sides default. |

### Section C: marks, grime, cloth, set, look

| Rows | Verdict | Note |
|---|---|---|
| C1, C2 | Keep | Decal resolution, clipping warning, text along sides, smooth lettering: they are part of the asset's texture. |
| C3 | Drop (R8) | No more grime tuning. |
| C4 | Decision | One changed test line. |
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
| D9, D10 (HUD part) | Park | HUD is outside the 3D asset tools. Whether Z2's HUD changes stay is a decision. |
| D11: F3, F5 | Park | Effects are assets, but after the core. |
| D11: X1 | Park | Viewer bundle size; revisit when the tools are split. |
| D12 to D17 | Drop the fixes (R7) | Places frozen until an environment tool is planned. D16 (cockpit) is rebuilt as an interior model. |
| D18 | Keep | Small hygiene. |

### Sections E and F

| Rows | Verdict | Note |
|---|---|---|
| E1 | Drop with R6 | The failing test belongs to the old image trace. |
| E2 | Keep | Find why the style test is slow. |
| E3 | Decision | Full-suite run before any push. |
| F1 | Keep, widened | Proof builds: weapon, ship, cockpit interior, and the base human. |
| F2 | Rework | The known-limits list is rewritten against the new plan; rows for dropped areas are closed as "dropped", not "fixed". |
| F3, F4 | Keep | Tester brief, then MCP rebuild and restart, then the test round. |
| F5 | Keep | Later phases; skills now matter more, since they replace the generators. |

### Older known-limits rows (`docs/plans/3d-known-limits.md`) by the same rules

- Characters C1 to C13: dropped with R1.
- Generators G1, G2: dropped with R4.
- Places P1 to P14, buildings and interiors B1 to B9: frozen with R7.
- HUD U1 to U6: parked.
- Effects F1 to F5: parked.
- Drawing and comparison D1 to D8: reworked under R6, except D4 and D5, which stay.

## 6. Order of work on resume

The authoritative order is `work-packages.md`; the list below is the first version, kept for the reasoning. Steps 2, 3 and 9 no longer exist as written: the survey is done, and under `repo-decisions.md` W1 nothing has to be taken off a help route or removed, because the dropped areas never enter the new line.

1. The owner reads this folder and overrules anything they disagree with; answers the questions in section 7.
2. Read-only code survey that maps every module to kept / moved / parked / removed and estimates the work per layer (`migration-map.md` in this folder).
3. Take the dropped areas off the help route (no code removal yet), so no agent or package is led into them.
4. Kernel and sculpt layer, with the neutral studio, turntable and the reference compare in the real renderer (C7, A8), because every later step is judged with them.
5. Assisted tracing of references (R6), proven on the weapon side view, then the ship and cockpit views.
6. The base human (`human-system.md`): made by us with the sculpt tools as their proof, then bones, texture and layers.
7. Hard-surface tool on the kernel (bodies, features), proven by the weapon; then the ship; then the cockpit interior.
8. Hair and wearables on the base human.
9. Remove the dropped code, rewrite the known-limits list, re-set the tool-list size.
10. MCP rebuild, restart, tester round.

Steps 4 to 8 each end with a proof build that the orchestrator opens and judges from every rotation against the owner's pictures.

## 7. Decided, and what is left for the owner

Decided by the orchestrator (overrule any of them):

| # | Decision |
|---|---|
| D-1 | The whole existing figure toolset goes, not only the Z2 changes (R1). |
| D-2 | Z2's HUD changes stay; they are unrelated to figures. |
| D-3 | Ship and weapon generators, archetypes and templates are dropped outright, not re-expressed (R4). |
| D-4 | Presentation is one neutral studio and a turntable; reference scenes are no longer reproduced (R5). |
| D-5 | Places, buildings and rooms are frozen as they are until an environment tool is designed on the core (R7). |
| D-6 | Reference detail comes from assisted tracing; automatic separation is only a first guess (R6). |
| D-7 | `art_model` keeps the pixel-style kit; the smooth-style work moves to separate tools on a shared core; the tool-list size limit is re-set once when the split lands. |
| D-8 | Wrapped decals stay out of the both-sides default (a decal is placed where it is drawn; mirroring one is asked for). The changed grime test line stands: the calibrated curve is the intended behaviour. |
| D-9 | The new 3D line starts from `main`; `next/3d` is archived and ported from, never merged (`repo-decisions.md` W1). |
| D-10 | 2D, new 3D and the legacy tool are separate zones with one-way imports through a small `base`, enforced by a test (W2). |
| D-14 | Technology (`technology.md`): exact CAD kernel plus mesh kernel, both tested; our own finishing operations (skin weights, weight transfer, shrink-fit, bakes) with no outside program; reference models run inside the MCP; our own two human bases shaped once from open CC0 data, which itself does not ship; parts ledger, numbered marks, fit solver. The zero-dependency rule ends for the 3D profile. |
| D-15 | Buildings and facilities with interiors move up to phase 6 as `art_structure`, directly after the hard-surface line. Trees, rocks and effects stay in phase 9. Decided by the orchestrator after the owner left it open on 2026-11-13. |
| D-16 | Hair is a 3D faceted mesh asset, never a texture (owner, 2026-11-13). |
| D-11 | The kernel uses a proven solid-geometry library if the trial confirms it (W3; superseded by D-14); new code is type-checked (W4); the server offers tool profiles (W5); tests are organised by zone and subject (W6); evidence images are not committed (W7). |
| D-12 | Design sheets (the agent draws the target before building) are kept, as a kind of reference in `art_ref`. |
| D-13 | The game-side runtime package is not carried over (W9). |

Answered by the owner on 2026-11-13:

| # | Question | Answer |
|---|---|---|
| Q1 | Human system: one base or two, and the rest | Two bases, male and female, in the look of the marksman picture; variety is mostly texturing on top; the rest is the orchestrator's call (`human-system.md`, "Decided"). |
| Q2 | Full-suite test run before a push or release | No. Only the tests of what was changed, always. |
| Q4 | Does the owner's game use the unreleased game-side runtime package | Checked by the orchestrator: the game depends on the renderer library directly and on exported model files, not on our package. Nothing is carried over (`repo-decisions.md` W9). |
| Q5 | Clean up local branches and worktrees | Yes. Done on 2026-11-13 after the archive tag; see `repo-decisions.md` W11 for what was removed and what was kept. |
| Q6 | Commit the plan folder on the new branch | Yes. Done: branch `next/core3d`, worktree `.claude/worktrees/core3d`. |
| Q7 | Where environments sit in the order | "You decide." Decided: D-15. |
| Q8 | Limits on dependencies, languages, run time, hardware | None on weight or time: "the objective is achieving our targets". One limit: everything inside our MCP, no outside application to install (no 3D editor). See `technology.md` section 1. |
| Q9 | The word that starts development | "launch" (owner, 2026-11-13: "Do not start yet, wait until I say launch"). |

Still open:

| # | Question |
|---|---|
| Q3 | Whether environments (scenery, buildings for a strategy-style game) come right after the human and the three targets, or later. The plan has them at phase 9; say so if they should move up. |
