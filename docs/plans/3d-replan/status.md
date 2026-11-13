# Status

Part of the 3D toolset replan. Kept by the orchestrator. Read right after `README.md`. One line per package; findings of each phase proof below.

Launched by the owner on 2026-11-13 ("launch"). Current phase: 0.

States: `running` (an agent has it), `review` (reported, the orchestrator is opening the proof), `merged` (on `next/core3d`), `waiting` (its start condition is not met), `blocked` (says why).

## Phase 0

| Id | Package | State | Branch | Merge commit | Open items |
|---|---|---|---|---|---|
| P0.1 | Archive tag, integration branch, plan folder, `evidence/` ignored | merged | (by hand) | this commit | none |
| P0.2 | `base` zone and import-boundary test | merged | `wp/P0.2-base-zone` | `67205d8` | on the combined branch two guard tests fail (computed import in two backends; a browser page script loaded by the module test): fixed by P0.2b |# Status|
| P0.2b | Guard fixes after the merges: named imports in the two kernel backends; browser page files in `page/` folders, skipped by the module-load test | merged | `wp/P0.2b-guard-fixes` | `7fb28b0` | none; guards 137 of 137 |
| P0.3 | TypeScript set-up, check and format commands, publish build | merged | `wp/P0.3-typescript-setup` | `af8de41` | `noImplicitAny` for base (about 110 annotations) and `noUncheckedIndexedAccess` (156 errors) off; a palette PNG without palette chunk throws an unclear error; 3D tests under Bun need `--timeout` |
| P0.4 | Tool profiles, size guard per profile, `setup 3d`, `THIRD-PARTY.md` | merged | `wp/P0.4-profiles` | `1591521` | default list hash unchanged; setup installs 8 libraries, 591 MB; publish build must compile the `.ts` import in `src/profiles.js` (P0.3) |
| P0.5 | Kernel layer proof on the two libraries | merged | `wp/P0.5-kernel-proof` | `0f57c18` | for P1.2: a face split by a cut keeps one name on both pieces (needs a piece index); library memory is never freed (needs a scope); one test times out on Bun only |
| P0.6 | Codecs, fonts, rasterizer pieces into `base`; HUD tool | merged, type fixes merged (P0.6b) | `wp/P0.6-base-codecs-hud`, `wp/P0.6b-base-type-fixes` | `ae1dac0` | no outline (TTF/OTF) font loading: the archive had none; lossy WebP not read; HUD guide `model` option refuses until the render service gives one frame |
| P0.7 | Reference models trial, run as two agents: a (cut-out and part masks), b (depth, camera, 3D scaffold, drawn views) | merged | `wp/P0.7a-masks`, `wp/P0.7b-geometry` | a: `fd7b273`, b: `ce776bc` | a: six source sheets not opened by the agent |
| P0.8 | Our own finishing operations, proof | merged | `wp/P0.8-finishing-ops` | `6bad804` | all four run on our own code, no library; weak points listed in the note for P4.1, P5.2, P7.7 |
| P0.9 | Human source data inspection | merged | `wp/P0.9-human-data` | `684b72c` | free animation tier has 43 clips, none for rifle or prone |
| P0.10 | Standalone executable proof | running | `wp/P0.10-standalone-executable` | | |
| P0.11 | Studio sheet, first form | merged | `wp/P0.11-studio-sheet` | `fdab95a` | for P1.5: each tile fits its own view, so sizes cannot be compared between tiles (needs a shared-scale option and a scale bar); smallest tile is 700 px; small holes are hard to read without close-ups |
| P0.12 | Tracing trial | merged | `wp/P0.12-tracing` | `63e19e5` | weak-model pass run (see Findings); not within 2 px on textured rims, dark-on-dark edges, perspective holes: requirements for P1.6 in Findings |
| P0.13 | Weapon slice | running | `wp/P0.13-weapon-slice` | | |
| P0.14 | Hull slice | routes A, B, C merged, none accepted; route D first attempt stopped at the camera fit (merged `7dcf311`); second attempt running | `wp/P0.14-hull-slice`, `wp/P0.14d-hull-drawn-facets` | | see Findings |
| P0.15 | Head slice | waiting (P0.14) | | | |

## Phase 1

| Id | Package | State | Branch | Merge commit | Open items |
|---|---|---|---|---|---|
| P1.1 | Asset document | merged | `wp/P1.1-asset-document` | `e584070` | undo history in memory only; role part of `id:role` checked only at rebuild; rename also changes equal words in free-text params; refusals do not yet suggest the nearest id; frozen-mesh section untyped |
| P1.2 | Kernel, exact side | running | `wp/P1.2-kernel-exact` | | |
| P1.3 | Kernel, mesh side | running | `wp/P1.3-kernel-mesh` | | |
| P1.4 | Relations | waiting (P1.2) | | | |

## Conventions set at launch

- `package.json` and `package-lock.json` are owned by P0.4 until it is merged. Other packages install what they need in their own worktree without saving it, and list name, exact version, licence and size in their handover note. The lists are folded into the 3D dependency set after the merges.
- Until P0.2 and P0.6 are merged there is no picture reading in `src/base/`. P0.12 owns `src/core3d/backends/picture.ts` for reading and writing pictures in the meantime; P1.6 settles it against `base`.
- Folders per package in this phase: P0.2 `src/base/`, `test/base/`, re-exports at old paths; P0.4 server registration, command line, `package.json`, `THIRD-PARTY.md`; P0.5 `src/core3d/kernel/`, `src/core3d/backends/` (CAD and mesh files), `test/3d/kernel/`; P0.11 `src/core3d/look/`, `src/core3d/backends/` (renderer file), `test/3d/look/`; P0.12 `src/core3d/ref/`, `src/core3d/backends/picture.ts`, `test/3d/ref/`; P0.7 and P0.9 nothing under `src/`, scripts in `handover/<id>/`.

## Gate of phase 0

Not reached. The orchestrator opens each slice (P0.13, P0.14, P0.15) beside its picture before the briefs that build on it are written (`work-packages.md`).

## Decisions taken from the phase 0 reports

- Axis convention and view names (from P0.11, now the convention of the toolset; P1.4 writes it into the frame vocabulary): right-handed, Y up, metres. An asset faces +Z; its left side is +X. Views are named by where the camera stands: `front`, `back`, `left`, `right`, `top`, `bottom`; `front_left` and the like at azimuth 45, elevation 30; `_low` at elevation -30; any angle as `az:el`. Long assets (weapons, ships, vehicles) follow the same rule: the muzzle or nose points to +Z, so their profile is the `left` or `right` view. Test solids of P0.5 and P0.11 that lie along X are test solids, not a second convention.
- Units at the library border (from P0.5): the CAD library works in millimetres, the mesh library in metres; every signature above the backends is in metres.
- Libraries reach the backends through an importer the tool layer passes (the set-up loader); the default importer inside a backend names each library literally. `core3d` never imports the set-up module.
- Files that run in the browser live in a folder named `page/`; the module-load test skips those folders.
- Human base (from P0.9): the open human-maker base mesh (one closed body of 13 378 quads, one topology for both bases through its shape targets), with the 65-joint naming of the CC0 animation library. Helper geometry, joint cubes, the mouth bag, eye pockets and ear canals are removed. Animation files under AGPL are not used. This is the source P0.15 and P7.1 start from.

## Findings

- P0.7b, a route does not hold: models that read depth and camera from one picture do not give usable proportions. On the white fighter the recovered length : width : height was 1 : 0.97 : 0.26 and 1 : 0.70 : 0.30 against 1 : 0.49 : 0.20 measured on the real views; on the machine gun the point cloud fell apart. The single-picture 3D scaffold model gave a blob. What does hold: surface direction (normals) and depth order per picture are clear and fast (MoGe-2 ViT-S, 0.3 to 1.2 s on the graphics card), and the text reader finds labels. Consequence for P1.7 and the targets with one picture only: proportions come from real views where they exist, otherwise from the agent's stated estimate checked by overlay; the models serve as a normal and depth-order layer under the tracing, never as measurements.
- P0.5: face names survive extrude, cut, chamfer and fillet through the library's own history (178 faces, none unnamed); too large a chamfer can be answered with the edges and the largest value that works.
- P0.11: first sheet about 1 s, later sheets about 0.2 s in the same process; about 9 s as a fresh command (browser start).
- P0.12: tracing works on generated shapes and simple parts (a button outline lies on its edge). On a textured grip rim the line switches between two contours along the way, and on the outer silhouette it dips into an inner line near the end. The tool's own "within 2 px" figure is not to be trusted; the overlay is the only proof. Requirements for P1.6: candidates only where an edge is seen; contour choice per stretch, not per outline; distance from the agent's rough points to the chosen edge and a flag where the line jumps contour; tolerance scaled to the edge noise; the mask edge (P0.7a) as one more candidate.
- P0.14, routes A and B do not reach the picture. A (form from sections, then the library's simplify): right volume, but at 600 triangles small even facets that read as smooth, and below about 600 the simplify collapses the volume. B (facets stated directly): right character, but too few and too regular facets, a needle tip, a deep V section, a hard spine. The form is not the problem, the faceting is. Route C (running): sections form, then our own faceting by planar regions with locked creases, kept volume and symmetry; the library simplify with locks as comparison; direct facets as a local override; perspective camera for the picture comparison (a requirement for P1.5).
- P0.8: occlusion and curvature bake by our own ray casting is clear on the block (102 400 facets in 4.4 s); heat-spread weights give round bends where nearest-bone creases; weight transfer follows the body. Weak: shrink-fit either keeps the full fold depth (stands 20 mm off) or flattens into a crumpled surface; weights bleed across narrow gaps; plain blend skinning loses volume at 90 degrees; the limbed test body was too coarse to judge fine quality.
- P0.7a: for the whole-object cut-out one matting model without prompt (BiRefNet, MIT) gives a clean silhouette even dark on dark, but takes every clear object in the picture, so it is cut by the agent's box; it needs about 13 GB of memory on the processor and does not run on the graphics card here. Part masks from a box per part (SAM 2.1 large, Apache-2.0, 0.9 s on the graphics card) hold only on parts with clear borders: on the compact weapon the foregrip mask took the ribbed front and missed the block, grip and stock frame merged. Cockpit and troop bay: nothing works, the agent traces. The newest segment model is excluded by its licence (forbids weapon-related use). Consequence for P1.7: masks are an optional helper layer (silhouette edge as a tracing candidate), never the source of part outlines.
- P0.3: the installed package starts in about 0.25 s built against 0.4 s unbuilt; the packed package holds no TypeScript. `bin` now points into `dist/`, so a link from a checkout needs `npm run build` first.
- P0.14, route C does not reach the picture either. Clustering the measured form into planes gives long strips along the hull, not the picture's large diagonal triangles; borders run in stair steps, the wing root tears, the mesh is not closed at 150 and 300 facets; the library simplify with locked creases collapses to less than half the volume at the same counts. What held: four hand-stated planes replaced the clustered nose cleanly; flat belly, tip cap and symmetry by mirroring. Conclusion of the orchestrator: the facets of the target look are a drawing decision, they cannot be found from the form by any automatic method. Route D (running): the agent draws the facet edges as lines in a view (traced from the picture where they show), the lines are cast onto the dense form, their crossings become shared corner points, each cell becomes one flat facet; automatic faceting only fills cells the agent left undrawn. The form stays from measured sections and gives the outline and the depth. If D holds, `architecture.md` section on the hull tools is changed to it before the phase 3 briefs.
- P0.12, weak-model pass (Haiku, 75 calls, the task text of `handover/P0.12/task.md`): accepted 3 of 7 outlines (grip inner rim, cable edge, label plate, each in 9 to 11 calls); rightly refused 3 by looking at the overlay (grip outer rim 3 to 4 px low along the bottom, small fastener cut inside its ring, perspective opening 5 to 8 px inside at the lower right); the outer silhouette gave no outline at all: every `start` failed with `Invalid typed array length: -N` and the reply's next step said only `help` (a defect, 14 calls lost). The overlay gate works for a weak model; the follow does not. Added requirements for P1.6: the crash on long open outlines; after `choose`, moving a rough point must be able to change the contour on that stretch; one numbering rule for contours; the `next` example must match open or closed; about 10 calls per outline is too many (target 3 to 4).
- P0.14, route D first attempt: stopped at step one. A pinhole camera fitted to the target picture from 7 point pairs did not hold (82 to 91 px rms; a camera 1.7 km away or 132 degrees wide), because the pairs leaned on guessed section shape and the field of view was free. Changed for the second attempt: the form is checked against the orthographic top and side views with no camera; facet lines are stated in those views or by station and fraction on the form; the picture camera is only for the comparison, fitted from 10 or more pairs with a bounded field of view, or set by hand over an outline overlay. Requirement for P1.5 and P1.7: camera fit replies name the worst pairs and bound the field of view.
