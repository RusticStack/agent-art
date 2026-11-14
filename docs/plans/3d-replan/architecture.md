# 3D toolset architecture

Part of the replan (`README.md` in this folder). Written 2026-11-13 by the orchestrator, who is also the kind of user these tools are for: an AI agent. It is written from that seat. It fixes the design before any work starts. Revised the same day after the technology research and hands-on trials (`technology.md`): the kernel is two proven libraries instead of new code, the reference service is a heavy pipeline, and three things were added that the first version lacked (parts ledger, fit solver, structures tool). Owner's rules for every choice in here: reaching the targets comes before speed, size or the number of dependencies; and everything is inside our MCP, with no outside application to install.

## 1. What we are

An editing and creation tool for agents. An agent makes an asset or an animation, looks at it, corrects it, exports it. We are not an engine: nothing here decides how an export is lit, placed, played or walked through.

In scope: meshes, their surfaces (UVs, textures, materials, decals), skeletons, skin weights, morphs, mechanical joints, sockets, animation clips, levels of detail, export files, and the means to look at and compare what is being made. The assets are whatever a game needs: weapons, vehicles and their interiors, humans and what they wear, buildings and large facilities with their interiors (halls, corridors, stairs, railings, pipework, signage), and also trees, rocks, ground tiles and effect meshes, each as an exportable asset or a kit of assets. `targets.md` lists what the owner's pictures demand.

Out of scope: scenes, sets, level layout, game cameras, HUD composition over a frame, runtime helpers for a game, critique of a place as a level.

## 2. What I need as the user

I do not have hands or a viewport. I have text calls, numbers coming back, and now and then a picture. Everything below follows from that.

1. I cannot see unless shown, and pictures are expensive. So: every edit returns measured facts (size, closed or not, what changed, how far from each reference view). Looking is one deliberate call that returns one sheet with everything I need on it (chosen angles, the references beside them, the differences marked), not many small images.
2. I think in names, not vertex numbers. Regions ("left cheek", "receiver top"), landmarks ("nose tip", "muzzle"), edges ("upper rail edge"), views ("side", "front"). Every operation takes names; the tool keeps names alive through every edit.
3. I am good at editing structured text and bad at dragging. So an asset is a readable recipe I can re-read and patch: change one number in step 7 and the asset rebuilds. I should never have to redo an asset to fix one early decision.
4. I work in small steps and make mistakes. So: undo, a history I can read, and a "what changed since last look" per reference view, so I know whether an edit helped from every side.
5. I should not do arithmetic the tool can do. Placement by relation ("seated in", "flush with", "centred on", "same width as", "3 cm proud of"), sizes solved from references, symmetry by default.
6. One vocabulary. Metres, one axis convention, one set of view names, one word per idea across every tool. A thing learned in one tool works in the next.
7. Many operations per call. A hundred small features in one call beats a hundred calls.
8. Errors say what to change. A refused operation names the cause, the place (region and metres) and the call that would work.
9. References are the truth and I am the one who can read them. I point at the picture (trace an outline, mark a part); the tool sharpens what I pointed at and remembers it. The tool never hands me a confident outline it made up.
10. Detail is where quality lives. The gap between our results and the targets is hundreds of small formed features per asset. The tools must make dense detail cheap: patterns, rows, repeats along an edge, "the same as that one, here and here", detail copied across symmetric and similar regions.
11. Few tools, each with one job, each with a short help page and a worked example I can adapt. Not one tool with forty actions.
12. Replies are short by default. Detail on request, large data as files.

## 3. The asset document

Every 3D asset is one document with a stable name. It holds:

- Recipe: an ordered list of operations with ids (make a body, add a feature, sculpt a region, seat a part). Operations refer to earlier results by name. The mesh is rebuilt from the recipe; rebuilt results are cached per step so an edit late in the list is fast.
- Frozen mesh (optional): once topology is frozen (the base human, any asset that carries morphs, weights or hand-made UVs), the recipe continues as vertex-level operations on a fixed mesh. Freezing is explicit and one-way per version.
- Names: regions, landmarks, named edges, sockets. Created by operations, kept through later ones, listed on request.
- Surface: UV layout, texture layer stack, materials per region, decals.
- Rig: skeleton, weights, morphs, clips, poses.
- References: the reference set with fitted views, traced outlines and regions, and the compare history.
- Parts ledger: for every reference view, the list of traced parts, each with a state (not built, built, off by how much and where). It is filled when references are traced and updated by every compare. An asset is finished when its ledger is, not when its silhouette agrees.
- Part kinds: each solid in the recipe is either exact (drawn sections, extrusions, lofts, cuts, chamfers: the CAD kernel) or skin (sculpted or blended, then faceted: the mesh kernel). The recipe keeps three stages per solid in a fixed order: form, features, finish (chamfers, fillets, faceting), so a finish is never destroyed by a later cut.
- Parts: an asset may contain other assets as named parts (a weapon and its magazine, a ship and its cockpit, a human and their wearables), each its own document.
- Solids and joints: the recipe says which volumes are one solid and how solids move against each other (hinge, slide, rotate, with limits). Joining never swallows a part that has to move: a door, a stair, a gear leg, a canopy, a turret, a magazine, a bolt stay separate solids with a named joint.

One format, one store, one undo history, for every kind of asset.

## 4. The core (shared by every tool)

- Kernel: two proven libraries behind one interface, not new code (`technology.md` sections 2 and 3, both tested).
  - Exact kernel (OpenCascade through `replicad`): sections drawn in a plane, extrude, revolve, loft through sections, sweep along a path, cut, join, shell, chamfer and fillet on edges chosen by name or query (in a plane, along a direction, by length, inside a box, between two named faces). Every face keeps an identity through meshing. Our layer adds what the library lacks: names for faces and edges that survive later operations (by recording which operation made each face), size checks before a chamfer or fillet, and errors that name the edges and the value that would work.
  - Mesh kernel (`manifold-3d`): boolean between any closed meshes with the origin of every face kept, so region names survive; hull; a solid from a distance field (blended organic forms); slice and projected outline; ray cast; gap between solids; curvature. Every exact part ends here as a mesh with its regions.
  - Shared on top: mirror, seat, relations, validity after every operation (closed, no self-intersection, no floating piece), stable ids for the vertices of a frozen mesh.
  - Faceting (changed after the hull slice, `status.md` Findings P0.14): the facets of the target look are a stated choice, not something found from the form. The library's reduction to a budget gives small even triangles or slivers and collapses volume at low counts; clustering into planes gives lengthwise strips. So: a skin is meshed fine, then faceted from seeds: the agent states a facet size (per solid or region) and an unevenness; seed points are spread over the surface, creases and region borders are kept, each seed's patch becomes one flat facet, corner points are shared so the result is closed by construction; flat shaded, a tone per facet. Hand-stated facets or drawn lines replace the seeded facets of a named place (a nose, a wing root). The library's reduction stays only for levels of detail of finished assets. A hull is several bodies, each from a few straight-sided sections checked by outline overlay on every orthographic view, joined by union: not one loft. Changed again after the skins package (`status.md` Findings P3.1): a body that knows its structure is faceted from that structure and not from its triangles: a skin from sections by the quads between corresponding corners of neighbouring stations (the stated size decides the corners a section keeps, the stations of a smooth span and how an end closes), a limb by rings round its axis; the seeded method is for blends and sculpted meshes, with rounds narrower than the facet size turned into kept lines first. Changed again after the third craft rebuild (`status.md` Findings P3.2l): when the reference is itself faceted art, its facets are the body. A facet body is stated by lifted corners and the picture's own lines between them: every closed loop of lines is one flat face, the far side comes by the mirror, the unseen side by a stated closing rule, and the tool closes and checks it; no stations, no diagonal chosen by the tool. Skins through stations stay for bodies whose reference does not show the facets.
  - Nothing of the archive's joined-body, boolean, chamfer or remesh code is ported as code; its tests are ported as cases the kernel must pass.
- Sculpt layer. Move, inflate, flatten, crease, pinch, smooth by region, landmark or stroke; section, slope and taper that change along a volume's length; proportion handles in metres; silhouette constraints from references; symmetric by default; free mode (re-meshes) and fixed-topology mode (never changes connectivity). Facet control is part of it: large irregular facets on curves, hard edges where marked, planes kept planar, a tone per facet.
- Detail layer. Features (pocket, step, slot, through-opening, boss, rib row, slot row, louvres, bolt circle, rail, panel line, recessed panel with walls and floor, raised plate with a gap, framed opening, glass pane in a frame, a grid of small controls) on any face of any body, flat or sculpted, along the face normal, with rims chamfered, patterns along an edge or path, and copy to mirrored or similar regions. One feature system for weapons, hulls, helmets, plates and interiors. This layer carries most of the visible gap to the targets (`targets.md` D1 to D6) and is built and proven before breadth elsewhere.
- Surface layer. UV layout, the texture layer stack (on the existing 2D canvas and layer engine), facet tones, materials, decals that wrap, calibrated wear.
- Rig layer. Skeleton, weights, weight transfer between meshes, morphs, sockets, clips, retarget. Existing 3D skeleton and skin code is the starting material.
- Reference service. The heaviest part of the toolset, because every earlier round failed here first (`technology.md` section 4). Reference sets; crops with numbered marks and a grid; cut-out and part masks from promptable segmentation and matting models, always shown over the picture and corrected by the agent; outlines stated as shapes and snapped (changed after P0.12, P0.13 and P1.6, `status.md` Findings P1.6: following an edge pixel by pixel between rough points kept switching between neighbouring edges on real pictures in three packages, so it is no longer the main way): the agent states an outline as a few straight and arc segments, or a whole shape (rectangle, rounded rectangle, circle, ellipse, slot, regular polygon), roughly placed; the tool fits each segment on its own to the edge points near it (robust line or arc fit, with the side and the light-to-dark direction stated so that of two neighbouring edges the meant one is taken), keeps corners where segments meet, and reports the residual per segment; edge following stays for free curves, and a mask border for organic silhouettes; camera, depth and surface direction of a perspective picture from a geometry model; a rough 3D scaffold from a single picture as a proportion guide; flat views drawn by an image model where only one angle exists (marked lower trust); lettering read from the picture. Each stored outline records who made it. Real multiple views from the owner outrank anything a model produced. The models run inside the MCP, fetched by our own setup.
- Fit solver. The agent states the structure; the solver adjusts the recipe's numbers (sizes, positions, angles of sections and parts) to the traced outlines of all reference views at once and reports every value it changed. The agent keeps the decision of what exists; the tool does the arithmetic of where and how big.
- Finishing operations, our own (`technology.md` section 5a): automatic skin weights, weight transfer, shrink-fit of one mesh onto another, voxel re-mesh, bakes of occlusion and curvature, projecting a picture onto a texture. No outside program.
- Marks. Every picture returned to the agent (reference crop, look sheet, compare sheet) carries numbered marks on parts, landmarks and named edges; calls accept the numbers or the names. Agents choose a numbered mark far more reliably than they read a coordinate.
- Look service. One neutral studio (the key light's direction can be turned to match a reference; nothing else varies), turntable, close-ups by region name, clay and textured modes, reference beside or over the model, difference marks. The model fills the frame; the backdrop contrasts with it; one sheet per call, large enough to read small features.
- Compare service. Per reference view: silhouette, then the parts ledger part by part (found, missing, misplaced, wrong size, in metres), change since the last run. Numbers first; the picture is for what numbers cannot say.
- Export service. glTF with skeleton, morphs, textures, sockets, levels of detail, validation.

## 5. The tools

Each tool is a thin layer over the core with a small set of verbs. Names are working names.

| Tool | Job | Typical calls |
|---|---|---|
| `art_ref` | References for an asset | add views, serve crops, trace outline / regions, list, fit a perspective view |
| `art_solid` | Hard-surface assets: weapons, machines, ship parts, plates, helmets, interiors | bodies (housing, limb, drawn section, sculpted block), join, seat, features, patterns |
| `art_sculpt` | Free volumes and fixed-topology shaping: hulls, pods, grips, rocks, the body | start from a primitive or silhouettes, sculpt operations, facet control, freeze topology |
| `art_human` | A human from the base body | new from base, body and face variation, skin tone, texture detail layers, expression |
| `art_hair` | Hair assets for a human | make, fit to scalp, colour |
| `art_wear` | Clothing, armour, gear for a human | shell from body regions, rigid piece on a bone, layer order, hide mask, fit check |
| `art_surface` | UVs, texture layers, materials, decals, wear | unwrap, add / edit layer, material per region, decal |
| `art_rig3d` | Skeleton, weights, morphs, mechanical joints, sockets, clips | skeleton, weights, joint, pose, clip, retarget |
| `art_structure` | Buildings and facilities with interiors, as kits of modules on a grid and as whole assets: walls, floors, ceilings, columns, beams, stairs, ramps, railings, doors, windows, pipe and cable runs, platforms, signage | module, run along a path, room from a plan, storey, kit export |
| `art_nature` (later) | Standalone environment assets: trees, shrubs, grass tufts, rocks, ground tiles | make, vary, facet |
| `art_fx3d` (later) | Effect meshes as animated assets: flash, smoke puff, flame, beam, debris | make, animate |
| `art_look` | Seeing and judging | sheet (turntable, close-ups, references), compare, history |
| `art_export3d` | Files out | export, levels of detail, validate |

Shared verbs and reply shape across all of them: `create`, `edit` (a patch to the recipe by operation id), `info`, `undo`; the reply always carries the asset's measured facts and, when references exist, the per-view scores.

`art_model` remains exactly as released in 1.0.1 (pixel-style kit, its smooth style, ship templates, damage, skinning). It is not edited, so its output cannot change. Once a new tool covers a job, the legacy help points to the new tool. The 2D tools, audio and planets are untouched. A drawn design sheet is one kind of reference in `art_ref`.

Size: the total schema and help grow. That is accepted. The tool-list size limit is re-set once when the split lands, and help stays on demand per tool.

## 6. How a build goes (the loop every tool supports)

1. `art_ref`: add every view of the subject; accept or correct the proposed masks, and trace the silhouette and the parts of each view with the tool's snapping, so the parts ledger is filled; fix scale with one known length.
2. Block out the big connected volumes (`art_solid` bodies or `art_sculpt` masses) by stating what exists; the fit solver sets sizes and positions from the traced outlines. `art_look` compare: silhouettes from every reference view.
3. Shape the volumes: slopes, tapers, steps, creases. Compare again; work the worst view first.
4. Detail pass, region by region against the ledger of each reference: features, patterns, seated parts. Finish (chamfers, fillets, faceting) comes last on each solid.
5. Surface: materials per region, texture layers, decals.
6. Rig and clips if the asset moves.
7. `art_look` turntable against every reference; fix what the sheet marks until the ledger is complete; export.

The tools push this order: a look before any reference is set says so; detail before the silhouettes agree is allowed but the reply shows the silhouette scores first.

## 7. What comes over from the archive, and what does not

Decided by the orchestrator under the owner's delegation of 2026-11-13. The reasoning per item is in `README.md` section 3. The new line starts from the released `main` (`repo-decisions.md` W1), so nothing here is deleted from anywhere: a piece either is brought onto the core by the package that needs it, or stays on the archive branch.

Brought onto the core (the idea and its tests; code only where the kernel libraries do not already do the job)
- The ideas of joined bodies, housings, limbs, features, seat and web, rebuilt as recipe operations on the two kernels (their tests carried over as cases; their code is not).
- Facet-level editing (points, faces, ridges, guides) as the facet control of the sculpt layer.
- Mesh operations (boolean, remesh, decimate, levels of detail, visibility): provided by the libraries; the archive's own versions are not carried over.
- Reference sets, mask hints, regions, per-view compare, progress record.
- Decals including wrap, vector lettering, badges, stamps; materials and presets; calibrated wear with presets.
- UV unwrap and atlas; texture baking.
- 3D skeleton, skinning, weights, morphs, retarget, clips, poses; sockets.
- glTF export, validation, levels of detail, impostors.
- Damage states and fracture (asset variants): brought over once the core is in place.
- The three.js preview renderer, reduced to the neutral studio.

Parked (stays on the archive for now; a later package decides)
- HUD items (the HUD tool itself comes across as a 2D package, `repo-decisions.md` W10). Viewer bundle size. Planets and space (their own released tool, untouched).
- Plants, rocks, ground and 3D effects: re-made in phase 9 as standalone assets on the core (`art_nature`, `art_fx3d`); the survey says what of the old code is worth carrying over.

Not carried over
- The figure toolset, including the Z2 figure changes and the 3D first-person arms built from a figure. The Z2 HUD changes stay.
- Sculpt-from-outline, the first-mass loft from views, the blended hull skin.
- Slab layers as a weapon builder (flat plates remain as one kind of body).
- Ship and weapon generators, archetype families and solver, ship templates and kits, melee templates.
- Presentation sets and looks beyond the neutral studio: hangar set, fixtures, cloth, pool lights, look presets, scene camera matching, glare tuning for staged shots.
- Automatic subject and part separation as the source of truth, and its hand-written rules (the reference service uses models for proposals the agent corrects).
- The place builder (layout, buildings as boxes, rooms, dressing). Structures are made new by `art_structure`.
- Scene and place critique, set dressing, walk checks.
- First-person composition from the 3D side.

## 8. Rules that stop the old mistakes

1. No feature without a place in this document. A package that needs something new proposes the change to the design first.
2. One implementation per idea. A second builder, a second decal path or a second compare is a defect.
3. Every new operation works on every body (regions, symmetry, features, decals, compare) or it is not done.
4. Proof before breadth. Each layer is proven by building one of the owner's targets with it, judged from every rotation, before the next layer starts.
5. The orchestrator uses each tool itself, through the MCP, on a real target before it is called done. If it is awkward for me, it is wrong.
6. Nothing for the scene. A request to make a render prettier is answered in the model or the texture, or not at all.
7. Packages are small, one layer or tool each, with only the tests for what they changed.
8. Dropped areas get no fixes, even when a test in them fails; a failing test in a dropped area is removed with the area.

## 9. Boundaries: 2D and 3D stay apart

Owner's requirement: future work on the 2D tools must not be able to break the 3D tools, and the reverse.

Three zones, imports one way only:

```
            base
           /    \
   2D tools      3D core -> 3D tools
```

- `base` (`src/base/`): the few things both sides truly need, each behind a small stated interface: pixel buffer and layer compositing, raster fill and stroke, image reading and writing, colour, fonts, the document store and undo primitives, compact replies. No tool logic. It changes rarely and only with both sides' contract tests green.
- 2D tools: everything pixel-art, 2D rigs and animation, first-person 2D, 2D effects, HUD, audio. They import `base` and themselves.
- 3D: `src/core3d/` and `src/tools3d/`. They import `base` and themselves. A texture layer stack in 3D uses the compositing in `base`, not the 2D canvas tools.
- Neither side imports the other. Where a 3D asset must appear in a 2D tool (a weapon rendered into first-person sprites) or a 2D canvas must be used as a 3D texture, the hand-over is a file or a stored document read through `base`, never a function call across the line.
- The legacy `art_model` pipeline (pixel-style kit and the frozen areas) is its own frozen island; the new 3D code does not import it and it does not import the new 3D code.

Enforced, not hoped for:
- An import-boundary test fails the build when a file in one zone imports from a zone it may not.
- `base` has contract tests: fixed inputs and expected outputs for every interface function. A change to `base` that alters an output fails them before it can reach either side.
- Each side's tests run without the other side's code loaded (the 3D test files import nothing 2D, and the reverse), so a break shows up on the side that caused it.

Moving something into `base` leaves a re-export at its old path, so existing 2D code and its goldens are unchanged by the move.

## 10. Where this is built, and what comes first

- The new code is built on a branch cut from the released `main`, in new folders (`src/base/`, `src/core3d/`, `src/tools3d/`). The unreleased `next/3d` branch is an archive to port from (`repo-decisions.md` W1).
- The code survey is done (`migration-map.md` and `migration/`).
- The kernel is the two libraries tested on 2026-11-13 (`technology.md` section 3; `repo-decisions.md` W3). Libraries and models sit behind `src/core3d/backends/`, one interface file each. Everything is inside the MCP: no outside application is required (`technology.md` section 1).
- Order and proofs: `work-packages.md`. How packages are run: `orchestration.md`.
